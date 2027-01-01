import type { BattleLike } from '../battle/types';
import { getMap } from '../data/maps';
import { Sim } from '../game/sim';
import { TICK_DT, type Aim, type EntityId, type Fighter, type FighterAction, type MatchState, type SimEvent, type SimView, type Vec2 } from '../game/types';
import { Grid, Tile, isInBush } from '../game/world';
import { BattleView } from '../render/battle/battleView';
import { ServerClock } from './clock';
import { Predictor, isDashAction, isHookAction } from './predict';
import type { ClientMsg, MatchResult, MatchStartInfo, Snapshot } from './protocol';
import { rosterSpawns } from './roster';
import { NetSimView, SnapshotBuffer } from './snapshots';
import { quantizeMove, toWireAim } from './wire';

/**
 * 온라인 전투 세션(BattleLike 구현). Network 담당.
 *
 * 시간 두 개를 쓴다.
 *  - 원격 시간(renderTick): 서버 틱 추정 − 보간 지연(기본 3틱 = 100ms, 지터가 크면 자동으로 늘림).
 *    다른 유닛·투사체·lob·사건은 이 시간으로 snap 사이를 보간해서 그린다.
 *  - 현재 시간: 내 캐릭터 이동은 입력 즉시 예측(Predictor)하고, snap의 ack로 보정한다.
 *    보정량과 예측↔원격 전환으로 생기는 위치 차이는 약 0.1초에 걸쳐 부드럽게 줄인다.
 *
 * 화면 갱신은 오프라인 BattleSession과 같다: 30틱/초 로컬 틱마다 view.snapshot(상태) → 사건 → 프레임마다 view.frame(보간).
 */

export interface SessionTransport {
  send(msg: ClientMsg): void;
  readonly connected: boolean;
}

export interface OnlineSessionOptions {
  /** 테스트용: 3D 화면 대신 쓸 것 */
  createView?: (grid: Grid, followId: EntityId) => BattleView;
  /** 시각(ms). 기본 performance.now */
  now?: () => number;
  /** false면 내 돌진을 예측하지 않는다(수정 전 동작. 측정 비교용) */
  predictDash?: boolean;
}

/** 이보다 크게 어긋나면 부드럽게 잇지 않고 바로 옮긴다(부활·넉백 등) */
const SMOOTH_MAX_DIST = 1.5;
/** 보정 차이를 줄이는 비율(틱마다, 시간 상수 0.1초) */
const SMOOTH_KEEP = Math.exp(-TICK_DT / 0.1);
/**
 * 돌진 시작 보정: 서버가 돌진을 알려 주는 첫 snap에서 예측 위치가 왕복 지연만큼 돌진을 따라잡아 앞으로 나간다(최대 약 2타일).
 * 이 차이는 순간이동으로 보이지 않게 더 멀리까지(DASH_SMOOTH_MAX_DIST) 이어 주고, 돌진 속도에 어울리게 더 빨리(0.07초) 줄인다.
 */
const DASH_SMOOTH_MAX_DIST = 3.5;
/** BAIT가 낚싯줄에 끌려 날아가는 것은 미리 알 수 없고 더 멀리 가므로 이만큼까지 잇는다 */
const REEL_SMOOTH_MAX_DIST = 7;
const DASH_SMOOTH_KEEP = Math.exp(-TICK_DT / 0.07);
/** 기절·속박이 풀린 뒤 보정 차이를 줄이는 비율(시간 상수 0.3초): 걷는 속도보다 느리게 줄여야 뒤로 당겨져 보이지 않는다 */
const HELD_SMOOTH_KEEP = Math.exp(-TICK_DT / 0.3);
/** 최신 snap보다 이만큼(틱)까지만 앞질러 그린다 */
/** 내 탄을 그려진 내 위치에 맞추는 효과가 사라지는 거리(타일) */
const SHOT_ALIGN_DIST = 2.5;
const MAX_EXTRAPOLATE = 3;
/** 이보다 오래된 사건(틱)은 효과를 생략한다(탭이 멈췄다 돌아온 경우) */
const STALE_EVENT_TICKS = 30;

type InputMsg = Extract<ClientMsg, { t: 'input' }>;

export interface NetStats {
  snaps: number;
  /** 보정이 일어난 횟수와 최대 보정 거리(타일) */
  corrections: number;
  maxCorrection: number;
  /** 지금 보간 지연(ms) */
  interpDelayMs: number;
  /** 지터 추정(ms) */
  jitterMs: number;
  /** 최신 snap을 지나 앞질러 그린 틱 수(버퍼 부족) */
  extrapolatedTicks: number;
  /** ack 안 된 입력 수 */
  pendingInputs: number;
}

/** 빠르게 밀리거나 끌려가는 중(BELLOWS 궁극기·TREMOR 궁극기): 보정이 크므로 돌진처럼 부드럽게 따라간다 */
function isStrongPush(a: FighterAction | null): boolean {
  return a?.kind === 'knockback' && (!!a.pull || Math.hypot(a.vx, a.vy) >= 6);
}

export class OnlineSession implements BattleLike {
  readonly kind = 'online' as const;
  readonly view: BattleView;
  readonly playerId: EntityId;
  readonly controls: { move: Vec2; hold?: Aim } = { move: { x: 0, y: 0 } };
  readonly info: MatchStartInfo;
  /** 클라이언트 쪽 맵(벽 파괴를 반영). 예측 충돌과 맵 렌더러가 쓴다 */
  readonly grid: Grid;
  onFrame: (() => void) | null = null;
  onEvents: ((events: readonly SimEvent[]) => void) | null = null;
  /** dispose될 때(클라이언트가 snap 전달을 멈춘다) */
  onDispose: (() => void) | null = null;
  /** end를 받았으면 결과 */
  result: MatchResult | null = null;
  disposed = false;

  private readonly transport: SessionTransport;
  private readonly now: () => number;
  private readonly buffer = new SnapshotBuffer();
  private readonly clock = new ServerClock();
  private readonly predictor: Predictor | null;
  private current: NetSimView;
  private started = false;
  private renderTick = 0;
  private acc = 0;
  private seq = 0;
  private pendingAttack: { aim: Aim } | null = null;
  private pendingSuper: { aim: Aim } | null = null;
  private pendingSkill: { aim: Aim } | null = null;
  private readonly eventQueue: { tick: number; events: SimEvent[] }[] = [];
  private meOffset: Vec2 = { x: 0, y: 0 };
  /** meOffset이 돌진 시작 보정이라 더 멀리·더 빨리 줄이는 중 */
  private offsetDash = false;
  private offsetMax = DASH_SMOOTH_MAX_DIST;
  /** meOffset이 기절·속박 때 멈춰 둔 거리다(풀린 뒤 천천히 줄이는 중) */
  private offsetHeld = false;
  /** 서버에서는 이미 죽었지만 화면 시간이 아직 거기까지 오지 않았다 */
  private death: { ack: number; server: Fighter; tick: number } | null = null;
  private meShown: Vec2 | null = null;
  private meMode: 'pred' | 'remote' | null = null;
  private readonly netStats: NetStats = {
    snaps: 0,
    corrections: 0,
    maxCorrection: 0,
    interpDelayMs: 0,
    jitterMs: 0,
    extrapolatedTicks: 0,
    pendingInputs: 0,
  };

  constructor(info: MatchStartInfo, localPlayerId: string, transport: SessionTransport, opts: OnlineSessionOptions = {}) {
    this.info = info;
    this.transport = transport;
    this.now = opts.now ?? (() => performance.now());
    const map = getMap(info.mapId);
    this.grid = new Grid(map);
    const me = info.roster.find((r) => r.playerId === localPlayerId);
    this.playerId = me?.entityId ?? info.roster[0]?.entityId ?? -1;

    // 첫 snap 전에 보여줄 상태: 같은 시드·명단으로 만든 시뮬레이션의 0틱(서버와 출발 위치가 같다)
    const sim = new Sim({ map, seed: info.seed, mode: info.mode, fighters: rosterSpawns(info.roster), dummies: false });
    this.current = new NetSimView(
      0,
      sim.units.map((u) => ({ ...u, pos: { ...u.pos } })),
      [],
      [],
      { ...sim.match },
      sim.crystals.map((c) => ({ ...c })),
    );
    const meUnit = me ? sim.getUnit(me.entityId) : undefined;
    this.predictor = meUnit?.type === 'fighter' ? new Predictor(this.grid, meUnit.fighterId, meUnit.radius, opts.predictDash ?? true, !!meUnit.evolved) : null;

    this.view = (opts.createView ?? ((g, id) => new BattleView(g, id, me?.team ?? 0)))(this.grid, this.playerId);
    const skins = new Map(info.roster.filter((r) => r.skin).map((r) => [r.entityId, r.skin!]));
    this.view.skinOf = (id) => skins.get(id);
    this.view.snapshot(this.current);
  }

  nameOf(id: EntityId): string | undefined {
    return this.info.roster.find((r) => r.entityId === id)?.name;
  }

  get scene() {
    return this.view.scene;
  }
  get camera() {
    return this.view.camera;
  }

  get state(): SimView {
    return this.current;
  }

  get match(): MatchState {
    return this.current.match;
  }

  get player(): Fighter {
    return this.current.getUnit(this.playerId) as Fighter;
  }

  /** 첫 snap을 받았는가(그 전에는 입력을 보내지 않는다) */
  get isStarted(): boolean {
    return this.started;
  }

  /** 동기화 상태(디버그·측정용) */
  get stats(): Readonly<NetStats> {
    this.netStats.pendingInputs = this.predictor?.pending.length ?? 0;
    return this.netStats;
  }

  queueAttack(aim: Aim) {
    this.pendingAttack = { aim };
  }

  queueSuper(aim: Aim) {
    this.pendingSuper = { aim };
  }

  queueSkill(aim: Aim) {
    this.pendingSkill = { aim };
  }

  resize(w: number, h: number) {
    this.view.resize(w, h);
  }

  update(t: number, dt: number) {
    if (this.disposed) return;
    if (this.started) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= TICK_DT && steps < 5) {
        this.localTick();
        this.acc -= TICK_DT;
        steps++;
      }
      if (steps >= 5) this.acc = 0;
    }
    this.view.frame(t, dt, this.started ? this.acc / TICK_DT : 1);
    this.onFrame?.();
  }

  // ───────────── 서버 → 세션 (OnlineClient가 부른다) ─────────────

  receiveSnap(snap: Snapshot) {
    if (this.disposed) return;
    const now = this.now();
    const buffered = {
      tick: snap.tick,
      units: snap.units,
      projectiles: snap.projectiles,
      lobs: snap.lobs,
      shockwaves: snap.shockwaves ?? [],
      crystals: snap.crystals ?? [],
      zones: snap.zones ?? [],
      traps: snap.traps ?? [],
      cages: snap.cages ?? [],
      mines: snap.mines ?? [],
      souls: snap.souls ?? [],
      ball: snap.ball ?? null,
      match: snap.match,
      events: snap.events,
    };
    if (!this.buffer.push(buffered)) {
      return;
    }
    this.clock.observe(snap.tick, now);
    this.netStats.snaps++;

    // 벽 파괴는 받자마자 격자에 반영(예측 충돌이 서버와 같아지도록). 부서지는 효과는 원격 시간에,
    // 이미 아는 칸(재접속 때 받는 지난 기록)은 효과 없이
    const mine: SimEvent[] = [];
    const later: SimEvent[] = [];
    for (const e of snap.events) {
      if (e.type === 'wallsBroken') {
        const fresh = e.tiles.filter((t) => this.grid.get(t.x, t.y) !== Tile.Floor);
        for (const t of fresh) this.grid.set(t.x, t.y, Tile.Floor);
        if (fresh.length) later.push({ type: 'wallsBroken', tiles: fresh });
        continue;
      }
      // KILN 흙벽: 서고 없어지는 것도 받자마자 격자에
      if (e.type === 'wallsBuilt') {
        this.view.markClay(e.tiles);
        for (const t of e.tiles) this.grid.set(t.x, t.y, Tile.Wall);
      }
      if (e.type === 'wallsCleared') for (const t of e.tiles) this.grid.set(t.x, t.y, t.tile);
      (this.isOwnAction(e) ? mine : later).push(e);
    }
    if (later.length) this.eventQueue.push({ tick: snap.tick, events: later });

    if (this.predictor) {
      const wasActive = this.predictor.active;
      const server = snap.units.find((u) => u.id === this.playerId);
      const me = server?.type === 'fighter' ? server : undefined;
      // 내 죽음은 화면 시간(탄이 실제로 닿아 보이는 때)에 맞춘다. 그때까지는 계속 예측해 움직인다
      const dying = !!me && !me.alive && this.predictor.active;
      this.death = dying ? (this.death ?? { ack: snap.ack, server: me, tick: snap.tick }) : null;
      const corr = dying ? null : this.predictor.reconcile(snap.ack, me, snap.tick);
      if (corr && wasActive && this.meMode === 'pred') {
        const d = Math.hypot(corr.x, corr.y);
        if (d > 1e-4) {
          this.netStats.corrections++;
          this.netStats.maxCorrection = Math.max(this.netStats.maxCorrection, d);
        }
        const dashing = this.predictor.dashing || (server?.type === 'fighter' && (isDashAction(server.action) || isHookAction(server.action) || isStrongPush(server.action)));
        this.offsetMax = server?.type === 'fighter' && server.action?.kind === 'reel' ? REEL_SMOOTH_MAX_DIST : Math.max(DASH_SMOOTH_MAX_DIST, this.offsetDash ? this.offsetMax : 0);
        if (d < (dashing ? this.offsetMax : SMOOTH_MAX_DIST)) {
          this.meOffset = { x: this.meOffset.x - corr.x, y: this.meOffset.y - corr.y };
          if (dashing && d > SMOOTH_MAX_DIST * 0.2) this.offsetDash = true;
        } else {
          this.meOffset = { x: 0, y: 0 };
        }
      }
    }

    if (!this.started) {
      this.started = true;
      this.acc = 0;
      this.renderTick = this.clock.serverTick(now) - this.interpDelayTicks();
      this.current = this.buildState();
      this.view.snapshot(this.current);
    }
    // 내 공격·궁극기 동작은 기다리지 않고 바로(내 캐릭터는 현재 시간에 그려지므로)
    if (mine.length) this.emit(mine);
  }

  /** 경기 끝(end). 입력을 멈추고, 남은 사건은 원격 시간에 맞춰 마저 보여준다 */
  end(result: MatchResult) {
    this.result = result;
  }

  /** 재접속으로 같은 경기에 다시 붙었다: 버퍼·예측을 비우고 다음 snap부터 다시 맞춘다 */
  resync() {
    this.buffer.clear();
    this.clock.reset();
    this.eventQueue.length = 0;
    this.predictor?.reset();
    this.death = null;
    this.started = false;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.onFrame = null;
    this.onEvents = null;
    this.view.dispose();
    const cb = this.onDispose;
    this.onDispose = null;
    cb?.();
  }

  // ───────────── 로컬 틱 ─────────────

  private localTick() {
    const now = this.now();
    const attack = this.pendingAttack;
    const sup = this.pendingSuper;
    const skill = this.pendingSkill;
    this.pendingAttack = null;
    this.pendingSuper = null;
    this.pendingSkill = null;
    if (!this.result && this.transport.connected) {
      const move = quantizeMove(this.controls.move);
      const msg: InputMsg = { t: 'input', seq: ++this.seq, move };
      if (attack) msg.attack = toWireAim(attack.aim);
      if (sup) msg.super = toWireAim(sup.aim);
      if (skill) msg.skill = toWireAim(skill.aim);
      else if (this.controls.hold !== undefined) msg.hold = toWireAim(this.controls.hold);
      this.transport.send(msg);
      this.predictor?.applyLocal(this.seq, move);
    }

    // 원격 시간: 한 틱씩 진행하면서 목표(서버 추정 − 지연)에 천천히 맞춘다
    const target = this.clock.serverTick(now) - this.interpDelayTicks();
    this.renderTick += 1;
    const err = target - this.renderTick;
    if (Math.abs(err) > 8) this.renderTick = target;
    else this.renderTick += err * 0.1;
    const latest = this.buffer.latest;
    if (latest && this.renderTick > latest.tick) {
      this.netStats.extrapolatedTicks++;
      if (this.renderTick > latest.tick + MAX_EXTRAPOLATE) this.renderTick = latest.tick + MAX_EXTRAPOLATE;
    }

    if (this.death && this.renderTick >= this.death.tick) {
      this.predictor?.reconcile(this.death.ack, this.death.server, this.death.tick);
      this.death = null;
    }

    this.current = this.buildState();
    this.view.snapshot(this.current);
    this.releaseEvents();
  }

  private interpDelayTicks(): number {
    const d = Math.min(7, Math.max(3, this.info.snapshotEvery + 1 + this.clock.jitterTicks));
    this.netStats.interpDelayMs = Math.round(d * TICK_DT * 1000);
    this.netStats.jitterMs = Math.round(this.clock.jitterTicks * TICK_DT * 1000);
    return d;
  }

  /** 원격 시간의 보간 상태 + 내 캐릭터(예측) */
  private buildState(): NetSimView {
    const s = this.buffer.sample(this.renderTick, MAX_EXTRAPOLATE);
    if (!s) return this.current;
    const remote = s.getUnit(this.playerId);
    if (remote?.type === 'fighter') {
      const me = this.myUnit(remote);
      s.replaceUnit(me);
      this.alignOwnShots(s, remote.pos, me.pos);
    }
    return s;
  }

  /**
   * 내 캐릭터는 예측해서 앞서 그리고, 내 탄은 서버 시간(약 100ms 전)의 위치에서 나온다.
   * 그대로 그리면 움직이며 쏠 때 탄이 캐릭터 뒤(쏘기 시작한 자리)에서 나오는 것처럼 보이므로,
   * 내 탄·내 폭탄의 출발점을 그려진 내 위치로 옮기고, 멀어질수록(SHOT_ALIGN_DIST 타일) 원래 길로 돌아오게 한다.
   * 판정은 서버가 하므로 화면에서만 바뀐다.
   */
  private alignOwnShots(s: NetSimView, serverPos: Vec2, shownPos: Vec2) {
    const dx = shownPos.x - serverPos.x;
    const dy = shownPos.y - serverPos.y;
    if (Math.abs(dx) + Math.abs(dy) < 1e-3) return;
    for (const p of s.projectiles) {
      if (p.ownerId !== this.playerId) continue;
      const d = Math.hypot(p.pos.x - serverPos.x, p.pos.y - serverPos.y);
      const w = Math.max(0, 1 - d / SHOT_ALIGN_DIST);
      if (w <= 0) continue;
      p.pos = { x: p.pos.x + dx * w, y: p.pos.y + dy * w };
    }
    for (const l of s.lobs) {
      if (l.ownerId !== this.playerId) continue;
      // 폭탄은 출발점만 옮긴다(떨어지는 곳은 그대로)
      l.from = { x: l.from.x + dx, y: l.from.y + dy };
    }
  }

  private myUnit(remote: Fighter): Fighter {
    const latest = this.buffer.latest?.units.find((u) => u.id === this.playerId);
    const latestF = latest?.type === 'fighter' ? latest : remote;
    const pred = this.predictor;
    const mode = pred?.active ? 'pred' : 'remote';
    const target = pred && mode === 'pred' ? pred.pos : remote.pos;
    if (mode !== this.meMode) {
      const shown = this.meShown;
      this.meOffset =
        shown && Math.hypot(shown.x - target.x, shown.y - target.y) < SMOOTH_MAX_DIST
          ? { x: shown.x - target.x, y: shown.y - target.y }
          : { x: 0, y: 0 };
      this.meMode = mode;
    } else {
      // 기절·속박 중에는 그 자리에 그대로 서 있는다(차이를 줄이면 바닥에서 미끄러진다)
      if (pred?.held && mode === 'pred') this.offsetHeld = true;
      const keep = pred?.held && mode === 'pred' ? 1 : this.offsetDash ? DASH_SMOOTH_KEEP : this.offsetHeld ? HELD_SMOOTH_KEEP : SMOOTH_KEEP;
      this.meOffset = { x: this.meOffset.x * keep, y: this.meOffset.y * keep };
      const left = Math.hypot(this.meOffset.x, this.meOffset.y);
      if (left < 0.02) {
        this.offsetDash = false;
        if (!pred?.held) this.offsetHeld = false;
      }
      if (left > (this.offsetDash ? this.offsetMax : SMOOTH_MAX_DIST)) this.meOffset = { x: 0, y: 0 };
    }
    const pos = { x: target.x + this.meOffset.x, y: target.y + this.meOffset.y };
    this.meShown = pos;
    // HUD가 쓰는 탄약·궁극기 게이지는 가장 최근 서버 값
    const base: Fighter = { ...remote, pos, ammo: latestF.ammo, superCharge: latestF.superCharge, superStock: latestF.superStock };
    if (pred && mode === 'pred') {
      base.facing = pred.facing;
      base.moving = pred.moving;
      base.inBush = isInBush(this.grid, pos);
      base.action = latestF.action;
    }
    return base;
  }

  /** 내가 한 공격·근접·탄약 없음·궁극기 준비: 바로 보여준다 */
  private isOwnAction(e: SimEvent): boolean {
    switch (e.type) {
      case 'attack':
      case 'melee':
      case 'noAmmo':
      case 'superReady':
      case 'superCopied':
        return e.unitId === this.playerId;
      default:
        return false;
    }
  }

  private releaseEvents() {
    while (this.eventQueue.length && this.eventQueue[0]!.tick <= this.renderTick + 1e-6) {
      const { tick, events } = this.eventQueue.shift()!;
      if (this.renderTick - tick > STALE_EVENT_TICKS) {
        const keep = events.filter((e) => e.type === 'score' || e.type === 'matchEnd');
        if (keep.length) this.onEvents?.(keep);
        continue;
      }
      this.emit(events);
    }
  }

  private emit(events: SimEvent[]) {
    this.view.applyEvents(events);
    this.onEvents?.(events);
  }
}
