import { describe, expect, it } from 'vitest';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { effectiveMoveSpeed } from '../../../src/game/evolution';
import type { Fighter } from '../../../src/game/types';
import { isVisibleTo } from '../../../src/game/visibility';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

function scene(id: FighterId, foes: Array<[number, number]>, o: { evolved?: boolean; ally?: boolean } = {}) {
  const sim = makeSim(
    testMap(30, 15, [[3, 7, 'A']]),
    [
      { id, ...(o.evolved ? { evolved: true } : {}) },
      ...(o.ally ? [{ id: 'rivet' as FighterId, team: 0 as const, spawnIndex: 1 }] : []),
      ...foes.map((_, i) => ({ id: 'rivet' as FighterId, team: 1 as const, spawnIndex: i })),
    ],
    { dummies: false, seed: 1 },
  );
  const all = fighters(sim) as Fighter[];
  const me = all[0]!;
  const ally = o.ally ? all[1]! : undefined;
  const enemies = all.slice(o.ally ? 2 : 1);
  foes.forEach(([x, y], i) => {
    enemies[i]!.pos = { x, y };
    enemies[i]!.maxHp = enemies[i]!.hp = 1e9;
  });
  return { sim, me, ally, foes: enemies };
}

describe('SLUGGER', () => {
  it('가득 찬 탄창의 타격만 밀쳐 내고, 가득 차면 빨라진다', () => {
    const { sim, me, foes } = scene('slugger', [[5, 7.5]]);
    const def = getFighter('slugger');
    expect(effectiveMoveSpeed(me, def.moveSpeed, sim.tick)).toBeCloseTo(def.moveSpeed * 1.12, 9);
    const x0 = foes[0]!.pos.x;
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(effectiveMoveSpeed(me, def.moveSpeed, sim.tick)).toBeCloseTo(def.moveSpeed, 9);
    run(sim, 20);
    expect(foes[0]!.pos.x).toBeGreaterThan(x0 + 1);
    foes[0]!.pos = { x: 5, y: 7.5 };
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 20);
    expect(foes[0]!.pos.x).toBeCloseTo(5, 5);
  });
  it('궁극기 껌 공은 두 적을 뚫는다', () => {
    const { sim, me, foes } = scene('slugger', [[6, 7.5], [9, 7.5]]);
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const hits = ofType(run(sim, 40), 'hit');
    expect(new Set(hits.map((h) => h.targetId))).toEqual(new Set(foes.map((f) => f.id)));
  });
});

describe('DUNE', () => {
  it('평타 부채꼴은 겹쳐 선 적을 모두 맞힌다', () => {
    const { sim, me } = scene('dune', [[5, 7.5], [7, 7.5]]);
    expect(ofType(tick(sim, { [me.id]: attack({ x: 1, y: 0 }) }), 'hit')).toHaveLength(2);
  });
  it('모래폭풍 안의 아군은 적에게 안 보이고, 공격하면 잠깐 드러난다', () => {
    const { sim, me, ally, foes } = scene('dune', [[20, 7.5]], { ally: true });
    ally!.pos = { x: 5, y: 7.5 };
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 0.5, y: 0 }) });
    run(sim, 100);
    expect(isVisibleTo(sim, ally!, foes[0]!.team)).toBe(false);
    tick(sim, { [ally!.id]: attack({ x: 1, y: 0 }) });
    expect(isVisibleTo(sim, ally!, foes[0]!.team)).toBe(true);
    run(sim, 30 * 9);
    expect(ally!.stealthUntilTick).toBeUndefined();
  });
});

describe('MIST', () => {
  it('향 구름은 한 적을 3번 때린다', () => {
    const { sim, me, foes } = scene('mist', [[8, 7.5]]);
    const hits = [...ofType(tick(sim, { [me.id]: attack({ x: 1, y: 0 }) }), 'hit'), ...ofType(run(sim, 60), 'hit')].filter((h) => h.targetId === foes[0]!.id);
    expect(hits).toHaveLength(3);
    expect(hits[0]!.damage).toBe(250);
  });
  it('장막은 따라다니며 피해·감속을 준다', () => {
    const { sim, me, foes } = scene('mist', [[12, 7.5]]);
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    me.pos = { x: 11, y: 7.5 };
    const hits = ofType(run(sim, 30 * 6), 'hit').filter((h) => h.targetId === foes[0]!.id);
    expect(hits.length).toBeGreaterThanOrEqual(8);
    expect(sim.zones).toHaveLength(0);
  });
});
