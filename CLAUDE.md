# FIGHT GUYS — 작업 규칙

탑다운 3대3 팀 슈터 장르의 웹 게임(이름은 임시, `src/config.ts`의 `GAME_TITLE`). 설계 문서는 `docs/`에 있고, 작업 전에 관련 문서를 먼저 읽는다.

## 반드시 지킬 것
- **가능하면 오리지널로 만든다(완화됨).** 다른 게임의 **이름·캐릭터 외형·아트·사운드·UI 디자인·고유 명칭·원본 에셋은 그대로 가져다 쓰지 않는다**(공개 배포되므로). 다른 게임에서 영감을 받은 **메커니즘·스킬 구성·수치 아이디어는 허용**하며, 사용자가 직접 제공한 에셋(glb 등)도 쓸 수 있다. 사용자가 다른 게임을 기반으로 한 기획을 주면 이름·외형·고유 설정은 새로 짓고, 달라진 점을 명세 맨 위에 적는다.
- **대상 기기: Galaxy Tab S9 FE+** (2560×1600, 16:10 가로, 90Hz). UI는 1280×800 설계 좌표로 만든다.
- **APK 불가 → 웹 + PWA.** 브라우저 정책(첫 터치 전 소리 불가, 전체화면은 터치 안에서만)을 지킨다.
- **3D(Three.js), 로직은 평면.** 2단계부터 게임 로직은 `src/game/`에 DOM·Three.js 없이 작성한다(서버와 공유).
- 수치를 바꾸면 `docs/`와 `src/data/`를 같이 고친다.
- **탄환 색 규칙:** 보는 사람 기준으로 우리 팀 탄환은 무조건 파란색, 상대 팀 탄환은 무조건 빨간색(캐릭터별 색 금지). 폭탄도 같다. **예외(사용자 허락): KARIA는 원소 색을 쓴다**(`docs/12-karia-spec.md` §9).

## 맵 만들 때
- **한 칸짜리 외톨이 벽과 한 칸 폭 통로를 두지 않는다**(사용자 지시). 벽(`#`·`X`)은 이어진 덩어리가 2칸 이상이어야 하고, 벽과 벽(테두리 포함) 사이 통로는 2칸 이상 벌린다. 한 칸 벽이 필요해 보이면 이웃 벽과 이어 버린다. 새 맵은 `tests/unit/world/map-rules.test.ts`의 `RULE_MAPS`에 넣는다(기존 맵은 대상 아님).
- **새 맵을 만들면 탑뷰 이미지를 사용자에게 보낸다**(사용자 지시). `node tools/map-preview.mjs <맵 id>`로 `docs/maps/<id>.png`를 만들고(아래 파랑 팀, 위 빨강 팀, 골대·공·크리스탈 표시), 커밋하고 `SendUserFile`로 보낸다.

## 명령
- `npm run dev` 개발 서버 / `npm run build` 타입 검사 + 빌드 / `npm run preview` 빌드 결과 확인 / `npm run check` 타입 + 단위 테스트(push 전 필수)
- 화면 확인: 뷰포트 1280×800(태블릿 CSS 크기), 터치 활성화한 Chromium으로 스크린샷

## 에이전트 분업
`.claude/agents/`의 역할(gameplay, network, world, ui, qa)을 쓴다. 메인 세션이 Lead로서 분배·통합한다. 각 역할은 `docs/05-technical-architecture.md`의 담당 폴더만 수정한다.

## 다른 모델·에이전트로 이어서 할 때
`docs/HANDOFF.md`(개발 방식·명령·현재 상태·FreeLLMAPI 설정, **§8 작업 습관과 시행착오**)를 먼저 읽는다. 답변·커밋은 한국어. push 전에는 `npm run check`.
새 파이터·스킨·이펙트는 `docs/07-modeling-guide.md`, 화면·UI는 `docs/08-ui-guide.md`를 먼저 읽는다.

## 장기 계획
파이터 13명 추가 계획과 한 줄 디자인은 `docs/10-fighter-roadmap.md`에 있다(가능하면 오리지널로, 번호는 사용자 목록 순서). 새 파이터 작업 전에 먼저 읽는다.
**구현 완료 파이터는 49명**(KARIA·TOTEM·ORBIT·ALEMBIC·TUNER·BASTION·SPARK·SNARE·VELIKA·MITE·ARCADE·CASK·MORTAR·BOOMER; 마지막 셋은 전용 모델·기본 이펙트까지, 세부 이펙트는 다듬는 중). **로드맵 파이터는 모두 구현됨**(사용자 확인: GRINDER 착오). 이후 사용자 목록(브롤러 12종 기반, 이름·외형은 오리지널)을 3명씩 추가 중: 1차 SLUGGER·DUNE·MIST 완료(`docs/23`), 2차 FLINT·VOLTA·PARCEL 완료(`docs/24`), 3차 TREMOR·KILN·BELLOWS·BEACON·COG 완료(`docs/25`, 다섯 명을 한 번에), 마지막 35번 BOBBIN 완료(`docs/26`), 목록 끝. 이후 KINGER(`docs/27`)·MASQUE(`docs/28`) 완료(3.2.0), SIZZLE·DOZE·HIVE·KETTLE·RALLY(`docs/29`) 완료(3.3.0), SKID·GAVEL·BLOT·BAIT·FOLIO(`docs/30`) 완료(3.4.0). 다음은 CASK·MORTAR·BOOMER의 렌더·UI 다듬기. 명세 문서는 `docs/12-karia-spec.md`(KARIA), `docs/15-snare-spec.md`, `docs/16-velika-spec.md`, `docs/17-mite-spec.md`, `docs/18-arcade-spec.md` 등 파이터별 `docs/`에 있고, 새 파이터는 사용자와 질문·답변으로 명세를 확정한 뒤(원본 게임 복제 금지) 엔진 → 렌더·UI → 패치 노트·버전 순으로 단계별 push한다. `lv_karia.glb` 같은 다른 게임의 에셋은 절대 쓰지 않는다.

## 수치 패치는 11레벨 기준
사용자가 말하는 **피해 수치**(버프·너프, "1500으로 해줘", "600이던 걸 1200으로" 등)는 모두 **11레벨(피해 ×2, `src/data/power.ts`) 기준**이다.
- `src/data/`에는 말한 값을 **2로 나눈 값**(1레벨 기본값)을 넣는다. 예: "11레벨에 사슬 500 + 폭발 1500" → 기본 250 + 750.
- "2배", "50% 감소" 같은 **비율**은 레벨과 상관없이 기본값에 그대로 곱한다.
- 대상 최대 체력 비율로 정해지는 피해(Chainer W)는 레벨 배율을 곱하지 않는다.
- 문서(`docs/01`)의 표는 1레벨 기본값이다. 11레벨 값을 같이 적을 때는 "(11레벨 …)"로 표시한다.

## 진화 시스템
파이터 코인·진화(체력·피해 +10%, 파이터별 능력)의 단일 기준 문서는 `docs/14-evolution-spec.md`.
