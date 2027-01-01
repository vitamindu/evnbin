/**
 * 내 캐릭터 이동 예측과 보정. Network 담당. DOM·Three.js import 금지(단위 테스트에서 그대로 쓴다).
 *
 * - 입력을 보낼 때마다(틱마다) 같은 규칙(moveCircle)으로 바로 움직인다.
 * - 서버 snap이 오면: ack 이하 입력은 버리고, 서버 위치에서 남은 입력을 다시 적용한다(보정).
 * - 서버에서 내가 돌진 중이면 돌진도 같은 규칙으로 예측한다: snap의 돌진 상태(방향·남은 거리·속도)에서 시작해
 *   아직 서버가 처리하지 않은 입력 수만큼 틱을 더 진행한다(돌진 중에는 이동 입력을 무시). 예측하지 않으면 돌진이 끝나는
 *   순간 서버 위치로 되감기고 보간 지연만큼 늦게 그려져서 끊겨 보인다(docs/03 §돌진이 끊기던 문제).
 * - 기절·속박 중에는 서버처럼 이동 입력을 버린다(held). 그 순간 화면에서 앞서 있던 거리는 OnlineSession이 멈춘 채로 들고 있다가
 *   다시 걸을 때 천천히 없앤다. 버리지 않으면 기절한 채로 달리고 돌고 미끄러진다(VELIKA 갈고리 → 평타 연속).
 * - 서버에서 내가 점프·넉백 중이거나 죽어 있으면 예측하지 않는다(active=false, 서버 상태를 그린다).
 *
 * 이동 규칙은 src/game/sim.ts stepFighter의 이동 부분과 같아야 한다:
 *   move = clampLen(input.move, 1); len > 0.05 이면 moveCircle(grid, pos, r, move × moveSpeed × TICK_DT)
 */
import { getFighter, type FighterId } from '../data/fighters';
import { attackDefOf, effectiveMoveSpeed } from '../game/evolution';
import { knockMove, shotSpec } from '../game/sim';
import { TICK_DT, type Fighter, type FighterAction, type Vec2 } from '../game/types';
import { angleOf, clampLen, len } from '../game/vec';
import { Tile, circleBlocked, moveCircle, resolveCircle, type Grid } from '../game/world';
import { secToTicks } from '../game/rules';
import { slipStep, type Slip } from '../game/slip';

export interface PendingInput {
  seq: number;
  move: Vec2;
}

type DashAction = Extract<FighterAction, { kind: 'dash' | 'chainDash' | 'queenDash' }>;

export function isDashAction(a: FighterAction | null | undefined): a is DashAction {
  return !!a && (a.kind === 'dash' || a.kind === 'chainDash' || a.kind === 'queenDash');
}

/** VELIKA 갈고리 계열 행동(서버 권위 이동): 비행·끌려가기·E2 돌진, 그리고 R 도약 */
export function isHookAction(a: FighterAction | null | undefined): boolean {
  return !!a && (a.kind === 'hookFlight' || a.kind === 'pull' || a.kind === 'hookDash' || a.kind === 'cageLeap' || a.kind === 'reel');
}

/** 서버 상태에서 이어서 예측할 수 있는가(일반 이동·돌진·VELIKA 갈고리 이동) */
export function isPredictable(f: Fighter | undefined, predictDash = true, tick?: number): f is Fighter {
  if (!f || !f.alive) return false;
  const attached = tick !== undefined && ((f.hookAttachedUntilTick ?? 0) > tick || (f.birdUntilTick ?? 0) > tick);
  if (isHookAction(f.action) || attached) return predictDash;
  if (f.finale || f.action?.kind === 'morph' || f.action?.kind === 'cast') return true;
  return f.action === null || f.action.kind === 'burst' || f.action.kind === 'knockback' || (predictDash && isDashAction(f.action));
}

/**
 * VELIKA의 서버 권위 이동(입력과 무관): 벽에 붙어 있기(lock), 갈고리 비행(flight: 끝나면 끌려감), 끌려가기(pull),
 * E2 돌진(hookDash), R 도약(leap). 예측하지 않으면 이 구간에서 내 캐릭터가 서버 상태(보간 지연만큼 늦게)로 바뀌었다가
 * 끝나는 순간 예측 위치로 튀어서 끊겨 보인다. 서버 sim.ts의 stepHookFlight·stepPull·stepHookDash·stepCageLeap과 같은 규칙.
 */
export type HookMove =
  | { kind: 'lock'; until: number }
  | { kind: 'flight'; endTick: number; hit: boolean; dest: Vec2; pullSpeed: number; attachTicks: number }
  | { kind: 'pull'; to: Vec2; speed: number; attachTicks: number }
  | { kind: 'hookDash'; dir: number; remaining: number; speed: number }
  | { kind: 'leap'; from: Vec2; to: Vec2; startTick: number; endTick: number };

export function hookMoveOf(f: Fighter, tick: number | undefined, fighterId: FighterId): HookMove | null {
  const kit = getFighter(fighterId).hookKit;
  const a = f.action;
  const attachTicks = secToTicks(kit?.attachSec ?? 2);
  if (a?.kind === 'hookFlight') return { kind: 'flight', endTick: a.endTick, hit: a.hit, dest: { ...a.dest }, pullSpeed: kit?.pullSpeed ?? 14, attachTicks };
  if (a?.kind === 'pull') return { kind: 'pull', to: { ...a.to }, speed: a.speed, attachTicks };
  if (a?.kind === 'hookDash') return { kind: 'hookDash', dir: a.dir, remaining: a.remaining, speed: a.speed };
  if (a?.kind === 'cageLeap' || a?.kind === 'reel') return { kind: 'leap', from: { ...a.from }, to: { ...a.to }, startTick: a.startTick, endTick: a.endTick };
  if (!a && tick !== undefined && (f.hookAttachedUntilTick ?? 0) > tick) return { kind: 'lock', until: f.hookAttachedUntilTick! };
  // KINGER 변신 모션·MASQUE 겨누기와 궁극기: 제자리에 서 있는다
  if (a?.kind === 'morph') return { kind: 'lock', until: a.endTick + 1 };
  if (a?.kind === 'cast') return { kind: 'lock', until: a.fireTick + 1 };
  if (f.finale && a?.kind !== 'knockback') return { kind: 'lock', until: f.finale.untilTick + 1 };
  // BEACON: 새를 조종하는 동안 본체는 가만히 선다(이동 입력은 새에게 간다)
  if (tick !== undefined && (f.birdUntilTick ?? 0) > tick && a?.kind !== 'knockback') return { kind: 'lock', until: f.birdUntilTick! };
  return null;
}

/** 갈고리 계열 이동 한 틱(서버가 틱 T에 처리하는 것과 같게). next = 이어지는 상태(null이면 자유 이동으로 돌아감) */
export function stepHookMove(grid: Grid, pos: Vec2, radius: number, h: HookMove, T: number | undefined): { pos: Vec2; moved: boolean; next: HookMove | null; free: boolean } {
  switch (h.kind) {
    case 'lock':
      if (T !== undefined && T >= h.until) return { pos, moved: false, next: null, free: true };
      return { pos, moved: false, next: h, free: false };
    case 'flight': {
      if (T === undefined || T <= h.endTick) return { pos, moved: false, next: h, free: false };
      if (!h.hit) return { pos, moved: false, next: null, free: true };
      return stepHookMove(grid, pos, radius, { kind: 'pull', to: h.dest, speed: h.pullSpeed, attachTicks: h.attachTicks }, T);
    }
    case 'pull': {
      const dx = h.to.x - pos.x;
      const dy = h.to.y - pos.y;
      const l = Math.sqrt(dx * dx + dy * dy);
      const step = h.speed * TICK_DT;
      if (l <= step + 1e-6) return { pos: { ...h.to }, moved: l > 1e-6, next: { kind: 'lock', until: (T ?? 0) + h.attachTicks }, free: false };
      return { pos: { x: pos.x + (dx / l) * step, y: pos.y + (dy / l) * step }, moved: true, next: h, free: false };
    }
    case 'hookDash': {
      const stepLen = Math.min(h.speed * TICK_DT, h.remaining);
      const to = { x: Math.max(0, Math.min(grid.width, pos.x + Math.cos(h.dir) * stepLen)), y: Math.max(0, Math.min(grid.height, pos.y + Math.sin(h.dir) * stepLen)) };
      const remaining = h.remaining - stepLen;
      if (remaining <= 1e-6) return { pos: resolveCircle(grid, to, radius), moved: true, next: null, free: false };
      return { pos: to, moved: true, next: { ...h, remaining }, free: false };
    }
    case 'leap': {
      const span = Math.max(1, h.endTick - h.startTick);
      const k = T === undefined ? 1 : Math.max(0, Math.min(1, (T - h.startTick) / span));
      const p = { x: h.from.x + (h.to.x - h.from.x) * k, y: h.from.y + (h.to.y - h.from.y) * k };
      const done = T === undefined || T >= h.endTick;
      return { pos: p, moved: true, next: done ? null : h, free: false };
    }
  }
}

/** 돌진 한 가지의 예측 상태. 서버 Sim의 stepDash·stepChainDash·stepQueenDash 이동 부분과 같은 규칙 */
export interface DashState {
  dir: number;
  remaining: number;
  speed: number;
  /** 물을 통과(BOULDER 궁극기): 벽·맵 끝만 막는다 */
  waterWalk: boolean;
  /** 부서지는 벽을 부수며 지나감 */
  breaksWalls: boolean;
  /** 1칸 벽을 넘는 돌진(KARIA E) */
  passWall: boolean;
  /** KARIA: 끝난 자리가 벽 안이면 지나온 길로 물러난다 */
  queen: boolean;
  /** BOBBIN 왕복 돌진: 끝나면 이 자리로 돌아온다(돌아오는 중이면 없음) */
  home?: Vec2;
}

export function dashStateOf(f: Fighter): DashState | null {
  const a = f.action;
  if (!isDashAction(a)) return null;
  if (a.kind === 'chainDash') return { dir: a.dir, remaining: a.remaining, speed: a.speed, waterWalk: false, breaksWalls: false, passWall: false, queen: false };
  if (a.kind === 'queenDash') return { dir: a.dir, remaining: a.remaining, speed: a.speed, waterWalk: false, breaksWalls: false, passWall: !!a.passWall, queen: true };
  const spec = shotSpec(a.isSuper === false ? attackDefOf(f) : getFighter(f.fighterId), a.isSuper ?? true, a.superSourceId);
  return { dir: a.dir, remaining: a.remaining, speed: a.speed, waterWalk: !!spec.waterWalk, breaksWalls: !!spec.breaksWalls, passWall: false, queen: false, ...(a.home && !a.back ? { home: { ...a.home } } : {}) };
}

/** 돌진이 막는 곳: 기본은 벽·물·맵 끝, waterWalk는 물 제외, breaksWalls는 부서지는 벽(Tile.Wall) 제외(서버가 지나가며 부순다) */
function dashBlocked(grid: Grid, x: number, y: number, r: number, d: DashState): boolean {
  if (!d.waterWalk && !d.breaksWalls) return circleBlocked(grid, x, y, r);
  for (let ty = Math.floor(y - r); ty <= Math.floor(y + r); ty++) {
    for (let tx = Math.floor(x - r); tx <= Math.floor(x + r); tx++) {
      if (!(d.waterWalk ? grid.blocksProjectile(tx, ty) : grid.blocksMovement(tx, ty))) continue;
      if (d.breaksWalls && grid.get(tx, ty) === Tile.Wall) continue;
      const dx = x - Math.max(tx, Math.min(x, tx + 1));
      const dy = y - Math.max(ty, Math.min(y, ty + 1));
      if (dx * dx + dy * dy < r * r) return true;
    }
  }
  return false;
}

/** 돌진 한 틱(서버와 같은 규칙). d.remaining을 줄이고, 끝났으면 done */
export function stepDashTick(grid: Grid, pos: Vec2, radius: number, d: DashState): { pos: Vec2; moved: boolean; done: boolean } {
  const stepLen = Math.min(d.speed * TICK_DT, d.remaining);
  const dx = Math.cos(d.dir);
  const dy = Math.sin(d.dir);
  const target = { x: pos.x + dx * stepLen, y: pos.y + dy * stepLen };
  let to = target;
  let blocked = false;
  if (!d.passWall && dashBlocked(grid, target.x, target.y, radius, d)) {
    blocked = true;
    to = pos;
    const n = Math.max(1, Math.ceil(stepLen / 0.02));
    for (let i = 1; i <= n; i++) {
      const p = { x: pos.x + (dx * stepLen * i) / n, y: pos.y + (dy * stepLen * i) / n };
      if (dashBlocked(grid, p.x, p.y, radius, d)) break;
      to = p;
    }
  }
  d.remaining -= stepLen;
  const done = blocked || d.remaining <= 1e-6;
  if (done && d.home) {
    const back = { x: d.home.x - to.x, y: d.home.y - to.y };
    const l = Math.hypot(back.x, back.y);
    d.home = undefined;
    if (l > 1e-3) {
      d.dir = Math.atan2(back.y, back.x);
      d.remaining = l;
      return { pos: to, moved: true, done: false };
    }
  }
  if (done && d.passWall && circleBlocked(grid, to.x, to.y, radius)) {
    let p = { ...to };
    for (let i = 0; i < 400 && circleBlocked(grid, p.x, p.y, radius); i++) p = { x: p.x - dx * 0.02, y: p.y - dy * 0.02 };
    to = p;
  }
  return { pos: to, moved: Math.hypot(to.x - pos.x, to.y - pos.y) > 1e-4, done };
}

/** 한 틱 이동(서버 Sim과 같은 규칙) */
export function stepMove(grid: Grid, pos: Vec2, radius: number, moveSpeed: number, input: Vec2): { pos: Vec2; moved: boolean; dir: number | null } {
  const m = clampLen(input, 1);
  if (len(m) <= 0.05) return { pos, moved: false, dir: null };
  const speed = moveSpeed * TICK_DT;
  const next = moveCircle(grid, pos, radius, m.x * speed, m.y * speed);
  return { pos: next, moved: Math.hypot(next.x - pos.x, next.y - pos.y) > 1e-4, dir: angleOf(m) };
}

/**
 * 넉백 상태(서버 action과 같은 값).
 * 서버는 넉백 중 이동 입력을 무시하지만, 예측은 입력 이동을 그대로 두고 밀려나는 것만 얹는다. 입력까지 버리면
 * 화면에서 앞서 가 있던 거리(왕복 지연만큼)가 한꺼번에 사라져 뒤로 빨려 들어가 보인다(기절·속박 중 처리와 같은 원리)
 */
export type Knock = Extract<NonNullable<Fighter['action']>, { kind: 'knockback' }>;

export class Predictor {
  /** 예측한 현재 위치(active일 때만 의미 있음) */
  pos: Vec2 = { x: 0, y: 0 };
  facing = 0;
  moving = false;
  /** 예측이 내 캐릭터를 움직이는 중인가 */
  active = false;
  /** 서버가 아직 처리하지 않은(ack 안 된) 입력 */
  readonly pending: PendingInput[] = [];
  private readonly radius: number;
  private readonly moveSpeed: number;
  private readonly fighterId: FighterId;
  /** 진화한 파이터인가(VOLLEY 이동속도 +13%, GRIZZLE 궁극기 뒤 +20%: src/game/evolution.ts effectiveMoveSpeed) */
  private readonly evolved: boolean;
  /** 마지막 서버 상태의 GRIZZLE 이동속도 증가 끝 틱과, 그 snap의 틱(없으면 시간제 증가는 예측하지 않는다) */
  private boostUntil: number | undefined;
  /** 마지막 서버 상태에서 진화 ARCADE 기계 영역 안이라 이동 속도 +25%를 받는가(아군 누구나, 진화 여부와 무관) */
  private arcadeSpeed = false;
  /** 마지막 서버 상태에서 SLUGGER 풀 스매시가 장전됐는가(이동 속도 +12%) */
  private smashReady = false;
  /** 마지막 서버 상태의 COG 단계(1단계부터 이동 속도 증가) */
  private cogStage = 0;
  /** 마지막 서버 상태의 KETTLE 온도(이동 속도) */
  private heat = 0;
  /** DOZE 구름 위에서 미끄러지는 중이면 그 상태(서버 값에서 이어서 예측) */
  private slip: Slip | undefined;
  /** 마지막 서버 상태의 VOLTA 질주 */
  private haste: { hasteUntilTick: number; hasteMult: number } | undefined;
  /** 마지막 서버 상태의 KINGER 변신·모으기(이동 속도) */
  private morphId: FighterId | undefined;
  private charging = false;
  private serverTick: number | undefined;
  /** 마지막 서버 상태가 연사(burst)·돌진 중이면 방향은 서버 값을 따른다 */
  private lockFacing = false;
  /** 돌진 예측 중이면 그 상태(이동 입력은 무시하고 틱마다 돌진이 진행) */
  private dash: DashState | null = null;
  /** 넉백 중이면 그 상태 */
  private knock: Knock | null = null;
  /** 기절·속박이 끝나는 틱(그 전 틱의 이동 입력은 서버가 버린다) */
  private heldUntil = 0;
  /** 가장 최근 입력이 기절·속박에 걸려 버려졌는가 */
  held = false;
  /** VELIKA 서버 권위 이동 예측 중이면 그 상태 */
  private hook: HookMove | null = null;

  constructor(
    private readonly grid: Grid,
    fighterId: FighterId,
    radius: number,
    /** false면 돌진을 예측하지 않고 서버 상태를 그린다(수정 전 동작, 측정 비교용) */
    private readonly predictDash = true,
    evolved = false,
  ) {
    this.radius = radius;
    this.moveSpeed = getFighter(fighterId).moveSpeed;
    this.fighterId = fighterId;
    this.evolved = evolved;
  }

  /** 서버가 그 틱에 쓰는 이동속도(진화 반영, 둔화 제외). tick = 그 입력이 서버에서 처리될 틱 */
  private speedAt(tick: number | undefined): number {
    if (!this.evolved && !this.arcadeSpeed && !this.smashReady && !this.cogStage && !this.heat && this.haste === undefined && !this.charging) return this.moveSpeed;
    return effectiveMoveSpeed({ fighterId: this.fighterId, evolved: this.evolved, ...(this.smashReady ? { smashReady: true } : {}), ...(this.cogStage ? { cogStage: this.cogStage } : {}), ...(this.heat ? { heat: this.heat } : {}), ...(this.haste ?? {}), ...(this.morphId ? { morph: { id: this.morphId } } : {}), ...(this.charging ? { soulCharge: {} } : {}), ...(this.arcadeSpeed ? { arcadeSpeed: true } : {}), ...(this.boostUntil !== undefined ? { speedBoostUntilTick: this.boostUntil } : {}) }, this.moveSpeed, tick);
  }

  /** 아직 서버가 처리하지 않은 i번째 입력(0부터)이 처리될 틱 추정 */
  private tickOf(i: number): number | undefined {
    return this.serverTick === undefined ? undefined : this.serverTick + 1 + i;
  }

  reset() {
    this.pending.length = 0;
    this.active = false;
    this.moving = false;
    this.dash = null;
    this.hook = null;
    this.knock = null;
    this.heldUntil = 0;
    this.held = false;
    this.boostUntil = undefined;
    this.arcadeSpeed = false;
    this.smashReady = false;
    this.cogStage = 0;
    this.heat = 0;
    this.slip = undefined;
    this.morphId = undefined;
    this.charging = false;
    this.haste = undefined;
    this.serverTick = undefined;
  }

  /** 지금 돌진을 예측하고 있는가 */
  get dashing(): boolean {
    return this.dash !== null || this.hook !== null;
  }

  /** 구름 위면 미끄러진 이동, 아니면 입력 그대로 */
  private slide(move: Vec2): Vec2 {
    if (!this.slip) return move;
    this.slip = slipStep(this.slip, clampLen(move, 1), this.slip.turn, TICK_DT);
    return this.slip;
  }

  /** T틱에 기절·속박으로 이동 입력이 버려지는가 */
  private heldAt(T: number | undefined): boolean {
    return T !== undefined && T < this.heldUntil;
  }

  /** T틱이 넉백 중이면 밀려난 만큼 더 옮긴 위치 */
  private knockStep(pos: Vec2, T: number | undefined): Vec2 {
    const k = this.knock;
    if (!k || T === undefined || T > k.untilTick) return pos;
    return knockMove(this.grid, pos, this.radius, k);
  }

  /** 이번 틱 입력을 보냈다: 기록하고 바로 움직인다 */
  applyLocal(seq: number, move: Vec2) {
    this.pending.push({ seq, move });
    // 서버가 오래 답하지 않을 때 무한히 쌓이지 않게(약 4초)
    if (this.pending.length > 120) this.pending.shift();
    if (!this.active) return;
    this.held = false;
    if (this.hook) {
      const T = this.tickOf(this.pending.length - 1);
      const r = stepHookMove(this.grid, this.pos, this.radius, this.hook, T);
      this.pos = r.pos;
      this.moving = r.moved;
      this.hook = r.next;
      if (!r.free) return;
    }
    if (this.dash) {
      const r = stepDashTick(this.grid, this.pos, this.radius, this.dash);
      this.pos = r.pos;
      this.moving = r.moved;
      if (r.done) this.dash = null;
      return;
    }
    if (this.heldAt(this.tickOf(this.pending.length - 1))) {
      this.held = true;
      this.pos = this.knockStep(this.pos, this.tickOf(this.pending.length - 1));
      this.moving = false;
      return;
    }
    const r = stepMove(this.grid, this.pos, this.radius, this.speedAt(this.tickOf(this.pending.length - 1)), this.slide(move));
    this.pos = this.knockStep(r.pos, this.tickOf(this.pending.length - 1));
    this.moving = r.moved;
    if (r.dir !== null && !this.lockFacing) this.facing = r.dir;
  }

  /**
   * 서버 snap 도착. ack까지 처리됐다. server = snap 속 내 파이터.
   * 돌려주는 값: 보정 전후 예측 위치 차이(보정량). 예측을 새로 시작하거나 멈췄으면 null.
   */
  reconcile(ack: number, server: Fighter | undefined, tick?: number): Vec2 | null {
    this.serverTick = tick;
    this.boostUntil = server?.speedBoostUntilTick;
    this.arcadeSpeed = !!server?.arcadeSpeed;
    this.smashReady = !!server?.smashReady;
    this.cogStage = server?.cogStage ?? 0;
    this.heat = server?.heat ?? 0;
    this.slip = server?.slip;
    this.morphId = server?.morph?.id;
    this.charging = !!server?.soulCharge;
    this.haste = server?.hasteUntilTick !== undefined ? { hasteUntilTick: server.hasteUntilTick, hasteMult: server.hasteMult ?? 1 } : undefined;
    while (this.pending.length && this.pending[0]!.seq <= ack) this.pending.shift();
    const wasActive = this.active;
    const before = { ...this.pos };
    this.held = false;
    if (!isPredictable(server, this.predictDash, tick)) {
      this.active = false;
      this.moving = false;
      this.dash = null;
      this.hook = null;
      this.knock = null;
      return null;
    }
    let dash = dashStateOf(server);
    let hook = hookMoveOf(server, tick, this.fighterId);
    this.lockFacing = server.action?.kind === 'burst' || (server.flame !== undefined && tick !== undefined && tick - server.flame.lastTick <= 2) || dash !== null || hook !== null;
    this.heldUntil = Math.max(server.stunnedUntilTick ?? 0, server.rootedUntilTick ?? 0);
    this.held = !dash && !hook && tick !== undefined && this.heldAt(tick + 1);
    let p = { ...server.pos };
    let facing = server.facing;
    let moving = server.moving;
    this.knock = server.action?.kind === 'knockback' ? server.action : null;
    for (const [i, inp] of this.pending.entries()) {
      if (hook) {
        const r = stepHookMove(this.grid, p, this.radius, hook, this.tickOf(i));
        p = r.pos;
        moving = r.moved;
        hook = r.next;
        if (!r.free) continue;
      }
      if (dash) {
        // 돌진 중에는 서버가 이동 입력을 무시하고 틱마다 돌진만 진행한다
        const r = stepDashTick(this.grid, p, this.radius, dash);
        p = r.pos;
        moving = r.moved;
        if (r.done) dash = null;
        continue;
      }
      this.held = this.heldAt(this.tickOf(i));
      if (this.held) {
        p = this.knockStep(p, this.tickOf(i));
        moving = false;
        continue;
      }
      const r = stepMove(this.grid, p, this.radius, this.speedAt(this.tickOf(i)), this.slide(inp.move));
      p = this.knockStep(r.pos, this.tickOf(i));
      moving = r.moved;
      if (r.dir !== null && !this.lockFacing) facing = r.dir;
    }
    this.dash = dash;
    this.hook = hook;
    this.pos = p;
    this.facing = facing;
    this.moving = moving;
    this.active = true;
    return wasActive ? { x: p.x - before.x, y: p.y - before.y } : null;
  }
}
