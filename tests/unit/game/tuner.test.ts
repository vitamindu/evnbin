import { describe, expect, it } from 'vitest';
import { FIGHTERS, getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { EntityId, FighterInput } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const TUNER = getFighter('tuner');
const A = TUNER.attack;
const S = TUNER.super;
const P = S.pulse!;

describe('TUNER 스탯·분류', () => {
  it('서포터·지원형, 11레벨 체력 6000~8000, 이동 보통, 탱커도 이동기도 아니다. 서포터는 TUNER 하나', () => {
    expect(TUNER.group).toBe('support');
    expect(TUNER.role).toBe('support');
    expect(TUNER.hp * powerMult(11)).toBeGreaterThanOrEqual(6000);
    expect(TUNER.hp * powerMult(11)).toBeLessThanOrEqual(8000);
    expect(TUNER.moveSpeed).toBeGreaterThanOrEqual(2.2);
    expect(TUNER.moveSpeed).toBeLessThanOrEqual(2.6);
    expect(isTankByHp('tuner')).toBe(false);
    expect(hasMobilitySkill(TUNER)).toBe(false);
    expect(A.kind).toBe('melee');
    expect(S.kind).toBe('pulse');
    expect(FIGHTERS.filter((f) => f.group === 'support').map((f) => f.id)).toEqual(['tuner']);
  });
});

describe('TUNER 기본 공격 Echo Wave: 넓은 음파 부채꼴', () => {
  it('부채꼴 안의 적 모두 즉발 피해(melee 사건), 각도 밖·사거리 밖·벽 뒤는 안 맞고, 아군은 다치지 않는다', () => {
    // TUNER (3.5, 5.5). 앞 2 / 앞 3 / 비스듬 45도 가까이 / 뒤 / 사거리 밖 / 벽 뒤
    const marks: Array<[number, number, string]> = [[3, 5, 'A'], [5, 5, 'd'], [6, 5, 'd'], [9, 5, 'd'], [1, 5, 'd'], [5, 9, 'd'], [5, 3, 'd']];
    const sim = makeSim(testMap(20, 13, marks), [{ id: 'tuner' }, { id: 'rivet', spawnIndex: 1 }]);
    const [p, ally] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    ally.pos = { x: 4.5, y: 5.5 };
    const at = (x: number, y: number) => dummies(sim).find((d) => Math.abs(d.spawn.x - (x + 0.5)) < 1e-6 && Math.abs(d.spawn.y - (y + 0.5)) < 1e-6)!;
    const front1 = at(5, 5);
    const front2 = at(6, 5);
    const far = at(9, 5);
    const back = at(1, 5);
    const side = at(5, 9);
    const diag = at(5, 3);
    diag.pos = { x: p.pos.x + 1.8, y: p.pos.y - 1.5 }; // 각도 40도, 거리 2.3: 80도 부채꼴(±40도) 안쪽 끝
    const ev = tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(ev, 'melee')).toEqual([{ type: 'melee', unitId: p.id, isSuper: false, dir: 0, range: A.range, spreadDeg: A.spreadDeg }]);
    expect(sim.projectiles).toHaveLength(0);
    const hit = new Set(ofType(ev, 'hit').map((h) => h.targetId));
    expect(hit.has(front1.id) && hit.has(front2.id)).toBe(true);
    expect(front1.hp).toBe(front1.maxHp - A.damage);
    expect(front2.hp).toBe(front2.maxHp - A.damage);
    expect(diag.hp).toBe(diag.maxHp - A.damage);
    for (const d of [far, back, side]) expect(d.hp, 'spawn ' + d.spawn.x + ',' + d.spawn.y).toBe(d.maxHp);
    expect(ally.hp).toBe(ally.maxHp);
    expect(p.ammo).toBe(p.maxAmmo - 1);
    expect(p.superCharge).toBeCloseTo(A.superChargePerHit * 3, 9);
  });

  it('벽 뒤의 적은 안 맞는다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [5, 5, 'X'], [6, 5, 'd'], [5, 4, 'd']]), [{ id: 'tuner' }]);
    const p = fighters(sim)[0]!;
    const [behind, open] = dummies(sim).sort((a, b) => b.spawn.x - a.spawn.x);
    // behind: (6.5,5.5) 벽 뒤, open: (5.5,4.5) 비스듬하게 열린 곳
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(behind!.hp).toBe(behind!.maxHp);
    expect(open!.hp).toBeLessThanOrEqual(open!.maxHp);
  });

  it('사거리 3.4: 몸 가장자리까지 닿으면 맞고 그 너머는 안 맞는다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [7, 5, 'd'], [8, 5, 'd']]), [{ id: 'tuner' }]);
    const p = fighters(sim)[0]!;
    const [edge, beyond] = dummies(sim);
    edge!.pos = { x: p.pos.x + A.range + edge!.radius - 0.1, y: p.pos.y };
    beyond!.pos = { x: p.pos.x + A.range + beyond!.radius + 0.3, y: p.pos.y + 0.01 };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(edge!.hp).toBe(edge!.maxHp - A.damage);
    expect(beyond!.hp).toBe(beyond!.maxHp);
  });
});

/** TUNER와 아군 둘(하나는 멀리), 적 더미를 놓은 판. 모두 가운데 가까이 */
function healScene(opts: { power?: number } = {}) {
  const sim = new Sim({
    map: testMap(24, 13, [[3, 6, 'A'], [6, 6, 'd']]),
    seed: 1,
    dummies: true,
    fighters: [
      { fighterId: 'tuner', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) },
      { fighterId: 'rivet', team: 0, controller: 'player', spawnIndex: 1 },
      { fighterId: 'volley', team: 0, controller: 'player', spawnIndex: 2 },
    ],
  });
  const [p, near, far] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
  p.pos = { x: 8.5, y: 6.5 };
  near.pos = { x: 9.5, y: 7.5 };
  far.pos = { x: 8.5 + P.radius + far.radius + 1, y: 6.5 };
  const foe = dummies(sim)[0]!;
  foe.pos = { x: 10.2, y: 6.5 };
  p.superCharge = 1;
  // 자연 회복(3초 뒤부터)이 끼어들지 않게 모두 방금 싸운 것으로 한다
  for (const f of [p, near, far]) f.lastCombatTick = 1e9;
  return { sim, p, near, far, foe };
}

describe('TUNER 궁극기 Grand Resonance: 범위 치유 공명파', () => {
  it('수치: 반지름 3.2, 최대 체력의 30% 치유, 적에게는 피해 없이 밀치기만', () => {
    expect(S.kind).toBe('pulse');
    expect(P.radius).toBe(3.2);
    expect(P.healRatio).toBe(0.3);
    expect(S.damage).toBe(0);
    expect(S.knockback).toBeGreaterThan(0);
  });

  it('범위 안 아군(자신 포함)을 최대 체력의 30%만큼 치유하고, 범위 밖 아군은 그대로다. heal 사건의 sourceId는 시전자', () => {
    const { sim, p, near, far } = healScene();
    p.hp = 100;
    near.hp = 50;
    far.hp = 50;
    const ev = tick(sim, { [p.id]: superIn(null) });
    expect(p.superCharge).toBe(0);
    expect(ofType(ev, 'pulse')).toEqual([{ type: 'pulse', unitId: p.id, pos: { x: 8.5, y: 6.5 }, radius: P.radius }]);
    const heals = ofType(ev, 'heal');
    expect(heals.map((h) => h.targetId).sort()).toEqual([p.id, near.id].sort());
    for (const h of heals) expect(h.sourceId).toBe(p.id);
    expect(p.hp).toBe(100 + Math.round(p.maxHp * P.healRatio));
    expect(near.hp).toBe(50 + Math.round(near.maxHp * P.healRatio));
    expect(far.hp).toBe(50);
    expect(heals.find((h) => h.targetId === near.id)!.amount).toBe(Math.round(near.maxHp * P.healRatio));
  });

  it('체력이 거의 찬 아군은 부족한 만큼만 치유되고(사건 amount도 실제 양), 가득 찬 아군은 사건이 없다. 쓰러진 아군은 치유되지 않는다', () => {
    const { sim, p, near, far } = healScene();
    p.hp = p.maxHp; // 가득
    near.hp = near.maxHp - 20;
    far.pos = { x: 8.5, y: 8.5 };
    far.alive = false;
    far.hp = 0;
    far.respawnTick = 1e9;
    const ev = tick(sim, { [p.id]: superIn(null) });
    const heals = ofType(ev, 'heal');
    expect(heals).toHaveLength(1);
    expect(heals[0]!.targetId).toBe(near.id);
    expect(heals[0]!.amount).toBe(20);
    expect(near.hp).toBe(near.maxHp);
    expect(far.hp).toBe(0);
    expect(far.alive).toBe(false);
  });

  it('체력 비율 치유라 레벨 배율은 곱하지 않는다(11레벨 TUNER도 상대 최대 체력의 30%)', () => {
    const { sim, p, near } = healScene({ power: 11 });
    near.hp = 10;
    tick(sim, { [p.id]: superIn(null) });
    expect(near.hp).toBe(10 + Math.round(near.maxHp * P.healRatio));
    expect(p.maxHp).toBe(Math.round(TUNER.hp * powerMult(11)));
  });

  it('적(더미)은 피해 없이 시전자 반대쪽으로 밀려나고, 벽 뒤의 적은 밀리지 않는다', () => {
    const { sim, p, foe } = healScene();
    const before = { ...foe.pos };
    const ev = tick(sim, { [p.id]: superIn(null) });
    expect(ofType(ev, 'hit')).toHaveLength(0);
    run(sim, 20);
    expect(foe.hp).toBe(foe.maxHp);
    expect(foe.pos.x).toBeGreaterThan(before.x + 0.5);

    // 벽 뒤
    const s2 = new Sim({
      map: testMap(24, 13, [[3, 6, 'A'], [6, 6, 'd'], [9, 5, 'X'], [9, 6, 'X'], [9, 7, 'X']]),
      seed: 1,
      dummies: true,
      fighters: [{ fighterId: 'tuner', team: 0, controller: 'player', spawnIndex: 0 }],
    });
    const q = fighters(s2)[0]!;
    q.pos = { x: 8.0, y: 6.5 };
    q.superCharge = 1;
    const d2 = dummies(s2)[0]!;
    d2.pos = { x: 10.2, y: 6.5 };
    tick(s2, { [q.id]: superIn(null) });
    run(s2, 20);
    expect(d2.pos.x).toBeCloseTo(10.2, 6);
  });

  it('적은 치유되지 않는다(적 파이터 체력은 그대로)', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [4, 5, 'Z']]), [{ id: 'tuner' }, { id: 'rivet', team: 1 }], { dummies: false });
    const [p, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    foe.hp = 100;
    foe.lastCombatTick = sim.tick;
    p.superCharge = 1;
    const ev = tick(sim, { [p.id]: superIn(null) });
    expect(ofType(ev, 'heal').filter((h) => h.targetId === foe.id)).toHaveLength(0);
    expect(foe.hp).toBeLessThan(200);
  });

  it('치유로는 궁극기가 안 차고, 게이지가 1이어야 쓴다', () => {
    const { sim, p, near } = healScene();
    near.hp = 10;
    p.superCharge = 0.99;
    const ev = tick(sim, { [p.id]: superIn(null) });
    expect(ofType(ev, 'pulse')).toHaveLength(0);
    expect(near.hp).toBe(10);
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn(null) });
    expect(p.superCharge).toBe(0);
  });
});

describe('TUNER 봇', () => {
  it('다친 아군이 곁에 있으면 공명파로 치유하고, 적을 보면 기본 공격을 쓴다', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[3, 5, 'A'], [5, 5, 'A'], [14, 5, 'Z']]),
      seed: 4,
      dummies: false,
      fighters: [
        { fighterId: 'tuner', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 0, controller: 'player', spawnIndex: 1 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot, ally] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    bot.superCharge = 1;
    ally.hp = 100;
    ally.lastCombatTick = 0;
    let pulses = 0;
    let heals = 0;
    for (let i = 0; i < 90; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot.id, botInput(sim, bot.id)]]);
      for (const e of sim.step(inputs)) {
        if (e.type === 'pulse') pulses++;
        if (e.type === 'heal' && e.sourceId === bot.id && e.targetId === ally.id) heals++;
      }
    }
    expect(pulses).toBeGreaterThanOrEqual(1);
    expect(heals).toBeGreaterThanOrEqual(1);
    expect(ally.hp).toBeGreaterThan(100);
  });

  it('아무도 안 다쳤으면 궁극기를 아낀다', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[3, 5, 'A'], [9, 5, 'Z']]),
      seed: 4,
      dummies: false,
      fighters: [
        { fighterId: 'tuner', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot, foe] = fighters(sim);
    foe!.maxHp = foe!.hp = 1e9;
    bot!.superCharge = 1;
    let pulses = 0;
    for (let i = 0; i < 60; i++) {
      for (const e of sim.step(new Map([[bot!.id, botInput(sim, bot!.id)]]))) if (e.type === 'pulse') pulses++;
      bot!.hp = bot!.maxHp;
    }
    expect(pulses).toBe(0);
  });
});
