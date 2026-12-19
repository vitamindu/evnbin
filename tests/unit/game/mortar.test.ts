import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { botInput } from '../../../src/game/bot';
import type { Dummy, Fighter } from '../../../src/game/types';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const MORTAR = getFighter('mortar');
const A = MORTAR.attack;
const S = MORTAR.super;
const B = S.battery!;

interface SceneOpts {
  foes?: Array<[number, number]>;
  foe?: FighterId;
  evolved?: boolean;
  power?: number;
}

/** 30×15 열린 맵. MORTAR(team 0)는 (3.5, 7.5), 적들은 지정한 좌표(체력 무한) */
function scene(o: SceneOpts = {}) {
  const sim = makeSim(
    testMap(30, 15, [[3, 7, 'A']]),
    [{ id: 'mortar', ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) }, ...(o.foes ?? []).map((_, i) => ({ id: o.foe ?? ('rivet' as FighterId), team: 1 as const, spawnIndex: i }))],
    { dummies: false, seed: 1 },
  );
  const [me, ...foes] = fighters(sim) as [Fighter, ...Fighter[]];
  (o.foes ?? []).forEach(([x, y], i) => {
    foes[i]!.pos = { x, y };
    foes[i]!.maxHp = foes[i]!.hp = 1e9;
  });
  return { sim, me, foes };
}

const dealt = (f: Fighter) => f.maxHp - f.hp;
const battery = (sim: ReturnType<typeof scene>['sim']) => sim.units.find((u): u is Dummy => u.type === 'dummy' && u.battery === true);

describe('MORTAR 스탯', () => {
  it('딜러·포격형, 11레벨 체력 5400, 이동 2.4', () => {
    expect(MORTAR.group).toBe('dealer');
    expect(MORTAR.hp).toBe(2700);
    expect(MORTAR.moveSpeed).toBe(2.4);
  });
  it('평타 돈다발: 900(11레벨 1800), 사거리 6, 지폐 5장 ±35°(70°) 300씩(11레벨 600)', () => {
    expect(A.damage).toBe(900);
    expect(A.range).toBe(6);
    expect(A.projectileSpeed).toBe(9);
    expect(A.ammo).toBe(3);
    expect(A.reload).toBe(1.8);
    expect(A.bundle).toMatchObject({ count: 5, coneDeg: 70, damage: 300, range: 2.5 });
  });
  it('궁극기: battery 5칸, 체력 2500, 25초, 5초마다 1500', () => {
    expect(S.kind).toBe('battery');
    expect(S.range).toBe(5);
    expect(B).toMatchObject({ hp: 2500, lifeSec: 25, interval: 5, fireRange: 8, damage: 1500, aoeRadius: 0.7, flightSec: 0.9 });
  });
  it('진화 문구·능력', () => {
    expect(EVOLUTION_TEXT.mortar).toContain('10');
    expect(EVOLUTION_ABILITY.mortar.range).toBe(10);
  });
});

describe('MORTAR 돈다발', () => {
  it('적을 맞히면 본탄 900 + 뒤로 퍼진 지폐가 다른 적에게 300씩', () => {
    const { sim, me, foes } = scene({ foes: [[7.5, 7.5], [9.0, 7.5]] });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const ev = run(sim, 40);
    expect(ofType(ev, 'billScatter')).toHaveLength(1);
    expect(dealt(foes[0]!)).toBe(900); // 지폐는 맞은 대상을 다시 맞히지 않는다
    expect(dealt(foes[1]!)).toBeGreaterThan(0);
    expect(dealt(foes[1]!) % 300).toBe(0);
  });
  it('지폐는 적을 관통한다: 일렬로 선 두 번째·세 번째 적도 맞힌다', () => {
    const { sim, me, foes } = scene({ foes: [[7.5, 7.5], [8.6, 7.5], [9.7, 7.5]] });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 40);
    expect(dealt(foes[0]!)).toBe(900);
    expect(dealt(foes[1]!)).toBeGreaterThan(0);
    expect(dealt(foes[2]!)).toBeGreaterThan(0);
  });
  it('지폐 적중도 궁극기를 충전한다(본탄 + 지폐)', () => {
    const { sim, me } = scene({ foes: [[7.5, 7.5], [9.0, 7.5]] });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 40);
    expect(me.superCharge).toBeGreaterThan(A.superChargePerHit + 1e-9);
  });
  it('아무도 못 맞히면 퍼지지 않는다', () => {
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(run(sim, 60), 'billScatter')).toHaveLength(0);
  });
});

describe('MORTAR 궁극기 폭탄 포탑', () => {
  it('조준 지점(최대 5칸)에 세우고, 5초 뒤 가장 가까운 적에게 포탄 1500(11레벨 3000)', () => {
    const { sim, me, foes } = scene({ foes: [[10.5, 7.5], [11.5, 7.5]], power: 11 });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const t = battery(sim)!;
    expect(t.alive).toBe(true);
    expect(t.pos.x).toBeCloseTo(me.pos.x + 5, 0);
    expect(t.maxHp).toBe(5000);
    const ev = run(sim, 5 * 30 + 40);
    const shots = ofType(ev, 'batteryShot');
    expect(shots.length).toBeGreaterThanOrEqual(1);
    expect(shots[0]!.to.x).toBeCloseTo(10.5, 0);
    expect(dealt(foes[0]!)).toBeGreaterThan(0);
    expect(me.superCharge).toBeGreaterThan(0); // 포탄 적중도 궁극기를 채운다
  });
  it('시전자당 하나: 다시 세우면 교체', () => {
    const { sim, me } = scene();
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const first = battery(sim)!;
    me.superCharge = 1;
    run(sim, 40);
    me.superCharge = 1;
    const ev = tick(sim, { [me.id]: superIn({ x: 0, y: 1 }) });
    expect(ofType(ev, 'battery')[0]!.replaced).toBe(true);
    expect(sim.units.filter((u) => u.type === 'dummy' && (u as Dummy).battery)).toHaveLength(1);
    expect(battery(sim)!.id).toBe(first.id);
  });
  it('25초가 지나면 사라진다', () => {
    const { sim, me } = scene();
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const ev = run(sim, 26 * 30);
    expect(ofType(ev, 'batteryEnd')).toHaveLength(1);
    expect(battery(sim)!.alive).toBe(false);
  });
  it('적이 부술 수 있다', () => {
    const { sim, me } = scene({ foes: [[8.5, 7.5]] });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const t = battery(sim)!;
    (sim as unknown as { damage(u: Dummy, n: number, s: number, sup: boolean): number }).damage(t, 1e6, fighters(sim)[1]!.id, false);
    expect(t.alive).toBe(false);
  });
  it('진화: 반경 10칸 안 모든 적에게 쏜다(가까운 하나만이 아님)', () => {
    const { sim, me, foes } = scene({ foes: [[10.5, 7.5], [12.5, 7.5], [13.5, 4.5]], evolved: true });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const ev = run(sim, 5 * 30 + 40);
    expect(ofType(ev, 'batteryShot').length).toBeGreaterThanOrEqual(3);
    for (const f of foes) expect(dealt(f)).toBeGreaterThan(0);
  });
  it('기본: 사거리 8 밖의 적은 쏘지 않는다', () => {
    const { sim, me } = scene({ foes: [[26.5, 7.5]] });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    expect(ofType(run(sim, 7 * 30), 'batteryShot')).toHaveLength(0);
  });
});

describe('MORTAR 봇', () => {
  it('봇이 예외 없이 입력을 낸다', () => {
    const { sim, me } = scene({ foes: [[9.5, 7.5]] });
    me.superCharge = 1;
    expect(() => botInput(sim, me.id)).not.toThrow();
  });
});
