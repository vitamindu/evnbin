/**
 * 진화 능력의 순수 계산(DOM·Three.js 없음). sim과 UI(조준 표시)·렌더가 같은 함수를 쓴다.
 * 수치는 src/data/evolution.ts의 EVOLUTION_ABILITY. 진화하지 않은 파이터는 항상 원래 값이다.
 */
import { EVOLUTION_ABILITY } from '../data/evolution';
import type { FighterId } from '../data/fighters';

/** 능력을 읽는 데 필요한 파이터 최소 필드 */
export interface EvolvedLike {
  fighterId: FighterId;
  evolved?: boolean;
  /** GRIZZLE 진화: 이 틱 전까지 이동속도 증가(sim이 궁극기 사용 때 채운다) */
  speedBoostUntilTick?: number;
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

/**
 * 진화 반영 이동속도(타일/초). 둔화 전 값. 클라이언트 예측(net/predict.ts)도 이 값을 써야 서버와 맞는다.
 * tick을 주면 시간제 증가(GRIZZLE 궁극기 뒤 3초 +20%)도 반영한다. tick을 안 주면 시간제 증가는 무시한다
 */
export function effectiveMoveSpeed(f: EvolvedLike, baseSpeed: number, tick?: number): number {
  if (isEv(f, 'volley')) return baseSpeed * EVOLUTION_ABILITY.volley.moveSpeedMult;
  if (tick !== undefined && grizzleBoosted(f, tick)) return baseSpeed * EVOLUTION_ABILITY.grizzle.moveSpeedMult;
  return baseSpeed;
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
  return boulderEnraged(f) ? EVOLUTION_ABILITY.boulder.reloadMult : 1;
}
