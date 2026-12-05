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
    expect(S.kind).toBe('dash');
    expect(G.reduce).toBe(0.6);
    // 돌진은 이동기지만 암살자가 아니라 탱커다
    expect(hasMobilitySkill(BASTION)).toBe(true);
    expect(BASTION.group).not.toBe('assassin');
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
function rush(opts: { power?: number } = {}) {
  const sim = new Sim({
    map: testMap(30, 11, [[3, 5, 'A'], [7, 5, 'd'], [8, 4, 'd']]),
    seed: 1,
    dummies: true,
    fighters: [{ fighterId: 'bastion', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) }],
  });
  const p = fighters(sim)[0]!;
  p.superCharge = 1;
  const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
  return { sim, p, ev, ds: dummies(sim) };
}

describe('BASTION 궁극기 Bulwark Rush: 방패 돌진', () => {
  it('돌진: 사거리만큼 앞으로 가며 길목의 적에게 한 번씩 피해 + 약한 밀침, 벽은 안 부순다', () => {
    const { sim, p, ev, ds } = rush();
    const startX = p.pos.x;
    expect(ofType(ev, 'attack')).toHaveLength(1);
    expect(p.action?.kind).toBe('dash');
    expect(p.superCharge).toBe(0);
    const evs = runUntil(sim, () => p.action === null, 120);
    const hits = ofType(evs, 'hit');
    for (const d of ds) {
      expect(hits.filter((h) => h.targetId === d.id).length, `dummy ${d.id}`).toBeLessThanOrEqual(1);
    }
    const onPath = ds.find((d) => d.spawn.y === 5.5)!;
    expect(hits.filter((h) => h.targetId === onPath.id)).toHaveLength(1);
    expect(hits.find((h) => h.targetId === onPath.id)!.damage).toBe(S.damage);
    expect(p.pos.x - startX).toBeGreaterThan(S.range - 0.5);
    expect(p.pos.x - startX).toBeLessThanOrEqual(S.range + 0.01);
    // 약한 밀침: 맞은 더미가 밀려난다(거리 knockback)
    run(sim, 20);
    expect(onPath.pos.x).toBeGreaterThan(onPath.spawn.x + 0.3);
    expect(S.knockback).toBeLessThan(2.5); // BOULDER(2.5)보다 약하다
    expect(S.breaksWalls).toBe(false);
  });

  it('돌진이 시작되면 guard 사건(방패)이 나오고, 돌진 시간 + 3초 동안 받는 피해가 60% 줄어든다', () => {
    const { sim, p, ev } = rush();
    const g = ofType(ev, 'guard');
    expect(g).toHaveLength(1);
    const dashTicks = Math.ceil((S.range / S.projectileSpeed) * TICK_RATE);
    const until = sim.tick + dashTicks + secToTicks(G.lingerSec);
    expect(g[0]).toEqual({ type: 'guard', unitId: p.id, untilTick: until, reduce: G.reduce });
    expect(p.damageReduceUntilTick).toBe(until);
    expect(p.damageReduceAmount).toBe(G.reduce);
  });

  it('피해 감소: 돌진 중·돌진 직후에는 40%만 받고, 끝나면 그대로 받는다. 레벨 배율 뒤에 줄인다', () => {
    const sim = makeSim(testMap(40, 11, [[3, 5, 'A'], [30, 5, 'Z']]), [{ id: 'bastion' }, { id: 'totem', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    const shotDamage = (): number => {
      foe.pos = { x: me.pos.x + 2.5, y: me.pos.y };
      foe.ammo = foe.maxAmmo;
      const ev = tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) });
      const evs = ev.concat(run(sim, ticksFor(3, 12) + 4));
      return ofType(evs, 'hit').filter((h) => h.targetId === me.id).reduce((s, h) => s + h.damage, 0);
    };
    const normal = shotDamage();
    expect(normal).toBe(getFighter('totem').attack.damage);
    me.hp = me.maxHp;
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    // 돌진 중
    expect(me.action?.kind).toBe('dash');
    foe.pos = { x: me.pos.x + 3, y: me.pos.y };
    const during = ofType(tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) }).concat(run(sim, 5)), 'hit').filter((h) => h.targetId === me.id);
    // 돌진 직후(끝난 뒤 2.5초 지점)
    runUntil(sim, () => me.action === null, 60);
    me.hp = me.maxHp;
    run(sim, secToTicks(2.5));
    expect(me.damageReduceUntilTick).toBeGreaterThan(sim.tick);
    const lingering = shotDamage();
    expect(lingering).toBe(Math.round(normal * (1 - G.reduce)));
    // 3초가 지나면 끝
    runUntil(sim, () => me.damageReduceUntilTick === undefined, 200);
    expect(me.damageReduceAmount).toBeUndefined();
    me.hp = me.maxHp;
    expect(shotDamage()).toBe(normal);
    expect(during.length === 0 || during.every((h) => h.damage === Math.round(normal * (1 - G.reduce)))).toBe(true);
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
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    runUntil(sim, () => me.action === null, 60);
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

  it('속박 중에는 돌진·방패를 쓸 수 없다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A']]), [{ id: 'bastion' }], { dummies: false });
    const p = fighters(sim)[0]!;
    p.superCharge = 1;
    p.rootedUntilTick = sim.tick + 100;
    const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(ofType(ev, 'guard')).toHaveLength(0);
    expect(p.damageReduceUntilTick).toBeUndefined();
    expect(p.superCharge).toBe(1);
  });
});

describe('BASTION 봇', () => {
  it('적에게 붙어서 연타하고, 게이지가 차면 돌진한다', () => {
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
