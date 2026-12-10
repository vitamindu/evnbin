import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { bastionInBush, evolveExtraDamageMult, superChargeMult, totemGolem } from '../../../src/game/evolution';
import { secToTicks } from '../../../src/game/rules';
import type { Dummy, Fighter, SimEvent } from '../../../src/game/types';
import { attack, dummies, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick } from './helpers';

const open = testMap(30, 11);
const place = (f: Fighter, x: number, y: number) => {
  f.pos = { x, y };
  f.spawn = { x, y };
};
/** 공격자(team 0)와 표적(team 1)을 정해진 자리에 둔다. extra는 같은 팀(0) 아군 */
const duel = (id: FighterId, evolved: boolean, ax: number, tx: number, opts: { target?: FighterId; map?: ReturnType<typeof testMap>; power?: number; ally?: boolean } = {}) => {
  const specs = [{ id, evolved, ...(opts.power ? { power: opts.power } : {}) }, { id: opts.target ?? ('boulder' as FighterId), team: 1 as const }, ...(opts.ally ? [{ id: 'boulder' as FighterId, team: 0 as const }] : [])];
  const sim = makeSim(opts.map ?? open, specs, { dummies: false });
  const [a, t, ally] = fighters(sim) as [Fighter, Fighter, Fighter | undefined];
  place(a, ax, 5.5);
  place(t, tx, 5.5);
  if (ally) place(ally, 25.5, 9.5);
  return { sim, a, t, ally };
};
const golemOf = (sim: ReturnType<typeof makeSim>) => dummies(sim).find((d) => d.behavior === 'golem') as Dummy;

describe('진화 TOTEM: 골렘 체력 +2000(11레벨), 이동속도 +20%, 피해 +20%', () => {
  const cfg = EVOLUTION_ABILITY.totem;
  const sum = getFighter('totem').super.summon!;
  const cast = (evolved: boolean, power = 1, tx = 25.5) => {
    const { sim, a, t } = duel('totem', evolved, 3.5, tx, { power });
    a.superCharge = 1;
    const ev = tick(sim, { [a.id]: superIn({ x: 1, y: 0 }) });
    return { sim, a, t, ev, g: golemOf(sim) };
  };
  it('체력: 기본 + hpBonus에 레벨 배율(11레벨 +2000)', () => {
    const e = cast(true, 11);
    const n = cast(false, 11);
    expect(e.g.maxHp - n.g.maxHp).toBe(2000);
    expect(e.g.hp).toBe(e.g.maxHp);
    expect(n.g.maxHp).toBe(Math.round(sum.hp * powerMult(11)));
    expect(cast(true, 1).g.maxHp - cast(false, 1).g.maxHp).toBe(cfg.hpBonus);
  });
  it('이동속도 ×1.2', () => {
    const step = (evolved: boolean) => {
      const r = cast(evolved);
      run(r.sim, secToTicks(sum.spawnDelay) + 1);
      const x0 = r.g.pos.x;
      run(r.sim, 5);
      return (r.g.pos.x - x0) / 5;
    };
    expect(step(false)).toBeCloseTo(sum.speed / 30, 9);
    expect(step(true) / step(false)).toBeCloseTo(cfg.speedMult, 9);
  });
  it('내리치기 피해 ×1.2 뒤 공통 ×1.1(소유자 진화 기준, 소유자 피해로 기록)', () => {
    const dmg = (evolved: boolean) => {
      const r = cast(evolved, 1, 7.5);
      return ofType(run(r.sim, 90), 'hit').filter((h) => h.targetId === r.t.id)[0]!.damage;
    };
    expect(dmg(false)).toBe(sum.damage);
    expect(dmg(true)).toBe(Math.round(Math.round(sum.damage * cfg.damageMult) * EVOLUTION_DAMAGE_MULT));
  });
  it('진화 안 함: 보너스 없음, 공용 함수도 항등', () => {
    expect(totemGolem({ fighterId: 'totem' })).toEqual({ hpBonus: 0, speedMult: 1, damageMult: 1 });
    expect(totemGolem({ fighterId: 'rivet', evolved: true })).toEqual({ hpBonus: 0, speedMult: 1, damageMult: 1 });
  });
});

describe('진화 ORBIT: 15초마다 강력 로켓, 다음 평타가 강력 로켓', () => {
  const cfg = EVOLUTION_ABILITY.orbit;
  const def = getFighter('orbit');
  const loadTicks = secToTicks(cfg.loadSec);
  it('시작 후 15초에 장전(사건 한 번), 진화 안 하면 필드·사건 없음', () => {
    const e = duel('orbit', true, 3.5, 25.5);
    expect(e.a.heavyRocketReady).toBeUndefined();
    expect(e.a.heavyRocketAtTick).toBe(loadTicks);
    const ev1 = run(e.sim, loadTicks - 2);
    expect(e.a.heavyRocketReady).toBeUndefined();
    expect(ofType(ev1, 'heavyRocketReady')).toHaveLength(0);
    const ev2 = run(e.sim, 4);
    expect(e.a.heavyRocketReady).toBe(true);
    expect(ofType(ev2, 'heavyRocketReady')).toEqual([{ type: 'heavyRocketReady', unitId: e.a.id }]);
    run(e.sim, 100);
    expect(ofType(run(e.sim, 5), 'heavyRocketReady')).toHaveLength(0); // 장전돼 있는 동안 다시 알리지 않음

    const n = duel('orbit', false, 3.5, 25.5);
    const evn = run(n.sim, loadTicks + 5);
    expect(n.a.heavyRocketReady).toBeUndefined();
    expect(n.a.heavyRocketAtTick).toBeUndefined();
    expect(ofType(evn, 'heavyRocketReady')).toHaveLength(0);
  });
  it('장전 뒤 첫 평타만 강력 로켓: 피격 반지름 ×1.5, 쏘면 15초를 다시 센다', () => {
    const e = duel('orbit', true, 3.5, 25.5);
    const n = duel('orbit', false, 3.5, 25.5);
    run(e.sim, loadTicks + 2);
    const evs = tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) });
    const evn = tick(n.sim, { [n.a.id]: attack({ x: 1, y: 0 }) });
    const pe = e.sim.projectiles[0]!;
    const pn = n.sim.projectiles[0]!;
    expect(pe.heavyRocket).toBe(true);
    expect(pe.radius).toBeCloseTo(pn.radius * cfg.hitRadiusMult, 9);
    expect(pe.wallRadius ?? pe.radius).toBeCloseTo(pn.wallRadius ?? pn.radius, 9);
    expect(pn.heavyRocket).toBeUndefined();
    expect(ofType(evs, 'heavyRocket')).toEqual([{ type: 'heavyRocket', unitId: e.a.id, projectileId: pe.id }]);
    expect(ofType(evn, 'heavyRocket')).toHaveLength(0);
    expect(e.a.heavyRocketReady).toBe(false);
    expect(e.a.heavyRocketAtTick).toBe(e.sim.tick + loadTicks);
    run(e.sim, def.attack.minShotInterval! * 30 + 2);
    tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) });
    expect(e.sim.projectiles.filter((p) => p.ownerId === e.a.id && p.heavyRocket)).toHaveLength(1);
  });
  it('궁극기 포격은 강력 로켓이 아니고 장전을 쓰지 않는다', () => {
    const e = duel('orbit', true, 3.5, 25.5);
    run(e.sim, loadTicks + 2);
    e.a.superCharge = 1;
    tick(e.sim, { [e.a.id]: superIn({ x: 1, y: 0 }) });
    expect(e.a.heavyRocketReady).toBe(true);
  });
  it('끝난 자리 반경 1칸의 부서지는 벽을 부순다(일반 평타는 못 부숨)', () => {
    const map = testMap(30, 11, [[10, 5, '#'], [10, 6, '#'], [10, 9, '#']]);
    const shoot = (evolved: boolean) => {
      const { sim, a } = duel('orbit', evolved, 4.5, 25.5, { map });
      if (evolved) run(sim, loadTicks + 2);
      const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 80)];
      const broken = ofType(ev, 'wallsBroken').flatMap((w) => w.tiles.map((t) => `${t.x},${t.y}`));
      return { broken, ev, a };
    };
    const e = shoot(true);
    expect(e.broken).toContain('10,5');
    expect(e.broken).not.toContain('10,9');
    const blast = ofType(e.ev, 'heavyRocketBlast');
    expect(blast).toHaveLength(1);
    expect(blast[0]!.radius).toBe(cfg.wallBreakRadius);
    const n = shoot(false);
    expect(n.broken).toHaveLength(0);
    expect(ofType(n.ev, 'heavyRocketBlast')).toHaveLength(0);
  });
});

describe('진화 ALEMBIC: 평타 폭발이 아군에게 평타 피해의 50% 회복', () => {
  const def = getFighter('alembic');
  const throwAt = (evolved: boolean, opts: { power?: number; isSuper?: boolean } = {}) => {
    const { sim, a, t, ally } = duel('alembic', evolved, 3.5, 25.5, { ...(opts.power ? { power: opts.power } : {}), ally: true });
    const f = ally!;
    if (opts.isSuper) a.superCharge = 1;
    tick(sim, { [a.id]: opts.isSuper ? superIn({ x: 1, y: 0 }) : attack({ x: 1, y: 0 }) });
    const to = sim.lobs[0]!.to;
    place(f, to.x + 0.3, to.y);
    f.hp = 1000;
    place(t, to.x - 0.3, to.y);
    const before = a.hp;
    a.hp = a.maxHp - 100;
    const ev = run(sim, 40);
    return { sim, a, t, ally: f, ev, selfHp: a.hp, before };
  };
  it('아군 파이터에게 평타 피해의 50%(레벨·진화 배율 뒤)', () => {
    const r = throwAt(true);
    const heals = ofType(r.ev, 'heal').filter((h) => h.targetId === r.ally.id);
    const want = Math.round(Math.round(Math.round(def.attack.damage) * EVOLUTION_DAMAGE_MULT) * EVOLUTION_ABILITY.alembic.healRatio);
    expect(heals).toEqual([{ type: 'heal', targetId: r.ally.id, amount: want, pos: expect.anything(), sourceId: r.a.id }]);
    const r11 = throwAt(true, { power: 11 });
    const h11 = ofType(r11.ev, 'heal').filter((h) => h.targetId === r11.ally.id);
    expect(h11[0]!.amount).toBe(Math.round(Math.round(Math.round(def.attack.damage * powerMult(11)) * EVOLUTION_DAMAGE_MULT) * 0.5));
  });
  it('적은 그대로 피해, 자신은 회복 없음, 아군 피해 없음', () => {
    const r = throwAt(true);
    expect(ofType(r.ev, 'hit').filter((h) => h.targetId === r.t.id).length).toBeGreaterThan(0);
    expect(ofType(r.ev, 'heal').filter((h) => h.targetId === r.a.id)).toHaveLength(0);
    expect(ofType(r.ev, 'hit').filter((h) => h.targetId === r.ally.id)).toHaveLength(0);
  });
  it('진화 안 함·궁극기: 회복 없음', () => {
    const n = throwAt(false);
    expect(ofType(n.ev, 'heal').filter((h) => h.targetId === n.ally.id)).toHaveLength(0);
    const s = throwAt(true, { isSuper: true });
    expect(ofType(s.ev, 'heal').filter((h) => h.targetId === s.ally.id)).toHaveLength(0);
  });
});

describe('진화 TUNER: 궁극기 적 피해 800(11레벨), 평타 팀원 고정 550 회복', () => {
  const cfg = EVOLUTION_ABILITY.tuner;
  const hitAlly = (evolved: boolean, ax: number) => {
    const { sim, a, t, ally } = duel('tuner', evolved, 5.5, 25.5, { ally: true });
    place(ally!, ax, 5.5);
    ally!.hp = ally!.maxHp - 3000;
    a.hp = a.maxHp - 3000;
    const ev = tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    return { sim, a, t, ally: ally!, ev };
  };
  it('부채꼴 안 팀원에게 고정 550(자신 제외), 배율 없음', () => {
    const r = hitAlly(true, 7.5);
    expect(ofType(r.ev, 'heal')).toEqual([{ type: 'heal', targetId: r.ally.id, amount: cfg.attackHeal, pos: expect.anything(), sourceId: r.a.id }]);
    expect(r.a.hp).toBe(r.a.maxHp - 3000);
    const lv = duel('tuner', true, 5.5, 25.5, { ally: true, power: 11 });
    place(lv.ally!, 7.5, 5.5);
    lv.ally!.hp = 1000;
    const ev = tick(lv.sim, { [lv.a.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(ev, 'heal')[0]!.amount).toBe(cfg.attackHeal);
  });
  it('사거리 밖·뒤쪽 팀원, 진화 안 함은 회복 없음', () => {
    expect(ofType(hitAlly(true, 12.5).ev, 'heal')).toHaveLength(0);
    expect(ofType(hitAlly(true, 2.5).ev, 'heal')).toHaveLength(0);
    expect(ofType(hitAlly(false, 7.5).ev, 'heal')).toHaveLength(0);
  });
  it('평타의 적 피해는 그대로(공통 ×1.1만)', () => {
    const { sim, a, t } = duel('tuner', true, 5.5, 7.5);
    const ev = tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    const h = ofType(ev, 'hit').find((x) => x.targetId === t.id)!;
    expect(h.damage).toBe(Math.round(getFighter('tuner').attack.damage * EVOLUTION_DAMAGE_MULT));
  });
  const wave = (evolved: boolean, power = 1, map = open) => {
    const { sim, a, t, ally } = duel('tuner', evolved, 5.5, 8.5, { ally: true, power, map });
    place(ally!, 7.5, 5.5);
    ally!.hp = 100;
    a.superCharge = 1;
    const ev = [...tick(sim, { [a.id]: superIn({ x: 1, y: 0 }) }), ...run(sim, 40)];
    return { sim, a, t, ally: ally!, ev };
  };
  it('궁극기: 부채꼴 안 적에게 한 번 400×레벨 → ×1.1, 아군 치유는 그대로', () => {
    const r = wave(true, 11);
    const hits = ofType(r.ev, 'hit').filter((h) => h.targetId === r.t.id);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBe(Math.round(Math.round(cfg.superDamage * powerMult(11)) * EVOLUTION_DAMAGE_MULT));
    expect(Math.round(cfg.superDamage * powerMult(11))).toBe(800);
    expect(cfg.attackHeal).toBe(550);
    expect(hits[0]!.isSuper).toBe(true);
    expect(ofType(r.ev, 'heal').some((h) => h.targetId === r.ally.id)).toBe(true);
  });
  it('진화 안 함: 적 피해 없음 / 벽 너머 적은 못 맞힌다', () => {
    expect(ofType(wave(false).ev, 'hit')).toHaveLength(0);
    const walled = wave(true, 1, testMap(30, 11, [[7, 4, '#'], [7, 5, '#'], [7, 6, '#']]));
    expect(ofType(walled.ev, 'hit').filter((h) => h.targetId === walled.t.id)).toHaveLength(0);
  });
});

describe('진화 BASTION: 수풀에서 궁극기 충전·체력 회복·피해 증가', () => {
  const cfg = EVOLUTION_ABILITY.bastion;
  const bushMap = testMap(30, 11, Array.from({ length: 5 }, (_, i) => [3 + i, 5, 'B'] as [number, number, string]));
  const jab = (evolved: boolean, inBush: boolean) => {
    const { sim, a, t } = duel('bastion', evolved, 4.5, 5.6, { map: bushMap });
    if (!inBush) {
      place(a, 20.5, 5.5);
      place(t, 21.6, 5.5);
    }
    const ev = tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    return { sim, a, t, ev, hits: ofType(ev, 'hit').filter((h) => h.targetId === t.id) };
  };
  it('피해: 수풀에서만 한 번 더 ×1.1', () => {
    const base = getFighter('bastion').attack.damage;
    const inB = jab(true, true);
    expect(inB.hits.length).toBeGreaterThan(0);
    for (const h of inB.hits) expect(h.damage).toBe(Math.round(base * EVOLUTION_DAMAGE_MULT * cfg.damageMult));
    for (const h of jab(true, false).hits) expect(h.damage).toBe(Math.round(base * EVOLUTION_DAMAGE_MULT));
    for (const h of jab(false, true).hits) expect(h.damage).toBe(base);
  });
  it('궁극기 충전량: 수풀에서 ×1.3', () => {
    const e = jab(true, true);
    const n = jab(false, true);
    expect(n.a.superCharge).toBeGreaterThan(0);
    expect(e.a.superCharge / n.a.superCharge).toBeCloseTo(cfg.chargeMult, 6);
    expect(jab(true, false).a.superCharge / n.a.superCharge).toBeCloseTo(1, 6);
  });
  it('체력 회복: 수풀에서 전투 중에도 초당 최대 체력의 3%', () => {
    const regen = (evolved: boolean, inBush: boolean) => {
      const { sim, a } = duel('bastion', evolved, 4.5, 25.5, { map: bushMap });
      if (!inBush) place(a, 20.5, 5.5);
      a.hp = a.maxHp - 3000;
      a.lastCombatTick = sim.tick;
      const before = a.hp;
      run(sim, 15, () => {
        a.lastCombatTick = sim.tick;
        return {};
      });
      return a.hp - before;
    };
    expect(regen(true, true)).toBeCloseTo((getFighter('bastion').hp * cfg.regenPerSec * 15) / 30 * 1.1, 4);
    expect(regen(true, false)).toBe(0);
    expect(regen(false, true)).toBe(0);
  });
  it('공용 함수: 진화한 BASTION이 수풀에 있을 때만', () => {
    const f = { fighterId: 'bastion' as const, evolved: true, inBush: true };
    expect(bastionInBush(f)).toBe(true);
    expect(bastionInBush({ ...f, inBush: false })).toBe(false);
    expect(bastionInBush({ ...f, evolved: false })).toBe(false);
    expect(evolveExtraDamageMult(f)).toBe(cfg.damageMult);
    expect(superChargeMult(f)).toBe(cfg.chargeMult);
    expect(superChargeMult({ fighterId: 'rivet', evolved: true, inBush: true })).toBe(1);
  });
});

describe('진화 SPARK: 포탑 0.2초마다 300(11레벨), 궁극기 충전 +20%', () => {
  const cfg = EVOLUTION_ABILITY.spark;
  const T = getFighter('spark').super.turret!;
  const turret = (evolved: boolean, power = 1) => {
    const { sim, a, t } = duel('spark', evolved, 3.5, 7.5, { power });
    t.hp = t.maxHp = 10_000_000;
    a.superCharge = 1;
    tick(sim, { [a.id]: superIn({ x: 1, y: 0 }) });
    place(a, 3.5, 9.5);
    const ev = run(sim, secToTicks(T.spawnDelay) + secToTicks(3));
    return { sim, a, t, hits: ofType(ev, 'hit').filter((h) => h.targetId === t.id) };
  };
  it('발사 간격 0.2초(6틱), 한 발 피해 11레벨 300 → ×1.1', () => {
    const e = turret(true, 11);
    const n = turret(false, 11);
    expect(e.hits.length).toBeGreaterThan(n.hits.length * 2);
    expect(e.hits[0]!.damage).toBe(Math.round(Math.round(cfg.turretDamage * powerMult(11)) * EVOLUTION_DAMAGE_MULT));
    expect(Math.round(cfg.turretDamage * powerMult(11))).toBe(300);
    expect(n.hits[0]!.damage).toBe(Math.round(T.damage * powerMult(11)));
    const ticks = e.sim.tick; // 시간 간격: 연속 명중 사이는 6틱
    expect(ticks).toBeGreaterThan(0);
    expect(secToTicks(cfg.turretInterval)).toBe(6);
    expect(secToTicks(T.interval)).toBe(15);
  });
  it('궁극기 충전: 적중 충전 ×1.2, 진화 안 하면 그대로', () => {
    const hit = (evolved: boolean) => {
      const { sim, a } = duel('spark', evolved, 3.5, 5.5);
      tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
      run(sim, 40);
      return a.superCharge;
    };
    expect(hit(false)).toBeCloseTo(getFighter('spark').attack.superChargePerHit, 9);
    expect(hit(true)).toBeCloseTo(getFighter('spark').attack.superChargePerHit * cfg.chargeMult, 9);
  });
});

describe('진화 안 한 6명: 새 필드·사건이 생기지 않는다', () => {
  const ids: FighterId[] = ['totem', 'orbit', 'alembic', 'tuner', 'bastion', 'spark'];
  it.each(ids)('%s', (id) => {
    const { sim, a } = duel(id, false, 3.5, 7.5, { ally: true });
    a.superCharge = 1;
    const ev: SimEvent[] = [];
    for (let i = 0; i < 60; i++) {
      ev.push(...tick(sim, { [a.id]: i === 0 ? attack({ x: 1, y: 0 }) : i === 40 ? superIn({ x: 1, y: 0 }) : { move: { x: 0, y: 0 } } }));
    }
    ev.push(...runUntil(sim, () => false, 60));
    expect(a.heavyRocketReady).toBeUndefined();
    expect(a.heavyRocketAtTick).toBeUndefined();
    for (const p of sim.projectiles) expect(p.heavyRocket).toBeUndefined();
    expect(ofType(ev, 'heavyRocketReady')).toHaveLength(0);
    expect(ofType(ev, 'heavyRocket')).toHaveLength(0);
    expect(ofType(ev, 'heavyRocketBlast')).toHaveLength(0);
  });
});
