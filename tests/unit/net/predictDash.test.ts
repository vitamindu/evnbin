import { describe, expect, it } from 'vitest';
import { Sim } from '../../../src/game/sim';
import type { Fighter, FighterInput, MatchState } from '../../../src/game/types';
import { Grid } from '../../../src/game/world';
import { Predictor } from '../../../src/net/predict';
import { SnapshotBuffer } from '../../../src/net/snapshots';
import { quantizeMove } from '../../../src/net/wire';
import { testMap } from '../game/helpers';

/** 서버 Sim과 클라이언트 Predictor가 돌진 한 판에서 틱마다 같은 위치를 내는가(되감김 0) */
function simulate(fighter: 'chainer' | 'karia' | 'boulder' | 'reaper', input: FighterInput, marks: Array<[number, number, string]>, pendingTicks: number) {
  const map = testMap(20, 9, [[3, 4, 'A'], [16, 4, 'Z'], ...marks]);
  const server = new Sim({
    map,
    seed: 1,
    dummies: false,
    fighters: [
      { fighterId: fighter, team: 0, controller: 'player', spawnIndex: 0 },
      { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
    ],
  });
  const me = server.units[0] as Fighter;
  (server.units[1] as Fighter).pos = { x: 6.5, y: 4.5 };
  if (fighter === 'boulder') me.superCharge = 1;
  const grid = new Grid(map);
  const pred = new Predictor(grid, me.fighterId, me.radius);
  pred.reconcile(0, structuredClone(me));
  const history: Fighter[] = [];
  let worst = 0;
  let sawDash = false;
  let seq = 0;
  for (let t = 0; t < 50; t++) {
    const m = quantizeMove({ x: 0, y: 0 });
    const inp: FighterInput = t === 3 ? { ...input, move: m } : { move: m };
    pred.applyLocal(++seq, m);
    server.step(new Map([[me.id, inp]]));
    history.push(structuredClone(server.units[0] as Fighter));
    // 서버 상태는 pendingTicks틱 늦게 도착한다(ack = 그 시점까지 처리한 seq)
    const idx = t - pendingTicks;
    if (idx >= 0) {
      const snap = history[idx]!;
      if (snap.action?.kind === 'dash' || snap.action?.kind === 'chainDash' || snap.action?.kind === 'queenDash') sawDash = true;
      const before = { ...pred.pos };
      const corr = pred.reconcile(idx + 1, snap);
      // 돌진이 막 시작된 첫 snap의 보정(따라잡기)을 빼고는 예측이 서버와 일치해야 한다
      if (corr && sawDash && !(history[idx - 1]?.action) && snap.action) continue;
      if (corr) worst = Math.max(worst, Math.hypot(corr.x, corr.y));
      void before;
    }
  }
  return { worst, sawDash, final: pred.pos, server: (server.units[0] as Fighter).pos };
}

describe('Predictor: 돌진도 서버와 같은 규칙으로 예측한다', () => {
  for (const delay of [0, 2, 4]) {
    it(`CHAINER E1 (벽 앞에서 멈춤 포함, snap 지연 ${delay}틱)`, () => {
      const r = simulate('chainer', { move: { x: 0, y: 0 }, skill: { aim: { x: 1, y: 0 } } }, [], delay);
      expect(r.sawDash).toBe(true);
      expect(r.worst).toBeLessThan(1e-6);
      expect(r.final.x).toBeCloseTo(r.server.x, 6);
    });
  }
  it('KARIA E: 대상을 향한 돌진', () => {
    const r = simulate('karia', { move: { x: 0, y: 0 }, skill: { aim: { x: 1, y: 0 } } }, [], 3);
    expect(r.sawDash).toBe(true);
    expect(r.worst).toBeLessThan(1e-6);
    expect(r.final.x).toBeCloseTo(r.server.x, 6);
  });
  it('REAPER 평타 돌진이 벽에 막혀 멈춘다', () => {
    const r = simulate('reaper', { move: { x: 0, y: 0 }, attack: { aim: { x: 1, y: 0 } } }, [[5, 3, 'X'], [5, 4, 'X'], [5, 5, 'X']], 3);
    expect(r.sawDash).toBe(true);
    expect(r.worst).toBeLessThan(1e-6);
    expect(r.final.x).toBeCloseTo(r.server.x, 6);
  });
  it('BOULDER 궁극기: 부서지는 벽을 뚫고 지나가는 돌진을 같게 예측한다', () => {
    const r = simulate('boulder', { move: { x: 0, y: 0 }, super: { aim: { x: 1, y: 0 } } }, [[6, 3, '#'], [6, 4, '#'], [6, 5, '#']], 3);
    expect(r.sawDash).toBe(true);
    expect(r.worst).toBeLessThan(1e-6);
    expect(r.final.x).toBeCloseTo(r.server.x, 6);
  });
});

describe('SnapshotBuffer: dashTeleport', () => {
  it('텔레포트 사건이 있는 구간에서는 도착 자리가 아니라 돌진이 끝난 자리까지만 보간한다', () => {
    const map = testMap(8, 8, [[2, 2, 'A']]);
    const sim = new Sim({ map, seed: 1, dummies: false, fighters: [{ fighterId: 'boulder', team: 0, controller: 'player', spawnIndex: 0 }] });
    const f = sim.units[0] as Fighter;
    const match: MatchState = { mode: 'teamfight', score: [0, 0], targetScore: 10, ticksLeft: -1, winner: null };
    const b = new SnapshotBuffer();
    b.push({ tick: 10, units: [{ ...f, pos: { x: 2, y: 2 } }], projectiles: [], lobs: [], match: { ...match }, events: [] });
    b.push({ tick: 12, units: [{ ...f, pos: { x: 3.4, y: 2.6 } }], projectiles: [], lobs: [], match: { ...match }, events: [{ type: 'dashTeleport', unitId: f.id, from: { x: 3, y: 2 }, to: { x: 3.4, y: 2.6 } }] });
    expect(b.sample(11)!.getUnit(f.id)!.pos).toEqual({ x: 2.5, y: 2 });
    expect(b.sample(12)!.getUnit(f.id)!.pos).toEqual({ x: 3.4, y: 2.6 });
  });
});
