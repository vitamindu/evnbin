import { describe, expect, it } from 'vitest';
import { openRun, runOnline } from './dashHarness';

/** 온라인: 내 죽음은 화면 시간에 맞춰 적용한다. 그때까지 캐릭터는 멈추지 않는다(패치 2.10.4) */
describe('온라인 내 죽음 시점', () => {
  it('서버에서 죽은 직후에도 화면 시간이 따라올 때까지 계속 움직인다', () => {
    const { spot, dir } = openRun(6);
    let killedAt = -1;
    const r = runOnline({
      fighter: 'rivet',
      latencyMs: 40,
      durationMs: 1600,
      script: [],
      hold: { fromMs: 100, toMs: 1600, vec: { x: Math.cos(dir), y: Math.sin(dir) } },
      setup: (_m, me) => void (me.pos = { ...spot }),
      beforeServerTick: (m, me) => {
        if (m.sim.tick === 24 && me.alive) {
          killedAt = 24;
          (m.sim as any).damage(me, 1e9, m.sim.units[1]!.id, false);
        }
      },
    });
    expect(killedAt).toBe(24);
    // 죽음이 담긴 snap이 도착(+40ms)한 뒤 약 100ms 동안 캐릭터는 앞으로 간다
    const deathMs = r.frames.find((f) => f.serverTick > 24)!.ms;
    const after = r.frames.filter((f) => f.ms > deathMs + 45 && f.ms < deathMs + 110);
    const moved = Math.hypot(after.at(-1)!.shown.x - after[0]!.shown.x, after.at(-1)!.shown.y - after[0]!.shown.y);
    expect(moved).toBeGreaterThan(0.1);
  });
});
