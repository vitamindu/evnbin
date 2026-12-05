import { describe, expect, it } from 'vitest';
import { getMap } from '../../../src/data/maps';
import type { Vec2 } from '../../../src/game/types';
import { Grid, Tile, circleBlocked } from '../../../src/game/world';
import { measure, openRun, runOnline, type Metrics, type RunOptions } from './dashHarness';

/**
 * 온라인 돌진이 매끄럽게 그려지는가(서버 권위 + 스냅샷 보간 + 내 캐릭터 예측).
 * 진짜 서버 Match + 진짜 OnlineSession을 가짜 시계·가짜 네트워크(지연·지터)로 돌리고,
 * 프레임(90Hz)마다 "화면에 그려진 내 캐릭터 위치"와 카메라 초점을 기록해서 불연속을 센다.
 * predictDash=false가 수정 전(돌진 중 예측 없이 서버 상태를 지연 보간해서 그림), true가 수정 후.
 */

const run = openRun(5);
const dirVec: Vec2 = { x: Math.cos(run.dir), y: Math.sin(run.dir) };
const at = (d: number): Vec2 => ({ x: run.spot.x + dirVec.x * d, y: run.spot.y + dirVec.y * d });
const FAR: Vec2 = { x: 2, y: 2 };
const PRESS = 1500;

const grid = new Grid(getMap('blossom-arena'));
/** tile 종류 칸 중 앞이 비어 있는 곳: 서 있을 자리·조준 벡터 */
function spotForTile(tile: Tile): { spot: Vec2; aim: Vec2; dir: number } {
  for (let ty = 2; ty < grid.height - 2; ty++)
    for (let tx = 2; tx < grid.width - 2; tx++) {
      if (grid.get(tx, ty) !== tile) continue;
      const target = { x: tx + 0.5, y: ty + 0.5 };
      for (let i = 0; i < 8; i++) {
        const dir = (i * Math.PI) / 4;
        const spot = { x: target.x - Math.cos(dir) * 2, y: target.y - Math.sin(dir) * 2 };
        let ok = true;
        for (let t = -1; t <= 1.5 && ok; t += 0.1) ok = !circleBlocked(grid, spot.x + Math.cos(dir) * t, spot.y + Math.sin(dir) * t, 0.5) && !circleBlocked(grid, spot.x - Math.cos(dir), spot.y - Math.sin(dir), 0.5);
        if (ok) return { spot, aim: { x: (target.x - spot.x) / 7, y: (target.y - spot.y) / 7 }, dir };
      }
    }
  throw new Error(`no spot for ${tile}`);
}

interface Case {
  name: string;
  fighter: RunOptions['fighter'];
  opts: Partial<RunOptions>;
  dir: number;
  /** 측정 구간 끝(ms) */
  until: number;
  /** 측정 구간 시작(ms). 기본 PRESS */
  from?: number;
}

const bush = spotForTile(Tile.Bush);
const cases: Case[] = [
  {
    name: 'CHAINER E1',
    fighter: 'chainer',
    dir: run.dir,
    until: PRESS + 1100,
    opts: { script: [{ atMs: PRESS, type: 'skill', aim: dirVec }], setup: (_m, me, e) => { me.pos = { ...run.spot }; e.pos = { ...FAR }; } },
  },
  {
    name: 'CHAINER E1 (스틱 잡고 이동 중)',
    fighter: 'chainer',
    dir: run.dir,
    until: PRESS + 1100,
    opts: {
      script: [{ atMs: PRESS, type: 'skill', aim: dirVec }],
      hold: { fromMs: 1100, toMs: PRESS + 1100, vec: dirVec },
      setup: (_m, me, e) => { me.pos = at(-1); e.pos = { ...FAR }; },
    },
  },
  {
    name: 'CHAINER E1 → E2 날아가기',
    fighter: 'chainer',
    dir: run.dir,
    from: PRESS + 1000,
    until: PRESS + 2000,
    opts: {
      script: [
        { atMs: PRESS, type: 'skill', aim: dirVec },
        { atMs: PRESS + 1000, type: 'skill', aim: dirVec },
      ],
      setup: (_m, me, e) => { me.pos = { ...run.spot }; e.pos = at(4.2); },
    },
  },
  {
    name: 'KARIA E',
    fighter: 'karia',
    dir: run.dir,
    until: PRESS + 1100,
    opts: { script: [{ atMs: PRESS, type: 'skill', aim: dirVec }], setup: (_m, me, e) => { me.pos = { ...run.spot }; e.pos = at(2.4); } },
  },
  {
    name: 'KARIA W',
    fighter: 'karia',
    dir: bush.dir,
    until: PRESS + 1100,
    opts: { script: [{ atMs: PRESS, type: 'skill', aim: bush.aim }], setup: (_m, me, e) => { me.pos = { ...bush.spot }; e.pos = { ...FAR }; } },
  },
  {
    name: 'REAPER 평타 돌진',
    fighter: 'reaper',
    dir: run.dir,
    until: PRESS + 1100,
    opts: { script: [{ atMs: PRESS, type: 'attack', aim: dirVec }], setup: (_m, me, e) => { me.pos = { ...run.spot }; e.pos = { ...FAR }; } },
  },
  {
    name: 'BOULDER 궁극기 돌진',
    fighter: 'boulder',
    dir: run.dir,
    until: PRESS + 2600,
    opts: {
      script: [{ atMs: PRESS, type: 'super', aim: dirVec }],
      setup: (_m, me, e) => { me.pos = { ...run.spot }; e.pos = { ...FAR }; me.superCharge = 1; },
    },
  },
];

const fmt = (m: Metrics) =>
  `lag=${m.startLagMs.toFixed(0)}ms window=${m.windowMs.toFixed(0)}ms stalls=${m.stalls} maxStep=${m.maxStepPct.toFixed(1)}% back=${m.reversals}f/${m.maxBackwards.toFixed(2)}t corr=${m.corrections}/${m.maxCorrection.toFixed(2)}t total=${m.total.toFixed(2)}t cam=${m.camMaxStep.toFixed(3)}t/${m.camReversals}`;

function go(c: Case, extra: Partial<RunOptions>) {
  const res = runOnline({ fighter: c.fighter, latencyMs: 30, durationMs: c.until + 600, script: [], ...c.opts, ...extra });
  return { res, m: measure(res, c.dir, c.from ?? PRESS, c.until) };
}

describe('온라인 돌진 매끄러움 (수정 전 predictDash=false ↔ 수정 후 true)', () => {
  for (const c of cases) {
    for (const latencyMs of [30, 60]) {
      it(`${c.name} 단방향 ${latencyMs}ms`, () => {
        const before = go(c, { latencyMs, predictDash: false });
        const after = go(c, { latencyMs, predictDash: true });
        console.log(`[dash-online] ${c.name} lat=${latencyMs}\n   수정 전 ${fmt(before.m)}\n   수정 후 ${fmt(after.m)}`);
        // 서버에서 실제로 돌진이 일어났다
        expect(before.res.dashTicks, '돌진이 일어남').not.toBeNull();
        // 수정 후: 되감김·멈춤이 없고, 화면이 움직이기 시작하는 시각이 수정 전보다 늦어지지 않는다
        expect(after.m.reversals, '되감김 프레임').toBe(0);
        expect(after.m.stalls, '멈춘 프레임').toBe(0);
        expect(after.m.camReversals, '카메라 되돌아감').toBe(0);
        expect(after.m.startLagMs).toBeLessThanOrEqual(before.m.startLagMs + 1);
        // 총 이동 거리는 서버와 같다(수정 전과 같은 곳에 선다)
        expect(after.m.total).toBeCloseTo(before.m.total, 1);
      });
    }
  }
});

describe('다른 사람의 돌진을 보는 화면(원격 보간)도 매끄럽다', () => {
  for (const c of cases.filter((x) => ['CHAINER E1', 'KARIA E', 'REAPER 평타 돌진', 'BOULDER 궁극기 돌진'].includes(x.name))) {
    it(`${c.name} (상대 돌진, 지연 30ms ± 지터 12ms)`, () => {
      const res = runOnline({ fighter: c.fighter, latencyMs: 30, jitterMs: 12, durationMs: c.until + 600, script: [], ...c.opts, dasher: 'other' });
      const m = measure(res, c.dir, PRESS, c.until);
      console.log(`[dash-online] 상대 ${c.name}: ${fmt(m)}`);
      expect(res.dashTicks).not.toBeNull();
      expect(m.reversals).toBe(0);
      expect(m.stalls).toBe(0);
      expect(m.total).toBeGreaterThan(1);
    });
  }
});
