import { describe, expect, it } from 'vitest';
import { getMap } from '../../../src/data/maps';
import type { Vec2 } from '../../../src/game/types';
import { Grid, Tile, circleBlocked } from '../../../src/game/world';
import { measure, runOnline, type Metrics } from './dashHarness';

/**
 * VELIKA 갈고리(E1 비행·끌려가기)와 E2 돌진이 온라인에서 매끄럽게 그려지는가.
 * 진짜 서버 Match + 진짜 OnlineSession을 가짜 시계·네트워크로 돌리고 프레임(90Hz)마다 화면 위치를 잰다(dashHarness).
 * 재발 방지: 되감김·멈춤·한 프레임 점프가 임계 이하여야 한다.
 */
const grid = new Grid(getMap('blossom-arena'));

/** 벽(Wall/HardWall) 앞 2.5칸에 서서 벽 쪽(dir)으로 갈고리를 던질 수 있고, 벽 반대쪽(-dir)으로 5칸이 비어 있는 자리 */
function hookSpot(): { spot: Vec2; dir: number } {
  for (let ty = 3; ty < grid.height - 3; ty++)
    for (let tx = 3; tx < grid.width - 3; tx++) {
      const t = grid.get(tx, ty);
      if (t !== Tile.Wall && t !== Tile.HardWall) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const spot = { x: tx + 0.5 - dx * 2.5, y: ty + 0.5 - dy * 2.5 };
        let ok = true;
        for (let k = -3; k <= 1.4 && ok; k += 0.1) ok = !circleBlocked(grid, spot.x + dx * k, spot.y + dy * k, 0.5);
        // 벽 앞 칸이 막혀 있지 않아야 한다(갈고리는 첫 벽에 붙는다)
        if (ok) return { spot, dir: Math.atan2(dy, dx) };
      }
    }
  throw new Error('no hook spot');
}

const H = hookSpot();
const hookAim: Vec2 = { x: Math.cos(H.dir), y: Math.sin(H.dir) };
const backAim: Vec2 = { x: -hookAim.x, y: -hookAim.y };
const FAR: Vec2 = { x: 2, y: 2 };
const PRESS = 1500;
const E2_AT = PRESS + 1600;

const fmt = (m: Metrics) => `window=${m.windowMs.toFixed(0)}ms stalls=${m.stalls} maxStep=${m.maxStepPct.toFixed(1)}% back=${m.reversals}f/${m.maxBackwards.toFixed(2)}t corr=${m.corrections}/${m.maxCorrection.toFixed(2)}t total=${m.total.toFixed(2)}t cam=${m.camMaxStep.toFixed(3)}t/${m.camReversals}`;

/** 연속 프레임 사이 화면 위치의 최대 점프(타일). 90Hz에서 속도 15타일/초면 정상 한 프레임은 약 0.17 */
function maxJump(res: ReturnType<typeof runOnline>, from: number, to: number): number {
  const fr = res.frames.filter((f) => f.ms >= from && f.ms <= to);
  let m = 0;
  for (let i = 1; i < fr.length; i++) m = Math.max(m, Math.hypot(fr[i]!.shown.x - fr[i - 1]!.shown.x, fr[i]!.shown.y - fr[i - 1]!.shown.y));
  return m;
}

const base = {
  fighter: 'velika' as const,
  script: [
    { atMs: PRESS, type: 'skill' as const, aim: hookAim },
    { atMs: E2_AT, type: 'skill' as const, aim: backAim },
  ],
  setup: (_m: unknown, me: { pos: Vec2 }, e: { pos: Vec2 }) => {
    me.pos = { ...H.spot };
    e.pos = { ...FAR };
  },
  durationMs: E2_AT + 1500,
};

describe('VELIKA E1(갈고리·끌려가기)·E2(돌진) 온라인 매끄러움', () => {
  for (const latencyMs of [30, 60, 100]) {
    for (const jitterMs of [0, 12]) {
      it(`내 캐릭터: 단방향 ${latencyMs}ms ± ${jitterMs}`, () => {
        const res = runOnline({ ...base, latencyMs, jitterMs, setup: base.setup as never });
        const e1 = measure(res, H.dir, PRESS, E2_AT - 100);
        const e2 = measure(res, H.dir + Math.PI, E2_AT, E2_AT + 1000);
        console.log(`[velika] lat=${latencyMs}±${jitterMs}\n   E1 ${fmt(e1)} jump=${maxJump(res, PRESS, E2_AT - 100).toFixed(2)}\n   E2 ${fmt(e2)} jump=${maxJump(res, E2_AT, E2_AT + 1000).toFixed(2)}`);
        expect(e1.total, 'E1로 끌려감').toBeGreaterThan(0.5);
        expect(e2.total, 'E2로 돌진').toBeGreaterThan(1.2);
        for (const m of [e1, e2]) {
          expect(m.reversals, '되감김').toBe(0);
          expect(m.camReversals, '카메라 되돌아감').toBe(0);
        }
        expect(e1.stalls, 'E1 멈춤').toBe(0);
        expect(e2.stalls, 'E2 멈춤(시작 보정 구간 1프레임까지)').toBeLessThanOrEqual(1);
        // 한 프레임 점프: 정상 최고 속도 15타일/초 → 90Hz 한 프레임 0.17. E2는 서버가 알려 주기 전에 끝날 만큼 짧아(133ms)
        // 시작 보정이 한 번 들어가지만 한 프레임 0.45(= 2타일 돌진이 한 프레임에 튀는 것의 1/4) 이하여야 한다.
        // 수정 전에는 돌진 끝에서 예측 위치로 튀어 0.5~0.67이었다
        expect(maxJump(res, PRESS, E2_AT - 100)).toBeLessThan(0.45);
        expect(maxJump(res, E2_AT, E2_AT + 1000)).toBeLessThan(0.45);
      });
    }
  }

  it('상대 VELIKA의 갈고리·돌진을 보는 화면(원격 보간)', () => {
    const res = runOnline({ ...base, latencyMs: 30, jitterMs: 12, dasher: 'other', setup: base.setup as never });
    const e1 = measure(res, H.dir, PRESS, E2_AT - 100);
    const e2 = measure(res, H.dir + Math.PI, E2_AT, E2_AT + 1000);
    console.log(`[velika] 상대 E1 ${fmt(e1)} jump=${maxJump(res, PRESS, E2_AT - 100).toFixed(2)}\n   E2 ${fmt(e2)} jump=${maxJump(res, E2_AT, E2_AT + 1000).toFixed(2)}`);
    expect(e1.reversals).toBe(0);
    expect(e2.reversals).toBe(0);
    expect(e1.stalls).toBe(0);
    expect(e2.stalls).toBe(0);
    expect(maxJump(res, PRESS, E2_AT - 100)).toBeLessThan(0.3);
    expect(maxJump(res, E2_AT, E2_AT + 1000)).toBeLessThan(0.3);
  });
});
