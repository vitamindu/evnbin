import { getFighter } from '../data/fighters';
import { attackDefOf, effectiveAttackRange, superUsable } from './evolution';
import { nearestVisibleEnemy } from './aim';
import { isHittable } from './status';
import { isVisibleTo } from './visibility';
import type { Sim } from './sim';
import { TICK_DT, type Aim, type EntityId, type Fighter, type FighterInput, type Unit, type Vec2 } from './types';
import { Tile, circleBlocked, hasLineOfSight } from './world';
import { probeHook } from './sim';
import { BALL_RADIUS } from './rules';

/**
 * 봇 조종. Gameplay 담당. 서버(빈자리 채우기)와 오프라인 모두에서 쓴다.
 *
 * botInput(sim, id)는 그 틱에 봇 파이터가 낼 입력을 돌려준다. 결정적이다: 난수는 sim.rng만 쓰고,
 * 틱 사이 기억(표적·반응 지연·옆걸음·끼임)은 Sim 인스턴스별로 이 모듈 안에 둔다.
 * 같은 시드·같은 호출 순서면 같은 결과. 매 틱 봇마다 유닛 수의 제곱 정도 계산(6명 기준 가볍다).
 *
 * 행동
 * - 표적: 가장 가까운 보이는(수풀 규칙) 맞힐 수 있는 적. 표적이 바뀌면 잠깐(반응 지연) 쏘지 않는다.
 * - 거리: 기본 공격 사거리의 KEEP_RANGE배를 유지(근거리 캐릭터는 붙고, 저격수는 떨어진다). 좌우로 조금씩 옆걸음.
 *   시야가 막혔으면 다가가며 각을 찾는다. 보이는 적이 없으면 맵 가운데 ↔ 상대 출발 지점을 오간다.
 * - 공격: 사거리 안 + 시야가 트였으면, 표적 방향(조준 흔들림 포함)으로. 공격 사이에 잠깐 쉰다.
 * - 궁극기: 게이지가 차면 쓸모 있을 때 쓴다. leap은 체력이 낮고 적이 가까울 때 적 반대쪽으로(내려찍기 leap은 사거리 안의 표적 위로),
 *   dash는 표적 쪽으로, 나머지(산탄·연사 등)는 궁극기 사거리 안의 표적 쪽으로.
 *   치유 공명파(TUNER)는 사거리 안 아군(자신 포함)이 체력 PULSE_HP 미만일 때(적이 안 보여도) 아군 쪽으로, 방패(BASTION)는 적이 가까이 왔을 때, 포탑(SPARK)은 적이 포탑 사거리 근처에 시야가 트였을 때 쓴다.
 *   덫(SNARE)은 적이 통로·수풀 입구 근처에 시야가 트여 있을 때 적 진행 방향 TRAP_LEAD칸 앞에 깐다(기본 공격은 근중거리 KEEP_RANGE_FAN 유지).
 *   MITE: 폭탄은 적이 가는 쪽 MINE_LEAD칸 앞에 벽 너머로 던지고, 머리(궁극기)는 머리가 있고 적이 HEAD_TRIGGER_DIST칸 안일 때 던진다. ARCADE: 기계(궁극기)는 적 쪽 CABINET_FORWARD칸 앞에 세운다.
 *   VELIKA: 기본 공격은 바깥 고리(KEEP_RANGE_DUELIST)를 노려 평타로 견제하고, 갈고리(E)는 표적 쪽으로 붙을 벽이 있을 때 접근용으로 쓰고 벽에 붙으면 바로 E2로 표적에게 돌진,
 *   강화 평타(Q1·Q2)는 사거리 안이면 바로, 궁극기(R)는 체력이 낮거나(CAGE_HP) 고립된(CAGE_ISOLATION칸 안에 다른 적이 없는) 적에게 쓴다. CHAINER가 복사한 R도 같은 조건.
 * - 후퇴: 체력이 RETREAT_HP 미만이면 출발 지점으로 돌아가 회복(RECOVERED_HP까지). 그동안은 가까운 적만 쏜다.
 * - 파이터 볼: 공이 놓여 있으면 팀마다 공에 가장 가까운 봇 하나가 주우러 간다(나머지는 평소대로 싸운다).
 *   공을 들면 상대 골대로 가서 BALL_SHOOT_DIST 안에서 길이 트이면 차고(게이지가 차 있으면 강슛), 적이 BALL_PRESSURE_DIST 안이면 앞으로 차 낸다.
 *   상대가 들고 있으면 운반자를 쫓아가 공격한다.
 * - 벽: 가려는 방향 앞이 막혔으면 조금씩 꺾어 본다. 그래도 몇 틱 동안 못 움직이면 옆으로 비켜 간다.
 */

/** 기본 공격 사거리의 이 비율 거리를 유지한다 */
export const KEEP_RANGE = 0.7;
/** 유지 거리 ± 이만큼(타일)은 다가가지도 물러나지도 않는다 */
export const RANGE_BAND = 0.6;
/** 옆걸음 비중(앞뒤 이동 1 대비) */
const STRAFE_WEIGHT = 0.45;
const STRAFE_MIN_TICKS = 25;
const STRAFE_MAX_TICKS = 60;
/** 표적을 새로 잡은 뒤 쏘기까지(틱) */
export const REACT_MIN_TICKS = 6;
export const REACT_MAX_TICKS = 12;
/** 공격 사이 쉬는 시간(틱) */
const ATTACK_GAP_MIN_TICKS = 8;
const ATTACK_GAP_MAX_TICKS = 18;
/** 조준 흔들림(라디안, ±) */
export const AIM_JITTER = 0.08;
/** 이 체력 비율 미만이면 후퇴, RECOVERED_HP 이상이면 다시 싸운다 */
export const RETREAT_HP = 0.3;
export const RECOVERED_HP = 0.85;
/** 후퇴 중에는 이 사거리 비율 안의 적만 쏜다 */
export const SELF_DEFENSE = 0.5;
/** leap 궁극기: 체력이 이 비율 미만이고 적이 사거리 안이면 도망친다 */
export const LEAP_HP = 0.4;
/** 움직이려 했는데 기대 이동의 STUCK_RATIO보다 덜 움직인 틱이 STUCK_TICKS번 이어지면 끼인 것 */
const STUCK_RATIO = 0.25;
export const STUCK_TICKS = 6;
export const SIDESTEP_TICKS = 15;
/**
 * 벽 피하기: 이만큼 앞(타일)을 미리 보고, 막혔으면 이 각도들로 꺾어 본다.
 * 한쪽(steerSign)으로 정하면 그쪽 각도를 모두 먼저 시도해서 벽을 따라 한 방향으로 돈다(좌우로 흔들리지 않게).
 */
const PROBE = 0.6;
const STEER_OFFSETS = [0.5, 1.0, 1.5, 2.0, 2.6];
// ── 크리스탈 러시 ──
/** 이 수 이상 들고 체력이 CAREFUL_HP 미만이면 출발 지점으로 물러난다 */
export const CAREFUL_CARRY = 3;
export const CAREFUL_HP = 0.6;
/** 이 거리 안의 보이는 적 운반자는 가장 가까운 적보다 먼저 노린다 */
export const CHASE_CARRIER_DIST = 12;
/** 표적이 사거리 + 이만큼보다 멀면 싸우러 가지 않고 바닥 크리스탈을 주우러 간다 */
export const ENGAGE_MARGIN = 2;
/** 우리 팀 카운트다운 중 운반자가 아닌 봇은 가장 가까운 우리 운반자 이 거리 안에 머문다 */
export const ESCORT_DIST = 2.5;

// ── 파이터 볼 ──
/** 공을 든 봇: 상대 골대 가운데까지 이 거리 안이고 길이 트였으면 찬다 */
export const BALL_SHOOT_DIST = 6;
/** 공을 든 봇: 적이 이 거리 안이면 앞(상대 골대 쪽)으로 차 낸다 */
export const BALL_PRESSURE_DIST = 1.8;

// ── SNARE ──
/** 부채꼴 순차 사격(burstFan)은 가까울수록 강하다: 유지 거리를 기본 공격 사거리의 이 비율로 */
export const KEEP_RANGE_FAN = 0.5;
/** 덫: 적 진행 방향 이만큼(타일) 앞에 깐다 */
export const TRAP_LEAD = 1.5;

// ── MITE · ARCADE ──
/** 폭탄(MITE 평타): 적이 바라보는(가는) 방향 이만큼(타일) 앞에 던진다 */
export const MINE_LEAD = 1.2;
/** 머리(MITE 궁극기): 적이 이 거리(타일) 안일 때 던진다 */
export const HEAD_TRIGGER_DIST = 6;
/** 기계(ARCADE 궁극기): 적 쪽으로 이만큼(타일) 앞에 세워 아군 싸움터를 덮는다 */
export const CABINET_FORWARD = 2;

// ── VELIKA ──
/** 근접 결투사형(바깥 고리 1.6~2.5칸을 노린다): 유지 거리를 기본 공격 사거리의 이 비율로 */
export const KEEP_RANGE_DUELIST = 0.8;
/** R(구속 영역): 표적 체력이 이 비율 미만이면 쓴다 */
export const CAGE_HP = 0.7;
/** R: 표적 둘레 이 거리(타일) 안에 다른 보이는 적이 없으면 고립된 것으로 보고 쓴다 */
export const CAGE_ISOLATION = 3.5;
/** E1: 갈고리를 던져 볼 표적 거리 범위(이보다 가까우면 그냥 때린다) */
const HOOK_MIN_DIST = 2.5;
const HOOK_MAX_DIST = 7;
/** E1 방향 후보: 표적 방향에서 이만큼(라디안)씩 벌려 가며 붙을 벽을 찾는다 */
const HOOK_OFFSETS = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05];

/** 웨이포인트에 이만큼 가까우면 다음으로 */
const WAYPOINT_REACHED = 1.5;

interface BotMemory {
  targetId: EntityId | null;
  /** 이 틱부터 공격 가능(반응 지연) */
  reactTick: number;
  nextAttackTick: number;
  strafeSign: 1 | -1;
  strafeUntil: number;
  retreating: boolean;
  lastPos: Vec2;
  /** 지난 틱에 낸 이동 입력 크기 */
  lastMoveLen: number;
  stuck: number;
  sidestepUntil: number;
  sidestepDir: number;
  /** 벽 피하기에서 먼저 꺾어 볼 쪽(흔들리지 않게 유지) */
  steerSign: 1 | -1;
  /** 보이는 적이 없을 때 오가는 지점 번호(0 = 맵 가운데, 1 = 상대 출발 지점) */
  waypoint: number;
}

const memories = new WeakMap<Sim, Map<EntityId, BotMemory>>();

function memoryOf(sim: Sim, f: Fighter): BotMemory {
  let all = memories.get(sim);
  if (!all) {
    all = new Map();
    memories.set(sim, all);
  }
  let m = all.get(f.id);
  if (!m) {
    m = {
      targetId: null,
      reactTick: 0,
      nextAttackTick: 0,
      strafeSign: 1,
      strafeUntil: 0,
      retreating: false,
      lastPos: { ...f.pos },
      lastMoveLen: 0,
      stuck: 0,
      sidestepUntil: 0,
      sidestepDir: 0,
      steerSign: f.id % 2 === 0 ? 1 : -1,
      waypoint: 0,
    };
    all.set(f.id, m);
  }
  return m;
}

const IDLE: FighterInput = { move: { x: 0, y: 0 } };

function randInt(sim: Sim, min: number, max: number): number {
  return min + Math.floor(sim.rng.next() * (max - min + 1));
}

function dirTo(from: Vec2, to: Vec2): Vec2 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const l = Math.sqrt(dx * dx + dy * dy);
  return l > 1e-9 ? { x: dx / l, y: dy / l } : { x: 0, y: 0 };
}

const dist = (a: Vec2, b: Vec2) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** 표적 방향 단위 벡터를 조준 흔들림만큼 돌린 조준값(길이 ratio) */
function jitteredAim(sim: Sim, from: Vec2, to: Vec2, ratio = 1): Aim {
  const a = Math.atan2(to.y - from.y, to.x - from.x) + (sim.rng.next() * 2 - 1) * AIM_JITTER;
  const r = Math.max(0.05, Math.min(1, ratio));
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

/** 보이는 적이 없을 때 가는 곳: 맵 가운데 ↔ 상대 팀 출발 지점 평균 */
function roamGoal(sim: Sim, f: Fighter, m: BotMemory): Vec2 {
  const center = { x: sim.grid.width / 2, y: sim.grid.height / 2 };
  const spawns = sim.grid.teamSpawns[f.team === 0 ? 1 : 0];
  let enemyHome = center;
  if (spawns.length) {
    let sx = 0;
    let sy = 0;
    for (const s of spawns) {
      sx += s.x;
      sy += s.y;
    }
    enemyHome = { x: sx / spawns.length, y: sy / spawns.length };
  }
  const goal = m.waypoint === 0 ? center : enemyHome;
  if (dist(f.pos, goal) < WAYPOINT_REACHED) {
    m.waypoint = 1 - m.waypoint;
    return m.waypoint === 0 ? center : enemyHome;
  }
  return goal;
}

/** 크리스탈 러시: 보이는 적 운반자 중 가장 많이 든(같으면 가까운) 유닛(CHASE_CARRIER_DIST 안) */
function enemyCarrier(sim: Sim, f: Fighter): Fighter | null {
  let best: Fighter | null = null;
  let bestN = 0;
  let bestD = Infinity;
  for (const u of sim.units) {
    if (u.type !== 'fighter' || u.team === f.team || !isHittable(u) || !(u.crystals! > 0)) continue;
    const d = dist(f.pos, u.pos);
    if (d > CHASE_CARRIER_DIST || !isVisibleTo(sim, u, f.team)) continue;
    if (u.crystals! > bestN || (u.crystals === bestN && d < bestD)) {
      best = u;
      bestN = u.crystals!;
      bestD = d;
    }
  }
  return best;
}

/**
 * 크리스탈 러시에서 싸울 상대가 가깝지 않을 때 갈 곳:
 * 우리 카운트다운 중이면 가장 가까운 우리 운반자 곁, 아니면 가장 가까운 바닥 크리스탈, 없으면 생성 지점.
 * 갈 곳이 없으면 null(평소 행동).
 */
function crystalErrand(sim: Sim, f: Fighter, ourCountdown: boolean): Vec2 | null {
  if (ourCountdown) {
    let best: Fighter | null = null;
    let bd = Infinity;
    for (const u of sim.units) {
      if (u.type !== 'fighter' || u.id === f.id || u.team !== f.team || !u.alive || !(u.crystals! > 0)) continue;
      const d = dist(f.pos, u.pos);
      if (d < bd) {
        best = u;
        bd = d;
      }
    }
    if (best) return bd > ESCORT_DIST ? best.pos : null;
  }
  let near: Vec2 | null = null;
  let nd = Infinity;
  for (const c of sim.crystals) {
    const d = dist(f.pos, c.pos);
    if (d < nd) {
      near = c.pos;
      nd = d;
    }
  }
  if (near) return near;
  const spawn = sim.grid.crystalSpawns[0];
  return spawn && dist(f.pos, spawn) > WAYPOINT_REACHED ? spawn : null;
}

/** 파이터 볼: 팀 f.team에서 살아 있는 파이터 중 공에 가장 가까운 파이터인가(같으면 id가 작은 쪽) */
function isBallChaser(sim: Sim, f: Fighter, ball: Vec2): boolean {
  const mine = dist(f.pos, ball);
  for (const u of sim.units) {
    if (u.type !== 'fighter' || u.id === f.id || u.team !== f.team || !isHittable(u)) continue;
    const d = dist(u.pos, ball);
    if (d < mine || (d === mine && u.id < f.id)) return false;
  }
  return true;
}

/** 공을 든 봇의 입력: 상대 골대로 몰고 가다가 가까우면 찬다 */
function carrierInput(sim: Sim, f: Fighter, m: BotMemory): FighterInput {
  const goal = sim.goalCenter(f.team === 0 ? 1 : 0) ?? { x: sim.grid.width / 2, y: f.team === 0 ? 0 : sim.grid.height };
  let want = dirTo(f.pos, goal);
  if (m.stuck >= STUCK_TICKS) {
    m.steerSign = m.steerSign === 1 ? -1 : 1;
    m.sidestepDir = Math.atan2(want.y, want.x) + m.steerSign * (Math.PI / 2 + (sim.rng.next() - 0.5) * 0.6);
    m.sidestepUntil = sim.tick + SIDESTEP_TICKS;
    m.stuck = 0;
  }
  if (sim.tick < m.sidestepUntil) want = { x: Math.cos(m.sidestepDir), y: Math.sin(m.sidestepDir) };
  const move = steer(sim, f, want, m);
  m.lastMoveLen = Math.sqrt(move.x * move.x + move.y * move.y);
  const input: FighterInput = { move };
  const d = dist(f.pos, goal);
  const clear = d <= BALL_SHOOT_DIST && hasLineOfSight(sim.grid, f.pos, goal, BALL_RADIUS * 0.5);
  let pressed = false;
  for (const u of sim.units) {
    if (u.type === 'fighter' && u.team !== f.team && isHittable(u) && dist(u.pos, f.pos) <= BALL_PRESSURE_DIST) pressed = true;
  }
  if (clear || pressed) {
    const aim = jitteredAim(sim, f.pos, goal);
    if (clear && f.superCharge >= 1) input.super = { aim };
    else input.attack = { aim };
  }
  return input;
}

/** 가려는 방향 앞이 막혔으면 조금씩 꺾어 본다. 다 막혔으면 원래 방향 */
function steer(sim: Sim, f: Fighter, want: Vec2, m: BotMemory): Vec2 {
  const l = Math.sqrt(want.x * want.x + want.y * want.y);
  if (l < 1e-6) return want;
  const base = Math.atan2(want.y, want.x);
  const free = (a: number) => !circleBlocked(sim.grid, f.pos.x + Math.cos(a) * PROBE, f.pos.y + Math.sin(a) * PROBE, f.radius);
  if (free(base)) return want;
  for (const sign of [m.steerSign, m.steerSign === 1 ? -1 : 1] as const) {
    for (const off of STEER_OFFSETS) {
      const a = base + off * sign;
      if (free(a)) {
        m.steerSign = sign;
        return { x: Math.cos(a) * l, y: Math.sin(a) * l };
      }
    }
  }
  return want;
}

/** 치유 공명파(TUNER) 부채꼴 안에 체력이 PULSE_HP 미만인 아군(자신 포함)이 있는가 */
export const PULSE_HP = 0.6;

/**
 * 공명파를 쓸 만한가. 사거리 안 아군(자신 제외) 중 체력 60% 미만인 가장 가까운 아군 쪽 방향을 돌려준다(부채꼴 안에 들어오는 쪽).
 * 아군이 없고 자신만 다쳤으면 바라보는 방향(자신은 시전 순간 치유). 아무도 안 다쳤으면 undefined
 */
function waveAim(sim: Sim, f: Fighter): Vec2 | null | undefined {
  const s = getFighter(f.fighterId).super;
  if (!s.wave) return undefined;
  let best: Fighter | null = null;
  let bestD = Infinity;
  for (const u of sim.units) {
    if (u.type !== 'fighter' || !u.alive || u.team !== f.team || u.id === f.id || u.hp / u.maxHp >= PULSE_HP) continue;
    const d = dist(f.pos, u.pos);
    if (d > s.range + u.radius || d >= bestD) continue;
    best = u;
    bestD = d;
  }
  if (best) return { x: best.pos.x - f.pos.x, y: best.pos.y - f.pos.y };
  return f.hp / f.maxHp < PULSE_HP ? null : undefined;
}

/** pos 주변(3×3 타일)에 통로(마주 보는 두 벽 사이의 한 칸)나 수풀 입구(수풀과 맞닿은 바닥)가 있는가 */
function nearChoke(sim: Sim, pos: Vec2): boolean {
  const g = sim.grid;
  const cx = Math.floor(pos.x);
  const cy = Math.floor(pos.y);
  for (let ty = cy - 1; ty <= cy + 1; ty++) {
    for (let tx = cx - 1; tx <= cx + 1; tx++) {
      if (g.blocksMovement(tx, ty)) continue;
      if (g.get(tx, ty) === Tile.Bush) continue;
      const bush = g.get(tx - 1, ty) === Tile.Bush || g.get(tx + 1, ty) === Tile.Bush || g.get(tx, ty - 1) === Tile.Bush || g.get(tx, ty + 1) === Tile.Bush;
      const sideways = g.blocksProjectile(tx - 1, ty) && g.blocksProjectile(tx + 1, ty);
      const lengthways = g.blocksProjectile(tx, ty - 1) && g.blocksProjectile(tx, ty + 1);
      if (bush || sideways || lengthways) return true;
    }
  }
  return false;
}

/** 궁극기를 지금 쓸 만한가. 쓸 만하면 조준값(null = 자동 조준), 아니면 undefined */
function superAim(sim: Sim, f: Fighter, target: Unit, d: number, los: boolean, retreating: boolean): Aim | undefined {
  const def = getFighter(f.fighterId);
  const s = def.super;
  // CHAINER가 복사한 VELIKA R(구속 영역): 같은 조건으로 쓴다
  if (def.chainKit && f.copiedSuperId) {
    const cs = getFighter(f.copiedSuperId).super;
    if (cs.kind === 'cage') return cageAim(sim, f, target, d, retreating, cs.range);
  }
  switch (s.kind) {
    case 'cage':
      return cageAim(sim, f, target, d, retreating, s.range);
    case 'leap':
      // 내려찍기: 궁극기 사거리 안의 표적 위로 뛰어든다(벽을 넘으므로 시야 무관)
      if (s.slam) return !retreating && d <= s.range ? jitteredAim(sim, f.pos, target.pos, d / s.range) : undefined;
      // 체력이 낮고 적이 가까우면 적 반대쪽으로 끝까지(자동 조준이 그렇게 뛴다)
      return f.hp / f.maxHp < LEAP_HP && d <= def.attack.range ? null : undefined;
    case 'dash':
      return !retreating && d <= s.range * 0.9 && los ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'lob':
    case 'zone':
    case 'barrage':
      // 꿀단지(HIVE): 나나 곁의 아군이 많이 다쳤으면 그쪽에 던진다
      if (s.honey) {
        const hurt = hurtAlly(sim, f, s.range, 0.5, true);
        if (hurt) return hurt.id === f.id ? jitteredAim(sim, f.pos, target.pos, 0.05) : jitteredAim(sim, f.pos, hurt.pos, dist(f.pos, hurt.pos) / s.range);
      }
      // 상공 포격(ORBIT)·큰 플라스크(ALEMBIC)는 지점 조준: 사거리 안의 표적 위로
      return d <= s.range ? jitteredAim(sim, f.pos, target.pos, d / s.range) : undefined;
    case 'wave': {
      // 치유 공명파(TUNER): 다친 아군(자신 포함)이 있을 때만 쓴다. 아군 쪽으로 쏘고, 자신만 다쳤으면 자동 조준
      const a = waveAim(sim, f);
      return a === undefined ? undefined : a === null ? null : jitteredAim(sim, f.pos, { x: f.pos.x + a.x, y: f.pos.y + a.y });
    }
    case 'guard':
      // 방패(BASTION): 적이 가까이(기본 공격 사거리 + 2) 있으면 펼친다
      return d <= def.attack.range + 2 ? null : undefined;
    case 'trap': {
      // 숨은 덫(SNARE): 적이 통로·수풀 입구 근처에 있으면 진행 방향 1~2칸 앞에 깐다
      const t = s.trap;
      if (!t || retreating || !los || d > t.maxAimRange + TRAP_LEAD || !nearChoke(sim, target.pos)) return undefined;
      const lead = { x: Math.cos(target.facing), y: Math.sin(target.facing) };
      const at = { x: target.pos.x + lead.x * TRAP_LEAD, y: target.pos.y + lead.y * TRAP_LEAD };
      return jitteredAim(sim, f.pos, at, dist(f.pos, at) / s.range);
    }
    case 'head':
      // 시한폭탄 머리(MITE): 머리가 있고 적이 가까이 있을 때(쫓아가므로 시야는 필요 없다)
      return !f.headless && !retreating && d <= HEAD_TRIGGER_DIST ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'cabinet': {
      // 오락실 기계(ARCADE): 적과 싸울 만한 거리면 적 쪽 CABINET_FORWARD칸 앞에 세운다
      const c = s.cabinet;
      if (!c || retreating || !los || d > def.attack.range + 1) return undefined;
      const at = { x: f.pos.x + ((target.pos.x - f.pos.x) / Math.max(1e-6, d)) * CABINET_FORWARD, y: f.pos.y + ((target.pos.y - f.pos.y) / Math.max(1e-6, d)) * CABINET_FORWARD };
      return jitteredAim(sim, f.pos, at, CABINET_FORWARD / c.maxAimRange);
    }
    case 'reel':
      // 낚싯바늘(BAIT): 평타가 안 닿는 거리의 적에게 건다
      return !retreating && los && d >= 1.8 && d <= s.range * 0.9 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'pages':
      return los && d <= s.range * 0.9 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'finale':
      // 무대(MASQUE): 적이 달라붙지 않았을 때(벽은 꿰뚫는다)
      return !retreating && d >= 4 && d <= s.range * 0.85 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'drum':
      return !retreating && s.drum && d <= s.drum.radius - 0.5 ? null : undefined;
    case 'wall':
      // 흙벽(KILN): 다쳤거나 물러날 때 쫓아오는 적과 나 사이를 막는다
      return (retreating || f.hp / f.maxHp < 0.7) && los && d >= 2.2 && d <= s.range ? jitteredAim(sim, f.pos, target.pos, Math.min(1, (d * 0.5) / s.range)) : undefined;
    case 'gale':
      return d <= s.range * 0.85 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'bird':
      return d <= s.range ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'cups':
      // 찻잔 병정(KETTLE): 알아서 쫓아가므로 적이 사거리 안이면 바로
      return d <= s.range ? null : undefined;
    case 'rush':
      // 질주(VOLTA): 교전 거리거나 물러날 때
      return retreating || d <= def.attack.range ? null : undefined;
    case 'depot':
      return !retreating && d <= 9 ? jitteredAim(sim, f.pos, target.pos, 0.3) : undefined;
    case 'storm':
      // 모래폭풍(DUNE): 적이 가까우면 자기 주변(적 쪽으로 조금)에 편다
      return d <= def.attack.range + 2 ? jitteredAim(sim, f.pos, target.pos, 0.3) : undefined;
    case 'aura':
      // 향 장막(MIST): 적이 장막 반경 근처까지 오면 편다
      return !retreating && s.aura && d <= s.aura.radius + 1.5 ? null : undefined;
    case 'spin':
      // 회전 베기(BOOMER): 적이 베기 반경 근처(+1.5)까지 붙으면 적 쪽으로 쓴다
      return !retreating && s.spin && d <= s.spin.radius + 1.5 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'battery':
      // 폭탄 포탑(MORTAR): 적이 포탑 사거리 근처에 있으면 적 쪽으로 세운다(벽 너머도 가능)
      return !retreating && s.battery && d <= s.battery.fireRange + 1 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'turret':
      // 자동 포탑(SPARK): 적이 포탑 사거리 근처에 있고 시야가 트였으면 그쪽으로 세운다
      return !retreating && los && s.turret && d <= s.turret.range + 1 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    case 'summon':
      // 골렘(TOTEM): 적이 시야 안 가까이(사거리 + 2) 있으면 그쪽으로 불러낸다
      return !retreating && d <= s.range + 2 ? jitteredAim(sim, f.pos, target.pos) : undefined;
    default:
      return d - target.radius <= s.range * 0.85 && (los || s.breaksWalls) ? jitteredAim(sim, f.pos, target.pos) : undefined;
  }
}

/** 사거리 안에서 체력이 ratio 미만인 우리 팀 파이터 중 가장 다친 사람 */
function hurtAlly(sim: Sim, f: Fighter, range: number, ratio: number, self: boolean): Fighter | null {
  let best: Fighter | null = null;
  for (const u of sim.units) {
    if (u.type !== 'fighter' || !u.alive || u.team !== f.team || (u.id === f.id && !self) || u.hp / u.maxHp >= ratio || dist(f.pos, u.pos) > range) continue;
    if (!best || u.hp / u.maxHp < best.hp / best.maxHp) best = u;
  }
  return best;
}

const aimAt = (from: Vec2, to: Vec2): Aim => dirTo(from, to);

/** VELIKA R: 표적이 사거리 안이고 체력이 낮거나 고립됐을 때만. 조준은 표적 위치(길이 = 거리 비율) */
function cageAim(sim: Sim, f: Fighter, target: Unit, d: number, retreating: boolean, range: number): Aim | undefined {
  if (retreating || d - target.radius > range) return undefined;
  const low = target.hp / target.maxHp < CAGE_HP;
  if (!low) {
    for (const u of sim.units) {
      if (u.id === target.id || u.team === f.team || !isHittable(u) || !isVisibleTo(sim, u, f.team)) continue;
      if (dist(u.pos, target.pos) <= CAGE_ISOLATION) return undefined;
    }
  }
  return jitteredAim(sim, f.pos, target.pos, d / range);
}

/** VELIKA: 강화 평타(Q1·Q2, R 직후 Q2)가 켜져 있는가(탄창 없이 나간다) */
function strikeReady(f: Fighter, tick: number): boolean {
  return !!f.cageQ2 || ((f.empowerLeft ?? 0) > 0 && tick < (f.empowerUntilTick ?? 0));
}

/** VELIKA E1: 표적 쪽으로 붙을 벽이 있는 방향(조준값). 벽에 붙으면 표적에 0.5칸 이상 가까워져야 한다. 없으면 undefined */
function hookAim(sim: Sim, f: Fighter, target: Unit, range: number, d: number): Aim | undefined {
  const base = Math.atan2(target.pos.y - f.pos.y, target.pos.x - f.pos.x);
  for (const off of HOOK_OFFSETS) {
    const a = base + off;
    const p = probeHook(sim.grid, f.pos, a, range, f.radius);
    if (p.hit && dist(p.dest, target.pos) < d - 0.5) return { x: Math.cos(a), y: Math.sin(a) };
  }
  return undefined;
}

/**
 * VELIKA 전투(단순): 벽에 붙었으면 바로 E2(표적 쪽) > 강화 평타가 켜져 있고 사거리 안이면 Q > 표적이 적당히 멀고 붙을 벽이 있으면 E1 > (나머지는 일반 평타·R).
 * input을 채우면 true.
 */
function velikaCombat(sim: Sim, f: Fighter, def: ReturnType<typeof getFighter>, m: BotMemory, target: Unit, d: number, los: boolean, input: FighterInput): boolean {
  const kit = def.hookKit!;
  const tick = sim.tick;
  if ((f.hookAttachedUntilTick ?? 0) > tick) {
    input.skill = { aim: aimAt(f.pos, target.pos) };
    return true;
  }
  if (strikeReady(f, tick) && los && d - f.radius - target.radius <= kit.strike.kickRange * 0.9) {
    input.attack = { aim: jitteredAim(sim, f.pos, target.pos) };
    return true;
  }
  if (!m.retreating && tick >= (f.hookReadyTick ?? 0) && (f.rootedUntilTick ?? 0) <= tick && d >= HOOK_MIN_DIST && d <= HOOK_MAX_DIST) {
    const aim = hookAim(sim, f, target, kit.hookRange, d);
    if (aim) {
      input.skill = { aim };
      return true;
    }
  }
  return false;
}

/** KARIA R: 앞(표적 방향) SHOCKWAVE_WALL_DIST 안에 벽이 있고 그 사이 충격파 길(폭)에 보이는 적이 있는가 */
function kariaShockwaveReady(sim: Sim, f: Fighter, target: Unit, width: number, range: number): boolean {
  const dir = dirTo(f.pos, target.pos);
  if (dir.x === 0 && dir.y === 0) return false;
  let wall = Infinity;
  for (let t = 0.25; t <= range + 1e-9; t += 0.25) {
    const side = [0, 1, -1].some((o) => {
      const off = (o * width) / 2;
      const x = f.pos.x + dir.x * t - dir.y * off;
      const y = f.pos.y + dir.y * t + dir.x * off;
      return sim.grid.blocksProjectile(Math.floor(x), Math.floor(y));
    });
    if (side) {
      wall = t;
      break;
    }
  }
  if (wall === Infinity) return false;
  for (const u of sim.units) {
    if (u.team === f.team || !isHittable(u) || !isVisibleTo(sim, u, f.team)) continue;
    const rx = u.pos.x - f.pos.x;
    const ry = u.pos.y - f.pos.y;
    const along = rx * dir.x + ry * dir.y;
    const side = Math.abs(-rx * dir.y + ry * dir.x);
    if (along > 0 && along <= wall && side <= width / 2 + u.radius) return true;
  }
  return false;
}

/**
 * KARIA 전투(단순): R(벽 앞 일직선 적) > 처형 창 안 Q > 적이 E 사거리 안이고 쿨 끝났으면 스킬(E) > 사거리 안이면 Q.
 * W는 쓰지 않는다. input을 채우면 true.
 */
function kariaCombat(sim: Sim, f: Fighter, def: ReturnType<typeof getFighter>, m: BotMemory, target: Unit, d: number, los: boolean, input: FighterInput): boolean {
  const kit = def.elementKit!;
  const tick = sim.tick;
  const sw = def.super.shockwave;
  if (f.superCharge >= 1 && sw && kariaShockwaveReady(sim, f, target, sw.width, def.super.range)) {
    input.super = { aim: aimAt(f.pos, target.pos) };
    return true;
  }
  if (f.ammo >= 1 && f.dashPath && f.execUntilTick !== undefined && tick <= f.execUntilTick) {
    input.attack = { aim: aimAt(f.pos, target.pos) };
    return true;
  }
  if (los && tick >= (f.skillReadyTick ?? 0) && (f.rootedUntilTick ?? 0) <= tick && d - target.radius <= kit.targetSearchRange) {
    input.skill = { aim: aimAt(f.pos, target.pos) };
    return true;
  }
  if (f.ammo >= 1 && tick >= m.nextAttackTick && los && d - target.radius <= def.attack.range * 0.95) {
    input.attack = { aim: jitteredAim(sim, f.pos, target.pos) };
    m.nextAttackTick = tick + randInt(sim, ATTACK_GAP_MIN_TICKS, ATTACK_GAP_MAX_TICKS);
    return true;
  }
  return false;
}

/** KINGER 봇: 공짜 궁극기는 변신이 이만큼(틱) 남았을 때부터 쓴다(마무리할 수 있으면 바로) */
const MORPH_SUPER_TICKS = 45;

/** KINGER: 가까운 영혼을 거두고, 멀리 있는 적에게는 영혼 사출을 모아 쏜다. 이번 틱 입력을 정했으면 true */
function kingerCombat(sim: Sim, f: Fighter, kit: NonNullable<ReturnType<typeof getFighter>['soulKit']>, target: Unit | null, d: number, los: boolean, input: FighterInput, range: number): boolean {
  if (f.action || f.soulNext) return false;
  if (!f.morph && !f.soulCharge) {
    let soul: Vec2 | null = null;
    let sd = 6;
    for (const s of sim.souls) {
      const q = dist(f.pos, s.pos);
      if (s.ownerId === f.id && (s.ready || q > kit.soul.radius) && q < sd && hasLineOfSight(sim.grid, f.pos, s.pos)) {
        soul = s.pos;
        sd = q;
      }
    }
    if (soul) {
      input.move = dirTo(f.pos, soul);
      return true;
    }
  }
  if (f.morph) return false;
  if (f.soulCharge) {
    const k = Math.min(1, (sim.tick - f.soulCharge.startTick) / (kit.chargeSec * 30));
    const reach = kit.range[0] + (kit.range[1] - kit.range[0]) * k;
    if (target && los && k >= 0.4 && d <= reach * 0.9) input.skill = { aim: jitteredAim(sim, f.pos, target.pos) };
    else input.hold = target ? aimAt(f.pos, target.pos) : null;
    return true;
  }
  if (target && los && d > range && d <= kit.range[1] * 0.9 && sim.tick >= (f.skillReadyTick ?? 0) && !(f.superCharge >= 1 && d <= getFighter('kinger').super.range)) {
    input.hold = aimAt(f.pos, target.pos);
    return true;
  }
  return false;
}

/** 봇 파이터 id가 이번 틱에 낼 입력 */
export function botInput(sim: Sim, id: EntityId): FighterInput {
  const u = sim.getUnit(id);
  if (!u || u.type !== 'fighter' || !u.alive || sim.match.winner !== null) return IDLE;
  const f = u;
  const m = memoryOf(sim, f);
  const def = getFighter(f.fighterId);
  /** 평타(변신한 KINGER는 빼앗은 평타) */
  const atk = attackDefOf(f).attack;
  const range = effectiveAttackRange(f, atk.range);
  const tick = sim.tick;

  // 끼임 판정: 지난 틱에 움직이려 했는데 거의 못 움직였는가
  const expected = def.moveSpeed * TICK_DT * m.lastMoveLen;
  if (f.action === null && m.lastMoveLen > 0.5 && dist(f.pos, m.lastPos) < expected * STUCK_RATIO) m.stuck++;
  else m.stuck = 0;
  m.lastPos = { ...f.pos };

  // KARIA 돌진 중: 가까운 적이 있으면 Q를 눌러 둔다(돌진이 끝나면 바로 처형)
  if (def.elementKit && f.action?.kind === 'queenDash') {
    m.lastMoveLen = 0;
    const foe = nearestVisibleEnemy(sim, f);
    if (foe && f.ammo >= 1 && dist(f.pos, foe.pos) <= def.elementKit.dashRange + def.attack.range) {
      return { move: { x: 0, y: 0 }, attack: { aim: aimAt(f.pos, foe.pos) } };
    }
    return IDLE;
  }

  // VELIKA E2 돌진 중: 가까운 적이 있으면 평타(강화 평타)를 눌러 둔다(돌진은 끊기지 않는다)
  if (def.hookKit && f.action?.kind === 'hookDash') {
    m.lastMoveLen = 0;
    const foe = nearestVisibleEnemy(sim, f);
    if (foe && (strikeReady(f, tick) || f.ammo >= 1) && dist(f.pos, foe.pos) - f.radius - foe.radius <= def.hookKit.strike.kickRange) {
      return { move: { x: 0, y: 0 }, attack: { aim: aimAt(f.pos, foe.pos) } };
    }
    return IDLE;
  }

  // BEACON: 새를 가장 가까운 보이는 적 쪽으로 몬다(닿으면 터진다)
  if (f.birdId !== undefined) {
    m.lastMoveLen = 0;
    const bird = sim.projectiles.find((p) => p.id === f.birdId);
    const foe = nearestVisibleEnemy(sim, f);
    if (!bird || !foe) return IDLE;
    return { move: dirTo(bird.pos, foe.pos) };
  }

  // MASQUE 궁극기: 부채꼴 안의 적을 자동 조준으로 한 발씩
  if (f.finale) {
    m.lastMoveLen = 0;
    return { move: { x: 0, y: 0 }, ...(tick >= f.finale.nextTick && nearestVisibleEnemy(sim, f) ? { super: { aim: null } } : {}) };
  }

  // 돌진·점프·넉백 중에는 입력이 무시된다
  if (f.action && f.action.kind !== 'burst') {
    m.lastMoveLen = 0;
    return IDLE;
  }

  const hp = f.hp / f.maxHp;
  if (hp < RETREAT_HP) m.retreating = true;
  else if (hp >= RECOVERED_HP) m.retreating = false;

  if (tick >= m.strafeUntil) {
    m.strafeSign = sim.rng.next() < 0.5 ? 1 : -1;
    m.strafeUntil = tick + randInt(sim, STRAFE_MIN_TICKS, STRAFE_MAX_TICKS);
  }

  // ── 파이터 볼 ──
  const ballMode = sim.match.mode === 'ball';
  const ball = ballMode ? sim.ball : null;
  if (ballMode && (sim.match.kickoffTicks ?? 0) > 0) {
    m.lastMoveLen = 0;
    return IDLE;
  }
  if (ball && ball.carrierId === f.id) return carrierInput(sim, f, m);
  const ballCarrier = ball && ball.carrierId !== null ? sim.getUnit(ball.carrierId) : undefined;
  const enemyBallCarrier = ballCarrier && ballCarrier.team !== f.team ? ballCarrier : undefined;
  /** 갈 곳: 놓인 공(우리 팀에서 가장 가까우면) 또는 공을 든 적 */
  const ballGoal: Vec2 | null = ball
    ? enemyBallCarrier
      ? enemyBallCarrier.pos
      : ball.carrierId === null && isBallChaser(sim, f, ball.pos)
        ? ball.pos
        : null
    : null;
  if (ballGoal) m.retreating = false;

  const crystalMode = sim.match.mode === 'crystal';
  const carried = f.crystals ?? 0;
  const ourCountdown = crystalMode && sim.match.countdownTeam === f.team;
  if (crystalMode && ((carried >= CAREFUL_CARRY && hp < CAREFUL_HP) || (ourCountdown && carried > 0))) m.retreating = true;

  const carrierTarget = enemyBallCarrier && isVisibleTo(sim, enemyBallCarrier, f.team) ? enemyBallCarrier : null;
  const target = carrierTarget ?? (crystalMode ? enemyCarrier(sim, f) : null) ?? nearestVisibleEnemy(sim, f);
  if ((target?.id ?? null) !== m.targetId) {
    m.targetId = target?.id ?? null;
    if (target) m.reactTick = tick + randInt(sim, REACT_MIN_TICKS, REACT_MAX_TICKS);
  }
  const d = target ? dist(f.pos, target.pos) : Infinity;
  const los = target ? hasLineOfSight(sim.grid, f.pos, target.pos) : false;

  // ── 이동 ──
  let want: Vec2 = { x: 0, y: 0 };
  const crystalGoal = crystalMode && !m.retreating && (!target || d > range + ENGAGE_MARGIN) ? crystalErrand(sim, f, ourCountdown) : null;
  if (ballGoal) {
    want = dirTo(f.pos, ballGoal);
  } else if (m.retreating) {
    if (dist(f.pos, f.spawn) > 1) want = dirTo(f.pos, f.spawn);
  } else if (crystalGoal) {
    want = dirTo(f.pos, crystalGoal);
  } else if (target) {
    const to = dirTo(f.pos, target.pos);
    // VELIKA 강화 평타(발차기, 0.5칸)가 켜져 있으면 붙는다(몸이 맞닿는 거리)
    const keep = def.hookKit && strikeReady(f, sim.tick) ? f.radius + target.radius + def.hookKit.strike.kickRange * 0.5 : range * (atk.burstFan ? KEEP_RANGE_FAN : def.hookKit ? KEEP_RANGE_DUELIST : KEEP_RANGE);
    let radial = 0;
    if (!los || d > keep + RANGE_BAND) radial = 1;
    else if (d < keep - RANGE_BAND) radial = -1;
    const side = los ? STRAFE_WEIGHT * m.strafeSign : 0;
    want = { x: to.x * radial - to.y * side, y: to.y * radial + to.x * side };
  } else {
    want = dirTo(f.pos, roamGoal(sim, f, m));
  }

  if (m.stuck >= STUCK_TICKS) {
    // 끼였다: 벽을 도는 방향을 바꾸고, 잠깐 그쪽 옆으로 비켜 간다(조금 흔들어서)
    m.steerSign = m.steerSign === 1 ? -1 : 1;
    m.sidestepDir = Math.atan2(want.y, want.x) + m.steerSign * (Math.PI / 2 + (sim.rng.next() - 0.5) * 0.6);
    m.sidestepUntil = tick + SIDESTEP_TICKS;
    m.stuck = 0;
  }
  if (tick < m.sidestepUntil) want = { x: Math.cos(m.sidestepDir), y: Math.sin(m.sidestepDir) };

  // 방향만 쓰고 항상 최고 속도로
  const wl = Math.sqrt(want.x * want.x + want.y * want.y);
  if (wl > 1e-6) want = { x: want.x / wl, y: want.y / wl };
  const move = steer(sim, f, want, m);
  m.lastMoveLen = Math.sqrt(move.x * move.x + move.y * move.y);
  // VELIKA: 벽에 붙어 있는 동안은 이동이 무시되므로 끼임으로 세지 않는다
  if ((f.hookAttachedUntilTick ?? 0) > tick) m.lastMoveLen = 0;

  const input: FighterInput = { move };
  if (def.soulKit && kingerCombat(sim, f, def.soulKit, target, d, los, input, range)) return input;
  // 보이는 적이 없어도 다친 아군이 곁에 있으면 공명파로 치유한다(TUNER)
  if (!target && f.action === null && f.superCharge >= 1 && def.super.kind === 'wave') {
    const a = waveAim(sim, f);
    if (a !== undefined) return { move, super: { aim: a === null ? null : jitteredAim(sim, f.pos, { x: f.pos.x + a.x, y: f.pos.y + a.y }) } };
  }
  // HIVE: 급한 적이 없으면 다친 아군에게 벌침을 쏜다
  if (atk.sting && f.action === null && f.ammo >= 1 && tick >= m.nextAttackTick && (!target || d > range * 0.5)) {
    const ally = hurtAlly(sim, f, range * 0.95, 0.6, false);
    if (ally && !ally.stung && hasLineOfSight(sim.grid, f.pos, ally.pos)) {
      m.nextAttackTick = tick + randInt(sim, ATTACK_GAP_MIN_TICKS, ATTACK_GAP_MAX_TICKS);
      return { move, attack: { aim: jitteredAim(sim, f.pos, ally.pos) } };
    }
  }
  if (!target || f.action !== null || tick < m.reactTick) return input;

  if (def.elementKit && kariaCombat(sim, f, def, m, target, d, los, input)) return input;
  if (def.hookKit && velikaCombat(sim, f, def, m, target, d, los, input)) return input;

  // ── 궁극기 ──
  if (superUsable(f) && !(f.morph && f.morph.untilTick - tick > MORPH_SUPER_TICKS && f.superCharge < 1 && target.hp > target.maxHp * 0.35)) {
    const aim = superAim(sim, f, target, d, los, m.retreating);
    if (aim !== undefined) {
      input.super = { aim };
      m.nextAttackTick = tick + randInt(sim, ATTACK_GAP_MIN_TICKS, ATTACK_GAP_MAX_TICKS);
      return input;
    }
  }

  // MASQUE 저격: 벽을 꿰뚫으므로 보이는 적에게 바로
  if (def.sniperKit && tick >= (f.skillReadyTick ?? 0) && d - target.radius <= def.sniperKit.range * 0.9) {
    input.skill = { aim: jitteredAim(sim, f.pos, target.pos) };
    return input;
  }

  // ── 기본 공격 ──
  const reach = m.retreating ? range * SELF_DEFENSE : range * 0.95;
  // lob은 벽을 넘으므로 시야가 없어도 되고, 조준 길이 = 거리 비율
  const lob = atk.kind === 'lob' || atk.kind === 'roll' || atk.kind === 'quake';
  // 폭탄(MITE)은 벽 너머로 던지고, 적이 가는 쪽 앞에 놓는다
  const mine = atk.kind === 'mine';
  // 불길(SIZZLE): 사거리 안이고 시야가 트인 동안 계속 누르고 있는다
  if (atk.flame) {
    if (los && d - target.radius <= reach) input.hold = jitteredAim(sim, f.pos, target.pos);
    return input;
  }
  if (f.ammo >= 1 && tick >= m.nextAttackTick && (los || lob || mine) && d - target.radius <= reach) {
    if (mine) {
      const at = { x: target.pos.x + Math.cos(target.facing) * MINE_LEAD, y: target.pos.y + Math.sin(target.facing) * MINE_LEAD };
      input.attack = { aim: jitteredAim(sim, f.pos, at, Math.min(1, dist(f.pos, at) / range)) };
    } else input.attack = { aim: jitteredAim(sim, f.pos, target.pos, lob || atk.kind === 'converge' ? Math.min(1, d / range) : 1) };
    m.nextAttackTick = tick + randInt(sim, ATTACK_GAP_MIN_TICKS, ATTACK_GAP_MAX_TICKS);
  }
  return input;
}
