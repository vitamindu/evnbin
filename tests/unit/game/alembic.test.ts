import { describe, expect, it } from 'vitest';
import { getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { LOB_FLIGHT_TICKS, ZONE_HIT_TICKS, secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { EntityId, FighterInput } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const ALEMBIC = getFighter('alembic');
const A = ALEMBIC.attack;
const S = ALEMBIC.super;
const AP = A.puddle!;
const SP = S.puddle!;
const FUSE = getFighter('fuse');
const LAND = LOB_FLIGHT_TICKS + secToTicks(A.fuse ?? 0);

describe('ALEMBIC 스탯·분류', () => {
  it('딜러·투척형, 11레벨 체력 5000~7000, 이동 2.2~2.5, 탱커·이동기 아님', () => {
    expect(ALEMBIC.group).toBe('dealer');
    expect(ALEMBIC.role).toBe('thrower');
    expect(ALEMBIC.hp * powerMult(11)).toBeGreaterThanOrEqual(5000);
    expect(ALEMBIC.hp * powerMult(11)).toBeLessThanOrEqual(7000);
    expect(ALEMBIC.moveSpeed).toBeGreaterThanOrEqual(2.2);
    expect(ALEMBIC.moveSpeed).toBeLessThanOrEqual(2.5);
    expect(isTankByHp('alembic')).toBe(false);
    expect(hasMobilitySkill(ALEMBIC)).toBe(false);
    expect(A.kind).toBe('lob');
    expect(S.kind).toBe('lob');
  });

  it('FUSE와 겹치지 않게: 폭발 피해는 작고 웅덩이가 핵심(수치 규칙)', () => {
    expect(A.damage).toBeLessThan(FUSE.attack.damage / 2);
    expect(S.damage).toBeLessThan(FUSE.super.damage);
    expect(A.puddle!.dps * A.puddle!.duration).toBeGreaterThan(A.damage * 2);
    expect(AP.duration).toBe(4);
    expect(SP.duration).toBe(6);
    expect(S.aoeRadius).toBe(1.8);
    expect(SP.radius).toBeGreaterThanOrEqual(S.aoeRadius!);
  });
});

/** ALEMBIC이 벽(x=5) 너머 (7.5, 5.5)의 더미를 겨눠 던진다. 같은 팀 아군 하나가 근처에 있다 */
function throwOver(opts: { sup?: boolean; power?: number } = {}) {
  const marks: Array<[number, number, string]> = [[3, 5, 'A'], [3, 6, 'A'], [8, 5, 'd']];
  for (let y = 1; y <= 9; y++) marks.push([5, y, 'X']);
  const sim = new Sim({
    map: testMap(20, 11, marks),
    seed: 1,
    dummies: true,
    fighters: [
      { fighterId: 'alembic', team: 0, controller: 'player', spawnIndex: 0, ...(opts.power ? { power: opts.power } : {}) },
      { fighterId: 'rivet', team: 0, controller: 'player', spawnIndex: 1 },
    ],
  });
  const [p, ally] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
  const d = dummies(sim)[0]!;
  const range = opts.sup ? S.range : A.range;
  if (opts.sup) p.superCharge = 1;
  // 던지는 거리 = 더미까지(5타일)
  const ratio = (d.pos.x - p.pos.x) / range;
  const input = opts.sup ? superIn({ x: ratio, y: 0 }) : attack({ x: ratio, y: 0 });
  const ev = tick(sim, { [p.id]: input });
  return { sim, p, ally, d, ev };
}

describe('ALEMBIC 기본 공격 Ember Flask: 벽 너머 불길 웅덩이', () => {
  it('병은 lob(벽을 넘음)이고 웅덩이 정보를 갖는다. 떨어지고 fuse 뒤 터진다', () => {
    const { sim } = throwOver();
    expect(sim.lobs).toHaveLength(1);
    const l = sim.lobs[0]!;
    expect(l.puddle).toEqual(AP);
    expect(l.aoeRadius).toBe(A.aoeRadius);
    expect(l.damage).toBe(A.damage);
    expect(l.endTick - l.startTick).toBe(LAND);
    expect(sim.zones).toHaveLength(0);
  });

  it('터지면 작은 폭발 피해 + 터진 자리에 불길 웅덩이(반지름·4초·초당 피해, fire)가 생긴다', () => {
    const { sim, d, p } = throwOver();
    const ev = run(sim, LAND);
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === d.id);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBe(A.damage);
    expect(sim.zones).toHaveLength(1);
    const z = sim.zones[0]!;
    expect(z).toMatchObject({ ownerId: p.id, team: p.team, radius: AP.radius, slow: 0, dps: AP.dps, fire: true, isSuper: false });
    expect(Math.abs(z.pos.x - d.pos.x)).toBeLessThan(0.01); // 조준한 자리(더미 위)
    expect(z.untilTick - sim.tick).toBe(secToTicks(AP.duration));
  });

  it('웅덩이는 0.5초 간격으로 안의 적에게 피해를 준다(총량 ≈ 초당 피해 × 지속 시간), 끝나면 사라진다', () => {
    const { sim, d, p } = throwOver();
    run(sim, LAND);
    const explosionHp = d.hp;
    const ticks: number[] = [];
    let total = 0;
    for (let i = 0; i < secToTicks(AP.duration) + 20; i++) {
      for (const e of ofType(tick(sim), 'hit')) {
        if (e.targetId !== d.id) continue;
        expect(e.sourceId).toBe(p.id);
        ticks.push(sim.tick);
        total += e.damage;
      }
    }
    expect(d.hp).toBe(explosionHp - total);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]! - ticks[i - 1]!).toBe(ZONE_HIT_TICKS); // 0.5초 간격
    expect(ticks.length).toBeGreaterThanOrEqual(AP.duration * 2 - 1);
    expect(ticks.length).toBeLessThanOrEqual(AP.duration * 2);
    expect(total).toBeGreaterThanOrEqual(AP.dps * (AP.duration - 0.5) - 1);
    expect(total).toBeLessThanOrEqual(AP.dps * AP.duration + 1);
    expect(sim.zones).toHaveLength(0);
  });

  it('아군은 웅덩이에 서 있어도 다치지 않는다', () => {
    const { sim, ally, d } = throwOver();
    run(sim, LAND);
    const z = sim.zones[0]!;
    for (let i = 0; i < secToTicks(AP.duration) + 5; i++) {
      ally.pos = { ...z.pos };
      tick(sim);
    }
    expect(ally.hp).toBe(ally.maxHp);
    expect(d.hp).toBeLessThan(d.maxHp);
  });

  it('웅덩이 피해에도 궁극기가 찬다(맞은 틱마다)', () => {
    const { sim, p } = throwOver();
    run(sim, LAND);
    const first = p.superCharge;
    expect(first).toBeCloseTo(A.superChargePerHit, 9);
    run(sim, secToTicks(1));
    expect(p.superCharge).toBeGreaterThan(first);
  });
});

describe('ALEMBIC 궁극기 Grand Alembic: 큰 플라스크', () => {
  it('큰 폭발(반경 1.8)과 6초짜리 큰 웅덩이', () => {
    const { sim, d, p } = throwOver({ sup: true });
    expect(p.superCharge).toBe(0);
    const l = sim.lobs[0]!;
    expect(l.aoeRadius).toBe(S.aoeRadius);
    expect(l.isSuper).toBe(true);
    const ev = run(sim, LOB_FLIGHT_TICKS + secToTicks(S.fuse!));
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === d.id);
    expect(hits[0]!.damage).toBe(S.damage);
    expect(hits[0]!.isSuper).toBe(true);
    const z = sim.zones[0]!;
    expect(z).toMatchObject({ radius: SP.radius, dps: SP.dps, fire: true, isSuper: true });
    expect(z.untilTick - sim.tick).toBe(secToTicks(SP.duration));
  });

  it('반경 1.8: 폭발 가장자리의 적도 맞고, 밖의 적은 안 맞는다', () => {
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A'], [8, 5, 'd'], [9, 4, 'd'], [8, 8, 'd']]), [{ id: 'alembic' }]);
    const p = fighters(sim)[0]!;
    p.superCharge = 1;
    const target = { x: 8.5, y: 5.5 };
    tick(sim, { [p.id]: superIn({ x: (target.x - p.pos.x) / S.range, y: 0 }) });
    run(sim, LOB_FLIGHT_TICKS + secToTicks(S.fuse!));
    const at = (x: number, y: number) => dummies(sim).find((d) => d.spawn.x === x + 0.5 && d.spawn.y === y + 0.5)!;
    expect(at(8, 5).hp).toBeLessThan(at(8, 5).maxHp);
    expect(at(9, 4).hp).toBeLessThan(at(9, 4).maxHp); // 1.41 떨어짐: 반경 안
    expect(at(8, 8).hp).toBe(at(8, 8).maxHp); // 3 떨어짐: 밖
  });

  it('11레벨이면 폭발·웅덩이 피해에 레벨 배율', () => {
    const { sim, d } = throwOver({ sup: true, power: 11 });
    const ev = run(sim, LOB_FLIGHT_TICKS + secToTicks(S.fuse!) + ZONE_HIT_TICKS * 2);
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === d.id);
    expect(hits[0]!.damage).toBe(Math.round(S.damage * powerMult(11)));
    expect(hits.length).toBeGreaterThan(1);
    expect(hits[hits.length - 1]!.damage).toBeLessThanOrEqual(Math.round(SP.dps * 0.5 * powerMult(11)));
  });
});

describe('ALEMBIC 봇', () => {
  it('벽 너머 적에게도 던지고, 게이지가 차면 큰 플라스크를 쓴다', () => {
    const marks: Array<[number, number, string]> = [[2, 5, 'A'], [9, 5, 'Z']];
    for (let y = 1; y <= 9; y++) marks.push([5, y, 'X']);
    const sim = new Sim({
      map: testMap(20, 11, marks),
      seed: 3,
      dummies: false,
      fighters: [
        { fighterId: 'alembic', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot] = fighters(sim);
    bot!.superCharge = 1;
    let supers = 0;
    let basics = 0;
    for (let i = 0; i < 300; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot!.id, botInput(sim, bot!.id)]]);
      for (const e of sim.step(inputs)) if (e.type === 'attack' && e.unitId === bot!.id) e.isSuper ? supers++ : basics++;
    }
    expect(supers).toBeGreaterThanOrEqual(1);
    expect(basics).toBeGreaterThanOrEqual(1);
    const foe = fighters(sim)[1]!;
    expect(foe.hp).toBeLessThan(foe.maxHp); // 벽 너머로 던진 병이 실제로 맞았다
  });
});
