import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY } from '../../../src/data/evolution';
import { getFighter, type FighterId } from '../../../src/data/fighters';
import { botInput } from '../../../src/game/bot';
import { effectiveMoveSpeed } from '../../../src/game/evolution';
import type { Sim } from '../../../src/game/sim';
import type { Fighter } from '../../../src/game/types';
import { Tile } from '../../../src/game/world';
import { attack, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

/** 나는 (3.5, 7.5). foes 자리에 적 RIVET(팀1). walls = 벽 칸 */
function scene(id: FighterId, foes: Array<[number, number]>, opts: { evolved?: boolean; walls?: Array<[number, number]>; bush?: Array<[number, number]> } = {}) {
  const map = testMap(30, 15, [[3, 7, 'A'], ...(opts.walls ?? []).map(([x, y]): [number, number, string] => [x, y, '#']), ...(opts.bush ?? []).map(([x, y]): [number, number, string] => [x, y, 'B'])]);
  const rows = map.rows.map((r) => r.split(''));
  foes.forEach(([x, y]) => (rows[Math.floor(y)]![Math.floor(x)] = 'Z'));
  const sim = makeSim({ ...map, rows: rows.map((r) => r.join('')) }, [{ id, evolved: opts.evolved }, ...foes.map((_, i) => ({ id: 'boulder' as const, team: 1 as const, spawnIndex: i }))], { dummies: false });
  const [me, ...es] = fighters(sim) as [Fighter, ...Fighter[]];
  foes.forEach(([x, y], i) => (es[i]!.pos = { x, y }));
  return { sim, me, foes: es };
}
const dmg = (_sim: Sim, u: Fighter) => u.maxHp - u.hp;
const right = { x: 1, y: 0 };

describe('확정 수치(11레벨, 데이터는 절반)', () => {
  it('체력·피해', () => {
    const v = (id: FighterId) => [getFighter(id).hp * 2, getFighter(id).attack.damage * 2, getFighter(id).super.damage * 2];
    expect(v('tremor')).toEqual([10800, 2200, 0]);
    expect(v('kiln')).toEqual([6800, 2100, 0]);
    expect(v('bellows')).toEqual([7200, 560, 1200]);
    expect(v('beacon')).toEqual([5000, 1400, 5000]);
    expect(v('cog')).toEqual([7400, 2200, 2000]);
    expect(EVOLUTION_ABILITY.kiln.landDamage * 2).toBe(2300);
  });
});

describe('TREMOR', () => {
  it('평타: 선딜 0.3초 뒤 반경 1.5를 벽 너머까지 친다. 동작 사건도 그때 나온다', () => {
    const { sim, me, foes } = scene('tremor', [[5.2, 7.5], [6.5, 7.5]], { walls: [[4, 7], [4, 8]] });
    const early = [...tick(sim, { [me.id]: attack(null) }), ...run(sim, 7)];
    expect(ofType(early, 'attack')).toHaveLength(0);
    const ev = run(sim, 4);
    expect(ofType(ev, 'attack')).toHaveLength(1);
    expect(dmg(sim, foes[0]!)).toBe(1100);
    expect(dmg(sim, foes[1]!)).toBe(0);
  });
  it('궁극기: 반경 2.5 적을 끌어당기기만 하고 피해는 없다. 기본은 피해 감소 없음', () => {
    for (const evolved of [false, true]) {
      const { sim, me, foes } = scene('tremor', [[6.2, 7.5]], { evolved });
      me.superCharge = 1;
      tick(sim, { [me.id]: superIn(null) });
      run(sim, 4);
      expect(foes[0]!.action?.kind).toBe('knockback');
      expect(dmg(sim, foes[0]!)).toBe(0);
      const before = me.hp;
      (sim as unknown as { damage: (u: Fighter, n: number, s: number, x: boolean) => number }).damage(me, 1000, foes[0]!.id, false);
      expect(before - me.hp).toBe(evolved ? 500 : 1000);
      run(sim, 21);
      expect(foes[0]!.pos.x - me.pos.x).toBeLessThan(1.4);
      expect(dmg(sim, foes[0]!)).toBe(0);
      expect(me.drumUntilTick).toBeUndefined();
      expect(foes[0]!.action).toBeNull();
    }
  });
  it('진화: 항상 이동 속도 +10%', () => {
    expect(effectiveMoveSpeed({ fighterId: 'tremor', evolved: true }, 2.6)).toBeCloseTo(2.86);
    expect(effectiveMoveSpeed({ fighterId: 'tremor' }, 2.6)).toBe(2.6);
  });
});

describe('KILN', () => {
  const half = { x: 0.8, y: 0 }; // 4칸
  it('벽을 넘어 던지고, 떨어진 뒤 굴러가 닿은 적에게서 터진다', () => {
    const { sim, me, foes } = scene('kiln', [[9.4, 7.5]], { walls: [[5, 7], [5, 8]] });
    tick(sim, { [me.id]: attack(half) });
    const ev = run(sim, 60);
    expect(dmg(sim, foes[0]!)).toBe(1050);
    expect(ofType(ev, 'explode')).toHaveLength(1);
    expect(sim.projectiles).toHaveLength(0);
  });
  it('아무도 없으면 떨어진 지 1.5초 뒤 터지고, 벽에 튕기면 더 가지만 합계 8칸을 넘지 않는다', () => {
    const { sim, me } = scene('kiln', []);
    tick(sim, { [me.id]: attack(right) });
    const ev = run(sim, 90);
    const [boom] = ofType(ev, 'explode');
    expect(boom!.pos.x - 3.5).toBeCloseTo(7, 1);
    const b = scene('kiln', [], { walls: [[10, 7], [10, 8], [10, 6]] });
    tick(b.sim, { [b.me.id]: attack(right) });
    let path = 0;
    let last: { x: number; y: number } | null = null;
    let landed = 0;
    run(b.sim, 90, () => {
      const p = b.sim.projectiles[0];
      if (p) {
        if (last) path += Math.hypot(p.pos.x - last.x, p.pos.y - last.y);
        else landed = p.pos.x - 3.5;
        last = { ...p.pos };
      }
      return {};
    });
    expect(path).toBeGreaterThan(2.5);
    expect(landed + path).toBeLessThanOrEqual(8.05);
  });
  it('진화: 처음 떨어진 자리에서 터지면 넓고 2300(+공통 10%), 굴러가서 터지면 그대로', () => {
    // 착지점 7.5, 적은 1.9칸 옆(몸 0.4~0.5): 진화의 넓은 반경에만 닿는다
    const e = scene('kiln', [[7.5, 9.3]], { evolved: true });
    tick(e.sim, { [e.me.id]: attack(half) });
    run(e.sim, 30);
    expect(dmg(e.sim, e.foes[0]!)).toBe(Math.round(1150 * 1.1));
    const n = scene('kiln', [[7.5, 9.3]]);
    tick(n.sim, { [n.me.id]: attack(half) });
    run(n.sim, 30);
    expect(dmg(n.sim, n.foes[0]!)).toBe(0);
    const r = scene('kiln', [[9.8, 7.5]], { evolved: true });
    tick(r.sim, { [r.me.id]: attack(half) });
    run(r.sim, 60);
    expect(dmg(r.sim, r.foes[0]!)).toBe(Math.round(1050 * 1.1));
  });
  it('흙벽: 10초 뒤 원래 타일로 돌아온다. 유닛이 서 있는 칸에는 서지 않는다', () => {
    const { sim, me } = scene('kiln', [[7.5, 8.5]], { bush: [[7, 7], [8, 7]] });
    me.superCharge = 1;
    const ev = tick(sim, { [me.id]: superIn({ x: 4 / 7, y: 0 }) });
    const [built] = ofType(ev, 'wallsBuilt');
    expect(built!.tiles).toEqual([{ x: 7, y: 6 }, { x: 7, y: 7 }]);
    expect(sim.grid.get(7, 7)).toBe(Tile.Wall);
    expect(sim.grid.get(7, 8)).toBe(Tile.Floor);
    const late = run(sim, 301);
    expect(ofType(late, 'wallsCleared')[0]!.broken).toBe(false);
    expect(ofType(late, 'wallsBroken')).toHaveLength(0);
    expect([sim.grid.get(7, 6), sim.grid.get(7, 7)]).toEqual([Tile.Floor, Tile.Bush]);
  });
  it('흙벽은 벽을 부수는 스킬에 부서진다. 세울 칸이 없으면 게이지를 쓰지 않는다', () => {
    const { sim, me, foes } = scene('kiln', [[11, 7.5]]);
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 4 / 7, y: 0 }) });
    foes[0]!.superCharge = 1;
    const ev = [...tick(sim, { [foes[0]!.id]: superIn({ x: -1, y: 0 }) }), ...run(sim, 40)]; // BOULDER 돌진
    expect(ofType(ev, 'wallsCleared').some((e) => e.broken)).toBe(true);
    expect(sim.grid.get(7, 7)).toBe(Tile.Floor);
    const b = scene('kiln', [], { walls: [[7, 6], [7, 7], [7, 8]] });
    b.me.superCharge = 1;
    tick(b.sim, { [b.me.id]: superIn({ x: 4 / 7, y: 0 }) });
    expect(b.me.superCharge).toBe(1);
  });
});

describe('BELLOWS', () => {
  it('불티 6개가 폭 3칸으로 나란히 나가고, 맞은 적은 1초 15% 느려진다', () => {
    const { sim, me, foes } = scene('bellows', [[7, 7.5]]);
    tick(sim, { [me.id]: attack(right) });
    run(sim, 5);
    const ys = sim.projectiles.map((p) => p.pos.y).sort((a, b) => a - b);
    expect(ys).toHaveLength(6);
    expect(ys[5]! - ys[0]!).toBeCloseTo(2.5);
    expect(new Set(sim.projectiles.map((p) => p.vel.y.toFixed(6))).size).toBe(1);
    run(sim, 12);
    expect(dmg(sim, foes[0]!) % 280).toBe(0);
    expect(dmg(sim, foes[0]!)).toBeGreaterThan(0);
    expect(foes[0]!.slowAmount).toBe(0.15);
  });
  it('궁극기: 벽 너머 적도 맞고 4칸 밀려난다. 진화하면 벽에 닿은 적이 2초 기절', () => {
    const { sim, me, foes } = scene('bellows', [[8, 7.5]], { walls: [[5, 7], [5, 8]] });
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn(right) });
    run(sim, 50);
    expect(dmg(sim, foes[0]!)).toBe(600);
    expect(foes[0]!.pos.x).toBeCloseTo(12, 1);
    for (const evolved of [false, true]) {
      const w = scene('bellows', [[7, 7.5]], { evolved, walls: [[9, 7], [9, 8]] });
      w.me.superCharge = 1;
      tick(w.sim, { [w.me.id]: superIn(right) });
      const ev = run(w.sim, 40);
      const stun = ofType(ev, 'stun');
      expect(stun).toHaveLength(evolved ? 1 : 0);
      if (evolved) expect(w.foes[0]!.stunnedUntilTick! - w.sim.tick).toBeGreaterThan(20);
    }
  });
});

describe('BEACON', () => {
  it('세 줄기가 벌어졌다가 조준한 거리에서 모두 맞는다', () => {
    const { sim, me, foes } = scene('beacon', [[9.5, 7.5]]);
    tick(sim, { [me.id]: attack({ x: 6 / 8.5, y: 0 }) });
    let wide = 0;
    run(sim, 30, () => {
      const ys = sim.projectiles.map((p) => p.pos.y);
      if (ys.length === 3) wide = Math.max(wide, Math.max(...ys) - Math.min(...ys));
      return {};
    });
    expect(wide).toBeGreaterThan(2);
    expect(dmg(sim, foes[0]!)).toBe(2100);
  });
  it('가까이 있는 적은 가운데 줄기만 맞는다', () => {
    const { sim, me, foes } = scene('beacon', [[7.5, 7.5]]);
    tick(sim, { [me.id]: attack(right) });
    run(sim, 40);
    expect(dmg(sim, foes[0]!)).toBe(700);
  });
  it('새: 이동 입력으로 조종하고 본체는 못 움직인다. 다시 눌러도 안 터지고, 벽에 닿으면 그 벽만 부순다', () => {
    const { sim, me, foes } = scene('beacon', [[9, 11]], { walls: [[7, 11], [7, 12]] });
    me.superCharge = 1;
    const at = { ...me.pos };
    tick(sim, { [me.id]: superIn(right) });
    run(sim, 20, { [me.id]: { move: right } });
    run(sim, 14, { [me.id]: { move: { x: 0, y: 1 } } });
    expect(me.pos).toEqual(at);
    const bird = sim.projectiles.find((p) => p.bird)!;
    expect(bird.pos.y).toBeGreaterThan(8.5);
    me.superCharge = 1;
    expect(ofType(tick(sim, { [me.id]: superIn(null) }), 'explode')).toHaveLength(0);
    expect(me.birdId).toBeDefined();
    const ev = run(sim, 40, { [me.id]: { move: { x: 0, y: 1 } } });
    expect(ofType(ev, 'explode')[0]).toMatchObject({ radius: 0.35, isSuper: true });
    expect(ofType(ev, 'wallsBroken')).toHaveLength(1);
    expect(dmg(sim, foes[0]!)).toBe(0); // 벽 너머 2칸 옆의 적은 안 맞는다
    expect(me.birdId).toBeUndefined();
    run(sim, 5, { [me.id]: { move: right } });
    expect(me.pos.x).toBeGreaterThan(at.x);
  });
  it('새: 적에 닿으면 터지고, 6초가 지나도 터지고, 본체가 기절해도 터진다. 쓰러지면 사라진다', () => {
    const hit = scene('beacon', [[8, 7.5]]);
    hit.me.superCharge = 1;
    tick(hit.sim, { [hit.me.id]: superIn(right) });
    run(hit.sim, 40);
    expect(dmg(hit.sim, hit.foes[0]!)).toBe(2500);
    for (const how of ['stun', 'die'] as const) {
      const s = scene('beacon', [[25, 2]]);
      s.me.superCharge = 1;
      tick(s.sim, { [s.me.id]: superIn(right) });
      run(s.sim, 5);
      if (how === 'stun') s.me.stunnedUntilTick = s.sim.tick + 30;
      else (s.sim as unknown as { damage: (u: Fighter, n: number, i: number, x: boolean) => void }).damage(s.me, 99999, s.foes[0]!.id, false);
      const ev = tick(s.sim);
      expect(ofType(ev, 'explode')).toHaveLength(how === 'stun' ? 1 : 0);
      expect(s.sim.projectiles).toHaveLength(0);
      expect(s.me.birdId).toBeUndefined();
    }
  });
  it('진화: 새를 조종하는 동안 본체가 받는 피해 −90%', () => {
    for (const evolved of [false, true]) {
      const s = scene('beacon', [[25, 2]], { evolved });
      s.me.superCharge = 1;
      tick(s.sim, { [s.me.id]: superIn(right) });
      const before = s.me.hp;
      (s.sim as unknown as { damage: (u: Fighter, n: number, i: number, x: boolean) => void }).damage(s.me, 1000, s.foes[0]!.id, false);
      expect(before - s.me.hp).toBe(evolved ? 100 : 1000);
    }
  });
});

describe('COG', () => {
  const up = (s: ReturnType<typeof scene>, n: number) => {
    for (let i = 0; i < n; i++) {
      s.me.superCharge = 1;
      tick(s.sim, { [s.me.id]: superIn({ x: 0, y: i % 2 ? 1 : -1 }) });
      run(s.sim, 20);
    }
  };
  it('맞으면 좌우로 2개 갈라지고, 3단계면 6개', () => {
    for (const [stage, n] of [[0, 2], [3, 6]] as const) {
      const s = scene('cog', [[7, 7.5]]);
      s.me.cogStage = stage;
      tick(s.sim, { [s.me.id]: attack(right) });
      let most = 0;
      run(s.sim, 25, () => {
        most = Math.max(most, s.sim.projectiles.filter((p) => p.fragment).length);
        return {};
      });
      expect(most).toBe(n);
      expect(dmg(s.sim, s.foes[0]!)).toBe(1100);
    }
  });
  it('궁극기마다 한 단계: 이속 2.64 → 사거리 8.5 → 최대 3단계', () => {
    const s = scene('cog', [[25, 2]]);
    up(s, 1);
    expect(s.me.cogStage).toBe(1);
    expect(effectiveMoveSpeed(s.me, getFighter('cog').moveSpeed)).toBeCloseTo(2.64);
    up(s, 3);
    expect(s.me.cogStage).toBe(3);
    tick(s.sim, { [s.me.id]: attack(right) });
    run(s.sim, 5);
    const p = s.sim.projectiles[0]!;
    expect(p.remaining + Math.hypot(p.pos.x - s.me.pos.x, p.pos.y - s.me.pos.y)).toBeCloseTo(8.5, 3);
  });
  it('착지하며 반경 2에 피해와 밀어냄, 죽으면 0단계(진화는 1단계 유지)', () => {
    for (const evolved of [false, true]) {
      const s = scene('cog', [[6.5, 7.5]], { evolved });
      s.me.superCharge = 1;
      tick(s.sim, { [s.me.id]: superIn(right) });
      run(s.sim, 40);
      expect(dmg(s.sim, s.foes[0]!)).toBe(evolved ? 1100 : 1000);
      expect(s.foes[0]!.pos.x).toBeGreaterThan(7.5);
      s.me.cogStage = 3;
      (s.sim as unknown as { damage: (u: Fighter, n: number, i: number, x: boolean) => void }).damage(s.me, 99999, s.foes[0]!.id, false);
      expect(s.me.cogStage).toBe(evolved ? 1 : 0);
      // 한 번도 안 올렸으면 진화해도 0단계
      const z = scene('cog', [[25, 2]], { evolved });
      expect(z.me.cogStage ?? 0).toBe(0);
      (z.sim as unknown as { damage: (u: Fighter, n: number, i: number, x: boolean) => void }).damage(z.me, 99999, z.foes[0]!.id, false);
      expect(z.me.cogStage).toBe(0);
    }
  });
});

describe('봇', () => {
  it('다섯 명 모두 봇으로 60초를 문제없이 싸운다(평타·궁극기를 쓴다)', () => {
    for (const id of ['tremor', 'kiln', 'bellows', 'beacon', 'cog'] as const) {
      // 한 판은 운에 좌우되므로(던지기 명중) 자리를 바꿔 세 판을 합쳐 본다
      let attacks = 0;
      let hits = 0;
      let shots = 0;
      for (const at of [[14, 7.5], [11, 5], [17, 9]] as Array<[number, number]>) {
        const s = scene(id, [at]);
        const ev = run(s.sim, 1800, () => {
          if (s.sim.tick % 300 === 0) s.me.superCharge = 1;
          const out = Object.fromEntries(fighters(s.sim).map((f) => [f.id, botInput(s.sim, f.id)]));
          if (out[s.me.id]!.super) shots++;
          for (const f of fighters(s.sim)) expect(Number.isFinite(f.pos.x + f.pos.y), id).toBe(true);
          return out;
        });
        attacks += ofType(ev, 'attack').filter((e) => e.unitId === s.me.id && !e.isSuper).length;
        hits += ofType(ev, 'hit').filter((e) => e.sourceId === s.me.id).length;
      }
      expect(attacks, id).toBeGreaterThan(15);
      expect(hits, id).toBeGreaterThan(9);
      expect(shots, id).toBeGreaterThan(2);
    }
  });
});
