import type { Unit } from './types';

/** 점프(leap)·VELIKA R 도약(cageLeap) 중인가. 공중에 있는 동안은 대상 지정·피해·넉백을 받지 않고 투사체가 지나간다 */
export function isAirborne(u: Unit): boolean {
  return u.type === 'fighter' && ((u.action?.kind === 'leap' && u.action.windup === undefined) || u.action?.kind === 'cageLeap');
}

/** 저지 불가: 기절·속박·넉백·끌어당김이 걸리지 않는다(피해는 받는다). KINGER 궁극기 준비 중 */
export function isUnstoppable(u: Unit): boolean {
  return u.type === 'fighter' && u.action?.kind === 'leap' && u.action.windup === true;
}

/** 지금 피해를 받을 수 있는가(살아 있고 공중·KINGER 변신 모션이 아님) */
export function isHittable(u: Unit): boolean {
  return u.alive && !isAirborne(u) && !(u.type === 'fighter' && u.action?.kind === 'morph');
}

/** 이름표에 보이는 군중 제어(하드 CC). 둔화(슬로우)는 하드 CC가 아니라 보이지 않는다. 겹치면 기절 > 넉백 > 속박 */
export type CcKind = 'stun' | 'sleep' | 'knockback' | 'root';

/** 화면(닉네임 칸)에 보일 CC 이름 */
export const CC_NAME: Record<CcKind, string> = { stun: '기절', sleep: '수면', knockback: '넉백', root: '속박' };

/**
 * 이 파이터에게 걸려 있는 군중 제어. 없으면 null.
 * - 기절: stunnedUntilTick이 아직 안 지남(Chainer E2 등)
 * - 넉백: 밀려나는 중(action knockback)
 * - 속박: rootedUntilTick이 아직 안 지남(KARIA 물 원소)
 * 둔화(적 지대 안)는 하드 CC가 아니라서 표시하지 않는다.
 */
export function ccOf(view: { readonly tick: number }, u: Unit): CcKind | null {
  if (u.type !== 'fighter' || !u.alive) return null;
  if ((u.stunnedUntilTick ?? 0) > view.tick) return (u.sleep?.untilTick ?? 0) > view.tick ? 'sleep' : 'stun';
  if (u.action?.kind === 'knockback') return 'knockback';
  if ((u.rootedUntilTick ?? 0) > view.tick) return 'root';
  return null;
}
