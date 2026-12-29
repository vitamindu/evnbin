import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT, EVOLUTION_HP_MULT, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { FIGHTERS, getFighter, hasMobilitySkill, type FighterId } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { HEAD_TRIGGER_DIST, botInput } from '../../../src/game/bot';
import { MINE_TOUCH_EPS, secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import { isHittable } from '../../../src/game/status';
import { TICK_DT, type Dummy, type EntityId, type Fighter, type FighterInput, type Mine, type SimEvent, type Vec2 } from '../../../src/game/types';
import { attack, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick } from './helpers';

const MITE = getFighter('mite');
const A = MITE.attack;
const S = MITE.super;
const MK = A.mine!;
const HK = S.head!;
const R3 = MK.spacing / Math.sqrt(3);
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

interface SceneOpts {
  foes?: Array<[number, number]>;
  foe?: FighterId;
  power?: number;
  evolved?: boolean;
  marks?: Array<[number, number, string]>;
  dummies?: boolean;
  at?: [number, number];
  w?: number;
  h?: number;
}

/** 열린 맵. MITE(team 0)는 (3.5, 7.5) 부근, 적들은 지정한 좌표에 선다 */
function scene(o: SceneOpts = {}) {
  const sim = makeSim(
    testMap(o.w ?? 30, o.h ?? 15, [[3, 7, 'A'], ...(o.marks ?? [])]),
    [{ id: 'mite', ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) }, ...(o.foes ?? []).map((_, i) => ({ id: o.foe ?? ('rivet' as FighterId), team: 1 as const, spawnIndex: i }))],
    { dummies: o.dummies ?? false },
  );
  const [me, ...foes] = fighters(sim) as [Fighter, ...Fighter[]];
  if (o.at) me.pos = { x: o.at[0], y: o.at[1] };
  (o.foes ?? []).forEach(([x, y], i) => (foes[i]!.pos = { x, y }));
  for (const f of foes) f.maxHp = f.hp = 1e9; // 쓰러지지 않게(피해량은 maxHp - hp로 읽는다)
  return { sim, me, foes };
}

const throwAt = (sim: Sim, me: Fighter, aim: Vec2) => tick(sim, { [me.id]: attack(aim) });
const landed = (sim: Sim) => run(sim, secToTicks(MK.flightSec) + 1);
const cast = (sim: Sim, me: Fighter, aim: Vec2 | null = { x: 1, y: 0 }): SimEvent[] => {
  me.superCharge = 1;
  return tick(sim, { [me.id]: superIn(aim) });
};
const heads = (sim: Sim) => sim.units.filter((u): u is Dummy => u.type === 'dummy' && u.behavior === 'head');
const dealt = (f: Fighter) => f.maxHp - f.hp;

describe('MITE 스탯·분류', () => {
  it('딜러·지뢰형, 11레벨 체력 5500, 이동 2.5, 탱커도 이동기도 아니다', () => {
    expect(MITE.group).toBe('dealer');
    expect(MITE.hp).toBe(2750);
    expect(MITE.hp * powerMult(11)).toBe(5500);
    expect(MITE.moveSpeed).toBe(2.5);
    expect(isTankByHp('mite')).toBe(false);
    expect(hasMobilitySkill(MITE)).toBe(false);
    expect(MITE.palette.primary).toMatch(/^#/);
    expect(MITE.tagline.length).toBeGreaterThan(5);
  });

  it('평타 Tick Mine: 접촉 단일 대상 1000(11레벨 2000), 삼각형 3개 한 변 1.3·반지름 0.65, 3초, 비행 0.9초, 사거리 5, 탄창 3·재장전 2.0', () => {
    expect(A.kind).toBe('mine');
    expect(A.damage).toBe(1000);
    expect(A.damage * powerMult(11)).toBe(2000);
    expect(MK).toMatchObject({ sides: 3, spacing: 1.3, radius: 0.65, touchRadius: 0.76, lifeSec: 3, flightSec: 0.9 });
    expect(A.range).toBe(5);
    expect(A.ammo).toBe(3);
    expect(A.reload).toBe(2.0);
  });

  it('한 변 = 지름(1.3)이라 원끼리 딱 맞닿고, 접촉 판정은 삼각형 가운데까지 덮는다', () => {
    expect(MK.spacing).toBe(2 * MK.radius);
    expect(R3).toBeGreaterThan(MK.radius); // 그려지는 원만으로는 가운데에 틈이 남는다
    expect(MK.touchRadius).toBeGreaterThanOrEqual(R3);
    expect(MK.touchRadius - MK.radius).toBeLessThan(0.15); // 보이는 원과 크게 다르지 않다
    const V = [0, 1, 2].map((k) => ({ x: Math.cos((k * 2 * Math.PI) / 3) * R3, y: Math.sin((k * 2 * Math.PI) / 3) * R3 }));
    // 변 위의 모든 점은 두 꼭짓점 중 하나의 접촉 원 안(접점은 ≤ 반지름으로 포함)
    for (let k = 0; k < 3; k++) {
      const a = V[k]!;
      const b = V[(k + 1) % 3]!;
      for (let t = 0; t <= 1.0001; t += 0.01) {
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        expect(Math.min(dist(a, p), dist(b, p))).toBeLessThanOrEqual(MK.radius + MINE_TOUCH_EPS);
      }
    }
  });

  it('폭탄 사이로 못 지나간다: 중심 간격 ≤ 2×반지름이라 두 폭탄을 잇는 선분의 모든 점이 한쪽 접촉 반지름 안(몸 크기와 무관, 접촉은 몸 중심 기준)', () => {
    expect(MK.spacing).toBeLessThanOrEqual(2 * MK.radius);
    expect(MK.spacing / 2).toBeLessThanOrEqual(MK.radius + MINE_TOUCH_EPS); // 접점(중점)이 양쪽 원 위(포함)
    expect(EVOLUTION_ABILITY.mite.spacing).toBe(MK.spacing); // 육각형도 같은 한 변
  });

  it('궁극기 Time Bomb Head: 머리 체력 2250(11레벨 4500), 속도 4.0(MITE 2.5보다 빠름), 폭발 1.5·피해 2000(11레벨 4000)·넉백 = BOULDER 궁극기', () => {
    expect(S.kind).toBe('head');
    expect(HK).toMatchObject({ hp: 2250, speed: 4.0, blastRadius: 1.5, damage: 2000, knockback: getFighter('boulder').super.knockback });
    expect(HK.hp * powerMult(11)).toBe(4500);
    expect(HK.damage * powerMult(11)).toBe(4000);
    expect(HK.speed).toBeGreaterThan(MITE.moveSpeed);
  });

  it('진화 능력·설명 존재, mine/head 설정은 MITE만 가진다', () => {
    expect(EVOLUTION_TEXT.mite.length).toBeGreaterThan(5);
    expect(EVOLUTION_ABILITY.mite).toMatchObject({ sides: 6, spacing: 1.3 });
    expect(FIGHTERS.filter((f) => f.attack.mine).map((f) => f.id)).toEqual(['mite']);
    expect(FIGHTERS.filter((f) => f.super.head).map((f) => f.id)).toEqual(['mite']);
  });
});

describe('MITE 평타: 폭탄 던지기', () => {
  it('조준 지점을 중심으로 정삼각형(한 변 1.3) 3개, 꼭짓점 하나는 조준 방향. 던짐 사건이 모두에게 나간다', () => {
    const { sim, me } = scene();
    const evs = throwAt(sim, me, { x: 0.6, y: 0 }); // 3칸 앞 → 중심 (6.5, 7.5)
    expect(sim.mines).toHaveLength(3);
    const c = { x: me.pos.x + 3, y: me.pos.y };
    for (const m of sim.mines) expect(dist(m.pos, c)).toBeCloseTo(R3, 9);
    const sides = [dist(sim.mines[0]!.pos, sim.mines[1]!.pos), dist(sim.mines[1]!.pos, sim.mines[2]!.pos), dist(sim.mines[0]!.pos, sim.mines[2]!.pos)];
    for (const s of sides) expect(s).toBeCloseTo(1.3, 9);
    expect(sim.mines[0]!.pos.x).toBeCloseTo(c.x + R3, 9); // 조준 방향 꼭짓점
    const th = ofType(evs, 'mineThrow');
    expect(th).toHaveLength(1);
    expect(th[0]!.mineIds).toEqual(sim.mines.map((m) => m.id));
    expect(th[0]!.to.x).toBeCloseTo(c.x, 9);
    const pl = ofType(evs, 'mineSetPlaced');
    expect(pl).toHaveLength(1);
    expect(pl[0]!.shape).toBe('triangle');
    expect(me.ammo).toBeCloseTo(A.ammo - 1, 9);
    for (const m of sim.mines) expect(m.radius).toBe(0.65);
  });

  it('사거리 5칸으로 잘리고(스틱을 끝까지), 벽 너머에도 던질 수 있다', () => {
    const { sim, me } = scene({ marks: [[6, 7, 'X']], at: [3.5, 7.5] });
    throwAt(sim, me, { x: 1, y: 0 });
    const cx = sim.mines.reduce((a, m) => a + m.pos.x, 0) / sim.mines.length;
    expect(cx).toBeCloseTo(me.pos.x + A.range, 6); // 스틱을 끝까지 → 정확히 사거리 5칸이 중심
    expect(sim.mines).toHaveLength(3); // 벽(6,7) 너머에 놓인다
    expect(sim.mines.every((m) => m.pos.x > 7)).toBe(true);
  });

  it('이동 불가 꼭짓점은 건너뛰고, 하나도 못 놓으면 취소(탄창 유지)', () => {
    const { sim, me } = scene({ marks: [[8, 7, 'X'], [8, 6, 'X'], [8, 8, 'X'], [9, 7, 'X'], [9, 6, 'X'], [9, 8, 'X'], [7, 6, 'X'], [7, 7, 'X'], [7, 8, 'X'], [10, 7, 'X'], [10, 6, 'X'], [10, 8, 'X']] });
    me.pos = { x: 3.5, y: 7.5 };
    const before = me.ammo;
    const evs = throwAt(sim, me, { x: 1, y: 0 }); // 중심 (8.5, 7.5): 꼭짓점 모두 벽 안
    expect(sim.mines).toHaveLength(0);
    expect(ofType(evs, 'mineThrow')).toHaveLength(0);
    expect(me.ammo).toBeGreaterThanOrEqual(before);
  });

  it('새로 던져도 이전 폭탄은 사라지지 않는다(세트 수 제한 없음)', () => {
    const { sim, me } = scene();
    throwAt(sim, me, { x: 0.6, y: 0 });
    run(sim, 2);
    throwAt(sim, me, { x: 0.6, y: 0.5 });
    expect(sim.mines).toHaveLength(6);
    expect(new Set(sim.mines.map((m) => m.setId)).size).toBe(2);
  });

  it('양 팀 모두에게 보인다: 폭탄은 sim.mines 한 목록(팀 필터 없음)이고 team 필드만 다르다', () => {
    const { sim, me } = scene({ foes: [[20, 3]] });
    throwAt(sim, me, { x: 0.6, y: 0 });
    for (const m of sim.mines) expect(m.team).toBe(me.team);
    expect(sim.mines.length).toBe(3);
  });
});

describe('MITE 폭탄: 접촉 폭발(반경 1.2 범위)', () => {
  /** 폭탄이 놓일 중심 (cx, 7.5)에 적이 서 있게 하고, 착지까지 기다린다 */
  function armed(o: SceneOpts = {}) {
    const s = scene({ ...o });
    throwAt(s.sim, s.me, { x: 0.6, y: 0 });
    return s;
  }

  it('착지 전에는 닿아도 무반응, 착지하는 틱에 닿아 있으면 그 틱에 폭발한다', () => {
    const { sim, me, foes } = armed({ foes: [[6.5 + R3, 7.5]] }); // 꼭짓점 위(가운데는 비어 있다)
    expect(sim.mines).toHaveLength(3); // 던지는 틱에 이미 적이 안에 있어도
    expect(dealt(foes[0]!)).toBe(0);
    const evs = run(sim, secToTicks(MK.flightSec) + 1);
    expect(ofType(evs, 'mineBlast').length).toBeGreaterThan(0);
    expect(dealt(foes[0]!)).toBeGreaterThanOrEqual(A.damage);
    void me;
  });

  it('자동 조준처럼 삼각형 정중앙에 가만히 선 적에게도 터진다', () => {
    const { sim, foes } = armed({ foes: [[6.5, 7.5]] });
    const c = sim.mines.reduce((a, m) => ({ x: a.x + m.pos.x / 3, y: a.y + m.pos.y / 3 }), { x: 0, y: 0 });
    foes[0]!.pos = { ...c };
    const evs = landed(sim);
    expect(ofType(evs, 'mineBlast').filter((b) => !b.auto)).toHaveLength(3); // 셋 모두 닿아 있다
    expect(dealt(foes[0]!)).toBe(3 * A.damage);
  });

  it('닿은 적 중 한 명만 맞는다(여럿이 동시에 닿아도 가장 가까운 1명), 피해 1000', () => {
    const { sim, foes } = armed({ foes: [[6.5 + R3 + 0.3, 7.5], [6.5 + R3 + 0.7, 7.5]] });
    // 맨 앞 꼭짓점(6.5+R3, 7.5) 하나만 보고: 나머지 두 폭탄도 닿지만 같은 틱에 각자 가장 가까운 1명씩
    landed(sim);
    const a = dealt(foes[0]!);
    const b = dealt(foes[1]!);
    expect(a + b).toBeGreaterThanOrEqual(A.damage);
    // 한 폭탄 한 사람: 폭발 사건 수 = 맞은 횟수
    const total = (a + b) / A.damage;
    expect(Number.isInteger(total)).toBe(true);
  });

  it('접촉하면 반경 1.2(+몸 반지름) 범위 피해: 닿지 않았어도 범위 안 적은 맞고, 밖은 안 맞고, 대상당 1번만', () => {
    const { sim, me, foes } = scene({ foes: [[20, 7.5], [20.4, 7.5], [21.0, 7.5], [24, 7.5]], marks: [] });
    me.pos = { x: 15.5, y: 7.5 };
    sim.mines.push({ id: 9001, type: 'mine', ownerId: me.id, team: 0, pos: { x: 20.2, y: 7.5 }, radius: MK.radius, setId: 99, throwTick: 0, landTick: 0, expireTick: 9999 });
    const evs = run(sim, 2);
    const blasts = ofType(evs, 'mineBlast');
    expect(blasts).toHaveLength(1);
    expect(blasts[0]!.auto).toBe(false);
    expect(blasts[0]!.radius).toBe(MK.blastRadius);
    expect(dealt(foes[0]!)).toBe(A.damage);
    expect(dealt(foes[1]!)).toBe(A.damage);
    expect(dealt(foes[2]!)).toBe(A.damage); // 접촉 반지름 0.76 밖(0.8)이지만 폭발 반경 안
    expect(dealt(foes[3]!)).toBe(0);
    expect(sim.mines.find((m) => m.id === 9001)).toBeUndefined();
  });

  it('11레벨 피해 ×2 = 2000', () => {
    const { sim, me, foes } = scene({ foes: [[20, 7.5]], power: 11 });
    me.pos = { x: 15.5, y: 7.5 };
    sim.mines.push({ id: 9001, type: 'mine', ownerId: me.id, team: 0, pos: { x: 20, y: 7.5 }, radius: MK.radius, setId: 99, throwTick: 0, landTick: 0, expireTick: 9999 });
    const evs = run(sim, 2);
    expect(ofType(evs, 'hit')[0]!.damage).toBe(2000);
    expect(dealt(foes[0]!)).toBe(2000);
  });

  it('허수아비(연습장 더미)도 닿으면 터진다', () => {
    const { sim, me } = scene({ dummies: false });
    const d = sim.units.find((u) => u.type === 'dummy');
    expect(d).toBeUndefined(); // 이 맵엔 더미가 없다: 더미를 직접 세워서 확인
    const dummy: Dummy = { id: 777, type: 'dummy', behavior: 'idle', team: 1, pos: { x: 20, y: 7.5 }, spawn: { x: 20, y: 7.5 }, radius: 0.45, hp: 6000, maxHp: 6000, alive: true, respawnTick: 0, facing: 0, lastCombatTick: -9999 };
    (sim as unknown as { addUnit(u: Dummy): void }).addUnit(dummy);
    sim.mines.push({ id: 9001, type: 'mine', ownerId: me.id, team: 0, pos: { x: 20.3, y: 7.5 }, radius: MK.radius, setId: 99, throwTick: 0, landTick: 0, expireTick: 9999 });
    run(sim, 2);
    expect(dummy.hp).toBe(6000 - A.damage);
  });

  it('아군은 통과해도 터지지 않는다(소유자 포함)', () => {
    const s = scene({ foes: [] });
    throwAt(s.sim, s.me, { x: 0.6, y: 0 });
    // 소유자가 폭탄 한가운데로 걸어 들어간다
    run(s.sim, secToTicks(MK.flightSec) + 1);
    s.me.pos = { ...s.sim.mines[0]!.pos };
    const evs = run(s.sim, 5);
    expect(ofType(evs, 'mineBlast')).toHaveLength(0);
    expect(s.sim.mines).toHaveLength(3);
  });

  it('소환물(TOTEM 골렘)이 닿아도 터지지 않는다. 한 폭탄이 터져도 나머지는 그대로다', () => {
    const { sim, me, foes } = scene({ foes: [[15, 7.5]], foe: 'totem' });
    me.pos = { x: 10.5, y: 7.5 };
    const owner = foes[0]!;
    owner.superCharge = 1;
    tick(sim, { [owner.id]: superIn({ x: -1, y: 0 }) });
    const golem = sim.units.find((u) => u.type === 'dummy' && u.behavior === 'golem')!;
    golem.pos = { x: 20, y: 3.5 };
    sim.mines.push({ id: 9001, type: 'mine', ownerId: me.id, team: 0, pos: { ...golem.pos }, radius: MK.radius, setId: 98, throwTick: 0, landTick: 0, expireTick: 9999 });
    sim.mines.push({ id: 9002, type: 'mine', ownerId: me.id, team: 0, pos: { x: 15.2, y: 7.5 }, radius: MK.radius, setId: 99, throwTick: 0, landTick: 0, expireTick: 9999 });
    sim.mines.push({ id: 9003, type: 'mine', ownerId: me.id, team: 0, pos: { x: 25, y: 12 }, radius: MK.radius, setId: 99, throwTick: 0, landTick: 0, expireTick: 9999 });
    const evs = run(sim, 1);
    const blasts = ofType(evs, 'mineBlast');
    expect(blasts.map((b) => b.mineId)).toEqual([9002]); // 골렘 옆 폭탄은 안 터지고 오너 옆 것만
    expect(sim.mines.map((m) => m.id).sort()).toEqual([9001, 9003]);
  });
});

describe('MITE 폭탄: 3초 자동 소멸(피해 없음)', () => {
  it('착지 3초 뒤 소멸 사건(auto)만 나가고 피해·넉백은 없다(폭탄 가까이 선 적·소환물도 안 다친다)', () => {
    const { sim, me, foes } = scene({ foes: [[20, 7.5]] });
    me.pos = { x: 15.5, y: 7.5 };
    // 적이 폭탄 반지름 밖(1.1칸)이지만 연출 반경(1.2) 안에 서 있다
    sim.mines.push({ id: 9001, type: 'mine', ownerId: me.id, team: 0, pos: { x: 18.9, y: 7.5 }, radius: MK.radius, setId: 99, throwTick: 0, landTick: 0, expireTick: secToTicks(MK.lifeSec) });
    const evs = run(sim, secToTicks(MK.lifeSec) + 2);
    const blasts = ofType(evs, 'mineBlast');
    expect(blasts).toHaveLength(1);
    expect(blasts[0]!.auto).toBe(true);
    expect(blasts[0]!.targetId).toBeNull();
    expect(blasts[0]!.radius).toBe(MK.blastRadius);
    expect(ofType(evs, 'hit')).toHaveLength(0);
    expect(dealt(foes[0]!)).toBe(0);
    expect(foes[0]!.pos).toEqual({ x: 20, y: 7.5 });
    expect(sim.mines).toHaveLength(0);
  });

  it('던진 폭탄은 착지 후 정확히 3초(90틱) 뒤에 사라진다', () => {
    const { sim, me } = scene();
    throwAt(sim, me, { x: 0.6, y: 0 });
    const m = sim.mines[0]!;
    expect(m.expireTick - m.landTick).toBe(secToTicks(3));
    expect(m.landTick - m.throwTick).toBe(secToTicks(0.9));
    runUntil(sim, () => sim.tick >= m.expireTick - 1);
    expect(sim.mines).toHaveLength(3);
    run(sim, 1);
    expect(sim.mines).toHaveLength(0);
  });
});

describe('MITE 궁극기: 시한폭탄 머리', () => {
  it('던지면 머리 개체(소환물)가 생기고 MITE는 headless, 게이지 소모. 본체는 이동·평타 그대로', () => {
    const { sim, me } = scene({ foes: [[20, 7.5]], power: 11 });
    const evs = cast(sim, me);
    expect(me.superCharge).toBe(0);
    expect(me.headless).toBe(true);
    const hs = heads(sim);
    expect(hs).toHaveLength(1);
    expect(hs[0]!.hp).toBe(4500);
    expect(hs[0]!.ownerId).toBe(me.id);
    expect(hs[0]!.team).toBe(0);
    expect(ofType(evs, 'headThrown')).toHaveLength(1);
    // 본체: 이동과 평타 가능
    const x0 = me.pos.x;
    run(sim, 10, { [me.id]: { move: { x: 0, y: 1 } } });
    expect(me.pos.y).toBeGreaterThan(7.5);
    expect(me.pos.x).toBeCloseTo(x0, 6);
    throwAt(sim, me, { x: 0.5, y: 0 });
    expect(sim.mines.length).toBe(3);
  });

  it('머리가 없는 동안(headless)에는 궁극기를 다시 못 쓴다', () => {
    const { sim, me } = scene({ foes: [[25, 7.5]] });
    cast(sim, me);
    me.superCharge = 1;
    const n = ofType(tick(sim, { [me.id]: superIn(null) }), 'headThrown').length;
    expect(n).toBe(0);
    expect(me.superCharge).toBe(1); // 게이지 유지
  });

  it('가장 가까운 적을 속도 4.0으로 쫓는다(MITE보다 빠르다)', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5], [20, 7.5]] });
    cast(sim, me);
    const h = heads(sim)[0]!;
    expect(h.chaseTargetId).toBe(foes[0]!.id); // 던진 틱부터 가장 가까운 적
    const p0 = { ...h.pos };
    tick(sim);
    expect(h.chaseTargetId).toBe(foes[0]!.id);
    expect(dist(h.pos, p0)).toBeCloseTo(HK.speed * TICK_DT, 2);
  });

  it('벽을 통과하지 않고 길을 돌아서 쫓는다', () => {
    // 세로 벽(x=8, y 1..11)이 가로막고, 위(y=12~13)가 열려 있다
    const marks: Array<[number, number, string]> = [];
    for (let y = 1; y <= 11; y++) marks.push([8, y, 'X']);
    const { sim, me, foes } = scene({ foes: [[12.5, 7.5]], marks });
    foes[0]!.hp = foes[0]!.maxHp = 1e9;
    cast(sim, me);
    const evs = runUntil(sim, () => !heads(sim)[0]!.alive, 600);
    expect(ofType(evs, 'headBlast')).toHaveLength(1);
    expect(dealt(foes[0]!)).toBeGreaterThan(0);
    // 폭발 자리는 적 근처(벽 이쪽이 아니라)
    const blast = ofType(evs, 'headBlast')[0]!;
    expect(blast.pos.x).toBeGreaterThan(9);
  });

  it('닿으면 폭발: 반경 1.5 안 모든 적에게 피해 4000(11레벨) + 넉백 2.5, 소환물도 피해, 머리가 돋아나고 사건이 나간다', () => {
    const { sim, me, foes } = scene({ foes: [[10.5, 7.5], [11.2, 8.4], [16, 7.5]], power: 11 });
    foes[2]!.hp = foes[2]!.maxHp = 1e9;
    cast(sim, me);
    const h = heads(sim)[0]!;
    h.pos = { x: 9.7, y: 7.5 };
    const evs = run(sim, 3);
    expect(ofType(evs, 'headBlast')).toHaveLength(1);
    const hits = ofType(evs, 'hit').filter((e) => e.sourceId === me.id);
    expect(hits.length).toBe(2); // 반경 1.5(+몸) 안의 두 명
    for (const e of hits) expect(e.damage).toBe(4000);
    expect(dealt(foes[2]!)).toBe(0);
    expect(foes[0]!.action?.kind).toBe('knockback');
    expect(me.headless).toBeUndefined();
    expect(ofType(evs, 'headRegrow')).toHaveLength(1);
    expect(h.alive).toBe(false);
    expect(ofType(evs, 'death').some((e) => e.unitId === h.id)).toBe(true);
  });

  it('넉백 거리는 BOULDER 궁극기(2.5)와 같다', () => {
    const { sim, me, foes } = scene({ foes: [[12, 7.5]] });
    cast(sim, me);
    const h = heads(sim)[0]!;
    h.pos = { x: 11.2, y: 7.5 };
    run(sim, 20);
    expect(foes[0]!.pos.x - 12).toBeCloseTo(HK.knockback, 0);
  });

  it('소환물(SPARK 포탑)도 폭발 피해를 입는다', () => {
    const { sim, me, foes } = scene({ foes: [[10.5, 7.5]], foe: 'spark' });
    const spark = foes[0]!;
    spark.superCharge = 1;
    tick(sim, { [spark.id]: superIn({ x: 1, y: 0 }) }); // 포탑을 오른쪽(MITE 반대)으로
    const turret = sim.units.find((u): u is Dummy => u.type === 'dummy' && u.behavior === 'turret' && u.ownerId === spark.id)!;
    turret.pos = { x: 10.9, y: 8.2 };
    const hp0 = turret.hp;
    cast(sim, me);
    const h = heads(sim)[0]!;
    h.pos = { x: 10.5, y: 7.2 };
    run(sim, 3);
    expect(turret.hp).toBeLessThan(hp0);
  });

  it('적이 부수면 터지지 않는다: 피해·폭발 없음, headKilled, 머리가 다시 돋는다', () => {
    const { sim, me, foes } = scene({ foes: [[14, 7.5]] });
    cast(sim, me);
    const h = heads(sim)[0]!;
    h.pos = { x: 8.5, y: 7.5 };
    h.hp = 1;
    // 적이 쏜 탄에 맞아 죽도록: 적을 (12,7.5)에 두고 머리 쪽(-x)으로 평타
    foes[0]!.pos = { x: 11, y: 7.5 };
    const evs = run(sim, 40, (i) => (i === 0 ? { [foes[0]!.id]: attack({ x: -1, y: 0 }) } : {}));
    expect(h.alive).toBe(false);
    expect(ofType(evs, 'headKilled')).toHaveLength(1);
    expect(ofType(evs, 'headBlast')).toHaveLength(0);
    expect(ofType(evs, 'hit').filter((e) => e.targetId !== h.id)).toHaveLength(0);
    expect(me.headless).toBeUndefined();
    expect(ofType(evs, 'headRegrow')).toHaveLength(1);
    expect(sim.mines).toHaveLength(0); // 진화 아님
  });

  it('타깃이 죽으면 다음으로 가까운 적을 이어서 쫓는다', () => {
    const { sim, me, foes } = scene({ foes: [[14.5, 7.5], [20, 7.5]] });
    cast(sim, me);
    const h = heads(sim)[0]!;
    tick(sim);
    expect(h.chaseTargetId).toBe(foes[0]!.id);
    foes[0]!.alive = false;
    foes[0]!.hp = 0;
    foes[0]!.respawnTick = 1e9;
    tick(sim);
    expect(h.chaseTargetId).toBe(foes[1]!.id);
    expect(h.alive).toBe(true);
  });

  it('죽여도 킬로 안 센다: 머리 개체는 소환물이다(ownerId가 있고 부활하지 않는다)', () => {
    const { sim, me, foes } = scene({ foes: [[14, 7.5]] });
    cast(sim, me);
    const h = heads(sim)[0]!;
    h.pos = { x: 8.5, y: 7.5 };
    h.hp = 1;
    foes[0]!.pos = { x: 11, y: 7.5 };
    run(sim, 40, (i) => (i === 0 ? { [foes[0]!.id]: attack({ x: -1, y: 0 }) } : {}));
    expect(h.alive).toBe(false);
    expect(h.respawnTick).toBeGreaterThan(1e8);
    expect(sim.match.score).toEqual([0, 0]);
  });

  it('진화: 머리가 폭발하면 그 자리에 육각형(한 변 1.3) 폭탄 6개. 부서진 머리는 안 놓는다. 평타 폭탄과 같은 성질', () => {
    const e = scene({ foes: [[12, 7.5]], evolved: true });
    cast(e.sim, e.me);
    const h = heads(e.sim)[0]!;
    h.pos = { x: 11.2, y: 7.5 };
    const evs = run(e.sim, 3);
    const placed = ofType(evs, 'mineSetPlaced').filter((p) => p.shape === 'hexagon');
    expect(placed).toHaveLength(1);
    const hex = e.sim.mines;
    expect(hex).toHaveLength(6);
    const ctr = { x: hex.reduce((a, m) => a + m.pos.x, 0) / 6, y: hex.reduce((a, m) => a + m.pos.y, 0) / 6 };
    for (let i = 0; i < 6; i++) {
      expect(dist(hex[i]!.pos, hex[(i + 1) % 6]!.pos)).toBeCloseTo(1.3, 9);
      expect(dist(hex[i]!.pos, ctr)).toBeCloseTo(1.3, 9);
    }
    expect(hex.every((m) => m.radius === 0.65 && m.expireTick - m.landTick === secToTicks(3))).toBe(true);
    // 평타 폭탄과 같은 성질: 닿은 적 1명에게 1000×1.1
    const foe = e.foes[0]!;
    foe.pos = { ...hex[0]!.pos };
    foe.action = null; // 폭발 넉백을 끝낸다
    foe.hp = foe.maxHp = 1e9;
    run(e.sim, secToTicks(MK.flightSec) + 2);
    expect(dealt(foe)).toBeGreaterThanOrEqual(Math.round(A.damage * EVOLUTION_DAMAGE_MULT));

    const n = scene({ foes: [[12, 7.5]], evolved: true });
    cast(n.sim, n.me);
    const hh = heads(n.sim)[0]!;
    hh.pos = { x: 8.5, y: 7.5 };
    hh.hp = 1;
    n.foes[0]!.pos = { x: 11, y: 7.5 };
    run(n.sim, 40, (i) => (i === 0 ? { [n.foes[0]!.id]: attack({ x: -1, y: 0 }) } : {}));
    expect(n.sim.mines).toHaveLength(0);
    // 진화하지 않았으면 폭발해도 육각형 없음
    const p = scene({ foes: [[12, 7.5]] });
    cast(p.sim, p.me);
    heads(p.sim)[0]!.pos = { x: 11.2, y: 7.5 };
    run(p.sim, 3);
    expect(p.sim.mines).toHaveLength(0);
  });

  it('진화: 체력 ×1.1, 피해 ×1.1(머리 폭발도)', () => {
    const e = scene({ foes: [[12, 7.5]], evolved: true, power: 11 });
    expect(e.me.maxHp).toBe(Math.round(5500 * EVOLUTION_HP_MULT));
    cast(e.sim, e.me);
    heads(e.sim)[0]!.pos = { x: 11.2, y: 7.5 };
    const evs = run(e.sim, 3);
    expect(ofType(evs, 'hit').find((h) => h.sourceId === e.me.id)!.damage).toBe(Math.round(4000 * EVOLUTION_DAMAGE_MULT));
  });

  it('CHAINER가 복사해 던질 수 있다: 소유자 CHAINER, 본체 headless 없음, 진화 CHAINER도 육각형 없음', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'chainer', evolved: true }, { id: 'rivet', team: 1 }], { dummies: false });
    const [ch, foe] = fighters(sim) as [Fighter, Fighter];
    foe.pos = { x: 12, y: 7.5 };
    foe.maxHp = foe.hp = 1e9;
    ch.copiedSuperId = 'mite';
    ch.copiedSuperExpiresTick = 99999;
    ch.superCharge = 1;
    tick(sim, { [ch.id]: superIn({ x: 1, y: 0 }) });
    const h = heads(sim)[0]!;
    expect(h.ownerId).toBe(ch.id);
    expect(h.superSourceId).toBe('mite');
    expect(ch.headless).toBeUndefined();
    expect(ch.copiedSuperId).toBeUndefined();
    h.pos = { x: 11.2, y: 7.5 };
    const evs = run(sim, 3);
    expect(ofType(evs, 'hit').some((e) => e.sourceId === ch.id && e.targetId === foe.id)).toBe(true);
    expect(sim.mines).toHaveLength(0);
  });
});

describe('MITE 결정성·봇', () => {
  it('같은 시드·같은 입력이면 폭탄·머리 상태가 같다', () => {
    const play = () => {
      const { sim, me } = scene({ foes: [[16, 7.5], [16, 10]], evolved: true });
      const log: unknown[] = [];
      for (let i = 0; i < 400; i++) {
        const inputs: Record<EntityId, FighterInput> = {};
        if (i % 40 === 0) inputs[me.id] = attack({ x: 0.8, y: 0.1 });
        if (i === 50) me.superCharge = 1;
        if (i === 50) inputs[me.id] = superIn(null);
        tick(sim, inputs);
        log.push(sim.mines.map((m) => [m.id, m.pos.x, m.pos.y]), sim.units.map((u) => [u.pos.x, u.pos.y, u.hp]));
      }
      return JSON.stringify(log);
    };
    expect(play()).toBe(play());
  });

  it('봇: 적이 가까우면 폭탄을 던지고 머리를 던진다(궁극기 게이지가 차면). 오류 없이 진행', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [24, 7, 'Z']]), [{ id: 'mite' }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim) as [Fighter, Fighter];
    foe.maxHp = foe.hp = 1e9;
    me.superCharge = 1;
    const seen = new Set<string>();
    for (let i = 0; i < 900; i++) {
      for (const e of sim.step(new Map([[me.id, botInput(sim, me.id)]]))) seen.add(e.type);
      expect(Number.isFinite(me.pos.x)).toBe(true);
    }
    expect(seen.has('mineThrow')).toBe(true);
    expect(seen.has('headThrown')).toBe(true);
    expect(HEAD_TRIGGER_DIST).toBeGreaterThan(0);
  });
});

describe('MITE 서버 가시성', () => {
  it('폭탄은 양 팀 모두의 스냅샷에 실리고, 던짐·세트 사건도 양 팀에게 간다(비공개 필터 없음)', async () => {
    const { Match } = await import('../../../server/match');
    const sent: Record<string, string[]> = { m: [], e: [] };
    const match = new Match(
      {
        seed: 3,
        mapId: 'blossom-arena',
        mode: 'teamfight',
        roster: [
          { playerId: 'm', name: 'M', team: 0, fighterId: 'mite', bot: false },
          { playerId: 'e', name: 'E', team: 1, fighterId: 'boulder', bot: false },
        ],
      },
      { send: (pid, d) => sent[pid]!.push(d), isConnected: () => true, onEnd: () => {} },
    );
    match.pushInput('m', { t: 'input', seq: 1, move: { x: 0, y: 0 }, attack: [0.3, 0] });
    for (let i = 0; i < 6; i++) match.step();
    const snaps = (pid: string) => sent[pid]!.map((s) => JSON.parse(s) as { t: string; snap?: { mines?: Mine[]; events: SimEvent[] } }).flatMap((x) => (x.t === 'snap' && x.snap ? [x.snap] : []));
    for (const pid of ['m', 'e']) {
      const last = snaps(pid).at(-1)!;
      expect(last.mines?.length, pid).toBe(3);
      expect(snaps(pid).some((s) => s.events.some((e) => e.type === 'mineThrow')), pid).toBe(true);
      expect(snaps(pid).some((s) => s.events.some((e) => e.type === 'mineSetPlaced')), pid).toBe(true);
    }
    expect(isHittable(match.sim.units[0]!)).toBe(true);
  });
});

describe('MITE 폭탄 사이로 못 지나간다(반지름 0.65, 한 변 1.3 = 딱 접함)', () => {
  /** 세트를 직접 놓고, 한쪽에서 반대편으로 곧장 걸어 지나가려는 파이터가 반드시 폭탄에 닿아 터지는지 본다 */
  const smallest = FIGHTERS.map((f) => f.id).sort((a, b) => getFighter(a).moveSpeed - getFighter(b).moveSpeed);
  const fastest = smallest[smallest.length - 1]!;
  const normal: FighterId = 'rivet';

  const walk = (foeId: FighterId, sides: number, deg: number, off: number) => {
    const s = scene({ foes: [[20, 7.5]], foe: foeId });
    s.sim.mines.length = 0;
    const c = { x: 20, y: 7.5 };
    const R = MK.spacing / (2 * Math.sin(Math.PI / sides));
    for (let k = 0; k < sides; k++) {
      const a = (k * 2 * Math.PI) / sides;
      s.sim.mines.push({ id: 9000 + k, type: 'mine', ownerId: s.me.id, team: 0, pos: { x: c.x + Math.cos(a) * R, y: c.y + Math.sin(a) * R }, radius: MK.radius, setId: 1, throwTick: 0, landTick: 0, expireTick: 9999 });
    }
    const a = (deg * Math.PI) / 180;
    const dir = { x: Math.cos(a), y: Math.sin(a) };
    const foe = s.foes[0]!;
    foe.pos = { x: c.x - dir.x * 3 - dir.y * off, y: c.y - dir.y * 3 + dir.x * off };
    const evs: SimEvent[] = [];
    for (let i = 0; i < 160; i++) evs.push(...tick(s.sim, { [foe.id]: { move: dir } }));
    return ofType(evs, 'mineBlast').some((b) => !b.auto);
  };

  for (const foeId of [normal, fastest]) {
    it(`${foeId}: 삼각형을 24방향 × 7간격(168회) 어느 각도로 가로질러도 폭탄에 닿아 터진다`, () => {
      let crossings = 0;
      let blasts = 0;
      for (let deg = 0; deg < 360; deg += 15) {
        for (let off = -0.45; off <= 0.451; off += 0.15) {
          crossings++;
          if (walk(foeId, 3, deg, off)) blasts++;
        }
      }
      expect(crossings).toBe(168);
      expect(blasts).toBe(crossings);
    });

    it(`${foeId}: 육각형 링 안쪽으로 24방향 어느 경로로 들어가도 폭탄에 닿아 터진다(접점 틈 포함)`, () => {
      let crossings = 0;
      let blasts = 0;
      for (let deg = 0; deg < 360; deg += 15) {
        for (const off of [0, 0.25, -0.25, 0.5 * Math.sin(Math.PI / 6) * 0.99]) {
          crossings++;
          if (walk(foeId, 6, deg + 0.37, off)) blasts++;
        }
      }
      expect(blasts).toBe(crossings);
    });
  }

  it('접점(두 원의 접하는 점)을 정확히 지나가도 폭발한다(삼각형 한 변의 중점, 한 틱에 접점을 건너뛰는 빠른 걸음)', () => {
    const s = scene({ foes: [[20, 7.5]], foe: fastest });
    s.sim.mines.length = 0;
    const foe = s.foes[0]!;
    // 두 폭탄: (20, 7.5 ± 반지름) → 접점 (20, 7.5). 적이 x축 방향으로 가로지른다
    for (const [i, y] of [7.5 - MK.radius, 7.5 + MK.radius].entries()) {
      s.sim.mines.push({ id: 9100 + i, type: 'mine', ownerId: s.me.id, team: 0, pos: { x: 20, y }, radius: MK.radius, setId: 1, throwTick: 0, landTick: 0, expireTick: 9999 });
    }
    foe.pos = { x: 19.93, y: 7.5 };
    const evs: SimEvent[] = [];
    for (let i = 0; i < 8; i++) evs.push(...tick(s.sim, { [foe.id]: { move: { x: 1, y: 0 } } }));
    expect(ofType(evs, 'mineBlast').some((b) => !b.auto)).toBe(true);
  });

  it('육각형(진화) 세트: 한 변 1.3, 이웃한 두 원이 딱 접하고 가운데는 비어 있다(링)', () => {
    const e = scene({ foes: [[12, 7.5]], evolved: true });
    cast(e.sim, e.me);
    const h = heads(e.sim)[0]!;
    h.pos = { x: 11.2, y: 7.5 };
    run(e.sim, 3);
    const hex = e.sim.mines;
    expect(hex).toHaveLength(6);
    const ctr = { x: hex.reduce((a, m) => a + m.pos.x, 0) / 6, y: hex.reduce((a, m) => a + m.pos.y, 0) / 6 };
    for (let i = 0; i < 6; i++) {
      expect(dist(hex[i]!.pos, hex[(i + 1) % 6]!.pos) / 2).toBeLessThanOrEqual(MK.radius + MINE_TOUCH_EPS);
      expect(dist(hex[i]!.pos, ctr)).toBeGreaterThan(MK.touchRadius);
    }
  });
});
