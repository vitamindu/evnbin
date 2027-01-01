# 14 진화 시스템 (패치 2.1.0, 2.5.0 밸런스 반영)

이 시스템의 **단일 기준 문서**다. 수치를 바꾸면 이 문서와 `src/data/evolution.ts`를 같이 고친다.

## 1. 확정 규칙
1. **재료는 공용 코인**: 파이터 개별 코인은 **2.1.2에서 없어졌다**(2.1.0~2.1.1에 있던 `fighterCoins`, 딜량별 지급표, 결과 화면 코인 칩 모두 삭제). 이제 평소에 경기로 모으는 공용 코인(`Profile.coins`)을 쓴다. 2.1.0 저장본에 남아 있던 `fighterCoins`는 로드할 때 버린다.
2. **진화**: 공용 코인 **5000개**(`EVOLVE_COST`)를 쓰면 그 파이터를 진화(계정당 파이터마다 1회, 영구). **관리자는 코인 없이** 진화한다. 진화한 파이터는 모든 모드(온라인·연습장)에서 효과를 받는다. 부족하면 `not_enough_coins`.
3. **공통 능력치**: 체력 +10%, 피해 +10%.
   - 체력: 레벨(11레벨 ×2) 배율을 곱한 최대 체력에 ×1.1(`round`). 현재 체력은 가득 찬 채 시작.
   - 피해: 자기가 입히는 **모든 피해**(평타·궁극기·장판·폭탄, 소환물(골렘·포탑 등)은 소유자 기준)에 레벨 배율 **뒤** ×1.1.
   - **대상 최대 체력 비례 피해**(CHAINER W의 잃은 체력 비례, KARIA R의 최대 체력 25% 등)도 공격자가 진화했으면 합산 피해에 ×1.1을 한다. 비례분의 레벨 배율 규칙은 그대로(비례분은 레벨 배율 없음). 비례분 계산에 쓰는 체력은 **진화한 대상의 진화 후 `maxHp`**(×1.1 반영) 그대로다.
   - **탱커 취급 불변**: `isTankByHp`와 탱커 궁극기 충전 규칙은 진화 전 `def.hp × powerMult(11)` 기준을 그대로 쓴다(진화로 10000을 넘어도 탱커 아님, BOULDER는 그대로 탱커).
4. 진화한 파이터 아래에 **옅은 보라색 원**이 모든 플레이어에게 보인다(렌더는 UI 단계). 1단계에서는 `Fighter.evolved`가 스냅샷으로 전달되는 것까지.

## 2. (삭제) 코인 지급표
파이터 개별 코인 지급은 2.1.2에서 없어졌다. 공용 코인 획득량은 기존 경기 보상(`COINS_WIN`/`COINS_OTHER`) 그대로다.

## 3. 파이터별 능력(공통 체력 +10%·피해 +10% 외)
구현 해석 칸은 능력을 구현하는 단계에서 채운다(정정이 필요하면 이 칸과 `EVOLUTION_ABILITY`를 같이 고친다). 수치는 `src/data/evolution.ts`의 `EVOLUTION_ABILITY`, 순수 계산 함수는 `src/game/evolution.ts`.

| 파이터 | 능력 | 구현 해석 |
|---|---|---|
| RIVET | 궁극기 적중 시 대상 3초간 30% 둔화 | 궁극기 탄(Scrap Cannon)이 파이터에게 적중할 때마다 `slowedUntilTick`/`slowAmount`(3초, 0.3). 이미 둔화 중이면 더 긴 시간·더 큰 값을 유지(합산 없음). 평타·복사 궁극기(CHAINER)는 해당 없음. 사건 `slow`. 수치 `EVOLUTION_ABILITY.rivet` |
| VOLLEY | 이동속도 +7%, 사거리 +1칸 | 이동속도 ×1.07(2.5.0: ×1.13 → ×1.07), 평타·궁극기 사거리 +1칸(탄 사거리와 자동 조준 반경 모두). 공용 함수 `src/game/evolution.ts`의 `effectiveRange(f, 기본 사거리 또는 spec)`·`effectiveMoveSpeed(f, 기본 속도)`를 sim·UI 조준 표시·클라이언트 예측이 같이 쓴다 |
| BOULDER | 체력 50% 이하일 때 재장전 속도 2배(약간 붉게) | 매 틱 `hp/maxHp ≤ 0.5`(정확히 50% 포함)이면 재장전 ×2, 회복해 넘으면 다시 ×1. 렌더는 `boulderEnraged(f)`로 붉게 칠한다 |
| HINAKO | 평타 적중 시 평타 0.5칸 즉시 재장전 | 평타 투사체가 적에게 맞을 때 한 번 `ammo += 0.5`(2.5.0: 0.7 → 0.5)(최대 탄창 이내로 자름). 실제로 찬 양이 0보다 크면 사건 `evolveReload`. 궁극기(점프 폭탄)는 해당 없음 |
| FUSE | 자신의 폭탄에 자기가 맞으면 1초간 공중부양해 이동(궁극기에 맞으면 더 멀리) | **해석(정정 가능)**: 자기 폭탄(평타·궁극기)의 폭발 범위에 자신이 들어 있으면 피해는 없고(원래 아군 피해 없음), 폭발 중심 반대 방향(폭탄이 2개면 먼저 터지는 쪽 기준)으로 1초 동안 `leap`처럼 공중 이동(맞힐 수 없음, 벽·물 통과). 평타 폭탄 2.5칸, **궁극기 폭탄 4.5칸**. 착지가 벽·맵 밖이면 점프와 같은 보정(`LEAP_LAND_SEARCH`). 공중부양 중에는 재발동 없음. 사건 `levitate` |
| SHARD | 평타가 최대 사거리에 닿으면 파편이 바깥쪽으로 회전하며 흩어짐 | **해석(정정 가능, 사용자 정정 반영)**: 평타가 끝난 자리(적중·벽·사거리 끝, 원래 파편이 갈라지는 모든 경우)에서 **원래 6갈래 파편을 대체**한다. 개수·피해(데이터 468, 11레벨 936)·속도·사거리는 기존 파편과 같고, 직선이 아니라 **끝난 지점을 중심으로 소용돌이처럼 돌며 바깥으로 퍼진다**(제자리 회전이 아님; 중심에서 0.3칸에서 출발, 진행 방향이 바깥 방향보다 60° 시계 방향으로 벌어짐 = `Projectile.swirl`). 공통 ×1.1이 곱해진다. 사건 `shardScatter`. 렌더: SHARD 평타 탄은 동그란 구슬, 파편(`Projectile.fragment`, 진화 여부와 무관)은 작은 삼각형 |
| GRIZZLE | 궁극기 사용 시 3초간 이동속도 +20% | 궁극기를 쓰는 **순간**(점프 시작)부터 3초(`Fighter.speedBoostUntilTick`, 점프 시간 포함) 이동속도 ×1.2. 다시 쓰면 그 시점부터 3초로 갱신(중첩 없음). 죽거나 부활하면 사라짐. 복사 궁극기(CHAINER)는 해당 없음. 사건 `speedBoost`. 공용 `effectiveMoveSpeed(f, 기본 속도, tick)`(tick을 줘야 반영)·`grizzleBoosted(f, tick)`. 수치 `EVOLUTION_ABILITY.grizzle` |
| PRISM | 탄환이 벽에 튕기면 피해 1.5배(궁극기 포함, 한 번만 적용) | **해석(정정 가능)**: 진화한 PRISM이 쏜 탄이 벽에 한 번이라도 튕기면 `Projectile.bouncedBoost`가 켜지고, 그 탄이 **처음 명중**할 때 기본 피해에 ×1.5(레벨 배율·공통 ×1.1보다 앞)를 곱한 뒤 꺼진다(투사체당 한 번, 사거리 보너스 등 다른 규칙은 불변). 튕김 전에 맞으면 보너스 없음. 사건 `bounceBoost`. 수치 `EVOLUTION_ABILITY.prism` |
| REAPER | 적을 처치하면 체력 2000 회복 | 내가 막타를 쳐 적 파이터(또는 연습장 더미)가 쓰러지면 최대 체력까지 2000 회복(`heal` 사건). **고정 수치**라 레벨·진화 배율을 곱하지 않는다. 소환물(골렘·포탑)이 쓰러져도 없음, 내 소환물이 막타를 쳐도 주인이 받음. 어시스트 없음. 수치 `EVOLUTION_ABILITY.reaper.healOnKill` |
| FISTER | 궁극기 착지 지점 반경 1칸에 피해 1800 | 점프(Rooftop Leap)가 착지하는 순간 착지 지점 반경 1칸(+대상 반지름) 안의 적 전부에게 한 번 피해(11레벨 1800 = data 900×2, 이어서 공통 ×1.1). 넉백·벽 파괴 없음, 날아가는 중에는 피해 없음. 사건 `fisterLand`(착지 지점·반경, 피해는 `hit`). 수치 `EVOLUTION_ABILITY.fister` |
| CHAINER | E 스킬 쿨타임 5초 | 콤보(E1→E2→W)가 끝나는 순간부터 세는 E1 재사용 대기시간 7초 → 5초. 콤보 제한시간(5초)·다른 값은 불변. 공용 `effectiveSkillCooldown(f, 기본초)`(UI 쿨다운 링은 `src/ui/battle/input.ts`에서 이 함수를 써야 함). 수치 `EVOLUTION_ABILITY.chainer` |
| KARIA | 대지 평타 피해 2배(원래 1.6배), 수풀 평타 은신 +0.5초, 물 평타 속박 +0.5초 | 대지: 체력 50% 이하 대상에게 원소 Q·처형 피해 ×2(data의 bonus 0.6 대신 1.0, 조건 불변). 수풀: 원소 Q를 쓰는 순간의 은신 2초 → 2.5초. 물: 속박 1초 → 1.5초(뒤의 1초 20% 둔화는 그대로 이어짐). 공용 `effectiveEarth/effectiveStealthSec/effectiveRootSec`. 수치 `EVOLUTION_ABILITY.karia` |
| TOTEM | 소환수 체력 +2000, 이동속도 +20%, 피해량 +20% | **해석**: 소환수 = 이끼 골렘. 체력 +2000은 "11레벨 기준"이라 data는 1000(1레벨)이고 레벨 배율을 곱한다(11레벨 +2000). 걷는 속도 ×1.2, 내리치기 피해 ×1.2(공통 ×1.1이 그 뒤에 곱해짐). 골렘 체력은 소환하는 순간 정해진다. 복사 궁극기(CHAINER)·미진화는 해당 없음. 공용 `totemGolem(f)`. 수치 `EVOLUTION_ABILITY.totem` |
| ORBIT | 10초마다 강력 로켓 장전, 다음 평타가 강력 로켓(피격 범위 1.5배, 반경 1칸 이내 벽 파괴) | **해석**: 경기 시작·부활 10초 뒤 장전(2.5.0: 15초 → 10초)(`Fighter.heavyRocketReady`, 사건 `heavyRocketReady`). 장전돼 있는 동안은 시간이 흐르지 않고, **평타를 쏘는 순간** 10초를 다시 센다(`heavyRocketAtTick`). 장전 후 다음 평타 한 발이 강력 로켓: 탄 반지름 ×1.5(벽 판정 반지름은 그대로 — 좁은 틈은 같이 지나감), `Projectile.heavyRocket`, 사건 `heavyRocket`. 피해·불길·탄속·탄창 소모는 일반 평타와 같다(탄창이 없으면 못 쏘므로 장전은 유지). 탄이 끝나는 자리(적중·벽·사거리 끝) 반경 1칸의 부서지는 벽을 부순다(단단한 벽 제외, 사건 `heavyRocketBlast` + 기존 `wallsBroken`). 궁극기 포격은 해당 없음. 수치 `EVOLUTION_ABILITY.orbit` |
| ALEMBIC | 평타가 아군에게는 50%의 회복을 제공 | **해석**: 평타 병이 터질 때 폭발 범위 안 **아군 파이터(자신 제외)**를 평타 폭발 피해(레벨 배율 → 진화 ×1.1을 곱한 값)의 50%만큼 회복(`heal` 사건, 최대 체력 이내). 불길 웅덩이·궁극기·복사 궁극기는 해당 없음. 아군은 원래도 피해를 안 받는다. 벽과 상관없이 폭발 범위만 본다. 수치 `EVOLUTION_ABILITY.alembic.healRatio` |
| TUNER | 궁극기가 적에게 800 피해, 평타가 팀원에게 적중하면 체력 550 회복(자신 제외) | **해석**: 궁극기 치유파가 부채꼴 안 **적**(파이터·더미·소환물)에게도 한 번씩 피해 data 400(11레벨 800, 2.5.0: 1000 → 800, 레벨 ×·진화 ×1.1 적용). 치유파는 벽을 뚫고 아군을 치유하지만 **피해는 시야가 트인 적에게만**(벽 너머는 못 맞힘). 평타 부채꼴에 닿은 팀원 파이터(자신 제외, 시야가 트인)는 **고정 550** 회복(2.5.0: 700 → 550, 레벨·진화 배율 없음, `heal` 사건 sourceId = TUNER). 복사 궁극기는 해당 없음. 수치 `EVOLUTION_ABILITY.tuner` |
| BASTION | 수풀에 있으면 궁극기 충전·체력 회복·피해 +10% | **해석(비율은 임의로 정함, 정정 가능)**: 수풀(`inBush`)에 있는 동안 ① 궁극기 충전량(적중·피격) ×1.3 ② 전투 중에도 최대 체력의 3%/초 추가 회복(기본 회복과 별개, 사건 없음) ③ 입히는 피해 ×1.1(공통 ×1.1에 한 번 더). 공용 `bastionInBush(f)`·`superChargeMult(f)`·`evolveExtraDamageMult(f)`(렌더·표시용). 수치 `EVOLUTION_ABILITY.bastion` |
| SPARK | 포탑이 0.2초마다 300 피해, 궁극기 충전 속도 +20% | **해석**: 포탑의 발사 간격 0.5초 → 0.2초(6틱), 한 발 피해 data 150(11레벨 300, 2.5.0: 500 → 300. 미진화 포탑은 250/500 그대로라 진화 포탑이 한 발은 약하고 간격이 짧다), 공통 ×1.1. 궁극기 충전은 SPARK의 모든 충전량(적중·피격) ×1.2. 설치 직후 지연·사거리·체력은 불변. 수치 `EVOLUTION_ABILITY.spark`, 공용 `superChargeMult(f)` |
| SNARE | 궁극기 덫의 폭발에 넉백 대신 2초 기절이 붙는다 | **해석**: 진화한 SNARE(CHAINER가 복사한 덫은 해당 없음)의 덫 폭발은 범위 안 적에게 넉백을 주지 않고 `stunnedUntilTick = 폭발 틱 + 60`(2초)을 건다(`stun` 사건, 진행 중이던 행동은 끊긴다). 피해는 공통 ×1.1(11레벨 1600 → 1760). 소환물·연습장 더미도 기절한다. 진화하지 않으면 넉백 1.25만. 수치 `EVOLUTION_ABILITY.snare = { stunSec: 2 }`, 설명 `EVOLUTION_TEXT.snare`(19번째 능력) |
| VELIKA | E2 돌진 기절 1.25초 + 구속 영역 안 대상에게 피해 +25% | **해석**: 진화한 VELIKA의 E2 돌진 기절 0.75초 → 1.25초(`stunSec` 대신 `e2StunSec`). R 구속 영역이 서 있는 동안 **그 영역의 대상**에게 주는 **VELIKA의 모든 피해**(기본·강화 평타 Q1·Q2·E2 돌진 포함)에 ×1.25가 공통 ×1.1과 **같은 반올림 안에서 곱해진다**(`cageBonusMult`). 영역이 풀리면 사라진다. CHAINER가 복사한 R·미진화는 해당 없음. 수치 `EVOLUTION_ABILITY.velika = { e2StunSec: 1.25, rTargetBonus: 0.25 }`, 설명 `EVOLUTION_TEXT.velika`(20번째 능력, 엔진·데이터 구현 완료 / 렌더·UI는 후속 단계) |
| MITE | 궁극기 머리가 폭발하면 그 자리에 육각형 모양으로 폭탄 6개 | **해석**: 진화한 MITE(CHAINER 복사 제외)의 머리가 **폭발**했을 때(적이 부숴 사라진 경우 제외) 폭발 자리를 중심으로 한 변 1.3칸 정육각형 꼭짓점 6곳(이동 불가 타일은 건너뜀)에 평타 폭탄과 같은 성질(착지 0.3초 뒤 가동, 반지름 1.0, 닿으면 1명 단일 대상 1000×레벨×1.1, 5초 뒤 피해 없이 소멸)의 폭탄을 놓는다(`mineSetPlaced` shape 'hexagon'). 수치 `EVOLUTION_ABILITY.mite` |
| ARCADE | 궁극기 영역 안 아군 이동 속도 +25% | **해석**: 진화한 ARCADE가 세운 기계(CHAINER 복사 제외)의 영역(반경 3) 안 **아군 전원(본인 포함)**의 이동 속도 ×1.25. `Fighter.arcadeSpeed`를 매 틱 채우고 `effectiveMoveSpeed`가 읽는다(다른 진화 속도와 곱). 수치 `EVOLUTION_ABILITY.arcade` |
| CASK | 궁극기를 두 번 연속 쓸 수 있다 | **해석**: 진화한 CASK가 굴러가기를 쓰면 충전이 남고(`Fighter.caskSecondUntilTick`), 첫 굴러가기가 끝난 뒤 5초(`EVOLUTION_ABILITY.cask.secondWindowSec`) 안에 다시 누르면 충전을 써서 두 번째가 나간다. 안 쓰면 충전이 비워진다(`docs/19-cask-spec.md`) |
| MORTAR | 폭탄 포탑이 가장 가까운 적 대신 반경 10칸 안 모든 보이는 적에게 포탄을 쏜다 | `EVOLUTION_ABILITY.mortar.range`(10). 적마다 포탄 한 발(`docs/20-mortar-spec.md`) |
| BOOMER | 회전 베기 중 이동 속도 +20%, 받는 피해 −20% | `EVOLUTION_ABILITY.boomer`(moveSpeedMult 1.2, damageReduce 0.2). 이속은 기본 ×1.3에 곱해진다(`docs/21-boomer-spec.md`) |

설명 텍스트는 `EVOLUTION_TEXT`(`src/data/evolution.ts`)와 같게 유지한다.

## 4. 데이터·API·프로토콜 위치
- 데이터: `src/data/evolution.ts` — `EVOLVE_COST`(5000), `isEvolvable`, `EVOLUTION_HP_MULT`, `EVOLUTION_DAMAGE_MULT`, `EVOLUTION_TEXT`.
- 프로필: `evolved?: FighterId[]`(서버 `normalizeProfile`이 옛 저장본을 빈 값으로 이전, `src/net/accountApi.ts`·`src/state/profile.ts`의 `isEvolved(p, id)`).
- 서버(`server/accounts.ts`): `evolveFighter`(공용 코인 5000 소모), `isEvolved`. `server/app.ts` `startMatch`가 계정의 evolved를 로스터에 채운다(클라이언트가 보낸 값은 안 믿음. 봇·게스트는 false).
- HTTP: `POST /api/evolve {fighterId}` → `{ profile, username }`. 오류: `bad_request`(모르는 파이터), `already_owned`(이미 진화), `not_enough_coins`(코인 5000개 부족), `unauthorized`. 클라이언트 `evolveFighter(id)`(`src/net/account.ts`).
- 프로토콜(`PROTOCOL_VERSION` 그대로 2, 추가 필드는 모두 옵션): `MatchRosterEntry.evolved?`.
- 엔진: `SpawnFighter.evolved`, `Fighter.evolved`(다음 단계 능력은 `f.evolved`로 읽는다), `src/net/roster.ts rosterSpawns`가 전달, `Sim.damage()`가 ×1.1 적용(`evolveMult`). 오프라인 연습장은 `BattleSession`이 로컬 프로필 evolved로 결정(`BattleOptions.evolved`로 강제 가능). 테스트에서는 `makeSim`의 `{ evolved: true }`.

## 5. 단계 진행 상태
| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | 틀: 데이터·서버·코인·진화 API·경기 전달·엔진 공통(체력·피해) | 완료 |
| 2 | 파이터별 능력 22개(21·22번째 MITE·ARCADE는 파이터 추가와 함께 엔진·데이터 구현, 렌더·UI는 후속 단계. 20번째 VELIKA는 엔진·데이터 구현 완료, 렌더·UI는 후속 단계. 19번째 SNARE는 파이터 추가와 함께 엔진·데이터 구현 완료, 렌더·UI는 SNARE 3단계): **2-1단계(RIVET·VOLLEY·BOULDER·HINAKO·FUSE·SHARD)·2-2단계(GRIZZLE·PRISM·REAPER·FISTER·CHAINER·KARIA) 완료**, **2-3단계(TOTEM·ORBIT·ALEMBIC·TUNER·BASTION·SPARK) 완료** → 능력 18개 모두 구현 | 완료 |
| 3 | (옛 계획 3단계: UI) → 5단계에서 구현 | 5단계로 이동 |
| 4 | 패치노트·버전 2.1.0 | 예정 |
| 5 | UI·렌더·클라 예측: 진화 화면, 결과 코인, 연보라 원, 능력 연출, 조준·예측 정합, 가짜 계정 | 완료 |

테스트: `tests/unit/net/evolution.test.ts`, `tests/unit/game/evolution-common.test.ts`, `tests/unit/game/evolution-batch1.test.ts`(6개 능력), `tests/unit/game/evolution-batch2.test.ts`(2-2단계 6개 능력), `tests/unit/game/evolution-batch3.test.ts`(2-3단계 6개 능력 + 미진화 회귀).

렌더용 추가 필드·사건(`src/game/types.ts`): `Fighter.speedBoostUntilTick`(GRIZZLE 증가 중), `Projectile.bouncedBoost`(PRISM 튕긴 탄), 사건 `speedBoost`·`fisterLand`·`bounceBoost`.
2-3단계 렌더용 추가: `Fighter.heavyRocketReady`·`heavyRocketAtTick`(ORBIT 진화, 충전 표시·장전 표시), `Projectile.heavyRocket`(강력 로켓 강조), 사건 `heavyRocketReady`·`heavyRocket`·`heavyRocketBlast`. BASTION은 새 필드 없이 `bastionInBush(f)`로 수풀 효과 표시. 모두 진화한 해당 파이터에게만 생긴다.

## 6. 5단계(UI·렌더·클라 예측) 구현 위치
- **진화 화면**: `src/ui/screens/fighterDetail.ts`의 진화 카드(`.evo-card`, 화면 오른쪽 위). `코인 3,700 / 5,000`(공용 코인), 진행 막대, 능력 설명(`EVOLUTION_TEXT`), 진화 버튼(`.btn-evolve`, 코인 5000개 이상 또는 관리자) → 확인창(`.evo-confirm`) → `evolveFighter(id)`(`src/ui/account/accountApi.ts` → `src/net/account.ts` `POST /api/evolve`). 진화했으면 `진화 완료` 표시. 게스트는 안내 문구 + 누르면 토스트, 코인 부족은 토스트(`not_enough_coins` → "코인이 부족해요", `already_owned` → "이미 진화했어요"). 아이콘 `fighterCoin`·`evolve`는 `src/ui/icons.ts`.
- **결과 화면**: 2.1.2부터 파이터 코인 칩 없음.
- **렌더**: `src/render/battle/evolveFx.ts`(`EvolveFx`) 한 곳에 모았고 `battleView.ts`가 `snapshot`·`applyEvents`·`frame`에서 부른다.
  - 진화한 파이터 발밑 옅은 연보라 원(`evolve-disc`, `Fighter.evolved` 기준, 모든 플레이어에게 보임, 불투명 0.26).
  - GRIZZLE 이동속도 증가(`grizzleBoosted`): 약간 주황색의 아주 작은 위쪽 화살표가 발밑에서 올라옴.
  - FISTER 착지(`fisterLand`): 바닥이 살짝 갈라지는 금 + 옅은 흙먼지 고리.
  - PRISM 강화 탄(`Projectile.bouncedBoost`): 팀 색을 밝게 섞은 빛이 탄을 감쌈(탄환 색 규칙 유지), `bounceBoost` 명중 시 작은 빛 고리.
  - BOULDER 격노(`boulderEnraged`): 몸 재질을 복제해 약간 붉게. FUSE `levitate`: 연보라 반짝임. SHARD `shardScatter`: 소용돌이 조각. ORBIT: **충전 게이지**(평타 버튼 둘레 `.heavy-ring` + 월드 발밑 호 `orbit-gauge`, `heavyRocketAtTick` 기준 `loadSec`=10초(데이터에서 읽음) 중 경과 비율, 장전되면 가득 + 금색 맥동 + READY; 조준선 폭 1.5배; docs/08 §5), 장전(`heavyRocketReady`)되면 머리 옆 작은 빛, `Projectile.heavyRocket`은 1.5배 크기 + 빛, `heavyRocketBlast`는 큰 충격 고리. BASTION `bastionInBush`: 작은 녹색 +. RIVET 둔화(`slow`): 작은 아래쪽 화살표. HINAKO `evolveReload`: 작은 + 반짝임.
- **조준·입력**: `src/ui/battle/input.ts`가 조준 사거리(`effectiveRange`, VOLLEY +1칸, 마우스 조준 포함)와 E 스킬 쿨다운 링(`effectiveSkillCooldown`, CHAINER는 5초 기준 링 `has-ring`, KARIA 링도 같은 함수)을 쓴다.
- **예측**: `src/net/predict.ts` `Predictor`가 `effectiveMoveSpeed(f, base, tick)`을 쓴다(진화 여부는 생성자 5번째 인자, GRIZZLE 증가 끝 틱·서버 틱은 `reconcile(ack, server, tick)`로 받음). 둔화·지대 감속은 예전부터 예측하지 않는다(서버가 보정).
- **가짜 계정·세션**(`?fakeonline`): 가짜 계정이 `evolveFighter`(공용 코인 5000개, 관리자 무료)와 `evolved`를 저장하고, 가짜 경기는 내 진화 여부를 명단에 싣는다.
- 테스트: `tests/evolution.spec.ts`(E2E), `tests/unit/net/predictEvolved.test.ts`.

## 2.9.0 이후 추가 파이터의 진화 능력
| 파이터 | 진화 능력 |
|---|---|
| SLUGGER | 궁극기 껌 공이 적을 맞히면 두 갈래(±25°)로 분열(최대 2개) |
| DUNE | 모래폭풍 지속 +3초 |
| MIST | 궁극기 향 장막 반경 +25% |
| FLINT | 달궈진 탄이 처음 빗나가면 한 번 유지 |
| VOLTA | 질주 중인 자신·아군의 재장전 속도 +30% |
| PARCEL | 배송 거점의 드론 2기 |
| TREMOR | 이동 속도 +10%(항상), 궁극기를 쓰는 동안 받는 피해 −50% |
| KILN | 흙구슬이 처음 떨어진 자리에서 터지면 반경 1.2 → 1.5, 피해 2300(공통 +10%는 그 위에 곱함) |
| BELLOWS | 궁극기에 밀린 적이 벽에 닿으면 2초 기절 |
| BEACON | 등불 새를 조종하는 동안 본체가 받는 피해 −90% |
| COG | 경기는 0단계로 시작. 궁극기로 한 번 1단계에 오른 뒤에는 쓰러지거나 골 뒤 재시작해도 1단계 유지(진화 전에는 0단계로) |
| BOBBIN | 궁극기에 맞은 적을 돌진 최대 거리(6칸)까지 밀고 감, 적을 꿰뚫을 때마다 최대 체력 8% 회복. 체력 비율 피해(40%·20%)에는 진화 +10%가 붙지 않는다 |
| KINGER | 변신 시간 8초 → 12초, 변신한 동안 이동 속도 +15%. 잃은 체력 비례 피해에는 진화 +10%가 붙지 않는다 |
| MASQUE | 네 번째 평타 뒤 이동 속도 증가 +25% → +40%. 잃은 체력 비례 피해에는 진화 +10%가 붙지 않는다 |
| SIZZLE | 기름 웅덩이를 2개까지 깔 수 있고, 서로 닿으면 불이 옮겨붙는다 |
| DOZE | 잠든 적이 받는 첫 피해 +1000(부가 피해라 궁극기를 채우지 않는다) |
| HIVE | 벌침이 첫 대상을 꿰뚫고 한 명 더 맞힌다(적·아군 모두) |
| KETTLE | 분노가 5칸 다 찬 동안 받는 피해 -20% |
| RALLY | 보급 음료가 2병 떨어진다(한 사람에게 겹치지 않는다) |
| SKID | 급커브(궁극기)를 2번까지 모아 둘 수 있다 |
| GAVEL | 유죄인 적이 쓰러지면 6칸 안의 가장 가까운 적에게 옮겨 간다 |
| BLOT | 평타 잉크가 붙은 적은 터질 때까지 20% 느려진다 |
| BAIT | 바늘이 벽에 걸려도 도착한 자리 반경 1.5칸의 적이 0.5초 기절 |
| FOLIO | 돌아온 책장을 받을 때마다 체력 300 회복(최대 1500) |
