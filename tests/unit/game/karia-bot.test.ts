import { describe, expect, it } from 'vitest';
import { botInput } from '../../../src/game/bot';
import { Sim } from '../../../src/game/sim';
import type { EntityId, FighterInput, SimEvent } from '../../../src/game/types';
import { fighters, testMap } from './helpers';

/** 봇 KARIA(팀0) 대 봇 리벳·볼더(팀1). 한 경기 요약 */
function playMatch(seed: number) {
  const sim = new Sim({
    map: testMap(24, 13, [[2, 6, 'A'], [21, 6, 'Z']]),
    seed,
    mode: 'training',
    dummies: false,
    fighters: [
      { fighterId: 'karia', team: 0, controller: 'bot', spawnIndex: 0 },
      { fighterId: 'rivet', team: 1, controller: 'bot', spawnIndex: 0 },
      { fighterId: 'boulder', team: 1, controller: 'bot', spawnIndex: 0 },
    ],
  });
  const ids = fighters(sim).map((f) => f.id);
  const counts = { dash: 0, exec: 0, attack: 0, super: 0 };
  const log: string[] = [];
  for (let i = 0; i < 900 && sim.match.winner === null; i++) {
    const inputs = new Map<EntityId, FighterInput>();
    for (const id of ids) inputs.set(id, botInput(sim, id));
    const events: SimEvent[] = sim.step(inputs);
    for (const e of events) {
      if (e.type === 'queenDash') counts.dash++;
      else if (e.type === 'execution') counts.exec++;
      else if (e.type === 'attack' && e.unitId === ids[0]) (e.isSuper ? counts.super++ : counts.attack++);
    }
    const k = fighters(sim)[0]!;
    log.push(`${k.pos.x.toFixed(3)},${k.pos.y.toFixed(3)},${k.hp}`);
  }
  return { counts, log: log.join('|'), tick: sim.tick };
}

describe('봇 KARIA', () => {
  it('한 경기를 에러 없이 끝까지 돌고 스킬(E)을 쓴다', () => {
    const r = playMatch(7);
    expect(r.tick).toBeGreaterThan(100);
    expect(r.counts.dash).toBeGreaterThanOrEqual(1);
    expect(r.counts.attack).toBeGreaterThanOrEqual(1);
    expect(r.counts.exec).toBeGreaterThanOrEqual(1);
  });

  it('같은 시드면 결과가 같다(결정성)', () => {
    const a = playMatch(3);
    const b = playMatch(3);
    expect(b.log).toBe(a.log);
    expect(b.counts).toEqual(a.counts);
  });
});
