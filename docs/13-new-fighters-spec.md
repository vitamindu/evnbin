# 13 신규 파이터 1~6번 명세 (TOTEM · ORBIT · ALEMBIC · TUNER · BASTION · SPARK)

1~3번은 §1~5, **4~6번(TUNER·BASTION·SPARK, 패치 1.0.13)은 §6**.

패치 1.0.7에서 `docs/10-fighter-roadmap.md`의 1~3번을 **엔진·데이터·테스트·봇**까지 구현했다. 정식 모델(glb)·스킨은 아직 없다. **패치 1.0.8에서 임시 도형 모델·이펙트·조준 표시·소환물 체력바·목록 3줄 스크롤까지 구현했다**(아래 §4 참고). 모두 이 프로젝트의 오리지널이다.
수치는 `CLAUDE.md` 규칙대로 **11레벨 기준**으로 정하고, `src/data/fighters.ts`에는 **÷2(1레벨 기본값)** 를 넣었다. 대상 최대 체력 비율 피해는 없다. 거리는 타일, 시간은 초(틱 1/30초).

## 1. 수치표

### 공통
| | TOTEM | ORBIT | ALEMBIC |
|---|---|---|---|
| 분류 / 세부 역할 | 딜러 / 소환형(`summoner`, 새 역할) | 딜러 / 저격형(`sniper`) | 딜러 / 투척형(`thrower`) |
| 체력 (데이터 / 11레벨) | 3200 / 6400 | 2500 / 5000 | 2700 / 5400 |
| 이동 속도 | 2.4 | 2.3 | 2.3 |
| 탱커·이동기 | 아님 | 아님 | 아님 |
| 팔레트(primary / secondary / accent) | #5f8f3a / #6b4a2b / #d9f07a | #3d5a99 / #dfe6f5 / #ff9f43 | #d9822b / #4a2a5e / #ffe27a |
| tagline | 이끼 낀 숲의 주술사. 잠든 돌덩이를 깨워 함께 싸운다. | 위성 관측소의 관측병. 하늘에서 본 것은 반드시 맞힌다. | 연금술 공방의 조수. 터지는 것보다 타오르는 것이 오래 간다. |

비교용: HINAKO(11레벨 체력 4800, 한 방 1600~3400), FUSE(5200, 폭탄 2×1120), SHARD(5400).

### 기본 공격 (Q)
| | TOTEM Moss Slam | ORBIT Rail Rocket | ALEMBIC Ember Flask |
|---|---|---|---|
| 종류 | `burst`(1발, 관통 충격파) | `burst`(1발) + `puddle` | `lob` + `puddle` |
| 피해 (데이터 / 11레벨) | 1000 / 2000 (패치 1.0.11: 2400에서 하향) | 1175 / 2350 (패치 1.0.11: 2000에서 상향) | 폭발 200 / 400 |
| 사거리 | 4.0 (일직선) | 6.5 (패치 1.0.8: 8.5에서 줄임, HINAKO 7.35보다 짧다) | 5.8 |
| 탄속·판정 | 12, 관통(한 적에게 한 번), 맞히는 폭 1.0(반지름 0.5), 벽 판정은 작은 탄처럼 | 8(패치 1.0.8: 16의 절반), 관통 없음 | 비행 0.5초 + 0.1초 뒤 폭발 |
| 범위 | 좁은 직선(관통) | 직선 + 터진 자리 불길 구역 | 폭발 반경 0.9 |
| 탄창·재장전 | 3칸·1.6초 | 3칸·3.0초 | 3칸·2.0초 |
| 적중당 궁극기 충전 | 0.20(패치 1.0.10: 0.10에서 2배) | 0.125(패치 1.0.10: 0.25에서 절반) | 0.05 (웅덩이 틱마다도 충전) |
| 웅덩이(불길 구역) | - | 로켓이 터진 자리(적중·벽·사거리 끝)에 반경 1.0, 3초, 초당 300 / 600, 0.5초마다 150 / 300. 아군 무피해, 직접 피해는 그대로 | 반경 1.1, 4초, 초당 450 / 900, 0.5초마다 225 / 450 |

### 궁극기 (R)
| | TOTEM Rootbound Guardian | ORBIT Orbital Barrage | ALEMBIC Grand Alembic |
|---|---|---|---|
| 종류 | `summon`(새) | `barrage`(새) | `lob` + `puddle` |
| 핵심 수치 | 골렘 체력 2400 / 4800, 내리치기 500 / 1000, 간격 1.1초, 닿는 거리 0.9, 걷기 2.0, 수명 10초, 반지름 0.46, 소환 위치 앞 1.2, 소환 직후 0.5초 대기 | 발당 600 / 1200, 6발, 지연 0.8초, 간격 0.25초, 반경 1.0, 흩어짐 반경 1.6, 최대 조준 거리 7 | 폭발 600 / 1200, 반경 1.8, 사거리 5.8, 떨어지고 0.25초 뒤 폭발 |
| 웅덩이 | - | - | 반경 1.8, 6초, 초당 500 / 1000, 0.5초마다 250 / 500 |
| 아군 피해 | 없음 | 없음 | 없음 |
| 벽 파괴 | 없음 | 없음 | 없음 |

## 2. 설계 결정
- **골렘은 새 유닛 종류 대신 `Dummy`(`behavior: 'golem'`)를 확장**했다. 스냅샷·서버·렌더러·UI가 이미 `units` 목록의 더미를 다루기 때문에 프로토콜 변경이 없다. 추가 필드: `ownerId`, `expireTick`. `DummyBehavior`에 `'golem'`이 늘었고 렌더러는 임시로 초록색 더미 모델을 쓴다(`dummyModel.ts`).
- **TOTEM당 한 마리**: 같은 `ownerId`의 골렘 개체를 재사용한다(죽었거나 살아 있어도 같은 개체를 다시 세워 `summon.replaced`로 알린다). 유닛이 쌓이지 않는다.
- **KO·충전**: 골렘 피해는 `sourceId = 소환한 TOTEM`으로 기록한다(전적·피해량 집계·KO 점수가 TOTEM의 것). 골렘이 부서져도 점수 없음(`scoreKo`는 파이터만). 골렘을 때리는 공격자와 골렘 자신의 공격 모두 **궁극기를 충전하지 않는다**(소환물 파밍 방지).
- **골렘 AI**: 가장 가까운 보이는 적 하나를 매 틱 고르고(거리 같으면 `units` 순서), 막히면 ±0.6·±1.2·±1.9라드 순서로 꺾어 본다. 속도 2.0은 파이터(2.2 이상)보다 느려 카이팅할 수 있다. 반지름 0.46은 1칸 통로(`MAX_FIGHTER_RADIUS`)를 지나갈 수 있는 한계다.
- **상공 포격**: 날아가는 탄이 아니라 `strike: true`인 `Lob`(`from = to`)을 6개 미리 예약한다. 위치는 `sim.rng`(시드)로 정해 서버·테스트에서 결정적이다. 렌더러는 `lobs` 목록과 `barrage` 사건으로 예고 표시를 그릴 수 있다.
- **불길 웅덩이**: 기존 `Zone`을 재사용하고 `fire`·`isSuper` 필드를 더했다(SHARD 서리 지대와 같은 틱 규칙: 15틱마다 모아서 정수로). FUSE와의 차이: 폭발 피해는 FUSE의 1/3 이하이고, 웅덩이 지속 피해가 핵심이다(테스트가 비율을 확인).
- ORBIT의 탄창은 3칸(`ammo: 3`)으로 둬서 기존 HUD(3칸 가정)를 건드리지 않는다. 긴 재장전(3초)으로 "탄 2~3개·긴 재장전"을 맞췄다.
- **CHAINER 복사**: 궁극기 복사 규칙은 그대로라서 CHAINER가 TOTEM·ORBIT·ALEMBIC 궁극기를 복사해 쓸 수 있다(골렘 수치는 TOTEM 것).
- **봇**: 기본 공격은 기존 규칙(사거리 70% 유지, lob은 벽 너머 허용), 궁극기는 `summon` = 시야 안 사거리+2 안의 표적 쪽, `barrage` = `lob`처럼 사거리 안 표적 위.

## 3. 새 공개 타입·함수·사건
- `FighterId`: `'totem' | 'orbit' | 'alembic'`, `Role`: `'summoner'`, `SuperKind`: `'summon' | 'barrage'`.
- `AttackDef.puddle`, `SuperDef.puddle`, `SuperDef.summon`, `SuperDef.barrage`.
- `Dummy`: `behavior 'golem'`, `ownerId`, `expireTick`. `Lob`: `puddle`, `strike`. `Zone`: `fire`, `isSuper`.
- 사건: `summon { unitId, golemId, pos, replaced }`, `barrage { unitId, center, shots, delayTicks }`. 골렘의 내리치기는 `melee` 사건(`unitId` = 골렘, 360°).

## 4. 렌더·UI 단계 (구현 완료, `docs/07` §8-2·`docs/08` 참고)
- **모델**: 세 파이터 모두 §10 방식(`buildHumanoid` + `part` + `toon`)의 오리지널 도형 모델. 골렘은 `dummyModel.ts`의 이끼 돌덩이 모델(큰 주먹, 솟아오름·내리찍기 애니메이션), 발밑 팀 링, 머리 위 체력 막대('골렘', 아군 초록·적 빨강).
- **이펙트**(`src/render/battle/newFighterFx.ts`): TOTEM 일직선 이끼 충격파(이번 패치: 긴 띠 + 파편, 가장자리 팀 색)·골렘 소환·내리치기 링, ORBIT 직육면체 로켓 탄+연기(탄속 8에 맞춘 짧은 꼬리)·로켓이 터진 자리 불길 구역(`Zone.fire`, 불꽃 렌더. ALEMBIC의 독 웅덩이와는 다른 그림)·상공 포격(**ORBIT 몸에서 로켓 6발이 0.25초 간격으로 발사되어 지정 지점에 꽂히며 폭발**, 낙하 표식 링은 유지, 땅에서 솟는 빛기둥은 없앴다)·포격 조준 원, ALEMBIC 술병(반투명 유리 + 출렁이는 팀 색 액체, 회전 포물선)·유리 파편 + 술 튐 + 독 연기 폭발·독 웅덩이(`Zone.fire`, 보라·독초록 액체 + 거품 + 독 연기 + 팀 색 테두리)·궁극기 큰 폭발. 탄·병·표식·테두리는 팀 색 규칙을 따른다.
- **조준 표시**: `summon`·`barrage`·ALEMBIC 웅덩이 링 추가, TOTEM(일직선 폭 1.0, 사거리 4.0)·ORBIT(직선 6.5)의 조준 길이는 데이터 사거리를 따른다. 이번 패치에서 `zone` 종류(SHARD 궁극기)의 조준 표시 누락을 고쳤고 전수 테스트(`tests/aim-coverage.spec.ts`)를 추가했다.
- **UI**: 캐릭터 목록은 세로 스크롤(헤더 고정), 상세 능력치 막대는 기준값을 넘어도 100%에서 멈춘다(ORBIT 사거리 8.5), 역할 칩 아이콘(소환형·ALEMBIC) 추가, ORBIT 탄창 3칸 확인.
- **테스트**: `tests/new-fighters2.spec.ts`(목록 스크롤·카드·상세, 이펙트 정지 화면(포격 로켓 비행·불길 구역 포함), 조준 표시, 골렘 체력 막대), `tests/aim-coverage.spec.ts`(모든 파이터 조준 표시 전수), `tests/new-fighters.spec.ts`는 모든 카드 화면 안 검사로 복구.

## 5. 남은 일(1~3번)
- 정식 모델(glb)·스킨, 효과음.
- 골렘이 수풀에 들어갔을 때의 보임 규칙은 엔진(`isVisibleTo`)을 따른다(렌더에서 따로 처리하지 않음).
- 이펙트는 느린 화면(swiftshader)에서만 눈으로 확인했다. 실제 태블릿(90Hz)에서의 체감 길이는 미확인.

## 6. 4~6번 파이터 (TUNER · BASTION · SPARK, 패치 1.0.13, 궁극기 재설계 1.0.14)
**패치 2.5.0 변경**: TOTEM 모든 피해 -10%(Moss Slam 11레벨 1800(data 900), 골렘 내리치기 11레벨 900(data 450). 진화 골렘 피해 ×1.2와는 곱 관계 그대로), TUNER Echo Wave 11레벨 1950(data 975). 아래 표의 옛 값보다 우선한다.
**패치 2.0.0 변경**: TUNER Echo Wave 11레벨 2050(data 1025)·충전 ×1.35, ALEMBIC 모든 피해 ×2, ORBIT 충전 ×0.35·궁극기 포격 1발 = 평타(11레벨 2350)·평타 최소 간격 0.3초, SPARK 탄속 ×0.7(7.7, 연쇄 구슬도 항상 같은 속도)·포탑 체력 11레벨 5000(data 2500)·0.5초마다 11레벨 500(data 250)·**자기 평타 구슬이 자기 포탑에 닿으면 구슬 피해의 절반만큼 포탑 치유 + 포탑 위치에서 적에게 연쇄**(`chain {jumps, range, speed}`, `isOwnSentryTarget`, `healDummy`). 아래 표의 해당 옛 값은 이 항목이 우선한다. 전체 표는 `docs/01`.
**패치 1.1.0 변경(밸런스·SPARK 재설계)**: TUNER Echo Wave 11레벨 1800(data 900), SPARK Arc Bolt 11레벨 2000(data 1000)이고 연쇄는 감쇠 없는 **새 구슬**(최대 2번, 맵 전체 가장 가까운 적을 고르되 구슬은 직선·벽에 막힘, 아래 연쇄 항목). 아래 표의 650/750과 70%·49%·2.8타일·`arc`는 옛 값이다. 또 PRISM Bounce Beam 11레벨 500×7·튕김 5번·튕길 때마다 사거리 +2, BOULDER Avalanche Roll은 물 위 돌진 가능(`docs/01`).
**패치 1.0.14 변경**: TUNER·BASTION 기본 공격 부채꼴 120°, TUNER 궁극기는 부채꼴 치유 투사체(`wave`), BASTION 궁극기는 돌진 없는 5초 방패(`guard`), SPARK 포탑은 수명 없음·시전자당 1개. 아래 표·설명은 변경 후 기준이다.

엔진·데이터·봇·테스트·임시 도형 모델까지 구현했다(정식 모델·이펙트·UI 정리는 다음 단계). 수치는 **11레벨 기준**, `src/data/fighters.ts`에는 ÷2. 이름·외형·기술은 모두 이 프로젝트의 오리지널이다.

### 6-1. 수치표
| | TUNER | BASTION | SPARK |
|---|---|---|---|
| 분류 / 세부 역할 | **서포터** / 지원형(`support`, 새 역할) | **탱커** / 근접형(`brawler`) | 딜러 / 기술자형(`engineer`, 새 역할) |
| 체력 (데이터 / 11레벨) | 3400 / 6800 | 5500 / 11000 | 2600 / 5200 |
| 이동 속도 | 2.4 | 2.3(느림~보통) | 2.4 |
| 이동기 | 없음 | 있음(돌진, 그래도 탱커) | 없음 |
| 팔레트(primary / secondary / accent) | #2fb7a8 / #f2e9d0 / #ffd36b | #6b7fa8 / #c9a24a / #ffe6a0 | #f2c62e / #33405c / #7fe6ff |
| tagline | 소리굽쇠를 든 거리의 악사. 울림 하나로 동료를 일으켜 세운다. | 낡은 성문을 등에 지고 다니는 방패 격투가. 물러서는 법을 모른다. | 발전소 수리공. 전기가 흐르는 곳이면 어디든 작업장이다. |

비교용 11레벨 체력: 서포터 기준 6000~8000, 딜러 5000~7000, 탱커 10000 이상(BOULDER 11200, GRIZZLE 11600).

### 6-2. 기본 공격 (Q)
| | TUNER Echo Wave | BASTION Plate Jabs | SPARK Arc Bolt |
|---|---|---|---|
| 종류 | `melee`(즉발 부채꼴) | `melee` 다단(count 3, 간격 0.1초) | `burst` 1발 + 연쇄(`chain`) |
| 피해 (데이터 / 11레벨) | 900 / 1800 (1.1.0) | 300×3 / 600×3(전부 맞으면 1800) | 1000 / 2000(연쇄 구슬도 같음, 1.1.0) |
| 사거리·모양 | 3.4, **120°** 부채꼴(시야가 트인 모든 적) | 1.9, **120°** 부채꼴 | 5.4, 탄속 11, 관통 없음 |
| 탄창·재장전 | 3칸·1.3초 | 3칸·1.0초 | 3칸·1.5초 |
| 적중당 궁극기 충전 | 0.14 | 0.04(연타 한 번마다) | 0.09(연쇄로 맞은 적마다) |
| 특징 | 아군은 다치지 않는다 | 연타 중에도 이동 가능, 맞으면 탱커 게이지(자기 충전의 30%) | 첫 적 100% → 둘째 70% → 셋째 49%(`jumps` 2, 튕김 거리 2.8, `falloff` 0.7). 벽 너머·보이지 않는 적·아군 제외 |

### 6-3. 궁극기 (R)
| | TUNER Grand Resonance | BASTION Bulwark Rush | SPARK Auto Sentry |
|---|---|---|---|
| 종류 | `wave`(새, 부채꼴 치유 투사체) | `guard`(새, 조준 없이 즉시) | `turret`(새) |
| 핵심 수치 | 조준 방향 **120° 부채꼴**, 사거리 **7**(기본 3.4), 속도 10, **벽 무시·관통**. 닿은 아군(자신 포함) **최대 체력의 30% 치유**(한 번씩, 시전자는 시전 순간), **적은 피해·밀침 없이 무효과** | 이동·돌진·피해·밀침 없음. 시전 순간부터 **5초 동안 받는 피해 −60%** | 조준 방향 1.4칸 앞에 포탑 설치. 체력 1800 / 3600, 한 발 130 / 260, 간격 0.6초, 사거리 5.2, 탄속 11, 반지름 0.4, 처음 0.5초 대기. **수명 없음(부서질 때까지), 시전자당 1개(다시 설치하면 교체)** |
| 아군 | 치유 | - | 포탑은 아군을 쏘지 않는다 |
| 레벨 배율 | 치유는 체력 비율이라 **배율 없음** | 들어오는 피해에 배율을 곱한 뒤 감소 적용 | 포탑 체력·피해에 시전자 레벨 배율 |

### 6-4. 설계 결정
- **치유(TUNER)**: 새 SuperKind `wave`. 별도 개체 없이 기존 `Projectile`에 `fan {origin, dir, spreadDeg, range, healRatio}`를 달았다(스냅샷·`SimView.projectiles`·서버가 그대로 실어 나름, 프로토콜 변경 없음). `pos`는 파면 중심(origin + dir × 진행 거리), 부채꼴 반지름은 진행 거리(range − remaining). 매 틱 파면이 초속 10으로 나아가며(벽 무시, `stepFan`) 부채꼴 안(몸 반지름만큼 여유)에 들어온 살아 있는 아군 파이터를 `hitIds`로 한 번씩만 치유한다 → `heal`(private) → `heal` 사건 `{targetId, amount(실제 회복량), sourceId: 시전자}`. 시전자는 시전 순간(`hitIds`에 미리 넣고) 치유. 가득 찬 아군은 사건이 없다. 적·더미·소환물은 아예 판정 대상이 아니다. 치유로는 궁극기가 차지 않는다. 사거리 끝에서 `projectileEnd(range)`로 사라진다. 시전 사건 `resonance {unitId, projectileId, pos, dir, spreadDeg, range, speed}`. CHAINER가 복사하면 시전자 기준으로 동작한다.
- **방패(BASTION)**: 새 SuperKind `guard`(`dash`가 아니어서 조준 없이 즉시 발동, 바라보는 방향 유지). `Fighter.damageReduceUntilTick`·`damageReduceAmount`: 시전 틱 + `durationSec`(5초)까지 유지. `Sim.damage()`가 레벨 배율을 곱한 뒤 `Math.round(amount × (1 − reduce))`로 줄이므로 화면의 피해 숫자도 줄어든 값이다(지대·충격파 등 모든 피해에 적용). 쓰러지거나 부활하면 초기화. 속박은 이동기만 막으므로 속박 중에도 펼칠 수 있다. 사건 `guard {unitId, untilTick, reduce}`. 다단 `melee`는 연사(`burst` 행동)와 같은 틱 규칙으로 간격마다 `doMelee`를 부른다(`melee` 사건이 연타마다 나온다). BASTION은 11레벨 체력 11000이라 `isTankByHp`와 분류 탱커가 일치하고, 피해를 입으면 궁극기가 조금 찬다. 이제 이동기가 없다(`hasMobilitySkill` false).
- **연쇄(SPARK, 1.1.0 재설계)**: `Projectile.chain {jumps}`. 평타 구슬이 적을 맞히면 `chainFrom`이 맞은 적 위치에서 **일반 투사체**(`sim.projectiles`, 같은 반지름·벽 반지름·속도·피해, 사거리 = 원래 평타 `range`(`chain {jumps, range}`), `chainHit`=이미 맞은 적)를 맞은 적 위치에서 새로 만든다. 표적은 맵 전체에서 가장 가까운(같으면 `units` 순서) 살아 있고 맞힐 수 있는 다른 적(소환 포탑 제외, 벽·시야 무관)이고 이미 맞은 적은 건너뛴다. 구슬은 생성 때 표적 방향으로 한 번 정한 직선으로만 날아가고(유도 없음) 일반 투사체처럼 벽에서 사라진다(다음 틱부터 날아감). 벽 뒤 표적이면 벽에서 끝나고, 표적이 움직이면 빗나갈 수 있다. 사건 `chainHop {unitId(SPARK), fromId, toId, from, to}`가 생성 시점에 한 번 나온다(옛 `arc` 사건은 없어짐). 연쇄 적중마다 궁극기 충전.
- **포탑(SPARK)**: 새 유닛 종류 대신 기존 **turret 더미를 확장**했다: `Dummy {behavior: 'turret', ownerId}`. `ownerId`가 있으면 소환물(SPARK 포탑), 없으면 연습장 turret 더미다. 골렘과 같은 규칙: `isSummon`(골렘·포탑)을 때려서는 궁극기가 안 차고 KO 점수도 없으며, 부서지면 `death` 사건과 함께 사라져 되살아나지 않는다(개체는 남아 다시 쓴다). **수명 없음**(`expireTick`을 쓰지 않는다. 부서질 때까지 유지)·**시전자당 1개**: 다시 설치하면 같은 개체를 새 자리에 새 체력으로 다시 세운다(살아 있던 것을 교체하면 `turret` 사건 `{unitId, turretId, pos, replaced: true}`, 부서진 뒤면 false). 시전자가 쓰러져도 포탑은 그대로 남는다(기존 동작 유지). 연습장·킥오프 규칙은 그대로(공 모드 킥오프에서 골렘·포탑이 사라진다). 포탑은 사거리 안·보이는·시야가 트인 가장 가까운 적(파이터·더미·골렘·적 포탑)에게 interval마다 한 발을 쏜다. 탄은 `Projectile.ownerId = 포탑`, `creditId = 설치한 파이터`: 피해·KO 점수·피해량 집계는 **설치한 파이터 것**(레벨 배율 포함)이지만 설치한 파이터의 궁극기는 차지 않는다. 포탑은 밀리지 않고, 기절하면 쏘지 않는다.
- **봇**: TUNER는 사거리 안 아군(자신 제외 가까운 순)이 체력 60% 미만이면 그 아군 쪽으로 치유파를(적이 없어도, 자신만 다쳤으면 자동 조준), BASTION은 적이 기본 사거리+2 안이면 방패를 펼치고 기본 연타는 붙어서(사거리 70% 유지), SPARK는 적이 포탑 사거리+1 안에서 시야가 트이면 포탑을 세운다.
- **분류**: TUNER는 이 프로젝트 첫 서포터. 분류별 목록(18명): 탱커 BOULDER·GRIZZLE·BASTION, 딜러 VOLLEY·HINAKO·FUSE·SHARD·PRISM·TOTEM·ORBIT·ALEMBIC·SPARK, 인파이터 RIVET, 서포터 TUNER, 암살자 REAPER·FISTER·CHAINER·KARIA.

### 6-5. 새 공개 타입·함수·사건 (렌더·UI가 알아야 할 점)
- `FighterId`: `'tuner' | 'bastion' | 'spark'`, `Role`: `'support' | 'engineer'`, `SuperKind`: `'wave' | 'guard' | 'turret'`.
- `AttackDef.chain {jumps, range, falloff}`, `SuperDef.wave {healRatio}`(각도·사거리·속도는 `spreadDeg`·`range`·`projectileSpeed`), `SuperDef.guard {reduce, durationSec}`, `SuperDef.turret {hp, damage, interval, range, shotSpeed, shotRadius, radius, spawnDist, spawnDelay}`(`duration`·`max` 삭제).
- `Fighter.damageReduceUntilTick`·`damageReduceAmount`(방패 중인지는 `damageReduceUntilTick > tick`), `Projectile.chain`·`creditId`·**`fan`**(TUNER 치유파), `Dummy.ownerId`(포탑 판별 = `behavior === 'turret' && ownerId !== undefined`; `expireTick`은 골렘만).
- 사건: **`resonance`**(옛 `pulse` 교체), `guard`, `arc`, `turret`(위 설명). 포탑의 발사는 `attack {unitId: 포탑}`. 피해 숫자의 `sourceId`는 설치한 파이터다.
- 조준 표시: `melee`는 기존 부채꼴(120°), TUNER `wave`는 120° 부채꼴 사거리 7(`aimShape`의 초록 부채꼴), BASTION `guard`는 즉시 발동이라 조준 표시 없음, SPARK `turret`은 포탑 위치 원 + 사거리 링.
- 렌더는 임시: 모델은 `fighterModel.ts`의 최소 도형(`buildTuner`·`buildBastion`·`buildSpark`), 포탑은 연습장 turret 더미 모델(보라색)을 그대로 쓴다(팀 링·체력 막대 이름·정식 포탑 모델은 다음 단계).

### 6-5b. 렌더·UI 단계 (구현 완료, `docs/07` §8-2b·`docs/08` 참고)
- 모델 3종 정식 도형화, `newFighterFx3.ts` 이펙트, 포탑 모델·팀 링·체력 막대 '포탑', 조준 표시(`pulse`·`turret`·BASTION 돌진 폭 1.0), HUD 방패 아이콘, 목록 18명(6열 3줄) 확인, `tests/new-fighters3.spec.ts`(14개).
- **엔진 변경 때문에 교체가 필요한 렌더 부분**: ① TUNER 궁극기가 부채꼴 초록 관통 투사체로 바뀌면 `pulse` 원형 이펙트(`resonance`)·원형 조준(`aimShape` `pulse`)을 교체, 치유 반짝임(`heal` 사건 처리)은 유지. ② BASTION 궁극기에서 돌진이 빠지면 `aimShape`의 `dash`(폭 1.0)·테스트(`dash:5`)를 방패 상태용으로 교체(돌진 연출은 만들지 않았고 오라·HUD 아이콘만 있다). ③ 포탑이 수명 없는 1개로 바뀌면 `sentryBreak`는 파괴 때만 쓰이므로 그대로, 포탑 설치 이펙트의 '교체(replaced)'는 쓰지 않는다. ④ 부채꼴 각도(80°→120°)는 `melee` 사건의 `spreadDeg`·데이터를 그대로 읽으므로 렌더에 상수가 없다(테스트의 `melee:3.4`·`melee:1.9` 사거리만 확인).

### 6-6. 남은 일
- **1.0.14 렌더 후속(완료)**: ① TUNER 치유파 = `fan` 투사체를 `buildFan`/`fanUpdate`로 매 프레임 반지름에 맞춘 초록 120° 부채꼴(파면 호 + 동심 호 3겹, 깊이 무시, 시전 순간 몸 주변 짧은 파동은 `resonance`), ② BASTION 방패 = 시전 순간 `shieldCast`(육각 링 확장 + 푸른 번쩍) + 5초 오라·HUD 아이콘·끝 0.6초 깜빡, 조준 표시 없음·버튼 누르는 즉시 발동(`input.ts`), ③ 포탑 `replaced`는 이전 위치 `sentryBreak` 후 새 자리 조립. 테스트·문서 갱신 완료.
- 정식 모델·스킨·이펙트(공명파 링·치유 숫자·방패 오라·번개 연쇄선·포탑 모델), 효과음, 조준 표시(`pulse`·`turret`), 포탑 팀 링·이름('포탑').
- 오프라인(`fakeSession`)에서 포탑을 부수면 처치로 세는 문제: `behavior === 'golem'`만 제외하고 있다(포탑도 제외해야 한다).
- 수치는 첫 안이다(플레이 테스트로 조정).
