/**
 * 진화(패치 2.1.0). 단일 기준 문서: docs/14-evolution-spec.md. DOM·Three.js import 금지.
 * - 코인(공용) EVOLVE_COST개로 파이터를 진화(계정당 파이터마다 1회, 영구). 관리자는 무료.
 * - 공통 효과: 체력 +10%, 피해 +10%(비례 피해 포함). 탱커 판정은 진화 전 기준 그대로.
 */
import { FIGHTERS, type FighterId } from './fighters';

/** 진화에 드는 코인 수(파이터 공용 코인 `Profile.coins`. 관리자는 무료). 파이터 개별 코인은 2.1.2에서 없어졌다 */
export const EVOLVE_COST = 5000;

/** 진화한 파이터의 체력 배율(레벨 배율을 곱한 뒤 곱한다) */
export const EVOLUTION_HP_MULT = 1.1;
/** 진화한 파이터가 입히는 모든 피해 배율(레벨 배율 뒤. 대상 최대 체력 비례분 포함) */
export const EVOLUTION_DAMAGE_MULT = 1.1;

/** 파이터별 진화 능력 설명(공통 체력 +10%·피해 +10% 외의 고유 능력). UI가 보여 준다 */
export const EVOLUTION_TEXT: Record<FighterId, string> = {
  rivet: '궁극기에 적중한 대상을 3초간 30% 둔화시킨다.',
  volley: '이동속도 +7%, 사거리 +1칸.',
  boulder: '체력이 50% 이하일 때 재장전 속도가 2배가 된다(몸이 약간 붉게 변한다).',
  hinako: '평타가 적중하면 평타 0.5칸이 즉시 재장전된다.',
  fuse: '자신의 폭탄에 자기가 맞으면 1초간 공중부양해 이동한다(궁극기에 맞으면 더 멀리 날아간다).',
  shard: '평타가 최대 사거리에 닿으면 파편이 바깥쪽으로 회전하며 흩어진다.',
  grizzle: '궁극기를 사용하면 3초간 이동속도 +20%.',
  prism: '탄환이 벽에 튕기면 피해가 1.5배가 된다(궁극기 포함, 한 번만 적용).',
  reaper: '적을 처치하면 체력 2000을 회복한다.',
  fister: '궁극기 착지 지점 반경 1칸에 피해 1800.',
  chainer: 'E 스킬 쿨타임이 5초가 된다.',
  karia: '대지 평타 피해 2배(원래 1.6배), 수풀 평타 은신 +0.5초, 물 평타 속박 +0.5초.',
  totem: '소환수 체력 +2000, 이동속도 +20%, 피해량 +20%.',
  orbit: '10초마다 강력 로켓이 장전되고, 다음 평타가 강력 로켓이 된다(피격 범위 1.5배, 반경 1칸 이내 벽 파괴).',
  alembic: '평타가 아군에게는 50%의 회복을 제공한다.',
  tuner: '궁극기가 적에게 800 피해를 주고, 평타가 팀원에게 적중하면 체력 550을 회복한다(자신 제외).',
  bastion: '수풀에 있으면 궁극기 충전, 체력 회복, 피해가 +10%.',
  spark: '포탑이 0.2초마다 300 피해를 주고, 궁극기 충전 속도 +20%.',
  snare: '궁극기 덫의 폭발에 넉백 대신 2초 기절이 붙는다.',
  mite: '궁극기 머리가 폭발하면 그 자리에 육각형 모양으로 폭탄 여섯 개가 깔린다.',
  arcade: '궁극기 영역 안의 아군은 이동 속도 +25%.',
  slugger: '궁극기 껌 공이 적을 맞히면 두 갈래로 갈라진다(최대 2개).',
  dune: '모래폭풍이 3초 더 오래 남는다.',
  mist: '궁극기 향 장막의 반경이 25% 넓어진다.',
  flint: '달궈진 탄이 처음 빗나가면 한 번은 유지된다.',
  volta: '궁극기로 빨라진 동안 재장전 속도 +30%.',
  parcel: '배송 거점의 드론이 동시에 2기가 된다.',
  tremor: '이동 속도 +10%, 궁극기를 쓰는 동안 받는 피해 -50%.',
  kiln: '평타가 처음 떨어진 자리에서 터지면 더 넓고 세게 터진다(피해 2300).',
  bellows: '궁극기에 밀려난 적이 벽에 닿으면 2초 기절한다.',
  beacon: '등불 새를 조종하는 동안 본체가 받는 피해 -90%.',
  cog: '한 번이라도 1단계에 오르면 쓰러져도 1단계가 유지된다.',
  bobbin: '궁극기에 맞은 적을 돌진 끝까지 밀고 가고, 적을 꿰뚫을 때마다 내 체력을 8% 회복한다.',
  kinger: '변신 시간이 12초로 늘고, 변신한 동안 이동 속도 +15%.',
  masque: '네 번째 평타를 쏜 뒤의 이동 속도 증가가 +40%가 된다.',
  sizzle: '기름 웅덩이를 2개까지 깔아 둘 수 있고, 서로 닿아 있으면 불이 옮겨붙는다.',
  doze: '잠든 적이 처음 받는 피해가 1000 늘어난다.',
  hive: '벌침이 첫 대상을 꿰뚫고 한 명 더 맞힌다(적·아군 모두).',
  kettle: '분노가 다섯 칸 다 찬 동안 받는 피해 -20%.',
  rally: '보급 음료가 2병 떨어진다.',
  skid: '급커브(궁극기)를 2번까지 모아 둘 수 있다.',
  gavel: '유죄인 적이 쓰러지면 판결이 6칸 안의 가장 가까운 적에게 옮겨 간다.',
  blot: '평타 잉크가 붙은 적은 터질 때까지 20% 느려진다.',
  bait: '낚싯바늘이 벽에 걸려도, 도착한 자리 반경 1.5칸 안의 적이 0.5초 기절한다.',
  folio: '돌아온 책장을 받을 때마다 체력 300을 회복한다(최대 1500).',
  boomer: '회전 베기를 쓰는 동안 이동 속도 +20%, 받는 피해 -20%.',
  mortar: '폭탄 포탑이 가장 가까운 적 한 명 대신 반경 10칸 안의 모든 적에게 포탄을 쏜다.',
  cask: '궁극기를 두 번 연속으로 쓸 수 있다(첫 번째 뒤 5초 안에).',
  velika: 'E2 돌진의 기절이 1.25초가 되고, 궁극기 영역에 갇힌 대상은 영역이 끝날 때까지 벨리카의 모든 피해를 25% 더 받는다.',
};

/**
 * 진화 고유 능력 수치(2~4단계: 20명). 피해·시간·거리는 1레벨 기본값 기준이고 비율·시간·거리는 그대로다.
 * 구현 해석은 docs/14-evolution-spec.md §3. 진화한 파이터(Fighter.evolved)에게만 적용한다.
 */
export const EVOLUTION_ABILITY = {
  /** RIVET: 궁극기에 맞은 대상(파이터)을 slowSec초 동안 slow(0~1) 비율로 둔화 */
  rivet: { slowSec: 3, slow: 0.3 },
  /** VOLLEY: 이동속도 배율(1.07 = +7%, 2.5.0: 1.13 → 1.07), 기본 공격·궁극기 사거리 +rangeBonus칸 */
  volley: { moveSpeedMult: 1.07, rangeBonus: 1 },
  /** BOULDER: hp/maxHp가 hpRatio 이하(같으면 포함)일 때 재장전 속도 reloadMult배. 렌더는 boulderEnraged()로 붉게 */
  boulder: { hpRatio: 0.5, reloadMult: 2 },
  /** HINAKO: 평타 적중 한 번마다 탄창 reloadOnHit칸 즉시 재장전(최대치 이내) */
  hinako: { reloadOnHit: 0.5 }, // 2.5.0: 0.7 → 0.5
  /**
   * FUSE: 자기 폭탄 폭발 범위에 자신이 들어 있으면 sec초 공중부양 이동(폭발 중심 반대 방향).
   * distance = 평타 폭탄, distanceSuper = 궁극기 폭탄(더 멀리)
   */
  fuse: { sec: 1, distance: 2.5, distanceSuper: 4.5 },
  /**
   * SHARD: 평타 탄이 끝난 자리(맞거나 벽·사거리 끝)에서 원래 갈라지던 파편 6개를 **대체**해, 같은 개수·피해·속도·사거리의 파편이
   * 그 지점을 중심으로 소용돌이처럼 돌며 바깥으로 퍼진다(제자리 회전이 아니라 중심 둘레 나선).
   * startRadius = 중심에서 출발하는 거리, swirlDeg = 진행 방향이 중심 바깥 방향에서 시계 방향으로 벌어진 각(클수록 더 많이 돈다)
   */
  shard: { startRadius: 0.3, swirlDeg: 60 },
  /** GRIZZLE: 궁극기를 쓰는 순간부터 sec초 동안 이동속도 moveSpeedMult배(1.2 = +20%) */
  grizzle: { sec: 3, moveSpeedMult: 1.2 },
  /** PRISM: 벽에 한 번이라도 튕긴 탄이 처음 명중할 때 그 탄의 피해 ×bounceDamageMult(투사체당 한 번) */
  prism: { bounceDamageMult: 1.5 },
  /** REAPER: 적을 처치하면 체력 healOnKill 회복(고정 수치, 레벨 배율 없음) */
  reaper: { healOnKill: 2000 },
  /** FISTER: 궁극기 착지 지점 반지름 landRadius칸의 적에게 landDamage(1레벨 기본값. 11레벨 1800 = 900×2) */
  fister: { landRadius: 1, landDamage: 900 },
  /** CHAINER: E 스킬(콤보가 끝난 뒤의 재사용 대기시간)을 skillCooldown초로 */
  chainer: { skillCooldown: 5 },
  /** KARIA: 대지 원소 피해 배율(체력 기준 이하 대상, 기본 1.6 → earthMult), 수풀 은신 +grassStealthBonusSec초, 물 속박 +waterRootBonusSec초 */
  karia: { earthMult: 2, grassStealthBonusSec: 0.5, waterRootBonusSec: 0.5 },
  /**
   * TOTEM: 골렘 체력 +hpBonus(1레벨 기본값, 레벨 배율을 곱함: 11레벨 +2000 = 1000×2), 걷는 속도 ×speedMult, 내리치기 피해 ×damageMult
   * (공통 피해 ×1.1은 그 뒤에 따로 곱해진다)
   */
  totem: { hpBonus: 1000, speedMult: 1.2, damageMult: 1.2 },
  /**
   * ORBIT: loadSec초마다 강력 로켓이 장전된다(장전된 동안은 시간이 흐르지 않고, 쏘면 그 순간부터 다시 센다).
   * 다음 평타 로켓은 피격 반지름 ×hitRadiusMult, 끝나는 자리(적중·벽·사거리 끝) 반지름 wallBreakRadius칸의 부서지는 벽을 부순다
   */
  orbit: { loadSec: 10, hitRadiusMult: 1.5, wallBreakRadius: 1 }, // 2.5.0: loadSec 15 → 10
  /** ALEMBIC: 평타 폭발이 범위 안 아군(자신 제외) 파이터를 평타 피해(레벨·진화 배율 적용 뒤)의 healRatio만큼 회복 */
  alembic: { healRatio: 0.5 },
  /** TUNER: 궁극기 치유파가 부채꼴 안 적에게 superDamage(1레벨 기본값. 11레벨 800 = 400×2; 2.5.0: 1000 → 800), 평타가 팀원(자신 제외)에게 닿으면 고정 attackHeal 회복 */
  tuner: { superDamage: 400, attackHeal: 550 }, // 2.5.0: superDamage 500 → 400, attackHeal 700 → 550
  /** BASTION: 수풀(inBush)에 있는 동안 궁극기 충전량 ×chargeMult, 최대 체력의 regenPerSec/초 추가 회복(전투 중에도), 피해 ×damageMult */
  bastion: { chargeMult: 1.3, regenPerSec: 0.03, damageMult: 1.1 },
  /** SPARK: 포탑 발사 간격 turretInterval초, 한 발 피해 turretDamage(1레벨 기본값. 11레벨 300 = 150×2; 2.5.0: 500 → 300), 궁극기 충전량 ×chargeMult */
  spark: { turretInterval: 0.2, turretDamage: 150, chargeMult: 1.2 },
  /** SNARE: 궁극기 덫 폭발의 넉백이 사라지고 대신 stunSec초 기절 */
  snare: { stunSec: 2 },
  /** VELIKA: E2 돌진 기절 e2StunSec초(기본 0.75), 궁극기 영역에 갇힌 대상이 영역이 끝날 때까지 VELIKA의 모든 피해원에 대해 받는 추가 피해 비율(0.25 = +25%) */
  velika: { e2StunSec: 1.25, rTargetBonus: 0.25 },
  /** MITE: 궁극기 머리가 폭발하면(부서진 경우 제외) 그 자리에 sides각형(한 변 spacing)으로 접촉 폭탄을 깐다(평타 폭탄과 같은 성질) */
  mite: { sides: 6, spacing: 1.3 }, // 3.0.0: 평타와 같이 1.0 → 1.3. 2.5.0: 한 변 0.8 → 1.0(반지름×2, 접촉 원이 딱 접하는 링). 2.4.1: 평타 폭탄과 같은 한 변
  /** ARCADE: 궁극기 영역 안 아군(자신 포함)의 이동속도 배율(1.25 = +25%) */
  arcade: { moveSpeedMult: 1.25 },
  /** CASK: 궁극기(굴러가기)를 두 번 쓸 수 있다. 첫 번째 굴러가기가 끝난 뒤 secondWindowSec초 안에 다시 누르면 충전 없이 두 번째가 나간다 */
  cask: { secondWindowSec: 5 },
  /** MORTAR: 폭탄 포탑이 쏘는 범위(반지름, 타일). 범위 안 모든 보이는 적에게 한 발씩 */
  mortar: { range: 10 },
  /** BOOMER: 회전 베기 중 이동 속도 ×moveSpeedMult, 받는 피해 damageReduce 감소 */
  boomer: { moveSpeedMult: 1.2, damageReduce: 0.2 },
  slugger: { forkDeg: 25 },
  dune: { extraSec: 3 },
  mist: { auraRadiusMult: 1.25 },
  flint: { retries: 1 },
  volta: { reloadMult: 1.3 },
  parcel: { drones: 2 },
  /** TREMOR: 이동 속도 ×moveSpeedMult(항상), 궁극기 동안 받는 피해 감소 */
  tremor: { moveSpeedMult: 1.1, damageReduce: 0.5 },
  /** KILN: 흙구슬이 처음 떨어진 자리에서 터질 때의 피해(11레벨 2300)와 반경 */
  kiln: { landDamage: 1150, landRadius: 1.5 },
  /** BELLOWS: 궁극기에 밀린 적이 벽에 닿으면 기절 */
  bellows: { wallStunSec: 2 },
  /** BEACON: 새를 조종하는 동안 본체가 받는 피해 감소 */
  beacon: { damageReduce: 0.9 },
  /** COG: 1단계 이상이 된 뒤에는 쓰러지거나 골 뒤 재시작해도 남는 단계(경기 시작은 0) */
  cog: { keepStage: 1 },
  /** BOBBIN: 궁극기로 꿰뚫을 때마다(갈 때·올 때 각각, 소환물 제외) 내 최대 체력 비율 회복. 갈 때 맞은 적은 돌진 최대 거리까지 밀려간다 */
  bobbin: { healRatio: 0.08 },
  /** KINGER: 변신 시간(초)과 변신 중 이동 속도 배율 */
  kinger: { morphSec: 12, moveSpeedMult: 1.15 },
  /** MASQUE: 네 번째 평타 뒤 이동 속도 배율(기본 1.25) */
  masque: { fourthSpeedMult: 1.4 },
  /** SIZZLE: 깔아 둘 수 있는 기름 웅덩이 수 */
  sizzle: { pools: 2 },
  /** DOZE: 잠든 적의 첫 피해에 붙는 추가 피해(1레벨 기본값, 11레벨 1000). 궁극기를 채우지 않는다 */
  doze: { sleepBonus: 500 },
  /** HIVE: 벌침이 첫 대상 뒤로 더 맞힐 수 있는 수 */
  hive: { extraTargets: 1 },
  /** KETTLE: 온도가 가득 찼을 때 받는 피해 감소 */
  kettle: { damageReduce: 0.2 },
  /** RALLY: 떨어지는 음료 수와 병 사이 거리(타일) */
  rally: { drinks: 2, gap: 1.1 },
  /** SKID: 모아 둘 수 있는 궁극기 횟수 */
  skid: { stock: 2 },
  /** GAVEL: 유죄가 옮겨 가는 거리(타일) */
  gavel: { passRange: 6 },
  /** BLOT: 평타 잉크가 붙은 적의 감속 비율 */
  blot: { slow: 0.2 },
  /** BAIT: 벽에 걸려 도착했을 때의 기절 반경(타일)과 시간(초) */
  bait: { stunRadius: 1.5, stunSec: 0.5 },
  /** FOLIO: 돌아온 책장 한 장마다 회복(고정 수치, 레벨 배율 없음) */
  folio: { healPerPage: 300 },
} as const;

/** 이 파이터 id를 진화시킬 수 있는가(알려진 파이터) */
export function isEvolvable(id: unknown): id is FighterId {
  return typeof id === 'string' && FIGHTERS.some((f) => f.id === id);
}
