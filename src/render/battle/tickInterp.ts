import type { Vec2 } from '../../game/types';

/** 이 거리(타일)보다 크게 한 틱에 움직이면 순간이동으로 보고 보간하지 않는다(부활·순간이동) */
export const JUMP_DIST = 2;

/**
 * 틱마다 새 위치(next)가 들어올 때, 다음 틱 구간의 보간 시작점(prev)을 정한다.
 * 보통은 지난 틱의 위치(curr)이고, 순간이동이면 보간 없이 바로 next.
 */
export function nextPrev(curr: Vec2, next: Vec2): Vec2 {
  return Math.hypot(next.x - curr.x, next.y - curr.y) > JUMP_DIST ? { ...next } : curr;
}

/** 틱 사이 진행률 alpha(0~1)의 화면 위치 */
export function lerpPos(prev: Vec2, curr: Vec2, alpha: number): Vec2 {
  return { x: prev.x + (curr.x - prev.x) * alpha, y: prev.y + (curr.y - prev.y) * alpha };
}
