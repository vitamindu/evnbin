/**
 * 진화 능력의 순수 계산(DOM·Three.js 없음). sim과 UI(조준 표시)·렌더가 같은 함수를 쓴다.
 * 수치는 src/data/evolution.ts의 EVOLUTION_ABILITY. 진화하지 않은 파이터는 항상 원래 값이다.
 */
import { EVOLUTION_ABILITY } from '../data/evolution';
import { getFighter, type FighterDef, type FighterId } from '../data/fighters';

/** 능력을 읽는 데 필요한 파이터 최소 필드 */
export interface EvolvedLike {
  fighterId: FighterId;
  evolved?: boolean;
  /** GRIZZLE 진화: 이 틱 전까지 이동속도 증가(sim이 궁극기 사용 때 채운다) */
  speedBoostUntilTick?: number;
  /** BASTION 진화: 수풀에 있는가(능력 조건) */
  inBush?: boolean;
  /** ARCADE 진화: 영역 안 아군이라 이동속도 증가(sim이 매 틱 채운다) */
  arcadeSpeed?: boolean;
  /** BOOMER: 회전 베기가 끝나는 틱(이 틱 전까지 회전 중) */
  spinUntilTick?: number;
  /** VOLTA 질주 */
  hasteUntilTick?: number;
  hasteMult?: number;
  hasteReload?: boolean;
  /** SLUGGER: 풀 스매시 장전됨(이동 속도 증가) */
  smashReady?: boolean;
  /** COG: 태엽 단계(0~3). 1단계부터 이동 속도, 2단계부터 평타 사거리 증가 */
  cogStage?: number;
  /** KETTLE: 온도(0~100) */
  heat?: number;
  /** KINGER: 변신 중 / 영혼 사출을 모으는 중 */
  morph?: { id: FighterId };
  soulCharge?: object;
}

/** 지금 평타를 정하는 파이터(KINGER가 변신했으면 빼앗은 파이터, 아니면 자신) */
export function attackIdOf(f: { fighterId: FighterId; morph?: { id: FighterId } }): FighterId {
  return f.morph?.id ?? f.fighterId;
}
export function attackDefOf(f: { fighterId: FighterId; morph?: { id: FighterId } }): FighterDef {
  return getFighter(attackIdOf(f));
}

/** 궁극기 버튼을 쓸 수 있는가: 게이지가 찼거나, KINGER가 변신 중이거나, MASQUE가 무대 위에 있다 */
export function superUsable(f: { superCharge: number; morph?: { free: boolean }; finale?: object }): boolean {
  return f.superCharge >= 1 - 1e-6 || !!f.morph?.free || !!f.finale;
}

const isEv = (f: EvolvedLike, id: FighterId): boolean => f.evolved === true && f.fighterId === id;

/**
 * 진화 반영 사거리. base는 숫자(data의 attack.range / super.range) 또는 range를 가진 spec.
 * VOLLEY(진화)는 기본 공격·궁극기 모두 +1칸. 조준 표시는 data의 range 대신 이 값을 써야 한다.
 */
export function effectiveRange(f: EvolvedLike, base: number | { range: number }): number {
  const r = typeof base === 'number' ? base : base.range;
  return isEv(f, 'volley') ? r + EVOLUTION_ABILITY.volley.rangeBonus : r;
}

/** KETTLE 분노 스택(0~5). 속으로는 0~100으로 쌓이고, 효과는 한 칸(20)이 다 차야 오른다 */
export function rageStacks(heat: number | undefined): number {
  const n = getFighter('kettle').attack.heat!.stages;
  return Math.floor(((heat ?? 0) / 100) * n + 1e-6);
}

/** 평타 사거리: effectiveRange + COG 단계(2단계부터) */
export function effectiveAttackRange(f: EvolvedLike, base: number): number {
  const r = effectiveRange(f, base);
  return f.fighterId === 'cog' && (f.cogStage ?? 0) >= 2 ? Math.max(r, getFighter('cog').super.upgrade!.range) : r;
}

/**
 * 진화 반영 이동속도(타일/초). 둔화 전 값. 클라이언트 예측(net/predict.ts)도 이 값을 써야 서버와 맞는다.
 * tick을 주면 시간제 증가(GRIZZLE 궁극기 뒤 3초 +20%)도 반영한다. tick을 안 주면 시간제 증가는 무시한다
 */
export function effectiveMoveSpeed(f: EvolvedLike, baseSpeed: number, tick?: number): number {
  let v = baseSpeed;
  if (isEv(f, 'volley')) v *= EVOLUTION_ABILITY.volley.moveSpeedMult;
  else if (tick !== undefined && grizzleBoosted(f, tick)) v *= EVOLUTION_ABILITY.grizzle.moveSpeedMult;
  // BOOMER 회전 베기 중: 이동 속도 ×1.3(진화하면 거기에 ×1.2)
  if (tick !== undefined && (f.spinUntilTick ?? 0) > tick) {
    v *= getFighter('boomer').super.spin!.speedMult;
    if (isEv(f, 'boomer')) v *= EVOLUTION_ABILITY.boomer.moveSpeedMult;
  }
  if (isEv(f, 'tremor')) v *= EVOLUTION_ABILITY.tremor.moveSpeedMult;
  if (f.fighterId === 'cog' && (f.cogStage ?? 0) >= 1) v *= getFighter('cog').super.upgrade!.speedMult;
  if (f.fighterId === 'kettle' && f.heat) v *= 1 + (getFighter('kettle').attack.heat!.speedMult - 1) * (rageStacks(f.heat) / getFighter('kettle').attack.heat!.stages);
  // SLUGGER: 풀 스매시가 장전돼 있으면 빨라진다
  if (f.fighterId === 'slugger' && f.smashReady) v *= getFighter('slugger').attack.smash!.speedMult;
  // VOLTA 질주
  if (tick !== undefined && (f.hasteUntilTick ?? 0) > tick) v *= f.hasteMult ?? 1;
  if (f.soulCharge) v *= getFighter('kinger').soulKit!.chargeSpeedMult;
  if (f.morph && isEv(f, 'kinger')) v *= EVOLUTION_ABILITY.kinger.moveSpeedMult;
  // 진화한 ARCADE의 영역 안(자신·아군 모두): +25%. 곱셈으로 합친다
  if (f.arcadeSpeed) v *= EVOLUTION_ABILITY.arcade.moveSpeedMult;
  return v;
}

/** GRIZZLE(진화)가 궁극기 뒤 이동속도 증가 중인가(렌더·UI 표시용) */
export function grizzleBoosted(f: EvolvedLike, tick: number): boolean {
  return isEv(f, 'grizzle') && (f.speedBoostUntilTick ?? 0) > tick;
}

/** CHAINER E 스킬 재사용 대기시간(초). 진화하면 5초. UI의 쿨다운 표시도 이 값을 써야 한다 */
export function effectiveSkillCooldown(f: EvolvedLike, baseSec: number): number {
  return isEv(f, 'chainer') ? EVOLUTION_ABILITY.chainer.skillCooldown : baseSec;
}

/** KARIA 대지 원소: 진화하면 배율 ×2(bonus = 배율 - 1). 기본은 data의 earth 그대로 */
export function effectiveEarth<E extends { hpBelow: number; bonus: number }>(f: EvolvedLike, earth: E): E {
  return isEv(f, 'karia') ? { ...earth, bonus: EVOLUTION_ABILITY.karia.earthMult - 1 } : earth;
}

/** KARIA 수풀 은신 시간(초): 진화하면 +0.5 */
export function effectiveStealthSec(f: EvolvedLike, baseSec: number): number {
  return isEv(f, 'karia') ? baseSec + EVOLUTION_ABILITY.karia.grassStealthBonusSec : baseSec;
}

/** KARIA 물 속박 시간(초): 진화하면 +0.5 */
export function effectiveRootSec(f: EvolvedLike, baseSec: number): number {
  return isEv(f, 'karia') ? baseSec + EVOLUTION_ABILITY.karia.waterRootBonusSec : baseSec;
}

/** BOULDER(진화)가 체력 50% 이하(정확히 50% 포함)인가. 렌더가 몸을 붉게 칠하는 기준 */
export function boulderEnraged(f: EvolvedLike & { hp: number; maxHp: number }): boolean {
  return isEv(f, 'boulder') && f.maxHp > 0 && f.hp / f.maxHp <= EVOLUTION_ABILITY.boulder.hpRatio;
}

/** 재장전 속도 배율(기본 1) */
export function reloadSpeedMult(f: EvolvedLike & { hp: number; maxHp: number }): number {
  // hasteReload는 질주가 끝나면 sim이 지운다
  return (boulderEnraged(f) ? EVOLUTION_ABILITY.boulder.reloadMult : 1) * (f.hasteReload ? EVOLUTION_ABILITY.volta.reloadMult : 1);
}

/** BASTION(진화)이 수풀 안에서 능력(충전·회복·피해)을 받는 상태인가. 렌더 표시용 */
export function bastionInBush(f: EvolvedLike): boolean {
  return isEv(f, 'bastion') && f.inBush === true;
}

/**
 * 궁극기 충전량 배율(적중·피격 충전 모두): SPARK(진화) ×1.2, BASTION(진화)이 수풀에 있으면 ×1.3. 그 외 1.
 * 충전량이 0.2칸 같은 작은 값이라 배율은 곱셈이다(최대 1까지)
 */
export function superChargeMult(f: EvolvedLike): number {
  if (isEv(f, 'spark')) return EVOLUTION_ABILITY.spark.chargeMult;
  if (bastionInBush(f)) return EVOLUTION_ABILITY.bastion.chargeMult;
  return 1;
}

/** 이 파이터가 입히는 피해에 곱할 진화 추가 배율(공통 ×1.1과 별개로 한 번 더): BASTION(진화)이 수풀에 있으면 ×1.1. 그 외 1 */
export function evolveExtraDamageMult(f: EvolvedLike): number {
  return bastionInBush(f) ? EVOLUTION_ABILITY.bastion.damageMult : 1;
}

/** TOTEM(진화) 골렘 배율: 체력 보너스(1레벨 기준, 레벨 배율 전)·속도·피해 */
export function totemGolem(f: EvolvedLike): { hpBonus: number; speedMult: number; damageMult: number } {
  return isEv(f, 'totem') ? EVOLUTION_ABILITY.totem : { hpBonus: 0, speedMult: 1, damageMult: 1 };
}
