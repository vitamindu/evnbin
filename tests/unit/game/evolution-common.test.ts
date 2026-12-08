import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT, EVOLUTION_HP_MULT } from '../../../src/data/evolution';
import { FIGHTERS, getFighter } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { Sim, isTankByHp } from '../../../src/game/sim';
import type { Fighter, SimEvent } from '../../../src/game/types';
import { TANK_SUPER_HP } from '../../../src/game/rules';
import { attack, dummies, fighters, makeSim, ofType, run, superIn, testMap, tick } from './helpers';

const map = testMap(20, 11, [
  [3, 5, 'A'],
  [6, 5, 'Z'],
]);

/** team 0 공격자 + team 1 표적(둘 다 파이터) */
const duel = (a: { evolved?: boolean; power?: number; id?: 'rivet' | 'karia' | 'totem' | 'shard' | 'boulder' }, b: 'boulder' | 'rivet' = 'boulder') =>
  makeSim(map, [{ id: a.id ?? 'rivet', ...a }, { id: b, team: 1 }], { dummies: false });

const hitsOn = (events: SimEvent[], id: number) => ofType(events, 'hit').filter((h) => h.targetId === id);

describe('진화 공통: 체력 +10%', () => {
  it.each([1, 6, 11])('레벨 %i: 최대·현재 체력 = round(레벨 체력 × 1.1)', (lv) => {
    const def = getFighter('rivet');
    const base = Math.round(def.hp * powerMult(lv));
    const sim = makeSim(map, [{ id: 'rivet', power: lv, evolved: true }], { dummies: false });
    const f = fighters(sim)[0]!;
    expect(f.evolved).toBe(true);
    expect(f.maxHp).toBe(Math.round(base * EVOLUTION_HP_MULT));
    expect(f.hp).toBe(f.maxHp);
  });

  it('진화 안 한 파이터는 그대로이고 evolved 필드도 없다', () => {
    const sim = makeSim(map, [{ id: 'rivet', power: 11 }], { dummies: false });
    const f = fighters(sim)[0]!;
    expect(f.maxHp).toBe(getFighter('rivet').hp * 2);
    expect('evolved' in f).toBe(false);
  });

  it('evolved 플래그는 스냅샷 복사(...u)로 그대로 전달된다', () => {
    const sim = makeSim(map, [{ id: 'rivet', evolved: true }, { id: 'boulder', team: 1 }], { dummies: false });
    const copy = sim.units.map((u) => ({ ...u }));
    expect((copy[0] as Fighter).evolved).toBe(true);
    expect((copy[1] as Fighter).evolved).toBeUndefined();
  });
});

describe('진화 공통: 피해 +10%', () => {
  const per = getFighter('rivet').attack.damage;

  it.each([1, 11])('평타: 레벨 %i 배율 뒤에 ×1.1', (lv) => {
    const { sim, a, b } = (() => {
      const s = duel({ evolved: true, power: lv });
      const [x, y] = fighters(s);
      return { sim: s, a: x!, b: y! };
    })();
    const ev = [...tick(sim, { [a.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 30)];
    const hits = hitsOn(ev, b.id);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBe(Math.round(Math.round(per * powerMult(lv)) * EVOLUTION_DAMAGE_MULT));
  });

  it('진화 안 한 쪽의 피해는 그대로(상대가 진화했어도 맞는 쪽 보정은 없다)', () => {
    const sim = makeSim(map, [{ id: 'rivet' }, { id: 'boulder', team: 1, evolved: true }], { dummies: false });
    const [a, b] = fighters(sim);
    const ev = [...tick(sim, { [a!.id]: attack({ x: 1, y: 0 }) }), ...run(sim, 30)];
    const hits = hitsOn(ev, b!.id);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBe(per);
  });

  it('궁극기도 ×1.1', () => {
    const base = (evolved: boolean) => {
      const sim = duel({ evolved });
      const [a, b] = fighters(sim);
      a!.superCharge = 1;
      const ev = [...tick(sim, { [a!.id]: superIn({ x: 1, y: 0 }) }), ...run(sim, 40)];
      return hitsOn(ev, b!.id).filter((h) => h.isSuper).map((h) => h.damage);
    };
    const plain = base(false);
    const evo = base(true);
    expect(plain.length).toBeGreaterThan(0);
    expect(evo).toEqual(plain.map((d) => Math.round(d * EVOLUTION_DAMAGE_MULT)));
  });

  it('소환물(TOTEM 골렘) 피해는 소유자가 진화했으면 TOTEM 능력 ×1.2 뒤 공통 ×1.1이다', () => {
    const golemHits = (evolved: boolean) => {
      const sim = new Sim({
        map: testMap(24, 11, [[3, 5, 'A'], [10, 5, 'd']]),
        seed: 1,
        dummies: true,
        fighters: [{ fighterId: 'totem', team: 0, controller: 'player', spawnIndex: 0, ...(evolved ? { evolved: true } : {}) }],
      });
      const p = fighters(sim)[0]!;
      p.superCharge = 1;
      tick(sim, { [p.id]: superIn({ x: 1, y: 0 }) });
      const target = dummies(sim).find((d) => d.behavior !== 'golem')!;
      const out: number[] = [];
      for (let i = 0; i < 150; i++) for (const h of ofType(tick(sim), 'hit')) if (h.targetId === target.id) out.push(h.damage);
      return out;
    };
    const plain = golemHits(false);
    const evo = golemHits(true);
    expect(plain.length).toBeGreaterThan(0);
    expect(evo[0]).toBe(Math.round(Math.round(plain[0]! * EVOLUTION_ABILITY.totem.damageMult) * EVOLUTION_DAMAGE_MULT));
  });

  it('대상 최대 체력 비례분도 ×1.1: KARIA R = (고정 1000 + 대상 최대 체력 25%) ×1.1, 비례분은 진화한 대상의 진화 후 최대 체력 기준', () => {
    const karia = getFighter('karia').super;
    const run1 = (evolved: boolean, targetEvolved = false) => {
      // 충격파는 벽을 만나면 윤곽을 폭발시킨다: 앞쪽 벽(8, 4~6) 앞에 적을 둔다
      const wallMap = testMap(20, 11, [[3, 5, 'A'], [8, 4, '#'], [8, 5, '#'], [8, 6, '#']]);
      const sim = makeSim(wallMap, [{ id: 'karia', ...(evolved ? { evolved } : {}) }, { id: 'boulder', team: 1, ...(targetEvolved ? { evolved: true } : {}) }], { dummies: false });
      const [me, foe] = fighters(sim);
      foe!.pos = { x: 6.0, y: me!.pos.y };
      me!.superCharge = 1;
      const ev: SimEvent[] = [...tick(sim, { [me!.id]: superIn({ x: 1, y: 0 }) })];
      for (let i = 0; i < 100 && sim.shockwaves.length; i++) ev.push(...tick(sim));
      return { hits: hitsOn(ev, foe!.id), foe: foe! };
    };
    const a = run1(false);
    const b = run1(true);
    expect(a.hits).toHaveLength(1);
    expect(b.hits).toHaveLength(1);
    const prop = Math.round(a.foe.maxHp * karia.shockwave!.maxHpDamage);
    expect(a.hits[0]!.damage).toBe(karia.damage + prop);
    expect(b.hits[0]!.damage).toBe(Math.round((karia.damage + prop) * EVOLUTION_DAMAGE_MULT));
    // 대상이 진화했으면 비례분은 진화 후 최대 체력(×1.1) 기준
    const c = run1(true, true);
    expect(c.foe.maxHp).toBe(Math.round(a.foe.maxHp * EVOLUTION_HP_MULT));
    const propEvo = Math.round(c.foe.maxHp * karia.shockwave!.maxHpDamage);
    expect(c.hits[0]!.damage).toBe(Math.round((karia.damage + propEvo) * EVOLUTION_DAMAGE_MULT));
  });
});

describe('진화 공통: 탱커 판정은 진화와 무관', () => {
  it('isTankByHp는 데이터 기준 그대로', () => {
    for (const f of FIGHTERS) expect(isTankByHp(f.id)).toBe(f.hp * powerMult(11) >= TANK_SUPER_HP);
    expect(isTankByHp('boulder')).toBe(true);
  });

  /** 한 대 맞은 뒤의 궁극기 게이지(맞은 쪽이 탱커 규칙을 받으면 오른다) */
  const chargeAfterHit = (victim: 'boulder' | 'shard' | 'rivet', evolved: boolean, power = 11) => {
    const sim = makeSim(map, [{ id: 'rivet' }, { id: victim, team: 1, power, ...(evolved ? { evolved } : {}) }], { dummies: false });
    const [a, b] = fighters(sim);
    // 공격자 충전이 아닌 피해자 충전만 본다
    run(sim, 1);
    tick(sim, { [a!.id]: attack({ x: 1, y: 0 }) });
    run(sim, 30);
    expect(b!.hp).toBeLessThan(b!.maxHp);
    return b!.superCharge;
  };

  it('BOULDER는 진화해도 탱커 규칙이 똑같이 적용된다(맞으면 충전: 진화 전과 같은 양)', () => {
    const plain = chargeAfterHit('boulder', false);
    const evo = chargeAfterHit('boulder', true);
    expect(plain).toBeGreaterThan(0);
    expect(evo).toBeCloseTo(plain, 9);
  });

  it('비탱커(SHARD)는 진화로 체력이 10000을 넘어도 맞아서 충전되지 않는다', () => {
    const shard = getFighter('shard');
    expect(isTankByHp('shard')).toBe(false);
    // 11레벨 + 진화 체력이 TANK_SUPER_HP 이상이 되는 파이터를 골라 확인한다(없으면 SHARD 체력을 강제로 키운다)
    const sim = makeSim(map, [{ id: 'rivet' }, { id: 'shard', team: 1, power: 11, evolved: true }], { dummies: false });
    const [a, b] = fighters(sim);
    b!.maxHp = b!.hp = Math.max(TANK_SUPER_HP + 1, b!.maxHp);
    expect(b!.maxHp).toBeGreaterThan(TANK_SUPER_HP);
    tick(sim, { [a!.id]: attack({ x: 1, y: 0 }) });
    run(sim, 30);
    expect(b!.hp).toBeLessThan(b!.maxHp);
    expect(b!.superCharge).toBe(0);
    expect(shard.hp * powerMult(11)).toBeLessThan(TANK_SUPER_HP);
  });
});

describe('진화 공통: 결정성', () => {
  it('같은 시드·같은 입력이면 진화 경기도 같은 결과', () => {
    const play = () => {
      const sim = makeSim(map, [{ id: 'rivet', evolved: true, power: 5 }, { id: 'boulder', team: 1, evolved: true }], { dummies: false, seed: 7 });
      const [a] = fighters(sim);
      const out: number[] = [];
      for (let i = 0; i < 90; i++) {
        const ev = tick(sim, { [a!.id]: attack({ x: 1, y: 0 }) });
        for (const h of ofType(ev, 'hit')) out.push(h.damage);
      }
      return { out, hp: fighters(sim).map((f) => f.hp) };
    };
    expect(play()).toEqual(play());
  });
});
