import { describe, expect, it } from 'vitest';
import { Sim } from '../../../src/game/sim';
import type { Fighter, FighterInput } from '../../../src/game/types';
import { Grid } from '../../../src/game/world';
import { Predictor } from '../../../src/net/predict';
import { quantizeMove } from '../../../src/net/wire';
import { testMap } from '../game/helpers';

/** 진화한 파이터의 이동속도(VOLLEY +13%, GRIZZLE 궁극기 뒤 +20%)를 클라이언트 예측이 서버와 똑같이 쓰는가 */
function walk(fighter: 'volley' | 'grizzle' | 'rivet', evolved: boolean, boosted: boolean, ticks = 45, lag = 3) {
  const map = testMap(40, 9, [[3, 4, 'A'], [36, 4, 'Z']]);
  const server = new Sim({
    map,
    seed: 1,
    dummies: false,
    fighters: [
      { fighterId: fighter, team: 0, controller: 'player', spawnIndex: 0, evolved },
      { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
    ],
  });
  const me = server.units[0] as Fighter;
  (server.units[1] as Fighter).pos = { x: 38.5, y: 8.5 };
  if (boosted) me.speedBoostUntilTick = 300;
  const grid = new Grid(map);
  const pred = new Predictor(grid, me.fighterId, me.radius, true, evolved);
  pred.reconcile(0, structuredClone(me), server.tick);
  const history: Array<{ f: Fighter; tick: number }> = [];
  let seq = 0;
  let worst = 0;
  for (let t = 0; t < ticks; t++) {
    const m = quantizeMove({ x: 1, y: 0 });
    pred.applyLocal(++seq, m);
    server.step(new Map<number, FighterInput>([[me.id, { move: m }]]));
    history.push({ f: structuredClone(server.units[0] as Fighter), tick: server.tick });
    const idx = t - lag;
    if (idx >= 0) {
      const corr = pred.reconcile(idx + 1, history[idx]!.f, history[idx]!.tick);
      if (corr) worst = Math.max(worst, Math.hypot(corr.x, corr.y));
    }
  }
  return { worst, serverX: (server.units[0] as Fighter).pos.x, predX: pred.pos.x, startX: 3.5 };
}

describe('예측: 진화 이동속도', () => {
  it('진화한 VOLLEY: 서버와 같은 속도로 예측한다(보정 0)', () => {
    const r = walk('volley', true, false);
    expect(r.worst).toBeLessThan(1e-6);
    expect(r.predX).toBeCloseTo(r.serverX, 3);
  });
  it('진화 VOLLEY는 미진화보다 정확히 13% 더 간다', () => {
    const a = walk('volley', true, false);
    const b = walk('volley', false, false);
    expect((a.serverX - a.startX) / (b.serverX - b.startX)).toBeCloseTo(1.13, 2);
    expect(b.worst).toBeLessThan(1e-6);
  });
  it('GRIZZLE 증가 중(speedBoostUntilTick): 서버와 같은 속도로 예측한다', () => {
    const r = walk('grizzle', true, true);
    expect(r.worst).toBeLessThan(1e-6);
    expect(r.predX).toBeCloseTo(r.serverX, 3);
  });
  it('GRIZZLE 증가가 중간에 끝나는 경계도 서버와 맞는다(보정이 한 틱 어긋남 이내)', () => {
    const map = testMap(40, 9, [[3, 4, 'A'], [36, 4, 'Z']]);
    const server = new Sim({
      map,
      seed: 1,
      dummies: false,
      fighters: [
        { fighterId: 'grizzle', team: 0, controller: 'player', spawnIndex: 0, evolved: true },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const me = server.units[0] as Fighter;
    (server.units[1] as Fighter).pos = { x: 38.5, y: 8.5 };
    me.speedBoostUntilTick = 20;
    const pred = new Predictor(new Grid(map), me.fighterId, me.radius, true, true);
    pred.reconcile(0, structuredClone(me), server.tick);
    let seq = 0;
    for (let t = 0; t < 40; t++) {
      const m = quantizeMove({ x: 1, y: 0 });
      pred.applyLocal(++seq, m);
      server.step(new Map<number, FighterInput>([[me.id, { move: m }]]));
    }
    // 지연 0틱에 가까운 비교: 위치 차이가 한 틱 이동량(약 0.1타일) 이내
    expect(Math.abs(pred.pos.x - (server.units[0] as Fighter).pos.x)).toBeLessThan(0.15);
  });
  it('미진화 파이터는 영향 없음(RIVET)', () => {
    const r = walk('rivet', false, false);
    expect(r.worst).toBeLessThan(1e-6);
  });
});

describe('예측: 진화 ARCADE 영역 이동속도', () => {
  /** 진화 ARCADE가 기계를 세운 뒤, 영역 안 아군(미진화 RIVET)이 오른쪽으로 걷는다. 예측이 서버와 같은 속도(+25%)를 쓰는가 */
  it('영역 안 아군의 예측이 서버와 같다(보정 0, 미진화여도 +25%)', () => {
    const map = testMap(40, 9, [[3, 4, 'A'], [5, 4, 'A'], [36, 4, 'Z']]);
    const server = new Sim({
      map,
      seed: 1,
      dummies: false,
      fighters: [
        { fighterId: 'arcade', team: 0, controller: 'player', spawnIndex: 0, evolved: true },
        { fighterId: 'rivet', team: 0, controller: 'player', spawnIndex: 1 },
        { fighterId: 'rivet', team: 1, controller: 'player', spawnIndex: 0 },
      ],
    });
    const arcade = server.units[0] as Fighter;
    const me = server.units[1] as Fighter;
    (server.units[2] as Fighter).pos = { x: 38.5, y: 8.5 };
    arcade.superCharge = 1;
    server.step(new Map<number, FighterInput>([[arcade.id, { move: { x: 0, y: 0 }, super: { aim: { x: 0.5, y: 0 } } }]]));
    // 기계 설치가 끝난 뒤 한 틱 더 돌려 arcadeSpeed가 채워지게 한다
    server.step(new Map());
    expect(me.arcadeSpeed).toBe(true);
    const grid = new Grid(map);
    const pred = new Predictor(grid, me.fighterId, me.radius, true, false);
    pred.reconcile(0, structuredClone(me), server.tick);
    const x0 = me.pos.x;
    const history: Array<{ f: Fighter; tick: number }> = [];
    let seq = 0;
    let worst = 0;
    for (let t = 0; t < 20; t++) {
      const m = quantizeMove({ x: 1, y: 0 });
      pred.applyLocal(++seq, m);
      server.step(new Map<number, FighterInput>([[me.id, { move: m }]]));
      history.push({ f: structuredClone(server.units[1] as Fighter), tick: server.tick });
      const idx = t - 3;
      if (idx >= 0) {
        const corr = pred.reconcile(idx + 1, history[idx]!.f, history[idx]!.tick);
        if (corr) worst = Math.max(worst, Math.hypot(corr.x, corr.y));
      }
    }
    expect(worst).toBeLessThan(1e-6);
    expect(pred.pos.x).toBeCloseTo((server.units[1] as Fighter).pos.x, 3);
    expect(pred.pos.x - x0).toBeGreaterThan(0.5);
  });
});
