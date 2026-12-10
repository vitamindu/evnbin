import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { FIGHTERS, getFighter, hasMobilitySkill, type FighterId } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { effectiveMoveSpeed } from '../../../src/game/evolution';
import { TICK_DT, type Dummy, type EntityId, type Fighter, type FighterInput, type Projectile, type SimEvent, type Vec2 } from '../../../src/game/types';
import { Sim, isTankByHp } from '../../../src/game/sim';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const ARCADE = getFighter('arcade');
const A = ARCADE.attack;
const S = ARCADE.super;
const C = S.cabinet!;
const DEG = Math.PI / 180;
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

interface SceneOpts {
  foes?: Array<[number, number]>;
  foe?: FighterId;
  power?: number;
  evolved?: boolean;
  marks?: Array<[number, number, string]>;
  seed?: number;
}

/** 30×15 열린 맵. ARCADE(team 0)는 (3.5, 7.5), 적들은 지정한 좌표(체력 무한) */
function scene(o: SceneOpts = {}) {
  const sim = makeSim(
    testMap(30, 15, [[3, 7, 'A'], ...(o.marks ?? [])]),
    [{ id: 'arcade', ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) }, ...(o.foes ?? []).map((_, i) => ({ id: o.foe ?? ('rivet' as FighterId), team: 1 as const, spawnIndex: i }))],
    { dummies: false, seed: o.seed ?? 1 },
  );
  const [me, ...foes] = fighters(sim) as [Fighter, ...Fighter[]];
  (o.foes ?? []).forEach(([x, y], i) => {
    foes[i]!.pos = { x, y };
    foes[i]!.maxHp = foes[i]!.hp = 1e9;
  });
  return { sim, me, foes };
}

const cabinets = (sim: Sim) => sim.units.filter((u): u is Dummy => u.type === 'dummy' && u.behavior === 'cabinet');
const cast = (sim: Sim, me: Fighter, aim: Vec2 | null = { x: 0.2, y: 0 }): SimEvent[] => {
  me.superCharge = 1;
  return tick(sim, { [me.id]: superIn(aim) });
};
const dealt = (f: Fighter) => f.maxHp - f.hp;

/** 이미 설치된 것처럼 기계를 (x, y)에 세운다 */
function place(sim: Sim, me: Fighter, x: number, y: number) {
  cast(sim, me, { x: 0.01, y: 0 });
  const c = cabinets(sim).find((d) => d.ownerId === me.id)!;
  c.pos = { x, y };
  return c;
}

describe('ARCADE 스탯·분류', () => {
  it('딜러·버프형, 11레벨 체력 9900(탱커 10000 미만), 이동 2.07(2.4.1: 2.3 → 1.38(60%), 이후 ×1.5), 탱커도 이동기도 아니다', () => {
    expect(ARCADE.group).toBe('dealer');
    expect(ARCADE.role).toBe('buffer');
    expect(ARCADE.hp).toBe(4950);
    expect(ARCADE.hp * powerMult(11)).toBe(9900);
    expect(isTankByHp('arcade')).toBe(false);
    expect(ARCADE.moveSpeed).toBe(2.07);
    expect(hasMobilitySkill(ARCADE)).toBe(false);
  });

  it('평타 Pixel Burst: burst 6발 × 340(11레벨 680), 발사 간격 0.07, 사거리 7.5, 탄속 8.4(2.4.1: 14의 60%), 3칸/1.9초, 관통 없음, 굵기 0.13(= 0.10 × 1.3)', () => {
    expect(A.kind).toBe('burst');
    expect(A.count).toBe(6);
    expect(A.damage).toBe(340);
    expect(A.damage * powerMult(11)).toBe(680);
    expect(A.burstInterval).toBe(0.07);
    expect(A.range).toBe(7.5);
    expect(A.projectileSpeed).toBe(8.4);
    expect(A.ammo).toBe(3);
    expect(A.reload).toBe(1.9);
    expect(A.pierce).toBeFalsy();
    expect(A.spreadJitterDeg).toBe(2);
    expect(A.projectileRadius).toBeCloseTo(0.1 * 1.3, 9);
  });

  it('탄 길이 < 탄 사이 간격(탄속×발사 간격 0.588): 끝과 끝 사이가 아주 조금 떨어진다', () => {
    const pitch = A.projectileSpeed * A.burstInterval;
    expect(pitch).toBeCloseTo(0.588, 9);
    expect(A.projectileLength).toBe(0.504);
    expect(A.burstInterval).toBe(0.07);
    const gap = pitch - A.projectileLength!;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(0.2);
    expect(gap).toBeCloseTo(0.084, 9);
  });

  it('궁극기 Cabinet Deploy: 체력 2800(11레벨 5600), 최대 4칸, 영역 반경 2.5, 피해 +35%. 진화는 영역 안 아군 이동 +25%', () => {
    expect(S.kind).toBe('cabinet');
    expect(C).toMatchObject({ hp: 2800, maxAimRange: 4, auraRadius: 2.5, damageBonus: 0.35 });
    expect(C.hp * powerMult(11)).toBe(5600);
    expect(EVOLUTION_ABILITY.arcade.moveSpeedMult).toBe(1.25);
    expect(EVOLUTION_TEXT.arcade.length).toBeGreaterThan(5);
    expect(FIGHTERS.filter((f) => f.super.cabinet).map((f) => f.id)).toEqual(['arcade']);
  });
});

describe('ARCADE 평타: 6발 연사', () => {
  /** 한 번 쏘고 나간 탄의 정보(발사 틱, 각도, roll)를 모은다 */
  function volley(o: SceneOpts = {}) {
    const s = scene(o);
    const shots: Array<{ tick: number; p: Projectile; ang: number; at: Vec2 }> = [];
    const seen = new Set<EntityId>();
    const start = s.sim.tick + 1;
    tick(s.sim, { [s.me.id]: attack({ x: 1, y: 0 }) });
    for (let i = 0; i < 20; i++) {
      for (const p of s.sim.projectiles) if (!seen.has(p.id)) (seen.add(p.id), shots.push({ tick: s.sim.tick - start, p: { ...p, pos: { ...p.pos } }, ang: Math.atan2(p.vel.y, p.vel.x), at: { ...p.pos } }));
      tick(s.sim);
    }
    return { ...s, shots };
  }

  it('6발이 차례로 나가고, 탄창은 1칸만 쓴다', () => {
    const { shots, me } = volley();
    expect(shots).toHaveLength(6);
    // 0.07초 = 2.1틱 간격 → 0, 3, 5, 7, 9, 11틱
    expect(shots.map((s) => s.tick)).toEqual([0, 3, 5, 7, 9, 11]);
    expect(me.ammo).toBeCloseTo(A.ammo - 1 + (20 * TICK_DT) / A.reload, 6);
  });

  it('방향은 발사 순간마다 조준 방향(0) ±2도 안에서 조금씩 다르고, 탄마다 roll도 다르다(결정적 난수)', () => {
    const { shots } = volley();
    for (const s of shots) {
      expect(Math.abs(s.ang)).toBeLessThanOrEqual(2 * DEG + 1e-9);
      expect(s.p.roll).toBeDefined();
    }
    expect(new Set(shots.map((s) => s.ang.toFixed(6))).size).toBeGreaterThan(3);
    expect(new Set(shots.map((s) => s.p.roll!.toFixed(6))).size).toBeGreaterThan(3);
    const again = volley();
    expect(again.shots.map((s) => [s.ang, s.p.roll])).toEqual(shots.map((s) => [s.ang, s.p.roll]));
    const other = volley({ seed: 99 });
    expect(other.shots.map((s) => s.ang)).not.toEqual(shots.map((s) => s.ang));
  });

  it('탄은 서로 겹치지 않는다: 진행 방향 간격이 항상 탄 길이보다 크고 아주 조금(0.2 미만) 떨어져 있다', () => {
    const s = scene();
    const seen = new Set<EntityId>();
    tick(s.sim, { [s.me.id]: attack({ x: 1, y: 0 }) });
    const ids: EntityId[] = [];
    for (let i = 0; i < 14; i++) {
      for (const p of s.sim.projectiles) if (!seen.has(p.id)) (seen.add(p.id), ids.push(p.id));
      tick(s.sim);
    }
    // 마지막 틱에 6발 모두 공중에 있다(사거리 7.5, 8.4타일/초 → 약 27틱 비행)
    const ps = ids.map((id) => s.sim.projectiles.find((p) => p.id === id)!).filter(Boolean);
    expect(ps.length).toBe(6);
    ps.sort((a, b) => b.pos.x - a.pos.x);
    for (let i = 0; i + 1 < ps.length; i++) {
      const gap = ps[i]!.pos.x - ps[i + 1]!.pos.x - A.projectileLength!;
      expect(gap, `${i}`).toBeGreaterThan(0.02);
      expect(gap, `${i}`).toBeLessThan(0.25);
    }
  });

  it('맞은 만큼 피해: 가까운 적은 6발 모두 340씩(11레벨 680씩). 관통 없음: 뒤의 적은 안 맞는다', () => {
    const near = scene({ foes: [[6.5, 7.5], [9, 7.5]], power: 11 });
    run(near.sim, 1, { [near.me.id]: attack({ x: 1, y: 0 }) });
    const evs = run(near.sim, 40);
    const hits = ofType(evs, 'hit');
    expect(hits.length).toBeGreaterThanOrEqual(5);
    for (const h of hits) expect(h.damage).toBe(680);
    expect(dealt(near.foes[0]!)).toBe(hits.length * 680);
    expect(dealt(near.foes[1]!)).toBe(0);
    expect(near.me.superCharge).toBeCloseTo(hits.length * A.superChargePerHit, 9);
  });

  it('사거리 7.5: 그 너머의 적은 안 맞는다', () => {
    const far = scene({ foes: [[3.5 + 8.6, 7.5]] });
    run(far.sim, 1, { [far.me.id]: attack({ x: 1, y: 0 }) });
    run(far.sim, 40);
    expect(dealt(far.foes[0]!)).toBe(0);
  });

  it('벽 바로 앞에서 쏴도 탄이 오류 없이 벽에서 멈춘다', () => {
    const { sim, me } = scene({ marks: [[4, 7, 'X']] });
    me.pos = { x: 3.6, y: 7.5 };
    const evs = run(sim, 25, (i) => (i === 0 ? { [me.id]: attack({ x: 1, y: 0 }) } : {}));
    expect(ofType(evs, 'projectileEnd').every((e) => Number.isFinite(e.pos.x))).toBe(true);
    expect(sim.projectiles).toHaveLength(0);
  });
});

describe('ARCADE 궁극기: 오락실 기계', () => {
  it('조준 지점(최대 4칸)에 세운다. 체력 5600(11레벨), 사건에 영역 반경 2.5', () => {
    const { sim, me } = scene({ power: 11 });
    const evs = cast(sim, me, { x: 1, y: 0 });
    const cab = cabinets(sim)[0]!;
    expect(cab.pos.x).toBeCloseTo(me.pos.x + 4, 6);
    expect(cab.hp).toBe(5600);
    expect(cab.team).toBe(0);
    expect(me.superCharge).toBe(0);
    const d = ofType(evs, 'cabinetDeployed');
    expect(d).toHaveLength(1);
    expect(d[0]!.auraRadius).toBe(2.5);
    expect(d[0]!.replaced).toBe(false);
    // 더 멀리 조준해도 4칸까지
    const far = scene();
    cast(far.sim, far.me, { x: 1, y: 0 });
    expect(dist(cabinets(far.sim)[0]!.pos, far.me.pos)).toBeLessThanOrEqual(4 + 1e-9);
  });

  it('궁극기 사거리 5 → 4(데이터 range·maxAimRange)', () => {
    expect(S.range).toBe(4);
    expect(S.cabinet!.maxAimRange).toBe(4);
  });

  it('벽 너머에도 세울 수 있다', () => {
    const { sim, me } = scene({ marks: [[5, 7, 'X'], [5, 6, 'X'], [5, 8, 'X']] });
    cast(sim, me, { x: 0.6, y: 0 }); // 3칸 앞 = (6.5, 7.5): 벽(5)을 넘는다
    const cab = cabinets(sim)[0]!;
    expect(cab.pos.x).toBeGreaterThan(6);
    expect(cab.alive).toBe(true);
  });

  it('유지 시간은 무제한: 오래 지나도 사라지지 않는다. 다시 세우면 이전 기계는 사라진다(1대)', () => {
    const { sim, me } = scene();
    cast(sim, me, { x: 0.4, y: 0 });
    const first = cabinets(sim)[0]!;
    run(sim, 30 * 60);
    expect(first.alive).toBe(true);
    const evs = cast(sim, me, { x: 0.4, y: 0.6 });
    const all = cabinets(sim).filter((c) => c.alive);
    expect(all).toHaveLength(1);
    expect(ofType(evs, 'cabinetDeployed')[0]!.replaced).toBe(true);
    expect(all[0]!.pos.y).toBeGreaterThan(7.5);
  });

  it('적이 부수면 사라진다(cabinetBroken). 적 탄을 막지만 이동은 막지 않는다', () => {
    const { sim, me, foes } = scene({ foes: [[10, 7.5]], foe: 'volley' });
    cast(sim, me, { x: 0.4, y: 0 }); // (5.5, 7.5)에 기계
    const cab = cabinets(sim)[0]!;
    cab.hp = cab.maxHp = 1e9;
    run(sim, 40, (i) => (i === 0 ? { [foes[0]!.id]: attack({ x: -1, y: 0 }) } : {}));
    expect(dealt(me)).toBe(0); // 탄을 기계가 막았다
    expect(cab.hp).toBeLessThan(cab.maxHp);
    cab.hp = 1;
    me.hp = me.maxHp;
    foes[0]!.ammo = foes[0]!.maxAmmo;
    // 적이 ARCADE(기계 뒤 3.5)를 향해 쏜다: 탄이 기계에 먼저 맞는다
    const evs = run(sim, 40, (i) => (i === 0 ? { [foes[0]!.id]: attack({ x: -1, y: 0 }) } : {}));
    expect(cab.alive).toBe(false);
    expect(ofType(evs, 'cabinetBroken')).toHaveLength(1);
    // 이동은 막지 않는다: 기계 자리를 지나 걸어간다
    const s2 = scene();
    cast(s2.sim, s2.me, { x: 0.2, y: 0 });
    const c2 = cabinets(s2.sim)[0]!;
    run(s2.sim, 60, { [s2.me.id]: { move: { x: 1, y: 0 } } });
    expect(s2.me.pos.x).toBeGreaterThan(c2.pos.x + 1);
  });

  it('아군 탄(소유자)은 기계를 그냥 통과한다', () => {
    const { sim, me, foes } = scene({ foes: [[10.5, 7.5]] });
    cast(sim, me, { x: 0.4, y: 0 });
    const cab = cabinets(sim)[0]!;
    run(sim, 1, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 30);
    expect(cab.hp).toBe(cab.maxHp);
    expect(dealt(foes[0]!)).toBeGreaterThan(0);
  });

  it('영역(반경 2.5) 안 아군(본인 포함)이 주는 모든 피해 +35%, 밖은 그대로. 레벨·진화 ×1.1과 곱셈', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5]] });
    place(sim, me, me.pos.x, me.pos.y); // 본인 위치(영역 중심)
    const dmg = (sim as unknown as { damage(u: unknown, a: number, s: number, sup: boolean, ss?: unknown, scale?: boolean): number }).damage.bind(sim);
    const foe = foes[0]!;
    foe.hp = foe.maxHp = 1e9;
    dmg(foe, 1000, me.id, false);
    expect(dealt(foe)).toBe(1350);
    // 영역 밖으로 나가면 +0
    const cx = me.pos.x;
    me.pos = { x: cx + 2.45, y: me.pos.y };
    foe.hp = foe.maxHp;
    dmg(foe, 1000, me.id, false);
    expect(dealt(foe)).toBe(1350); // 경계 안쪽(2.45 ≤ 2.5)
    me.pos = { x: cx + 2.55, y: me.pos.y };
    foe.hp = foe.maxHp;
    dmg(foe, 1000, me.id, false);
    expect(dealt(foe)).toBe(1000); // 2.4.1: 반경 3 → 2.5, 2.55는 밖

    const lv = scene({ foes: [[8.5, 7.5]], power: 11, evolved: true });
    place(lv.sim, lv.me, lv.me.pos.x, lv.me.pos.y);
    const dmg2 = (lv.sim as unknown as { damage(u: unknown, a: number, s: number, sup: boolean): number }).damage.bind(lv.sim);
    dmg2(lv.foes[0]!, 340, lv.me.id, false);
    // 340 × 2(11레벨) = 680 → × 1.1(진화) × 1(VELIKA 아님) × 1.35
    expect(dealt(lv.foes[0]!)).toBe(Math.round(680 * EVOLUTION_DAMAGE_MULT * 1 * 1.35));
  });

  it('대상 최대 체력 비례 피해(레벨 배율 없음 경로)도 +35%에 포함된다', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5]] });
    place(sim, me, me.pos.x, me.pos.y);
    const dmg = (sim as unknown as { damage(u: unknown, a: number, s: number, sup: boolean, ss: unknown, scale: boolean): number }).damage.bind(sim);
    const foe = foes[0]!;
    dmg(foe, 1000, me.id, false, undefined, false);
    expect(dealt(foe)).toBe(1350);
  });

  it('소환물이 주는 피해도 +35%: 영역 안 SPARK 포탑·밖 포탑 비교(포탑 위치 기준)', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'arcade' }, { id: 'spark' }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, spark, foe] = fighters(sim) as [Fighter, Fighter, Fighter];
    spark.pos = { x: 5.5, y: 7.5 };
    foe.pos = { x: 9, y: 7.5 };
    foe.maxHp = foe.hp = 1e9;
    place(sim, me, 4, 7.5);
    spark.superCharge = 1;
    tick(sim, { [spark.id]: superIn({ x: 1, y: 0 }) });
    const turret = sim.units.find((u): u is Dummy => u.type === 'dummy' && u.behavior === 'turret' && u.ownerId === spark.id)!;
    const T = getFighter('spark').super.turret!;
    // 영역 안(기계 (4,7.5)에서 2.5 이내)
    turret.pos = { x: 6.0, y: 7.5 };
    turret.nextFireTick = sim.tick;
    foe.pos = { x: 9.5, y: 7.5 };
    let evs = run(sim, 20);
    let h = ofType(evs, 'hit').find((e) => e.sourceId === spark.id);
    expect(h?.damage).toBe(Math.round(T.damage * 1.35));
    // 영역 밖(기계에서 2.5 초과)으로 옮기면 +35% 없음
    turret.pos = { x: 8.2, y: 7.5 };
    turret.nextFireTick = sim.tick;
    foe.pos = { x: 12.4, y: 7.5 };
    evs = run(sim, 20);
    h = ofType(evs, 'hit').find((e) => e.sourceId === spark.id);
    expect(h?.damage).toBe(T.damage);
  });

  it('영역 안 아군에게 arcadeBuffed가 켜지고, 적·밖의 아군·죽은 기계에는 없다', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'arcade' }, { id: 'volley' }, { id: 'volley' }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, near, far, foe] = fighters(sim) as [Fighter, Fighter, Fighter, Fighter];
    near.team = 0;
    far.team = 0;
    me.pos = { x: 5.5, y: 7.5 };
    near.pos = { x: 7.5, y: 7.5 };
    far.pos = { x: 15, y: 7.5 };
    foe.pos = { x: 6.5, y: 8 };
    place(sim, me, 5.5, 7.5);
    run(sim, 2);
    expect(me.arcadeBuffed).toBe(true);
    expect(near.arcadeBuffed).toBe(true);
    expect(far.arcadeBuffed).toBeUndefined();
    expect(foe.arcadeBuffed).toBeUndefined();
    cabinets(sim)[0]!.alive = false;
    run(sim, 1);
    expect(me.arcadeBuffed).toBeUndefined();
  });

  it('진화: 영역 안 아군(자신 포함) 이동 +25%. 진화하지 않았으면 없다. 영역 밖·적은 해당 없음', () => {
    const mk = (evolved: boolean) => {
      const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'arcade', ...(evolved ? { evolved: true } : {}) }, { id: 'volley' }, { id: 'rivet', team: 1 }], { dummies: false });
      const [me, mate, foe] = fighters(sim) as [Fighter, Fighter, Fighter];
      mate.team = 0;
      me.pos = { x: 6.5, y: 4 };
      mate.pos = { x: 4.5, y: 8 };
      foe.pos = { x: 6.5, y: 7.5 };
      me.maxHp = me.hp = foe.maxHp = foe.hp = 1e9;
      place(sim, me, 6.5, 7.5);
      run(sim, 1);
      const m0 = { ...mate.pos };
      const f0 = { ...foe.pos };
      run(sim, 20, { [mate.id]: { move: { x: 1, y: 0 } }, [foe.id]: { move: { x: 1, y: 0 } } });
      return { mate, me, mateMoved: mate.pos.x - m0.x, foeMoved: foe.pos.x - f0.x, sim };
    };
    const ev = mk(true);
    const base = getFighter('volley').moveSpeed * 20 * TICK_DT;
    expect(ev.mateMoved).toBeCloseTo(base * 1.25, 2); // VOLLEY 아군(영역 안을 계속 걷는다: 기계 (6.5,7.5) 반경 3
    const nonEv = mk(false);
    expect(nonEv.mateMoved).toBeCloseTo(base, 2);
    expect(nonEv.me.arcadeSpeed).toBeUndefined();
    // 적(RIVET)은 영역이 아군 것이 아니라 보너스 없다
    const rivet = getFighter('rivet').moveSpeed * 20 * TICK_DT;
    expect(ev.foeMoved).toBeCloseTo(rivet, 2);
  });

  it('effectiveMoveSpeed: arcadeSpeed 필드가 켜지면 ×1.25(다른 진화와 곱)', () => {
    expect(effectiveMoveSpeed({ fighterId: 'hinako', arcadeSpeed: true }, 2, 0)).toBeCloseTo(2.5, 9);
    expect(effectiveMoveSpeed({ fighterId: 'volley', evolved: true, arcadeSpeed: true }, 2, 0)).toBeCloseTo(2 * 1.07 * 1.25, 9);
    expect(effectiveMoveSpeed({ fighterId: 'hinako' }, 2, 0)).toBe(2);
  });

  it('CHAINER가 복사해 세울 수 있다: 소유자 CHAINER, 진화 CHAINER여도 이동 보너스 없음(복사 기계), 피해 +35%는 적용', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'chainer', evolved: true }, { id: 'rivet', team: 1 }], { dummies: false });
    const [ch, foe] = fighters(sim) as [Fighter, Fighter];
    foe.pos = { x: 12, y: 7.5 };
    foe.maxHp = foe.hp = 1e9;
    ch.copiedSuperId = 'arcade';
    ch.copiedSuperExpiresTick = 99999;
    ch.superCharge = 1;
    tick(sim, { [ch.id]: superIn({ x: 0.2, y: 0 }) });
    const cab = cabinets(sim)[0]!;
    expect(cab.ownerId).toBe(ch.id);
    expect(cab.superSourceId).toBe('arcade');
    expect(ch.copiedSuperId).toBeUndefined();
    run(sim, 2);
    expect(ch.arcadeBuffed).toBe(true);
    expect(ch.arcadeSpeed).toBeUndefined();
  });
});

describe('ARCADE 결정성·봇', () => {
  it('같은 시드·같은 입력이면 탄·기계 상태가 같다', () => {
    const play = () => {
      const { sim, me } = scene({ foes: [[10, 7.5], [10, 9]], seed: 5 });
      const log: unknown[] = [];
      for (let i = 0; i < 300; i++) {
        const inputs: Record<EntityId, FighterInput> = {};
        if (i % 30 === 0) inputs[me.id] = attack({ x: 1, y: 0.05 });
        if (i === 40) me.superCharge = 1;
        if (i === 40) inputs[me.id] = superIn({ x: 0.5, y: 0 });
        tick(sim, inputs);
        log.push(sim.projectiles.map((p) => [p.pos.x, p.pos.y, p.roll]), sim.units.map((u) => [u.pos.x, u.pos.y, u.hp]));
      }
      return JSON.stringify(log);
    };
    expect(play()).toBe(play());
  });

  it('봇: 평타로 적을 맞히고 기계를 세운다. 오류 없이 진행', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [14, 7, 'Z']]), [{ id: 'arcade' }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim) as [Fighter, Fighter];
    foe.maxHp = foe.hp = 1e9;
    me.superCharge = 1;
    const seen = new Set<string>();
    for (let i = 0; i < 900; i++) {
      for (const e of sim.step(new Map([[me.id, botInput(sim, me.id)]]))) seen.add(e.type);
      expect(Number.isFinite(me.pos.x)).toBe(true);
    }
    expect(seen.has('cabinetDeployed')).toBe(true);
    expect(seen.has('hit')).toBe(true);
  });
});
