import { describe, expect, it } from 'vitest';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { effectiveMoveSpeed, reloadSpeedMult } from '../../../src/game/evolution';
import type { Dummy, Fighter } from '../../../src/game/types';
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
const amounts = (ev: ReturnType<typeof run>) => ofType(ev, 'hit').map((h) => h.damage);
const summons = (sim: ReturnType<typeof scene>['sim'], behavior: 'depot' | 'drone') => sim.units.filter((u): u is Dummy => u.type === 'dummy' && u.behavior === behavior && u.alive);

describe('FLINT', () => {
  it('맞히면 다음 탄이 달궈지고, 달궈진 탄을 쏘면 풀린다', () => {
    const { sim, me } = scene('flint', [[8, 7.5]]);
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(amounts(run(sim, 30))).toEqual([800]);
    expect(me.charged).toBe(true);
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(sim.projectiles).toHaveLength(0); // 선딜
    expect(amounts(run(sim, 30))).toEqual([2200]);
    expect(me.charged).toBe(false);
  });
  it.each([
    [false, false],
    [true, true],
  ])('달궈진 탄이 빗나감: 진화 %s → 유지 %s(한 번만)', (evolved, kept) => {
    const { sim, me } = scene('flint', [[8, 7.5]], { evolved });
    me.charged = true;
    tick(sim, { [me.id]: attack({ x: 0, y: -1 }) });
    run(sim, 60);
    expect(!!me.charged).toBe(kept);
    if (!kept) return;
    tick(sim, { [me.id]: attack({ x: 0, y: -1 }) });
    run(sim, 60);
    expect(!!me.charged).toBe(false);
  });
  it('궁극기 드론 7기는 맞은 적을 느리게 한다', () => {
    const { sim, me, foes } = scene('flint', [[6, 7.5]]);
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    expect(sim.projectiles).toHaveLength(7);
    expect(ofType(run(sim, 40), 'hit').length).toBeGreaterThan(0);
    expect(foes[0]!.slowedUntilTick ?? 0).toBeGreaterThan(0);
  });
});

describe('VOLTA', () => {
  it.each([false, true])('질주: 자신과 가까운 아군이 빨라진다(진화 %s → 재장전)', (evolved) => {
    const { sim, me, ally } = scene('volta', [[25, 7.5]], { ally: true, evolved });
    ally!.pos = { x: 5, y: 7.5 };
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const speed = getFighter('rivet').moveSpeed;
    expect(effectiveMoveSpeed(ally!, speed, sim.tick)).toBeCloseTo(speed * 1.35, 9);
    expect(reloadSpeedMult(ally!)).toBeCloseTo(evolved ? 1.3 : 1, 9);
    run(sim, 30 * 4 + 1);
    expect(effectiveMoveSpeed(ally!, speed, sim.tick)).toBeCloseTo(speed, 9);
    expect(reloadSpeedMult(ally!)).toBe(1);
  });
  it('움직이면 궁극기가 차고, 서 있으면 안 찬다', () => {
    const { sim, me } = scene('volta', [[25, 7.5]]);
    run(sim, 30);
    expect(me.superCharge).toBe(0);
    for (let i = 0; i < 30; i++) tick(sim, { [me.id]: { move: { x: 1, y: 0 } } });
    expect(me.superCharge).toBeGreaterThan(0.015);
  });
});

describe('PARCEL', () => {
  it('직격한 뒤 2칸 더 튀어 반경 0.9로 터진다', () => {
    const { sim, me } = scene('parcel', [[6, 7.5], [8, 7.5]]);
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(amounts(run(sim, 45))).toEqual([700, 700]);
  });
  it.each([
    [false, 1],
    [true, 2],
  ])('거점(진화 %s): 드론 %i기가 적을 쫓아 때리고 궁극기가 찬다', (evolved, n) => {
    const { sim, me } = scene('parcel', [[12, 7.5]], { evolved });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const ev = run(sim, 30 * 12);
    expect(summons(sim, 'depot')).toHaveLength(1);
    expect(summons(sim, 'drone')).toHaveLength(n);
    expect(ofType(ev, 'hit').length).toBeGreaterThan(0);
    expect(me.superCharge).toBeGreaterThan(0);
  });
  it('거점이 부서지면 드론도 사라진다', () => {
    const { sim, me } = scene('parcel', [[25, 7.5]]);
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 60);
    const depot = summons(sim, 'depot')[0]!;
    depot.alive = false;
    run(sim, 2);
    expect(summons(sim, 'drone')).toHaveLength(0);
  });
});

describe('2.10.2+', () => {
  it('VOLTA 평타 6발은 30° 안의 서로 다른 여섯 방향으로 한 번씩 나간다', () => {
    const { sim, me } = scene('volta', []);
    const dirs = new Map<number, number>();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    for (let i = 0; i < 20; i++) {
      for (const p of sim.projectiles) dirs.set(p.id, Math.round((Math.atan2(p.vel.y, p.vel.x) * 180) / Math.PI));
      run(sim, 1);
    }
    expect([...dirs.values()].sort((a, b) => a - b)).toEqual([-15, -9, -3, 3, 9, 15]);
  });
  it('FLINT 평타 사거리 7, 탄속 10.4(-20%)', () => {
    const f = getFighter('flint').attack;
    expect(f.range).toBe(7);
    expect(f.projectileSpeed).toBeCloseTo(13 * 0.8, 9);
  });
  it('PARCEL 원모양 평타 사거리 2(-1칸), 반지름 0.9(75%)', () => {
    const h = getFighter('parcel').attack.hop!;
    expect(h.dist).toBe(2);
    expect(h.radius).toBeCloseTo(1.2 * 0.75, 9);
  });
});

describe('2.10.3', () => {
  it('FLINT 달궈진 탄: 쏘는 신호와 탄이 같은 틱에 나온다', () => {
    const { sim, me } = scene('flint', []);
    me.charged = true;
    const first = tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(first, 'attack')).toHaveLength(0);
    for (let i = 0; i < 20; i++) {
      const ev = run(sim, 1);
      if (!ofType(ev, 'attack').length) expect(sim.projectiles).toHaveLength(0);
      if (ofType(ev, 'attack').length) return expect(sim.projectiles).toHaveLength(1);
    }
    throw new Error('발사 신호 없음');
  });
  it('드론 2기는 겹치지 않고 벽을 뚫지 않는다', () => {
    const rows = Array.from({ length: 15 }, (_, y) => {
      const r = y === 0 || y === 14 ? '#'.repeat(30).split('') : ('#' + '.'.repeat(28) + '#').split('');
      if (y >= 3 && y <= 11) r[9] = r[10] = '#';
      if (y === 7) r[3] = 'A';
      return r.join('');
    });
    const sim = makeSim({ ...testMap(30, 15, [[3, 7, 'A']]), rows }, [{ id: 'parcel', evolved: true }, { id: 'rivet', team: 1, spawnIndex: 0 }], { dummies: false, seed: 1 });
    const [me, foe] = fighters(sim) as Fighter[];
    foe!.pos = { x: 15, y: 7.5 };
    foe!.maxHp = foe!.hp = 1e9;
    me!.superCharge = 1;
    tick(sim, { [me!.id]: superIn({ x: 0.5, y: 0 }) });
    let hits = 0;
    for (let i = 0; i < 30 * 20; i++) {
      hits += ofType(run(sim, 1), 'hit').length;
      const d = summons(sim, 'drone');
      for (const u of d) expect(sim.grid.blocksMovement(Math.floor(u.pos.x), Math.floor(u.pos.y))).toBe(false);
      if (d.length === 2) expect(Math.hypot(d[0]!.pos.x - d[1]!.pos.x, d[0]!.pos.y - d[1]!.pos.y)).toBeGreaterThan(0.55);
    }
    expect(hits).toBeGreaterThan(0);
  });
});
