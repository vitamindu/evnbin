import { describe, expect, it } from 'vitest';
import { LOADOUT_MAX, defaultLoadout, normalizeLoadout, toggleLoadout } from '../../../src/data/emojiLoadout';

describe('이모지 창 구성', () => {
  it('기본은 기본 이모지 6개', () => {
    expect(defaultLoadout()).toEqual(['b0', 'b1', 'b2', 'b3', 'b4', 'b5']);
  });
  it('정리: 중복·이상한 값 제거, 6개까지, 비면 기본', () => {
    expect(normalizeLoadout(['b1', 'b1', 5, 'b2'])).toEqual(['b1', 'b2']);
    expect(normalizeLoadout(['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'])).toHaveLength(LOADOUT_MAX);
    expect(normalizeLoadout(null)).toEqual(defaultLoadout());
    expect(normalizeLoadout(['eold'], new Set(['b0']))).toEqual(defaultLoadout());
    expect(normalizeLoadout(['b0', 'eold', 'b2'], new Set(['b0', 'b2']))).toEqual(['b0', 'b2']);
  });
  it('넣고 빼기: 최대 6, 최소 1', () => {
    expect(toggleLoadout(['b0'], 'b0')).toEqual({ list: ['b0'], error: 'min' });
    expect(toggleLoadout(['b0', 'b1'], 'b0')).toEqual({ list: ['b1'] });
    expect(toggleLoadout(defaultLoadout(), 'b6')).toEqual({ list: defaultLoadout(), error: 'max' });
    expect(toggleLoadout(['b0'], 'b6')).toEqual({ list: ['b0', 'b6'] });
  });
});
