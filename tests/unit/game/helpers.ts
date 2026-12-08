import { FIGHTERS, type FighterId } from '../../../src/data/fighters';
import { Sim } from '../../../src/game/sim';
import { TICK_RATE, type Aim, type Dummy, type EntityId, type Fighter, type FighterInput, type SimEvent, type Team, type Vec2 } from '../../../src/game/types';
import type { MapDef } from '../../../src/game/world';

/**
 * 테스트용 작은 맵. 테두리는 단단한 벽(X), 안은 바닥. marks로 글자를 놓는다(grid.ts 글자 규칙).
 * 타일 (x, y)의 중심은 (x + 0.5, y + 0.5).
 */
export function testMap(w: number, h: number, marks: Array<[number, number, string]> = []): MapDef {
  const rows: string[][] = [];
  for (let y = 0; y < h; y++) {
    const row: string[] = [];
    for (let x = 0; x < w; x++) row.push(x === 0 || y === 0 || x === w - 1 || y === h - 1 ? 'X' : '.');
    rows.push(row);
  }
  for (const [x, y, ch] of marks) rows[y]![x] = ch;
  return { id: 'test', name: 'TEST', rows: rows.map((r) => r.join('')) };
}

export interface FighterSpec {
  id: FighterId;
  team?: Team;
  spawnIndex?: number;
  /** 캐릭터 레벨 1~11 */
  power?: number;
  /** 진화 상태를 강제로 켠다(docs/14-evolution-spec.md) */
  evolved?: boolean;
}

export function makeSim(map: MapDef, fighters: FighterSpec[], opts: { dummies?: boolean; seed?: number } = {}): Sim {
  return new Sim({
    map,
    seed: opts.seed ?? 1,
    dummies: opts.dummies ?? true,
    fighters: fighters.map((f) => ({ fighterId: f.id, team: f.team ?? 0, controller: 'player', spawnIndex: f.spawnIndex ?? 0, ...(f.power ? { power: f.power } : {}), ...(f.evolved ? { evolved: true } : {}) })),
  });
}

export const fighters = (sim: Sim): Fighter[] => sim.units.filter((u): u is Fighter => u.type === 'fighter');
export const dummies = (sim: Sim): Dummy[] => sim.units.filter((u): u is Dummy => u.type === 'dummy');

export const idle = (): FighterInput => ({ move: { x: 0, y: 0 } });

/** 한 틱 진행. inputs가 없으면 모두 가만히 */
export function tick(sim: Sim, inputs: Record<EntityId, FighterInput> = {}): SimEvent[] {
  return sim.step(new Map(Object.entries(inputs).map(([k, v]) => [Number(k), v])));
}

/** n틱 진행하고 모든 사건을 모아 돌려준다 */
export function run(sim: Sim, n: number, inputs: Record<EntityId, FighterInput> | ((i: number) => Record<EntityId, FighterInput>) = {}): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < n; i++) all.push(...tick(sim, typeof inputs === 'function' ? inputs(i) : inputs));
  return all;
}

export const attack = (aim: Aim, move: Vec2 = { x: 0, y: 0 }): FighterInput => ({ move, attack: { aim } });
export const superIn = (aim: Aim, move: Vec2 = { x: 0, y: 0 }): FighterInput => ({ move, super: { aim } });

export function ofType<T extends SimEvent['type']>(events: readonly SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

export const center = (x: number, y: number): Vec2 => ({ x: x + 0.5, y: y + 0.5 });

/**
 * distance를 speed(타일/초)로 가는 데 필요한 틱 + 여유 2틱.
 * 테스트는 수치를 직접 쓰지 않고 데이터·규칙 값에서 시간을 계산한다(밸런스 조정에 깨지지 않게).
 */
export const ticksFor = (distance: number, speed: number): number => Math.ceil((distance / speed) * TICK_RATE) + 2;

/** 조건이 참이 될 때까지(최대 maxTicks) 진행하고 모은 사건을 돌려준다 */
export function runUntil(sim: Sim, cond: () => boolean, maxTicks = 600, inputs: Record<EntityId, FighterInput> = {}): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < maxTicks && !cond(); i++) all.push(...tick(sim, inputs));
  return all;
}

/**
 * 모든 파이터의 탄속 흔들림(speedJitter)을 잠시 0으로 두고 fn을 실행한다.
 * 정확한 거리·시간을 확인하는 테스트용(흔들림이 있으면 산탄이 서로 다른 틱에 도착한다).
 */
export function withoutJitter(fn: () => void) {
  const saved = FIGHTERS.map((f) => [f.attack.speedJitter, f.super.speedJitter] as const);
  for (const f of FIGHTERS) {
    if (f.attack.speedJitter !== undefined) f.attack.speedJitter = 0;
    if (f.super.speedJitter !== undefined) f.super.speedJitter = 0;
  }
  try {
    fn();
  } finally {
    FIGHTERS.forEach((f, i) => {
      f.attack.speedJitter = saved[i]![0];
      f.super.speedJitter = saved[i]![1];
    });
  }
}
