import type { MapDef } from '../../game/world';

/**
 * CROSSROADS: 사용자가 직접 스케치한 배치를 위아래·좌우 대칭으로 정리한 팀 대결·크리스탈 러시 맵(오리지널).
 * 팀0(A) 아래, 팀1(Z) 위. 계단형 단단한 벽 4개를 4방향 대칭으로 가운데에 붙여 좌우 두 덩어리(육각형 모양)를 만들고,
 * 그 사이 3칸 폭 통로를 전부 수풀로 채웠다(가운데 'C' = 크리스탈). 위·아래에는 기둥 두 줄(부서지는 벽), 가장자리 벽 덩어리.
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
    'XX...............XX',
    'XX...............XX',
    'XX...............XX',
    'X.................X',
    'X.....XX...XX.....X',
    'XX...XXX...XXX...XX',
    'XX..XXXXBBBXXXX..XX',
    'XX..XXXXBBBXXXX..XX',
    'XX..XXXXBCBXXXX..XX',
    'XX..XXXXBBBXXXX..XX',
    'XX..XXXXBBBXXXX..XX',
    'XX...XXX...XXX...XX',
    'X.....XX...XX.....X',
    'X.................X',
    'XX...............XX',
    'XX...............XX',
    'XX...............XX',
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
