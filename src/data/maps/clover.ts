import type { MapDef } from '../../game/world';

/**
 * 파이터 볼 경기장 2(오리지널 배치). 위아래·좌우 대칭: 팀0(A) 아래에서 위쪽 골대(h)로, 팀1(Z) 위에서 아래쪽 골대(g)로 공을 넣는다.
 * 전체가 풀밭. 골대 입구 양옆은 상자 두 칸, 양옆 중간에 벽 기둥으로 된 옆길, 가운데는 수풀 한 덩어리.
 * MEADOW PITCH보다 가운데가 트여 있고 옆으로 돌아가는 길이 중심이다.
 */
export const CLOVER_GROUND: MapDef = {
  id: 'clover-ground',
  name: 'CLOVER GROUND',
  theme: 'park',
  rows: [
    'XXXXXXXXXXXXXXXXXXXXX',
    'XXXXXXXXXhhhXXXXXXXXX',
    'XXXXXXXXXhhhXXXXXXXXX',
    'X,,,,,,##,,,##,,,,,,X',
    'X,,,,,,,Z,Z,Z,,,,,,,X',
    'X,,,,,,,,,,,,,,,,,,,X',
    'X,,BB,,#,,,,,#,,BB,,X',
    'X,,BB,,#,,,,,#,,BB,,X',
    'X,,,,,,,,,,,,,,,,,,,X',
    'XX,,,,,,,BBB,,,,,,,XX',
    'X,,,##,,,,,,,,,##,,,X',
    'X,,,,,,#,,,,,#,,,,,,X',
    'XX,,,,,#,,,,,#,,,,,XX',
    'X,,,,,,,,,,,,,,,,,,,X',
    'X,,,,,,,,,O,,,,,,,,,X',
    'X,,,,,,,,,,,,,,,,,,,X',
    'XX,,,,,#,,,,,#,,,,,XX',
    'X,,,,,,#,,,,,#,,,,,,X',
    'X,,,##,,,,,,,,,##,,,X',
    'XX,,,,,,,BBB,,,,,,,XX',
    'X,,,,,,,,,,,,,,,,,,,X',
    'X,,BB,,#,,,,,#,,BB,,X',
    'X,,BB,,#,,,,,#,,BB,,X',
    'X,,,,,,,,,,,,,,,,,,,X',
    'X,,,,,,,A,A,A,,,,,,,X',
    'X,,,,,,##,,,##,,,,,,X',
    'XXXXXXXXXgggXXXXXXXXX',
    'XXXXXXXXXgggXXXXXXXXX',
    'XXXXXXXXXXXXXXXXXXXXX',
  ],
};
