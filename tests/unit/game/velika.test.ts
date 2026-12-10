import { isHittable } from '../../../src/game/status';
import { describe, expect, it } from 'vitest';
import { getFighter, hasMobilitySkill, hasSkillButton } from '../../../src/data/fighters';
import { EVOLUTION_ABILITY } from '../../../src/data/evolution';
import { powerMult } from '../../../src/data/power';
import { secToTicks } from '../../../src/game/rules';
import { Sim } from '../../../src/game/sim';
import type { Aim, Fighter, FighterInput } from '../../../src/game/types';
import { fighters, makeSim, ofType, run, runUntil, testMap, tick } from './helpers';

const V = getFighter('velika');
const KIT = V.hookKit!;
const ST = KIT.strike;
const A = V.attack;

type Foe = 'rivet' | 'boulder' | 'reaper';
interface Opts {
  marks?: Array<[number, number, string]>;
  foes?: Array<{ id?: Foe; x: number; y: number; evolved?: boolean }>;
  power?: number;
  evolved?: boolean;
  me?: { x: number; y: number };
}

/** 20×11 맵. VELIKA(팀0)는 (5.5, 5.5), 상대(팀1)는 지정 위치에 가만히 둔다 */
const arena = (o: Opts = {}) => {
  const foes = o.foes ?? [{ x: 17.5, y: 5.5 }];
  const sim = makeSim(
    testMap(20, 11, o.marks ?? []),
    [
      { id: 'velika', team: 0, ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) },
      ...foes.map((f) => ({ id: (f.id ?? 'boulder') as Foe, team: 1 as const, ...(f.evolved ? { evolved: true } : {}) })),
    ],
    { dummies: false },
  );
  const [me, ...others] = fighters(sim);
  me!.pos = o.me ?? { x: 5.5, y: 5.5 };
  others.forEach((u, i) => (u.pos = { x: foes[i]!.x, y: foes[i]!.y }));
  return { sim, me: me!, foes: others };
};

const polar = (deg: number): Aim => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });
const E = (aim?: Aim): FighterInput => ({ move: { x: 0, y: 0 }, skill: { aim: aim ?? null } });
const W = (aim?: Aim): FighterInput => ({ move: { x: 0, y: 0 }, attack: { aim: aim ?? null } });
const R = (aim?: Aim): FighterInput => ({ move: { x: 0, y: 0 }, super: { aim: aim ?? null } });
/** 평타(W) 누름 + 선딜(windupSec)까지 진행하고 모은 사건 */
const sweep = (ctx: { sim: Sim; me: Fighter }, aim: Aim = polar(0)) => {
  const ev = tick(ctx.sim, { [ctx.me.id]: W(aim) });
  ev.push(...run(ctx.sim, secToTicks(A.windupSec!)));
  return ev;
};
const attached = (sim: Sim, f: Fighter) => (f.hookAttachedUntilTick ?? 0) > sim.tick;

/** 오른쪽 벽(5칸 앞 단단한 벽)에 갈고리를 걸어 붙을 때까지. 벽 타일 (10, 5) */
const hookToWall = (ctx: ReturnType<typeof arena>) => {
  const ev = tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
  ev.push(...runUntil(ctx.sim, () => attached(ctx.sim, ctx.me), 80));
  return ev;
};
const wallArena = (o: Opts = {}) => arena({ ...o, marks: [[8, 5, '#'], ...(o.marks ?? [])], me: { x: 5.5, y: 5.5 } });

describe('VELIKA 데이터', () => {
  it('체력 3500(11레벨 7000), 이동 2.45, 결투사형, 파이터형 분류, 스킬 버튼·이동기', () => {
    expect(V.hp).toBe(3500);
    expect(Math.round(V.hp * powerMult(11))).toBe(7000);
    expect(V.moveSpeed).toBe(2.45);
    expect(V.role).toBe('duelist');
    expect(V.group).toBe('fighter');
    expect(hasMobilitySkill(V)).toBe(true);
    expect(hasSkillButton(V)).toBe(true);
    expect(A.damage).toBe(750); // 11레벨 1500
    expect(A.outerDamage).toBe(1000); // 11레벨 2000
    expect(A.outerFrom).toBe(2.2);
    expect(A.range).toBe(3);
    expect(A.spreadDeg).toBe(120);
    expect(KIT.hookRange).toBe(4);
    expect(V.super.range).toBe(3);
    expect(V.super.cage!.lockRadius).toBe(2);
    expect(KIT.dashDamage).toBe(625); // E2 충돌 피해는 그대로(1250)
    expect(A.ammo).toBe(3);
    expect(KIT.dashDamage).toBe(625);
    expect(ST.q1Damage).toBe(450); // 11레벨 900(2.4.1: 1800 → 900)
    expect(ST.q2Mult).toBe(2); // Q2 = Q1×2 = 11레벨 1800(+ 최대 체력 10%)
    expect(EVOLUTION_ABILITY.velika).toEqual({ e2StunSec: 1.25, rTargetBonus: 0.25 });
  });
});

describe('근접 바깥 고리', () => {
  it('안쪽(2.2 미만)은 750, 바깥(2.2 이상)은 1000 + 둔화 30%, 바깥 실피해의 30% 회복', () => {
    const ctx = arena({ foes: [{ x: 7.0, y: 5.5 }, { id: 'rivet', x: 7.9, y: 5.5 }] });
    const [inner, outer] = ctx.foes;
    ctx.me.hp = 1000;
    const ev = sweep(ctx);
    const hits = ofType(ev, 'hit');
    expect(hits.find((h) => h.targetId === inner!.id)!.damage).toBe(A.damage);
    expect(hits.find((h) => h.targetId === outer!.id)!.damage).toBe(A.outerDamage);
    expect(ctx.me.hp).toBe(1000 + Math.round(A.outerDamage! * A.lifestealOuter!));
    expect(inner!.slowedUntilTick ?? 0).toBeLessThanOrEqual(ctx.sim.tick);
    expect((outer!.slowedUntilTick ?? 0) > ctx.sim.tick).toBe(true);
  });

  it('안쪽만 맞히면 회복·둔화 없음', () => {
    const ctx = arena({ foes: [{ x: 6.8, y: 5.5 }] });
    ctx.me.hp = 1000;
    sweep(ctx);
    expect(ctx.me.hp).toBe(1000);
    expect(ctx.foes[0]!.slowedUntilTick ?? 0).toBeLessThanOrEqual(ctx.sim.tick);
  });

  it('회복은 실제로 들어간 피해만(남은 체력 이상은 제외), 최대 체력을 넘지 않는다', () => {
    const ctx = arena({ foes: [{ x: 7.9, y: 5.5 }] });
    ctx.foes[0]!.hp = 100;
    ctx.me.hp = ctx.me.maxHp - 10;
    sweep(ctx);
    expect(ctx.me.hp).toBe(ctx.me.maxHp);
    const c2 = arena({ foes: [{ x: 7.9, y: 5.5 }] });
    c2.foes[0]!.hp = 100;
    c2.me.hp = 1000;
    // 선딜 동안 대상이 자연 회복하므로 판정 직전에 체력을 다시 100으로 맞춘다
    const ev2 = tick(c2.sim, { [c2.me.id]: W(polar(0)) });
    run(c2.sim, secToTicks(A.windupSec!) - 1);
    c2.foes[0]!.hp = 100;
    ev2.push(...run(c2.sim, 1));
    const heals = ofType(ev2, 'heal').filter((h) => h.targetId === c2.me.id);
    expect(heals[0]!.amount).toBe(Math.round(100 * A.lifestealOuter!));
  });

  it('바깥 고리에 맞은 적이 여럿이면 합산해서 회복', () => {
    const ctx = arena({ foes: [{ x: 7.9, y: 5.5 }, { x: 7.9, y: 6.1 }] });
    ctx.me.hp = 1000;
    sweep(ctx);
    expect(ctx.me.hp).toBe(1000 + Math.round(A.outerDamage! * 2 * A.lifestealOuter!));
  });
});

describe('E1 갈고리', () => {
  it('사거리 3칸 안의 벽에 붙고, 끌려가서 벽 앞에서 2초 붙어 있는다', () => {
    const ctx = wallArena();
    const ev = hookToWall(ctx);
    expect(ofType(ev, 'hookLaunch')[0]!.hit).toBe(true);
    expect(ofType(ev, 'hookAttach')).toHaveLength(1);
    expect(ofType(ev, 'hookPull')).toHaveLength(1);
    expect(ctx.me.pos.x).toBeLessThan(8);
    expect(ctx.me.pos.x).toBeGreaterThan(7);
    const left = (ctx.me.hookAttachedUntilTick ?? 0) - ctx.sim.tick;
    expect(left).toBeGreaterThan(secToTicks(KIT.attachSec) - 3);
    // 붙은 동안 이동 입력은 무시
    const p = { ...ctx.me.pos };
    run(ctx.sim, 5, { [ctx.me.id]: { move: { x: -1, y: 0 } } });
    expect(ctx.me.pos).toEqual(p);
  });

  it('사거리 밖의 벽은 헛스윙(쿨다운 3.5초)', () => {
    const ctx = arena({ marks: [[11, 5, '#']] });
    const ev = tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    expect(ofType(ev, 'hookLaunch')[0]!.hit).toBe(false);
    const end = runUntil(ctx.sim, () => !ctx.me.action, 60);
    const miss = ofType(end, 'hookEnd')[0]!;
    expect(miss.reason).toBe('miss');
    expect(ctx.me.hookReadyTick! - ctx.sim.tick).toBeGreaterThanOrEqual(secToTicks(KIT.missCooldown) - 2);
    // 쿨다운 중 재사용 불가
    const again = tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    expect(ofType(again, 'hookLaunch')).toHaveLength(0);
  });

  it('적은 갈고리가 그냥 통과한다(적 뒤 벽에 붙는다)', () => {
    const ctx = wallArena({ foes: [{ x: 6.8, y: 5.5 }] });
    const ev = hookToWall(ctx);
    expect(ofType(ev, 'hookLaunch')[0]!.hit).toBe(true);
    expect(attached(ctx.sim, ctx.me)).toBe(true);
  });

  it('단단한 벽(HardWall)·맵 가장자리에도 붙고, 수풀·물에는 붙지 않는다', () => {
    const hard = arena({ me: { x: 17.5, y: 5.5 }, foes: [{ x: 3.5, y: 2.5 }] });
    expect(ofType(tick(hard.sim, { [hard.me.id]: E(polar(0)) }), 'hookLaunch')[0]!.hit).toBe(true);
    for (const ch of ['B', 'W']) {
      const c = arena({ marks: [[8, 5, ch]] });
      expect(ofType(tick(c.sim, { [c.me.id]: E(polar(0)) }), 'hookLaunch')[0]!.hit).toBe(false);
    }
  });

  it('끌려가는 중에는 기절·넉백이 와도 끝까지 끌려간다', () => {
    const ctx = wallArena();
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    runUntil(ctx.sim, () => ctx.me.action?.kind === 'pull', 40);
    expect(ctx.me.action?.kind).toBe('pull');
    ctx.me.stunnedUntilTick = ctx.sim.tick + 60;
    run(ctx.sim, 30);
    expect(attached(ctx.sim, ctx.me)).toBe(true);
    expect(ctx.me.pos.x).toBeGreaterThan(7);
  });

  it('붙은 뒤 E2 없이 2초가 지나면 끝나고 쿨다운 7초', () => {
    const ctx = wallArena();
    hookToWall(ctx);
    const ev = runUntil(ctx.sim, () => !attached(ctx.sim, ctx.me), 100);
    run(ctx.sim, 1);
    const end = ofType(ev, 'hookEnd').find((e) => e.reason === 'timeout');
    expect(end).toBeTruthy();
    expect(ctx.me.hookReadyTick! - ctx.sim.tick).toBeGreaterThan(secToTicks(KIT.skillCooldown) - 5);
  });
});

describe('E2 벽 뚫고 돌진', () => {
  it('벽을 뚫고 기본 2칸, ±10° 안 적이 5칸 안에 있으면 4칸', () => {
    const base = wallArena();
    hookToWall(base);
    const x0 = base.me.pos.x;
    const ev = tick(base.sim, { [base.me.id]: E(polar(0)) });
    expect(ofType(ev, 'velikaDash')[0]!.locked).toBe(false);
    runUntil(base.sim, () => !base.me.action, 60);
    expect(base.me.pos.x - x0).toBeGreaterThan(KIT.dashRange - 0.3);
    expect(base.me.pos.x - x0).toBeLessThan(KIT.dashRange + 0.3);

    const lock = wallArena({ foes: [{ x: 11.5, y: 5.5 + Math.tan((9 * Math.PI) / 180) * 4 }] });
    hookToWall(lock);
    const y0 = lock.me.pos.x;
    const e2 = tick(lock.sim, { [lock.me.id]: E(polar(0)) });
    expect(ofType(e2, 'velikaDash')[0]!.locked).toBe(true);
    runUntil(lock.sim, () => !lock.me.action || lock.me.action.kind !== 'hookDash', 60);
    expect(lock.me.pos.x - y0).toBeGreaterThan(KIT.dashRange + 0.3); // 적 앞에서 멈추므로 4칸 전체는 아니다
    // 10° 밖이면 잠금 아님
    const out = wallArena({ foes: [{ x: 11.5, y: 5.5 + Math.tan((14 * Math.PI) / 180) * 4 }] });
    hookToWall(out);
    expect(ofType(tick(out.sim, { [out.me.id]: E(polar(0)) }), 'velikaDash')[0]!.locked).toBe(false);
  });

  it('닿은 적 625 피해 + 기절 0.75초(진화 1.25초), 한 번만', () => {
    for (const evolved of [false, true]) {
      const ctx = wallArena({ evolved, foes: [{ x: 9.5, y: 5.5 }] });
      hookToWall(ctx);
      const ev = tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
      ev.push(...runUntil(ctx.sim, () => ctx.me.action?.kind !== 'hookDash', 60));
      const hits = ofType(ev, 'hit').filter((h) => h.sourceId === ctx.me.id);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.damage).toBe(Math.round(KIT.dashDamage * (evolved ? 1.1 : 1)));
      const stunSec = evolved ? EVOLUTION_ABILITY.velika.e2StunSec : KIT.stunSec;
      const left = (ctx.foes[0]!.stunnedUntilTick ?? 0) - ctx.sim.tick;
      expect(left).toBeGreaterThan(secToTicks(stunSec) - 6);
      expect(left).toBeLessThanOrEqual(secToTicks(stunSec));
    }
  });

  it('돌진이 끝났을 때 벽 안이면 빈 곳으로 보정된다', () => {
    const ctx = wallArena({ marks: [[9, 5, '#'], [10, 5, '#']] });
    hookToWall(ctx);
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    runUntil(ctx.sim, () => ctx.me.action?.kind !== 'hookDash', 60);
    run(ctx.sim, 2);
    expect(ctx.sim.grid.blocksMovement(Math.floor(ctx.me.pos.x), Math.floor(ctx.me.pos.y))).toBe(false);
  });

  it('E 쿨다운 7초는 돌진이 끝난 뒤부터 센다', () => {
    const ctx = wallArena();
    hookToWall(ctx);
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    runUntil(ctx.sim, () => ctx.me.action?.kind !== 'hookDash', 60);
    const left = ctx.me.hookReadyTick! - ctx.sim.tick;
    expect(left).toBeGreaterThan(secToTicks(KIT.skillCooldown) - 3);
  });
});

describe('강화 평타 Q1·Q2 (단일 대상 발차기)', () => {
  const empowered = (o: Opts = {}) => {
    const ctx = wallArena(o);
    hookToWall(ctx);
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    runUntil(ctx.sim, () => ctx.me.action?.kind !== 'hookDash', 60);
    return ctx;
  };
  /** 적을 몸 가장자리 간격 gap으로 붙여 둔다 */
  const near = (ctx: ReturnType<typeof arena>, foe: Fighter, gap = 0.3) => {
    foe.pos = { x: ctx.me.pos.x + ctx.me.radius + foe.radius + gap, y: ctx.me.pos.y };
  };

  it('E2 시작 후 5초·2회: Q1 900 → Q2 = Q1×1.5 + 대상 최대 체력 10%(치명타 표시), 이후 소진', () => {
    const ctx = empowered();
    expect(ctx.me.empowerLeft).toBe(ST.uses);
    const foe = ctx.foes[0]!;
    near(ctx, foe);
    const q1 = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(q1, 'velikaKick')[0]).toMatchObject({ targetId: foe.id, strike: 1 });
    expect(ofType(q1, 'melee')).toHaveLength(0);
    expect(ofType(q1, 'hit')[0]!.damage).toBe(ST.q1Damage);
    expect(ofType(q1, 'hit')[0]!.crit).toBeUndefined();
    run(ctx.sim, secToTicks(ST.recoverSec) + 1);
    const q2 = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(q2, 'velikaKick')[0]!.strike).toBe(2);
    const h = ofType(q2, 'hit')[0]!;
    expect(h.crit).toBe(true);
    expect(ST.q2MaxHpRatio).toBe(0.1);
    expect(h.damage).toBe(Math.round(ST.q1Damage * ST.q2Mult) + Math.round(foe.maxHp * ST.q2MaxHpRatio));
    expect(ctx.me.empowerLeft ?? 0).toBe(0);
    run(ctx.sim, secToTicks(ST.recoverSec) + 1);
    const norm = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(norm, 'velikaKick')).toHaveLength(0);
    expect(ofType(norm, 'velikaSweepWarn')).toHaveLength(1);
  });

  it('사거리는 몸 가장자리 간격 0.5: 0.45는 맞고 0.55는 불발(횟수 유지), 단일 대상·가장 가까운 적', () => {
    const ctx = empowered({ foes: [{ x: 17.5, y: 1.5 }, { x: 17.5, y: 9.5 }] });
    const [a, b] = ctx.foes;
    near(ctx, a!, ST.kickRange + 0.05);
    b!.pos = { x: ctx.me.pos.x, y: ctx.me.pos.y + ctx.me.radius + b!.radius + 0.1 };
    const miss = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(miss, 'velikaKick')[0]!.targetId).toBe(b!.id); // b가 더 가깝다
    run(ctx.sim, secToTicks(ST.recoverSec) + 1);
    // 이제 a만 0.55 거리 → 불발, 횟수 유지
    b!.pos = { x: 17.5, y: 9.5 };
    near(ctx, a!, ST.kickRange + 0.05);
    const left = ctx.me.empowerLeft;
    const none = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(none, 'velikaKick')).toHaveLength(0);
    expect(ofType(none, 'hit')).toHaveLength(0);
    expect(ctx.me.empowerLeft).toBe(left);
    near(ctx, a!, ST.kickRange - 0.05);
    const ok = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(ok, 'velikaKick')[0]!.targetId).toBe(a!.id);
    expect(ofType(ok, 'hit')).toHaveLength(1);
  });

  it('5초가 지나면 강화가 사라진다', () => {
    const ctx = empowered();
    run(ctx.sim, secToTicks(ST.windowSec) + 2);
    expect(ctx.me.empowerLeft ?? 0).toBe(0);
  });

  it('Q2의 비례분은 레벨 배율이 없고, 진화 공격자는 ×1.1', () => {
    const lv = empowered({ power: 11 });
    const foe = lv.foes[0]!;
    near(lv, foe);
    tick(lv.sim, { [lv.me.id]: W(polar(0)) });
    run(lv.sim, secToTicks(ST.recoverSec) + 1);
    const h = ofType(tick(lv.sim, { [lv.me.id]: W(polar(0)) }), 'hit')[0]!;
    expect(h.damage).toBe(Math.round(ST.q1Damage * ST.q2Mult * powerMult(11)) + Math.round(foe.maxHp * ST.q2MaxHpRatio));

    const ev = empowered({ evolved: true });
    const f2 = ev.foes[0]!;
    near(ev, f2);
    tick(ev.sim, { [ev.me.id]: W(polar(0)) });
    run(ev.sim, secToTicks(ST.recoverSec) + 1);
    const h2 = ofType(tick(ev.sim, { [ev.me.id]: W(polar(0)) }), 'hit')[0]!;
    const plain = Math.round(ST.q1Damage * ST.q2Mult) + Math.round(f2.maxHp * ST.q2MaxHpRatio);
    expect(h2.damage).toBe(Math.round(plain * 1.1));
  });
});

describe('평타(W) 선딜 0.3초 텔레그래프', () => {
  it('누르면 velikaSweepWarn(범위 표시), 0.3초 뒤에 판정(melee), 탄창은 누른 순간 소모', () => {
    const ctx = arena({ foes: [{ x: 7.9, y: 5.5 }] });
    const start = ctx.sim.tick;
    const ev = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    const warn = ofType(ev, 'velikaSweepWarn');
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({ unitId: ctx.me.id, range: A.range, arc: A.spreadDeg, outerFrom: A.outerFrom, from: { x: 5.5, y: 5.5 } });
    expect(warn[0]!.fireTick - warn[0]!.startTick).toBe(secToTicks(A.windupSec!));
    expect(ctx.me.ammo).toBe(A.ammo - 1);
    expect(ofType(ev, 'hit')).toHaveLength(0);
    const rest = run(ctx.sim, secToTicks(A.windupSec!) - 1);
    expect(ofType(rest, 'melee')).toHaveLength(0);
    expect(ofType(rest, 'hit')).toHaveLength(0);
    const fire = run(ctx.sim, 1);
    expect(ofType(fire, 'melee')).toHaveLength(1);
    expect(ofType(fire, 'hit')).toHaveLength(1);
    expect(ctx.sim.tick - start).toBe(secToTicks(A.windupSec!) + 1);
  });

  it('선딜 중 판정 위치가 시전자를 따라온다(방향은 누른 순간 그대로)', () => {
    // 누른 자리(5.5,5.5)에서는 적(8.4,5.5, 2.9칸)이 닿지만, 선딜 중 뒤로 물러나면 판정 위치가 같이 물러나 빗나간다
    const ctx = arena({ foes: [{ x: 8.4, y: 5.5 }] });
    tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    const w = run(ctx.sim, secToTicks(A.windupSec!), { [ctx.me.id]: { move: { x: -1, y: 0 } } });
    expect(ctx.me.pos.x).toBeLessThan(5.5);
    expect(ofType(w, 'hit')).toHaveLength(0);
    expect(ofType(w, 'melee')[0]!.dir).toBe(0);
  });

  it('선딜 중 앞으로 다가가면 판정 시점 위치 기준으로 맞고, Fighter.sweep.from이 시전자를 따라간다', () => {
    const ctx = arena({ foes: [{ x: 9.0, y: 5.5 }] }); // 누른 자리에서는 3.5칸(사거리 3 밖)
    tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    const mid = run(ctx.sim, 3, { [ctx.me.id]: { move: { x: 1, y: 0 } } });
    expect(mid).toBeDefined();
    expect(ctx.me.sweep!.from.x).toBeGreaterThan(5.5);
    expect(ctx.me.sweep!.dir).toBe(0);
    const w = run(ctx.sim, secToTicks(A.windupSec!), { [ctx.me.id]: { move: { x: 1, y: 0 } } });
    expect(ofType(w, 'hit')).toHaveLength(1);
  });

  it('선딜 중 기절하면 취소(탄창은 소모된 채)', () => {
    const ctx = arena({ foes: [{ x: 7.9, y: 5.5 }] });
    tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    run(ctx.sim, 3);
    ctx.me.stunnedUntilTick = ctx.sim.tick + 40;
    const ev = run(ctx.sim, secToTicks(A.windupSec!) + 5);
    expect(ofType(ev, 'melee')).toHaveLength(0);
    expect(ofType(ev, 'hit')).toHaveLength(0);
    expect(ctx.me.sweep).toBeUndefined();
    expect(ctx.me.ammo).toBeLessThan(A.ammo);
  });
});

describe('E2 돌진 중·벽에 붙은 중 평타(W)', () => {
  it('돌진 중 W를 눌러도 즉시 나가고(강화 Q1 발차기) 돌진은 끊기지 않는다', () => {
    const ctx = wallArena({ foes: [{ x: 14.5, y: 5.5 }] });
    hookToWall(ctx);
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    expect(ctx.me.action?.kind).toBe('hookDash');
    const x0 = ctx.me.pos.x;
    const foe = ctx.foes[0]!;
    foe.pos = { x: ctx.me.pos.x, y: ctx.me.pos.y + ctx.me.radius + foe.radius + 0.3 }; // 벽 맞은편이 아닌 옆
    const ev = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(ev, 'velikaKick')).toHaveLength(1);
    expect(ofType(ev, 'velikaKick')[0]!.strike).toBe(1);
    expect(ctx.me.action?.kind).toBe('hookDash');
    expect(ctx.me.pos.x).toBeGreaterThan(x0);
    runUntil(ctx.sim, () => ctx.me.action?.kind !== 'hookDash', 60);
    expect(ctx.me.pos.x - x0).toBeGreaterThan(KIT.dashRange - 0.5);
  });

  it('돌진 중 W(일반 평타)도 즉시 시작되고 돌진은 끊기지 않는다', () => {
    const ctx = wallArena();
    hookToWall(ctx);
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    ctx.me.empowerLeft = undefined; // 강화 없이: 일반 평타 선딜
    const ev = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(ev, 'velikaSweepWarn')).toHaveLength(1);
    expect(ctx.me.action?.kind).toBe('hookDash');
  });

  it('벽에 붙어 있는 동안에도 평타가 나가고 붙은 상태는 유지된다', () => {
    const ctx = wallArena();
    hookToWall(ctx);
    const ev = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(ev, 'velikaSweepWarn')).toHaveLength(1);
    expect(attached(ctx.sim, ctx.me)).toBe(true);
    expect(ctx.me.ammo).toBe(A.ammo - 1);
    const fire = run(ctx.sim, secToTicks(A.windupSec!));
    expect(ofType(fire, 'melee')).toHaveLength(1);
    expect(attached(ctx.sim, ctx.me)).toBe(true);
  });

  it('E2 돌진 속도는 15타일/초(요청: 75%)', () => {
    expect(KIT.dashSpeed).toBe(15);
    const ctx = wallArena();
    hookToWall(ctx);
    const x0 = ctx.me.pos.x;
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    run(ctx.sim, 1);
    expect(ctx.me.pos.x - x0).toBeCloseTo(15 / 30, 5);
  });
});

describe('R 구속 영역', () => {
  const cast = (ctx: ReturnType<typeof arena>, aim?: Aim) => {
    const ev = tick(ctx.sim, { [ctx.me.id]: R(aim) });
    ctx.me.superCharge = ctx.me.superCharge;
    return ev;
  };
  const ready = (o: Opts = {}) => {
    const ctx = arena({ foes: [{ x: 7.5, y: 5.5 }], ...o });
    ctx.me.superCharge = 1;
    return ctx;
  };

  it('락온 대상이 없으면 취소(충전 유지)', () => {
    const ctx = arena({ foes: [{ x: 9.5, y: 5.5 }] }); // 4칸 > 사거리 3
    ctx.me.superCharge = 1;
    const ev = cast(ctx, polar(0));
    expect(ofType(ev, 'cageLeap')).toHaveLength(0);
    expect(ctx.me.superCharge).toBe(1);
  });

  it('도약 후 영역이 서고 대상은 영역 밖으로 못 나간다, 4초 뒤 사라진다', () => {
    const ctx = ready();
    const foe = ctx.foes[0]!;
    const ev = cast(ctx, { x: 2 / V.super.range, y: 0 });
    expect(ofType(ev, 'cageLeap')[0]!.targetId).toBe(foe.id);
    const placed = ofType(runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30), 'cagePlaced');
    expect(placed).toHaveLength(1);
    const c = ctx.sim.cages[0]!;
    expect(c.apothem).toBe(V.super.cage!.innerRadius);
    // 대상이 영역 밖으로 달아나려 해도 막힌다
    const edge = c.apothem - foe.radius;
    run(ctx.sim, 30, { [foe.id]: { move: { x: 1, y: 0 } } });
    expect(Math.abs(foe.pos.x - c.pos.x)).toBeLessThanOrEqual(edge + 1e-6);
    expect(Math.abs(foe.pos.y - c.pos.y)).toBeLessThanOrEqual(edge + 1e-6);
    const end = runUntil(ctx.sim, () => ctx.sim.cages.length === 0, secToTicks(V.super.cage!.durationSec) + 10);
    expect(ofType(end, 'cageEnd')[0]!.reason).toBe('time');
  });

  it('R 시전부터 내려찍기(착지)까지는 대상 지정 불가·피해 면역, 착지하면 풀린다', () => {
    const ctx = ready();
    cast(ctx, { x: 2 / V.super.range, y: 0 });
    expect(ctx.me.action?.kind).toBe('cageLeap');
    expect(isHittable(ctx.me)).toBe(false);
    const hp0 = ctx.me.hp;
    // 도약 중에 적이 때려도(평타 판정이 닿는 거리) 피해가 없다
    ctx.foes[0]!.pos = { x: ctx.me.pos.x + 0.8, y: ctx.me.pos.y };
    runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30);
    expect(ctx.me.hp).toBe(hp0);
    expect(ctx.me.action?.kind).not.toBe('cageLeap');
    expect(isHittable(ctx.me)).toBe(true);
  });

  it('대상이 죽으면 영역이 풀린다', () => {
    const ctx = ready();
    cast(ctx, { x: 2 / V.super.range, y: 0 });
    runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30);
    ctx.foes[0]!.hp = 1;
    ctx.foes[0]!.pos = { x: ctx.me.pos.x + 1.0, y: ctx.me.pos.y };
    const ev = run(ctx.sim, 3, { [ctx.me.id]: W(polar(0)) });
    expect(ctx.foes[0]!.alive).toBe(false);
    expect(ofType(ev, 'cageEnd')[0]!.reason).toBe('targetDead');
    expect(ctx.sim.cages).toHaveLength(0);
  });

  it('시전자가 영역 밖으로 나가면 풀린다', () => {
    const ctx = ready();
    cast(ctx, { x: 2 / V.super.range, y: 0 });
    runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30);
    ctx.me.pos = { x: ctx.me.pos.x - 6, y: ctx.me.pos.y };
    const ev = run(ctx.sim, 2);
    expect(ofType(ev, 'cageEnd')[0]!.reason).toBe('ownerLeft');
    expect(ctx.sim.cages).toHaveLength(0);
    expect(ctx.me.cageQ2).toBeFalsy();
  });

  it('R 직후 다음 평타 1회는 Q2(치명타), 그 다음은 일반 평타', () => {
    const ctx = ready();
    const foe = ctx.foes[0]!;
    cast(ctx, { x: 2 / V.super.range, y: 0 });
    runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30);
    expect(ctx.me.cageQ2).toBe(true);
    foe.pos = { x: ctx.me.pos.x + ctx.me.radius + foe.radius + 0.2, y: ctx.me.pos.y };
    const ev = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    const h = ofType(ev, 'hit').find((x) => x.targetId === foe.id)!;
    expect(h.crit).toBe(true);
    expect(ofType(ev, 'velikaKick')[0]!.strike).toBe(2);
    expect(ctx.me.cageQ2).toBeFalsy();
    run(ctx.sim, secToTicks(ST.recoverSec) + 1);
    const n = tick(ctx.sim, { [ctx.me.id]: W(polar(0)) });
    expect(ofType(n, 'velikaKick')).toHaveLength(0);
    expect(ofType(n, 'velikaSweepWarn')).toHaveLength(1);
  });

  it('영역 안 대상에게 진화 VELIKA는 피해 +25%(rTargetBonus)', () => {
    const ctx = ready({ evolved: true });
    const foe = ctx.foes[0]!;
    cast(ctx, { x: 2 / V.super.range, y: 0 });
    runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30);
    ctx.me.cageQ2 = undefined;
    ctx.me.nextAttackTick = 0;
    foe.pos = { x: ctx.me.pos.x + 1.0, y: ctx.me.pos.y };
    const h = ofType(sweep(ctx), 'hit').find((x) => x.targetId === foe.id)!;
    expect(h.damage).toBe(Math.round(A.damage * 1.1 * (1 + EVOLUTION_ABILITY.velika.rTargetBonus)));
  });
});

describe('R 영역 통과 규칙', () => {
  it('락온 대상만 못 나가고, 다른 적·아군·시전자는 자유롭게 드나든다', () => {
    const ctx = arena({ foes: [{ x: 7.5, y: 5.5 }, { x: 7.5, y: 8.5 }] });
    ctx.me.superCharge = 1;
    tick(ctx.sim, { [ctx.me.id]: R({ x: 2 / V.super.range, y: 0 }) });
    runUntil(ctx.sim, () => ctx.sim.cages.length > 0, 30);
    const c = ctx.sim.cages[0]!;
    const [locked, other] = ctx.foes;
    expect(c.targetId).toBe(locked!.id);
    // 다른 적: 영역 안으로 들어오고 밖으로 나가는 이동이 막히지 않는다
    other!.pos = { x: c.pos.x + c.apothem + 1.5, y: c.pos.y + 2.0 };
    run(ctx.sim, 45, { [other!.id]: { move: { x: -1, y: 0 } } });
    expect(other!.pos.x).toBeLessThan(c.pos.x + c.apothem - 0.1); // 안으로 들어왔다
    run(ctx.sim, 90, { [other!.id]: { move: { x: -1, y: 0 } } });
    expect(other!.pos.x).toBeLessThan(c.pos.x - c.apothem); // 반대편 밖으로 나갔다
    // 시전자도 영역 안을 지나 밖으로 나가면 영역이 풀릴 뿐 막히지 않는다
    const before = ctx.me.pos.x;
    run(ctx.sim, 10, { [ctx.me.id]: { move: { x: -1, y: 0 } } });
    expect(ctx.me.pos.x).toBeLessThan(before);
  });
});

describe('CHAINER가 복사한 R', () => {
  it('영역을 세운다', () => {
    const sim = makeSim(testMap(20, 11), [{ id: 'chainer', team: 0 }, { id: 'boulder', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim);
    me!.pos = { x: 5.5, y: 5.5 };
    foe!.pos = { x: 7.5, y: 5.5 };
    me!.copiedSuperId = 'velika';
    me!.copiedSuperExpiresTick = 9999;
    me!.superCharge = 1;
    tick(sim, { [me!.id]: R({ x: 2 / V.super.range, y: 0 }) });
    runUntil(sim, () => sim.cages.length > 0, 30);
    expect(sim.cages).toHaveLength(1);
    expect(sim.cages[0]!.superSourceId).toBe('velika');
  });
});

describe('결정성·레벨', () => {
  it('같은 입력이면 같은 결과', () => {
    const play = () => {
      const ctx = wallArena({ foes: [{ x: 12.5, y: 5.5 }] });
      const log: unknown[] = [];
      for (let i = 0; i < 240; i++) {
        const inp = i === 1 || i === 40 ? E(polar(0)) : i % 9 === 0 ? W(polar(0)) : i === 120 ? R(polar(0)) : { move: { x: 0, y: 0 } };
        log.push(tick(ctx.sim, { [ctx.me.id]: inp }));
      }
      return JSON.stringify([log, ctx.me.pos, ctx.foes[0]!.hp]);
    };
    expect(play()).toBe(play());
  });

  it('11레벨은 피해 ×2', () => {
    const ctx = arena({ power: 11, foes: [{ x: 7.9, y: 5.5 }] });
    const h = ofType(sweep(ctx), 'hit')[0]!;
    expect(h.damage).toBe(Math.round(A.outerDamage! * powerMult(11)));
  });
});

describe('2.4.1 조정: E1 4칸, E2 첫 적 앞 정지, 부채꼴 120°·3.0, R 3칸', () => {
  it('E1 갈고리 사거리 4칸: 3.5칸 앞 벽에도 붙는다', () => {
    const ctx = arena({ marks: [[9, 5, '#']], foes: [{ x: 18.5, y: 1.5 }] }); // 벽 x=9..10, 몸 앞면까지 약 3.1칸
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    runUntil(ctx.sim, () => attached(ctx.sim, ctx.me), 80);
    expect(attached(ctx.sim, ctx.me)).toBe(true);
  });

  it('E1은 4칸 밖 벽에는 못 붙는다(헛스윙)', () => {
    const ctx = arena({ marks: [[11, 5, '#']], foes: [{ x: 18.5, y: 1.5 }] });
    tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    run(ctx.sim, 40);
    expect(attached(ctx.sim, ctx.me)).toBe(false);
  });

  it('E2는 처음 닿은 적 바로 앞에서 멈추고 그 적만 맞는다(뒤의 적은 안 맞고, 벽은 계속 뚫는다)', () => {
    const ctx = wallArena({ foes: [{ x: 11.0, y: 5.5 }, { x: 11.9, y: 5.5 }] });
    hookToWall(ctx);
    const [a, b] = ctx.foes;
    const ev = tick(ctx.sim, { [ctx.me.id]: E(polar(0)) });
    ev.push(...runUntil(ctx.sim, () => ctx.me.action?.kind !== 'hookDash', 60));
    const hits = ofType(ev, 'hit').filter((h) => h.sourceId === ctx.me.id);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.targetId).toBe(a!.id);
    expect(hits[0]!.damage).toBe(KIT.dashDamage);
    expect(b!.hp).toBe(b!.maxHp);
    // 몸이 닿는 위치에 선다(중심 간격 = 두 몸 반지름 합)
    expect(Math.hypot(ctx.me.pos.x - a!.pos.x, ctx.me.pos.y - a!.pos.y)).toBeGreaterThanOrEqual(ctx.me.radius + a!.radius - 0.02);
    expect(Math.hypot(ctx.me.pos.x - a!.pos.x, ctx.me.pos.y - a!.pos.y)).toBeLessThan(ctx.me.radius + a!.radius + 0.4);
    expect((a!.stunnedUntilTick ?? 0) > ctx.sim.tick).toBe(true);
    expect(ctx.me.hookReadyTick).toBeGreaterThan(ctx.sim.tick);
    expect(ctx.me.empowerLeft).toBe(ST.uses);
  });

  it('부채꼴 120°·사거리 3.0: 60° 안·3.0 안은 맞고 60° 밖·3.0 밖은 안 맞는다', () => {
    const inArc = arena({ foes: [{ x: 5.5 + 2.4 * Math.cos(0.95), y: 5.5 + 2.4 * Math.sin(0.95) }] }); // 약 54°
    expect(ofType(sweep(inArc), 'hit')).toHaveLength(1);
    const outArc = arena({ foes: [{ x: 5.5 + 2.4 * Math.cos(1.4), y: 5.5 + 2.4 * Math.sin(1.4) }] }); // 약 80°(몸 크기 여유 밖)
    expect(ofType(sweep(outArc), 'hit')).toHaveLength(0);
    const far = arena({ foes: [{ x: 5.5 + 2.9, y: 5.5 }] });
    expect(ofType(sweep(far), 'hit')).toHaveLength(1);
    const tooFar = arena({ foes: [{ x: 5.5 + 4.2, y: 5.5 }] });
    expect(ofType(sweep(tooFar), 'hit')).toHaveLength(0);
  });

  it('외곽 고리 면적 비율: 3.0 기준 안쪽 반지름 2.2 → 바깥 약 46%', () => {
    expect(1 - (A.outerFrom! / A.range) ** 2).toBeCloseTo(0.46, 2);
  });

  it('R 사거리 3: 조준 최대 3칸, 대상 3.4칸 밖(몸 반지름 포함)이면 취소', () => {
    const ok = arena({ foes: [{ x: 5.5 + 3.3, y: 5.5 }] });
    ok.me.superCharge = 1;
    expect(ofType(tick(ok.sim, { [ok.me.id]: R(polar(0)) }), 'cageLeap')).toHaveLength(1);
    const no = arena({ foes: [{ x: 5.5 + 4.0, y: 5.5 }] });
    no.me.superCharge = 1;
    expect(ofType(tick(no.sim, { [no.me.id]: R(polar(0)) }), 'cageLeap')).toHaveLength(0);
    expect(no.me.superCharge).toBe(1);
  });
});
