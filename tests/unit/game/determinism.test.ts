import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Sim } from '../../../src/game/sim';
import type { FighterInput, SimEvent } from '../../../src/game/types';
import { fighters, makeSim, tick } from './helpers';

const ARENA = {
  id: 'arena',
  name: 'ARENA',
  rows: [
      'XXXXXXXXXXXXXXXXXX',
      'X................X',
      'X.A....##....t...X',
      'X......##.BB.....X',
      'X.A......#BB..d..X',
      'X........#....p..X',
      'X.A..WW....##..Z.X',
      'X....WW....##....X',
      'XXXXXXXXXXXXXXXXXX',
    ],
};

/** 모든 공격 종류·궁극기·넉백·돌진·벽 파괴·더미가 섞인 300틱 시나리오 */
function scenario(seed: number) {
  const sim = makeSim(
    ARENA,
    [
      { id: 'rivet', team: 0, spawnIndex: 0 },
      { id: 'volley', team: 0, spawnIndex: 1 },
      { id: 'boulder', team: 0, spawnIndex: 2 },
      { id: 'rivet', team: 1, spawnIndex: 0 },
      { id: 'hinako', team: 1, spawnIndex: 1 },
    ],
    { seed },
  );
  const fs = fighters(sim);
  const log: SimEvent[][] = [];
  for (let i = 0; i < 300; i++) {
    if (i === 90) for (const f of fs) f.superCharge = 1;
    const inputs: Record<number, FighterInput> = {};
    fs.forEach((f, k) => {
      const a = i * 0.07 + k * 1.3;
      const input: FighterInput = { move: { x: (f.team === 0 ? 0.7 : -0.7) * (i < 150 ? 1 : Math.cos(a)), y: Math.sin(a * 1.7) } };
      if ((i + k * 7) % 11 === 0) input.attack = { aim: k % 2 === 0 ? null : { x: f.team === 0 ? 1 : -1, y: Math.sin(a * 2) * 0.3 } };
      // 궁극기가 찼으면 20틱마다 다시 시도(밸런스·속도가 바뀌어도 모든 궁극기가 한 번은 나가도록)
      if (i >= 91 + k * 5 && (i - 91 - k * 5) % 20 === 0 && f.alive && f.superCharge >= 1) input.super = { aim: k === 2 ? { x: 1, y: 0 } : null };
      inputs[f.id] = input;
    });
    log.push(tick(sim, inputs));
  }
  return { sim, log };
}

function snapshot(sim: Sim, log: SimEvent[][]): string {
  const tiles: number[] = [];
  for (let y = 0; y < sim.grid.height; y++) for (let x = 0; x < sim.grid.width; x++) tiles.push(sim.grid.get(x, y));
  return JSON.stringify({ tick: sim.tick, units: sim.units, projectiles: sim.projectiles, lobs: sim.lobs, tiles, log });
}

describe('결정성', () => {
  it('같은 시드·같은 입력 → 같은 결과(모든 상태와 사건)', () => {
    const a = scenario(7);
    const b = scenario(7);
    expect(snapshot(b.sim, b.log)).toBe(snapshot(a.sim, a.log));
    // 시나리오가 실제로 여러 규칙을 거쳤는지
    const types = new Set(a.log.flat().map((e) => e.type));
    for (const t of ['attack', 'hit', 'projectileEnd', 'wallsBroken', 'explode'] as const) expect(types.has(t), `event ${t}`).toBe(true);
  });
});

/** TOTEM(골렘)·ORBIT(포격)·ALEMBIC(불길 웅덩이)과 상대 파이터·더미가 섞인 360틱 시나리오 */
function scenarioNew(seed: number) {
  const sim = makeSim(
    ARENA,
    [
      { id: 'totem', team: 0, spawnIndex: 0 },
      { id: 'orbit', team: 0, spawnIndex: 1 },
      { id: 'alembic', team: 0, spawnIndex: 2 },
      { id: 'rivet', team: 1, spawnIndex: 0 },
      { id: 'totem', team: 1, spawnIndex: 1 },
    ],
    { seed },
  );
  const fs = fighters(sim);
  const log: SimEvent[][] = [];
  for (let i = 0; i < 360; i++) {
    if (i === 30 || i === 200) for (const f of fs) f.superCharge = 1;
    const inputs: Record<number, FighterInput> = {};
    fs.forEach((f, k) => {
      const a = i * 0.05 + k * 1.1;
      const input: FighterInput = { move: { x: (f.team === 0 ? 0.7 : -0.7) * (i < 120 ? 1 : Math.cos(a)), y: Math.sin(a * 1.3) * 0.5 } };
      if ((i + k * 5) % 9 === 0) input.attack = { aim: k % 2 === 0 ? null : { x: f.team === 0 ? 1 : -1, y: Math.sin(a) * 0.4 } };
      if (i >= 31 && (i - 31 - k * 3) % 15 === 0 && f.alive && f.superCharge >= 1) input.super = { aim: null };
      if (i >= 201 && (i - 201 - k * 3) % 15 === 0 && f.alive && f.superCharge >= 1) input.super = { aim: { x: f.team === 0 ? 0.8 : -0.8, y: 0.1 } };
      inputs[f.id] = input;
    });
    log.push(tick(sim, inputs));
  }
  return { sim, log };
}

describe('결정성: TOTEM·ORBIT·ALEMBIC', () => {
  it('같은 시드·같은 입력 → 같은 결과(골렘·포격·불길 웅덩이 포함), 시나리오가 세 궁극기를 실제로 거친다', () => {
    const a = scenarioNew(11);
    const b = scenarioNew(11);
    const dump = (r: ReturnType<typeof scenarioNew>) => JSON.stringify({ base: snapshot(r.sim, r.log), zones: r.sim.zones, waves: r.sim.shockwaves });
    expect(dump(b)).toBe(dump(a));
    const types = new Set(a.log.flat().map((e) => e.type));
    for (const t of ['summon', 'barrage', 'explode', 'melee', 'hit'] as const) expect(types.has(t), `event ${t}`).toBe(true);
    expect(a.sim.units.some((u) => u.type === 'dummy' && u.behavior === 'golem')).toBe(true);
    // 다른 시드는 다른 포격 지점 때문에 달라진다
    const c = scenarioNew(12);
    expect(dump(c)).not.toBe(dump(a));
  });
});

/** TUNER(치유 공명파)·BASTION(방패)·SPARK(연쇄·포탑)와 상대 파이터·더미가 섞인 360틱 시나리오 */
function scenarioSupport(seed: number) {
  const sim = makeSim(
    ARENA,
    [
      { id: 'tuner', team: 0, spawnIndex: 0 },
      { id: 'bastion', team: 0, spawnIndex: 1 },
      { id: 'spark', team: 0, spawnIndex: 2 },
      { id: 'spark', team: 1, spawnIndex: 0 },
      { id: 'tuner', team: 1, spawnIndex: 1 },
      { id: 'bastion', team: 1, spawnIndex: 2 },
    ],
    { seed },
  );
  const fs = fighters(sim);
  const log: SimEvent[][] = [];
  for (let i = 0; i < 360; i++) {
    if (i === 20 || i === 200) for (const f of fs) f.superCharge = 1;
    if (i === 100) for (const f of fs) f.hp = Math.round(f.maxHp * 0.5); // 치유할 거리를 만든다
    const inputs: Record<number, FighterInput> = {};
    fs.forEach((f, k) => {
      const a = i * 0.05 + k * 1.1;
      const input: FighterInput = { move: { x: (f.team === 0 ? 1 : -1) * (i < 140 ? 1 : Math.cos(a)), y: Math.sin(a * 1.3) * 0.3 } };
      if ((i + k * 5) % 7 === 0) input.attack = { aim: k % 2 === 0 ? null : { x: f.team === 0 ? 1 : -1, y: Math.sin(a) * 0.4 } };
      if (i >= 21 && (i - 21 - k * 3) % 15 === 0 && f.alive && f.superCharge >= 1) input.super = { aim: null };
      if (i >= 201 && (i - 201 - k * 3) % 15 === 0 && f.alive && f.superCharge >= 1) input.super = { aim: { x: f.team === 0 ? 0.8 : -0.8, y: 0.1 } };
      inputs[f.id] = input;
    });
    log.push(tick(sim, inputs));
  }
  return { sim, log };
}

describe('결정성: TUNER·BASTION·SPARK', () => {
  it('같은 시드·같은 입력 → 같은 결과(치유 공명파·방패·연쇄·포탑 포함), 시나리오가 세 궁극기와 연쇄를 실제로 거친다', () => {
    const a = scenarioSupport(5);
    const b = scenarioSupport(5);
    const dump = (r: ReturnType<typeof scenarioSupport>) => JSON.stringify({ base: snapshot(r.sim, r.log), zones: r.sim.zones });
    expect(dump(b)).toBe(dump(a));
    const types = new Set(a.log.flat().map((e) => e.type));
    for (const t of ['resonance', 'heal', 'guard', 'turret', 'melee', 'hit'] as const) expect(types.has(t), `event ${t}`).toBe(true);
    expect(a.sim.units.some((u) => u.type === 'dummy' && u.behavior === 'turret' && u.ownerId !== undefined)).toBe(true);
  });
});

describe('순수성', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk(fileURLToPath(new URL('../../../src/game', import.meta.url)));

  it('src/game은 Math.random·DOM·Three.js를 쓰지 않는다', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/Math\.random/);
      expect(src, f).not.toMatch(/from\s+['"]three['"]/);
      expect(src, f).not.toMatch(/\b(document|window|localStorage|requestAnimationFrame|performance)\./);
      expect(src, f).not.toMatch(/from\s+['"]\.\.\/(render|ui|core|audio|battle)\//);
    }
  });
});
