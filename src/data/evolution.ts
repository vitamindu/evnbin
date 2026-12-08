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

/** 이 파이터 id를 진화시킬 수 있는가(알려진 파이터) */
export function isEvolvable(id: unknown): id is FighterId {
  return typeof id === 'string' && FIGHTERS.some((f) => f.id === id);
}
