import { describe, expect, it } from 'vitest';
import { openRun, runOnline } from './dashHarness';

/** 온라인: 걷다가 옆으로 밀려나도 내 캐릭터가 진행 방향 뒤로 끌려가지 않는다(패치 2.10.6) */
describe('온라인 넉백', () => {
  it.each([40, 100])('단방향 지연 %ims: 뒤로 0.1칸 넘게 당겨지지 않는다', (latencyMs) => {
    const { spot, dir } = openRun(8);
    const c = Math.cos(dir);
    const s = Math.sin(dir);
    const r = runOnline({
      fighter: 'rivet',
      latencyMs,
      durationMs: 2200,
      script: [],
      hold: { fromMs: 100, toMs: 2200, vec: { x: c, y: s } },
      setup: (_m, me) => void (me.pos = { ...spot }),
      beforeServerTick: (m, me) => {
        if (m.sim.tick === 30) (m.sim as any).applyKnockback(me, -s, c, 1, 0);
      },
    });
    let max = -Infinity;
    let back = 0;
    for (const f of r.frames) {
      const along = (f.shown.x - spot.x) * c + (f.shown.y - spot.y) * s;
      max = Math.max(max, along);
      back = Math.max(back, max - along);
    }
    expect(back).toBeLessThan(0.1);
  });
});
