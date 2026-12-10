import { describe, expect, it } from 'vitest';
import { Match } from '../../../server/match';
import { hasPrivateTraps, visibleEvents, visibleTraps } from '../../../server/visibility';
import type { SimEvent, Trap } from '../../../src/game/types';
import type { ServerMsg, Snapshot } from '../../../src/net/protocol';

const trap = (id: number, team: 0 | 1, state: Trap['state']): Trap => ({ id, type: 'trap', ownerId: 1, team, pos: { x: id, y: 0 }, radius: 0.6, armTick: 15, state });

describe('visibility 필터(순수 함수)', () => {
  const traps = [trap(10, 0, 'armed'), trap(11, 0, 'blinking'), trap(12, 1, 'armed')];
  it('적 팀은 blinking만, 같은 팀은 전부, 관전(null)은 blinking만', () => {
    expect(visibleTraps(traps, 1).map((t) => t.id)).toEqual([11, 12]);
    expect(visibleTraps(traps, 0).map((t) => t.id)).toEqual([10, 11]);
    expect(visibleTraps(traps, null).map((t) => t.id)).toEqual([11]);
  });
  it('trapPlaced와 같은 틱의 궁극기 attack은 소유 팀에게만', () => {
    const units = [{ id: 1, team: 0 as const }, { id: 2, team: 1 as const }];
    const ev: SimEvent[] = [
      { type: 'attack', unitId: 1, isSuper: true, dir: 1 },
      { type: 'attack', unitId: 2, isSuper: true, dir: 2 },
      { type: 'trapPlaced', unitId: 1, trapIds: [10], pos: { x: 0, y: 0 } },
      { type: 'trapBlink', trapId: 11, pos: { x: 0, y: 0 }, step: 1 },
      { type: 'trapBlast', trapId: 11, pos: { x: 0, y: 0 }, radius: 1.5 },
    ];
    const types = (v: readonly SimEvent[]) => v.map((e) => `${e.type}${'unitId' in e ? e.unitId : ''}`);
    expect(types(visibleEvents(ev, units, 0))).toEqual(['attack1', 'attack2', 'trapPlaced1', 'trapBlink', 'trapBlast']);
    expect(types(visibleEvents(ev, units, 1))).toEqual(['attack2', 'trapBlink', 'trapBlast']);
    expect(types(visibleEvents(ev, units, null))).toEqual(['attack2', 'trapBlink', 'trapBlast']);
  });
  it('hasPrivateTraps', () => {
    expect(hasPrivateTraps([], [])).toBe(false);
    expect(hasPrivateTraps([trap(1, 0, 'blinking')], [])).toBe(false);
    expect(hasPrivateTraps([trap(1, 0, 'armed')], [])).toBe(true);
  });
});

describe('Match 팀별 스냅샷(실제 흐름)', () => {
  function setup() {
    const sent: Record<string, string[]> = { s: [], mate: [], e: [] };
    const m = new Match(
      {
        seed: 3,
        mapId: 'blossom-arena',
        mode: 'teamfight',
        roster: [
          { playerId: 's', name: 'S', team: 0, fighterId: 'snare', bot: false },
          { playerId: 'mate', name: 'M', team: 0, fighterId: 'volley', bot: false },
          { playerId: 'e', name: 'E', team: 1, fighterId: 'boulder', bot: false },
        ],
      },
      { send: (pid, d) => sent[pid]!.push(d), isConnected: () => true, onEnd: () => {} },
    );
    const snaps = (pid: string): Snapshot[] => sent[pid]!.map((s) => JSON.parse(s) as ServerMsg).flatMap((x) => (x.t === 'snap' ? [x.snap] : []));
    return { m, snaps };
  }

  it('armed 덫은 적에게 실리지 않고 아군·소유자에게는 실린다; blinking은 모두에게', () => {
    const { m, snaps } = setup();
    const owner = m.sim.units[0]!;
    const enemy = m.sim.units[2]!;
    // 소유자 바로 앞에 적을 두지 않고, 덫을 직접 깔기 위해 궁극기를 충전해 시전
    (owner as { superCharge: number }).superCharge = 1;
    m.pushInput('s', { t: 'input', seq: 1, move: { x: 0, y: 0 }, super: [0.5, 0] });
    for (let i = 0; i < 4; i++) m.step();
    expect(m.sim.traps.length).toBeGreaterThan(0);
    const placedSnaps = (pid: string) => snaps(pid).filter((s) => s.events.some((e) => e.type === 'trapPlaced'));
    expect(placedSnaps('s').length).toBe(1);
    expect(placedSnaps('mate').length).toBe(1);
    expect(placedSnaps('e').length).toBe(0);
    for (const s of snaps('e')) expect(s.traps ?? []).toHaveLength(0);
    for (const s of snaps('e')) expect(s.events.some((e) => e.type === 'attack' && e.isSuper && e.unitId === owner.id)).toBe(false);
    expect(snaps('s').at(-1)!.traps).toHaveLength(m.sim.traps.length);
    expect(snaps('mate').at(-1)!.traps).toHaveLength(m.sim.traps.length);

    // 적을 덫 위에 올려 발동 -> 깜빡임 중에는 적에게도 보임
    const t0 = m.sim.traps[0]!;
    enemy.pos = { ...t0.pos };
    for (let i = 0; i < 24; i++) m.step();
    const blinkSnap = snaps('e').find((s) => (s.traps ?? []).some((t) => t.state === 'blinking'));
    expect(blinkSnap).toBeTruthy();
    // 적이 받은 덫은 전부 blinking
    for (const s of snaps('e')) for (const t of s.traps ?? []) expect(t.state).toBe('blinking');
    const allEnemyEvents = snaps('e').flatMap((s) => s.events.map((e) => e.type));
    expect(allEnemyEvents).toContain('trapBlink');
    expect(allEnemyEvents).not.toContain('trapPlaced');
  });
});
