import { describe, expect, it } from 'vitest';
import { getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { TANK_SUPER_RATIO, secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import { TICK_RATE, type EntityId, type FighterInput } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick, ticksFor } from './helpers';

const BASTION = getFighter('bastion');
const A = BASTION.attack;
const S = BASTION.super;
const G = S.guard!;

describe('BASTION 스탯·분류', () => {
  it('탱커·근접형: 11레벨 체력 10000 이상(데이터 5000 이상), 이동 느림~보통, isTankByHp와 일치', () => {
    expect(BASTION.group).toBe('tank');
    expect(BASTION.role).toBe('brawler');
    expect(BASTION.hp).toBeGreaterThanOrEqual(5000);
    expect(BASTION.hp * powerMult(11)).toBeGreaterThanOrEqual(10000);
    expect(isTankByHp('bastion')).toBe(true);
    expect(BASTION.moveSpeed).toBeGreaterThanOrEqual(2.0);
    expect(BASTION.moveSpeed).toBeLessThanOrEqual(2.5);
    expect(A.kind).toBe('melee');
    expect(A.count).toBeGreaterThanOrEqual(2);
    expect(A.range).toBeLessThanOrEqual(2.5); // 짧은 사거리
    expect(A.spreadDeg).toBe(120);
    expect(A.range).toBe(1.9);
    expect(A.damage).toBe(300);
    expect(S.kind).toBe('guard');
    expect(G.reduce).toBe(0.6);
    expect(G.durationSec).toBe(5);
    // 돌진이 빠져 이동기가 아니다(그래도 탱커)
    expect(hasMobilitySkill(BASTION)).toBe(false);
    expect(S.damage).toBe(0);
    expect(S.knockback).toBe(0);
    expect(S.projectileSpeed).toBe(0);
    expect((G as { lingerSec?: number }).lingerSec).toBeUndefined();
  });
});

describe('BASTION 기본 공격 Plate Jabs: 근접 3연타', () => {
  it('burstInterval 간격으로 3번, 한 번에 한 적 피해 300씩(부채꼴 안 모든 적), 탄창은 한 번만 소모', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [4, 5, 'd'], [4, 4, 'd'], [6, 5, 'd']]), [{ id: 'bastion' }]);
    const p = fighters(sim)[0]!;
    const [a, b, farOne] = dummies(sim);
    a!.pos = { x: p.pos.x + 1.4, y: p.pos.y };
    b!.pos = { x: p.pos.x + 1.2, y: p.pos.y - 0.7 };
    farOne!.pos = { x: p.pos.x + A.range + 1, y: p.pos.y };
    const gap = Math.round(A.burstInterval * TICK_RATE);
    const hitTicks: number[] = [];
    const melees: number[] = [];
    const first = tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const tally = (ev: ReturnType<typeof tick>) => {
      for (const h of ofType(ev, 'hit')) if (h.targetId === a!.id) hitTicks.push(sim.tick);
      for (const m of ofType(ev, 'melee')) if (m.unitId === p.id) melees.push(sim.tick);
    };
    tally(first);
    expect(p.ammo).toBe(p.maxAmmo - 1);
    for (let i = 0; i < gap * 4; i++) tally(tick(sim));
    expect(hitTicks).toHaveLength(A.count);
    expect(hitTicks[1]! - hitTicks[0]!).toBe(gap);
    expect(hitTicks[2]! - hitTicks[1]!).toBe(gap);
    expect(melees).toHaveLength(A.count);
    expect(a!.hp).toBe(a!.maxHp - A.damage * A.count);
    expect(b!.hp).toBe(b!.maxHp - A.damage * A.count);
    expect(farOne!.hp).toBe(farOne!.maxHp);
    expect(p.ammo).toBeLessThan(p.maxAmmo); // 칸은 한 번만 썼다(조금 다시 찼다)
    expect(p.ammo).toBeGreaterThanOrEqual(p.maxAmmo - 1);
  });

  it('사거리 안·부채꼴 안의 적만 맞는다(뒤·사거리 밖·벽 뒤 제외), 연타 중에도 움직일 수 있다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [1, 5, 'd'], [5, 5, 'X'], [6, 5, 'd']]), [{ id: 'bastion' }]);
    const p = fighters(sim)[0]!;
    const [behind, wall] = dummies(sim);
    behind!.pos = { x: p.pos.x - 1.2, y: p.pos.y };
    wall!.pos = { x: p.pos.x + 1.9, y: p.pos.y };
    wall!.pos = { x: 6.5, y: 5.5 };
    run(sim, 1, { [p.id]: attack({ x: 1, y: 0 }) });
    const x0 = p.pos.x;
    run(sim, 10, { [p.id]: { move: { x: 0, y: 1 } } });
    expect(p.pos.y).toBeGreaterThan(5.5 + 0.2); // 연타 중에도 이동 가능
    expect(p.pos.x).toBeCloseTo(x0, 6);
    expect(behind!.hp).toBe(behind!.maxHp);
    expect(wall!.hp).toBe(wall!.maxHp);
  });

  it('맞히면 자기 궁극기가 찬다(적중마다), 얻어맞으면 탱커 규칙으로 조금 찬다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [5, 5, 'd']]), [{ id: 'bastion' }]);
    const p = fighters(sim)[0]!;
    dummies(sim)[0]!.pos = { x: p.pos.x + 1.3, y: p.pos.y };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    run(sim, 10);
    expect(p.superCharge).toBeCloseTo(A.superChargePerHit * A.count, 9);

    const t = makeSim(testMap(20, 11, [[3, 5, 'A'], [8, 5, 'Z']]), [{ id: 'bastion' }, { id: 'totem', team: 1 }], { dummies: false });
    const [me, foe] = fighters(t) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    foe.pos = { x: me.pos.x + 2.5, y: me.pos.y };
    tick(t, { [foe.id]: attack({ x: -1, y: 0 }) });
    run(t, ticksFor(3, 12) + 4);
    expect(me.hp).toBeLessThan(me.maxHp);
    expect(me.superCharge).toBeCloseTo(A.superChargePerHit * TANK_SUPER_RATIO, 9);
  });
});

/** BASTION 한 명과 앞쪽 더미. 궁극기를 쓴 직후 */
function shield(opts: { power?: number } = {}) {
  const sim = new Sim({
    map: testMap(30, 11, [[3, 5, 'A'], [5, 5, 'd'], [6, 4, 'd']]),
    seed: 1,
    dummies: true,
    fighters: [{ fighterId: 'bastion', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) }],
  });
  const p = fighters(sim)[0]!;
  p.superCharge = 1;
  const start = { ...p.pos };
  const ev = tick(sim, { [p.id]: superIn(null) });
  return { sim, p, ev, ds: dummies(sim), start };
}

describe('BASTION 궁극기 Bulwark Rush: 5초 방패(돌진 없음)', () => {
  it('즉시 발동(조준 없음): 이동·돌진·피해·밀침 없이 방패만. 게이지는 0', () => {
    const { sim, p, ev, ds, start } = shield();
    expect(p.superCharge).toBe(0);
    expect(p.action).toBeNull();
    expect(ofType(ev, 'hit')).toHaveLength(0);
    const before = ds.map((d) => ({ ...d.pos }));
    run(sim, 30);
    expect(p.pos).toEqual(start);
    ds.forEach((d, i) => {
      expect(d.hp).toBe(d.maxHp);
      expect(d.pos.x).toBeCloseTo(before[i]!.x, 9);
    });
    expect(S.breaksWalls).toBe(false);
  });

  it('시전 순간부터 5초: guard 사건이 나오고 untilTick = 시전 틱 + 5초, 그 틱에 풀린다', () => {
    const { sim, p, ev } = shield();
    const g = ofType(ev, 'guard');
    expect(g).toHaveLength(1);
    const until = sim.tick + secToTicks(G.durationSec);
    expect(g[0]).toEqual({ type: 'guard', unitId: p.id, untilTick: until, reduce: G.reduce });
    expect(p.damageReduceUntilTick).toBe(until);
    expect(p.damageReduceAmount).toBe(G.reduce);
    runUntil(sim, () => sim.tick >= until - 1, 400);
    expect(p.damageReduceUntilTick).toBe(until);
    tick(sim);
    expect(p.damageReduceUntilTick).toBeUndefined();
    expect(p.damageReduceAmount).toBeUndefined();
  });

  it('피해 감소: 5초 안에는 40%만 받고, 끝나면 그대로 받는다', () => {
    const sim = makeSim(testMap(40, 11, [[3, 5, 'A'], [30, 5, 'Z']]), [{ id: 'bastion' }, { id: 'totem', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    const shotDamage = (): number => {
      foe.pos = { x: me.pos.x + 2.5, y: me.pos.y };
      foe.ammo = foe.maxAmmo;
      me.hp = me.maxHp;
      const ev = tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) });
      const evs = ev.concat(run(sim, ticksFor(3, 12) + 4));
      return ofType(evs, 'hit').filter((h) => h.targetId === me.id).reduce((s, h) => s + h.damage, 0);
    };
    const normal = shotDamage();
    expect(normal).toBe(getFighter('totem').attack.damage);
    me.hp = me.maxHp;
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn(null) });
    const start = sim.tick;
    expect(shotDamage()).toBe(Math.round(normal * (1 - G.reduce)));
    // 4초 지점에도 유지
    run(sim, secToTicks(4) - (sim.tick - start));
    expect(me.damageReduceUntilTick).toBeGreaterThan(sim.tick);
    expect(shotDamage()).toBe(Math.round(normal * (1 - G.reduce)));
    // 5초가 지나면 끝
    runUntil(sim, () => me.damageReduceUntilTick === undefined, 200);
    expect(sim.tick - start).toBeGreaterThanOrEqual(secToTicks(G.durationSec) - 2);
    expect(shotDamage()).toBe(normal);
  });

  it('11레벨: 피해(레벨 배율) 뒤에 줄인다, 쓰러지면 방패가 풀린다', () => {
    const sim = new Sim({
      map: testMap(40, 11, [[3, 5, 'A'], [30, 5, 'Z']]),
      seed: 1,
      dummies: false,
      fighters: [
        { fighterId: 'bastion', team: 0, controller: 'player', spawnIndex: 0, power: 11 },
        { fighterId: 'totem', team: 1, controller: 'player', spawnIndex: 0, power: 11 },
      ],
    });
    const [me, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn(null) });
    foe.pos = { x: me.pos.x + 2.5, y: me.pos.y };
    const evs = tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) }).concat(run(sim, 12));
    const dmg = ofType(evs, 'hit').filter((h) => h.targetId === me.id)[0]!.damage;
    expect(dmg).toBe(Math.round(Math.round(getFighter('totem').attack.damage * powerMult(11)) * (1 - G.reduce)));
    // 방패가 남아 있어도 체력이 바닥나면 쓰러지고, 쓰러지면 방패가 풀린다
    me.hp = 5;
    foe.pos = { x: me.pos.x + 2.5, y: me.pos.y };
    foe.ammo = foe.maxAmmo;
    me.damageReduceUntilTick = sim.tick + 1000;
    me.damageReduceAmount = 0; // 감소 0%라 5 이상이면 죽는다
    tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) });
    run(sim, 12);
    expect(me.alive).toBe(false);
    expect(me.damageReduceUntilTick).toBeUndefined();
  });

  it('속박 중에도 방패는 펼친다(속박은 이동기만 막는다). 게이지가 1이 아니면 쓰지 못한다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A']]), [{ id: 'bastion' }], { dummies: false });
    const p = fighters(sim)[0]!;
    p.superCharge = 0.9;
    expect(ofType(tick(sim, { [p.id]: superIn(null) }), 'guard')).toHaveLength(0);
    p.superCharge = 1;
    p.rootedUntilTick = sim.tick + 100;
    const ev = tick(sim, { [p.id]: superIn(null) });
    expect(ofType(ev, 'guard')).toHaveLength(1);
    expect(p.superCharge).toBe(0);
  });
});

describe('BASTION 봇', () => {
  it('적에게 붙어서 연타하고, 게이지가 차면 적이 가까울 때 방패를 펼친다', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[3, 5, 'A'], [8, 5, 'Z']]),
      seed: 5,
      dummies: false,
      fighters: [
        { fighterId: 'bastion', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot, foe] = fighters(sim);
    foe!.maxHp = foe!.hp = 1e9;
    bot!.superCharge = 1;
    let guards = 0;
    let melees = 0;
    for (let i = 0; i < 240; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot!.id, botInput(sim, bot!.id)]]);
      for (const e of sim.step(inputs)) {
        if (e.type === 'guard') guards++;
        if (e.type === 'melee' && e.unitId === bot!.id) melees++;
      }
    }
    expect(guards).toBeGreaterThanOrEqual(1);
    expect(melees).toBeGreaterThanOrEqual(3);
  });
});
