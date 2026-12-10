# 07 모델링·이펙트 가이드 (새 파이터·스킨 넣는 법)

REAPER(TRUE FORM REAPER)를 넣으면서 실제로 겪은 것들을 적었다. "확인함"은 실제로 돌려 본 것, "미확인"은 아직 눈으로 다 확인하지 못한 것이다.

## 1. 두 가지 모델
| 종류 | 언제 | 어디 |
|---|---|---|
| 기본(primitive) 모델 | 캐릭터 기본 외형. 도형으로 코드에서 만든다 | `src/render/fighterModel.ts`의 `buildXxx` + `BUILDERS` 표 |
| glb 모델 | 사용자가 준 모델. **스킨**으로만 쓴다 | `public/models/*.glb` + `src/data/skins.ts`의 `model` |

- 기본 모델 만드는 법: `buildHumanoid(root, g, 비율, 색)`로 몸·다리·팔을 만들고(`Proportions`), `addEyes`·`part`·`toon`으로 장식을 붙인다. 손(`rig.handR`)에 무기를 붙이고 `rig.armR.rotation`으로 자세를 잡는다. `FighterDef.palette`(primary/secondary/accent/skin/dark)만 써서 색을 정한다. 새 캐릭터는 `BUILDERS`에 등록하지 않으면 RIVET 모델로 나온다.
- 사용자가 준 모델은 기본 외형을 **대체하지 않고** 스킨으로 넣는다(HINAKO, REAPER 모두 그렇게 했다).

## 1-1. 기본 도형 모델 만드는 법 (기술, `src/render/fighterModel.ts`)
좌표: **발바닥 y=0, 정면 +z, 키 약 1.7**. 한 캐릭터 = `buildXxx(def, root, g): Rig` 함수 하나.

1. **비율 정하기**: `Proportions`(torsoW/H/D, headR, headLift, legR/legLen/legX, armR/armLen, shoeH)를 채운다. 기존 값(RIVET 보통, BOULDER 몸통 0.98로 크게, SHARD 머리 0.37로 큼)과 비교해 실루엣이 겹치지 않게 한다. `buildHumanoid(root, g, p, {top, legs, shoes, skin, hands})`가 다리·몸통·머리·팔을 만들고 `Rig`를 돌려준다.
2. **Rig 구조**: 다리는 엉덩이 높이를 축으로 하는 그룹 2개(`legs`, 걸을 때 `rotation.x`로 흔든다). `body` 그룹 안에 `torso`(둥근 상자), `head`(그룹, 중심 y = 몸통 위 + headR×headLift), 팔 피벗 2개(어깨 높이)가 있다. 팔 피벗 아래로 캡슐 팔과 구 모양 손이 매달려 있어서, **무기·장갑은 손(`rig.handR`)이나 `rig.armR`에 붙여야 팔과 같이 움직인다**(REAPER 낫은 `pole.position.copy(rig.handR.position)` 후 `rig.armR.add`).
3. **부품 만들기**: `part(geometry, toon('#색'))`. `part`는 메쉬 뒤집힌 외곽선 메쉬(`smoothed(geo)` + `outlineMat`)를 자식으로 붙인다. 아주 작거나 납작한 장식·발광 부분은 `{ outline: false }`.
   - 빛나는 부분(눈동자, 낫 날, 조준경 렌즈)은 조명을 안 받는 `MeshBasicMaterial`을 쓴다.
   - `toon(색)`은 같은 색이면 **공유·캐시**하므로 재질을 dispose하지 않는다.
   - **모든 지오메트리는 `g.add(new THREE.XxxGeometry(...))`로 감싼다**(`GeoBag`). 안 감싸면 모델을 지울 때 GPU 메모리가 샌다.
4. **얼굴**: `addEyes(rig.head, g, headR, { size, spread, y })`가 구 표면(`onSphere`)에 눈을 붙인다. 머리 장식(두건, 이마 띠, 얼음 가시)은 `rig.head.add`.
5. **자세**: 빌더 안에서 `rig.armR.rotation.set(...)`으로 기본 자세를 잡는다. `buildFighterModel`이 **빌더가 끝난 뒤의 팔 `rotation.x`를 기준 자세로 기억**하고 그 위에 숨쉬기·걷기·반동을 더한다. 그래서 `rotation.y/z`로 잡은 자세는 그대로 유지되고, `rotation.x`는 기준값 근처에서만 흔들린다.
6. **등록**: 파일 아래쪽 `BUILDERS` 표에 `id: buildXxx`. 없으면 RIVET 모델로 나온다.
7. **움직임 조정**: 모든 캐릭터가 같은 애니메이션(`update`)을 쓴다. 캐릭터마다 바꿀 수 있는 건 `IDLE` 표(숨쉬기 속도·폭)와 그림자 크기(`blobShadow`, BOULDER·GRIZZLE만 0.85, 나머지 0.65 — 큰 캐릭터는 이 조건에 추가)뿐이다. 다른 동작이 필요하면 `buildFighterModel`의 `update`를 직접 고친다.
8. **확인**: 캐릭터 목록 카드(초상화), 상세 화면(큰 모델), 전투 화면(작게, `MODEL_SCALE` 0.85)에서 모두 본다. `tests/new-fighters.spec.ts`처럼 Playwright로 목록·상세 스크린샷을 찍는다.

겪은 점: 열린 원뿔(`openEnded`)은 한쪽 면만 보여서 두건·망토는 바깥에서만 제대로 보인다. 몸통에 붙이는 장식은 몸통 크기(`torsoD/2`)만큼 앞으로 빼야 파묻히지 않는다.

## 2. 받은 glb 살펴보기와 줄이기
받은 파일 특징(REAPER 기준, 확인함): 뼈대·애니메이션 없는 **정적 모델**, 34만 정점, 2048×2048 텍스처 3장(baseColor jpeg, normal png, metallicRoughness png), 몸 26MB·무기 9.8MB. 이대로는 웹에서 못 쓴다.

도구(저장소 밖 임시 폴더에 설치): `npm install @gltf-transform/cli@4 sharp`
```
npx gltf-transform inspect  원본.glb                       # 정점 수·텍스처·bbox 확인
# 몸: 정점 4%만 남기고 텍스처 1024, meshopt 압축, webp
npx gltf-transform optimize 몸.glb  out/몸.glb  --compress meshopt --texture-compress webp --texture-size 1024 --simplify true --simplify-ratio 0.04 --simplify-error 0.01
# 무기: 25%만 남기고 텍스처 512
npx gltf-transform optimize 무기.glb out/무기.glb --compress meshopt --texture-compress webp --texture-size 512  --simplify true --simplify-ratio 0.25 --simplify-error 0.005
```
결과(확인함): REAPER 몸 26.27MB→0.53MB, 낫 9.85MB→0.22MB. HINAKO는 0.45MB/0.12MB.
- **meshopt 압축만 쓴다.** 로더(`glbFighter.ts`)가 `MeshoptDecoder`만 연결돼 있다. Draco로 압축하면 안 열린다.
- 줄인 뒤 반드시 눈으로 본다(§4). 비율을 너무 낮추면 가는 뿔·낫 날이 뭉개진다.
- 파일은 `public/models/`에 `이름.glb`로 둔다(영문 소문자, 공백 없음). 몸과 무기는 따로 받는다.

## 3. 게임이 glb를 다루는 방식 (`src/render/glbFighter.ts`)
- **재질을 전부 툰 재질로 바꾼다**(`toToon`): baseColor 텍스처(`map`), `normalMap`, `color`만 쓴다. **metalness/roughness/emissive/정점 색은 버린다.** 그래서 어두운 금속 모델은 평평한 어두운 색으로 보인다. 색은 baseColor 텍스처에 이미 들어 있어야 한다.
- **정규화**(`normalizeBody`): 키가 **1.75**가 되게 크기를 맞추고, 발바닥 y=0, 가운데 x·z=0으로 옮긴다. 모델이 **+z 쪽(정면)을 보고** 있어야 한다. REAPER·HINAKO는 원본이 이미 +z를 봤다(§4 방법으로 확인함). 다르면 `normalizeBody`에서 `rotation.y`를 돌려야 하는데 아직 그런 모델은 없다(미확인).
- **뼈대 있는(SkinnedMesh) glb**(ORBIT ZEUS): 로더가 `SkinnedMesh`를 감지하면 원본은 하나만 캐시하고 인스턴스마다 `SkeletonUtils.clone`으로 복제한다(`Loaded.skinned`). 재질은 toonTextured + `DoubleSide`(천이 한 면만 보이지 않게), `frustumCulled=false`. 정규화(키 1.75·발바닥 y=0)는 rest 자세 기준 정점으로(`Box3.setFromObject(scene, true)`). 모션은 `src/render/boneMotion.ts`: 클립 없이 뼈 17개 회전만 직접 정하며 **모든 각도·시간 상수가 `MOTION` 한 곳**에 있다(대기 호흡·머리/팔 흔들림 / 걷기 다리 ±35°·무릎·팔 ±25°·몸통 비틀기·바운스 / 공격 UpperArm_R 90°(올림 0.15·유지 0.25·복귀 0.3)+몸통 뒤로 / 피격 젖힘 `hit()` / 승리 팔 들기+루트 점프·회전, 전환은 지수 보간). 걷기는 `setMoving`만 있으면 일정 주기. 정적 모델은 아래 방식 그대로다.
- **움직임은 절차적이다**(정적 모델): 뼈대가 없어서 몸 전체를 위아래·좌우로 흔든다(숨쉬기, 걸을 때 통통 튀며 뒤뚱, 승리 때 점프+회전). 공격하면 **무기만** 뒤로 튕긴다(반동). 팔다리는 따로 안 움직인다.
- **로딩**: 부팅 때 `preloadGlbFighters()`가 모든 스킨의 glb를 미리 받는다. 스킨을 하나 추가하면 **부팅 다운로드가 그만큼 늘어난다**(그래서 줄이기가 중요). 아직 못 받았으면 임시 캡슐을 보여 주다가 받는 즉시 바꿔 끼운다. 캐시 키는 몸 glb 경로다.
- **E2E 테스트 `T-33`**(`tests/phase2.spec.ts`)가 부팅 때 받는 glb 파일 목록을 정확히 비교한다. **스킨을 추가하면 이 목록도 고친다.**
- 모델 크기는 판정과 무관하다. 몸 판정 반지름은 `src/game/rules.ts`(`FIGHTER_RADIUS_BY_ID`)에서 따로 정한다. 전투 화면에서는 `MODEL_SCALE`(0.85)이 한 번 더 곱해진다.

## 4. 눈으로 확인하는 방법 (확인함)
1. 최소한의 three.js 페이지를 만든다: importmap으로 `three`와 `three/addons/`를 가리키고, `GLTFLoader`+`MeshoptDecoder`로 glb를 읽어 **yaw 0, 90°, 180°** 세 개를 나란히 세우고 카메라는 +z에서 원점을 본다. 가장 왼쪽(yaw 0) 모델이 카메라를 마주 보면 정면이 +z다.
2. `python3 -m http.server`로 그 폴더를 열고 Playwright로 스크린샷을 찍는다.
3. 저장소 안에 두지 말고 임시 폴더에서 한다(커밋 금지).

## 5. 무기 쥐기 (`weaponFit`)
`SkinDef.model.weaponFit`이 없으면 **HINAKO 총 기준**(x축으로 긴 무기, 총구가 -x, 총구를 비스듬히 위·앞으로)이다. 낫·창처럼 **세로로 선 무기**는 지정한다:
```ts
weaponFit: { axis: 'y', length: 1.7, grip: -0.15, hand: [-0.42, 0.85, 0.12], rot: [0.15, 0, 0.12] }
```
- `axis`: 원본에서 무기가 길게 놓인 축. `length`: 길이(키 1.75 기준). `grip`: 손으로 쥘 위치(-1 아래 끝 ~ 1 위 끝). `hand`: 손 위치(발바닥 y=0, +z 정면). `rot`: 쥔 자세(라디안).
- 원본의 **날이 -x 쪽**으로 굽어 있다고 보고 `rotation.y = 90°`로 돌려 날이 **정면(+z)** 을 향하게 한다. 날이 반대쪽이면 `rot[1]`에 π를 더한다.
- REAPER 값은 처음 잡은 값이다. **손에 딱 맞게 쥐였는지는 연습장의 작은 화면에서만 봤고 클로즈업으로는 확인하지 못했다(미확인).** 어색하면 `hand`·`grip`·`rot`부터 조정한다.

## 6. 초상화
- `src/render/thumbnails.ts`가 부팅 때 파이터와 **스킨마다** 384px 초상화를 한 번 그려 둔다(`ctx.portraits`, `ctx.skinPortraits`). 카메라 위치(0.2, 1.35, 3.6)·시선(0,1.08,0)·몸 회전 -0.35가 모두 같다.
- 모델이 넓거나(망토) 크면 카드에서 옆이 잘린다. REAPER 카드는 망토 끝이 살짝 잘렸다(허용). 크게 거슬리면 모델별 카메라 값을 따로 두는 식으로 고친다(아직 없음).
- 화면에서 초상화는 `ui/portraits.ts`의 `portraitSrc`/`myPortraitSrc`로 고른다(입은 스킨 기준). 방·경기 결과·랭킹에서 다른 사람의 장착 스킨도 서버가 전달한다.

## 7. 스킨 데이터 (`src/data/skins.ts`)
- 필수: `id`(소문자_밑줄), `fighterId`, `name`, `price`(`RARITY_PRICE[rarity]`), `rarity`('epic' 서사 100다이아 / 'legendary' 전설 1000다이아), `model`.
- 전설은 `effects`로 이펙트까지 바꾼다. 스킨 id는 계정에 저장되므로 **한 번 정하면 바꾸지 않는다.**
- **미출시**: `released: false`(`isSkinReleased`, `RELEASED_SKINS`). 상점 카드·시즌 패스 보상·상자에서 제외, 서버 `buySkin`/`buyShopItem`은 `shop_closed`, `owns()`는 관리자만 통과(일반 계정이 프로필에 id를 심어도 못 입고 `present`가 목록에서 뺀다), 클라 `ownsSkin`·상세 화면 스킨 칩도 같은 규칙. 부팅 glb 미리 받기에는 **포함**된다(관리자가 쓰므로). 출시하려면 이 줄만 지운다.
- 현재 미출시 스킨: `volley_ember`(HIGH NOON VOLLEY, 표시 이름만 사용자 지정. id는 중립적으로 둔다). ZEUS는 정식 출시됐다.
- 추가하면 같이 고칠 것: 상점(자동), 시즌 패스 보상(필요 시), `tests/unit/net/skins.test.ts`(자동), E2E `shop.spec.ts`의 카드 수, `T-33`의 glb 목록, `docs/01-core-mechanics.md`의 스킨 절.
- 관리자 계정은 모든 스킨을 가진다. 테스트에서 특정 스킨을 입히려면 localStorage 프로필을 `{ selected, skins: [id], skinSel: { 캐릭터: id } }`로 심는다(`tests/new-fighters.spec.ts` 참고).

## 8. 이펙트 이미지 (`SkinEffects`)
사용자가 준 이미지(붉은색·검은색)를 이렇게 처리했다(확인함):
1. 가장자리 투명 여백을 자른다(알파 > 8의 bbox).
2. 너무 크면 줄인다(잔상 768px 폭, 나머지 ≤256px).
3. **R 채널 밝기를 흑백으로** 만들고(×1.15) 알파는 그대로 둔다. → 게임에서 팀 색을 곱하므로 **원본 색을 쓰면 안 된다**(탄환 색 규칙: 우리 파랑, 상대 빨강).
4. `public/effects/<캐릭터>/` 아래에 저장한다.

그리는 방식(`src/render/battle/battleView.ts`):
- 재질 `color`에 팀 색 ×1.6을 곱한다(흰 부분이 밝은 팀 색이 된다). 어두운 원본은 어두운 파랑/빨강이 된다. 어두운 바닥에서 안 보이면 이미지를 더 밝게 다시 변환한다.
- **`depthTest: false`**: 수풀·벽에 가려지지 않게 항상 위에 그린다. 안 하면 수풀 속 탄이 안 보였다.
- `trail`: **기본/궁극기가 `dash` 종류일 때만** 출발점에서 `range` 길이로 깔고 0.7초 동안 사라진다.
- `superShot`: 궁극기 탄을 이 이미지의 판(바닥과 나란)으로 그린다. 크기는 탄 판정 반지름(`projectileRadius`)에 맞춰 커진다.
- `hit`: 맞은 자리에서 솟는 이미지(카메라를 보는 스프라이트, 0.4초). 쏜 사람의 스킨 기준이다.
- Chainer 스킨용 칸: `chain`(모든 사슬을 이미지로, `ChainSprite`가 길이만큼 이어 붙임 — 사슬은 가로로 눕힌 이미지, 왼쪽이 시작), `whirl`(패시브 소용돌이 고리, 정사각), `wave`(W 충격파, 아래쪽 끝이 중심), `blast`(Q 폭발, 정사각). 사슬이 비스듬한 이미지는 알파 주성분 방향으로 눕혀서 자른다(`CRIMSON CHAINER` 때 한 방식).
- **`attackShot`, `superCast`는 타입만 있고 아직 그리지 않는다.** 필요하면 `battleView.ts`에서 `skinFx()`를 읽어 연결한다.
- `hit` 이펙트를 실제 전투에서 눈으로 본 적은 아직 없다(연결과 요청 성공만 확인, 미확인).

## 8-1. 원소·넓은 링 탄 같은 전용 이펙트 (KARIA, `src/render/battle/kariaFx.ts`)
- 파이터 전용 이펙트가 많으면 `battleView.ts`에 쌓지 말고 **전용 클래스**(`KariaFx`)로 빼고, BattleView는 `snapshot`/`applyEvents`/`frame`에서 호출만 한다.
- **탄 색 예외**는 그 파이터의 이펙트에만: Q 링 탄(원소 색, 원소 없으면 팀 색), 처형 띠, R 충격파. 원소 색(물 #7fd8ff·수풀 #9be15d·대지 #ff9a2e)과 R 보라/금(#7a3fd1/#f2c14e)은 `kariaFx.ts` 상단 상수.
- 링 탄은 `TorusGeometry(0.68, 0.08)`을 진행 방향이 축이 되게(`rotateY(π/2)`) 세운다. 판정 반지름이 이미 0.68이라 `p.radius / base` 확대를 **건너뛴다**(`battleView`의 `ringShot`). 반지름이 커서 `ShotVisual.lift`(0.74)로 바닥에서 띄운다.
- 많은 면을 한 번에 그리는 이펙트(벽 윤곽 폭발)는 `InstancedMesh` 2개(보라 띠 + 금색 가장자리)로 그려 드로우콜을 2로 유지한다. 접촉 지점에서 가까운 면부터 퍼지도록 면마다 지연을 준다.
- 모델 반투명(은신)은 공유 캐시 재질을 건드리면 모두 바뀌므로 **복제 재질로 바꿔 끼우고** 끝나면 되돌려 dispose한다(`KariaFx.setGhost`, 외곽선 메쉬는 숨김). 대상 외곽선 강조는 메쉬마다 뒤집힌 확대 복제를 자식으로 붙여 애니메이션을 그대로 따른다(`setHighlight`).
- 바닥 문양·취소 ×는 아이콘 SVG 경로를 `Path2D`로 캔버스에 한 번만 그려 텍스처로 쓴다(DOM 아이콘 `icons.ts`와 같은 모양).
- 정지 화면 확인: `window.requestAnimationFrame = () => 0` 전에 두 프레임을 돌려 마지막 장면을 고정한다(`tests/karia.spec.ts`의 `freeze`).

## 8-2. 신규 3명 모델·이펙트 (TOTEM·ORBIT·ALEMBIC, `src/render/battle/newFighterFx.ts`)
- **모델**(`fighterModel.ts`, §1-1 방식): TOTEM = 이끼 숲 주술사(나무 토템 가면·이끼 모자·가지 뿔·이끼 망토·덩굴 허리띠·구슬 달린 나무 지팡이), ORBIT = 위성 관측병(회색·청록 관측복, 헬멧 모자, 반투명 청록 고글, 안테나 배낭+위성 접시, 어깨 로켓 발사관), ALEMBIC = 연금술사(황동 고글을 이마에 올림, 가죽 앞치마, 허리 플라스크 3개, 구리 증류 배낭, 오른손 큰 플라스크). 공통 도우미 `makeFlask`·`glowMat`·`mix`. 팔레트는 데이터(`FighterDef.palette`)를 쓰되 ORBIT 관측복 회색·청록은 빌더 안 상수다(카드 배경색은 팔레트 primary 파랑).
- **골렘**(`dummyModel.ts`의 `buildGolemModel`): 이끼 낀 돌덩이 몸통·작은 돌 머리·몸보다 큰 주먹. `emerge()`(0.5초 땅에서 솟음), `attack()`(두 주먹을 들어 내리찍음), 걸을 때 뒤뚱. 전투 화면에서 골렘은 **발밑 팀 링**(나/아군 파랑, 적 빨강)을 달고, 움직임은 위치 변화로 `setMoving`을 켠다.
- **이펙트 클래스** `NewFighterFx`(BattleView가 `snapshot`/`applyEvents`/`frame`에서 호출만 한다, 자체 이펙트 목록·`dispose`): `buildMossWave`·`mossWaveAnim`·`mossTrail`·`mossMuzzle`·`mossWaveEnd`(TOTEM 기본 공격: 앞으로 곧게 뻗는 이끼 띠 폭 1.0 + 양쪽 팀 색 가장자리 띠 + 머리 화살촉 + 띠 위로 튀는 이끼·돌 파편, 띠 길이는 지나온 거리 0.7~2.6타일), `golemSlam`, `summonRise`(땅 갈라짐·이끼 빛기둥·돌·풀잎·먼지), `golemCrumble`, `buildRocket`(길쭉한 직육면체 몸통 = 팀 색 + 사각뿔 코 + 꼬리 날개 4장 + 노즐 + 꼬리 불꽃; 연기 `rocketSmoke`는 프레임 수와 상관없이 지나온 길 0.3타일마다, 탄속 8에 맞춰 0.55초 만에 사라진다), `rocketBlast`, `barrageReticle`, `buildStrikeMarker`(포격 한 발의 낙하 표식: 바닥 외곽 링 + 차오르는 안쪽 원 + 십자. 땅에서 솟는 빛기둥은 없다), `buildStrikeRocket`(ORBIT 몸에서 발사되어 호를 그리며 위로 솟았다 지정 지점에 내리꽂히는 로켓. 발사 = `endTick - 24틱`이라 첫 발은 시전 순간, 이후 발은 0.25초 간격으로 나가고 각자 폭발 틱에 정확히 도착한다. 로켓 코는 호의 접선을 따라 기울고, 몸통은 팀 색), `strikeBlast`, `buildFlask`(액체 = 팀 색, 날며 회전), `flaskBlast`, `buildFirePool`(불꽃 혀·불씨·일렁이는 주황 원, 테두리 링만 팀 색).
- **탄환·폭탄 색 규칙**: 로켓 몸통·병 액체·낙하 표식·웅덩이 테두리·충격 링은 팀 색(우리 파랑/상대 빨강), 불꽃·이끼·연기는 팀 색 위에 얹는 장식색이다. KARIA 원소 색 예외는 쓰지 않는다.
- **연결 방식**(BattleView): ORBIT 비궁극 탄(`ownerId`의 `fighterId === 'orbit'`)은 로켓으로 그린다(`ShotVisual.rocket`, `projectileEnd`에서 폭발). `Lob.strike`는 날아가는 구슬 없이 `LobFx`(표식)만, `Lob.puddle`은 플라스크를 그린다. 이 두 종류의 `explode` 사건은 **위치로 찾아**(`blastQueue`) 일반 링 대신 전용 폭발을 그린다. `Zone.fire`는 서리 지대 그림이 아니라 `FirePool`(`firePools`)로 그리되 **소유자(`ownerId`의 `fighterId === 'alembic'`, 또는 `superSourceId`)에 따라 갈린다: ALEMBIC = `buildPoisonPool`(독 웅덩이), 그 밖(ORBIT) = `buildFirePool`(불꽃)**. 풀 그룹의 `userData.kind`가 `'poison'`/`'fire'`. `melee` 사건은 골렘(360°)이면 `golemSlam`. TOTEM 기본 공격은 이제 `melee`가 아니라 관통 탄이라 `ShotVisual.moss`로 이끼 충격파 개체를 그리고(`mossShots`에 팀 색·방향을 기억해 `projectileEnd`에서 `mossWaveEnd`), `summon`·`barrage` 사건은 소환 연출·포격 조준 원. 포격 로켓은 `Lob.strike`마다 `buildStrikeMarker` + `buildStrikeRocket`을 묶은 `LobFx` 하나로 만든다(`barrage` 사건의 낙하 지점·시각은 `sim.lobs`의 `to`/`endTick`과 같으므로 lob 목록을 쓴다). ORBIT 로켓이 터진 자리의 불타는 구역은 `Zone.fire`(반경 1.0, 3초)라 같은 `FirePool` 경로지만 불꽃 렌더다(isSuper·반경·출처로 거르지 않는다; 적중·벽·사거리 끝 모두 테스트로 확인).
- **조준 표시**(`aimShape`, 규칙은 docs/08 §5): `summon` = 소환 위치(앞 `spawnDist`) 원 + 사거리 길, `barrage` = 흩어짐 반지름 원 + 폭발 반지름 링 + 낙하 지점 점(lob처럼 조준 지점에 놓임), ALEMBIC lob = 착탄 원 + 웅덩이 반지름 링. TOTEM(폭 1.0·길이 4.0)과 ORBIT(길이 6.5) 직선은 기존 `burst` 모양(폭은 `projectileRadius`×2)이다.
- **정지 화면 테스트**(`tests/new-fighters2.spec.ts`): 조건이 참이 된 프레임에서 `requestAnimationFrame`을 무력화해 이펙트를 세워 찍는다. 정지는 되돌릴 수 없어 정지 장면은 테스트당 하나. 로켓처럼 순식간에 지나가는 탄은 `sim.step`을 먼저 세운다(`pauseSimWhen`).
- 눈으로 확인함: 목록·상세 초상화 3명, TOTEM 일직선 이끼 충격파, 골렘 솟아오름, ORBIT 포격 로켓 비행·낙하 표식·불길 구역, ALEMBIC 술병·큰 폭발·독 웅덩이. 정식 glb·스킨은 아직 없다.

## 8-2b. TUNER·BASTION·SPARK 모델·이펙트 (`src/render/battle/newFighterFx3.ts`)
- **모델**(`fighterModel.ts`): TUNER = 청록 재킷·흰 목도리·금빛 헤드폰·음파 무늬, 등에 큰 소리굽쇠 배낭(`makeTuningFork`)·오른손 작은 소리굽쇠 지팡이. BASTION = 강철 투구(주황 볏)·넓은 어깨 갑옷·주황 허리띠, 왼팔에 큰 원형 방패(동심 링·볼록 장식·못 8개), 몸집이 큼. SPARK = 검정·노랑·보라 작업복, 이마 위 고글, 삐죽 머리, 등에 코일 배낭·안테나·전선, 오른손 전극봉.
- **포탑 모델**(`dummyModel.ts`의 `buildSentryModel`, `buildDummyModel(behavior, sentry)`): 육각 받침 + 구리 코일 기둥 + 도는 포신 머리. `emerge()`는 받침 → 기둥 → 머리 순서로 0.5초 조립, `setTeamColor()`가 기둥 팀 링 색(우리 파랑 / 상대 빨강), `attack()`은 포신 반동. 연습장 turret 더미(ownerId 없음)는 기존 보라 모델 그대로.
- **이펙트 클래스** `NewFighterFx3`(BattleView가 `snapshot`/`applyEvents`/`frame`에서 호출만 한다; `active`는 테스트용 이펙트 수): `soundWave`(`melee` 사건의 `dir·range·spreadDeg`를 그대로 쓰는 부채꼴, 동심 호 3겹, 가장 바깥 호만 팀 색), `resonance`(1.0.14: `resonance` 사건의 시전 순간 짧은 초록 파동만, 몸 주변 반지름 1.4)·`buildFan`/`fanUpdate`(치유파 본체, 아래 설명), `healSparkle`(`heal` 사건 중 시전자가 TUNER인 것: 초록 링 + 카메라를 보는 십자), `pushMark`(밀리는 적), `shieldJab`(BASTION 3연타 호, 타마다 커짐), `syncGuard`·`guardFlash`·`dropUnit`(방패 오라 + 시전 순간 `shieldCast` 육각 링 3겹 확장·푸른 번쩍·불꽃, 돌진 없음: 유닛당 하나 재사용하는 육각 기둥 + 육각 링 3 + 모서리 6, 켜질 때 커지며 등장·꺼질 때 육각 조각 흩어짐·끝나기 0.6초 전 깜빡·피격 시 흰빛 번쩍), `buildOrb`·`orbAnim`·`orbTrail`·`muzzle`·`orbBurst`(SPARK 전기 구슬 탄과 포탑 탄. 연쇄 구체도 `chainHop` 뒤에 생기는 일반 투사체라 평타 구체와 같은 모양으로 그려지고 번개 줄기는 없다), `dashSplash`(BOULDER `dashTeleport`: 떠나는 자리 물 튀김 + 도착 자리 먼지), `sentryAssemble`·`deployMark`·`sentryBreak`(포탑 설치 표식·조립 불꽃·파괴 조각).
- **TUNER 치유파(1.0.14)**: `Projectile.fan`이 있는 투사체는 `BattleView.snapshot`이 `buildFan(spreadDeg)`로 만든다(부채꼴 120°, 로컬 +x가 `fan.dir`). 매 프레임 원점을 `fan.origin`에 두고 반지름 = 보간된 `pos`까지의 거리로 `fanUpdate`가 크기를 맞춘다(채움 + 굵은 파면 호 + 안쪽 동심 호 3겹, 사거리 쪽으로 갈수록 옅어짐). **항상 초록**(`#6dff9a`, 사용자 지시로 탄환 색 규칙 예외; 팀 구분은 발밑 팀 링), `depthTest: false`라 벽 너머까지 그려진다. 네트워크에서는 `pos`가 보간되므로 그대로 동작. 아군에게 닿으면 `heal` 사건의 초록 링·십자(`healSparkle`).
- **SPARK 포탑 교체(1.0.14)**: 수명이 없어 만료 표시는 없다. `turret` 사건 `replaced`이면 같은 개체가 새 자리로 옮겨지므로 직전 틱 위치에서 `sentryBreak`(스파크·조각)를 먼저 내고 새 자리에 `sentryAssemble`.
- **색 규칙**: 구슬·번개·방패 오라·링 테두리는 팀 색(우리 파랑 / 상대 빨강). **TUNER 치유파 본체는 예외로 항상 초록.** 청록(음파)·초록(치유)·흰 코어·하늘색 불꽃·먼지는 장식색이다.
- **함정**: `Object3D.lookAt`은 월드 행렬을 써서, 아직 장면에 안 붙은 객체에서는 `updateWorldMatrix(true, false)`를 먼저 부르지 않으면 방향이 틀어진다(번개 줄기가 안 보였던 원인).
- **정지 화면 확인**(`tests/new-fighters3.spec.ts`): 느린 화면에서는 프레임 하나가 0.2초를 넘기기도 해서 짧은 이펙트가 안 잡힌다. `armFreeze` 프레임 수를 1로 하거나 `nfx3.frame`의 dt를 줄여 먹인다.

## 8-2d. VELIKA 임시 모델·이펙트 (`fighterModel.ts` `buildVelika`, `src/render/battle/velikaFx.ts`)
- **모델**: 회색 장갑 + 하늘색 발광선(눈·이마·코어·허리·관절) + 양팔 기계식 블레이드 + 등 날개. 발광선은 `glowMat`(조명 안 받는 재질)로 만든다. `attack()`은 `swingT`(쓸어 베기), 선택 메서드 `FighterModel.setWallPose(on)`는 벽에 붙은 포즈(`BattleView`가 `hookAttachedUntilTick`으로 켬). 새 포즈·모션은 `update()`에서 팔 z 회전을 기본값으로 되돌리는 줄을 같이 넣는다(안 그러면 이전 모션이 남는다).
- **이펙트**: 사슬·잔상·발날 베기 궤적·W 선딜 범위(`sweepWarn`)·발차기 충격(`kickHit`)·8각형 영역·조준 표시는 모두 `VelikaFx` 한 클래스(`updateChains`/`syncCages`/`updateCages`/`slash`/`sweepWarn`/`kickHit`/`updateAim`). 사슬·영역은 **상태 기반**(Fighter·Cage 필드)이라 스냅샷을 놓쳐도 맞춰진다. `Sprite` 락 마크 텍스처는 캔버스로 직접 그린다. 자세한 내용은 `docs/16` §9-1.
- **W/Q 모션(사용자 지시)**: 양 다리 끝에 회색 발날(+하늘색 발광 모서리). W는 0.3초 선딜 동안 몸이 살짝 떠 뒤로 기울고 한쪽 다리를 들며(`setSweep(progress)`, `Fighter.sweep`로 판정), 판정 순간 발날로 아래로 쓸어내린다(`swing('sweep')`). 팔 휘두름은 없다. Q1/Q2는 대상 쪽을 보며 발차기(`swing('kick1'|'kick2')`, Q2가 더 크고 깡충 뜀). 치명타 표시는 KARIA와 같은 `pop-crit` 이미지 하나로 통일(VELIKA 전용 표시 없음).

## 8-2e. MITE·ARCADE 임시 모델·이펙트 (`fighterModel.ts` `buildMite`·`buildArcade`, `dummyModel.ts`, `miteFx.ts`·`arcadeFx.ts`)
- **MITE 모델**: 노랑 둥근 몸 + 강철 구 머리(빨간 띠·앞면 어두운 패널과 빨간 타이머 눈 2개·심지·깜빡이는 불꽃). 기본 머리 구는 숨기고(`head.children[0].visible = false`) 폭탄 머리를 `rig.head`에 단다. `Rig.animate(t)`(새 필드)가 심지 불꽃·눈 깜빡임을 돌린다. `FighterModel.setHeadless(on)`은 `Fighter.headless`일 때 `rig.head`를 통째로 숨기고(머리 없는 몸), `popHead()`는 `headRegrow`의 짧은 팝(0.35초, 1.3배까지 커졌다 제 크기로). 던지는 팔 동작은 `attack()`(`throwT`): 팔을 뒤로 젖혔다가 앞으로 뿌린다. 평타·궁극기 모두 `attack` 사건이라 모두에게 보인다.
- **ARCADE 모델**: 보라 기계 몸통(옆면 청록 줄·기울어진 조작판에 조이스틱·버튼 3개) + 머리 = 화면 달린 상자(짙은 화면에 청록 픽셀 얼굴, 위에 네온 간판). 화면·간판은 `glowMat`이고 `Rig.animate`로 깜빡인다.
- **궁극기 개체(`dummyModel.ts`)**: `buildHeadModel`(강철 구 + 빨간 띠 + 앞면 LCD 타이머 숫자(캔버스 텍스처, 1초마다 줄어듦) + 심지 불꽃, 이동하는 동안 앞으로 굴러간다 = `setMoving`) / `buildCabinetModel`(보라 기계: 화면 픽셀 얼굴·조작판·간판·옆 빛줄, `emerge()`는 위에서 떨어져 두 번 튕김). 둘 다 `teamRing`을 단다(`battleView`가 head·cabinet도 링 대상으로).
- **MITE 이펙트(`MiteFx`)**: 폭탄(`Mine`)은 **상태 기반**(`sim.mines`): 강철 폭탄 + 팀 색 윗불빛 + 바닥 접촉 원(반지름 = 판정 1.0, 옅은 채움 + 링 + 퍼지는 맥동 링). 날아오는 호는 `throwTick → landTick`(시작 위치는 `mineThrow.from`을 `throwFrom`이 기억), 착지하면 가동(원이 진해지고 깜빡임). 깜빡임은 소멸까지 남은 5초 → 0초로 2회/초 → 10회/초로 빨라진다. 색은 보는 사람 기준 아군 파랑/적 빨강. `mineBlast`: auto = 작은 회색 연기·불똥(피해 없음 연출), 접촉 = 불덩이·충격 링·불꽃·연기 + 약한 카메라 흔들림. 머리: `headBlast`(큰 불덩이·반경 1.5 충격 링·방사 선 12·불꽃 22·연기 + 흔들림), `headKilled`(터지지 않는 연기), `headThrown`(던진 자리 팝).
- **ARCADE 이펙트(`ArcadeFx`)**: 빛줄기 `buildBeam(color, radius, length, roll)` = 가는 직사각 조각 4개(꼬리 → 머리로 갈수록 보라빛 + 밝게, 굵기 0.65/0.9/1/0.8) + 흰 심지, 안쪽 그룹을 `roll`만큼 진행 축 둘레로 돌린다. 색은 팀 색(아군 파랑 → 보라, 적 빨강 → 분홍 보라). 총구 네모 불꽃, 맞으면 네모 파편. 기계 영역은 상태 기반(`syncAuras`: `behavior 'cabinet'` 개체마다 반경 3 보라 원 = 옅은 채움 + 가장자리 링 + 안쪽 링 + 도는 점선 링), `cabinetDeployed`는 퍼지는 파동, `cabinetBroken`은 파편·연기. 진화 `arcadeSpeed`는 몸 둘레를 오르는 라벤더 화살표 3개(`syncSpeed`).
- **영역 안 보라 틴트**: `Fighter.arcadeBuffed`이면 `EvolveFx.setBuff`가 몸 재질을 복제해 보라색을 32% 섞는다(BOULDER 격노와 같은 방식. 빛 재질 `MeshBasicMaterial`은 제외, 격노와 겹치면 격노 우선).

- **2.4.1 렌더 정렬 원칙**: 이펙트 치수는 데이터(`FIGHTERS`)·sim 필드(`Mine.radius`·`landTick`·`expireTick`, `Projectile.length`·`radius`, 사건의 `auraRadius`)에서 읽고 숫자를 코드에 쓰지 않는다. 그림의 기준점은 sim 좌표(`Projectile.pos` 중심, 촉 끝 = 중심 + radius). 상태가 따라다녀야 하는 예고(VELIKA W)는 시전자 보간 위치를 매 프레임 읽고, 끝 위치가 사건 시점에 정해지지 않는 것(VELIKA E2 잔상)은 끝난 뒤 실제 위치로 그린다. 느린 파이터의 걷기 주기는 `strideK`로 이동 속도에 비례. 기록: docs/15 §6-2, 16 §9-1c, 17 §9-2, 18 §7-2.

## 8-2c. SNARE 임시 모델·이펙트 (`fighterModel.ts` `buildSnare`, `src/render/battle/snareFx.ts`)
- **임시 도형 모델**: 녹색 몸 + 머리 뒤 깃털 5장(주황·녹·흰) + 주황 얼굴 칠 + 등에 눕혀 멘 큰 활·화살통. `Rig.bow`(`BowRig`: 등의 활/손에 든 활/`setPull`)가 있으면 `attack()`이 반동 대신 `SNARE_DRAW` 시간표로 활을 바꿔 들고 시위를 당긴다(부채꼴 3발 0/0.133/0.267초에 한 발씩 놓음). 다른 파이터에도 `rig.bow`를 쓰면 같은 방식으로 쓸 수 있다.
- **함정**: 등에 멘 활은 활 평면이 등과 나란해야 한다(처음에 평면을 y-z로 세웠더니 활 끝이 몸 앞으로 튀어나왔다). 짧은 팔(armLen 0.3)로는 활을 멀리 뻗을 수 없어 활을 쥔 손 위치(`handL`)에 맞춰 매 프레임 위치를 계산한다.
- 이펙트·덫 렌더는 docs/15 §6-1. 눈으로 확인함: 목록·상세(앞·뒤·옆), 화살 3발, 덫 아군 표시·깜빡임·폭발, 조준 표시. 정식 glb·스킨은 아직 없다.

## 8-3. 번개 코드 이펙트 (ZEUS ORBIT, `src/render/battle/thunderFx.ts`)
- `SkinEffects.theme: 'thunder'`면 BattleView가 ORBIT 이펙트를 `ThunderFx`로 바꾼다(이미지 파일 없음). 쏜 사람의 스킨(`skinFx(ownerId)`) 기준.
- 번개창(기본 공격): 앞이 뾰족한 흰 코어+팀 색 밝은 빛줄기 창 + 뒤로 지그재그 번개 줄기(십자 리본 `Bolt`, 0.05초마다 모양을 다시 굴림) + 곁가지. 지나온 길엔 짧은 번쩍임. 적중·벽 `spearBlast`.
- 전기장: `Zone.fire` 소유자 스킨이 thunder면 `buildField`(FirePool과 같은 인터페이스, `userData.kind === 'thunder'`). 판정 반경 지름의 팀 색 테두리 + 바닥 번개 4줄 + 솟는 번개 3줄, 끝나기 0.5초 전부터 잦아듦.
- 궁극기: `buildStrikeRocket`의 `style` 인자로 비행체를 번개창으로 바꿔 기존 비행 타이밍 재사용, 낙하 표식에 번개 문양(`addMarkerGlyph`), 폭발은 `strikeBlast`(하늘에서 내리꽂는 번개 기둥 + 바닥 번개 가지 + 팀 색 링). 피격은 `thunderHit`.
- 색 규칙: 팀 색을 밝게 + 흰 코어만(노랑·보라 없음). 성능: 지오메트리 공유, 재질은 (색, 불투명도) 캐시, 번개는 24꼭짓점 리본.
- 눈으로 확인함(`tests/zeus.spec.ts` 정지 화면): 창 비행, 전기장, 포격 표식 문양·창 비행·폭발, 피격 불꽃.

## 8-4. 불꽃 코드 이펙트 (HIGH NOON VOLLEY, `src/render/battle/emberFx.ts`)
- `SkinEffects.theme: 'ember'` + 쏜 파이터가 VOLLEY면 BattleView가 기본 공격·궁극기(둘 다 `burst`) 탄을 `EmberFx`로 바꾼다(`ShotVisual.ember`). 쏜 사람의 스킨(`skinFx(ownerId)`) 기준.
- **불꽃탄**(`buildBullet`): 흰·옅은 주황 코어 + 팀 색 밝은 껍질 + 팀 색 발광 + 뒤로 끌리는 팀 색 꼬리(안쪽 밝게). 궁극기(Overdrive 12발)는 1.45배 굵고 꼬리가 길며 팀 색 열기 잔상 꼬리가 한 겹 더 붙는다("붉은 열기"가 아니라 팀 색: 우리 팀이면 파랑이어야 하므로). 날아가며 지나온 길 0.45타일마다 불티(`trailSpark`, 프레임 수와 상관없음)가 뒤로 흩날린다. 판정 반지름에 맞춘 확대는 건너뛴다.
- **총구 불꽃**(`muzzleFlash`, 탄이 생길 때마다 몸 앞 0.42타일): 별 모양 원뿔 5개 + 구, 0.18초. 몸에 가려지지 않게 `depthTest: false`. **화약 연기**(`gunSmoke`)는 `attack` 사건마다 몸 옆에서 회색 조각 3~5개가 0.6~0.85초 피어올라 사라진다. 궁극기는 발밑 열기 링(`heatRing`, 팀 색)이 더 번진다.
- **피격**(`emberHit`, `hit` 사건): 번쩍임 + 불티 10~14알 + 팀 색 링. 쏜 사람의 팀 색(적에게는 빨강). 탄이 벽에 닿으면(`projectileEnd` reason `wall`) `wallEmbers` 불씨. 관통 궁극기는 `hit` 사건마다 불티가 튄다.
- **색 규칙**: 발광·테두리·꼬리 주색은 호출하는 쪽이 넘기는 팀 색(우리 파랑 `#1e63f0` / 상대 빨강 `#e01b2b`). 코어의 흰·옅은 주황, 작은 불티(흰·옅은 주황 `#ffc27a`·팀 색 밝은색)와 회색 연기만 장식색이다.
- **성능**: 지오메트리(구·원뿔·사면체·링)는 하나씩 공유, 재질은 (색, 불투명도, onTop)별 캐시, **불티는 200개 고정 풀·연기는 20개 고정 풀**을 돌려 쓴다(풀이 차면 가장 오래된 것을 다시 쓴다). 발사체 하나 = 메쉬 5~6개.
- 눈으로 확인함(`tests/volley-skin.spec.ts`, 정지 화면 + 2배 해상도로 따로 확인): 기본 공격 불꽃탄(흰 코어 + 파란 발광·꼬리), 궁극기 12발 사슬(굵은 탄 + 열기 꼬리), 피격 불티(적에게 빨강), 총구 섬광·화약 연기. 저사양(swiftshader 7fps)에서는 총구 섬광(0.18초)이 한두 프레임이라 일반 정지 화면에는 거의 안 잡힌다.

## 9. 새 파이터를 넣는 순서 (체크리스트)
1. `src/data/fighters.ts`: `FighterId`·`Role`(필요 시)·항목. `docs/01-core-mechanics.md`의 캐릭터 표를 같이 고친다.
2. `src/ui/widgets.ts`의 `ROLE_ICON`(역할 아이콘)과 `accountApi.ts`의 오프라인 기본 진행도(현재 하드코딩 목록이라 **직접 추가**해야 한다).
3. 새 공격 종류가 필요하면 `src/game/sim.ts`(`shotSpec`)와 단위 테스트.
4. 기본 모델 빌더 + `BUILDERS` 등록.
5. 캐릭터 목록 화면은 6열이고 12장을 넘으면 **세로 스크롤**(`attachDragScroll`, 헤더 고정)이다. 카드 개수가 달라져도 레이아웃은 그대로 두고 `tests/new-fighters.spec.ts`의 전체 카드 화면 안 검사만 확인한다.
6. 테스트: 단위 테스트, `tests/phase1.spec.ts`의 캐릭터 수·이름 순서·상세 화면 화살표 순서, `npm run check`.
7. 화면 스크린샷으로 목록·상세·전투를 직접 본다.

- **ALEMBIC 연출(술 + 독)**: 병 = 반투명 유리(몸통 구 + 긴 목 + 입술 테 + 코르크 + 반짝임) 안에 팀 색 액체(`buildFlask`; 껍데기 Mesh의 `userData.anim`이 출렁임·표면 기울기·기포, `userData.flash`가 착탄 깜빡임). 폭발 `flaskBlast` = 독 물보라 + 팀 색 링 + 유리 파편 + 술방울(팀 색·보라·독초록) + 독 연기 기둥(궁극기는 더 크고 많다). 웅덩이 `buildPoisonPool` = 일렁이는 가장자리의 보라·독초록 액체(판정 반경 안쪽 0.86~0.97에서만 출렁) + 정확한 판정 반경의 팀 색 테두리·안쪽 팀 색 띠 + 부풀다 터지는 거품 + 피어오르는 독 연기 가닥, 끝나기 0.5초 전부터 잦아듦.

## 10. 뼈대 있는(skinned) glb — ORBIT ZEUS (`tools/zeus-rig/`)
- Meshy 자동 리깅은 가중치가 망가져 있어 쓰지 않고, **직접 뼈대·가중치를 붙이는 스크립트**(`tools/zeus-rig/build.mjs`, 사용법·가중치 규칙은 그 폴더 README)로 `public/models/orbit_zeus.glb`(약 0.69MB, 정점 22k, 뼈 17개: Hips/Spine/Chest/Neck/Head, UpperArm·ForeArm·Hand ×2, UpperLeg·LowerLeg·Foot ×2)를 만든다.
- 기본 자세는 A자(위팔 60°·팔꿈치 12°로 내림), 키 1.7·발바닥 y=0·정면 +z·왼쪽 +x, 뼈 회전은 모두 단위(rest). 로더 연결은 §3(뼈대 있는 glb), 스킨은 `orbit_zeus`(미출시).
- 확인함(임시 three.js 뷰어, 정면·옆·3/4): 걷기 ±35°/±25°, 오른팔 앞으로 90°, 허리 숙임, 앉기, 팔 들기에서 치마·천이 찢어지지 않음. 남은 결함: 팔 들 때 소매에서 늘어진 천이 가는 줄로 늘어남, 뒤 천이 뒷다리와 함께 올라가 옆으로 뻗음(LBS 한계).

### VOLLEY HIGH NOON (`public/models/volley_ember.glb`, 같은 스크립트 `--config volley.json`)
- 원본: Meshy `Ember Requiem Watcher` texture.glb(정점 230,639, T자, 텍스처 2048 3장, 몸 중심 원점, 정면 +z). 삼각 모자·왼쪽 어깨 가시 갑옷·오른쪽 천 견갑·해진 긴 코트(자락이 넓게 퍼짐)·허리 권총·칼집. 모델 왼쪽 = +x.
- `build.mjs`를 **설정 JSON 방식**으로 일반화(`zeus.json`/`volley.json`). ZEUS를 새 스크립트로 다시 만들면 커밋된 파일과 바이트까지 같다(확인함).
- 결과: **0.83MB**(872,664바이트), 정점 28,402 / 삼각형 29,588(비율 0.085), baseColor webp 1024 + normal webp 512, 뼈 17개(이름 ZEUS와 동일 -> `boneMotion.ts` 그대로 동작).
- 관절(정규화 좌표, 왼쪽 +x, 엉덩이 이동 전; 모양에서 직접 찾음): Hips y1.00, Spine 1.12, Chest 1.33, Neck 1.43, Head 1.50(z 0.18~0.20); UpperArm x0.233 y1.366, ForeArm x0.448, Hand x0.654, 끝 x0.852; UpperLeg (0.10, 0.92), LowerLeg (0.13, 0.52), Foot (0.15, 0.13), 발끝 (0.155, 0.03, 0.34). 사타구니는 y≈0.80(가운데 정점이 비는 구간이 끝나는 곳). 점·뼈 선을 정면/옆면에 겹쳐 확인함.
- 자세: A자(위팔 55° 내림, 팔꿈치 12°). 55°에서 가시 어깨 갑옷이 머리·모자·몸통과 겹치지 않고 손끝이 코트 자락 가장자리에 걸치지 않는다(65°까지 올리면 손이 코트에 파묻힌다 -> 쓰지 않음). 견갑은 팔 가중치에 포함. 코트는 ZEUS와 같은 규칙(허리 Hips -> 아래로 다리 비중 최대 65%). 허리 소품(권총·칼집)은 코트 규칙대로 Hips 위주로 붙는다. 모자는 Head.
- 확인함(임시 three.js 뷰어, 정면·옆·3/4): 걷기 A·B(다리 ±35°·팔 ±25°), 무릎 굽힘 걷기, 공격(UpperArm_R -90°), 허리 숙임(Spine 35°+Chest 20°)에서 찢어지거나 가는 줄로 늘어나는 곳 없음.
- 남은 결함: 무릎을 크게 굽힌 뒤다리 쪽 코트 자락 끝이 작은 뾰족한 조각으로 늘어난다(LBS 한계), 공격 때 오른쪽 천 견갑이 약간 구겨진다. - **스킨 연결(했음)**: `volley_ember`(HIGH NOON VOLLEY, 전설 1000다이아, `effects.theme: 'ember'`, **`released: false` 미출시·관리자 전용**, `src/data/skins.ts`). 로더·뼈 모션은 ZEUS 코드를 그대로 쓴다(`glbFighter.ts`·`boneMotion.ts` 변경 없음). 공격 모션(오른팔 앞 90° + 팔 모으기)이 총잡이에도 어색하지 않아 파이터별 변형은 두지 않았다(눈으로 확인함: 오른팔이 앞으로 올라가고 코트가 찢어지지 않는다). 승리·선택(`celebrate`)은 기존과 같다. 이펙트는 §8-4.
- **상세 화면 뒷모습 원인과 수정**: `fighterDetail.ts`의 `ShowcaseView`가 `returnToBase: false`라 모델이 **계속 천천히 돌았다**(0.35rad/s, 약 18초에 한 바퀴). 화면에 들어온 시점·스크린샷을 찍는 시점에 따라 뒷모습이 나왔고(같은 키 모델은 `setFighter`가 yaw를 다시 안 맞춰 다시 들어와도 돌던 각도 그대로), 코트·망토가 큰 ZEUS·VOLLEY 스킨에서 눈에 띄었다. 수정: 상세 화면도 로비처럼 `returnToBase: true`(손을 떼면 정면 기본 각도로 돌아옴) + `onShow`에서 `ShowcaseView.faceFront()`로 정면에 즉시 세운다. 모델 방향(+z 정면) 자체는 문제가 없었다.
