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
  it('풀 스매시는 4초 동안 차고, 장전된 타격만 밀쳐 내며 그동안 빨라진다', () => {
    const { sim, me, foes } = scene('slugger', [[5, 7.5]]);
    const def = getFighter('slugger');
    expect(me.smashReady).toBeFalsy();
    run(sim, 30 * 4 + 1);
    expect(me.smashReady).toBe(true);
    expect(effectiveMoveSpeed(me, def.moveSpeed, sim.tick)).toBeCloseTo(def.moveSpeed * 1.12, 9);
    const x0 = foes[0]!.pos.x;
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(me.smashReady).toBe(false);
    run(sim, 40);
    expect(foes[0]!.pos.x).toBeGreaterThan(x0 + 1);
    foes[0]!.pos = { x: 5, y: 7.5 };
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 30);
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
  it('모래바람은 가까운 적부터 차례로 한 번씩 맞힌다', () => {
    const { sim, me, foes } = scene('dune', [[5, 7.5], [8, 7.5]]);
    const first = tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const when = new Map<number, number>();
    for (let i = 0; i < 30; i++) for (const h of ofType(i ? run(sim, 1) : first, 'hit')) {
      expect(when.has(h.targetId)).toBe(false);
      when.set(h.targetId, i);
    }
    expect(when.get(foes[0]!.id)!).toBeLessThan(when.get(foes[1]!.id)!);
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
  it('향은 사거리 6까지 퍼지며, 2.8칸 안은 1타, 2.8칸~끝은 3타 × 300(11레벨 600)', () => {
    const hitCountAt = (distX: number) => {
      const { sim, me, foes } = scene('mist', [[3.5 + distX, 7.5]]);
      return [...ofType(tick(sim, { [me.id]: attack({ x: 1, y: 0 }) }), 'hit'), ...ofType(run(sim, 70), 'hit')].filter((h) => h.targetId === foes[0]!.id);
    };
    expect(hitCountAt(1.8)).toHaveLength(1);
    const farHits = hitCountAt(5.8);
    expect(farHits).toHaveLength(3);
    expect(farHits[0]!.damage).toBe(300);
    expect(hitCountAt(3.5)).toHaveLength(3);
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

describe('2.9.2', () => {
  it('진화 SLUGGER: 껌 공은 적중 시 2개로 갈라지고 더 늘지 않는다', () => {
    const { sim, me } = scene('slugger', [[6, 7.5], [9, 9]], { evolved: true });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    let max = 0;
    for (let i = 0; i < 60; i++) {
      run(sim, 1);
      max = Math.max(max, sim.projectiles.length);
    }
    expect(max).toBe(2);
  });
});

describe('2.9.3', () => {
  it('SLUGGER 껌 공은 5초 가까이 남는다', () => {
    const { sim, me } = scene('slugger', []);
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0.4 }) });
    run(sim, 145);
    expect(sim.projectiles).toHaveLength(1);
    run(sim, 20);
    expect(sim.projectiles).toHaveLength(0);
  });
});
