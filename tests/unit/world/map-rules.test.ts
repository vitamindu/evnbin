import { describe, expect, it } from 'vitest';
import { CLOVER_GROUND } from '../../../src/data/maps/clover';
import { CROSSROADS } from '../../../src/data/maps/crossroads';
import { NEON_ROOFTOP } from '../../../src/data/maps/neon';
import type { MapDef } from '../../../src/game/world';

/**
 * 새 맵 규칙(CLAUDE.md "맵 만들 때"): 한 칸짜리 외톨이 벽과 한 칸 폭 통로를 두지 않는다.
 * 벽('#' 부서짐, 'X' 단단함)은 서로 이어진 덩어리가 2칸 이상이어야 하고,
 * 바닥 칸의 좌우(또는 위아래)가 모두 벽이면 한 칸 통로다. 기존 맵(BLOSSOM·FROST·MEADOW·연습장)은 대상이 아니다.
 */
const RULE_MAPS: MapDef[] = [NEON_ROOFTOP, CLOVER_GROUND, CROSSROADS];

describe.each(RULE_MAPS)('$name 맵 규칙', (map) => {
  const rows = map.rows;
  const H = rows.length;
  const W = rows[0]!.length;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && '#X'.includes(rows[y]![x]!);

  it('한 칸짜리 외톨이 벽이 없다', () => {
    const iso: string[] = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (solid(x, y) && !solid(x + 1, y) && !solid(x - 1, y) && !solid(x, y + 1) && !solid(x, y - 1)) iso.push(`${x},${y}`);
    expect(iso).toEqual([]);
  });

  it('한 칸 폭 통로가 없다', () => {
    const gaps: string[] = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (solid(x, y)) continue;
        if ((solid(x - 1, y) && solid(x + 1, y)) || (solid(x, y - 1) && solid(x, y + 1))) gaps.push(`${x},${y}`);
      }
    expect(gaps).toEqual([]);
  });
});
