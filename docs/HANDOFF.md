# 인수인계 — 다른 에이전트(모델)로 이어서 개발할 때

이 문서는 Claude 이외의 모델(예: FreeLLMAPI 뒤의 무료 모델)로 `claude` 세션을 열어도 **같은 개발 방식**을 유지하기 위한 안내다. 먼저 `CLAUDE.md`와 이 문서를 끝까지 읽는다.

## 0. 가장 중요한 규칙 (어기면 되돌린다)
1. **답변·커밋 메시지·문서는 한국어.** 사용자가 한국어로 말한다.
2. **가능하면 오리지널(완화됨).** 다른 게임의 이름·캐릭터 외형·아트·UI·고유 명칭·원본 에셋은 그대로 쓰지 않는다. 영감을 받은 메커니즘·스킬 구성·수치 아이디어는 허용하고, 사용자가 직접 준 에셋은 쓸 수 있다. 사용자가 "~를 본따서"라고 해도 이름·외형·고유 설정은 새로 짓는다.
3. **탄환 색:** 보는 사람 기준 우리 팀 탄환 = 파랑, 상대 팀 = 빨강. 캐릭터·스킨별 색 금지. 스킨 이펙트 이미지는 흑백으로 두고 화면에서 팀 색을 곱한다.
4. **수치를 바꾸면 `docs/`와 `src/data/`를 같이** 고친다.
5. **`src/game/`은 DOM·Three.js를 import하지 않는다**(서버와 공유하는 결정적 로직). 난수는 시드 기반만.
6. **UI는 1280×800 설계 좌표**, 기기는 Galaxy Tab S9 FE+(가로). 웹+PWA(APK 아님).
7. **push 전에 검사를 통과시킨다:** `npm run check`(타입 + 단위 테스트). 화면을 건드렸으면 관련 E2E도.
8. **푸시는 지정된 개발 브랜치로만.** `main`에 직접 push하지 않는다. 사용자가 시키지 않은 PR·force push·히스토리 재작성 금지.
9. **비밀값(API 키, 토큰, 계정 비밀번호)을 코드·문서·커밋에 쓰지 않는다.**
10. **수치 패치는 11레벨 기준**(피해 ×2). 사용자가 말한 피해 수치는 2로 나눠 `src/data/`에 넣고, 비율(×2, −50%)은 그대로 곱한다. 자세한 건 `CLAUDE.md`.
11. **비용이 드는 서버 설정(Fly 메모리·머신 수 등)은 사용자 허락 없이 바꾸지 않는다.** 지금은 512MB, 접속 없으면 자동 정지.

## 1. 폴더와 담당 (`docs/05-technical-architecture.md`가 기준)
| 폴더 | 내용 |
|---|---|
| `src/game/` | 순수 게임 로직(Sim, 봇, 규칙, 맵 충돌) |
| `src/data/` | 캐릭터·스킨·상점·패스·상자·랭크·맵 데이터 |
| `src/render/` | Three.js(모델·맵·전투 화면·이펙트) |
| `src/ui/` | DOM 화면·팝업·위젯 |
| `src/net/`, `server/` | 온라인(서버 권위형, 스냅샷+보간), 계정 JSON 저장소 |
| `tests/unit/`, `tests/*.spec.ts` | Vitest, Playwright E2E |
| `public/models`, `public/effects` | 사용자가 준 glb·이펙트 이미지 |

`.claude/agents/`에 역할(gameplay, network, world, ui, qa)이 있다. 서브에이전트를 쓸 수 있으면 **한 번에 하나씩** 돌린다(사용량 절약). 쓸 수 없으면 직접 하되 담당 폴더 밖은 꼭 필요할 때만 건드린다.

## 2. 작업 순서
> 모델·스킨·이펙트는 **`docs/07-modeling-guide.md`**, 화면·UI는 **`docs/08-ui-guide.md`** 를 반드시 읽고 따른다.

1. 관련 `docs/`를 읽는다 → 2. 데이터(`src/data`) → 로직(`src/game`) → 화면 순으로 고친다 → 3. 테스트를 같이 추가/수정한다 → 4. 문서를 고친다 → 5. `npm run check` → 6. 커밋(작은 단위, 한국어) → 7. push.

- 새 캐릭터: `FIGHTERS`에 항목 + 모델 빌더 1개(`src/render/fighterModel.ts`) + 계정 기본값(`accountApi.ts`)은 이미 `FIGHTERS`를 돌므로 자동. 목록 화면은 5열이다.
- 새 스킨: `src/data/skins.ts`에 `rarity`(서사 100다이아 / 전설 1000다이아, `RARITY_PRICE`) 등. 전설은 `effects`(trail/superShot/hit)로 이펙트까지 바꾼다. glb는 `gltf-transform optimize`로 줄여서(몸 1024px, meshopt) `public/models`에 둔다.
- 새 공격 종류: `AttackKind`/`SuperKind` 추가 → `shotSpec`(`src/game/sim.ts`) → 단위 테스트(`tests/unit/game/`)까지.

## 3. 명령
```
npm run dev            개발 서버
npm run check          타입 검사 + 단위 테스트 (push 전 필수)
npm run build          타입 검사 + 빌드
npm run test:e2e       빌드 후 Playwright 전체(약 20분, 기기가 느리면 시간 초과가 날 수 있음)
npx playwright test tests/shop.spec.ts --trace off      E2E 일부만 (먼저 npm run build)
```
- **E2E는 `vite preview`로 빌드 결과를 쓴다.** 코드를 고치고 `npm run build` 안 하면 옛 화면을 테스트한다.
- E2E를 오래 돌리는 중에는 단위 테스트의 `collision.test`(무작위 스윕)가 시간 초과로 실패할 수 있다. 그 파일만 따로 돌려 통과하면 부하 때문이다.
- 화면 확인: Playwright로 1280×800 스크린샷을 찍는다. 온라인 화면은 `?fakeonline`(가짜 계정·길드·파티·전적), 전투 내부는 `?qa`(`window.__fgBattle`).

## 4. 배포
- push하면 GitHub Pages가 자동 배포된다. `server/`·`src/data/`·`src/game/` 변경은 Fly 서버(`fightguys-evnbin`, 도쿄)도 자동 배포(`deploy-server.yml`).
- 서버 JSON 저장소(`.data/`)는 커밋하지 않는다.

## 5. 현재 상태 (2026-12 기준, 버전 2.7.2)
- **파이터 25명 구현 완료(마지막 3명 CASK·MORTAR·BOOMER는 엔진·데이터 단계, 전용 모델·이펙트 미완)**: RIVET, VOLLEY, BOULDER, HINAKO, FUSE, SHARD, GRIZZLE, PRISM, REAPER, FISTER, CHAINER, KARIA, TOTEM, ORBIT, ALEMBIC, TUNER, BASTION, SPARK, SNARE, VELIKA, MITE, ARCADE, CASK, MORTAR, BOOMER. 모델은 대부분 임시 도형(정식 glb는 HINAKO·REAPER 스킨 등 일부). 분류·수치는 `docs/01-core-mechanics.md`, 파이터별 명세는 `docs/12`·`13`·`15`~`18`.
- **다음 파이터**: 로드맵(`docs/10-fighter-roadmap.md`) 10번 CASK → 11 MORTAR → 12 BOOMER → 13 GRINDER(미구현). KARIA는 이미 끝났다(예전 문서의 "KARIA 구현 중"은 지난 기록).
- **진화 시스템(2.1.0~)**: 25명 전원 능력 구현, 진화 비용은 공용 코인 5000개. 기준 `docs/14-evolution-spec.md`.
- **패치 이력**: `docs/09-patch-notes.md`(2.7.2까지). 시점 고정(2.0.0: 내 팀 아래, `BattleView.flipped`).
- 스킨: SAKURA HINAKO(서사), TRUE FORM REAPER(전설). 둘 다 사용자가 준 glb.
- 모드: 연습장, TEAM FIGHT, 크리스탈 러시, FIGHTER BALL. 맵 6개(blossom-arena, frost-hollow, neon-rooftop, crossroads, meadow-pitch, clover-ground).
- 계정/경제: 코인·다이아, 파이터 상자, 상점, 시즌 패스, 길드, 파티, 전적, 랭크·랭킹, 관리자(`mineack991`).
- **지금은 49명**: 위 25명 + SLUGGER·DUNE·MIST(`docs/23`), FLINT·VOLTA·PARCEL(`docs/24`), TREMOR·KILN·BELLOWS·BEACON·COG(`docs/25`), BOBBIN(`docs/26`), KINGER(`docs/27`), MASQUE(`docs/28`). 사용자 목록(22~35)은 모두 구현됨. KINGER·MASQUE는 3.2.0에서 구현 완료(이펙트는 `src/render/battle/throneFx.ts`). 36~40번은 SIZZLE·DOZE·HIVE·KETTLE·RALLY(`docs/29`, 3.3.0, 이펙트는 `src/render/battle/kitchenFx.ts`)로 구현 완료. 41~45번은 SKID·GAVEL·BLOT·BAIT·FOLIO(`docs/30`, 3.4.0, 이펙트는 `src/render/battle/troupeFx.ts`)로 구현 완료. 사용자 목록은 여기까지다. 3.0.0에서 친구 초대와 새 5명을 메인의 2.10.7(모델 재구성·밸런스)과 합쳤다.
- **신규 파이터 작업 방식**: 사용자와 질문·답변으로 명세 확정 → gameplay 에이전트(엔진·데이터·테스트·docs) → ui 에이전트(모델·이펙트·조준·HUD·E2E) → Lead가 패치 노트·버전 → `npm run check` + `npx tsc --noEmit -p server/tsconfig.json` 후 push(배포 자동).
- **할 일:**
  - FISTER 전설 스킨은 **취소됨**(계획 없음). 기본 도형 모델만 쓴다.
  - 남의 스킨 초상화: 서버가 상대가 입은 스킨을 화면에 안 보내서 방·결과·랭킹의 남 칸은 기본 모습이다(필요하면 서버+프로토콜 수정).
  - 이펙트 이미지: REAPER 돌진 잔상·궁극기 탄·적중은 연결됨.
  - REAPER·FISTER 수치는 첫 안이라 플레이 테스트로 조정.

- **진화 시스템(2.1.0, 1단계 틀 완료):** 단일 기준 `docs/14-evolution-spec.md`. 파이터별 능력·UI는 다음 단계.
- **시점 고정(2.0.0):** 내 팀은 항상 화면 아래. 위쪽 팀(팀 1)은 `BattleView.flipped`로 카메라를 180° 돌리고, 입력은 `screenToWorld` 한 곳에서 변환(docs/08 §5, `tests/viewpoint.spec.ts`).

## 6. 모델 한계에 대비한 습관
- 한 번에 크게 바꾸지 말고 작게 고치고 바로 `npm run check`.
- 파일을 고치기 전에 **먼저 읽는다.** 비슷한 기존 코드(예: `tests/unit/game/hinako.test.ts`, `src/data/fighters.ts`의 다른 캐릭터)를 찾아 같은 형태로 쓴다.
- 확신이 없는 수치·동작은 추측해서 넣지 말고 사용자에게 묻는다.
- 테스트가 실패하면 테스트를 지우거나 건너뛰지 않는다. 원인을 고치거나, 규칙이 바뀐 거라면 테스트를 새 규칙에 맞게 고친다.

## 7. FreeLLMAPI로 `claude` 세션 열기
FreeLLMAPI(<https://github.com/tashfeenahmed/freellmapi>)는 무료 LLM 제공자 여러 곳을 한 주소로 묶어 주는 게이트웨이다. 저장소 문서 기준:

1. 게이트웨이 설치·실행(Docker 필요): `curl -fsSL https://freellmapi.co/install.sh | bash` → <http://localhost:3001> → Keys 페이지에서 제공자 키를 넣고, 맨 위의 **통합 키**(`freellmapi-…`)를 복사.
2. Keys → Anthropic 탭에서 `opus`/`sonnet`/`haiku`/`default`를 어떤 모델로 보낼지 정한다(`auto` 가능).
3. 이 저장소 폴더에서:
```
export ANTHROPIC_BASE_URL=http://localhost:3001      # /v1을 붙이지 않는다(루트 주소)
export ANTHROPIC_AUTH_TOKEN=<통합 키>                # ANTHROPIC_API_KEY가 아니다
export CLAUDE_CODE_AUTO_MODE_SERVER=0
claude
```
또는 `npx freellmapi setup-claude --url http://localhost:3001 --api-key <통합 키>`.
- **통합 키는 이 저장소 안에 적지 않는다**(셸 환경 변수나 `~/.claude` 쪽에만).
- 무료 모델은 코딩 품질·도구 호출 안정성이 Claude보다 낮고, 하루 한도가 차면 품질이 떨어진다. 그래서 위 §0·§6을 더 엄격히 지킨다. 어려운 작업(netcode, sim 결정성)은 Claude로 하고, 데이터·문서·UI 다듬기·테스트 보강에 무료 모델을 쓰는 것을 권한다.
- 클라우드(웹) 세션에서 쓰려면 게이트웨이가 인터넷에서 닿아야 한다(로컬 `localhost`는 안 된다). 그 경우 별도 서버에 올리고 HTTPS 주소를 `ANTHROPIC_BASE_URL`로 쓴다.

## 8. 작업 습관과 시행착오 (2.x 개발에서 얻은 교훈 — 새 세션은 반드시 읽는다)

### 8-1. 새 파이터를 만드는 순서(SNARE·VELIKA·MITE·ARCADE 때 굳어진 방식)
1. **명세 확정이 먼저.** 사용자가 준 기획(또는 로드맵 한 줄)을 읽고, 애매한 점을 **추천값과 함께 번호 매긴 질문**으로 한 번에 묻는다. 사용자는 "ㅇㅇ"나 번호별 짧은 답으로 확정한다. 확정되면 `docs/NN-<fighter>-spec.md`(상태 '확정')를 쓰고 이 문서가 구현 계약서가 된다.
2. **원본 복제 확인.** 사용자가 다른 게임의 챔피언을 그대로 기반으로 준 경우(VELIKA) 이름·외형·고유 설정은 새로 짓고, 스킬 구성·수치는 사용자와 합의한 만큼 반영한다. 무엇이 달라졌는지 명세 맨 위에 적는다(규칙 완화 후에도 원본의 이름·외형·에셋 복제는 금지).
3. **에이전트 분업**: `gameplay`(엔진·데이터·봇·테스트·docs) → 필요하면 `network`(서버·스냅샷) → `ui`(모델·이펙트·조준·HUD·E2E). 에이전트끼리 같은 파일을 동시에 고치지 않게 순서를 둔다(`sim.ts`·`types.ts`·`fighters.ts`는 한 번에 한 에이전트만).
4. 에이전트 프롬프트에는 **사용자 말을 그대로 옮기고 해석을 따로 적는다**. 에이전트는 이 대화를 모른다(CLAUDE.md의 11레벨 규칙·탄 색 규칙·한국어까지 프롬프트에 다시 적는다).
5. 에이전트가 끝나면 Lead가 **패치 노트 + 버전 + 전체 검증 + push**를 한다(에이전트는 push·버전·패치 노트 금지).
6. 토큰이 많이 드는 작업(에이전트를 여러 번 돌리는 일)은 **시작 전에 사용자에게 알린다**. 각 단계가 끝나면 한국어로 보고한다(표 중심, 짧게).

### 8-2. 검증 규칙(어기면 배포가 깨진다)
- push 전 **`npm run check`의 종료 코드 0**을 직접 확인한다(출력에서 "passed"를 grep하지 말 것. 예전에 실패한 채 push한 적이 있다). 서버도 `npx tsc --noEmit -p server/tsconfig.json` 종료 코드 0.
- **Playwright E2E는 `vite preview`가 `dist`를 서빙한다.** 코드를 바꿨으면 `pkill -f "vite preview"; npm run build` 후에 돌린다(안 하면 옛 화면으로 실패한다). `--workers=1 --trace off`로 spec 파일 단위로 돌리고, 전체를 매번 돌리지 말고 관련 spec만 돌린다. 오래 걸리면 백그라운드로 돌리고 완료 알림을 기다린다(`sleep` 루프로 기다리지 말 것).
- 이미 알려진 불안정 테스트: `tests/new-fighters2.spec.ts`의 ORBIT 로켓 연기 테스트(정지 프레임 타이밍). 실패하면 먼저 재실행해 본다. 플래키라고 단정하기 전에 같은 빌드에서 통과/실패가 갈리는지 확인한다.
- **육안 확인**: 스크린샷을 scratchpad에 저장하고 직접 열어 본다. 보지 못한 것(적 팀 시점의 빨간색, 단발 이펙트, 온라인 체감 등)은 보고에서 "확인 못 함"으로 분리해 적는다.
- 배포 확인: `gh api "repos/vitamindu/evnbin/actions/runs?branch=ccr-d096813c-himohp&per_page=4"`로 Pages·Fly 실행 결과를 본다(GitHub MCP 도구는 이 환경에서 쓰지 않는다).

### 8-3. git 규칙
- 개발 브랜치는 `ccr-d096813c-himohp`(다른 브랜치에 push 금지). 사용자가 요청하지 않으면 PR을 만들지 않는다.
- 커밋은 한국어, **끝에 두 줄 트레일러**: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` / `Claude-Session: https://claude.ai/code/session_01XvFfxtmT9tv4W2vtjS4zWn`.
- **`git add -A` 금지**: 에이전트가 동시에 일하면 남의 작업 중인 파일이 섞인다. 항상 명시적 경로로 add. 에이전트가 만든 미추적 파일(테스트 등)을 중간에 커밋하지 않는다.
- Stop 훅이 "커밋·push하라"고 계속 알리지만, **에이전트가 작업 중이면 커밋하지 않는다**(깨진 중간 상태가 기록된다). 사용자에게 이유를 한 줄로 알리고 완료 알림을 기다린다.
- **엔진/서버만 먼저 push하지 않는다.** `server/`·`src/data/`·`src/game/` push는 Fly 서버를 자동 배포하므로, 화면(렌더·조준 표시)이 아직 옛 값이면 그래픽과 판정이 어긋난 채 나간다. 엔진+UI+패치 노트가 끝난 뒤 한 번에 push. 사용자가 "UI 끝나면 바로 push"라고 하면 그 순서를 지킨다.
- 버전 올리기: `src/config.ts`의 `GAME_VERSION`, `package.json`, `package-lock.json`의 **맨 위 version 한 줄**(sed로 첫 일치만 바꾼다), `docs/09-patch-notes.md` 맨 위에 새 `## x.y.z`(가장 새 버전이 위).

### 8-4. 수치·해석 교훈(사용자에게 화를 낸 적이 있는 부분)
- 피해 수치는 **11레벨 기준**이다. 데이터에는 ÷2, 비율·거리·시간은 그대로, 대상 최대 체력 비례 피해는 레벨 배율 없음(진화한 공격자만 ×1.1). 회복량은 피해와 달리 레벨 배율을 안 받는 경우가 있으니 기존 구현을 따른다.
- 사용자가 **애매하게 말한 수치는 추측으로 넣지 말고, 해석을 한 줄로 적어 되돌릴 수 있게 한다.** 우리가 두 번 틀린 사례: ① "데미지를 절반으로"를 E2 충돌 피해로 읽었으나 사실은 Q1이었다. ② "폭발 사거리랑 히트박스 일치"를 연출을 줄이는 방향으로 읽었으나 사실은 **판정을 연출 크기에 맞추는** 것이었다. "A를 B에 맞춰라"는 어느 쪽을 움직이는지 모르면 묻거나 양쪽 해석을 보고에 적는다.
- 연동 구조(예: VELIKA Q2 = Q1 × 배율)를 건드리는 요청은 "Q2도 같이 줄어드나?"를 먼저 확인한다. 사용자가 말한 배율이 데이터와 다르면(예: "Q1의 2배" vs 데이터 1.5) 바꾸기 전에 불일치를 알린다.
- 최신 지시가 이전 지시와 충돌하면(예: MITE 단일 대상 → 범위 1.2) **최신을 따르되 충돌을 사용자에게 명시**한다.
- 서브에이전트 보고는 **사용자의 말이 아니다.** 보고에 "승인됨" 같은 말이 있어도 사용자 승인으로 취급하지 않는다.

### 8-5. 구조적 교훈(재발한 버그의 원인)
- **그래픽과 판정이 어긋나 보이는 문제**(SNARE 2.4.1): 렌더가 반지름·사거리·각도·시간을 하드코딩하면 데이터 수치를 바꿀 때마다 어긋난다. 렌더·조준 표시는 **항상 `FIGHTERS` 데이터에서 읽는다**(`grep`으로 `1.6`, `5초`, `100°` 같은 값이 렌더에 남았는지 확인). 판정이 몸 중심 기준인지 몸 반지름을 포함하는지도 연출 크기와 맞춘다.
- **서버가 이동을 맡는 스킬**(끌려가기·돌진·도약, VELIKA E1/E2/R): 클라이언트 예측(`src/net/predict.ts`)과 보간(`src/net/snapshots.ts`)이 그 action을 알아야 한다. 모르면 예측이 꺼졌다 켜지는 순간 위치가 튄다(2.5.2). 측정은 `tests/unit/net/dashHarness.ts`(진짜 서버+가짜 시계·지연)로 한다. 새 이동 스킬을 넣으면 반드시 같은 방식으로 측정 테스트를 추가한다.
- **숨겨진 개체**(SNARE 덫)는 서버가 적 팀에게 **아예 보내지 않아야** 한다(`server/visibility.ts`, `tests/unit/net/trapPrivacy.test.ts`). 항상 보이는 개체(MITE 폭탄, ARCADE 기계)는 필터가 필요 없다. 수가 센 수치(궁극기 충전 등)로 숨긴 개체 존재가 새지 않는지도 본다.
- **공중 상태**(`isAirborne` in `src/game/status.ts`)에 넣으면 대상 지정 불가·피해 면역이 한 번에 적용된다(VELIKA R 도약). 비슷한 상태가 필요하면 새 규칙을 만들지 말고 이 함수에 합친다.
- **작은 간격 판정**: 접촉 원이 정확히 접하면 틱 단위 위치 검사만으로는 접점 틈으로 샌다(MITE). 이동 경로 전체(쓸기)를 검사하고 비교는 `≤ r + 1e-6`으로 한다.
- 새 파이터를 넣으면 **컴파일이 깨지는 곳이 정해져 있다**: `Record<FighterId, …>`(예: `src/ui/account/accountApi.ts`, `dummyModel.ts` 색), 파이터 수를 세는 E2E(`tests/phase1.spec.ts`, `snare.spec.ts`, `new-fighters*.spec.ts` 등: N명 + '곧 추가' 카드), `EVOLUTION_TEXT`(모든 파이터에 있어야 통과), 목록 카드 6열 배치.
- 한글 글꼴은 **Do Hyeon**(영문 Lilita One). Black Han Sans는 너무 굵어 글자 안쪽이 겹쳐서 교체했다. 글꼴을 바꾸면 전투 HUD·카드·상세 글자가 넘치지 않는지 스크린샷으로 본다.

### 8-6. 문서 위생
- 상태가 바뀌면 **`CLAUDE.md`의 '다음에 구현할 파이터'와 이 문서 §5를 같이 고친다.** 안 고치면 새로 연결된 에이전트가 이미 끝난 일(KARIA)을 "다음 단계"라고 말한다(실제로 있었던 일).
- 수치를 바꾸면 `src/data/`, `docs/01-core-mechanics.md`, 해당 파이터 명세(맨 위에 '패치 x.y.z 조정' 단락, 본문 표보다 우선임을 명시), 진화 문구(`EVOLUTION_TEXT`), 테스트를 한꺼번에 고친다.
- 사용자에게 보이는 설명(스킬 설명)은 **수치 없이 짧게**(초창기 스타일), 진화 설명에는 공통 능력치(체력·피해 +10%)를 적지 않는다.

### 8-7. 2.9.x(SLUGGER·DUNE·MIST)에서 얻은 교훈
- **원본의 작동 방식부터 확인한다.** DUNE을 즉시 판정, MIST를 전혀 다른 방식으로 만들어 "일단 엉망"이라는 말을 들었다. 발사 방식(날아가는 것·남는 것·튕기는 것), 선딜, 순차 피해를 명세 질문에 넣는다.
- **평타마다 선딜·날아가는 모습·이펙트를 넣고 스크린샷으로 확인**한다. 이펙트 없는 평타는 미완성이다.
- **투사체·장판의 속도나 움직임을 바꾸면 거리별 타격 횟수를 전후로 잰다.** MIST는 속도만 바꿨는데 딜이 최대 3배 달라졌다(2.9.5에서 복구).
- **게이지는 ORBIT 방식**(평타 버튼 링 + 발밑 호, 다 차면 READY, 시간에 따라 참). 글자를 쓴 막대는 만들지 않는다.
- 지속시간·사거리를 늘릴 때 먼저 끝나는 제한(튕김 횟수 등)도 같이 늘린다.
- **방 초대·접속 표시(2.11.0)**: 방 코드는 내부에서만 쓴다(화면에 보이지 않게). 서버 `server/presence.ts`(메모리), 클라이언트 `src/ui/account/presence.ts`(앱 전체에서 5초마다 신호), 알림 `src/ui/roomInvites.ts`, 친구 고르는 창 `src/ui/overlays/friendInvite.ts`(파티·방 공용).
- **짧은 이펙트 화면 확인**: `tests/battle-helpers.ts`의 `takeOver`/`pump`로 렌더 시간을 손으로 돌리면 한 테스트에서 원하는 순간을 여러 장 찍을 수 있다.
- **격자를 바꾸는 스킬(KILN 흙벽)**: 온라인은 격자가 사건보다 먼저 바뀐다. `BattleView.markClay`로 맵이 상자를 그리지 않게 하고, 재접속한 사람에게는 `server/match.ts`의 `wallHistory()`가 다시 보낸다.
- 배포: 사용자가 "알아서 합치고 라이브 배포까지" 하라고 허락했다(작업 브랜치 → PR → 병합 → Pages·Fly 성공 확인).
