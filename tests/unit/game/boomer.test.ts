import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { botInput } from '../../../src/game/bot';
import { effectiveMoveSpeed } from '../../../src/game/evolution';
import type { Fighter } from '../../../src/game/types';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const BOOMER = getFighter('boomer');
const A = BOOMER.attack;
const S = BOOMER.super;

function scene(o: { foes?: Array<[number, number]>; evolved?: boolean; power?: number; marks?: Array<[number, number, string]> } = {}) {
  const sim = makeSim(
    testMap(30, 15, [[3, 7, 'A'], ...(o.marks ?? [])]),
    [{ id: 'boomer', ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) }, ...(o.foes ?? []).map((_, i) => ({ id: 'rivet' as FighterId, team: 1 as const, spawnIndex: i }))],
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

describe('BOOMER 스탯', () => {
  it('딜러·중거리형, 11레벨 체력 8900, 이동 2.4', () => {
    expect(BOOMER.group).toBe('dealer');
    expect(BOOMER.hp).toBe(4450);
    expect(BOOMER.moveSpeed).toBe(2.4);
  });
  it('평타: boomerang 사거리 6.5 / 탄속 10.8(+20%) / 700(11레벨 1400) / 탄창 1 / 돌아올 때도 10.8', () => {
    expect(A.kind).toBe('boomerang');
    expect(A.range).toBe(6.5);
    expect(A.projectileSpeed).toBe(10.8);
    expect(A.damage).toBe(700);
    expect(A.ammo).toBe(1);
    expect(A.boomerang).toEqual({ returnSpeed: 10.8, lifeSec: 4 });
  });
  it('곡괭이 크기 반지름 0.3105(0.27에서 +15%), 적중당 궁극기 충전 0.12(+20%)', () => {
    expect(A.projectileRadius).toBeCloseTo(0.27 * 1.15, 9);
    expect(A.superChargePerHit).toBeCloseTo(0.1 * 1.2, 9);
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(sim.projectiles.find((p) => p.boomerang)!.radius).toBeCloseTo(0.3105, 9);
  });
  it('궁극기: spin 3초, ×1.43(+10%), 반경 1.6, 0.3초마다 270(11레벨 540, 초당 1800)', () => {
    expect(S.kind).toBe('spin');
    expect(S.spin).toEqual({ durationSec: 3, speedMult: 1.43, radius: 1.6, interval: 0.3, damage: 270 });
    expect(EVOLUTION_ABILITY.boomer).toEqual({ moveSpeedMult: 1.2, damageReduce: 0.2 });
    expect(EVOLUTION_TEXT.boomer).toContain('20%');
  });
});

describe('BOOMER 곡괭이', () => {
  it('나갈 때 한 번, 돌아올 때 한 번 맞힌다(11레벨 1400 + 1400)', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5]], power: 11 });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const ev = run(sim, 120);
    const hits = ofType(ev, 'hit').filter((h) => h.targetId === foes[0]!.id);
    expect(hits.map((h) => h.damage)).toEqual([1400, 1400]); // 체력 자연 회복과 무관하게 적중 사건으로 확인
    expect(ofType(ev, 'boomerangTurn')).toHaveLength(1);
    expect(ofType(ev, 'boomerangCatch')).toHaveLength(1);
  });
  it('받는 순간 즉시 재장전(탄창 1), 날아다니는 동안은 차지 않는다', () => {
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(me.ammo).toBe(0);
    run(sim, 20);
    expect(me.ammo).toBe(0);
    const ev = run(sim, 100);
    expect(ofType(ev, 'boomerangCatch')).toHaveLength(1);
    expect(me.ammo).toBe(1);
    expect(sim.projectiles.filter((p) => p.boomerang)).toHaveLength(0);
  });
  it('나갈 때 벽에 맞으면 바로 되돌아오고 벽 너머 적은 못 맞힌다', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5]], marks: [[6, 7, '#'], [6, 6, '#']] });
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const ev = run(sim, 120);
    expect(dealt(foes[0]!)).toBe(0);
    expect(ofType(ev, 'boomerangTurn')).toHaveLength(1);
    expect(ofType(ev, 'boomerangCatch')).toHaveLength(1);
  });
  it('돌아올 때는 움직이는 나를 따라온다', () => {
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    let caught = false;
    for (let i = 0; i < 200 && !caught; i++) {
      const ev = tick(sim, { [me.id]: { move: { x: 0, y: 1 } } });
      caught = ofType(ev, 'boomerangCatch').length > 0;
    }
    expect(caught).toBe(true);
  });
  it('던진 사람이 죽으면 곡괭이가 사라진다', () => {
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    me.alive = false;
    me.respawnTick = 1e9;
    run(sim, 2);
    expect(sim.projectiles.filter((p) => p.boomerang)).toHaveLength(0);
  });
});

describe('BOOMER 회전 베기', () => {
  it('3초 동안 0.3초마다 반경 1.6 안의 적에게 540(11레벨), 밖은 안 맞는다', () => {
    const { sim, me, foes } = scene({ foes: [[4.5, 7.5], [9.5, 7.5]], power: 11 });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 3 * 30 + 5);
    expect(dealt(foes[0]!)).toBe(540 * 10);
    expect(dealt(foes[1]!)).toBe(0);
    expect(me.spinUntilTick).toBeUndefined();
  });
  it('회전 베기도 적중마다 궁극기를 채운다(평타 충전량만큼)', () => {
    const { sim, me } = scene({ foes: [[4.5, 7.5]] });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    expect(me.superCharge).toBe(0);
    run(sim, 3);
    expect(me.superCharge).toBeCloseTo(A.superChargePerHit, 5);
  });
  it('도는 동안 평타 불가, 이동 속도 ×1.43(진화 ×1.716), 진화는 피해 −20%', () => {
    const { sim, me } = scene();
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    const ammo = me.ammo;
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(me.ammo).toBe(ammo);
    expect(effectiveMoveSpeed(me, BOOMER.moveSpeed, sim.tick)).toBeCloseTo(2.4 * 1.43, 5);
    const ev = scene({ evolved: true });
    ev.me.superCharge = 1;
    tick(ev.sim, { [ev.me.id]: superIn({ x: 1, y: 0 }) });
    expect(effectiveMoveSpeed(ev.me, BOOMER.moveSpeed, ev.sim.tick)).toBeCloseTo(2.4 * 1.43 * 1.2, 5);
    expect(ev.me.damageReduceAmount).toBe(0.2);
  });
  it('끝나면 속도가 원래대로', () => {
    const { sim, me } = scene();
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 1, y: 0 }) });
    run(sim, 3 * 30 + 3);
    expect(effectiveMoveSpeed(me, BOOMER.moveSpeed, sim.tick)).toBe(2.4);
  });
});

describe('BOOMER 봇', () => {
  it('예외 없이 입력을 낸다', () => {
    const { sim, me } = scene({ foes: [[6.5, 7.5]] });
    me.superCharge = 1;
    expect(() => botInput(sim, me.id)).not.toThrow();
  });
});
