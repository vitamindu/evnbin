import { describe, expect, it } from 'vitest';
import { openRun, runOnline, type Frame } from './dashHarness';

/** 온라인: 끌려가기(TREMOR)·밀려나기(BELLOWS)·새 조종 중 본체 고정(BEACON)·도약(COG)이 끊기거나 튀지 않는다 */
const maxStep = (fr: Frame[]) => Math.max(0, ...fr.slice(1).map((f, i) => Math.hypot(f.shown.x - fr[i]!.shown.x, f.shown.y - fr[i]!.shown.y)));

describe.each([40, 100])('단방향 지연 %ims', (latencyMs) => {
  it('끌려가는 동안 화면이 순간이동하지 않고 서버와 같은 곳에서 멈춘다', () => {
    const { spot, dir } = openRun(8);
    const to = { x: spot.x + Math.cos(dir) * 5, y: spot.y + Math.sin(dir) * 5 };
    const r = runOnline({
      fighter: 'rivet', latencyMs, durationMs: 2600, script: [],
      setup: (_m, me) => void (me.pos = { ...spot }),
      beforeServerTick: (m, me) => {
        if (m.sim.tick >= 30 && m.sim.tick < 50) (m.sim as any).pullUnit(me, { ...to, gap: 0.9, speed: 7 }, 50);
      },
    });
    const me = r.match.sim.units[0]!;
    const last = r.frames.at(-1)!;
    expect(Math.hypot(me.pos.x - to.x, me.pos.y - to.y)).toBeCloseTo(0.9, 1);
    expect(Math.hypot(last.shown.x - me.pos.x, last.shown.y - me.pos.y)).toBeLessThan(0.05);
    expect(maxStep(r.frames.filter((f) => f.ms > 300))).toBeLessThan(0.45);
  });

  it('4칸 밀려나도 걷던 방향 뒤로 당겨지지 않는다', () => {
    const { spot, dir } = openRun(8);
    const c = Math.cos(dir);
    const s = Math.sin(dir);
    const r = runOnline({
      fighter: 'rivet', latencyMs, durationMs: 2400, script: [],
      hold: { fromMs: 100, toMs: 2400, vec: { x: c, y: s } },
      setup: (_m, me) => void (me.pos = { ...spot }),
      beforeServerTick: (m, me) => {
        if (m.sim.tick === 30) (m.sim as any).applyKnockback(me, c, s, 4, dir);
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

  it('새를 조종하는 동안 본체는 가만히 있고, 터뜨린 뒤 바로 걷는다', () => {
    const { spot, dir } = openRun(8);
    const c = Math.cos(dir);
    const s = Math.sin(dir);
    const r = runOnline({
      fighter: 'beacon', latencyMs, durationMs: 3500,
      script: [{ atMs: 800, type: 'super', aim: { x: c, y: s } }, { atMs: 1900, type: 'super', aim: null }],
      hold: { fromMs: 1300, toMs: 3500, vec: { x: c, y: s } },
      setup: (_m, me, foe) => {
        me.pos = { ...spot };
        me.superCharge = 1;
        foe.pos = { ...foe.spawn };
      },
    });
    const at = (ms: number) => r.frames.filter((f) => f.ms <= ms).at(-1)!.shown;
    expect(Math.hypot(at(1880).x - at(1250).x, at(1880).y - at(1250).y)).toBeLessThan(0.05);
    const end = at(3490);
    expect((end.x - spot.x) * c + (end.y - spot.y) * s).toBeGreaterThan(2);
    expect(maxStep(r.frames.filter((f) => f.ms > 1300))).toBeLessThan(0.12);
  });

  it('BAIT: 바늘이 걸린 적 앞까지 날아가는 동안 튀지 않고 서버와 같은 곳에 선다', () => {
    const { spot, dir } = openRun(8);
    const r = runOnline({
      fighter: 'bait', latencyMs, durationMs: 2600,
      script: [{ atMs: 800, type: 'super', aim: { x: Math.cos(dir), y: Math.sin(dir) } }],
      setup: (_m, me) => {
        me.pos = { ...spot };
        me.superCharge = 1;
      },
      beforeServerTick: (m, _me) => {
        const foe = m.sim.units.find((u: any) => u.type === 'fighter' && u.team !== m.sim.units[0]!.team)!;
        foe.pos = { x: spot.x + Math.cos(dir) * 5.5, y: spot.y + Math.sin(dir) * 5.5 };
      },
    });
    const me = r.match.sim.units[0]!;
    const last = r.frames.at(-1)!;
    expect(Math.hypot(me.pos.x - spot.x, me.pos.y - spot.y)).toBeGreaterThan(4);
    expect(Math.hypot(last.shown.x - me.pos.x, last.shown.y - me.pos.y)).toBeLessThan(0.05);
    expect(maxStep(r.frames.filter((f) => f.ms > 300))).toBeLessThan(0.7);
  });

  it('도약은 뒤로 튀지 않고 도착한 곳에 선다', () => {
    const { spot, dir } = openRun(5);
    const c = Math.cos(dir);
    const s = Math.sin(dir);
    const r = runOnline({
      fighter: 'cog', latencyMs, durationMs: 2500,
      script: [{ atMs: 800, type: 'super', aim: { x: c, y: s } }],
      setup: (_m, me) => {
        me.pos = { ...spot };
        me.superCharge = 1;
      },
    });
    let back = 0;
    let max = -Infinity;
    for (const f of r.frames.filter((x) => x.ms > 300)) {
      const along = (f.shown.x - spot.x) * c + (f.shown.y - spot.y) * s;
      max = Math.max(max, along);
      back = Math.max(back, max - along);
    }
    expect(max).toBeCloseTo(2.5, 1);
    expect(back).toBeLessThan(0.1);
  });

  it('왕복 돌진(BOBBIN)은 끝까지 갔다가 끊김 없이 출발한 자리로 돌아온다', () => {
    const { spot, dir } = openRun(8);
    const c = Math.cos(dir);
    const s = Math.sin(dir);
    const r = runOnline({
      fighter: 'bobbin', latencyMs, durationMs: 3000,
      script: [{ atMs: 800, type: 'super', aim: { x: c, y: s } }],
      setup: (_m, me, foe) => {
        me.pos = { ...spot };
        me.superCharge = 1;
        foe.pos = { ...foe.spawn };
      },
    });
    const along = r.frames.map((f) => (f.shown.x - spot.x) * c + (f.shown.y - spot.y) * s);
    expect(Math.max(...along)).toBeGreaterThan(5.5);
    expect(Math.max(...along)).toBeLessThan(6.1);
    expect(along.at(-1)!).toBeCloseTo(0, 1);
    // 방향은 딱 한 번만 바뀐다(갔다가 튀거나 다시 나가지 않는다)
    const top = along.indexOf(Math.max(...along));
    let wrong = 0;
    along.forEach((a, i) => {
      if (i && (i <= top ? along[i - 1]! - a : a - along[i - 1]!) > 0.05) wrong++;
    });
    expect(wrong).toBe(0);
    expect(maxStep(r.frames.filter((f) => f.ms > 300))).toBeLessThan(0.6);
  });

  it('KETTLE이 끓어 빨라져도, DOZE 구름 위에서 미끄러져도 화면이 튀지 않는다', () => {
    const { spot, dir } = openRun(8);
    const vec = { x: Math.cos(dir), y: Math.sin(dir) };
    for (const slippery of [false, true]) {
      const r = runOnline({
        fighter: 'kettle', latencyMs, durationMs: 2600, script: [],
        hold: { fromMs: 300, toMs: 2600, vec },
        setup: (_m, me) => void (me.pos = { ...spot }),
        beforeServerTick: (m, me) => {
          me.heat = 100;
          me.lastCombatTick = m.sim.tick;
          if (slippery && m.sim.tick === 1) m.sim.zones.push({ id: 9999, type: 'zone', ownerId: -1, team: me.team === 0 ? 1 : 0, pos: { ...spot }, radius: 20, untilTick: 9999, slow: 0, dps: 0, look: 'cloud', bornTick: 0, cloud: { every: 9999, turn: 2.2 } });
        },
      });
      const walk = r.frames.filter((f) => f.ms > 1200);
      const steps = walk.slice(1).map((f, i) => (f.shown.x - walk[i]!.shown.x) * vec.x + (f.shown.y - walk[i]!.shown.y) * vec.y);
      expect(Math.min(...steps), String(slippery)).toBeGreaterThan(-0.01);
      expect(maxStep(walk)).toBeLessThan(0.12);
      const last = r.frames.at(-1)!;
      expect((last.shown.x - spot.x) * vec.x + (last.shown.y - spot.y) * vec.y).toBeGreaterThan(4.5);
    }
  });
});
