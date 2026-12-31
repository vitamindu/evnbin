import { describe, expect, it } from 'vitest';
import { FIGHTERS, getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { EntityId, FighterInput } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick, ticksFor } from './helpers';

const TUNER = getFighter('tuner');
const A = TUNER.attack;
const S = TUNER.super;
const W = S.wave!;

describe('TUNER 스탯·분류', () => {
  it('서포터·지원형, 11레벨 체력 6000~8000, 이동 보통, 탱커도 이동기도 아니다. 서포터는 TUNER·DUNE·VOLTA·BELLOWS·DOZE·HIVE·RALLY', () => {
    expect(TUNER.group).toBe('support');
    expect(TUNER.hp * powerMult(11)).toBeGreaterThanOrEqual(6000);
    expect(TUNER.hp * powerMult(11)).toBeLessThanOrEqual(8000);
    expect(TUNER.moveSpeed).toBeGreaterThanOrEqual(2.2);
    expect(TUNER.moveSpeed).toBeLessThanOrEqual(2.6);
    expect(isTankByHp('tuner')).toBe(false);
    expect(hasMobilitySkill(TUNER)).toBe(false);
    expect(A.kind).toBe('melee');
    expect(S.kind).toBe('wave');
    expect(FIGHTERS.filter((f) => f.group === 'support').map((f) => f.id)).toEqual(['tuner', 'dune', 'volta', 'bellows', 'doze', 'hive', 'rally']);
  });
});

describe('TUNER 기본 공격 Echo Wave: 넓은 음파 부채꼴', () => {
  it('부채꼴 120도, 사거리 3.4(피해·사거리는 그대로)', () => {
    expect(A.spreadDeg).toBe(120);
    expect(A.range).toBe(3.4);
    expect(A.damage * powerMult(11)).toBe(1950); // 패치 2.5.0: 2050 → 1950
  });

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
    diag.pos = { x: p.pos.x + 2.3 * Math.cos(0.96), y: p.pos.y - 2.3 * Math.sin(0.96) }; // 각도 55도, 거리 2.3: 120도 부채꼴(±60도) 안쪽 끝
    side.pos = { x: p.pos.x + 2.3 * Math.cos(1.4), y: p.pos.y - 2.3 * Math.sin(1.4) }; // 각도 80도: 부채꼴 밖(몸 반지름을 더해도 밖)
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

/** 치유파 한 틱 이동 거리(타일) */
const STEP = (S.projectileSpeed / 30);

/**
 * TUNER(8.5, 6.5)가 동쪽을 보고 쏘는 판. 아군: 앞 2(near), 앞 4.5(mid), 앞 7.6(out, 사거리 밖), 뒤(back), 위 90도(side),
 * 벽 너머 앞 4(wall, 가운데 벽 X). 적 더미는 앞쪽에 둔다. 모두 방금 싸운 것으로 해서 자연 회복이 끼어들지 않게 한다.
 */
function waveScene(opts: { power?: number } = {}) {
  const sim = new Sim({
    map: testMap(30, 15, [[3, 7, 'A'], [6, 7, 'd'], [11, 5, 'X'], [11, 6, 'X'], [11, 7, 'X'], [11, 8, 'X'], [11, 9, 'X']]),
    seed: 1,
    dummies: true,
    fighters: [
      { fighterId: 'tuner', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) },
      { fighterId: 'rivet', team: 0, controller: 'player', spawnIndex: 1 },
      { fighterId: 'volley', team: 0, controller: 'player', spawnIndex: 2 },
      { fighterId: 'fuse', team: 0, controller: 'player', spawnIndex: 3 },
      { fighterId: 'shard', team: 0, controller: 'player', spawnIndex: 4 },
      { fighterId: 'boulder', team: 0, controller: 'player', spawnIndex: 5 },
      { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
    ],
  });
  const [p, near, mid, out, back, side, foe] = fighters(sim) as ReturnType<typeof fighters>;
  p!.pos = { x: 8.5, y: 7.5 };
  near!.pos = { x: 10.5, y: 7.5 };
  mid!.pos = { x: 13.0, y: 7.5 };
  out!.pos = { x: 8.5 + W_RANGE + 0.6, y: 7.5 };
  back!.pos = { x: 6.5, y: 7.5 };
  side!.pos = { x: 8.5, y: 10.5 };
  foe!.pos = { x: 12.5, y: 8.0 };
  const dummy = dummies(sim)[0]!;
  dummy.pos = { x: 12.0, y: 7.0 };
  p!.superCharge = 1;
  for (const f of fighters(sim)) f.lastCombatTick = 1e9;
  dummy.lastCombatTick = 1e9;
  return { sim, p: p!, near: near!, mid: mid!, out: out!, back: back!, side: side!, foe: foe!, dummy };
}
const W_RANGE = S.range;

describe('TUNER 궁극기 Grand Resonance: 부채꼴 치유 투사체', () => {
  it('수치: 부채꼴 120도(기본 공격과 같은 각도), 사거리 7(기본 3.4보다 훨씬 김), 속도 10, 최대 체력 30%, 피해·밀침 없음', () => {
    expect(S.kind).toBe('wave');
    expect(S.spreadDeg).toBe(A.spreadDeg);
    expect(S.range).toBe(7);
    expect(S.range).toBeGreaterThan(A.range * 1.8);
    expect(S.projectileSpeed).toBe(10);
    expect(W.healRatio).toBe(0.3);
    expect(S.damage).toBe(0);
    expect(S.knockback).toBe(0);
    expect(S.breaksWalls).toBe(false);
    expect((S as { pulse?: unknown }).pulse).toBeUndefined();
  });

  it('시전 순간 resonance 사건과 부채꼴 투사체(fan)가 생기고, 자신을 그 틱에 치유한다(heal sourceId = 시전자)', () => {
    const { sim, p } = waveScene();
    p.hp = 100;
    const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(p.superCharge).toBe(0);
    const res = ofType(ev, 'resonance');
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ unitId: p.id, pos: { x: 8.5, y: 7.5 }, dir: 0, spreadDeg: 120, range: 7, speed: 10 });
    const shot = sim.projectiles.find((q) => q.fan)!;
    expect(shot.id).toBe(res[0]!.projectileId);
    expect(shot.fan).toMatchObject({ origin: { x: 8.5, y: 7.5 }, dir: 0, spreadDeg: 120, range: 7, healRatio: 0.3 });
    expect(shot.damage).toBe(0);
    expect(shot.pierce).toBe(true);
    const selfHeal = ofType(ev, 'heal').find((h) => h.targetId === p.id)!;
    expect(selfHeal.sourceId).toBe(p.id);
    expect(p.hp).toBe(100 + Math.round(p.maxHp * W.healRatio));
    // 다음 틱에 파면이 한 걸음 나아간다
    const x0 = shot.pos.x;
    tick(sim);
    expect(shot.pos.x).toBeCloseTo(x0 + STEP, 9);
  });

  it('지나가는 아군을 시간이 지나며 한 번씩만 치유한다(가까운 쪽이 먼저, 사거리 밖·뒤쪽·부채꼴 밖은 안 맞음). 벽을 지나 벽 너머 아군도 치유한다', () => {
    const { sim, p, near, mid, out, back, side } = waveScene();
    for (const f of [p, near, mid, out, back, side]) f.hp = 50;
    const heals: Array<{ id: number; tick: number }> = [];
    const total = ticksFor(S.range, S.projectileSpeed) + 4;
    let first = true;
    for (let i = 0; i < total; i++) {
      const ev = tick(sim, first ? { [p.id]: superIn({ x: 1, y: 0 }) } : {});
      first = false;
      for (const h of ofType(ev, 'heal')) {
        expect(h.sourceId).toBe(p.id);
        heals.push({ id: h.targetId, tick: i });
      }
    }
    const tickOf = (id: number) => heals.find((h) => h.id === id)?.tick;
    const gain = Math.round(near.maxHp * W.healRatio);
    expect(near.hp).toBe(50 + gain);
    expect(mid.hp).toBe(50 + Math.round(mid.maxHp * W.healRatio));
    expect(p.hp).toBe(50 + Math.round(p.maxHp * W.healRatio));
    expect(tickOf(p.id)).toBe(0);
    expect(tickOf(near.id)!).toBeGreaterThan(0);
    expect(tickOf(mid.id)!).toBeGreaterThan(tickOf(near.id)!);
    for (const f of [near, mid, p]) expect(heals.filter((h) => h.id === f.id), 'one heal each').toHaveLength(1);
    expect(out.hp).toBe(50); // 사거리 7 밖
    expect(back.hp).toBe(50); // 뒤쪽
    expect(side.hp).toBe(50); // 부채꼴(±60도) 밖
    // 끝나면 사라진다
    expect(sim.projectiles.some((q) => q.fan)).toBe(false);
  });

  it('벽을 무시한다: 가운데 벽 너머(앞 5.5)의 아군도 치유된다', () => {
    const { sim, p, mid } = waveScene();
    expect(mid.pos.x).toBeGreaterThan(11.5); // 벽(x=11) 뒤
    mid.hp = 10;
    runUntil(sim, () => false, 2, { [p.id]: superIn({ x: 1, y: 0 }) });
    run(sim, ticksFor(S.range, S.projectileSpeed));
    expect(mid.hp).toBe(10 + Math.round(mid.maxHp * W.healRatio));
  });

  it('적에게는 아무 효과 없다: 피해·밀침·치유 없음(적 파이터·더미)', () => {
    const { sim, p, foe, dummy } = waveScene();
    foe.hp = 100;
    const foeBefore = { ...foe.pos };
    const dBefore = { ...dummy.pos };
    const ev = run(sim, ticksFor(S.range, S.projectileSpeed) + 2, (i) => (i === 0 ? { [p.id]: superIn({ x: 1, y: 0 }) } : {}));
    expect(ofType(ev, 'hit')).toHaveLength(0);
    expect(ofType(ev, 'heal').filter((h) => h.targetId === foe.id)).toHaveLength(0);
    expect(foe.hp).toBe(100);
    expect(dummy.hp).toBe(dummy.maxHp);
    expect(foe.pos).toEqual(foeBefore);
    expect(dummy.pos.x).toBeCloseTo(dBefore.x, 9);
    expect(dummy.pos.y).toBeCloseTo(dBefore.y, 9);
  });

  it('체력이 가득 찬 아군은 사건이 없고, 거의 찬 아군은 부족한 만큼만(amount도 실제 양) 치유된다. 쓰러진 아군은 치유되지 않는다', () => {
    const { sim, p, near, mid } = waveScene();
    p.hp = p.maxHp;
    near.hp = near.maxHp - 20;
    mid.alive = false;
    mid.hp = 0;
    mid.respawnTick = 1e9;
    const ev = run(sim, ticksFor(S.range, S.projectileSpeed), (i) => (i === 0 ? { [p.id]: superIn({ x: 1, y: 0 }) } : {}));
    const heals = ofType(ev, 'heal');
    expect(heals).toHaveLength(1);
    expect(heals[0]!.targetId).toBe(near.id);
    expect(heals[0]!.amount).toBe(20);
    expect(near.hp).toBe(near.maxHp);
    expect(mid.hp).toBe(0);
  });

  it('체력 비율 치유라 레벨 배율은 곱하지 않는다(11레벨 TUNER도 대상 최대 체력의 30%)', () => {
    const { sim, p, near } = waveScene({ power: 11 });
    near.hp = 10;
    p.hp = 10;
    run(sim, ticksFor(S.range, S.projectileSpeed), (i) => (i === 0 ? { [p.id]: superIn({ x: 1, y: 0 }) } : {}));
    expect(near.hp).toBe(10 + Math.round(near.maxHp * W.healRatio));
    expect(p.hp).toBe(10 + Math.round(p.maxHp * W.healRatio));
    expect(p.maxHp).toBe(Math.round(TUNER.hp * powerMult(11)));
  });

  it('조준 방향을 따른다: 위쪽으로 쏘면 위쪽 아군만 치유된다(자동 조준은 적 쪽)', () => {
    const { sim, p, near, side } = waveScene();
    near.hp = 10;
    side.hp = 10;
    run(sim, ticksFor(S.range, S.projectileSpeed), (i) => (i === 0 ? { [p.id]: superIn({ x: 0, y: 1 }) } : {}));
    expect(side.hp).toBe(10 + Math.round(side.maxHp * W.healRatio));
    expect(near.hp).toBe(10);
  });

  it('치유로는 궁극기가 안 차고, 게이지가 1이어야 쓴다', () => {
    const { sim, p, near } = waveScene();
    near.hp = 10;
    p.superCharge = 0.99;
    const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(ofType(ev, 'resonance')).toHaveLength(0);
    run(sim, 20);
    expect(near.hp).toBe(10);
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(p.superCharge).toBe(0);
  });
});

describe('TUNER 봇', () => {
  it('다친 아군이 곁에 있으면 치유 공명파를 아군 쪽으로 쏘아 치유하고, 적을 보면 기본 공격을 쓴다', () => {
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
    let dirOk = true;
    for (let i = 0; i < 90; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot.id, botInput(sim, bot.id)]]);
      for (const e of sim.step(inputs)) {
        if (e.type === 'resonance') {
          pulses++;
          // 아군(오른쪽 아래쪽) 쪽으로 쏜다
          dirOk = dirOk && Math.abs(Math.atan2(ally.pos.y - e.pos.y, ally.pos.x - e.pos.x) - e.dir) < 0.6;
        }
        if (e.type === 'heal' && e.sourceId === bot.id && e.targetId === ally.id) heals++;
      }
    }
    expect(pulses).toBeGreaterThanOrEqual(1);
    expect(dirOk).toBe(true);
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
      for (const e of sim.step(new Map([[bot!.id, botInput(sim, bot!.id)]]))) if (e.type === 'resonance') pulses++;
      bot!.hp = bot!.maxHp;
    }
    expect(pulses).toBe(0);
  });
});
