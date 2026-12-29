import { describe, expect, it } from 'vitest';
import { getFighter } from '../../../src/data/fighters';
import { bounceWallRadius, traceBouncePath } from '../../../src/game/bouncePath';
import { Grid } from '../../../src/game/world';
import { attack, fighters, makeSim, run, superIn, testMap, tick } from './helpers';

describe('traceBouncePath (벽 반사 조준선)', () => {
  it('벽이 없으면 기본 사거리 직선(2점)을 돌려준다', () => {
    const grid = new Grid(testMap(24, 15, [[3, 7, 'A']]));
    const pts = traceBouncePath(grid, { x: 3.5, y: 7.5 }, 0, {
      range: 6.3,
      radius: bounceWallRadius(getFighter('prism').attack.projectileRadius, false),
      bounces: 4,
      bounceRange: 2,
      bounceRangeMax: 2,
    });
    expect(pts).toHaveLength(2);
    expect(pts[1]!.x).toBeCloseTo(3.5 + 6.3, 5);
    expect(pts[1]!.y).toBeCloseTo(7.5, 5);
  });

  it('PRISM 평타: 벽에 튕기면 반사되고 bounceRangeMax(+2칸)만큼 총 사거리가 늘어난다', () => {
    const map = testMap(20, 15, [[3, 7, 'A']]);
    const sim = makeSim(map, [{ id: 'prism' }], { dummies: false });
    const me = fighters(sim)[0]!;
    me.pos = { x: 4.5, y: 2.8 };
    const dir = -Math.PI / 4; // 오른쪽 위 벽(y=1)을 향해 비스듬히
    const P = getFighter('prism').attack;
    const pts = traceBouncePath(sim.grid, me.pos, dir, {
      range: P.range,
      radius: bounceWallRadius(P.projectileRadius, false),
      bounces: P.bounces!,
      bounceRange: P.bounceRange,
      bounceRangeMax: P.bounceRangeMax,
    });
    expect(pts.length).toBeGreaterThanOrEqual(3); // 최소 1번 반사
    // 1번 이상 튕겼으므로 총 길이가 range + bounceRangeMax(8.3)와 일치
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      totalLen += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
    }
    expect(totalLen).toBeCloseTo(P.range + P.bounceRangeMax!, 2);
    // 실제 sim 투사체의 끝 위치와 조준선 끝 위치가 일치
    tick(sim, { [me.id]: attack({ x: Math.cos(dir), y: Math.sin(dir) }) });
    const shot = sim.projectiles[0]!;
    run(sim, 60);
    const end = pts[pts.length - 1]!;
    expect(Math.hypot(shot.pos.x - end.x, shot.pos.y - end.y)).toBeLessThan(0.25);
  });

  it('SLUGGER 궁극기: 좁은 통로에서 여러 번 튕기며 maxDisplayRange(12칸)까지만 표시한다', () => {
    const map = testMap(20, 7, [[3, 3, 'A']]); // 위 y=1, 아래 y=6 벽 사이 5칸 통로
    const sim = makeSim(map, [{ id: 'slugger' }], { dummies: false });
    const me = fighters(sim)[0]!;
    const S = getFighter('slugger').super;
    const dir = Math.PI / 3;
    const pts = traceBouncePath(sim.grid, me.pos, dir, {
      range: S.range,
      radius: bounceWallRadius(S.projectileRadius, true),
      bounces: S.bounces!,
      maxDisplayRange: 12,
    });
    expect(pts.length).toBeGreaterThanOrEqual(4); // 2번 이상 튕김
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      totalLen += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
    }
    expect(totalLen).toBeCloseTo(12, 2);
    // 실제 발사한 공도 첫 반사 후 같은 방향으로 꺾인다
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: Math.cos(dir), y: Math.sin(dir) }) });
    const ball = sim.projectiles[0]!;
    for (let i = 0; i < 40 && ball.bounces === S.bounces; i++) tick(sim);
    expect(ball.bounces).toBeLessThan(S.bounces!);
    const seg1 = { x: pts[2]!.x - pts[1]!.x, y: pts[2]!.y - pts[1]!.y };
    const dot = (seg1.x * ball.vel.x + seg1.y * ball.vel.y) / (Math.hypot(seg1.x, seg1.y) * Math.hypot(ball.vel.x, ball.vel.y));
    expect(dot).toBeGreaterThan(0.99);
  });
});
