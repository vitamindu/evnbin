/**
 * 진화(패치 2.1.0). 단일 기준 문서: docs/14-evolution-spec.md. DOM·Three.js import 금지.
 * - 파이터 코인: 랭크 경기에서 이긴 로그인 플레이어가 그 경기에서 쓴 파이터의 코인으로 쌓인다(딜량 절대치로 차등).
 * - 코인 EVOLVE_COST개로 파이터를 진화(계정당 파이터마다 1회, 영구). 관리자는 무료.
 * - 공통 효과: 체력 +10%, 피해 +10%(비례 피해 포함). 탱커 판정은 진화 전 기준 그대로.
 */
import { FIGHTERS, type FighterId } from './fighters';

/** 진화에 드는 파이터 코인 수 */
export const EVOLVE_COST = 100;

/** 코인 지급 단계: 딜량(경기 중 입힌 총 피해, MatchResult.stats[].damage)이 minDamage 이상이면 coins개. 큰 단계부터 */
export const COIN_TIERS: readonly { readonly minDamage: number; readonly coins: number }[] = [
  { minDamage: 50000, coins: 30 },
  { minDamage: 40000, coins: 20 },
  { minDamage: 30000, coins: 15 },
  { minDamage: 0, coins: 10 },
];

/** 파이터 코인을 주는 경기인가: 랭크 경기(양 팀 사람 수 동수)이고 봇이 하나도 없다. AI 상대·봇이 낀 경기, 비랭크전, 연습장은 지급 없음 */
export function isCoinMatch(ranked: boolean | undefined, botCount: number): boolean {
  return ranked === true && botCount === 0;
}

/** 이긴 사람이 받는 파이터 코인 수 */
export function coinsForDamage(damage: number): number {
  const d = Number.isFinite(damage) ? damage : 0;
  for (const t of COIN_TIERS) if (d >= t.minDamage) return t.coins;
  return COIN_TIERS[COIN_TIERS.length - 1]!.coins;
}

/** 코인 이름: 'VOLLEY COIN' */
export function coinName(fighterId: FighterId): string {
  const f = FIGHTERS.find((x) => x.id === fighterId);
  return `${f ? f.name : String(fighterId).toUpperCase()} COIN`;
}

/** 진화한 파이터의 체력 배율(레벨 배율을 곱한 뒤 곱한다) */
export const EVOLUTION_HP_MULT = 1.1;
/** 진화한 파이터가 입히는 모든 피해 배율(레벨 배율 뒤. 대상 최대 체력 비례분 포함) */
export const EVOLUTION_DAMAGE_MULT = 1.1;

/** 파이터별 진화 능력 설명(공통 체력 +10%·피해 +10% 외의 고유 능력). UI가 보여 준다 */
export const EVOLUTION_TEXT: Record<FighterId, string> = {
  rivet: '궁극기에 적중한 대상을 3초간 30% 둔화시킨다.',
  volley: '이동속도 +13%, 사거리 +1칸.',
  boulder: '체력이 50% 이하일 때 재장전 속도가 2배가 된다(몸이 약간 붉게 변한다).',
  hinako: '평타가 적중하면 평타 0.7칸이 즉시 재장전된다.',
  fuse: '자신의 폭탄에 자기가 맞으면 1초간 공중부양해 이동한다(궁극기에 맞으면 더 멀리 날아간다).',
  shard: '평타가 최대 사거리에 닿으면 파편이 바깥쪽으로 회전하며 흩어진다.',
  grizzle: '궁극기를 사용하면 3초간 이동속도 +20%.',
  prism: '탄환이 벽에 튕기면 피해가 1.5배가 된다(궁극기 포함, 한 번만 적용).',
  reaper: '적을 처치하면 체력 2000을 회복한다.',
  fister: '궁극기 착지 지점 반경 1칸에 피해 1800.',
  chainer: 'E 스킬 쿨타임이 5초가 된다.',
  karia: '대지 평타 피해 2배(원래 1.6배), 수풀 평타 은신 +0.5초, 물 평타 속박 +0.5초.',
  totem: '소환수 체력 +2000, 이동속도 +20%, 피해량 +20%.',
  orbit: '15초마다 강력 로켓이 장전되고, 다음 평타가 강력 로켓이 된다(피격 범위 1.5배, 반경 1칸 이내 벽 파괴).',
  alembic: '평타가 아군에게는 50%의 회복을 제공한다.',
  tuner: '궁극기가 적에게 1000 피해를 주고, 평타가 팀원에게 적중하면 체력 700을 회복한다(자신 제외).',
  bastion: '수풀에 있으면 궁극기 충전, 체력 회복, 피해가 +10%.',
  spark: '포탑이 0.2초마다 500 피해를 주고, 궁극기 충전 속도 +20%.',
};

/**
 * 진화 고유 능력 수치(2~4단계: 18명). 피해·시간·거리는 1레벨 기본값 기준이고 비율·시간·거리는 그대로다.
 * 구현 해석은 docs/14-evolution-spec.md §3. 진화한 파이터(Fighter.evolved)에게만 적용한다.
 */
export const EVOLUTION_ABILITY = {
  /** RIVET: 궁극기에 맞은 대상(파이터)을 slowSec초 동안 slow(0~1) 비율로 둔화 */
  rivet: { slowSec: 3, slow: 0.3 },
  /** VOLLEY: 이동속도 배율(1.13 = +13%), 기본 공격·궁극기 사거리 +rangeBonus칸 */
  volley: { moveSpeedMult: 1.13, rangeBonus: 1 },
  /** BOULDER: hp/maxHp가 hpRatio 이하(같으면 포함)일 때 재장전 속도 reloadMult배. 렌더는 boulderEnraged()로 붉게 */
  boulder: { hpRatio: 0.5, reloadMult: 2 },
  /** HINAKO: 평타 적중 한 번마다 탄창 reloadOnHit칸 즉시 재장전(최대치 이내) */
  hinako: { reloadOnHit: 0.7 },
  /**
   * FUSE: 자기 폭탄 폭발 범위에 자신이 들어 있으면 sec초 공중부양 이동(폭발 중심 반대 방향).
   * distance = 평타 폭탄, distanceSuper = 궁극기 폭탄(더 멀리)
   */
  fuse: { sec: 1, distance: 2.5, distanceSuper: 4.5 },
  /**
   * SHARD: 평타 탄이 적을 못 맞히고 사거리 끝에 닿아 끝나면(벽 제외) 파편 count개가 방사형으로 갈라져
   * 그 끝 지점(소용돌이 중심)을 중심으로 빙글빙글 돌며 바깥으로 퍼져(나선) range칸 날아간다.
   * startRadius = 중심에서 출발하는 거리, swirlDeg = 진행 방향이 중심 바깥 방향에서 시계 방향으로 벌어진 각(클수록 더 많이 돈다).
   * 한 파편 피해 = 평타 피해 × damageRatio
   */
  shard: { count: 6, range: 2.4, speed: 8, startRadius: 0.3, swirlDeg: 60, damageRatio: 0.3 },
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
  orbit: { loadSec: 15, hitRadiusMult: 1.5, wallBreakRadius: 1 },
  /** ALEMBIC: 평타 폭발이 범위 안 아군(자신 제외) 파이터를 평타 피해(레벨·진화 배율 적용 뒤)의 healRatio만큼 회복 */
  alembic: { healRatio: 0.5 },
  /** TUNER: 궁극기 치유파가 부채꼴 안 적에게 superDamage(1레벨 기본값. 11레벨 1000 = 500×2), 평타가 팀원(자신 제외)에게 닿으면 고정 attackHeal 회복 */
  tuner: { superDamage: 500, attackHeal: 700 },
  /** BASTION: 수풀(inBush)에 있는 동안 궁극기 충전량 ×chargeMult, 최대 체력의 regenPerSec/초 추가 회복(전투 중에도), 피해 ×damageMult */
  bastion: { chargeMult: 1.3, regenPerSec: 0.03, damageMult: 1.1 },
  /** SPARK: 포탑 발사 간격 turretInterval초, 한 발 피해 turretDamage(1레벨 기본값. 11레벨 500 = 250×2), 궁극기 충전량 ×chargeMult */
  spark: { turretInterval: 0.2, turretDamage: 250, chargeMult: 1.2 },
} as const;

/** 이 파이터 id를 진화시킬 수 있는가(알려진 파이터) */
export function isEvolvable(id: unknown): id is FighterId {
  return typeof id === 'string' && FIGHTERS.some((f) => f.id === id);
}
