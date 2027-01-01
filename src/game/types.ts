/**
 * 전투 시뮬레이션 공용 계약(Contract). Lead가 관리한다. 바꿔야 하면 Lead에게 먼저 보고한다.
 *
 * 좌표계: 평면 (x, y), 단위는 타일. x는 오른쪽, y는 화면 아래쪽(3D에서는 +z)으로 증가.
 * 각도: 라디안, +x 방향이 0, +y(화면 아래) 방향이 +π/2.
 * 시간: 틱(1/30초). 이 폴더(src/game/)는 DOM·Three.js를 import하지 않는다(서버에서도 실행).
 */
import type { Element, FighterId } from '../data/fighters';

export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;

export interface Vec2 {
  x: number;
  y: number;
}

export type Team = 0 | 1;
export type EntityId = number;

/** 누가 조종하는가 */
export type ControllerKind = 'player' | 'bot';

/** 연습용 더미의 행동 */
export type DummyBehavior = 'idle' | 'patrol' | 'turret' | 'golem' | 'head' | 'cabinet' | 'depot' | 'drone' | 'cup';

/** 피해를 받을 수 있는 개체의 공통 필드 */
export interface UnitBase {
  id: EntityId;
  team: Team;
  pos: Vec2;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** alive=false일 때 다시 나타나는 틱 */
  respawnTick: number;
  /** 처음 나타난 위치(부활 지점) */
  spawn: Vec2;
  /** 바라보는 방향(라디안) */
  facing: number;
  /** 마지막으로 공격하거나 맞은 틱(체력 회복 판정) */
  lastCombatTick: number;
  /** KINGER의 갈라진 표식: 누가 묻혔는가와 사라지는 틱 */
  mark?: { by: EntityId; untilTick: number };
  /** DOZE 졸음: 쌓인 칸과 사라지는 틱 */
  drowsy?: { n: number; untilTick: number };
  /** DOZE: 잠든 끝 틱(기절도 함께 걸려 있다), bonusBy = 첫 피해를 키워 줄 진화 DOZE. noDrowsyUntil 전에는 졸음이 안 쌓인다 */
  sleep?: { untilTick: number; bonusBy?: EntityId };
  noDrowsyUntil?: number;
  /** GAVEL 유죄: by = 판결한 파이터, team이 주는 피해 +bonus. 쓰러질 때까지 */
  guilty?: { by: EntityId; team: Team; bonus: number };
  /** HIVE 벌침이 붙어 있다(표시용). heal = 회복시키는 벌 */
  stung?: { untilTick: number; heal: boolean };
}

export interface Fighter extends UnitBase {
  type: 'fighter';
  fighterId: FighterId;
  controller: ControllerKind;
  /** 캐릭터 레벨(1~11). 체력·피해량 배율은 powerMult */
  power?: number;
  /** 진화한 파이터(docs/14-evolution-spec.md). 체력 +10%·피해 +10%. 스냅샷으로 모든 클라이언트에 전달된다 */
  evolved?: boolean;
  /** 진화 GRIZZLE: 궁극기를 쓴 뒤 이 틱 전까지 이동속도 +20%(렌더·클라이언트 예측용. 죽으면 지운다) */
  speedBoostUntilTick?: number;
  /** 진화 CASK: 두 번째 굴러가기를 쓸 수 있는 마감 틱(이 틱 전까지 궁극기 입력이 충전 없이 한 번 더 나간다. 첫 번째가 시작되면 켜진다) */
  caskSecondUntilTick?: number;
  /** BOOMER 회전 베기: 이 틱 전까지 도는 중(평타 불가, 이동 속도 증가) */
  spinUntilTick?: number;
  /** BOOMER 회전 베기: 다음에 베는 틱 */
  spinNextTick?: number;
  /** 진화 ORBIT: 강력 로켓이 장전돼 있다(다음 평타가 강력 로켓). 진화한 ORBIT에만 생긴다. 쓰면 false */
  heavyRocketReady?: boolean;
  /** 진화 ORBIT: 이 틱에 다음 강력 로켓이 장전된다(장전돼 있는 동안은 의미 없음). 충전 표시용 */
  heavyRocketAtTick?: number;
  /** FLINT: 다음 평타가 달궈짐 / 진화: 빗나가 한 번 되살린 상태 */
  charged?: boolean;
  chargeRetried?: boolean;
  /** VOLTA 질주: 이 틱 전까지 빨라진다. reload = 진화한 VOLTA가 준 재장전 증가 */
  hasteUntilTick?: number;
  hasteMult?: number;
  hasteReload?: boolean;
  /** SLUGGER 풀 스매시 장전됨 / 장전되는 틱(충전 표시용) */
  smashReady?: boolean;
  smashAtTick?: number;
  /** TREMOR 큰북: 이 틱에 마지막 타격. 그 전까지 주위 적을 끌어당기고 평타·궁극기를 못 쓴다 */
  drumUntilTick?: number;
  /** BEACON 새를 조종하는 중(본체는 못 움직인다): 새 투사체 id와 끝나는 틱 */
  birdId?: EntityId;
  birdUntilTick?: number;
  /** COG 태엽 단계(0~3) */
  cogStage?: number;
  /** SIZZLE 불길: 뿜기 시작한 틱, 마지막으로 뿜은 틱, 방향. tapUntil = 톡 쳤을 때 이 틱까지 저절로 뿜는다 */
  flame?: { startTick: number; lastTick: number; dir: number; aim: Aim; tapUntil?: number };
  /** KETTLE 온도 0~100 */
  heat?: number;
  /** DOZE 구름 위에서 미끄러지는 이동(길이 0~1)과 초당 바뀔 수 있는 양 */
  slip?: { x: number; y: number; turn: number };
  /** RALLY 음료를 마셨다(쓰러질 때까지): 주는 피해 +bonus, 늘어난 최대 체력 hp */
  drink?: { bonus: number; hp: number };
  /** KINGER 변신: 모습과 평타가 id의 것이 된다. free = 게이지 없이 궁극기를 쓸 수 있음 */
  morph?: { id: FighterId; startTick: number; untilTick: number; free: boolean };
  /** KINGER: 영혼을 쳤다. 하던 행동이 끝나면 이 파이터로 변신한다 */
  soulNext?: FighterId;
  /** KINGER 영혼 사출 모으는 중. lastTick = 마지막으로 누르고 있던 틱, aim = 그때 조준 */
  soulCharge?: { startTick: number; lastTick: number; aim: Aim };
  /** MASQUE: 탄창이 한꺼번에 차는 틱(가득이면 없음) */
  magReadyTick?: number;
  /** MASQUE 궁극기: 부채꼴 방향, 남은 발, 끝나는 틱, 다음 발이 나갈 수 있는 틱, 미리 누른 발 */
  finale?: { dir: number; left: number; untilTick: number; nextTick: number; queued?: { aim: Aim }; superSourceId?: FighterId };
  /** 0..maxAmmo. 소수 부분 = 다음 칸 재장전 진행도 */
  ammo: number;
  maxAmmo: number;
  /** 궁극기 게이지 0..1 */
  superCharge: number;
  /** 진화 SKID: 가득 찬 뒤 모아 두는 두 번째 궁극기(0..1) */
  superStock?: number;
  /** Chainer: 기본 공격에 쓸 사슬 원형 타격 중첩 */
  passiveStacks?: number;
  /** Chainer 콤보: E1을 쓴 뒤 E2 대기('chain') → 사슬 비행('chainFlight') → 적중 뒤 W 대기('w'). 없으면 E1 단계 */
  chainSkillPhase?: 'chain' | 'chainFlight' | 'w';
  /** E2·W 대기가 끝나는 틱(넘기면 콤보 종료) */
  chainSkillUntilTick?: number;
  /** Chainer E1 재사용 가능 틱(콤보가 끝난 뒤부터 센다) */
  chainSkillReadyTick?: number;
  /** Chainer 궁극기로 복사한 파이터. 만료 때 지운다 */
  copiedSuperId?: FighterId;
  copiedSuperExpiresTick?: number;
  /** 넉백 중에도 이어지는 연사(넉백이 끝나면 action으로 돌아간다) */
  heldBurst?: Extract<FighterAction, { kind: 'burst' }>;
  /** VELIKA E(닻 갈고리): 이 틱 전까지 벽에 붙어 있다(ATTACHED). 이동 불가·평타 가능, 이 안에 E를 누르면 E2 돌진. 없으면 붙어 있지 않다 */
  /** VELIKA 평타 선딜: fireTick에 판정. from은 매 틱 시전자 위치로 갱신(따라감), dir은 누른 순간 고정. 기절하면 취소 */
  sweep?: { fireTick: number; from: Vec2; dir: number; /** 선딜이 끝나면 근접 판정 대신 평타를 쏜다(조준 길이 비율) */ ratio?: number; knockback?: number; charged?: boolean; retried?: boolean };
  hookAttachedUntilTick?: number;
  /** VELIKA E: 갈고리가 박힌 벽 위의 점(벽에 붙은 동안, 끌려가는 동안 사슬 표시용) */
  hookAnchor?: Vec2;
  /** VELIKA E 재사용 가능 틱(스킬이 끝난 순간부터 센다. UI 쿨다운 표시용) */
  hookReadyTick?: number;
  /** VELIKA 강화 평타(Q): 이 틱까지 남은 횟수(empowerLeft)만큼 평타가 Q1 → Q2(치명타)로 나간다. E2를 쓰면 켜진다 */
  empowerUntilTick?: number;
  /** VELIKA 강화 평타 남은 횟수(2 = 다음이 Q1, 1 = 다음이 Q2). 0이면 지운다 */
  empowerLeft?: number;
  /** VELIKA R 직후: 다음 평타 1회는 자동으로 Q2(치명타). 영역이 끝나는 순간 사라진다. 강화 평타 횟수와 별도로 센다 */
  cageQ2?: boolean;
  /** MITE: 궁극기로 머리를 던진 뒤 머리가 폭발·파괴될 때까지 true(머리 없음). 이 동안 궁극기 사용 불가. 렌더는 머리를 숨긴다. 죽거나 부활하면 지운다 */
  headless?: boolean;
  /** ARCADE 기계의 영역(반경 3칸) 안에 있는 아군인가(약간 보라색 표시용). 매 틱 갱신 */
  arcadeBuffed?: boolean;
  /** 진화 ARCADE의 영역 안이라 이동 속도 +25%를 받는 중(arcadeBuffed의 부분집합). src/game/evolution.ts effectiveMoveSpeed가 읽는다 */
  arcadeSpeed?: boolean;
  /** 기본 공격 최소 간격(AttackDef.minShotInterval): 이 틱 전에는 기본 공격 입력이 무시된다(탄 소모 없음). 표시용 쿨다운으로 읽는다 */
  nextAttackTick?: number;
  /** 기절 종료 틱 */
  stunnedUntilTick?: number;
  /** KARIA: 지금 흡수한 원소(없으면 없음). Q 한 발에 소모, 죽으면 초기화 */
  element?: Element;
  /** KARIA: 스킬 재사용 가능 틱(E를 쓰면 7초, W 후 5초 안에 E를 안 쓰면 2초) */
  skillReadyTick?: number;
  /** KARIA: W를 쓴 뒤 E를 쓸 수 있는 마감 틱(이 안에는 W 재사용 불가, 넘기면 스킬에 짧은 쿨타임) */
  skillWindowUntil?: number;
  /** 속박 종료 틱: 이동 입력 무시·이동기 사용 불가(공격·스킬은 가능). 하드 CC */
  rootedUntilTick?: number;
  /** 은신 종료 틱: 적 시야에서 사라진다(수풀과 같은 규칙). 공격하면 풀린다 */
  stealthUntilTick?: number;
  /** BASTION 방패: 이 틱까지 받는 피해가 damageReduceAmount(0~1) 비율만큼 줄어든다(궁극기 시전 순간부터 5초). 죽으면 초기화 */
  damageReduceUntilTick?: number;
  damageReduceAmount?: number;
  /** 시간제 둔화: 이 틱까지 slowAmount(0~1)만큼 느려진다 */
  slowedUntilTick?: number;
  slowAmount?: number;
  /** KARIA 처형 입력 버퍼: 돌진 중에 눌린 평타. 돌진이 끝나는 틱에 처형으로 나간다 */
  bufferedAttack?: { aim: Aim; tick: number };
  /** KARIA: 돌진이 끝난 뒤 처형을 받는 마감 틱(포함) */
  execUntilTick?: number;
  /** KARIA: 방금 돌진한 경로(처형 판정용) */
  dashPath?: { from: Vec2; to: Vec2 };
  /** 수풀 안에 있는가 */
  inBush: boolean;
  /** 이 틱까지는 수풀 안이어도 적에게 보인다(공격하면 잠깐 노출) */
  revealedUntil: number;
  /** crystal: 들고 있는 크리스탈 수 */
  crystals?: number;
  /** 이번 틱에 이동했는가(걷기 애니메이션용) */
  moving: boolean;
  /**
   * 진행 중인 행동.
   * - burst: 이동은 가능, 끝날 때까지 새 공격·궁극기 불가
   * - dash, knockback: 이동 입력 무시, 공격 불가
   * - leap: 공중 점프. 이동·공격 불가, 피해를 받지 않는다. pos는 from→to로 직선 이동(높이는 렌더러가 그림)
   */
  action: FighterAction | null;
}

/** 끌려가는 목표점·멈추는 거리·속도(타일/초) */
export interface PullTo {
  x: number;
  y: number;
  gap: number;
  speed: number;
}

export type FighterAction =
  | { kind: 'burst'; remaining: number; nextTick: number; dir: number; /** VOLTA: 탄 자리 순서 */ order?: number[]; isSuper: boolean; superSourceId?: FighterId }
  | { kind: 'dash'; dir: number; remaining: number; speed: number; hitIds: EntityId[]; /** 없으면 궁극기(옛 스냅샷 호환) */ isSuper?: boolean; superSourceId?: FighterId; /** CASK: 기절·속박이 걸려도 끊기지 않는다 */ unstoppable?: boolean; /** BOBBIN 왕복 돌진: 돌아올 자리와 돌아오는 중인지 */ home?: Vec2; back?: true; /** SKID: 깔고 있는 불꽃 자국 지대 */ trailId?: EntityId; /** KINGER 영혼 사출: 몸만 움직이고 아무도 때리지 않는다 */ glide?: true }
  | { kind: 'chainDash'; dir: number; remaining: number; speed: number }
  /** KARIA 스킬 돌진. 이동 입력 무시, 둔화 면역, 기절·넉백·속박이 걸리면 멈춘다. from=돌진 시작점, passWall=1칸 벽을 넘는 돌진 */
  | { kind: 'queenDash'; dir: number; remaining: number; speed: number; hitIds: EntityId[]; mode: 'W' | 'E'; from: Vec2; passWall?: boolean }
  /** pull: 밀려나는 대신 이 점 쪽으로 끌려간다(gap칸 앞에서 멈춤). wallStun: 벽에 닿으면 이만큼(초) 기절 */
  | { kind: 'knockback'; vx: number; vy: number; untilTick: number; pull?: PullTo; wallStun?: number }
  /** VELIKA E1 갈고리 비행: endTick에 도착한다. hit면 point(벽 위의 점)에 박혀 끌려가고(pull), 아니면 헛스윙. dest = 끌려가서 설 자리 */
  | { kind: 'hookFlight'; dir: number; from: Vec2; point: Vec2; hit: boolean; dest: Vec2; endTick: number }
  /** VELIKA E1 끌려가기: 외부 이동이라 기절이 걸려도, 넉백이 와도 끊기지 않는다(넉백은 무시). 도착하면 벽에 붙는다 */
  | { kind: 'pull'; from: Vec2; to: Vec2; speed: number }
  /** VELIKA E2 돌진: 벽·부서지는 벽을 뚫는다. 돌진 도중에도 평타(W)를 쓸 수 있다(돌진은 끊기지 않는다) */
  | { kind: 'hookDash'; dir: number; remaining: number; speed: number; hitIds: EntityId[]; from: Vec2; locked: boolean }
  /** VELIKA R 도약: 도약 중에도 맞을 수 있다(leap과 달리 무적 아님). endTick에 도착하면 영역을 세운다 */
  | { kind: 'cageLeap'; from: Vec2; to: Vec2; startTick: number; endTick: number; targetId: EntityId; superSourceId?: FighterId }
  /** BAIT 궁극기: 낚싯바늘이 걸린 곳으로 날아간다. 맞을 수 있고, 기절·속박·넉백이면 그 자리에서 멈춘다. hook = 바늘이 걸린 점 */
  | { kind: 'reel'; from: Vec2; to: Vec2; hook: Vec2; startTick: number; endTick: number; targetId?: EntityId; wall?: true; superSourceId?: FighterId }
  /** KINGER 변신 모션: 못 움직이고 지정 불가 */
  | { kind: 'morph'; endTick: number }
  /** MASQUE 스킬: 서서 겨누는 중(기절·넉백이면 취소). fireTick에 발사 */
  | { kind: 'cast'; dir: number; startTick: number; fireTick: number }
  | { kind: 'leap'; from: Vec2; to: Vec2; startTick: number; endTick: number; superSourceId?: FighterId; /** 뛰기 전 준비 중(맞을 수 있지만 저지 불가) */ windup?: true };

export interface Dummy extends UnitBase {
  type: 'dummy';
  behavior: DummyBehavior;
  /** patrol: 왕복 기준점과 진행 방향, turret: 다음 발사 틱 등 행동별 상태 */
  patrolFrom?: Vec2;
  patrolTo?: Vec2;
  patrolForward?: boolean;
  /** patrol 방향: 'x' 좌우(기본), 'y' 위아래 */
  patrolAxis?: 'x' | 'y';
  nextFireTick?: number;
  /** 기절(KARIA R 등): 이 틱 전까지 patrol·turret이 멈춘다 */
  stunnedUntilTick?: number;
  /**
   * 소환물(TOTEM 골렘, SPARK 포탑 = behavior 'turret'인데 ownerId가 있는 것): 소환한 파이터의 id.
   * 소환한 쪽 팀이고, 부숴도 KO 점수·궁극기 충전을 주지 않는다. 연습장의 turret 더미(ownerId 없음)와 구분한다
   */
  ownerId?: EntityId;
  /** 소환물(골렘): 이 틱이 되면 사라진다. SPARK 포탑은 수명이 없어 쓰지 않는다 */
  expireTick?: number;
  /** head(MITE 머리)·cabinet(ARCADE 기계): CHAINER가 복사한 궁극기로 만든 것이면 그 출처('mite' | 'arcade') */
  superSourceId?: FighterId;
  /** head: 지금 쫓는 적의 id(없으면 대기) */
  chaseTargetId?: EntityId;
  /** 폭탄 포탑(MORTAR): behavior 'turret'+ownerId인 것 중 5초마다 포물선 포탄을 쏘는 쪽. expireTick에 사라진다 */
  battery?: true;
  /** drone: 자기 거점 id */
  depotId?: EntityId;
}

export type Unit = Fighter | Dummy;

/** 직선 투사체 */
export interface Projectile {
  /** 진화 SLUGGER: 이미 갈라진 껌 공 */
  forked?: boolean;
  /** FLINT: 달궈진 탄. retried = 진화로 이미 한 번 되살린 탄 */
  charged?: boolean;
  retried?: boolean;
  /** FLINT 궁극기: base 방향 둘레로 흔들린다 */
  wobble?: { base: number; amp: number; freq: number; age: number };
  slow?: { amount: number; sec: number };
  /** PARCEL 짐가방: 끝나는 자리에서 한 번 더 튀어 터진다 */
  hop?: { dist: number; radius: number; damage: number; flightSec: number };
  /** KILN 굴러가는 흙구슬: 멈춰도 남아 있다가 untilTick에 터진다 */
  clay?: { untilTick: number; aoeRadius: number; bounceBonus: number; bonusLeft: number };
  /** BEACON 줄기: base 방향으로 나아가며(s = 나아간 거리) 옆으로 벌어졌다가 dist에서 모인다. side −1·0·1 */
  curve?: { base: number; side: number; amp: number; dist: number; s: number };
  /** BEACON 새 */
  bird?: { untilTick: number; aoeRadius: number };
  /** BELLOWS 바람: 진행 방향에 수직인 폭 width의 띠. 벽을 지나간다. wallStun = 밀린 적이 벽에 닿으면 기절(초) */
  gale?: { dir: number; width: number; wallStun?: number };
  /** BOBBIN 가위: 맞은 적 현재 체력의 비율만큼 피해(damage는 최소 피해) */
  curHpRatio?: number;
  /** MASQUE 네 번째 탄 등: 대상이 잃은 체력 비율 피해를 더한다(레벨 배율 없음) */
  lostHpRatio?: number;
  /** KINGER 영혼: 맞으면 stunSec 기절. k = 모은 정도(0~1, 크기 표시) */
  soul?: { stunSec: number; k: number };
  /** DOZE 솜뭉치 / HIVE 벌침(extra = 더 꿰뚫을 수 있는 수) */
  drowsy?: true;
  sting?: { ticks: number; every: number; heal: number; extra: number };
  /** GAVEL 판결문 / BAIT 낚싯바늘 */
  verdict?: { bonus: number };
  reel?: { tugSec: number; speed: number; stunMin: number; stunMax: number };
  /** 벽을 통과한다(MASQUE 궁극기) */
  ghost?: true;
  /** 맞히면 차는 궁극기(없으면 파이터의 기본값) */
  charge?: number;
  /** COG 톱니(작은 것은 fragment) */
  gear?: true;
  id: EntityId;
  type: 'projectile';
  ownerId: EntityId;
  team: Team;
  pos: Vec2;
  /** 타일/초 */
  vel: Vec2;
  radius: number;
  /** 벽과 부딪히는 반지름(없으면 radius). 넓은 탄(KARIA Q 링)이 좁은 골목에서 바로 사라지지 않게, 맞히는 폭만 넓고 벽 판정은 작은 탄처럼 한다 */
  wallRadius?: number;
  /** 터진 자리(적중·벽·사거리 끝)에 남기는 불길 구역(ORBIT Rail Rocket). 모양은 ALEMBIC 웅덩이와 같다 */
  puddle?: { radius: number; duration: number; slow: number; dps: number };
  /** 맞히면 가까운 다른 적으로 튕겨 가는 연쇄(SPARK Arc Bolt). 적중 틱에 즉시 처리된다 */
  chain?: { jumps: number; range: number; speed: number; reach?: number; damage?: number; charge?: number };
  /** 연쇄 구슬이 이미 맞힌(맞히는 중인) 적들. 같은 적은 한 번만 */
  chainHit?: EntityId[];
  /** 튕길 때마다 남은 비행 거리에 더하는 타일(PRISM 기본 공격) */
  bounceRange?: number;
  /** 튕김으로 늘어나는 사거리의 누적 상한(타일). 없으면 상한 없음 */
  bounceRangeMax?: number;
  /** 지금까지 튕겨서 늘린 사거리(타일, bounceRangeMax 검사용) */
  bounceBonus?: number;
  /**
   * 치유 공명파(TUNER 궁극기): 있으면 이 투사체는 맞히는 탄이 아니라 부채꼴 치유파다. 벽을 무시하고 관통하며 아군 파이터만 한 번씩 치유한다
   * (적에겐 효과 없음). origin = 시전 지점, dir = 진행 방향(라디안), spreadDeg = 부채꼴 전체 각도, range = 최대 사거리.
   * pos는 파면 중심(origin + dir × 진행 거리), 부채꼴 반지름은 진행 거리(range - remaining)다. healRatio는 치유하는 최대 체력 비율
   */
  fan?: { origin: Vec2; dir: number; spreadDeg: number; range: number; healRatio: number };
  /** 소환물(SPARK 포탑)이 쏜 탄: 피해·처치 기록은 이 파이터 것이고(레벨 배율 포함), 궁극기 게이지는 차지 않는다 */
  creditId?: EntityId;
  damage: number;
  /** 남은 비행 거리(타일) */
  remaining: number;
  isSuper: boolean;
  /** 복사한 궁극기의 출처. 후속 피해 특성(예: 흡혈)을 읽는다 */
  superSourceId?: FighterId;
  /** Chainer E 사슬: 적중 시 기절하고 W를 연다 */
  chainSkill?: boolean;
  /** Chainer 궁극기 사슬 */
  stealsSuper?: boolean;
  breaksWalls: boolean;
  /** 넉백 거리(타일), 0이면 없음 */
  knockback: number;
  /** 같은 한 번의 공격(산탄 한 번, 연사 한 번)에서 나간 탄들의 묶음 번호. 넉백은 묶음마다 한 번만 */
  groupId?: number;
  /** 거리 비례 피해: 사거리 끝까지 날아갔을 때의 피해량. 없으면 damage 고정 */
  damageFar?: number;
  /** 전체 사거리(거리 비례 피해 계산용) */
  range?: number;
  /** 관통 여부. true면 hitIds에 있는 대상은 다시 맞히지 않는다 */
  pierce: boolean;
  /** KARIA Q: 발사 때 소모한 원소(맞은 적마다 효과를 건다) */
  element?: Element;
  /** 남은 튕김 횟수. 있고 0보다 크면 벽(부서지지 않은 벽·단단한 벽·맵 끝)에서 반사되어 남은 사거리만큼 더 간다 */
  bounces?: number;
  /** 진화 SHARD 파편: 중심(cx,cy)에서 바깥으로 향하는 방향보다 항상 angle(라디안)만큼 시계 방향으로 벌어져 날아가 중심 둘레를 도는 나선이 된다. 없으면 직선 */
  swirl?: { cx: number; cy: number; angle: number };
  /** SHARD 평타 파편(갈라져 나온 조각). 렌더가 작은 삼각형으로 그린다 */
  fragment?: true;
  /** MORTAR 지폐(돈다발이 적을 맞힌 뒤 퍼진 조각). 렌더는 작은 지폐로 그린다 */
  bill?: true;
  /** BOOMER 곡괭이: out = 나가는 중(벽에 막히면 돌아선다), back = 던진 사람에게 유도(벽 통과). expireTick에 사라진다 */
  boomerang?: { phase: 'out' | 'back'; returnSpeed: number; expireTick: number; /** FOLIO 책장 */ page?: true };
  /** 진화 PRISM: 벽에 한 번 이상 튕긴 탄(진화한 PRISM의 탄에만 표시). 처음 명중하면 피해 ×1.5를 쓰고 false가 된다. 렌더는 이 값으로 탄을 강조할 수 있다 */
  bouncedBoost?: boolean;
  /** ARCADE 탄: 진행 축 둘레의 보이는 회전(라디안, 탄마다 시드 난수로 조금씩 다르다). 렌더용 */
  roll?: number;
  /** 탄 보이는 총길이(타일, 진행 방향). 없으면 렌더 기본. 렌더용 */
  length?: number;
  /** 진화 ORBIT: 강력 로켓(피격 반지름 ×1.5, 끝난 자리 반경 1칸의 벽을 부순다). 렌더는 이 값으로 더 크게·밝게 그릴 수 있다 */
  heavyRocket?: boolean;
  hitIds: EntityId[];
}

/** 벽을 넘는 포물선 투사체. 끝 틱에 to 지점 범위 피해 */
export interface Lob {
  id: EntityId;
  type: 'lob';
  ownerId: EntityId;
  team: Team;
  from: Vec2;
  to: Vec2;
  startTick: number;
  /** 터지는 틱 */
  endTick: number;
  /** KILN 흙구슬: 떨어지면 터지지 않고 굴러간다. budget = 굴러갈 수 있는 거리, max = 튕김까지 합친 상한 */
  clay?: { speed: number; budget: number; max: number; bounceBonus: number; fuseTicks: number; radius: number };
  /** SIZZLE 기름병 / HIVE 꿀단지 / RALLY 보급 음료 */
  oil?: { radius: number; duration: number; slow: number; burnSec: number; dps: number };
  honey?: { heal: number };
  drink?: { sec: number; radius: number; damageBonus: number; hp: number };
  /** BLOT 잉크: 붙을 수 있는 거리, 붙은 적(있으면 to가 따라간다), 갈라질 덩이, 갈라져 나온 작은 덩이, 맞히면 차는 궁극기 */
  stick?: { radius: number };
  stuckTo?: EntityId;
  splits?: { count: number; dist: number; damage: number; aoeRadius: number; flightSec: number; fuseSec: number; charge: number };
  droplet?: true;
  charge?: number;
  /** PARCEL: 튀어 넘어가는 짐가방(렌더용) */
  parcel?: true;
  /** 땅에 떨어지는 틱(있으면 그때부터 endTick까지 바닥에서 깜빡인다). 없으면 endTick에 떨어지자마자 터진다 */
  landTick?: number;
  damage: number;
  aoeRadius: number;
  isSuper: boolean;
  superSourceId?: FighterId;
  breaksWalls: boolean;
  /** MORTAR 폭탄 포탑이 쏜 포탄. 렌더는 포탑에서 날아가는 포물선으로 그린다 */
  battery?: true;
  /** 사슬 내려치기(Chainer Q): 날아가는 탄 대신 바닥 한 지점을 내리친다. 터질 때 벽 너머는 안 맞는다 */
  slam?: boolean;
  /** slam: 두 사슬에 닿은 적이 받는 피해(사슬이 다 뻗는 틱에 한 번). 폭발 피해(damage)와 별개 */
  chainDamage?: number;
  /** slam: 사슬 피해를 이미 줬는가 */
  chainDone?: boolean;
  /** 터진 자리에 남기는 불길 웅덩이(ALEMBIC) */
  puddle?: { radius: number; duration: number; slow: number; dps: number };
  /** 상공 포격(ORBIT)의 한 발: 날아오는 탄이 아니라 위에서 떨어지는 지점 폭발. from = to. 아군 피해·벽 시야 무시 */
  strike?: boolean;
}

/**
 * 충격파(KARIA R): 몸에서 조준 방향으로 나아가는 폭 width짜리 벽.
 * pos는 충격파 중심(발사 지점에서 travelled만큼 나아간 곳). 적과 닿으면 carried에 담겨 함께 밀리고, 벽에 닿으면 윤곽 폭발.
 */
export interface Shockwave {
  id: EntityId;
  type: 'shockwave';
  ownerId: EntityId;
  team: Team;
  pos: Vec2;
  /** 진행 방향(라디안) */
  dir: number;
  /** 폭(타일, 진행 방향에 수직) */
  width: number;
  /** 타일/초 */
  speed: number;
  /** 지금까지 나아간 거리(타일) */
  travelled: number;
  /** 최대 이동 거리(타일) */
  range: number;
  /** 지금 함께 밀리고 있는 적 */
  carried: EntityId[];
}

/** 조준 입력: 길이 0~1 벡터(방향 + 사거리 비율). null이면 자동 조준 */
export type Aim = Vec2 | null;

/** 한 틱 동안 한 파이터에게 들어가는 입력 */
export interface FighterInput {
  /** 이동 방향, 길이 0~1 */
  move: Vec2;
  /** 이번 틱에 기본 공격 발동 */
  attack?: { aim: Aim };
  /** 이번 틱에 궁극기 발동 */
  super?: { aim: Aim };
  /** 이번 틱에 스킬(Chainer E/W, KARIA W/E) 발동 */
  skill?: { aim: Aim };
  /** 스킬 버튼을 누르고 있는 동안의 조준(null = 자동). 누르고 있지 않으면 없음. 모으는 스킬(KINGER)과 누르고 있는 평타(SIZZLE)가 읽는다 */
  hold?: Aim;
}

/** 시뮬레이션이 매 틱 내보내는 사건(렌더링·효과음·HUD용) */
export type SimEvent =
  | { type: 'attack'; unitId: EntityId; isSuper: boolean; dir: number }
  | { type: 'melee'; unitId: EntityId; isSuper: boolean; dir: number; range: number; spreadDeg: number; /** VELIKA 강화 평타: 1 = Q1, 2 = Q2(치명타) */ strike?: 1 | 2; /** Chainer W: 맞은 대상의 위치(스킨 이펙트를 거기에 겹쳐 그린다) */ at?: Vec2 }
  | { type: 'hit'; targetId: EntityId; sourceId: EntityId; damage: number; pos: Vec2; isSuper: boolean; killed: boolean; crit?: true }
  | { type: 'heal'; targetId: EntityId; amount: number; pos: Vec2; /** 회복을 준 쪽(자기 회복이면 대상과 같다). 없으면 대상 */ sourceId?: EntityId }
  | { type: 'death'; unitId: EntityId; pos: Vec2 }
  | { type: 'respawn'; unitId: EntityId }
  | { type: 'wallsBroken'; tiles: Vec2[] }
  /** KILN 흙벽이 섰다 / 없어졌다(tile = 되돌아온 원래 타일, broken = 스킬에 부서짐) */
  | { type: 'wallsBuilt'; unitId: EntityId; tiles: Vec2[]; untilTick: number }
  | { type: 'wallsCleared'; tiles: { x: number; y: number; tile: number }[]; broken: boolean }
  /** TREMOR 평타 / 궁극기 시작 / 궁극기 마지막 타격 */
  | { type: 'thrust'; unitId: EntityId; dir: number; range: number; width: number }
  /** KINGER 표식을 터뜨렸다 */
  | { type: 'markPop'; unitId: EntityId; targetId: EntityId; pos: Vec2 }
  | { type: 'soulDrop'; soulId: EntityId; pos: Vec2; team: Team }
  /** KINGER가 변신했다(fighterId가 없으면 변신이 풀렸다) */
  | { type: 'morph'; unitId: EntityId; fighterId?: FighterId; pos: Vec2 }
  /** MASQUE 스킬: 꿰뚫는 총알이 지나간 선 */
  | { type: 'lineShot'; unitId: EntityId; from: Vec2; to: Vec2; width: number }
  /** SIZZLE 기름에 불이 붙었다 */
  | { type: 'ignite'; zoneId: EntityId; pos: Vec2; radius: number }
  /** DOZE: 잠들었다 */
  | { type: 'sleep'; unitId: EntityId; untilTick: number }
  /** GAVEL: 유죄가 됐다. from이 있으면 쓰러진 적에게서 옮겨 왔다 */
  | { type: 'guilty'; unitId: EntityId; from?: Vec2 }
  /** BLOT: 잉크가 적에게 붙었다 */
  | { type: 'inkStick'; unitId: EntityId; pos: Vec2 }
  /** BAIT: 바늘이 걸려 날아가기 시작 / 벽 쪽에 도착해 둘레를 기절시킴(진화) */
  | { type: 'reel'; unitId: EntityId; targetId?: EntityId; from: Vec2; to: Vec2; hook: Vec2 }
  | { type: 'reelSlam'; unitId: EntityId; pos: Vec2; radius: number }
  /** KETTLE 찻잔이 부딪혀 깨졌다 */
  | { type: 'cupBreak'; unitId: EntityId; pos: Vec2 }
  /** RALLY 음료를 마셨다 */
  | { type: 'drink'; unitId: EntityId; pos: Vec2 }
  | { type: 'quake'; unitId: EntityId; pos: Vec2; radius: number; isSuper: boolean }
  | { type: 'drumStart'; unitId: EntityId; untilTick: number; radius: number }
  /** COG가 한 단계 올랐다 */
  | { type: 'cogStage'; unitId: EntityId; stage: number }
  | { type: 'explode'; pos: Vec2; radius: number; isSuper: boolean }
  | { type: 'projectileEnd'; id: EntityId; pos: Vec2; reason: 'wall' | 'range' | 'hit'; /** 쏘자마자 맞아 화면에 한 번도 못 나온 탄(렌더러가 잠깐 그려 준다) */ shot?: Projectile }
  | { type: 'superReady'; unitId: EntityId }
  | { type: 'superCopied'; unitId: EntityId; sourceId: EntityId; fighterId: FighterId; expiresTick: number }
  | { type: 'superCopyExpired'; unitId: EntityId }
  | { type: 'stun'; unitId: EntityId; untilTick: number }
  | { type: 'root'; unitId: EntityId; untilTick: number }
  | { type: 'stealth'; unitId: EntityId; on: boolean }
  | { type: 'elementAbsorbed'; unitId: EntityId; element: Element }
  | { type: 'queenDash'; unitId: EntityId; from: Vec2; to: Vec2; mode: 'W' | 'E' }
  | { type: 'execution'; unitId: EntityId; from: Vec2; to: Vec2; element?: Element }
  | { type: 'shockwaveSpawn'; id: EntityId; unitId: EntityId; pos: Vec2; dir: number; width: number; range: number }
  /** 충격파가 벽에 닿아 윤곽 폭발. faces: 폭발한 벽 면(x,y = 벽 표면 면의 중앙, dir = 바깥 방향 라디안, 띠는 바깥으로 두께 bandThickness) */
  | { type: 'shockwaveBlast'; id: EntityId; unitId: EntityId; pos: Vec2; faces: Array<{ x: number; y: number; dir: number; delay: number }> }
  /** 충격파가 벽 없이 사거리 끝에서 사라짐(폭발·피해 없음) */
  | { type: 'shockwaveEnd'; id: EntityId; pos: Vec2 }
  /** TUNER 궁극기: 치유 공명파 발사(projectileId = 부채꼴 투사체, pos = 시전 지점, dir·spreadDeg·range·speed). 치유는 별도 heal 사건(sourceId = 시전자)으로 온다 */
  | { type: 'resonance'; unitId: EntityId; projectileId: EntityId; pos: Vec2; dir: number; spreadDeg: number; range: number; speed: number }
  /** BASTION 궁극기: 방패 펼침(이동 없음). untilTick까지 받는 피해가 reduce(0~1)만큼 준다 */
  | { type: 'guard'; unitId: EntityId; untilTick: number; reduce: number }
  /** SPARK 연쇄: 전기가 fromId에서 toId로 튕김(from·to는 두 유닛의 위치, hit 사건은 따로) */
  | { type: 'chainHop'; unitId: EntityId; fromId: EntityId; toId: EntityId; from: Vec2; to: Vec2 }
  | { type: 'dashTeleport'; unitId: EntityId; from: Vec2; to: Vec2 }
  /** SPARK 궁극기: 자동 포탑 설치(replaced: 살아 있던 이전 포탑을 교체했는가) */
  | { type: 'rollBounce'; unitId: EntityId; pos: Vec2; dir: number }
  | { type: 'boomerangTurn'; id: EntityId; pos: Vec2 }
  | { type: 'boomerangCatch'; id: EntityId; unitId: EntityId; pos: Vec2 }
  | { type: 'spin'; unitId: EntityId; untilTick: number; radius: number }
  | { type: 'billScatter'; unitId: EntityId; pos: Vec2; dir: number }
  | { type: 'battery'; unitId: EntityId; turretId: EntityId; pos: Vec2; replaced: boolean }
  | { type: 'batteryShot'; turretId: EntityId; unitId: EntityId; from: Vec2; to: Vec2; flightTicks: number }
  | { type: 'batteryEnd'; turretId: EntityId; pos: Vec2; reason: 'expired' | 'broken' }
  | { type: 'turret'; unitId: EntityId; turretId: EntityId; pos: Vec2; replaced: boolean }
  /** TOTEM 궁극기: 골렘 소환(replaced: 이전 골렘을 지웠는가) */
  | { type: 'summon'; unitId: EntityId; golemId: EntityId; pos: Vec2; replaced: boolean }
  /** ORBIT 궁극기: 포격 시작(center 주변 scatter 안에 shots발이 delay 뒤부터 떨어진다) */
  | { type: 'barrage'; unitId: EntityId; center: Vec2; shots: number; delayTicks: number }
  /** SNARE 궁극기: 덫 설치(trapIds = 새 덫들, pos = 삼각형 중심). 적 팀에게 보이면 안 되는 사건이다(소유 팀에게만 보낸다) */
  | { type: 'trapPlaced'; unitId: EntityId; trapIds: EntityId[]; pos: Vec2 }
  /** SNARE 덫: 적이 밟은 뒤의 깜빡임(step 1~3, 활성화 순간 1, 0.2초 간격으로 2, 3). 모두에게 보인다 */
  | { type: 'trapBlink'; trapId: EntityId; pos: Vec2; step: number }
  /** SNARE 덫 폭발(radius = 폭발 반지름). 이 틱에 덫은 목록에서 삭제된다. 피해는 일반 hit 사건(isSuper), 진화 시 stun 사건으로 온다 */
  | { type: 'trapBlast'; trapId: EntityId; pos: Vec2; radius: number }
  /** MITE 평타: 폭탄 세트를 던짐(모두에게 보인다). from → to(세트 중심), 폭탄들은 landTick에 착지(그 전에는 닿아도 무반응) */
  | { type: 'mineThrow'; unitId: EntityId; setId: number; mineIds: EntityId[]; from: Vec2; to: Vec2; dir: number; landTick: number }
  /** 폭탄 세트가 놓였다(shape: 평타 'triangle' / 진화 머리 폭발 'hexagon'). pos = 세트 중심, from = 날아오기 시작한 곳(머리 폭발이면 폭발 자리) */
  | { type: 'mineSetPlaced'; unitId: EntityId; setId: number; mineIds: EntityId[]; pos: Vec2; from: Vec2; shape: 'triangle' | 'hexagon'; landTick: number }
  /** 폭탄 폭발. auto=false: 적이 닿아 폭발(targetId = 맞은 적 1명, radius 0). auto=true: 5초가 지나 피해 없이 소멸(radius = 연출 반경, targetId null). 이 틱에 폭탄은 목록에서 삭제된다 */
  | { type: 'mineBlast'; mineId: EntityId; unitId: EntityId; pos: Vec2; auto: boolean; targetId: EntityId | null; radius: number }
  /** MITE 궁극기: 머리를 던졌다(headId = 머리 개체, replaced = CHAINER 복사로 이전 머리를 지웠는가). 이 순간부터 Fighter.headless(MITE 본인일 때) */
  | { type: 'headThrown'; unitId: EntityId; headId: EntityId; from: Vec2; pos: Vec2; dir: number; replaced: boolean }
  /** 머리 폭발(radius = 폭발 반지름, targetId = 닿은 적). 피해·넉백은 일반 hit 사건. 이어서 death(머리 개체)가 온다 */
  | { type: 'headBlast'; headId: EntityId; unitId: EntityId; pos: Vec2; radius: number; targetId: EntityId }
  /** 머리가 적에게 맞아 부서졌다(터지지 않는다). death 사건도 함께 온다 */
  | { type: 'headKilled'; headId: EntityId; unitId: EntityId; pos: Vec2 }
  /** MITE 머리가 다시 돋아났다(Fighter.headless가 풀린다) */
  | { type: 'headRegrow'; unitId: EntityId }
  /** ARCADE 궁극기: 기계 설치(replaced: 이전 기계를 교체했는가, auraRadius = 영역 반경) */
  | { type: 'cabinetDeployed'; unitId: EntityId; cabinetId: EntityId; pos: Vec2; replaced: boolean; auraRadius: number }
  /** ARCADE 기계가 부서졌다(death 사건도 함께 온다) */
  | { type: 'cabinetBroken'; cabinetId: EntityId; unitId: EntityId; pos: Vec2 }
  /** VELIKA E1: 갈고리 발사(from → to, hit = 벽에 닿는가. 아니면 사거리 끝에서 헛스윙). 적에게는 아무 효과 없음 */
  /** VELIKA 평타 선딜 시작(모두에게 보인다): from에서 dir 방향 부채꼴(range, arc도), 중심 거리 outerFrom 이상이 바깥 고리. fireTick에 판정(그때 melee 사건) */
  | { type: 'velikaSweepWarn'; unitId: EntityId; from: Vec2; dir: number; range: number; arc: number; outerFrom: number; startTick: number; fireTick: number }
  /** VELIKA 강화 평타 발차기(단일 대상). strike 1 = Q1, 2 = Q2(치명타) */
  | { type: 'velikaKick'; unitId: EntityId; targetId: EntityId; dir: number; strike: 1 | 2 }
  | { type: 'hookLaunch'; unitId: EntityId; from: Vec2; to: Vec2; hit: boolean; speed: number; endTick: number }
  /** VELIKA E1: 갈고리가 벽에 박혔다(pos = 벽 위의 점) */
  | { type: 'hookAttach'; unitId: EntityId; pos: Vec2 }
  /** VELIKA E1: 벽 앞까지 끌려가기 시작(from → to, speed 타일/초). 끝나면 벽에 붙는다(Fighter.hookAttachedUntilTick) */
  | { type: 'hookPull'; unitId: EntityId; from: Vec2; to: Vec2; speed: number }
  /** VELIKA E 종료: miss = 갈고리 헛스윙, timeout = 붙은 지 2초가 지나 E2 없이 끝남, interrupt = 기절·넉백·사망 등으로 끊김. E2로 이어지면 velikaDash가 대신 온다 */
  | { type: 'hookEnd'; unitId: EntityId; reason: 'miss' | 'timeout' | 'interrupt' }
  /** VELIKA E2: 벽 관통 돌진 시작(from → to, locked = 적을 노린 4칸 돌진). 강화 평타 5초가 이 순간 켜진다 */
  | { type: 'velikaDash'; unitId: EntityId; from: Vec2; to: Vec2; locked: boolean }
  /** VELIKA R: 락온한 적에게 도약 시작(도착하면 cagePlaced) */
  | { type: 'cageLeap'; unitId: EntityId; targetId: EntityId; from: Vec2; to: Vec2; startTick: number; endTick: number }
  /** VELIKA R: 구속 영역 생성(cageId는 sim.cages의 id) */
  | { type: 'cagePlaced'; unitId: EntityId; cageId: EntityId; targetId: EntityId; pos: Vec2; apothem: number; sides: number; untilTick: number }
  /** VELIKA R: 구속 영역 해제. time = 4초 종료, ownerLeft = 시전자가 영역 밖으로 나감, targetDead = 대상 사망, ownerDead = 시전자 사망, replaced = 같은 시전자의 새 영역 */
  | { type: 'cageEnd'; cageId: EntityId; unitId: EntityId; targetId: EntityId; reason: 'time' | 'ownerLeft' | 'targetDead' | 'ownerDead' | 'replaced' }
  | { type: 'noAmmo'; unitId: EntityId }
  /** 진화 RIVET: 궁극기에 맞은 파이터에게 둔화가 걸렸다(amount 0~1, untilTick까지) */
  | { type: 'slow'; unitId: EntityId; untilTick: number; amount: number }
  /** 진화 FUSE: 자기 폭탄에 맞아 공중부양 이동 시작(action은 leap과 같다). center=폭발 중심, isSuper=궁극기 폭탄 */
  | { type: 'levitate'; unitId: EntityId; from: Vec2; to: Vec2; startTick: number; endTick: number; center: Vec2; isSuper: boolean }
  /** 진화 SHARD: 평타가 사거리 끝에서 회전 파편으로 흩어졌다(pos=그 자리, count개, 파편은 Projectile.swirl로 중심 둘레를 돈다) */
  | { type: 'shardScatter'; unitId: EntityId; pos: Vec2; count: number }
  /** 진화 HINAKO: 평타 적중으로 amount칸 즉시 재장전(실제로 찬 양, 0보다 클 때만) */
  | { type: 'evolveReload'; unitId: EntityId; amount: number }
  /** 진화 GRIZZLE: 궁극기 사용으로 이동속도 증가 시작(untilTick까지 mult배) */
  | { type: 'speedBoost'; unitId: EntityId; untilTick: number; mult: number }
  /** 진화 FISTER: 궁극기 착지 폭발(pos=착지 지점, radius=피해 반경). 피해는 일반 hit 사건으로 온다 */
  | { type: 'fisterLand'; unitId: EntityId; pos: Vec2; radius: number }
  /** 진화 PRISM: 튕긴 탄이 명중해 피해 ×mult가 적용됐다(탄 하나당 한 번. targetId=맞은 대상) */
  | { type: 'bounceBoost'; unitId: EntityId; targetId: EntityId; mult: number }
  /** 진화 ORBIT: 강력 로켓이 장전됐다 */
  | { type: 'heavyRocketReady'; unitId: EntityId }
  /** 진화 ORBIT: 강력 로켓을 쐈다(projectileId = 그 탄) */
  | { type: 'heavyRocket'; unitId: EntityId; projectileId: EntityId }
  /** 진화 ORBIT: 강력 로켓이 끝나 주변 벽을 부쉈다(pos=끝난 자리, radius=파괴 반경. 부서진 벽은 wallsBroken으로 온다) */
  | { type: 'heavyRocketBlast'; unitId: EntityId; projectileId: EntityId; pos: Vec2; radius: number }
  | { type: 'score'; team: Team; score: [number, number]; killerId: EntityId; victimId: EntityId }
  | { type: 'matchEnd'; winner: Team | -1; score: [number, number] }
  | { type: 'crystalSpawn'; id: EntityId; pos: Vec2 }
  | { type: 'goal'; team: Team; score: [number, number]; scorerId: EntityId | null }
  | { type: 'ballPickup'; unitId: EntityId }
  | { type: 'ballKick'; unitId: EntityId; isSuper: boolean; dir: number }
  | { type: 'ballDrop'; unitId: EntityId; pos: Vec2 }
  | { type: 'crystalPickup'; unitId: EntityId; crystalId: EntityId; carried: number }
  | { type: 'crystalDrop'; unitId: EntityId; pos: Vec2; count: number }
  | { type: 'countdown'; team: Team | null; ticks: number };

/** 시뮬레이션 시작 설정 */
export interface SpawnFighter {
  fighterId: FighterId;
  team: Team;
  controller: ControllerKind;
  /** 맵의 팀 출발 지점 번호 */
  spawnIndex: number;
  /** 캐릭터 레벨 1~11(src/data/power.ts). 체력·피해량 배율. 없으면 1 */
  power?: number;
  /** 진화한 파이터(src/data/evolution.ts). 최대·현재 체력 ×1.1(레벨 배율 뒤), 입히는 모든 피해 ×1.1 */
  evolved?: boolean;
}

/** 경기 방식. training: 연습장(끝 없음), teamfight: 3대3 쓰러뜨리기 대결 */
export type MatchMode = 'training' | 'teamfight' | 'crystal' | 'ball';

/** 바닥에 일정 시간 남는 지대(SHARD 궁극기 등): 안의 적을 느리게 하고 초당 피해 */
export interface Zone {
  /** 특수 지대(MIST 구름·장막, DUNE 모래폭풍). 없으면 일반 지대 */
  look?: 'sand' | 'mist' | 'aura' | 'storm' | 'oil' | 'cloud' | 'drink' | 'trail';
  /** trail(SKID 불꽃 자국): pos에서 여기까지 이어진 띠(폭 radius×2) */
  end?: Vec2;
  /** oil: 불이 붙었는가 / 붙으면 타는 시간과 초당 피해 */
  lit?: boolean;
  burn?: { sec: number; dps: number };
  /** cloud: 졸음 주기(틱)와 미끄러운 정도 */
  cloud?: { every: number; turn: number };
  /** drink: 마시면 얻는 효과 */
  gives?: { bonus: number; hp: number };
  /** DUNE·MIST 평타: pos에서 dir 방향 arc도 부채꼴이 speed로 radius까지 퍼진다(띠 두께 depth) */
  gust?: { dir: number; arc: number; speed: number; crawl?: { dist: number; speed: number }; near?: { dist: number; maxHits: number }; depth: number; damage: number; every: number; maxHits: number };
  bornTick?: number;
  /** 시전자를 따라다닌다(MIST 궁극기) */
  followOwner?: boolean;
  /** every틱마다 안의 적에게 damage, left번 남음 */
  pulse?: { every: number; damage: number; left: number };
  id: EntityId;
  type: 'zone';
  ownerId: EntityId;
  team: Team;
  pos: Vec2;
  radius: number;
  untilTick: number;
  /** 이동 속도 감소 비율(0~1) */
  slow: number;
  dps: number;
  superSourceId?: FighterId;
  /** 불길 웅덩이(ALEMBIC). 없으면 서리 지대 */
  fire?: boolean;
  /** 피해 숫자 표시를 궁극기 것으로 할지(없으면 true: 서리 지대 호환) */
  isSuper?: boolean;
}

/**
 * 덫(SNARE 궁극기). 소유자당 최대 3개. 적에게는 깜빡이는 동안(blinking)만 보여야 한다(서버가 팀별로 걸러 보낼 값).
 * 가동 전·가동된(armed) 덫은 소유 팀에게만 옅은 은신 표시로 보인다. 폭발하면 목록에서 삭제된다(재가동 없음).
 */
export interface Trap {
  id: EntityId;
  type: 'trap';
  ownerId: EntityId;
  team: Team;
  pos: Vec2;
  /** 밟는 판정 반지름(파이터 몸 중심이 덫 중심에서 이 안이면 밟음) */
  radius: number;
  /** 설치된 틱 */
  placedTick: number;
  /** 이 틱까지 적에게도 완전히 보인다(placedTick + 30). 엔진은 값만 제공하고 가시성 판정은 렌더·서버 몫 */
  revealUntilTick: number;
  /** 이 틱까지 페이드 아웃(revealUntilTick + 15). 이후 적에게는 비공개(깜빡이는 동안만 보임), 소유 팀에게는 옅은 은신 표시 */
  fadeUntilTick: number;
  /** 이 틱부터 가동(그 전에는 밟아도 무반응) */
  armTick: number;
  /** armed = 대기(가동 전 포함, armTick으로 구분), blinking = 밟혀서 깜빡이는 중 */
  state: 'armed' | 'blinking';
  /** blinking일 때만: 밟힌 틱(깜빡임 1회째 시작) */
  blinkStartTick?: number;
  /** blinking일 때만: 폭발 틱 */
  blinkUntilTick?: number;
  /** CHAINER가 복사한 SNARE 궁극기로 깐 덫이면 'snare' */
  superSourceId?: FighterId;
}

/**
 * 접촉 폭탄(MITE 평타·진화 머리 폭발). 양 팀 모두에게 항상 보인다(서버 필터 없음). 소유자 팀의 적(파이터·허수아비)이 닿으면 즉시 폭발해 먼저 닿은 1명만 맞는다.
 * landTick 전(날아오는 중)에는 닿아도 무반응. expireTick에 피해 없이 소멸. 폭발·소멸하면 목록에서 삭제된다(나머지 폭탄은 그대로)
 */
export interface Mine {
  id: EntityId;
  type: 'mine';
  ownerId: EntityId;
  team: Team;
  pos: Vec2;
  /** 접촉 판정 반지름(파이터 몸 중심이 폭탄 중심에서 이 안이면 닿음) */
  radius: number;
  /** 같은 세트(한 번에 놓인 폭탄들)의 번호 */
  setId: number;
  /** 던진(놓인) 틱 */
  throwTick: number;
  /** 착지(가동) 틱 */
  landTick: number;
  /** 이 틱이 되면 피해 없이 소멸(착지 + 5초) */
  expireTick: number;
  /** 진화 머리 폭발이 놓은 육각형 세트면 true */
  hex?: boolean;
}

/**
 * 구속 영역(VELIKA 궁극기): 락온한 대상 위치를 중심으로 세워지는 고정 정다각형(sides각형, 기본 8각형).
 * 면의 바깥 방향은 k × 2π/sides 라디안(k = 0..sides-1, 0 = +x)이고, 중심에서 면까지의 거리(안쪽 반지름)가 apothem이다.
 * 대상(targetId)의 몸이 모두 안에 있어야 한다(중심은 apothem - 몸 반지름 안으로 막힌다). 다른 유닛은 자유롭게 드나든다.
 * 시전자(ownerId)가 영역 밖으로 나가면 즉시 사라진다.
 */
export interface Cage {
  id: EntityId;
  type: 'cage';
  ownerId: EntityId;
  team: Team;
  targetId: EntityId;
  pos: Vec2;
  /** 중심에서 면까지 거리(안쪽 반지름) */
  apothem: number;
  sides: number;
  startTick: number;
  /** 이 틱이 되면 사라진다 */
  untilTick: number;
  /** CHAINER가 복사한 VELIKA 궁극기로 세운 영역이면 'velika' */
  superSourceId?: FighterId;
}

/**
 * 파이터 볼: 공 하나. 누군가 들고 있으면(carrierId) 그 사람과 같이 움직이고, 아니면 굴러간다(vel, 마찰로 멈춤, 벽에 튕김).
 */
export interface Ball {
  id: EntityId;
  type: 'ball';
  pos: Vec2;
  vel: Vec2;
  carrierId: EntityId | null;
  /** 이 틱 전에는 kickerId가 다시 주울 수 없다(찬 직후 바로 다시 줍지 않게) */
  noPickupUntil: number;
  kickerId: EntityId | null;
}

/** 쓰러진 적이 남긴 영혼. ownerId의 KINGER가 공격하면 그 파이터로 변신한다. 모두에게 보인다 */
export interface Soul {
  id: EntityId;
  type: 'soul';
  ownerId: EntityId;
  team: Team;
  pos: Vec2;
  fighterId: FighterId;
  untilTick: number;
  /** KINGER가 한 번 벗어나 있었다: 이제 밟으면 거둔다 */
  ready?: true;
}

/** 크리스탈 러시: 바닥에 놓인 크리스탈 */
export interface Crystal {
  id: EntityId;
  type: 'crystal';
  pos: Vec2;
}

/** 경기 진행 상태(점수판·타이머용) */
export interface MatchState {
  mode: MatchMode;
  /** 팀별 점수. teamfight: 상대를 쓰러뜨린 수 */
  score: [number, number];
  /** 이 점수에 먼저 닿으면 승리. 0이면 없음 */
  targetScore: number;
  /** 남은 시간(틱). -1이면 무제한 */
  ticksLeft: number;
  /** 진행 중이면 null, 끝나면 이긴 팀(무승부 -1) */
  winner: Team | -1 | null;
  /** crystal: 팀별로 들고 있는 크리스탈 합계 */
  crystals?: [number, number];
  /** crystal: 승리 카운트다운 남은 틱(-1이면 진행 안 함)과 그 팀 */
  countdownTicks?: number;
  countdownTeam?: Team | null;
  /** ball: 골이 들어간 뒤 다시 시작(킥오프)까지 남은 틱. 0보다 크면 모두 멈춘다 */
  kickoffTicks?: number;
}

/** 시뮬레이션 상태 조회(렌더러·UI는 이 인터페이스만 쓴다) */
export interface SimView {
  readonly match: MatchState;
  readonly tick: number;
  readonly units: readonly Unit[];
  readonly projectiles: readonly Projectile[];
  readonly lobs: readonly Lob[];
  /** 충격파(KARIA R). 없으면 빈 배열 */
  readonly shockwaves: readonly Shockwave[];
  /** 크리스탈 러시가 아니면 빈 배열 */
  readonly crystals: readonly Crystal[];
  /** 지대(서리 지대 등). 없으면 빈 배열 */
  readonly zones: readonly Zone[];
  /** 덫(SNARE). 없으면 빈 배열. 온라인 클라이언트에서는 서버가 걸러 준 것만 있다(적 팀은 깜빡이는 덫만) */
  readonly traps: readonly Trap[];
  /** 접촉 폭탄(MITE). 없으면 빈 배열. 옵션 필드: 온라인 스냅샷 쪽이 아직 모르면 undefined일 수 있다. 양 팀 모두에게 보인다 */
  readonly mines?: readonly Mine[];
  /** KINGER의 영혼. 없으면 비어 있다 */
  readonly souls?: readonly Soul[];
  /** 구속 영역(VELIKA). 없으면 비어 있다. 옵션 필드: 온라인 스냅샷 쪽이 아직 모르면 undefined일 수 있다 */
  readonly cages?: readonly Cage[];
  /** 파이터 볼의 공(다른 모드는 null) */
  readonly ball: Ball | null;
  getUnit(id: EntityId): Unit | undefined;
}
