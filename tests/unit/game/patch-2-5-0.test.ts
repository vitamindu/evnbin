import { describe, expect, it } from 'vitest';
import { getFighter } from '../../../src/data/fighters';
import { EVOLUTION_ABILITY, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { powerMult } from '../../../src/data/power';
import { LOB_MIN_DIST } from '../../../src/game/rules';
import { attack, fighters, makeSim, testMap, tick } from './helpers';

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
  it('GRIZZLE 궁극기 충전 -20%(적중당)', () => {
    expect(getFighter('grizzle').attack.superChargePerHit).toBeCloseTo(0.0675 * 0.8, 9);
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

describe('패치 2.5.0: FUSE 평타 최소 거리', () => {
  it('평타 최소 0.2칸(궁극기·다른 lob은 LOB_MIN_DIST 1칸 그대로)', () => {
    expect(getFighter('fuse').attack.minAim).toBe(0.2);
    expect(getFighter('alembic').attack.minAim).toBeUndefined();
    const sim = makeSim(testMap(20, 11, [[3, 5, 'A']]), [{ id: 'alembic' }]);
    tick(sim, { [fighters(sim)[0]!.id]: attack({ x: 0.01, y: 0 }) });
    expect(sim.lobs[0]!.to.x).toBeCloseTo(3.5 + LOB_MIN_DIST, 9);
  });
});
