import { describe, expect, it } from 'vitest';
import { getFighter } from '../../../src/data/fighters';
import { TANK_SUPER_RATIO, ZONE_HIT_TICKS, secToTicks } from '../../../src/game/rules';
import { isTankByHp } from '../../../src/game/sim';
import { GAME_VERSION } from '../../../src/config';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

/** 패치 1.0.1 */
describe('패치 1.0.1', () => {
  it('버전 번호', () => {
    expect(GAME_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('잠수함: 11레벨 기준 체력 10000 이상(BOULDER·GRIZZLE)만 탱커 게이지 규칙을 받는다', () => {
    expect(isTankByHp('boulder')).toBe(true); // 5600 × 2
    expect(isTankByHp('grizzle')).toBe(true); // 5800 × 2
    for (const id of ['rivet', 'volley', 'hinako', 'fuse', 'shard', 'prism', 'reaper', 'fister', 'chainer'] as const) {
      expect(isTankByHp(id), id).toBe(false);
    }
  });

  it('잠수함: 탱커가 피해를 입으면 자기 평타 충전량의 30%만큼 궁극기 게이지가 찬다(탱커가 아니면 안 찬다)', () => {
    const run1 = (victim: 'boulder' | 'rivet') => {
      const sim = makeSim(testMap(14, 9, [[2, 4, 'A'], [4, 4, 'Z']]), [{ id: 'rivet' }, { id: victim, team: 1 }], { dummies: false });
      const [me, foe] = fighters(sim);
      const ev = [...tick(sim, { [me!.id]: attack({ x: 2 / getFighter('rivet').attack.range, y: 0 }) }), ...run(sim, 20)];
      const hits = ofType(ev, 'hit').filter((h) => h.targetId === foe!.id);
      return { hits: hits.length, charge: foe!.superCharge, foe: foe! };
    };
    const tank = run1('boulder');
    expect(tank.hits).toBeGreaterThan(0);
    const per = getFighter('boulder').attack.superChargePerHit * TANK_SUPER_RATIO;
    expect(tank.charge).toBeCloseTo(Math.min(1, tank.hits * per), 6);
    expect(run1('rivet').charge).toBe(0);
  });

  it('SHARD 궁극기 지대: 0.5초(15틱)마다 한 번씩, 그 사이 초당 피해의 절반씩 들어간다', () => {
    expect(ZONE_HIT_TICKS).toBe(15);
    const z = getFighter('shard').super.zone!;
    const sim = makeSim(testMap(24, 11, [[3, 5, 'A'], [8, 5, 'Z']]), [{ id: 'shard', team: 0 }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim);
    me!.superCharge = 1;
    tick(sim, { [me!.id]: superIn({ x: 5 / getFighter('shard').super.range, y: 0 }) });
    const ticks: number[] = [];
    const dmg: number[] = [];
    for (let i = 0; i < secToTicks(3); i++) {
      const t = sim.tick;
      for (const e of ofType(tick(sim), 'hit')) if (e.targetId === foe!.id && e.isSuper) { ticks.push(t); dmg.push(e.damage); }
    }
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    // 일정한 간격(15틱), 첫 번째는 들어오자마자 모인 만큼이라 건너뛰고 그 뒤는 dps × 0.5초
    for (let i = 2; i < ticks.length; i++) expect(ticks[i]! - ticks[i - 1]!).toBe(ZONE_HIT_TICKS);
    for (let i = 1; i < dmg.length; i++) expect(dmg[i]).toBe(Math.round((z.dps * ZONE_HIT_TICKS) / 30));
  });

  it('수치: BOULDER 평타 −20%(420→336), SHARD 충전 +50%, FUSE·HINAKO 폭탄 시간 절반, Chainer W 깡딜(이후 패치로 -10%: 기본 562.5)', () => {
    expect(getFighter('boulder').attack.damage).toBe(336);
    expect(getFighter('shard').attack.superChargePerHit).toBeCloseTo(0.09, 9);
    expect(getFighter('fuse').attack.fuse).toBe(0.25);
    expect(getFighter('fuse').super.fuse).toBe(0.25);
    expect(getFighter('hinako').super.fuse).toBe(1);
    expect(getFighter('chainer').chainKit!.wFlatDamage).toBe(562.5); // 이후 패치: 모든 딜 -10%(625 → 562.5)
  });
});
