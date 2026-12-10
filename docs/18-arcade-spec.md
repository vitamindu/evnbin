# 18 ARCADE 명세서 (오락실 기계 소년 · 로드맵 9번)

**상태: 확정.** 1단계(엔진·데이터·테스트·봇) 구현됨(서버는 기존 `units`/`projectiles`로 통과, 새 필터 없음). 렌더·UI 구현됨(§7-1). 패치 노트·버전은 다음 단계. 이 문서가 구현 계약서다.
이 프로젝트의 오리지널 파이터다(`CLAUDE.md`). 수치는 **11레벨 기준**으로 적고 `src/data`에는 **÷2**를 넣는다. 거리는 타일, 시간은 초(30틱/초).

## 1. 컨셉
오락실 기계 소년. **멀리서 가는 빛줄기 6발을 좁게 모아 쏘는 점사**(RIVET의 근거리 넓은 산탄과 다르다)로 싸우고, 궁극기로 **오락실 기계**를 세워 그 주변 아군의 공격력을 올린다. 분류는 딜러(원거리).

## 2. 기본 정보
| 항목 | 값 |
|---|---|
| id / 이름 | `arcade` / ARCADE (임시) |
| 분류(group) / 세부 역할(role) | 딜러(원거리) / 버프형 (`buffer`, 새 Role) |
| 체력 | 데이터 4950 / **11레벨 9900**(탱커 기준 10000 미만 → 딜러, `isTankByHp` false) |
| 이동 속도 | 2.3 |
| 팔레트(primary / secondary / accent) | #8a4dff(오락실 보라) / #1c1b3a(어두운 남색) / #34e6d0(네온 청록) (+ skin #e9b98f, dark #0d0c22) |
| tagline | 동전 한 닢이면 충분해. 게임은 이제부터야. |

## 3. 평타 — Pixel Burst (빛줄기 6연사)
| 항목 | 값 |
|---|---|
| 종류 | `burst` 6발. 새 AttackDef 필드 `spreadJitterDeg: 2`, `projectileLength: 0.84` |
| 피해 | 데이터 340 / **11레벨 680**, 발당. 6발 중 **맞은 만큼**(관통 없음, 처음 맞은 적에서 멈춤) |
| 발사 간격 | **0.07초**(2.1틱) → 틱 단위로는 0·3·5·7·9·11틱째 발사 |
| 방향 | 발사 순간마다 조준 방향에 **±2°** 시드 난수 퍼짐(`sim.rng`, 같은 시드 → 같은 결과). 조준 방향은 누른 순간 고정(SNARE와 같이 연사 중 스틱 변경은 반영 안 됨) |
| 탄 굵기 | 처음 값 **0.10 × 1.3 = 0.13**(맞히는 반지름과 보이는 굵기 모두, `projectileRadius`) |
| 탄 길이·간격 | 탄속 14 × 발사 간격 0.07 = **0.98칸**마다 한 발. 보이는 길이 **0.84**(`projectileLength`) → 끝과 끝 사이 **0.14칸**, 겹치지 않는다 |
| 틱 흔들림 보정 | 0.07초는 틱(0.033초)에 안 맞아 발사가 틱 단위로 흔들린다. 틱이 늦은 만큼(`틱 − 예정 시각`) × 탄속만큼 **앞서 간 자리에서 시작**해 탄 사이 간격이 항상 0.98로 일정하다(벽 안이면 보정 생략) |
| 탄마다 roll | `Projectile.roll`: ±0.5rad(약 ±29°) 시드 난수. 진행 축 둘레의 보이는 회전(렌더용) |
| 사거리 / 탄속 | 7.5 / 14 |
| 탄창 / 재장전 | 3칸 / 1.9초 |
| 적중당 궁극기 충전 | 0.04(내가 정한 값, 6발 모두 맞으면 0.24 = SNARE 부채꼴 3발과 같다) |
| 탄 색 | 규칙대로 보는 사람 기준 우리 파랑 / 상대 빨강(렌더) |

## 4. 궁극기 — Cabinet Deploy (오락실 기계)
| 항목 | 값 |
|---|---|
| 종류 | `cabinet`(새 SuperKind). `SuperDef.cabinet = { hp: 2800, radius: 0.6, maxAimRange: 5, auraRadius: 3, damageBonus: 0.35 }` |
| 설치 | 조준 지점(스틱 비율 × **최대 5칸**, **벽 너머 가능**, 막힌 자리면 가까운 빈 곳 `findLanding`)에 세운다. 소환물(`Dummy`, `behavior 'cabinet'`) |
| 체력·수명 | 데이터 2800 / **11레벨 5600**(소유자 레벨 배율). **유지 시간 무제한**. **시전자당 1대**(다시 세우면 이전 기계 제거, `cabinetDeployed.replaced`), 적이 부수면 사라진다(`cabinetBroken` + `death`) |
| 몸 | 단단한 개체: **적 탄을 막는다**(적의 `Projectile`이 소환물처럼 맞고 멈춤, 아군 탄은 통과). **이동은 막지 않는다**. 밀리지 않는다. 소환물이라 처치 점수·충전·킬 로그 없음 |
| 영역 | 기계 중심 **반경 3칸** 원(적에게도 보이는 바닥 보라색 원, 서버 필터 불필요). 영역 안 **아군(본인 포함)이 주는 모든 피해 +35%** |
| +35%가 걸리는 피해 | **공격력 증가**로 읽어 대상 **최대 체력 비례 피해를 포함한 모든 피해**(평타·궁극기·장판·덫·폭탄·소환물이 주는 피해 포함, 사용자 정정 반영). 레벨 배율 → 진화 ×1.1 → ARCADE ×1.35를 **곱셈**으로 합친다(`round(레벨 적용 피해 × 진화 × 1.35)`). 기계가 여럿이어도(CHAINER 복사 포함) 중복 없이 한 번 |
| 영역 판정 기준 | 피해를 **준 쪽의 위치**가 영역 안인가(그 순간). 소환물이 주는 피해(SPARK 포탑·TOTEM 골렘·MITE 머리)는 **소환물 위치**, 그 외(덫·폭탄·장판 등 개체 없는 피해)는 **소유자 위치** |
| 표시 | `Fighter.arcadeBuffed`: 영역 안 아군(살아 있는) → 약간 보라색(렌더). 매 틱 갱신, 기계가 죽으면 즉시 풀림 |
| CHAINER 복사 | 가능(소유자 CHAINER, `Dummy.superSourceId: 'arcade'`, 수치는 ARCADE 것). 피해 +35%는 적용되지만 **진화 이동 보너스는 복사 기계에는 없다** |

## 5. 진화 능력(`docs/14`) — 사용자 확정
**영역 안 아군(본인 포함)의 이동 속도 +25%.** `Fighter.arcadeSpeed`를 매 틱 채우고(진화한 ARCADE 본인의 기계 영역 안), `src/game/evolution.ts` `effectiveMoveSpeed`가 ×1.25를 곱한다(다른 진화 속도와 곱셈). 공통 체력 +10%·피해 +10%는 그대로.
- `EVOLUTION_ABILITY.arcade = { moveSpeedMult: 1.25 }`, `EVOLUTION_TEXT.arcade = '궁극기 영역 안의 아군은 이동 속도 +25%.'`
- 클라이언트 예측(`src/net/predict.ts`)은 처음에 `arcadeSpeed`를 몰랐다(서버 위치로 보정됨) → 렌더 단계에서 `Predictor.reconcile`이 `arcadeSpeed`를 읽도록 반영했다(§7-1).

## 6. 렌더·UI에 줄 것
**사건**: `cabinetDeployed { unitId, cabinetId, pos, replaced, auraRadius }`, `cabinetBroken { cabinetId, unitId, pos }`(+ 일반 `death`).
**필드**: 기계 = `Dummy { behavior: 'cabinet', ownerId, superSourceId?, hp, maxHp, radius 0.6 }`(영역 반경은 `getFighter('arcade').super.cabinet.auraRadius` = 3). `Fighter.arcadeBuffed`, `Fighter.arcadeSpeed`(진화 이동 보너스 중, 표시용으로 쓸 수도 있음). 탄: `Projectile.roll`(라디안), `Projectile.length`(0.84), 굵기 = `radius`.
**조준 표시**: 평타 = 단일 직선(±2° 퍼짐은 표시하지 않아도 됨, 사거리 7.5). 궁극기 = 조준 지점(스틱 비율 × 5칸)에 기계 자리 + 반경 3 보라 원 미리보기.

## 7. 구현·해석 기록
- 위 "+35% 비례 피해 포함"은 처음 지시(보수적으로 제외)에서 **사용자 정정으로 포함**으로 바뀌었다.
- 연사 중 조준 변경은 SNARE처럼 반영하지 않는다("각 발사 순간의 조준 방향" = 발사 시작 순간에 고정된 방향 + 발마다 ±2° 퍼짐으로 구현).
- 기계 hp에는 진화 체력 +10%를 적용하지 않는다(파이터 본체만).
- 봇: 평타는 사거리 안 적에게, 궁극기는 적이 평타 사거리+1 안이고 시야가 트였을 때 적 쪽 `CABINET_FORWARD`(2)칸 앞에 세운다.
- 테스트: `tests/unit/game/arcade.test.ts`(스탯·6발 틱·±2°·roll·탄 간격·피해·사거리·기계 설치/벽 너머/교체/무제한/파괴·탄 막음·이동 통과·+35% 곱셈·비례 피해·소환물 피해·표시 필드·진화 이동 +25%·CHAINER 복사·결정성·봇).

## 7-1. 렌더·UI 구현 기록
- **모델·이펙트**: `buildArcade`(`fighterModel.ts`), 기계 개체 `buildCabinetModel`(`dummyModel.ts`), `ArcadeFx`(`src/render/battle/arcadeFx.ts`). 자세한 구조는 `docs/07` §8-2e.
- **빛줄기**: `Projectile.length`가 있는 비궁극기 탄이면 `buildBeam`(`battleView.snapshot`의 `isBeam`). 길이·굵기·roll은 엔진 값 그대로(굵기 0.13 = ×1.3), 색은 팀 색 규칙(아군 파랑 → 보라 / 적 빨강 → 분홍 보라 그라데이션). 일반 탄의 크기 보정(`scale`)은 건너뛴다.
- **기계 영역**: `behavior 'cabinet'` 개체마다 반경 `super.cabinet.auraRadius`(3)의 보라 원(상태 기반, 기계가 죽으면 사라짐). 영역 안 아군(`arcadeBuffed`)은 `EvolveFx.setBuff`로 몸 재질을 복제해 살짝 보라색. 진화 `arcadeSpeed`는 몸 둘레 위쪽 화살표 3개.
- **네트워크 예측**: `src/net/predict.ts`가 서버 상태의 `arcadeSpeed`를 읽어 이동 속도 ×1.25를 반영한다(진화하지 않은 아군 포함. `tests/unit/net/predictEvolved.test.ts`).
- **조준**: 평타 직선(사거리 7.5, 폭 = `projectileRadius × 2`), 궁극기 지점 원(`cabinet`): 기계 자리 + 반경 3 보라 원 미리보기(최대 5칸, 최소 거리 없음 = sim `deployCabinet`).
- **테스트**: `tests/arcade.spec.ts`(카드·상세·글자 넘침 없음, 빛줄기 길이·roll, 기계 설치·영역 원·파괴, 진화 이동 화살표), `tests/aim-coverage.spec.ts`.

## 8. 확정된 결정(사용자)
1. 평타: 빛줄기 6발 × 680(11레벨), 간격 0.07, 사거리 7.5, 탄속 14, 탄창 3·재장전 1.9, 굵기 ×1.3.
2. 궁극기: 기계 체력 5600(11레벨), 무제한, 반경 3, **모든 피해(비례 포함)·소환물 포함 +35%**.
3. 진화: 영역 안 아군 이동 +25%.
