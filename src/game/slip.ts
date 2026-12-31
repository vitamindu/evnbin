import type { Vec2 } from './types';

/** 구름(DOZE) 위에서 미끄러지는 이동. turn = 1초에 바뀔 수 있는 이동 벡터 길이(1 = 전속력 한 방향) */
export interface Slip {
  x: number;
  y: number;
  turn: number;
}

/**
 * 한 틱: 지금 미끄러지는 방향에서 입력 방향으로 조금씩만 다가간다. 서버(sim)와 클라이언트 예측(net/predict)이 같은 함수를 쓴다.
 * 구름에 막 들어왔으면(prev 없음) 입력 그대로에서 시작한다.
 */
export function slipStep(prev: Slip | undefined, move: Vec2, turn: number, dt: number): Slip {
  if (!prev) return { x: move.x, y: move.y, turn };
  const dx = move.x - prev.x;
  const dy = move.y - prev.y;
  const l = Math.hypot(dx, dy);
  const step = turn * dt;
  if (l <= step) return { x: move.x, y: move.y, turn };
  return { x: prev.x + (dx / l) * step, y: prev.y + (dy / l) * step, turn };
}
