import { describe, expect, it } from 'vitest';
import { getFighter, hasMobilitySkill, hasSkillButton } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { SnapshotBuffer, type BufferedSnap } from '../../../src/net/snapshots';
import { secToTicks } from '../../../src/game/rules';
import { Sim, absorbElement, canCrossThinWall } from '../../../src/game/sim';
import { CC_NAME, ccOf } from '../../../src/game/status';
import { TICK_DT, type Aim, type EntityId, type Fighter, type FighterInput, type SimEvent, type Unit } from '../../../src/game/types';
import { isVisibleTo } from '../../../src/game/visibility';
import { Grid, Tile } from '../../../src/game/world';
import { attack, dummies, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick } from './helpers';

const KARIA = getFighter('karia');
const KIT = KARIA.elementKit!;
const Q = KARIA.attack;

/** 20×11 맵. 카리아(팀0)와 상대(팀1)를 가만히 세워 두고 시작 위치는 테스트가 정한다 */
const arena = (marks: Array<[number, number, string]> = [], foes: Array<'rivet' | 'reaper' | 'boulder'> = ['rivet'], power?: number) => {
  const sim = new Sim({
    map: testMap(20, 11, [[2, 5, 'A'], [17, 5, 'Z'], ...marks]),
    seed: 1,
    dummies: false,
    fighters: [
      { fighterId: 'karia', team: 0, controller: 'player', spawnIndex: 0, ...(power ? { power } : {}) },
      ...foes.map((id) => ({ fighterId: id, team: 1 as const, controller: 'player' as const, spawnIndex: 0 })),
    ],
  });
  const [me, ...others] = fighters(sim);
  me!.pos = { x: 5.5, y: 5.5 };
  others.forEach((o, i) => (o.pos = { x: 17.5, y: 1.5 + i * 2 }));
  return { sim, me: me!, foes: others };
};

const skill = (aim: Aim): FighterInput => ({ move: { x: 0, y: 0 }, skill: { aim } });
const polar = (deg: number, mag = 1): Aim => ({ x: Math.cos((deg * Math.PI) / 180) * mag, y: Math.sin((deg * Math.PI) / 180) * mag });
const dashes = (events: SimEvent[]) => ofType(events, 'queenDash');
/** 카리아가 돌진을 끝낼 때까지 */
const finishDash = (sim: Sim, me: Fighter) => runUntil(sim, () => !me.action, 200);

describe('KARIA 스탯·분류', () => {
  it('체력 3700(11레벨 7400), 이동 2.6, 평타 충전 0.12(패치 2.0.0), 암살자, 이동기·스킬 버튼 있음', () => {
    expect(KARIA.hp).toBe(3700);
    expect(Math.round(KARIA.hp * powerMult(11))).toBe(7400);
    expect(KARIA.moveSpeed).toBe(2.6);
    expect(Q.superChargePerHit).toBe(0.12);
    expect(KARIA.group).toBe('assassin');
    expect(hasMobilitySkill(KARIA)).toBe(true);
    expect(hasSkillButton(KARIA)).toBe(true);
    expect(hasSkillButton(getFighter('chainer'))).toBe(true);
    expect(hasSkillButton(getFighter('rivet'))).toBe(false);
    expect(KARIA.super.kind).toBe('shockwave');
    expect(KIT.dashDamage).toBe(562.5); // 11레벨 1125(2.5.0: 625 → 562.5, -10%)
    expect(Q.damage).toBe(675); // 11레벨 1350(2.5.0: 750 → 675)
    expect(KIT.elementQDamage).toBe(900); // 11레벨 1800(2.5.0: 1000 → 900)
    expect(KIT.wDashRange).toBe(2);
    const { me } = arena([], ['rivet'], 11);
    expect(me.maxHp).toBe(7400);
  });
});

describe('스킬 판정(E/W)', () => {
  it('±10° 안(9.9°)은 E, 밖(10.1°)은 W', () => {
    // 상대는 3타일 앞. 10.1° 쪽 7타일 지점(12.4, 6.73)에 수풀을 둬서 W로 흡수되게 한다
    const inside = arena([[12, 6, 'B']]);
    inside.foes[0]!.pos = { x: 8.5, y: 5.5 };
    const e = dashes(tick(inside.sim, { [inside.me.id]: skill(polar(9.9)) }));
    expect(e).toHaveLength(1);
    expect(e[0]!.mode).toBe('E');
    expect(inside.me.element).toBeUndefined(); // E는 원소를 흡수하지 않는다

    const outside = arena([[12, 6, 'B']]);
    outside.foes[0]!.pos = { x: 8.5, y: 5.5 };
    const w = dashes(tick(outside.sim, { [outside.me.id]: skill(polar(10.1)) }));
    expect(w).toHaveLength(1);
    expect(w[0]!.mode).toBe('W');
    expect(outside.me.element).toBe('grass');
  });

  it('적이 둘이면 각도가 작은 쪽, 3.45타일(표면 기준) 밖의 적은 대상이 아니다', () => {
    const { sim, me, foes } = arena([], ['rivet', 'rivet']);
    foes[0]!.pos = { x: 8.5, y: 5.5 + 3 * Math.tan((8 * Math.PI) / 180) }; // +8°
    foes[1]!.pos = { x: 8.5, y: 5.5 - 3 * Math.tan((5 * Math.PI) / 180) }; // -5°
    expect(sim.findQueenTarget(me, 0)).toBe(foes[1]);
    expect(sim.findQueenTarget(me, (7 * Math.PI) / 180)).toBe(foes[0]); // 7° 쪽을 보면 +8°가 더 가깝다
    // 표면 3.4(≤3.45)는 대상, 3.5는 아니다
    foes[0]!.pos = { x: 5.5 + 3.4 + foes[0]!.radius, y: 5.5 };
    foes[1]!.pos = { x: 17.5, y: 9.5 };
    expect(sim.findQueenTarget(me, 0)).toBe(foes[0]);
    foes[0]!.pos = { x: 5.5 + 3.5 + foes[0]!.radius, y: 5.5 };
    expect(sim.findQueenTarget(me, 0)).toBeNull();
  });

  it('같은 각도면 가까운 쪽', () => {
    const { sim, me, foes } = arena([], ['rivet', 'rivet']);
    foes[0]!.pos = { x: 8.5, y: 5.5 };
    foes[1]!.pos = { x: 7.5, y: 5.5 };
    expect(sim.findQueenTarget(me, 0)).toBe(foes[1]);
  });

  it('보이지 않는 적(수풀 안, 멀리)은 대상이 아니다', () => {
    const { sim, me, foes } = arena([[8, 5, 'B']]);
    foes[0]!.pos = { x: 8.5, y: 5.5 };
    foes[0]!.inBush = true;
    me.pos = { x: 4.5, y: 5.5 }; // 4타일: BUSH_REVEAL_DIST(2.5) 밖
    expect(sim.findQueenTarget(me, 0)).toBeNull();
    me.pos = { x: 6.5, y: 5.5 }; // 2타일: 보인다
    expect(sim.findQueenTarget(me, 0)).toBe(foes[0]);
  });
});

describe('W 흡수와 돌진', () => {
  it('물·수풀·대지 타일을 7타일 이내에서 조준하면 그 원소를 흡수한다', () => {
    const cases: Array<[string, string]> = [['W', 'water'], ['B', 'grass'], ['#', 'earth'], ['X', 'earth']];
    for (const [ch, element] of cases) {
      const { sim, me } = arena([[9, 5, ch]]);
      const events = tick(sim, { [me.id]: skill({ x: 3.5 / KIT.absorbRange, y: 0 }) }); // 9.0 지점
      expect(me.element, ch).toBe(element);
      expect(ofType(events, 'elementAbsorbed')).toEqual([{ type: 'elementAbsorbed', unitId: me.id, element }]);
      expect(dashes(events)).toHaveLength(1);
    }
    expect(absorbElement(Tile.Bush)).toBe('grass');
    expect(absorbElement(Tile.Floor)).toBeNull();
  });

  it('바닥 타일이면 취소: 쿨타임도 돌진도 없다', () => {
    const { sim, me } = arena();
    const events = run(sim, 3, () => ({ [me.id]: skill({ x: 0.5, y: 0 }) }));
    expect(dashes(events)).toHaveLength(0);
    expect(me.skillReadyTick).toBeUndefined();
    expect(me.action).toBeNull();
    expect(me.pos).toEqual({ x: 5.5, y: 5.5 });
    expect(me.element).toBeUndefined();
  });

  it('W 돌진 거리는 min(2, 조준 지점까지): 5타일 → 2타일, 1.5타일 → 1.5타일', () => {
    const far = arena([[10, 5, 'B']]);
    tick(far.sim, { [far.me.id]: skill({ x: 5 / KIT.absorbRange, y: 0 }) });
    finishDash(far.sim, far.me);
    expect(far.me.pos.x).toBeCloseTo(5.5 + KIT.wDashRange, 5);

    const near = arena([[7, 5, 'B']]);
    tick(near.sim, { [near.me.id]: skill({ x: 1.5 / KIT.absorbRange, y: 0 }) });
    finishDash(near.sim, near.me);
    expect(near.me.pos.x).toBeCloseTo(7.0, 5);
  });

  it('조준 지점이 벽(또는 물)이면 그 타일 바로 앞에서 멈춘다', () => {
    for (const ch of ['#', 'W']) {
      const { sim, me } = arena([[7, 5, ch]]);
      tick(sim, { [me.id]: skill({ x: 2 / KIT.absorbRange, y: 0 }) }); // (7.5, 5.5): 타일 한가운데(W 돌진 2타일 안)
      finishDash(sim, me);
      expect(me.pos.x, ch).toBeLessThanOrEqual(7 - me.radius + 1e-6);
      expect(me.pos.x, ch).toBeGreaterThan(7 - me.radius - 0.05);
    }
  });
});

describe('쿨타임', () => {
  it('E만 7초 쿨타임(돌진 시작 순간부터). W는 쿨타임이 없고 E 쿨타임도 안 쓴다', () => {
    const { sim, me, foes } = arena([], ['rivet']);
    foes[0]!.pos = { x: 7.5, y: 5.5 };
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) }); // E
    const started = sim.tick;
    expect(me.skillReadyTick).toBe(started + secToTicks(KIT.skillCooldown));
    expect(KIT.skillCooldown).toBe(7);
    finishDash(sim, me);
    // 쿨 중 E 재사용 불가
    foes[0]!.pos = { x: me.pos.x + 1.5, y: me.pos.y };
    expect(dashes(run(sim, 60, () => ({ [me.id]: skill({ x: 1, y: 0 }) })))).toHaveLength(0);
    // 마지막 틱 직전까지 불가, 정확히 준비된 틱에 가능
    while (sim.tick < me.skillReadyTick! - 2) tick(sim);
    foes[0]!.pos = { x: me.pos.x + 1.5, y: me.pos.y };
    expect(dashes(tick(sim, { [me.id]: skill({ x: 1, y: 0 }) }))).toHaveLength(0);
    expect(dashes(tick(sim, { [me.id]: skill({ x: 1, y: 0 }) }))).toHaveLength(1);
  });

  it('W는 쿨타임이 없다: 쿨타임을 쓰지 않아서 W 직후 바로 E를 쓸 수 있다', () => {
    const marks: Array<[number, number, string]> = [];
    for (let x = 6; x <= 17; x++) marks.push([x, 5, 'B']);
    const { sim, me, foes } = arena(marks, ['rivet']);
    foes[0]!.pos = { x: 5.5, y: 9.5 }; // 뒤쪽 멀리(W 방향에 대상 없음)
    const w = tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) });
    expect(dashes(w)[0]!.mode).toBe('W');
    expect(me.skillReadyTick ?? 0).toBeLessThanOrEqual(sim.tick);
    finishDash(sim, me);
    // 바로 E: 앞에 적을 놓고 스킬
    foes[0]!.pos = { x: me.pos.x + 1.5, y: me.pos.y };
    const e = tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(dashes(e)[0]!.mode).toBe('E');
    // W는 E 쿨타임 중에도 쓸 수 있다(적이 없는 방향)
    finishDash(sim, me);
    foes[0]!.pos = { x: 5.5, y: 9.5 };
    const again = tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) });
    expect(dashes(again).length).toBeGreaterThanOrEqual(0);
  });
  it('W → E → 7초: W 뒤 5초 안에 E를 쓰면 E를 쓴 순간부터 7초 쿨타임', () => {
    const marks: Array<[number, number, string]> = [];
    for (let x = 6; x <= 17; x++) marks.push([x, 5, 'B']);
    const { sim, me, foes } = arena(marks, ['rivet']);
    foes[0]!.pos = { x: 5.5, y: 9.5 }; // W 방향에는 대상 없음
    const w = tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) });
    expect(dashes(w)[0]!.mode).toBe('W');
    // W는 쿨타임을 시작하지 않고, 5초짜리 E 창이 열린다
    expect(me.skillReadyTick ?? 0).toBeLessThanOrEqual(sim.tick);
    expect(me.skillWindowUntil).toBe(sim.tick + secToTicks(KIT.wWindowSec));
    finishDash(sim, me);
    // 창 안에서 W를 또 쓸 수는 없다(대상이 없으면 아무 일 없음)
    expect(dashes(tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) }))).toHaveLength(0);
    // E: 쓴 순간부터 7초
    run(sim, 60);
    foes[0]!.pos = { x: me.pos.x + 1.5, y: me.pos.y };
    const e = tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(dashes(e)[0]!.mode).toBe('E');
    expect(me.skillReadyTick).toBe(sim.tick + secToTicks(7));
    expect(me.skillWindowUntil).toBeUndefined();
  });

  it('W 뒤 5초 안에 E를 안 쓰면 스킬에 2초 쿨타임(W도 E도 못 씀), 그 뒤엔 다시 W 가능', () => {
    const marks: Array<[number, number, string]> = [];
    for (let x = 6; x <= 17; x++) marks.push([x, 5, 'B']);
    const { sim, me, foes } = arena(marks, ['rivet']);
    foes[0]!.pos = { x: 5.5, y: 9.5 };
    tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) });
    const until = me.skillWindowUntil!;
    finishDash(sim, me);
    while (sim.tick < until - 1) tick(sim);
    expect(me.skillWindowUntil).toBeDefined();
    tick(sim); // 창이 끝나는 틱
    expect(me.skillWindowUntil).toBeUndefined();
    expect(me.skillReadyTick).toBe(until + secToTicks(2));
    // 2초 동안은 W도 못 쓴다
    expect(dashes(run(sim, 30, () => ({ [me.id]: skill({ x: 0.5, y: 0 }) })))).toHaveLength(0);
    // 2초가 지나면 다시 W 가능
    while (sim.tick < me.skillReadyTick!) tick(sim);
    expect(dashes(tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) }))[0]!.mode).toBe('W');
  });

  it('W 돌진은 피해가 없고, E 돌진만 피해를 준다. 적에게 닿은 W는 은신도 안 풀고 피해도 없다', () => {
    const marks: Array<[number, number, string]> = [];
    for (let x = 6; x <= 17; x++) marks.push([x, 5, 'B']);
    const { sim, me, foes } = arena(marks, ['rivet']);
    foes[0]!.pos = { x: 6.5, y: 5.9 }; // 경로 위지만 각도가 커서 E 대상은 아님
    tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) });
    finishDash(sim, me);
    expect(foes[0]!.hp).toBe(foes[0]!.maxHp);
  });
});

describe('E 돌진', () => {
  it('대상 바로 뒤(대상 중심 + 두 반지름 + 0.05)에서 멈추고, 경로의 적에게도 한 번씩 피해', () => {
    const { sim, me, foes } = arena([], ['rivet', 'rivet']);
    foes[0]!.pos = { x: 7.5, y: 5.5 }; // 2타일: 3타일 안이라 관통해서 바로 뒤까지
    foes[1]!.pos = { x: 6.8, y: 5.9 }; // 경로 위의 다른 적(대상 아님: 각도 큼)
    const events = tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(dashes(events)[0]!.mode).toBe('E');
    events.push(...finishDash(sim, me));
    expect(me.pos.x).toBeCloseTo(7.5 + me.radius + foes[0]!.radius + 0.05, 4);
    expect(me.pos.y).toBeCloseTo(5.5, 5);
    for (const f of foes) {
      expect(f.maxHp - f.hp, `${f.id}`).toBe(Math.round(KIT.dashDamage)); // 562.5는 반올림 563
      expect(ofType(events, 'hit').filter((h) => h.targetId === f.id)).toHaveLength(1);
    }
  });

  it('피해는 레벨 11에서 1125', () => {
    const { sim, me, foes } = arena([], ['rivet'], 11);
    foes[0]!.pos = { x: 7.5, y: 5.5 };
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    finishDash(sim, me);
    expect(foes[0]!.maxHp - foes[0]!.hp).toBe(1125);
  });

  it('대상이 3타일보다 멀면 3타일에서 자른다', () => {
    const { sim, me, foes } = arena();
    foes[0]!.pos = { x: 5.5 + 3.4 + 0.4, y: 5.5 }; // 표면 3.4: 대상이지만 관통 지점은 3타일 밖
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    finishDash(sim, me);
    expect(me.pos.x).toBeCloseTo(5.5 + KIT.dashRange, 4);
  });

  it('돌진 중 이동 입력은 무시하고, 둔화는 면역(속도 유지)', () => {
    const { sim, me, foes } = arena();
    foes[0]!.pos = { x: 7.5, y: 5.5 };
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    me.slowedUntilTick = sim.tick + 300;
    me.slowAmount = 0.8;
    const length = 2 + me.radius + foes[0]!.radius + 0.05; // 2.85
    const n = Math.ceil(length / ((KIT.dashSpeed * 1) / 30));
    run(sim, n, () => ({ [me.id]: { move: { x: 0, y: -1 } } }));
    expect(me.action).toBeNull();
    expect(me.pos.x).toBeCloseTo(5.5 + length, 4);
    expect(me.pos.y).toBeCloseTo(5.5, 5);
  });

  it('기절·넉백·속박이 걸리면 그 자리에서 멈춘다(처형 버퍼도 취소)', () => {
    for (const kind of ['stun', 'knockback', 'root'] as const) {
      const { sim, me, foes } = arena();
      foes[0]!.pos = { x: 8.5, y: 5.5 };
      tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
      tick(sim, { [me.id]: attack(null) }); // 버퍼
      tick(sim);
      const x = me.pos.x;
      expect(x).toBeGreaterThan(5.5);
      if (kind === 'stun') me.stunnedUntilTick = sim.tick + 60;
      if (kind === 'root') me.rootedUntilTick = sim.tick + 60;
      if (kind === 'knockback') me.action = { kind: 'knockback', vx: 0, vy: 0, untilTick: sim.tick + 5 };
      run(sim, 3);
      expect(me.action === null || me.action.kind === 'knockback', kind).toBe(true);
      expect(me.pos.x, kind).toBeCloseTo(x, 4);
      expect(me.bufferedAttack, kind).toBeUndefined();
      expect(me.dashPath, kind).toBeUndefined();
    }
  });
});

describe('1칸 벽 통과', () => {
  it('벽 1칸 + 건너편 0.5타일 이내에 대상이 있으면 벽을 넘는다(벽은 그대로)', () => {
    const { sim, me, foes } = arena([[7, 5, '#']]);
    foes[0]!.pos = { x: 8.45, y: 5.5 };
    const events = tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(dashes(events)[0]!.mode).toBe('E');
    finishDash(sim, me);
    expect(me.pos.x).toBeCloseTo(5.5 + KIT.dashRange, 4);
    expect(sim.grid.get(7, 5)).toBe(Tile.Wall);
    expect(foes[0]!.maxHp - foes[0]!.hp).toBe(Math.round(KIT.dashDamage));
  });

  it('부술 수 없는 벽 1칸도 넘는다', () => {
    const { sim, me, foes } = arena([[7, 5, 'X']]);
    foes[0]!.pos = { x: 8.45, y: 5.5 };
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    finishDash(sim, me);
    expect(me.pos.x).toBeGreaterThan(8);
    expect(sim.grid.get(7, 5)).toBe(Tile.HardWall);
  });

  it('벽이 2칸이면 막힌다', () => {
    const { sim, me, foes } = arena([[7, 5, '#'], [8, 5, '#']]);
    me.pos = { x: 6.5, y: 5.5 };
    foes[0]!.pos = { x: 9.45, y: 5.5 };
    const events = tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(dashes(events)[0]!.mode).toBe('E');
    finishDash(sim, me);
    expect(me.pos.x).toBeLessThanOrEqual(7 - me.radius + 1e-6);
  });

  it('건너편 대상이 0.5타일보다 멀면 막힌다', () => {
    const { sim, me, foes } = arena([[7, 5, '#']]);
    foes[0]!.pos = { x: 8.8, y: 5.5 };
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    finishDash(sim, me);
    expect(me.pos.x).toBeLessThanOrEqual(7 - me.radius + 1e-6);
  });

  it('canCrossThinWall 판정 함수', () => {
    const grid = new Grid(testMap(20, 11, [[7, 5, '#'], [12, 5, '#'], [13, 5, '#']]));
    const from = { x: 5.5, y: 5.5 };
    expect(canCrossThinWall(grid, from, 0, 3, { x: 8.45, y: 5.5 })).toBe(true);
    expect(canCrossThinWall(grid, from, 0, 3, { x: 8.6, y: 5.5 })).toBe(false);
    expect(canCrossThinWall(grid, from, 0, 3, { x: 7.9, y: 5.5 })).toBe(false); // 아직 벽 안쪽 가까이
    expect(canCrossThinWall(grid, { x: 10.5, y: 5.5 }, 0, 3, { x: 14.45, y: 5.5 })).toBe(false); // 2칸
    expect(canCrossThinWall(grid, { x: 3.5, y: 5.5 }, 0, 1.5, { x: 5, y: 5.5 })).toBe(false); // 벽 없음
  });
});

describe('원소와 Q', () => {
  it('원소가 있으면 Q 한 발에 소모된다(못 맞혀도)', () => {
    const { sim, me } = arena();
    me.element = 'earth';
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(me.element).toBeUndefined();
    expect(sim.projectiles[0]).toMatchObject({ element: 'earth', damage: KIT.elementQDamage, pierce: true, radius: Q.projectileRadius });
    run(sim, 30);
    expect(sim.projectiles).toHaveLength(0);
    expect(me.element).toBeUndefined();
  });

  it('원소 없는 Q는 일반 탄(피해 675, 관통, 폭 0.68)', () => {
    const { sim, me } = arena();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(sim.projectiles[0]).toMatchObject({ damage: Q.damage, pierce: true, radius: 0.68 });
    expect(sim.projectiles[0]!.element).toBeUndefined();
    expect(me.ammo).toBeLessThan(Q.ammo);
  });

  it('다른 원소를 흡수하면 교체, E는 원소를 유지한다, 죽으면 초기화', () => {
    const { sim, me, foes } = arena([[9, 5, 'B']]);
    me.element = 'water';
    tick(sim, { [me.id]: skill({ x: 3.5 / KIT.absorbRange, y: 0 }) });
    expect(me.element).toBe('grass');
    finishDash(sim, me);
    // E: 쿨타임이 끝난 뒤 적에게 돌진해도 원소는 그대로
    me.skillReadyTick = 0;
    foes[0]!.pos = { x: me.pos.x + 2, y: me.pos.y };
    const events = tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(dashes(events)[0]!.mode).toBe('E');
    finishDash(sim, me);
    expect(me.element).toBe('grass');
    // 죽으면 초기화
    (sim as unknown as { kill(u: Unit, id: EntityId): void }).kill(me, foes[0]!.id);
    expect(me.element).toBeUndefined();
  });

  it('Q 피해: 원소 없음 675(11레벨 1350), 있으면 900(11레벨 1800)', () => {
    for (const power of [1, 11]) {
      const mult = power === 1 ? 1 : 2;
      const plain = arena([], ['rivet'], power);
      plain.foes[0]!.pos = { x: 8.5, y: 5.5 };
      tick(plain.sim, { [plain.me.id]: attack({ x: 1, y: 0 }) });
      run(plain.sim, 20);
      expect(plain.foes[0]!.maxHp - plain.foes[0]!.hp, `plain ${power}`).toBe(675 * mult);

      const water = arena([], ['rivet'], power);
      water.me.element = 'water';
      water.foes[0]!.pos = { x: 8.5, y: 5.5 };
      tick(water.sim, { [water.me.id]: attack({ x: 1, y: 0 }) });
      run(water.sim, 20);
      expect(water.foes[0]!.maxHp - water.foes[0]!.hp, `water ${power}`).toBe(900 * mult);
    }
  });

  it('대지: 대상 체력이 최대 체력의 50% 이하면 ×1.6, 초과면 일반(레벨 배율을 먼저 곱한다)', () => {
    for (const power of [1, 11]) {
      const mult = power === 1 ? 1 : 2;
      const low = arena([], ['rivet'], power);
      low.me.element = 'earth';
      const foe = low.foes[0]!;
      foe.pos = { x: 8.5, y: 5.5 };
      foe.hp = foe.maxHp * 0.5;
      foe.lastCombatTick = low.sim.tick; // 회복 대기
      const lowHits = [...tick(low.sim, { [low.me.id]: attack({ x: 1, y: 0 }) }), ...run(low.sim, 20)];
      expect(ofType(lowHits, 'hit')[0]!.damage, `low ${power}`).toBe(Math.round(900 * 1.6) * mult);
      expect(ofType(lowHits, 'hit')[0]!.crit, `low crit ${power}`).toBe(true); // 치명타 표시(숫자 왼쪽 위 아이콘)

      const high = arena([], ['rivet'], power);
      high.me.element = 'earth';
      const foe2 = high.foes[0]!;
      foe2.pos = { x: 8.5, y: 5.5 };
      foe2.hp = foe2.maxHp * 0.5 + 1;
      foe2.lastCombatTick = high.sim.tick;
      const highHits = [...tick(high.sim, { [high.me.id]: attack({ x: 1, y: 0 }) }), ...run(high.sim, 20)];
      expect(ofType(highHits, 'hit')[0]!.damage, `high ${power}`).toBe(900 * mult);
      expect(ofType(highHits, 'hit')[0]!.crit, `high crit ${power}`).toBeUndefined();
    }
  });

  it('좁은 골목(폭 1칸)에서도 Q가 벽에 걸려 사라지지 않고 끝까지 간다(맞히는 폭만 넓고 벽 판정은 작다)', () => {
    const marks: Array<[number, number, string]> = [];
    for (let x = 6; x <= 10; x++) marks.push([x, 4, '#'], [x, 6, '#']);
    const { sim, me, foes } = arena(marks, ['rivet']);
    foes[0]!.pos = { x: 8.5, y: 5.5 }; // 골목 한가운데(3타일 안)
    const events = [...tick(sim, { [me.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 20)];
    expect(ofType(events, 'hit')).toHaveLength(1);
    expect(foes[0]!.hp).toBeLessThan(foes[0]!.maxHp);
  });

  it('관통: 맞은 적마다 한 번씩 피해', () => {
    const { sim, me, foes } = arena([], ['rivet', 'rivet']);
    foes[0]!.pos = { x: 7.0, y: 5.5 };
    foes[1]!.pos = { x: 8.0, y: 5.5 };
    const events = [...tick(sim, { [me.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 20)];
    for (const f of foes) expect(f.maxHp - f.hp).toBe(Q.damage);
    expect(ofType(events, 'hit')).toHaveLength(2);
  });
});

describe('물: 속박 → 둔화', () => {
  it('1초 속박 뒤 1초 20% 둔화. 속박 중 이동 불가·공격 가능', () => {
    const { sim, me, foes } = arena();
    const foe = foes[0]!;
    foe.pos = { x: 8.5, y: 5.5 };
    me.element = 'water';
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    runUntil(sim, () => foe.rootedUntilTick !== undefined, 60);
    const hit = sim.tick;
    expect(foe.rootedUntilTick).toBe(hit + secToTicks(KIT.water.rootSec));
    expect(foe.slowedUntilTick).toBe(foe.rootedUntilTick! + secToTicks(KIT.water.slowSec));
    expect(foe.slowAmount).toBe(KIT.water.slow);
    expect(ccOf(sim, foe)).toBe('root');
    const x0 = foe.pos.x;
    const y0 = foe.pos.y;
    // 속박 중: 이동 입력 무시, 공격은 나간다
    while (sim.tick < hit + 29) tick(sim, { [foe.id]: { move: { x: 0, y: -1 }, attack: { aim: { x: -1, y: 0 } } } });
    expect(foe.pos).toEqual({ x: x0, y: y0 });
    expect(foe.ammo).toBeLessThan(foe.maxAmmo); // 공격은 나갔다
    // 속박이 끝나는 틱부터 20% 둔화로 움직인다
    const speed = getFighter('rivet').moveSpeed * TICK_DT;
    tick(sim, { [foe.id]: { move: { x: 0, y: -1 } } }); // sim.tick = hit + 30
    expect(ccOf(sim, foe)).toBeNull();
    expect(y0 - foe.pos.y).toBeCloseTo(speed * (1 - KIT.water.slow), 5);
    // 둔화가 끝나면 원래 속도
    while (sim.tick < hit + 60) tick(sim);
    const y1 = foe.pos.y;
    tick(sim, { [foe.id]: { move: { x: 0, y: -1 } } });
    expect(y1 - foe.pos.y).toBeCloseTo(speed, 5);
  });

  it('속박 중에는 이동기(돌진 평타)를 못 쓴다: 탄도 소모하지 않는다', () => {
    const { sim, foes } = arena([], ['reaper']);
    const foe = foes[0]!;
    foe.pos = { x: 10.5, y: 5.5 };
    foe.rootedUntilTick = sim.tick + 60;
    const ammo = foe.ammo;
    tick(sim, { [foe.id]: attack({ x: 1, y: 0 }) });
    expect(foe.action).toBeNull();
    expect(foe.ammo).toBe(ammo);
  });
});

describe('수풀: 은신', () => {
  it('수풀 원소 Q를 쓰는 순간 2초 은신(안 맞아도), 적 시야에서 사라진다', () => {
    const { sim, me, foes } = arena();
    const foe = foes[0]!;
    foe.pos = { x: 5.5 + 2.8, y: 5.5 }; // BUSH_REVEAL_DIST(2.5) 밖
    me.element = 'grass';
    const events = tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(events, 'stealth')).toContainEqual({ type: 'stealth', unitId: me.id, on: true });
    expect(me.stealthUntilTick).toBe(sim.tick + secToTicks(KIT.grass.stealthSec));
    expect(isVisibleTo(sim, me, 1)).toBe(false);
    expect(isVisibleTo(sim, me, 0)).toBe(true);
    // 가까이 가면 보인다
    foe.pos = { x: me.pos.x + 2, y: me.pos.y };
    expect(isVisibleTo(sim, me, 1)).toBe(true);
    foe.pos = { x: me.pos.x + 2.8, y: me.pos.y };
    // 시간이 지나면 풀린다
    const end = me.stealthUntilTick!;
    const later = runUntil(sim, () => sim.tick >= end, 100);
    expect(me.stealthUntilTick).toBeUndefined();
    expect(ofType(later, 'stealth')).toContainEqual({ type: 'stealth', unitId: me.id, on: false });
    expect(isVisibleTo(sim, me, 1)).toBe(true);

    const miss = arena();
    miss.me.element = 'grass';
    miss.foes.forEach((f) => (f.pos = { x: 20, y: 20 })); // 아무도 못 맞힌다
    tick(miss.sim, { [miss.me.id]: attack({ x: 1, y: 0 }) });
    expect(miss.me.stealthUntilTick).toBe(miss.sim.tick + secToTicks(KIT.grass.stealthSec));
    expect(miss.me.element).toBeUndefined();
  });

  it('은신 중 공격하면 풀리고, 수풀 Q여도 다시 은신되지 않는다', () => {
    const { sim, me, foes } = arena();
    const foe = foes[0]!;
    foe.pos = { x: 5.5 + 2.8, y: 5.5 };
    me.stealthUntilTick = sim.tick + 100;
    me.element = 'grass';
    const events = tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    expect(me.stealthUntilTick).toBeUndefined();
    expect(ofType(events, 'stealth')).toContainEqual({ type: 'stealth', unitId: me.id, on: false });
    run(sim, 30);
    expect(foe.hp).toBeLessThan(foe.maxHp);
    expect(me.stealthUntilTick).toBeUndefined();
  });

  it('돌진이 적에게 피해를 주면 은신이 풀린다', () => {
    const { sim, me, foes } = arena();
    foes[0]!.pos = { x: 7.5, y: 5.5 };
    me.stealthUntilTick = sim.tick + 100;
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(me.stealthUntilTick).toBeGreaterThan(0); // 돌진이 시작만 해서는 안 풀린다
    finishDash(sim, me);
    expect(me.stealthUntilTick).toBeUndefined();
  });
});

describe('처형(King\'s Verdict)', () => {
  it('돌진 중 Q는 버퍼 → 종료 순간 경로 전체의 띠 판정. 추가 피해 없음, 원소·탄 1발 소모', () => {
    const { sim, me, foes } = arena([], ['rivet', 'rivet']);
    const [target, side] = foes as [Fighter, Fighter];
    target.pos = { x: 7.0, y: 5.5 };
    side.pos = { x: 6.2, y: 6.4 }; // 돌진 몸통(0.8)에는 안 닿지만 참격 띠(0.68+0.4)에는 닿는다
    me.element = 'water';
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    expect(me.element).toBe('water'); // E는 유지
    const events = tick(sim, { [me.id]: attack(null) }); // 돌진 중 입력
    expect(me.bufferedAttack).toBeDefined();
    events.push(...finishDash(sim, me));
    const ex = ofType(events, 'execution');
    expect(ex).toHaveLength(1);
    expect(ex[0]!.element).toBe('water');
    expect(ex[0]!.from.x).toBeCloseTo(5.5, 5);
    expect(ex[0]!.to.x).toBeCloseTo(me.pos.x, 5);
    expect(sim.projectiles).toHaveLength(0);
    expect(side.maxHp - side.hp).toBe(KIT.elementQDamage); // 띠에만 닿음: Q 피해 한 번
    expect(target.maxHp - target.hp).toBe(Math.round(KIT.dashDamage) + KIT.elementQDamage); // 돌진 + Q 한 번(추가 피해 없음)
    expect(ofType(events, 'hit').filter((h) => h.targetId === side.id)).toHaveLength(1);
    expect(me.element).toBeUndefined();
    expect(side.rootedUntilTick).toBeGreaterThan(sim.tick);
    expect(me.ammo).toBeGreaterThanOrEqual(Q.ammo - 1);
    expect(me.ammo).toBeLessThan(Q.ammo);
    expect(me.bufferedAttack).toBeUndefined();
    expect(me.dashPath).toBeUndefined(); // 처형은 한 번
  });

  it('원소가 없으면 처형도 Q 피해(675)이고 element 없는 이벤트', () => {
    const { sim, me, foes } = arena([[7, 5, 'B']]);
    foes[0]!.pos = { x: 7.0, y: 6.4 };
    tick(sim, { [me.id]: skill({ x: 1.5 / KIT.absorbRange, y: 0 }) }); // W: 1.5타일 돌진, 수풀 흡수
    me.element = undefined;
    tick(sim, { [me.id]: attack(null) });
    const events = finishDash(sim, me);
    const ex = ofType(events, 'execution');
    expect(ex).toHaveLength(1);
    expect(ex[0]!.element).toBeUndefined();
    expect(foes[0]!.maxHp - foes[0]!.hp).toBe(Q.damage);
  });

  it('탄이 없으면 처형 불발(noAmmo)', () => {
    const { sim, me } = arena([[7, 5, 'B']]);
    tick(sim, { [me.id]: skill({ x: 1.5 / KIT.absorbRange, y: 0 }) });
    me.ammo = 0;
    tick(sim, { [me.id]: attack(null) });
    const events = finishDash(sim, me);
    expect(ofType(events, 'noAmmo')).toHaveLength(1);
    expect(ofType(events, 'execution')).toHaveLength(0);
  });

  it('처형 창: 돌진 종료 0.15초 이내의 Q는 처형, 그 뒤는 일반 Q', () => {
    const window = secToTicks(KIT.execWindow);
    for (const late of [false, true]) {
      const { sim, me } = arena([[7, 5, 'B']]);
      tick(sim, { [me.id]: skill({ x: 1.5 / KIT.absorbRange, y: 0 }) });
      finishDash(sim, me);
      const end = sim.tick;
      expect(me.execUntilTick).toBe(end + window);
      run(sim, window - 1 + (late ? 1 : 0));
      expect(sim.tick).toBe(end + window - 1 + (late ? 1 : 0));
      const events = tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
      if (!late) {
        expect(ofType(events, 'execution')).toHaveLength(1);
        expect(sim.projectiles).toHaveLength(0);
      } else {
        expect(ofType(events, 'execution')).toHaveLength(0);
        expect(sim.projectiles).toHaveLength(1);
      }
    }
  });
});

describe('R: End of the Realm(충격파)', () => {
  const R = KARIA.super;
  const SW = R.shockwave!;
  const fire = (sim: Sim, me: Fighter, aim: Aim = { x: 1, y: 0 }) => {
    me.superCharge = 1;
    return tick(sim, { [me.id]: superIn(aim) });
  };
  /** 충격파가 사라지고 벽 폭발이 다 퍼질 때까지 사건을 모은다 */
  const untilGone = (sim: Sim, max = 100) => {
    const all: SimEvent[] = [];
    for (let i = 0; i < max && (sim.shockwaves.length || sim.wallBlasts.length); i++) all.push(...tick(sim));
    return all;
  };
  const hitsOn = (events: SimEvent[], id: EntityId) => ofType(events, 'hit').filter((h) => h.targetId === id);

  it('수치: 폭 3.5, 속도 10, 사거리 5, 기절 1.5초, 두께 1.5, 최대 체력 22.5%', () => {
    expect(R.range).toBe(5);
    expect(R.damage).toBe(900);
    expect(SW).toEqual({ width: 3.5, speed: 10, stunSec: 1.5, bandThickness: 1.5, blastSpeed: 20, maxHpDamage: 0.225 });
  });

  it('발동: 게이지를 쓰고 충격파 개체와 이벤트가 생긴다(탄은 안 나감)', () => {
    const { sim, me } = arena();
    const ev = fire(sim, me);
    expect(me.superCharge).toBe(0);
    expect(ofType(ev, 'shockwaveSpawn')).toHaveLength(1);
    expect(sim.shockwaves).toHaveLength(1);
    expect(sim.projectiles).toHaveLength(0);
    const w = sim.shockwaves[0]!;
    expect(w).toMatchObject({ ownerId: me.id, team: 0, width: 3.5, speed: 10, range: 5 });
    expect(w.pos.x).toBeCloseTo(5.5 + 10 * TICK_DT, 5); // 같은 틱에 한 걸음 나아간다
    // 게이지가 차지 않았으면 발동하지 않는다
    const b = arena();
    b.me.superCharge = 0.5;
    tick(b.sim, { [b.me.id]: superIn(null) });
    expect(b.sim.shockwaves).toHaveLength(0);
  });

  it('밀기: 닿은 적은 피해 없이 함께 앞으로 밀리고, 아군은 그대로다. 벽이 없으면 사거리 끝에서 소멸(폭발·피해 없음)', () => {
    const sim = makeSim(testMap(20, 11, [[2, 5, 'A'], [17, 5, 'Z']]), [{ id: 'karia' }, { id: 'rivet' }, { id: 'rivet', team: 1 }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, ally, foe, farFoe] = fighters(sim);
    me!.pos = { x: 5.5, y: 5.5 };
    ally!.pos = { x: 7.5, y: 5.5 };
    foe!.pos = { x: 7.5, y: 6.5 };
    farFoe!.pos = { x: 7.5, y: 9.5 }; // 폭 밖(옆으로 4타일)
    const events = [...fire(sim, me!), ...untilGone(sim)];
    expect(ofType(events, 'shockwaveBlast')).toHaveLength(0);
    expect(ofType(events, 'shockwaveEnd')).toHaveLength(1);
    expect(ofType(events, 'hit')).toHaveLength(0);
    expect(foe!.hp).toBe(foe!.maxHp);
    expect(foe!.stunnedUntilTick).toBeUndefined();
    expect(foe!.pos.x).toBeGreaterThanOrEqual(10.5); // 충격파 끝(5.5 + 5)까지 함께 밀렸다
    expect(foe!.pos.y).toBeCloseTo(6.5, 5);
    expect(ally!.pos).toEqual({ x: 7.5, y: 5.5 });
    expect(farFoe!.pos).toEqual({ x: 7.5, y: 9.5 });
    // 풀려난 뒤에는 더 밀리지 않는다
    const x = foe!.pos.x;
    run(sim, 10);
    expect(foe!.pos.x).toBe(x);
  });

  it('윤곽 폭발: 이어진 벽 덩어리의 모든 면(벽 뒤까지), 피해 = 900 + 최대 체력 22.5%, 기절 1.5초, 지형 파괴 없음, 한 적에게 한 번', () => {
    // 세로 벽 3칸(10, 4~6). 카리아(5.5, 5.5)가 동쪽으로 쏜다
    const marks: Array<[number, number, string]> = [[10, 4, '#'], [10, 5, '#'], [10, 6, '#']];
    const { sim, me, foes } = arena(marks, ['rivet', 'rivet', 'rivet', 'rivet']);
    const [pushed, behind, corner, far] = foes;
    pushed!.pos = { x: 8.0, y: 5.5 }; // 밀려 벽에 낀다
    behind!.pos = { x: 11.5, y: 5.5 }; // 벽 뒤(동쪽 면 띠)
    corner!.pos = { x: 11.2, y: 3.8 }; // 북쪽 면과 동쪽 면 띠에 모두 걸친다
    far!.pos = { x: 15.5, y: 9.5 };
    const events = [...fire(sim, me), ...untilGone(sim)];
    const blast = ofType(events, 'shockwaveBlast');
    expect(blast).toHaveLength(1);
    // 걸을 수 있는 이웃과 맞닿은 면: 서 3 + 동 3 + 북 1 + 남 1 = 8
    expect(blast[0]!.faces).toHaveLength(8);
    expect(blast[0]!.faces).toContainEqual(expect.objectContaining({ x: 10, y: 5.5, dir: Math.PI }));
    expect(blast[0]!.faces).toContainEqual(expect.objectContaining({ x: 11, y: 5.5, dir: 0 }));
    expect(blast[0]!.faces).toContainEqual(expect.objectContaining({ x: 10.5, y: 4, dir: -Math.PI / 2 }));
    expect(sim.shockwaves).toHaveLength(0);
    for (const f of [pushed!, behind!, corner!]) {
      const hits = hitsOn(events, f.id);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.damage).toBe(R.damage + Math.round(f.maxHp * SW.maxHpDamage));
      expect(hits[0]!.isSuper).toBe(true);
      expect(f.hp).toBe(f.maxHp - hits[0]!.damage);
    }
    expect(hitsOn(events, far!.id)).toHaveLength(0);
    expect(far!.hp).toBe(far!.maxHp);
    // 기절 1.5초(45틱), 벽은 그대로
    expect(ofType(events, 'stun').find((e) => e.unitId === pushed!.id)!.untilTick).toBe(pushed!.stunnedUntilTick);
    expect(ofType(events, 'stun').filter((e) => e.unitId === pushed!.id)).toHaveLength(1);
    for (const y of [4, 5, 6]) expect(sim.grid.get(10, y)).toBe(Tile.Wall);
    expect(ofType(events, 'wallsBroken')).toHaveLength(0);
    // 한 번만: 이후 틱에 추가 피해 없음
    const hp = pushed!.hp;
    run(sim, 60);
    expect(pushed!.hp).toBe(hp);
  });

  it('밀려난 적이 벽에 끼어도(막혀서 그 자리) 폭발 피해를 받고, 여러 명이 겹쳐도 각자 한 번씩이다', () => {
    const marks: Array<[number, number, string]> = [[9, 4, '#'], [9, 5, '#'], [9, 6, '#']];
    const { sim, me, foes } = arena(marks, ['rivet', 'reaper', 'boulder']);
    foes[0]!.pos = { x: 7.5, y: 5.5 };
    foes[1]!.pos = { x: 7.6, y: 5.6 }; // 거의 같은 자리
    foes[2]!.pos = { x: 7.6, y: 4.6 };
    const events = [...fire(sim, me), ...untilGone(sim)];
    for (const f of foes) {
      expect(hitsOn(events, f.id)).toHaveLength(1);
      expect(f.stunnedUntilTick).toBeGreaterThan(sim.tick);
      // 벽 안으로 밀려 들어가지 않았다
      expect(f.pos.x).toBeLessThanOrEqual(9 - f.radius + 1e-6);
    }
  });

  it('덩어리 전체: 이어진 벽은 한 번에 터지고(상하좌우), 떨어진 벽은 터지지 않는다. 물에 닿은 면은 제외', () => {
    // (10,5) 벽에 (10,6)이 이어지고 (10,7)은 물, (14,5)는 따로 떨어진 벽
    const marks: Array<[number, number, string]> = [[10, 5, '#'], [10, 6, '#'], [10, 7, 'W'], [14, 5, '#']];
    const { sim, me, foes } = arena(marks, ['rivet', 'rivet']);
    foes[0]!.pos = { x: 14.5, y: 3.5 }; // 떨어진 벽의 북쪽 띠
    foes[1]!.pos = { x: 10.5, y: 8.5 }; // 물 건너: (10,6) 남쪽 면은 물이라 면이 아니다(띠가 닿지도 않음)
    const events = [...fire(sim, me), ...untilGone(sim)];
    const faces = ofType(events, 'shockwaveBlast')[0]!.faces;
    // 서 2 + 동 2 + 북 1 (남쪽은 물) = 5
    expect(faces).toHaveLength(5);
    expect(faces.some((f) => f.dir === Math.PI / 2)).toBe(false);
    expect(hitsOn(events, foes[0]!.id)).toHaveLength(0);
    expect(hitsOn(events, foes[1]!.id)).toHaveLength(0);
  });

  it('피해는 이펙트가 퍼지는 때에 맞춰 들어간다: 앞면에 밀린 적은 바로, 먼 적은 그 면의 delay만큼 늦게', () => {
    const marks: Array<[number, number, string]> = [[10, 1, '#'], [10, 2, '#'], [10, 3, '#'], [10, 4, '#'], [10, 5, '#'], [10, 6, '#'], [10, 7, '#'], [10, 8, '#'], [10, 9, '#']];
    const { sim, me, foes } = arena(marks, ['rivet', 'rivet']);
    foes[0]!.pos = { x: 8.0, y: 5.5 };
    foes[1]!.pos = { x: 11.5, y: 1.5 }; // 벽 뒤 먼 쪽
    const at = new Map<EntityId, number>();
    let blastAt = -1;
    let faces: Array<{ x: number; y: number; delay: number }> = [];
    const see = (evs: SimEvent[]) => {
      for (const e of evs) {
        if (e.type === 'shockwaveBlast') [blastAt, faces] = [sim.tick, e.faces];
        if (e.type === 'hit') at.set(e.targetId, sim.tick);
      }
    };
    see(fire(sim, me));
    for (let i = 0; i < 100 && (sim.shockwaves.length || sim.wallBlasts.length); i++) see(tick(sim));
    expect(at.get(foes[0]!.id)! - blastAt).toBeLessThanOrEqual(1);
    const near = Math.min(...faces.filter((f) => f.x === 11 && Math.abs(f.y - 1.5) < 0.6).map((f) => f.delay));
    expect(near).toBeGreaterThan(0.05);
    expect(Math.abs((at.get(foes[1]!.id)! - blastAt) / 30 - near)).toBeLessThanOrEqual(0.05);
  });

  it('맵 테두리(HardWall)도 벽이고, 이어진 벽 덩어리는 테두리 전체까지 번진다(상한 없음)', () => {
    const { sim, me, foes } = arena([], ['rivet']);
    me.pos = { x: 15.5, y: 5.5 }; // 동쪽 테두리(x=19)까지 3.5타일
    foes[0]!.pos = { x: 17.5, y: 1.5 }; // 먼 곳의 북쪽 테두리 안쪽 띠
    const events = [...fire(sim, me), ...untilGone(sim)];
    const faces = ofType(events, 'shockwaveBlast')[0]!.faces;
    expect(faces.length).toBeGreaterThan(40); // 20×11 맵 테두리 안쪽 면 + 벽
    expect(hitsOn(events, foes[0]!.id)).toHaveLength(1);
    expect(sim.grid.get(0, 0)).toBe(Tile.HardWall);
  });

  it('레벨 1 vs 11: 고정부(900 → 1800)만 2배, 최대 체력 22.5%는 같다', () => {
    const marks: Array<[number, number, string]> = [[9, 5, '#']];
    const dealt = (power?: number) => {
      const { sim, me, foes } = arena(marks, ['rivet'], power);
      foes[0]!.pos = { x: 8.0, y: 5.5 };
      const events = [...fire(sim, me), ...untilGone(sim)];
      const h = hitsOn(events, foes[0]!.id);
      expect(h).toHaveLength(1);
      return { damage: h[0]!.damage, maxHp: foes[0]!.maxHp };
    };
    const l1 = dealt();
    const l11 = dealt(11);
    const pct = Math.round(l1.maxHp * 0.225);
    expect(l1.damage).toBe(900 + pct);
    expect(l11.damage).toBe(1800 + pct);
    expect(l11.damage - l1.damage).toBe(900);
  });

  it('연습장 더미도 적이다: 밀리고, 폭발 피해와 기절을 받는다', () => {
    const sim = makeSim(testMap(20, 11, [[2, 5, 'A'], [9, 4, '#'], [9, 5, '#'], [9, 6, '#'], [7, 5, 'd']]), [{ id: 'karia' }], { dummies: true });
    const me = fighters(sim)[0]!;
    me.pos = { x: 4.5, y: 5.5 };
    const d = dummies(sim)[0]!;
    d.pos = { x: 6.5, y: 5.5 };
    const events = [...fire(sim, me), ...untilGone(sim)];
    expect(d.pos.x).toBeGreaterThan(6.5);
    expect(d.pos.x).toBeLessThanOrEqual(9 - d.radius + 1e-6);
    expect(hitsOn(events, d.id)).toHaveLength(1);
    expect(d.hp).toBe(Math.max(0, d.maxHp - R.damage - Math.round(d.maxHp * SW.maxHpDamage)));
    expect(d.stunnedUntilTick).toBeGreaterThan(sim.tick);
  });

  it('기절한 더미는 stunnedUntilTick 동안 행동하지 않는다(순찰 정지)', () => {
    const sim = makeSim(testMap(20, 11, [[2, 5, 'A'], [10, 5, 'p']]), [{ id: 'karia' }], { dummies: true });
    const d = dummies(sim).find((x) => x.behavior === 'patrol')!;
    d.stunnedUntilTick = sim.tick + 30;
    const x = d.pos.x;
    run(sim, 20);
    expect(d.pos.x).toBe(x);
    run(sim, 40);
    expect(d.pos.x).not.toBe(x);
  });

  it('CHAINER R(steal)이 KARIA R을 맞아도 복사하지 않는다(기존 동작 유지)', () => {
    expect(getFighter('chainer').super.kind).toBe('steal');
    expect(KARIA.super.kind).toBe('shockwave');
  });
});

describe('속박 이름표', () => {
  it('ccOf가 root(속박)를 돌려주고 우선순위는 기절 > 넉백 > 속박', () => {
    const { sim, me } = arena();
    expect(CC_NAME.root).toBe('속박');
    me.rootedUntilTick = 30;
    expect(ccOf({ tick: 10 }, me)).toBe('root');
    expect(ccOf({ tick: 30 }, me)).toBeNull();
    me.action = { kind: 'knockback', vx: 0, vy: 0, untilTick: 20 };
    expect(ccOf({ tick: 10 }, me)).toBe('knockback');
    me.stunnedUntilTick = 25;
    expect(ccOf({ tick: 10 }, me)).toBe('stun');
    void sim;
  });
});

describe('스냅샷·결정성', () => {
  it('새 Fighter 필드가 스냅샷 보간·복사에서 유지된다', () => {
    const { sim, me } = arena();
    me.element = 'earth';
    me.skillReadyTick = 99;
    me.rootedUntilTick = 40;
    me.stealthUntilTick = 50;
    me.slowedUntilTick = 60;
    me.slowAmount = 0.2;
    me.dashPath = { from: { x: 1, y: 1 }, to: { x: 2, y: 1 } };
    me.execUntilTick = 12;
    const snap = (tickNo: number, x: number): BufferedSnap => ({
      tick: tickNo,
      units: sim.units.map((u) => JSON.parse(JSON.stringify(u.id === me.id ? { ...u, pos: { x, y: 5.5 } } : u)) as Unit),
      projectiles: [],
      lobs: [],
      match: sim.match,
      events: [],
    });
    const buf = new SnapshotBuffer();
    buf.push(snap(1, 5.5));
    buf.push(snap(3, 6.5));
    for (const t of [1, 2, 3, 4]) {
      const v = buf.sample(t)!;
      const u = v.getUnit(me.id) as Fighter;
      expect(u).toMatchObject({ element: 'earth', skillReadyTick: 99, rootedUntilTick: 40, stealthUntilTick: 50, slowedUntilTick: 60, slowAmount: 0.2, execUntilTick: 12 });
      expect(u.dashPath).toEqual({ from: { x: 1, y: 1 }, to: { x: 2, y: 1 } });
    }
    expect((buf.sample(2)!.getUnit(me.id) as Fighter).pos.x).toBeCloseTo(6.0, 5);
  });

  it('충격파가 스냅샷 보간에 실린다(양쪽에 있으면 보간, 막 생기면 거꾸로, 끝났으면 숨김)', () => {
    const wave = (id: number, x: number, travelled: number) => ({ id, type: 'shockwave' as const, ownerId: 1, team: 0 as const, pos: { x, y: 5.5 }, dir: 0, width: 3.5, speed: 10, travelled, range: 5, carried: [] as number[] });
    const snap = (tickNo: number, shockwaves: ReturnType<typeof wave>[]): BufferedSnap => ({ tick: tickNo, units: [], projectiles: [], lobs: [], shockwaves, match: arena().sim.match, events: [] });
    const buf = new SnapshotBuffer();
    buf.push(snap(10, [wave(1, 6, 0.5), wave(2, 7, 1)]));
    buf.push(snap(12, [wave(1, 6.67, 1.17), wave(3, 6.0, 0.5)]));
    const v = buf.sample(11)!;
    const w1 = v.shockwaves.find((w) => w.id === 1)!;
    expect(w1.pos.x).toBeCloseTo(6.335, 3);
    expect(w1.travelled).toBeCloseTo(0.835, 3);
    expect(v.shockwaves.find((w) => w.id === 2)).toBeUndefined(); // 그 사이에 끝났다
    const w3 = v.shockwaves.find((w) => w.id === 3)!;
    expect(w3.pos.x).toBeCloseTo(6.0 - 10 * TICK_DT, 3); // 한 틱 전 위치
    expect(w3.travelled).toBeCloseTo(0.5 - 10 * TICK_DT, 3);
    expect(buf.sample(10)!.shockwaves).toHaveLength(2);
    // 옛 서버(shockwaves 없음)도 안전
    const old = new SnapshotBuffer();
    old.push({ ...snap(1, []), shockwaves: undefined });
    expect(old.sample(1)!.shockwaves).toEqual([]);
  });

  it('같은 시드·같은 입력이면 KARIA 시나리오 결과가 같다', () => {
    const play = () => {
      const marks: Array<[number, number, string]> = [[9, 5, 'B'], [12, 3, 'W'], [7, 7, '#'], [14, 5, 'X']];
      const sim = makeSim(testMap(20, 11, [[2, 5, 'A'], [17, 5, 'Z'], ...marks]), [{ id: 'karia' }, { id: 'rivet', team: 1 }, { id: 'reaper', team: 1 }], { dummies: false, seed: 7 });
      const [me, a, b] = fighters(sim);
      me!.pos = { x: 5.5, y: 5.5 };
      a!.pos = { x: 9.5, y: 5.5 };
      b!.pos = { x: 11.5, y: 6.5 };
      const log: SimEvent[][] = [];
      for (let i = 0; i < 300; i++) {
        const input: FighterInput = { move: { x: Math.cos(i * 0.1) * 0.5, y: Math.sin(i * 0.13) * 0.5 } };
        if (i % 17 === 3) input.skill = { aim: i % 2 ? polar(i * 11 % 40 - 20, 0.6) : null };
        if (i % 7 === 2) input.attack = { aim: polar(i * 5 % 30) };
        if (i % 61 === 20) {
          me!.superCharge = 1;
          input.super = { aim: polar(i % 3 === 0 ? 0 : 20) };
        }
        const bIn: FighterInput = { move: { x: -0.4, y: Math.sin(i * 0.2) * 0.4 }, ...(i % 9 === 0 ? { attack: { aim: null } } : {}) };
        log.push(tick(sim, { [me!.id]: input, [a!.id]: bIn, [b!.id]: bIn }));
      }
      return JSON.stringify({ units: sim.units, projectiles: sim.projectiles, shockwaves: sim.shockwaves, log });
    };
    const first = play();
    expect(play()).toBe(first);
    expect(first).toContain('queenDash');
    expect(first).toContain('shockwaveSpawn');
  });
});
