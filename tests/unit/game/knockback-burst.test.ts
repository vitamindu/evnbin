import { describe, expect, it } from 'vitest';
import { attack, fighters, makeSim, run, testMap, tick } from './helpers';

/** 넉백 상태를 직접 걸어 연사가 끊기지 않는지 본다(패치 2.10.4) */
describe('연사 중 넉백', () => {
  const shots = (knock: boolean) => {
    const sim = makeSim(testMap(30, 15, [[10, 7, 'A']]), [{ id: 'volta' }], { dummies: false, seed: 1 });
    const [me] = fighters(sim) as any[];
    const seen = new Set<number>();
    const collect = () => sim.projectiles.forEach((p) => seen.add(p.id));
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    collect();
    if (knock) (sim as any).applyKnockback(me, 0, 1, 1, 0);
    for (let i = 0; i < 20; i++) {
      run(sim, 1);
      collect();
    }
    return { n: seen.size, action: me.action };
  };

  it('밀려나도 남은 탄이 모두 나간다', () => {
    expect(shots(true).n).toBe(shots(false).n);
    expect(shots(true).action).toBeNull();
  });
});
