import { describe, expect, it } from 'vitest';
import { getFighter } from '../../../src/data/fighters';
import { botInput } from '../../../src/game/bot';
import type { Dummy, Fighter } from '../../../src/game/types';
import { attack, fighters, makeSim, run, superIn, testMap, tick } from './helpers';

/** 나는 (3.5, 7.5). foes 자리에 적 BOULDER(팀1, 체력 5600) */
function scene(foes: Array<[number, number]>, opts: { evolved?: boolean; power?: number; foe?: 'parcel'; walls?: Array<[number, number]> } = {}) {
  const map = testMap(30, 15, [[3, 7, 'A'], ...(opts.walls ?? []).map(([x, y]): [number, number, string] => [x, y, '#'])]);
  const rows = map.rows.map((r) => r.split(''));
  foes.forEach(([x, y]) => (rows[Math.floor(y)]![Math.floor(x)] = 'Z'));
  const sim = makeSim({ ...map, rows: rows.map((r) => r.join('')) }, [{ id: 'bobbin', evolved: opts.evolved, power: opts.power }, ...foes.map((_, i) => ({ id: opts.foe ?? ('boulder' as const), team: 1 as const, spawnIndex: i }))], { dummies: false });
  const [me, ...es] = fighters(sim) as [Fighter, ...Fighter[]];
  foes.forEach(([x, y], i) => (es[i]!.pos = { x, y }));
  return { sim, me, foes: es };
}
const lost = (u: Fighter) => u.maxHp - u.hp;
const right = { x: 1, y: 0 };
const fire = (s: ReturnType<typeof scene>) => {
  tick(s.sim, { [s.me.id]: attack(right) });
  run(s.sim, 30);
};
const dash = (s: ReturnType<typeof scene>, ticks: number) => {
  s.me.superCharge = 1;
  tick(s.sim, { [s.me.id]: superIn(right) });
  run(s.sim, ticks);
};

describe('BOBBIN 평타: 현재 체력 35%, 최소 1200(11레벨)', () => {
  it('확정 수치', () => {
    const d = getFighter('bobbin');
    expect([d.hp * 2, d.attack.damage * 2, d.attack.curHpRatio, d.super.maxHpRatio, d.super.range]).toEqual([6800, 1200, 0.35, 0.2, 6]);
  });
  it('비율 피해는 레벨·진화와 상관없이 같다', () => {
    for (const o of [{}, { power: 11 }, { power: 11, evolved: true }]) {
      const s = scene([[7, 7.5]], o);
      fire(s);
      expect(lost(s.foes[0]!)).toBe(1960); // 5600 × 0.35
    }
  });
  it('체력이 적으면 최소 피해(1레벨 600, 11레벨 1200, 진화 +10%)', () => {
    for (const [o, min] of [[{}, 600], [{ power: 11 }, 1200], [{ power: 11, evolved: true }, 1320]] as const) {
      const s = scene([[7, 7.5]], o);
      s.foes[0]!.hp = 1500;
      s.foes[0]!.lastCombatTick = s.sim.tick;
      fire(s);
      expect(1500 - s.foes[0]!.hp).toBe(min);
    }
  });
  it('소환물에는 고정 피해, 적을 맞히면 궁극기가 20% 찬다', () => {
    const s = scene([[7, 7.5]]);
    fire(s);
    expect(s.me.superCharge).toBeCloseTo(0.2);
    // PARCEL 거점(소환물)
    const t = scene([[9, 7.5]], { foe: 'parcel' });
    t.foes[0]!.superCharge = 1;
    tick(t.sim, { [t.foes[0]!.id]: superIn({ x: -1, y: 0 }) });
    const depot = t.sim.units.find((u): u is Dummy => u.type === 'dummy' && u.ownerId === t.foes[0]!.id)!;
    fire(t);
    expect(depot.maxHp - depot.hp).toBe(600);
  });
});

describe('BOBBIN 궁극기: 왕복 박음질', () => {
  it('6칸 갔다가 출발한 자리로 돌아오며 갈 때·올 때 최대 체력 20%씩', () => {
    const s = scene([[6, 7.5]], { power: 11, evolved: false });
    s.foes[0]!.hp = 3000;
    s.foes[0]!.lastCombatTick = s.sim.tick;
    let far = 0;
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    for (let i = 0; i < 40; i++) {
      run(s.sim, 1);
      far = Math.max(far, s.me.pos.x);
    }
    expect(far).toBeCloseTo(9.5, 5);
    expect(s.me.pos.x).toBeCloseTo(3.5, 5);
    expect(s.me.action).toBeNull();
    expect(3000 - s.foes[0]!.hp).toBe(Math.round(s.foes[0]!.maxHp * 0.2) * 2);
    expect(s.foes[0]!.pos.x).toBeCloseTo(6, 5); // 진화 전에는 밀지 않는다
  });
  it('벽에 닿으면 거기서 되돌아온다. 기절하면 그 자리에서 끝난다', () => {
    const s = scene([[25, 2]], { walls: [[7, 7]] });
    dash(s, 4);
    expect(s.me.action?.kind).toBe('dash');
    run(s.sim, 30);
    expect(s.me.pos.x).toBeCloseTo(3.5, 5);
    const t = scene([[25, 2]]);
    dash(t, 5);
    t.me.stunnedUntilTick = t.sim.tick + 10;
    (t.sim as unknown as { breakAction: (u: Fighter) => void }).breakAction(t.me);
    const at = t.me.pos.x;
    run(t.sim, 40);
    expect(at).toBeGreaterThan(4.5);
    expect(t.me.pos.x).toBeCloseTo(at, 5);
  });
  it('진화: 맞은 적을 돌진 끝(6칸)까지 밀고, 꿰뚫을 때마다 최대 체력 8% 회복', () => {
    const s = scene([[5.5, 7.5], [7, 7.8]], { evolved: true });
    s.me.hp = 1000;
    s.me.lastCombatTick = s.sim.tick;
    dash(s, 45);
    for (const f of s.foes) {
      expect(f.pos.x).toBeCloseTo(9.5, 1);
      expect(lost(f)).toBe(Math.round(f.maxHp * 0.2) * 2); // 끝에서 돌아올 때도 맞는다
    }
    expect(s.foes[1]!.pos.y).toBeCloseTo(7.8, 1);
    expect(s.me.hp - 1000).toBe(Math.round(s.me.maxHp * 0.08) * 4);
    expect(s.me.pos.x).toBeCloseTo(3.5, 5);
  });
  it('진화: 밀린 적은 벽을 넘지 않는다', () => {
    const s = scene([[5.5, 7.5]], { evolved: true, walls: [[8, 6], [8, 7], [8, 8]] });
    dash(s, 45);
    expect(s.foes[0]!.pos.x).toBeLessThan(8);
    expect(s.foes[0]!.pos.x).toBeGreaterThan(7);
    expect(s.me.pos.x).toBeCloseTo(3.5, 5);
  });
  it('봇이 궁극기까지 쓰며 싸운다', () => {
    let supers = 0;
    let dealt = 0;
    for (let seed = 0; seed < 3; seed++) {
      const s = scene([[9, 7.5 + seed]]);
      for (let i = 0; i < 900; i++) {
        const ev = tick(s.sim, Object.fromEntries(fighters(s.sim).map((f) => [f.id, botInput(s.sim, f.id)])));
        for (const e of ev) {
          if (e.type === 'attack' && e.isSuper) supers++;
          if (e.type === 'hit' && e.sourceId === s.me.id) dealt += e.damage;
        }
      }
    }
    expect(supers).toBeGreaterThan(0);
    expect(dealt).toBeGreaterThan(5000);
  });
});
