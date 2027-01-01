import { describe, expect, it } from 'vitest';
import { FIGHTERS, getFighter, type FighterId } from '../../../src/data/fighters';
import { botInput } from '../../../src/game/bot';
import { attackIdOf, superUsable } from '../../../src/game/evolution';
import { isHittable } from '../../../src/game/status';
import type { Aim, Fighter, FighterInput, SimEvent } from '../../../src/game/types';
import { attack, fighters, makeSim, superIn, testMap, tick } from './helpers';

const right = { x: 1, y: 0 };
/** 나는 (3.5, 7.5). foes 자리에 적(기본 BOULDER). allies 자리에 우리 팀 RIVET */
function scene(me: FighterId, foes: Array<[number, number]>, o: { evolved?: boolean; power?: number; foe?: FighterId; allies?: number; walls?: Array<[number, number]> } = {}) {
  const map = testMap(34, 15, [[3, 7, 'A'], ...(o.walls ?? []).map(([x, y]): [number, number, string] => [x, y, '#'])]);
  const rows = map.rows.map((r) => r.split(''));
  foes.forEach((_, i) => (rows[1]![5 + i * 3] = 'Z'));
  const list = [{ id: me, evolved: o.evolved, power: o.power }, ...foes.map((_, i) => ({ id: o.foe ?? ('boulder' as const), team: 1 as const, spawnIndex: i, power: o.power })), ...Array.from({ length: o.allies ?? 0 }, () => ({ id: 'rivet' as const, spawnIndex: 0 }))];
  const sim = makeSim({ ...map, rows: rows.map((r) => r.join('')) }, list, { dummies: false });
  const all = fighters(sim);
  const es = all.slice(1, 1 + foes.length);
  foes.forEach(([x, y], i) => (es[i]!.pos = { x, y }));
  return { sim, me: all[0]!, foes: es, foe: es[0]!, ally: all[1 + foes.length]! };
}
type S = ReturnType<typeof scene>;
const lost = (u: Fighter) => u.maxHp - u.hp;
const step = (s: S, input: Partial<FighterInput> = {}, n = 1) => {
  const ev: SimEvent[] = [];
  for (let i = 0; i < n; i++) ev.push(...tick(s.sim, { [s.me.id]: { move: { x: 0, y: 0 }, ...input } }));
  return ev;
};
/** 평타 한 번(선딜·간격 포함) */
const hit = (s: S, wait = 6) => {
  const ev = [...tick(s.sim, { [s.me.id]: attack(right) })];
  for (let i = 0; i < wait; i++) ev.push(...step(s));
  return ev;
};
/** t틱 동안 모았다가 쏜다 */
const charge = (s: S, t: number, aim: Aim = right) => {
  step(s, { hold: aim }, t);
  step(s, { skill: { aim } });
};
/** 남은 영혼을 밟는다 */
const stepOn = (s: S, wait = 45) => {
  step(s);
  s.sim.souls[0]!.pos = { ...s.me.pos };
  return step(s, {}, wait);
};
/** KINGER가 적을 쓰러뜨려 영혼을 남긴다 */
const makeSoul = (s: S) => {
  s.foe.hp = 100;
  hit(s);
  expect(s.foe.alive).toBe(false);
};

describe('KINGER 평타·표식', () => {
  it('확정 수치(11레벨)', () => {
    const d = getFighter('kinger');
    const k = d.soulKit!;
    expect([d.hp * 2, d.attack.damage * 2, d.super.damage * 2, k.mark.bonus * 2, k.damage[0] * 2, k.damage[1] * 2, k.soul.healRatio]).toEqual([7200, 1500, 1600, 400, 600, 1400, 0.15]);
  });
  it('2.8칸 직선 안의 적을 모두 찌르고, 옆과 벽 너머는 닿지 않는다', () => {
    const s = scene('kinger', [[5, 7.5], [6.2, 7.5], [5, 9.2]]);
    hit(s);
    expect(s.foes.map(lost)).toEqual([750, 750, 0]);
    const w = scene('kinger', [[5.8, 7.5]], { walls: [[4, 6], [4, 7], [4, 8]] });
    w.me.pos = { x: 3.4, y: 7.5 };
    hit(w);
    expect(lost(w.foe)).toBe(0);
  });
  it('첫 찌르기는 표식, 두 번째는 터뜨리며 추가 피해·20% 감속·피해의 50% 회복, 세 번째에 다시 표식', () => {
    const s = scene('kinger', [[5, 7.5]], { power: 11 });
    s.me.hp = 1000;
    s.me.lastCombatTick = s.sim.tick;
    hit(s);
    expect(s.foe.mark?.by).toBe(s.me.id);
    expect(lost(s.foe)).toBe(1500);
    expect(s.me.hp).toBe(1000);
    const ev = hit(s);
    expect(ev.some((e) => e.type === 'markPop')).toBe(true);
    expect(lost(s.foe)).toBe(1500 + 1900);
    expect(s.me.hp).toBe(1000 + 950);
    expect(s.foe.slowAmount).toBeCloseTo(0.2);
    expect(s.foe.mark).toBeUndefined(); // 터뜨린 공격은 다시 묻히지 않는다
    hit(s);
    expect(s.foe.mark?.by).toBe(s.me.id);
  });
  it('표식은 4초 뒤 사라진다', () => {
    const s = scene('kinger', [[5, 7.5]]);
    hit(s);
    step(s, {}, 125);
    const ev = hit(s);
    expect(ev.some((e) => e.type === 'markPop')).toBe(false);
  });
});

describe('KINGER 영혼 사출', () => {
  it('오래 모을수록 멀리·세게·오래 기절', () => {
    const near = scene('kinger', [[8, 7.5]], { power: 11 });
    charge(near, 1);
    step(near, {}, 60);
    expect(lost(near.foe)).toBe(0); // 3칸까지만
    const quick = scene('kinger', [[5.5, 7.5]], { power: 11 });
    charge(quick, 1);
    step(quick, {}, 15);
    expect(lost(quick.foe)).toBeGreaterThanOrEqual(600);
    expect(lost(quick.foe)).toBeLessThan(650);
    const full = scene('kinger', [[8, 7.5]], { power: 11 });
    charge(full, 46);
    let stun = 0;
    for (let i = 0; i < 60; i++) for (const e of step(full)) if (e.type === 'stun') stun = e.untilTick - full.sim.tick;
    expect(lost(full.foe)).toBe(1400);
    expect(stun).toBeGreaterThan(35);
    expect(full.me.skillReadyTick! - full.sim.tick).toBeGreaterThan(9 * 30 - 70);
  });
  it('모으는 동안 이동 속도 -10%, 평타 불가. 누름이 끊기면 재사용 대기 없이 취소', () => {
    const s = scene('kinger', []);
    const x0 = s.me.pos.x;
    step(s, { hold: right, move: right, attack: { aim: right } }, 30);
    // 첫 틱은 모으기 전 속도
    expect(s.me.pos.x - x0).toBeCloseTo(2.55 * 0.9 * (29 / 30) + 2.55 / 30, 1);
    expect(s.me.ammo).toBe(3);
    step(s, {}, 10);
    expect(s.me.soulCharge).toBeUndefined();
    expect(s.me.skillReadyTick ?? 0).toBeLessThanOrEqual(s.sim.tick);
  });
  it('다 모으고 1초가 지나면 저절로 나가고, 기절하면 재사용 대기 절반', () => {
    const s = scene('kinger', []);
    step(s, { hold: right }, 74);
    expect(s.sim.projectiles.length).toBe(0);
    step(s, { hold: right }, 4);
    expect(s.sim.projectiles.length).toBe(1);
    const t = scene('kinger', []);
    step(t, { hold: right }, 10);
    (t.sim as unknown as { stunUnit(u: Fighter, sec: number): void }).stunUnit(t.me, 0.2);
    expect(t.me.soulCharge).toBeUndefined();
    expect(t.me.skillReadyTick! - t.sim.tick).toBe(135);
  });
});

describe('KINGER 왕좌 강하', () => {
  it('떨어진 자리의 적만 치고(지나는 길은 피해 없음), 잃은 체력의 25%를 더한다', () => {
    const s = scene('kinger', [[6.5, 7.5], [4.4, 7.5], [6, 11]], { power: 11 });
    s.foe.hp = s.foe.maxHp - 4000;
    s.foe.lastCombatTick = s.sim.tick;
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    step(s, {}, 8);
    expect(lost(s.foe)).toBe(4000); // 준비 0.3초 동안은 아직 안 때린다
    step(s, {}, 20);
    expect(lost(s.foe)).toBe(4000 + 1600 + 1000);
    expect(lost(s.foes[1]!)).toBe(0);
    expect(lost(s.foes[2]!)).toBe(0);
    expect(s.me.pos.x).toBeCloseTo(7, 1);
    expect(s.me.superCharge).toBeCloseTo(0.1667); // 게이지를 다 쓰고, 맞힌 한 명만큼 다시 찬다
  });
});

describe('3.2.1 KINGER 손질', () => {
  it('영혼을 쏘면 조준한 쪽으로 1.2칸 돌진하고, 돌진은 아무도 때리지 않는다. 벽 앞에서는 멈춘다', () => {
    const s = scene('kinger', [[4.4, 8.2]]);
    charge(s, 5);
    step(s, {}, 10);
    expect(s.me.pos.x).toBeCloseTo(4.7, 1);
    expect(s.me.action).toBeNull();
    expect(lost(s.foe)).toBeLessThanOrEqual(800);
    const w = scene('kinger', [], { walls: [[4, 7]] });
    charge(w, 5);
    step(w, {}, 10);
    expect(w.me.pos.x).toBeLessThan(4);
  });
  it('영혼은 공격이나 궁극기로 거두지 않는다. 내려앉은 자리의 영혼은 벗어났다가 다시 밟아야 변신한다', () => {
    const s = scene('kinger', [[5, 7.5]]);
    makeSoul(s);
    s.sim.souls[0]!.pos = { x: 5.7, y: 7.5 };
    hit(s, 20);
    charge(s, 5);
    step(s, {}, 40);
    expect(s.sim.souls).toHaveLength(1);
    expect(s.me.morph).toBeUndefined();
    s.sim.souls[0]!.untilTick = 1e9;
    s.sim.souls[0]!.pos = { x: s.me.pos.x + 3.5, y: 7.5 };
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    step(s, {}, 40);
    expect(s.me.pos.x).toBeCloseTo(s.sim.souls[0]!.pos.x, 1);
    expect(s.me.morph).toBeUndefined();
    step(s, { move: right }, 12);
    step(s, { move: { x: -1, y: 0 } }, 12);
    expect(s.me.morph?.id).toBe('boulder');
  });
  it('막타를 친 자리가 발밑이어도 저절로 변신하지 않는다', () => {
    const s = scene('kinger', [[4, 7.5]]);
    makeSoul(s);
    step(s, {}, 30);
    expect(s.sim.souls).toHaveLength(1);
    expect(s.me.morph).toBeUndefined();
  });
  it('궁극기는 저지 불가: 준비 중에 피해는 받지만 기절·넉백에 끊기지 않는다', () => {
    const s = scene('kinger', [[12, 7.5]]);
    const x = s.me.pos.x;
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    expect(isHittable(s.me)).toBe(true);
    const api = s.sim as unknown as { stunUnit(u: Fighter, sec: number): void; applyKnockback(u: Fighter, x: number, y: number, d: number, dir: number): void };
    api.stunUnit(s.me, 1);
    api.applyKnockback(s.me, -1, 0, 3, 0);
    step(s, {}, 12);
    expect(isHittable(s.me)).toBe(false);
    step(s, {}, 14);
    expect(s.me.pos.x).toBeCloseTo(x + 3.5, 1);
    expect(s.me.stunnedUntilTick ?? 0).toBe(0);
  });
  it('궁극기로 지나가는 길에 있는 영혼은 거두지 않는다', () => {
    const s = scene('kinger', [[5, 7.5]]);
    makeSoul(s);
    step(s, {}, 2);
    expect(s.sim.souls[0]!.ready).toBe(true);
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    step(s, {}, 40);
    expect(s.me.pos.x).toBeCloseTo(7, 1);
    expect(s.sim.souls).toHaveLength(1);
    expect(s.me.morph).toBeUndefined();
  });
});

describe('KINGER 변신', () => {
  it('영혼을 밟으면 1.2초 지정 불가로 변신하고, 최대 체력은 그대로 15% 회복, 탄창은 가득', () => {
    const s = scene('kinger', [[5, 7.5]], { foe: 'volley' });
    makeSoul(s);
    expect(s.sim.souls).toHaveLength(1);
    expect(s.sim.souls[0]!.fighterId).toBe('volley');
    s.me.hp = 1000;
    s.me.lastCombatTick = s.sim.tick;
    const max = s.me.maxHp;
    stepOn(s, 5);
    expect(s.sim.souls).toHaveLength(0);
    expect(s.me.action?.kind).toBe('morph');
    expect(isHittable(s.me)).toBe(false);
    expect([s.me.maxHp, s.me.hp]).toEqual([max, 1000 + max * 0.15]);
    step(s, {}, 40);
    expect(s.me.action).toBeNull();
    expect(isHittable(s.me)).toBe(true);
    expect(attackIdOf(s.me)).toBe('volley');
    expect(s.me.ammo).toBe(getFighter('volley').attack.ammo);
    tick(s.sim, { [s.me.id]: attack(right) });
    step(s, {}, 2);
    expect(s.sim.projectiles.length).toBeGreaterThan(0); // VOLLEY의 평타
    step(s, {}, 8 * 30);
    expect(s.me.morph).toBeUndefined();
    expect(s.me.maxAmmo).toBe(3);
  });
  it('변신 중에는 게이지가 없어도 궁극기를 쓸 수 있고, 모아 둔 게이지는 남고 변신이 풀린다', () => {
    const s = scene('kinger', [[5, 7.5]]);
    makeSoul(s);
    stepOn(s);
    s.me.superCharge = 0.4;
    expect(superUsable(s.me)).toBe(true);
    tick(s.sim, { [s.me.id]: superIn(right) });
    expect(s.me.action?.kind).toBe('leap');
    expect(s.me.morph).toBeUndefined();
    expect(s.me.superCharge).toBeCloseTo(0.4);
  });
  it('변신은 궁극기로만 푼다: 스킬 버튼으로는 안 풀리고, 영혼 사출도 못 쓴다', () => {
    const s = scene('kinger', [[5, 7.5]]);
    makeSoul(s);
    stepOn(s);
    step(s, { hold: null }, 5);
    expect(s.me.soulCharge).toBeUndefined();
    expect(s.me.morph).toBeDefined();
    step(s, { skill: { aim: null } }, 3);
    expect(s.me.morph).toBeDefined();
    expect(s.sim.projectiles).toHaveLength(0);
    tick(s.sim, { [s.me.id]: superIn(right) });
    expect(s.me.morph).toBeUndefined();
  });
  it('피해를 준 지 3초가 지난 적은 영혼을 남기지 않고, KINGER의 영혼도 없다. 우리 팀이 마무리해도 남는다', () => {
    const kill = (s: S) => (s.sim as unknown as { kill(u: Fighter, id: number): void }).kill(s.foe, s.ally.id);
    const s = scene('kinger', [[5, 7.5]], { allies: 1 });
    hit(s);
    kill(s);
    expect(s.sim.souls).toHaveLength(1);
    step(s, {}, 151);
    expect(s.sim.souls).toHaveLength(0);
    const late = scene('kinger', [[5, 7.5]], { allies: 1 });
    hit(late);
    step(late, {}, 91);
    kill(late);
    expect(late.sim.souls).toHaveLength(0);
    const k = scene('kinger', [[5, 7.5]], { foe: 'kinger', allies: 1 });
    hit(k);
    kill(k);
    expect(k.sim.souls).toHaveLength(0);
  });
  it('진화하면 12초', () => {
    const s = scene('kinger', [[5, 7.5]], { evolved: true });
    makeSoul(s);
    stepOn(s);
    step(s, {}, 11 * 30);
    expect(s.me.morph).toBeDefined();
    step(s, {}, 40);
    expect(s.me.morph).toBeUndefined();
  });
  it('모든 파이터로 변신해 평타를 써도 오류가 없고 끝나면 KINGER로 돌아온다', () => {
    for (const d of FIGHTERS) {
      if (d.id === 'kinger') continue;
      const s = scene('kinger', [[5.2, 7.5], [6.5, 7.5]], { foe: d.id, power: 11 });
      makeSoul(s);
      stepOn(s);
      expect(s.me.morph?.id, d.id).toBe(d.id);
      s.foes[1]!.maxHp = s.foes[1]!.hp = 1e6; // 쓰러지면 그 영혼으로 갈아타므로
      s.foes[1]!.pos = { x: 4.9, y: 7.5 };
      let hits = 0;
      for (let i = 0; i < 200; i++) hits += tick(s.sim, { [s.me.id]: attack(null) }).filter((e) => e.type === 'hit' && e.sourceId === s.me.id).length;
      expect(hits, d.id).toBeGreaterThan(0);
      step(s, {}, 120);
      expect(s.me.morph, d.id).toBeUndefined();
      expect(s.me.maxAmmo, d.id).toBe(3);
    }
  });
});

describe('MASQUE', () => {
  it('확정 수치(11레벨): 평타와 궁극기 한 발의 피해가 같고 궁극기는 네 발', () => {
    const d = getFighter('masque');
    expect([d.hp * 2, d.attack.damage * 2, d.super.damage * 2, d.super.count, d.attack.ammo, d.sniperKit!.damage * 2]).toEqual([5200, 2200, 2200, 4, 4, 800]);
  });
  it('네 번째 탄은 잃은 체력의 20%를 더하고, 쏘면 2초 동안 빨라지며, 2.5초 뒤 한꺼번에 재장전', () => {
    for (const [evolved, mult] of [[false, 1.25], [true, 1.4]] as const) {
      const s = scene('masque', [[7, 7.5]], { evolved });
      s.foe.maxHp = s.foe.hp = 20000;
      const base = evolved ? 1210 : 1100;
      for (let i = 0; i < 3; i++) hit(s, 16);
      expect(lost(s.foe)).toBe(base * 3);
      expect(s.me.hasteUntilTick).toBeUndefined();
      expect(s.me.ammo).toBe(1);
      hit(s, 16);
      expect(lost(s.foe)).toBe(Math.round(base * 4 + base * 3 * 0.2));
      expect(s.me.hasteMult).toBe(mult);
      expect(s.me.ammo).toBe(0);
      step(s, {}, 50);
      expect(s.me.ammo).toBe(0);
      step(s, {}, 12);
      expect(s.me.ammo).toBe(4);
    }
  });
  it('쏘다 말면 3초 뒤 첫 발로 돌아간다', () => {
    const s = scene('masque', []);
    hit(s, 85);
    expect(s.me.ammo).toBe(3);
    step(s, {}, 6);
    expect(s.me.ammo).toBe(4);
  });
  it('일자 저격: 0.4초 뒤 관통, 3초 안에 우리 팀에게 맞은 적만 1.2초 속박, 벽도 꿰뚫는다', () => {
    const s = scene('masque', [[7, 7.5], [10, 7.5]]);
    s.foes[1]!.hp -= 0;
    (s.sim as unknown as { hurtTick: Map<number, number> }).hurtTick.set(s.foes[1]!.id, s.sim.tick);
    step(s, { skill: { aim: right } });
    step(s, { move: right }, 10);
    expect(lost(s.foe)).toBe(0);
    expect(s.me.pos.x).toBeCloseTo(3.5);
    step(s, {}, 4);
    expect(s.foes.map(lost)).toEqual([400, 400]);
    expect(s.foe.rootedUntilTick).toBeUndefined();
    expect(s.foes[1]!.rootedUntilTick! - s.sim.tick).toBeGreaterThan(30);
    const w = scene('masque', [[7, 7.5]], { walls: [[5, 6], [5, 7], [5, 8]] });
    step(w, { skill: { aim: right } });
    step(w, {}, 20);
    expect(lost(w.foe)).toBe(400);
  });
  it('궁극기: 제자리에서 네 발, 마지막 발은 잃은 체력 비례, 부채꼴 밖으로는 못 쏜다', () => {
    const s = scene('masque', [[13, 7.5]]);
    s.foe.maxHp = s.foe.hp = 20000;
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    expect(s.me.finale?.left).toBe(4);
    let shots = 0;
    for (let i = 0; i < 130; i++) shots += step(s, { move: right, super: { aim: null } }).filter((e) => e.type === 'attack').length;
    expect(shots).toBe(4);
    expect(s.me.finale).toBeUndefined();
    expect(lost(s.foe)).toBe(4400 + 660);
    const t = scene('masque', []);
    t.me.superCharge = 1;
    tick(t.sim, { [t.me.id]: superIn(right) });
    step(t, {}, 16);
    step(t, { super: { aim: { x: 0, y: 1 } } });
    const v = t.sim.projectiles[0]!.vel;
    expect((Math.atan2(v.y, v.x) * 180) / Math.PI).toBeCloseTo(30, 0);
    // 궁극기 중에는 평타도 스킬도 나가지 않고, 궁극기도 끝나지 않는다
    const n = t.sim.projectiles.length;
    const left = t.me.finale!.left;
    const ev = step(t, { attack: { aim: right }, skill: { aim: null } }, 25);
    expect(ev.filter((e) => e.type === 'attack' || e.type === 'lineShot')).toHaveLength(0);
    expect(t.sim.projectiles.length).toBeLessThanOrEqual(n);
    expect(t.me.finale?.left).toBe(left);
    expect(t.me.ammo).toBe(4);
    expect(t.me.skillReadyTick ?? 0).toBe(0);
  });
  it('궁극기는 기절하면 끝나고, 시간 제한은 8초', () => {
    const s = scene('masque', []);
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    step(s, {}, 235);
    expect(s.me.finale).toBeDefined();
    step(s, {}, 8);
    expect(s.me.finale).toBeUndefined();
    s.me.superCharge = 1;
    tick(s.sim, { [s.me.id]: superIn(right) });
    (s.sim as unknown as { stunUnit(u: Fighter, sec: number): void }).stunUnit(s.me, 0.2);
    expect(s.me.finale).toBeUndefined();
  });
});

describe('봇', () => {
  it('KINGER·MASQUE 봇이 평타·스킬·궁극기를 쓰고, KINGER는 영혼을 거둔다', () => {
    for (const id of ['kinger', 'masque'] as const) {
      const s = scene(id, [[9, 7.5]], { power: 11, foe: 'rivet' });
      const seen = new Set<string>();
      for (let i = 0; i < 1500; i++) {
        s.me.hp = s.me.maxHp;
        if (i === 300) s.me.superCharge = 1;
        for (const e of s.sim.step(new Map([[s.me.id, botInput(s.sim, s.me.id)]]))) {
          if (e.type === 'attack' && e.unitId === s.me.id) seen.add(e.isSuper ? 'super' : 'attack');
          if (e.type === 'lineShot' || e.type === 'morph') seen.add(e.type);
        }
        if (s.sim.projectiles.some((p) => p.soul)) seen.add('soul');
      }
      expect([...seen].sort(), id).toEqual(id === 'kinger' ? ['attack', 'morph', 'soul', 'super'] : ['attack', 'lineShot', 'super']);
    }
  });
});
