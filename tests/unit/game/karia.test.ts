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
import { attack, fighters, makeSim, ofType, run, runUntil, testMap, tick } from './helpers';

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
  it('체력 3700(11레벨 7400), 이동 2.6, 평타 충전 0.15, 암살자, 이동기·스킬 버튼 있음', () => {
    expect(KARIA.hp).toBe(3700);
    expect(Math.round(KARIA.hp * powerMult(11))).toBe(7400);
    expect(KARIA.moveSpeed).toBe(2.6);
    expect(Q.superChargePerHit).toBe(0.15);
    expect(KARIA.group).toBe('assassin');
    expect(KARIA.role).toBe('assassin');
    expect(hasMobilitySkill(KARIA)).toBe(true);
    expect(hasSkillButton(KARIA)).toBe(true);
    expect(hasSkillButton(getFighter('chainer'))).toBe(true);
    expect(hasSkillButton(getFighter('rivet'))).toBe(false);
    expect(KARIA.super.kind).toBe('shockwave');
    expect(KIT.dashDamage).toBe(375);
    expect(Q.damage).toBe(500);
    expect(KIT.elementQDamage).toBe(750);
    const { me } = arena([], ['rivet'], 11);
    expect(me.maxHp).toBe(7400);
  });

  it('R(충격파)은 아직 구현 전: 발동해도 게이지·행동이 그대로다', () => {
    const { sim, me } = arena();
    me.superCharge = 1;
    tick(sim, { [me.id]: { move: { x: 0, y: 0 }, super: { aim: null } } });
    expect(me.superCharge).toBe(1);
    expect(me.action).toBeNull();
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

  it('돌진 거리는 min(3, 조준 지점까지): 5타일 → 3타일, 1.5타일 → 1.5타일', () => {
    const far = arena([[10, 5, 'B']]);
    tick(far.sim, { [far.me.id]: skill({ x: 5 / KIT.absorbRange, y: 0 }) });
    finishDash(far.sim, far.me);
    expect(far.me.pos.x).toBeCloseTo(5.5 + KIT.dashRange, 5);

    const near = arena([[7, 5, 'B']]);
    tick(near.sim, { [near.me.id]: skill({ x: 1.5 / KIT.absorbRange, y: 0 }) });
    finishDash(near.sim, near.me);
    expect(near.me.pos.x).toBeCloseTo(7.0, 5);
  });

  it('조준 지점이 벽(또는 물)이면 그 타일 바로 앞에서 멈춘다', () => {
    for (const ch of ['#', 'W']) {
      const { sim, me } = arena([[8, 5, ch]]);
      tick(sim, { [me.id]: skill({ x: 3 / KIT.absorbRange, y: 0 }) }); // (8.5, 5.5): 타일 한가운데
      finishDash(sim, me);
      expect(me.pos.x, ch).toBeLessThanOrEqual(8 - me.radius + 1e-6);
      expect(me.pos.x, ch).toBeGreaterThan(8 - me.radius - 0.05);
    }
  });
});

describe('쿨타임', () => {
  it('W·E가 7초 쿨타임 하나를 공유한다(돌진 시작 순간부터)', () => {
    const marks: Array<[number, number, string]> = [];
    for (let x = 6; x <= 17; x++) marks.push([x, 5, 'B']);
    const { sim, me } = arena(marks);
    tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) });
    const started = sim.tick;
    expect(me.skillReadyTick).toBe(started + secToTicks(KIT.skillCooldown));
    expect(KIT.skillCooldown).toBe(7);
    finishDash(sim, me);
    // 쿨 중 재사용 불가(쿨타임 3초 같은 W 별도 쿨타임은 없다)
    expect(dashes(run(sim, 60, () => ({ [me.id]: skill({ x: 0.5, y: 0 }) })))).toHaveLength(0);
    // 마지막 틱 직전까지 불가, 정확히 준비된 틱에 가능
    while (sim.tick < me.skillReadyTick! - 2) tick(sim);
    expect(dashes(tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) }))).toHaveLength(0);
    expect(dashes(tick(sim, { [me.id]: skill({ x: 0.5, y: 0 }) }))).toHaveLength(1);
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
      expect(f.maxHp - f.hp, `${f.id}`).toBe(KIT.dashDamage);
      expect(ofType(events, 'hit').filter((h) => h.targetId === f.id)).toHaveLength(1);
    }
  });

  it('피해는 레벨 11에서 750', () => {
    const { sim, me, foes } = arena([], ['rivet'], 11);
    foes[0]!.pos = { x: 7.5, y: 5.5 };
    tick(sim, { [me.id]: skill({ x: 1, y: 0 }) });
    finishDash(sim, me);
    expect(foes[0]!.maxHp - foes[0]!.hp).toBe(KIT.dashDamage * 2);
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
    expect(foes[0]!.maxHp - foes[0]!.hp).toBe(KIT.dashDamage);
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

  it('원소 없는 Q는 일반 탄(피해 500, 관통, 폭 0.68)', () => {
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

  it('Q 피해: 원소 없음 500(11레벨 1000), 있으면 750(11레벨 1500)', () => {
    for (const power of [1, 11]) {
      const mult = power === 1 ? 1 : 2;
      const plain = arena([], ['rivet'], power);
      plain.foes[0]!.pos = { x: 8.5, y: 5.5 };
      tick(plain.sim, { [plain.me.id]: attack({ x: 1, y: 0 }) });
      run(plain.sim, 20);
      expect(plain.foes[0]!.maxHp - plain.foes[0]!.hp, `plain ${power}`).toBe(500 * mult);

      const water = arena([], ['rivet'], power);
      water.me.element = 'water';
      water.foes[0]!.pos = { x: 8.5, y: 5.5 };
      tick(water.sim, { [water.me.id]: attack({ x: 1, y: 0 }) });
      run(water.sim, 20);
      expect(water.foes[0]!.maxHp - water.foes[0]!.hp, `water ${power}`).toBe(750 * mult);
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
      expect(ofType(lowHits, 'hit')[0]!.damage, `low ${power}`).toBe(Math.round(750 * 1.6) * mult);

      const high = arena([], ['rivet'], power);
      high.me.element = 'earth';
      const foe2 = high.foes[0]!;
      foe2.pos = { x: 8.5, y: 5.5 };
      foe2.hp = foe2.maxHp * 0.5 + 1;
      foe2.lastCombatTick = high.sim.tick;
      const highHits = [...tick(high.sim, { [high.me.id]: attack({ x: 1, y: 0 }) }), ...run(high.sim, 20)];
      expect(ofType(highHits, 'hit')[0]!.damage, `high ${power}`).toBe(750 * mult);
    }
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
  it('적중하면 2초 은신, 적 시야에서 사라진다. 못 맞히면 은신 없음', () => {
    const { sim, me, foes } = arena();
    const foe = foes[0]!;
    foe.pos = { x: 5.5 + 2.8, y: 5.5 }; // BUSH_REVEAL_DIST(2.5) 밖
    me.element = 'grass';
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const events = runUntil(sim, () => me.stealthUntilTick !== undefined, 60);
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
    tick(miss.sim, { [miss.me.id]: attack({ x: 1, y: 0 }) });
    run(miss.sim, 40);
    expect(miss.me.stealthUntilTick).toBeUndefined();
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
    expect(target.maxHp - target.hp).toBe(KIT.dashDamage + KIT.elementQDamage); // 돌진 + Q 한 번(추가 피해 없음)
    expect(ofType(events, 'hit').filter((h) => h.targetId === side.id)).toHaveLength(1);
    expect(me.element).toBeUndefined();
    expect(side.rootedUntilTick).toBeGreaterThan(sim.tick);
    expect(me.ammo).toBeGreaterThanOrEqual(Q.ammo - 1);
    expect(me.ammo).toBeLessThan(Q.ammo);
    expect(me.bufferedAttack).toBeUndefined();
    expect(me.dashPath).toBeUndefined(); // 처형은 한 번
  });

  it('원소가 없으면 처형도 Q 피해(500)이고 element 없는 이벤트', () => {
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
        const bIn: FighterInput = { move: { x: -0.4, y: Math.sin(i * 0.2) * 0.4 }, ...(i % 9 === 0 ? { attack: { aim: null } } : {}) };
        log.push(tick(sim, { [me!.id]: input, [a!.id]: bIn, [b!.id]: bIn }));
      }
      return JSON.stringify({ units: sim.units, projectiles: sim.projectiles, log });
    };
    const first = play();
    expect(play()).toBe(first);
    expect(first).toContain('queenDash');
  });
});
