# zeus-rig: 뼈대 있는(skinned) glb 만들기 (ORBIT ZEUS, VOLLEY HIGH NOON)

Meshy가 만든 정적 모델(리깅 없음, 텍스처 포함)에 우리가 직접 뼈대와 가중치를 붙여 `public/models/orbit_zeus.glb`, `volley_ember.glb`를 만든다. 모델마다 다른 값(관절 좌표·정규화 계수·팔 각도·가중치 구간)은 **설정 JSON**(`zeus.json`, `volley.json`)에 있고 스크립트는 하나다.
(Meshy 자동 리깅본은 가중치가 엉망이라 쓰지 않는다.)

## 설치·실행
```
cd tools/zeus-rig
npm install
node build.mjs <원본 texture.glb> --config zeus.json  [--out 출력.glb] [--ratio 0.08] [--tex 1024] [--work 임시폴더]
node build.mjs <원본 texture.glb> --config volley.json [--out 출력.glb]
```
- `--config` 생략 시 `zeus.json`. `--out` 생략 시 설정의 `defaultOut`(`public/models/orbit_zeus.glb` / `volley_ember.glb`). 설정 파일 없이 ZEUS를 다시 만들면 커밋된 `orbit_zeus.glb`와 **바이트까지 같다**(확인함).
- 설정 JSON 항목: `height`·`srcYMin/Max`(원본 y 범위 → 키), `joints`(정규화한 T자세 좌표, 왼쪽 +x, 엉덩이 x,z는 마지막에 0으로 이동), `armDown`·`elbowBend`(도), `ratio`·`error`, `weights`(높이·거리 구간 전부), 이름들.
- 입력: Meshy `..._texture.glb`(ZEUS 정점 188,506 / VOLLEY 230,639, T자 자세, baseColor·normal·metallicRoughness 2048px). **원본·중간 파일은 저장소에 넣지 않는다.**
- 출력: meshopt 압축(Draco 아님), baseColor webp 1024 + normal webp 512. ZEUS 약 0.69MB(정점 22,386), VOLLEY 약 0.83MB(`ratio` 0.085, 정점 28,402 / 삼각형 29,588). 뼈 17개(이름 동일).
- 2~3초면 끝난다. `--ratio`는 남길 삼각형 비율(기본 0.08).

## 처리 순서
1. 원본 좌표 → 관절 좌표계(`SC`·`DY`: 키 1.7, 발바닥 y=0; 설정의 `height`·`srcYMin/Max`), 엉덩이를 x,z=0으로 이동. 정면 +z, 모델 왼쪽 = +x.
2. **정적으로 먼저 줄이기**(meshopt simplifier, UV·노멀을 같이 봐서 이음매가 번지지 않게).
3. 줄인 메쉬 위에서 **T자세 좌표로 가중치 계산**, 그다음 팔을 A자(위팔 60°·팔꿈치 12°)로 내려 **기본(rest) 자세로 굳힌다**. 뼈 위치도 내린 자세 기준.
4. 뼈대·스킨(inverse bind) 작성, 텍스처 webp, meshopt(FILTER) 압축 저장. 위치는 float 유지(스킨 메쉬에는 KHR_mesh_quantization 변환이 안 먹는다), 노멀 i8, UV u16, 가중치 u8(합 255).

## 뼈대 (이름에 ':' 없음, 회전은 모두 단위, 부모-자식 이동량만 있음)
`Hips` → `Spine` → `Chest` → `Neck` → `Head`; `Chest` → `UpperArm_L/R` → `ForeArm_L/R` → `Hand_L/R`; `Hips` → `UpperLeg_L/R` → `LowerLeg_L/R` → `Foot_L/R`.
뼈 축은 월드 축과 같다(x = 좌우, y = 위, z = 앞). 팔은 A자라 비스듬히 내려와 있으니 회전은 로컬 값으로 더한다.

## 가중치 규칙 (정점당 최대 4개, 합 1)
- **머리·목**: 높이(y)로 Chest→Neck(1.34~1.42)→Head(1.455~1.53) smoothstep.
- **몸통**: Hips→Spine(1.064~1.167)→Chest(1.167~1.373)를 높이로 부드럽게 섞기.
- **팔**: 팔 중심선(어깨→팔꿈치→손→손끝)까지 거리 d로 `(1-smoothstep(0.09,0.19,d)) × smoothstep(0.10,0.26,|x|)`. 어깨 쪽(|x| 0.10~0.26)은 몸통(Chest 등)과 섞이고, 팔 안에서는 UpperArm/ForeArm(팔꿈치 ±0.10)/Hand(손목 ±0.05)로 나눈다. 팔 내리기에 쓰는 영향도(0.13~0.27)보다 가파르게 해서, 소매에 늘어진 천·팔에서 떨어져 뒤로 흐르는 천이 팔을 따라가지 않고 몸(높이 기준 Chest/Spine/Hips)에 남는다.
- **다리**: 다리 중심선(UpperLeg→LowerLeg→Foot→Toe) 거리와 높이로 UpperLeg/LowerLeg(무릎 y 0.46~0.64)/Foot(발목 y 0.09~0.22). 엉덩이 쪽(y 0.93~1.08)은 Hips와 섞인다.
- **치마·천**(다리에서 0.10~0.25 이상 떨어진 허리 아래 천): 허리(y 1.08)는 Hips, 아래로 갈수록 다리 비중이 늘어 y 0.5에서 최대 65%(`CLOTH_LEG`, 나머지는 Hips). 좌우는 더 가까운 다리, 가운데는 반반(distance 차이 smoothstep ±0.05). 먼 천은 Foot 비중을 줄여 LowerLeg로 넘긴다.
- 노멀은 게임(three.js)이 같은 가중치로 회전한다. 4개 초과분은 큰 순서로 자르고 다시 정규화.

## 눈으로 확인하는 법
저장소 밖 임시 폴더에 three.js 페이지를 만들어 뼈를 직접 돌린다(`docs/07-modeling-guide.md` §4). 걷기(다리 ±35°·팔 ±25°), 공격(`UpperArm_R` -90° = 앞으로), 허리 숙임·앉기, 팔 들기 자세를 정면·옆면·3/4면으로 본다.

## 새 모델의 관절 좌표 찾는 법 (VOLLEY 때 한 방식, 리깅 파일이 없을 때)
1. 정점 bbox로 키·`srcYMin/Max`를 구하고 `SC = 1.7/키`, 정규화 좌표 = 원본×SC (y는 + `-srcYMin×SC`).
2. 팔: x 구간(0.05 단위)마다 y·z 범위·중앙값을 보면 팔 중심선(어깨 높이·z)과 굵기가 나온다. 굵기가 줄어드는 곳(손목)과 엄지 때문에 z 폭이 늘어나는 곳이 손 시작, 중간이 팔꿈치.
3. 다리: 높이 구간마다 몸 가운데(|x|<0.04) 정점이 비는 구간의 끝이 사타구니. 가운데 빈 구간의 좌우 끝으로 다리 중심 x. 발: z 최대값이 줄어드는 높이가 발목.
4. 머리·목·허리: 옆모습에서 턱·허리띠 높이를 보고 잡는다. 몸통 z는 높이별 z 범위의 가운데.
5. **눈으로 확인**: 관절을 점·뼈 선으로 정면/옆면 렌더에 겹쳐 그리고(원본 좌표로 되돌려서) 어긋나면 고친다. 그다음 걷기·공격·숙임 자세로 찢어짐을 본다.
- 어깨 가시 갑옷처럼 팔 중심선에서 먼 부품도 `armSkin`·`armX` 구간으로 팔을 따라가게 한다(VOLLEY는 기본값으로 충분했다).
