import { describe, expect, it } from 'vitest';
import { FIGHTERS, getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { Dummy, EntityId, FighterInput } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick, ticksFor } from './helpers';

const TOTEM = getFighter('totem');
const A = TOTEM.attack;
const S = TOTEM.super;
const G = S.summon!;

const golems = (sim: Sim): Dummy[] => dummies(sim).filter((d) => d.behavior === 'golem');

describe('TOTEM 스탯·분류', () => {
  it('딜러·소환형, 11레벨 체력 5000~7000, 이동 2.2~2.5, 탱커도 이동기도 아니다', () => {
    expect(TOTEM.group).toBe('dealer');
    expect(TOTEM.role).toBe('summoner');
    expect(TOTEM.hp * powerMult(11)).toBeGreaterThanOrEqual(5000);
    expect(TOTEM.hp * powerMult(11)).toBeLessThanOrEqual(7000);
    expect(TOTEM.moveSpeed).toBeGreaterThanOrEqual(2.2);
    expect(TOTEM.moveSpeed).toBeLessThanOrEqual(2.5);
    expect(isTankByHp('totem')).toBe(false);
    expect(hasMobilitySkill(TOTEM)).toBe(false);
    expect(A.kind).toBe('burst');
    expect(S.kind).toBe('summon');
    expect(FIGHTERS.filter((f) => f.id === 'totem')).toHaveLength(1);
  });
});

describe('TOTEM 기본 공격 Moss Slam: 일직선 관통 충격파', () => {
  it('수치: 피해 1200(11레벨 2400), 사거리 4.0, 탄속 12, 관통, 맞히는 폭 0.9~1.1', () => {
    expect(A.kind).toBe('burst');
    expect(A.damage).toBe(1200);
    expect(A.damage * powerMult(11)).toBe(2400);
    expect(A.range).toBe(4);
    expect(A.projectileSpeed).toBe(12);
    expect(A.pierce).toBe(true);
    expect((A.projectileRadius ?? 0) * 2).toBeGreaterThanOrEqual(0.9);
    expect((A.projectileRadius ?? 0) * 2).toBeLessThanOrEqual(1.1);
  });

  it('앞으로 곧게 나가며 줄 선 적을 모두 한 번씩 관통해 맞힌다(사거리 밖·뒤는 안 맞는다), 충전', () => {
    // TOTEM (3.5, 5.5): 앞 3 / 앞 4(사거리 끝) / 사거리 밖 6 / 뒤 2
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [6, 5, 'd'], [7, 5, 'd'], [9, 5, 'd'], [1, 5, 'd']]), [{ id: 'totem' }]);
    const p = fighters(sim)[0]!;
    const at = (x: number) => dummies(sim).find((d) => d.spawn.x === x + 0.5)!;
    const [n1, n2, far, back] = [at(6), at(7), at(9), at(1)];
    const ev = tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(ev, 'melee')).toHaveLength(0);
    expect(sim.projectiles).toHaveLength(1);
    expect(p.ammo).toBe(p.maxAmmo - 1);
    expect(sim.projectiles[0]!.pierce).toBe(true);
    expect(Math.hypot(sim.projectiles[0]!.vel.x, sim.projectiles[0]!.vel.y)).toBeCloseTo(A.projectileSpeed, 9);
    const hits = ofType(run(sim, ticksFor(A.range, A.projectileSpeed) + 10), 'hit');
    expect(hits.filter((h) => h.targetId === n1.id)).toHaveLength(1); // 한 적에게 한 번
    expect(hits.filter((h) => h.targetId === n2.id)).toHaveLength(1);
    expect(n1.hp).toBe(n1.maxHp - A.damage);
    expect(n2.hp).toBe(n2.maxHp - A.damage);
    expect(far.hp).toBe(far.maxHp);
    expect(back.hp).toBe(back.maxHp);
    expect(p.superCharge).toBeCloseTo(A.superChargePerHit * 2, 9);
    expect(sim.projectiles).toHaveLength(0);
  });

  it('폭이 좁다: 옆으로 비껴선 적은 안 맞고, 폭 안(반지름 + 0.5)이면 맞는다', () => {
    const sim = makeSim(testMap(20, 13, [[3, 6, 'A'], [7, 6, 'd'], [7, 3, 'd']]), [{ id: 'totem' }]);
    const p = fighters(sim)[0]!;
    const [inside, outside] = dummies(sim);
    inside!.pos = { x: 7.5, y: p.pos.y + inside!.radius + (A.projectileRadius ?? 0) - 0.1 };
    outside!.pos = { x: 7.5, y: p.pos.y + outside!.radius + (A.projectileRadius ?? 0) + 0.2 };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    run(sim, ticksFor(A.range, A.projectileSpeed) + 10);
    expect(inside!.hp).toBe(inside!.maxHp - A.damage);
    expect(outside!.hp).toBe(outside!.maxHp);
  });

  it('사거리 4.0: 몸 중심에서 4.0 + 적 반지름 + 폭 안이면 맞고, 그 너머는 안 맞는다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [7, 5, 'd'], [8, 5, 'd']]), [{ id: 'totem' }]);
    const p = fighters(sim)[0]!;
    const [edge, beyond] = dummies(sim);
    edge!.pos = { x: p.pos.x + A.range + edge!.radius + (A.projectileRadius ?? 0) - 0.15, y: p.pos.y };
    beyond!.pos = { x: p.pos.x + A.range + beyond!.radius + (A.projectileRadius ?? 0) + 0.3, y: p.pos.y };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    run(sim, ticksFor(A.range, A.projectileSpeed) + 10);
    expect(edge!.hp).toBe(edge!.maxHp - A.damage);
    expect(beyond!.hp).toBe(beyond!.maxHp);
  });

  it('벽 앞의 적은 맞고 벽 뒤의 적은 안 맞는다(벽 판정은 작은 탄처럼)', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [5, 5, 'd'], [6, 5, 'X'], [7, 5, 'd']]), [{ id: 'totem' }]);
    const p = fighters(sim)[0]!;
    const [before, behind] = dummies(sim);
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    run(sim, ticksFor(A.range, A.projectileSpeed) + 10);
    expect(before!.hp).toBe(before!.maxHp - A.damage);
    expect(behind!.hp).toBe(behind!.maxHp);
  });

  it('11레벨(power)이면 피해 2400', () => {
    const sim = new Sim({
      map: testMap(20, 11, [[3, 5, 'A'], [6, 5, 'd']]),
      seed: 1,
      dummies: true,
      fighters: [{ fighterId: 'totem', team: 0, controller: 'player', spawnIndex: 0, power: 11 }],
    });
    const p = fighters(sim)[0]!;
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const hits = ofType(run(sim, 30), 'hit');
    expect(hits[0]!.damage).toBe(2400);
  });
});


/** TOTEM 하나와 7타일 앞의 더미 하나. 궁극기를 채워 소환한 상태 */
function summoned(opts: { power?: number } = {}) {
  const sim = new Sim({
    map: testMap(24, 11, [[3, 5, 'A'], [10, 5, 'd']]),
    seed: 1,
    dummies: true,
    fighters: [{ fighterId: 'totem', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) }],
  });
  const p = fighters(sim)[0]!;
  p.superCharge = 1;
  const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
  return { sim, p, ev, dummy: dummies(sim).find((d) => d.behavior !== 'golem')! };
}

describe('TOTEM 궁극기 Rootbound Guardian: 이끼 골렘 소환', () => {
  it('앞쪽에 같은 팀 골렘이 나타나고 게이지를 비운다(summon 사건, 체력 있음)', () => {
    const { sim, p, ev } = summoned();
    const gs = golems(sim);
    expect(gs).toHaveLength(1);
    const g = gs[0]!;
    expect(g.team).toBe(p.team);
    expect(g.ownerId).toBe(p.id);
    expect(g.alive).toBe(true);
    expect(g.hp).toBe(G.hp);
    expect(g.maxHp).toBe(G.hp);
    expect(Math.abs(g.pos.x - (p.pos.x + G.spawnDist))).toBeLessThan(0.1); // 소환한 틱에 한 걸음 걷는다
    expect(p.superCharge).toBe(0);
    expect(ofType(ev, 'summon')).toEqual([{ type: 'summon', unitId: p.id, golemId: g.id, pos: { x: p.pos.x + G.spawnDist, y: p.pos.y }, replaced: false }]);
    expect(ofType(ev, 'attack')).toHaveLength(1);
  });

  it('가장 가까운 적에게 걸어가 닿으면 내리친다: 피해는 TOTEM이 준 것으로 기록되고 게이지는 안 찬다', () => {
    const { sim, p, dummy } = summoned();
    const g = golems(sim)[0]!;
    const startX = g.pos.x;
    const hits: Array<{ tick: number; sourceId: EntityId; damage: number }> = [];
    for (let i = 0; i < secToTicks(G.duration) - 2; i++) {
      for (const e of ofType(tick(sim), 'hit')) if (e.targetId === dummy.id) hits.push({ tick: sim.tick, sourceId: e.sourceId, damage: e.damage });
    }
    expect(g.pos.x).toBeGreaterThan(startX + 2);
    expect(hits.length).toBeGreaterThanOrEqual(3);
    for (const h of hits) {
      expect(h.sourceId).toBe(p.id);
      expect(h.damage).toBe(G.damage);
    }
    // 내리치기 간격
    for (let i = 1; i < hits.length; i++) expect(hits[i]!.tick - hits[i - 1]!.tick).toBe(secToTicks(G.attackInterval));
    expect(p.superCharge).toBe(0); // 골렘 적중은 충전하지 않는다
    expect(dummy.hp).toBe(dummy.maxHp - hits.length * G.damage);
  });

  it('소환 직후(spawnDelay)에는 때리지 않고, 수명이 다하면 사라진다(death 사건)', () => {
    const { sim, p } = summoned();
    const g = golems(sim)[0]!;
    // 바로 옆에 적을 둔다: spawnDelay 안에는 피해가 없다
    const near = dummies(sim).find((d) => d.behavior !== 'golem')!;
    near.pos = { x: g.pos.x + 0.8, y: g.pos.y };
    const before = near.hp;
    run(sim, secToTicks(G.spawnDelay) - 2);
    expect(near.hp).toBe(before);
    const ev = runUntil(sim, () => !g.alive, secToTicks(G.duration) + 10);
    expect(g.alive).toBe(false);
    expect(ofType(ev, 'death').some((d) => d.unitId === g.id)).toBe(true);
    // 수명 안에 사라진다(소환 틱 + duration)
    expect(g.expireTick).toBeLessThanOrEqual(sim.tick);
    // 사라진 뒤에는 되살아나지 않는다
    run(sim, 200);
    expect(g.alive).toBe(false);
    expect(p.alive).toBe(true);
  });

  it('TOTEM당 한 마리: 다시 부르면 이전 골렘은 사라지고 새로 선다(replaced)', () => {
    const { sim, p } = summoned();
    const first = golems(sim)[0]!;
    run(sim, 60);
    first.hp = 10;
    p.superCharge = 1;
    p.pos = { x: 5.5, y: 3.5 };
    const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const alive = golems(sim).filter((d) => d.alive);
    expect(alive).toHaveLength(1);
    expect(golems(sim)).toHaveLength(1); // 개체가 쌓이지 않는다
    expect(alive[0]!.hp).toBe(G.hp);
    expect(Math.abs(alive[0]!.pos.x - (5.5 + G.spawnDist))).toBeLessThan(0.1);
    expect(alive[0]!.expireTick).toBe(sim.tick + secToTicks(G.duration));
    expect(ofType(ev, 'summon')[0]!.replaced).toBe(true);
    // 죽은 뒤 다시 불러도 같은 개체를 쓴다
    alive[0]!.hp = 0;
    alive[0]!.alive = false;
    p.superCharge = 1;
    const ev2 = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(golems(sim)).toHaveLength(1);
    expect(ofType(ev2, 'summon')[0]!.replaced).toBe(false);
  });

  it('아군은 다치지 않는다(같은 팀 파이터가 골렘 바로 옆에 서 있어도)', () => {
    const sim = makeSim(testMap(24, 11, [[3, 5, 'A'], [3, 6, 'A'], [10, 5, 'd']]), [{ id: 'totem' }, { id: 'rivet', spawnIndex: 1 }]);
    const [p, ally] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const g = golems(sim)[0]!;
    for (let i = 0; i < secToTicks(G.duration); i++) {
      ally.pos = { x: g.pos.x, y: g.pos.y + 0.6 };
      tick(sim);
    }
    expect(ally.hp).toBe(ally.maxHp);
    expect(p.hp).toBe(p.maxHp);
  });

  it('적이 골렘을 부숴도 KO 점수가 없고 궁극기도 안 찬다. 골렘이 파이터를 쓰러뜨리면 TOTEM의 득점', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[3, 5, 'A'], [12, 5, 'Z']]),
      seed: 1,
      mode: 'teamfight',
      dummies: false,
      fighters: [
        { fighterId: 'totem', team: 0, controller: 'player', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [p, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    p.superCharge = 1;
    p.pos = { x: 9.5, y: 5.5 };
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const g = golems(sim)[0]!;
    // 적이 골렘을 쏴 부순다
    g.hp = 100;
    p.pos = { x: 9.5, y: 1.5 }; // 산탄이 빗나가 TOTEM에게 닿지 않게 비켜 선다
    foe.pos = { x: g.pos.x + 1.5, y: g.pos.y };
    const ev = tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) });
    run(sim, 20);
    expect(g.alive).toBe(false);
    expect(ofType(ev, 'score').length).toBe(0);
    expect(sim.match.score).toEqual([0, 0]);
    expect(foe.superCharge).toBe(0);

    // 다시 불러서, 골렘이 적 파이터를 쓰러뜨리면 TOTEM의 득점
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const g2 = golems(sim)[0]!;
    expect(g2.alive).toBe(true);
    foe.pos = { x: g2.pos.x + 1.2, y: g2.pos.y };
    foe.hp = 1;
    foe.lastCombatTick = sim.tick;
    const ev2 = runUntil(sim, () => !foe.alive, 120);
    expect(foe.alive).toBe(false);
    const score = ofType(ev2, 'score');
    expect(score).toHaveLength(1);
    expect(score[0]!.killerId).toBe(p.id);
    expect(sim.match.score).toEqual([1, 0]);
    expect(p.superCharge).toBe(0);
  });

  it('11레벨(power)이면 골렘 체력·피해에 레벨 배율이 곱해진다', () => {
    const { sim, dummy } = summoned({ power: 11 });
    const g = golems(sim)[0]!;
    expect(g.hp).toBe(Math.round(G.hp * powerMult(11)));
    const dmg: number[] = [];
    for (let i = 0; i < 200; i++) for (const e of ofType(tick(sim), 'hit')) if (e.targetId === dummy.id) dmg.push(e.damage);
    expect(dmg.length).toBeGreaterThan(0);
    expect(dmg[0]).toBe(Math.round(G.damage * powerMult(11)));
  });

  it('골렘은 회복하지 않고, 벽에 막히면 돌아서 간다', () => {
    const marks: Array<[number, number, string]> = [[3, 5, 'A'], [14, 5, 'd']];
    for (let y = 2; y <= 8; y++) marks.push([8, y, 'X']); // 위아래가 뚫린 벽 하나
    const sim = makeSim(testMap(24, 11, marks), [{ id: 'totem' }]);
    const p = fighters(sim)[0]!;
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const g = golems(sim)[0]!;
    g.hp = 100;
    run(sim, 60);
    expect(g.hp).toBe(100);
    run(sim, 150);
    expect(g.pos.x).toBeGreaterThan(5);
  });
});

describe('TOTEM 봇', () => {
  it('사거리 안의 적에게 기본 공격, 게이지가 차면 골렘을 부른다', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[3, 5, 'A'], [8, 5, 'Z']]),
      seed: 3,
      dummies: false,
      fighters: [
        { fighterId: 'totem', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot] = fighters(sim);
    bot!.superCharge = 1;
    let summons = 0;
    let attacks = 0;
    for (let i = 0; i < 240; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot!.id, botInput(sim, bot!.id)]]);
      for (const e of sim.step(inputs)) {
        if (e.type === 'summon') summons++;
        if (e.type === 'attack' && e.unitId === bot!.id) attacks++;
      }
    }
    expect(summons).toBeGreaterThanOrEqual(1);
    expect(attacks).toBeGreaterThanOrEqual(2);
  });
});
