import { describe, expect, it } from 'vitest';
import { Match } from '../../../server/match';
import { hasPrivateTraps, visibleEvents, visibleTraps } from '../../../server/visibility';
import type { SimEvent, Trap } from '../../../src/game/types';
import type { ServerMsg, Snapshot } from '../../../src/net/protocol';

const trap = (id: number, team: 0 | 1, state: Trap['state']): Trap => ({ id, type: 'trap', ownerId: 1, team, pos: { x: id, y: 0 }, radius: 0.6, armTick: 15, state, placedTick: 0, revealUntilTick: 30, fadeUntilTick: 45 });

describe('visibility 필터(순수 함수)', () => {
  const traps = [trap(10, 0, 'armed'), trap(11, 0, 'blinking'), trap(12, 1, 'armed')];
  it('공개 구간(fadeUntilTick까지)에는 적도 보고, 이후에는 blinking만', () => {
    expect(visibleTraps(traps, 1, 10).map((t) => t.id)).toEqual([10, 11, 12]);
    expect(visibleTraps(traps, 1, 45).map((t) => t.id)).toEqual([10, 11, 12]);
    expect(visibleTraps(traps, 1, 46).map((t) => t.id)).toEqual([11, 12]);
    expect(visibleTraps(traps, 0, 46).map((t) => t.id)).toEqual([10, 11]);
    expect(visibleTraps(traps, null, 46).map((t) => t.id)).toEqual([11]);
  });
  it('trapPlaced는 소유 팀에게만, 궁극기 attack·trapBlink·trapBlast는 모두에게', () => {
    const units = [{ id: 1, team: 0 as const }, { id: 2, team: 1 as const }];
    const ev: SimEvent[] = [
      { type: 'attack', unitId: 1, isSuper: true, dir: 1 },
      { type: 'trapPlaced', unitId: 1, trapIds: [10], pos: { x: 0, y: 0 } },
      { type: 'trapBlink', trapId: 11, pos: { x: 0, y: 0 }, step: 1 },
      { type: 'trapBlast', trapId: 11, pos: { x: 0, y: 0 }, radius: 1.5 },
    ];
    const types = (v: readonly SimEvent[]) => v.map((e) => e.type);
    expect(types(visibleEvents(ev, units, 0))).toEqual(['attack', 'trapPlaced', 'trapBlink', 'trapBlast']);
    expect(types(visibleEvents(ev, units, 1))).toEqual(['attack', 'trapBlink', 'trapBlast']);
    expect(types(visibleEvents(ev, units, null))).toEqual(['attack', 'trapBlink', 'trapBlast']);
  });
  it('hasPrivateTraps', () => {
    expect(hasPrivateTraps([], [], 0)).toBe(false);
    expect(hasPrivateTraps([trap(1, 0, 'blinking')], [], 99)).toBe(false);
    expect(hasPrivateTraps([trap(1, 0, 'armed')], [], 10)).toBe(false);
    expect(hasPrivateTraps([trap(1, 0, 'armed')], [], 46)).toBe(true);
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

  it('설치 직후엔 적도 덫을 보고, 페이드 뒤엔 사라지며, 깜빡이면 다시 보인다(아군·소유자는 항상)', () => {
    const { m, snaps } = setup();
    const owner = m.sim.units[0]!;
    const enemy = m.sim.units[2]!;
    (owner as { superCharge: number }).superCharge = 1;
    m.pushInput('s', { t: 'input', seq: 1, move: { x: 0, y: 0 }, super: [0.5, 0] });
    for (let i = 0; i < 4; i++) m.step();
    expect(m.sim.traps.length).toBeGreaterThan(0);
    const n = m.sim.traps.length;
    const placed = (pid: string) => snaps(pid).filter((s) => s.events.some((e) => e.type === 'trapPlaced')).length;
    expect(placed('s')).toBe(1);
    expect(placed('mate')).toBe(1);
    expect(placed('e')).toBe(0);
    expect(snaps('e').at(-1)!.traps).toHaveLength(n); // 공개 구간
    const fade = m.sim.traps[0]!.fadeUntilTick;
    // 페이드가 끝날 때까지(적을 덫에서 멀리 둔다)
    while (m.sim.tick <= fade + 2) m.step();
    expect(snaps('e').at(-1)!.traps ?? []).toHaveLength(0);
    expect(snaps('s').at(-1)!.traps).toHaveLength(n);
    expect(snaps('mate').at(-1)!.traps).toHaveLength(n);
    // 페이드 뒤에 적이 받은 snap에는 armed 덫이 없다
    const lateEnemy = snaps('e').filter((s) => s.tick > fade);
    for (const s of lateEnemy) for (const t of s.traps ?? []) expect(t.state).toBe('blinking');
    // 밟으면 깜빡임 중 다시 보인다
    const t0 = m.sim.traps[0]!;
    enemy.pos = { ...t0.pos };
    const from = snaps('e').length;
    for (let i = 0; i < 10; i++) m.step();
    const after = snaps('e').slice(from);
    expect(after.some((s) => (s.traps ?? []).some((t) => t.id === t0.id && t.state === 'blinking'))).toBe(true);
    expect(after.flatMap((s) => s.events.map((e) => e.type))).toContain('trapBlink');
  });
});
