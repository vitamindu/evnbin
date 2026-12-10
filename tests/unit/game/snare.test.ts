import { describe, expect, it } from 'vitest';
import { EVOLUTION_ABILITY, EVOLUTION_DAMAGE_MULT, EVOLUTION_HP_MULT, EVOLUTION_TEXT } from '../../../src/data/evolution';
import { FIGHTERS, getFighter, hasMobilitySkill, type FighterId } from '../../../src/data/fighters';
import { powerMult } from '../../../src/data/power';
import { KEEP_RANGE_FAN, botInput } from '../../../src/game/bot';
import { TICK_RATE, TICK_DT, type EntityId, type Fighter, type FighterInput, type SimEvent, type Trap, type Vec2 } from '../../../src/game/types';
import { secToTicks } from '../../../src/game/rules';
import { Sim, isTankByHp } from '../../../src/game/sim';
import { attack, fighters, makeSim, ofType, run, runUntil, superIn, testMap, tick } from './helpers';

const SNARE = getFighter('snare');
const A = SNARE.attack;
const S = SNARE.super;
const T = S.trap!;
const R = T.spacing / Math.sqrt(3); // 정삼각형 외접원 반지름

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const ang = (v: Vec2) => Math.atan2(v.y, v.x);
const DEG = Math.PI / 180;

interface SceneOpts {
  /** 적(team 1, 기본 RIVET) 위치들. 가만히 서 있다 */
  foes?: Array<[number, number]>;
  foe?: FighterId;
  power?: number;
  evolved?: boolean;
  marks?: Array<[number, number, string]>;
  dummies?: boolean;
  /** SNARE 위치(기본 3.5, 7.5) */
  at?: [number, number];
}

/** 30×15 열린 맵. SNARE(team 0)는 (3.5, 7.5) 부근, 적들은 지정한 좌표에 선다 */
function scene(o: SceneOpts = {}) {
  const sim = makeSim(
    testMap(30, 15, [[3, 7, 'A'], ...(o.marks ?? [])]),
    [{ id: 'snare', ...(o.power ? { power: o.power } : {}), ...(o.evolved ? { evolved: true } : {}) }, ...(o.foes ?? []).map((_, i) => ({ id: o.foe ?? ('rivet' as FighterId), team: 1 as const, spawnIndex: i }))],
    { dummies: o.dummies ?? false },
  );
  const [me, ...foes] = fighters(sim) as [Fighter, ...Fighter[]];
  if (o.at) me.pos = { x: o.at[0], y: o.at[1] };
  (o.foes ?? []).forEach(([x, y], i) => (foes[i]!.pos = { x, y }));
  return { sim, me, foes };
}

/** 게이지를 채우고 궁극기 입력 한 틱 */
function cast(sim: Sim, me: Fighter, aim: Vec2 | null = { x: 0.5, y: 0 }): SimEvent[] {
  me.superCharge = 1;
  return tick(sim, { [me.id]: superIn(aim) });
}

const traps = (sim: Sim): Trap[] => [...sim.traps];

describe('SNARE 스탯·분류', () => {
  it('딜러·사냥꾼형, 11레벨 체력 5200, 이동 2.4, 탱커도 이동기도 아니다', () => {
    expect(SNARE.group).toBe('dealer');
    expect(SNARE.role).toBe('hunter');
    expect(SNARE.hp).toBe(2600);
    expect(SNARE.hp * powerMult(11)).toBe(5200);
    expect(SNARE.moveSpeed).toBe(2.4);
    expect(isTankByHp('snare')).toBe(false);
    expect(hasMobilitySkill(SNARE)).toBe(false);
    expect(SNARE.palette).toMatchObject({ primary: '#3f7d3a', secondary: '#7a4a2a', accent: '#ff7a3c' });
    expect(SNARE.tagline).toBe('정글의 길을 아는 사냥꾼. 밟는 순간 이미 늦었다.');
  });

  it('기본 공격: burst + burstFan 3발, 18도(발 사이 9도), 0.12초 간격, 관통 없음, 화살 625(11레벨 1250), 굵기 0.27, 사거리 6.5, 탄속 9, 3칸/1.8초, 충전 0.08', () => {
    expect(A.kind).toBe('burst');
    expect(A.burstFan).toBe(true);
    expect(A.count).toBe(3);
    expect(A.spreadDeg).toBe(18);
    expect(A.projectileRadius).toBe(0.27);
    expect(A.burstInterval).toBe(0.12);
    expect(A.pierce).toBeFalsy();
    expect(A.damage).toBe(625);
    expect(A.damage * powerMult(11)).toBe(1250);
    expect(A.range).toBe(6.5);
    expect(A.projectileSpeed).toBe(9);
    expect(A.ammo).toBe(3);
    expect(A.reload).toBe(1.8);
    expect(A.superChargePerHit).toBe(0.08);
  });

  it('궁극기: trap, 덫 3개·한 변 1.6·판정 반지름 1.2·가동 0.5초·깜빡임 3번 0.1667초(총 0.5초)·폭발 1.0·피해 800(11레벨 1600)·넉백 1.25·조준 6.0', () => {
    expect(S.kind).toBe('trap');
    expect(T).toMatchObject({ count: 3, spacing: 1.6, radius: 1.2, armSec: 0.5, blinkCount: 3, blinkSec: 0.1667, blastRadius: 1.0, damage: 800, knockback: 1.25, maxAimRange: 6, revealSec: 1, fadeSec: 0.5 });
    expect(T.damage * powerMult(11)).toBe(1600);
  });

  it('burstFan은 SNARE만, trap 설정도 SNARE만 가진다(기존 18명의 데이터는 그대로)', () => {
    expect(FIGHTERS.filter((f) => f.attack.burstFan).map((f) => f.id)).toEqual(['snare']);
    expect(FIGHTERS.filter((f) => f.super.trap).map((f) => f.id)).toEqual(['snare']);
  });
});

describe('SNARE 기본 공격: 부채꼴 순차 3발', () => {
  it('왼쪽(-9도) → 가운데 → 오른쪽(+9도) 순서로 나간다(화면 반시계가 왼쪽)', () => {
    const { sim, me } = scene();
    const dirs: number[] = [];
    const seen = new Set<EntityId>();
    const record = () => {
      for (const p of sim.projectiles) if (!seen.has(p.id)) (seen.add(p.id), dirs.push(ang(p.vel)));
    };
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    record();
    for (let i = 0; i < 12; i++) {
      tick(sim);
      record();
    }
    expect(dirs).toHaveLength(3);
    expect(dirs[0]!).toBeCloseTo(-9 * DEG, 9);
    expect(dirs[1]!).toBeCloseTo(0, 9);
    expect(dirs[2]!).toBeCloseTo(9 * DEG, 9);
  });

  it('발 사이 0.12초(3.6틱 → 0, 4, 8틱째)로 차례로 나가고, 탄창은 한 번에 1칸만 쓴다', () => {
    const { sim, me } = scene();
    const spawnTicks: number[] = [];
    const seen = new Set<EntityId>();
    const startTick = sim.tick + 1;
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    for (let i = 0; i < 14; i++) {
      for (const p of sim.projectiles) if (!seen.has(p.id)) (seen.add(p.id), spawnTicks.push(sim.tick - startTick));
      tick(sim);
    }
    expect(spawnTicks).toEqual([0, 4, 8]);
    // 0.12초 간격에 가장 가까운 틱(3.6틱 → 4틱, 7.2틱 → 8틱)
    expect(spawnTicks[1]! * TICK_DT).toBeCloseTo(A.burstInterval, 1);
    expect(me.ammo).toBeCloseTo(A.ammo - 1 + (14 * TICK_DT) / A.reload, 6);
  });

  it('방향은 발사 시작 순간에 고정된다: 연사 중에 조준·이동 입력을 바꿔도 이미 정해진 세 방향은 그대로', () => {
    const { sim, me } = scene();
    const dirs: number[] = [];
    const seen = new Set<EntityId>();
    const inputs = (i: number): FighterInput => (i === 0 ? attack({ x: 1, y: 0 }) : { move: { x: 0, y: 1 }, attack: { aim: { x: 0, y: -1 } } });
    for (let i = 0; i < 9; i++) {
      // 0~8틱째: 연사가 끝나는 틱(8) 전까지만. 그 뒤의 공격 입력은 새 연사가 된다
      tick(sim, { [me.id]: inputs(i) });
      for (const p of sim.projectiles) if (!seen.has(p.id)) (seen.add(p.id), dirs.push(ang(p.vel)));
    }
    expect(dirs).toHaveLength(3);
    expect(dirs[0]!).toBeCloseTo(-9 * DEG, 9);
    expect(dirs[1]!).toBeCloseTo(0, 9);
    expect(dirs[2]!).toBeCloseTo(9 * DEG, 9);
  });

  it('연사가 끝나기 전에는 새 공격이 안 나간다(탄창도 안 쓴다)', () => {
    const { sim, me } = scene();
    tick(sim, { [me.id]: attack({ x: 1, y: 0 }) });
    const ammo = me.ammo;
    tick(sim, { [me.id]: attack({ x: 0, y: 1 }) });
    expect(me.ammo).toBeGreaterThanOrEqual(ammo);
  });

  it('화살은 처음 맞은 적에서 멈춘다(관통 없음): 뒤에 있는 적은 안 맞는다', () => {
    const { sim, me, foes } = scene({ foes: [[9, 7.5], [9.8, 7.5]] });
    run(sim, 1, { [me.id]: attack({ x: 1, y: 0 }) });
    run(sim, 40);
    const [front, back] = foes as [Fighter, Fighter];
    expect(front.maxHp - front.hp).toBe(A.damage); // 가운데 화살 1발만 맞는다
    expect(back.hp).toBe(back.maxHp);
  });

  it('화살은 벽에서도 멈춘다', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5]], marks: [[6, 7, 'X']] });
    run(sim, 1, { [me.id]: attack({ x: 1, y: 0 }) });
    const evs = run(sim, 40);
    expect(foes[0]!.hp).toBe(foes[0]!.maxHp);
    expect(ofType(evs, 'projectileEnd').some((e) => e.reason === 'wall')).toBe(true);
  });

  it('가까우면 3발이 모두 맞는다(피해 3×625, 충전 3×0.08). 멀리서는 가운데 1발만', () => {
    const near = scene({ foes: [[4.6, 7.5]] });
    run(near.sim, 1, { [near.me.id]: attack({ x: 1, y: 0 }) });
    const nearHits = ofType(run(near.sim, 20), 'hit');
    expect(nearHits).toHaveLength(3);
    expect(near.foes[0]!.maxHp - near.foes[0]!.hp).toBe(3 * A.damage);
    expect(near.me.superCharge).toBeCloseTo(3 * A.superChargePerHit, 9);

    const far = scene({ foes: [[8.5, 7.5]] });
    run(far.sim, 1, { [far.me.id]: attack({ x: 1, y: 0 }) });
    expect(ofType(run(far.sim, 30), 'hit')).toHaveLength(1);
  });

  it('11레벨: 화살 1발 1250', () => {
    const { sim, me, foes } = scene({ foes: [[8.5, 7.5]], power: 11 });
    run(sim, 1, { [me.id]: attack({ x: 1, y: 0 }) });
    const hits = ofType(run(sim, 30), 'hit');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBe(1250);
    expect(foes[0]!.maxHp - foes[0]!.hp).toBe(1250);
  });
});

describe('SNARE 궁극기: 덫 설치', () => {
  it('조준 지점을 중심으로 정삼각형(한 변 1.6) 3개: 꼭짓점 하나는 시전자에서 먼 쪽', () => {
    const { sim, me } = scene();
    const evs = cast(sim, me, { x: 0.5, y: 0 }); // 3칸 앞 → 중심 (6.5, 7.5)
    const ts = traps(sim);
    expect(ts).toHaveLength(3);
    const c = { x: 6.5, y: 7.5 };
    for (const t of ts) {
      expect(dist(t.pos, c)).toBeCloseTo(R, 9);
      expect(t).toMatchObject({ type: 'trap', ownerId: me.id, team: 0, radius: 1.2, state: 'armed' });
    }
    expect(dist(ts[0]!.pos, ts[1]!.pos)).toBeCloseTo(1.6, 9);
    expect(dist(ts[1]!.pos, ts[2]!.pos)).toBeCloseTo(1.6, 9);
    expect(dist(ts[0]!.pos, ts[2]!.pos)).toBeCloseTo(1.6, 9);
    expect(ts[0]!.pos.x).toBeCloseTo(c.x + R, 9); // 시전자에서 먼 꼭짓점(조준 방향)
    expect(ts[0]!.pos.y).toBeCloseTo(c.y, 9);
    expect(ts[1]!.pos.x).toBeLessThan(ts[0]!.pos.x);
    expect(ts[2]!.pos.x).toBeLessThan(ts[0]!.pos.x);
    expect(ts[1]!.pos.y).not.toBeCloseTo(ts[2]!.pos.y, 3); // 위 1개 아래 2개 꼴
    const placed = ofType(evs, 'trapPlaced');
    expect(placed).toHaveLength(1);
    expect(placed[0]!.unitId).toBe(me.id);
    expect(placed[0]!.trapIds).toEqual(ts.map((t) => t.id));
    expect(placed[0]!.pos.x).toBeCloseTo(c.x, 9);
    expect(placed[0]!.pos.y).toBeCloseTo(c.y, 9);
    expect(me.superCharge).toBe(0);
  });

  it('가시성 틱 필드: placedTick, revealUntilTick = +30(1초), fadeUntilTick = +45(페이드 0.5초)', () => {
    const { sim, me } = scene();
    const t0 = sim.tick + 1;
    cast(sim, me);
    for (const t of traps(sim)) {
      expect(t.placedTick).toBe(t0);
      expect(t.revealUntilTick).toBe(t0 + 30);
      expect(t.fadeUntilTick).toBe(t.revealUntilTick + 15);
    }
  });

  it('가동은 설치 0.5초 뒤(armTick). 조준은 최대 6.0칸', () => {
    const { sim, me } = scene();
    const t0 = sim.tick + 1;
    cast(sim, me, { x: 5, y: 0 }); // 길이 > 1이면 최대 거리
    const ts = traps(sim);
    expect(ts[0]!.armTick).toBe(t0 + secToTicks(T.armSec));
    expect(ts[0]!.armTick - t0).toBe(15);
    expect(ts[0]!.pos.x - me.pos.x).toBeCloseTo(T.maxAimRange + R, 9);
  });

  it('벽·맵 밖에 걸리는 꼭짓점은 건너뛰고 나머지만 놓는다', () => {
    const { sim, me } = scene({ marks: [[7, 7, 'X']] }); // 먼 꼭짓점(7.42, 7.5)이 벽 타일 위
    cast(sim, me, { x: 0.5, y: 0 });
    const ts = traps(sim);
    expect(ts).toHaveLength(2);
    for (const t of ts) expect(sim.grid.blocksMovement(Math.floor(t.pos.x), Math.floor(t.pos.y))).toBe(false);
    // 맵 밖: 왼쪽 가장자리 쪽으로 쏘면 밖으로 나가는 점은 안 놓인다
    const e = scene({ at: [1.6, 7.5] });
    cast(e.sim, e.me, { x: -1, y: 0 });
    for (const t of traps(e.sim)) expect(t.pos.x).toBeGreaterThanOrEqual(1);
  });

  it('놓을 자리가 하나도 없으면 궁극기가 취소된다(게이지·탄창 유지, attack·trapPlaced 사건 없음)', () => {
    // 조준 지점(9.5, 7.5) 둘레 3x3 타일이 전부 벽: 세 꼭짓점이 모두 벽 안
    const block: Array<[number, number, string]> = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) block.push([9 + dx, 7 + dy, 'X']);
    const { sim, me } = scene({ marks: block });
    const evs = cast(sim, me, { x: 1, y: 0 });
    expect(sim.traps).toHaveLength(0);
    expect(me.superCharge).toBe(1);
    expect(ofType(evs, 'trapPlaced')).toHaveLength(0);
    expect(ofType(evs, 'attack')).toHaveLength(0);
  });

  it('벽 너머 조준 지점에도 설치된다(시야 판정 없음): 사이에 벽이 막아도 사거리 안이면 3개', () => {
    const { sim, me } = scene({ marks: [[5, 6, 'X'], [5, 7, 'X'], [5, 8, 'X']] });
    cast(sim, me, { x: 0.5, y: 0 }); // 중심 (6.5, 7.5), 시전자(3.5)와의 사이 x=5 열이 벽
    const ts = traps(sim);
    expect(ts).toHaveLength(3);
    for (const t of ts) expect(dist(t.pos, { x: 6.5, y: 7.5 })).toBeCloseTo(R, 9);
  });

  it('조준 지점이 벽 타일 안이어도 열린 꼭짓점만 놓는다(중심은 보정하지 않음)', () => {
    const { sim, me } = scene({ marks: [[6, 7, 'X']] }); // 중심 (6.5, 7.5)가 벽 타일, 꼭짓점 3개는 모두 열린 타일
    const evs = cast(sim, me, { x: 0.5, y: 0 });
    expect(traps(sim)).toHaveLength(3);
    expect(ofType(evs, 'trapPlaced')[0]!.pos.x).toBeCloseTo(6.5, 9);
  });

  it('벽 너머 최대 거리(6.0)까지: 두꺼운 벽 뒤 열린 곳에도 놓인다. 사거리는 그대로 6.0', () => {
    const wall: Array<[number, number, string]> = [];
    for (let y = 0; y < 15; y++) for (const x of [6, 7]) wall.push([x, y, 'X']);
    const { sim, me } = scene({ marks: wall });
    cast(sim, me, { x: 9, y: 0 });
    const ts = traps(sim);
    expect(ts).toHaveLength(3);
    expect(ts[0]!.pos.x - me.pos.x).toBeCloseTo(T.maxAimRange + R, 9);
  });

  it('새로 설치하면 남은 이전 덫이 모두 사라진다(새 덫이 1개뿐이어도)', () => {
    const { sim, me } = scene({ marks: [[13, 7, 'X'], [12, 8, 'X']] });
    cast(sim, me, { x: 0.5, y: 0 });
    const old = traps(sim).map((t) => t.id);
    expect(old).toHaveLength(3);
    run(sim, 3);
    cast(sim, me, { x: 0.5, y: 0 });
    expect(traps(sim).map((t) => t.id).filter((id) => old.includes(id))).toEqual([]);
    expect(sim.traps).toHaveLength(3);
    // 중심 (12.5, 7.5)에서 먼 꼭짓점(13.4)·아래 꼭짓점(12.0, 8.3)이 벽 → 1개만
    me.pos = { x: 9.5, y: 7.5 };
    cast(sim, me, { x: 0.5, y: 0 });
    expect(sim.traps).toHaveLength(1);
  });

  it('맵에는 SNARE당 최대 3개: 설치를 거듭해도 늘지 않는다', () => {
    const { sim, me } = scene();
    for (let i = 0; i < 4; i++) {
      cast(sim, me, { x: 0.3 + 0.1 * i, y: 0 });
      run(sim, 5);
      expect(sim.traps.length).toBeLessThanOrEqual(3);
    }
  });
});

describe('SNARE 덫 발동·폭발', () => {
  /** 덫 하나 위에 적을 세운다. 반환: 활성화 틱을 기다리는 장면 */
  function trapScene(foes: Array<[number, number]> = [], o: SceneOpts = {}) {
    const s = scene({ ...o, foes: [[20, 3], ...foes] });
    cast(s.sim, s.me, { x: 0.5, y: 0 });
    return { ...s, trap0: traps(s.sim)[0]!, others: traps(s.sim).slice(1), mover: s.foes[0]!, rest: s.foes.slice(1) };
  }

  it('가동 전(0.5초)에 밟아도 무반응, 가동되는 틱에 서 있으면 발동한다', () => {
    const s = trapScene();
    s.mover.pos = { ...s.trap0.pos };
    const evs = run(s.sim, s.trap0.armTick - s.sim.tick - 1);
    expect(ofType(evs, 'trapBlink')).toHaveLength(0);
    expect(s.trap0.state).toBe('armed');
    const evs2 = tick(s.sim);
    expect(s.sim.tick).toBe(s.trap0.armTick);
    expect(s.trap0.state).toBe('blinking');
    expect(ofType(evs2, 'trapBlink')).toEqual([{ type: 'trapBlink', trapId: s.trap0.id, pos: s.trap0.pos, step: 1 }]);
  });

  it('밟으면 깜빡임 3번(0.1667초 간격: 0·5·10틱) → 0.5초(15틱) 뒤 폭발. 폭발한 덫은 삭제된다', () => {
    const s = trapScene();
    runUntil(s.sim, () => s.sim.tick >= s.trap0.armTick - 1);
    s.mover.pos = { ...s.trap0.pos };
    const log: Array<[number, string, number?]> = [];
    let t0 = -1;
    for (let i = 0; i < 40; i++) {
      const evs = tick(s.sim);
      if (t0 < 0 && s.trap0.state === 'blinking') t0 = s.sim.tick;
      for (const e of evs) {
        if (e.type === 'trapBlink') log.push([s.sim.tick - t0, 'blink', e.step]);
        if (e.type === 'trapBlast') log.push([s.sim.tick - t0, 'blast']);
      }
    }
    expect(log).toEqual([
      [0, 'blink', 1],
      [5, 'blink', 2],
      [10, 'blink', 3],
      [15, 'blast'],
    ]);
    expect(15 * TICK_DT).toBeCloseTo(T.blinkCount * T.blinkSec, 3);
    expect(s.sim.traps.map((t) => t.id)).not.toContain(s.trap0.id);
    expect(s.sim.traps).toHaveLength(2);
  });

  it('폭발: 범위(1.0 + 몸 반지름) 안의 모든 적이 피해 800을 받는다(밟은 사람만이 아님). 밖은 안 맞는다', () => {
    const s = trapScene([[0, 0], [0, 0], [0, 0]]);
    const [stepper, near, edge, far] = s.foes as [Fighter, Fighter, Fighter, Fighter];
    const c = s.trap0.pos;
    stepper.pos = { ...c };
    near.pos = { x: c.x + 1.0, y: c.y };
    edge.pos = { x: c.x, y: c.y - (T.blastRadius + edge.radius - 0.05) };
    far.pos = { x: c.x, y: c.y + (T.blastRadius + far.radius + 0.1) };
    const evs = run(s.sim, s.trap0.armTick - s.sim.tick + 25);
    const hits = ofType(evs, 'hit');
    expect(hits.map((h) => h.targetId).sort()).toEqual([stepper.id, near.id, edge.id].sort());
    for (const h of hits) expect(h).toMatchObject({ sourceId: s.me.id, damage: T.damage, isSuper: true });
    expect(far.hp).toBe(far.maxHp);
    const blast = ofType(evs, 'trapBlast');
    expect(blast).toHaveLength(1);
    expect(blast[0]!.radius).toBe(1.0);
  });

  it('넉백 1.25: 폭발 중심에서 바깥으로 정확히 1.25칸', () => {
    const s = trapScene([[0, 0]]);
    const foe2 = s.foes[1]!;
    const c = s.trap0.pos;
    s.mover.pos = { ...c };
    foe2.pos = { x: c.x + 0.9, y: c.y - 0.3 };
    const before = { ...foe2.pos };
    run(s.sim, s.trap0.armTick - s.sim.tick + 18 + 20);
    const moved = dist(before, foe2.pos);
    expect(moved).toBeCloseTo(T.knockback, 6);
    const dir = ang({ x: before.x - c.x, y: before.y - c.y });
    expect(ang({ x: foe2.pos.x - before.x, y: foe2.pos.y - before.y })).toBeCloseTo(dir, 6);
    expect(foe2.action).toBeNull();
  });

  it('아군은 밟아도 무시, 폭발에도 피해 없음(소유자 포함). 적이 밟은 폭발만 일어난다', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'snare' }, { id: 'rivet', team: 0, spawnIndex: 1 }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, mate, foe] = fighters(sim) as [Fighter, Fighter, Fighter];
    foe.pos = { x: 25, y: 3 };
    cast(sim, me, { x: 0.5, y: 0 });
    const t0 = traps(sim)[0]!;
    mate.pos = { ...t0.pos };
    me.pos = { x: t0.pos.x + 0.5, y: t0.pos.y };
    const evs = run(sim, 40);
    expect(t0.state).toBe('armed'); // 아군이 밟아도 무반응
    expect(ofType(evs, 'trapBlink')).toHaveLength(0);
    // 적이 같은 덫을 밟으면 터지고, 같은 자리의 아군·소유자는 피해가 없다
    foe.pos = { ...t0.pos };
    const evs2 = run(sim, 25);
    expect(ofType(evs2, 'trapBlast')).toHaveLength(1);
    expect(ofType(evs2, 'hit').map((h) => h.targetId)).toEqual([foe.id]);
    expect(mate.hp).toBe(mate.maxHp);
    expect(me.hp).toBe(me.maxHp);
  });

  it('한 덫이 터져도 나머지 덫은 그대로(위치·상태 불변, 독립)', () => {
    const s = trapScene();
    const snap = s.others.map((t) => JSON.stringify(t));
    s.mover.pos = { ...s.trap0.pos };
    run(s.sim, s.trap0.armTick - s.sim.tick + 20);
    expect(s.sim.traps.map((t) => JSON.stringify(t))).toEqual(snap);
    expect(s.sim.traps.every((t) => t.state === 'armed')).toBe(true);
  });

  it('폭발한 덫은 재가동하지 않는다: 같은 자리에 계속 서 있어도 폭발은 한 번, 피해도 한 번', () => {
    const s = trapScene();
    s.mover.pos = { ...s.trap0.pos };
    let hits = 0;
    let blasts = 0;
    for (let i = 0; i < 150; i++) {
      s.mover.pos = i < s.trap0.armTick - s.sim.tick + 18 ? { ...s.trap0.pos } : s.mover.pos;
      const evs = tick(s.sim);
      hits += ofType(evs, 'hit').length;
      blasts += ofType(evs, 'trapBlast').length;
    }
    expect(blasts).toBe(1);
    expect(hits).toBe(1);
  });

  it('깜빡이는 중에 다른 적이 같은 덫을 밟아도 중복 발동 없음(깜빡임 1회째는 한 번, 폭발 한 번, 피해는 대상당 한 번)', () => {
    const s = trapScene([[0, 0]]);
    s.mover.pos = { ...s.trap0.pos };
    const evs: SimEvent[] = run(s.sim, s.trap0.armTick - s.sim.tick + 8);
    s.foes[1]!.pos = { ...s.trap0.pos };
    evs.push(...run(s.sim, 30));
    expect(ofType(evs, 'trapBlink').filter((e) => e.step === 1)).toHaveLength(1);
    expect(ofType(evs, 'trapBlast')).toHaveLength(1);
    expect(ofType(evs, 'hit')).toHaveLength(2);
  });

  it('연습장 허수아비도 밟으면 발동한다(소환물은 발동 못 시킴)', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [9, 7, 'd']]), [{ id: 'snare' }], { dummies: true });
    const [me] = fighters(sim) as [Fighter];
    const dummy = sim.units.find((u) => u.type === 'dummy')!;
    cast(sim, me, { x: 0.5, y: 0 });
    const t0 = traps(sim)[0]!;
    dummy.pos = { ...t0.pos };
    const evs = run(sim, 15 + 25);
    expect(ofType(evs, 'trapBlast')).toHaveLength(1);
    expect(ofType(evs, 'hit').filter((h) => h.targetId === dummy.id)).toHaveLength(1);
  });

  it('폭발이 적을 맞히면 궁극기가 적 1명당 0.05 충전된다(기본 공격 충전 0.08은 쓰지 않는다)', () => {
    const s = trapScene([[0, 0]]);
    s.mover.pos = { ...s.trap0.pos };
    s.foes[1]!.pos = { x: s.trap0.pos.x + 1, y: s.trap0.pos.y };
    run(s.sim, s.trap0.armTick - s.sim.tick + 20);
    expect(s.me.superCharge).toBeCloseTo(2 * T.chargePerEnemy, 9);
  });

  it('SNARE가 죽어도 덫은 남고, 폭발 피해의 출처는 SNARE다', () => {
    const s = trapScene();
    (s.sim as unknown as { kill(u: Fighter, src: number): void }).kill(s.me, s.mover.id);
    expect(s.me.alive).toBe(false);
    expect(s.sim.traps).toHaveLength(3);
    s.mover.pos = { ...s.trap0.pos };
    const evs = run(s.sim, s.trap0.armTick - s.sim.tick + 20);
    const hits = ofType(evs, 'hit').filter((h) => h.targetId === s.mover.id);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.sourceId).toBe(s.me.id);
    expect(s.me.superCharge).toBe(0); // 죽은 소유자는 충전하지 않는다
  });

  it('11레벨: 폭발 피해 1600(×2)', () => {
    const s = trapScene([], { power: 11 });
    s.mover.pos = { ...s.trap0.pos };
    const evs = run(s.sim, s.trap0.armTick - s.sim.tick + 20);
    expect(ofType(evs, 'hit')[0]!.damage).toBe(1600);
  });
});

describe('SNARE 덫 탈출 타이밍(이동 속도 2.4)', () => {
  /**
   * 덫 0(시전자에서 가장 먼 덫)에 서쪽으로 걸어 들어오는 적. 처음 밟히는 순간(blinking)부터 delay틱 쉰 뒤 동쪽(덫에서 먼 쪽)으로 곧장 달린다.
   * 반환: 폭발 시점까지 입은 피해
   */
  function escape(delayTicks: number): number {
    const s = scene({ foes: [[11.5, 7.5]], foe: 'spark' }); // SPARK: 이동 속도 2.4, 몸 반지름 0.4
    const foe = s.foes[0]!;
    cast(s.sim, s.me, { x: 0.5, y: 0 });
    const t0 = traps(s.sim)[0]!; // (7.42, 7.5)
    // 가동될 때까지 덫에서 떨어진 곳에서 기다린 뒤 서쪽으로 걷는다
    run(s.sim, 16);
    let started = -1;
    for (let i = 0; i < 200; i++) {
      let move: Vec2 = { x: -1, y: 0 };
      if (started >= 0) move = s.sim.tick - started > delayTicks ? { x: 1, y: 0 } : { x: 0, y: 0 };
      tick(s.sim, { [foe.id]: { move } });
      if (started < 0 && t0.state === 'blinking') started = s.sim.tick;
      if (started >= 0 && s.sim.tick - started >= 20) break;
    }
    expect(started).toBeGreaterThan(0);
    return foe.maxHp - foe.hp;
  }

  it('밟은 직후 곧장 반대로 달리면 피한다(밟는 경계 1.2 → 범위 밖 1.0+0.4까지 0.2칸이라 약 0.083초, 폭발까지 0.5초)', () => {
    expect(getFighter('spark').moveSpeed).toBe(2.4); // 도망가는 쪽은 이동 속도 2.4
    expect(escape(0)).toBe(0);
  });

  it('여유는 11틱(약 0.37초): 11틱까지 쉬어도 피하고, 12틱 이상 늦으면 맞는다', () => {
    expect(escape(11)).toBe(0);
    expect(escape(12)).toBe(T.damage);
    expect(escape(18)).toBe(T.damage);
  });

  it('수치 확인: 밟는 경계에서 범위 밖까지 0.2칸 = 약 0.083초(2.5틱), 폭발까지 0.5초(15틱)', () => {
    const toEscape = (T.blastRadius + 0.4 - T.radius) / SNARE.moveSpeed;
    expect(toEscape).toBeCloseTo(0.0833, 3);
    expect(toEscape).toBeLessThan(T.blinkCount * T.blinkSec);
    // 판정 경계(1.2)가 폭발 범위 끝(1.4)과 거의 같아서 밟는 순간 이미 거의 범위 밖이다. 남는 여유 ≈ 15틱 − 3틱 ≈ 12틱
    expect((T.blinkCount * T.blinkSec - toEscape) / TICK_DT).toBeGreaterThan(12);
  });
});

describe('SNARE 진화: 넉백 대신 2초 기절', () => {
  it('데이터: EVOLUTION_ABILITY.snare = { stunSec: 2 }, EVOLUTION_TEXT.snare', () => {
    expect(EVOLUTION_ABILITY.snare).toEqual({ stunSec: 2 });
    expect(EVOLUTION_TEXT.snare).toBe('궁극기 덫의 폭발에 넉백 대신 2초 기절이 붙는다.');
  });

  it('진화 SNARE: 폭발에 맞은 적은 2초 기절하고 밀리지 않는다. 피해·체력 ×1.1', () => {
    const s = scene({ foes: [[20, 3]], evolved: true });
    expect(s.me.maxHp).toBe(Math.round(SNARE.hp * EVOLUTION_HP_MULT));
    const foe = s.foes[0]!;
    cast(s.sim, s.me, { x: 0.5, y: 0 });
    const t0 = traps(s.sim)[0]!;
    foe.pos = { x: t0.pos.x + 0.3, y: t0.pos.y };
    const before = { ...foe.pos };
    const evs: SimEvent[] = [];
    let blastTick = -1;
    for (let i = 0; i < 60; i++) {
      const e = tick(s.sim);
      evs.push(...e);
      if (blastTick < 0 && ofType(e, 'trapBlast').length) blastTick = s.sim.tick;
    }
    const stun = ofType(evs, 'stun');
    expect(stun).toHaveLength(1);
    expect(stun[0]).toMatchObject({ unitId: foe.id, untilTick: blastTick + EVOLUTION_ABILITY.snare.stunSec * TICK_RATE });
    expect(foe.stunnedUntilTick).toBe(blastTick + 60);
    expect(dist(foe.pos, before)).toBeLessThan(1e-9); // 넉백 없음
    expect(foe.action).toBeNull();
    const hit = ofType(evs, 'hit')[0]!;
    expect(hit.damage).toBe(Math.round(T.damage * EVOLUTION_DAMAGE_MULT));
  });

  it('진화하지 않은 SNARE: 넉백만 있고 기절은 없다', () => {
    const s = scene({ foes: [[20, 3]] });
    const foe = s.foes[0]!;
    cast(s.sim, s.me, { x: 0.5, y: 0 });
    const t0 = traps(s.sim)[0]!;
    foe.pos = { x: t0.pos.x + 0.3, y: t0.pos.y };
    const evs = run(s.sim, 15 + 18 + 1);
    expect(ofType(evs, 'stun')).toHaveLength(0);
    expect(foe.stunnedUntilTick).toBeUndefined();
    expect(foe.action?.kind).toBe('knockback');
  });
});

describe('SNARE와 CHAINER 궁극기 복사', () => {
  it('CHAINER가 복사한 SNARE 궁극기: 덫의 소유자는 CHAINER, 수치는 SNARE 것, 쓰면 복사가 사라진다', () => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A']]), [{ id: 'chainer' }, { id: 'rivet', team: 1 }], { dummies: false });
    const [me, foe] = fighters(sim) as [Fighter, Fighter];
    foe.pos = { x: 25, y: 3 };
    me.copiedSuperId = 'snare';
    me.copiedSuperExpiresTick = sim.tick + 900;
    me.superCharge = 1;
    tick(sim, { [me.id]: superIn({ x: 0.5, y: 0 }) });
    expect(sim.traps).toHaveLength(3);
    expect(sim.traps.every((t) => t.ownerId === me.id && t.superSourceId === 'snare')).toBe(true);
    expect(me.copiedSuperId).toBeUndefined();
    expect(me.superCharge).toBe(0);
    const t0 = sim.traps[0]!;
    foe.pos = { ...t0.pos };
    const evs = run(sim, 15 + 18 + 2);
    const hits = ofType(evs, 'hit');
    expect(hits).toHaveLength(1);
    expect(hits[0]!).toMatchObject({ sourceId: me.id, damage: T.damage, isSuper: true });
    expect(foe.action?.kind).toBe('knockback');
    expect(me.superCharge).toBe(0); // 복사 궁극기는 충전하지 않는다
  });
});

describe('SNARE 결정성·회귀', () => {
  const script = (i: number, id: EntityId, foe: EntityId): Record<EntityId, FighterInput> => {
    const mv = (k: number) => ({ x: Math.cos(k * 0.3), y: Math.sin(k * 0.21) });
    return {
      [id]: i % 40 === 3 ? attack({ x: 1, y: 0.1 }, mv(i)) : i % 97 === 50 ? superIn({ x: 0.7, y: -0.2 }, mv(i)) : { move: mv(i) },
      [foe]: { move: { x: Math.cos(i * 0.17), y: Math.sin(i * 0.11) } },
    };
  };
  const play = (seed: number) => {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [10, 7, 'Z']]), [{ id: 'snare', power: 11 }, { id: 'rivet', team: 1 }], { dummies: false, seed });
    const [me, foe] = fighters(sim) as [Fighter, Fighter];
    me.superCharge = 1;
    const evs: SimEvent[] = [];
    for (let i = 0; i < 600; i++) {
      if (i % 97 === 49) me.superCharge = 1;
      evs.push(...tick(sim, script(i, me.id, foe.id)));
    }
    return JSON.stringify({ evs, units: sim.units, traps: sim.traps, projectiles: sim.projectiles });
  };

  it('같은 시드·같은 입력이면 같은 결과', () => {
    const a = play(7);
    expect(play(7)).toBe(a);
    expect(a).toContain('trapPlaced');
  });

  it('SNARE가 없는 판에는 덫·덫 사건이 생기지 않는다', () => {
    const others = FIGHTERS.filter((f) => f.id !== 'snare').slice(0, 6);
    const sim = makeSim(
      testMap(30, 15, [[3, 7, 'A'], [20, 7, 'Z']]),
      others.map((f, i) => ({ id: f.id, team: (i % 2) as 0 | 1, spawnIndex: Math.floor(i / 2) })),
      { dummies: true },
    );
    const types = new Set<string>();
    for (let i = 0; i < 900; i++) {
      const inputs = new Map<number, FighterInput>();
      for (const f of fighters(sim)) {
        f.superCharge = i % 100 === 0 ? 1 : f.superCharge;
        inputs.set(f.id, botInput(sim, f.id));
      }
      for (const e of sim.step(inputs)) types.add(e.type);
    }
    expect(sim.traps).toHaveLength(0);
    expect([...types].filter((t) => t.startsWith('trap'))).toEqual([]);
  });
});

describe('SNARE 봇', () => {
  /** 봇 SNARE(A)와 가만히 서 있는 RIVET(Z, 죽지 않는 체력) */
  function botScene(marks: Array<[number, number, string]>, gap: number) {
    const sim = makeSim(testMap(30, 15, [[3, 7, 'A'], [3 + gap, 7, 'Z'], ...marks]), [{ id: 'snare' }, { id: 'rivet', team: 1 }], { dummies: false, seed: 5 });
    const [me, foe] = fighters(sim) as [Fighter, Fighter];
    foe.maxHp = foe.hp = 1e9;
    return { sim, me, foe };
  }
  const runBot = (sim: Sim, me: Fighter, n: number): SimEvent[] => {
    const all: SimEvent[] = [];
    for (let i = 0; i < n; i++) all.push(...sim.step(new Map([[me.id, botInput(sim, me.id)]])));
    return all;
  };

  it('기본 공격: 부채꼴 사거리 안의 적에게 쏘고, 근중거리(사거리의 절반)를 유지한다', () => {
    const { sim, me, foe } = botScene([], 10);
    const evs = runBot(sim, me, 300);
    expect(ofType(evs, 'attack').filter((e) => !e.isSuper).length).toBeGreaterThan(2);
    expect(ofType(evs, 'hit').length).toBeGreaterThan(0);
    const d = dist(me.pos, foe.pos);
    expect(d).toBeLessThan(A.range * 0.95);
    expect(d).toBeGreaterThan(A.range * KEEP_RANGE_FAN - 1.5);
  });

  it('궁극기: 적이 통로(마주 보는 벽 사이) 근처에 시야가 트여 있으면 그 앞쪽에 덫을 깐다', () => {
    // 적(Z)이 선 칸의 위·아래가 벽인 통로
    const { sim, me, foe } = botScene([[8, 6, 'X'], [8, 8, 'X'], [9, 6, 'X'], [9, 8, 'X'], [7, 6, 'X'], [7, 8, 'X']], 5);
    foe.pos = { x: 8.5, y: 7.5 };
    foe.facing = Math.PI; // 서쪽(SNARE 쪽)으로 걸어오는 중
    me.superCharge = 1;
    const evs = runBot(sim, me, 150);
    expect(ofType(evs, 'trapPlaced').length).toBeGreaterThan(0);
    const c = ofType(evs, 'trapPlaced')[0]!.pos;
    expect(c.x).toBeLessThan(foe.pos.x); // 적 진행 방향(서쪽) 앞
    expect(dist(c, foe.pos)).toBeLessThan(3);
  });

  it('통로·수풀 입구가 없는 열린 땅에서는 궁극기를 아낀다', () => {
    const { sim, me } = botScene([], 6);
    me.superCharge = 1;
    const evs = runBot(sim, me, 200);
    expect(ofType(evs, 'trapPlaced')).toHaveLength(0);
    expect(me.superCharge).toBe(1);
  });

  it('수풀 입구 근처의 적에게도 깐다', () => {
    const { sim, me, foe } = botScene([[8, 7, 'B']], 5);
    foe.pos = { x: 7.5, y: 8.5 }; // 수풀 옆 바닥
    foe.facing = Math.PI;
    me.superCharge = 1;
    const evs = runBot(sim, me, 150);
    expect(ofType(evs, 'trapPlaced').length).toBeGreaterThan(0);
  });
});
