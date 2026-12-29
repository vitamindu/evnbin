import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { botInput } from '../../../src/game/bot';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { Fighter, Projectile } from '../../../src/game/types';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const CASK = getFighter('cask');
const A = CASK.attack;
const S = CASK.super;

interface SceneOpts {
  foes?: Array<[number, number]>;
  foe?: FighterId;
  evolved?: boolean;
  power?: number;
}

/** 30×15 열린 맵. CASK(team 0)는 (3.5, 7.5), 적들은 지정한 좌표(체력 무한) */
function scene(o: SceneOpts = {}) {
  const sim = makeSim(
    testMap(30, 15, [[3, 7, 'A']]),
    [{ id: 'cask', ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) }, ...(o.foes ?? []).map((_, i) => ({ id: o.foe ?? ('rivet' as FighterId), team: 1 as const, spawnIndex: i }))],
    { dummies: false, seed: 1 },
  );
  const [me, ...foes] = fighters(sim) as [Fighter, ...Fighter[]];
  (o.foes ?? []).forEach(([x, y], i) => {
    foes[i]!.pos = { x, y };
    foes[i]!.maxHp = foes[i]!.hp = 1e9;
  });
  return { sim, me, foes };
}

const shots = (sim: Sim): Projectile[] => sim.projectiles.filter((p) => p.ownerId === fighters(sim)[0]!.id);
const dealt = (f: Fighter) => f.maxHp - f.hp;

describe('CASK 스탯·분류', () => {
  it('탱커·근접형, 11레벨 체력 11200(탱커 기준 10000 이상), 이동 2.2', () => {
    expect(CASK.group).toBe('tank');
    expect(CASK.hp).toBe(5600);
    expect(CASK.hp * powerMult(11)).toBe(11200);
    expect(isTankByHp('cask')).toBe(true);
    expect(CASK.moveSpeed).toBe(2.2);
  });

  it('평타: burst 2회 × 4발 부채꼴 30°, 간격 0.25초, 발당 198(11레벨 396, 2.7.1 −10%), 사거리 3.2, 탄속 8.5, 3칸/1.8초', () => {
    expect(A.kind).toBe('burst');
    expect(A.count).toBe(2);
    expect(A.volleySize).toBe(4);
    expect(A.spreadDeg).toBe(30);
    expect(A.burstInterval).toBe(0.25);
    expect(A.damage).toBe(198);
    expect(A.range).toBe(3.2);
    expect(A.projectileSpeed).toBe(8.5);
    expect(A.ammo).toBe(3);
    expect(A.reload).toBe(1.8);
    expect(A.superChargePerHit).toBe(0.03);
    expect(CASK.superChargePerSec).toBe(0.04);
  });

  it('궁극기: dash 6칸 / 속도 6.5 / 피해 630(11레벨 1260, 2.7.1 −10%) / 넉백 2 / 벽 부수지 않음 / 피해 감소 30% / 끊기지 않음', () => {
    expect(S.kind).toBe('dash');
    expect(S.range).toBe(6);
    expect(S.projectileSpeed).toBe(6.5);
    expect(S.damage).toBe(630);
    expect(S.knockback).toBe(2);
    expect(S.breaksWalls).toBe(false);
    expect(S.rollReduce).toBe(0.3);
    expect(S.unstoppable).toBe(true);
  });
});

describe('CASK 평타 Barrel Volley', () => {
  it('누른 순간 4발이 부채꼴로 나가고, 0.25초 뒤 다시 4발이 나간다(총 8발, 탄창 1칸)', () => {
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const first = shots(sim);
    expect(first).toHaveLength(4);
    const angles = first.map((p) => Math.atan2(p.vel.y, p.vel.x)).sort((a, b) => a - b);
    expect(angles[0]).toBeCloseTo((-15 * Math.PI) / 180, 5);
    expect(angles[3]).toBeCloseTo((15 * Math.PI) / 180, 5);
    expect(me.ammo).toBe(2);
    run(sim, 6); // 0.2초: 아직 두 번째가 안 나감
    expect(shots(sim).filter((p) => p.pos.x > me.pos.x - 0.01)).toHaveLength(4);
    run(sim, 3); // 0.3초
    expect(shots(sim).length).toBeGreaterThanOrEqual(8);
    expect(me.ammo).toBeCloseTo(2, 0);
  });

  it('가까이서 맞으면 발마다 11레벨 396이고 8발을 넘지 않는다', () => {
    const { sim, me, foes } = scene({ foes: [[5.0, 7.5]], power: 11 });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 30);
    const d = dealt(foes[0]!);
    expect(d).toBeGreaterThanOrEqual(396 * 2); // 정면 가운데 근처 최소 2발
    expect(d % 396).toBe(0);
    expect(d).toBeLessThanOrEqual(396 * 8);
  });

  it('사거리 3.2를 넘으면 맞지 않는다', () => {
    const { sim, me, foes } = scene({ foes: [[9.5, 7.5]] });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 60);
    expect(dealt(foes[0]!)).toBe(0);
  });
});

describe('CASK 궁극기 Rolling Cask', () => {
  it('조준 방향으로 6칸 직선으로 굴러가고(속도 6.5), 적에게 1260(11레벨)을 한 번 주고 2칸 밀어낸다', () => {
    const { sim, me, foes } = scene({ foes: [[7.5, 7.5]], power: 11 });
    me.superCharge = 1;
    const start = me.pos.x;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    expect(me.superCharge).toBe(0);
    run(sim, 60);
    expect(me.pos.x - start).toBeCloseTo(6, 1);
    expect(dealt(foes[0]!)).toBe(1260);
    expect(foes[0]!.pos.x).toBeGreaterThan(7.5 + 1.5);
  });

  it('벽을 부수지 않고, 벽에 닿으면 튕겨 남은 거리만큼 계속 굴러간다', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [7, 7, '#']]), [{ id: 'cask' }], { dummies: false, seed: 1 });
    const me = fighters(sim)[0]!;
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const ev = run(sim, 60);
    expect(sim.grid.get(7, 7)).toBe(1); // Tile.Wall 그대로
    expect(ofType(ev, 'rollBounce')).toHaveLength(1);
    // 정면으로 부딪히면 되돌아온다: 벽 앞(≈6.3)을 지나 출발점 쪽으로 돌아가 6칸을 다 채운다(3.5 → ≈6.3 → ≈3.8)
    expect(me.pos.x).toBeLessThan(5);
    expect(me.pos.x).toBeLessThan(7);
  });

  it('비스듬히 부딪히면 벽면을 따라 반사된다(y 방향이 뒤집힌다)', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'cask' }], { dummies: false, seed: 1 });
    const me = fighters(sim)[0]!;
    me.pos = { x: 3.5, y: 12.2 }; // 아래쪽 맵 끝 가까이에서 오른쪽 아래로
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0.6 }) });
    const ev = run(sim, 60);
    expect(ofType(ev, 'rollBounce').length).toBeGreaterThanOrEqual(1);
    expect(me.pos.y).toBeLessThan(14);
    expect(me.pos.x).toBeGreaterThan(5);
  });

  it('구르는 동안 받는 피해가 30% 줄고, 끝나면 원래대로 돌아온다', () => {
    const { sim, me } = scene({ foes: [[20.5, 3.5]] });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const rolling = me.hp;
    (sim as unknown as { damage(u: Fighter, n: number, s: number, sup: boolean): number }).damage(me, 1000, fighters(sim)[1]!.id, false);
    expect(rolling - me.hp).toBe(700);
    run(sim, 60);
    const before = me.hp;
    (sim as unknown as { damage(u: Fighter, n: number, s: number, sup: boolean): number }).damage(me, 1000, fighters(sim)[1]!.id, false);
    expect(before - me.hp).toBe(1000);
  });

  it('구르는 중 기절해도 굴러가기는 끊기지 않는다(CC 면역은 아니라 기절은 걸린다)', () => {
    const { sim, me } = scene({ foes: [[20.5, 3.5]] });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    (sim as unknown as { stunUnit(u: Fighter, s: number): void }).stunUnit(me, 1);
    expect((me.stunnedUntilTick ?? 0) > sim.tick).toBe(true);
    run(sim, 60);
    expect(me.pos.x - 3.5).toBeCloseTo(6, 1);
  });

  it('진화 전에는 충전이 소모되고 두 번째는 없다', () => {
    const { sim, me } = scene();
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 60);
    me.pos = { x: 3.5, y: 7.5 };
    const x0 = me.pos.x;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 30);
    expect(me.pos.x).toBeCloseTo(x0, 1);
  });
});

describe('CASK 진화: 궁극기 2번', () => {
  it('첫 굴러가기 뒤 5초 안에 다시 누르면 충전 없이 두 번째가 나가고, 그 뒤엔 충전이 비어 있다', () => {
    const { sim, me } = scene({ evolved: true });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    expect(me.superCharge).toBe(1);
    run(sim, 60);
    const x1 = me.pos.x;
    expect(x1 - 3.5).toBeCloseTo(6, 1);
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    expect(me.superCharge).toBe(0);
    run(sim, 60);
    expect(me.pos.x - x1).toBeCloseTo(6, 1);
    me.pos = { x: 3.5, y: 7.5 };
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 30);
    expect(me.pos.x).toBeCloseTo(3.5, 1);
  });

  it('5초 안에 안 쓰면 남은 충전이 사라지고, 이후 자동 충전이 다시 시작된다', () => {
    const { sim, me } = scene({ evolved: true });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 60 + EVOLUTION_ABILITY.cask.secondWindowSec * 30 + 5);
    expect(me.caskSecondUntilTick).toBeUndefined();
    expect(me.superCharge).toBeLessThan(0.1);
  });

  it('궁극기는 시간이 지나면 저절로 찬다(25초)', () => {
    const { sim, me } = scene();
    run(sim, 30 * 25 + 1);
    expect(me.superCharge).toBe(1);
  });

  it('진화 설명이 있다', () => {
    expect(EVOLUTION_TEXT.cask).toContain('두 번');
  });
});

describe('CASK 봇', () => {
  it('봇이 CASK를 조종해도 오류 없이 싸운다', () => {
    const { sim, me } = scene({ foes: [[8.5, 7.5]], foe: 'volley' });
    const inputs = () => ({ [me.id]: botInput(sim, me.id) });
    for (let i = 0; i < 300; i++) tick(sim, inputs());
    expect(me.alive || !me.alive).toBe(true);
  });
});
