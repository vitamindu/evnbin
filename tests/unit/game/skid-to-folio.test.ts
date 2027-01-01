import { describe, expect, it } from 'vitest';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import type { Aim, Fighter, FighterInput, SimEvent } from '../../../src/game/types';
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

const charge = (ev: SimEvent[], id: number) => ofType(ev, 'hit').filter((e) => e.targetId === id).map((e) => e.damage);

describe('확정 수치(11레벨)', () => {
  it('체급', () => {
    const v = (['skid', 'gavel', 'blot', 'bait', 'folio'] as const).map((id) => [getFighter(id).hp * 2, getFighter(id).moveSpeed]);
    expect(v).toEqual([[7000, 2.5], [5200, 2.35], [6000, 2.4], [7800, 2.55], [6800, 2.4]]);
  });
});

describe('SKID', () => {
  it('접시 두 장 1000씩, 두 장이면 궁극기가 가득', () => {
    const s = scene('skid', [[6.5, 7.5]]);
    const ev = shoot(s, 25);
    expect(charge(ev, s.foe.id)).toEqual([1000, 1000]);
    expect(s.me.superCharge).toBe(1);
  });
  it('3칸 미끄러지며 부딪힘 900, 자국은 2초 남아 초당 600, 궁극기는 25%까지만 찬다', () => {
    const s = scene('skid', [[5, 7.5], [5, 8.3]]);
    ult(s, right, 12);
    expect(s.me.pos.x).toBeCloseTo(6.5, 1);
    expect(s.sim.zones).toHaveLength(1);
    expect(lost(s.foe)).toBeGreaterThanOrEqual(900);
    step(s, {}, 70);
    expect(s.sim.zones).toHaveLength(0);
    // 자국은 하나로 이어져 있어 겹쳐 맞지 않는다
    expect(lost(s.foe)).toBeGreaterThan(900 + 1000);
    expect(lost(s.foe)).toBeLessThanOrEqual(900 + 1450);
    expect(s.me.superCharge).toBeCloseTo(0.25);
  });
  it('벽 앞에서 멈춘다', () => {
    const s = scene('skid', [], { walls: [[5, 7]] });
    ult(s, right, 12);
    expect(s.me.pos.x).toBeLessThan(5);
  });
  it('기본은 하나만, 진화는 두 번까지 모은다', () => {
    const a = scene('skid', [[6, 7.5]]);
    shoot(a, 25);
    shoot(a, 25);
    tick(a.sim, { [a.me.id]: superIn({ x: 0, y: 1 }) });
    expect(a.me.superCharge).toBe(0);
    const b = scene('skid', [[6, 7.5]], { evolved: true });
    shoot(b, 25);
    expect(b.me.superStock).toBeUndefined();
    shoot(b, 25);
    expect(b.me.superStock).toBe(1);
    b.foe.pos = { x: 20, y: 3 };
    tick(b.sim, { [b.me.id]: superIn({ x: 0, y: 1 }) });
    expect(b.me.superCharge).toBe(1);
    step(b, {}, 10);
    const y = b.me.pos.y;
    tick(b.sim, { [b.me.id]: superIn({ x: 0, y: -1 }) });
    step(b, {}, 10);
    expect(b.me.pos.y).toBeLessThan(y - 2);
    expect(b.me.superCharge).toBe(0);
  });
});

describe('GAVEL', () => {
  it('2000, 3칸 안의 다른 적에게 1200으로 두 번까지 튄다', () => {
    const s = scene('gavel', [[8, 7.5], [9.5, 9.3], [11, 7.5], [13, 9]]);
    shoot(s, 50);
    expect(s.foes.map(lost)).toEqual([2000, 1200, 1200, 0]);
    expect(s.me.superCharge).toBeCloseTo(0.2 + 0.12 * 2);
  });
  it('3칸 밖이거나 벽 너머면 안 튄다', () => {
    const far = scene('gavel', [[8, 7.5], [11.2, 7.5]]);
    shoot(far, 50);
    expect(lost(far.foes[1]!)).toBe(0);
    const wall = scene('gavel', [[8, 7.5], [8, 10]], { walls: [[7, 8], [8, 8]] });
    shoot(wall, 50);
    expect(lost(wall.foe)).toBe(2000);
    expect(lost(wall.foes[1]!)).toBe(0);
  });
  it('유죄: 우리 팀 누구에게 맞아도 +25%, 새로 맞히면 옮겨 간다', () => {
    const s = scene('gavel', [[7, 7.5], [7, 12]], { mates: [[3.5, 9]] });
    ult(s, right, 20);
    expect(lost(s.foe)).toBe(1000);
    expect(s.foe.guilty).toMatchObject({ by: s.me.id, bonus: 0.25 });
    shoot(s, 30);
    expect(lost(s.foe)).toBe(1000 + 2500);
    const hp = s.foe.hp;
    (s.sim as unknown as { damage(u: Fighter, n: number, by: number, sup: boolean): number }).damage(s.foe, 100, s.mate.id, false);
    expect(hp - s.foe.hp).toBe(250);
    s.foe.pos = { x: 20, y: 3 };
    s.foes[1]!.pos = { x: 7, y: 7.5 };
    ult(s, right, 20);
    expect(s.foe.guilty).toBeUndefined();
    expect(s.foes[1]!.guilty).toBeDefined();
  });
  it('쓰러지면 풀리고, 진화는 6칸 안의 가장 가까운 적에게 옮겨 간다', () => {
    for (const evolved of [false, true]) {
      const s = scene('gavel', [[7, 7.5], [11, 7.5], [9.5, 11]], { evolved });
      ult(s, right, 20);
      s.foe.hp = 1;
      const ev = shoot(s, 20);
      expect(ofType(ev, 'death')).toHaveLength(1);
      expect(s.foe.guilty).toBeUndefined();
      expect(!!s.foes[1]!.guilty).toBe(evolved);
      expect(s.foes[2]!.guilty).toBeUndefined();
    }
  });
});

describe('BLOT', () => {
  const near: Aim = { x: 3.5 / 6, y: 0 };
  it('벽 너머 적에게 붙어 따라다니다 1초 뒤 2200', () => {
    const s = scene('blot', [[7, 7.5]], { walls: [[5, 7], [5, 6]] });
    const ev = shoot(s, 14, near);
    expect(ofType(ev, 'inkStick')).toHaveLength(1);
    s.foe.pos = { x: 7, y: 11 };
    step(s, {}, 2);
    expect(s.sim.lobs[0]!.to.y).toBeCloseTo(11);
    expect(lost(s.foe)).toBe(0);
    step(s, {}, 30);
    expect(lost(s.foe)).toBe(2200);
    expect(s.foe.slowAmount).toBeUndefined();
  });
  it('바닥에 떨어진 것은 안 따라다니고 반경 1.3 안만 맞는다', () => {
    const s = scene('blot', [[7, 8.9], [7, 10.2]]);
    shoot(s, 50, near);
    expect(s.foes.map(lost)).toEqual([2200, 0]);
  });
  it('진화: 붙은 적은 터질 때까지 20% 느려진다', () => {
    const s = scene('blot', [[7, 7.5]], { evolved: true });
    shoot(s, 14, near);
    expect(s.foe.slowAmount).toBe(0.2);
    expect(s.foe.slowedUntilTick).toBe(s.sim.lobs[0]!.endTick);
  });
  it('잉크 폭탄: 1800, 작은 여섯 개가 1초 뒤 900씩', () => {
    const s = scene('blot', [[8, 7.5], [8 + 2.3, 7.5]]);
    ult(s, at('blot', 4.5), 48);
    expect(lost(s.foe)).toBe(1800);
    expect(s.sim.lobs.filter((l) => l.droplet)).toHaveLength(6);
    step(s, {}, 50);
    expect(s.sim.lobs).toHaveLength(0);
    expect(lost(s.foes[1]!)).toBe(900);
  });
});

describe('BAIT', () => {
  it('세 번 800, 때리면서 움직인다', () => {
    const s = scene('bait', [[5, 7.5]]);
    tick(s.sim, { [s.me.id]: attack(right) });
    const y = s.me.pos.y;
    step(s, { move: { x: 0, y: 1 } }, 10);
    expect(lost(s.foe)).toBe(2400);
    expect(s.me.pos.y).toBeGreaterThan(y + 0.5);
  });
  it('적이 4칸 안이면 9초에 가득, 밖이면 안 찬다', () => {
    const s = scene('bait', [[7, 7.5]]);
    step(s, {}, 135);
    expect(s.me.superCharge).toBeCloseTo(0.5, 1);
    const far = scene('bait', [[8, 7.5]]);
    step(far, {}, 135);
    expect(far.me.superCharge).toBe(0);
  });
  it('적에게 걸리면 800과 거리만큼 기절, 그 앞까지 날아간다', () => {
    const stun = (x: number) => {
      const s = scene('bait', [[x, 7.5]]);
      const ev = ult(s, right, 40);
      expect(lost(s.foe)).toBe(800);
      expect(s.me.pos.x).toBeGreaterThan(x - 1.3);
      expect(s.me.pos.x).toBeLessThan(x);
      expect(s.me.action).toBeNull();
      const e = ofType(ev, 'stun')[0]!;
      return e.untilTick - (s.sim.tick - 41);
    };
    const shortStun = stun(5.5);
    const longStun = stun(10);
    expect(longStun).toBeGreaterThan(shortStun + 8);
  });
  it('벽에 걸리면 벽 앞까지. 진화하면 도착 자리 둘레가 0.5초 기절', () => {
    for (const evolved of [false, true]) {
      const s = scene('bait', [[8, 8.6]], { evolved, walls: [[9, 7], [9, 6]] });
      const ev = ult(s, right, 40);
      expect(s.me.pos.x).toBeGreaterThan(8);
      expect(s.me.pos.x).toBeLessThan(9);
      expect(ofType(ev, 'stun')).toHaveLength(evolved ? 1 : 0);
      expect(lost(s.foe)).toBe(0);
    }
  });
  it('날아가다 기절하면 그 자리에서 멈추고, 아무 데도 안 걸리면 그대로 선다', () => {
    const s = scene('bait', [[10, 7.5]]);
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    for (let i = 0; i < 30 && s.me.action?.kind !== 'reel'; i++) step(s);
    step(s, {}, 3);
    (s.sim as unknown as { stunUnit(u: Fighter, n: number): void }).stunUnit(s.me, 0.5);
    const x = s.me.pos.x;
    step(s, {}, 30);
    expect(s.me.pos.x).toBeCloseTo(x);
    expect(x).toBeLessThan(8);
    const miss = scene('bait', []);
    ult(miss, right, 40);
    expect(miss.me.pos.x).toBeCloseTo(3.5);
  });
});

describe('FOLIO', () => {
  it('붙어 있으면 9장 모두, 멀면 가운데 줄만 맞는다', () => {
    const a = scene('folio', [[4.8, 7.5]]);
    shoot(a, 30);
    expect(lost(a.foe)).toBe(3600);
    const b = scene('folio', [[9.5, 7.5]]);
    shoot(b, 45);
    expect(lost(b.foe)).toBe(1200);
  });
  it('책장은 꿰뚫고 나갔다 돌아오며 멀수록 아프다. 탄창은 안 늘어난다', () => {
    const s = scene('folio', [[5.5, 7.5], [10.5, 7.5]]);
    s.me.ammo = 1;
    const ev = ult(s, right, 70);
    const a = charge(ev, s.foe.id);
    const b = charge(ev, s.foes[1]!.id);
    expect(b).toHaveLength(2);
    expect(a.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...b)).toBeGreaterThan(900);
    expect(Math.min(...a)).toBeLessThan(700);
    expect(Math.max(...b)).toBeLessThanOrEqual(1000);
    expect(s.sim.projectiles).toHaveLength(0);
    expect(s.me.ammo).toBeLessThan(2.5);
  });
  it('진화: 돌아온 책장마다 300, 모두 1500 회복', () => {
    const s = scene('folio', [], { evolved: true });
    s.me.hp -= 3000;
    const ev = ult(s, right, 50);
    expect(ofType(ev, 'heal').map((e) => e.amount)).toEqual([300, 300, 300, 300, 300]);
  });
});

describe('MASQUE 벽 관통(3.4.0)', () => {
  const walls: Array<[number, number]> = [[6, 6], [6, 7], [6, 8]];
  it('조명: 벽 너머 적도 맞고, 벽은 그대로다. 자동 조준도 벽 너머를 겨눈다', () => {
    for (const aim of [right, null]) {
      const s = scene('masque', [[9, 7.5]], { walls });
      const ev = [...tick(s.sim, { [s.me.id]: { move: { x: 0, y: 0 }, skill: { aim } } }), ...step(s, {}, 20)];
      expect(lost(s.foe)).toBe(800);
      expect(ofType(ev, 'wallsBroken')).toHaveLength(0);
    }
  });
  it('마지막 막: 네 발이 벽을 지나 맞고, 평타는 여전히 벽에 막힌다', () => {
    const s = scene('masque', [[9, 7.5]], { walls });
    shoot(s, 30);
    expect(lost(s.foe)).toBe(0);
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    step(s, {}, 20);
    tick(s.sim, { [s.me.id]: superIn(null) });
    step(s, {}, 20);
    expect(lost(s.foe)).toBe(2200);
  });
});
