import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { effectiveEarth, effectiveMoveSpeed, effectiveRootSec, effectiveSkillCooldown, effectiveStealthSec, grizzleBoosted } from '../../../src/game/evolution';
import { secToTicks } from '../../../src/game/rules';
import type { Sim } from '../../../src/game/sim';
import type { Fighter, FighterInput, SimEvent } from '../../../src/game/types';
import { attack, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick } from './helpers';

const open = testMap(30, 11);
const place = (f: Fighter, x: number, y: number) => {
  f.pos = { x, y };
  f.spawn = { x, y };
};
/** 공격자(team 0, 진화 여부 선택)와 표적(team 1)을 정해진 자리에 둔다 */
const duel = (id: FighterId, evolved: boolean, ax: number, tx: number, target: FighterId = 'boulder', map = open, power?: number) => {
  const sim = makeSim(map, [{ id, evolved, ...(power ? { power } : {}) }, { id: target, team: 1 }], { dummies: false });
  const [a, t] = fighters(sim) as [Fighter, Fighter];
  place(a, ax, 5.5);
  place(t, tx, 5.5);
  return { sim, a, t };
};
const skill = (aim = { x: 1, y: 0 }): FighterInput => ({ move: { x: 0, y: 0 }, skill: { aim } });

describe('진화 GRIZZLE: 궁극기 사용 시 3초간 이동속도 +20%', () => {
  const cfg = EVOLUTION_ABILITY.grizzle;
  const def = getFighter('grizzle');
  /** 궁극기(짧은 점프)를 쓰고 착지한 뒤 오른쪽으로 n틱 걷는다. 걷는 동안의 틱당 이동거리를 돌려준다 */
  const afterSuper = (evolved: boolean, waitTicks = 0, n = 5) => {
    const { sim, a } = duel('grizzle', evolved, 3.5, 25.5);
    a.superCharge = 1;
    const ev = tick(sim, { [a.id]: superIn({ x: 0.2, y: 0 }) });
    const castTick = sim.tick;
    runUntil(sim, () => a.action === null, 60);
    run(sim, waitTicks);
    const x0 = a.pos.x;
    run(sim, n, { [a.id]: { move: { x: 1, y: 0 } } });
    return { sim, a, ev, castTick, step: (a.pos.x - x0) / n };
  };

  it('궁극기를 쓰는 순간부터 3초 동안 이동속도 ×1.2 + 사건', () => {
    const e = afterSuper(true);
    const n = afterSuper(false);
    expect(e.a.speedBoostUntilTick).toBe(e.castTick + secToTicks(cfg.sec));
    expect(ofType(e.ev, 'speedBoost')).toEqual([{ type: 'speedBoost', unitId: e.a.id, untilTick: e.a.speedBoostUntilTick, mult: cfg.moveSpeedMult }]);
    expect(n.step).toBeCloseTo((def.moveSpeed) / 30, 9);
    expect(e.step / n.step).toBeCloseTo(cfg.moveSpeedMult, 9);
    expect(grizzleBoosted(e.a, e.castTick)).toBe(true);
  });

  it('3초가 지나면 원래 속도로 돌아온다', () => {
    const e = afterSuper(true, secToTicks(cfg.sec) + 2);
    const n = afterSuper(false, secToTicks(cfg.sec) + 2);
    expect(e.step).toBeCloseTo(n.step, 9);
  });

  it('진화 안 함: 필드·사건 없음, 속도 그대로', () => {
    const n = afterSuper(false);
    expect(n.a.speedBoostUntilTick).toBeUndefined();
    expect(ofType(n.ev, 'speedBoost')).toHaveLength(0);
  });

  it('평타만 쓰면 증가 없음. 죽으면 증가가 사라진다', () => {
    const { sim, a } = duel('grizzle', true, 3.5, 25.5);
    tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    expect(a.speedBoostUntilTick).toBeUndefined();
    runUntil(sim, () => a.action === null, 60);
    a.superCharge = 1;
    tick(sim, { [a.id]: superIn({ x: 0.2, y: 0 }) });
    expect(a.speedBoostUntilTick).toBeDefined();
    a.hp = 0;
    (sim as unknown as { kill(u: Fighter, id: number): void }).kill(a, a.id + 1);
    expect(a.speedBoostUntilTick).toBeUndefined();
  });

  it('공용 함수: tick을 줘야 시간제 증가를 반영, VOLLEY와 겹치지 않음', () => {
    const f = { fighterId: 'grizzle' as const, evolved: true, speedBoostUntilTick: 100 };
    expect(effectiveMoveSpeed(f, 2)).toBe(2);
    expect(effectiveMoveSpeed(f, 2, 99)).toBeCloseTo(2.4, 12);
    expect(effectiveMoveSpeed(f, 2, 100)).toBe(2);
    expect(effectiveMoveSpeed({ ...f, evolved: false }, 2, 50)).toBe(2);
    expect(effectiveMoveSpeed({ ...f, fighterId: 'rivet' as const }, 2, 50)).toBe(2);
  });
});

describe('진화 PRISM: 벽에 튕긴 탄은 명중 시 피해 ×1.5(탄당 한 번)', () => {
  const def = getFighter('prism');
  const map = testMap(12, 11); // 오른쪽 벽 x=11
  const bounceShot = (evolved: boolean, isSuper: boolean) => {
    const { sim, a, t } = duel('prism', evolved, 8.5, 4.5, 'boulder', map);
    if (isSuper) a.superCharge = 1;
    const ev: SimEvent[] = tick(sim, { [a.id]: isSuper ? superIn({ x: 1, y: 0 }) : attack({ x: 1, y: 0 }) });
    ev.push(...run(sim, 80));
    return { hits: ofType(ev, 'hit').filter((h) => h.targetId === t.id), ev, sim, a, t };
  };
  const expected = (base: number) => Math.round(Math.round(base * EVOLUTION_ABILITY.prism.bounceDamageMult) * EVOLUTION_DAMAGE_MULT);

  it('평타: 튕긴 뒤 맞으면 ×1.5 뒤 공통 ×1.1', () => {
    const { hits, ev } = bounceShot(true, false);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBe(expected(def.attack.damage));
    expect(ofType(ev, 'bounceBoost')).toHaveLength(hits.length); // 탄 하나당 한 번
  });

  it('궁극기도 같다', () => {
    const { hits } = bounceShot(true, true);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBe(expected(def.super.damage));
  });

  it('튕기지 않고 직접 맞으면 ×1.1만', () => {
    const { sim, a, t } = duel('prism', true, 3.5, 6.5, 'boulder', map);
    const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 40)];
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === t.id);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBe(Math.round(def.attack.damage * EVOLUTION_DAMAGE_MULT));
    expect(ofType(ev, 'bounceBoost')).toHaveLength(0);
  });

  it('진화 안 함: 튕겨도 피해 그대로, 표시 필드·사건 없음', () => {
    const { hits, ev, sim } = bounceShot(false, false);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBe(def.attack.damage);
    expect(ofType(ev, 'bounceBoost')).toHaveLength(0);
    for (const p of sim.projectiles) expect(p.bouncedBoost).toBeUndefined();
  });

  it('레벨 배율은 ×1.5 뒤에 곱해진다(11레벨)', () => {
    const { sim, a, t } = duel('prism', true, 8.5, 4.5, 'boulder', map, 11);
    const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 80)];
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === t.id);
    expect(hits.length).toBeGreaterThan(0);
    const want = Math.round(Math.round(Math.round(def.attack.damage * 1.5) * powerMult(11)) * EVOLUTION_DAMAGE_MULT);
    for (const h of hits) expect(h.damage).toBe(want);
  });
});

describe('진화 REAPER: 적 처치 시 체력 2000 회복', () => {
  const kill = (evolved: boolean, myHpLoss: number, foeHp = 1) => {
    const { sim, a, t } = duel('reaper', evolved, 5.5, 7.5);
    a.hp = a.maxHp - myHpLoss;
    t.hp = foeHp;
    t.lastCombatTick = sim.tick;
    const before = a.hp;
    const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 30)];
    return { sim, a, t, ev, gained: a.hp - before };
  };
  it('처치하면 정확히 2000 회복(heal 사건), 안 한 파이터와의 차이도 2000', () => {
    const e = kill(true, 5000);
    const n = kill(false, 5000);
    expect(e.t.alive).toBe(false);
    expect(e.gained - n.gained).toBe(EVOLUTION_ABILITY.reaper.healOnKill);
    expect(ofType(e.ev, 'heal').some((h) => h.targetId === e.a.id && h.amount === 2000)).toBe(true);
    expect(ofType(n.ev, 'heal').some((h) => h.amount === 2000)).toBe(false);
  });
  it('최대 체력을 넘지 않는다', () => {
    const e = kill(true, 500);
    expect(e.a.hp).toBe(e.a.maxHp);
    expect(ofType(e.ev, 'heal').find((h) => h.targetId === e.a.id)!.amount).toBe(500);
  });
  it('처치하지 못하면 회복 없음', () => {
    const e = kill(true, 5000, 999999);
    expect(e.t.alive).toBe(true);
    expect(ofType(e.ev, 'heal').some((h) => h.amount === 2000)).toBe(false);
  });
  it('다른 진화 파이터는 처치해도 회복 없음', () => {
    const { sim, a, t } = duel('rivet', true, 5.5, 7.5);
    a.hp = a.maxHp - 5000;
    t.hp = 1;
    const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 30)];
    expect(ofType(ev, 'death').length).toBeGreaterThan(0);
    expect(ofType(ev, 'heal').filter((h) => h.targetId === a.id)).toHaveLength(0);
  });
});

describe('진화 FISTER: 궁극기 착지 반경 1칸에 피해 1800(11레벨)', () => {
  const cfg = EVOLUTION_ABILITY.fister;
  const land = (evolved: boolean, offset: number, power = 11) => {
    const { sim, a, t } = duel('fister', evolved, 3.5, 20.5, 'boulder', open, power);
    a.superCharge = 1;
    const ev: SimEvent[] = tick(sim, { [a.id]: superIn({ x: 1, y: 0 }) });
    const to = (a.action as { kind: 'leap'; to: { x: number; y: number } }).to;
    place(t, to.x + offset, to.y);
    ev.push(...runUntil(sim, () => a.action === null, 80));
    ev.push(...run(sim, 2));
    return { sim, a, t, ev, to };
  };
  it('반경 안(대상 반지름 포함)의 적에게 11레벨 1800 → 공통 ×1.1', () => {
    const r = land(true, 1.3);
    const hit = ofType(r.ev, 'hit').filter((h) => h.targetId === r.t.id);
    expect(hit).toHaveLength(1);
    expect(hit[0]!.damage).toBe(Math.round(Math.round(cfg.landDamage * powerMult(11)) * EVOLUTION_DAMAGE_MULT));
    expect(Math.round(cfg.landDamage * powerMult(11))).toBe(1800);
    expect(ofType(r.ev, 'fisterLand')).toEqual([{ type: 'fisterLand', unitId: r.a.id, pos: r.to, radius: cfg.landRadius }]);
  });
  it('반경 밖이면 피해 없음(사건은 있음)', () => {
    const r = land(true, 1.6);
    expect(ofType(r.ev, 'hit').filter((h) => h.targetId === r.t.id)).toHaveLength(0);
    expect(ofType(r.ev, 'fisterLand')).toHaveLength(1);
  });
  it('날아가는 동안에는 피해 없고, 착지 순간 한 번만', () => {
    const r = land(true, 0.5, 1);
    const hits = ofType(r.ev, 'hit').filter((h) => h.targetId === r.t.id);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBe(Math.round(cfg.landDamage * EVOLUTION_DAMAGE_MULT));
  });
  it('진화 안 함: 착지 피해·사건 없음', () => {
    const r = land(false, 0.5);
    expect(ofType(r.ev, 'hit').filter((h) => h.targetId === r.t.id)).toHaveLength(0);
    expect(ofType(r.ev, 'fisterLand')).toHaveLength(0);
    expect(r.t.hp).toBe(r.t.maxHp);
  });
});

describe('진화 CHAINER: E 스킬 쿨타임 5초', () => {
  const kit = getFighter('chainer').chainKit!;
  const cooldownAfterCombo = (evolved: boolean) => {
    const sim = makeSim(open, [{ id: 'chainer', evolved }], { dummies: false });
    const [me] = fighters(sim) as [Fighter];
    place(me, 5.5, 5.5);
    tick(sim, { [me.id]: skill() });
    runUntil(sim, () => me.chainSkillPhase === undefined, kit.comboWindow * 30 + 10);
    return { sim, me, left: me.chainSkillReadyTick! - sim.tick };
  };
  it('콤보가 끝난 뒤 재사용 대기가 5초(안 한 파이터는 7초)', () => {
    const e = cooldownAfterCombo(true);
    const n = cooldownAfterCombo(false);
    expect(e.left).toBeGreaterThanOrEqual(secToTicks(5) - 1);
    expect(e.left).toBeLessThanOrEqual(secToTicks(5));
    expect(n.left).toBeGreaterThanOrEqual(secToTicks(kit.skillCooldown) - 1);
    expect(kit.skillCooldown).toBe(7);
    expect(EVOLUTION_ABILITY.chainer.skillCooldown).toBe(5);
  });
  it('5초 뒤에 E1을 다시 쓸 수 있다(안 한 파이터는 아직 못 씀)', () => {
    const e = cooldownAfterCombo(true);
    const n = cooldownAfterCombo(false);
    run(e.sim, e.left + 1);
    run(n.sim, e.left + 1);
    tick(e.sim, { [e.me.id]: skill() });
    tick(n.sim, { [n.me.id]: skill() });
    expect(e.me.chainSkillPhase).toBe('chain');
    expect(n.me.chainSkillPhase).toBeUndefined();
  });
  it('공용 함수', () => {
    expect(effectiveSkillCooldown({ fighterId: 'chainer', evolved: true }, 7)).toBe(5);
    expect(effectiveSkillCooldown({ fighterId: 'chainer' }, 7)).toBe(7);
    expect(effectiveSkillCooldown({ fighterId: 'karia', evolved: true }, 7)).toBe(7);
  });
});

describe('진화 KARIA: 대지 ×2, 수풀 은신 +0.5초, 물 속박 +0.5초', () => {
  const KIT = getFighter('karia').elementKit!;
  const arena = (evolved: boolean, element: 'earth' | 'water' | 'grass', foeX = 8.5) => {
    const { sim, a, t } = duel('karia', evolved, 5.5, foeX, 'boulder', testMap(20, 11));
    a.element = element;
    return { sim, a, t };
  };
  const lowHp = (sim: Sim, t: Fighter) => {
    t.hp = t.maxHp * KIT.earth.hpBelow;
    t.lastCombatTick = sim.tick;
  };

  it('대지 Q: 체력 50% 이하 대상에게 ×2(기존 ×1.6), 이후 공통 ×1.1', () => {
    const e = arena(true, 'earth');
    lowHp(e.sim, e.t);
    const ev = [...tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) }), ...run(e.sim, 20)];
    const h = ofType(ev, 'hit')[0]!;
    expect(h.damage).toBe(Math.round(Math.round(KIT.elementQDamage * 2) * EVOLUTION_DAMAGE_MULT));
    expect(h.crit).toBe(true);
    const n = arena(false, 'earth');
    lowHp(n.sim, n.t);
    const nh = ofType([...tick(n.sim, { [n.a.id]: attack({ x: 1, y: 0 }) }), ...run(n.sim, 20)], 'hit')[0]!;
    expect(nh.damage).toBe(Math.round(KIT.elementQDamage * 1.6));
  });
  it('대지 Q: 체력이 높은 대상은 보너스 없음', () => {
    const e = arena(true, 'earth');
    e.t.hp = e.t.maxHp * KIT.earth.hpBelow + 1;
    e.t.lastCombatTick = e.sim.tick;
    const h = ofType([...tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) }), ...run(e.sim, 20)], 'hit')[0]!;
    expect(h.damage).toBe(Math.round(KIT.elementQDamage * EVOLUTION_DAMAGE_MULT));
    expect(h.crit).toBeUndefined();
  });
  it('대지 처형(돌진 직후 평타)도 ×2', () => {
    const e = arena(true, 'earth', 7.5);
    lowHp(e.sim, e.t);
    e.a.dashPath = { from: { x: 5.5, y: 5.5 }, to: { x: 8.5, y: 5.5 } };
    e.a.execUntilTick = e.sim.tick + 10;
    const ev = [...tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) }), ...run(e.sim, 5)];
    expect(ofType(ev, 'execution')).toHaveLength(1);
    const h = ofType(ev, 'hit')[0]!;
    expect(h.damage).toBe(Math.round(Math.round(KIT.elementQDamage * 2) * EVOLUTION_DAMAGE_MULT));
  });
  it('수풀 Q: 은신 2.5초(안 한 파이터는 2초)', () => {
    const e = arena(true, 'grass');
    tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) });
    expect(e.a.stealthUntilTick).toBe(e.sim.tick + secToTicks(KIT.grass.stealthSec + 0.5));
    const n = arena(false, 'grass');
    tick(n.sim, { [n.a.id]: attack({ x: 1, y: 0 }) });
    expect(n.a.stealthUntilTick).toBe(n.sim.tick + secToTicks(KIT.grass.stealthSec));
  });
  it('물 Q: 속박 1.5초(안 한 파이터는 1초), 이어서 같은 둔화', () => {
    const e = arena(true, 'water');
    tick(e.sim, { [e.a.id]: attack({ x: 1, y: 0 }) });
    runUntil(e.sim, () => e.t.rootedUntilTick !== undefined, 60);
    const hit = e.sim.tick;
    expect(e.t.rootedUntilTick).toBe(hit + secToTicks(KIT.water.rootSec + 0.5));
    expect(e.t.slowedUntilTick).toBe(e.t.rootedUntilTick! + secToTicks(KIT.water.slowSec));
    const n = arena(false, 'water');
    tick(n.sim, { [n.a.id]: attack({ x: 1, y: 0 }) });
    runUntil(n.sim, () => n.t.rootedUntilTick !== undefined, 60);
    expect(n.t.rootedUntilTick).toBe(n.sim.tick + secToTicks(KIT.water.rootSec));
  });
  it('공용 함수는 다른 파이터·미진화에는 원래 값', () => {
    const ev = { fighterId: 'karia' as const, evolved: true };
    expect(effectiveEarth(ev, KIT.earth).bonus).toBe(1);
    expect(effectiveEarth({ fighterId: 'karia' }, KIT.earth)).toBe(KIT.earth);
    expect(effectiveEarth({ fighterId: 'rivet', evolved: true }, KIT.earth)).toBe(KIT.earth);
    expect(effectiveStealthSec(ev, 2)).toBe(2.5);
    expect(effectiveStealthSec({ fighterId: 'karia' }, 2)).toBe(2);
    expect(effectiveRootSec(ev, 1)).toBe(1.5);
    expect(effectiveRootSec({ fighterId: 'karia' }, 1)).toBe(1);
  });
});

describe('진화 안 함 회귀: 6파이터의 한 판은 진화 필드만 다르면 같은 결과', () => {
  const ids: FighterId[] = ['grizzle', 'prism', 'reaper', 'fister', 'chainer', 'karia'];
  const play = (evolved: boolean) => {
    const sim = makeSim(
      testMap(24, 11),
      ids.flatMap((id, i) => [{ id, team: 0 as const, spawnIndex: i, evolved }, { id: 'boulder' as const, team: 1 as const, spawnIndex: i }]),
      { dummies: false, seed: 11 },
    );
    const log: string[] = [];
    for (let i = 0; i < 300; i++) {
      const inputs: Record<number, FighterInput> = {};
      for (const f of fighters(sim)) {
        const dir = { x: Math.cos(i * 0.11 + f.id), y: Math.sin(i * 0.11 + f.id) };
        inputs[f.id] = i % 7 === 0 ? attack(dir, dir) : i % 11 === 0 ? { move: dir, skill: { aim: dir } } : { move: dir };
        if (f.superCharge >= 1 && i % 5 === 0) inputs[f.id] = superIn(dir, dir);
      }
      log.push(JSON.stringify(tick(sim, inputs)));
    }
    return { log, sim };
  };

  it('결정성: 진화 상태 두 번 돌려도 같다', () => {
    expect(play(true).log).toEqual(play(true).log);
  });
  it('스모크: 값이 유한하다', () => {
    for (const f of fighters(play(true).sim)) expect(Number.isFinite(f.pos.x + f.pos.y + f.hp + f.ammo)).toBe(true);
  });
  it('진화하지 않은 판에는 새 사건·필드가 전혀 없다', () => {
    const { log, sim } = play(false);
    for (const l of log) expect(l).not.toMatch(/"type":"(speedBoost|fisterLand|bounceBoost)"/);
    for (const f of fighters(sim)) {
      expect(f.speedBoostUntilTick).toBeUndefined();
      expect(f.evolved).toBeUndefined();
    }
    for (const p of sim.projectiles) expect(p.bouncedBoost).toBeUndefined();
  });
  it('수치 상수가 문서와 같다', () => {
    expect(EVOLUTION_ABILITY.grizzle).toEqual({ sec: 3, moveSpeedMult: 1.2 });
    expect(EVOLUTION_ABILITY.prism.bounceDamageMult).toBe(1.5);
    expect(EVOLUTION_ABILITY.reaper.healOnKill).toBe(2000);
    expect(EVOLUTION_ABILITY.fister).toEqual({ landRadius: 1, landDamage: 900 });
    expect(EVOLUTION_ABILITY.chainer.skillCooldown).toBe(5);
    expect(EVOLUTION_ABILITY.karia).toEqual({ earthMult: 2, grassStealthBonusSec: 0.5, waterRootBonusSec: 0.5 });
  });
});
