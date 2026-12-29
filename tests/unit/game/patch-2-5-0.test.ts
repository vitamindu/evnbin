import { describe, expect, it } from 'vitest';
import { getFighter } from '../../../src/data/fighters';
import { EVOLUTION_ABILITY, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { powerMult } from '../../../src/data/power';
import { CHAIN_SLAM_MIN_DIST, LOB_MIN_DIST, ZONE_MIN_DIST } from '../../../src/game/rules';
import { attack, fighters, makeSim, superIn, testMap, tick } from './helpers';

/** 패치 2.5.0 밸런스. 피해 수치는 11레벨(×2) 기준으로 말하고 data에는 ÷2가 들어 있다(비율은 그대로) */
describe('패치 2.5.0: 진화 수치', () => {
  it('VOLLEY 이동속도 +7%(사거리 +1칸 그대로)', () => {
    expect(EVOLUTION_ABILITY.volley).toEqual({ moveSpeedMult: 1.07, rangeBonus: 1 });
    expect(EVOLUTION_TEXT.volley).toContain('+7%');
  });
  it('HINAKO 평타 적중 충전 0.5칸', () => {
    expect(EVOLUTION_ABILITY.hinako.reloadOnHit).toBe(0.5);
    expect(EVOLUTION_TEXT.hinako).toContain('0.5칸');
  });
  it('ORBIT 강력 로켓 충전 10초', () => {
    expect(EVOLUTION_ABILITY.orbit.loadSec).toBe(10);
    expect(EVOLUTION_TEXT.orbit).toContain('10초마다');
  });
  it('TUNER 진화: 궁극기 11레벨 800(data 400), 평타 회복 고정 550', () => {
    expect(EVOLUTION_ABILITY.tuner.superDamage).toBe(400);
    expect(EVOLUTION_ABILITY.tuner.superDamage * powerMult(11)).toBe(800);
    expect(EVOLUTION_ABILITY.tuner.attackHeal).toBe(550);
    expect(EVOLUTION_TEXT.tuner).toContain('800');
    expect(EVOLUTION_TEXT.tuner).toContain('550');
  });
  it('SPARK 진화 포탑: 0.2초마다 11레벨 300(data 150)', () => {
    expect(EVOLUTION_ABILITY.spark.turretInterval).toBe(0.2);
    expect(EVOLUTION_ABILITY.spark.turretDamage).toBe(150);
    expect(EVOLUTION_ABILITY.spark.turretDamage * powerMult(11)).toBe(300);
    expect(EVOLUTION_TEXT.spark).toContain('300 피해');
  });
});

describe('패치 2.5.0: 파이터 수치', () => {
  it('TUNER 평타 11레벨 1950(data 975)', () => {
    expect(getFighter('tuner').attack.damage).toBe(975);
  });
  it('SHARD 이동속도 -10%, 평타 충전 시간 +10%', () => {
    const s = getFighter('shard');
    expect(s.moveSpeed).toBeCloseTo(2.35 * 0.9, 9);
    expect(s.attack.reload).toBeCloseTo(1.6 * 1.1, 9);
  });
  it('탱커 전원 궁극기 충전 +20%(BOULDER 0.06, GRIZZLE 0.0648, BASTION 0.048, CASK 0.03)', () => {
    expect(getFighter('boulder').attack.superChargePerHit).toBeCloseTo(0.05 * 1.2, 9);
    expect(getFighter('grizzle').attack.superChargePerHit).toBeCloseTo(0.054 * 1.2, 9);
    expect(getFighter('bastion').attack.superChargePerHit).toBeCloseTo(0.04 * 1.2, 9);
    expect(getFighter('cask').attack.superChargePerHit).toBeCloseTo(0.025 * 1.2, 9);
  });
  it('REAPER 평타 11레벨 2000(data 1000)', () => {
    expect(getFighter('reaper').attack.damage).toBe(1000);
    expect(getFighter('reaper').attack.damage * powerMult(11)).toBe(2000);
  });
  it('FISTER 궁극기 자동 충전 -10%', () => {
    expect(getFighter('fister').superChargePerSec).toBeCloseTo(0.05 * 0.9, 9);
  });
  it('KARIA 모든 피해 -10%(비례 피해 포함)', () => {
    const k = getFighter('karia');
    const kit = k.elementKit!;
    expect(k.attack.damage).toBeCloseTo(750 * 0.9, 9);
    expect(k.super.damage).toBeCloseTo(1000 * 0.9, 9);
    expect(k.super.shockwave!.maxHpDamage).toBeCloseTo(0.25 * 0.9, 9);
    expect(kit.dashDamage).toBeCloseTo(625 * 0.9, 9);
    expect(kit.elementQDamage).toBeCloseTo(1000 * 0.9, 9);
  });
  it('TOTEM 모든 피해 -10%(평타·골렘)', () => {
    const t = getFighter('totem');
    expect(t.attack.damage).toBeCloseTo(1000 * 0.9, 9);
    expect(t.super.summon!.damage).toBeCloseTo(500 * 0.9, 9);
  });
});

describe('패치 2.5.0: 던지기 최소 거리 0.2칸(lob 전부), 사슬·지대는 1칸 그대로', () => {
  const near = { x: 0.01, y: 0 };
  const open = () => testMap(20, 11, [[3, 5, 'A']]);

  it('LOB_MIN_DIST 0.2, 사슬 내리치기·지대 최소 1칸은 별개', () => {
    expect(LOB_MIN_DIST).toBe(0.2);
    expect(CHAIN_SLAM_MIN_DIST).toBe(1);
    expect(ZONE_MIN_DIST).toBe(1);
  });

  it.each(['fuse', 'alembic'] as const)('%s 평타·궁극기: 조준을 거의 안 해도 발치 0.2칸에 떨어진다', (id) => {
    const a = makeSim(open(), [{ id }]);
    tick(a, { [fighters(a)[0]!.id]: attack(near) });
    for (const l of a.lobs) expect(l.to.x).toBeCloseTo(3.5 + LOB_MIN_DIST, 9);
    expect(a.lobs.length).toBeGreaterThan(0);
    const b = makeSim(open(), [{ id }]);
    fighters(b)[0]!.superCharge = 1;
    tick(b, { [fighters(b)[0]!.id]: superIn(near) });
    expect(b.lobs).toHaveLength(1);
    expect(b.lobs[0]!.to.x).toBeCloseTo(3.5 + LOB_MIN_DIST, 9);
  });

  it('MITE 평타: 폭탄 세트 중심이 발치 0.2칸, 세 폭탄이 모두 놓인다(맵 안, 이동 가능 칸)', () => {
    const s = makeSim(testMap(20, 11, [[6, 5, 'A']]), [{ id: 'mite' }], { dummies: false });
    const me = fighters(s)[0]!;
    tick(s, { [me.id]: attack(near) });
    expect(s.mines).toHaveLength(3);
    const c = { x: me.pos.x + LOB_MIN_DIST, y: me.pos.y };
    for (const m of s.mines) expect(Math.hypot(m.pos.x - c.x, m.pos.y - c.y)).toBeCloseTo(1.3 / Math.sqrt(3), 9);
  });

  it('ORBIT 포격 중심도 0.2칸', () => {
    const s = makeSim(testMap(24, 11, [[2, 5, 'A']]), [{ id: 'orbit' }], { dummies: false });
    const p = fighters(s)[0]!;
    p.superCharge = 1;
    tick(s, { [p.id]: superIn(near) });
    expect(s.lobs[0]!.to.x).toBeCloseTo(p.pos.x + LOB_MIN_DIST, 9);
  });

  it('CHAINER Q 사슬 내리치기는 최소 1칸 그대로', () => {
    const s = makeSim(open(), [{ id: 'chainer' }], { dummies: false });
    const me = fighters(s)[0]!;
    tick(s, { [me.id]: attack(near) });
    expect(s.lobs[0]!.to.x).toBeCloseTo(me.pos.x + CHAIN_SLAM_MIN_DIST, 9);
  });

  it('SHARD 서리 지대는 최소 1칸 그대로', () => {
    const s = makeSim(open(), [{ id: 'shard' }], { dummies: false });
    const me = fighters(s)[0]!;
    me.superCharge = 1;
    tick(s, { [me.id]: superIn(near) });
    expect(s.zones[0]!.pos.x).toBeCloseTo(me.pos.x + ZONE_MIN_DIST, 9);
  });

  it('SNARE 덫·ARCADE 기계: 조준이 짧아도 정상 설치(둘 다 LOB_MIN_DIST를 쓰지 않아 이번 변경과 무관)', () => {
    const sn = makeSim(open(), [{ id: 'snare' }], { dummies: false });
    const me = fighters(sn)[0]!;
    me.superCharge = 1;
    tick(sn, { [me.id]: superIn(near) });
    expect(sn.traps.length).toBeGreaterThan(0);
    for (const t of sn.traps) expect(Number.isFinite(t.pos.x) && Number.isFinite(t.pos.y)).toBe(true);
    const ar = makeSim(open(), [{ id: 'arcade' }], { dummies: false });
    const a = fighters(ar)[0]!;
    a.superCharge = 1;
    tick(ar, { [a.id]: superIn(near) });
    const cab = ar.units.find((u) => u.type === 'dummy' && u.behavior === 'cabinet')!;
    expect(cab).toBeDefined();
    expect(Number.isFinite(cab.pos.x) && Number.isFinite(cab.pos.y)).toBe(true); // 기존대로 최소 거리 없이 발치에 놓인다(LOB_MIN_DIST와 무관)
  });
});
