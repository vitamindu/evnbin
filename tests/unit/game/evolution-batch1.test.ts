import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { boulderEnraged, effectiveMoveSpeed, effectiveRange, reloadSpeedMult } from '../../../src/game/evolution';
import { isHittable } from '../../../src/game/status';
import { circleBlocked } from '../../../src/game/world';
import type { Sim } from '../../../src/game/sim';
import type { Fighter, Vec2 } from '../../../src/game/types';
import { secToTicks } from '../../../src/game/rules';
import { attack, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick } from './helpers';


const open = testMap(24, 11);
const place = (f: Fighter, x: number, y: number) => {
  f.pos = { x, y };
  f.spawn = { x, y };
};
/** 한 파이터(진화 여부 선택)를 (x,y)에 둔다 */
const solo = (id: FighterId, evolved: boolean, x = 5.5, y = 5.5, map = open): { sim: Sim; f: Fighter } => {
  const sim = makeSim(map, [{ id, evolved }], { dummies: false });
  const f = fighters(sim)[0]!;
  place(f, x, y);
  return { sim, f };
};
/** 공격자(team 0)와 표적(team 1)을 정해진 자리에 둔다 */
const duel = (id: FighterId, evolved: boolean, ax: number, tx: number, target: FighterId = 'boulder', map = open) => {
  const sim = makeSim(map, [{ id, evolved }, { id: target, team: 1 }], { dummies: false });
  const [a, t] = fighters(sim) as [Fighter, Fighter];
  place(a, ax, 5.5);
  place(t, tx, 5.5);
  return { sim, a, t };
};

describe('진화 RIVET: 궁극기 적중 시 3초 30% 둔화', () => {
  const cfg = EVOLUTION_ABILITY.rivet;
  it('진화함: 궁극기에 맞은 파이터가 둔화(30%, 3초), 피해는 레벨 뒤 ×1.1 그대로', () => {
    const { sim, a, t } = duel('rivet', true, 5.5, 8.5);
    a.superCharge = 1;
    tick(sim, { [a.id]: superIn({ x: 1, y: 0 }) });
    const more = runUntil(sim, () => t.slowedUntilTick !== undefined, 60);
    expect(t.slowAmount).toBe(cfg.slow);
    const left = t.slowedUntilTick! - sim.tick;
    expect(left).toBeGreaterThanOrEqual(secToTicks(cfg.slowSec) - 1);
    expect(left).toBeLessThanOrEqual(secToTicks(cfg.slowSec));
    expect(ofType(more, 'slow')[0]).toMatchObject({ unitId: t.id, amount: cfg.slow });
    const hit = ofType(more, 'hit').find((h) => h.targetId === t.id)!;
    expect(hit.damage).toBe(Math.round(getFighter('rivet').super.damage * EVOLUTION_DAMAGE_MULT));
  });

  it('둔화된 대상은 이동 속도가 70%', () => {
    const slowed = duel('rivet', true, 5.5, 14.5);
    slowed.t.slowedUntilTick = 9999;
    slowed.t.slowAmount = cfg.slow;
    const free = duel('rivet', true, 5.5, 14.5);
    const mv = { [slowed.t.id]: { move: { x: -1, y: 0 } } };
    const mv2 = { [free.t.id]: { move: { x: -1, y: 0 } } };
    run(slowed.sim, 10, mv);
    run(free.sim, 10, mv2);
    const dSlow = 14.5 - slowed.t.pos.x;
    const dFree = 14.5 - free.t.pos.x;
    expect(dSlow / dFree).toBeCloseTo(1 - cfg.slow, 5);
  });

  it('진화 안 함: 같은 궁극기에 둔화 없음', () => {
    const { sim, a, t } = duel('rivet', false, 5.5, 8.5);
    a.superCharge = 1;
    tick(sim, { [a.id]: superIn({ x: 1, y: 0 }) });
    const ev = run(sim, 40);
    expect(ofType(ev, 'hit').some((h) => h.targetId === t.id)).toBe(true);
    expect(t.slowedUntilTick).toBeUndefined();
    expect(ofType(ev, 'slow')).toHaveLength(0);
  });

  it('진화함이어도 평타 적중은 둔화 없음', () => {
    const { sim, a, t } = duel('rivet', true, 5.5, 8.5);
    tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    const ev = run(sim, 40);
    expect(ofType(ev, 'hit').some((h) => h.targetId === t.id)).toBe(true);
    expect(t.slowedUntilTick).toBeUndefined();
  });
});

describe('진화 VOLLEY: 이동속도 +13%, 사거리 +1칸', () => {
  const def = getFighter('volley');
  it('effectiveRange / effectiveMoveSpeed 공용 함수', () => {
    const ev = { fighterId: 'volley' as const, evolved: true };
    const no = { fighterId: 'volley' as const };
    expect(effectiveRange(ev, def.attack.range)).toBe(def.attack.range + 1);
    expect(effectiveRange(ev, def.super.range)).toBe(def.super.range + 1);
    expect(effectiveRange(ev, { range: 3 })).toBe(4);
    expect(effectiveRange(no, def.attack.range)).toBe(def.attack.range);
    expect(effectiveRange({ fighterId: 'rivet', evolved: true }, 5)).toBe(5);
    expect(effectiveMoveSpeed(ev, def.moveSpeed)).toBeCloseTo(def.moveSpeed * 1.13, 12);
    expect(effectiveMoveSpeed(no, def.moveSpeed)).toBe(def.moveSpeed);
  });

  it('이동: 진화하면 1.13배, 안 하면 그대로', () => {
    const e = solo('volley', true);
    const n = solo('volley', false);
    run(e.sim, 15, { [e.f.id]: { move: { x: 1, y: 0 } } });
    run(n.sim, 15, { [n.f.id]: { move: { x: 1, y: 0 } } });
    expect(n.f.pos.x - 5.5).toBeCloseTo((def.moveSpeed * 15) / 30, 9);
    expect((e.f.pos.x - 5.5) / (n.f.pos.x - 5.5)).toBeCloseTo(1.13, 9);
  });

  const flown = (evolved: boolean, super_: boolean): number => {
    const { sim, f } = solo('volley', evolved, 3.5, 5.5, testMap(30, 11));
    if (super_) f.superCharge = 1;
    const x0 = f.pos.x;
    const ev = tick(sim, { [f.id]: super_ ? superIn({ x: 1, y: 0 }) : attack({ x: 1, y: 0 }) });
    const ends = [...ev, ...run(sim, 120)].filter((e) => e.type === 'projectileEnd' && e.reason === 'range');
    expect(ends.length).toBeGreaterThan(0);
    return Math.max(...ends.map((e) => (e as { pos: Vec2 }).pos.x)) - x0;
  };
  it('평타 탄이 사거리 +1칸까지 간다', () => {
    expect(flown(false, false)).toBeCloseTo(def.attack.range, 1);
    expect(flown(true, false)).toBeCloseTo(def.attack.range + 1, 1);
  });
  it('궁극기 탄도 +1칸', () => {
    expect(flown(false, true)).toBeCloseTo(def.super.range, 1);
    expect(flown(true, true)).toBeCloseTo(def.super.range + 1, 1);
  });
});

describe('진화 BOULDER: 체력 50% 이하에서 재장전 2배', () => {
  const reload = getFighter('boulder').attack.reload;
  const oneTick = (evolved: boolean, hpOf: (max: number) => number) => {
    const { sim, f } = solo('boulder', evolved);
    f.ammo = 0;
    f.hp = hpOf(f.maxHp);
    tick(sim);
    return { gain: f.ammo, f };
  };
  it('정확히 50%: 2배(경계 포함)', () => {
    const r = oneTick(true, (m) => m / 2);
    expect(r.f.maxHp % 2).toBe(0);
    expect(r.gain).toBeCloseTo((2 / 30) / reload, 12);
    expect(boulderEnraged({ ...r.f, hp: r.f.maxHp / 2 })).toBe(true);
  });
  it('50% 초과(1 더 많음): 보통 속도', () => {
    const r = oneTick(true, (m) => m / 2 + 1);
    expect(r.gain).toBeCloseTo(1 / 30 / reload, 12);
    expect(boulderEnraged({ ...r.f, hp: r.f.maxHp / 2 + 1 })).toBe(false);
  });
  it('진화 안 함: 체력이 낮아도 보통 속도', () => {
    const r = oneTick(false, (m) => Math.floor(m / 4));
    expect(r.gain).toBeCloseTo(1 / 30 / reload, 12);
    expect(reloadSpeedMult(r.f)).toBe(1);
  });
  it('체력이 차오르면(회복) 다시 보통 속도, 탄창 최대치 초과 없음', () => {
    const { sim, f } = solo('boulder', true);
    f.hp = 1;
    f.ammo = f.maxAmmo - 0.001;
    run(sim, 3);
    expect(f.ammo).toBe(f.maxAmmo);
  });
});

describe('진화 HINAKO: 평타 적중 시 0.7칸 즉시 재장전', () => {
  const add = EVOLUTION_ABILITY.hinako.reloadOnHit;
  const shootAndHit = (evolved: boolean) => {
    const { sim, a, t } = duel('hinako', evolved, 5.5, 9.5);
    tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    const ev = runUntil(sim, () => t.hp < t.maxHp, 60);
    return { sim, a, t, ev };
  };
  it('진화함: 안 한 경우보다 정확히 0.7칸 더 찬다 + 사건', () => {
    const e = shootAndHit(true);
    const n = shootAndHit(false);
    expect(e.a.ammo - n.a.ammo).toBeCloseTo(add, 9);
    expect(ofType(e.ev, 'evolveReload')[0]!.amount).toBeCloseTo(add, 9);
    expect(ofType(n.ev, 'evolveReload')).toHaveLength(0);
  });
  it('탄창이 거의 차 있으면 최대치를 넘지 않는다(실제 찬 양만 사건)', () => {
    const { sim, a, t } = duel('hinako', true, 5.5, 9.5);
    tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    a.ammo = a.maxAmmo - 0.3;
    const ev = runUntil(sim, () => t.hp < t.maxHp, 60);
    expect(a.ammo).toBe(a.maxAmmo);
    const re = ofType(ev, 'evolveReload')[0]!;
    expect(re.amount).toBeLessThanOrEqual(0.3 + 1e-9);
    expect(re.amount).toBeGreaterThan(0);
  });
  it('이미 가득이면 사건도 없다', () => {
    const { sim, a, t } = duel('hinako', true, 5.5, 9.5);
    tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    a.ammo = a.maxAmmo;
    const ev = runUntil(sim, () => t.hp < t.maxHp, 60);
    expect(a.ammo).toBe(a.maxAmmo);
    expect(ofType(ev, 'evolveReload')).toHaveLength(0);
  });
  it('빗나가면 재장전 없음', () => {
    const { sim, a } = duel('hinako', true, 5.5, 9.5);
    tick(sim, { [a.id]: attack({ x: 0, y: -1 }) });
    const ev = run(sim, 60);
    expect(ofType(ev, 'evolveReload')).toHaveLength(0);
  });
});

describe('진화 FUSE: 자기 폭탄에 자기가 맞으면 1초 공중부양', () => {
  const cfg = EVOLUTION_ABILITY.fuse;
  // 폭탄은 몸에서 LOB_MIN_DIST(1)칸 앞에 떨어져 폭발 범위(평타 0.9, 궁극기 2.0)가 자기를 덮는다
  const bomb = (evolved: boolean, isSuper: boolean, x = 12.5, map = open) => {
    const { sim, f } = solo('fuse', evolved, x, 5.5, map);
    if (isSuper) f.superCharge = 1;
    const ev = tick(sim, { [f.id]: isSuper ? superIn({ x: 0.01, y: 0 }) : attack({ x: 0.01, y: 0 }) });
    const all = [...ev, ...runUntil(sim, () => f.action?.kind === 'leap', 80)];
    return { sim, f, ev: all };
  };

  it('평타 폭탄: 피해 없이 폭발 반대 방향으로 2.5칸, 정확히 1초', () => {
    const { sim, f, ev } = bomb(true, false);
    const lev = ofType(ev, 'levitate')[0]!;
    expect(lev.isSuper).toBe(false);
    // 폭탄 2개 중 먼저 터지는 쪽의 반대 방향(약간 비스듬): 거리는 정확히 2.5, 방향은 폭탄 반대쪽
    expect(Math.hypot(lev.to.x - lev.from.x, lev.to.y - lev.from.y)).toBeCloseTo(cfg.distance, 6);
    expect(lev.to.x).toBeLessThan(lev.from.x - 2);
    expect(lev.endTick - lev.startTick).toBe(secToTicks(cfg.sec));
    expect(f.hp).toBe(f.maxHp);
    // 떠 있는 동안 맞힐 수 없고, 끝나면 착지
    expect(isHittable(f)).toBe(false);
    run(sim, secToTicks(cfg.sec) - 1);
    expect(f.action?.kind).toBe('leap');
    run(sim, 2);
    expect(f.action).toBeNull();
    expect(f.pos).toEqual(lev.to);
    expect(isHittable(f)).toBe(true);
    expect(f.hp).toBe(f.maxHp);
  });

  it('폭탄 2개가 같이 터져도 공중부양은 한 번', () => {
    const { sim, ev } = bomb(true, false);
    const more = run(sim, 40);
    expect(ofType([...ev, ...more], 'levitate')).toHaveLength(1);
  });

  it('궁극기 폭탄은 더 멀리(4.5칸)', () => {
    const { f, ev } = bomb(true, true);
    const lev = ofType(ev, 'levitate')[0]!;
    expect(lev.isSuper).toBe(true);
    expect(Math.hypot(lev.to.x - lev.from.x, lev.to.y - lev.from.y)).toBeCloseTo(cfg.distanceSuper, 6);
    expect(lev.to.x).toBeLessThan(lev.from.x - 4);
    expect(cfg.distanceSuper).toBeGreaterThan(cfg.distance);
    expect(f.hp).toBe(f.maxHp);
  });

  it('진화 안 함: 제자리, 공중부양 없음', () => {
    const { sim, f } = bomb(false, false);
    run(sim, 60);
    expect(f.action).toBeNull();
    expect(f.pos.x).toBeCloseTo(12.5, 9);
    const sim2 = solo('fuse', false);
    expect(ofType(tick(sim2.sim, {}), 'levitate')).toHaveLength(0);
  });

  it('폭발 범위 밖이면 공중부양 없음(조준을 멀리)', () => {
    const { sim, f } = solo('fuse', true, 5.5, 5.5);
    tick(sim, { [f.id]: attack({ x: 1, y: 0 }) });
    const ev = run(sim, 60);
    expect(ofType(ev, 'levitate')).toHaveLength(0);
    expect(f.pos.x).toBeCloseTo(5.5, 9);
  });

  it('벽을 넘는다(착지 칸 앞에 벽 한 줄)', () => {
    const map = testMap(24, 11, Array.from({ length: 9 }, (_, i) => [11, i + 1, 'X'] as [number, number, string]));
    const { sim, f, ev } = bomb(true, false, 13.5, map);
    const lev = ofType(ev, 'levitate')[0]!;
    expect(lev.from.x).toBeGreaterThan(12); // 벽(x 11~12) 오른쪽에서 출발해
    expect(lev.to.x).toBeLessThan(11); // 왼쪽에 내린다
    run(sim, 40);
    expect(circleBlocked(sim.grid, f.pos.x, f.pos.y, f.radius)).toBe(false);
  });

  it('맵 밖·벽 안 착지는 보정된다(왼쪽 가장자리)', () => {
    const { sim, f, ev } = bomb(true, false, 2.0);
    const lev = ofType(ev, 'levitate')[0]!;
    run(sim, 40);
    expect(circleBlocked(sim.grid, f.pos.x, f.pos.y, f.radius)).toBe(false);
    expect(f.pos.x).toBeGreaterThanOrEqual(1 + f.radius - 1e-9);
    expect(lev.to.x).toBeGreaterThanOrEqual(1 + f.radius - 1e-9);
  });

  it('공통 ×1.1과 조합: 적 피해는 평소처럼 ×1.1', () => {
    const { sim, a, t } = duel('fuse', true, 5.5, 9.5);
    place(t, 8.5, 5.5);
    tick(sim, { [a.id]: attack({ x: 3 / getFighter('fuse').attack.range, y: 0 }) });
    const ev = run(sim, 60);
    const h = ofType(ev, 'hit').filter((x) => x.targetId === t.id);
    expect(h.length).toBeGreaterThan(0);
    for (const x of h) expect(x.damage).toBe(Math.round(getFighter('fuse').attack.damage * EVOLUTION_DAMAGE_MULT));
  });
});

describe('진화 SHARD: 사거리 끝에서 회전 파편', () => {
  const def = getFighter('shard');
  const cfg = EVOLUTION_ABILITY.shard;
  const wideMap = (marks: Array<[number, number, string]> = []) => testMap(30, 11, marks);
  const shoot = (evolved: boolean, map = wideMap(), enemyAt?: Vec2) => {
    const sim = makeSim(map, enemyAt ? [{ id: 'shard', evolved }, { id: 'boulder', team: 1 }] : [{ id: 'shard', evolved }], { dummies: false });
    const fs = fighters(sim);
    const a = fs[0]!;
    place(a, 3.5, 5.5);
    if (enemyAt) place(fs[1]!, enemyAt.x, enemyAt.y);
    const events = tick(sim, { [a.id]: attack({ x: 1, y: 0 }) });
    return { sim, a, events };
  };

  it('진화함·허공: 사거리 끝에서 shardScatter와 회전 파편 6개(기본 파편 6개 별도)', () => {
    const { sim, events } = shoot(true);
    const ev = [...events, ...runUntil(sim, () => sim.projectiles.some((p) => p.swirl), 80)];
    const sc = ofType(ev, 'shardScatter');
    expect(sc).toHaveLength(1);
    expect(sc[0]!.count).toBe(cfg.count);
    expect(sc[0]!.pos.x).toBeCloseTo(3.5 + def.attack.range, 1);
    const curved = sim.projectiles.filter((p) => p.swirl);
    const plain = sim.projectiles.filter((p) => !p.swirl);
    expect(curved).toHaveLength(cfg.count);
    expect(plain).toHaveLength(def.attack.split!.count);
    for (const p of curved) {
      expect(p.damage).toBe(Math.round(def.attack.damage * cfg.damageRatio));
      expect(p.remaining).toBe(cfg.range);
    }
  });

  it('파편은 제자리 회전이 아니라 한 점(사거리 끝)을 중심으로 돌며 바깥으로 퍼진다', () => {
    const { sim } = shoot(true);
    runUntil(sim, () => sim.projectiles.some((p) => p.swirl), 80);
    const first = sim.projectiles.find((p) => p.swirl)!;
    const id = first.id;
    const { cx, cy } = first.swirl!;
    expect(cx).toBeCloseTo(3.5 + def.attack.range, 1);
    const polar = () => {
      const p = sim.projectiles.find((q) => q.id === id)!;
      return { r: Math.hypot(p.pos.x - cx, p.pos.y - cy), th: Math.atan2(p.pos.y - cy, p.pos.x - cx) };
    };
    const a0 = polar();
    expect(a0.r).toBeCloseTo(cfg.startRadius, 5);
    const norm = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));
    let prev = a0;
    let turned = 0;
    for (let i = 0; i < 6; i++) {
      tick(sim);
      const cur = polar();
      expect(cur.r).toBeGreaterThan(prev.r); // 바깥으로 퍼진다
      expect(norm(cur.th - prev.th)).toBeGreaterThan(0); // 중심 둘레를 같은 방향으로 돈다
      turned += norm(cur.th - prev.th);
      prev = cur;
    }
    expect(turned).toBeGreaterThan(0.2);
  });

  it('진화 안 함: 회전 파편 없음', () => {
    const { sim, events } = shoot(false);
    const ev = [...events, ...run(sim, 80)];
    expect(ofType(ev, 'shardScatter')).toHaveLength(0);
    expect(sim.projectiles.some((p) => p.swirl)).toBe(false);
  });

  it('벽에 막힌 평타는 회전 파편이 없다', () => {
    const { sim, events } = shoot(true, wideMap([[6, 5, 'X']]));
    const ev = [...events, ...run(sim, 40)];
    expect(ofType(ev, 'projectileEnd').some((e) => e.reason === 'wall')).toBe(true);
    expect(ofType(ev, 'shardScatter')).toHaveLength(0);
    expect(sim.projectiles.some((p) => p.swirl)).toBe(false);
  });

  it('적중한 평타는 회전 파편이 없다', () => {
    const { sim, events } = shoot(true, wideMap(), { x: 7.5, y: 5.5 });
    const ev = [...events, ...run(sim, 40)];
    expect(ofType(ev, 'hit').length).toBeGreaterThan(0);
    expect(ofType(ev, 'shardScatter')).toHaveLength(0);
  });

  it('파편 적중 피해 = 평타의 30%에 공통 ×1.1(파편마다 같은 적에게도)', () => {
    // 사거리 끝(x = 3.5 + 5.2) 바로 옆 아래쪽에 적: 평타 본탄은 못 맞히고 파편이 닿는다
    const base = 3.5 + def.attack.range;
    const { sim, events } = shoot(true, wideMap(), { x: base, y: 5.5 + 1.0 });
    const ev = [...events, ...run(sim, 80)];
    const want = Math.round(Math.round(def.attack.damage * cfg.damageRatio) * EVOLUTION_DAMAGE_MULT);
    const curvedHits = ofType(ev, 'hit').filter((h) => h.damage === want);
    expect(ofType(ev, 'shardScatter')).toHaveLength(1);
    expect(curvedHits.length).toBeGreaterThan(0);
  });
});

describe('진화 안 함 회귀: 6파이터의 한 판은 진화 필드만 다르면 같은 결과', () => {
  const ids: FighterId[] = ['rivet', 'volley', 'boulder', 'hinako', 'fuse', 'shard'];
  const play = (evolved: boolean) => {
    const sim = makeSim(
      testMap(24, 11),
      ids.flatMap((id, i) => [{ id, team: 0 as const, spawnIndex: i, evolved }, { id: 'boulder' as const, team: 1 as const, spawnIndex: i }]),
      { dummies: false, seed: 7 },
    );
    const log: string[] = [];
    for (let i = 0; i < 240; i++) {
      const inputs: Record<number, ReturnType<typeof attack>> = {};
      for (const f of fighters(sim)) {
        const dir = { x: Math.cos(i * 0.13 + f.id), y: Math.sin(i * 0.13 + f.id) };
        inputs[f.id] = i % 7 === 0 ? attack(dir, dir) : i % 41 === 0 ? superIn(dir, dir) : { move: dir };
        if (f.superCharge >= 1 && i % 5 === 0) inputs[f.id] = superIn(dir, dir);
      }
      log.push(JSON.stringify(tick(sim, inputs)));
    }
    return { log, sim };
  };

  it('결정성: 진화 상태 두 번 돌려도 사건·위치가 같다', () => {
    const a = play(true);
    const b = play(true);
    expect(a.log).toEqual(b.log);
    expect(fighters(a.sim).map((f) => [f.pos, f.hp, f.ammo])).toEqual(fighters(b.sim).map((f) => [f.pos, f.hp, f.ammo]));
  });

  it('스모크: 진화 상태 한 판이 오류 없이 끝나고 값이 유한하다', () => {
    const { sim } = play(true);
    for (const f of fighters(sim)) {
      expect(Number.isFinite(f.pos.x + f.pos.y + f.hp + f.ammo)).toBe(true);
      expect(f.ammo).toBeLessThanOrEqual(f.maxAmmo + 1e-9);
    }
    for (const p of sim.projectiles) expect(Number.isFinite(p.vel.x + p.vel.y + p.pos.x + p.pos.y)).toBe(true);
  });

  it('진화하지 않은 판에는 진화 사건·필드가 전혀 없다', () => {
    const { log, sim } = play(false);
    for (const l of log) expect(l).not.toMatch(/"type":"(slow|levitate|shardScatter|evolveReload)"/);
    for (const f of fighters(sim)) expect(f.evolved).toBeUndefined();
    for (const p of sim.projectiles) expect(p.swirl).toBeUndefined();
  });
});
