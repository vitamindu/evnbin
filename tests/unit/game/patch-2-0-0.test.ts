import { describe, expect, it } from 'vitest';
import { FIGHTERS, getFighter } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { GAME_VERSION } from '../../../src/config';
import { PROJECTILE_RADIUS, SUPER_PROJECTILE_RADIUS, TANK_SUPER_RATIO, secToTicks } from '../../../src/game/rules';
import type { SimEvent } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, superIn, testMap, tick, ticksFor } from './helpers';

/** 패치 2.0.0. 수치는 11레벨 기준으로 말하고 data에는 ÷2가 들어 있다 */
describe('패치 2.0.0: 버전', () => {
  it('2.0.0', () => {
    expect(GAME_VERSION).toMatch(/^2\.\d+\.\d+$/);
  });
});

describe('1) VOLLEY·PRISM 탄 크기 -25%', () => {
  it('데이터: 평타 0.135, 궁극기 0.18 (기본 0.18 / 0.24의 0.75배)', () => {
    for (const id of ['volley', 'prism'] as const) {
      const f = getFighter(id);
      // VOLLEY는 -25%, PRISM 평타는 패치 2.0.2에서 -50%(원모양)로 더 줄였다
      expect(f.attack.projectileRadius).toBeCloseTo(PROJECTILE_RADIUS * (id === 'prism' ? 0.5 : 0.75), 9);
      expect(f.super.projectileRadius).toBeCloseTo(SUPER_PROJECTILE_RADIUS * 0.75, 9);
    }
  });

  it('투사체 반지름이 실제로 줄고 벽 판정도 같은 반지름이다(wallRadius 분기 없음)', () => {
    for (const id of ['volley', 'prism'] as const) {
      const sim = makeSim(testMap(20, 9, [[2, 4, 'A']]), [{ id }], { dummies: false });
      const p = fighters(sim)[0]!;
      tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
      const s = sim.projectiles[0]!;
      expect(s.radius).toBeCloseTo(id === 'prism' ? 0.09 : 0.135, 9);
      expect(s.wallRadius).toBeUndefined();
      const sim2 = makeSim(testMap(20, 9, [[2, 4, 'A']]), [{ id }], { dummies: false });
      const q = fighters(sim2)[0]!;
      q.superCharge = 1;
      tick(sim2, { [q.id]: superIn({ x: 1, y: 0 }) });
      expect(sim2.projectiles[0]!.radius).toBeCloseTo(0.18, 9);
      expect(sim2.projectiles[0]!.wallRadius).toBeUndefined();
    }
  });

  it('다른 파이터의 탄 크기는 그대로(RIVET)', () => {
    const sim = makeSim(testMap(20, 9, [[2, 4, 'A']]), [{ id: 'rivet' }], { dummies: false });
    const p = fighters(sim)[0]!;
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    expect(sim.projectiles[0]!.radius).toBe(PROJECTILE_RADIUS);
  });
});

describe('2) 저격수(role sniper) 연발 금지', () => {
  it('role이 sniper인 파이터는 모두 minShotInterval 0.3초(HINAKO, ORBIT)이고 다른 파이터는 없다', () => {
    const snipers = FIGHTERS.filter((f) => f.role === 'sniper').map((f) => f.id).sort();
    expect(snipers).toEqual(['hinako', 'orbit']);
    for (const f of FIGHTERS) {
      if (f.role === 'sniper') expect(f.attack.minShotInterval).toBe(0.3);
      else expect(f.attack.minShotInterval).toBeUndefined();
    }
    expect(secToTicks(0.3)).toBe(9);
  });

  for (const id of ['hinako', 'orbit'] as const) {
    it(`${id}: 연타해도 0.3초(9틱) 안에는 한 발, 간격 안의 입력은 탄·noAmmo 없음`, () => {
      const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id }], { dummies: false });
      const p = fighters(sim)[0]!;
      const ev: SimEvent[] = [];
      const at: number[] = [];
      for (let i = 0; i < 19; i++) {
        const e = tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
        ev.push(...e);
        if (ofType(e, 'attack').length) at.push(i);
      }
      expect(at).toEqual([0, 9, 18]);
      expect(ofType(ev, 'noAmmo')).toHaveLength(0);
      // 3발 쐈지만 막힌 입력은 탄을 쓰지 않았다: 탄 3칸에서 3발 + 재장전분
      expect(p.ammo).toBeGreaterThan(0);
    });

    it(`${id}: 막힌 입력은 탄을 소모하지 않는다`, () => {
      const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id }], { dummies: false });
      const p = fighters(sim)[0]!;
      tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
      const after = p.ammo;
      for (let i = 0; i < 8; i++) tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
      expect(p.ammo).toBeGreaterThanOrEqual(after); // 재장전만 늘 뿐 줄지 않는다
      expect(p.nextAttackTick).toBeGreaterThan(sim.tick);
    });
  }

  it('저격수가 아닌 파이터(VOLLEY)는 연타 제한이 없다', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'volley' }], { dummies: false });
    const p = fighters(sim)[0]!;
    let n = 0;
    for (let i = 0; i < 40; i++) n += ofType(tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }), 'attack').length;
    expect(n).toBeGreaterThanOrEqual(3); // 연사(6발)가 끝나는 대로 바로 다음 공격(탄창 3칸)
  });

  it('궁극기는 간격 제한을 받지 않는다', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'hinako' }], { dummies: false });
    const p = fighters(sim)[0]!;
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    p.superCharge = 1;
    const e = tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    expect(ofType(e, 'attack').some((a) => a.isSuper)).toBe(true);
  });
});

describe('3) GRIZZLE 궁극기 충전 +35% (맞는 충전 포함)', () => {
  it('superChargePerHit 0.05 → 0.0675, 탱커 충전은 이 값 × TANK_SUPER_RATIO에서 파생', () => {
    expect(getFighter('grizzle').attack.superChargePerHit).toBeCloseTo(0.05 * 1.35, 9);
  });

  it('맞았을 때 차는 양도 ×1.35 (0.0675 × 0.3)', () => {
    const sim = makeSim(testMap(14, 9, [[2, 4, 'A'], [4, 4, 'B']]), [{ id: 'grizzle', team: 0 }, { id: 'rivet', team: 1 }], { dummies: false });
    const [g, r] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    g.pos = { x: 5.5, y: 4.5 };
    r.pos = { x: 4.6, y: 4.5 };
    const evs = [...tick(sim, { [r.id]: attack({ x: 1, y: 0 }) })];
    evs.push(...run(sim, 20));
    const hits = ofType(evs, 'hit').filter((h) => h.targetId === g.id);
    expect(hits.length).toBeGreaterThan(0);
    expect(g.superCharge).toBeCloseTo(hits.length * 0.0675 * TANK_SUPER_RATIO, 9);
  });
});

describe('4) SHARD 모든 데미지 +20%', () => {
  it('평타·파편·궁극기 지대 ×1.2 (11레벨 2496 / 936 / 지대 초당 2016)', () => {
    const s = getFighter('shard');
    expect(s.attack.damage).toBeCloseTo(1040 * 1.2, 9);
    expect(s.attack.split!.damage).toBeCloseTo(390 * 1.2, 9);
    expect(s.super.zone!.dps).toBeCloseTo(420 * 1.2, 9);
    expect(s.attack.damage * powerMult(11)).toBeCloseTo(2496, 6);
  });
  it('실제 적중 피해가 1248', () => {
    const sim = makeSim(testMap(14, 9, [[2, 4, 'A'], [5, 4, 'd']]), [{ id: 'shard' }]);
    const p = fighters(sim)[0]!;
    const e = [...tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }), ...run(sim, ticksFor(5.2, 8.5))];
    expect(ofType(e, 'hit')[0]!.damage).toBe(1248);
  });
});

describe('5) KARIA 궁극기 충전 -20%', () => {
  it('0.15 → 0.12', () => {
    expect(getFighter('karia').attack.superChargePerHit).toBeCloseTo(0.15 * 0.8, 9);
  });
});

describe('6) FISTER Rooftop Leap 이동 속도 -25%', () => {
  it('점프 시간 0.6 → 0.8초(24틱), 거리 5.5·피해 그대로', () => {
    const f = getFighter('fister');
    expect(f.super.leapTime).toBeCloseTo(0.6 / 0.75, 9);
    expect(f.super.range).toBe(5.5);
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'fister' }], { dummies: false });
    const p = fighters(sim)[0]!;
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const a = p.action as { kind: string; startTick: number; endTick: number };
    expect(a.kind).toBe('leap');
    expect(a.endTick - a.startTick).toBe(24);
  });
});

describe('7) PRISM 튕김 사거리 누적 +2 상한, 튕김 4번, 탄속 9.1, 탄 사이 간격', () => {
  const P = getFighter('prism').attack;
  it('데이터: 탄속 9.1(7×1.3), 튕김 4, bounceRange 2, 누적 상한 2, 500×7(11레벨)', () => {
    expect(P.projectileSpeed).toBeCloseTo(7 * 1.3, 9);
    expect(P.bounces).toBe(4);
    expect(P.bounceRange).toBe(2);
    expect(P.bounceRangeMax).toBe(2);
    expect(P.count).toBe(7);
    expect(P.damage * powerMult(11)).toBe(500);
    expect(P.burstInterval).toBe(0.15); // 탄간 거리 = 탄속 × 간격 ≈ 1.37칸(패치 2.0.2: 0.08초에서 크게)
  });
  it('좁은 통로에서 여러 번 튕겨도 늘어난 사거리는 누적 2칸 이하(첫 튕김 +2, 이후 0)', () => {
    const sim = makeSim(testMap(4, 9, [[1, 4, 'A']]), [{ id: 'prism' }], { dummies: false });
    const p = fighters(sim)[0]!;
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const shot = sim.projectiles[0]!;
    expect(Math.hypot(shot.vel.x, shot.vel.y)).toBeCloseTo(9.1, 9);
    const start = shot.remaining;
    let total = 0;
    let last = { ...shot.pos };
    for (let i = 0; i < 200 && sim.projectiles.includes(shot); i++) {
      tick(sim);
      total += Math.hypot(shot.pos.x - last.x, shot.pos.y - last.y);
      last = { ...shot.pos };
    }
    expect(shot.bounceBonus).toBeCloseTo(2, 9);
    // 총 비행 거리 <= 사거리 + 2 (+ 첫 틱 이동분 오차)
    expect(total).toBeLessThanOrEqual(P.range + 2 + 0.5);
    expect(start).toBeLessThanOrEqual(P.range);
  });
  it('탄 사이 거리가 유의미하게 크다(탄속 9.1 × 0.15초 ≈ 1.4칸)', () => {
    const sim = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'prism' }], { dummies: false });
    const p = fighters(sim)[0]!;
    run(sim, 14, () => ({ [p.id]: attack({ x: 1, y: 0 }) }));
    const xs = sim.projectiles.map((s) => s.pos.x).sort((a, b) => b - a);
    expect(xs.length).toBeGreaterThanOrEqual(3);
    const gap = xs[0]! - xs[1]!;
    expect(gap).toBeGreaterThan(0.9); // 패치 2.0.2 전(탄속 7, 0.08초)이면 약 0.56
    expect(gap).toBeLessThan(1.8);
  });
});

describe('8) ORBIT 궁극기 충전 -65%, 포격 1발 = 평타 피해', () => {
  const O = getFighter('orbit');
  it('충전 0.125 → 0.04375', () => {
    expect(O.attack.superChargePerHit).toBeCloseTo(0.125 * 0.35, 9);
  });
  it('궁극기 탄당 피해 = 평타(11레벨 2350, data 1175)', () => {
    expect(O.super.damage).toBe(O.attack.damage);
    expect(O.super.damage * powerMult(11)).toBe(2350);
    expect(O.super.barrage!.shots).toBe(6);
  });
});

describe('9) SPARK', () => {
  const SP = getFighter('spark');
  const A = SP.attack;
  const T = SP.super.turret!;

  it('데이터: 탄속 7.7(11×0.7), 포탑 체력 2500(11레벨 5000), 0.5초마다 250(11레벨 500), 사거리 5.2', () => {
    expect(A.projectileSpeed).toBeCloseTo(7.7, 9);
    expect(T.hp * powerMult(11)).toBe(5000);
    expect(T.damage * powerMult(11)).toBe(500);
    expect(T.interval).toBe(0.5);
    expect(T.range).toBe(5.2);
    expect(A.damage * powerMult(11)).toBe(2000);
  });

  it('연쇄 구체는 항상 평타 탄속의 50%(맞은 구체의 vel을 잇지 않는다)', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [7, 7, 'd'], [9, 7, 'd']]), [{ id: 'spark' }]);
    const p = fighters(sim)[0]!;
    const [d1, d2] = dummies(sim);
    d1!.pos = { x: 7.5, y: 7.5 };
    d2!.pos = { x: 8.8, y: 7.5 };
    tick(sim, { [p.id]: attack({ x: 1, y: 0 }) });
    const orig = sim.projectiles[0]!;
    orig.vel = { x: orig.vel.x * 1.4, y: orig.vel.y * 1.4 }; // 맞은 구체의 속도가 달라도
    let hop = false;
    for (let i = 0; i < 60 && !hop; i++) {
      hop = ofType(tick(sim), 'chainHop').length > 0;
    }
    expect(hop).toBe(true);
    const chained = sim.projectiles.find((q) => q.id !== orig.id)!;
    expect(Math.hypot(chained.vel.x, chained.vel.y)).toBeCloseTo(A.projectileSpeed * 0.5, 9);
  });

  function scene(power?: number) {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [10, 7, 'd']]), [{ id: 'spark' }]);
    const p = fighters(sim)[0]!;
    if (power) p.power = power;
    const d = dummies(sim)[0]!;
    d.pos = { x: 9.0, y: 7.5 };
    p.superCharge = 1;
    tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
    const t = dummies(sim).find((u) => u.behavior === 'turret' && u.ownerId === p.id)!;
    return { sim, p, d, t };
  }

  it('내 평타 구체가 내 포탑에 맞으면 피해 절반(1000)만큼 치유, 포탑은 피해 없고 구체는 포탑 위치에서 적에게 연쇄한다', () => {
    const { sim, p, d, t } = scene();
    t.hp = 1000;
    const ev = [...tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 80)];
    const heals = ofType(ev, 'heal').filter((h) => h.targetId === t.id);
    expect(heals).toHaveLength(1);
    expect(heals[0]!.amount).toBe(A.damage / 2);
    expect(heals[0]!.sourceId).toBe(p.id);
    expect(ofType(ev, 'hit').filter((h) => h.targetId === t.id)).toHaveLength(0);
    const hop = ofType(ev, 'chainHop')[0]!;
    expect(hop.fromId).toBe(t.id);
    expect(hop.toId).toBe(d.id);
    expect(hop.from.x).toBeCloseTo(t.pos.x, 6);
    expect(ofType(ev, 'hit').some((h) => h.targetId === d.id && h.damage === A.damage)).toBe(true);
  });

  it('치유는 포탑 최대 체력을 넘지 않는다', () => {
    const { sim, p, t } = scene();
    t.hp = t.maxHp - 100;
    const ev = [...tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 40)];
    expect(ofType(ev, 'heal').find((h) => h.targetId === t.id)!.amount).toBe(100);
    expect(t.hp).toBe(t.maxHp);
  });

  it('11레벨이면 치유량 = 구체 실제 피해(2000) × 0.5 = 1000 (레벨 배율 적용)', () => {
    const { sim, p, t } = scene(11);
    t.hp = 1000;
    const ev = [...tick(sim, { [p.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 40)];
    expect(ofType(ev, 'heal').find((h) => h.targetId === t.id)!.amount).toBe(Math.round(A.damage * powerMult(11) * 0.5));
  });

  it('포탑이 없으면 해당 없음(구체는 그냥 날아간다), 남의 포탑은 대상이 아니다', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'spark', team: 0 }, { id: 'spark', team: 0, spawnIndex: 1 }], { dummies: false });
    const [a, b] = fighters(sim) as [ReturnType<typeof fighters>[number], ReturnType<typeof fighters>[number]];
    a.pos = { x: 3.5, y: 7.5 };
    b.pos = { x: 3.5, y: 10.5 };
    b.superCharge = 1;
    tick(sim, { [b.id]: superIn({ x: 1, y: 0 }) });
    const t = dummies(sim).find((u) => u.behavior === 'turret')!;
    t.pos = { x: 6.0, y: 7.5 };
    t.hp = 500;
    const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 40)];
    expect(ofType(ev, 'heal')).toHaveLength(0);
    expect(t.hp).toBe(500);
  });
});

describe('10) TUNER', () => {
  const TU = getFighter('tuner');
  it('평타 11레벨 2050(data 1025), 충전 ×1.35', () => {
    expect(TU.attack.damage).toBe(1025);
    expect(TU.attack.damage * powerMult(11)).toBe(2050);
    expect(TU.attack.superChargePerHit).toBeCloseTo(0.14 * 1.35, 9);
  });
});

describe('11) ALEMBIC 모든 데미지 2배', () => {
  const AL = getFighter('alembic');
  it('평타 폭발·웅덩이 dps, 궁극기 폭발·웅덩이 dps 모두 ×2', () => {
    expect(AL.attack.damage).toBe(200 * 2);
    expect(AL.attack.puddle!.dps).toBe(450 * 2);
    expect(AL.super.damage).toBe(600 * 2);
    expect(AL.super.puddle!.dps).toBe(500 * 2);
    expect(AL.attack.damage * powerMult(11)).toBe(800);
  });
});
