import { describe, expect, it } from 'vitest';
import { NEON_ROOFTOP } from '../../../src/data/maps/neon';
import { getMap, isMapForMode } from '../../../src/data/maps';
import type { Vec2 } from '../../../src/game/types';
import { Grid, Tile } from '../../../src/game/world';

const g = () => new Grid(NEON_ROOFTOP);

function reachable(grid: Grid, from: Vec2, passWalls: boolean): Set<number> {
  const seen = new Set<number>();
  const start = Math.floor(from.y) * grid.width + Math.floor(from.x);
  const stack = [start];
  seen.add(start);
  while (stack.length) {
    const i = stack.pop()!;
    const tx = i % grid.width;
    const ty = Math.floor(i / grid.width);
    for (const [nx, ny] of [[tx + 1, ty], [tx - 1, ty], [tx, ty + 1], [tx, ty - 1]] as const) {
      const j = ny * grid.width + nx;
      const t = grid.get(nx, ny);
      if (!grid.inBounds(nx, ny) || seen.has(j) || !(t === Tile.Floor || t === Tile.Bush || (passWalls && t === Tile.Wall))) continue;
      seen.add(j);
      stack.push(j);
    }
  }
  return seen;
}

describe('NEON ROOFTOP 맵', () => {
  it('등록돼 있고 팀 대결·크리스탈 러시에서 고를 수 있다', () => {
    expect(getMap('neon-rooftop')).toBe(NEON_ROOFTOP);
    expect(isMapForMode('teamfight', 'neon-rooftop')).toBe(true);
    expect(isMapForMode('crystal', 'neon-rooftop')).toBe(true);
    expect(isMapForMode('ball', 'neon-rooftop')).toBe(false);
    expect(g().theme).toBe('neon');
  });

  it('모든 줄 길이가 같고 테두리가 단단한 벽으로 닫혀 있다', () => {
    const grid = g();
    for (const row of NEON_ROOFTOP.rows) expect(row.length).toBe(grid.width);
    for (let x = 0; x < grid.width; x++) {
      expect(grid.get(x, 0)).toBe(Tile.HardWall);
      expect(grid.get(x, grid.height - 1)).toBe(Tile.HardWall);
    }
    for (let y = 0; y < grid.height; y++) {
      expect(grid.get(0, y)).toBe(Tile.HardWall);
      expect(grid.get(grid.width - 1, y)).toBe(Tile.HardWall);
    }
  });

  it('좌우·위아래 대칭이고 출발 지점이 팀마다 3개, 크리스탈 자리 1개', () => {
    const rows = NEON_ROOFTOP.rows;
    const swap = (r: string) => r.replace(/[AZ]/g, (c) => (c === 'A' ? 'Z' : 'A'));
    rows.forEach((r, i) => {
      expect([...r].reverse().join('')).toBe(r);
      expect(swap(rows[rows.length - 1 - i]!)).toBe(r);
    });
    const grid = g();
    expect(grid.teamSpawns[0].length).toBe(3);
    expect(grid.teamSpawns[1].length).toBe(3);
    for (const s of grid.teamSpawns[0]) expect(s.y).toBeGreaterThan(grid.height / 2);
    for (const s of grid.teamSpawns[1]) expect(s.y).toBeLessThan(grid.height / 2);
    expect(grid.crystalSpawns.length).toBe(1);
  });

  it('부서지는 벽을 안 부숴도 두 팀 출발 지점과 크리스탈이 서로 이어져 있다', () => {
    const grid = g();
    const from = reachable(grid, grid.teamSpawns[0][0]!, false);
    expect(from.has(Math.floor(grid.teamSpawns[1][0]!.y) * grid.width + Math.floor(grid.teamSpawns[1][0]!.x))).toBe(true);
    const c = grid.crystalSpawns[0]!;
    expect(from.has(Math.floor(c.y) * grid.width + Math.floor(c.x))).toBe(true);
    // 걸을 수 있는 칸이 전부 한 덩어리
    let walkable = 0;
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) if ([Tile.Floor, Tile.Bush].includes(grid.get(x, y))) walkable++;
    expect(from.size).toBe(walkable);
  });
});
