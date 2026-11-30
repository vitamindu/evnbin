import { describe, expect, it } from 'vitest';
import { FIGHTERS, GROUP_LABEL } from '../../../src/data/fighters';
import { isTankByHp } from '../../../src/game/sim';

describe('파이터 분류(탱커·딜러·인파이터·서포터)', () => {
  it('모든 파이터가 네 분류 중 하나를 가진다', () => {
    for (const f of FIGHTERS) expect(Object.keys(GROUP_LABEL), f.id).toContain(f.group);
    expect(GROUP_LABEL).toEqual({ tank: '탱커', dealer: '딜러', fighter: '인파이터', support: '서포터' });
  });

  it('탱커 분류는 11레벨 기준 체력 10000 이상(잠수함 패치의 탱커 게이지 규칙)과 같다', () => {
    for (const f of FIGHTERS) expect(f.group === 'tank', f.id).toBe(isTankByHp(f.id));
  });
});
