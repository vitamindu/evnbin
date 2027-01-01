import { describe, expect, it } from 'vitest';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { effectiveMoveSpeed, rageStacks } from '../../../src/game/evolution';
import { ccOf } from '../../../src/game/status';
import type { Aim, Dummy, Fighter, FighterInput, SimEvent } from '../../../src/game/types';
import { attack, fighters, makeSim, ofType, superIn, testMap, tick } from './helpers';

const right = { x: 1, y: 0 };
/** 나는 (3.5, 7.5). foes 자리에 적(기본 BOULDER), mates 자리에 우리 팀 RIVET. 모두 11레벨 */
function scene(me: FighterId, foes: Array<[number, number]>, o: { evolved?: boolean; foe?: FighterId; mates?: Array<[number, number]>; walls?: Array<[number, number]> } = {}) {
  const map = testMap(34, 15, [[3, 7, 'A'], ...(o.walls ?? []).map(([x, y]): [number, number, string] => [x, y, '#'])]);
  const rows = map.rows.map((r) => r.split(''));
  foes.forEach((_, i) => (rows[1]![5 + i * 3] = 'Z'));
  const list = [
    { id: me, evolved: o.evolved, power: 11 },
    ...foes.map((_, i) => ({ id: o.foe ?? ('boulder' as const), team: 1 as const, spawnIndex: i, power: 11 })),
    ...(o.mates ?? []).map(() => ({ id: 'rivet' as const, spawnIndex: 0, power: 11 })),
  ];
  const sim = makeSim({ ...map, rows: rows.map((r) => r.join('')) }, list, { dummies: false });
  const all = fighters(sim);
  const es = all.slice(1, 1 + foes.length);
  const ms = all.slice(1 + foes.length);
  foes.forEach(([x, y], i) => (es[i]!.pos = { x, y }));
  (o.mates ?? []).forEach(([x, y], i) => (ms[i]!.pos = { x, y }));
  return { sim, me: all[0]!, foes: es, foe: es[0]!, mates: ms, mate: ms[0]! };
}
type S = ReturnType<typeof scene>;
const lost = (u: Fighter) => Math.round(u.maxHp - u.hp);
const step = (s: S, input: Partial<FighterInput> = {}, n = 1) => {
  const ev: SimEvent[] = [];
  for (let i = 0; i < n; i++) ev.push(...tick(s.sim, { [s.me.id]: { move: { x: 0, y: 0 }, ...input } }));
  return ev;
};
const shoot = (s: S, wait = 30, aim: Aim = right) => [...tick(s.sim, { [s.me.id]: attack(aim) }), ...step(s, {}, wait)];
const ult = (s: S, aim: Aim, wait = 30) => {
  s.me.superCharge = 1;
  return [...tick(s.sim, { [s.me.id]: superIn(aim) }), ...step(s, {}, wait)];
};
/** 궁극기 사거리 비율로 dist칸 앞을 겨눈다 */
const at = (id: FighterId, d: number): Aim => ({ x: d / getFighter(id).super.range, y: 0 });

describe('확정 수치(11레벨)', () => {
  it('체급', () => {
    const v = (['sizzle', 'doze', 'hive', 'kettle', 'rally'] as const).map((id) => [getFighter(id).hp * 2, getFighter(id).moveSpeed]);
    expect(v).toEqual([[6000, 2.4], [6400, 2.4], [5000, 2.35], [10800, 2.15], [5800, 2.4]]);
  });
});

describe('SIZZLE', () => {
  it('누르고 있으면 0.1초마다 260, 부채꼴 안의 적을 모두 태우고, 떼면 멈춘다', () => {
    const s = scene('sizzle', [[5, 7.5], [7, 7.5]]);
    step(s, { hold: right }, 40);
    expect(lost(s.foes[0]!) % 260).toBe(0);
    expect(lost(s.foes[0]!)).toBeGreaterThan(260 * 10);
    expect(lost(s.foes[1]!)).toBeGreaterThan(260 * 8);
    const before = lost(s.foe);
    step(s, {}, 10);
    expect(lost(s.foe)).toBe(before);
  });
  it('부채꼴(30도): 멀수록 옆으로 넓고, 그 밖은 안 닿으며, 끝까지 가는 데 0.6초 남짓', () => {
    const s = scene('sizzle', [[8.5, 8.9], [5, 8.9], [8.5, 7.5]]);
    step(s, { hold: right }, 14);
    expect(lost(s.foes[2]!)).toBe(0);
    step(s, { hold: right }, 20);
    expect(lost(s.foes[0]!)).toBeGreaterThan(0);
    expect(lost(s.foes[1]!)).toBe(0);
    expect(lost(s.foes[2]!)).toBeGreaterThan(0);
  });
  it('초당 약 2600', () => {
    const s = scene('sizzle', [[4.2, 7.5]]);
    step(s, { hold: right }, 30);
    expect(lost(s.foe)).toBeGreaterThanOrEqual(260 * 9);
    expect(lost(s.foe)).toBeLessThanOrEqual(260 * 10);
  });
  it('벽 너머와 사거리(6칸) 밖은 안 닿는다', () => {
    const wall = scene('sizzle', [[7, 7.5]], { walls: [[5, 7], [5, 6]] });
    step(wall, { hold: right }, 40);
    expect(lost(wall.foe)).toBe(0);
    const far = scene('sizzle', [[3.5 + 6 + 0.9, 7.5]]);
    step(far, { hold: right }, 40);
    expect(lost(far.foe)).toBe(0);
  });
  it('연료는 3초, 멈추고 0.5초 뒤부터 4.5초에 가득 찬다', () => {
    const s = scene('sizzle', []);
    step(s, { hold: right }, 88);
    expect(s.me.ammo).toBeGreaterThan(0);
    step(s, { hold: right }, 5);
    expect(s.me.ammo).toBe(0);
    step(s, {}, 10);
    expect(s.me.ammo).toBe(0);
    step(s, {}, 145);
    expect(s.me.ammo).toBe(3);
  });
  it('톡 치면 잠깐 뿜고, 뿜으면서 움직인다', () => {
    const s = scene('sizzle', [[5, 7.5]]);
    shoot(s, 20);
    expect(lost(s.foe)).toBeGreaterThanOrEqual(260 * 2);
    expect(lost(s.foe)).toBeLessThanOrEqual(260 * 4);
    const y = s.me.pos.y;
    tick(s.sim, { [s.me.id]: { move: { x: 0, y: 1 }, hold: right } });
    expect(s.me.pos.y).toBeGreaterThan(y);
    expect(s.me.facing).toBeCloseTo(0);
  });
  it('기절하면 불길이 끊긴다', () => {
    const s = scene('sizzle', [[5, 7.5]]);
    s.me.stunnedUntilTick = s.sim.tick + 30;
    step(s, { hold: right }, 20);
    expect(lost(s.foe)).toBe(0);
  });
  it('기름은 20% 느리게만 하다가 내 불길이 닿으면 3초 동안 초당 1200', () => {
    const s = scene('sizzle', [[8, 7.5]]);
    ult(s, at('sizzle', 4.5), 20);
    expect(s.sim.zones).toHaveLength(1);
    expect(s.sim.zones[0]!).toMatchObject({ look: 'oil', slow: 0.2, radius: 2.2 });
    step(s, {}, 40);
    expect(lost(s.foe)).toBe(0);
    s.foe.pos = { x: 8, y: 9.5 }; // 불길은 안 닿고 기름 안
    step(s, { hold: right }, 20);
    expect(s.sim.zones[0]!.lit).toBe(true);
    s.foe.pos = { x: 8, y: 9.5 };
    step(s, {}, 100);
    expect(lost(s.foe)).toBeGreaterThanOrEqual(3000);
    expect(lost(s.foe)).toBeLessThanOrEqual(3600);
    expect(s.sim.zones).toHaveLength(0);
    expect(s.me.superCharge).toBeGreaterThan(0);
  });
  it('기본은 웅덩이 1개, 진화는 2개이고 닿아 있으면 불이 옮겨붙는다', () => {
    const a = scene('sizzle', []);
    ult(a, at('sizzle', 3));
    ult(a, at('sizzle', 6));
    expect(a.sim.zones).toHaveLength(1);
    const b = scene('sizzle', [], { evolved: true });
    ult(b, { x: 0, y: -0.9 });
    ult(b, at('sizzle', 3));
    expect(b.sim.zones).toHaveLength(2);
    b.me.pos = { x: 3.5, y: 9 };
    b.me.pos = { x: 3.5, y: 7.5 };
    step(b, { hold: right }, 10);
    const near = Math.hypot(b.sim.zones[0]!.pos.x - b.sim.zones[1]!.pos.x, b.sim.zones[0]!.pos.y - b.sim.zones[1]!.pos.y) <= 4.4;
    expect(b.sim.zones.filter((z) => z.lit)).toHaveLength(near ? 2 : 1);
  });
});

describe('DOZE', () => {
  it('한 번에 700 × 3, 여덟 발이면 1.2초 잠들고 깬 뒤 3초 동안은 안 쌓인다', () => {
    const s = scene('doze', [[6, 7.5]]);
    shoot(s, 25);
    expect(lost(s.foe)).toBe(2100);
    expect(s.foe.drowsy?.n).toBe(3);
    shoot(s, 25);
    expect(s.foe.drowsy?.n).toBe(6);
    const ev = shoot(s, 25);
    expect(ofType(ev, 'sleep')).toHaveLength(1);
    expect(ccOf(s.sim, s.foe)).toBe('sleep');
    expect(s.foe.drowsy).toBeUndefined();
    s.me.ammo = 3;
    shoot(s, 40);
    expect(s.foe.drowsy).toBeUndefined();
    expect(s.sim.tick).toBeLessThan(s.foe.noDrowsyUntil!);
  });
  it('3초 동안 안 맞으면 졸음이 처음부터', () => {
    const s = scene('doze', [[6, 7.5]]);
    shoot(s, 120);
    shoot(s, 25);
    expect(s.foe.drowsy?.n).toBe(3);
  });
  it('구름은 피해 없이 0.6초마다 졸음, 방향을 바로 못 바꾼다', () => {
    const s = scene('doze', [[7.5, 7.5]]);
    ult(s, at('doze', 4), 0);
    const foe = (move: { x: number; y: number }) => tick(s.sim, { [s.foe.id]: { move } });
    for (let i = 0; i < 8; i++) foe({ x: 0, y: 1 });
    const y = s.foe.pos.y;
    for (let i = 0; i < 5; i++) foe({ x: 0, y: -1 });
    expect(s.foe.pos.y).toBeGreaterThan(y); // 반대로 눌러도 한동안 미끄러진다
    s.foe.pos = { x: 7.5, y: 7.5 };
    const ev = step(s, {}, 150);
    expect(ofType(ev, 'sleep')).toHaveLength(1);
    expect(lost(s.foe)).toBe(0);
  });
  it('진화: 잠든 적의 첫 피해에만 덧붙고 궁극기는 안 찬다', () => {
    const s = scene('doze', [[6, 7.5]], { evolved: true });
    shoot(s, 25);
    s.foe.drowsy!.n = 5;
    shoot(s, 14);
    expect(s.foe.sleep?.bonusBy).toBe(s.me.id);
    s.me.superCharge = 0;
    s.me.ammo = 3;
    const before = lost(s.foe);
    shoot(s, 25);
    expect(lost(s.foe) - before).toBe(770 * 3 + 1100);
    expect(s.me.superCharge).toBeCloseTo(0.1112 * 3, 3);
  });
});

describe('HIVE', () => {
  it('적에게 2초 동안 700 × 3, 다섯 번이면 궁극기가 찬다', () => {
    const s = scene('hive', [[6, 7.5]]);
    shoot(s, 20);
    expect(lost(s.foe)).toBe(700);
    step(s, {}, 60);
    expect(lost(s.foe)).toBe(2100);
    expect(s.me.superCharge).toBeCloseTo(0.2, 2);
  });
  it('다친 아군은 600 × 3 회복하고 궁극기는 안 찬다. 체력이 가득한 아군은 지나친다', () => {
    const s = scene('hive', [[8, 7.5]], { mates: [[6, 7.5]] });
    shoot(s, 90);
    expect(lost(s.foe)).toBe(2100);
    s.me.superCharge = 0;
    s.mate.hp -= 3000;
    s.mate.lastCombatTick = s.sim.tick;
    const hp = s.mate.hp;
    shoot(s, 75);
    expect(Math.round(s.mate.hp - hp)).toBe(1800);
    expect(s.me.superCharge).toBe(0);
  });
  it('진화: 한 명 더 꿰뚫는다(두 명까지)', () => {
    const s = scene('hive', [[5.5, 7.5], [7, 7.5], [8.5, 7.5]], { evolved: true });
    shoot(s, 90);
    expect(s.foes.map(lost)).toEqual([2310, 2310, 0]);
  });
  it('꿀단지: 적 1600, 나와 아군 2000 회복', () => {
    const s = scene('hive', [[6, 7.5]], { mates: [[5.5, 6.5]] });
    s.me.pos = { x: 4, y: 7.5 };
    s.me.hp -= 3000;
    s.mate.hp -= 3000;
    s.me.lastCombatTick = s.mate.lastCombatTick = s.sim.tick;
    ult(s, at('hive', 1.5), 10);
    expect(lost(s.foe)).toBe(1600);
    expect([lost(s.me), lost(s.mate)]).toEqual([1000, 1000]);
  });
});

describe('KETTLE', () => {
  it('쏘는 순간 2.8칸 띠 안의 적 모두에게 1800, 분노 다섯 칸이면 2700과 이동 속도 2.7', () => {
    const s = scene('kettle', [[5, 7.5], [6.2, 7.5], [7.2, 7.5]]);
    shoot(s, 2);
    expect(s.sim.projectiles).toHaveLength(0);
    expect(s.foes.map(lost)).toEqual([1800, 1800, 0]);
    expect(s.me.heat).toBeCloseTo(90, 0);
    expect(rageStacks(s.me.heat)).toBe(4);
    expect(effectiveMoveSpeed(s.me, 2.15, s.sim.tick)).toBeCloseTo(2.15 + 0.55 * 0.8);
    s.me.heat = 100;
    const b = lost(s.foe);
    shoot(s, 25);
    expect(lost(s.foe) - b).toBe(2700);
    expect(effectiveMoveSpeed(s.me, getFighter('kettle').moveSpeed, s.sim.tick)).toBeCloseTo(2.7);
  });
  it('3초 쉬면 초당 15씩 식고, 쓰러지면 0', () => {
    const s = scene('kettle', [[5, 7.5]]);
    s.me.heat = 100;
    s.me.lastCombatTick = s.sim.tick;
    step(s, {}, 89);
    expect(s.me.heat).toBe(100);
    step(s, {}, 60);
    expect(s.me.heat).toBeCloseTo(70, 0);
    s.me.hp = 1;
    tick(s.sim, { [s.foe.id]: attack({ x: -1, y: 0 }) });
    step(s, {}, 20);
    expect(s.me.alive).toBe(false);
    expect(s.me.heat).toBeUndefined();
  });
  it('진화: 가득 끓은 동안 받는 피해 -20%', () => {
    const take = (heat: number) => {
      const s = scene('rally', [[6, 7.5]], { foe: 'kettle' });
      s.foe.evolved = true;
      s.foe.heat = heat;
      s.foe.lastCombatTick = s.sim.tick;
      shoot(s, 3 + 10);
      return lost(s.foe);
    };
    expect(take(100)).toBeCloseTo(take(0) * 0.8, 0);
  });
  it('찻잔 다섯이 쫓아가 550씩 부딪히고, 5초 뒤 사라지고, 부술 수 있다', () => {
    const s = scene('kettle', [[8, 7.5]]);
    const cups = () => s.sim.units.filter((u): u is Dummy => u.type === 'dummy' && u.behavior === 'cup');
    ult(s, null, 0);
    expect(cups()).toHaveLength(5);
    expect(cups()[0]!.hp).toBe(800);
    const ev = step(s, {}, 90);
    expect(ofType(ev, 'cupBreak')).toHaveLength(5);
    expect(lost(s.foe)).toBe(2750);
    expect(s.me.superCharge).toBeLessThan(0.5);
    const far = scene('kettle', []);
    ult(far, null, 149);
    expect(far.sim.units.filter((u) => u.type === 'dummy' && u.alive)).toHaveLength(5);
    step(far, {}, 2);
    expect(far.sim.units.filter((u) => u.type === 'dummy' && u.alive)).toHaveLength(0);
    ult(far, null, 0);
    expect(far.sim.units.filter((u) => u.type === 'dummy')).toHaveLength(5); // 깨진 찻잔을 다시 쓴다
  });
});

describe('RALLY', () => {
  it('나란한 공 두 개, 1100씩', () => {
    const s = scene('rally', [[6, 7.5]]);
    shoot(s, 20);
    expect(lost(s.foe)).toBe(2200);
  });
  it('벽에 튕겨 남은 거리만큼 더 간다', () => {
    const s = scene('rally', [[3.5, 9.6]], { walls: [[6, 6], [6, 7], [6, 8]] });
    s.foe.pos = { x: 4.2, y: 9.4 };
    shoot(s, 40, { x: 0.95, y: 0.36 });
    expect(lost(s.foe)).toBeGreaterThan(0);
  });
  it('음료: 1800 + 밀쳐 내고, 먼저 밟은 아군만 피해 +15%·최대 체력 +1200, 쓰러지면 사라진다', () => {
    const s = scene('rally', [[7.5, 7.5]], { mates: [[7, 11]] });
    const x = s.foe.pos.x;
    ult(s, at('rally', 3.5), 30);
    expect(lost(s.foe)).toBe(1800);
    expect(s.foe.pos.x).toBeGreaterThan(x + 1);
    expect(s.sim.zones.map((z) => z.look)).toEqual(['drink']);
    const max = s.mate.maxHp;
    s.mate.pos = { ...s.sim.zones[0]!.pos };
    step(s, {}, 2);
    expect([s.mate.maxHp - max, s.mate.hp - max]).toEqual([1200, 1200]);
    expect(s.sim.zones).toHaveLength(0);
    s.me.pos = { x: 3.5, y: 7.5 };
    s.foe.hp = s.foe.maxHp;
    s.me.drink = { bonus: 0.15, hp: 0 };
    s.foe.pos = { x: 6, y: 7.5 };
    shoot(s, 20);
    expect(lost(s.foe)).toBe(1265 * 2);
    s.mate.hp = 1;
    s.mate.pos = { x: s.foe.pos.x - 1.2, y: s.foe.pos.y };
    tick(s.sim, { [s.foe.id]: attack({ x: -1, y: 0 }) });
    step(s, {}, 20);
    expect(s.mate.alive).toBe(false);
    expect(s.mate.maxHp).toBe(max);
  });
  it('적은 못 마시고, 진화는 두 병이며 한 사람이 두 번 마시지 않는다', () => {
    const s = scene('rally', [[12, 7.5]], { evolved: true });
    ult(s, at('rally', 5), 30);
    expect(s.sim.zones).toHaveLength(2);
    s.foe.pos = { ...s.sim.zones[0]!.pos };
    step(s, {}, 3);
    expect(s.sim.zones).toHaveLength(2);
    s.foe.pos = { x: 20, y: 3 };
    s.me.pos = { ...s.sim.zones[0]!.pos };
    step(s, {}, 2);
    s.me.pos = { ...s.sim.zones[0]!.pos };
    step(s, {}, 2);
    expect(s.sim.zones).toHaveLength(1);
    expect(s.me.drink?.hp).toBe(1200);
  });
});

describe('KINGER가 빼앗은 평타', () => {
  it('SIZZLE 불길과 KETTLE 온도도 그대로 쓴다', () => {
    const s = scene('kinger', [[5, 7.5]]);
    s.me.morph = { id: 'sizzle', startTick: 0, untilTick: 9999, free: true };
    step(s, { hold: right }, 20);
    expect(lost(s.foe)).toBeGreaterThan(260 * 4);
    s.foe.pos = { x: 5, y: 7.5 };
    s.me.morph = { id: 'kettle', startTick: 0, untilTick: 9999, free: true };
    s.me.ammo = 3;
    shoot(s, 20);
    expect(s.me.heat).toBeGreaterThan(0);
  });
});
