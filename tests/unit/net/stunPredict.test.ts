import { describe, expect, it } from 'vitest';
import { measureStun } from './stunHarness';

/** 온라인: 기절한 동안 스틱을 돌려도 내 캐릭터가 바닥에서 미끄러지지 않고, 풀릴 때 뒤로 당겨지지 않는다 */
describe('온라인 기절(VELIKA 갈고리 → 평타 연속)', () => {
  it.each([
    [30, 0],
    [30, 0.3],
    [75, 0],
    [75, 0.3],
    [120, 0.3],
  ])('단방향 지연 %ims, 스틱 회전 %f/틱', (latencyMs, turn) => {
    const m = measureStun(latencyMs, turn);
    expect(m.slide).toBeLessThan(0.02); // 기절 중 미끄러진 거리
    expect(m.running).toBe(0); // 기절 중 달리는 동작
    expect(m.turned).toBeLessThan(0.01); // 기절 중 몸 돌림
    if (!turn) expect(m.back).toBeLessThan(0.02); // 풀린 뒤 뒤로 당겨짐
    expect(m.maxStep).toBeLessThan(0.08); // 한 프레임(90Hz)에 튄 거리
  });

  it('속박도 같다', () => {
    const m = measureStun(75, 0, 'root');
    expect(m).toMatchObject({ running: 0, turned: 0 });
    expect(m.slide).toBeLessThan(0.02);
    expect(m.back).toBeLessThan(0.02);
  });
});
