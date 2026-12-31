import { describe, expect, it } from 'vitest';
import { CC_NAME, ccOf } from '../../../src/game/status';
import type { Fighter, Zone } from '../../../src/game/types';
import { fighters, makeSim, testMap } from './helpers';

const sim = () => makeSim(testMap(14, 9, [[2, 4, 'A'], [8, 4, 'Z']]), [{ id: 'rivet' }, { id: 'rivet', team: 1 }], { dummies: false });
const view = (tick: number) => ({ tick });
const zone = (team: 0 | 1, x: number, y: number, radius = 2): Zone => ({ id: 99, type: 'zone', ownerId: 1, team, pos: { x, y }, radius, untilTick: 999, slow: 0.3, dps: 0 });

describe('군중 제어(CC) 표시 판정', () => {
  it('걸린 게 없으면 null, CC 이름은 한국어', () => {
    const [me] = fighters(sim());
    expect(ccOf(view(0), me!)).toBeNull();
    expect(CC_NAME).toEqual({ stun: '기절', sleep: '수면', knockback: '넉백', root: '속박' });
  });

  it('기절: stunnedUntilTick이 지나기 전까지만', () => {
    const [me] = fighters(sim());
    me!.stunnedUntilTick = 30;
    expect(ccOf(view(10), me!)).toBe('stun');
    expect(ccOf(view(30), me!)).toBeNull();
  });

  it('넉백: 밀려나는 동안', () => {
    const [me] = fighters(sim());
    (me as Fighter).action = { kind: 'knockback', vx: 1, vy: 0, untilTick: 20 };
    expect(ccOf(view(5), me!)).toBe('knockback');
  });

  it('둔화(적 지대 안)는 하드 CC가 아니라서 표시하지 않는다', () => {
    const [me] = fighters(sim());
    const { x, y } = me!.pos;
    expect(ccOf({ tick: 0, zones: [zone(1, x, y)] } as never, me!)).toBeNull();
  });

  it('속박: rootedUntilTick이 지나기 전까지만, 우선순위는 기절 > 넉백 > 속박', () => {
    const [me] = fighters(sim());
    me!.rootedUntilTick = 40;
    expect(ccOf(view(10), me!)).toBe('root');
    expect(ccOf(view(40), me!)).toBeNull();
    (me as Fighter).action = { kind: 'knockback', vx: 1, vy: 0, untilTick: 20 };
    expect(ccOf(view(10), me!)).toBe('knockback');
    me!.stunnedUntilTick = 30;
    expect(ccOf(view(10), me!)).toBe('stun');
  });

  it('겹치면 기절 > 넉백, 죽은 파이터는 null', () => {
    const [me] = fighters(sim());
    (me as Fighter).action = { kind: 'knockback', vx: 1, vy: 0, untilTick: 20 };
    expect(ccOf(view(5), me!)).toBe('knockback');
    me!.stunnedUntilTick = 30;
    expect(ccOf(view(5), me!)).toBe('stun');
    me!.alive = false;
    expect(ccOf(view(5), me!)).toBeNull();
  });
});
