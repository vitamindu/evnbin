/**
 * 내 캐릭터 이동 예측과 보정. Network 담당. DOM·Three.js import 금지(단위 테스트에서 그대로 쓴다).
 *
 * - 입력을 보낼 때마다(틱마다) 같은 규칙(moveCircle)으로 바로 움직인다.
 * - 서버 snap이 오면: ack 이하 입력은 버리고, 서버 위치에서 남은 입력을 다시 적용한다(보정).
 * - 서버에서 내가 돌진 중이면 돌진도 같은 규칙으로 예측한다: snap의 돌진 상태(방향·남은 거리·속도)에서 시작해
 *   아직 서버가 처리하지 않은 입력 수만큼 틱을 더 진행한다(돌진 중에는 이동 입력을 무시). 예측하지 않으면 돌진이 끝나는
 *   순간 서버 위치로 되감기고 보간 지연만큼 늦게 그려져서 끊겨 보인다(docs/03 §돌진이 끊기던 문제).
 * - 서버에서 내가 점프·넉백 중이거나 죽어 있으면 예측하지 않는다(active=false, 서버 상태를 그린다).
 *
 * 이동 규칙은 src/game/sim.ts stepFighter의 이동 부분과 같아야 한다:
 *   move = clampLen(input.move, 1); len > 0.05 이면 moveCircle(grid, pos, r, move × moveSpeed × TICK_DT)
 */
import { getFighter, type FighterId } from '../data/fighters';
import { effectiveMoveSpeed } from '../game/evolution';
import { shotSpec } from '../game/sim';
import { TICK_DT, type Fighter, type FighterAction, type Vec2 } from '../game/types';
import { angleOf, clampLen, len } from '../game/vec';
import { Tile, circleBlocked, moveCircle, type Grid } from '../game/world';

export interface PendingInput {
  seq: number;
  move: Vec2;
}

type DashAction = Extract<FighterAction, { kind: 'dash' | 'chainDash' | 'queenDash' }>;

export function isDashAction(a: FighterAction | null | undefined): a is DashAction {
  return !!a && (a.kind === 'dash' || a.kind === 'chainDash' || a.kind === 'queenDash');
}

/** 서버 상태에서 이어서 예측할 수 있는가(일반 이동 또는 돌진) */
export function isPredictable(f: Fighter | undefined, predictDash = true, tick?: number): f is Fighter {
  // VELIKA: 벽에 붙어 있는 동안은 이동 입력이 무시되므로 예측하지 않는다(서버 위치 그대로). 갈고리 비행·끌려가기·E2 돌진·R 도약은 action이 있어 이미 제외
  if (f && tick !== undefined && (f.hookAttachedUntilTick ?? 0) > tick) return false;
  return !!f && f.alive && (f.action === null || f.action.kind === 'burst' || (predictDash && isDashAction(f.action)));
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
}

export function dashStateOf(f: Fighter): DashState | null {
  const a = f.action;
  if (!isDashAction(a)) return null;
  if (a.kind === 'chainDash') return { dir: a.dir, remaining: a.remaining, speed: a.speed, waterWalk: false, breaksWalls: false, passWall: false, queen: false };
  if (a.kind === 'queenDash') return { dir: a.dir, remaining: a.remaining, speed: a.speed, waterWalk: false, breaksWalls: false, passWall: !!a.passWall, queen: true };
  const spec = shotSpec(getFighter(f.fighterId), a.isSuper ?? true, a.superSourceId);
  return { dir: a.dir, remaining: a.remaining, speed: a.speed, waterWalk: !!spec.waterWalk, breaksWalls: !!spec.breaksWalls, passWall: false, queen: false };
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
  private serverTick: number | undefined;
  /** 마지막 서버 상태가 연사(burst)·돌진 중이면 방향은 서버 값을 따른다 */
  private lockFacing = false;
  /** 돌진 예측 중이면 그 상태(이동 입력은 무시하고 틱마다 돌진이 진행) */
  private dash: DashState | null = null;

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
    if (!this.evolved && !this.arcadeSpeed) return this.moveSpeed;
    return effectiveMoveSpeed({ fighterId: this.fighterId, evolved: this.evolved, ...(this.arcadeSpeed ? { arcadeSpeed: true } : {}), ...(this.boostUntil !== undefined ? { speedBoostUntilTick: this.boostUntil } : {}) }, this.moveSpeed, tick);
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
    this.boostUntil = undefined;
    this.arcadeSpeed = false;
    this.serverTick = undefined;
  }

  /** 지금 돌진을 예측하고 있는가 */
  get dashing(): boolean {
    return this.dash !== null;
  }

  /** 이번 틱 입력을 보냈다: 기록하고 바로 움직인다 */
  applyLocal(seq: number, move: Vec2) {
    this.pending.push({ seq, move });
    // 서버가 오래 답하지 않을 때 무한히 쌓이지 않게(약 4초)
    if (this.pending.length > 120) this.pending.shift();
    if (!this.active) return;
    if (this.dash) {
      const r = stepDashTick(this.grid, this.pos, this.radius, this.dash);
      this.pos = r.pos;
      this.moving = r.moved;
      if (r.done) this.dash = null;
      return;
    }
    const r = stepMove(this.grid, this.pos, this.radius, this.speedAt(this.tickOf(this.pending.length - 1)), move);
    this.pos = r.pos;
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
    while (this.pending.length && this.pending[0]!.seq <= ack) this.pending.shift();
    const wasActive = this.active;
    const before = { ...this.pos };
    if (!isPredictable(server, this.predictDash, tick)) {
      this.active = false;
      this.moving = false;
      this.dash = null;
      return null;
    }
    let dash = dashStateOf(server);
    this.lockFacing = server.action?.kind === 'burst' || dash !== null;
    let p = { ...server.pos };
    let facing = server.facing;
    let moving = server.moving;
    for (const [i, inp] of this.pending.entries()) {
      if (dash) {
        // 돌진 중에는 서버가 이동 입력을 무시하고 틱마다 돌진만 진행한다
        const r = stepDashTick(this.grid, p, this.radius, dash);
        p = r.pos;
        moving = r.moved;
        if (r.done) dash = null;
        continue;
      }
      const r = stepMove(this.grid, p, this.radius, this.speedAt(this.tickOf(i)), inp.move);
      p = r.pos;
      moving = r.moved;
      if (r.dir !== null && !this.lockFacing) facing = r.dir;
    }
    this.dash = dash;
    this.pos = p;
    this.facing = facing;
    this.moving = moving;
    this.active = true;
    return wasActive ? { x: p.x - before.x, y: p.y - before.y } : null;
  }
}
