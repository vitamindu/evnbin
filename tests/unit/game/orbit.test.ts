import { describe, expect, it } from 'vitest';
import { getFighter, hasMobilitySkill } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { LOB_MIN_DIST, secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { EntityId, FighterInput } from '../../../src/game/types';
import { Tile } from '../../../src/game/world';
import { attack, dummies, fighters, makeSim, ofType, run, superIn, testMap, tick, ticksFor } from './helpers';

const ORBIT = getFighter('orbit');
const A = ORBIT.attack;
const S = ORBIT.super;
const B = S.barrage!;
const DELAY = secToTicks(B.delay);
const GAP = secToTicks(B.interval);

describe('ORBIT 스탯·분류', () => {
  it('딜러·저격형, 11레벨 체력 5000~7000, 이동 2.2~2.5, 탱커·이동기 아님, 사거리 8.5, 탄 3개·긴 재장전', () => {
    expect(ORBIT.group).toBe('dealer');
    expect(ORBIT.role).toBe('sniper');
    expect(ORBIT.hp * powerMult(11)).toBeGreaterThanOrEqual(5000);
    expect(ORBIT.hp * powerMult(11)).toBeLessThanOrEqual(7000);
    expect(ORBIT.moveSpeed).toBeGreaterThanOrEqual(2.2);
    expect(ORBIT.moveSpeed).toBeLessThanOrEqual(2.5);
    expect(isTankByHp('orbit')).toBe(false);
    expect(hasMobilitySkill(ORBIT)).toBe(false);
    expect(A.range).toBe(8.5);
    expect(A.ammo).toBeGreaterThanOrEqual(2);
    expect(A.ammo).toBeLessThanOrEqual(3);
    expect(A.reload).toBeGreaterThanOrEqual(2.5);
    expect(S.kind).toBe('barrage');
    expect(B.shots).toBe(6);
    expect(B.radius).toBe(1);
    expect(B.interval).toBeCloseTo(0.25, 9);
    expect(B.delay).toBeCloseTo(0.8, 9);
  });
});

describe('ORBIT 기본 공격 Rail Rocket: 긴 직선 한 발', () => {
  it('한 발, 관통 없음, 사거리 8.5 끝에서 맞고 첫 대상에서 멈춘다', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A'], [10, 5, 'd'], [11, 5, 'd']]), [{ id: 'orbit' }]);
    const p = fighters(sim)[0]!;
    const [first, second] = dummies(sim);
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(sim.projectiles).toHaveLength(1);
    const shot = sim.projectiles[0]!;
    expect(shot.pierce).toBe(false);
    expect(shot.remaining).toBeCloseTo(A.range - A.projectileSpeed / 30, 6); // 쏜 틱에 한 걸음 나아갔다
    expect(Math.hypot(shot.vel.x, shot.vel.y)).toBeCloseTo(A.projectileSpeed, 9);
    const ev = run(sim, ticksFor(A.range, A.projectileSpeed));
    const hits = ofType(ev, 'hit');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.targetId).toBe(first!.id);
    expect(first!.hp).toBe(first!.maxHp - A.damage);
    expect(second!.hp).toBe(second!.maxHp);
    expect(p.superCharge).toBeCloseTo(A.superChargePerHit, 9);
  });

  it('사거리를 넘는 적에게는 닿지 않는다', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A'], [12, 5, 'd']]), [{ id: 'orbit' }]); // 10타일
    const p = fighters(sim)[0]!;
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    run(sim, ticksFor(A.range + 1, A.projectileSpeed));
    expect(dummies(sim)[0]!.hp).toBe(dummies(sim)[0]!.maxHp);
  });

  it('탄을 다 쓰면 못 쏘고, 한 칸 재장전은 reload초', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'orbit' }], { dummies: false });
    const p = fighters(sim)[0]!;
    for (let i = 0; i < A.ammo; i++) tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(p.ammo).toBeLessThan(1);
    expect(ofType(tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }), 'noAmmo')).toHaveLength(1);
    run(sim, secToTicks(A.reload) + 2);
    expect(p.ammo).toBeGreaterThanOrEqual(1);
  });
});

/** ORBIT 하나가 (2.5, 5.5)에서 오른쪽으로 7타일 조준해 쏜다 */
function barrage(extraMarks: Array<[number, number, string]> = [], seed = 1) {
  const sim = new Sim({
    map: testMap(24, 11, [[2, 5, 'A'], [2, 6, 'A'], ...extraMarks]),
    seed,
    dummies: true,
    fighters: [
      { fighterId: 'orbit', team: 0, controller: 'player', spawnIndex: 0 },
      { fighterId: 'rivet', team: 0, controller: 'player', spawnIndex: 1 },
    ],
  });
  const [p, ally] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
  p.superCharge = 1;
  const start = sim.tick + 1;
  const ev = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
  return { sim, p, ally, ev, start };
}

describe('ORBIT 궁극기 Orbital Barrage: 상공 포격', () => {
  it('조준 지점(최대 거리 7)에 6발이 delay 뒤부터 interval 간격으로 예약되고 게이지를 비운다', () => {
    const { sim, p, ev, start } = barrage();
    expect(sim.lobs).toHaveLength(B.shots);
    const center = { x: p.pos.x + S.range, y: p.pos.y };
    expect(ofType(ev, 'barrage')).toEqual([{ type: 'barrage', unitId: p.id, center, shots: B.shots, delayTicks: DELAY }]);
    sim.lobs.forEach((l, i) => {
      expect(l.strike).toBe(true);
      expect(l.isSuper).toBe(true);
      expect(l.breaksWalls).toBe(false);
      expect(l.damage).toBe(S.damage);
      expect(l.aoeRadius).toBe(B.radius);
      expect(l.endTick).toBe(start + DELAY + i * GAP);
      expect(Math.hypot(l.to.x - center.x, l.to.y - center.y)).toBeLessThanOrEqual(B.scatter + 1e-9);
    });
    expect(sim.lobs[0]!.to).toEqual(center);
    expect(p.superCharge).toBe(0);
  });

  it('조준을 짧게 하면 최소 거리, 중간이면 비율만큼', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'orbit' }], { dummies: false });
    const p = fighters(sim)[0]!;
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 0.5, y: 0 }) });
    expect(sim.lobs[0]!.to.x).toBeCloseTo(p.pos.x + S.range * 0.5, 9);
    const sim2 = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'orbit' }], { dummies: false });
    const q = fighters(sim2)[0]!;
    q.superCharge = 1;
    tick(sim2, { [q.id]: superIn({ x: 0.01, y: 0 }) });
    expect(sim2.lobs[0]!.to.x).toBeCloseTo(q.pos.x + LOB_MIN_DIST, 9);
  });

  it('지연 전에는 터지지 않고, 지연 뒤 interval마다 한 발씩 모두 6번 터진다', () => {
    const { sim } = barrage(); // 쏜 틱 = 1
    const explodeTicks: number[] = [];
    for (let i = 0; i < DELAY + B.shots * GAP + 10; i++) {
      for (const e of tick(sim)) if (e.type === 'explode') explodeTicks.push(sim.tick);
    }
    expect(explodeTicks).toHaveLength(B.shots);
    expect(explodeTicks[0]).toBe(1 + DELAY); // 쏜 틱(1) + 지연
    for (let i = 1; i < explodeTicks.length; i++) expect(explodeTicks[i]! - explodeTicks[i - 1]!).toBe(GAP);
    expect(sim.lobs).toHaveLength(0);
  });

  it('중심의 적은 첫 발(지연 뒤)에 맞고, 아군은 다치지 않으며, 벽은 부서지지 않는다', () => {
    const { sim, p, ally } = barrage([[9, 5, 'd'], [9, 4, '#']]);
    const d = dummies(sim)[0]!;
    ally.pos = { x: 9.5, y: 5.5 };
    const before = d.hp;
    run(sim, DELAY - 2);
    expect(d.hp).toBe(before);
    const ev = run(sim, B.shots * GAP + 6);
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === d.id);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    for (const h of hits) {
      expect(h.sourceId).toBe(p.id);
      expect(h.damage).toBe(S.damage);
      expect(h.isSuper).toBe(true);
    }
    expect(d.hp).toBe(d.maxHp - hits.length * S.damage);
    expect(ally.hp).toBe(ally.maxHp);
    expect(sim.grid.get(9, 4)).toBe(Tile.Wall);
    expect(p.superCharge).toBeGreaterThan(0); // 맞힌 만큼 충전
  });

  it('같은 시드는 같은 낙하 지점, 다른 시드는 다르다. 11레벨이면 피해에 배율', () => {
    const a = barrage([], 5).sim.lobs.map((l) => l.to);
    const b = barrage([], 5).sim.lobs.map((l) => l.to);
    const c = barrage([], 6).sim.lobs.map((l) => l.to);
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);

    const sim = new Sim({
      map: testMap(24, 11, [[2, 5, 'A'], [9, 5, 'd']]),
      seed: 1,
      dummies: true,
      fighters: [{ fighterId: 'orbit', team: 0, controller: 'player', spawnIndex: 0, power: 11 }],
    });
    const p = fighters(sim)[0]!;
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const ev = run(sim, DELAY + 3);
    expect(ofType(ev, 'hit')[0]!.damage).toBe(Math.round(S.damage * powerMult(11)));
  });
});

describe('ORBIT 봇', () => {
  it('멀리서 기본 공격을 하고, 게이지가 차면 포격을 쓴다', () => {
    const sim = new Sim({
      map: testMap(24, 11, [[2, 5, 'A'], [10, 5, 'Z']]),
      seed: 3,
      dummies: false,
      fighters: [
        { fighterId: 'orbit', team: 0, controller: 'bot', spawnIndex: 0 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const [bot] = fighters(sim);
    bot!.superCharge = 1;
    let barrages = 0;
    let attacks = 0;
    for (let i = 0; i < 240; i++) {
      const inputs = new Map<EntityId, FighterInput>([[bot!.id, botInput(sim, bot!.id)]]);
      for (const e of sim.step(inputs)) {
        if (e.type === 'barrage') barrages++;
        if (e.type === 'attack' && e.unitId === bot!.id && !e.isSuper) attacks++;
      }
    }
    expect(barrages).toBeGreaterThanOrEqual(1);
    expect(attacks).toBeGreaterThanOrEqual(1);
  });
});
