import { gustFront, gustTravelSec } from './gust';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT, EVOLUTION_HP_MULT } from '../data/evolution';
import { attackDefOf, effectiveAttackRange, effectiveEarth, effectiveMoveSpeed, effectiveRange, effectiveRootSec, effectiveSkillCooldown, effectiveStealthSec, bastionInBush, evolveExtraDamageMult, rageStacks, reloadSpeedMult, superChargeMult, totemGolem } from './evolution';
import { MAX_POWER, powerMult } from '../data/power';
import { FIGHTERS, getFighter, hasSkillButton, type AttackDef, type Element, type FighterDef, type FighterId, type SuperDef, type SuperKind } from '../data/fighters';
import { MIN_AIM_LEN, autoAimTarget, nearestVisibleEnemy, resolveAim, resolveLeapAim } from './aim';
import { angleDiff, lerpVec, segmentCircle, segmentCircleT } from './geom';
import { Rng } from './rng';
import {
  DASH_BREAK_MARGIN,
  DEFAULT_FUSE,
  DEFAULT_LEAP_TIME,
  DEFAULT_LOB_AOE,
  DEFAULT_PROJECTILE_SPEED,
  DUMMY_HP,
  DUMMY_RADIUS,
  DUMMY_REGEN_DELAY_TICKS,
  DUMMY_REGEN_PER_SEC,
  DUMMY_RESPAWN_TICKS,
  EPS,
  FIGHTER_RESPAWN_TICKS,
  KNOCKBACK_TICKS,
  LEAP_BOMB_RING,
  LEAP_LAND_SEARCH,
  MIN_LEAP_DIST,
  PATROL_HALF_WIDTH,
  PATROL_SPEED,
  PROJECTILE_RADIUS,
  REGEN_DELAY_TICKS,
  REGEN_PER_SEC,
  REVEAL_TICKS,
  SUPER_PROJECTILE_RADIUS,
  TEAMFIGHT_TARGET_SCORE,
  TEAMFIGHT_TICKS,
  CRYSTAL_COUNTDOWN_TICKS,
  CRYSTAL_DROP_SPREAD,
  CRYSTAL_FIRST_SPAWN_TICKS,
  CRYSTAL_MATCH_TICKS,
  CRYSTAL_MAX_ON_FLOOR,
  CRYSTAL_RADIUS,
  CRYSTAL_SPAWN_INTERVAL_TICKS,
  CRYSTAL_SPAWN_SCATTER,
  CRYSTAL_WIN_COUNT,
  LOB_FLIGHT_TICKS,
  CHAIN_SLAM_MIN_DIST,
  LOB_MIN_DIST,
  MINE_SWEEP_MAX,
  MINE_TOUCH_EPS,
  CHAIN_HAND_SPREAD,
  CHAIN_HALF_WIDTH,
  CHAIN_SWEEP_TICKS,
  LOB_SPACING,
  ZONE_HIT_TICKS,
  TANK_SUPER_HP,
  TANK_SUPER_RATIO,
  SENTRY_SELF_HEAL_RATIO,
  ZONE_MIN_DIST,
  BALL_BOUNCE_DAMP,
  BALL_CARRY_OFFSET,
  BALL_FRICTION,
  BALL_KICKOFF_TICKS,
  BALL_KICK_SPEED,
  BALL_MATCH_TICKS,
  BALL_POWER_KICK_SPEED,
  BALL_RADIUS,
  BALL_REPICK_TICKS,
  BALL_PICKUP_REACH,
  BALL_FUMBLE_SPEED,
  BALL_FUMBLE_NO_PICKUP_TICKS,
  BALL_STOP_SPEED,
  BALL_TARGET_SCORE,
  BALL_WATER_MIN_SPEED,
  TURRET_DAMAGE,
  TURRET_INTERVAL_TICKS,
  TURRET_RANGE,
  TURRET_SHOT_RADIUS,
  TURRET_SHOT_RANGE,
  TURRET_SHOT_SPEED,
  fighterRadius,
  secToTicks,
} from './rules';
import { slipStep } from './slip';
import { isHittable, isUnstoppable } from './status';
import {
  type Ball,
  TICK_DT,
  TICK_RATE,
  type Aim,
  type Dummy,
  type EntityId,
  type Fighter,
  type FighterAction,
  type FighterInput,
  type Lob,
  type Projectile,
  type PullTo,
  type Shockwave,
  type SimEvent,
  type SimView,
  type SpawnFighter,
  type Team,
  type Unit,
  type Vec2,
  type MatchMode,
  type Crystal,
  type Zone,
  type Trap,
  type Mine,
  type Soul,
  type Cage,
  type MatchState,
} from './types';
import { angleOf, clampLen, dist, fromAngle, len } from './vec';
import { isVisibleTo } from './visibility';
import {
  Grid,
  breakWallsInCircle,
  circleBlocked,
  hasLineOfSight,
  isInBush,
  moveCircle,
  resolveCircle,
  sweepCircle,
  Tile,
  type MapDef,
} from './world';

export { segmentCircle } from './geom';

/**
 * 전투 시뮬레이션. Gameplay 담당.
 *
 * 한 틱(step)의 순서
 *  1. 부활      2. 넉백 이동      3. 파이터(재장전·돌진·이동·공격·연사)
 *  4. 더미(patrol·turret)      5. 투사체·lob      6. 체력 회복      7. wallsBroken 사건
 *
 * 결정적: 같은 시드·같은 입력이면 같은 결과. Math.random 금지(필요하면 this.rng).
 */

export interface SimOptions {
  map: MapDef;
  seed: number;
  /** 경기 방식(기본 training) */
  mode?: MatchMode;
  fighters: SpawnFighter[];
  /** 맵의 더미 생성 여부(연습장) */
  dummies: boolean;
}

/** 한 번의 공격(기본 또는 궁극기)을 실행하는 값. AttackDef/SuperDef를 같은 모양으로 맞춘 것 */
export interface ShotSpec {
  kind: SuperKind;
  isSuper: boolean;
  damage: number;
  count: number;
  spreadDeg: number;
  burstInterval: number;
  range: number;
  projectileSpeed: number;
  breaksWalls: boolean;
  knockback: number;
  /** burst: 좌우로 번갈아 띄우는 발사 위치(타일). SuperDef에는 이 필드가 없어 궁극기는 0 */
  lateralOffset: number;
  /** lob: 착탄 범위 */
  aoeRadius: number;
  /** 거리 비례 피해: 사거리 끝에서의 피해량(기본 공격만) */
  damageFar?: number;
  /** 모든 대상 관통 */
  pierce: boolean;
  /** 벽에 닿으면 튕기는 횟수(0이면 벽에서 사라짐) */
  bounces: number;
  /** leap: true면 폭탄 대신 착지 지점 내려찍기 */
  slam: boolean;
  /** spread: 탄마다 속도 ±비율 */
  speedJitter: number;
  /** 데이터에 탄속이 있었는가(lob은 0이면 고정 비행 시간) */
  speedGiven: boolean;
  parallelWidth?: number;
  drowsy?: boolean;
  sting?: NonNullable<AttackDef['sting']>;
  oil?: NonNullable<SuperDef['oil']>;
  cloud?: NonNullable<SuperDef['cloud']>;
  honey?: NonNullable<SuperDef['honey']>;
  cups?: NonNullable<SuperDef['cups']>;
  drink?: NonNullable<SuperDef['drink']>;
  roll?: NonNullable<AttackDef['roll']>;
  converge?: NonNullable<AttackDef['converge']>;
  gears?: NonNullable<AttackDef['gears']>;
  /** BOBBIN: 체력 비율 피해 / 왕복 돌진 */
  curHpRatio?: number;
  maxHpRatio?: number;
  roundTrip?: boolean;
  drum?: NonNullable<SuperDef['drum']>;
  wall?: NonNullable<SuperDef['wall']>;
  gale?: NonNullable<SuperDef['gale']>;
  bird?: NonNullable<SuperDef['bird']>;
  /** 기본 공격 파편 */
  split?: { count: number; damage: number; range: number; speed: number; radius?: number };
  /** zone 궁극기 */
  zone?: { radius: number; duration: number; slow: number; dps: number };
  /** leap: 공중에 떠 있는 시간(초) */
  leapTime: number;
  /** leap: 폭탄이 터지기까지(초) */
  fuse: number;
  /** lob: 땅에 떨어진 뒤 터지기까지(초) */
  lobFuse: number;
  /** 투사체 반지름(없으면 기본) */
  projectileRadius?: number;
  /** leap: 폭탄·내려찍기 없이 이동만 */
  moveOnly?: boolean;
  /** Chainer Q: 바닥을 내리치는 사슬(반지름, 터지기까지 틱) */
  chainSlam?: { radius: number; delayTicks: number; chainDamage: number };
  /** shockwave(KARIA R) */
  shockwave?: { width: number; speed: number; stunSec: number; bandThickness: number; blastSpeed: number; maxHpDamage: number };
  /** lob: 터진 자리에 남는 불길 웅덩이(ALEMBIC) */
  puddle?: { radius: number; duration: number; slow: number; dps: number };
  /** summon(TOTEM) */
  summon?: NonNullable<SuperDef['summon']>;
  /** barrage(ORBIT) */
  barrage?: NonNullable<SuperDef['barrage']>;
  /** wave(TUNER) */
  wave?: NonNullable<SuperDef['wave']>;
  /** guard 방패(BASTION) */
  guard?: NonNullable<SuperDef['guard']>;
  /** spin(BOOMER 궁극기) */
  spin?: NonNullable<SuperDef['spin']>;
  trail?: NonNullable<SuperDef['trail']>;
  verdict?: NonNullable<SuperDef['verdict']>;
  splits?: NonNullable<SuperDef['splits']>;
  reel?: NonNullable<SuperDef['reel']>;
  pages?: NonNullable<SuperDef['pages']>;
  throughWalls?: boolean;
  stick?: NonNullable<AttackDef['stick']>;
  /** boomerang(BOOMER 평타) */
  boomerang?: NonNullable<AttackDef['boomerang']>;
  /** battery(MORTAR 궁극기) */
  battery?: NonNullable<SuperDef['battery']>;
  /** 돈다발(MORTAR 평타) */
  bundle?: NonNullable<AttackDef['bundle']>;
  /** turret(SPARK) */
  turret?: NonNullable<SuperDef['turret']>;
  /** trap(SNARE) */
  trap?: NonNullable<SuperDef['trap']>;
  /** burst: 발 순서대로 부채꼴 방향(SNARE 기본 공격) */
  burstFan?: boolean;
  /** cage(VELIKA 궁극기) */
  cage?: NonNullable<SuperDef['cage']>;
  /** mine(MITE 평타) */
  mine?: NonNullable<AttackDef['mine']>;
  /** head(MITE 궁극기) */
  head?: NonNullable<SuperDef['head']>;
  /** cabinet(ARCADE 궁극기) */
  cabinet?: NonNullable<SuperDef['cabinet']>;
  /** 탄 보이는 길이(ARCADE) */
  projectileLength?: number;
  /** burst: 발사 순간 방향 퍼짐 ±도(ARCADE) */
  spreadJitterDeg?: number;
  /** burst: 연사 한 번마다 이 수만큼 부채꼴로 동시에 쏜다(CASK 평타) */
  volleySize?: number;
  /** dash: 돌진 중 받는 피해 감소 비율(CASK 궁극기) */
  rollReduce?: number;
  rollBounce?: boolean;
  /** dash: 기절·속박에도 끊기지 않는다(CASK 궁극기) */
  unstoppable?: boolean;
  /** melee 외곽 판정(VELIKA 기본 공격) */
  outer?: { from: number; damage: number; slow?: { sec: number; amount: number }; lifesteal: number };
  /** 기본 공격 연쇄(SPARK) */
  chain?: NonNullable<AttackDef['chain']>;
  /** 튕길 때마다 남은 비행 거리에 더하는 타일(PRISM 기본 공격) */
  bounceRange?: number;
  bounceRangeMax?: number;
  /** 기본 공격 최소 간격(초) */
  minShotInterval?: number;
  /** dash: 물 타일을 통과(BOULDER 궁극기) */
  waterWalk?: boolean;
  thrustWidth?: number;
  lostHpRatio?: number;
  windupSec?: number;
  finale?: NonNullable<SuperDef['finale']>;
  gust?: NonNullable<AttackDef['gust']>;
  storm?: NonNullable<SuperDef['storm']>;
  aura?: NonNullable<SuperDef['aura']>;
  smash?: NonNullable<AttackDef['smash']>;
  charge?: NonNullable<AttackDef['charge']>;
  hop?: NonNullable<AttackDef['hop']>;
  scatter?: boolean;
  wobble?: NonNullable<SuperDef['wobble']>;
  slow?: NonNullable<SuperDef['slow']>;
  rush?: NonNullable<SuperDef['rush']>;
  depot?: NonNullable<SuperDef['depot']>;
  /** FLINT: 이번 탄이 달궈졌다 / 진화로 되살린 탄이다 */
  charged?: boolean;
  retried?: boolean;
  /** 복사 궁극기 효과 출처 */
  superSourceId?: FighterId;
}

/** 지대 중심(띠 모양이면 가운데 선)까지의 거리 */
export function zoneDist(z: Zone, p: Vec2): number {
  if (!z.end) return dist(p, z.pos);
  const dx = z.end.x - z.pos.x;
  const dy = z.end.y - z.pos.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((p.x - z.pos.x) * dx + (p.y - z.pos.y) * dy) / l2)) : 0;
  return dist(p, { x: z.pos.x + dx * t, y: z.pos.y + dy * t });
}

export function shotSpec(def: FighterDef, isSuper: boolean, superSourceId?: FighterId): ShotSpec {
  if (isSuper) {
    const s = superSourceId ? getFighter(superSourceId).super : def.super;
    return {
      kind: s.kind,
      isSuper: true,
      damage: s.damage,
      count: Math.max(1, s.count),
      spreadDeg: s.spreadDeg,
      burstInterval: s.burstInterval,
      range: s.range,
      projectileSpeed: s.projectileSpeed || DEFAULT_PROJECTILE_SPEED,
      breaksWalls: s.breaksWalls,
      knockback: s.knockback,
      lateralOffset: s.lateralOffset ?? 0,
      pierce: s.pierce ?? false,
      bounces: s.bounces ?? 0,
      slam: s.slam ?? false,
      speedJitter: s.speedJitter ?? 0,
      speedGiven: s.projectileSpeed > 0,
      zone: s.zone,
      aoeRadius: s.aoeRadius ?? DEFAULT_LOB_AOE,
      leapTime: s.leapTime ?? DEFAULT_LEAP_TIME,
      fuse: s.fuse ?? DEFAULT_FUSE,
      lobFuse: s.kind === 'lob' ? (s.fuse ?? 0) : 0,
      ...(s.projectileRadius ? { projectileRadius: s.projectileRadius } : {}),
      ...(s.shockwave ? { shockwave: s.shockwave } : {}),
      ...(s.oil ? { oil: s.oil } : {}),
      ...(s.cloud ? { cloud: s.cloud } : {}),
      ...(s.honey ? { honey: s.honey } : {}),
      ...(s.cups ? { cups: s.cups } : {}),
      ...(s.drink ? { drink: s.drink } : {}),
      ...(s.puddle ? { puddle: s.puddle } : {}),
      ...(s.summon ? { summon: s.summon } : {}),
      ...(s.barrage ? { barrage: s.barrage } : {}),
      ...(s.wave ? { wave: s.wave } : {}),
      ...(s.guard ? { guard: s.guard } : {}),
      ...(s.turret ? { turret: s.turret } : {}),
      ...(s.battery ? { battery: s.battery } : {}),
      ...(s.storm ? { storm: s.storm } : {}),
      ...(s.wobble ? { wobble: s.wobble } : {}),
      ...(s.slow ? { slow: s.slow } : {}),
      ...(s.drum ? { drum: s.drum } : {}),
      ...(s.maxHpRatio ? { maxHpRatio: s.maxHpRatio } : {}),
      ...(s.roundTrip ? { roundTrip: true } : {}),
      ...(s.wall ? { wall: s.wall } : {}),
      ...(s.gale ? { gale: s.gale } : {}),
      ...(s.bird ? { bird: s.bird } : {}),
      ...(s.rush ? { rush: s.rush } : {}),
      ...(s.depot ? { depot: s.depot } : {}),
      ...(s.aura ? { aura: s.aura } : {}),
      ...(s.spin ? { spin: s.spin } : {}),
      ...(s.trap ? { trap: s.trap } : {}),
      ...(s.cage ? { cage: s.cage } : {}),
      ...(s.head ? { head: s.head } : {}),
      ...(s.cabinet ? { cabinet: s.cabinet } : {}),
      ...(s.moveOnly ? { moveOnly: true } : {}),
      ...(s.lostHpRatio ? { lostHpRatio: s.lostHpRatio } : {}),
      ...(s.windupSec ? { windupSec: s.windupSec } : {}),
      ...(s.finale ? { finale: s.finale } : {}),
      ...(s.waterWalk ? { waterWalk: true } : {}),
      ...(s.rollReduce ? { rollReduce: s.rollReduce } : {}),
      ...(s.rollBounce ? { rollBounce: true } : {}),
      ...(s.trail ? { trail: s.trail } : {}),
      ...(s.verdict ? { verdict: s.verdict } : {}),
      ...(s.splits ? { splits: s.splits } : {}),
      ...(s.reel ? { reel: s.reel } : {}),
      ...(s.pages ? { pages: s.pages } : {}),
      ...(s.damageFar !== undefined ? { damageFar: s.damageFar } : {}),
      ...(s.throughWalls ? { throughWalls: true } : {}),
      ...(s.unstoppable ? { unstoppable: true } : {}),
      ...(superSourceId ? { superSourceId } : {}),
    };
  }
  const a = def.attack;
  return {
    kind: a.kind,
    isSuper: false,
    damage: a.damage,
    count: Math.max(1, a.count),
    spreadDeg: a.spreadDeg,
    burstInterval: a.burstInterval,
    range: a.range,
    projectileSpeed: a.projectileSpeed || DEFAULT_PROJECTILE_SPEED,
    breaksWalls: false,
    knockback: 0,
    lateralOffset: a.lateralOffset ?? 0,
    pierce: a.pierce ?? false,
    bounces: a.bounces ?? 0,
    slam: false,
    speedJitter: a.speedJitter ?? 0,
    speedGiven: a.projectileSpeed > 0,
    split: a.split,
    ...(a.bundle ? { bundle: a.bundle } : {}),
    ...(a.boomerang ? { boomerang: a.boomerang } : {}),
    ...(a.drowsy ? { drowsy: true } : {}),
    ...(a.sting ? { sting: a.sting } : {}),
    ...(a.gust ? { gust: a.gust } : {}),
    ...(a.smash ? { smash: a.smash } : {}),
    ...(a.charge ? { charge: a.charge } : {}),
    ...(a.hop ? { hop: a.hop } : {}),
    ...(a.parallelWidth ? { parallelWidth: a.parallelWidth } : {}),
    ...(a.slow ? { slow: a.slow } : {}),
    ...(a.roll ? { roll: a.roll } : {}),
    ...(a.converge ? { converge: a.converge } : {}),
    ...(a.gears ? { gears: a.gears } : {}),
    ...(a.curHpRatio ? { curHpRatio: a.curHpRatio } : {}),
    ...(a.scatter ? { scatter: true } : {}),
    ...(a.thrustWidth ? { thrustWidth: a.thrustWidth } : {}),
    aoeRadius: a.aoeRadius ?? DEFAULT_LOB_AOE,
    damageFar: a.damageFar,
    ...(a.puddle ? { puddle: a.puddle } : {}),
    ...(a.chain ? { chain: a.chain } : {}),
    ...(a.stick ? { stick: a.stick } : {}),
    ...(a.burstFan ? { burstFan: true } : {}),
    ...(a.mine ? { mine: a.mine } : {}),
    ...(a.projectileLength ? { projectileLength: a.projectileLength } : {}),
    ...(a.spreadJitterDeg ? { spreadJitterDeg: a.spreadJitterDeg } : {}),
    ...(a.volleySize ? { volleySize: a.volleySize } : {}),
    ...(a.outerFrom !== undefined && a.outerDamage !== undefined ? { outer: { from: a.outerFrom, damage: a.outerDamage, ...(a.outerSlow ? { slow: a.outerSlow } : {}), lifesteal: a.lifestealOuter ?? 0 } } : {}),
    ...(a.bounceRange ? { bounceRange: a.bounceRange } : {}),
    ...(a.bounceRangeMax !== undefined ? { bounceRangeMax: a.bounceRangeMax } : {}),
    ...(a.minShotInterval ? { minShotInterval: a.minShotInterval } : {}),
    ...(a.projectileRadius ? { projectileRadius: a.projectileRadius } : {}),
    leapTime: DEFAULT_LEAP_TIME,
    fuse: DEFAULT_FUSE,
    lobFuse: a.kind === 'lob' ? (a.fuse ?? 0) : 0,
    ...(a.chainSlam ? { chainSlam: { radius: a.chainSlam.radius, delayTicks: Math.max(1, secToTicks(a.chainSlam.delay)), chainDamage: a.chainSlam.chainDamage } } : {}),
  };
}

/**
 * 거리 비례 피해. damageFar가 있으면 damage + (damageFar − damage) × clamp(traveled / range, 0, 1)을
 * 정수로 반올림한다(피해 숫자 표시용). 없으면 damage 그대로.
 */
export function distanceDamage(p: Pick<Projectile, 'damage' | 'damageFar' | 'range'>, traveled: number): number {
  if (p.damageFar === undefined || !p.range || p.range <= 0) return p.damage;
  const k = Math.max(0, Math.min(1, traveled / p.range));
  return Math.round(p.damage + (p.damageFar - p.damage) * k);
}

/** 11레벨 기준 체력이 TANK_SUPER_HP 이상인가(BOULDER, GRIZZLE). 실제 레벨과 상관없이 데이터로 정해진다 */
export function isTankByHp(id: FighterId): boolean {
  return getFighter(id).hp * powerMult(MAX_POWER) >= TANK_SUPER_HP;
}

/** 넉백 상태(파이터는 action 'knockback'과 같은 값) */
interface KnockState {
  vx: number;
  vy: number;
  untilTick: number;
  pull?: PullTo;
  wallStun?: number;
}

/**
 * 계약의 Dummy에는 넉백 상태 필드가 없어서, 시뮬레이션 안에서만 붙여 쓴다.
 * (Lead에게 제안: Dummy 또는 UnitBase에 넉백 상태를 넣기)
 */
type SimDummy = Dummy & { knock?: KnockState | null };

/** 이 틱 수 안에 맞거나 막힌 탄은 화면에 못 나올 수 있다(온라인 snap 간격 포함) */
const SHORT_SHOT_TICKS = 3;
type BurstAction = Extract<FighterAction, { kind: 'burst' }>;
type DashAction = Extract<FighterAction, { kind: 'dash' }>;

const NEVER = -9999;
/** 스킬 버튼 누름이 이만큼(틱) 끊기면 모으기를 취소한다(온라인에서 떼는 입력이 조금 늦게 와도 버틴다) */
const HOLD_GRACE_TICKS = 8;
/** BEACON: 줄기가 모이는 가장 가까운 거리 */
export const CONVERGE_MIN_DIST = 2;
/** 사라진 골렘은 다시 나타나지 않는다(다음 소환에서 같은 개체를 다시 세운다) */
const GOLEM_NEVER = 1e9;
/** ARCADE 탄 visual roll 범위(±라디안, 약 ±29도) */
const ARCADE_ROLL_MAX = 0.5;

/** 등불 새가 벽에 닿아 터질 때 벽 칸을 찾는 여유(쓸기 판정은 벽 바로 앞에서 멈춘다) */
const BIRD_WALL_REACH = 0.1;

export class Sim implements SimView {
  /** 경기 진행 상태(점수·시간). teamfight 규칙은 Gameplay 담당 */
  /** 크리스탈 러시: 바닥의 크리스탈(규칙은 Gameplay 담당) */
  crystals: Crystal[] = [];
  /** 파이터 볼의 공(다른 모드는 null) */
  ball: Ball | null = null;
  /** 지대(서리 지대 등). 규칙은 Gameplay 담당 */
  zones: Zone[] = [];
  /** 덫(SNARE 궁극기). 규칙은 Gameplay 담당 */
  traps: Trap[] = [];
  /** 구속 영역(VELIKA 궁극기). 규칙은 Gameplay 담당 */
  cages: Cage[] = [];
  /** 접촉 폭탄(MITE). 양 팀 모두에게 보인다 */
  mines: Mine[] = [];
  /** 영혼(KINGER). 양 팀 모두에게 보인다 */
  souls: Soul[] = [];
  /** `${KINGER id}:${맞은 유닛 id}` → 마지막으로 피해를 준 틱(영혼) */
  private readonly soulCredit = new Map<string, number>();
  /** 유닛 id → 상대 파이터에게 마지막으로 피해를 입은 틱(MASQUE 속박) */
  private readonly hurtTick = new Map<EntityId, number>();
  private nextSet = 1;
  /** MITE 머리 길찾기 캐시(머리 id → 계산한 틱·목표 타일·타일 중심 경로) */
  private readonly headPaths = new Map<EntityId, { tick: number; gx: number; gy: number; path: Vec2[] }>();
  /** 이번 피해를 준 쪽의 위치(ARCADE 영역 판정). 소환물이 준 피해일 때만 켠다. 없으면 sourceId의 유닛 */
  private damageOrigin: Unit | null = null;
  match: MatchState = { mode: 'training', score: [0, 0], targetScore: 0, ticksLeft: -1, winner: null };
  readonly grid: Grid;
  readonly rng: Rng;
  tick = 0;
  units: Unit[] = [];
  projectiles: Projectile[] = [];
  lobs: Lob[] = [];
  /** KARIA R 충격파 */
  shockwaves: Shockwave[] = [];
  /** 벽을 따라 퍼지는 중인 KARIA 폭발(서버 안에서만 쓴다. 화면은 shockwaveBlast 이벤트의 delay로 그린다) */
  wallBlasts: WallBlast[] = [];
  private nextId = 1;
  private events: SimEvent[] = [];
  /** 이번 틱에 부서진 벽(틱 끝에 wallsBroken 하나로 알린다) */
  private broken: Vec2[] = [];
  private readonly byId = new Map<EntityId, Unit>();
  /** 이번 틱에 받은 넉백 방향의 합(같은 틱 여러 발을 하나로 합친다) */
  /** 공격 묶음 번호(넉백 한 번 규칙) */
  private nextGroup = 1;
  /** 파편으로 갈라지는 본탄 → 파편 값 */
  private readonly bundlers = new Map<EntityId, NonNullable<AttackDef['bundle']>>();
  private readonly splitters = new Map<EntityId, { count: number; damage: number; range: number; speed: number; radius?: number }>();
  /** stepProjectile 동안 마지막으로 맞힌 유닛 */
  private lastHitId: EntityId | null = null;
  /** 지대별·유닛별 아직 주지 않은 소수 피해 */
  private readonly zoneAcc = new Map<string, number>();
  /** lob id → 넉백 거리 */
  private readonly lobKnock = new Map<EntityId, number>();
  /** 대상별로 이미 넉백을 준 탄 묶음 */
  private readonly knockedBy = new Map<EntityId, Set<number>>();
  private readonly knockAcc = new Map<EntityId, { sx: number; sy: number; distance: number; fx: number; fy: number }>();

  constructor(opts: SimOptions) {
    this.grid = new Grid(opts.map);
    this.rng = new Rng(opts.seed);
    if ((opts.mode ?? 'training') === 'teamfight') {
      this.match = { mode: 'teamfight', score: [0, 0], targetScore: TEAMFIGHT_TARGET_SCORE, ticksLeft: TEAMFIGHT_TICKS, winner: null };
    } else if (opts.mode === 'crystal') {
      this.match = {
        mode: 'crystal',
        score: [0, 0],
        targetScore: CRYSTAL_WIN_COUNT,
        ticksLeft: CRYSTAL_MATCH_TICKS,
        winner: null,
        crystals: [0, 0],
        countdownTicks: -1,
        countdownTeam: null,
      };
    } else if (opts.mode === 'ball') {
      this.match = { mode: 'ball', score: [0, 0], targetScore: BALL_TARGET_SCORE, ticksLeft: BALL_MATCH_TICKS, winner: null, kickoffTicks: 0 };
    }
    for (const spec of opts.fighters) {
      const spawns = this.grid.teamSpawns[spec.team];
      const spawn = spawns[spec.spawnIndex % Math.max(1, spawns.length)] ?? { x: 2, y: 2 };
      const def = getFighter(spec.fighterId);
      // 진화: 레벨 배율을 곱한 최대 체력에 ×1.1(탱커 판정 isTankByHp는 데이터 기준이라 영향 없음)
      const baseHp = Math.round(def.hp * powerMult(spec.power));
      const hp = spec.evolved ? Math.round(baseHp * EVOLUTION_HP_MULT) : baseHp;
      const f: Fighter = {
        id: this.nextId++,
        type: 'fighter',
        fighterId: spec.fighterId,
        controller: spec.controller,
        team: spec.team,
        pos: { ...spawn },
        spawn: { ...spawn },
        radius: fighterRadius(spec.fighterId),
        hp,
        maxHp: hp,
        ...(spec.power && spec.power > 1 ? { power: spec.power } : {}),
        ...(spec.evolved ? { evolved: true } : {}),
        alive: true,
        respawnTick: 0,
        facing: defaultFacing(spec.team),
        lastCombatTick: NEVER,
        ammo: def.attack.ammo,
        maxAmmo: def.attack.ammo,
        superCharge: 0,
        inBush: isInBush(this.grid, spawn),
        revealedUntil: 0,
        moving: false,
        action: null,
      };
      if (this.match.mode === 'crystal') f.crystals = 0;
      if (f.evolved && f.fighterId === 'orbit') f.heavyRocketAtTick = secToTicks(EVOLUTION_ABILITY.orbit.loadSec);
      if (f.fighterId === 'slugger') f.smashAtTick = secToTicks(getFighter('slugger').attack.smash!.loadSec);
      this.addUnit(f);
    }
    // 공은 파이터 다음에 만든다: 파이터 id는 명단 순서대로 1, 2, 3…이어야 한다(src/net/roster.ts)
    if (this.match.mode === 'ball') {
      const at = this.grid.ballSpawn;
      if (at) this.ball = { id: this.nextId++, type: 'ball', pos: { ...at }, vel: { x: 0, y: 0 }, carrierId: null, noPickupUntil: 0, kickerId: null };
    }
    if (opts.dummies && this.match.mode !== 'ball') {
      for (const d of this.grid.dummySpawns) {
        const dummy: SimDummy = {
          id: this.nextId++,
          type: 'dummy',
          behavior: d.behavior,
          ...(d.axis ? { patrolAxis: d.axis } : {}),
          team: 1,
          pos: { ...d.pos },
          spawn: { ...d.pos },
          radius: DUMMY_RADIUS,
          hp: DUMMY_HP,
          maxHp: DUMMY_HP,
          alive: true,
          respawnTick: 0,
          facing: defaultFacing(1),
          lastCombatTick: NEVER,
          knock: null,
        };
        this.resetDummyBehavior(dummy);
        this.addUnit(dummy);
      }
    }
  }

  private addUnit(u: Unit) {
    this.units.push(u);
    this.byId.set(u.id, u);
  }

  getUnit(id: EntityId): Unit | undefined {
    return this.byId.get(id);
  }

  /** 한 틱 진행. inputs: 파이터 id → 입력 */
  step(inputs: ReadonlyMap<EntityId, FighterInput>): SimEvent[] {
    this.tick++;
    this.events = [];
    this.broken = [];
    this.knockAcc.clear();
    this.recordMinePrev();
    // 파이터 볼 킥오프 대기: 모두(탄·지대 포함) 멈춘다
    if ((this.match.kickoffTicks ?? 0) > 0) {
      this.stepKickoff();
      return this.events;
    }
    // 경기가 끝난 뒤: 입력·부활·회복·더미 행동은 멈추고, 이미 시작된 행동(연사·돌진·점프)과
    // 날아가는 탄은 끝까지 진행하되 피해·넉백·충전은 없다(over 확인)
    const over = this.over;
    if (!over) for (const u of this.units) if (!u.alive && this.tick >= u.respawnTick) this.respawn(u);
    for (const u of this.units) if (u.alive) this.stepKnockback(u);
    this.stepArcade();
    for (const u of this.units) if (u.alive && u.type === 'fighter') this.stepFighter(u, over ? undefined : inputs.get(u.id));
    if (!over) for (const u of this.units) if (u.alive && u.type === 'dummy') this.stepDummy(u);
    if (!over) this.stepCages();
    if (!over) this.stepTraps();
    if (!over) this.stepMines();
    if (this.souls.length) this.stepSouls();
    this.stepShockwaves();
    this.stepWallBlasts();
    this.stepProjectiles();
    if (this.stings.length) this.stepStings();
    this.stepLobs();
    if (!over) this.stepZones();
    if (!over && this.match.mode === 'crystal') this.stepCrystals();
    if (!over && this.ball) this.stepBall();
    if (!over) this.clampCages();
    if (!over) for (const u of this.units) if (u.alive) this.regen(u);
    this.stepClayWalls();
    if (this.broken.length) this.events.push({ type: 'wallsBroken', tiles: dedupeTiles(this.broken) });
    if (!this.over) this.stepMatchClock();
    this.attachShortShots();
    return this.events;
  }

  /** 경기가 끝났는가(training은 끝나지 않는다) */
  get over(): boolean {
    return this.match.winner !== null;
  }

  // ───────────── 경기(teamfight) ─────────────

  /** 남은 시간을 한 틱 줄이고, 0이 되면 점수로 승패를 정한다 */
  private stepMatchClock() {
    const m = this.match;
    if (m.ticksLeft <= 0) return; // -1: 무제한
    m.ticksLeft--;
    if (m.ticksLeft === 0) this.endMatch(m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : -1);
  }

  /** 파이터 u가 sourceId에게 쓰러졌다: teamfight면 상대 팀 득점, 목표 점수에 닿으면 경기 끝 */
  private scoreKo(u: Unit, sourceId: EntityId) {
    const m = this.match;
    if (m.mode !== 'teamfight' || this.over || u.type !== 'fighter') return;
    const killer = this.getUnit(sourceId);
    if (!killer || killer.team === u.team) return;
    m.score[killer.team]++;
    this.events.push({ type: 'score', team: killer.team, score: [m.score[0], m.score[1]], killerId: killer.id, victimId: u.id });
    if (m.targetScore > 0 && m.score[killer.team] >= m.targetScore) this.endMatch(killer.team);
  }

  // ───────────── 크리스탈 러시 ─────────────

  /** 다음 크리스탈 생성 틱 */
  private nextCrystalTick = CRYSTAL_FIRST_SPAWN_TICKS;
  private nextSpawnPoint = 0;

  /**
   * 한 틱: 생성(CRYSTAL_FIRST_SPAWN_TICKS 뒤 CRYSTAL_SPAWN_INTERVAL_TICKS마다, 바닥에 CRYSTAL_MAX_ON_FLOOR개까지),
   * 줍기(닿으면), 팀 합계(match.crystals = match.score), 카운트다운(합계 CRYSTAL_WIN_COUNT 이상이고 상대보다 많으면).
   */
  private stepCrystals() {
    const m = this.match;
    if (this.tick >= this.nextCrystalTick) {
      this.nextCrystalTick += CRYSTAL_SPAWN_INTERVAL_TICKS;
      const points = this.grid.crystalSpawns;
      if (points.length && this.crystals.length < CRYSTAL_MAX_ON_FLOOR) {
        const base = points[this.nextSpawnPoint++ % points.length]!;
        this.placeCrystal(base, CRYSTAL_SPAWN_SCATTER, true);
      }
    }

    for (const u of this.units) {
      if (u.type !== 'fighter' || !isHittable(u) || !this.crystals.length) continue;
      const r = u.radius + CRYSTAL_RADIUS;
      const keep: Crystal[] = [];
      for (const c of this.crystals) {
        const dx = c.pos.x - u.pos.x;
        const dy = c.pos.y - u.pos.y;
        if (dx * dx + dy * dy <= r * r) {
          u.crystals = (u.crystals ?? 0) + 1;
          this.events.push({ type: 'crystalPickup', unitId: u.id, crystalId: c.id, carried: u.crystals });
        } else keep.push(c);
      }
      this.crystals = keep;
    }

    this.updateCrystalTotals();
    const t = m.crystals!;
    const leader: Team | null = t[0] >= CRYSTAL_WIN_COUNT && t[0] > t[1] ? 0 : t[1] >= CRYSTAL_WIN_COUNT && t[1] > t[0] ? 1 : null;
    if (leader === null) {
      if (m.countdownTeam != null) {
        m.countdownTeam = null;
        m.countdownTicks = -1;
        this.events.push({ type: 'countdown', team: null, ticks: -1 });
      }
    } else if (m.countdownTeam !== leader) {
      m.countdownTeam = leader;
      m.countdownTicks = CRYSTAL_COUNTDOWN_TICKS;
      this.events.push({ type: 'countdown', team: leader, ticks: CRYSTAL_COUNTDOWN_TICKS });
    } else {
      m.countdownTicks = (m.countdownTicks ?? CRYSTAL_COUNTDOWN_TICKS) - 1;
      if (m.countdownTicks <= 0) {
        m.countdownTicks = 0;
        this.endMatch(leader);
      }
    }
  }

  /** 팀별 들고 있는 크리스탈 합계. score에도 같은 값(점수판·시간 끝 판정용) */
  private updateCrystalTotals() {
    const t: [number, number] = [0, 0];
    for (const u of this.units) if (u.type === 'fighter') t[u.team] += u.crystals ?? 0;
    this.match.crystals = t;
    this.match.score = [t[0], t[1]];
  }

  /** around에서 spread 안의 걸을 수 있는 곳에 크리스탈 하나(못 찾으면 around 그대로) */
  private placeCrystal(around: Vec2, spread: number, announce: boolean) {
    let pos = { ...around };
    for (let i = 0; i < 12; i++) {
      const a = this.rng.next() * Math.PI * 2;
      const r = Math.sqrt(this.rng.next()) * spread;
      const p = { x: around.x + Math.cos(a) * r, y: around.y + Math.sin(a) * r };
      if (!circleBlocked(this.grid, p.x, p.y, CRYSTAL_RADIUS)) {
        pos = p;
        break;
      }
    }
    const c: Crystal = { id: this.nextId++, type: 'crystal', pos };
    this.crystals.push(c);
    if (announce) this.events.push({ type: 'crystalSpawn', id: c.id, pos: { ...pos } });
    return c;
  }

  /** 쓰러진 파이터가 들고 있던 크리스탈을 그 자리 주변에 흩뿌린다 */
  private dropCrystals(f: Fighter) {
    const n = f.crystals ?? 0;
    if (this.match.mode !== 'crystal' || n <= 0) return;
    f.crystals = 0;
    for (let i = 0; i < n; i++) this.placeCrystal(f.pos, CRYSTAL_DROP_SPREAD, false);
    this.events.push({ type: 'crystalDrop', unitId: f.id, pos: { ...f.pos }, count: n });
    this.updateCrystalTotals();
  }

  private endMatch(winner: Team | -1) {
    if (this.over) return;
    this.match.winner = winner;
    this.events.push({ type: 'matchEnd', winner, score: [this.match.score[0], this.match.score[1]] });
  }

  // ───────────── 파이터 볼 ─────────────

  /** 강슛으로 굴러가는 중(지나가는 부서지는 벽을 부순다). 멈추거나 누가 주우면 끝 */

  /**
   * 한 틱: 굴러가는 공 이동(마찰·벽 튕김) → 줍기 → 든 공은 운반자를 따라감 → 골 판정.
   * 골: 놓인 공의 중심이 팀 T의 골대 칸이거나, 운반자가 상대 팀 T의 골대 칸에 들어가면 T의 상대 팀 득점.
   */
  private stepBall() {
    const b = this.ball!;
    if (b.carrierId === null) this.rollBall(b);

    if (b.carrierId === null) {
      for (const u of this.units) {
        if (u.type !== 'fighter' || !isHittable(u)) continue;
        if (u.id === b.kickerId && this.tick < b.noPickupUntil) continue;
        if (this.ballBlocked(u)) continue; // 돌진 중이거나 하드 CC(기절·넉백) 중에는 못 줍는다
        const r = u.radius + BALL_PICKUP_REACH;
        const dx = b.pos.x - u.pos.x;
        const dy = b.pos.y - u.pos.y;
        if (dx * dx + dy * dy > r * r) continue;
        b.carrierId = u.id;
        b.vel = { x: 0, y: 0 };
        if (u.action?.kind === 'burst') u.action = null;
        this.events.push({ type: 'ballPickup', unitId: u.id });
        break;
      }
    }

    // 들고 있다가 하드 CC(기절·넉백)를 맞으면 공을 놓친다: 바라보던 방향으로 조금 굴러 나가고, 놓친 사람은 잠시 못 줍는다
    if (b.carrierId !== null) {
      const c = this.getUnit(b.carrierId);
      if (c && c.type === 'fighter' && this.hardCc(c)) this.fumbleBall(c);
    }

    const carrier = b.carrierId !== null ? this.getUnit(b.carrierId) : undefined;
    if (carrier) {
      b.pos = { x: carrier.pos.x + Math.cos(carrier.facing) * BALL_CARRY_OFFSET, y: carrier.pos.y + Math.sin(carrier.facing) * BALL_CARRY_OFFSET };
      const g = this.grid.goalAt(carrier.pos.x, carrier.pos.y);
      if (g !== null && g !== carrier.team) this.scoreGoal(g, carrier.id);
    } else {
      const g = this.grid.goalAt(b.pos.x, b.pos.y);
      // 자책골은 없다: 찬 사람 팀의 골대에는 공이 들어가지 않는다(rollBall에서 튕겨 나간다)
      if (g !== null && g !== this.kickerTeam(b)) this.scoreGoal(g, b.kickerId);
    }
  }

  /** 하드 CC(기절·넉백)가 걸려 있는가 */
  private hardCc(f: Fighter): boolean {
    return (f.stunnedUntilTick ?? 0) > this.tick || f.action?.kind === 'knockback';
  }

  /** 공을 못 줍는 상태인가: 하드 CC 중이거나 돌진 중(기본 돌진·Chainer 돌진/날아가기) */
  private ballBlocked(f: Fighter): boolean {
    return this.hardCc(f) || f.birdId !== undefined || f.action?.kind === 'dash' || f.action?.kind === 'chainDash' || f.action?.kind === 'queenDash' || f.action?.kind === 'pull' || f.action?.kind === 'hookDash' || f.action?.kind === 'hookFlight' || f.action?.kind === 'cageLeap' || f.action?.kind === 'reel';
  }

  /** 하드 CC로 공을 놓침: 몸 앞에서 바라보던 방향으로 굴러 나간다 */
  private fumbleBall(f: Fighter) {
    const b = this.ball!;
    b.carrierId = null;
    b.pos = { x: f.pos.x + Math.cos(f.facing) * BALL_CARRY_OFFSET, y: f.pos.y + Math.sin(f.facing) * BALL_CARRY_OFFSET };
    b.vel = fromAngle(f.facing, BALL_FUMBLE_SPEED);
    b.kickerId = f.id;
    b.noPickupUntil = this.tick + BALL_FUMBLE_NO_PICKUP_TICKS;
    this.events.push({ type: 'ballDrop', unitId: f.id, pos: { ...b.pos } });
  }

  /** 마지막으로 찬 사람의 팀(없으면 null) */
  private kickerTeam(b: Ball): Team | null {
    const k = b.kickerId !== null ? this.getUnit(b.kickerId) : undefined;
    return k ? k.team : null;
  }

  /**
   * 놓인 공 한 틱: 이번 틱 속도로 움직이며 벽에 튕기고(감쇠), 그 뒤 마찰로 느려진다. 물·수풀 위는 지나간다.
   * 강슛도 벽은 부수지 않는다. 찬 사람 팀의 골대 칸은 벽처럼 튕겨 낸다(자책골 없음).
   */
  private rollBall(b: Ball) {
    let speed = len(b.vel);
    if (speed <= 0) return;
    const own = this.kickerTeam(b);
    let budget = speed * TICK_DT;
    for (let i = 0; i < 4 && budget > 1e-9; i++) {
      const to = { x: b.pos.x + (b.vel.x / speed) * budget, y: b.pos.y + (b.vel.y / speed) * budget };
      const sweep = sweepCircle(this.grid, b.pos, to, BALL_RADIUS, {});
      if (!sweep.hit) {
        if (own !== null && this.grid.goalAt(to.x, to.y) === own) {
          // 우리 골대 입구에서 튕겨 나온다(골대는 맵 위·아래 끝이라 세로 방향을 뒤집는다)
          b.vel = { x: b.vel.x * BALL_BOUNCE_DAMP, y: -b.vel.y * BALL_BOUNCE_DAMP };
          speed = len(b.vel);
          break;
        }
        b.pos = to;
        break;
      }
      budget -= dist(b.pos, sweep.point);
      b.pos = { ...sweep.point };
      const r = reflectOffWalls(this.grid, b.pos, b.vel, BALL_RADIUS);
      b.vel = { x: r.x * BALL_BOUNCE_DAMP, y: r.y * BALL_BOUNCE_DAMP };
      speed = len(b.vel);
      budget *= BALL_BOUNCE_DAMP;
    }
    let next = Math.max(0, speed - BALL_FRICTION * TICK_DT);
    if (this.grid.get(Math.floor(b.pos.x), Math.floor(b.pos.y)) === Tile.Water) next = Math.max(next, BALL_WATER_MIN_SPEED);
    else if (next < BALL_STOP_SPEED) next = 0;
    if (next === 0 || speed < 1e-9) {
      b.vel = { x: 0, y: 0 };
    } else {
      b.vel = { x: (b.vel.x / speed) * next, y: (b.vel.y / speed) * next };
    }
  }

  /** 팀 team의 골대 가운데(골대가 없으면 null) */
  goalCenter(team: Team): Vec2 | null {
    const tiles = this.grid.goalTiles[team];
    if (!tiles.length) return null;
    let x = 0;
    let y = 0;
    for (const t of tiles) {
      x += t.x + 0.5;
      y += t.y + 0.5;
    }
    return { x: x / tiles.length, y: y / tiles.length };
  }

  /**
   * 공 차기. aim이 있으면 그 방향, 없으면(자동 조준) 상대 골대 가운데 쪽(골대가 없으면 바라보는 방향).
   * power: 강슛(궁극기 게이지 소모). 기본 슛은 탄창 한 칸을 쓴다.
   */
  private kickBall(f: Fighter, aim: Aim, power: boolean) {
    const b = this.ball!;
    let dir = f.facing;
    if (aim && len(aim) > 1e-3) dir = angleOf(aim);
    else {
      const goal = this.goalCenter(f.team === 0 ? 1 : 0);
      if (goal && dist(goal, f.pos) > 1e-6) dir = angleOf({ x: goal.x - f.pos.x, y: goal.y - f.pos.y });
    }
    if (power) this.spendSuper(f);
    f.facing = dir;
    f.revealedUntil = this.tick + REVEAL_TICKS;
    b.carrierId = null;
    b.pos = { ...f.pos };
    b.vel = fromAngle(dir, power ? BALL_POWER_KICK_SPEED : BALL_KICK_SPEED);
    b.kickerId = f.id;
    b.noPickupUntil = this.tick + BALL_REPICK_TICKS;
    this.events.push({ type: 'ballKick', unitId: f.id, isSuper: power, dir });
  }

  /** 운반자가 쓰러졌다: 그 자리에 공을 내려놓는다 */
  private dropBall(f: Fighter | Unit) {
    const b = this.ball!;
    b.carrierId = null;
    b.pos = { ...f.pos };
    b.vel = { x: 0, y: 0 };
    this.events.push({ type: 'ballDrop', unitId: f.id, pos: { ...b.pos } });
  }

  /** 팀 goalOf의 골대에 골: 상대 팀 득점. 목표 점수면 경기 끝, 아니면 킥오프 대기 */
  private scoreGoal(goalOf: Team, scorerId: EntityId | null) {
    const m = this.match;
    if (this.over) return;
    const team: Team = goalOf === 0 ? 1 : 0;
    m.score[team]++;
    const b = this.ball!;
    b.carrierId = null;
    b.vel = { x: 0, y: 0 };
    this.events.push({ type: 'goal', team, score: [m.score[0], m.score[1]], scorerId });
    if (m.targetScore > 0 && m.score[team] >= m.targetScore) this.endMatch(team);
    else m.kickoffTicks = BALL_KICKOFF_TICKS;
  }

  /** 킥오프 대기 한 틱. 끝나면 모두 출발 지점에서 가득 찬 상태로, 탄·지대는 지우고, 공은 가운데로 */
  private stepKickoff() {
    const m = this.match;
    m.kickoffTicks = (m.kickoffTicks ?? 0) - 1;
    for (const u of this.units) if (u.type === 'fighter') u.moving = false;
    if (m.kickoffTicks > 0) return;
    m.kickoffTicks = 0;
    this.stepClayWalls(true);
    this.gearShots.clear();
    this.projectiles = [];
    this.lobs = [];
    this.shockwaves = [];
    this.wallBlasts = [];
    this.zones = [];
    this.souls = [];
    this.stings = [];
    this.splitters.clear();
    this.bundlers.clear();
    this.lobKnock.clear();
    this.zoneAcc.clear();
    this.knockedBy.clear();
    for (const u of this.units) {
      // 소환물(골렘·포탑)은 킥오프에서 다시 나타나지 않고 사라진다
      if (this.isSummon(u)) {
        if (u.alive) {
          u.alive = false;
          u.hp = 0;
          this.events.push({ type: 'death', unitId: u.id, pos: { ...u.pos } });
        }
        continue;
      }
      this.respawn(u);
    }
    const b = this.ball;
    const at = this.grid.ballSpawn;
    if (b && at) {
      b.pos = { ...at };
      b.vel = { x: 0, y: 0 };
      b.carrierId = null;
      b.kickerId = null;
      b.noPickupUntil = 0;
    }
  }

  // ───────────── 파이터 ─────────────

  private stepFighter(f: Fighter, input: FighterInput | undefined) {
    const def = getFighter(f.fighterId);
    // KINGER: 변신 시간이 끝났거나(하던 공격은 마친 뒤) 영혼을 쳤으면 모습이 바뀐다
    if (f.morph && this.tick >= f.morph.untilTick && !f.action && !f.sweep && !f.heldBurst) this.endMorph(f);
    if (f.soulNext && !f.action && !f.sweep && !f.heldBurst && (f.stunnedUntilTick ?? 0) <= this.tick) this.startMorph(f, f.soulNext);
    /** 평타를 정하는 파이터(변신 중이면 빼앗은 파이터) */
    const atk = attackDefOf(f);
    if (atk.attack.mag) this.stepMagazine(f, atk.attack.mag);
    else if (f.ammo < f.maxAmmo && !this.pickOut(f) && !this.fuelHeld(f, atk)) {
      f.ammo = Math.min(f.maxAmmo, f.ammo + (TICK_DT * reloadSpeedMult(f)) / atk.attack.reload);
      if (f.ammo > f.maxAmmo - EPS) f.ammo = f.maxAmmo;
    }
    f.moving = false;
    if (f.heat) this.coolHeat(f, atk);
    if (f.spinUntilTick !== undefined) this.stepSpin(f);
    // 진화 ORBIT: 15초마다 강력 로켓 장전(장전돼 있는 동안은 기다린다)
    if (f.smashAtTick !== undefined && !f.smashReady && this.tick >= f.smashAtTick) f.smashReady = true;
    if (f.heavyRocketAtTick !== undefined && !f.heavyRocketReady && this.tick >= f.heavyRocketAtTick) {
      f.heavyRocketReady = true;
      this.events.push({ type: 'heavyRocketReady', unitId: f.id });
    }
    // 진화 CASK: 두 번째 굴러가기를 안 쓰고 시간이 지나면 남은 충전을 비운다
    if (f.caskSecondUntilTick !== undefined && this.tick >= f.caskSecondUntilTick) {
      f.caskSecondUntilTick = undefined;
      f.superCharge = 0;
    }
    // BASTION 방패 시간이 다 되면 풀린다
    if (f.damageReduceUntilTick !== undefined && this.tick >= f.damageReduceUntilTick) {
      f.damageReduceUntilTick = undefined;
      f.damageReduceAmount = undefined;
    }
    // 은신 시간이 다 되면 풀린다
    if (f.stealthUntilTick !== undefined && this.tick >= f.stealthUntilTick) this.endStealth(f);
    // KARIA: W 뒤 5초 안에 E를 안 쓰면 스킬 전체에 2초 쿨타임
    if (f.skillWindowUntil !== undefined && this.tick >= f.skillWindowUntil) {
      f.skillWindowUntil = undefined;
      f.skillReadyTick = Math.max(f.skillReadyTick ?? 0, this.tick + secToTicks(getFighter(f.fighterId).elementKit?.wExpireCooldown ?? 2));
    }
    // 처형 입력 버퍼는 돌진 중에만 유효하다(기절·넉백·속박으로 돌진이 끊기면 사라진다)
    if (f.bufferedAttack && f.action?.kind !== 'queenDash') f.bufferedAttack = undefined;
    // Chainer: E2·W 대기 시간이 지나면 콤보가 끝나고 E1 대기시간으로 돌아간다
    if (f.chainSkillUntilTick !== undefined && this.tick >= f.chainSkillUntilTick) this.endChainCombo(f);
    if (f.hasteUntilTick !== undefined && this.tick >= f.hasteUntilTick) {
      f.hasteUntilTick = undefined;
      f.hasteMult = undefined;
      f.hasteReload = undefined;
    }
    // VOLTA: 움직이는 동안 궁극기가 찬다
    if (def.superChargeMoving && f.alive && !this.over && input && Math.hypot(input.move.x, input.move.y) > 0.1) this.addSuperCharge(f, def.superChargeMoving * TICK_DT);
    // 시간이 지나면 저절로 차는 궁극기(FISTER·CASK)
    if (def.superChargePerSec && f.superCharge < 1 && !this.over) {
      f.superCharge = Math.min(1, f.superCharge + def.superChargePerSec * TICK_DT);
      if (f.superCharge >= 1 - EPS) {
        f.superCharge = 1;
        this.events.push({ type: 'superReady', unitId: f.id });
      }
    }

    // BAIT: 보이는 적이 가까이 있으면 저절로 찬다
    const near = def.superChargeNear;
    if (near && f.alive && f.superCharge < 1) {
      const e = nearestVisibleEnemy(this, f, (u) => !this.isSummon(u));
      if (e && dist(e.pos, f.pos) <= near.range) this.addSuperCharge(f, TICK_DT / near.sec);
    }

    if (f.copiedSuperId && this.tick >= (f.copiedSuperExpiresTick ?? 0)) {
      f.copiedSuperId = undefined;
      f.copiedSuperExpiresTick = undefined;
      f.superCharge = 0;
      this.events.push({ type: 'superCopyExpired', unitId: f.id });
    }
    // VELIKA: 강화 평타 시간이 끝나면 지운다. 벽에 붙은 지 attachSec가 지나도록 E2를 안 썼으면 E가 끝나고 쿨다운이 시작된다
    if (f.empowerUntilTick !== undefined && this.tick >= f.empowerUntilTick) {
      f.empowerUntilTick = undefined;
      f.empowerLeft = undefined;
    }
    if (f.hookAttachedUntilTick !== undefined && this.tick >= f.hookAttachedUntilTick && def.hookKit) this.endHook(f, def, 'timeout', def.hookKit.skillCooldown);
    if (f.birdId !== undefined) this.controlBird(f, input);
    if (f.drumUntilTick !== undefined) this.stepDrum(f);
    if (f.stunnedUntilTick && this.tick < f.stunnedUntilTick) {
      f.sweep = undefined; // VELIKA 평타 선딜 중 기절하면 취소(탄창은 이미 소모)
      if (f.action?.kind === 'queenDash') this.interruptQueenDash(f, f.action);
      else if (f.action?.kind === 'pull') {
        // 외부 이동(끌려가기)은 기절이 걸려도 계속 간다
        this.stepPull(f, f.action, def);
        f.inBush = isInBush(this.grid, f.pos);
        return;
      } else if (f.action?.kind === 'hookFlight' || f.action?.kind === 'hookDash' || f.action?.kind === 'cageLeap' || f.action?.kind === 'reel') this.breakAction(f);
      f.moving = false;
      f.slip = undefined;
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.stunnedUntilTick && this.tick >= f.stunnedUntilTick) f.stunnedUntilTick = undefined;
    if (f.sweep) {
      f.sweep.from = { ...f.pos }; // 선딜 중에는 시전자를 따라간다(방향은 누른 순간 그대로)
      if (this.tick >= f.sweep.fireTick) this.fireSweep(f, atk);
    }

    // BEACON: 새를 조종하는 동안 본체는 가만히 선다
    if (f.birdId !== undefined) {
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }

    // MASQUE 궁극기: 무대에 선 동안은 못 움직이고 한 발씩 쏜다
    if (f.finale && f.action?.kind !== 'knockback') {
      this.stepFinale(f, input);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'morph' || f.action?.kind === 'cast') {
      if (f.action.kind === 'cast') f.facing = f.action.dir;
      if (f.action.kind === 'morph' ? this.tick >= f.action.endTick : this.tick >= f.action.fireTick) {
        const act = f.action;
        f.action = null;
        if (act.kind === 'cast') this.fireLine(f, def, act.dir);
      }
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }

    // 점프·넉백(2단계에서 이미 밀려남)·돌진 중에는 이동·공격 입력을 받지 않는다
    if (f.action?.kind === 'leap') {
      this.stepLeap(f, f.action);
      return;
    }
    if (f.action?.kind === 'knockback') {
      f.inBush = isInBush(this.grid, f.pos);
      if (f.heldBurst) {
        this.continueBurst(f, f.heldBurst);
        if (f.heldBurst.remaining <= 0) f.heldBurst = undefined;
      }
      return;
    }
    if (f.action?.kind === 'dash') {
      this.stepDash(f, f.action);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'chainDash') {
      this.stepChainDash(f, f.action);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'hookFlight') {
      this.stepHookFlight(f, f.action, def);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'pull') {
      this.stepPull(f, f.action, def);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'reel') {
      if (this.isRooted(f)) this.breakAction(f);
      else this.stepReel(f, f.action);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'cageLeap') {
      this.stepCageLeap(f, f.action);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'hookDash') {
      // E2 돌진 도중에도 평타(W)를 쓸 수 있다: 평타·강화 평타(Q1/Q2)는 즉시 나가고 돌진은 계속된다(끊기지 않는다)
      if (input?.attack) this.tryBasicAttack(f, def, input.attack.aim);
      if (f.action?.kind === 'hookDash') this.stepHookDash(f, f.action, def);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }
    if (f.action?.kind === 'queenDash') {
      // 돌진 중에 누른 평타는 버퍼에 보관했다가 돌진이 끝나는 순간 처형으로 나간다
      if (input?.attack && !f.bufferedAttack) f.bufferedAttack = { aim: input.attack.aim, tick: this.tick };
      this.stepQueenDash(f, f.action);
      f.inBush = isInBush(this.grid, f.pos);
      return;
    }

    const move = input ? clampLen(input.move, 1) : { x: 0, y: 0 };
    // 속박: 이동 입력을 무시한다(제자리 공격·스킬은 가능)
    // VELIKA: 벽에 붙어 있는 동안은 이동할 수 없다(평타·스킬은 가능)
    const attached = (f.hookAttachedUntilTick ?? 0) > this.tick;
    const still = this.isRooted(f) || attached;
    // DOZE 구름 위: 이동 방향이 바로 바뀌지 않는다
    const turn = still ? 0 : this.slipAt(f);
    f.slip = turn ? slipStep(f.slip, move, turn, TICK_DT) : undefined;
    const go = f.slip ?? move;
    if (len(go) > 0.05 && !still) {
      const speed = effectiveMoveSpeed(f, def.moveSpeed, this.tick) * TICK_DT * (1 - this.slowAt(f));
      const next = moveCircle(this.grid, f.pos, f.radius, go.x * speed, go.y * speed);
      f.moving = dist(next, f.pos) > 1e-4;
      f.pos = next;
      if (len(move) > 0.05) f.facing = angleOf(move);
    }
    f.inBush = isInBush(this.grid, f.pos);

    // 공을 든 파이터: 공격 입력 = 차기, 궁극기 입력 = 강슛(게이지가 찼을 때). 보통 공격·궁극기는 못 쓴다
    if (this.ball?.carrierId === f.id) {
      f.soulCharge = undefined;
      if (input?.super && f.superCharge >= 1 - EPS) this.kickBall(f, input.super.aim, true);
      else if (input?.attack) {
        if (f.ammo >= 1 - EPS) {
          f.ammo = Math.max(0, f.ammo - 1);
          this.kickBall(f, input.attack.aim, false);
        } else {
          this.events.push({ type: 'noAmmo', unitId: f.id });
        }
      }
      return;
    }

    // 새 공격: 진행 중인 행동(연사 포함)이 없을 때만. 궁극기가 나가면 같은 틱의 기본 공격은 무시
    if (def.soulKit && this.stepSoulCharge(f, def, input)) return;
    if (!f.action && input && f.drumUntilTick === undefined) {
      if (input.super && f.morph?.free) this.superFromMorph(f, def, input.super.aim);
      else if (input.super && f.superCharge >= 1 - EPS) {
        this.startAttack(f, def, true, input.super.aim);
      } else if (input.skill && hasSkillButton(def)) {
        this.useSkill(f, def, input.skill.aim);
      } else if (input.attack) {
        this.tryBasicAttack(f, atk, input.attack.aim);
      }
    }
    if (atk.attack.flame) this.stepFlame(f, atk, input);

    if (f.action?.kind === 'burst') this.continueBurst(f, f.action);
  }

  /**
   * 기본 공격 입력 한 번. 저격수 연발 금지·VELIKA 강화 평타 후딜(nextAttackTick) 안의 입력은 무시한다(탄·게이지 소모·noAmmo 없음).
   * VELIKA는 강화 평타(Q1/Q2)나 R 직후 Q2가 켜져 있으면 탄창을 쓰지 않고 그것이 나간다. 아니면 탄창이 있을 때만 평타
   */
  private tryBasicAttack(f: Fighter, def: FighterDef, aim: Aim) {
    if ((f.spinUntilTick ?? 0) > this.tick) return; // 회전 베기 중에는 평타를 쓸 수 없다
    if ((f.nextAttackTick ?? 0) > this.tick) return;
    if (def.attack.flame) {
      // SIZZLE: 톡 치면 잠깐 뿜는다(누르고 있는 동안은 input.hold로 이어진다)
      if (f.ammo < def.attack.flame.restartAmmo) this.events.push({ type: 'noAmmo', unitId: f.id });
      else f.flame = { ...(f.flame ?? { startTick: NEVER, lastTick: NEVER, dir: f.facing }), aim, tapUntil: this.tick + secToTicks(def.attack.flame.tapSec) };
      return;
    }
    if (def.hookKit) {
      const stage = this.strikeStage(f);
      if (stage) {
        this.startStrike(f, def, aim, stage);
        return;
      }
    }
    if (f.ammo >= 1 - EPS) this.startAttack(f, def, false, aim);
    else this.events.push({ type: 'noAmmo', unitId: f.id });
  }

  /** VELIKA 평타 선딜이 끝났다: 판정 시점의 시전자 위치(선딜 중 따라 움직인다)와 누른 순간의 방향으로 부채꼴 판정(외곽 고리 규칙 그대로) */
  private fireSweep(f: Fighter, def: FighterDef) {
    const sw = f.sweep!;
    f.sweep = undefined;
    this.markCombat(f);
    const spec = this.specOf(f, def, false);
    if (sw.ratio !== undefined) {
      this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir: sw.dir });
      this.fireCast(f, spec, sw.dir, sw.ratio);
      return;
    }
    if (sw.knockback !== undefined) spec.knockback = sw.knockback;
    if (sw.charged && spec.charge) {
      spec.damage = spec.charge.damage;
      spec.projectileRadius = spec.charge.radius;
      spec.charged = true;
      if (sw.retried) spec.retried = true;
      this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir: sw.dir });
      this.fireSpread(f, spec, sw.dir);
      return;
    }
    this.doMelee(f, spec, sw.dir);
  }

  /** 이 파이터가 실제로 쓰는 공격 사양: shotSpec에 진화 사거리(VOLLEY +1칸)를 반영한다 */
  private specOf(f: Fighter, def: FighterDef, isSuper: boolean, superSourceId?: FighterId): ShotSpec {
    const spec = shotSpec(def, isSuper, superSourceId);
    if (!f.evolved && !f.cogStage) return spec;
    const range = isSuper ? effectiveRange(f, spec) : effectiveAttackRange(f, spec.range);
    return range === spec.range ? spec : { ...spec, range };
  }

  /** 진화 ORBIT: 이번 평타의 탄이 강력 로켓이다(startAttack이 켜고 끝에서 끈다. spawnShot이 읽는다) */
  private heavyNext = false;

  private startAttack(f: Fighter, def: FighterDef, isSuper: boolean, aim: Aim) {
    const superSourceId = isSuper && def.chainKit ? f.copiedSuperId : undefined;
    const spec = this.specOf(f, def, isSuper, superSourceId);
    // 속박 중에는 이동기(돌진·점프)를 쓸 수 없다. 탄·게이지도 쓰지 않는다
    if (this.isRooted(f) && (spec.kind === 'dash' || spec.kind === 'leap' || spec.kind === 'cage' || spec.kind === 'reel')) return;
    // VELIKA 궁극기: 락온할 적이 없으면 취소(게이지·복사 유지)
    let cageTarget: Unit | null = null;
    if (isSuper && spec.kind === 'cage') {
      cageTarget = this.planCage(f, spec, aim);
      if (!cageTarget) return;
    }
    const { dir, ratio } =
      spec.kind === 'cage'
        ? { dir: angleOf({ x: cageTarget!.pos.x - f.pos.x, y: cageTarget!.pos.y - f.pos.y }), ratio: 1 }
        : spec.kind === 'leap'
          ? resolveLeapAim(this, f, aim, spec.slam ? spec.range : undefined)
          : spec.kind === 'guard' || spec.kind === 'drum'
            ? { dir: f.facing, ratio: 1 }
            : resolveAim(this, f, aim, spec.range);
    // SNARE 궁극기: 놓을 수 있는 덫 자리가 하나도 없으면 취소(게이지·복사 유지)
    let trapSpots: Vec2[] = [];
    if (isSuper && spec.kind === 'trap') {
      trapSpots = this.planTraps(f, spec, dir, ratio);
      if (!trapSpots.length) return;
    }
    // KILN 궁극기: 벽을 세울 칸이 하나도 없으면 취소(게이지 유지)
    let wallSpots: Vec2[] = [];
    if (isSuper && spec.kind === 'wall') {
      wallSpots = this.planWall(f, spec, dir, ratio);
      if (!wallSpots.length) return;
    }
    // MITE 평타: 놓을 수 있는 폭탄 자리가 하나도 없으면 취소(탄창 유지)
    let minePlan: { center: Vec2; spots: Vec2[] } | null = null;
    if (!isSuper && spec.kind === 'mine') {
      minePlan = this.planMines(f, spec.mine!, dir, ratio, spec.range);
      if (!minePlan.spots.length) return;
    }
    // MITE 궁극기: 머리가 이미 나가 있으면(머리 없음) 쓸 수 없다(게이지 유지). CHAINER 복사는 본체에 머리가 없으므로 해당 없음
    if (isSuper && spec.kind === 'head' && f.headless && !superSourceId) return;
    if (isSuper) {
      this.spendSuper(f);
      if (getFighter(superSourceId ?? f.fighterId).super.chargeCap !== undefined) this.chargeLeft.set(f.id, getFighter(superSourceId ?? f.fighterId).super.chargeCap!);
      // 진화 CASK: 첫 굴러가기는 충전을 남겨 둔다(첫 번째가 끝난 뒤 secondWindowSec 안에 다시 누르면 두 번째가 나간다). 두 번째는 정상 소모
      if (f.evolved && f.fighterId === 'cask' && !superSourceId) {
        if ((f.caskSecondUntilTick ?? 0) > this.tick) f.caskSecondUntilTick = undefined;
        else {
          f.superCharge = 1;
          f.caskSecondUntilTick = this.tick + secToTicks(spec.range / spec.projectileSpeed + EVOLUTION_ABILITY.cask.secondWindowSec);
        }
      }
      // VELIKA: 벽에 붙어 있다가 R을 쓰면 E는 거기서 끝난다(쿨다운 시작)
      if (f.hookAttachedUntilTick !== undefined && def.hookKit) this.endHook(f, def, 'interrupt', def.hookKit.skillCooldown);
      if (f.evolved && f.fighterId === 'grizzle' && !superSourceId) {
        const cfg = EVOLUTION_ABILITY.grizzle;
        f.speedBoostUntilTick = this.tick + secToTicks(cfg.sec);
        this.events.push({ type: 'speedBoost', unitId: f.id, untilTick: f.speedBoostUntilTick, mult: cfg.moveSpeedMult });
      }
      if (superSourceId) {
        f.copiedSuperId = undefined;
        f.copiedSuperExpiresTick = undefined;
      }
    }
    else {
      // SLUGGER: 풀 스매시가 장전돼 있으면 이번 휘두르기가 밀쳐 낸다
      if (spec.smash && f.smashReady) {
        spec.knockback = spec.smash.knockback;
        f.smashReady = false;
        f.smashAtTick = this.tick + secToTicks(spec.smash.loadSec);
      }
      const heat = def.attack.heat;
      if (heat && f.heat) spec.damage = Math.round(spec.damage * (1 + (heat.damageMult - 1) * (rageStacks(f.heat) / heat.stages)));
      if (spec.charge && f.charged) {
        spec.damage = spec.charge.damage;
        spec.charged = true;
        if (f.chargeRetried) spec.retried = true;
        f.charged = false;
        f.chargeRetried = false;
      }
      f.ammo = Math.max(0, f.ammo - 1);
      if (f.heavyRocketReady && !superSourceId && spec.kind === 'burst') {
        // 진화 ORBIT: 장전된 강력 로켓이 이번 평타로 나간다(spawnShot이 heavyNext를 읽는다). 다시 15초를 센다
        f.heavyRocketReady = false;
        f.heavyRocketAtTick = this.tick + secToTicks(EVOLUTION_ABILITY.orbit.loadSec);
        this.heavyNext = true;
      }
      // MASQUE: 탄창의 마지막 발은 잃은 체력 비례 피해가 붙고, 쏘면 잠깐 빨라진다
      if (def.attack.mag) f.magReadyTick = this.tick + secToTicks(f.ammo < 1 ? def.attack.mag.reloadSec : def.attack.mag.idleSec);
      const fourth = def.attack.fourth;
      if (fourth && f.ammo < 1) {
        spec.lostHpRatio = fourth.lostHpRatio;
        f.hasteUntilTick = this.tick + secToTicks(fourth.sec);
        f.hasteMult = f.evolved && f.fighterId === 'masque' ? EVOLUTION_ABILITY.masque.fourthSpeedMult : fourth.speedMult;
      }
      if (spec.minShotInterval) f.nextAttackTick = this.tick + Math.max(1, secToTicks(spec.minShotInterval));
    }
    f.facing = dir;
    const wasStealth = (f.stealthUntilTick ?? 0) > this.tick;
    this.markCombat(f);
    // FLINT 달궈진 탄은 선딜 뒤 실제로 나갈 때 알린다(쏘는 동작과 탄이 같이 보이게)
    const cast = !isSuper && spec.kind !== 'melee' && !!def.attack.windupSec;
    if (!(spec.charged && spec.charge) && !cast) this.events.push({ type: 'attack', unitId: f.id, isSuper, dir });
    // KARIA 평타: 돌진 직후면 처형, 아니면 원소 링 한 발
    if (!isSuper && def.elementKit) {
      if (this.execActive(f)) this.fireExecution(f, def, spec, wasStealth);
      else this.fireQueenStrike(f, def, spec, dir, wasStealth);
      return;
    }
    // Chainer 패시브 평타: 중첩이 있으면 이번 평타는 주변 원형 타격만 나간다(Q 내리치기는 나가지 않는다)
    if (!isSuper && def.chainKit && f.passiveStacks && f.passiveStacks > 0) {
      f.passiveStacks--;
      this.doMelee(f, { ...spec, kind: 'melee', damage: def.chainKit.passiveDamage, range: def.chainKit.passiveRadius, spreadDeg: 360 }, dir);
      return;
    }
    // FLINT 달궈진 탄: 짧은 선딜 뒤에 나간다
    if (spec.charged && spec.charge) {
      const fireTick = this.tick + Math.max(1, secToTicks(spec.charge.windupSec));
      f.sweep = { fireTick, from: { ...f.pos }, dir, charged: true, ...(spec.retried ? { retried: true } : {}) };
      f.nextAttackTick = Math.max(f.nextAttackTick ?? 0, fireTick);
      return;
    }
    if (cast) {
      const fireTick = this.tick + Math.max(1, secToTicks(def.attack.windupSec!));
      f.sweep = { fireTick, from: { ...f.pos }, dir, ratio };
      f.nextAttackTick = Math.max(f.nextAttackTick ?? 0, fireTick);
      return;
    }
    // VELIKA 평타: 선딜(windupSec) 동안 범위를 보여 준 뒤 시작 순간의 위치·방향으로 판정한다
    if (!isSuper && spec.kind === 'melee' && def.attack.windupSec) {
      const fireTick = this.tick + Math.max(1, secToTicks(def.attack.windupSec));
      f.sweep = { fireTick, from: { ...f.pos }, dir, ...(spec.smash ? { knockback: spec.knockback } : {}) };
      f.nextAttackTick = Math.max(f.nextAttackTick ?? 0, fireTick);
      if (def.hookKit) this.events.push({ type: 'velikaSweepWarn', unitId: f.id, from: { ...f.pos }, dir, range: spec.range, arc: spec.spreadDeg, outerFrom: spec.outer?.from ?? spec.range, startTick: this.tick, fireTick });
      return;
    }
    switch (spec.kind) {
      case 'spread':
        if (spec.parallelWidth) this.fireParallel(f, spec, dir);
        else this.fireSpread(f, spec, dir);
        break;
      case 'thrust': // 선딜 없는 즉시 판정(KETTLE)
        this.thrust(f, spec, dir);
        break;
      case 'cups':
        this.castCups(f, spec, dir);
        break;
      case 'radial':
        this.fireRadial(f, spec, dir);
        break;
      case 'chain':
        this.fireChainSlam(f, spec, dir, ratio);
        break;
      case 'steal':
        this.launchSuperSteal(f, spec, dir);
        break;
      case 'burst': {
        const act: BurstAction = { kind: 'burst', remaining: spec.count, nextTick: this.tick, dir, isSuper, ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}) };
        if (spec.scatter) act.order = this.shuffled(spec.count);
        f.action = act;
        this.continueBurst(f, act);
        break;
      }
      case 'reel':
        this.fireSpread(f, spec, dir);
        break;
      case 'pages':
        this.throwPages(f, spec, dir);
        break;
      case 'dash':
        f.action = { kind: 'dash', dir, remaining: spec.range, speed: spec.projectileSpeed, hitIds: [], isSuper, ...(spec.roundTrip ? { home: { ...f.pos } } : {}), ...(spec.unstoppable ? { unstoppable: true } : {}), ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}) };
        // CASK: 굴러가는 동안 받는 피해 감소(굴러가기가 일찍 끝나면 stepDash가 바로 푼다)
        if (spec.rollReduce) {
          const until = this.tick + Math.max(1, secToTicks(spec.range / spec.projectileSpeed)) + 1;
          const active = (f.damageReduceUntilTick ?? 0) > this.tick;
          f.damageReduceUntilTick = Math.max(f.damageReduceUntilTick ?? 0, until);
          f.damageReduceAmount = Math.max(active ? (f.damageReduceAmount ?? 0) : 0, spec.rollReduce);
        }
        break;
      case 'guard':
        this.grantGuard(f, spec);
        break;
      case 'melee':
        if (spec.count > 1) {
          // 다단 근접(BASTION 연타): 연사와 같은 행동으로 burstInterval마다 한 번씩 부채꼴 판정
          const act: BurstAction = { kind: 'burst', remaining: spec.count, nextTick: this.tick, dir, isSuper, ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}) };
          f.action = act;
          this.continueBurst(f, act);
        } else this.doMelee(f, spec, dir);
        break;
      case 'lob':
        this.fireLob(f, spec, dir, ratio);
        break;
      case 'leap':
        this.startLeap(f, spec, dir, ratio);
        break;
      case 'zone':
        this.placeZone(f, spec, dir, ratio);
        break;
      case 'shockwave':
        this.fireShockwave(f, spec, dir);
        break;
      case 'summon':
        this.castSummon(f, spec, dir);
        break;
      case 'barrage':
        this.castBarrage(f, spec, dir, ratio);
        break;
      case 'wave':
        this.castWave(f, spec, dir);
        break;
      case 'turret':
        this.castTurret(f, spec, dir);
        break;
      case 'battery':
        this.castBattery(f, spec, dir, ratio);
        break;
      case 'boomerang':
        this.throwBoomerang(f, spec, dir);
        break;
      case 'spin':
        this.startSpin(f, spec);
        break;
      case 'gust':
        this.castGust(f, spec, dir);
        break;
      case 'storm':
        this.castStorm(f, spec, dir, ratio);
        break;
      case 'aura':
        this.castAura(f, spec);
        break;
      case 'drum':
        this.startDrum(f, spec);
        break;
      case 'wall':
        this.buildWall(f, spec, wallSpots);
        break;
      case 'gale':
        this.castGale(f, spec, dir);
        break;
      case 'bird':
        this.castBird(f, spec, dir);
        break;
      case 'finale': {
        const fin = spec.finale!;
        f.finale = { dir, left: spec.count, untilTick: this.tick + secToTicks(fin.sec), nextTick: this.tick + secToTicks(fin.delaySec), ...(superSourceId ? { superSourceId } : {}) };
        f.moving = false;
        break;
      }
      case 'rush':
        this.startRush(f, spec);
        break;
      case 'depot':
        this.castDepot(f, spec, dir);
        break;
      case 'trap':
        this.placeTraps(f, spec, trapSpots);
        break;
      case 'cage':
        this.startCageLeap(f, spec, cageTarget!);
        break;
      case 'mine':
        this.throwMines(f, spec, dir, minePlan!);
        break;
      case 'head':
        this.throwHead(f, spec, dir);
        break;
      case 'cabinet':
        this.deployCabinet(f, spec, dir, ratio);
        break;
    }
    this.heavyNext = false;
  }

  // ───────────── TUNER 궁극기: 치유 공명파(부채꼴 관통) ─────────────

  /**
   * 큰 치유 공명파: 조준 방향 spreadDeg 부채꼴로 projectileSpeed로 퍼져 range까지 간다(벽 무시, 관통).
   * 시전 순간 시전자 자신을 먼저 치유하고, 이후 부채꼴이 닿는 아군 파이터를 한 번씩 치유한다
   * (최대 체력의 healRatio, 체력 비율이라 레벨 배율 없음, heal 사건의 sourceId = 시전자). 적에게는 아무 효과도 없다.
   * 개체는 Projectile(fan 필드)이라 스냅샷·SimView로 그대로 전달된다. pos = 파면 중심(origin에서 dir 쪽으로 진행한 만큼).
   */
  private castWave(f: Fighter, spec: ShotSpec, dir: number) {
    const w = spec.wave;
    if (!w) return;
    const id = this.nextId++;
    this.projectiles.push({
      id,
      type: 'projectile',
      ownerId: f.id,
      team: f.team,
      pos: { ...f.pos },
      vel: fromAngle(dir, spec.projectileSpeed),
      radius: SUPER_PROJECTILE_RADIUS,
      // 진화 TUNER: 치유파가 부채꼴 안 적에게도 피해(복사 궁극기 제외)
      damage: f.evolved && f.fighterId === 'tuner' && !spec.superSourceId ? EVOLUTION_ABILITY.tuner.superDamage : 0,
      remaining: spec.range,
      isSuper: true,
      ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
      breaksWalls: false,
      knockback: 0,
      pierce: true,
      hitIds: [f.id],
      fan: { origin: { ...f.pos }, dir, spreadDeg: spec.spreadDeg, range: spec.range, healRatio: w.healRatio },
    });
    this.events.push({ type: 'resonance', unitId: f.id, projectileId: id, pos: { ...f.pos }, dir, spreadDeg: spec.spreadDeg, range: spec.range, speed: spec.projectileSpeed });
    this.heal(f, Math.round(f.maxHp * w.healRatio), f.id);
  }

  /**
   * 치유 공명파 한 틱: 파면이 projectileSpeed로 나아가며(벽 무시) 부채꼴(꼭짓점 origin, 반지름 = 지금까지 간 거리) 안에 들어온
   * 살아 있는 아군 파이터를 한 번씩 치유한다. 적·더미·소환물은 무시. 계속 가면 true.
   */
  private stepFan(p: Projectile): boolean {
    const fan = p.fan!;
    const step = Math.min(len(p.vel) * TICK_DT, p.remaining);
    p.pos = { x: p.pos.x + Math.cos(fan.dir) * step, y: p.pos.y + Math.sin(fan.dir) * step };
    p.remaining -= step;
    const reach = fan.range - p.remaining;
    const half = (fan.spreadDeg * Math.PI) / 360;
    for (const u of this.units) {
      const ally = u.type === 'fighter' && u.alive && u.team === p.team;
      // 진화 TUNER(p.damage > 0): 적(파이터·더미·소환물)도 한 번씩 맞는다. 피해는 시야가 트인 적만(벽 너머는 못 맞힘)
      const foe = p.damage > 0 && isHittable(u) && u.team !== p.team;
      if ((!ally && !foe) || p.hitIds.includes(u.id)) continue;
      const d = dist(fan.origin, u.pos);
      if (d - u.radius > reach) continue;
      if (d > u.radius) {
        const ang = Math.abs(angleDiff(angleOf({ x: u.pos.x - fan.origin.x, y: u.pos.y - fan.origin.y }), fan.dir));
        if (ang > half + Math.asin(Math.min(1, u.radius / d))) continue;
      }
      if (foe && !hasLineOfSight(this.grid, fan.origin, u.pos)) continue;
      p.hitIds.push(u.id);
      if (foe) this.damage(u, p.damage, p.ownerId, true);
      else this.heal(u as Fighter, Math.round(u.maxHp * fan.healRatio), p.ownerId);
    }
    if (p.remaining <= 1e-3) {
      this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'range' });
      return false;
    }
    return true;
  }

  // ───────────── BASTION 궁극기: 방패(받는 피해 감소) ─────────────

  /** 시전 순간부터 durationSec초 동안 받는 피해를 reduce만큼 줄인다(이동·피해·밀침 없음. 더 긴 쪽·센 쪽 유지) */
  private grantGuard(f: Fighter, spec: ShotSpec) {
    const g = spec.guard;
    if (!g) return;
    const until = this.tick + secToTicks(g.durationSec);
    const active = (f.damageReduceUntilTick ?? 0) > this.tick;
    f.damageReduceUntilTick = Math.max(f.damageReduceUntilTick ?? 0, until);
    f.damageReduceAmount = Math.max(active ? (f.damageReduceAmount ?? 0) : 0, g.reduce);
    this.events.push({ type: 'guard', unitId: f.id, untilTick: f.damageReduceUntilTick, reduce: f.damageReduceAmount });
  }

  // ───────────── BOOMER ─────────────

  /** 내 곡괭이가 날아다니는 중인가(그동안은 탄창이 차지 않는다. 받으면 즉시 재장전) */
  private pickOut(f: Fighter): boolean {
    for (const p of this.projectiles) if (p.boomerang && !p.boomerang.page && p.ownerId === f.id) return true;
    return false;
  }

  /** 곡괭이 던지기: 조준 방향으로 range칸까지 나가며(벽에 막히면 바로 돌아선다) 오갈 때 적마다 한 번씩 맞힌다 */
  private throwBoomerang(f: Fighter, spec: ShotSpec, dir: number) {
    const b = spec.boomerang;
    if (!b) return;
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: f.id,
      team: f.team,
      pos: { ...f.pos },
      vel: fromAngle(dir, spec.projectileSpeed),
      radius: spec.projectileRadius ?? PROJECTILE_RADIUS,
      damage: spec.damage,
      remaining: spec.range,
      isSuper: false,
      breaksWalls: false,
      knockback: 0,
      pierce: true,
      boomerang: { phase: 'out', returnSpeed: b.returnSpeed, expireTick: this.tick + secToTicks(b.lifeSec) },
      hitIds: [],
    });
  }

  /** FOLIO 책장 넘기기: 책장들이 부채꼴로 나갔다가 돌아온다. 오갈 때 적마다 한 번씩, 나에게서 멀수록 아프다 */
  private throwPages(f: Fighter, spec: ShotSpec, dir: number) {
    const c = spec.pages;
    if (!c) return;
    const radius = spec.projectileRadius ?? SUPER_PROJECTILE_RADIUS;
    for (let i = 0; i < spec.count; i++) {
      const k = spec.count > 1 ? i / (spec.count - 1) - 0.5 : 0;
      this.projectiles.push({
        id: this.nextId++,
        type: 'projectile',
        ownerId: f.id,
        team: f.team,
        pos: { ...f.pos },
        vel: fromAngle(dir + (k * spec.spreadDeg * Math.PI) / 180, spec.projectileSpeed),
        radius,
        wallRadius: Math.min(PROJECTILE_RADIUS, radius),
        damage: spec.damage,
        ...(spec.damageFar !== undefined ? { damageFar: spec.damageFar, range: spec.range } : {}),
        remaining: spec.range,
        isSuper: true,
        ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
        breaksWalls: false,
        knockback: 0,
        pierce: true,
        boomerang: { phase: 'out', returnSpeed: c.returnSpeed, expireTick: this.tick + secToTicks(c.lifeSec), page: true },
        hitIds: [],
      });
    }
  }

  private stepBoomerang(p: Projectile): boolean {
    const bm = p.boomerang!;
    const owner = this.getUnit(p.ownerId);
    if (owner?.type !== 'fighter' || !owner.alive || this.tick >= bm.expireTick || this.over) {
      this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'range' });
      return false;
    }
    const sweepHits = (to: Vec2, limit: number) => {
      const hits: { u: Unit; t: number }[] = [];
      for (const u of this.units) {
        if (!isHittable(u) || u.team === p.team || p.hitIds.includes(u.id)) continue;
        const t = segmentCircleT(p.pos, to, u.pos, u.radius + p.radius);
        if (t >= 0 && t <= limit + 1e-9) hits.push({ u, t });
      }
      hits.sort((a, b) => a.t - b.t || a.u.id - b.u.id);
      for (const h of hits) {
        p.hitIds.push(h.u.id);
        this.projectileHit(p, h.u, dist(owner.pos, h.u.pos));
      }
    };
    const turn = () => {
      bm.phase = 'back';
      p.hitIds = [];
      this.events.push({ type: 'boomerangTurn', id: p.id, pos: { ...p.pos } });
    };
    if (bm.phase === 'out') {
      const speed = len(p.vel);
      const stepLen = Math.min(speed * TICK_DT, p.remaining);
      const to = { x: p.pos.x + (p.vel.x / speed) * stepLen, y: p.pos.y + (p.vel.y / speed) * stepLen };
      const sweep = sweepCircle(this.grid, p.pos, to, p.wallRadius ?? p.radius, {});
      const reach = sweep.hit ? { ...sweep.point } : to;
      sweepHits(reach, 1);
      p.pos = reach;
      p.remaining -= sweep.hit ? dist(p.pos, reach) + 0 : stepLen;
      if (sweep.hit || p.remaining <= 1e-3) turn();
      return true;
    }
    // 돌아오는 길: 매 틱 내 현재 위치로 방향을 틀어 벽을 통과해 따라온다
    const dx = owner.pos.x - p.pos.x;
    const dy = owner.pos.y - p.pos.y;
    const dl = Math.hypot(dx, dy);
    const step = bm.returnSpeed * TICK_DT;
    if (dl <= owner.radius + p.radius + step) {
      if (bm.page) {
        // 진화 FOLIO: 돌아온 책장을 받을 때마다 회복
        if (owner.evolved && owner.fighterId === 'folio' && !p.superSourceId) this.heal(owner, EVOLUTION_ABILITY.folio.healPerPage);
      } else {
        owner.ammo = Math.min(owner.maxAmmo, owner.ammo + 1);
        this.events.push({ type: 'boomerangCatch', id: p.id, unitId: owner.id, pos: { ...p.pos } });
      }
      this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'hit' });
      return false;
    }
    p.vel = { x: (dx / dl) * bm.returnSpeed, y: (dy / dl) * bm.returnSpeed };
    const to = { x: p.pos.x + (dx / dl) * step, y: p.pos.y + (dy / dl) * step };
    sweepHits(to, 1);
    p.pos = to;
    return true;
  }

  /** 회전 베기 시작: durationSec 동안 돌며 이동(평타 불가). 진화하면 받는 피해 감소도 같이 건다 */
  private startSpin(f: Fighter, spec: ShotSpec) {
    const sp = spec.spin;
    if (!sp) return;
    f.spinUntilTick = this.tick + secToTicks(sp.durationSec);
    f.spinNextTick = this.tick + 1; // 시작하자마자 첫 베기(3초에 10번)
    if (f.evolved && f.fighterId === 'boomer') {
      f.damageReduceUntilTick = Math.max(f.damageReduceUntilTick ?? 0, f.spinUntilTick);
      f.damageReduceAmount = Math.max((f.damageReduceUntilTick ?? 0) > this.tick ? (f.damageReduceAmount ?? 0) : 0, EVOLUTION_ABILITY.boomer.damageReduce);
    }
    this.events.push({ type: 'spin', unitId: f.id, untilTick: f.spinUntilTick, radius: sp.radius });
  }

  /** 회전 베기 한 틱: interval마다 몸 둘레 반경 안(벽 무관)의 보이는 적을 벤다. 적중마다 궁극기가 찬다 */
  private stepSpin(f: Fighter) {
    const sp = getFighter('boomer').super.spin!;
    if (this.tick >= (f.spinUntilTick ?? 0)) {
      f.spinUntilTick = undefined;
      f.spinNextTick = undefined;
      return;
    }
    if (this.tick < (f.spinNextTick ?? 0)) return;
    f.spinNextTick = this.tick + Math.max(1, secToTicks(sp.interval));
    this.markCombat(f);
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      if (dist(u.pos, f.pos) > sp.radius + u.radius) continue;
      this.damage(u, sp.damage, f.id, true);
    }
  }

  // ───────────── MORTAR 궁극기: 폭탄 포탑 ─────────────

  /** 폭탄 포탑 설치: 조준 지점(최대 range칸, 벽 너머 가능)에 세운다. 시전자당 1개(다시 세우면 교체). 첫 발은 interval초 뒤 */
  private castBattery(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const b = spec.battery;
    if (!b) return;
    const d = Math.max(1, spec.range * Math.max(0, Math.min(1, ratio)));
    const want = this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
    const pos = this.findLanding(f.pos, want, b.radius);
    const hp = Math.round(b.hp * powerMult(f.power));
    let g = this.units.find((u): u is SimDummy => this.isSentry(u) && (u as SimDummy).ownerId === f.id && !!(u as SimDummy).battery);
    const replaced = !!g && g.alive;
    if (!g) {
      g = {
        id: this.nextId++,
        type: 'dummy',
        behavior: 'turret',
        team: f.team,
        pos: { ...pos },
        spawn: { ...pos },
        radius: b.radius,
        hp,
        maxHp: hp,
        alive: true,
        respawnTick: GOLEM_NEVER,
        facing: dir,
        lastCombatTick: NEVER,
        knock: null,
      };
      this.addUnit(g);
    }
    g.team = f.team;
    g.pos = { ...pos };
    g.spawn = { ...pos };
    g.radius = b.radius;
    g.hp = hp;
    g.maxHp = hp;
    g.alive = true;
    g.respawnTick = GOLEM_NEVER;
    g.facing = dir;
    g.lastCombatTick = NEVER;
    g.knock = null;
    g.stunnedUntilTick = undefined;
    g.ownerId = f.id;
    g.battery = true;
    g.expireTick = this.tick + secToTicks(b.lifeSec);
    g.nextFireTick = this.tick + Math.max(1, secToTicks(b.interval));
    this.events.push({ type: 'battery', unitId: f.id, turretId: g.id, pos: { ...pos }, replaced });
  }

  /**
   * 폭탄 포탑 한 틱: 수명이 끝나면 사라진다. interval마다 사거리 안 보이는 가장 가까운 적(진화 MORTAR: 사거리 안 모든 적)에게
   * flightSec 날아가는 포물선 포탄(Lob)을 쏜다. 피해·처치·궁극기 충전은 설치한 파이터 것(레벨 배율). 대상이 없으면 대기
   */
  private stepBattery(d: SimDummy) {
    const b = getFighter('mortar').super.battery!;
    if (d.expireTick !== undefined && this.tick >= d.expireTick) {
      d.alive = false;
      d.hp = 0;
      this.events.push({ type: 'batteryEnd', turretId: d.id, pos: { ...d.pos }, reason: 'expired' });
      return;
    }
    if ((d.stunnedUntilTick ?? 0) > this.tick || this.tick < (d.nextFireTick ?? 0)) return;
    const owner = d.ownerId !== undefined ? this.getUnit(d.ownerId) : undefined;
    if (owner?.type !== 'fighter') return;
    const evolved = owner.evolved && owner.fighterId === 'mortar';
    const reach = evolved ? EVOLUTION_ABILITY.mortar.range : b.fireRange;
    const inRange: Unit[] = [];
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team || !isVisibleTo(this, u, d.team)) continue;
      if (dist(d.pos, u.pos) - u.radius > reach) continue;
      inRange.push(u);
    }
    if (!inRange.length) return;
    let targets = inRange;
    if (!evolved) {
      let best = inRange[0]!;
      for (const u of inRange) if (dist(d.pos, u.pos) < dist(d.pos, best.pos)) best = u;
      targets = [best];
    }
    d.nextFireTick = this.tick + Math.max(1, secToTicks(b.interval));
    d.lastCombatTick = this.tick;
    const flight = Math.max(1, secToTicks(b.flightSec));
    for (const u of targets) {
      const to = { ...u.pos };
      d.facing = angleOf({ x: to.x - d.pos.x, y: to.y - d.pos.y });
      this.lobs.push({
        id: this.nextId++,
        type: 'lob',
        ownerId: owner.id,
        team: d.team,
        from: { ...d.pos },
        to,
        startTick: this.tick,
        endTick: this.tick + flight,
        damage: b.damage,
        aoeRadius: b.aoeRadius,
        isSuper: true,
        breaksWalls: false,
        battery: true,
      });
      this.events.push({ type: 'batteryShot', turretId: d.id, unitId: owner.id, from: { ...d.pos }, to, flightTicks: flight });
    }
  }

  // ───────────── SPARK 궁극기: 자동 포탑 ─────────────

  /** 소환물인가(골렘, 또는 ownerId가 있는 포탑). 연습장 turret 더미는 ownerId가 없어 소환물이 아니다 */
  private isSummon(u: Unit): boolean {
    return u.type === 'dummy' && (u.behavior === 'golem' || u.behavior === 'head' || u.behavior === 'cabinet' || u.behavior === 'depot' || u.behavior === 'drone' || u.behavior === 'cup' || (u.behavior === 'turret' && u.ownerId !== undefined));
  }

  /** SPARK 포탑(ownerId가 있는 turret 더미)인가 */
  private isSentry(u: Unit): boolean {
    return u.type === 'dummy' && u.behavior === 'turret' && u.ownerId !== undefined;
  }

  /**
   * 포탑 설치: 조준 방향 spawnDist 앞에 세운다. 수명 없음(부서질 때까지), 시전자당 1개: 같은 개체를 다시 세우고
   * 이전 포탑이 살아 있었으면 replaced(이전 것은 사라진다). 체력은 시전자 레벨 배율을 받는다. 처음 spawnDelay 동안은 쏘지 않는다.
   */
  private castTurret(f: Fighter, spec: ShotSpec, dir: number) {
    const t = spec.turret;
    if (!t) return;
    const want = this.clampToMap({ x: f.pos.x + Math.cos(dir) * t.spawnDist, y: f.pos.y + Math.sin(dir) * t.spawnDist });
    const pos = this.findLanding(f.pos, want, t.radius);
    const hp = Math.round(t.hp * powerMult(f.power));
    let g = this.units.find((u): u is SimDummy => this.isSentry(u) && (u as SimDummy).ownerId === f.id && !(u as SimDummy).battery);
    const replaced = !!g && g.alive;
    if (!g) {
      g = {
        id: this.nextId++,
        type: 'dummy',
        behavior: 'turret',
        team: f.team,
        pos: { ...pos },
        spawn: { ...pos },
        radius: t.radius,
        hp,
        maxHp: hp,
        alive: true,
        respawnTick: GOLEM_NEVER,
        facing: dir,
        lastCombatTick: NEVER,
        knock: null,
      };
      this.addUnit(g);
    }
    g.team = f.team;
    g.pos = { ...pos };
    g.spawn = { ...pos };
    g.radius = t.radius;
    g.hp = hp;
    g.maxHp = hp;
    g.alive = true;
    g.respawnTick = GOLEM_NEVER;
    g.facing = dir;
    g.lastCombatTick = NEVER;
    g.knock = null;
    g.stunnedUntilTick = undefined;
    g.ownerId = f.id;
    g.nextFireTick = this.tick + Math.max(1, secToTicks(t.spawnDelay));
    this.events.push({ type: 'turret', unitId: f.id, turretId: g.id, pos: { ...pos }, replaced });
  }

  /**
   * 포탑 한 틱(수명 없음): 사거리 안·보이는·시야가 트인 가장 가까운 적(파이터·더미·골렘·적 포탑)을 조준해
   * interval마다 한 발 쏜다. 탄은 포탑 위치에서 나가지만 피해·처치는 설치한 파이터 것이고(레벨 배율 포함) 궁극기 게이지는 차지 않는다.
   * 기절 중에는 쏘지 않고, 넉백은 받지 않는다.
   */
  private stepSentry(d: SimDummy) {
    if ((d.stunnedUntilTick ?? 0) > this.tick) return;
    if (d.battery) {
      this.stepBattery(d);
      return;
    }
    const T0 = getFighter('spark').super.turret!;
    const towner = d.ownerId !== undefined ? this.getUnit(d.ownerId) : undefined;
    // 진화 SPARK: 포탑이 0.2초마다 발사, 한 발 피해 11레벨 500
    const T = towner?.type === 'fighter' && towner.evolved && towner.fighterId === 'spark' ? { ...T0, interval: EVOLUTION_ABILITY.spark.turretInterval, damage: EVOLUTION_ABILITY.spark.turretDamage } : T0;
    let target: Unit | null = null;
    let best = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team || !isVisibleTo(this, u, d.team)) continue;
      const dd = dist(d.pos, u.pos);
      if (dd - u.radius > T.range || dd >= best) continue;
      if (!hasLineOfSight(this.grid, d.pos, u.pos)) continue;
      best = dd;
      target = u;
    }
    if (!target) return;
    const dir = angleOf({ x: target.pos.x - d.pos.x, y: target.pos.y - d.pos.y });
    d.facing = dir;
    if (this.tick < (d.nextFireTick ?? 0)) return;
    d.nextFireTick = this.tick + Math.max(1, secToTicks(T.interval));
    d.lastCombatTick = this.tick;
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: d.id,
      creditId: d.ownerId,
      team: d.team,
      pos: { ...d.pos },
      vel: fromAngle(dir, T.shotSpeed),
      radius: T.shotRadius,
      damage: T.damage,
      remaining: T.range + 0.8,
      isSuper: true,
      breaksWalls: false,
      knockback: 0,
      pierce: false,
      hitIds: [],
    });
    this.events.push({ type: 'attack', unitId: d.id, isSuper: true, dir });
  }

  // ───────────── FLINT · VOLTA · PARCEL ─────────────

  /** 진화 FLINT: 달궈진 탄이 처음 빗나가면 한 번 되살린다 */
  private retryCharge(p: Projectile) {
    const f = this.getUnit(p.ownerId);
    if (f?.type !== 'fighter' || !f.alive || !f.evolved || f.fighterId !== 'flint' || p.retried) return;
    f.charged = true;
    f.chargeRetried = true;
  }

  /** PARCEL: 짐가방이 끝난 자리에서 진행 방향으로 더 튀어 넘어가(벽 무관) 터진다 */
  private hopParcel(p: Projectile) {
    const h = p.hop!;
    const a = angleOf(p.vel);
    const to = this.clampToMap({ x: p.pos.x + Math.cos(a) * h.dist, y: p.pos.y + Math.sin(a) * h.dist });
    this.lobs.push({
      id: this.nextId++,
      type: 'lob',
      parcel: true,
      ownerId: p.ownerId,
      team: p.team,
      from: { ...p.pos },
      to,
      startTick: this.tick,
      endTick: this.tick + Math.max(1, secToTicks(h.flightSec)),
      damage: h.damage,
      aoeRadius: h.radius,
      isSuper: p.isSuper,
      breaksWalls: false,
    });
  }

  /** VOLTA 궁극기: 반경 안 아군(자신 포함) 질주 */
  private startRush(f: Fighter, spec: ShotSpec) {
    const r = spec.rush;
    if (!r) return;
    const reload = !!f.evolved && f.fighterId === 'volta';
    for (const u of this.units) {
      if (u.type !== 'fighter' || !u.alive || u.team !== f.team || (u.id !== f.id && dist(u.pos, f.pos) > r.radius + u.radius)) continue;
      u.hasteUntilTick = this.tick + secToTicks(r.duration);
      u.hasteMult = r.speedMult;
      u.hasteReload = reload || undefined;
      this.events.push({ type: 'speedBoost', unitId: u.id, untilTick: u.hasteUntilTick, mult: r.speedMult });
    }
  }

  private makeSummon(behavior: 'depot' | 'drone' | 'cup', f: Fighter, pos: Vec2, radius: number, hp: number, reuse: SimDummy | undefined): SimDummy {
    const d: SimDummy = reuse ?? {
      id: this.nextId++,
      type: 'dummy',
      behavior,
      team: f.team,
      pos: { ...pos },
      spawn: { ...pos },
      radius,
      hp,
      maxHp: hp,
      alive: true,
      respawnTick: GOLEM_NEVER,
      facing: f.facing,
      lastCombatTick: NEVER,
      knock: null,
    };
    if (!reuse) this.addUnit(d);
    Object.assign(d, { team: f.team, pos: { ...pos }, spawn: { ...pos }, radius, hp, maxHp: hp, alive: true, respawnTick: GOLEM_NEVER, knock: null, stunnedUntilTick: undefined, ownerId: f.id });
    return d;
  }

  /** PARCEL 거점: 시전자당 1개. 다시 세우면 옮겨지고 드론은 새로 나온다 */
  private castDepot(f: Fighter, spec: ShotSpec, dir: number) {
    const t = spec.depot;
    if (!t) return;
    const want = this.clampToMap({ x: f.pos.x + Math.cos(dir) * t.spawnDist, y: f.pos.y + Math.sin(dir) * t.spawnDist });
    const pos = this.findLanding(f.pos, want, t.radius);
    const old = this.units.find((u): u is SimDummy => u.type === 'dummy' && u.behavior === 'depot' && u.ownerId === f.id);
    const depot = this.makeSummon('depot', f, pos, t.radius, Math.round(t.hp * powerMult(f.power)), old);
    depot.nextFireTick = this.tick + secToTicks(t.firstDelay);
    depot.superSourceId = spec.superSourceId;
    this.removeDrones(depot.id);
  }

  private removeDrones(depotId: EntityId) {
    for (const u of this.units) {
      if (u.type !== 'dummy' || u.behavior !== 'drone' || u.depotId !== depotId || !u.alive) continue;
      u.alive = false;
      u.hp = 0;
      this.events.push({ type: 'death', unitId: u.id, pos: { ...u.pos } });
    }
  }

  /** 거점: 드론이 모자라면 respawn초 뒤에 하나씩 내보낸다 */
  private stepDepot(d: SimDummy) {
    if ((d.stunnedUntilTick ?? 0) > this.tick) return;
    const owner = d.ownerId !== undefined ? this.getUnit(d.ownerId) : undefined;
    if (owner?.type !== 'fighter') return;
    const t = getFighter('parcel').super.depot!;
    const max = owner.evolved && owner.fighterId === 'parcel' ? EVOLUTION_ABILITY.parcel.drones : 1;
    const mine = this.units.filter((u): u is SimDummy => u.type === 'dummy' && u.behavior === 'drone' && u.depotId === d.id);
    if (mine.filter((u) => u.alive).length >= max) {
      d.nextFireTick = this.tick + secToTicks(t.respawn);
      return;
    }
    if (this.tick < (d.nextFireTick ?? 0)) return;
    const drone = this.makeSummon('drone', owner, d.pos, t.drone.radius, Math.round(t.drone.hp * powerMult(owner.power)), mine.find((u) => !u.alive));
    drone.team = d.team;
    drone.depotId = d.id;
    drone.nextFireTick = this.tick;
    drone.superSourceId = d.superSourceId;
    d.nextFireTick = this.tick + secToTicks(t.respawn);
  }

  /** 다른 드론과 겹치면 겹친 만큼 밀려난다(벽 안으로는 안 간다) */
  private separateDrone(d: SimDummy) {
    for (const u of this.units) {
      if (u === d || u.type !== 'dummy' || u.behavior !== d.behavior || !u.alive) continue;
      const gap = dist(d.pos, u.pos);
      const overlap = d.radius + u.radius - gap;
      if (overlap <= 1e-6) continue;
      // 완전히 겹쳤으면 id로 방향을 정한다(결정적)
      const a = gap > 1e-6 ? angleOf({ x: d.pos.x - u.pos.x, y: d.pos.y - u.pos.y }) : d.id > u.id ? 0 : Math.PI;
      d.pos = moveCircle(this.grid, d.pos, d.radius, Math.cos(a) * overlap, Math.sin(a) * overlap);
    }
  }

  /** 드론: 가장 가까운 보이는 적에게 다가가 붙어서 주기적으로 때린다. 거점이 없어지면 사라진다 */
  private stepDrone(d: SimDummy) {
    const depot = d.depotId !== undefined ? this.getUnit(d.depotId) : undefined;
    if (!depot?.alive) {
      d.alive = false;
      d.hp = 0;
      this.events.push({ type: 'death', unitId: d.id, pos: { ...d.pos } });
      return;
    }
    if (d.knock || (d.stunnedUntilTick ?? 0) > this.tick) return;
    const S = getFighter('parcel').super.depot!.drone;
    let target: Unit | null = null;
    let best = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team || !isVisibleTo(this, u, d.team)) continue;
      const dd = dist(d.pos, u.pos);
      if (dd < best) {
        best = dd;
        target = u;
      }
    }
    if (!target) return;
    d.facing = angleOf({ x: target.pos.x - d.pos.x, y: target.pos.y - d.pos.y });
    const gap = best - target.radius - d.radius;
    // 벽은 못 지난다: 곧장 못 가면 길찾기 경로를 따라 돌아간다
    if (gap > S.reach || !hasLineOfSight(this.grid, d.pos, target.pos)) {
      const goal = this.headWaypoint(d, target.pos);
      const a = angleOf({ x: goal.x - d.pos.x, y: goal.y - d.pos.y });
      const step = Math.min(S.speed * TICK_DT, dist(d.pos, goal));
      d.pos = moveCircle(this.grid, d.pos, d.radius, Math.cos(a) * step, Math.sin(a) * step);
      this.separateDrone(d);
      return;
    }
    this.separateDrone(d);
    if (this.tick < (d.nextFireTick ?? 0)) return;
    d.nextFireTick = this.tick + Math.max(1, secToTicks(S.interval));
    d.lastCombatTick = this.tick;
    this.events.push({ type: 'melee', unitId: d.id, isSuper: true, dir: d.facing, range: S.reach + d.radius, spreadDeg: 360 });
    this.damageOrigin = d;
    this.damage(target, S.damage, d.ownerId ?? d.id, true, d.superSourceId);
    this.damageOrigin = null;
  }

  // ───────────── SNARE 궁극기: 숨은 덫 ─────────────

  /**
   * 덫 자리 계산(상태를 바꾸지 않는다). 조준 지점 = 시전자에서 dir 방향 range×ratio(최대 maxAimRange)만큼, **벽 너머도 가능**(시야·벽 스윕 판정 없음, 맵 밖만 가장자리로 클램프).
   * 그 점을 중심으로 정삼각형(한 변 spacing, 꼭짓점 하나가 조준 방향=시전자에서 먼 쪽) 꼭짓점 3개 중
   * 맵 밖이거나 이동 불가 타일(벽·물) 안인 꼭짓점만 건너뛴다(보정 없음). 하나도 없으면 빈 배열(궁극기 취소)
   */
  private planTraps(f: Fighter, spec: ShotSpec, dir: number, ratio: number): Vec2[] {
    const t = spec.trap;
    if (!t) return [];
    const aimDist = Math.min(t.maxAimRange, spec.range) * Math.max(0, Math.min(1, ratio));
    const center = this.clampToMap({ x: f.pos.x + Math.cos(dir) * aimDist, y: f.pos.y + Math.sin(dir) * aimDist });
    const R = t.spacing / Math.sqrt(3);
    const spots: Vec2[] = [];
    for (let k = 0; k < t.count; k++) {
      const a = dir + (k * Math.PI * 2) / t.count;
      const p = { x: center.x + Math.cos(a) * R, y: center.y + Math.sin(a) * R };
      if (p.x < 0 || p.y < 0 || p.x >= this.grid.width || p.y >= this.grid.height) continue;
      if (this.grid.blocksMovement(Math.floor(p.x), Math.floor(p.y))) continue;
      spots.push(p);
    }
    return spots;
  }

  /** 덫 설치: 이 소유자의 이전 덫을 모두 지우고 spots에 새 덫을 놓는다(가동은 armSec 뒤) */
  private placeTraps(f: Fighter, spec: ShotSpec, spots: Vec2[]) {
    const t = spec.trap;
    if (!t || !spots.length) return;
    this.traps = this.traps.filter((x) => x.ownerId !== f.id);
    const ids: EntityId[] = [];
    let cx = 0;
    let cy = 0;
    for (const p of spots) {
      const id = this.nextId++;
      ids.push(id);
      cx += p.x;
      cy += p.y;
      this.traps.push({
        id,
        type: 'trap',
        ownerId: f.id,
        team: f.team,
        pos: { ...p },
        radius: t.radius,
        placedTick: this.tick,
        revealUntilTick: this.tick + secToTicks(t.revealSec),
        fadeUntilTick: this.tick + secToTicks(t.revealSec) + secToTicks(t.fadeSec),
        armTick: this.tick + Math.max(1, secToTicks(t.armSec)),
        state: 'armed',
        ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
      });
    }
    this.events.push({ type: 'trapPlaced', unitId: f.id, trapIds: ids, pos: { x: cx / spots.length, y: cy / spots.length } });
  }

  /**
   * 덫 한 틱(결정적 순서: traps 배열 → units 배열). 가동된 덫을 적 파이터·연습장 더미(소환물 제외)가 밟으면 blinking
   * (활성화 틱에 깜빡임 1회째, 이후 blinkSec마다 2, 3회째), blinkCount×blinkSec 뒤 폭발. 같은 틱에 폭발이 여럿이면 배열 순서대로 처리한다
   */
  private stepTraps() {
    if (!this.traps.length) return;
    const T = getFighter('snare').super.trap!;
    const blinkTicks = Math.max(1, secToTicks(T.blinkSec));
    const blasts: Trap[] = [];
    for (const t of this.traps) {
      if (t.state === 'armed') {
        if (this.tick < t.armTick) continue;
        const stepper = this.units.find((u) => isHittable(u) && u.team !== t.team && !this.isSummon(u) && dist(u.pos, t.pos) <= t.radius);
        if (!stepper) continue;
        t.state = 'blinking';
        t.blinkStartTick = this.tick;
        t.blinkUntilTick = this.tick + blinkTicks * T.blinkCount;
        this.events.push({ type: 'trapBlink', trapId: t.id, pos: { ...t.pos }, step: 1 });
        continue;
      }
      const since = this.tick - (t.blinkStartTick ?? this.tick);
      if (this.tick >= (t.blinkUntilTick ?? 0)) blasts.push(t);
      else if (since > 0 && since % blinkTicks === 0) this.events.push({ type: 'trapBlink', trapId: t.id, pos: { ...t.pos }, step: since / blinkTicks + 1 });
    }
    if (!blasts.length) return;
    this.traps = this.traps.filter((t) => !blasts.includes(t));
    for (const t of blasts) this.blastTrap(t, T);
  }

  /** 덫 폭발: 반지름 blastRadius(대상 몸 반지름 포함) 안 모든 적에게 피해, 넉백(진화 SNARE는 넉백 대신 기절). 폭발한 덫은 이미 목록에서 빠졌다 */
  private blastTrap(t: Trap, T: NonNullable<SuperDef['trap']>) {
    this.events.push({ type: 'trapBlast', trapId: t.id, pos: { ...t.pos }, radius: T.blastRadius });
    const owner = this.getUnit(t.ownerId);
    const stun = owner?.type === 'fighter' && owner.evolved === true && owner.fighterId === 'snare' && !t.superSourceId;
    let hits = 0;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === t.team) continue;
      if (dist(u.pos, t.pos) > T.blastRadius + u.radius) continue;
      this.suppressCharge = true;
      this.damage(u, T.damage, t.ownerId, true, t.superSourceId);
      this.suppressCharge = false;
      if (!this.isSummon(u)) hits++;
      if (this.over || !u.alive) continue;
      if (isUnstoppable(u)) continue;
      if (stun) {
        const untilTick = this.tick + secToTicks(EVOLUTION_ABILITY.snare.stunSec);
        u.stunnedUntilTick = Math.max(u.stunnedUntilTick ?? 0, untilTick);
        if (u.type === 'fighter') {
          this.breakAction(u);
          u.moving = false;
        }
        this.events.push({ type: 'stun', unitId: u.id, untilTick });
      } else {
        this.applyKnockback(u, u.pos.x - t.pos.x, u.pos.y - t.pos.y, T.knockback, 0);
      }
    }
    // 폭발이 적을 맞히면 소량 충전(적 1명당). 복사 궁극기(CHAINER)는 충전하지 않는다
    if (hits > 0 && owner?.type === 'fighter' && owner.alive && !t.superSourceId) this.addSuperCharge(owner, T.chargePerEnemy * hits);
  }

  // ───────────── MITE 평타: 접촉 폭탄 ─────────────

  /** 중심 center 둘레 정sides각형(외접 반지름 R = spacing / (2 sin(π/sides)), 꼭짓점 하나가 phase 방향)의 꼭짓점 중 맵 밖·이동 불가 타일을 뺀 자리 */
  private polygonSpots(center: Vec2, sides: number, spacing: number, phase: number): Vec2[] {
    const R = spacing / (2 * Math.sin(Math.PI / sides));
    const spots: Vec2[] = [];
    for (let k = 0; k < sides; k++) {
      const a = phase + (k * Math.PI * 2) / sides;
      const p = { x: center.x + Math.cos(a) * R, y: center.y + Math.sin(a) * R };
      if (p.x < 0 || p.y < 0 || p.x >= this.grid.width || p.y >= this.grid.height) continue;
      if (this.grid.blocksMovement(Math.floor(p.x), Math.floor(p.y))) continue;
      spots.push(p);
    }
    return spots;
  }

  /** 폭탄 자리 계산(상태를 바꾸지 않는다). 조준 지점 = dir 방향 range×ratio(최소 LOB_MIN_DIST). 벽 너머도 되고, 이동 불가 꼭짓점만 건너뛴다 */
  private planMines(f: Fighter, mk: NonNullable<AttackDef['mine']>, dir: number, ratio: number, range: number): { center: Vec2; spots: Vec2[] } {
    const d = Math.max(LOB_MIN_DIST, Math.min(range, range * Math.max(0, Math.min(1, ratio))));
    const center = this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
    return { center, spots: this.polygonSpots(center, mk.sides, mk.spacing, dir) };
  }

  /** 폭탄 세트를 만든다(착지는 flightSec 뒤). 이전 폭탄은 지우지 않는다 */
  private makeMineSet(owner: Fighter, mk: NonNullable<AttackDef['mine']>, spots: Vec2[], flightSec: number, hex: boolean): { setId: number; ids: EntityId[]; landTick: number } {
    const setId = this.nextSet++;
    const landTick = this.tick + Math.max(1, secToTicks(flightSec));
    const expireTick = landTick + Math.max(1, secToTicks(mk.lifeSec));
    const ids: EntityId[] = [];
    for (const p of spots) {
      const id = this.nextId++;
      ids.push(id);
      this.mines.push({ id, type: 'mine', ownerId: owner.id, team: owner.team, pos: { ...p }, radius: mk.radius, setId, throwTick: this.tick, landTick, expireTick, ...(hex ? { hex: true } : {}) });
    }
    return { setId, ids, landTick };
  }

  private throwMines(f: Fighter, spec: ShotSpec, dir: number, plan: { center: Vec2; spots: Vec2[] }) {
    const mk = spec.mine;
    if (!mk) return;
    const from = { ...f.pos };
    const { setId, ids, landTick } = this.makeMineSet(f, mk, plan.spots, mk.flightSec, false);
    this.events.push({ type: 'mineThrow', unitId: f.id, setId, mineIds: ids, from, to: { ...plan.center }, dir, landTick });
    this.events.push({ type: 'mineSetPlaced', unitId: f.id, setId, mineIds: ids, pos: { ...plan.center }, from, shape: 'triangle', landTick });
  }

  /**
   * 폭탄 한 틱(mines 배열 순서 = 결정적). 착지한 폭탄: 수명이 다 되면 피해 없이 소멸(mineBlast auto),
   * 아니면 적 파이터·허수아비(소환물 제외, 몸 중심이 touchRadius 안 — 그려지는 원보다 조금 넓어 삼각형 정중앙도 덮는다)가 닿으면 즉시 폭발해 반경 blastRadius(+몸 반지름) 안의 모든 적(소환물 포함)이 피해.
   * 한 폭탄이 터져도 나머지는 그대로다(겹친 폭탄은 다음 틱에 각자 닿은 적에게 터진다)
   */
  /** 지난 틱 끝 위치(접촉 폭탄의 쓸기 판정용). 폭탄이 없으면 기록하지 않는다 */
  private minePrev = new Map<EntityId, Vec2>();
  private recordMinePrev() {
    this.minePrev.clear();
    if (!this.mines.length) return;
    for (const u of this.units) if (u.alive) this.minePrev.set(u.id, { x: u.pos.x, y: u.pos.y });
  }

  private stepMines() {
    if (!this.mines.length) return;
    const mk = getFighter('mite').attack.mine!;
    const gone: Array<{ m: Mine; target: Unit | null }> = [];
    for (const m of this.mines) {
      if (this.tick < m.landTick) continue;
      if (this.tick >= m.expireTick) {
        gone.push({ m, target: null });
        continue;
      }
      let best: Unit | null = null;
      let bestD = Infinity;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === m.team || this.isSummon(u)) continue;
        const d = dist(u.pos, m.pos);
        // 쓸기 판정: 이번 틱에 지나온 선분(순간이동 같은 긴 이동은 제외)도 접촉으로 본다.
        // 한 변이 지름과 같은 폭탄 둘이 딱 접해도 그 접점으로 새지 못한다(접점은 ≤ 반지름이라 포함, 부동소수 여유 MINE_TOUCH_EPS)
        const prev = this.minePrev.get(u.id);
        const swept = !!prev && dist(prev, u.pos) <= MINE_SWEEP_MAX && segmentCircle(prev, u.pos, m.pos, mk.touchRadius + MINE_TOUCH_EPS);
        if ((d <= mk.touchRadius + MINE_TOUCH_EPS || swept) && d < bestD) {
          best = u;
          bestD = d;
        }
      }
      if (best) gone.push({ m, target: best });
    }
    if (!gone.length) return;
    this.mines = this.mines.filter((m) => !gone.some((g) => g.m === m));
    for (const { m, target } of gone) {
      if (!target) {
        this.events.push({ type: 'mineBlast', mineId: m.id, unitId: m.ownerId, pos: { ...m.pos }, auto: true, targetId: null, radius: mk.blastRadius });
        continue;
      }
      this.events.push({ type: 'mineBlast', mineId: m.id, unitId: m.ownerId, pos: { ...m.pos }, auto: false, targetId: target.id, radius: mk.blastRadius });
      const owner = this.getUnit(m.ownerId);
      // 접촉(트리거)되면 반경 blastRadius(대상 몸 반지름 포함) 안의 모든 적(소환물 포함)이 피해. 한 폭발에서 대상당 1번, 다른 폭탄은 연쇄 없음
      const dead = !owner || !owner.alive;
      if (dead) this.suppressCharge = true;
      const dmg = getFighter('mite').attack.damage;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === m.team) continue;
        if (dist(u.pos, m.pos) > mk.blastRadius + u.radius) continue;
        this.damage(u, dmg, m.ownerId, false);
        if (this.over) break;
      }
      this.suppressCharge = false;
    }
  }

  // ───────────── MITE 궁극기: 시한폭탄 머리 ─────────────

  /** 머리를 던진다: MITE 본체는 headless가 되고, 머리 개체(소환물)가 가장 가까운 적을 쫓는다. 소유자당 머리 1개(CHAINER 복사로 다시 던지면 이전 머리를 지운다) */
  private throwHead(f: Fighter, spec: ShotSpec, dir: number) {
    const hk = spec.head;
    if (!hk) return;
    const want = this.clampToMap({ x: f.pos.x + Math.cos(dir) * hk.spawnDist, y: f.pos.y + Math.sin(dir) * hk.spawnDist });
    const pos = this.findLanding(f.pos, want, hk.radius);
    const hp = Math.round(hk.hp * powerMult(f.power));
    let g = this.units.find((u): u is SimDummy => u.type === 'dummy' && u.behavior === 'head' && u.ownerId === f.id);
    const replaced = !!g && g.alive;
    if (!g) {
      g = {
        id: this.nextId++,
        type: 'dummy',
        behavior: 'head',
        team: f.team,
        pos: { ...pos },
        spawn: { ...pos },
        radius: hk.radius,
        hp,
        maxHp: hp,
        alive: true,
        respawnTick: GOLEM_NEVER,
        facing: dir,
        lastCombatTick: NEVER,
        knock: null,
      };
      this.addUnit(g);
    }
    g.team = f.team;
    g.pos = { ...pos };
    g.spawn = { ...pos };
    g.radius = hk.radius;
    g.hp = hp;
    g.maxHp = hp;
    g.alive = true;
    g.respawnTick = GOLEM_NEVER;
    g.facing = dir;
    g.lastCombatTick = NEVER;
    g.knock = null;
    g.stunnedUntilTick = undefined;
    g.ownerId = f.id;
    g.chaseTargetId = undefined;
    if (spec.superSourceId) g.superSourceId = spec.superSourceId;
    else g.superSourceId = undefined;
    this.headPaths.delete(g.id);
    if (!spec.superSourceId) f.headless = true;
    this.events.push({ type: 'headThrown', unitId: f.id, headId: g.id, from: { ...f.pos }, pos: { ...pos }, dir, replaced });
  }

  /** 이 틱에 머리가 다시 돋는다: 소유자가 MITE 본인(복사 아님)이면 headless를 푼다 */
  private regrowHead(h: SimDummy) {
    if (h.superSourceId || h.ownerId === undefined) return;
    const owner = this.getUnit(h.ownerId);
    if (owner?.type === 'fighter' && owner.headless) {
      owner.headless = undefined;
      this.events.push({ type: 'headRegrow', unitId: owner.id });
    }
  }

  /** 머리가 적에게 맞아 부서졌다(터지지 않는다) */
  private headDied(h: Unit) {
    const d = h as SimDummy;
    this.headPaths.delete(d.id);
    if (d.ownerId !== undefined) this.events.push({ type: 'headKilled', headId: d.id, unitId: d.ownerId, pos: { ...d.pos } });
    this.regrowHead(d);
  }

  /** 길이 막히지 않았는가(원 반지름 r로 a→b를 훑는다, 이동 불가 타일 기준) */
  private moveClear(a: Vec2, b: Vec2, r: number): boolean {
    const n = Math.max(1, Math.ceil(dist(a, b) / 0.2));
    for (let i = 1; i <= n; i++) {
      const p = lerpVec(a, b, i / n);
      if (circleBlocked(this.grid, p.x, p.y, r)) return false;
    }
    return true;
  }

  /** from 타일 → to 타일 4방향 최단 경로(타일 중심 목록, 시작 타일 제외). 결정적(이웃 순서 고정). 못 가면 빈 배열 */
  private findPath(from: Vec2, to: Vec2): Vec2[] {
    const W = this.grid.width;
    const H = this.grid.height;
    const sx = Math.max(0, Math.min(W - 1, Math.floor(from.x)));
    const sy = Math.max(0, Math.min(H - 1, Math.floor(from.y)));
    const gx = Math.max(0, Math.min(W - 1, Math.floor(to.x)));
    const gy = Math.max(0, Math.min(H - 1, Math.floor(to.y)));
    const start = sy * W + sx;
    const goal = gy * W + gx;
    if (start === goal) return [];
    const prev = new Int32Array(W * H).fill(-2);
    const queue = new Int32Array(W * H);
    let qh = 0;
    let qt = 0;
    queue[qt++] = start;
    prev[start] = -1;
    const DX = [1, -1, 0, 0];
    const DY = [0, 0, 1, -1];
    while (qh < qt && prev[goal] === -2) {
      const cur = queue[qh++]!;
      const cx = cur % W;
      const cy = (cur - cx) / W;
      for (let k = 0; k < 4; k++) {
        const nx = cx + DX[k]!;
        const ny = cy + DY[k]!;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (prev[ni] !== -2 || this.grid.blocksMovement(nx, ny)) continue;
        prev[ni] = cur;
        queue[qt++] = ni;
      }
    }
    if (prev[goal] === -2) return [];
    const path: Vec2[] = [];
    for (let c = goal; c !== start; c = prev[c]!) path.push({ x: (c % W) + 0.5, y: Math.floor(c / W) + 0.5 });
    return path.reverse();
  }

  /** 머리가 지금 향할 곳: 곧장 갈 수 있으면 목표, 아니면 길찾기 경로에서 곧장 갈 수 있는 가장 먼 지점(5틱마다 다시 계산) */
  private headWaypoint(d: SimDummy, goal: Vec2): Vec2 {
    if (this.moveClear(d.pos, goal, d.radius)) return goal;
    const gx = Math.floor(goal.x);
    const gy = Math.floor(goal.y);
    let c = this.headPaths.get(d.id);
    if (!c || this.tick - c.tick >= 5 || c.gx !== gx || c.gy !== gy) {
      c = { tick: this.tick, gx, gy, path: this.findPath(d.pos, goal) };
      this.headPaths.set(d.id, c);
    }
    for (let i = c.path.length - 1; i >= 0; i--) if (this.moveClear(d.pos, c.path[i]!, d.radius)) return c.path[i]!;
    return c.path[0] ?? goal;
  }

  /**
   * 머리 한 틱: 쫓던 적이 아직 유효(살아 있고 보이는 비소환물 적)하면 계속, 아니면 가장 가까운 적으로 바꾼다(없으면 제자리).
   * 속도 speed로 길을 돌아 쫓고, 몸이 닿은 적(소환물 제외)이 있으면 폭발한다. 기절·넉백 중에는 움직이지 않는다
   */
  private stepHead(d: SimDummy) {
    if (d.knock || (d.stunnedUntilTick ?? 0) > this.tick) return;
    const H = getFighter('mite').super.head!;
    const valid = (u: Unit | undefined): u is Unit => !!u && isHittable(u) && u.team !== d.team && !this.isSummon(u) && isVisibleTo(this, u, d.team);
    let target = d.chaseTargetId !== undefined ? this.getUnit(d.chaseTargetId) : undefined;
    if (!valid(target)) {
      target = undefined;
      let best = Infinity;
      for (const u of this.units) {
        if (!valid(u)) continue;
        const dd = dist(d.pos, u.pos);
        if (dd < best) {
          best = dd;
          target = u;
        }
      }
    }
    d.chaseTargetId = target?.id;
    if (!target) return;
    const goal = this.headWaypoint(d, target.pos);
    const toward = angleOf({ x: goal.x - d.pos.x, y: goal.y - d.pos.y });
    d.facing = angleOf({ x: target.pos.x - d.pos.x, y: target.pos.y - d.pos.y });
    const step = Math.min(H.speed * TICK_DT, dist(d.pos, goal));
    if (step > 1e-6) {
      for (const off of [0, 0.6, -0.6, 1.2, -1.2]) {
        const a = toward + off;
        const next = moveCircle(this.grid, d.pos, d.radius, Math.cos(a) * step, Math.sin(a) * step);
        if (dist(next, d.pos) >= step * 0.5) {
          d.pos = next;
          break;
        }
      }
    }
    // 닿으면 폭발: 가장 가까이 닿은 비소환물 적 1명
    let touched: Unit | null = null;
    let bestD = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team || this.isSummon(u)) continue;
      const dd = dist(d.pos, u.pos);
      if (dd <= d.radius + u.radius && dd < bestD) {
        touched = u;
        bestD = dd;
      }
    }
    if (touched) this.blastHead(d, touched, H);
  }

  /** 머리 폭발: 반경 안 모든 적(소환물 포함)에게 피해 + 넉백, 머리 개체는 사라지고 MITE 머리가 돋는다. 진화 MITE(복사 제외)면 그 자리에 육각형 폭탄 */
  private blastHead(d: SimDummy, touched: Unit, H: NonNullable<SuperDef['head']>) {
    const ownerId = d.ownerId ?? d.id;
    const owner = this.getUnit(ownerId);
    this.events.push({ type: 'headBlast', headId: d.id, unitId: ownerId, pos: { ...d.pos }, radius: H.blastRadius, targetId: touched.id });
    this.damageOrigin = d;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team) continue;
      if (dist(u.pos, d.pos) > H.blastRadius + u.radius) continue;
      this.damage(u, H.damage, ownerId, true, d.superSourceId);
      if (this.over || !u.alive) continue;
      this.applyKnockback(u, u.pos.x - d.pos.x, u.pos.y - d.pos.y, H.knockback, 0);
    }
    this.damageOrigin = null;
    const at = { ...d.pos };
    d.alive = false;
    d.hp = 0;
    d.knock = null;
    d.chaseTargetId = undefined;
    this.headPaths.delete(d.id);
    this.events.push({ type: 'death', unitId: d.id, pos: { ...at } });
    this.regrowHead(d);
    if (!this.over && owner?.type === 'fighter' && owner.evolved && owner.fighterId === 'mite' && !d.superSourceId) {
      const E = EVOLUTION_ABILITY.mite;
      const mk = getFighter('mite').attack.mine!;
      const spots = this.polygonSpots(at, E.sides, E.spacing, 0);
      if (spots.length) {
        const { setId, ids, landTick } = this.makeMineSet(owner, mk, spots, mk.flightSec, true);
        this.events.push({ type: 'mineSetPlaced', unitId: owner.id, setId, mineIds: ids, pos: at, from: at, shape: 'hexagon', landTick });
      }
    }
  }

  // ───────────── ARCADE 궁극기: 오락실 기계 ─────────────

  /** 기계 설치: 조준 지점(최대 maxAimRange칸, 벽 너머 가능, 막힌 자리면 가까운 빈 곳)에 세운다. 시전자당 1대(다시 세우면 이전 기계는 사라진다) */
  private deployCabinet(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const c = spec.cabinet;
    if (!c) return;
    const aimDist = Math.min(c.maxAimRange, spec.range) * Math.max(0, Math.min(1, ratio));
    const want = this.clampToMap({ x: f.pos.x + Math.cos(dir) * aimDist, y: f.pos.y + Math.sin(dir) * aimDist });
    const pos = this.findLanding(f.pos, want, c.radius);
    const hp = Math.round(c.hp * powerMult(f.power));
    let g = this.units.find((u): u is SimDummy => u.type === 'dummy' && u.behavior === 'cabinet' && u.ownerId === f.id);
    const replaced = !!g && g.alive;
    if (!g) {
      g = {
        id: this.nextId++,
        type: 'dummy',
        behavior: 'cabinet',
        team: f.team,
        pos: { ...pos },
        spawn: { ...pos },
        radius: c.radius,
        hp,
        maxHp: hp,
        alive: true,
        respawnTick: GOLEM_NEVER,
        facing: dir,
        lastCombatTick: NEVER,
        knock: null,
      };
      this.addUnit(g);
    }
    g.team = f.team;
    g.pos = { ...pos };
    g.spawn = { ...pos };
    g.radius = c.radius;
    g.hp = hp;
    g.maxHp = hp;
    g.alive = true;
    g.respawnTick = GOLEM_NEVER;
    g.facing = dir;
    g.lastCombatTick = NEVER;
    g.knock = null;
    g.stunnedUntilTick = undefined;
    g.ownerId = f.id;
    g.superSourceId = spec.superSourceId;
    this.events.push({ type: 'cabinetDeployed', unitId: f.id, cabinetId: g.id, pos: { ...pos }, replaced, auraRadius: c.auraRadius });
  }

  /** 살아 있는 아군 기계 중 영역(중심 거리 ≤ auraRadius)에 p가 들어 있는 것(없으면 null) */
  private cabinetAt(team: Team, p: Vec2): SimDummy | null {
    const C = getFighter('arcade').super.cabinet!;
    for (const u of this.units) {
      if (u.type === 'dummy' && u.behavior === 'cabinet' && u.alive && u.team === team && dist(u.pos, p) <= C.auraRadius) return u as SimDummy;
    }
    return null;
  }

  /** 피해를 준 쪽이 아군 기계 영역 안이면 1 + damageBonus(영역이 여럿이어도 한 번만). 소환물이 준 피해는 소환물 위치 기준 */
  private arcadeMult(origin: Unit | undefined | null): number {
    if (!origin || !origin.alive || !this.units.some((u) => u.type === 'dummy' && u.behavior === 'cabinet' && u.alive)) return 1;
    return this.cabinetAt(origin.team, origin.pos) ? 1 + getFighter('arcade').super.cabinet!.damageBonus : 1;
  }

  /** 매 틱 시작: 영역 안 아군에게 arcadeBuffed(표시)와, 진화 ARCADE(복사 제외)의 기계면 arcadeSpeed(이동 +25%)를 건다 */
  private stepArcade() {
    let any = false;
    for (const u of this.units) if (u.type === 'dummy' && u.behavior === 'cabinet' && u.alive) any = true;
    for (const u of this.units) {
      if (u.type !== 'fighter') continue;
      const cab = any && u.alive ? this.cabinetAt(u.team, u.pos) : null;
      u.arcadeBuffed = cab ? true : undefined;
      const owner = cab && cab.ownerId !== undefined ? this.getUnit(cab.ownerId) : undefined;
      u.arcadeSpeed = cab && !cab.superSourceId && owner?.type === 'fighter' && owner.evolved && owner.fighterId === 'arcade' ? true : undefined;
    }
  }

  // ───────────── TOTEM 궁극기: 이끼 골렘 소환 ─────────────

  /**
   * 소환: 조준 방향 spawnDist 앞에 골렘(Dummy, behavior 'golem')을 세운다. TOTEM당 한 마리:
   * 이미 만든 골렘이 있으면 같은 개체를 다시 세운다(살아 있었다면 replaced 사건 true, 이전 것은 사라진다).
   * 골렘 체력은 소환한 파이터의 레벨 배율을 받는다. 처음 spawnDelay 동안은 때리지 않는다.
   */
  private castSummon(f: Fighter, spec: ShotSpec, dir: number) {
    const s = spec.summon;
    if (!s) return;
    const want = this.clampToMap({ x: f.pos.x + Math.cos(dir) * s.spawnDist, y: f.pos.y + Math.sin(dir) * s.spawnDist });
    const pos = this.findLanding(f.pos, want, s.radius);
    const hp = Math.round((s.hp + totemGolem(f).hpBonus) * powerMult(f.power));
    let g = this.units.find((u): u is SimDummy => u.type === 'dummy' && u.behavior === 'golem' && u.ownerId === f.id);
    const replaced = !!g && g.alive;
    if (!g) {
      g = {
        id: this.nextId++,
        type: 'dummy',
        behavior: 'golem',
        team: f.team,
        pos: { ...pos },
        spawn: { ...pos },
        radius: s.radius,
        hp,
        maxHp: hp,
        alive: true,
        respawnTick: GOLEM_NEVER,
        facing: dir,
        lastCombatTick: NEVER,
        knock: null,
      };
      this.addUnit(g);
    }
    g.team = f.team;
    g.pos = { ...pos };
    g.spawn = { ...pos };
    g.radius = s.radius;
    g.hp = hp;
    g.maxHp = hp;
    g.alive = true;
    g.respawnTick = GOLEM_NEVER;
    g.facing = dir;
    g.lastCombatTick = NEVER;
    g.knock = null;
    g.stunnedUntilTick = undefined;
    g.ownerId = f.id;
    g.expireTick = this.tick + Math.max(1, secToTicks(s.duration));
    g.nextFireTick = this.tick + Math.max(1, secToTicks(s.spawnDelay));
    this.events.push({ type: 'summon', unitId: f.id, golemId: g.id, pos: { ...pos }, replaced });
  }

  /**
   * 골렘 한 틱: 수명이 다 되면 사라지고, 아니면 가장 가까운 보이는 적(파이터·더미·적 골렘)에게 걸어가
   * 닿으면(몸 가장자리 사이 reach 안) attackInterval마다 둘레의 적 모두를 내리친다(시야가 트인 적만).
   * 피해는 소환한 파이터가 준 것으로 기록되고(레벨 배율 포함), 궁극기 게이지는 차지 않는다.
   */
  private stepGolem(d: SimDummy) {
    if (this.tick >= (d.expireTick ?? 0)) {
      d.alive = false;
      d.hp = 0;
      d.knock = null;
      this.events.push({ type: 'death', unitId: d.id, pos: { ...d.pos } });
      return;
    }
    if (d.knock || (d.stunnedUntilTick ?? 0) > this.tick) return;
    const S0 = getFighter('totem').super.summon!;
    const owner = d.ownerId !== undefined ? this.getUnit(d.ownerId) : undefined;
    // 진화 TOTEM: 골렘 이동속도 ×1.2, 내리치기 피해 ×1.2
    const tg = owner?.type === 'fighter' ? totemGolem(owner) : totemGolem({ fighterId: 'rivet' });
    const S = tg.speedMult === 1 && tg.damageMult === 1 ? S0 : { ...S0, speed: S0.speed * tg.speedMult, damage: S0.damage * tg.damageMult };
    let target: Unit | null = null;
    let best = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team || !isVisibleTo(this, u, d.team)) continue;
      const dd = dist(d.pos, u.pos);
      if (dd < best) {
        best = dd;
        target = u;
      }
    }
    if (!target) return;
    const toward = angleOf({ x: target.pos.x - d.pos.x, y: target.pos.y - d.pos.y });
    d.facing = toward;
    if (best - target.radius - d.radius <= S.reach) {
      if (this.tick < (d.nextFireTick ?? 0)) return;
      d.nextFireTick = this.tick + Math.max(1, secToTicks(S.attackInterval));
      d.lastCombatTick = this.tick;
      this.events.push({ type: 'melee', unitId: d.id, isSuper: false, dir: toward, range: S.reach + d.radius, spreadDeg: 360 });
      this.suppressCharge = true;
      this.damageOrigin = d;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === d.team) continue;
        if (dist(d.pos, u.pos) - u.radius - d.radius > S.reach) continue;
        if (!hasLineOfSight(this.grid, d.pos, u.pos)) continue;
        this.damage(u, S.damage, d.ownerId ?? d.id, false);
      }
      this.suppressCharge = false;
      this.damageOrigin = null;
      return;
    }
    // 걷기: 곧장 가고, 막혔으면 조금씩 꺾어 본다(결정적인 순서)
    const step = S.speed * TICK_DT;
    for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) {
      const a = toward + off;
      const next = moveCircle(this.grid, d.pos, d.radius, Math.cos(a) * step, Math.sin(a) * step);
      if (dist(next, d.pos) >= step * 0.5) {
        d.pos = next;
        return;
      }
    }
  }

  // ───────────── ORBIT 궁극기: 상공 포격 ─────────────

  /**
   * 포격: 조준 지점(lob처럼 최소 LOB_MIN_DIST, 최대 range)을 중심으로, delay 뒤부터 interval 간격으로 shots발이 떨어진다.
   * 첫 발은 중심, 나머지는 중심에서 scatter 안의 시드 난수 지점. 발마다 반지름 radius 범위에 damage(아군·벽 무관, 벽 파괴 없음).
   */
  private castBarrage(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const b = spec.barrage;
    if (!b) return;
    const d = Math.max(LOB_MIN_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const center = this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
    const delay = Math.max(1, secToTicks(b.delay));
    const gap = Math.max(1, secToTicks(b.interval));
    for (let i = 0; i < b.shots; i++) {
      let at = center;
      if (i > 0) {
        const a = this.rng.next() * Math.PI * 2;
        const r = Math.sqrt(this.rng.next()) * b.scatter;
        at = this.clampToMap({ x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r });
      }
      this.lobs.push({
        id: this.nextId++,
        type: 'lob',
        ownerId: f.id,
        team: f.team,
        from: { ...at },
        to: at,
        startTick: this.tick,
        endTick: this.tick + delay + i * gap,
        damage: spec.damage,
        aoeRadius: b.radius,
        isSuper: true,
        ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
        breaksWalls: false,
        strike: true,
      });
    }
    this.events.push({ type: 'barrage', unitId: f.id, center: { ...center }, shots: b.shots, delayTicks: delay });
  }

  // ───────────── KARIA R: 충격파 ─────────────

  /** R 발동: 몸 위치에서 조준 방향으로 충격파 개체를 만든다(다음 stepShockwaves부터 나아간다) */
  private fireShockwave(f: Fighter, spec: ShotSpec, dir: number) {
    const sw = spec.shockwave;
    if (!sw) return;
    const w: Shockwave = {
      id: this.nextId++,
      type: 'shockwave',
      ownerId: f.id,
      team: f.team,
      pos: { ...f.pos },
      dir,
      width: sw.width,
      speed: sw.speed,
      travelled: 0,
      range: spec.range,
      carried: [],
    };
    this.shockwaves.push(w);
    this.events.push({ type: 'shockwaveSpawn', id: w.id, unitId: f.id, pos: { ...w.pos }, dir, width: w.width, range: w.range });
  }

  /**
   * 충격파 한 틱: 앞으로 나아가고, 함께 밀리는 적을 같이 밀고(벽에 막히면 그 자리), 새로 닿은 적을 담는다.
   * 앞면이 벽(Wall·HardWall)에 닿으면 윤곽 폭발, 사거리 끝까지 벽이 없으면 피해 없이 사라진다.
   */
  private stepShockwaves() {
    if (!this.shockwaves.length) return;
    if (this.over) {
      this.shockwaves = [];
      return;
    }
    const keep: Shockwave[] = [];
    for (const w of this.shockwaves) {
      const step = Math.min(w.speed * TICK_DT, w.range - w.travelled);
      const dx = Math.cos(w.dir);
      const dy = Math.sin(w.dir);
      w.pos = { x: w.pos.x + dx * step, y: w.pos.y + dy * step };
      w.travelled += step;
      // 함께 밀리는 적: 같이 앞으로(벽에 막히면 그 자리). 죽었거나 공중으로 떠난 적은 놓는다
      w.carried = w.carried.filter((id) => {
        const u = this.getUnit(id);
        return !!u && isHittable(u);
      });
      for (const id of w.carried) {
        const u = this.getUnit(id)!;
        u.pos = moveCircle(this.grid, u.pos, u.radius, dx * step, dy * step);
      }
      // 새로 닿은 적
      for (const u of this.units) {
        if (!isHittable(u) || u.team === w.team || w.carried.includes(u.id)) continue;
        if (this.waveTouches(w, u)) w.carried.push(u.id);
      }
      const hit = this.waveWallHit(w);
      if (hit) {
        this.blastAlongWall(w, hit.tile, hit.point);
      } else if (w.travelled >= w.range - 1e-9) {
        this.events.push({ type: 'shockwaveEnd', id: w.id, pos: { ...w.pos } });
      } else keep.push(w);
    }
    this.shockwaves = keep;
  }

  /** 충격파 몸통(폭 width × 두께 SHOCKWAVE_DEPTH, 진행 방향에 수직)과 적 원이 겹치는가 */
  private waveTouches(w: Shockwave, u: Unit): boolean {
    const rx = u.pos.x - w.pos.x;
    const ry = u.pos.y - w.pos.y;
    const along = rx * Math.cos(w.dir) + ry * Math.sin(w.dir);
    const side = -rx * Math.sin(w.dir) + ry * Math.cos(w.dir);
    const ax = Math.max(0, Math.abs(along) - SHOCKWAVE_DEPTH / 2);
    const ay = Math.max(0, Math.abs(side) - w.width / 2);
    return ax * ax + ay * ay <= u.radius * u.radius;
  }

  /** 충격파 앞면(폭 전체)이 닿은 벽 타일과 접촉 지점(가운데에서 가까운 표본 순). 없으면 null */
  private waveWallHit(w: Shockwave): { tile: Vec2; point: Vec2 } | null {
    const fx = w.pos.x + Math.cos(w.dir) * (SHOCKWAVE_DEPTH / 2);
    const fy = w.pos.y + Math.sin(w.dir) * (SHOCKWAVE_DEPTH / 2);
    const px = -Math.sin(w.dir);
    const py = Math.cos(w.dir);
    const n = Math.ceil(w.width / 2 / SHOCKWAVE_SAMPLE);
    for (let i = 0; i <= n * 2; i++) {
      const o = (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * SHOCKWAVE_SAMPLE;
      if (Math.abs(o) > w.width / 2 + 1e-9) continue;
      const x = fx + px * o;
      const y = fy + py * o;
      const tx = Math.floor(x);
      const ty = Math.floor(y);
      if (this.grid.blocksProjectile(tx, ty)) return { tile: { x: tx, y: ty }, point: { x, y } };
    }
    return null;
  }

  /**
   * 윤곽 폭발: 닿은 벽 tile이 속한 이어진 벽 덩어리(상하좌우)에서 걸을 수 있는 칸(바닥·수풀)과 맞닿은 모든 면에
   * 두께 bandThickness짜리 띠를 만든다. 띠는 충격파가 닿은 곳부터 blastSpeed로 퍼지며 솟고, 피해·기절은 stepWallBlasts가 그때그때 준다.
   * 지형은 부수지 않는다.
   */
  private blastAlongWall(w: Shockwave, tile: Vec2, point: Vec2) {
    const owner = this.getUnit(w.ownerId);
    const own = owner?.type === 'fighter' ? getFighter(owner.fighterId).super : undefined;
    const sw = own?.shockwave ? own : getFighter('karia').super;
    const params = sw.shockwave!;
    const isWall = (x: number, y: number) => this.grid.blocksProjectile(x, y);
    const seen = new Set<number>();
    const key = (x: number, y: number) => y * 4096 + x;
    const queue: Vec2[] = [tile];
    seen.add(key(tile.x, tile.y));
    const faces: Array<{ x: number; y: number; dir: number; delay: number }> = [];
    // 충격파 앞면(폭 전체)에서 잰 거리만큼 늦게 터진다: 앞면이 닿은 곳은 바로
    const front = { x: w.pos.x + Math.cos(w.dir) * (SHOCKWAVE_DEPTH / 2), y: w.pos.y + Math.sin(w.dir) * (SHOCKWAVE_DEPTH / 2) };
    const delayOf = (x: number, y: number) => {
      const side = -(x - front.x) * Math.sin(w.dir) + (y - front.y) * Math.cos(w.dir);
      const o = Math.max(-w.width / 2, Math.min(w.width / 2, side));
      return Math.round((Math.hypot(x - front.x + Math.sin(w.dir) * o, y - front.y - Math.cos(w.dir) * o) / params.blastSpeed) * 100) / 100;
    };
    const rects: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const T = params.bandThickness;
    const SIDES = [
      { dx: 1, dy: 0, dir: 0 },
      { dx: 0, dy: 1, dir: Math.PI / 2 },
      { dx: -1, dy: 0, dir: Math.PI },
      { dx: 0, dy: -1, dir: -Math.PI / 2 },
    ];
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi]!;
      for (const sd of SIDES) {
        const nx = c.x + sd.dx;
        const ny = c.y + sd.dy;
        if (isWall(nx, ny)) {
          if (this.grid.inBounds(nx, ny) && !seen.has(key(nx, ny))) {
            seen.add(key(nx, ny));
            queue.push({ x: nx, y: ny });
          }
          continue;
        }
        const nt = this.grid.get(nx, ny);
        if (nt !== Tile.Floor && nt !== Tile.Bush) continue; // 걸을 수 있는 칸과 맞닿은 면만
        // 벽 표면 면(중앙 좌표)과 바깥으로 T만큼 뻗은 띠
        const sx = sd.dx > 0 ? c.x + 1 : sd.dx < 0 ? c.x : c.x + 0.5;
        const sy = sd.dy > 0 ? c.y + 1 : sd.dy < 0 ? c.y : c.y + 0.5;
        faces.push({ x: sx, y: sy, dir: sd.dir, delay: delayOf(sx, sy) });
        rects.push(
          sd.dx !== 0
            ? { x0: Math.min(sx, sx + sd.dx * T), x1: Math.max(sx, sx + sd.dx * T), y0: c.y, y1: c.y + 1 }
            : { x0: c.x, x1: c.x + 1, y0: Math.min(sy, sy + sd.dy * T), y1: Math.max(sy, sy + sd.dy * T) },
        );
      }
    }
    this.events.push({ type: 'shockwaveBlast', id: w.id, unitId: w.ownerId, pos: { ...point }, faces });

    const power = owner?.type === 'fighter' && owner.power && owner.power > 1 ? powerMult(owner.power) : 1;
    this.wallBlasts.push({
      ownerId: w.ownerId,
      team: w.team,
      fixed: Math.round(sw.damage * power),
      maxHpDamage: params.maxHpDamage,
      stunTicks: secToTicks(params.stunSec),
      rects: rects.map((r, i) => ({ ...r, tick: this.tick + Math.round(faces[i]!.delay * TICK_RATE) })),
      hit: new Set(),
    });
  }

  /**
   * 벽을 따라 퍼지는 폭발 한 틱: 불길이 막 솟는 띠(도착 틱부터 WALL_BLAST_TICKS)에 닿은 적이 그 순간 피해와 기절을 받는다.
   * 화면의 띠도 같은 delay로 솟으므로 이펙트가 닿는 때와 피해가 들어오는 때가 같다. 한 폭발에 적마다 한 번.
   */
  private stepWallBlasts() {
    if (this.over) this.wallBlasts = [];
    if (!this.wallBlasts.length) return;
    for (const b of this.wallBlasts) {
      const live = b.rects.filter((r) => r.tick <= this.tick && this.tick < r.tick + WALL_BLAST_TICKS);
      if (!live.length) continue;
      const stunUntil = this.tick + b.stunTicks;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === b.team || b.hit.has(u.id)) continue;
        if (!live.some((r) => circleOverlapsRect(u.pos, u.radius, r))) continue;
        b.hit.add(u.id);
        // 피해: 고정부(레벨 배율) + 최대 체력 비례분(배율 없음). 한 번의 피해로 합친다
        this.damage(u, b.fixed + Math.round(u.maxHp * b.maxHpDamage), b.ownerId, true, undefined, false);
        if (this.over) return;
        if (!u.alive || (u.type === 'fighter' && isUnstoppable(u))) continue;
        u.stunnedUntilTick = Math.max(u.stunnedUntilTick ?? 0, stunUntil);
        if (u.type === 'fighter') {
          this.breakAction(u);
          u.moving = false;
        }
        this.events.push({ type: 'stun', unitId: u.id, untilTick: stunUntil });
      }
    }
    this.wallBlasts = this.wallBlasts.filter((b) => b.rects.some((r) => this.tick < r.tick + WALL_BLAST_TICKS - 1));
  }

  /** 스킬 버튼: 키트에 맞는 스킬로 보낸다 */
  private useSkill(f: Fighter, def: FighterDef, aim: Aim) {
    if (def.sniperKit) this.useSniper(f, def, aim);
    else if (def.chainKit) this.useChainSkill(f, aim);
    else if (def.elementKit) this.useQueenSkill(f, def, aim);
    else if (def.hookKit) this.useHookSkill(f, def, aim);
  }

  private isRooted(f: Fighter): boolean {
    return (f.rootedUntilTick ?? 0) > this.tick;
  }

  private endStealth(f: Fighter) {
    f.stealthUntilTick = undefined;
    this.events.push({ type: 'stealth', unitId: f.id, on: false });
  }

  // ───────────── KINGER ─────────────

  /** 찌르기: 앞으로 range칸, 폭 thrustWidth 안에서 시야가 트인 적 모두. 표식이 없던 적에게는 표식을 묻힌다 */
  private thrust(f: Fighter, spec: ShotSpec, dir: number) {
    const width = spec.thrustWidth ?? 0.9;
    const r = width / 2;
    const tip = { x: f.pos.x + Math.cos(dir) * Math.max(0, spec.range - r), y: f.pos.y + Math.sin(dir) * Math.max(0, spec.range - r) };
    this.events.push({ type: 'thrust', unitId: f.id, dir, range: spec.range, width });
    const kit = getFighter(f.fighterId).soulKit;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || !segmentCircle(f.pos, tip, u.pos, r + u.radius)) continue;
      if (!hasLineOfSight(this.grid, f.pos, u.pos)) continue;
      const marked = u.mark?.by === f.id && u.mark.untilTick > this.tick;
      this.damage(u, spec.damage, f.id, false);
      if (kit && u.alive && !marked && !this.isSummon(u)) u.mark = { by: f.id, untilTick: this.tick + secToTicks(kit.mark.sec) };
    }
  }

  /** 고정 피해(레벨 배율 적용) + 대상이 잃은 체력 비율(레벨·진화 배율 없음). 소환물에는 고정 피해만 */
  private damageLost(u: Unit, amount: number, ratio: number, sourceId: EntityId, isSuper: boolean, superSourceId?: FighterId): number {
    if (!ratio || this.isSummon(u)) return this.damage(u, amount, sourceId, isSuper, superSourceId);
    const src = this.getUnit(sourceId);
    const flat = amount * powerMult(src?.type === 'fighter' ? src.power : undefined);
    return this.damage(u, flat + ((u.maxHp - u.hp) * ratio) / this.evolveMult(src), sourceId, isSuper, superSourceId, false);
  }

  /**
   * 영혼 사출(누르고 있으면 모으고 떼면 발사). 이번 틱의 다른 공격을 막아야 하면 true.
   * 누름이 HOLD_GRACE_TICKS 동안 끊기면(취소) 재사용 대기 없이 그만둔다. 변신 중에는 쓸 수 없다.
   */
  private stepSoulCharge(f: Fighter, def: FighterDef, input: FighterInput | undefined): boolean {
    const kit = def.soulKit!;
    const hold = input?.hold;
    if (f.morph) {
      return false; // 변신 중에는 스킬을 못 쓴다. 푸는 방법은 궁극기뿐(아니면 시간이 다 될 때까지)
    }
    if (!f.soulCharge) {
      if (f.action || f.sweep || (hold === undefined && !input?.skill) || this.tick < (f.skillReadyTick ?? 0)) return false;
      if (input?.super && f.superCharge >= 1 - EPS) return false;
      f.soulCharge = { startTick: this.tick, lastTick: this.tick, aim: hold ?? input?.skill?.aim ?? null };
    }
    const c = f.soulCharge;
    if (hold !== undefined) {
      c.lastTick = this.tick;
      c.aim = hold;
    }
    if (input?.skill) this.fireSoul(f, kit, input.skill.aim);
    else if (this.tick - c.startTick >= secToTicks(kit.chargeSec + kit.holdSec)) this.fireSoul(f, kit, c.aim);
    else if (this.tick - c.lastTick > HOLD_GRACE_TICKS) f.soulCharge = undefined;
    return true;
  }

  private fireSoul(f: Fighter, kit: NonNullable<FighterDef['soulKit']>, aim: Aim) {
    const k = Math.min(1, (this.tick - f.soulCharge!.startTick) / secToTicks(kit.chargeSec));
    const at = (v: readonly [number, number]) => v[0] + (v[1] - v[0]) * k;
    f.soulCharge = undefined;
    f.skillReadyTick = this.tick + secToTicks(kit.skillCooldown);
    const { dir } = resolveAim(this, f, aim, at(kit.range));
    f.facing = dir;
    this.markCombat(f);
    this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir });
    const base = shotSpec(getFighter('kinger'), false);
    this.spawnShot(f, { ...base, kind: 'spread', damage: Math.round(at(kit.damage)), range: at(kit.range), projectileSpeed: kit.speed, projectileRadius: kit.radius }, dir, 0);
    this.projectiles[this.projectiles.length - 1]!.soul = { stunSec: at(kit.stunSec), k };
    if (!this.isRooted(f)) f.action = { kind: 'dash', dir, remaining: kit.lunge.range, speed: kit.lunge.speed, hitIds: [], isSuper: false, glide: true };
  }

  /** 적이 쓰러졌다: creditSec 안에 피해를 준 상대 팀 KINGER마다 영혼 하나. 연습장 허수아비는 무작위 파이터의 영혼 */
  private dropSouls(u: Unit, fighterId: FighterId | undefined) {
    if (this.isSummon(u) || fighterId === 'kinger') return;
    const kit = getFighter('kinger').soulKit!.soul;
    for (const k of this.units) {
      if (k.type !== 'fighter' || k.fighterId !== 'kinger' || !k.alive || k.team === u.team) continue;
      const hit = this.soulCredit.get(`${k.id}:${u.id}`);
      this.soulCredit.delete(`${k.id}:${u.id}`);
      if (hit === undefined || this.tick - hit > secToTicks(kit.creditSec)) continue;
      const others = FIGHTERS.filter((d) => d.id !== 'kinger');
      const id = fighterId ?? others[Math.floor(this.rng.next() * others.length)]!.id;
      const soul: Soul = { id: this.nextId++, type: 'soul', ownerId: k.id, team: k.team, pos: { ...u.pos }, fighterId: id, untilTick: this.tick + secToTicks(kit.soulSec) };
      this.souls.push(soul);
      this.events.push({ type: 'soulDrop', soulId: soul.id, pos: { ...soul.pos }, team: soul.team });
    }
  }

  /**
   * KINGER가 자기 영혼을 밟으면 거둔다(공격으로는 거두지 않는다). 변신은 하던 행동이 끝난 뒤 시작된다.
   * 원치 않은 자동 변신을 막으려고, 발밑에 생긴 영혼과 궁극기로 내려앉은 자리의 영혼은 한 번 벗어났다가 다시 밟아야 한다(ready).
   */
  private stepSouls() {
    this.souls = this.souls.filter((s) => this.tick < s.untilTick);
    if (this.over) return;
    const r = getFighter('kinger').soulKit!.soul.radius;
    for (const s of [...this.souls]) {
      const f = this.getUnit(s.ownerId);
      if (f?.type !== 'fighter' || !f.alive || f.action?.kind === 'leap') continue;
      if (dist(f.pos, s.pos) > r) s.ready = true;
      else if (s.ready && !f.soulNext && f.action?.kind !== 'morph' && this.ball?.carrierId !== f.id) {
        f.soulNext = s.fighterId;
        this.souls.splice(this.souls.indexOf(s), 1);
      }
    }
  }

  /** 변신: 최대 체력·현재 체력은 그대로이고 healRatio만큼 회복한다. 모션 동안은 지정 불가 */
  private startMorph(f: Fighter, id: FighterId) {
    const kit = getFighter('kinger').soulKit!.soul;
    if (f.morph) this.endMorph(f, true);
    f.soulNext = undefined;
    f.soulCharge = undefined;
    const cast = this.tick + secToTicks(kit.castSec);
    const sec = f.evolved ? EVOLUTION_ABILITY.kinger.morphSec : kit.morphSec;
    f.morph = { id, startTick: this.tick, untilTick: cast + secToTicks(sec), free: true };
    f.action = { kind: 'morph', endTick: cast };
    f.maxAmmo = f.ammo = getFighter(id).attack.ammo;
    f.nextAttackTick = undefined;
    this.heal(f, Math.round(f.maxHp * kit.healRatio));
    this.events.push({ type: 'morph', unitId: f.id, fighterId: id, pos: { ...f.pos } });
  }

  private endMorph(f: Fighter, silent = false) {
    f.morph = undefined;
    f.heat = undefined;
    f.flame = undefined;
    f.maxAmmo = f.ammo = getFighter(f.fighterId).attack.ammo;
    f.sweep = undefined;
    f.heldBurst = undefined;
    if (f.action?.kind === 'burst') f.action = null;
    f.charged = undefined;
    f.chargeRetried = undefined;
    f.magReadyTick = undefined;
    f.nextAttackTick = undefined;
    if (!silent) this.events.push({ type: 'morph', unitId: f.id, pos: { ...f.pos } });
  }

  /** 변신 중 궁극기: 모아 둔 게이지를 쓰지 않는다. 나가는 순간 변신이 풀린다 */
  private superFromMorph(f: Fighter, def: FighterDef, aim: Aim) {
    if (this.isRooted(f)) return;
    const charge = f.superCharge;
    this.endMorph(f);
    this.startAttack(f, def, true, aim);
    f.superCharge = charge;
  }

  // ───────────── MASQUE ─────────────

  /** 한꺼번에 차는 탄창 */
  private stepMagazine(f: Fighter, mag: NonNullable<AttackDef['mag']>) {
    if (f.ammo >= f.maxAmmo) return;
    f.magReadyTick ??= this.tick + secToTicks(mag.idleSec);
    if (this.tick < f.magReadyTick) return;
    f.ammo = f.maxAmmo;
    f.magReadyTick = undefined;
  }

  /** 일자 저격: windupSec 동안 서서 겨눈다 */
  private useSniper(f: Fighter, def: FighterDef, aim: Aim) {
    const kit = def.sniperKit!;
    if (f.action || this.tick < (f.skillReadyTick ?? 0)) return;
    let { dir } = resolveAim(this, f, aim, kit.range);
    if (!aim || len(aim) <= MIN_AIM_LEN) {
      // 벽을 꿰뚫으므로 자동 조준도 벽 너머의 보이는 적을 겨눈다
      const e = nearestVisibleEnemy(this, f);
      if (e && dist(e.pos, f.pos) - e.radius <= kit.range) dir = angleOf({ x: e.pos.x - f.pos.x, y: e.pos.y - f.pos.y });
    }
    f.facing = dir;
    f.moving = false;
    f.skillReadyTick = this.tick + secToTicks(kit.skillCooldown);
    f.action = { kind: 'cast', dir, startTick: this.tick, fireTick: this.tick + secToTicks(kit.windupSec) };
    this.markCombat(f);
  }

  /** 일직선 위 적 모두에게 피해(벽도 꿰뚫는다). 방금 우리 팀에게 맞은 적은 속박 */
  private fireLine(f: Fighter, def: FighterDef, dir: number) {
    const kit = def.sniperKit!;
    const to = { x: f.pos.x + Math.cos(dir) * kit.range, y: f.pos.y + Math.sin(dir) * kit.range };
    this.markCombat(f);
    this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir });
    this.events.push({ type: 'lineShot', unitId: f.id, from: { ...f.pos }, to, width: kit.width });
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || !segmentCircle(f.pos, to, u.pos, kit.width / 2 + u.radius)) continue;
      const hurt = this.hurtTick.get(u.id);
      const recent = hurt !== undefined && this.tick - hurt <= secToTicks(kit.recentSec);
      this.damage(u, kit.damage, f.id, false);
      if (!recent || !u.alive || this.isSummon(u)) continue;
      const until = this.tick + secToTicks(kit.rootSec);
      if (isUnstoppable(u)) continue;
      if (u.type === 'fighter') u.rootedUntilTick = Math.max(u.rootedUntilTick ?? 0, until);
      else u.stunnedUntilTick = Math.max(u.stunnedUntilTick ?? 0, until); // 허수아비는 멈춰 선다
      this.events.push({ type: 'root', unitId: u.id, untilTick: until });
    }
  }

  /** 궁극기: 궁극기 버튼을 누를 때마다 한 발. 일찍 누른 발은 간격이 차면 나간다. 그동안 평타·스킬은 못 쓴다 */
  private stepFinale(f: Fighter, input: FighterInput | undefined) {
    const fin = f.finale!;
    f.moving = false;
    f.facing = fin.dir;
    if (this.tick >= fin.untilTick || this.over) {
      f.finale = undefined;
      return;
    }
    const press = input?.super;
    if (press) fin.queued = { aim: press.aim };
    if (!fin.queued || this.tick < fin.nextTick) return;
    const aim = fin.queued.aim;
    fin.queued = undefined;
    const spec = shotSpec(getFighter(f.fighterId), true, fin.superSourceId);
    const cfg = spec.finale!;
    const half = (cfg.coneDeg * Math.PI) / 360;
    let dir = fin.dir;
    if (aim && len(aim) > MIN_AIM_LEN) dir = fin.dir + Math.max(-half, Math.min(half, angleDiff(angleOf(aim), fin.dir)));
    else {
      let best = Infinity;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === f.team || !isVisibleTo(this, u, f.team)) continue;
        const a = angleOf({ x: u.pos.x - f.pos.x, y: u.pos.y - f.pos.y });
        const d = dist(f.pos, u.pos);
        if (d >= best || d - u.radius > spec.range || Math.abs(angleDiff(a, fin.dir)) > half || (!spec.throughWalls && !hasLineOfSight(this.grid, f.pos, u.pos))) continue;
        best = d;
        dir = a;
      }
    }
    if (fin.left === 1) spec.lostHpRatio = cfg.lostHpRatio;
    f.facing = dir;
    this.markCombat(f);
    this.events.push({ type: 'attack', unitId: f.id, isSuper: true, dir });
    this.spawnShot(f, spec, dir, 0);
    fin.left--;
    fin.nextTick = this.tick + secToTicks(cfg.intervalSec);
    if (fin.left <= 0) f.finale = undefined;
  }

  // ───────────── KARIA ─────────────

  /**
   * 스킬(W·E 한 버튼). 속박 중이면 아무 일 없음. E는 쿨타임 7초, W는 쿨타임 없음(E 쿨타임도 안 씀).
   * 조준 방향 ±aimConeDeg 안에 보이는 적이 탐색 거리 안에 있으면 E(그 적에게 돌진), 없으면 W(조준 지점 타일의 원소를 흡수하며 돌진).
   * W는 바닥 타일이면 취소(돌진 없음). W 돌진은 최대 wDashRange(2)타일.
   */
  private useQueenSkill(f: Fighter, def: FighterDef, aim: Aim) {
    const kit = def.elementKit;
    if (!kit || f.action) return;
    if (this.isRooted(f)) return;
    // 스킬 쿨타임(E 뒤 7초, W 뒤 5초 안에 E를 안 쓴 뒤 2초) 중이면 아무 일 없음
    if (this.tick < (f.skillReadyTick ?? 0)) return;
    let dir: number;
    let mag = 1;
    if (aim && len(aim) > MIN_AIM_LEN) {
      dir = angleOf(aim);
      mag = Math.min(1, len(aim));
    } else {
      dir = resolveAim(this, f, null, kit.targetSearchRange).dir;
    }
    const target = this.findQueenTarget(f, dir);
    if (target) {
      const dx = target.pos.x - f.pos.x;
      const dy = target.pos.y - f.pos.y;
      const u = Math.hypot(dx, dy) > 1e-6 ? Math.atan2(dy, dx) : dir;
      const full = Math.hypot(dx, dy) + f.radius + target.radius + 0.05;
      const length = Math.min(kit.dashRange, full);
      this.startQueenDash(f, def, u, length, 'E', canCrossThinWall(this.grid, f.pos, u, length, target.pos));
      return;
    }
    // W는 연속으로 못 쓴다: W 뒤 5초(E를 쓸 수 있는 시간) 안에는 E만 가능
    if ((f.skillWindowUntil ?? 0) > this.tick) return;
    const reach = kit.absorbRange * mag;
    const p = { x: f.pos.x + Math.cos(dir) * reach, y: f.pos.y + Math.sin(dir) * reach };
    const element = absorbElement(this.grid.get(Math.floor(p.x), Math.floor(p.y)));
    if (!element) return; // 바닥 타일: 취소
    f.element = element;
    this.events.push({ type: 'elementAbsorbed', unitId: f.id, element });
    this.startQueenDash(f, def, dir, Math.min(kit.wDashRange, dist(f.pos, p)), 'W', false);
  }

  /**
   * E 대상: 조준 방향과의 각도차(중심 기준)가 aimConeDeg 이하이고 (중심 거리 − 반지름) ≤ targetSearchRange인
   * 보이는 적 중 각도차가 가장 작은(같으면 가까운) 유닛. 연습장 더미도 대상이다.
   */
  findQueenTarget(f: Fighter, dir: number): Unit | null {
    const kit = getFighter(f.fighterId).elementKit;
    if (!kit) return null;
    const cone = (kit.aimConeDeg * Math.PI) / 180 + 1e-9;
    let best: Unit | null = null;
    let bestAng = Infinity;
    let bestDist = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || !isVisibleTo(this, u, f.team)) continue;
      const d = dist(f.pos, u.pos);
      if (d - u.radius > kit.targetSearchRange) continue;
      const ang = d > 1e-6 ? Math.abs(angleDiff(angleOf({ x: u.pos.x - f.pos.x, y: u.pos.y - f.pos.y }), dir)) : 0;
      if (ang > cone) continue;
      if (ang < bestAng - 1e-9 || (Math.abs(ang - bestAng) <= 1e-9 && d < bestDist)) {
        best = u;
        bestAng = ang;
        bestDist = d;
      }
    }
    return best;
  }

  /** 돌진 시작: E면 쿨타임이 이 순간부터 돈다(W는 쿨타임 없음). 돌진은 다음 틱부터 움직인다 */
  private startQueenDash(f: Fighter, def: FighterDef, dir: number, length: number, mode: 'W' | 'E', passWall: boolean) {
    const kit = def.elementKit!;
    const from = { ...f.pos };
    // E: 쓰는 순간부터 7초 쿨타임(W 뒤에 썼어도 E를 쓴 순간부터). W: 쿨타임 없이 E를 쓸 수 있는 5초 창이 열린다
    if (mode === 'E') {
      f.skillReadyTick = this.tick + secToTicks(kit.skillCooldown);
      f.skillWindowUntil = undefined;
    } else {
      f.skillWindowUntil = this.tick + secToTicks(kit.wWindowSec);
    }
    f.facing = dir;
    f.dashPath = undefined;
    f.execUntilTick = undefined;
    f.bufferedAttack = undefined;
    f.action = { kind: 'queenDash', dir, remaining: length, speed: kit.dashSpeed, hitIds: [], mode, from, ...(passWall ? { passWall: true } : {}) };
    this.events.push({ type: 'queenDash', unitId: f.id, from, to: { x: from.x + Math.cos(dir) * length, y: from.y + Math.sin(dir) * length }, mode });
  }

  /** 돌진 한 틱: 이동(벽에 막히면 직전에서 멈춤, 1칸 벽 통과 돌진은 벽을 무시), 경로의 적에게 한 번씩 피해, 둔화는 무시, 속박이면 중단 */
  private stepQueenDash(f: Fighter, act: Extract<FighterAction, { kind: 'queenDash' }>) {
    const def = getFighter(f.fighterId);
    const kit = def.elementKit!;
    if (this.isRooted(f)) {
      this.interruptQueenDash(f, act);
      return;
    }
    f.facing = act.dir;
    const stepLen = Math.min(act.speed * TICK_DT, act.remaining);
    const dx = Math.cos(act.dir);
    const dy = Math.sin(act.dir);
    const from = { ...f.pos };
    const target = { x: from.x + dx * stepLen, y: from.y + dy * stepLen };
    let to = target;
    let blocked = false;
    if (!act.passWall && circleBlocked(this.grid, target.x, target.y, f.radius)) {
      blocked = true;
      to = from;
      const n = Math.max(1, Math.ceil(stepLen / 0.02));
      for (let i = 1; i <= n; i++) {
        const p = { x: from.x + (dx * stepLen * i) / n, y: from.y + (dy * stepLen * i) / n };
        if (circleBlocked(this.grid, p.x, p.y, f.radius)) break;
        to = p;
      }
    }
    f.pos = to;
    f.moving = dist(from, to) > 1e-4;
    act.remaining -= stepLen;

    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || act.hitIds.includes(u.id)) continue;
      if (!segmentCircle(from, to, u.pos, f.radius + u.radius)) continue;
      // W 돌진은 피해가 없다(원소 흡수 + 이동뿐). 피해는 E 돌진만 준다
      if (act.mode !== 'E') continue;
      act.hitIds.push(u.id);
      this.markCombat(f); // 피해를 주면 은신이 풀린다
      this.damage(u, kit.dashDamage, f.id, false);
    }

    if (blocked || act.remaining <= 1e-6) {
      if (act.passWall && circleBlocked(this.grid, f.pos.x, f.pos.y, f.radius)) {
        // 벽 안에서 끝나게 됐다: 지나온 길로 물러나 처음 비는 곳에 선다
        let p = { ...f.pos };
        for (let i = 0; i < 400 && circleBlocked(this.grid, p.x, p.y, f.radius); i++) p = { x: p.x - dx * 0.02, y: p.y - dy * 0.02 };
        f.pos = p;
      }
      this.finishQueenDash(f, def, act);
    }
  }

  /** 정상 종료: 경로를 기억하고 처형 창을 연다. 돌진 중에 눌린 평타가 있으면 바로 처형 */
  private finishQueenDash(f: Fighter, def: FighterDef, act: Extract<FighterAction, { kind: 'queenDash' }>) {
    const kit = def.elementKit!;
    if (f.action === act) f.action = null;
    f.dashPath = { from: { ...act.from }, to: { ...f.pos } };
    f.execUntilTick = this.tick + secToTicks(kit.execWindow);
    const buffered = f.bufferedAttack;
    f.bufferedAttack = undefined;
    if (!buffered || !f.alive) return;
    if (f.ammo >= 1 - EPS) this.startAttack(f, def, false, buffered.aim);
    else this.events.push({ type: 'noAmmo', unitId: f.id });
  }

  /** 기절·넉백·속박으로 돌진이 끊겼다: 그 자리에서 멈추고 버퍼·처형 창은 없어진다 */
  private interruptQueenDash(f: Fighter, act: Extract<FighterAction, { kind: 'queenDash' }>) {
    if (f.action === act) f.action = null;
    f.bufferedAttack = undefined;
    f.dashPath = undefined;
    f.execUntilTick = undefined;
    if (act.passWall) f.pos = resolveCircle(this.grid, f.pos, f.radius);
  }

  private execActive(f: Fighter): boolean {
    return !!f.dashPath && f.execUntilTick !== undefined && this.tick <= f.execUntilTick;
  }

  /** 일반 Q: 원소 링 한 발(관통). 원소가 있으면 피해 750으로 나가고 원소는 맞든 못 맞든 소모된다 */
  private fireQueenStrike(f: Fighter, def: FighterDef, spec: ShotSpec, dir: number, wasStealth: boolean) {
    const kit = def.elementKit!;
    const element = f.element;
    f.element = undefined;
    this.spawnShot(f, { ...spec, damage: element ? kit.elementQDamage : spec.damage }, dir, 0);
    if (!element) return;
    const shot = this.projectiles[this.projectiles.length - 1]!;
    shot.element = element;
    // 수풀 원소 Q는 쓰는 순간(안 맞아도) 2초 은신. 단 은신을 풀며 쏜 Q는 다시 은신을 걸지 않는다
    if (element === 'grass' && !wasStealth) this.grantStealth(f, effectiveStealthSec(f, kit.grass.stealthSec));
  }

  private grantStealth(f: Fighter, sec: number) {
    if (!f.alive) return;
    f.stealthUntilTick = this.tick + secToTicks(sec);
    f.revealedUntil = this.tick; // 공격 직후의 노출은 걷고 완전히 사라진다
    this.events.push({ type: 'stealth', unitId: f.id, on: true });
  }

  /** 처형: 방금 돌진한 경로 전체의 띠(폭 = Q 폭)에 있는 모든 적이 Q 피해를 한 번씩. 원소 효과 적용·소모 */
  private fireExecution(f: Fighter, def: FighterDef, spec: ShotSpec, wasStealth: boolean) {
    const kit = def.elementKit!;
    const path = f.dashPath!;
    const element = f.element;
    f.element = undefined;
    f.dashPath = undefined;
    f.execUntilTick = undefined;
    if (dist(path.from, path.to) > 1e-6) f.facing = angleOf({ x: path.to.x - path.from.x, y: path.to.y - path.from.y });
    const half = spec.projectileRadius ?? 0.68;
    const base = element ? kit.elementQDamage : spec.damage;
    this.events.push({ type: 'execution', unitId: f.id, from: { ...path.from }, to: { ...path.to }, ...(element ? { element } : {}) });
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      if (!segmentCircle(path.from, path.to, u.pos, half + u.radius)) continue;
      const earth = effectiveEarth(f, kit.earth);
      this.nextHitCrit = element === 'earth' && earthApplies(u, earth);
      this.damage(u, element === 'earth' ? earthDamage(base, u, earth) : base, f.id, false);
      this.nextHitCrit = false;
      if (element) this.applyQueenElement(f, element, u);
    }
    // 처형도 Q: 수풀 원소면 쓰는 순간 은신(이미 은신 중이었다면 걸지 않는다)
    if (element === 'grass' && !wasStealth) this.grantStealth(f, effectiveStealthSec(f, kit.grass.stealthSec));
  }

  /** Q(또는 처형)에 맞은 적에게 원소 효과: 물 = 속박 후 둔화, 수풀(은신은 쓰는 순간 걸린다), 대지 = 피해 보너스(damage 쪽) */
  private applyQueenElement(owner: Unit | undefined, element: Element, u: Unit) {
    if (owner?.type !== 'fighter') return;
    const kit = getFighter(owner.fighterId).elementKit;
    if (!kit) return;
    if (element === 'water' && u.type === 'fighter' && u.alive && !isUnstoppable(u)) {
      const rootTicks = secToTicks(effectiveRootSec(owner, kit.water.rootSec));
      const rootUntil = this.tick + rootTicks;
      u.rootedUntilTick = Math.max(u.rootedUntilTick ?? 0, rootUntil);
      // 속박이 풀린 뒤 이어서 둔화(이미 더 센 둔화가 남아 있으면 그 값을 유지)
      const prevSlow = (u.slowedUntilTick ?? 0) > this.tick ? (u.slowAmount ?? 0) : 0;
      u.slowedUntilTick = Math.max(u.slowedUntilTick ?? 0, rootUntil + secToTicks(kit.water.slowSec));
      u.slowAmount = Math.max(prevSlow, kit.water.slow);
      this.events.push({ type: 'root', unitId: u.id, untilTick: u.rootedUntilTick });
    }
  }

  private addChainStack(f: Fighter) {
    const kit = getFighter(f.fighterId).chainKit;
    if (!kit) return;
    f.passiveStacks = Math.min(kit.passiveMaxStacks, (f.passiveStacks ?? 0) + 1);
  }

  private useChainSkill(f: Fighter, aim: Aim) {
    const def = getFighter(f.fighterId);
    const kit = def.chainKit;
    if (!kit || f.action) return;
    if (f.chainSkillPhase === 'chainFlight') return;
    const rooted = this.isRooted(f);
    if (f.chainSkillPhase === 'w') {
      let target: Unit | undefined;
      let best = Infinity;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === f.team) continue;
        const d = dist(f.pos, u.pos);
        if (d - u.radius > kit.wRange || d >= best || !hasLineOfSight(this.grid, f.pos, u.pos)) continue;
        target = u;
        best = d;
      }
      if (!target) return;
      this.markCombat(f);
      // 깡딜(캐릭터 레벨 배율을 받는다) + 대상이 잃은 체력의 비례분(체력 비율이라 레벨 배율 없음)
      const flat = Math.round(kit.wFlatDamage * powerMult(f.power));
      const lost = Math.round((target.maxHp - target.hp) * kit.wLostHpDamage);
      const dealt = this.damage(target, flat + lost, f.id, false, undefined, false);
      if (dealt > 0) this.heal(f, Math.round(dealt * kit.wHealFraction));
      this.addChainStack(f);
      // W에도 대상 쪽으로 짧은 돌진이 있다(이미 붙어 있으면 그대로)
      const gap = dist(f.pos, target.pos) - f.radius - target.radius - 0.05;
      const dash = Math.min(kit.wDash, gap);
      if (dash > 0.05 && !rooted) {
        f.action = { kind: 'chainDash', dir: angleOf({ x: target.pos.x - f.pos.x, y: target.pos.y - f.pos.y }), remaining: dash, speed: kit.pullSpeed };
        f.moving = false;
      }
      this.endChainCombo(f);
      this.events.push({ type: 'melee', unitId: f.id, isSuper: false, dir: angleOf({ x: target.pos.x - f.pos.x, y: target.pos.y - f.pos.y }), range: kit.wRange, spreadDeg: 24, at: { ...target.pos } });
      return;
    }
    // 속박 중에는 E1·E2(돌진·날아가기)를 쓸 수 없다
    if (rooted) return;
    if (f.chainSkillPhase === 'chain') {
      // E2: 사슬을 던진다. 맞히면 내가 그 대상에게 날아가고(projectileHit) W 대기로, 못 맞히면 콤보가 끝난다
      const { dir } = resolveAim(this, f, aim, kit.chainRange);
      const spec = shotSpec(def, false);
      f.chainSkillPhase = 'chainFlight';
      f.chainSkillUntilTick = undefined;
      f.facing = dir;
      this.markCombat(f);
      this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir });
      this.spawnShot(f, { ...spec, kind: 'chain', damage: kit.chainDamage, range: kit.chainRange }, dir, 0);
      this.projectiles[this.projectiles.length - 1]!.chainSkill = true;
      return;
    }
    // E1: 짧게 돌진한다. 이어서 comboWindow 안에 E2를 쓸 수 있다
    if (this.tick < (f.chainSkillReadyTick ?? 0)) return;
    const { dir } = resolveAim(this, f, aim, kit.dashRange);
    f.chainSkillPhase = 'chain';
    f.chainSkillUntilTick = this.tick + secToTicks(kit.comboWindow);
    this.addChainStack(f);
    f.facing = dir;
    this.markCombat(f);
    this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir });
    f.action = { kind: 'chainDash', dir, remaining: kit.dashRange, speed: kit.dashSpeed };
  }

  /** 콤보(E1→E2→W)가 끝났다: 처음 단계로 돌아가 E1 재사용 대기시간이 시작된다 */
  private endChainCombo(f: Fighter) {
    const kit = getFighter(f.fighterId).chainKit;
    f.chainSkillPhase = undefined;
    f.chainSkillUntilTick = undefined;
    if (kit) f.chainSkillReadyTick = this.tick + secToTicks(effectiveSkillCooldown(f, kit.skillCooldown));
  }

  private launchSuperSteal(f: Fighter, spec: ShotSpec, dir: number) {
    this.spawnShot(f, { ...spec, damage: 0, pierce: false }, dir, 0);
    this.projectiles[this.projectiles.length - 1]!.stealsSuper = true;
  }

  private stepChainDash(f: Fighter, act: Extract<FighterAction, { kind: 'chainDash' }>) {
    f.facing = act.dir;
    const stepLen = Math.min(act.speed * TICK_DT, act.remaining);
    const from = { ...f.pos };
    const dx = Math.cos(act.dir);
    const dy = Math.sin(act.dir);
    const target = { x: from.x + dx * stepLen, y: from.y + dy * stepLen };
    if (circleBlocked(this.grid, target.x, target.y, f.radius)) {
      let to = from;
      const n = Math.max(1, Math.ceil(stepLen / 0.02));
      for (let i = 1; i <= n; i++) {
        const p = { x: from.x + (dx * stepLen * i) / n, y: from.y + (dy * stepLen * i) / n };
        if (circleBlocked(this.grid, p.x, p.y, f.radius)) break;
        to = p;
      }
      f.pos = to;
      f.action = null;
      return;
    }
    f.pos = target;
    f.moving = dist(from, target) > 1e-4;
    act.remaining -= stepLen;
    if (act.remaining <= 1e-6 && f.action === act) f.action = null;
  }

  // ───────────── VELIKA: 닻 갈고리(E) · 강화 평타(Q) · 구속 영역(R) ─────────────

  /**
   * 진행 중인 행동을 끊는다(기절·넉백으로). 끌려가기(pull)는 외부 이동이라 끊기지 않는다.
   * VELIKA의 갈고리 비행·E2 돌진·R 도약은 여기서 정리한다(E는 끝나고 쿨다운이 시작, R 도약은 영역 없이 취소)
   */
  private breakAction(u: Fighter) {
    u.finale = undefined;
    if (u.soulCharge) {
      // KINGER: 모으다가 끊기면 재사용 대기는 절반만
      u.soulCharge = undefined;
      u.skillReadyTick = this.tick + Math.round(secToTicks(getFighter('kinger').soulKit!.skillCooldown) / 2);
    }
    u.heldBurst = undefined; // 기절·속박 등 진짜 끊기는 넉백 중이던 연사도 버린다
    const a = u.action;
    if (!a || a.kind === 'pull') return;
    if (a.kind === 'dash' && a.unstoppable) return; // CASK 굴러가기: 기절·속박에도 계속
    const def = getFighter(u.fighterId);
    const kit = def.hookKit;
    u.action = null;
    if (a.kind === 'reel') u.pos = this.findLanding(a.from, u.pos, u.radius); // 벽 위를 지나던 중이면 가까운 바닥으로
    if (!kit) return;
    if (a.kind === 'hookFlight') this.endHook(u, def, 'interrupt', kit.missCooldown);
    else if (a.kind === 'hookDash') {
      u.pos = resolveCircle(this.grid, u.pos, u.radius);
      u.hookReadyTick = this.tick + secToTicks(kit.skillCooldown);
      this.events.push({ type: 'hookEnd', unitId: u.id, reason: 'interrupt' });
    }
  }

  /** E가 끝났다: 붙어 있던 상태를 풀고 cdSec 뒤에 다시 쓸 수 있다. 사건 hookEnd */
  private endHook(f: Fighter, def: FighterDef, reason: 'miss' | 'timeout' | 'interrupt', cdSec: number) {
    if (!def.hookKit) return;
    f.hookAttachedUntilTick = undefined;
    f.hookAnchor = undefined;
    f.hookReadyTick = this.tick + secToTicks(cdSec);
    this.events.push({ type: 'hookEnd', unitId: f.id, reason });
  }

  /** 둔화(시간제): 이미 더 센 둔화가 남아 있으면 그 값·더 긴 시간을 유지한다(합산 없음). 파이터만 */
  private applySlow(u: Unit, sec: number, amount: number) {
    if (u.type !== 'fighter' || !u.alive) return;
    const untilTick = this.tick + secToTicks(sec);
    const prev = (u.slowedUntilTick ?? 0) > this.tick ? (u.slowAmount ?? 0) : 0;
    u.slowedUntilTick = Math.max(u.slowedUntilTick ?? 0, untilTick);
    u.slowAmount = Math.max(prev, amount);
    this.events.push({ type: 'slow', unitId: u.id, untilTick: u.slowedUntilTick, amount: u.slowAmount });
  }

  // ───────────── SIZZLE ─────────────

  /** 불길을 뿜는 중이거나 막 멈췄으면 연료가 안 찬다 */
  private fuelHeld(f: Fighter, def: FighterDef): boolean {
    return !!def.attack.flame && !!f.flame && this.tick - f.flame.lastTick <= secToTicks(def.attack.flame.refillDelaySec);
  }

  private stepFlame(f: Fighter, def: FighterDef, input: FighterInput | undefined) {
    const fl = def.attack.flame!;
    const tapped = (f.flame?.tapUntil ?? 0) > this.tick;
    if (f.action || (input?.hold === undefined && !tapped)) return;
    const running = !!f.flame && this.tick - f.flame.lastTick <= 2;
    if (f.ammo < (running ? 1e-6 : fl.restartAmmo)) return;
    const aim = input?.hold !== undefined ? input.hold : f.flame!.aim;
    const { dir } = resolveAim(this, f, aim, def.attack.range);
    const startTick = running ? f.flame!.startTick : this.tick;
    f.flame = { startTick, lastTick: this.tick, dir, aim, ...(tapped ? { tapUntil: f.flame!.tapUntil } : {}) };
    f.ammo = f.ammo - TICK_DT < EPS ? 0 : f.ammo - TICK_DT;
    f.facing = dir;
    this.markCombat(f);
    if (!running) this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir });
    if ((this.tick - startTick) % Math.max(1, secToTicks(fl.hitSec)) !== 0) return;
    // 불길은 앞으로 퍼지며 뻗어 나가는 부채꼴. 벽 너머는 시야로 막는다
    const reach = Math.min(def.attack.range, (this.tick - startTick + 1) * TICK_DT * fl.speed);
    const half = (fl.arcDeg * Math.PI) / 360;
    const touches = (c: Vec2, r: number) => {
      const d = dist(f.pos, c);
      if (d <= r) return true;
      if (d - r > reach) return false;
      const off = Math.atan2(c.y - f.pos.y, c.x - f.pos.x) - dir;
      return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= half + Math.asin(Math.min(1, r / d));
    };
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || !touches(u.pos, u.radius) || !hasLineOfSight(this.grid, f.pos, u.pos)) continue;
      this.damage(u, def.attack.damage, f.id, false);
    }
    for (const z of this.zones) if (z.look === 'oil' && !z.lit && z.ownerId === f.id && touches(z.pos, z.radius) && hasLineOfSight(this.grid, f.pos, z.pos)) this.ignite(z);
  }

  /** 기름에 불이 붙는다. 닿아 있는 내 다른 기름에도 옮겨붙는다 */
  private ignite(z: Zone) {
    if (z.lit || !z.burn) return;
    z.lit = true;
    z.dps = z.burn.dps;
    z.untilTick = this.tick + secToTicks(z.burn.sec);
    this.events.push({ type: 'ignite', zoneId: z.id, pos: { ...z.pos }, radius: z.radius });
    for (const o of this.zones) if (o.look === 'oil' && !o.lit && o.ownerId === z.ownerId && dist(o.pos, z.pos) <= o.radius + z.radius) this.ignite(o);
  }

  /** 던진 병이 떨어졌다: 기름 웅덩이(SIZZLE) / 회복(HIVE) / 음료(RALLY) */
  private landBottle(l: Lob) {
    const owner = this.getUnit(l.ownerId);
    if (l.honey) {
      for (const u of this.units) if (u.type === 'fighter' && u.alive && u.team === l.team && dist(u.pos, l.to) <= l.aoeRadius + u.radius) this.heal(u, l.honey.heal, l.ownerId);
    }
    const add = (pos: Vec2, radius: number, sec: number, slow: number, extra: Partial<Zone>): Zone => {
      const z: Zone = { id: this.nextId++, type: 'zone', ownerId: l.ownerId, team: l.team, pos, radius, untilTick: this.tick + secToTicks(sec), slow, dps: 0, isSuper: true, bornTick: this.tick, ...(l.superSourceId ? { superSourceId: l.superSourceId } : {}), ...extra };
      this.zones.push(z);
      return z;
    };
    if (l.oil) {
      const max = owner?.type === 'fighter' && owner.evolved && owner.fighterId === 'sizzle' ? EVOLUTION_ABILITY.sizzle.pools : 1;
      const mine = this.zones.filter((z) => z.look === 'oil' && z.ownerId === l.ownerId && z.untilTick > this.tick);
      const drop = new Set(mine.slice(0, Math.max(0, mine.length - max + 1)));
      if (drop.size) this.zones = this.zones.filter((z) => !drop.has(z));
      const z = add({ ...l.to }, l.oil.radius, l.oil.duration, l.oil.slow, { look: 'oil', burn: { sec: l.oil.burnSec, dps: l.oil.dps } });
      // CHAINER가 복사한 기름은 붙일 불이 없으니 떨어지자마자 탄다. 이미 타는 내 기름과 닿아도 바로 붙는다
      if (l.superSourceId || this.zones.some((o) => o !== z && o.lit && o.ownerId === z.ownerId && dist(o.pos, z.pos) <= o.radius + z.radius)) this.ignite(z);
    }
    if (l.drink) {
      const n = owner?.type === 'fighter' && owner.evolved && owner.fighterId === 'rally' ? EVOLUTION_ABILITY.rally.drinks : 1;
      const side = angleOf({ x: l.to.x - l.from.x, y: l.to.y - l.from.y }) + Math.PI / 2;
      const hp = Math.round(l.drink.hp * powerMult(owner?.type === 'fighter' ? owner.power : 1));
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * EVOLUTION_ABILITY.rally.gap;
        const want = this.clampToMap({ x: l.to.x + Math.cos(side) * off, y: l.to.y + Math.sin(side) * off });
        add(this.findLanding(l.from, want, l.drink.radius), l.drink.radius, l.drink.sec, 0, { look: 'drink', gives: { bonus: l.drink.damageBonus, hp } });
      }
    }
  }

  // ───────────── RALLY ─────────────

  /** 음료: 아직 안 마신 우리 팀 파이터가 처음 밟으면 마신다 */
  private serveDrink(z: Zone) {
    if (z.untilTick <= this.tick) return;
    const u = this.units.find((x): x is Fighter => x.type === 'fighter' && isHittable(x) && x.team === z.team && !x.drink && dist(x.pos, z.pos) <= z.radius + x.radius);
    if (!u) return;
    u.drink = { ...z.gives! };
    u.maxHp += u.drink.hp;
    u.hp += u.drink.hp;
    z.untilTick = this.tick;
    this.events.push({ type: 'drink', unitId: u.id, pos: { ...u.pos } });
  }

  /** 쓰러지거나 다시 시작할 때: 음료·졸음·벌침을 지운다 */
  private clearTreats(u: Unit) {
    if (u.type === 'fighter' && u.drink) {
      u.maxHp -= u.drink.hp;
      u.drink = undefined;
    }
    u.drowsy = undefined;
    u.sleep = undefined;
    u.noDrowsyUntil = undefined;
    u.stung = undefined;
    u.guilty = undefined;
    if (this.stings.length) this.stings = this.stings.filter((s) => s.targetId !== u.id);
  }

  // ───────────── DOZE ─────────────

  private addDrowsy(u: Unit, sourceId: EntityId) {
    const c = getFighter('doze').attack.drowsy!;
    if (this.over || !isHittable(u) || this.isSummon(u) || isUnstoppable(u) || this.tick < (u.noDrowsyUntil ?? 0)) return;
    const n = (u.drowsy && u.drowsy.untilTick > this.tick ? u.drowsy.n : 0) + 1;
    if (n < c.max) {
      u.drowsy = { n, untilTick: this.tick + secToTicks(c.fadeSec) };
      return;
    }
    const src = this.getUnit(sourceId);
    const untilTick = this.tick + secToTicks(c.sleepSec);
    u.drowsy = undefined;
    u.sleep = { untilTick, ...(src?.type === 'fighter' && src.evolved && src.fighterId === 'doze' ? { bonusBy: src.id } : {}) };
    u.noDrowsyUntil = untilTick + secToTicks(c.immuneSec);
    this.stunUnit(u, c.sleepSec);
    this.events.push({ type: 'sleep', unitId: u.id, untilTick });
  }

  /** 적 구름 위면 미끄러운 정도, 아니면 0 */
  private slipAt(f: Fighter): number {
    for (const z of this.zones) if (z.cloud && z.team !== f.team && z.untilTick > this.tick && dist(f.pos, z.pos) <= z.radius) return z.cloud.turn;
    return 0;
  }

  // ───────────── HIVE ─────────────

  private stings: { targetId: EntityId; sourceId: EntityId; damage: number; heal: number; left: number; every: number; nextTick: number }[] = [];

  /** 벌침은 다친 아군(자신 제외)에게도 닿는다. 체력이 가득한 아군은 지나간다 */
  private stingHeals(p: Projectile, u: Unit): boolean {
    return !!p.sting && u.type === 'fighter' && u.id !== p.ownerId && u.hp < u.maxHp;
  }

  private addSting(p: Projectile, s: NonNullable<Projectile['sting']>, u: Unit, sourceId: EntityId) {
    const ally = u.team === p.team;
    const left = this.isSummon(u) ? 1 : s.ticks;
    this.stings.push({ targetId: u.id, sourceId, damage: ally ? 0 : p.damage, heal: ally ? s.heal : 0, left, every: s.every, nextTick: this.tick });
    if (left > 1) u.stung = { untilTick: this.tick + s.every * (left - 1), heal: ally };
  }

  private stepStings() {
    for (const s of [...this.stings]) {
      if (this.tick < s.nextTick) continue;
      s.left--;
      s.nextTick = this.tick + s.every;
      const u = this.getUnit(s.targetId);
      if (!u?.alive) s.left = 0;
      else if (s.heal) this.heal(u as Fighter, s.heal, s.sourceId);
      else this.damage(u, s.damage, s.sourceId, false);
    }
    this.stings = this.stings.filter((s) => s.left > 0);
  }

  // ───────────── KETTLE ─────────────

  private addHeat(f: Fighter, amount: number) {
    const h = attackDefOf(f).attack.heat;
    if (h && f.hp > 0) f.heat = Math.min(100, (f.heat ?? 0) + (amount / (h.full * powerMult(f.power))) * 100);
  }

  private coolHeat(f: Fighter, def: FighterDef) {
    const h = def.attack.heat;
    if (h && this.tick - f.lastCombatTick >= secToTicks(h.coolDelaySec)) f.heat = Math.max(0, f.heat! - h.coolPerSec * TICK_DT);
  }

  /** 이 피해의 궁극기 충전량을 평타 충전량 대신 쓴다(찻잔) */
  private hitCharge: number | undefined;

  private castCups(f: Fighter, spec: ShotSpec, dir: number) {
    const c = spec.cups;
    if (!c) return;
    const old = this.units.filter((u): u is SimDummy => u.type === 'dummy' && u.behavior === 'cup' && u.ownerId === f.id && !u.alive);
    for (let i = 0; i < c.count; i++) {
      const a = dir + ((i - (c.count - 1) / 2) * Math.PI * 2) / c.count;
      const want = this.clampToMap({ x: f.pos.x + Math.cos(a) * 0.9, y: f.pos.y + Math.sin(a) * 0.9 });
      const pos = hasLineOfSight(this.grid, f.pos, want) ? this.findLanding(f.pos, want, c.radius) : { ...f.pos };
      const cup = this.makeSummon('cup', f, pos, c.radius, Math.round(c.hp * powerMult(f.power)), old[i]);
      cup.facing = a;
      cup.expireTick = this.tick + secToTicks(c.lifeSec);
      cup.superSourceId = spec.superSourceId;
    }
  }

  /** 찻잔: 가장 가까운 보이는 적에게 달려가 부딪히면 깨진다 */
  private stepCup(d: SimDummy) {
    const gone = (type: 'death' | 'cupBreak') => {
      d.alive = false;
      d.hp = 0;
      this.events.push({ type, unitId: d.id, pos: { ...d.pos } });
    };
    if (this.tick >= (d.expireTick ?? 0)) return gone('death');
    if (d.knock || (d.stunnedUntilTick ?? 0) > this.tick) return;
    const c = getFighter('kettle').super.cups!;
    let target: Unit | null = null;
    let best = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === d.team || !isVisibleTo(this, u, d.team)) continue;
      const dd = dist(d.pos, u.pos);
      if (dd < best) {
        best = dd;
        target = u;
      }
    }
    if (!target) return;
    const goal = this.headWaypoint(d, target.pos);
    const a = angleOf({ x: goal.x - d.pos.x, y: goal.y - d.pos.y });
    const step = Math.min(c.speed * TICK_DT, dist(d.pos, goal));
    d.facing = a;
    d.pos = moveCircle(this.grid, d.pos, d.radius, Math.cos(a) * step, Math.sin(a) * step);
    this.separateDrone(d);
    if (dist(d.pos, target.pos) > d.radius + target.radius + 0.1) return;
    this.hitCharge = c.charge;
    this.damageOrigin = d;
    this.damage(target, c.damage, d.ownerId ?? d.id, true, d.superSourceId);
    this.damageOrigin = null;
    this.hitCharge = undefined;
    gone('cupBreak');
  }

  /** 기절을 건다(진행 중인 행동은 끊긴다. 끌려가기는 예외) */
  private stunUnit(u: Unit, sec: number) {
    if (isUnstoppable(u)) return;
    const untilTick = this.tick + secToTicks(sec);
    u.stunnedUntilTick = Math.max(u.stunnedUntilTick ?? 0, untilTick);
    if (u.type === 'fighter') {
      this.breakAction(u);
      u.moving = false;
    }
    this.events.push({ type: 'stun', unitId: u.id, untilTick });
  }

  // ── E1·E2 ──

  /** 스킬 버튼(E): 벽에 붙어 있으면 E2 돌진, 아니면 E1 갈고리. 속박 중이면 아무 일 없음(이동기) */
  private useHookSkill(f: Fighter, def: FighterDef, aim: Aim) {
    const kit = def.hookKit;
    if (!kit || f.action || this.isRooted(f)) return;
    if ((f.hookAttachedUntilTick ?? 0) > this.tick) {
      this.startHookDash(f, def, aim);
      return;
    }
    if (this.tick < (f.hookReadyTick ?? 0)) return;
    // E1: 조이스틱 방향(없으면 바라보는 방향)으로 갈고리. 적은 그냥 통과하고 수풀·물도 막지 않는다. 벽이 사거리 안에 있어야 붙는다
    const dir = aim && len(aim) > MIN_AIM_LEN ? angleOf(aim) : f.facing;
    const from = { ...f.pos };
    const probe = probeHook(this.grid, from, dir, kit.hookRange, f.radius);
    const flightDist = dist(from, probe.point);
    const endTick = this.tick + Math.max(1, Math.ceil((flightDist / kit.hookSpeed) * TICK_RATE - 1e-9));
    f.facing = dir;
    f.action = { kind: 'hookFlight', dir, from, point: probe.point, hit: probe.hit, dest: probe.dest, endTick };
    this.events.push({ type: 'hookLaunch', unitId: f.id, from, to: { ...probe.point }, hit: probe.hit, speed: kit.hookSpeed, endTick });
  }

  /** 갈고리 비행 한 틱: 도착하면 붙었으면 끌려가기 시작, 헛스윙이면 E 종료(쿨다운 missCooldown) */
  private stepHookFlight(f: Fighter, act: Extract<FighterAction, { kind: 'hookFlight' }>, def: FighterDef) {
    const kit = def.hookKit!;
    f.facing = act.dir;
    f.moving = false;
    if (this.tick < act.endTick) return;
    if (!act.hit) {
      f.action = null;
      this.endHook(f, def, 'miss', kit.missCooldown);
      return;
    }
    f.hookAnchor = { ...act.point };
    this.events.push({ type: 'hookAttach', unitId: f.id, pos: { ...act.point } });
    const pull: Extract<FighterAction, { kind: 'pull' }> = { kind: 'pull', from: { ...f.pos }, to: { ...act.dest }, speed: kit.pullSpeed };
    f.action = pull;
    this.events.push({ type: 'hookPull', unitId: f.id, from: { ...f.pos }, to: { ...act.dest }, speed: kit.pullSpeed });
    // 이미 벽 바로 앞이면 이번 틱에 바로 붙는다
    if (dist(f.pos, act.dest) <= 1e-6) this.stepPull(f, pull, def);
  }

  /** 끌려가기 한 틱(외부 이동: 기절이어도, 넉백이 와도 계속 간다). 도착하면 벽에 붙는다(attachSec) */
  private stepPull(f: Fighter, act: Extract<FighterAction, { kind: 'pull' }>, def: FighterDef) {
    const kit = def.hookKit!;
    const dx = act.to.x - f.pos.x;
    const dy = act.to.y - f.pos.y;
    const l = Math.sqrt(dx * dx + dy * dy);
    const step = act.speed * TICK_DT;
    f.moving = l > 1e-6;
    if (l <= step + 1e-6) {
      f.pos = { ...act.to };
      f.moving = false;
      if (f.action === act) f.action = null;
      f.hookAttachedUntilTick = this.tick + secToTicks(kit.attachSec);
      if (f.hookAnchor) f.facing = angleOf({ x: f.hookAnchor.x - f.pos.x, y: f.hookAnchor.y - f.pos.y });
      return;
    }
    f.facing = Math.atan2(dy, dx);
    f.pos = { x: f.pos.x + (dx / l) * step, y: f.pos.y + (dy / l) * step };
  }

  /** E2 방향 ± aimConeDeg, aimSearchRange칸 이내에 보이는 적(파이터·연습장 더미, 소환물 제외)이 있는가 */
  private hasHookTarget(f: Fighter, dir: number, kit: NonNullable<FighterDef['hookKit']>): boolean {
    const cone = (kit.aimConeDeg * Math.PI) / 180 + 1e-9;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || this.isSummon(u) || !isVisibleTo(this, u, f.team)) continue;
      const d = dist(f.pos, u.pos);
      if (d > kit.aimSearchRange) continue;
      const ang = d > 1e-6 ? Math.abs(angleDiff(angleOf({ x: u.pos.x - f.pos.x, y: u.pos.y - f.pos.y }), dir)) : 0;
      if (ang <= cone) return true;
    }
    return false;
  }

  /** E2: 벽에서 떨어져 재입력 시점의 방향으로 벽을 뚫고 돌진한다. 이 순간 강화 평타(5초·2회)가 켜진다 */
  private startHookDash(f: Fighter, def: FighterDef, aim: Aim) {
    const kit = def.hookKit!;
    let dir: number;
    if (aim && len(aim) > MIN_AIM_LEN) dir = angleOf(aim);
    else {
      const t = autoAimTarget(this, f, kit.aimSearchRange);
      // 조준이 없으면 가장 가까운 보이는 적 쪽, 없으면 벽에서 떨어지는 쪽(붙을 때 벽을 보고 있었다)
      dir = t ? angleOf({ x: t.pos.x - f.pos.x, y: t.pos.y - f.pos.y }) : f.facing + Math.PI;
    }
    const locked = this.hasHookTarget(f, dir, kit);
    const range = locked ? kit.dashRangeLocked : kit.dashRange;
    const from = { ...f.pos };
    f.hookAttachedUntilTick = undefined;
    f.hookAnchor = undefined;
    f.facing = dir;
    f.empowerUntilTick = this.tick + secToTicks(kit.strike.windowSec);
    f.empowerLeft = kit.strike.uses;
    f.action = { kind: 'hookDash', dir, remaining: range, speed: kit.dashSpeed, hitIds: [], from, locked };
    this.events.push({ type: 'velikaDash', unitId: f.id, from, to: { x: from.x + Math.cos(dir) * range, y: from.y + Math.sin(dir) * range }, locked });
  }

  /**
   * E2 돌진 한 틱: 벽·부서지는 벽을 무시하고 직선으로 나아간다(맵 밖은 못 나감). 닿은 적마다 한 번 피해 + 기절.
   * 끝났을 때 몸이 벽 안이면 가장 가까운 빈 곳으로 보정한다. E 쿨다운은 돌진이 끝난 순간부터 센다
   */
  private stepHookDash(f: Fighter, act: Extract<FighterAction, { kind: 'hookDash' }>, def: FighterDef) {
    const kit = def.hookKit!;
    f.facing = act.dir;
    const stepLen = Math.min(act.speed * TICK_DT, act.remaining);
    const from = { ...f.pos };
    const to = this.clampToMap({ x: from.x + Math.cos(act.dir) * stepLen, y: from.y + Math.sin(act.dir) * stepLen });
    f.pos = to;
    f.moving = dist(from, to) > 1e-4;
    act.remaining -= stepLen;
    const stunSec = f.evolved ? EVOLUTION_ABILITY.velika.e2StunSec : kit.stunSec;
    // 처음 몸이 닿은 적 1명 앞에서 즉시 멈춘다(벽 관통은 그대로). 이번 틱 구간에서 가장 먼저 닿는 적(같으면 units 순서)
    let first: Unit | null = null;
    let firstT = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      const t = segmentCircleT(from, to, u.pos, f.radius + u.radius);
      if (t >= 0 && t < firstT - 1e-12) {
        first = u;
        firstT = t;
      }
    }
    if (first) {
      f.pos = lerpVec(from, to, firstT);
      f.moving = false;
      act.remaining = 0;
      this.markCombat(f);
      this.damage(first, kit.dashDamage, f.id, false);
      if (!this.over && first.alive) this.stunUnit(first, stunSec);
    }
    if (act.remaining <= 1e-6) {
      if (f.action === act) f.action = null;
      f.moving = false;
      f.pos = resolveCircle(this.grid, f.pos, f.radius);
      f.hookReadyTick = this.tick + secToTicks(kit.skillCooldown);
    }
  }

  // ── 강화 평타(Q) ──

  /** 이번 평타가 강화 평타인가: 0 = 일반, 1 = Q1, 2 = Q2(치명타). R 직후 Q2가 우선이고 Q 횟수는 따로 센다 */
  private strikeStage(f: Fighter): 0 | 1 | 2 {
    const kit = getFighter(f.fighterId).hookKit;
    if (!kit) return 0;
    if (f.cageQ2) return 2;
    if ((f.empowerLeft ?? 0) > 0 && this.tick < (f.empowerUntilTick ?? 0)) return f.empowerLeft === kit.strike.uses ? 1 : 2;
    return 0;
  }

  /**
   * 강화 평타: 탄창을 쓰지 않는 빠른 근접 베기(사거리 2.5, 각도 70°, 후딜 recoverSec). 부채꼴 안의 적 전부.
   * Q1 = q1Damage. Q2 = Q1 × q2Mult + 대상 최대 체력 × q2MaxHpRatio(비례분은 레벨 배율 없음, 진화 공격자 ×1.1)이고 치명타 표시(hit.crit).
   * 궁극기 충전은 Q1 q1Charge / Q2 q2Charge(적중당)
   */
  private startStrike(f: Fighter, def: FighterDef, _aim: Aim, stage: 1 | 2) {
    const st = def.hookKit!.strike;
    // 단일 대상 발차기: 몸 가장자리 간격이 kickRange 이하인 가장 가까운 적 1명. 없으면 불발(횟수·Q2 유지)
    const u = this.kickTarget(f, st.kickRange);
    if (!u) return;
    if (f.cageQ2) f.cageQ2 = undefined;
    else {
      f.empowerLeft = (f.empowerLeft ?? 1) - 1;
      if (f.empowerLeft <= 0) {
        f.empowerLeft = undefined;
        f.empowerUntilTick = undefined;
      }
    }
    const dir = angleOf({ x: u.pos.x - f.pos.x, y: u.pos.y - f.pos.y });
    f.facing = dir;
    f.nextAttackTick = this.tick + Math.max(1, secToTicks(st.recoverSec));
    this.markCombat(f);
    this.events.push({ type: 'attack', unitId: f.id, isSuper: false, dir });
    this.events.push({ type: 'velikaKick', unitId: f.id, targetId: u.id, dir, strike: stage });
    this.suppressCharge = true;
    let dealt: number;
    if (stage === 1) dealt = this.damage(u, st.q1Damage, f.id, false);
    else {
      const fixed = Math.round(Math.round(st.q1Damage * st.q2Mult) * powerMult(f.power));
      this.nextHitCrit = true;
      dealt = this.damage(u, fixed + Math.round(u.maxHp * st.q2MaxHpRatio), f.id, false, undefined, false);
      this.nextHitCrit = false;
    }
    this.suppressCharge = false;
    if (dealt > 0 && !this.isSummon(u)) this.addSuperCharge(f, stage === 1 ? st.q1Charge : st.q2Charge);
  }

  /** 발차기 대상: 맞힐 수 있는 가장 가까운 적(소환물·연습장 더미 포함, 기존 근접과 같은 규칙). 몸 가장자리 사이 간격 ≤ range, 시야가 트여야 한다 */
  private kickTarget(f: Fighter, range: number): Unit | null {
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      const d = dist(f.pos, u.pos);
      const gap = d - f.radius - u.radius;
      if (gap > range + 1e-9 || d >= bestD - 1e-9) continue;
      if (!hasLineOfSight(this.grid, f.pos, u.pos)) continue;
      best = u;
      bestD = d;
    }
    return best;
  }

  // ── R: 8각형 구속 영역 ──

  /**
   * 락온 대상: 궁극기 조준점(시전자에서 aim 방향 × range × 길이 비율) 둘레 lockRadius칸 안의 가장 가까운 적.
   * 사거리(중심 거리 − 몸 반지름 ≤ range) 안, 맞힐 수 있고 시전자 팀에게 보이며 소환물이 아닌 적만. 같은 거리면 units 순서.
   * 조준이 없으면(자동 조준) 사거리 안의 가장 가까운 보이는 적. 없으면 null(궁극기 취소)
   */
  private planCage(f: Fighter, spec: ShotSpec, aim: Aim): Unit | null {
    const c = spec.cage;
    if (!c) return null;
    let point: Vec2 | null = null;
    if (aim && len(aim) > MIN_AIM_LEN) {
      const reach = spec.range * Math.min(1, len(aim));
      const a = angleOf(aim);
      point = { x: f.pos.x + Math.cos(a) * reach, y: f.pos.y + Math.sin(a) * reach };
    }
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || this.isSummon(u) || !isVisibleTo(this, u, f.team)) continue;
      if (dist(f.pos, u.pos) - u.radius > spec.range) continue;
      const d = point ? dist(point, u.pos) : dist(f.pos, u.pos);
      if (point && d > c.lockRadius) continue;
      if (d < bestD - 1e-9) {
        best = u;
        bestD = d;
      }
    }
    return best;
  }

  /** 락온한 적에게 도약 시작(leapSec). 도약 중에는 대상 지정 불가(공중 상태, isAirborne). 도착하면 영역(placeCage) */
  private startCageLeap(f: Fighter, spec: ShotSpec, target: Unit) {
    const c = spec.cage!;
    const from = { ...f.pos };
    const dx = target.pos.x - from.x;
    const dy = target.pos.y - from.y;
    const l = Math.sqrt(dx * dx + dy * dy);
    const gap = f.radius + target.radius + 0.1;
    // 대상 바로 앞(시전자 쪽)에 내려앉는다. 이미 붙어 있으면 제자리
    const raw = l > gap ? { x: target.pos.x - (dx / l) * gap, y: target.pos.y - (dy / l) * gap } : { ...from };
    const to = this.findLanding(from, raw, f.radius);
    const ticks = Math.max(1, secToTicks(c.leapSec));
    f.action = { kind: 'cageLeap', from, to, startTick: this.tick, endTick: this.tick + ticks, targetId: target.id, ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}) };
    f.moving = false;
    this.events.push({ type: 'cageLeap', unitId: f.id, targetId: target.id, from, to: { ...to }, startTick: this.tick, endTick: this.tick + ticks });
  }

  /** 도약 한 틱: from → to 직선. 도착한 틱에 대상이 살아 있으면 영역을 세운다(대상이 이미 죽었으면 영역 없음) */
  private stepCageLeap(f: Fighter, act: Extract<FighterAction, { kind: 'cageLeap' }>) {
    const span = Math.max(1, act.endTick - act.startTick);
    const k = Math.max(0, Math.min(1, (this.tick - act.startTick) / span));
    f.pos = lerpVec(act.from, act.to, k);
    if (dist(act.from, act.to) > 1e-9) f.facing = Math.atan2(act.to.y - act.from.y, act.to.x - act.from.x);
    f.moving = false;
    if (this.tick < act.endTick) return;
    f.pos = { ...act.to };
    if (f.action === act) f.action = null;
    const target = this.getUnit(act.targetId);
    if (target && target.alive) this.placeCage(f, target, act.superSourceId);
  }

  /** 영역 설치: 대상 위치가 중심. 같은 시전자의 이전 영역은 사라진다. VELIKA 본인이면 다음 평타 1회가 Q2 */
  private placeCage(f: Fighter, target: Unit, superSourceId?: FighterId) {
    const c = getFighter(superSourceId ?? f.fighterId).super.cage;
    if (!c) return;
    this.removeCages((x) => x.ownerId === f.id, 'replaced');
    const id = this.nextId++;
    const untilTick = this.tick + Math.max(1, secToTicks(c.durationSec));
    this.cages.push({
      id,
      type: 'cage',
      ownerId: f.id,
      team: f.team,
      targetId: target.id,
      pos: { ...target.pos },
      apothem: c.innerRadius,
      sides: c.sides,
      startTick: this.tick,
      untilTick,
      ...(superSourceId ? { superSourceId } : {}),
    });
    this.events.push({ type: 'cagePlaced', unitId: f.id, cageId: id, targetId: target.id, pos: { ...target.pos }, apothem: c.innerRadius, sides: c.sides, untilTick });
    if (!superSourceId && getFighter(f.fighterId).hookKit) f.cageQ2 = true;
  }

  /** 조건에 맞는 영역을 없애고 cageEnd 사건을 낸다. 시전자의 R 직후 Q2는 같이 사라진다(바로 새 영역이 서는 replaced는 새 영역이 다시 켠다) */
  private removeCages(pred: (c: Cage) => boolean, reason: 'time' | 'ownerLeft' | 'targetDead' | 'ownerDead' | 'replaced') {
    if (!this.cages.length) return;
    const keep: Cage[] = [];
    for (const c of this.cages) {
      if (!pred(c)) {
        keep.push(c);
        continue;
      }
      this.events.push({ type: 'cageEnd', cageId: c.id, unitId: c.ownerId, targetId: c.targetId, reason });
      const owner = this.getUnit(c.ownerId);
      if (owner?.type === 'fighter') owner.cageQ2 = undefined;
    }
    this.cages = keep;
  }

  /** 죽은 유닛이 대상이거나 시전자인 영역을 바로 없앤다 */
  private dropCages(u: Unit) {
    if (!this.cages.length) return;
    this.removeCages((c) => c.targetId === u.id, 'targetDead');
    this.removeCages((c) => c.ownerId === u.id, 'ownerDead');
  }

  /** 점(p)이 영역 안인가(margin = 안으로 줄이는 거리, 몸 반지름) */
  private insideCage(c: Cage, p: Vec2, margin: number): boolean {
    const lim = c.apothem - margin + 1e-9;
    for (let k = 0; k < c.sides; k++) {
      const a = (k * Math.PI * 2) / c.sides;
      if ((p.x - c.pos.x) * Math.cos(a) + (p.y - c.pos.y) * Math.sin(a) > lim) return false;
    }
    return true;
  }

  /** 영역 한 틱(유닛 이동 뒤): 지속시간 종료, 대상 사망, 시전자 사망·이탈이면 해제 */
  private stepCages() {
    if (!this.cages.length) return;
    const ended = new Map<EntityId, 'time' | 'ownerLeft' | 'targetDead' | 'ownerDead'>();
    for (const c of this.cages) {
      const owner = this.getUnit(c.ownerId);
      const target = this.getUnit(c.targetId);
      if (!target || !target.alive) ended.set(c.id, 'targetDead');
      else if (!owner || !owner.alive) ended.set(c.id, 'ownerDead');
      else if (this.tick >= c.untilTick) ended.set(c.id, 'time');
      else if (!this.insideCage(c, owner.pos, 0)) ended.set(c.id, 'ownerLeft');
    }
    for (const [id, reason] of ended) this.removeCages((c) => c.id === id, reason);
  }

  /** 영역 대상의 몸을 영역 안으로 막는다(이동·넉백·돌진·점프 어떤 이동이든 끝난 위치를 안쪽으로 되민다. 결정적, 면을 따라 미끄러진다) */
  private clampCages() {
    for (const c of this.cages) {
      const u = this.getUnit(c.targetId);
      if (!u || !u.alive) continue;
      const lim = c.apothem - u.radius;
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (let k = 0; k < c.sides; k++) {
          const a = (k * Math.PI * 2) / c.sides;
          const nx = Math.cos(a);
          const ny = Math.sin(a);
          const d = (u.pos.x - c.pos.x) * nx + (u.pos.y - c.pos.y) * ny;
          if (d > lim + 1e-9) {
            u.pos = { x: u.pos.x - nx * (d - lim), y: u.pos.y - ny * (d - lim) };
            moved = true;
          }
        }
        if (!moved) break;
      }
    }
  }

  /** 진화 VELIKA: 자신의 R 영역에 갇힌 대상은 영역이 끝날 때까지 VELIKA의 모든 피해를 rTargetBonus만큼 더 받는다(복사 영역 제외) */
  private cageBonusMult(src: Unit | undefined, u: Unit): number {
    if (!this.cages.length || src?.type !== 'fighter' || !src.evolved || src.fighterId !== 'velika') return 1;
    for (const c of this.cages) if (c.ownerId === src.id && c.targetId === u.id && !c.superSourceId) return 1 + EVOLUTION_ABILITY.velika.rTargetBonus;
    return 1;
  }

  /** 공격했다: 회복 대기 다시 시작, 수풀 노출 */
  private markCombat(f: Fighter) {
    f.lastCombatTick = this.tick;
    f.revealedUntil = this.tick + REVEAL_TICKS;
    if (f.stealthUntilTick !== undefined && f.stealthUntilTick > this.tick) this.endStealth(f);
  }

  private fireSpread(f: Fighter, spec: ShotSpec, dir: number) {
    const group = this.nextGroup++;
    const spread = (spec.spreadDeg * Math.PI) / 180;
    for (let i = 0; i < spec.count; i++) {
      const k = spec.count > 1 ? i / (spec.count - 1) - 0.5 : 0;
      const mul = spec.speedJitter > 0 ? 1 + spec.speedJitter * (this.rng.next() * 2 - 1) : 1;
      this.spawnShot(f, spec, dir + k * spread, 0, mul, group);
    }
  }

  private fireRadial(f: Fighter, spec: ShotSpec, dir: number) {
    const group = this.nextGroup++;
    for (let i = 0; i < spec.count; i++) this.spawnShot(f, spec, dir + (i * Math.PI * 2) / spec.count, 0, 1, group);
  }

  /** 연사: 이번 틱까지 나가야 할 탄을 쏜다. 다 쏘면 행동 끝 */
  /** 0..n-1을 시드 난수로 섞는다 */
  private shuffled(n: number): number[] {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }

  private continueBurst(f: Fighter, act: BurstAction) {
    const spec = this.specOf(f, act.isSuper ? getFighter(f.fighterId) : attackDefOf(f), act.isSuper, act.superSourceId);
    const interval = Math.max(0, spec.burstInterval) * TICK_RATE;
    f.facing = act.dir;
    while (act.remaining > 0 && this.tick + 1e-6 >= act.nextTick) {
      const index = spec.count - act.remaining;
      // 한 발짜리 연사(저격 등)는 옆으로 띄우지 않는다
      const side = spec.lateralOffset && spec.count > 1 ? (index % 2 === 0 ? 1 : -1) * spec.lateralOffset : 0;
      if (spec.kind === 'melee') this.doMelee(f, spec, act.dir);
      else if (spec.volleySize && spec.volleySize > 1) {
        // CASK: 연사 한 번마다 volleySize발이 spreadDeg 부채꼴로 동시에 나간다(방향은 시작 순간에 고정)
        const group = this.nextGroup++;
        const spread = (spec.spreadDeg * Math.PI) / 180;
        for (let i = 0; i < spec.volleySize; i++) this.spawnShot(f, spec, act.dir + (i / (spec.volleySize - 1) - 0.5) * spread, 0, 1, group);
      } else if (spec.burstFan && spec.count > 1) {
        // 부채꼴 순차 발사(SNARE): 발 순서대로 -spread/2 ... +spread/2. 기준 방향 act.dir은 발사 시작 순간에 고정돼 있다
        const k = index / (spec.count - 1) - 0.5;
        this.spawnShot(f, spec, act.dir + k * ((spec.spreadDeg * Math.PI) / 180), side);
      } else if (act.order && spec.count > 1) {
        // VOLTA: 부채꼴 안의 고른 자리들을 섞인 순서로 채운다
        const k = act.order[index]! / (spec.count - 1) - 0.5;
        this.spawnShot(f, spec, act.dir + k * ((spec.spreadDeg * Math.PI) / 180), side);
      } else if (spec.spreadJitterDeg) {
        // ARCADE: 발사 순간마다 조준 방향에 ±spreadJitterDeg 시드 난수 퍼짐 + 탄마다 다른 roll.
        // 발사 시각(act.nextTick)이 틱 사이면 그만큼 앞서 간 자리에서 시작해 탄 사이 간격이 틱 단위로 흔들리지 않는다
        const jitter = (this.rng.next() * 2 - 1) * ((spec.spreadJitterDeg * Math.PI) / 180);
        const roll = (this.rng.next() * 2 - 1) * ARCADE_ROLL_MAX;
        const lead = Math.max(0, this.tick - act.nextTick) * TICK_DT * spec.projectileSpeed;
        this.spawnShot(f, spec, act.dir + jitter, side, 1, undefined, { roll, lead });
      } else this.spawnShot(f, spec, act.dir, side);
      act.remaining--;
      act.nextTick += interval;
      this.markCombat(f);
    }
    if (act.remaining <= 0 && f.action === act) f.action = null;
  }

  /**
   * 직선 투사체 하나. 몸 중심에서 출발한다(벽에 붙어 있어도 벽 안에서 시작하지 않게).
   * lateral: 진행 방향 기준 옆으로 띄우는 거리(+ = 진행 방향의 오른쪽, 화면 기준).
   */
  /** 쏜 지 얼마 안 된 탄(SHORT_SHOT_TICKS 안에 끝나면 projectileEnd에 실어 보낸다) */
  private readonly born = new Map<EntityId, { shot: Projectile; tick: number }>();

  private attachShortShots() {
    for (const e of this.events) {
      if (e.type !== 'projectileEnd' || e.reason === 'range') continue;
      const b = this.born.get(e.id);
      if (b) e.shot = b.shot;
    }
    for (const [id, b] of this.born) if (this.tick - b.tick >= SHORT_SHOT_TICKS) this.born.delete(id);
  }

  private spawnShot(owner: Unit, spec: ShotSpec, dir: number, lateral: number, speedMul = 1, groupId?: number, extra?: { roll: number; lead: number }) {
    const baseRadius = spec.projectileRadius ?? (spec.isSuper ? SUPER_PROJECTILE_RADIUS : PROJECTILE_RADIUS);
    const heavy = this.heavyNext && !spec.isSuper;
    const radius = heavy ? baseRadius * EVOLUTION_ABILITY.orbit.hitRadiusMult : baseRadius;
    const maxLat = Math.max(0, owner.radius - radius);
    const lat = Math.sign(lateral) * Math.min(Math.abs(lateral), maxLat);
    const c = Math.cos(dir);
    const s = Math.sin(dir);
    let start = { x: owner.pos.x - s * lat, y: owner.pos.y + c * lat };
    if (extra && extra.lead > 1e-9) {
      const ahead = { x: start.x + c * extra.lead, y: start.y + s * extra.lead };
      // 벽 앞에 붙어 쏠 때는 앞서 간 자리가 벽 안일 수 있다: 그때는 몸 중심에서 그대로 시작
      if (!circleBlocked(this.grid, ahead.x, ahead.y, Math.min(PROJECTILE_RADIUS, baseRadius))) start = ahead;
    }
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: owner.id,
      team: owner.team,
      pos: start,
      ...(extra ? { roll: extra.roll } : {}),
      ...(spec.projectileLength ? { length: spec.projectileLength } : {}),
      vel: fromAngle(dir, spec.projectileSpeed * speedMul),
      radius,
      ...(radius > PROJECTILE_RADIUS + 1e-6 && !spec.isSuper ? { wallRadius: Math.min(PROJECTILE_RADIUS, baseRadius) } : {}),
      ...(heavy ? { heavyRocket: true } : {}),
      damage: spec.damage,
      remaining: spec.range,
      isSuper: spec.isSuper,
      ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
      breaksWalls: spec.breaksWalls,
      knockback: spec.knockback,
      ...(spec.damageFar !== undefined ? { damageFar: spec.damageFar, range: spec.range } : {}),
      pierce: spec.pierce,
      ...(spec.puddle ? { puddle: spec.puddle } : {}),
      ...(spec.chain ? { chain: { jumps: spec.chain.jumps, range: spec.range, speed: spec.projectileSpeed * (spec.chain.speedMul ?? 1), ...(spec.chain.reach ? { reach: spec.chain.reach, damage: spec.chain.damage, charge: spec.chain.charge } : {}) }, chainHit: [] } : {}),
      ...(spec.verdict ? { verdict: spec.verdict } : {}),
      ...(spec.reel ? { reel: spec.reel, range: spec.range } : {}),
      ...(spec.throughWalls ? { ghost: true as const } : {}),
      ...(spec.bounces > 0 ? { bounces: spec.bounces } : {}),
      ...(spec.bounceRange ? { bounceRange: spec.bounceRange } : {}),
      ...(spec.bounceRangeMax !== undefined ? { bounceRangeMax: spec.bounceRangeMax, bounceBonus: 0 } : {}),
      ...(groupId !== undefined ? { groupId } : {}),
      ...(spec.charged ? { charged: true } : {}),
      ...(spec.retried ? { retried: true } : {}),
      ...(spec.wobble ? { wobble: { base: dir, amp: (spec.wobble.amp * Math.PI) / 180, freq: spec.wobble.freq, age: 0 } } : {}),
      ...(spec.slow ? { slow: spec.slow } : {}),
      ...(spec.hop ? { hop: spec.hop } : {}),
      ...(spec.drowsy ? { drowsy: true as const } : {}),
      ...(spec.sting ? { sting: { ticks: spec.sting.ticks, every: Math.max(1, secToTicks(spec.sting.sec / Math.max(1, spec.sting.ticks - 1))), heal: spec.sting.heal, extra: owner.type === 'fighter' && owner.evolved && owner.fighterId === 'hive' ? EVOLUTION_ABILITY.hive.extraTargets : 0 } } : {}),
      ...(spec.curHpRatio ? { curHpRatio: spec.curHpRatio } : {}),
      ...(spec.lostHpRatio ? { lostHpRatio: spec.lostHpRatio } : {}),
      hitIds: [],
    });
    const born = this.projectiles[this.projectiles.length - 1]!;
    this.born.set(born.id, { shot: { ...born, pos: { ...born.pos }, hitIds: [] }, tick: this.tick });
    if (spec.bundle) this.bundlers.set(this.projectiles[this.projectiles.length - 1]!.id, spec.bundle);
    if (spec.split && spec.split.count > 0) this.splitters.set(this.projectiles[this.projectiles.length - 1]!.id, spec.split);
    if (heavy) this.events.push({ type: 'heavyRocket', unitId: owner.id, projectileId: this.projectiles[this.projectiles.length - 1]!.id });
  }

  /** 근접: 전방 부채꼴 안, 시야가 트인 적에게 즉시 피해 */
  private doMelee(f: Fighter, spec: ShotSpec, dir: number) {
    this.events.push({ type: 'melee', unitId: f.id, isSuper: spec.isSuper, dir, range: spec.range, spreadDeg: spec.spreadDeg });
    const half = (spec.spreadDeg * Math.PI) / 360;
    const outer = spec.outer;
    let outerDealt = 0;
    if (spec.breaksWalls) {
      const c = { x: f.pos.x + Math.cos(dir) * spec.range * 0.5, y: f.pos.y + Math.sin(dir) * spec.range * 0.5 };
      this.broken.push(...breakWallsInCircle(this.grid, c, spec.range * 0.5));
    }
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      const d = dist(f.pos, u.pos);
      if (d - u.radius > spec.range) continue;
      const tol = d > u.radius ? Math.asin(u.radius / d) : Math.PI;
      if (Math.abs(angleDiff(angleOf({ x: u.pos.x - f.pos.x, y: u.pos.y - f.pos.y }), dir)) > half + tol) continue;
      if (!hasLineOfSight(this.grid, f.pos, u.pos)) continue;
      // 외곽 판정(VELIKA): 대상 중심이 outer.from칸 이상 멀면 외곽 피해·둔화 + 입힌 실제 피해의 일부 회복, 아니면 안쪽 피해(회복·둔화 없음)
      const outerHit = !!outer && d >= outer.from;
      const dealt = this.damage(u, outerHit ? outer!.damage : spec.damage, f.id, spec.isSuper, spec.superSourceId);
      if (outerHit) {
        outerDealt += dealt;
        if (outer!.slow && u.alive) this.applySlow(u, outer!.slow.sec, outer!.slow.amount);
      }
      if (u.alive && spec.knockback > 0) this.applyKnockback(u, u.pos.x - f.pos.x, u.pos.y - f.pos.y, spec.knockback, dir);
    }
    if (outer && outerDealt > 0) this.heal(f, Math.round(outerDealt * outer.lifesteal));
    // 진화 TUNER: 평타 부채꼴이 팀원(자신 제외, 시야가 트인)에게 닿으면 고정 수치 회복(레벨·진화 배율 없음)
    if (f.evolved && f.fighterId === 'tuner' && !spec.isSuper) {
      for (const u of this.units) {
        if (u.type !== 'fighter' || !u.alive || u.team !== f.team || u.id === f.id) continue;
        const d = dist(f.pos, u.pos);
        if (d - u.radius > spec.range) continue;
        const tol = d > u.radius ? Math.asin(u.radius / d) : Math.PI;
        if (Math.abs(angleDiff(angleOf({ x: u.pos.x - f.pos.x, y: u.pos.y - f.pos.y }), dir)) > half + tol) continue;
        if (!hasLineOfSight(this.grid, f.pos, u.pos)) continue;
        this.heal(u, EVOLUTION_ABILITY.tuner.attackHeal, f.id);
      }
    }
  }

  /** 포물선: 조준 비율만큼 떨어진 지점에 비행 시간 뒤 범위 피해 */
  /**
   * 포물선: 조준 비율만큼(최소 LOB_MIN_DIST) 떨어진 지점에 count개를 조준과 수직으로 LOB_SPACING 간격으로 나란히.
   * 비행 시간은 데이터 탄속(없으면 LOB_FLIGHT_TICKS). 궁극기 넉백은 폭발 중심에서 밀어낸다.
   */
  /**
   * Chainer Q: 조준한 바닥 지점(사거리 안, 최소 CHAIN_SLAM_MIN_DIST)을 사슬로 내리친다.
   * 날아가는 탄이 아니라 지점 판정: delayTicks 뒤 반지름 안의 모든 적이 같은 틱에 피해를 받는다(stepLobs).
   */
  private fireChainSlam(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const slam = spec.chainSlam;
    if (!slam) return;
    const d = Math.max(CHAIN_SLAM_MIN_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const to = this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
    this.lobs.push({
      id: this.nextId++,
      type: 'lob',
      ownerId: f.id,
      team: f.team,
      from: { ...f.pos },
      to,
      startTick: this.tick,
      endTick: this.tick + slam.delayTicks,
      damage: spec.damage,
      aoeRadius: slam.radius,
      isSuper: false,
      breaksWalls: false,
      slam: true,
      chainDamage: slam.chainDamage,
    });
  }

  private fireLob(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const d = Math.max(LOB_MIN_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const cx = f.pos.x + Math.cos(dir) * d;
    const cy = f.pos.y + Math.sin(dir) * d;
    const px = -Math.sin(dir);
    const py = Math.cos(dir);
    for (let i = 0; i < spec.count; i++) {
      const off = (i - (spec.count - 1) / 2) * LOB_SPACING;
      const to = this.clampToMap({ x: cx + px * off, y: cy + py * off });
      const flight = spec.speedGiven ? Math.max(1, Math.round((dist(f.pos, to) / spec.projectileSpeed) * TICK_RATE)) : LOB_FLIGHT_TICKS;
      const id = this.nextId++;
      const fuseTicks = Math.round(spec.lobFuse * TICK_RATE);
      this.lobs.push({
        id,
        type: 'lob',
        ownerId: f.id,
        team: f.team,
        from: { ...f.pos },
        to,
        startTick: this.tick,
        endTick: this.tick + flight + fuseTicks,
        ...(fuseTicks > 0 ? { landTick: this.tick + flight } : {}),
        damage: spec.damage,
        aoeRadius: spec.aoeRadius,
        isSuper: spec.isSuper,
        ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
        breaksWalls: spec.breaksWalls,
        ...(spec.puddle ? { puddle: spec.puddle } : {}),
        ...(spec.stick ? { stick: spec.stick } : {}),
        ...(spec.splits ? { splits: spec.splits } : {}),
        ...(spec.oil ? { oil: spec.oil } : {}),
        ...(spec.honey ? { honey: spec.honey } : {}),
        ...(spec.drink ? { drink: spec.drink } : {}),
      });
      if (spec.knockback > 0) this.lobKnock.set(id, spec.knockback);
    }
  }


  /**
   * 돌진 한 틱: 앞쪽의 부서지는 벽을 부수고 직선으로 나아간다.
   * 단단한 벽·물·맵 끝에 막히면 막히기 직전에서 멈추고 돌진을 끝낸다.
   * 지나간 경로에 닿은 적은 한 번씩 피해 + 넉백.
   */
  private stepDash(f: Fighter, act: DashAction) {
    const isSuper = act.isSuper ?? true;
    const spec = shotSpec(isSuper ? getFighter(f.fighterId) : attackDefOf(f), isSuper, act.superSourceId);
    f.facing = act.dir;
    this.markCombat(f);
    const stepLen = Math.min(act.speed * TICK_DT, act.remaining);
    const dx = Math.cos(act.dir);
    const dy = Math.sin(act.dir);
    const from = { ...f.pos };
    const target = { x: from.x + dx * stepLen, y: from.y + dy * stepLen };
    if (spec.breaksWalls) this.broken.push(...breakWallsInCircle(this.grid, target, f.radius + DASH_BREAK_MARGIN));

    let to = target;
    let blocked = false;
    // 물 통과(BOULDER): 벽·맵 끝만 막는다
    const isBlocked = (x: number, y: number) => (spec.waterWalk ? wallBlocked(this.grid, x, y, f.radius) : circleBlocked(this.grid, x, y, f.radius));
    if (isBlocked(target.x, target.y)) {
      blocked = true;
      to = from;
      const n = Math.max(1, Math.ceil(stepLen / 0.02));
      for (let i = 1; i <= n; i++) {
        const p = { x: from.x + (dx * stepLen * i) / n, y: from.y + (dy * stepLen * i) / n };
        if (isBlocked(p.x, p.y)) break;
        to = p;
      }
    }
    f.pos = to;
    f.moving = dist(from, to) > 1e-4;
    act.remaining -= stepLen;
    if (spec.trail) this.layTrail(f, act, spec, from);
    if (act.glide) {
      if (blocked || act.remaining <= 1e-6) f.action = null;
      return;
    }

    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || act.hitIds.includes(u.id)) continue;
      if (!segmentCircle(from, to, u.pos, f.radius + u.radius)) continue;
      act.hitIds.push(u.id);
      if (spec.maxHpRatio) this.stitch(f, act, u, spec);
      else this.damage(u, spec.damage, f.id, isSuper, spec.superSourceId);
      if (u.alive && spec.knockback > 0) this.applyKnockback(u, u.pos.x - to.x, u.pos.y - to.y, spec.knockback, act.dir);
    }

    // CASK 굴러가기: 벽에 막히면 벽면에 반사되어 남은 거리만큼 계속 굴러간다
    if (blocked && spec.rollBounce && act.remaining > 1e-6) {
      const nv = reflectOffWalls(this.grid, f.pos, { x: dx * act.speed, y: dy * act.speed }, f.radius);
      act.dir = angleOf(nv);
      f.facing = act.dir;
      act.hitIds = []; // 튕긴 뒤에는 같은 적도 다시 맞는다
      this.events.push({ type: 'rollBounce', unitId: f.id, pos: { ...f.pos }, dir: act.dir });
      return;
    }
    // BOBBIN 왕복 박음질: 끝까지 갔거나 벽에 닿으면 출발한 자리로 돌아온다
    if ((blocked || act.remaining <= 1e-6) && act.home && !act.back && f.action === act && dist(f.pos, act.home) > 1e-3) {
      act.dir = angleOf({ x: act.home.x - f.pos.x, y: act.home.y - f.pos.y });
      act.remaining = dist(f.pos, act.home);
      act.back = true;
      act.hitIds = [];
      f.facing = act.dir;
      return;
    }
    if (blocked || act.remaining <= 1e-6) {
      if (f.action === act) f.action = null;
      if (spec.rollReduce && (f.damageReduceUntilTick ?? 0) > this.tick) f.damageReduceUntilTick = this.tick; // 굴러가기가 끝나면 피해 감소도 끝
      if (spec.waterWalk && circleBlocked(this.grid, f.pos.x, f.pos.y, f.radius)) this.dashLandOnGround(f);
    }
  }

  /** SKID: 돌진하는 동안 지나온 길을 따라 불꽃 자국 하나를 늘여 간다 */
  private layTrail(f: Fighter, act: DashAction, spec: ShotSpec, from: Vec2) {
    const tr = spec.trail!;
    const untilTick = this.tick + secToTicks(tr.duration);
    let z = this.zones.find((x) => x.id === act.trailId);
    if (!z) {
      z = { id: this.nextId++, type: 'zone', ownerId: f.id, team: f.team, pos: { ...from }, radius: tr.radius, untilTick, slow: 0, dps: tr.dps, isSuper: true, look: 'trail', lit: true, bornTick: this.tick, ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}) };
      this.zones.push(z);
      act.trailId = z.id;
    }
    z.end = { ...f.pos };
    z.untilTick = untilTick;
  }

  // ───────────── BAIT ─────────────

  /** 낚싯바늘이 적(u) 또는 벽(at)에 걸렸다: 그 앞까지 날아간다. 기절·속박·넉백 중이거나 공을 들고 있으면 날아가지 않는다 */
  private startReel(f: Fighter, p: Projectile, at: Vec2, u?: Unit) {
    if (!f.alive || this.over || this.hardCc(f) || this.isRooted(f) || this.ball?.carrierId === f.id || f.action?.kind === 'dash' || f.action?.kind === 'pull') return;
    const dx = at.x - f.pos.x;
    const dy = at.y - f.pos.y;
    const l = Math.hypot(dx, dy);
    const gap = f.radius + (u ? u.radius + 0.06 : 0.05);
    const raw = l > gap ? { x: at.x - (dx / l) * gap, y: at.y - (dy / l) * gap } : { ...f.pos };
    this.breakAction(f);
    f.sweep = undefined;
    const from = { ...f.pos };
    const to = this.findLanding(from, raw, f.radius);
    const ticks = Math.max(1, Math.round((dist(from, to) / p.reel!.speed) * TICK_RATE));
    const start = this.tick + secToTicks(p.reel!.tugSec);
    f.action = { kind: 'reel', from, to, hook: { ...at }, startTick: start, endTick: start + ticks, ...(u ? { targetId: u.id } : { wall: true as const }), ...(p.superSourceId ? { superSourceId: p.superSourceId } : {}) };
    f.moving = false;
    this.events.push({ type: 'reel', unitId: f.id, ...(u ? { targetId: u.id } : {}), from, to, hook: { ...at } });
  }

  private stepReel(f: Fighter, act: Extract<FighterAction, { kind: 'reel' }>) {
    const k = Math.max(0, Math.min(1, (this.tick - act.startTick) / Math.max(1, act.endTick - act.startTick)));
    f.pos = lerpVec(act.from, act.to, k);
    if (dist(act.from, act.to) > 1e-6) f.facing = angleOf({ x: act.to.x - act.from.x, y: act.to.y - act.from.y });
    f.moving = false;
    if (this.tick < act.endTick) return;
    f.pos = { ...act.to };
    f.action = null;
    if (!act.wall || !f.evolved || f.fighterId !== 'bait' || act.superSourceId) return;
    const c = EVOLUTION_ABILITY.bait;
    this.events.push({ type: 'reelSlam', unitId: f.id, pos: { ...f.pos }, radius: c.stunRadius });
    for (const u of this.units) if (isHittable(u) && u.team !== f.team && dist(u.pos, f.pos) <= c.stunRadius + u.radius) this.stunUnit(u, c.stunSec);
  }

  // ───────────── GAVEL ─────────────

  /** 유죄 판결: 같은 GAVEL이 걸어 둔 이전 판결은 풀린다 */
  private convict(u: Unit, by: EntityId, team: Team, bonus: number, from?: Vec2) {
    if (this.isSummon(u)) return;
    for (const x of this.units) if (x.guilty?.by === by) x.guilty = undefined;
    u.guilty = { by, team, bonus };
    this.events.push({ type: 'guilty', unitId: u.id, ...(from ? { from: { ...from } } : {}) });
  }

  /** 진화 GAVEL: 유죄인 적이 쓰러지면 가까운 적에게 옮겨 간다 */
  private passVerdict(dead: Unit) {
    const g = dead.guilty;
    dead.guilty = undefined;
    const by = g ? this.getUnit(g.by) : undefined;
    if (!g || by?.type !== 'fighter' || !by.evolved || by.fighterId !== 'gavel') return;
    let best: Unit | null = null;
    let bestD: number = EVOLUTION_ABILITY.gavel.passRange;
    for (const u of this.units) {
      if (u.id === dead.id || u.team === g.team || !isHittable(u) || this.isSummon(u)) continue;
      const d = dist(u.pos, dead.pos);
      if (d > bestD) continue;
      best = u;
      bestD = d;
    }
    if (best) this.convict(best, g.by, g.team, g.bonus, dead.pos);
  }

  // ───────────── BLOT ─────────────

  /** 잉크가 떨어진 틱: 닿은 적에게 붙는다. 붙어 있는 동안은 그 적을 따라다닌다(쓰러지면 그 자리에 남는다) */
  private stepInk(l: Lob) {
    if (!l.stick || l.landTick === undefined || this.tick < l.landTick) return;
    if (this.tick === l.landTick) {
      let best = Infinity;
      for (const u of this.units) {
        if (!isHittable(u) || u.team === l.team) continue;
        const d = dist(u.pos, l.to) - u.radius;
        if (d > l.stick.radius || d >= best) continue;
        best = d;
        l.stuckTo = u.id;
      }
      const u = l.stuckTo !== undefined ? this.getUnit(l.stuckTo) : undefined;
      if (u) {
        this.events.push({ type: 'inkStick', unitId: u.id, pos: { ...u.pos } });
        const o = this.getUnit(l.ownerId);
        if (o?.type === 'fighter' && o.evolved && o.fighterId === 'blot') this.applySlow(u, ((l.endTick - l.landTick) * TICK_DT), EVOLUTION_ABILITY.blot.slow);
      }
    }
    if (l.stuckTo === undefined) return;
    const u = this.getUnit(l.stuckTo);
    if (u?.alive) l.to = { ...u.pos };
    else l.stuckTo = undefined;
  }

  /** 큰 잉크가 터지면 작은 덩이들이 둘레로 튄다 */
  private splitInk(l: Lob): Lob[] {
    const c = l.splits!;
    const flight = Math.max(1, secToTicks(c.flightSec));
    return Array.from({ length: c.count }, (_, i) => {
      const a = (i * Math.PI * 2) / c.count;
      return {
        id: this.nextId++,
        type: 'lob' as const,
        ownerId: l.ownerId,
        team: l.team,
        from: { ...l.to },
        to: this.clampToMap({ x: l.to.x + Math.cos(a) * c.dist, y: l.to.y + Math.sin(a) * c.dist }),
        startTick: this.tick,
        landTick: this.tick + flight,
        endTick: this.tick + flight + secToTicks(c.fuseSec),
        damage: c.damage,
        aoeRadius: c.aoeRadius,
        isSuper: true,
        ...(l.superSourceId ? { superSourceId: l.superSourceId } : {}),
        breaksWalls: false,
        droplet: true as const,
        charge: c.charge,
      };
    });
  }

  /** BOBBIN 궁극기 한 땀: 최대 체력 비율 피해. 진화하면 회복하고, 갈 때 맞은 적을 돌진 최대 거리까지 밀고 간다 */
  private stitch(f: Fighter, act: DashAction, u: Unit, spec: ShotSpec) {
    this.damageByRatio(u, u.maxHp * spec.maxHpRatio!, spec.damage, f.id, true, spec.superSourceId);
    if (!f.evolved || f.fighterId !== 'bobbin' || spec.superSourceId) return;
    if (!this.isSummon(u)) this.heal(f, Math.round(f.maxHp * EVOLUTION_ABILITY.bobbin.healRatio));
    if (!u.alive || act.back || !act.home) return;
    // 옆으로 비켜 맞은 만큼은 그대로 두고 앞으로만 민다. 나보다 조금 앞서가도록 같은 속도로 끌고 간다
    const c = Math.cos(act.dir);
    const s = Math.sin(act.dir);
    const side = -(u.pos.x - act.home.x) * s + (u.pos.y - act.home.y) * c;
    const along = (u.pos.x - act.home.x) * c + (u.pos.y - act.home.y) * s;
    const left = spec.range - along;
    if (left <= 0.05) return;
    const to = { x: act.home.x + c * spec.range - s * side, y: act.home.y + s * spec.range + c * side };
    this.pullUnit(u, { ...to, gap: 0.02, speed: act.speed }, this.tick + Math.ceil(left / (act.speed * TICK_DT)) + 1);
  }

  /** 체력 비율 피해(레벨·진화 배율 없음). 최소 min(1레벨 기본값, 배율 적용)이 있고, 소환물에는 min만 준다 */
  private damageByRatio(u: Unit, amount: number, min: number, sourceId: EntityId, isSuper: boolean, superSourceId?: FighterId, floor = false) {
    if (this.isSummon(u)) return this.damage(u, min, sourceId, isSuper, superSourceId);
    const src = this.getUnit(sourceId);
    const evo = this.evolveMult(src);
    const least = floor ? min * powerMult(src?.type === 'fighter' ? src.power : undefined) : 0;
    // damage()가 진화 배율을 곱하므로 비율분은 미리 나눠 둔다
    return this.damage(u, Math.max(amount / evo, least), sourceId, isSuper, superSourceId, false);
  }

  /**
   * 돌진이 물 위에서 끝났다: 최종 위치에서 가장 가까운(같으면 위에서 아래, 왼쪽에서 오른쪽) 이동 가능한 타일(바닥·수풀)의 중심으로
   * 순간이동한다. 몸 반지름이 벽·물에 걸리지 않는 타일만 쓴다. 갈 곳이 없으면 돌진 시작 자리로 돌아간다.
   */
  private dashLandOnGround(f: Fighter) {
    const from = { ...f.pos };
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (let ty = 0; ty < this.grid.height; ty++) {
      for (let tx = 0; tx < this.grid.width; tx++) {
        const t = this.grid.get(tx, ty);
        if (t !== Tile.Floor && t !== Tile.Bush) continue;
        const c = { x: tx + 0.5, y: ty + 0.5 };
        const d = dist(from, c);
        if (d >= bestD || circleBlocked(this.grid, c.x, c.y, f.radius)) continue;
        best = c;
        bestD = d;
      }
    }
    if (!best) return;
    f.pos = best;
    f.inBush = isInBush(this.grid, best);
    this.events.push({ type: 'dashTeleport', unitId: f.id, from, to: { ...best } });
  }

  /**
   * 점프(leap) 시작: 목표 = 현재 위치 + dir × max(MIN_LEAP_DIST, range × ratio).
   * 벽·물을 넘어가고, 착지 지점은 findLanding으로 맵 안의 막히지 않은 곳으로 고른다.
   * 뛴 자리에 count개의 폭탄(lob)을 반지름 LEAP_BOMB_RING 원 위에 균등하게 떨어뜨린다(첫 폭탄은 점프 반대 방향).
   */
  private startLeap(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const from = { ...f.pos };
    const d = Math.max(MIN_LEAP_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const raw = { x: from.x + Math.cos(dir) * d, y: from.y + Math.sin(dir) * d };
    const to = this.findLanding(from, raw, f.radius);
    const ticks = Math.max(1, secToTicks(spec.leapTime));
    const start = this.tick + secToTicks(spec.windupSec ?? 0);
    f.action = { kind: 'leap', from, to, startTick: start, endTick: start + ticks, ...(spec.windupSec ? { windup: true as const } : {}), ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}) };
    f.moving = false;
    f.inBush = false;

    // COG: 쓸 때마다 한 단계 오른다
    const up = getFighter(f.fighterId).super.upgrade;
    if (up && !spec.superSourceId && (f.cogStage ?? 0) < up.max) {
      f.cogStage = (f.cogStage ?? 0) + 1;
      this.events.push({ type: 'cogStage', unitId: f.id, stage: f.cogStage });
    }
    if (spec.moveOnly) return; // 이동만(FISTER)
    if (spec.slam) return; // 내려찍기: 폭탄 없이 착지할 때 피해(stepLeap → slamLand)
    const fuse = Math.max(1, secToTicks(spec.fuse));
    for (let i = 0; i < spec.count; i++) {
      const a = dir + Math.PI + (i * Math.PI * 2) / spec.count;
      this.lobs.push({
        id: this.nextId++,
        type: 'lob',
        ownerId: f.id,
        team: f.team,
        from: { ...from },
        to: this.clampToMap({ x: from.x + Math.cos(a) * LEAP_BOMB_RING, y: from.y + Math.sin(a) * LEAP_BOMB_RING }),
        startTick: this.tick,
        endTick: this.tick + fuse,
        damage: spec.damage,
        aoeRadius: spec.aoeRadius,
        isSuper: true,
        breaksWalls: spec.breaksWalls,
      });
    }
  }

  /**
   * 반지름 r인 몸이 내려앉을 곳. target이 막히지 않았으면 그대로.
   * 막혔으면 target에서 LEAP_LAND_SEARCH 안의 가장 가까운 빈 곳(0.1타일 간격 동심원, 같은 거리면 출발점 쪽부터),
   * 그것도 없으면 target에서 출발점 쪽으로 직선을 따라 물러나며 처음 비는 곳. 맵 밖은 막힌 것으로 본다.
   */
  private findLanding(from: Vec2, target: Vec2, r: number): Vec2 {
    const free = (p: Vec2) => !circleBlocked(this.grid, p.x, p.y, r);
    if (free(target)) return { ...target };
    const back = Math.atan2(from.y - target.y, from.x - target.x);
    const RING = 0.1;
    for (let k = 1; k * RING <= LEAP_LAND_SEARCH + 1e-9; k++) {
      const rr = k * RING;
      const n = Math.max(8, Math.ceil((Math.PI * 2 * rr) / RING));
      for (let i = 0; i < n; i++) {
        const a = back + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * ((Math.PI * 2) / n);
        const p = { x: target.x + Math.cos(a) * rr, y: target.y + Math.sin(a) * rr };
        if (free(p)) return p;
      }
    }
    const total = dist(from, target);
    const STEP = 0.05;
    for (let k = 1; k * STEP < total; k++) {
      const p = lerpVec(target, from, (k * STEP) / total);
      if (free(p)) return p;
    }
    return { ...from };
  }

  private clampToMap(p: Vec2): Vec2 {
    return { x: Math.max(0, Math.min(this.grid.width, p.x)), y: Math.max(0, Math.min(this.grid.height, p.y)) };
  }

  /** 점프 중: from→to로 직선 이동. endTick에 착지하고, 그 틱에는 아직 이동·공격하지 않는다 */
  private stepLeap(f: Fighter, act: Extract<FighterAction, { kind: 'leap' }>) {
    const span = Math.max(1, act.endTick - act.startTick);
    const k = Math.max(0, Math.min(1, (this.tick - act.startTick) / span));
    f.pos = lerpVec(act.from, act.to, k);
    if (dist(act.from, act.to) > 1e-9) f.facing = Math.atan2(act.to.y - act.from.y, act.to.x - act.from.x);
    f.moving = false;
    f.inBush = false;
    if (this.tick < act.startTick) return; // 아직 준비 중
    act.windup = undefined;
    if (this.tick >= act.endTick) {
      f.pos = { ...act.to };
      if (f.action === act) f.action = null;
      f.inBush = isInBush(this.grid, f.pos);
      const spec = shotSpec(getFighter(f.fighterId), true, act.superSourceId);
      if (spec.slam) this.slamLand(f, spec, act);
      else if (spec.moveOnly && f.evolved && f.fighterId === 'fister' && !act.superSourceId) this.fisterLand(f, act.to);
    }
  }

  /** 진화 FISTER: 궁극기 착지 지점 반경 landRadius(+대상 반지름) 안의 적에게 landDamage 한 번(넉백·벽 파괴 없음) */
  private fisterLand(f: Fighter, at: Vec2) {
    const cfg = EVOLUTION_ABILITY.fister;
    this.events.push({ type: 'fisterLand', unitId: f.id, pos: { ...at }, radius: cfg.landRadius });
    this.markCombat(f);
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      if (dist(u.pos, at) > cfg.landRadius + u.radius) continue;
      this.damage(u, cfg.landDamage, f.id, true);
    }
  }

  /**
   * 내려찍기 착지: 'explode' 사건(착지 지점, aoeRadius), breaksWalls면 둘레 벽 파괴,
   * 둘레(aoeRadius + 대상 반지름) 안의 적에게 damage 한 번 + 착지 지점 반대쪽으로 넉백 한 번.
   */
  private slamLand(f: Fighter, spec: ShotSpec, act: Extract<FighterAction, { kind: 'leap' }>) {
    const at = act.to;
    const leapDir = Math.atan2(act.to.y - act.from.y, act.to.x - act.from.x);
    this.events.push({ type: 'explode', pos: { ...at }, radius: spec.aoeRadius, isSuper: true });
    if (spec.breaksWalls) this.broken.push(...breakWallsInCircle(this.grid, at, spec.aoeRadius));
    // KINGER: 내려앉은 자리의 영혼은 한 걸음 벗어났다 밟아야 거둔다
    for (const o of this.souls) if (o.ownerId === f.id) o.ready = undefined;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team) continue;
      if (dist(u.pos, at) > spec.aoeRadius + u.radius) continue;
      this.damageLost(u, spec.damage, spec.lostHpRatio ?? 0, f.id, true, spec.superSourceId);
      if (u.alive && spec.knockback > 0) this.applyKnockback(u, u.pos.x - at.x, u.pos.y - at.y, spec.knockback, leapDir);
    }
  }

  // ───────────── 더미 ─────────────

  private resetDummyBehavior(d: Dummy) {
    if (d.behavior === 'patrol') {
      // 맵 글자로 방향을 정한다: p = 좌우, q = 위아래
      if (d.patrolAxis === 'y') {
        d.patrolFrom = { x: d.spawn.x, y: d.spawn.y - PATROL_HALF_WIDTH };
        d.patrolTo = { x: d.spawn.x, y: d.spawn.y + PATROL_HALF_WIDTH };
      } else {
        d.patrolFrom = { x: d.spawn.x - PATROL_HALF_WIDTH, y: d.spawn.y };
        d.patrolTo = { x: d.spawn.x + PATROL_HALF_WIDTH, y: d.spawn.y };
      }
      d.patrolForward = true;
    }
    if (d.behavior === 'turret') d.nextFireTick = this.tick + TURRET_INTERVAL_TICKS;
  }

  private stepDummy(d: Dummy) {
    if (d.behavior === 'golem') {
      this.stepGolem(d as SimDummy);
      return;
    }
    if (this.isSentry(d)) {
      this.stepSentry(d as SimDummy);
      return;
    }
    if (d.behavior === 'head') {
      this.stepHead(d as SimDummy);
      return;
    }
    if (d.behavior === 'depot') {
      this.stepDepot(d as SimDummy);
      return;
    }
    if (d.behavior === 'drone') {
      this.stepDrone(d as SimDummy);
      return;
    }
    if (d.behavior === 'cup') {
      this.stepCup(d as SimDummy);
      return;
    }
    if (d.behavior === 'cabinet') return; // 기계는 가만히 서 있다(영역은 stepArcade·damage가 읽는다)
    if ((d as SimDummy).knock) return; // 밀려나는 중에는 아무것도 하지 않는다
    if ((d.stunnedUntilTick ?? 0) > this.tick) return; // 기절 중에도
    if (d.behavior === 'patrol') this.stepPatrol(d);
    else if (d.behavior === 'turret') this.stepTurret(d);
  }

  /** 시작점 기준 좌우 PATROL_HALF_WIDTH 타일을 오간다. 끝에 닿거나 벽에 막히면 반대로 */
  private stepPatrol(d: Dummy) {
    const forward = d.patrolForward !== false;
    const goal = (forward ? d.patrolTo : d.patrolFrom) ?? d.spawn;
    const gx = goal.x - d.pos.x;
    const gy = goal.y - d.pos.y;
    const l = Math.hypot(gx, gy);
    if (l < 1e-3) {
      d.patrolForward = !forward;
      return;
    }
    const step = Math.min(PATROL_SPEED * TICK_DT, l);
    const next = moveCircle(this.grid, d.pos, d.radius, (gx / l) * step, (gy / l) * step);
    const moved = dist(next, d.pos);
    d.pos = next;
    d.facing = Math.atan2(gy, gx);
    if (l <= step + 1e-9 || moved < step * 0.5) d.patrolForward = !forward;
  }

  /** TURRET_INTERVAL마다 사거리 안·보이는·시야가 트인 가장 가까운 적 파이터에게 느린 탄 */
  private stepTurret(d: Dummy) {
    const target = this.turretTarget(d);
    if (!target) return;
    const dir = Math.atan2(target.pos.y - d.pos.y, target.pos.x - d.pos.x);
    d.facing = dir;
    if (this.tick < (d.nextFireTick ?? 0)) return;
    d.nextFireTick = this.tick + TURRET_INTERVAL_TICKS;
    d.lastCombatTick = this.tick;
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: d.id,
      team: d.team,
      pos: { ...d.pos },
      vel: fromAngle(dir, TURRET_SHOT_SPEED),
      radius: TURRET_SHOT_RADIUS,
      damage: TURRET_DAMAGE,
      remaining: TURRET_SHOT_RANGE,
      isSuper: false,
      breaksWalls: false,
      knockback: 0,
      pierce: false,
      hitIds: [],
    });
    this.events.push({ type: 'attack', unitId: d.id, isSuper: false, dir });
  }

  private turretTarget(d: Dummy): Fighter | null {
    let best: Fighter | null = null;
    let bestD = Infinity;
    for (const u of this.units) {
      if (u.type !== 'fighter' || !isHittable(u) || u.team === d.team) continue;
      const dd = dist(d.pos, u.pos);
      if (dd > TURRET_RANGE || dd >= bestD) continue;
      if (!isVisibleTo(this, u, d.team)) continue;
      if (!hasLineOfSight(this.grid, d.pos, u.pos)) continue;
      best = u;
      bestD = dd;
    }
    return best;
  }

  // ───────────── 투사체 ─────────────

  /** 진화 SLUGGER: 이번 틱에 갈라져 나온 껌 공 */
  private forked: Projectile[] = [];

  private stepProjectiles() {
    const keep: Projectile[] = [];
    const shards: Projectile[] = [];
    for (const p of this.projectiles) {
      this.lastHitId = null;
      if (this.stepProjectile(p)) {
        keep.push(p);
        continue;
      }
      if (p.heavyRocket && !this.over) this.heavyRocketBlast(p);
      if (p.charged && this.lastHitId === null) this.retryCharge(p);
      if (p.hop && !this.over) this.hopParcel(p);
      if (p.puddle && !this.over) this.spawnFireZone(p.ownerId, p.team, p.pos, p.puddle, p.isSuper, p.superSourceId);
      if (p.chainSkill) {
        const owner = this.getUnit(p.ownerId);
        // 사슬이 아무에게도 안 맞고 끝났다: 콤보 종료(E1 대기시간)
        if (owner?.type === 'fighter' && owner.chainSkillPhase === 'chainFlight') this.endChainCombo(owner);
      }
      const gears = this.gearShots.get(p.id);
      if (gears) {
        this.gearShots.delete(p.id);
        if (!this.over && this.lastHitId !== null) shards.push(...this.makeGears(p, gears.gears, gears.count, this.lastHitId));
      }
      const bundle = this.bundlers.get(p.id);
      if (bundle) {
        this.bundlers.delete(p.id);
        if (!this.over && this.lastHitId !== null) shards.push(...this.makeBills(p, bundle, this.lastHitId));
      }
      const split = this.splitters.get(p.id);
      if (split) {
        this.splitters.delete(p.id);
        if (!this.over) {
          shards.push(...this.makeShards(p, split, this.lastHitId));
        }
      }
    }
    this.projectiles = keep.concat(shards, this.forked);
    this.forked = [];
    for (const p of this.birdBursts) this.burstBird(p);
    this.birdBursts = [];
  }

  /** 진화 ORBIT 강력 로켓이 끝난 자리(적중·벽·사거리 끝) 반경 wallBreakRadius칸의 부서지는 벽을 부순다 */
  private heavyRocketBlast(p: Projectile) {
    const radius = EVOLUTION_ABILITY.orbit.wallBreakRadius;
    this.broken.push(...breakWallsInCircle(this.grid, p.pos, radius));
    this.events.push({ type: 'heavyRocketBlast', unitId: p.ownerId, projectileId: p.id, pos: { ...p.pos }, radius });
  }

  /**
   * 파편: 본탄이 맞거나 벽·사거리 끝에서 멈춘 자리에서 split.count개를 360도로 고르게(첫 파편은 본탄 진행 방향).
   * 다시 갈라지지 않고, 본탄이 맞힌 대상은 맞히지 않는다. 다음 틱부터 날아간다.
   */
  private makeShards(p: Projectile, split: { count: number; damage: number; range: number; speed: number; radius?: number }, hitId: EntityId | null): Projectile[] {
    const base = angleOf(p.vel);
    const out: Projectile[] = [];
    // 진화 SHARD: 원래 6개를 대체해, 끝난 지점을 중심으로 소용돌이처럼 돌며 바깥으로 퍼지는 파편으로 만든다
    const owner = this.getUnit(p.ownerId);
    const swirlCfg = owner?.type === 'fighter' && owner.evolved && owner.fighterId === 'shard' ? EVOLUTION_ABILITY.shard : null;
    const swirlAngle = swirlCfg ? (swirlCfg.swirlDeg * Math.PI) / 180 : 0;
    if (swirlCfg) this.events.push({ type: 'shardScatter', unitId: p.ownerId, pos: { ...p.pos }, count: split.count });
    for (let i = 0; i < split.count; i++) {
      const a = base + (i * Math.PI * 2) / split.count;
      out.push({
        id: this.nextId++,
        type: 'projectile',
        ownerId: p.ownerId,
        team: p.team,
        pos: swirlCfg ? { x: p.pos.x + Math.cos(a) * swirlCfg.startRadius, y: p.pos.y + Math.sin(a) * swirlCfg.startRadius } : { ...p.pos },
        vel: fromAngle(a + swirlAngle, split.speed),
        radius: split.radius ?? PROJECTILE_RADIUS,
        damage: split.damage,
        remaining: split.range,
        isSuper: false,
        breaksWalls: false,
        knockback: 0,
        pierce: false,
        fragment: true,
        ...(swirlCfg ? { swirl: { cx: p.pos.x, cy: p.pos.y, angle: swirlAngle } } : {}),
        hitIds: hitId !== null ? [hitId] : [],
      });
    }
    return out;
  }

  /** 돈다발(MORTAR): 본탄 진행 방향 쪽 원뿔로 지폐 count장(양끝 포함 균등 각도). 맞힌 대상은 다시 맞히지 않는다 */
  private makeBills(p: Projectile, b: NonNullable<AttackDef['bundle']>, hitId: EntityId): Projectile[] {
    const base = angleOf(p.vel);
    const half = (b.coneDeg * Math.PI) / 360;
    const out: Projectile[] = [];
    for (let i = 0; i < b.count; i++) {
      const a = b.count === 1 ? base : base - half + (i * 2 * half) / (b.count - 1);
      out.push({
        id: this.nextId++,
        type: 'projectile',
        ownerId: p.ownerId,
        team: p.team,
        pos: { ...p.pos },
        vel: fromAngle(a, b.speed),
        radius: b.radius ?? PROJECTILE_RADIUS,
        damage: b.damage,
        remaining: b.range,
        isSuper: false,
        breaksWalls: false,
        knockback: 0,
        pierce: true, // 지폐는 적을 관통한다(맞힌 적은 한 번씩)
        bill: true,
        hitIds: [hitId],
      });
    }
    this.events.push({ type: 'billScatter', unitId: p.ownerId, pos: { ...p.pos }, dir: base });
    return out;
  }

  /** 지대: 조준 지점(최소 ZONE_MIN_DIST)에 바로 깔린다 */
  private placeZone(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const z = spec.zone;
    if (!z) return;
    const d = Math.max(ZONE_MIN_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const pos = this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
    this.zones.push({
      id: this.nextId++,
      type: 'zone',
      ownerId: f.id,
      team: f.team,
      pos,
      radius: z.radius,
      untilTick: this.tick + Math.max(1, secToTicks(z.duration)),
      slow: z.slow,
      dps: z.dps,
      ...(spec.cloud ? { look: 'cloud' as const, bornTick: this.tick, cloud: { every: Math.max(1, secToTicks(spec.cloud.everySec)), turn: spec.cloud.turn } } : {}),
      ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
    });
  }

  /** gust 적중 기록(지대:유닛 → 횟수·마지막 틱) */
  private gustHits = new Map<string, { n: number; tick: number }>();

  private castZone(f: Fighter, spec: ShotSpec, pos: Vec2, z: { radius: number; duration: number; slow: number; dps: number }, extra: Partial<Zone>) {
    this.zones.push({
      id: this.nextId++,
      type: 'zone',
      ownerId: f.id,
      team: f.team,
      pos: { ...pos },
      radius: z.radius,
      untilTick: this.tick + Math.max(1, secToTicks(z.duration)),
      slow: z.slow,
      dps: z.dps,
      isSuper: spec.isSuper,
      bornTick: this.tick,
      ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
      ...extra,
    });
  }

  private aimPoint(f: Fighter, dir: number, range: number, ratio: number): Vec2 {
    const d = Math.max(ZONE_MIN_DIST, range * Math.max(0, Math.min(1, ratio)));
    return this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
  }

  /** DUNE·MIST 평타: 시전 위치에서 부채꼴이 퍼져 나간다 */
  private castGust(f: Fighter, spec: ShotSpec, dir: number) {
    const g = spec.gust;
    if (!g) return;
    const life = gustTravelSec(spec.range, g) + g.linger;
    this.castZone(f, spec, f.pos, { radius: spec.range, duration: life, slow: 0, dps: 0 }, {
      look: g.look,
      gust: { dir, arc: spec.spreadDeg, speed: g.speed, ...(g.near ? { near: g.near } : {}), ...(g.crawl ? { crawl: g.crawl } : {}), depth: g.depth, damage: spec.damage, every: Math.max(1, secToTicks(g.interval)), maxHits: g.maxHits },
    });
  }

  /** 부채꼴 띠(앞머리 ~ depth 뒤)에 닿은 적에게 피해. 가까운 곳부터 차례로 닿는다 */
  private stepGust(z: Zone) {
    const g = z.gust!;
    const front = gustFront((this.tick - (z.bornTick ?? this.tick) + 1) * TICK_DT, z.radius, g);
    const back = Math.max(0, front - g.depth);
    const half = (g.arc * Math.PI) / 360;
    for (const u of this.units) {
      if (!isHittable(u) || u.team === z.team) continue;
      const d = dist(z.pos, u.pos);
      if (d - u.radius > front || d + u.radius < back) continue;
      const tol = d > u.radius ? Math.asin(u.radius / d) : Math.PI;
      if (Math.abs(angleDiff(angleOf({ x: u.pos.x - z.pos.x, y: u.pos.y - z.pos.y }), g.dir)) > half + tol) continue;
      if (!hasLineOfSight(this.grid, z.pos, u.pos)) continue;
      const key = `${z.id}:${u.id}`;
      const rec = this.gustHits.get(key);
      if (rec && (rec.n >= (g.near && d < g.near.dist ? g.near.maxHits : g.maxHits) || this.tick - rec.tick < g.every)) continue;
      this.gustHits.set(key, { n: (rec?.n ?? 0) + 1, tick: this.tick });
      this.damage(u, g.damage, z.ownerId, z.isSuper ?? false, z.superSourceId);
    }
  }

  private castStorm(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const s = spec.storm;
    if (!s) return;
    const extra = f.evolved && f.fighterId === 'dune' ? EVOLUTION_ABILITY.dune.extraSec : 0;
    this.castZone(f, spec, this.aimPoint(f, dir, s.maxAimRange, ratio), { radius: s.radius, duration: s.duration + extra, slow: 0, dps: 0 }, { look: 'storm' });
  }

  private castAura(f: Fighter, spec: ShotSpec) {
    const a = spec.aura;
    if (!a) return;
    const radius = a.radius * (f.evolved && f.fighterId === 'mist' ? EVOLUTION_ABILITY.mist.auraRadiusMult : 1);
    const every = Math.max(1, secToTicks(a.interval));
    this.castZone(f, spec, f.pos, { radius, duration: a.duration, slow: a.slow, dps: 0 }, { look: 'aura', followOwner: true, pulse: { every, damage: a.damage, left: Math.floor(a.duration / a.interval) } });
  }

  /** 따라다니기·주기 피해·폭풍 은신 */
  private stepSpecialZone(z: Zone): void {
    if (z.cloud && this.tick > (z.bornTick ?? 0) && (this.tick - (z.bornTick ?? 0)) % z.cloud.every === 0) {
      for (const u of this.units) if (isHittable(u) && u.team !== z.team && dist(u.pos, z.pos) <= z.radius + u.radius) this.addDrowsy(u, z.ownerId);
    }
    if (z.gives) this.serveDrink(z);
    if (z.gust) this.stepGust(z);
    if (z.followOwner) {
      const o = this.getUnit(z.ownerId);
      if (!o || !o.alive) {
        z.untilTick = this.tick;
        return;
      }
      z.pos = { ...o.pos };
    }
    if (z.pulse && z.pulse.left > 0 && (this.tick - (z.bornTick ?? this.tick)) % z.pulse.every === 0) {
      z.pulse = { ...z.pulse, left: z.pulse.left - 1 };
      for (const u of this.units) {
        if (!isHittable(u) || u.team === z.team) continue;
        if (dist(u.pos, z.pos) > z.radius + u.radius || !hasLineOfSight(this.grid, z.pos, u.pos)) continue;
        this.damage(u, z.pulse.damage, z.ownerId, z.isSuper ?? false, z.superSourceId);
      }
    }
    if (z.look === 'storm') {
      for (const u of this.units) {
        if (u.type !== 'fighter' || !u.alive || u.team !== z.team) continue;
        if (dist(u.pos, z.pos) > z.radius || this.tick < u.revealedUntil) continue;
        const was = (u.stealthUntilTick ?? 0) > this.tick;
        u.stealthUntilTick = Math.max(u.stealthUntilTick ?? 0, this.tick + 2);
        if (!was) this.events.push({ type: 'stealth', unitId: u.id, on: true });
      }
    }
  }

  /** 지대 한 틱: 끝난 지대 정리, 안의 적에게 피해를 모아 ZONE_HIT_TICKS마다 정수로 준다 */
  private stepZones() {
    if (!this.zones.length) return;
    this.zones = this.zones.filter((z) => this.tick < z.untilTick);
    if (this.gustHits.size > 64) {
      const live = new Set(this.zones.map((z) => z.id));
      for (const k of [...this.gustHits.keys()]) if (!live.has(Number(k.split(':')[0]))) this.gustHits.delete(k);
    }
    for (const z of this.zones) {
      if (z.look) {
        this.stepSpecialZone(z);
        if (!z.lit) continue;
      }
      for (const u of this.units) {
        if (!isHittable(u) || u.team === z.team) continue;
        if (zoneDist(z, u.pos) > z.radius + u.radius) continue;
        const key = `${z.id}:${u.id}`;
        const acc = (this.zoneAcc.get(key) ?? 0) + z.dps * TICK_DT;
        if ((this.tick - z.id) % ZONE_HIT_TICKS === 0 && acc >= 1) {
          const dmg = Math.floor(acc);
          this.zoneAcc.set(key, acc - dmg);
          this.damage(u, dmg, z.ownerId, z.isSuper ?? true, z.superSourceId);
        } else this.zoneAcc.set(key, acc);
      }
    }
    if (this.zoneAcc.size > 64) {
      const live = new Set(this.zones.map((z) => z.id));
      for (const k of [...this.zoneAcc.keys()]) if (!live.has(Number(k.split(':')[0]))) this.zoneAcc.delete(k);
    }
  }

  /** 적 지대 안이면 가장 큰 감속 비율(0~1) */
  private slowAt(f: Fighter): number {
    let s = 0;
    for (const z of this.zones) if (z.team !== f.team && zoneDist(z, f.pos) <= z.radius + f.radius) s = Math.max(s, z.slow);
    // 시간제 둔화(KARIA 물 원소): 지대 둔화와는 큰 쪽 하나만
    if ((f.slowedUntilTick ?? 0) > this.tick) s = Math.max(s, f.slowAmount ?? 0);
    return Math.min(1, s);
  }

  /**
   * 투사체 한 틱. 계속 날아가면 true.
   * 경로 위에서 처음 닿는 적을 찾고, 그 지점까지 벽 스윕을 한다(벽이 먼저면 벽에서 멈춤).
   * breaksWalls면 지나가는 부서지는 벽을 부수며 계속 간다(단단한 벽에서만 멈춤).
   */
  private stepProjectile(p: Projectile): boolean {
    if (p.fan) return this.stepFan(p);
    if (p.boomerang) return this.stepBoomerang(p);
    if (p.clay) return this.stepClay(p);
    if (p.gale) return this.stepGale(p);
    if (p.bird) return this.stepBird(p);
    if (p.curve) {
      const a = getFighter('beacon').attack;
      this.steerCurve(p, a.range, a.projectileSpeed);
    }
    // 진화 SHARD 소용돌이 파편: 중심에서 바깥으로 향하는 방향에서 항상 swirl.angle만큼 벌어진 쪽으로 날아가 중심 둘레를 돌며 퍼진다
    if (p.swirl) p.vel = fromAngle(Math.atan2(p.pos.y - p.swirl.cy, p.pos.x - p.swirl.cx) + p.swirl.angle, len(p.vel));
    if (p.wobble) {
      const w = p.wobble;
      const age = w.age + TICK_DT;
      p.wobble = { ...w, age };
      p.vel = fromAngle(w.base + w.amp * Math.sin(age * w.freq), len(p.vel));
    }
    let budget = Math.min(len(p.vel) * TICK_DT, p.remaining);
    // 튕길 때마다 이번 틱의 남은 이동 거리로 다시 스윕한다(튕김 횟수가 유한하므로 끝난다)
    for (;;) {
      const speed = len(p.vel);
      const stepLen = Math.min(budget, p.remaining);
      if (speed < 1e-9 || stepLen <= 0) {
        this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'range' });
        return false;
      }
      const to = { x: p.pos.x + (p.vel.x / speed) * stepLen, y: p.pos.y + (p.vel.y / speed) * stepLen };

      /** 이번 구간 전까지 날아간 거리(range가 있는 투사체만 의미 있음) */
      const flown = p.range !== undefined ? p.range - p.remaining : 0;
      const hits: { u: Unit; t: number }[] = [];
      for (const u of this.units) {
        // 점프 중인 유닛은 투사체가 그대로 지나간다
        if (!isHittable(u) || p.hitIds.includes(u.id)) continue;
        if (u.team === p.team && !this.isOwnSentryTarget(p, u) && !this.stingHeals(p, u)) continue;
        if (p.stealsSuper && u.type !== 'fighter') continue;
        const t = segmentCircleT(p.pos, to, u.pos, u.radius + p.radius);
        if (t >= 0) hits.push({ u, t });
      }
      hits.sort((a, b) => a.t - b.t || a.u.id - b.u.id);

      const first = hits[0];
      const reach = !p.pierce && first ? lerpVec(p.pos, to, first.t) : to;
      const sweep = p.ghost ? { hit: false, point: reach, broken: [] } : sweepCircle(this.grid, p.pos, reach, p.wallRadius ?? p.radius, p.breaksWalls ? { breakWalls: true } : {});
      if (sweep.broken.length) this.broken.push(...sweep.broken);
      const traveled = sweep.hit ? dist(p.pos, sweep.point) : dist(p.pos, reach);

      if (p.pierce) {
        for (const h of hits) {
          if (sweep.hit && h.t * stepLen > traveled + 1e-9) break;
          p.hitIds.push(h.u.id);
          this.projectileHit(p, h.u, flown + h.t * stepLen);
        }
      } else if (first && !sweep.hit) {
        const at = { ...reach };
        const hitAt = flown + dist(p.pos, reach);
        p.pos = at;
        this.projectileHit(p, first.u, hitAt);
        if (p.sting && p.sting.extra > 0) {
          // 진화 HIVE: 꿰뚫고 한 명 더
          p.sting = { ...p.sting, extra: p.sting.extra - 1 };
          p.hitIds.push(first.u.id);
          p.remaining -= traveled;
          budget -= traveled;
          if (budget <= 1e-9) return true;
          continue;
        }
        this.events.push({ type: 'projectileEnd', id: p.id, pos: at, reason: 'hit' });
        return false;
      }

      if (sweep.hit) {
        p.pos = { ...sweep.point };
        p.remaining -= traveled;
        budget -= traveled;
        if ((p.bounces ?? 0) > 0 && p.remaining > 1e-3) {
          p.vel = reflectOffWalls(this.grid, p.pos, p.vel, p.wallRadius ?? p.radius);
          p.bounces = p.bounces! - 1;
          if (this.isEvolvedPrismShot(p)) p.bouncedBoost = true;
          if (p.bounceRange) {
            // 누적 보너스 상한(PRISM +3칸): 남은 한도만큼만 늘린다
            const room = p.bounceRangeMax === undefined ? p.bounceRange : Math.max(0, Math.min(p.bounceRange, p.bounceRangeMax - (p.bounceBonus ?? 0)));
            p.remaining += room;
            p.bounceBonus = (p.bounceBonus ?? 0) + room;
          }
          if (budget <= 1e-9) return true;
          continue;
        }
        this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'wall' });
        const caster = p.reel ? this.getUnit(p.ownerId) : undefined;
        if (caster?.type === 'fighter') this.startReel(caster, p, p.pos);
        return false;
      }
      p.pos = to;
      p.remaining -= stepLen;
      const outside = p.ghost && (to.x < 0 || to.y < 0 || to.x > this.grid.width || to.y > this.grid.height);
      if (p.remaining <= 1e-3 || outside) {
        this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'range' });
        return false;
      }
      return true;
    }
  }

  /** traveled: 발사 지점부터 맞은 지점까지 날아간 거리(거리 비례 피해용) */
  private projectileHit(p: Projectile, u: Unit, traveled: number) {
    if (this.over) return; // 경기가 끝난 뒤의 탄은 아무 효과 없음
    this.lastHitId = u.id;
    // 소환물(SPARK 포탑)이 쏜 탄은 설치한 파이터가 준 피해로 기록한다
    const sourceId = p.creditId ?? p.ownerId;
    const owner = this.getUnit(sourceId);
    if (p.stealsSuper) {
      // 같은 Chainer(사슬 키트를 가진 파이터)에게는 무효: 아무것도 복사하지 않는다
      if (u.type === 'fighter' && owner?.type === 'fighter' && !getFighter(u.fighterId).chainKit && getFighter(u.copiedSuperId ?? u.fighterId).super.kind !== 'shockwave') {
        const sourceId = u.copiedSuperId ?? u.fighterId;
        const kit = getFighter(owner.fighterId).chainKit;
        if (kit) {
          owner.copiedSuperId = sourceId;
          owner.copiedSuperExpiresTick = this.tick + secToTicks(kit.copiedSuperDuration);
          owner.superCharge = 1;
          this.events.push({ type: 'superCopied', unitId: owner.id, sourceId: u.id, fighterId: sourceId, expiresTick: owner.copiedSuperExpiresTick });
          this.events.push({ type: 'superReady', unitId: owner.id });
        }
      }
      return;
    }
    if (this.isOwnSentryTarget(p, u)) {
      // SPARK이 자기 포탑을 때리면 포탑에 피해 없이 구체 피해의 절반만큼 치유하고, 구체는 포탑 위치에서 적에게 연쇄한다
      if (owner?.type === 'fighter') {
        const dmg = Math.round(distanceDamage(p, traveled) * powerMult(owner.power));
        this.healDummy(u as SimDummy, Math.round(dmg * SENTRY_SELF_HEAL_RATIO), sourceId);
      }
      if (p.chain) this.chainFrom(p, u, sourceId);
      return;
    }
    if (p.sting) {
      this.addSting(p, p.sting, u, sourceId);
      return;
    }
    let amount = distanceDamage(p, traveled);
    if (p.element === 'earth' && owner?.type === 'fighter') {
      const kit = getFighter(owner.fighterId).elementKit;
      if (kit) {
        const earth = owner.type === 'fighter' ? effectiveEarth(owner, kit.earth) : kit.earth;
        this.nextHitCrit = earthApplies(u, earth);
        amount = earthDamage(amount, u, earth);
      }
    }
    if (p.bouncedBoost) {
      // 진화 PRISM: 튕긴 뒤 처음 명중하는 순간 한 번만 ×1.5(레벨·진화 공통 배율보다 앞)
      p.bouncedBoost = false;
      const mult = EVOLUTION_ABILITY.prism.bounceDamageMult;
      amount = Math.round(amount * mult);
      this.events.push({ type: 'bounceBoost', unitId: sourceId, targetId: u.id, mult });
    }
    if (p.creditId !== undefined) {
      this.suppressCharge = true;
      this.damageOrigin = this.getUnit(p.ownerId) ?? null; // 포탑이 준 피해는 포탑 위치로 ARCADE 영역을 판정
    }
    this.hitCharge = p.charge;
    if (p.curHpRatio) this.damageByRatio(u, u.hp * p.curHpRatio, amount, sourceId, p.isSuper, p.superSourceId, true);
    else if (p.lostHpRatio) this.damageLost(u, amount, p.lostHpRatio, sourceId, p.isSuper, p.superSourceId);
    else this.damage(u, amount, sourceId, p.isSuper, p.superSourceId);
    this.hitCharge = undefined;
    if (p.soul && u.alive) this.stunUnit(u, p.soul.stunSec);
    if (p.verdict && u.alive) this.convict(u, sourceId, p.team, p.verdict.bonus);
    if (p.reel) {
      const at = { ...u.pos };
      if (u.alive) this.stunUnit(u, p.reel.stunMin + (p.reel.stunMax - p.reel.stunMin) * Math.min(1, traveled / (p.range || 1)));
      if (owner?.type === 'fighter') this.startReel(owner, p, at, u);
    }
    if (p.drowsy) this.addDrowsy(u, sourceId);
    this.suppressCharge = false;
    this.damageOrigin = null;
    this.nextHitCrit = false;
    if (p.slow && u.alive) this.applySlow(u, p.slow.sec, p.slow.amount);
    // FLINT: 보통 평타가 맞으면 다음 탄이 달궈진다
    if (!p.isSuper && !p.charged && p.creditId === undefined && owner?.type === 'fighter' && attackDefOf(owner).attack.charge) owner.charged = true;
    if (p.chain) this.chainFrom(p, u, sourceId);
    if (owner?.type === 'fighter' && owner.evolved) this.evolveOnProjectileHit(owner, p, u);
    if (p.element) this.applyQueenElement(owner, p.element, u);
    if (p.chainSkill) {
      if (u.type === 'fighter' && !isUnstoppable(u)) {
        const untilTick = this.tick + secToTicks(getFighter('chainer').chainKit!.stunDuration);
        u.stunnedUntilTick = Math.max(u.stunnedUntilTick ?? 0, untilTick);
        this.breakAction(u);
        u.moving = false;
        this.events.push({ type: 'stun', unitId: u.id, untilTick });
      }
      if (owner?.type === 'fighter') {
        owner.chainSkillPhase = 'w';
        owner.chainSkillUntilTick = this.tick + secToTicks(getFighter(owner.fighterId).chainKit?.comboWindow ?? 5);
        // 사슬이 박힌 대상에게 내가 날아간다(바로 앞까지, 벽에 막히면 거기서 멈춤)
        const kit = getFighter(owner.fighterId).chainKit;
        const gap = dist(owner.pos, u.pos) - owner.radius - u.radius - 0.05;
        if (kit && gap > 0.05) {
          owner.action = { kind: 'chainDash', dir: angleOf({ x: u.pos.x - owner.pos.x, y: u.pos.y - owner.pos.y }), remaining: gap, speed: kit.pullSpeed };
          owner.moving = false;
        }
      }
    }
    if (u.alive && p.knockback > 0) {
      // 같은 공격 묶음의 탄은 한 대상을 한 번만 밀어낸다(피해는 탄마다)
      let done = this.knockedBy.get(u.id);
      if (p.groupId === undefined || !done?.has(p.groupId)) {
        if (p.groupId !== undefined) {
          if (!done) this.knockedBy.set(u.id, (done = new Set()));
          done.add(p.groupId);
          if (done.size > 32) done.delete(done.values().next().value as number);
        }
        // 묶음 넉백은 쏜 사람에서 대상으로 향하는 방향(가장 먼저 맞은 산탄의 비스듬한 방향이 아니라)
        const groupedOwner = p.groupId !== undefined ? this.getUnit(p.ownerId) : undefined;
        if (groupedOwner) this.applyKnockback(u, u.pos.x - groupedOwner.pos.x, u.pos.y - groupedOwner.pos.y, p.knockback, angleOf(p.vel));
        else this.applyKnockback(u, p.vel.x, p.vel.y, p.knockback, angleOf(p.vel));
      }
    }
  }

  /** 진화한 PRISM이 쏜 탄인가(복사 궁극기·소환물 탄 제외: 쏜 파이터 본인의 탄만) */
  private isEvolvedPrismShot(p: Projectile): boolean {
    if (p.creditId !== undefined) return false;
    const o = this.getUnit(p.ownerId);
    return o?.type === 'fighter' && o.evolved === true && o.fighterId === 'prism' && !p.superSourceId;
  }

  /** 진화 능력 중 투사체 적중에 붙는 것: RIVET 궁극기 둔화, HINAKO 평타 즉시 재장전 */
  private evolveOnProjectileHit(owner: Fighter, p: Projectile, u: Unit) {
    // SLUGGER: 껌 공이 처음 적을 맞히면 두 갈래로 갈라진다(최대 2개, 갈라진 공은 다시 갈라지지 않는다)
    if (owner.fighterId === 'slugger' && p.isSuper && !p.superSourceId && !p.forked) {
      p.forked = true;
      const half = (EVOLUTION_ABILITY.slugger.forkDeg * Math.PI) / 180;
      const speed = Math.hypot(p.vel.x, p.vel.y);
      const a = angleOf(p.vel);
      this.forked.push({ ...p, id: this.nextId++, pos: { ...p.pos }, vel: fromAngle(a - half, speed), hitIds: [...p.hitIds] });
      p.vel = fromAngle(a + half, speed);
      return;
    }
    if (owner.fighterId === 'rivet' && p.isSuper && !p.superSourceId && u.type === 'fighter' && u.alive) {
      const cfg = EVOLUTION_ABILITY.rivet;
      const untilTick = this.tick + secToTicks(cfg.slowSec);
      const prev = (u.slowedUntilTick ?? 0) > this.tick ? (u.slowAmount ?? 0) : 0;
      u.slowedUntilTick = Math.max(u.slowedUntilTick ?? 0, untilTick);
      u.slowAmount = Math.max(prev, cfg.slow);
      this.events.push({ type: 'slow', unitId: u.id, untilTick: u.slowedUntilTick, amount: u.slowAmount });
    } else if (owner.fighterId === 'hinako' && !p.isSuper && owner.alive) {
      const before = owner.ammo;
      owner.ammo = Math.min(owner.maxAmmo, owner.ammo + EVOLUTION_ABILITY.hinako.reloadOnHit);
      if (owner.ammo > owner.maxAmmo - EPS) owner.ammo = owner.maxAmmo;
      if (owner.ammo > before + 1e-9) this.events.push({ type: 'evolveReload', unitId: owner.id, amount: owner.ammo - before });
    }
  }

  /**
   * 연쇄(SPARK Arc Bolt): 평타 구슬이 적 first를 맞히면, first에서 맵 전체의 가장 가까운(같으면 units 순서) 다른 적을 고르고
   * (후보는 살아 있고 맞힐 수 있는 적 파이터·연습장 더미, 소환 포탑 제외, 시야·벽 무관) 그 방향으로 한 번 정한 직선으로
   * 평타와 같은 구슬(반지름·벽 반지름·속도·피해 100%, 사거리는 원래 평타 range)이 새로 날아간다. 유도 없음, 벽에 막힌다.
   * 이미 맞은 적(p.chainHit)은 건너뛰고 새 구슬도 맞히지 않는다. 최대 jumps번. 새 구슬은 일반 투사체이고 다음 틱부터 날아간다.
   */
  private chainFrom(p: Projectile, first: Unit, sourceId: EntityId) {
    const c = p.chain;
    if (!c || c.jumps <= 0 || this.over) return;
    const done = [...(p.chainHit ?? []), first.id];
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const v of this.units) {
      if (done.includes(v.id) || !isHittable(v) || v.team === p.team) continue;
      if (v.type === 'dummy' && v.ownerId !== undefined) continue;
      const d = dist(first.pos, v.pos);
      if (d >= bestD) continue;
      if (c.reach && (d > c.reach || !hasLineOfSight(this.grid, first.pos, v.pos))) continue;
      best = v;
      bestD = d;
    }
    if (!best) return;
    const speed = c.speed; // 연쇄 구슬은 항상 본래 탄속(맞은 구슬의 현재 속도를 잇지 않는다)
    const dir = angleOf({ x: best.pos.x - first.pos.x, y: best.pos.y - first.pos.y });
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: p.ownerId,
      team: p.team,
      pos: { ...first.pos },
      vel: fromAngle(dir, speed),
      radius: p.radius,
      ...(p.wallRadius !== undefined ? { wallRadius: p.wallRadius } : {}),
      damage: c.damage ?? p.damage,
      ...(c.charge !== undefined ? { charge: c.charge } : {}),
      remaining: c.reach ? c.reach + 1 : c.range,
      isSuper: p.isSuper,
      ...(p.superSourceId ? { superSourceId: p.superSourceId } : {}),
      breaksWalls: false,
      knockback: 0,
      pierce: false,
      chain: { ...c, jumps: c.jumps - 1 },
      chainHit: done,
      hitIds: [...done],
    });
    this.events.push({ type: 'chainHop', unitId: sourceId, fromId: first.id, toId: best.id, from: { ...first.pos }, to: { ...best.pos } });
  }

  /**
   * Chainer Q 사슬 피해: 양손에서 조준 지점까지 뻗은 직선 사슬 두 가닥에 닿은 적이 chainDamage를 한 번 받는다
   * (두 가닥에 다 닿아도 한 번, 벽에 가려진 적은 안 맞는다). 폭발 피해(damage)는 따로 endTick에 들어간다.
   */
  private sweepChains(l: Lob) {
    l.chainDone = true;
    const dx = l.to.x - l.from.x;
    const dy = l.to.y - l.from.y;
    const dl = Math.hypot(dx, dy) || 1;
    const px = -dy / dl;
    const py = dx / dl;
    const hands = [-1, 1].map((side) => ({ x: l.from.x + px * CHAIN_HAND_SPREAD * side, y: l.from.y + py * CHAIN_HAND_SPREAD * side }));
    for (const u of this.units) {
      if (!isHittable(u) || u.team === l.team) continue;
      if (!hands.some((h) => segmentCircle(h, l.to, u.pos, CHAIN_HALF_WIDTH + u.radius))) continue;
      if (!hasLineOfSight(this.grid, l.from, u.pos)) continue;
      this.damage(u, l.chainDamage!, l.ownerId, false);
    }
  }

  /** 불길 구역(Zone.fire) 하나를 만든다: ALEMBIC 웅덩이와 ORBIT 로켓 폭발 지점이 같이 쓴다 */
  private spawnFireZone(ownerId: EntityId, team: Team, pos: Vec2, puddle: { radius: number; duration: number; slow: number; dps: number }, isSuper: boolean, superSourceId?: FighterId) {
    this.zones.push({
      id: this.nextId++,
      type: 'zone',
      ownerId,
      team,
      pos: { ...pos },
      radius: puddle.radius,
      untilTick: this.tick + Math.max(1, secToTicks(puddle.duration)),
      slow: puddle.slow,
      dps: puddle.dps,
      fire: true,
      isSuper,
      ...(superSourceId ? { superSourceId } : {}),
    });
  }

  private stepLobs() {
    if (!this.lobs.length) return;
    const keep: Lob[] = [];
    for (const l of this.lobs) {
      if (l.slam && l.chainDamage && !l.chainDone && this.tick >= l.startTick + CHAIN_SWEEP_TICKS) this.sweepChains(l);
      if (l.stick) this.stepInk(l);
      if (this.tick < l.endTick) {
        keep.push(l);
        continue;
      }
      if (l.clay) {
        if (!this.over) this.landClay(l);
        continue;
      }
      this.events.push({ type: 'explode', pos: { ...l.to }, radius: l.aoeRadius, isSuper: l.isSuper });
      if (l.breaksWalls) this.broken.push(...breakWallsInCircle(this.grid, l.to, l.aoeRadius));
      this.fuseLevitate(l);
      for (const u of this.units) {
        if (!isHittable(u) || u.team === l.team) continue;
        if (dist(u.pos, l.to) > l.aoeRadius + u.radius) continue;
        if (l.slam && !hasLineOfSight(this.grid, l.to, u.pos)) continue; // 사슬 내려치기는 벽 너머를 못 때린다
        this.hitCharge = l.charge;
        this.damage(u, l.damage, l.ownerId, l.isSuper, l.superSourceId);
        this.hitCharge = undefined;
        const kb = this.lobKnock.get(l.id);
        if (kb && u.alive) this.applyKnockback(u, u.pos.x - l.to.x, u.pos.y - l.to.y, kb, angleOf({ x: l.to.x - l.from.x, y: l.to.y - l.from.y }));
      }
      this.lobKnock.delete(l.id);
      this.alembicHeal(l);
      if (l.splits && !this.over) keep.push(...this.splitInk(l));
      if ((l.oil || l.honey || l.drink) && !this.over) this.landBottle(l);
      if (l.puddle && !this.over) this.spawnFireZone(l.ownerId, l.team, l.to, l.puddle, l.isSuper, l.superSourceId);
    }
    this.lobs = keep;
  }

  /**
   * 진화 ALEMBIC: 평타 폭발(궁극기·복사 궁극기 제외)이 범위 안 아군 파이터(자신 제외)를 평타 피해의 healRatio만큼 회복한다.
   * 피해 계산(레벨 배율 → 진화 ×1.1)을 그대로 따른 값의 절반. 벽 무관(폭발 피해와 같다). 불길 웅덩이는 해당 없음.
   */
  private alembicHeal(l: Lob) {
    const f = this.getUnit(l.ownerId);
    if (f?.type !== 'fighter' || !f.evolved || f.fighterId !== 'alembic' || l.isSuper || l.superSourceId || l.slam) return;
    const full = Math.round(Math.round(l.damage * powerMult(f.power)) * this.evolveMult(f));
    const amount = Math.round(full * EVOLUTION_ABILITY.alembic.healRatio);
    for (const u of this.units) {
      if (u.type !== 'fighter' || !u.alive || u.team !== l.team || u.id === f.id) continue;
      if (dist(u.pos, l.to) > l.aoeRadius + u.radius) continue;
      this.heal(u, amount, f.id);
    }
  }

  /**
   * 진화 FUSE: 자기 폭탄(평타·궁극기 lob)의 폭발 범위에 자신이 들어 있으면(피해는 원래 아군이라 없다) 폭발 중심 반대 방향
   * (겹치면 바라보는 방향)으로 sec초 공중부양 이동. 'leap' 행동이라 떠 있는 동안 맞힐 수 없다. 이미 공중이면 무시.
   * 평타 폭탄 distance칸, 궁극기 폭탄 distanceSuper칸. 착지는 점프와 같은 보정(findLanding).
   */
  private fuseLevitate(l: Lob) {
    const f = this.getUnit(l.ownerId);
    if (f?.type !== 'fighter' || !f.evolved || f.fighterId !== 'fuse' || l.superSourceId || l.slam) return;
    if (!isHittable(f) || f.action?.kind === 'leap') return;
    if (dist(f.pos, l.to) > l.aoeRadius + f.radius) return;
    const cfg = EVOLUTION_ABILITY.fuse;
    const away = dist(f.pos, l.to) > 0.05 ? angleOf({ x: f.pos.x - l.to.x, y: f.pos.y - l.to.y }) : f.facing;
    const d = l.isSuper ? cfg.distanceSuper : cfg.distance;
    const from = { ...f.pos };
    const to = this.findLanding(from, { x: from.x + Math.cos(away) * d, y: from.y + Math.sin(away) * d }, f.radius);
    const ticks = Math.max(1, secToTicks(cfg.sec));
    f.action = { kind: 'leap', from, to, startTick: this.tick, endTick: this.tick + ticks };
    f.moving = false;
    f.inBush = false;
    this.events.push({ type: 'levitate', unitId: f.id, from, to, startTick: this.tick, endTick: this.tick + ticks, center: { ...l.to }, isSuper: l.isSuper });
  }

  // ───────────── TREMOR ─────────────

  /** 내 주위 원형 타격(벽 너머도 맞는다) */
  private quake(f: Fighter, radius: number, damage: number, isSuper: boolean, superSourceId?: FighterId) {
    this.markCombat(f);
    this.events.push({ type: 'quake', unitId: f.id, pos: { ...f.pos }, radius, isSuper });
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || dist(u.pos, f.pos) > radius + u.radius) continue;
      this.damage(u, damage, f.id, isSuper, superSourceId);
    }
  }

  /** CHAINER가 복사한 큰북·새의 출처(시전자 id → 원래 파이터) */
  private readonly drumSource = new Map<EntityId, FighterId | undefined>();

  private startDrum(f: Fighter, spec: ShotSpec) {
    if (!spec.drum) return;
    f.drumUntilTick = this.tick + Math.max(1, secToTicks(spec.drum.pullSec));
    this.drumSource.set(f.id, spec.superSourceId);
    this.events.push({ type: 'drumStart', unitId: f.id, untilTick: f.drumUntilTick, radius: spec.drum.radius });
  }

  /** 끌어당기는 동안: 범위 안 적은 시전자 앞까지 끌려온다(벽에는 막힌다). 궁극기 피해가 있으면 끝나는 틱에 한 번 친다(지금은 0) */
  private stepDrum(f: Fighter) {
    const src = this.drumSource.get(f.id);
    const s = getFighter(src ?? 'tremor').super;
    const d = s.drum ?? getFighter('tremor').super.drum!;
    if (this.tick >= f.drumUntilTick!) {
      f.drumUntilTick = undefined;
      if (s.damage > 0) this.quake(f, d.radius, s.damage, true, src);
      return;
    }
    for (const u of this.units) {
      if (!isHittable(u) || u.team === f.team || dist(u.pos, f.pos) > d.radius + u.radius) continue;
      this.pullUnit(u, { x: f.pos.x, y: f.pos.y, gap: f.radius + u.radius + 0.1, speed: d.speed }, f.drumUntilTick! - 1);
    }
  }

  private pullUnit(u: Unit, pull: PullTo, untilTick: number) {
    if (this.over || this.immovable(u)) return;
    const k: KnockState = { vx: 0, vy: 0, untilTick, pull };
    if (u.type === 'fighter') {
      this.interruptForKnock(u);
      u.action = { kind: 'knockback', ...k };
      u.moving = false;
    } else (u as SimDummy).knock = k;
  }

  /** 밀리지도 끌리지도 않는 상태·유닛 */
  private immovable(u: Unit): boolean {
    if (u.type === 'fighter') return isUnstoppable(u) || u.action?.kind === 'dash' || u.action?.kind === 'pull';
    return this.isSentry(u) || u.behavior === 'cabinet';
  }

  /** 넉백·끌어당김이 시작될 때 하던 행동을 끊는다. 쏘던 연사는 이어진다(패치 2.10.4) */
  private interruptForKnock(u: Fighter) {
    const burst = u.action?.kind === 'burst' ? u.action : u.heldBurst;
    this.breakAction(u);
    u.heldBurst = burst;
    // 벽에 붙어 있다가 밀려나면 E가 끝난다
    const kit = getFighter(u.fighterId).hookKit;
    if (kit && u.hookAttachedUntilTick !== undefined) this.endHook(u, getFighter(u.fighterId), 'interrupt', kit.skillCooldown);
  }

  // ───────────── KILN ─────────────

  /** 흙구슬: 조준 지점까지 던진다(벽을 넘는다). 떨어지면 stepLobs가 landClay를 부른다 */
  private throwClay(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const r = spec.roll;
    if (!r) return;
    const d = Math.max(LOB_MIN_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const radius = spec.projectileRadius ?? PROJECTILE_RADIUS;
    // 벽 위에는 떨어질 수 없다: 가까운 빈 곳으로
    const to = this.findLanding(f.pos, { x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d }, radius);
    const flown = dist(f.pos, to);
    this.lobs.push({
      id: this.nextId++,
      type: 'lob',
      ownerId: f.id,
      team: f.team,
      from: { ...f.pos },
      to,
      startTick: this.tick,
      endTick: this.tick + Math.max(3, Math.round((flown / spec.projectileSpeed) * TICK_RATE)),
      damage: spec.damage,
      aoeRadius: spec.aoeRadius,
      isSuper: false,
      breaksWalls: false,
      clay: { speed: r.speed, budget: Math.max(0, Math.min(r.distance, r.maxTotal - flown)), max: Math.max(0, r.maxTotal - flown), bounceBonus: r.bounceBonus, fuseTicks: secToTicks(r.fuseSec), radius },
    });
  }

  /** 반경 안 적에게 피해 한 번 + 폭발 사건 */
  private blast(at: Vec2, radius: number, damage: number, team: Team, ownerId: EntityId, isSuper: boolean, superSourceId?: FighterId) {
    this.events.push({ type: 'explode', pos: { ...at }, radius, isSuper });
    for (const u of this.units) {
      if (!isHittable(u) || u.team === team || dist(u.pos, at) > radius + u.radius) continue;
      this.damage(u, damage, ownerId, isSuper, superSourceId);
    }
  }

  /** 흙구슬이 떨어졌다: 닿은 적이 있으면 바로 터지고(진화하면 더 넓게 보고 더 세게), 아니면 굴러간다 */
  private landClay(l: Lob) {
    const c = l.clay!;
    const owner = this.getUnit(l.ownerId);
    const evolved = owner?.type === 'fighter' && !!owner.evolved && owner.fighterId === 'kiln';
    const reach = evolved ? EVOLUTION_ABILITY.kiln.landRadius : c.radius;
    if (this.units.some((u) => isHittable(u) && u.team !== l.team && dist(u.pos, l.to) <= reach + u.radius)) {
      this.blast(l.to, evolved ? reach : l.aoeRadius, evolved ? EVOLUTION_ABILITY.kiln.landDamage : l.damage, l.team, l.ownerId, false);
      return;
    }
    const dir = angleOf({ x: l.to.x - l.from.x, y: l.to.y - l.from.y });
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: l.ownerId,
      team: l.team,
      pos: { ...l.to },
      vel: fromAngle(dir, c.budget > 1e-3 ? c.speed : 0),
      radius: c.radius,
      damage: l.damage,
      remaining: c.budget,
      isSuper: false,
      breaksWalls: false,
      knockback: 0,
      pierce: false,
      clay: { untilTick: this.tick + c.fuseTicks, aoeRadius: l.aoeRadius, bounceBonus: c.bounceBonus, bonusLeft: Math.max(0, c.max - c.budget) },
      hitIds: [],
    });
  }

  /** 굴러가는 흙구슬 한 틱. 다 굴러가면 멈춰 있다가 시간이 되면 터진다 */
  private stepClay(p: Projectile): boolean {
    const c = p.clay!;
    let budget = Math.min(len(p.vel) * TICK_DT, p.remaining);
    for (let i = 0; i < 4 && budget > 1e-6; i++) {
      const a = angleOf(p.vel);
      const sweep = sweepCircle(this.grid, p.pos, { x: p.pos.x + Math.cos(a) * budget, y: p.pos.y + Math.sin(a) * budget }, p.radius, {});
      const moved = dist(p.pos, sweep.point);
      p.pos = { ...sweep.point };
      p.remaining -= moved;
      budget -= moved;
      if (!sweep.hit) break;
      p.vel = reflectOffWalls(this.grid, p.pos, p.vel, p.radius);
      const bonus = Math.min(c.bounceBonus, c.bonusLeft);
      p.remaining += bonus;
      p.clay = { ...c, bonusLeft: c.bonusLeft - bonus };
    }
    if (p.remaining <= 1e-3) p.vel = { x: 0, y: 0 };
    const touched = this.units.some((u) => isHittable(u) && u.team !== p.team && dist(u.pos, p.pos) <= p.radius + u.radius);
    if (!touched && this.tick < c.untilTick) return true;
    this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'hit' });
    this.blast(p.pos, c.aoeRadius, p.damage, p.team, p.ownerId, false);
    return false;
  }

  /** 서 있는 흙벽. 끝나거나 부서지면 원래 타일로 되돌린다 */
  private clayWalls: { untilTick: number; tiles: { x: number; y: number; tile: Tile }[] }[] = [];

  /** 흙벽 자리: 조준 방향에 수직으로 이어진 칸 중 빈 바닥·수풀이고 유닛·공·크리스탈이 없는 곳(골대에는 세울 수 있다) */
  private planWall(f: Fighter, spec: ShotSpec, dir: number, ratio: number): Vec2[] {
    const w = spec.wall!;
    const d = Math.max(1, spec.range * Math.max(0, Math.min(1, ratio)));
    const at = this.clampToMap({ x: f.pos.x + Math.cos(dir) * d, y: f.pos.y + Math.sin(dir) * d });
    const across = Math.abs(Math.cos(dir)) > Math.abs(Math.sin(dir)) ? { x: 0, y: 1 } : { x: 1, y: 0 };
    const out: Vec2[] = [];
    for (let i = 0; i < w.tiles; i++) {
      const k = i - (w.tiles - 1) / 2;
      const t = { x: Math.floor(at.x) + across.x * k, y: Math.floor(at.y) + across.y * k };
      if (this.wallSpotFree(t.x, t.y)) out.push(t);
    }
    return out;
  }

  private wallSpotFree(tx: number, ty: number): boolean {
    const tile = this.grid.get(tx, ty);
    if (tile !== Tile.Floor && tile !== Tile.Bush) return false;
    const touches = (p: Vec2, r: number) => {
      const dx = p.x - Math.max(tx, Math.min(p.x, tx + 1));
      const dy = p.y - Math.max(ty, Math.min(p.y, ty + 1));
      return dx * dx + dy * dy < r * r;
    };
    for (const u of this.units) {
      if (!u.alive) continue;
      if (touches(u.pos, u.radius)) return false;
      // 뛰어 오는 중이면 내려앉을 자리도 비워 둔다
      if (u.type === 'fighter' && (u.action?.kind === 'leap' || u.action?.kind === 'cageLeap' || u.action?.kind === 'reel') && touches(u.action.to, u.radius)) return false;
    }
    if (this.ball && touches(this.ball.pos, BALL_RADIUS)) return false;
    if (this.crystals.some((c) => touches(c.pos, CRYSTAL_RADIUS))) return false;
    // 부활 자리·크리스탈이 나오는 자리는 막지 않는다
    const keep = [...this.grid.teamSpawns[0], ...this.grid.teamSpawns[1], ...this.grid.crystalSpawns, ...(this.grid.ballSpawn ? [this.grid.ballSpawn] : [])];
    return !keep.some((p) => touches(p, 0.5));
  }

  private buildWall(f: Fighter, spec: ShotSpec, spots: Vec2[]) {
    const untilTick = this.tick + secToTicks(spec.wall!.durationSec);
    this.clayWalls.push({ untilTick, tiles: spots.map((t) => ({ ...t, tile: this.grid.get(t.x, t.y) })) });
    for (const t of spots) this.grid.set(t.x, t.y, Tile.Wall);
    this.events.push({ type: 'wallsBuilt', unitId: f.id, tiles: spots.map((t) => ({ ...t })), untilTick });
  }

  /** 틱 끝: 스킬에 부서진 흙벽과 시간이 다 된 흙벽을 원래 타일로 되돌린다(all = 모두 치운다) */
  private stepClayWalls(all = false) {
    if (!this.clayWalls.length) return;
    const hit = new Set(this.broken.map((t) => `${t.x},${t.y}`));
    const cleared: { x: number; y: number; tile: number }[] = [];
    const smashed: { x: number; y: number; tile: number }[] = [];
    for (const w of this.clayWalls) {
      const over = all || this.tick >= w.untilTick;
      w.tiles = w.tiles.filter((t) => {
        const broken = hit.has(`${t.x},${t.y}`);
        if (!broken && !over) return true;
        this.grid.set(t.x, t.y, t.tile);
        (broken ? smashed : cleared).push({ ...t });
        return false;
      });
    }
    this.clayWalls = this.clayWalls.filter((w) => w.tiles.length);
    if (smashed.length) {
      const gone = new Set(smashed.map((t) => `${t.x},${t.y}`));
      this.broken = this.broken.filter((t) => !gone.has(`${t.x},${t.y}`));
      this.events.push({ type: 'wallsCleared', tiles: smashed, broken: true });
    }
    if (cleared.length) this.events.push({ type: 'wallsCleared', tiles: cleared, broken: false });
  }

  // ───────────── BELLOWS ─────────────

  /** count발을 width 폭에 나란히. 시작 자리가 벽에 막히면 벽 앞까지만 벌린다 */
  private fireParallel(f: Fighter, spec: ShotSpec, dir: number) {
    const group = this.nextGroup++;
    const gap = spec.parallelWidth! / spec.count;
    const px = -Math.sin(dir);
    const py = Math.cos(dir);
    for (let i = 0; i < spec.count; i++) {
      const off = (i - (spec.count - 1) / 2) * gap;
      this.spawnShot(f, spec, dir, 0, 1, group);
      const p = this.projectiles[this.projectiles.length - 1]!;
      p.pos = { ...sweepCircle(this.grid, f.pos, { x: f.pos.x + px * off, y: f.pos.y + py * off }, p.radius, {}).point };
      this.born.get(p.id)!.shot.pos = { ...p.pos };
    }
  }

  private castGale(f: Fighter, spec: ShotSpec, dir: number) {
    if (!spec.gale) return;
    this.projectiles.push({
      id: this.nextId++,
      type: 'projectile',
      ownerId: f.id,
      team: f.team,
      pos: { ...f.pos },
      vel: fromAngle(dir, spec.projectileSpeed),
      radius: SUPER_PROJECTILE_RADIUS,
      damage: spec.damage,
      remaining: spec.range,
      isSuper: true,
      ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
      breaksWalls: false,
      knockback: spec.knockback,
      pierce: true,
      gale: { dir, width: spec.gale.width, ...(f.evolved && f.fighterId === 'bellows' ? { wallStun: EVOLUTION_ABILITY.bellows.wallStunSec } : {}) },
      hitIds: [],
    });
  }

  /** 바람 띠 한 틱: 이번 틱에 쓸고 지나간 직사각형에 닿은 적을 한 번씩 맞히고 진행 방향으로 민다(벽 무시) */
  private stepGale(p: Projectile): boolean {
    const g = p.gale!;
    const step = Math.min(len(p.vel) * TICK_DT, p.remaining);
    const c = Math.cos(g.dir);
    const s = Math.sin(g.dir);
    for (const u of this.units) {
      if (!isHittable(u) || u.team === p.team || p.hitIds.includes(u.id)) continue;
      const dx = u.pos.x - p.pos.x;
      const dy = u.pos.y - p.pos.y;
      const along = dx * c + dy * s;
      if (along < -u.radius || along > step + u.radius || Math.abs(dy * c - dx * s) > g.width / 2 + u.radius) continue;
      p.hitIds.push(u.id);
      this.damage(u, p.damage, p.ownerId, true, p.superSourceId);
      if (u.alive) this.applyKnockback(u, c, s, p.knockback, g.dir, g.wallStun);
    }
    p.pos = { x: p.pos.x + c * step, y: p.pos.y + s * step };
    p.remaining -= step;
    if (p.remaining > 1e-3) return true;
    this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'range' });
    return false;
  }

  // ───────────── BEACON ─────────────

  /** 빛 세 줄기: 조준한 거리에서 한 점으로 모인다 */
  private fireConverge(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    const meet = Math.max(CONVERGE_MIN_DIST, spec.range * Math.max(0, Math.min(1, ratio)));
    const group = this.nextGroup++;
    for (let i = 0; i < spec.count; i++) {
      this.spawnShot(f, spec, dir, 0, 1, group);
      const p = this.projectiles[this.projectiles.length - 1]!;
      p.curve = { base: dir, side: i - (spec.count - 1) / 2, amp: spec.converge!.amp * Math.min(1, meet / 4), dist: meet, s: 0 };
      this.born.get(p.id)!.shot.curve = p.curve;
    }
  }

  /** 이번 틱의 속도를 곡선에 맞춘다. 앞으로 나아가는 속도는 모두 같아서 같은 순간에 모인다 */
  private steerCurve(p: Projectile, range: number, speed: number) {
    const c = p.curve!;
    const step = Math.min(speed * TICK_DT, range - c.s);
    const s2 = c.s + step;
    const side = convergeOffset(c, s2) - convergeOffset(c, c.s);
    const cos = Math.cos(c.base);
    const sin = Math.sin(c.base);
    p.vel = { x: (cos * step - sin * side) / TICK_DT, y: (sin * step + cos * side) / TICK_DT };
    p.curve = { ...c, s: s2 };
    // 옆으로 돌아가는 만큼 길어진 길도 갈 수 있게: 남은 거리는 앞으로 나아간 거리로 센다
    p.remaining = Math.hypot(step, side) + Math.max(0, range - s2);
  }

  private castBird(f: Fighter, spec: ShotSpec, dir: number) {
    const b = spec.bird;
    if (!b) return;
    const id = this.nextId++;
    f.birdId = id;
    f.birdUntilTick = this.tick + secToTicks(b.controlSec);
    this.projectiles.push({
      id,
      type: 'projectile',
      ownerId: f.id,
      team: f.team,
      pos: { ...f.pos },
      vel: fromAngle(dir, spec.projectileSpeed),
      radius: b.radius,
      damage: spec.damage,
      remaining: spec.projectileSpeed * b.controlSec,
      isSuper: true,
      ...(spec.superSourceId ? { superSourceId: spec.superSourceId } : {}),
      breaksWalls: true,
      knockback: 0,
      pierce: false,
      bird: { untilTick: f.birdUntilTick, aoeRadius: spec.aoeRadius },
      hitIds: [],
    });
  }

  private birdOf(f: Fighter): Projectile | undefined {
    return f.birdId === undefined ? undefined : this.projectiles.find((p) => p.id === f.birdId);
  }

  /** 새가 터진다: 새 크기만큼만 피해 + 닿은 벽 파괴(BIRD_WALL_REACH만큼 더 본다), 본체는 다시 움직인다 */
  private burstBird(p: Projectile) {
    this.projectiles = this.projectiles.filter((x) => x !== p);
    this.endBird(p);
    if (this.over) return;
    this.broken.push(...breakWallsInCircle(this.grid, p.pos, p.bird!.aoeRadius + BIRD_WALL_REACH));
    this.blast(p.pos, p.bird!.aoeRadius, p.damage, p.team, p.ownerId, true, p.superSourceId);
  }

  private endBird(p: Projectile) {
    this.events.push({ type: 'projectileEnd', id: p.id, pos: { ...p.pos }, reason: 'hit' });
    const f = this.getUnit(p.ownerId);
    if (f?.type === 'fighter' && f.birdId === p.id) {
      f.birdId = undefined;
      f.birdUntilTick = undefined;
    }
  }

  /** 조종: 이동 입력 쪽으로 방향을 돌린다. 마음대로 터뜨릴 수는 없다. 본체가 기절·넉백을 맞아도 터진다 */
  private controlBird(f: Fighter, input: FighterInput | undefined) {
    const p = this.birdOf(f);
    if (!p) {
      f.birdId = undefined;
      f.birdUntilTick = undefined;
      return;
    }
    if (this.hardCc(f)) {
      this.burstBird(p);
      return;
    }
    const move = input ? clampLen(input.move, 1) : { x: 0, y: 0 };
    if (len(move) > 0.05) {
      const speed = len(p.vel);
      const a = angleOf(p.vel);
      const turn = (getFighter(p.superSourceId ?? 'beacon').super.bird!.turnDeg * Math.PI * TICK_DT) / 180;
      p.vel = fromAngle(a + Math.max(-turn, Math.min(turn, angleDiff(angleOf(move), a))), speed);
    }
    f.facing = angleOf({ x: p.pos.x - f.pos.x, y: p.pos.y - f.pos.y });
  }

  /** 새 한 틱: 적·벽에 닿거나 시간이 다 되면 터진다 */
  private stepBird(p: Projectile): boolean {
    const step = len(p.vel) * TICK_DT;
    const a = angleOf(p.vel);
    const to = { x: p.pos.x + Math.cos(a) * step, y: p.pos.y + Math.sin(a) * step };
    const sweep = sweepCircle(this.grid, p.pos, to, p.radius, {});
    const from = p.pos;
    p.pos = { ...sweep.point };
    p.remaining = Math.max(0, p.remaining - step);
    const touched = this.units.find((u) => isHittable(u) && u.team !== p.team && segmentCircle(from, p.pos, u.pos, p.radius + u.radius));
    if (touched) {
      // 폭발이 새 크기뿐이라, 스쳐 지나간 틱에도 맞도록 가장 가까웠던 자리에서 터뜨린다
      const dx = p.pos.x - from.x;
      const dy = p.pos.y - from.y;
      const k = Math.max(0, Math.min(1, ((touched.pos.x - from.x) * dx + (touched.pos.y - from.y) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
      p.pos = { x: from.x + dx * k, y: from.y + dy * k };
    }
    if (!touched && !sweep.hit && this.tick < p.bird!.untilTick) return true;
    this.birdBursts.push(p);
    return false;
  }

  /** 이번 틱에 터질 새(투사체 목록을 도는 중에는 목록을 바꾸지 않는다) */
  private birdBursts: Projectile[] = [];

  // ───────────── COG ─────────────

  /** 톱니가 적을 맞혔다: 맞은 자리에서 고르게 갈라진다(2개면 좌우 직각, 6개면 60도 간격). 맞은 적은 다시 맞히지 않는다 */
  private makeGears(p: Projectile, g: NonNullable<AttackDef['gears']>, count: number, hitId: EntityId): Projectile[] {
    const base = angleOf(p.vel) + Math.PI / 2;
    return Array.from({ length: count }, (_, i) => ({
      id: this.nextId++,
      type: 'projectile' as const,
      ownerId: p.ownerId,
      team: p.team,
      pos: { ...p.pos },
      vel: fromAngle(base + (i * Math.PI * 2) / count, g.speed),
      radius: g.radius,
      damage: g.damage,
      remaining: g.range,
      isSuper: false,
      breaksWalls: false,
      knockback: 0,
      pierce: false,
      gear: true as const,
      fragment: true as const,
      hitIds: [hitId],
    }));
  }

  private readonly gearShots = new Map<EntityId, { gears: NonNullable<AttackDef['gears']>; count: number }>();

  /** 선딜이 끝난 새 파이터 평타 / 선딜 없는 평타의 발사 */
  private fireCast(f: Fighter, spec: ShotSpec, dir: number, ratio: number) {
    if (spec.kind === 'thrust') this.thrust(f, spec, dir);
    else if (spec.kind === 'quake') this.quake(f, spec.range, spec.damage, false);
    else if (spec.kind === 'roll') this.throwClay(f, spec, dir, ratio);
    else if (spec.kind === 'converge') this.fireConverge(f, spec, dir, ratio);
    else if (spec.parallelWidth) this.fireParallel(f, spec, dir);
    else {
      this.fireSpread(f, spec, dir);
      if (spec.gears) this.gearShots.set(this.projectiles[this.projectiles.length - 1]!.id, { gears: spec.gears, count: (f.cogStage ?? 0) >= 3 ? spec.gears.countMax : spec.gears.count });
    }
  }

  // ───────────── 피해·넉백·충전·회복·부활 ─────────────

  /** 피해 적중 1회분 궁극기 충전(기본 공격·궁극기 모두). 1이 되는 순간 superReady */
  private chargeFromHit(f: Fighter) {
    this.addSuperCharge(f, attackDefOf(f).attack.superChargePerHit);
  }

  /** 궁극기 한 번 쓰기: 진화 SKID는 모아 둔 것이 앞으로 나온다 */
  private spendSuper(f: Fighter) {
    f.superCharge = f.superStock ?? 0;
    f.superStock = undefined;
  }

  /** 이 파이터의 이번 궁극기 피해로 더 채울 수 있는 게이지(SuperDef.chargeCap) */
  private readonly chargeLeft = new Map<EntityId, number>();

  private addSuperCharge(f: Fighter, amount: number) {
    if (this.over) return;
    const over = f.superCharge + amount * superChargeMult(f) - 1;
    if (over > 0 && f.evolved && f.fighterId === 'skid' && (f.superStock ?? 0) < 1) {
      f.superStock = Math.min(1, (f.superStock ?? 0) + over);
      if (f.superStock >= 1 - EPS) {
        f.superStock = 1;
        if (f.superCharge >= 1) this.events.push({ type: 'superReady', unitId: f.id });
      }
    }
    if (f.superCharge >= 1) return;
    f.superCharge = Math.min(1, f.superCharge + amount * superChargeMult(f));
    if (f.superCharge >= 1 - EPS) {
      f.superCharge = 1;
      this.events.push({ type: 'superReady', unitId: f.id });
    }
  }

  /** scaleByPower=false: 대상 최대 체력 비율로 정해진 피해(Chainer W)는 캐릭터 레벨 배율을 또 곱하지 않는다 */
  /** 다음 피해가 조건부 추가 피해(치명타 표시)를 받았는가. damage()가 읽고 지운다 */
  private nextHitCrit = false;
  /** 골렘의 내리치기 동안 true: 소환한 파이터의 궁극기 충전을 막는다 */
  private suppressCharge = false;

  /** 피해를 입힌 쪽이 진화한 파이터(소환물이면 소유자)면 EVOLUTION_DAMAGE_MULT, 아니면 1 */
  private evolveMult(src: Unit | undefined): number {
    const owner = src?.type === 'dummy' && src.ownerId !== undefined ? this.getUnit(src.ownerId) : src;
    // 진화: 공통 ×1.1. BASTION(진화)이 수풀에 있으면 거기에 ×1.1을 한 번 더
    return owner?.type === 'fighter' && owner.evolved ? EVOLUTION_DAMAGE_MULT * evolveExtraDamageMult(owner) : 1;
  }

  private damage(u: Unit, amount: number, sourceId: EntityId, isSuper: boolean, superSourceId?: FighterId, scaleByPower = true): number {
    if (!isHittable(u) || amount <= 0 || this.over) return 0;
    // 캐릭터 레벨: 모든 피해(공격·궁극기·폭탄·지대)에 같은 배율
    const src = this.getUnit(sourceId);
    // KINGER: 표식이 있는 적이면 터뜨린다(추가 피해·감속·회복). 변신해서 빼앗은 공격은 제외
    const pop = src?.type === 'fighter' && src.fighterId === 'kinger' && !src.morph && u.mark?.by === src.id && u.mark.untilTick > this.tick;
    if (pop) {
      const bonus = getFighter('kinger').soulKit!.mark.bonus;
      amount += scaleByPower ? bonus : (bonus * powerMult(src.power));
      u.mark = undefined;
    }
    if (scaleByPower && src?.type === 'fighter' && src.power && src.power > 1) amount = Math.round(amount * powerMult(src.power));
    // 진화: 레벨 배율 뒤에 모든 피해 ×1.1(대상 최대 체력 비례분 포함. 비례분의 대상 체력은 진화 후 u.maxHp 그대로)
    amount = Math.round(amount * this.evolveMult(src) * this.cageBonusMult(src, u) * this.arcadeMult(this.damageOrigin ?? src) * (src?.type === 'fighter' && src.drink ? 1 + src.drink.bonus : 1) * (u.guilty && src?.team === u.guilty.team ? 1 + u.guilty.bonus : 1));
    // BASTION 방패: 받는 피해 감소(레벨 배율을 먼저 곱한 뒤 줄인다. 화면의 피해 숫자도 줄어든 값)
    if (u.type === 'fighter' && (u.damageReduceUntilTick ?? 0) > this.tick) amount = Math.round(amount * (1 - (u.damageReduceAmount ?? 0)));
    if (u.type === 'fighter' && u.evolved) {
      // 진화 TREMOR 큰북 / 진화 BEACON 새 조종 중: 받는 피해 감소
      if (u.fighterId === 'tremor' && u.drumUntilTick !== undefined) amount = Math.round(amount * (1 - EVOLUTION_ABILITY.tremor.damageReduce));
      if (u.fighterId === 'kettle' && rageStacks(u.heat) >= 5) amount = Math.round(amount * (1 - EVOLUTION_ABILITY.kettle.damageReduce));
      if (u.fighterId === 'beacon' && u.birdId !== undefined) amount = Math.round(amount * (1 - EVOLUTION_ABILITY.beacon.damageReduce));
    }
    if (amount <= 0) return 0;
    const dealt = Math.min(u.hp, amount);
    u.hp = Math.max(0, u.hp - amount);
    u.lastCombatTick = this.tick;
    if (dealt > 0 && src && src.team !== u.team) {
      this.hurtTick.set(u.id, this.tick);
      if (src.type === 'fighter') this.addHeat(src, dealt);
      if (u.type === 'fighter') this.addHeat(u, dealt);
      if (src.type === 'fighter' && src.fighterId === 'kinger') this.soulCredit.set(`${src.id}:${u.id}`, this.tick);
    }
    if (pop) {
      const mk = getFighter('kinger').soulKit!.mark;
      this.events.push({ type: 'markPop', unitId: sourceId, targetId: u.id, pos: { ...u.pos } });
      if (u.hp > 0) this.applySlow(u, mk.slowSec, mk.slow);
      this.heal(src as Fighter, Math.round(dealt * mk.heal));
    }
    // 소환물(골렘·포탑)을 때려서는 궁극기가 차지 않고, 소환물이 때려서도 차지 않는다
    if (dealt > 0 && src?.type === 'fighter' && !this.suppressCharge && !this.isSummon(u)) {
      if (this.hitCharge !== undefined) this.addSuperCharge(src, this.hitCharge);
      else if (isSuper && getFighter(superSourceId ?? src.fighterId).super.chargeCap !== undefined) {
        const left = this.chargeLeft.get(src.id) ?? 0;
        const add = Math.min(left, attackDefOf(src).attack.superChargePerHit);
        this.chargeLeft.set(src.id, left - add);
        this.addSuperCharge(src, add);
      } else this.chargeFromHit(src);
    }
    // 패치 1.0.1: 탱커(11레벨 기준 체력 10000 이상)는 피해를 입을 때마다 궁극기 게이지가 조금 찬다(자기 평타 적중 충전의 30%)
    if (dealt > 0 && u.type === 'fighter' && u.hp > 0 && isTankByHp(u.fighterId)) this.addSuperCharge(u, getFighter(u.fighterId).attack.superChargePerHit * TANK_SUPER_RATIO);
    // 흡혈: 실제로 깎은 체력의 비율만큼 공격한 파이터 회복
    if (src?.type === 'fighter' && src.alive) {
      const sdef = superSourceId || isSuper ? getFighter(superSourceId ?? src.fighterId) : attackDefOf(src);
      const ls = isSuper ? sdef.super.lifesteal : sdef.attack.lifesteal;
      if (ls && ls > 0 && dealt > 0) this.heal(src, Math.round(dealt * ls));
    }
    const killed = u.hp <= 0;
    const crit = this.nextHitCrit;
    this.nextHitCrit = false;
    this.events.push({ type: 'hit', targetId: u.id, sourceId, damage: amount, pos: { ...u.pos }, isSuper, killed, ...(crit ? { crit: true as const } : {}) });
    if (killed) this.kill(u, sourceId);
    // 진화 DOZE: 잠든 적이 처음 받는 피해에 덧붙는다(부가 피해라 궁극기는 안 찬다)
    const by = u.sleep?.bonusBy;
    if (by !== undefined && dealt > 0 && u.hp > 0 && u.sleep!.untilTick > this.tick && src && src.team !== u.team) {
      u.sleep = { untilTick: u.sleep!.untilTick };
      const kept = this.suppressCharge;
      this.suppressCharge = true;
      this.nextHitCrit = true;
      this.damage(u, EVOLUTION_ABILITY.doze.sleepBonus, by, false);
      this.suppressCharge = kept;
    }
    return dealt;
  }

  /** 진화 REAPER: 적(파이터·연습장 더미, 소환물 제외)을 처치하면 체력 healOnKill 회복. 소환물이 처치해도 주인이 받는다 */
  private evolveOnKill(victim: Unit, sourceId: EntityId) {
    if (this.isSummon(victim)) return;
    const src = this.getUnit(sourceId);
    const killer = src?.type === 'dummy' && src.ownerId !== undefined ? this.getUnit(src.ownerId) : src;
    if (killer?.type !== 'fighter' || !killer.evolved || killer.fighterId !== 'reaper' || killer.team === victim.team) return;
    this.heal(killer, EVOLUTION_ABILITY.reaper.healOnKill);
  }

  /** 죽거나 부활할 때: 원소·은신·속박·둔화·처형 상태를 모두 지운다 */
  private clearQueenState(u: Fighter) {
    u.element = undefined;
    u.skillWindowUntil = undefined;
    if (u.stealthUntilTick !== undefined) {
      u.stealthUntilTick = undefined;
      this.events.push({ type: 'stealth', unitId: u.id, on: false });
    }
    u.rootedUntilTick = undefined;
    u.speedBoostUntilTick = undefined;
    u.slowedUntilTick = undefined;
    u.slowAmount = undefined;
    u.caskSecondUntilTick = undefined;
    u.spinUntilTick = undefined;
    u.spinNextTick = undefined;
    u.damageReduceUntilTick = undefined;
    u.damageReduceAmount = undefined;
    u.bufferedAttack = undefined;
    u.execUntilTick = undefined;
    u.dashPath = undefined;
    // VELIKA: 갈고리·강화 평타·R 직후 Q2 상태
    u.hookAttachedUntilTick = undefined;
    u.hookAnchor = undefined;
    u.hookReadyTick = undefined;
    u.empowerUntilTick = undefined;
    u.empowerLeft = undefined;
    u.cageQ2 = undefined;
    u.sweep = undefined;
    u.heldBurst = undefined;
    // MITE: 죽거나 부활하면 머리가 다시 있다(이미 던진 머리 개체는 남아 있을 수 있다)
    u.headless = undefined;
    u.drumUntilTick = undefined;
    // KINGER·MASQUE
    if (u.morph) this.endMorph(u);
    u.soulNext = undefined;
    u.soulCharge = undefined;
    u.finale = undefined;
    u.magReadyTick = undefined;
    u.flame = undefined;
    u.heat = undefined;
    u.slip = undefined;
    // BEACON: 본체가 쓰러지면 새는 터지지 않고 사라진다
    const bird = this.birdOf(u);
    if (bird) {
      this.projectiles = this.projectiles.filter((p) => p !== bird);
      this.endBird(bird);
    }
    u.birdId = undefined;
    u.birdUntilTick = undefined;
  }

  /** 연쇄 구슬(원래 평타 구슬만, 연쇄 중인 구슬 제외)이 내 포탑에 닿는가: SPARK 자기 포탑 치유 */
  private isOwnSentryTarget(p: Projectile, u: Unit): boolean {
    return !!p.chain && (p.chainHit?.length ?? 0) === 0 && u.team === p.team && this.isSentry(u) && (u as SimDummy).ownerId === (p.creditId ?? p.ownerId);
  }

  /** 소환물(포탑) 치유: 최대 체력을 넘지 않는다. 사건은 기존 heal */
  private healDummy(u: SimDummy, amount: number, sourceId: EntityId) {
    if (!u.alive || amount <= 0 || this.over) return;
    const healed = Math.min(amount, u.maxHp - u.hp);
    if (healed <= 0) return;
    u.hp += healed;
    this.events.push({ type: 'heal', targetId: u.id, amount: healed, pos: { ...u.pos }, sourceId });
  }

  private heal(u: Fighter, amount: number, sourceId: EntityId = u.id) {
    if (!u.alive || amount <= 0 || this.over) return;
    const healed = Math.min(amount, u.maxHp - u.hp);
    if (healed <= 0) return;
    u.hp += healed;
    this.events.push({ type: 'heal', targetId: u.id, amount: healed, pos: { ...u.pos }, sourceId });
  }

  private kill(u: Unit, sourceId: EntityId) {
    u.alive = false;
    u.mark = undefined;
    this.passVerdict(u);
    this.clearTreats(u);
    const fighterId = u.type === 'fighter' ? u.fighterId : undefined;
    u.respawnTick = this.isSummon(u) ? GOLEM_NEVER : this.tick + (u.type === 'fighter' ? FIGHTER_RESPAWN_TICKS : DUMMY_RESPAWN_TICKS);
    if (u.type === 'fighter') {
      u.action = null;
      u.moving = false;
      u.chainSkillPhase = undefined;
      u.chainSkillUntilTick = undefined;
      if (getFighter(u.fighterId).chainKit && u.copiedSuperId) {
        u.copiedSuperId = undefined;
        u.copiedSuperExpiresTick = undefined;
        u.superCharge = 0;
      }
      u.stunnedUntilTick = undefined;
      this.clearQueenState(u);
      if (u.fighterId === 'cog') u.cogStage = cogRestartStage(u);
    } else {
      (u as SimDummy).knock = null;
    }
    this.events.push({ type: 'death', unitId: u.id, pos: { ...u.pos } });
    this.dropSouls(u, fighterId);
    if (u.type === 'dummy' && u.behavior === 'head') this.headDied(u);
    if (u.type === 'dummy' && u.behavior === 'cabinet' && u.ownerId !== undefined) this.events.push({ type: 'cabinetBroken', cabinetId: u.id, unitId: u.ownerId, pos: { ...u.pos } });
    this.dropCages(u);
    this.evolveOnKill(u, sourceId);
    if (u.type === 'fighter') this.dropCrystals(u);
    if (this.ball?.carrierId === u.id) this.dropBall(u);
    this.scoreKo(u, sourceId);
  }

  /**
   * (dirX, dirY) 방향으로 distance 타일만큼 KNOCKBACK_TICKS 동안 밀어낸다.
   * 같은 틱에 여러 번 맞으면(산탄 여러 발) 방향은 맞은 방향들의 합, 거리는 가장 긴 값 하나만 적용한다.
   * 돌진 중인 파이터는 밀리지 않는다. 방향 벡터가 0이면 fallbackDir(라디안) 방향.
   */
  private applyKnockback(u: Unit, dirX: number, dirY: number, distance: number, fallbackDir: number, wallStun?: number) {
    if (!isHittable(u) || distance <= 0 || this.over) return;
    // 돌진 중·VELIKA의 끌려가기(외부 이동)와 설치된 포탑·기계는 밀리지 않는다
    if (this.immovable(u)) return;
    let l = Math.hypot(dirX, dirY);
    if (l < 1e-6) {
      dirX = Math.cos(fallbackDir);
      dirY = Math.sin(fallbackDir);
      l = 1;
    }
    let acc = this.knockAcc.get(u.id);
    if (acc) {
      acc.sx += dirX / l;
      acc.sy += dirY / l;
      acc.distance = Math.max(acc.distance, distance);
    } else {
      acc = { sx: dirX / l, sy: dirY / l, distance, fx: dirX / l, fy: dirY / l };
      this.knockAcc.set(u.id, acc);
    }
    let sl = Math.hypot(acc.sx, acc.sy);
    let ux = acc.sx;
    let uy = acc.sy;
    if (sl < 1e-6) {
      ux = acc.fx;
      uy = acc.fy;
      sl = 1;
    }
    const speed = acc.distance / (KNOCKBACK_TICKS * TICK_DT);
    const k: KnockState = { vx: (ux / sl) * speed, vy: (uy / sl) * speed, untilTick: this.tick + KNOCKBACK_TICKS, ...(wallStun ? { wallStun } : {}) };
    if (u.type === 'fighter') {
      this.interruptForKnock(u);
      u.action = { kind: 'knockback', ...k };
      u.moving = false;
    } else {
      (u as SimDummy).knock = k;
    }
  }

  /** 넉백 이동: 맞은 다음 틱부터 untilTick까지 매 틱 밀려나고, 그 다음 틱에 풀린다 */
  private stepKnockback(u: Unit) {
    const k = knockOf(u);
    if (!k) return;
    if (this.tick > k.untilTick) {
      if (u.type === 'fighter') {
        u.action = u.heldBurst ?? null;
        u.heldBurst = undefined;
      } else (u as SimDummy).knock = null;
      return;
    }
    if (k.wallStun && wallBlocked(this.grid, u.pos.x + k.vx * TICK_DT, u.pos.y + k.vy * TICK_DT, u.radius)) {
      // 진화 BELLOWS: 밀려나다 벽에 닿으면 기절
      const sec = k.wallStun;
      u.pos = knockMove(this.grid, u.pos, u.radius, k);
      if (u.type === 'dummy') (u as SimDummy).knock = null;
      this.stunUnit(u, sec);
      return;
    }
    u.pos = knockMove(this.grid, u.pos, u.radius, k);
  }

  private regen(u: Unit) {
    if (u.hp >= u.maxHp || this.isSummon(u)) return;
    // 진화 BASTION: 수풀에 있으면 전투 중에도 최대 체력의 regenPerSec/초 추가 회복(기본 회복과 별개)
    if (u.type === 'fighter' && bastionInBush(u)) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * EVOLUTION_ABILITY.bastion.regenPerSec * TICK_DT);
    const dummy = u.type === 'dummy';
    if (this.tick - u.lastCombatTick < (dummy ? DUMMY_REGEN_DELAY_TICKS : REGEN_DELAY_TICKS)) return;
    u.hp = Math.min(u.maxHp, u.hp + u.maxHp * (dummy ? DUMMY_REGEN_PER_SEC : REGEN_PER_SEC) * TICK_DT);
  }

  private respawn(u: Unit) {
    this.clearTreats(u);
    u.alive = true;
    u.hp = u.maxHp;
    u.pos = { ...u.spawn };
    u.facing = defaultFacing(u.team);
    u.lastCombatTick = NEVER;
    u.mark = undefined;
    this.hurtTick.delete(u.id);
    if (u.type === 'fighter') {
      u.ammo = u.maxAmmo;
      u.action = null;
      u.moving = false;
      u.chainSkillPhase = undefined;
      u.chainSkillUntilTick = undefined;
      u.chainSkillReadyTick = undefined;
      u.passiveStacks = 0;
      u.copiedSuperId = undefined;
      u.copiedSuperExpiresTick = undefined;
      u.stunnedUntilTick = undefined;
      this.clearQueenState(u);
      u.skillReadyTick = undefined;
      u.revealedUntil = 0;
      u.inBush = isInBush(this.grid, u.pos);
      u.charged = false;
      u.chargeRetried = false;
      // 부활·골 뒤 재시작 모두 처음 단계부터
      if (u.fighterId === 'cog') u.cogStage = cogRestartStage(u);
      u.hasteUntilTick = undefined;
      u.hasteMult = undefined;
      u.hasteReload = undefined;
      if (u.smashAtTick !== undefined) {
        u.smashReady = false;
        u.smashAtTick = this.tick + secToTicks(getFighter('slugger').attack.smash!.loadSec);
      }
      if (u.heavyRocketAtTick !== undefined) {
        u.heavyRocketReady = false;
        u.heavyRocketAtTick = this.tick + secToTicks(EVOLUTION_ABILITY.orbit.loadSec);
      }
    } else {
      (u as SimDummy).knock = null;
      this.resetDummyBehavior(u);
    }
    this.events.push({ type: 'respawn', unitId: u.id });
  }
}

/** COG가 쓰러지거나 재시작할 때 남는 단계: 0. 진화했고 이미 1단계 이상이었으면 1 */
function cogRestartStage(f: { evolved?: boolean; cogStage?: number }): number {
  return f.evolved ? Math.min(f.cogStage ?? 0, EVOLUTION_ABILITY.cog.keepStage) : 0;
}

/** 타일이 주는 원소(수풀 = grass, 물, 벽 = 대지). 바닥은 null(W 취소) */
export function absorbElement(tile: Tile): Element | null {
  if (tile === Tile.Bush) return 'grass';
  if (tile === Tile.Water) return 'water';
  if (tile === Tile.Wall || tile === Tile.HardWall) return 'earth';
  return null;
}

/** 대지 원소: 대상 체력이 최대 체력의 hpBelow 이하면 피해 +bonus(레벨 배율은 damage()가 이 값에 곱한다) */
/** 대지 보너스(체력이 기준 이하) 조건이 맞는가 — 맞으면 피해 숫자에 치명타 표시 */
function earthApplies(u: Unit, earth: { hpBelow: number }): boolean {
  return u.hp <= u.maxHp * earth.hpBelow;
}
function earthDamage(amount: number, u: Unit, earth: { hpBelow: number; bonus: number }): number {
  return earthApplies(u, earth) ? Math.round(amount * (1 + earth.bonus)) : amount;
}

/**
 * E 돌진이 벽을 넘을 수 있는가: 시작점에서 dir로 length만큼 가는 중심선이 벽 타일을 정확히 1개만 지나고,
 * 그 벽을 빠져나온 지점에서 진행 방향으로 0.5타일 이내에 대상(targetPos 중심)이 있어야 한다.
 */
export function canCrossThinWall(grid: Grid, from: Vec2, dir: number, length: number, targetPos: Vec2): boolean {
  const dx = Math.cos(dir);
  const dy = Math.sin(dir);
  const walls = new Map<string, { tx: number; ty: number }>();
  const n = Math.max(1, Math.ceil(length / 0.02));
  for (let i = 0; i <= n; i++) {
    const d = (length * i) / n;
    const tx = Math.floor(from.x + dx * d);
    const ty = Math.floor(from.y + dy * d);
    if (grid.blocksProjectile(tx, ty)) walls.set(`${tx},${ty}`, { tx, ty });
  }
  if (walls.size !== 1) return false;
  const { tx, ty } = [...walls.values()][0]!;
  // 그 타일을 빠져나오는 거리(슬랩 방법)
  let tExit = Infinity;
  if (Math.abs(dx) > 1e-9) tExit = Math.min(tExit, Math.max((tx - from.x) / dx, (tx + 1 - from.x) / dx));
  if (Math.abs(dy) > 1e-9) tExit = Math.min(tExit, Math.max((ty - from.y) / dy, (ty + 1 - from.y) / dy));
  const along = (targetPos.x - from.x) * dx + (targetPos.y - from.y) * dy;
  return along >= tExit - 1e-9 && along - tExit <= 0.5 + 1e-9;
}

/** probeHook 결과 */
export interface HookProbe {
  /** 사거리 안에서 붙을 수 있는 벽에 닿았는가 */
  hit: boolean;
  /** 닿은 벽 표면 위의 점(못 닿았으면 사거리 끝) */
  point: Vec2;
  /** 끌려가서 서게 되는 자리(벽 바로 앞, 몸이 벽에 닿는 곳. 닿지 않았으면 제자리) */
  dest: Vec2;
}

/**
 * VELIKA E1 갈고리 판정(순수 함수): from에서 dir 방향으로 range칸 직선을 따라 가며 처음 만나는 벽(단단한 벽·부서지는 벽·맵 끝)을 찾는다.
 * 수풀·물은 갈고리를 막지도 붙지도 않는다. 끌려가는 자리는 그 벽 앞에서 몸(반지름 r)이 벽에 닿기 직전이다(물은 지나가고, 끝난 자리가 물이면 가까운 빈 곳으로 보정).
 */
export function probeHook(grid: Grid, from: Vec2, dir: number, range: number, r: number): HookProbe {
  const dx = Math.cos(dir);
  const dy = Math.sin(dir);
  const at = (t: number): Vec2 => ({ x: from.x + dx * t, y: from.y + dy * t });
  const isWall = (t: number): boolean => grid.blocksProjectile(Math.floor(at(t).x), Math.floor(at(t).y));
  const STEP = 0.02;
  let hitT = -1;
  for (let t = 0; t <= range + 1e-9; t += STEP) {
    if (isWall(t)) {
      hitT = t;
      break;
    }
  }
  if (hitT < 0) return { hit: false, point: at(range), dest: { ...from } };
  // 표면 위의 점: 마지막으로 비어 있던 곳과 벽 안 사이를 이분한다
  let lo = Math.max(0, hitT - STEP);
  let hi = hitT;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (isWall(mid)) hi = mid;
    else lo = mid;
  }
  // 서는 자리: 벽에 닿기 직전까지(물은 무시)
  let stand = 0;
  for (let t = 0; t <= hi + 1e-9; t += STEP) {
    if (wallBlocked(grid, at(t).x, at(t).y, r)) break;
    stand = t;
  }
  return { hit: true, point: at(hi), dest: resolveCircle(grid, at(stand), r) };
}

/** KARIA 벽 폭발: 퍼지는 중인 띠와 도착 틱 */
interface WallBlast {
  ownerId: EntityId;
  team: Team;
  fixed: number;
  maxHpDamage: number;
  stunTicks: number;
  rects: Array<{ x0: number; y0: number; x1: number; y1: number; tick: number }>;
  hit: Set<EntityId>;
}
/** 띠가 솟은 뒤 닿으면 맞는 시간(틱): 옆 띠로 넘어가는 틈으로 빠져나가지 못하게 조금 남긴다 */
const WALL_BLAST_TICKS = 4;

/** 충격파 몸통 두께(타일, 진행 방향) */
const SHOCKWAVE_DEPTH = 0.5;
/** 충격파 앞면 벽 검사 표본 간격(타일) */
const SHOCKWAVE_SAMPLE = 0.25;

function circleOverlapsRect(c: Vec2, r: number, rect: { x0: number; y0: number; x1: number; y1: number }): boolean {
  const ox = c.x - Math.max(rect.x0, Math.min(rect.x1, c.x));
  const oy = c.y - Math.max(rect.y0, Math.min(rect.y1, c.y));
  return ox * ox + oy * oy <= r * r;
}

function defaultFacing(team: Team): number {
  // 세로 맵: 팀0은 아래에서 위로(−y), 팀1은 위에서 아래로(+y)
  return team === 0 ? -Math.PI / 2 : Math.PI / 2;
}

/** 넉백·끌어당김 한 틱 이동. 클라이언트 예측(net/predict.ts)도 같은 함수를 쓴다 */
export function knockMove(grid: Grid, pos: Vec2, radius: number, k: { vx: number; vy: number; pull?: PullTo }): Vec2 {
  if (!k.pull) return moveCircle(grid, pos, radius, k.vx * TICK_DT, k.vy * TICK_DT);
  const dx = k.pull.x - pos.x;
  const dy = k.pull.y - pos.y;
  const l = Math.hypot(dx, dy);
  const step = Math.min(k.pull.speed * TICK_DT, l - k.pull.gap);
  return step <= 1e-6 ? pos : moveCircle(grid, pos, radius, (dx / l) * step, (dy / l) * step);
}

/** BEACON 줄기가 앞으로 s칸 나아갔을 때 옆으로 벌어진 거리: 0 → amp → 모이는 곳(dist)에서 0 → 그대로 엇갈려 나간다 */
export function convergeOffset(c: { side: number; amp: number; dist: number }, s: number): number {
  if (s <= c.dist) return c.side * c.amp * Math.sin((Math.PI * s) / c.dist);
  return (-c.side * c.amp * Math.PI * (s - c.dist)) / c.dist;
}

function knockOf(u: Unit): KnockState | null {
  if (u.type === 'fighter') return u.action?.kind === 'knockback' ? u.action : null;
  return (u as SimDummy).knock ?? null;
}

function dedupeTiles(tiles: Vec2[]): Vec2[] {
  const seen = new Set<string>();
  const out: Vec2[] = [];
  for (const t of tiles) {
    const k = `${t.x},${t.y}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** 튕김 판정용: 반지름 r 원이 투사체를 막는 타일(벽·단단한 벽·맵 밖)과 겹치는가 */
function circleHitsProjectileWall(grid: Grid, x: number, y: number, r: number): boolean {
  for (let ty = Math.floor(y - r); ty <= Math.floor(y + r); ty++) {
    for (let tx = Math.floor(x - r); tx <= Math.floor(x + r); tx++) {
      if (!grid.blocksProjectile(tx, ty)) continue;
      const ox = x - Math.max(tx, Math.min(tx + 1, x));
      const oy = y - Math.max(ty, Math.min(ty + 1, y));
      if (ox * ox + oy * oy < r * r) return true;
    }
  }
  return false;
}

/** 원이 벽·단단한 벽·맵 끝과 겹치는가(물은 무시) */
function wallBlocked(grid: Grid, x: number, y: number, r: number): boolean {
  for (let ty = Math.floor(y - r); ty <= Math.floor(y + r); ty++) {
    for (let tx = Math.floor(x - r); tx <= Math.floor(x + r); tx++) {
      if (!grid.blocksProjectile(tx, ty)) continue;
      const dx = x - Math.max(tx, Math.min(x, tx + 1));
      const dy = y - Math.max(ty, Math.min(y, ty + 1));
      if (dx * dx + dy * dy < r * r) return true;
    }
  }
  return false;
}

/** 튕김 탐침 거리(타일). 스윕이 벽 앞 SKIN(1e-4)에서 멈추므로 그보다 충분히 크게 */
const BOUNCE_PROBE = 0.02;

/**
 * 벽에 닿은 투사체의 반사 속도. 진행 방향의 x 성분만 더 가 봐서 막히면 세로 벽(x 반전),
 * y 성분만 더 가 봐서 막히면 가로 벽(y 반전). 둘 다 막히거나(안쪽 모서리) 둘 다 안 막히면(바깥 모서리) 둘 다 반전.
 */
export function reflectOffWalls(grid: Grid, pos: Vec2, vel: Vec2, r: number): Vec2 {
  const bx = vel.x !== 0 && circleHitsProjectileWall(grid, pos.x + Math.sign(vel.x) * BOUNCE_PROBE, pos.y, r);
  const by = vel.y !== 0 && circleHitsProjectileWall(grid, pos.x, pos.y + Math.sign(vel.y) * BOUNCE_PROBE, r);
  if (bx && !by) return { x: -vel.x, y: vel.y };
  if (by && !bx) return { x: vel.x, y: -vel.y };
  return { x: -vel.x, y: -vel.y };
}
