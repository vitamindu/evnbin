import type { MapDef } from '../../game/world';

/**
 * CROSSROADS: 사용자가 직접 스케치한 배치를 위아래·좌우 대칭으로 정리한 팀 대결·크리스탈 러시 맵(오리지널).
 * 팀0(A) 아래, 팀1(Z) 위. 가운데에 수풀 고리로 둘러싸인 크리스탈 자리('C'), 양옆 계단형 단단한 벽,
 * 위쪽 기둥 두 줄(부서지는 벽), 가장자리 벽 덩어리, 가운데 양옆 ㄷ자 벽.
 */
export const CROSSROADS: MapDef = {
  id: 'crossroads',
  name: 'CROSSROADS',
  rows: [
    'XXXXXXXXXXXXXXXXXXX',
    'X.................X',
    'X......Z.Z.Z......X',
    'X......#...#......X',
    'X......#...#......X',
    'X.BB...#...#...BB.X',
    'X.BB...........BB.X',
    'XX...............XX',
    'XX....XX...XX....XX',
    'XX...XXX...XXX...XX',
    'XX..XXXX...XXXX..XX',
    'X...XXXX...XXXX...X',
    'X.................X',
    'XX...............XX',
    'XX..###.....###..XX',
    'XX..#...BBB...#..XX',
    'XX..#...BCB...#..XX',
    'XX..#...BBB...#..XX',
    'XX..###.....###..XX',
    'XX...............XX',
    'X.................X',
    'X...XXXX...XXXX...X',
    'XX..XXXX...XXXX..XX',
    'XX...XXX...XXX...XX',
    'XX....XX...XX....XX',
    'XX...............XX',
    'X.BB...........BB.X',
    'X.BB...#...#...BB.X',
    'X......#...#......X',
    'X......#...#......X',
    'X......A.A.A......X',
    'X.................X',
    'XXXXXXXXXXXXXXXXXXX',
  ],
};
