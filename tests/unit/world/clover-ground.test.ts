import { describe, expect, it } from 'vitest';
import { CLOVER_GROUND } from '../../../src/data/maps/clover';
import { getMap, isMapForMode } from '../../../src/data/maps';
import { Grid, Tile } from '../../../src/game/world';

const g = () => new Grid(CLOVER_GROUND);

describe('CLOVER GROUND 맵', () => {
  it('등록돼 있고 파이터 볼에서만 고를 수 있다', () => {
    expect(getMap('clover-ground')).toBe(CLOVER_GROUND);
    expect(isMapForMode('ball', 'clover-ground')).toBe(true);
    expect(isMapForMode('teamfight', 'clover-ground')).toBe(false);
    expect(g().theme).toBe('park');
  });

  it('줄 길이가 같고 좌우·위아래 대칭이며 골대·공·출발 지점이 갖춰져 있다', () => {
    const rows = CLOVER_GROUND.rows;
    const flip = (r: string) => r.replace(/[AZgh]/g, (c) => ({ A: 'Z', Z: 'A', g: 'h', h: 'g' })[c]!);
    rows.forEach((r, i) => {
      expect(r.length).toBe(rows[0]!.length);
      expect([...r].reverse().join('')).toBe(r);
      expect(flip(rows[rows.length - 1 - i]!)).toBe(r);
    });
    const grid = g();
    expect(grid.ballSpawn).toEqual({ x: 10.5, y: 14.5 });
    expect(grid.teamSpawns[0].length).toBe(3);
    expect(grid.teamSpawns[1].length).toBe(3);
    expect(grid.goalTiles[0].length).toBe(6);
    expect(grid.goalTiles[1].length).toBe(6);
    // 팀0이 지키는 골대(g)는 아래, 팀1(h)은 위
    for (const t of grid.goalTiles[0]) expect(t.y).toBeGreaterThan(grid.height / 2);
    for (const t of grid.goalTiles[1]) expect(t.y).toBeLessThan(grid.height / 2);
  });

  it('두 골대와 공 자리가 부서지는 벽 없이 이어져 있다', () => {
    const grid = g();
    const ok = (x: number, y: number) => grid.inBounds(x, y) && [Tile.Floor, Tile.Bush].includes(grid.get(x, y));
    const seen = new Set<number>();
    const start = grid.goalTiles[0][0]!;
    const stack = [start.y * grid.width + start.x];
    seen.add(stack[0]!);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % grid.width;
      const y = Math.floor(i / grid.width);
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
        const j = ny * grid.width + nx;
        if (!ok(nx, ny) || seen.has(j)) continue;
        seen.add(j);
        stack.push(j);
      }
    }
    const t = grid.goalTiles[1][0]!;
    expect(seen.has(t.y * grid.width + t.x)).toBe(true);
    let walkable = 0;
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) if (ok(x, y)) walkable++;
    expect(seen.size).toBe(walkable);
  });
});
