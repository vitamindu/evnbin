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

/** 진화 반영 이동속도(타일/초). 둔화 전 값. 클라이언트 예측(net/predict.ts)도 이 값을 써야 서버와 맞는다 */
export function effectiveMoveSpeed(f: EvolvedLike, baseSpeed: number): number {
  return isEv(f, 'volley') ? baseSpeed * EVOLUTION_ABILITY.volley.moveSpeedMult : baseSpeed;
}

/** BOULDER(진화)가 체력 50% 이하(정확히 50% 포함)인가. 렌더가 몸을 붉게 칠하는 기준 */
export function boulderEnraged(f: EvolvedLike & { hp: number; maxHp: number }): boolean {
  return isEv(f, 'boulder') && f.maxHp > 0 && f.hp / f.maxHp <= EVOLUTION_ABILITY.boulder.hpRatio;
}

/** 재장전 속도 배율(기본 1) */
export function reloadSpeedMult(f: EvolvedLike & { hp: number; maxHp: number }): number {
  return boulderEnraged(f) ? EVOLUTION_ABILITY.boulder.reloadMult : 1;
}
