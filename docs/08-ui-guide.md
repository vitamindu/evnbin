# 08 UI 가이드 (모양·구조를 통일하기)

새 화면·팝업을 만들 때 **기존 화면 하나(예: `src/ui/screens/shop.ts`, `fighters.ts`)를 열어 같은 방식으로** 만든다. 새 스타일을 발명하지 않는다.

## 1. 좌표·기기
- 모든 크기는 **1280×800 설계 좌표(px)**. `#ui`가 화면에 맞게 `scale()`한다. `rem`/`vw` 같은 상대 단위를 쓰지 않는다.
- 화면 비율이 다르면 무대가 늘어나므로 **모서리 요소는 실제 화면 모서리에 붙는다.** 1280×712(주소창이 보이는 짧은 화면)에서도 버튼이 안 잘려야 한다(E2E `T-13`).
- 세로로 들면 "기기를 돌려 주세요" 안내가 전체를 덮는다. 세로 레이아웃은 만들지 않는다.
- **터치 전용 설계**: hover 없음, 드래그로 화면이 밀리지 않게 `touch-action: none`(전역). 누르는 곳은 손가락으로 누르기 쉬운 크기로 만든다(기존 버튼은 뒤로 84×62, 카드는 200px대, 작은 칩도 100px 높이쯤). 가로로 긴 목록은 `overflow-x: auto`로 손가락으로 넘긴다(상점 `shop-strip`, 스크롤바는 숨김). 온라인 방의 파이터 선택은 화면보다 목록이 길 수 있으므로 패널 안에서 세로 드래그 스크롤을 지원한다. `attachDrag`는 캐릭터 모델을 돌리는 드래그용이다(로비·캐릭터 상세).

## 2. 모양 (카툰 스타일)
- **굵은 어두운 외곽선(`var(--ink)` 3px) + 단단한 그림자(번지지 않는 `0 4px 0 var(--ink)`) + 둥근 모서리(16~20px)**. 번지는 그림자, 얇은 선, 각진 모서리를 쓰지 않는다.
- 글꼴은 `--font`(Lilita One + 한글 Do Hyeon). **글자는 `.t-outline`(검은 외곽선)** 으로 쓰고, 외곽선 두께는 `--o`(보통 2px, 큰 글자 3px).
- 색은 `main.css`의 변수만 쓴다: `--ink`(외곽선), `--navy-950~600`(배경), `--panel`(패널 바탕), `--cyan`, `--orange`, `--yellow`, `--green`, `--red`, `--muted`. 새 색이 필요하면 변수로 추가하고 이 문서에 적는다.
- **버튼 색 규칙**: 보통 = 파랑 그라데이션(`#3b4fb8→#24318a`), 주 행동(시작·선택) = 주황(`#ffc04d→#f0620a`), 완료·선택됨 = 초록, 취소·뒤로 = 파랑 `btn-back`. 패널 = `.panel`(어두운 남색 + 안쪽 옅은 선).
- 팀 색: **우리 = 파랑(`is-blue`), 상대 = 빨강(`is-red`)**. 캐릭터 색으로 팀을 구분하지 않는다(보는 사람 기준).
- 등급 색: 서사 = 보라 그라데이션(`#c77dff→#8a3ad1`), 전설 = 금색(`#ffe27a→#f0a21a`) + 은은한 빛. 라벨은 "서사/전설".
- 재화: 코인 = 금색 동전 아이콘, 다이아 = 하늘색 보석 아이콘. 가격 버튼은 `아이콘 + 숫자`.

## 3. 만드는 방법 (공용 도구)
- DOM은 `src/core/dom.ts`의 `el(태그, 클래스, 자식)`로, 글자는 `txt(문자, 클래스)`로 만든다(`innerHTML` 금지).
- 버튼은 `button(클래스, 자식, 동작, 소리)`(`src/ui/widgets.ts`): 탭 판정(8px 미만 이동·250ms 이내)과 효과음(`tap`/`back`/`select`)이 들어 있다. `<button>`을 직접 만들거나 `click`을 쓰지 않는다.
- 공용 위젯: `header(제목, 뒤로, 오른쪽)`(모든 화면 맨 위), `currencyBar`(코인·다이아; 누르면 상점), `roleChip`, `iconEl(이름)`. 아이콘은 `src/ui/icons.ts`의 `ICONS`에 SVG를 추가한다(외부 이미지 파일 금지).
- 화면 = `createXxxScreen(ctx): Screen`(`{ el, bg, onShow, onHide }`)을 만들고 `main.ts`에서 `screens.show`로 연결한다. 팝업 = `src/ui/overlays/`에서 `ctx.overlayLayer`에 붙인다. 바깥을 누르면 닫는다.
- 알림은 `toast(문자)`. 다이아·코인을 쓰는 구매는 **한 번 더 묻는 확인창**(`confirm-panel`, 상점의 `shop-confirm` 참고)을 쓴다. 오류는 `accountErrorText`로 한국어 안내.
- 프로필·설정은 `state/profile.ts`(`getProfile`, `onProfileChange`로 다시 그리기). 화면은 프로필이 바뀌면 스스로 다시 그린다.
- CSS는 `src/styles/main.css`(공통·로비·목록), `online.css`(온라인), `battle.css`(전투 HUD). 클래스 이름은 화면 접두어(`shop-`, `rk-`, `rs-`)를 쓴다.

## 4. 글 쓰는 방법
- 화면의 모든 글은 **한국어**, 짧게(버튼은 2~6글자). 캐릭터·스킨·공격 이름은 영어 대문자 그대로(RIVET, Shadow Step).
- 숫자는 `toLocaleString('en-US')`로 천 단위 쉼표(코인 1,500).
- 안내·오류는 존댓말 한 문장("다이아가 부족해요").

## 5. 전투 화면 (집중을 방해하지 않는다)
- **시점 규칙: 내 팀은 항상 화면 아래쪽.** 맵은 팀 0(A)이 아래, 팀 1(Z)이 위에 스폰한다. 팀 1이면(내 팀 스폰 평균이 맵 위쪽 절반) `BattleView.flipped`가 켜지고 카메라가 맵 중심 기준 yaw π로 반대편에서 본다(조명 방향·BASTION 십자 이펙트도 같이 돌림). 판정은 `grid.teamSpawns[내 팀]`이라 모든 맵·모드에 공통이다. `toDesign`/`unitToDesign`/`groundAtDesign`은 카메라 투영·레이캐스트라 그대로 맞고, HUD·피해 숫자·말풍선은 화면 좌표라 영향 없음. **화면 방향 입력은 `BattleView.screenToWorld(v)` 한 곳으로 세계 방향으로 바꾼다**(이동 스틱·키보드·공격/궁극기/스킬 스틱·조준 표시). 마우스 클릭 조준은 `groundAtDesign`(이미 세계 좌표)이라 변환하지 않는다. 서버·Sim은 그대로다(순수 클라이언트 시점). 테스트: `tests/viewpoint.spec.ts`.
- 점수판은 **왼쪽 위 나가기 버튼 옆에 작게**, 모든 모드 공통(`battle.css`). 화면 가운데·위에 큰 점수판을 두지 않는다.
- 이름은 체력바 위, **체력 숫자는 바 안**. KO 알림(kill feed)은 모든 모드에서 `hit.killed` 사건으로.
- 조작 UI(스틱·공격·궁극기)는 손가락이 가리는 위치를 피해서 모서리 쪽에 둔다. 새 HUD 요소는 기존 위치와 겹치는지 스크린샷으로 먼저 본다.
- 탄환·폭탄·스킨 이펙트는 팀 색(우리 파랑/상대 빨강).
- 소환물(TOTEM 골렘)도 머리 위 체력 막대를 단다: 이름 '골렘', 소환자 팀 기준 아군 초록 / 적 빨강(`hud.ts`의 `headOf`로 키가 큰 유닛은 막대를 더 높이 붙인다). 발밑 팀 링도 같다.
- 조준 표시(`BattleView.aimShape`)는 스틱을 끌 때 데이터의 `kind`에 맞는 범위·모양을 바닥에 반투명으로 깐다(기본 흰색, 궁극기 노랑, 불투명도 0.36). 아래 §조준 표시 규칙을 지킨다.

- **BASTION 방패 상태**(`Fighter.damageReduceUntilTick > tick`)는 몸 주위 육각 오라(`newFighterFx3.ts`)와, 체력 막대 오른쪽의 작은 방패 아이콘(`.ub-guard`, `icons.ts`의 `shield`)으로 보인다. SPARK 포탑(`behavior === 'turret' && ownerId !== undefined`)은 이름 '포탑'·머리 위 막대(아군 초록 / 적 빨강)·발밑 팀 링을 달고, 연습장 turret 더미는 그대로다. 피해 숫자는 나와 관련된 것만 뜨고 내가 준 치유(`heal`의 `sourceId`)도 뜬다.

### 조준 표시 규칙 (누락 방지)
- `AttackKind`/`SuperKind`마다 `aimShape`의 `switch (kind)`에 **반드시 한 줄(case)** 이 있어야 한다. 새 kind를 `src/data/fighters.ts`에 추가하면 `aimShape`도 같이 고친다. (`zone`이 빠져 SHARD 궁극기만 범위가 안 보인 적이 있다. 이번 패치에서 고침.)
- 모양 표: `spread`·`melee` = 부채꼴(`spreadDeg`) · `burst`/`dash` = 직선(길이 `range`, 폭은 `projectileRadius`×2, 없으면 0.35, dash 0.9) · `shockwave` = 폭×거리 직사각형 · `chain`·`steal` = 가는 직선 · `radial` = 내 주변 원 · `lob` = 지점 원(`aoeRadius`, 웅덩이 반지름 링 포함) · `zone` = 지점 원(`zone.radius`) · `leap` = 지점 작은 원 · `summon` = 소환 위치 원 + 길 · `barrage` = 흩어짐 원 + 낙하 점 · `wave` = TUNER 치유파: 데이터 각도(120°)·사거리 7의 큰 초록 부채꼴 · `burst`+`burstFan`(SNARE) = 방향선 3개(-22.5°/0°/+22.5°) · `trap`(SNARE) = 조준 지점(최대 6.0) 중심 정삼각형 꼭짓점 3곳의 덫 크기 점 · `guard` = **즉발이라 조준 모양 없음** · `turret` = 설치 위치(앞 `spawnDist`) 원 + 그 자리 중심의 사거리 옅은 링. 
- **즉발 궁극기**(`guard`, BASTION 방패): 조준이 필요 없으므로 입력 계층(`src/ui/battle/input.ts` `onDown`)이 궁극기 버튼을 **누르는 순간** 바로 발동한다(스틱·조준 표시 없음). 새 즉발 종류를 만들면 `onDown`의 조건과 `tests/aim-coverage.spec.ts`의 `INSTANT` 집합에 추가한다.
- 지점 조준(`lob`·`zone`·`barrage`·`leap`)은 sim과 같은 최소 거리를 쓴다: 던지기(lob·MITE 폭탄·ORBIT 포격) `LOB_MIN_DIST` = 0.2타일(패치 2.5.0), 지대 `ZONE_MIN_DIST` = 1타일, CHAINER 사슬 `CHAIN_SLAM_MIN_DIST` = 1타일(`aimShape`가 `userData.srcKind`·`slam`으로 구분).
- 2.12.0 종류(도형은 `workshopFx.ts`): `quake` = 내 주위 원 · `roll` = 포물선 점 + 착지 폭발 원 + 구르는 길(진화하면 바깥 원) · `parallelWidth` = 나란한 폭의 띠 · `converge` = 조준 거리에서 모이는 세 줄 · `wall` = 실제로 설 칸 3개(격자에 맞춤) · `gale` = 폭 4칸 띠 · `bird` = 처음 날아갈 방향 직선 · `upgrade`가 있는 `leap`(COG) = 내려찍는 반경 원 · `drum` = 즉발이라 없음.
- BEACON: 새를 조종하는 동안 화면은 새를 따라가고 궁극기 버튼이 `.is-detonate`(게이지와 상관없이 누르는 순간 폭발). COG 단계: 평타 버튼 링 3칸(`.is-cog`) + 발밑 호 3칸.
- 방어선: switch에서 아무것도 못 그렸으면(미등록 kind) 사거리 직선이라도 그린다. 그래도 새 kind는 모양을 직접 정의한다.
- 테스트 `tests/aim-coverage.spec.ts`가 **모든 파이터의 기본 공격·궁극기**에 대해 `setAim`으로 조준을 켜고 `aimRoot`에 보이는 메시(크기 > 0)가 생기는지 검사한다(즉발 궁극기 `INSTANT`는 반대로 모양이 없어야 한다). 새 파이터를 넣으면 목록은 `FIGHTERS`에서 자동으로 따라온다.

### 전투 스킬 버튼 (KARIA, `sticks.ts`)
- 스킬 버튼은 파이터마다 모양이 다르다: CHAINER = 사슬 아이콘 + 단계 태그(E1/E2/W), **KARIA = 가운데 현재 원소 아이콘(물방울/잎/바위, 없으면 빈 칸) + 가장자리 7초 쿨타임 링 + 남은 초 숫자 태그**(`.is-element`, 링 `.skill-ring`, 원소는 `data-element`). 준비되면 링이 금색으로 꽉 차고 태그가 사라진다.
- KARIA 스킬 조준(`AimSpec.which: 'skill'`): 7타일 원형 목표 + ±10° 얇은 선 2개. 적이 ±10°·3.45타일 안에 잡히면(E) 원을 숨기고 그 적을 금색 외곽선·발밑 고리로 강조, 아니면(W) 원 위에 그 칸의 원소 문양, 바닥이면 빨간 ×(취소). Q 조준은 3×1.35, R 조준은 3.5×5 직사각형.
- 공을 들고 있으면 스킬 버튼은 숨긴다(CHAINER와 같음).

### 전투 스킬 버튼 (VELIKA, `sticks.ts`·`input.ts`)
- E 버튼(`.is-hook`, 하늘색): 갈고리 아이콘 + 7초 쿨다운 링 + 단계 태그(`E1` 준비 / `…` 비행·끌림 / `E2 남은초` 벽에 붙음 + 노란 점등 / 쿨다운 남은 초). 평타 버튼 둘레: 강화 평타 5초 남은 시간 링(`.empower-ring`) + 남은 횟수 점(`.empower-dot`, 최대 2) + `Q1`/`Q2` 태그(`.stick-q`), R 직후에는 `.is-cage-q2`(Q2 노랑 맥동·테두리 빛). `AimStickView.setEmpower`·`setSkillIcon`.
- 조준 표시: 평타(W) 부채꼴(3.0칸·120°) + 바깥 고리(2.2칸~) 구분선 / 강화 평타(Q1/Q2) = 부채꼴 없이 몸 가장자리 0.5칸 안 **가장 가까운 적 1명**만 링+락 마크로 강조(없으면 표시 없음, 공격 버튼이 살짝 어두워짐 `.is-no-target`) / E1 직선 4 / E2 직선 2(+적 있으면 4까지 점선) / R 드래그 지점 원(락온 반경 2.0, 사거리 3). 모든 값은 데이터에서 읽는다 + 락온 후보 강조·락 마크. 전용 도형은 `VelikaFx.aimGroup`(BattleView `aimShapes`가 아님) — `tests/aim-coverage.spec.ts`가 VELIKA는 이쪽을 읽는다.
- 치명타 표시: 공격자와 상관없이 `hit.crit`이면 기존 `effects/crit.webp`(`.pop-crit`) 하나만 쓴다(KARIA·VELIKA 공통, VELIKA 전용 표시 삭제). R 락 마크(자물쇠)는 이전의 약 57% 크기.
- W 선딜 범위(`velikaSweepWarn`): 0.3초 동안 시전자를 따라다니며(방향 고정) 아군·적 모두에게 부채꼴 + 외곽 고리 구분선이 보이고 안쪽부터 차오르며 깜빡인다. 보는 사람 기준 아군=파랑, 적=빨강.
- 진화 ORBIT 강력 로켓 게이지: 평타 버튼 둘레 `.heavy-ring`(충전 비율로 차오름, 장전되면 가득 + 밝은 금색 맥동 + `READY` 태그 `.stick-ready`), 월드에서는 발밑 호(`evolveFx.ts`의 `orbit-gauge`, 본인·아군·적 모두 보임, 장전 시 주황 맥동). 진화하지 않은 ORBIT에는 없다. 조준선은 장전 시 폭 1.5배.

### 전투 버튼·표시 (MITE·ARCADE)
- 조준 표시: MITE 평타 = 던지는 지점(스틱 비율 × 사거리, 최소 0.2칸)에 정삼각형(한 변 1.0, 패치 2.5.0) 꼭짓점 3곳의 접촉 원(반지름 0.5) + 폭탄 자리 점(`aimShape`의 `mine`). MITE 궁극기는 **즉발**(`INSTANT_SUPER = guard·head·drum`): 버튼을 누르는 순간 던지므로 조준 표시가 없다(`tests/aim-coverage.spec.ts`의 `INSTANT`에 `super:head`). ARCADE 평타 = 폭 0.26·길이 7.5 직선, 궁극기 = 지점(스틱 비율 × 5칸) 기계 자리 + 반경 3 보라 원(`cabinet`).
- MITE 머리 없음: `Fighter.headless`인 동안 궁극기 버튼은 `.is-headless`(흑백으로 흐림 + 태그 `머리 없음`)이고 눌러도 흔들리며 발동하지 않는다(게이지는 계속 찬다. CHAINER가 복사한 머리는 본체가 `headless`가 아니므로 해당 없음).
- 소환물 체력 막대: 머리(`behavior 'head'`, 이름 `머리`, 높이 1.0)·기계(`cabinet`, 이름 `기계`, 높이 1.95)도 골렘·포탑처럼 소환자 팀 기준 아군 초록/적 빨강 이름표와 체력 막대(`hud.ts`의 `summonName`·`headOf`).
- 기계 영역: 바닥 반경 2.5 보라 원은 팀과 상관없이 모두에게 보인다. 영역 안 아군은 살짝 보라색, 진화하면 아군 몸 둘레에 위로 오르는 작은 화살표.

## 6. 테스트를 위한 약속
- E2E는 **클래스 이름과 `data-*` 속성**을 쓴다(`data-fighter`, `data-item`, `data-btn`, `data-mode`, `.fcard`, `.shop-card`, `.btn-play` …). 이름을 바꾸면 테스트도 같이 고친다. 새 요소에는 의미 있는 클래스·`data-*`를 붙인다.
- 애니메이션 중 탭은 무시될 수 있다. 테스트는 `getAnimations().finished`를 기다린다.
- 화면을 바꾸면: ① 1280×800과 1280×712에서 요소가 화면 안에 들어오는지(`boundingBox`) ② 스크린샷으로 눈으로 확인 ③ 관련 E2E 실행(먼저 `npm run build`).
- 카드 개수·순서를 세는 테스트(`phase1.spec.ts`, `shop.spec.ts`, `ranking.spec.ts`)는 캐릭터·상품·등급을 추가할 때 깨진다. 같이 고친다.

## 7. 자주 하는 실수
- 캐릭터 목록은 6열이다. 12장(2줄)을 넘으면 800px를 넘으므로 **헤더·보유 수는 고정하고 `.fighter-grid`만 세로로 스크롤**한다(`touch-action: none` + `attachDragScroll`, 캐릭터 고르기 팝업과 같은 직접 처리; 6px 넘게 끌면 스크롤, 끝난 직후 클릭은 막는다). 테스트는 `scrollIntoViewIfNeeded` 뒤 카드가 y 120~800 안에 있는지 본다.
- 능력치 막대(`fighterDetail.ts`)는 기준값(`STAT_MAX`)과 실제 파이터 중 큰 값을 100%로 삼고 `min(100%)`로 막는다. 신규 파이터가 기준값을 넘어도 막대가 넘치지 않는다.
- 역할 칩 아이콘은 `ROLE_ICON`(`summoner` = 새싹 돋은 돌 `summon`, ALEMBIC은 id로 `flask`). 새 아이콘은 `icons.ts`에 직접 그린 SVG로 추가한다.
- 큰 이미지를 DOM `img`로 그냥 쓰면 부팅이 느려진다. 초상화처럼 미리 그려서(`data:` URL) 재사용한다.
- 번역 안 된 영어 문장, 이모지 아이콘, 외부 CDN 글꼴·이미지는 쓰지 않는다(오프라인 PWA).
