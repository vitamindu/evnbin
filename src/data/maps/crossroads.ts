import type { MapDef } from '../../game/world';

/**
 * CROSSROADS: 사용자가 직접 스케치한 배치를 위아래·좌우 대칭으로 정리한 팀 대결·크리스탈 러시 맵(오리지널).
 * 팀0(A) 아래, 팀1(Z) 위. 스케치의 계단 모양 단단한 벽 4조각을 가운데 둘레에 4방향 대칭으로 놓고(서로 떨어져 있음),
 * 한가운데 3×3 수풀에 크리스탈 자리('C')를 뒀다. 조각 사이는 십자 모양 3칸 폭 길. 위·아래에는 기둥 두 줄(부서지는 벽), 가장자리 벽 덩어리.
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
    'X.....XX...XX.....X',
    'X....XXX...XXX....X',
    'XX..XXXX...XXXX..XX',
    'XX..XXXX...XXXX..XX',
    'XX......BBB......XX',
    'XX......BCB......XX',
    'XX......BBB......XX',
    'XX..XXXX...XXXX..XX',
    'XX..XXXX...XXXX..XX',
    'X....XXX...XXX....X',
    'X.....XX...XX.....X',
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
