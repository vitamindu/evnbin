import { describe, expect, it } from 'vitest';
import { attack, fighters, makeSim, ofType, testMap, tick } from './helpers';

/** 붙어서 쏜 탄은 생긴 틱에 맞아 화면에 못 나온다: 끝 사건에 탄을 실어 렌더러가 그린다(패치 2.10.5) */
describe('붙어서 쏜 탄', () => {
  const ends = (gap: number) => {
    const sim = makeSim(testMap(30, 15, [[10, 7, 'A']]), [{ id: 'rivet' }, { id: 'fister', team: 1, spawnIndex: 0 }], { dummies: false, seed: 1 });
    const [me, foe] = fighters(sim) as any[];
    foe.pos = { x: me.pos.x + gap, y: me.pos.y };
    return ofType(tick(sim, { [me.id]: attack({ x: 1, y: 0 }) }), 'projectileEnd');
  };

  it('바로 맞은 탄은 끝 사건에 출발 정보가 실린다', () => {
    const e = ends(0.4);
    expect(e.length).toBeGreaterThan(0);
    expect(e.every((x) => !!x.shot)).toBe(true);
  });
});
