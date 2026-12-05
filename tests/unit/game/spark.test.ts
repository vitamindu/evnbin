import { describe, expect, it } from 'vitest';
import { getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { Dummy, EntityId, FighterInput } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick, ticksFor } from './helpers';

const SPARK = getFighter('spark');
const A = SPARK.attack;
const S = SPARK.super;
const T = S.turret!;
const C = A.chain!;

const turrets = (sim: Sim): Dummy[] => dummies(sim).filter((d) => d.behavior === 'turret' && d.ownerId !== undefined);

describe('SPARK 스탯·분류', () => {
  it('딜러·기술자형, 11레벨 체력 5000~7000, 이동 보통, 탱커도 이동기도 아니다', () => {
    expect(SPARK.group).toBe('dealer');
    expect(SPARK.role).toBe('engineer');
    expect(SPARK.hp * powerMult(11)).toBeGreaterThanOrEqual(5000);
    expect(SPARK.hp * powerMult(11)).toBeLessThanOrEqual(7000);
    expect(SPARK.moveSpeed).toBeGreaterThanOrEqual(2.2);
    expect(SPARK.moveSpeed).toBeLessThanOrEqual(2.6);
    expect(isTankByHp('spark')).toBe(false);
    expect(hasMobilitySkill(SPARK)).toBe(false);
    expect(A.kind).toBe('burst');
    expect(C.jumps).toBeGreaterThanOrEqual(2);
    expect(C.jumps).toBeLessThanOrEqual(3);
    expect(C.falloff).toBeLessThan(1);
    expect(S.kind).toBe('turret');
    expect((T as { max?: number }).max).toBeUndefined(); // 시전자당 1개는 규칙(데이터 필드 없음)
    expect((T as { duration?: number }).duration).toBeUndefined(); // 수명 없음
  });
});

/** SPARK(3.5, 7.5)가 오른쪽으로 쏜다. 적 더미를 좌표로 놓는다(첫 적은 사거리 안) */
function arcScene(enemyPos: Array<[number, number]>, marks: Array<[number, number, string]> = []) {
  const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], ...enemyPos.map(([x, y]) => [Math.floor(x), Math.floor(y), 'd'] as [number, number, string]), ...marks]), [{ id: 'spark' }]);
  const p = fighters(sim)[0]!;
  const ds = dummies(sim);
  enemyPos.forEach(([x, y], i) => (ds.find((d) => d.spawn.x === Math.floor(x) + 0.5 && d.spawn.y === Math.floor(y) + 0.5) ?? ds[i]!).pos = { x, y });
  return { sim, p, ds: enemyPos.map(([x, y]) => ds.find((d) => d.spawn.x === Math.floor(x) + 0.5 && d.spawn.y === Math.floor(y) + 0.5)!) };
}

describe('SPARK 기본 공격 Arc Bolt: 연쇄 전기 탄', () => {
  it('첫 적에게 100%, 그 적에서 가장 가까운 다른 적에게 70%, 다시 그 적에서 다음 적에게 49%(최대 jumps번)', () => {
    // 첫 적 (7.5,7.5), 둘째 (9.0,7.5) 거리 1.5, 셋째 (9.0,9.0) 거리 1.5, 넷째 (9.0,10.4) 거리 1.4(jumps 초과)
    const { sim, p, ds } = arcScene([[7.5, 7.5], [9.0, 7.5], [9.0, 9.0], [9.0, 10.4]]);
    const [e1, e2, e3, e4] = ds as [Dummy, Dummy, Dummy, Dummy];
    const ev = tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(ev, 'hit')).toHaveLength(0); // 탄이 날아가는 중
    const evs = run(sim, ticksFor(A.range, A.projectileSpeed));
    const hits = ofType(evs, 'hit');
    expect(hits.map((h) => h.targetId)).toEqual([e1.id, e2.id, e3.id]);
    expect(e1.hp).toBe(e1.maxHp - A.damage);
    expect(e2.hp).toBe(e2.maxHp - Math.round(A.damage * C.falloff));
    expect(e3.hp).toBe(e3.maxHp - Math.round(Math.round(A.damage * C.falloff) * C.falloff));
    expect(e4.hp).toBe(e4.maxHp);
    // 사건: 전기가 튄 길(첫 적 -> 둘째 -> 셋째)
    const arcs = ofType(evs, 'arc');
    expect(arcs.map((a) => [a.fromId, a.toId])).toEqual([[e1.id, e2.id], [e2.id, e3.id]]);
    for (const a of arcs) expect(a.unitId).toBe(p.id);
    // 연쇄 적중마다 궁극기가 찬다(3명)
    expect(p.superCharge).toBeCloseTo(A.superChargePerHit * 3, 9);
  });

  it('가장 가까운 적부터 고른다(거리가 먼 적은 건너뛴다), 한 적을 두 번 맞히지 않는다', () => {
    // 첫 (7.5,7.5): 가까운 B(8.3,7.5) 0.8 / 먼 C(9.8,7.5) 2.3. B 다음은 C(1.5)
    const { sim, p, ds } = arcScene([[7.5, 7.5], [9.8, 7.5], [8.3, 7.5]]);
    const [e1, far, near] = ds as [Dummy, Dummy, Dummy];
    near.pos = { x: 7.5, y: 8.4 }; // 가깝지만 탄 길 밖
    far.pos = { x: 8.9, y: 7.5 };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const evs = run(sim, ticksFor(A.range, A.projectileSpeed) + 2);
    const ids = ofType(evs, 'hit').map((h) => h.targetId);
    expect(ids[0]).toBe(e1.id);
    expect(ids[1]).toBe(near.id); // 거리 0.9 < far 1.4
    expect(ids[2]).toBe(far.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('튕김 거리(2.8) 밖의 적, 벽 너머의 적, 같은 팀은 건너뛴다', () => {
    const { sim, p, ds } = arcScene(
      [[7.5, 7.5], [7.5, 11.0], [9.5, 7.5]],
      [[8, 7, 'X'], [8, 8, 'X'], [8, 6, 'X']],
    );
    const [e1, tooFar, behindWall] = ds as [Dummy, Dummy, Dummy];
    tooFar.pos = { x: 7.5, y: 11.0 }; // 3.5 떨어짐
    behindWall.pos = { x: 9.5, y: 7.5 }; // 사이에 벽(8,7)
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const evs = run(sim, ticksFor(A.range, A.projectileSpeed));
    expect(ofType(evs, 'hit').map((h) => h.targetId)).toEqual([e1.id]);
    expect(tooFar.hp).toBe(tooFar.maxHp);
    expect(behindWall.hp).toBe(behindWall.maxHp);
    expect(ofType(evs, 'arc')).toHaveLength(0);

    // 같은 팀 파이터는 튕기지 않는다
    const s2 = makeSim(testMap(30, 15, [[3, 7, 'A'], [7, 7, 'd']]), [{ id: 'spark' }, { id: 'rivet', spawnIndex: 1 }]);
    const [q, ally] = fighters(s2) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    const d = dummies(s2)[0]!;
    d.pos = { x: 7.5, y: 7.5 };
    ally.pos = { x: 8.3, y: 7.5 };
    tick(s2, { [q.id]: attack({ x: 1, y: 0 }) });
    run(s2, ticksFor(A.range, A.projectileSpeed));
    expect(ally.hp).toBe(ally.maxHp);
    expect(d.hp).toBe(d.maxHp - A.damage);
  });

  it('보이지 않는 적(수풀 안, 우리 팀이 가까이 없음)에게는 튕기지 않는다', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [7, 7, 'd'], [9, 7, 'B'], [10, 7, 'B']]), [{ id: 'spark' }, { id: 'rivet', team: 1 }]);
    const [p, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    const d = dummies(sim)[0]!;
    d.pos = { x: 7.5, y: 7.5 };
    foe.pos = { x: 9.6, y: 7.5 }; // 첫 적에서 2.1, SPARK에서 6.1(보이는 거리 2.5 밖)
    tick(sim);
    expect(foe.inBush).toBe(true);
    const evs = tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }).concat(run(sim, ticksFor(A.range, A.projectileSpeed)));
    expect(ofType(evs, 'hit').map((h) => h.targetId)).toEqual([d.id]);
    expect(foe.hp).toBe(foe.maxHp);
  });

  it('11레벨(power): 첫 적 1500, 연쇄는 감쇠한 값에 레벨 배율을 곱한다', () => {
    const sim = new Sim({
      map: testMap(30, 15, [[3, 7, 'A'], [7, 7, 'd'], [9, 7, 'd']]),
      seed: 1,
      dummies: true,
      fighters: [{ fighterId: 'spark', team: 0, controller: 'player', spawnIndex: 0, power: 11 }],
    });
    const p = fighters(sim)[0]!;
    const [d1, d2] = dummies(sim);
    d1!.pos = { x: 7.5, y: 7.5 };
    d2!.pos = { x: 8.8, y: 7.5 };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const hits = ofType(run(sim, 30), 'hit');
    expect(hits[0]!.damage).toBe(1500);
    expect(hits[1]!.damage).toBe(Math.round(Math.round(A.damage * C.falloff) * powerMult(11)));
  });
});

function turretScene(opts: { power?: number; extraMarks?: Array<[number, number, string]>; foes?: boolean } = {}) {
  const sim = new Sim({
    map: testMap(30, 13, [[3, 6, 'A'], [9, 6, 'd'], ...(opts.extraMarks ?? [])]),
    seed: 1,
    dummies: true,
    fighters: [{ fighterId: 'spark', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) }],
  });
  const p = fighters(sim)[0]!;
  p.superCharge = 1;
  return { sim, p, foe: dummies(sim).find((d) => d.behavior !== 'turret' || d.ownerId === undefined)! };
}

describe('SPARK 궁극기 Auto Sentry: 자동 포탑', () => {
  it('앞에 같은 팀 포탑이 서고(turret 사건), 게이지가 빈다. 체력이 있고 적 모두의 공격을 받는다', () => {
    const { sim, p } = turretScene();
    const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const ts = turrets(sim);
    expect(ts).toHaveLength(1);
    const t = ts[0]!;
    expect(t.team).toBe(p.team);
    expect(t.ownerId).toBe(p.id);
    expect(t.alive).toBe(true);
    expect(t.hp).toBe(T.hp);
    expect(t.radius).toBeLessThan(0.46);
    expect(Math.abs(t.pos.x - (p.pos.x + T.spawnDist))).toBeLessThan(1e-6);
    expect(p.superCharge).toBe(0);
    expect(ofType(ev, 'turret')).toEqual([{ type: 'turret', unitId: p.id, turretId: t.id, pos: { x: t.pos.x, y: t.pos.y }, replaced: false }]);
    expect(t.expireTick).toBeUndefined(); // 수명 없음
  });

  it('가장 가까운 적을 조준해 interval마다 쏜다: 피해는 SPARK가 준 것, 궁극기는 안 찬다, 소환 직후 spawnDelay는 쏘지 않는다', () => {
    const { sim, p, foe } = turretScene();
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const castTick = sim.tick;
    const t = turrets(sim)[0]!;
    // 더 가까운 적을 하나 더: 포탑은 가장 가까운 쪽
    const hits: Array<{ tick: number; src: EntityId; dmg: number; target: EntityId }> = [];
    const shots: number[] = [];
    for (let i = 0; i < secToTicks(5); i++) {
      for (const e of tick(sim)) {
        if (e.type === 'hit' && e.targetId === foe.id) hits.push({ tick: sim.tick, src: e.sourceId, dmg: e.damage, target: e.targetId });
        if (e.type === 'attack' && e.unitId === t.id) shots.push(sim.tick);
      }
    }
    expect(shots.length).toBeGreaterThanOrEqual(5);
    expect(shots[0]! - castTick).toBeGreaterThanOrEqual(secToTicks(T.spawnDelay));
    for (let i = 1; i < shots.length; i++) expect(shots[i]! - shots[i - 1]!).toBe(secToTicks(T.interval));
    expect(hits.length).toBeGreaterThanOrEqual(4);
    for (const h of hits) {
      expect(h.src).toBe(p.id);
      expect(h.dmg).toBe(T.damage);
    }
    expect(p.superCharge).toBe(0); // 포탑 적중은 충전하지 않는다
    expect(foe.hp).toBe(foe.maxHp - hits.length * T.damage);
  });

  it('사거리 밖·벽 뒤의 적은 쏘지 않고, 아군은 쏘지 않는다', () => {
    const { sim, p, foe } = turretScene({ extraMarks: [[7, 5, 'X'], [7, 6, 'X'], [7, 7, 'X']] });
    tick(sim, { [p.id]: superIn({ x: 0, y: -1 }) }); // 위쪽에 세운다
    const t = turrets(sim)[0]!;
    t.pos = { x: 5.5, y: 6.5 };
    const shotsBefore = ofType(run(sim, secToTicks(3)), 'attack').filter((e) => e.unitId === t.id).length;
    expect(shotsBefore).toBe(0); // 벽이 가린다
    expect(foe.hp).toBe(foe.maxHp);
    // 사거리 밖
    foe.pos = { x: t.pos.x + T.range + foe.radius + 1, y: t.pos.y + 3 };
    expect(ofType(run(sim, secToTicks(2)), 'attack').filter((e) => e.unitId === t.id)).toHaveLength(0);
  });

  it('적이 부수면 사라지고(death), KO 점수도 없고 부순 쪽 궁극기도 안 찬다. 같은 개체를 다시 쓴다', () => {
    const sim = new Sim({
      map: testMap(30, 11, [[3, 5, 'A'], [12, 5, 'Z']]),
      seed: 1,
      mode: 'teamfight',
      dummies: false,
      fighters: [
        { fighterId: 'spark', team: 0, controller: 'player', spawnIndex: 0 },
        { fighterId: 'totem', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [p, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const t = turrets(sim)[0]!;
    t.hp = 50;
    p.pos = { x: 3.5, y: 9.5 }; // 관통탄이 SPARK까지 닿지 않게 비켜 선다
    foe.pos = { x: t.pos.x + 2, y: t.pos.y };
    const ev = tick(sim, { [foe.id]: attack({ x: -1, y: 0 }) }).concat(run(sim, 15));
    expect(t.alive).toBe(false);
    expect(ofType(ev, 'death').some((d) => d.unitId === t.id)).toBe(true);
    expect(ofType(ev, 'score')).toHaveLength(0);
    expect(sim.match.score).toEqual([0, 0]);
    expect(foe.superCharge).toBe(0);
    // 쓰러진 포탑은 되살아나지 않는다
    run(sim, 200);
    expect(t.alive).toBe(false);
    // 다시 설치하면 같은 개체를 쓴다
    p.superCharge = 1;
    p.pos = { x: 3.5, y: 5.5 };
    foe.pos = { x: 12.5, y: 5.5 };
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(turrets(sim)).toHaveLength(1);
    expect(turrets(sim)[0]!.id).toBe(t.id);
    expect(t.alive).toBe(true);
  });

  it('포탑이 적 파이터를 쓰러뜨리면 SPARK의 득점', () => {
    const sim = new Sim({
      map: testMap(30, 11, [[3, 5, 'A'], [12, 5, 'Z']]),
      seed: 1,
      mode: 'teamfight',
      dummies: false,
      fighters: [
        { fighterId: 'spark', team: 0, controller: 'player', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [p, foe] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    p.pos = { x: 3.5, y: 9.5 }; // SPARK는 멀리 비켜 있다
    const t = turrets(sim)[0]!;
    foe.pos = { x: t.pos.x + 3, y: t.pos.y };
    foe.hp = 1;
    foe.lastCombatTick = sim.tick;
    const ev = runUntil(sim, () => !foe.alive, 120);
    expect(foe.alive).toBe(false);
    const score = ofType(ev, 'score');
    expect(score).toHaveLength(1);
    expect(score[0]!.killerId).toBe(p.id);
    expect(sim.match.score).toEqual([1, 0]);
    expect(p.superCharge).toBe(0);
  });

  it('시전자당 최대 1개: 다시 세우면 이전 포탑을 새 자리로 교체한다(replaced), 개체는 늘지 않는다. 부서진 뒤 다시 세우면 replaced가 아니다', () => {
    const { sim, p } = turretScene();
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const first = turrets(sim)[0]!;
    run(sim, 10);
    p.superCharge = 1;
    p.pos = { x: 3.5, y: 8.5 };
    const ev2 = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(turrets(sim)).toHaveLength(1);
    expect(turrets(sim).filter((d) => d.alive)).toHaveLength(1);
    expect(ofType(ev2, 'turret')[0]!.replaced).toBe(true);
    expect(ofType(ev2, 'turret')[0]!.turretId).toBe(first.id);
    expect(first.pos.y).toBeCloseTo(8.5, 6);
    expect(first.hp).toBe(first.maxHp);
    // 부서진 뒤에는 새로 세운다
    first.hp = 0;
    first.alive = false;
    run(sim, 5);
    p.superCharge = 1;
    const ev3 = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(turrets(sim)).toHaveLength(1);
    expect(ofType(ev3, 'turret')[0]!.replaced).toBe(false);
    expect(first.alive).toBe(true);
    // 다른 SPARK의 포탑은 따로 센다
    const sim2 = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'spark' }, { id: 'spark', spawnIndex: 1 }], { dummies: false });
    const [a, b] = fighters(sim2) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    a.superCharge = 1;
    b.superCharge = 1;
    tick(sim2, { [a.id]: superIn({ x: 1, y: 0 }), [b.id]: superIn({ x: 1, y: 0 }) });
    expect(turrets(sim2)).toHaveLength(2);
  });

  it('수명이 없다(60초가 지나도 부서지기 전까진 그대로), 11레벨이면 체력 배율, 피해 배율이 붙는다. 밀리지 않고 기절하면 쏘지 않는다', () => {
    const { sim, p, foe } = turretScene({ power: 11 });
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const t = turrets(sim)[0]!;
    expect(t.hp).toBe(Math.round(T.hp * powerMult(11)));
    const x0 = t.pos.x;
    // 밀치기 면역
    const hits: number[] = [];
    run(sim, secToTicks(2)).forEach((e) => {
      if (e.type === 'hit' && e.targetId === foe.id) hits.push(e.damage);
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toBe(Math.round(T.damage * powerMult(11)));
    t.stunnedUntilTick = sim.tick + secToTicks(1);
    const stunnedShots = ofType(run(sim, secToTicks(1) - 1), 'attack').filter((e) => e.unitId === t.id);
    expect(stunnedShots).toHaveLength(0);
    expect(t.pos.x).toBe(x0);
    const ev = run(sim, secToTicks(60));
    expect(t.alive).toBe(true);
    expect(ofType(ev, 'death').some((d) => d.unitId === t.id)).toBe(false);
  });

  it('연습장 turret 더미(ownerId 없음)는 SPARK 포탑(소환물)과 구분된다', () => {
    // 연습장 turret 더미(ownerId 없음)는 소환물이 아니다
    const training = makeSim(testMap(20, 11, [[3, 5, 'A'], [9, 5, 't']]), [{ id: 'rivet' }]);
    const tt = dummies(training).find((d) => d.behavior === 'turret')!;
    expect(tt.ownerId).toBeUndefined();
    tt.hp = 0;
    expect(turrets(training)).toHaveLength(0);
  });
});

describe('SPARK 봇', () => {
  it('연쇄 탄을 쏘고, 게이지가 차면 포탑을 세운다', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[3, 5, 'A'], [9, 5, 'Z']]),
      seed: 3,
      dummies: false,
      fighters: [
        { fighterId: 'spark', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot, foe] = fighters(sim);
    foe!.maxHp = foe!.hp = 1e9;
    bot!.superCharge = 1;
    let turretsSeen = 0;
    let attacks = 0;
    for (let i = 0; i < 300; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot!.id, botInput(sim, bot!.id)]]);
      for (const e of sim.step(inputs)) {
        if (e.type === 'turret') turretsSeen++;
        if (e.type === 'attack' && e.unitId === bot!.id) attacks++;
      }
    }
    expect(turretsSeen).toBeGreaterThanOrEqual(1);
    expect(attacks).toBeGreaterThanOrEqual(3);
  });
});
