/**
 * 캐릭터(파이터) 정의. 전투 로직·UI·3D 모델이 모두 이 데이터를 읽는다.
 * 수치는 FIGHT GUYS 자체 초안 값이며, 전투 단계에서 플레이 테스트로 조정한다.
 * 거리 단위는 타일(1타일 = 월드 1유닛), 시간 단위는 초.
 */

export type FighterId = 'rivet' | 'volley' | 'boulder' | 'hinako' | 'fuse' | 'shard' | 'grizzle' | 'prism' | 'reaper' | 'fister' | 'chainer' | 'karia' | 'totem' | 'orbit' | 'alembic' | 'tuner' | 'bastion' | 'spark' | 'snare' | 'velika' | 'mite' | 'arcade' | 'cask' | 'mortar' | 'boomer' | 'slugger' | 'dune' | 'mist' | 'flint' | 'volta' | 'parcel' | 'tremor' | 'kiln' | 'bellows' | 'beacon' | 'cog' | 'bobbin' | 'kinger' | 'masque' | 'sizzle' | 'doze' | 'hive' | 'kettle' | 'rally' | 'skid' | 'gavel' | 'blot' | 'bait' | 'folio';
/**
 * 큰 분류(역할군): 탱커 / 딜러 / 인파이터 / 서포터 / 암살자. 세부 역할(role)과 별개로 한눈에 구분하는 용도.
 * 암살자 = **이동기가 있고 근접으로 붙어서 폭딜로 처치**하는 파이터(hasMobilitySkill).
 */
export type FighterGroup = 'tank' | 'dealer' | 'fighter' | 'support' | 'assassin';

/** 이동기가 있는가: 돌진(dash)·점프(leap) 기본 공격/궁극기, Chainer 콤보(E1 돌진·E2 날아가기), KARIA 스킬(돌진) */
export function hasMobilitySkill(def: FighterDef): boolean {
  return def.attack.kind === 'dash' || def.super.kind === 'dash' || def.super.kind === 'leap' || def.super.kind === 'reel' || !!def.chainKit || !!def.elementKit || !!def.hookKit;
}

/** 기본 공격·궁극기 말고 스킬(E/W) 버튼이 따로 있는가(Chainer, KARIA, VELIKA) */
export function hasSkillButton(def: FighterDef): boolean {
  return !!def.chainKit || !!def.elementKit || !!def.hookKit || !!def.soulKit || !!def.sniperKit;
}

/** KARIA가 흡수하는 원소. 코드는 grass(수풀)로 Tile.Bush와 맞춘다 */
export type Element = 'water' | 'grass' | 'earth';

export const GROUP_LABEL: Record<FighterGroup, string> = { tank: '탱커', dealer: '딜러', fighter: '인파이터', support: '서포터', assassin: '암살자' };

/** 기본 공격 형태. 새 캐릭터는 가능하면 이 조합으로 표현하고, 부족할 때만 종류를 추가한다. */
export type AttackKind =
  | 'gust' // 부채꼴로 퍼져 나가는 바람·향: 앞머리가 닿는 순서대로(가까운 곳부터) 피해, 끝에서 잠깐 남을 수 있다(DUNE·MIST)
  | 'boomerang' // 부메랑: 나갈 때 벽에 막히면 돌아오고, 돌아올 때는 던진 사람에게 유도(BOOMER)
  | 'dash' // 기본 공격으로 짧게 돌진하며 지나가는 적에게 피해(REAPER)
  | 'spread' // 부채꼴로 여러 발 동시 발사
  | 'burst' // 같은 방향으로 여러 발을 짧은 간격으로 연사
  | 'melee' // 전방 부채꼴 범위 즉시 판정
  | 'lob' // 지점 조준, 벽을 넘는 포물선
  | 'radial' // 자기 주변 360도로 발사
  | 'chain' // 직선 사슬과 지연 폭발
  | 'thrust' // 앞으로 곧게 찌르기: 길이 range, 폭 thrustWidth 안의 적 모두 즉시(KINGER)
  | 'quake' // 내 주위 원형 범위를 한 번에 친다. 벽 너머도 맞는다(TREMOR)
  | 'roll' // 지점에 던져 벽을 넘고, 떨어진 뒤 굴러가다 닿거나 시간이 되면 터진다(KILN)
  | 'converge' // 여러 줄기가 벌어졌다가 조준한 거리에서 한 점으로 모인다(BEACON)
  | 'flame' // 누르고 있는 동안 앞으로 계속 뿜는 불길. 탄창 = 연료(SIZZLE)
  | 'mine'; // 삼각형 꼭짓점 3곳에 접촉 지뢰를 던진다(MITE)

export type SuperKind =
  | AttackKind
  | 'reel' // 낚싯바늘: 적이나 벽에 걸리면 그 앞까지 날아간다(BAIT)
  | 'pages' // 부채꼴로 나갔다가 돌아오는 책장들: 적을 꿰뚫는다(FOLIO)
  | 'cups' // 적을 쫓아가 부딪히는 찻잔들을 풀어놓는다(KETTLE)
  | 'finale' // 멈춰 서서 부채꼴 안으로 한 발씩 조준 사격(MASQUE)
  | 'rush' // 자신과 주변 아군의 이동 속도 증가(VOLTA)
  | 'drum' // 주위 적을 끌어당기다가 마지막에 한 번 친다(TREMOR)
  | 'wall' // 조준 지점에 잠시 남는 흙벽을 세운다(KILN)
  | 'gale' // 폭이 넓은 바람: 벽을 지나며 적을 밀어낸다(BELLOWS)
  | 'bird' // 직접 조종하는 새: 닿거나 다시 누르면 터진다(BEACON)
  | 'depot' // 배송 거점 설치: 드론이 나와 적을 쫓는다(PARCEL)
  | 'storm' // 조준 지점에 모래폭풍: 안의 아군은 은신(DUNE)
  | 'aura' // 시전자를 따라다니는 향 장막: 안의 적에게 피해·감속(MIST)
  | 'dash' // 조준 방향으로 긴 돌진
  | 'leap' // 조준 지점으로 높이 뛰어 벽을 넘어 이동, 뛴 자리에 폭탄을 떨어뜨림
  | 'zone' // 조준 지점(포물선)에 일정 시간 남는 지대: 안의 적을 느리게 하고 계속 피해
  | 'steal' // 직선 사슬로 첫 파이터의 궁극기를 복사
  | 'shockwave' // 충격파를 밀어 벽 윤곽을 따라 폭발(KARIA)
  | 'summon' // 소환물(이끼 골렘)을 불러낸다(TOTEM)
  | 'barrage' // 조준한 지점 주변에 지연 뒤 여러 발이 연달아 떨어지는 상공 포격(ORBIT)
  | 'wave' // 조준 방향 부채꼴로 퍼지는 초록 치유파: 벽을 무시하고 관통하며 아군(자신 포함)만 치유, 적에겐 효과 없음(TUNER)
  | 'guard' // 이동 없이 방패 상태만: 일정 시간 받는 피해 감소(BASTION)
  | 'turret' // 자동 포탑 설치: 가장 가까운 적을 조준 사격하는 소환물(SPARK)
  | 'trap' // 숨은 덫 3개 설치: 적이 밟으면 깜빡인 뒤 폭발(SNARE)
  | 'cage' // 락온한 적에게 도약해 8각형 구속 영역을 세운다(VELIKA)
  | 'head' // 자기 머리(시한폭탄)를 던진다: 가장 가까운 적을 끝까지 추적해 닿으면 폭발(MITE)
  | 'cabinet' // 오락실 기계를 세운다: 반경 안 아군의 모든 피해 증가(ARCADE)
  | 'battery' // 폭탄 포탑을 세운다: 5초마다 포물선 대포를 쏜다(MORTAR)
  | 'spin'; // 몸을 돌리며 이동: 둘레 반경 안 적을 주기적으로 벤다(BOOMER)

export interface AttackDef {
  /**
   * flame(SIZZLE): arcDeg 부채꼴 불길이 speed(타일/초)로 뻗어 hitSec마다 닿은 적 모두에게 damage. 쏘는 동안 연료(탄창)가 초당 1칸 줄고,
   * 멈춘 뒤 refillDelaySec부터 reload초마다 1칸 찬다. 바닥나면 restartAmmo칸은 차야 다시 나온다. 톡 치면 tapSec 동안 뿜는다
   */
  flame?: { arcDeg: number; speed: number; hitSec: number; refillDelaySec: number; restartAmmo: number; tapSec: number };
  /** DOZE: 한 발마다 졸음 1칸. max칸이면 sleepSec 잠들고, fadeSec 동안 안 맞으면 사라진다. 깬 뒤 immuneSec 동안은 안 쌓인다 */
  drowsy?: { max: number; sleepSec: number; fadeSec: number; immuneSec: number };
  /** HIVE: 맞은 순간부터 sec초에 걸쳐 ticks번 피해(damage), 아군이면 heal(고정 수치)만큼 회복 */
  sting?: { ticks: number; sec: number; heal: number };
  /**
   * KETTLE 온도(0~100): 주고받은 피해 합이 full(1레벨 기본값, 레벨 배율을 받음)이면 가득. 가득이면 이동 속도 ×speedMult, 평타 피해 ×damageMult(비례).
   * coolDelaySec 동안 싸우지 않으면 초당 coolPerSec씩 식는다
   */
  heat?: { full: number; stages: number; speedMult: number; damageMult: number; coolDelaySec: number; coolPerSec: number };
  /** thrust: 찌르는 폭(타일) */
  thrustWidth?: number;
  /** MASQUE: 탄창을 한 칸씩이 아니라 한꺼번에 채운다. 다 쏘면 reloadSec 뒤, 남았어도 idleSec 동안 안 쏘면 가득 */
  mag?: { reloadSec: number; idleSec: number };
  /** MASQUE: 탄창의 마지막 발. 대상이 잃은 체력 비율 피해를 더하고, 쏘면 sec초 동안 이동 속도 ×speedMult */
  fourth?: { lostHpRatio: number; speedMult: number; sec: number };
  name: string;
  description: string;
  kind: AttackKind;
  /** BOBBIN: 대상 현재 체력의 이 비율만큼 피해(레벨·진화 배율 없음). damage는 최소 피해이자 소환물에게 주는 고정 피해 */
  curHpRatio?: number;
  /** 투사체(또는 판정) 1개당 피해량 */
  damage: number;
  /** 한 번 공격에 나가는 투사체 수 */
  count: number;
  /** spread/melee: 전체 퍼짐 각도(도) */
  spreadDeg: number;
  /** burst: 발사 간격(초) */
  burstInterval: number;
  /** 최대 사거리(타일) */
  range: number;
  /** 투사체 속도(타일/초). melee는 0 */
  projectileSpeed: number;
  /** 탄창 칸 수 */
  ammo: number;
  /** 1칸 재장전 시간(초) */
  reload: number;
  /** 적중 1회당 궁극기 충전량(0~1). count발 모두 맞으면 count배 */
  superChargePerHit: number;
  /** spread: 탄마다 속도를 ±이 비율만큼 다르게 해서 흩어져 날아가게 한다(0이면 모두 같은 속도) */
  speedJitter?: number;
  /** true면 탄이 모든 대상을 관통한다 */
  pierce?: boolean;
  /** 탄이 맞거나 사거리 끝에 닿으면 사방으로 파편이 갈라져 나간다 */
  split?: { count: number; damage: number; range: number; speed: number; radius?: number };
  /** burst: 탄이 좌우로 번갈아 나가는 옆 간격(타일). 0이면 한 줄 */
  lateralOffset?: number;
  /**
   * burst: true면 spreadDeg를 발 순서대로 균등 분할해 각 발의 방향으로 쓴다(SNARE): 첫 발은 조준 방향에서 -spreadDeg/2(화면 반시계, 왼쪽),
   * 마지막 발은 +spreadDeg/2(오른쪽). 방향은 발사 시작 순간에 고정된다. 없으면 모든 발이 같은 방향
   */
  burstFan?: boolean;
  /** 벽에 닿으면 튕겨 나가는 횟수(튕겨도 남은 사거리만큼만 날아간다). 0이면 벽에서 사라짐 */
  bounces?: number;
  /** 튕길 때마다 남은 비행 거리에 더하는 타일 수(PRISM 기본 공격) */
  bounceRange?: number;
  /** lob: 착탄 범위 반지름(타일) */
  aoeRadius?: number;
  /** 거리 비례 피해: 사거리 끝까지 날아갔을 때의 피해량(가까울수록 damage에 가깝다) */
  damageFar?: number;
  /** lob: 땅에 떨어진 뒤 터지기까지(초). 없으면 떨어지자마자 */
  fuse?: number;
  /** 흡혈: 준 피해의 이 비율만큼 내 체력 회복(0~1) */
  lifesteal?: number;
  /** chain: 조준한 바닥 지점을 사슬로 내리친다. delay초 뒤 반지름 radius 안의 모든 적이 동시에 damage를 받는다 */
  chainSlam?: { radius: number; delay: number; chainDamage: number };
  /**
   * 돈다발(MORTAR): 본탄이 적(파이터·더미)을 맞히면 그 자리에서 진행 방향 쪽 원뿔(전체 coneDeg도)로 count장의 지폐가 퍼진다.
   * 지폐는 본탄이 맞힌 대상을 맞히지 않는다(맞히면 궁극기가 찬다). 벽·사거리 끝에서는 퍼지지 않는다
   */
  bundle?: { count: number; coneDeg: number; damage: number; range: number; speed: number; radius?: number };
  /**
   * gust(DUNE·MIST): spreadDeg 부채꼴이 speed(타일/초)로 range까지 퍼진다. depth = 뒤로 남는 띠 두께(타일), linger = 끝에 닿은 뒤 남는 시간(초),
   * 한 적은 interval초 간격으로 최대 maxHits번 damage(1레벨 기본값)를 받는다
   */
  gust?: { look: 'sand' | 'mist'; speed: number; depth: number; linger: number; interval: number; maxHits: number; near?: { dist: number; maxHits: number }; crawl?: { dist: number; speed: number } };
  /** SLUGGER 풀 스매시: loadSec초 동안 차고, 다 차면 다음 평타가 적을 knockback칸 민다. 장전돼 있는 동안 이동 속도 ×speedMult */
  smash?: { loadSec: number; knockback: number; speedMult: number };
  /** VOLTA: burst의 탄을 부채꼴(spreadDeg) 안 자리들에 무작위 순서로 뿌린다 */
  scatter?: boolean;
  /** BELLOWS: count발이 이 폭(타일)에 나란히 퍼져 평행하게 나간다 */
  parallelWidth?: number;
  /** 맞은 적 둔화(BELLOWS) */
  slow?: { amount: number; sec: number };
  /** KILN: 떨어진 뒤 굴러가는 규칙. distance = 굴러가는 거리, bounceBonus = 벽에 튕길 때마다 더 가는 거리, maxTotal = 던진 거리까지 합친 상한 */
  roll?: { speed: number; distance: number; bounceBonus: number; maxTotal: number; fuseSec: number };
  /** BEACON: 양옆 줄기가 가장 벌어지는 폭(타일) */
  converge?: { amp: number };
  /** COG: 적을 맞히면 갈라지는 톱니. count = 기본(좌우 직각), countMax = 3단계 */
  gears?: { count: number; countMax: number; damage: number; range: number; speed: number; radius: number };
  /** FLINT: 평타가 맞으면 다음 탄이 달궈진다(damage 1레벨 기본값, windupSec 선딜) */
  charge?: { damage: number; windupSec: number; radius: number };
  /** PARCEL: 탄이 적·벽·사거리 끝에 닿으면 dist칸 더 튀어 넘어가 폭발한다 */
  hop?: { dist: number; radius: number; damage: number; flightSec: number };
  /** boomerang(BOOMER): 돌아올 때 속도(타일/초)와 던진 뒤 사라지는 제한 시간(초). 오갈 때 적마다 한 번씩 피해(damage), 나갈 때는 벽에 막히면 바로 돌아온다 */
  boomerang?: { returnSpeed: number; lifeSec: number };
  /** 투사체 반지름(타일). 없으면 기본. 넓은 링 탄(KARIA)용 */
  projectileRadius?: number;
  /** lob: 터진 자리에 남는 불길 웅덩이(ALEMBIC). 아군은 안 다치고, 안의 적이 0.5초마다 피해(초당 dps). slow는 보통 0 */
  puddle?: { radius: number; duration: number; slow: number; dps: number };
  /**
   * 연쇄(SPARK): 탄이 적을 맞히면 맞은 적에서 맵 전체의 가장 가까운 다른 적(시야·벽 무관)을 향해 같은 구슬이 새로 날아간다.
   * 최대 jumps번, 피해 감쇠 없음, 같은 적은 한 번만. 새 구슬은 벽을 통과한다.
   */
  /** speedMul: 튕긴 구체의 속도 = 원래 탄속 × speedMul(없으면 1). 튕긴 구체끼리는 같은 속도를 이어간다 */
  /** reach가 있으면 그 거리 안의 시야가 트인 적에게만 옮겨 가고(GAVEL), damage·charge = 튄 것의 피해와 궁극기 충전 */
  chain?: { jumps: number; speedMul?: number; reach?: number; damage?: number; charge?: number };
  /** lob(BLOT): 떨어질 때 radius칸 안에 적의 몸이 닿아 있으면 붙어서 터질 때까지 따라다닌다 */
  stick?: { radius: number };
  /** 기본 공격 사이 최소 간격(초). 탄창이 남아 있어도 이 안에는 다시 못 쏜다(입력 무시, 탄 소모 없음). 저격수(HINAKO·ORBIT) 연발 금지 */
  minShotInterval?: number;
  /** bounceRange로 늘어나는 사거리의 누적 상한(타일). 없으면 상한 없음 */
  bounceRangeMax?: number;
  /**
   * melee 외곽 판정(VELIKA): 대상 중심이 시전자에서 outerFrom칸 이상 떨어져 있으면 damage 대신 outerDamage(총 피해, 추가가 아님)를 주고,
   * 파이터는 outerSlow(sec초 동안 amount 비율 둔화)를 받으며, 입힌 실제 피해(대상 남은 체력 초과분 제외)의 lifestealOuter 비율만큼 시전자가 회복한다.
   * 안쪽(outerFrom 미만)은 damage만 주고 회복·둔화 없음. 한 대상은 안쪽 또는 외곽 중 한 곳으로만 판정한다
   */
  outerFrom?: number;
  /** 근접 선딜(초, VELIKA 평타): 누르면 부채꼴 범위가 먼저 보이고(velikaSweepWarn) 이 시간 뒤 시작 순간의 위치·방향으로 판정한다. 탄창은 누른 순간 소모 */
  windupSec?: number;
  outerDamage?: number;
  outerSlow?: { sec: number; amount: number };
  lifestealOuter?: number;
  /**
   * mine(MITE): 조준 지점(최대 range칸, 벽 너머 가능) 둘레에 정sides각형(한 변 spacing)으로 접촉 폭탄 sides개를 던진다.
   * 폭탄은 flightSec 뒤 착지하고(그 전에는 닿아도 무반응), 착지 후 lifeSec초 유지. 그려지는 원은 radius, 실제 접촉은 touchRadius(몸 중심 기준). 적(파이터·허수아비, 소환물 제외)이 닿으면 즉시 폭발해
   * 그중 한 명에게만 damage(1레벨 기본값). lifeSec가 지나면 피해 없이 소멸(연출 반경 blastRadius). 아군은 통과
   */
  mine?: { sides: number; spacing: number; radius: number; touchRadius: number; lifeSec: number; flightSec: number; blastRadius: number };
  /** 탄 보이는 길이(타일, 진행 방향 총길이). 렌더용이자 연사 간격 설계 근거(탄속×발사 간격 − 길이 = 탄 사이 틈) */
  projectileLength?: number;
  /** burst: 발사 순간마다 조준 방향에 ±이 각도(도)의 시드 난수 퍼짐을 더한다(ARCADE). 탄마다 roll(보이는 회전)도 시드 난수로 다르다 */
  spreadJitterDeg?: number;
  /**
   * burst: 연사 한 번(count번 중 한 번)마다 volleySize발을 spreadDeg 부채꼴로 한꺼번에 쏜다(CASK 이연발 산탄: count 2 × volleySize 4).
   * 없으면 연사 한 번에 한 발. spreadDeg는 한 번의 부채꼴 전체 각도
   */
  volleySize?: number;
}

export interface SuperDef {
  /** dash(SKID): 지나온 길에 duration초 남는 불꽃 자국(폭 radius×2, 초당 dps) */
  trail?: { radius: number; duration: number; dps: number };
  /** 이 궁극기 한 번이 준 피해로 채울 수 있는 궁극기 게이지의 최대(0~1, SKID) */
  chargeCap?: number;
  /** GAVEL: 맞은 적은 쓰러질 때까지 시전자 팀에게 받는 피해 +bonus. 시전자마다 한 명만 */
  verdict?: { bonus: number };
  /** lob(BLOT): 터지면 둘레 dist칸에 작은 덩이 count개가 떨어져 fuseSec 뒤 터진다 */
  splits?: { count: number; dist: number; damage: number; aoeRadius: number; flightSec: number; fuseSec: number; charge: number };
  /** reel(BAIT): 끌려가는 속도(타일/초)와 적이 기절하는 시간(가까이~사거리 끝) */
  reel?: { /** 걸린 뒤 줄이 팽팽해지는 시간(날아가기 전) */ tugSec: number; speed: number; stunMin: number; stunMax: number };
  /** pages(FOLIO): 돌아오는 속도와 사라지는 제한 시간 */
  pages?: { returnSpeed: number; lifeSec: number };
  /** 거리 비례 피해: 사거리 끝에서의 피해(FOLIO) */
  damageFar?: number;
  /** 탄이 벽을 통과한다(MASQUE, 벽을 부수지는 않는다) */
  throughWalls?: boolean;
  /** lob(SIZZLE): 떨어진 자리에 남는 기름. 내 불길이 닿으면 burnSec 동안 초당 dps(1레벨 기본값) */
  oil?: { radius: number; duration: number; slow: number; burnSec: number; dps: number };
  /** zone(DOZE): 안의 적에게 everySec마다 졸음 1칸, 바닥이 미끄러워 방향이 초당 turn만큼만 바뀐다(1 = 전속력 한 방향) */
  cloud?: { everySec: number; turn: number };
  /** lob(HIVE): 터진 범위 안의 나와 아군 회복(고정 수치) */
  honey?: { heal: number };
  /** cups(KETTLE): 찻잔 병정. hp·damage는 1레벨 기본값, charge = 부딪힐 때 차는 궁극기 */
  cups?: { count: number; hp: number; radius: number; speed: number; damage: number; lifeSec: number; charge: number };
  /** lob(RALLY): 떨어진 자리에 남는 음료. 먼저 밟은 아군은 쓰러질 때까지 피해 +damageBonus, 최대 체력 +hp(1레벨 기본값) */
  drink?: { sec: number; radius: number; damageBonus: number; hp: number };
  /** TREMOR: pullSec초 동안 radius 안 적을 speed(타일/초)로 끌어당긴 뒤 damage */
  drum?: { radius: number; pullSec: number; speed: number };
  /** KILN: 가로 tiles칸 흙벽이 durationSec초 남는다 */
  wall?: { tiles: number; durationSec: number };
  /** BELLOWS: 바람 폭(타일) */
  gale?: { width: number };
  /** BEACON: 새 조종. turnDeg = 초당 방향 전환(도), radius = 몸 반지름(폭발 반경은 aoeRadius) */
  bird?: { controlSec: number; turnDeg: number; radius: number };
  /** COG: 쓸 때마다 한 단계 오른다 */
  upgrade?: { max: number; speedMult: number; range: number };
  name: string;
  /** FLINT: 흔들리며 날아가는 탄(amp 도, freq 라디안/초)과 맞은 적 감속 */
  wobble?: { amp: number; freq: number };
  slow?: { amount: number; sec: number };
  /** rush(VOLTA): 반경 안 아군(자신 포함)의 이동 속도 ×speedMult */
  rush?: { radius: number; duration: number; speedMult: number };
  /** depot(PARCEL): 거점 체력·드론 능력치(1레벨 기본값) */
  depot?: { hp: number; radius: number; spawnDist: number; firstDelay: number; respawn: number; drone: { hp: number; radius: number; speed: number; damage: number; interval: number; reach: number } };
  /** storm(DUNE): 반지름·유지 시간(초)·조준 최대 거리 */
  storm?: { radius: number; duration: number; maxAimRange: number };
  /** aura(MIST): 시전자를 따라다니는 장막. interval마다 damage(1레벨 기본값), slow 비율 감속 */
  aura?: { radius: number; duration: number; interval: number; damage: number; slow: number };
  /** dash(CASK): 돌진하는 동안 받는 피해를 이 비율만큼 줄인다(0~1) */
  rollReduce?: number;
  /** dash(CASK): 벽·단단한 장애물에 닿으면 멈추지 않고 튕겨 남은 거리만큼 계속 굴러간다 */
  rollBounce?: boolean;
  /** dash(CASK): 기절·속박 같은 CC가 걸려도 돌진이 끊기지 않는다(넉백은 원래 돌진 중에는 무시) */
  unstoppable?: boolean;
  description: string;
  kind: SuperKind;
  /** BOBBIN: 대상 최대 체력의 이 비율만큼 피해(레벨·진화 배율 없음). damage는 소환물에게 주는 고정 피해 */
  maxHpRatio?: number;
  /** dash(BOBBIN): 끝까지 가거나 벽에 닿으면 출발한 자리로 돌아온다. 갈 때·올 때 따로 맞는다 */
  roundTrip?: boolean;
  damage: number;
  count: number;
  /** spread: 전체 퍼짐 각도(도) */
  spreadDeg: number;
  /** burst: 발사 간격(초) */
  burstInterval: number;
  /** 투사체 속도(타일/초). dash면 돌진 속도 */
  projectileSpeed: number;
  range: number;
  /** 벽 파괴 여부 */
  breaksWalls: boolean;
  /** 넉백 거리(타일). 0이면 없음 */
  knockback: number;
  /** lob/폭발형: 착탄 범위 반지름(타일) */
  aoeRadius?: number;
  /** burst: 탄이 좌우로 번갈아 나가는 옆 간격(타일) */
  lateralOffset?: number;
  /** spread: 탄마다 속도를 ±이 비율만큼 다르게 해서 흩어져 날아가게 한다(0이면 모두 같은 속도) */
  speedJitter?: number;
  /** true면 탄이 모든 대상을 관통한다(맞힌 대상마다 한 번씩 피해) */
  pierce?: boolean;
  /** zone: 지대 반지름(타일), 유지 시간(초), 이동 속도 감소 비율(0~1), 초당 피해 */
  zone?: { radius: number; duration: number; slow: number; dps: number };
  /** lob: 터진 자리에 남는 불길 웅덩이(ALEMBIC 궁극기). 모양은 zone과 같다 */
  puddle?: { radius: number; duration: number; slow: number; dps: number };
  /** summon(TOTEM): 소환물(골렘). hp·damage는 1레벨 기본값(소환한 파이터의 레벨 배율을 받는다) */
  summon?: { hp: number; damage: number; attackInterval: number; reach: number; speed: number; duration: number; radius: number; spawnDist: number; spawnDelay: number };
  /** barrage(ORBIT): 조준 지점 주변 scatter 안에서 delay초 뒤 시작해 interval초 간격으로 shots발. 발마다 반지름 radius에 damage */
  barrage?: { shots: number; delay: number; interval: number; radius: number; scatter: number };
  /**
   * wave(TUNER): 조준 방향 spreadDeg 부채꼴로 projectileSpeed로 퍼져 range까지 간다(벽 무시·관통).
   * 지나간 부채꼴 안의 아군(시전자 포함)은 한 번씩 최대 체력의 healRatio만큼 치유(체력 비율이라 레벨 배율 없음). 적은 아무 영향 없다
   */
  wave?: { healRatio: number };
  /** guard(BASTION): 시전 순간부터 durationSec초 동안 받는 피해를 reduce(0~1) 비율만큼 줄인다(이동·피해·밀침 없음) */
  guard?: { reduce: number; durationSec: number };
  /** turret(SPARK): 자동 포탑. hp·damage는 1레벨 기본값. 수명 없음(부서질 때까지), 시전자당 1개(다시 설치하면 이전 것을 교체) */
  turret?: { hp: number; damage: number; interval: number; range: number; shotSpeed: number; shotRadius: number; radius: number; spawnDist: number; spawnDelay: number };
  /**
   * trap(SNARE): 조준 지점(최대 maxAimRange칸) 둘레에 정삼각형(한 변 spacing)으로 덫 count개를 깐다. 덫은 반지름 radius,
   * armSec초 뒤 가동. 적이 밟으면 blinkSec 간격으로 blinkCount번 깜빡인 뒤(총 blinkCount×blinkSec초) 반지름 blastRadius 폭발:
   * 범위 안 모든 적에게 damage(1레벨 기본값) + 바깥으로 knockback. 폭발 때 적 1명당 궁극기 chargePerEnemy 충전. 설치 직후 revealSec초는 적에게도 보이고 이어서 fadeSec초 동안 페이드 아웃(이후 적에게는 비공개, 판정은 렌더·서버)
   */
  trap?: { count: number; spacing: number; radius: number; armSec: number; blinkCount: number; blinkSec: number; blastRadius: number; damage: number; knockback: number; maxAimRange: number; chargePerEnemy: number; revealSec: number; fadeSec: number };
  /**
   * cage(VELIKA): 궁극기 스틱을 끌어 놓은 지점 둘레 lockRadius칸 안의 가장 가까운 보이는 적(사거리 range 안)을 락온해 leapSec초에 걸쳐 그 옆으로 도약한 뒤,
   * 도착한 순간 대상 위치를 중심으로 sides각형(안쪽 반지름 innerRadius) 구속 영역을 세운다(고정, durationSec초). 락온한 대상은 영역 밖으로 못 나간다
   */
  cage?: { lockRadius: number; innerRadius: number; durationSec: number; leapSec: number; sides: number };
  /**
   * head(MITE): 자기 머리(별도 소환물, hp는 1레벨 기본값·레벨 배율)를 던진다. 가장 가까운 적을 speed로 끝까지 추적(길을 돌아서),
   * 닿으면 폭발: blastRadius 안 모든 적(소환물 포함)에게 damage + knockback. 적이 때려 부수면 터지지 않는다.
   * 폭발·파괴 때까지 MITE는 머리가 없다(궁극기 사용 불가)
   */
  head?: { hp: number; radius: number; speed: number; blastRadius: number; damage: number; knockback: number; spawnDist: number };
  /**
   * cabinet(ARCADE): 조준 지점(최대 maxAimRange칸, 벽 너머 가능)에 오락실 기계(hp는 1레벨 기본값·레벨 배율, 수명 없음, 시전자당 1대)를 세운다.
   * 적 탄을 막지만 이동은 막지 않는다. 반경 auraRadius 안의 아군(시전자 포함)이 주는 모든 피해가 damageBonus만큼 늘어난다
   */
  cabinet?: { hp: number; radius: number; maxAimRange: number; auraRadius: number; damageBonus: number };
  /**
   * battery(MORTAR): 폭탄 포탑. 사거리(range) 안 조준 지점에 세우고(벽 너머 가능), 시전자당 1개. 처음 interval초 뒤부터 interval마다
   * 사거리 fireRange 안 가장 가까운 적(진화: 모든 적)에게 flightSec 날아가는 포물선 포탄을 쏜다. 수명 lifeSec(초) 또는 부서질 때까지. hp·damage는 1레벨 기본값
   */
  battery?: { hp: number; radius: number; lifeSec: number; interval: number; fireRange: number; flightSec: number; aoeRadius: number; damage: number };
  /**
   * spin(BOOMER): durationSec 동안 이동 속도 ×speedMult(스틱 조작 가능), 몸 둘레 radius칸 안의 적에게 interval초마다 damage(1레벨 기본값).
   * 도는 동안 평타 사용 불가
   */
  spin?: { durationSec: number; speedMult: number; radius: number; interval: number; damage: number };
  /** 벽에 닿으면 튕겨 나가는 횟수 */
  bounces?: number;
  /** dash(BOULDER): true면 물 타일을 만나도 멈추지 않는다. 끝난 자리가 물이면 가장 가까운 이동 가능한 타일 중심으로 순간이동 */
  waterWalk?: boolean;
  /** leap: true면 폭탄 대신 착지 지점 둘레(aoeRadius)에 damage 피해 + 넉백(내려찍기) */
  slam?: boolean;
  /** 흡혈: 준 피해의 이 비율만큼 내 체력 회복(0~1) */
  lifesteal?: number;
  /** 투사체 반지름(타일). 없으면 기본. 넓게 퍼지는 궁극기(REAPER 박쥐 떼 같은)용 */
  projectileRadius?: number;
  /** leap: true면 착지 피해·폭탄 없이 이동만(FISTER) */
  moveOnly?: boolean;
  /** leap: 공중에 떠 있는 시간(초) */
  leapTime?: number;
  /** leap: 폭탄이 떨어져 터지기까지의 시간(초). lob: 땅에 떨어진 뒤 터지기까지(초, 없으면 바로) */
  fuse?: number;
  /** leap+slam: 대상이 잃은 체력의 이 비율만큼 피해를 더한다(레벨·진화 배율 없음) */
  lostHpRatio?: number;
  /** 점프(leap) 중 떨어질 자리를 원으로 보여 준다(KINGER) */
  plunge?: boolean;
  /** 점프(leap): 뛰기 전 준비 시간(초). 이 동안은 맞을 수 있고, 끊기면 게이지를 돌려받는다 */
  windupSec?: number;
  /** finale(MASQUE): 쏠 수 있는 부채꼴(도), 최대 시간·첫 발까지·발사 간격(초), 마지막 발의 잃은 체력 비례 */
  finale?: { coneDeg: number; sec: number; delaySec: number; intervalSec: number; lostHpRatio: number };
  /** shockwave(KARIA): 폭 / 속도(타일/초) / 기절(초) / 폭발 띠 두께(타일) / 폭발이 벽을 따라 퍼지는 속도(타일/초, 이펙트와 피해가 같이 쓴다) / 최대 체력 비례 피해 비율(레벨 배율 없음). damage·range와 함께 쓴다 */
  shockwave?: { width: number; speed: number; stunSec: number; bandThickness: number; blastSpeed: number; maxHpDamage: number };
}

export interface FighterPalette {
  primary: string;
  secondary: string;
  accent: string;
  skin: string;
  dark: string;
}

/** glb 무기를 손에 쥐는 방법. 없으면 HINAKO 총 기준 */
export interface WeaponFit {
  /** 원본에서 무기가 길게 놓인 축 */
  axis: 'x' | 'y';
  /** 무기 길이(캐릭터 키 1.75 기준) */
  length: number;
  /** 쥐는 위치: 그 축 방향으로 -1(아래/총구) ~ 1(위/개머리판) */
  grip: number;
  /** 손 위치(발바닥 y=0, 정면 +z) */
  hand: [number, number, number];
  /** 쥔 자세(라디안) */
  rot: [number, number, number];
}

export interface FighterDef {
  id: FighterId;
  /** 3D 모델: 기본 도형으로 만든 임시 모델 또는 glb 파일(public/models/) */
  model: { type: 'primitive' } | { type: 'glb'; body: string; weapon?: string; weaponFit?: WeaponFit };
  name: string;
  /** 큰 분류(탱커·딜러·인파이터·서포터) */
  group: FighterGroup;
  tagline: string;
  palette: FighterPalette;
  hp: number;
  /** 이동 속도(타일/초) */
  moveSpeed: number;
  /** VOLTA: 움직이는 동안 초당 차는 궁극기 */
  superChargeMoving?: number;
  /** BAIT: 보이는 적이 range칸 안에 있으면 저절로 찬다(sec초에 가득) */
  superChargeNear?: { range: number; sec: number };
  attack: AttackDef;
  super: SuperDef;
  /** Chainer 고유 동작 */
  chainKit?: {
    passiveRadius: number;
    passiveDamage: number;
    passiveMaxStacks: number;
    /** E1 재사용 대기시간(초). 콤보(E1→E2→W)가 끝난 순간부터 센다 */
    skillCooldown: number;
    /** E1: 짧은 돌진 거리(타일)와 속도(타일/초) */
    dashRange: number;
    dashSpeed: number;
    /** E2·W를 쓸 수 있는 제한 시간(초). 넘기면 콤보가 끝나고 E1 대기시간으로 돌아간다 */
    comboWindow: number;
    /** E: 사슬에 맞은 대상에게 날아가는 속도(타일/초) */
    pullSpeed: number;
    chainRange: number;
    chainDamage: number;
    stunDuration: number;
    wRange: number;
    /** W: 대상 쪽으로 짧게 돌진하는 최대 거리(타일). 이미 붙어 있으면 안 움직인다 */
    wDash: number;
    /** W 깡딜(1레벨 기본값, 캐릭터 레벨 배율을 받는다) */
    wFlatDamage: number;
    /** W: 대상이 잃은 체력(최대 체력 − 현재 체력)에 곱하는 비율. 체력 비율이라 레벨 배율은 곱하지 않는다 */
    wLostHpDamage: number;
    wHealFraction: number;
    stealRange: number;
    copiedSuperDuration: number;
  };
  /**
   * VELIKA 고유 동작(E 닻 갈고리 2단 이동기 + 강화 평타). 피해는 1레벨 기본값(레벨 배율을 받는다), 대상 최대 체력 비례분만 배율 없음.
   * 상태 머신: READY → 갈고리 비행(hookFlight) → 끌려감(pull, 외부 이동) → 벽에 붙음(ATTACHED, attachSec) → E2 돌진(hookDash, 벽 관통) → 쿨다운
   */
  hookKit?: {
    skillName: string;
    skillDescription: string;
    /** E1 갈고리 사거리(몸 중심에서, 타일)·탄속(타일/초)·끌려가는 속도(타일/초) */
    hookRange: number;
    hookSpeed: number;
    pullSpeed: number;
    /** 벽에 붙어 있을 수 있는 시간(초). 이 안에 E를 다시 누르면 E2 */
    attachSec: number;
    /** E 전체 재사용 대기(초). 스킬이 끝난 순간부터 센다 */
    skillCooldown: number;
    /** E1이 벽에 못 붙었을 때의 재사용 대기(초) */
    missCooldown: number;
    /** E2 돌진 거리(기본)·적을 노린 E2의 거리·돌진 속도(타일/초) */
    dashRange: number;
    dashRangeLocked: number;
    dashSpeed: number;
    /** 적을 노렸나: E2 방향 ± aimConeDeg(도) 안, aimSearchRange(타일) 이내에 보이는 적이 있으면 dashRangeLocked */
    aimConeDeg: number;
    aimSearchRange: number;
    /** E2 충돌 피해(1레벨 기본값)와 기절(초) */
    dashDamage: number;
    stunSec: number;
    /** E2 뒤의 강화 평타(Q1, Q2 치명타) */
    strike: {
      /** 활성 시간(초)·횟수 */
      windowSec: number;
      uses: number;
      /** 발차기 사거리(타일): 시전자 몸 가장자리와 대상 몸 가장자리 사이 간격(중심 거리 − 두 반지름)이 이 값 이하인 가장 가까운 적 1명. 부채꼴 없음 */
      kickRange: number;
      /** Q1 피해(1레벨 기본값). Q2 = Q1 × q2Mult + 대상 최대 체력 × q2MaxHpRatio(비례분은 레벨 배율 없음) */
      q1Damage: number;
      q2Mult: number;
      q2MaxHpRatio: number;
      /** 적중당 궁극기 충전 */
      q1Charge: number;
      q2Charge: number;
      /** 강화 평타 뒤 다음 평타까지 최소 간격(초, 후딜) */
      recoverSec: number;
    };
  };
  /** KARIA 고유 동작(원소 흡수·돌진 스킬·처형). 수치는 1레벨 기본값 */
  elementKit?: {
    skillName: string;
    skillDescription: string;
    /** E(대상 돌진) 쿨타임(초). E를 쓰는 순간부터 센다(W로 시작했어도 E를 쓴 순간부터) */
    skillCooldown: number;
    /** W 뒤에 E를 쓸 수 있는 시간(초). 이 안에는 W를 다시 못 쓰고, 넘기면 스킬 전체에 wExpireCooldown초 쿨타임 */
    wWindowSec: number;
    wExpireCooldown: number;
    /** E 돌진 최대 거리(타일)와 W 돌진 최대 거리, 속도(타일/초), 돌진 경로 피해(1레벨 기본값, W·E 같음) */
    dashRange: number;
    wDashRange: number;
    dashSpeed: number;
    dashDamage: number;
    /** E 대상 판정: 조준 방향 ± 이 각도(도), 대상 탐색 거리(타일, 표면 기준) */
    aimConeDeg: number;
    targetSearchRange: number;
    /** W 흡수 조준 거리(타일) */
    absorbRange: number;
    /** 돌진 종료 뒤 처형(Q) 입력을 받는 시간(초) */
    execWindow: number;
    /** 원소가 있을 때의 Q 피해(1레벨 기본값) */
    elementQDamage: number;
    water: { rootSec: number; slowSec: number; slow: number };
    grass: { stealthSec: number };
    earth: { hpBelow: number; bonus: number };
  };
  /** KINGER 고유 동작. 피해는 1레벨 기본값 */
  soulKit?: {
    skillName: string;
    skillDescription: string;
    passiveName: string;
    passiveDescription: string;
    skillCooldown: number;
    /** 차징이 다 차는 시간(초), 다 찬 뒤 저절로 나가기까지(초), 차징 중 이동 속도 배율 */
    chargeSec: number;
    holdSec: number;
    chargeSpeedMult: number;
    /** [바로 뗌, 다 모음] */
    range: readonly [number, number];
    damage: readonly [number, number];
    stunSec: readonly [number, number];
    speed: number;
    radius: number;
    /** 쏘는 순간 조준한 쪽으로 돌진(피해 없음) */
    lunge: { range: number; speed: number };
    mark: { sec: number; bonus: number; slow: number; slowSec: number; heal: number };
    /** 영혼: 피해를 입고 creditSec 안에 쓰러지면 soulSec 동안 남는다 */
    soul: { creditSec: number; soulSec: number; radius: number; castSec: number; morphSec: number; healRatio: number };
  };
  /** MASQUE 스킬(일자 저격). 피해는 1레벨 기본값 */
  sniperKit?: {
    skillName: string;
    skillDescription: string;
    skillCooldown: number;
    range: number;
    width: number;
    windupSec: number;
    damage: number;
    /** 이 시간(초) 안에 우리 팀에게 피해를 입은 적이면 rootSec 속박 */
    recentSec: number;
    rootSec: number;
  };
  /** 시간이 지나면 궁극기가 저절로 차는 양(초당, 0~1). FISTER */
  superChargePerSec?: number;
}

/** BOULDER 궁극기 넉백(타일). MITE 머리 폭발도 같은 값을 쓴다 */
const BOULDER_SUPER_KNOCKBACK = 2.5;

/** ORBIT 평타 한 발 피해(1레벨 기본값, 11레벨 2350). 궁극기 포격 1발당 피해도 이 값으로 같다(패치 2.0.0) */
const ORBIT_ROCKET_DAMAGE = 1175;

export const FIGHTERS: readonly FighterDef[] = [
  {
    id: 'rivet',
    model: { type: 'primitive' },
    name: 'RIVET',
    group: 'fighter',
    tagline: '고물상 정비공. 모든 문제를 리벳 대포로 해결한다.',
    palette: { primary: '#ff8a2a', secondary: '#1aa39a', accent: '#ffd23f', skin: '#f2b48a', dark: '#6b2f0e' },
    hp: 3800,
    moveSpeed: 2.28,
    attack: {
      name: 'Rivet Spray',
      description: '리벳을 부채꼴로 쏜다. 가까울수록 많이 맞는다.',
      kind: 'spread',
      damage: 300,
      count: 5,
      spreadDeg: 30,
      burstInterval: 0,
      range: 5.25,
      projectileSpeed: 9,
      ammo: 3,
      reload: 1.5,
      superChargePerHit: 0.04,
    },
    super: {
      name: 'Scrap Cannon',
      description: '더 넓고 멀리 무거운 리벳을 쏜다. 벽을 부수고 적을 밀쳐 낸다.',
      kind: 'spread',
      damage: 320,
      count: 7,
      spreadDeg: 46,
      burstInterval: 0,
      projectileSpeed: 7.5, // 탄속을 모두 같게(예전 6.5±25% 제각각) 하고 조금 빠르게
      range: 5.95,
      breaksWalls: true,
      knockback: 2.5,
    },
  },
  {
    id: 'volley',
    model: { type: 'primitive' },
    name: 'VOLLEY',
    group: 'dealer',
    tagline: '신호탑의 명사수. 박자 한 번 놓치는 법이 없다.',
    palette: { primary: '#2fb8e8', secondary: '#1d2a52', accent: '#7cf3ff', skin: '#c98a5e', dark: '#0e1a3a' },
    hp: 2800,
    moveSpeed: 2.52,
    attack: {
      name: 'Pulse Burst',
      description: '좌우로 번갈아 가며 일직선으로 빠르게 쏜다.',
      kind: 'burst',
      damage: 288,
      count: 6,
      spreadDeg: 0,
      burstInterval: 0.08,
      range: 6.65,
      projectileSpeed: 10,
      ammo: 3,
      reload: 1.55,
      superChargePerHit: 0.03,
      lateralOffset: 0.15,
      projectileRadius: 0.135, // 패치 2.0.0: 탄 크기 -25%(0.18 → 0.135)
    },
    super: {
      name: 'Overdrive',
      description: '사거리가 늘어난 탄을 길게 퍼붓는다. 벽도 뚫고 부순다.',
      kind: 'burst',
      damage: 288,
      count: 12,
      spreadDeg: 0,
      burstInterval: 0.07,
      projectileSpeed: 11,
      range: 7.7,
      breaksWalls: true,
      knockback: 0,
      pierce: true,
      projectileRadius: 0.18, // 패치 2.0.0: 탄 크기 -25%(0.24 → 0.18)
    },
  },
  {
    id: 'boulder',
    model: { type: 'primitive' },
    name: 'BOULDER',
    group: 'tank',
    tagline: '채석장 일꾼. 돌주먹에 브레이크는 없다.',
    palette: { primary: '#5cb847', secondary: '#8d909c', accent: '#ffcf4a', skin: '#e8a46f', dark: '#24461b' },
    hp: 5600,
    moveSpeed: 2.2,
    attack: {
      name: 'Rock Buster',
      description: '돌 파편 5개를 짧고 넓게 날린다. 붙으면 무시무시하다.',
      kind: 'spread',
      damage: 336, // 패치 1.0.1: 420 → 336(-20%)
      count: 5,
      spreadDeg: 34,
      burstInterval: 0,
      range: 2.8,
      projectileSpeed: 8,
      ammo: 3,
      reload: 1.7,
      superChargePerHit: 0.06, // 탱커 전원 궁극기 충전 +20%(0.05 → 0.06, 피격 충전도 파생)
    },
    super: {
      name: 'Avalanche Roll',
      description: '앞으로 멀리 돌진하며 벽을 부수고 적을 밀쳐 낸다.',
      kind: 'dash',
      damage: 900,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 4.5,
      range: 6.3,
      breaksWalls: true,
      knockback: BOULDER_SUPER_KNOCKBACK,
      waterWalk: true, // 패치 1.1.0: 물 타일을 만나도 멈추지 않고, 끝난 자리가 물이면 가까운 땅으로 순간이동
    },
  },
  {
    id: 'hinako',
    model: { type: 'primitive' },
    name: 'HINAKO',
    group: 'dealer',
    tagline: '벚꽃 신사의 조용한 저격수. 거리가 곧 무기다.',
    palette: { primary: '#f29ac0', secondary: '#7a2e45', accent: '#ffd6e8', skin: '#f6dcd2', dark: '#3a1824' },
    hp: 2400,
    moveSpeed: 2.35,
    attack: {
      name: 'Blossom Round',
      description: '멀리 날아가는 한 발. 멀리 갈수록 더 아프다.',
      kind: 'burst',
      damage: 800,
      damageFar: 1700,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 7.35,
      projectileSpeed: 13,
      ammo: 3,
      reload: 2.57, // 패치: 재장전 속도 +50%(3.85초 → 2.57초)
      superChargePerHit: 0.25,
      minShotInterval: 0.3, // 패치 2.0.0: 저격수 연발 금지(0.3초 = 9틱)
    },
    super: {
      name: 'Petal Leap',
      description: '벽 너머 원하는 곳으로 멀리 뛰어오르며, 뛴 자리에 벚꽃 폭탄을 남긴다.',
      kind: 'leap',
      damage: 1000,
      count: 4,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.25,
      breaksWalls: false,
      knockback: 0,
      aoeRadius: 1.3,
      leapTime: 1.25,
      fuse: 1, // 패치 1.0.1: 2초 → 1초(폭발 시간 절반)
    },
  },
  {
    id: 'fuse',
    model: { type: 'primitive' },
    name: 'FUSE',
    group: 'dealer',
    tagline: '축제 불꽃놀이를 만드는 장인. 벽 뒤에 숨어도 소용없어요.',
    palette: { primary: '#ff5d73', secondary: '#2b2f6b', accent: '#ffd23f', skin: '#f2c19a', dark: '#5a1d2a' },
    hp: 2600,
    moveSpeed: 2.35,
    attack: {
      name: 'Popper Toss',
      description: '작은 폭죽 폭탄을 벽 너머로 던져요. 떨어진 자리에서 터져요.',
      kind: 'lob',
      damage: 560,
      count: 2,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5.6,
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.9,
      superChargePerHit: 0.12,
      aoeRadius: 0.9,
      fuse: 0.25, // 패치 1.0.1: 0.5초 → 0.25초
    },
    super: {
      name: 'Grand Finale',
      description: '큰 불꽃 폭탄을 던져 넓은 범위를 터뜨리고 벽을 부수며 적을 밀어내요.',
      kind: 'lob',
      damage: 1400,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.6,
      breaksWalls: true,
      knockback: 1.5,
      aoeRadius: 2,
      fuse: 0.25, // 패치 1.0.1: 0.5초 → 0.25초
    },
  },
  {
    id: 'shard',
    model: { type: 'primitive' },
    name: 'SHARD',
    group: 'dealer',
    tagline: '얼음 수정에서 태어난 아이. 닿는 것마다 산산조각 내요.',
    palette: { primary: '#5fd6ff', secondary: '#2a4a9a', accent: '#e6fbff', skin: '#bfefff', dark: '#173062' },
    hp: 2700,
    moveSpeed: 2.115, // 패치 2.5.0: -10%(2.35 → 2.115)
    attack: {
      name: 'Shatter Shot',
      description: '얼음 탄이 맞거나 끝까지 날아가면 파편으로 갈라져요.',
      kind: 'burst',
      damage: 998, // 모든 데미지 -20%(1248 → 998, 11레벨 1996)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5.2,
      projectileSpeed: 8.5,
      ammo: 3,
      reload: 1.76, // 패치 2.5.0: 충전 시간 +10%(1.6 → 1.76)
      superChargePerHit: 0.09, // 패치 1.0.1: 0.06 → 0.09(+50%)
      split: { count: 6, damage: 374, range: 2.2, speed: 8, radius: 0.27 }, // 모든 데미지 -20%(468 → 374, 11레벨 748). 패치 2.1.0: 파편 크기 ×1.5(0.18 → 0.27)
      projectileRadius: 0.27, // 패치 2.1.0: 평타 탄 크기 ×1.5(0.18 → 0.27)
    },
    super: {
      name: 'Frost Field',
      description: '조준한 곳에 서리 지대를 깔아요. 안에 있는 적은 느려지고 계속 피해를 받아요.',
      kind: 'zone',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.6,
      breaksWalls: false,
      knockback: 0,
      zone: { radius: 2.2, duration: 4, slow: 0.3, dps: 404 } // 모든 데미지 -20%(504 → 404, 11레벨 초당 808),
    },
  },
  {
    id: 'grizzle',
    model: { type: 'primitive' },
    name: 'GRIZZLE',
    group: 'tank',
    tagline: '곰 탈을 쓴 산골 씨름꾼. 일단 붙으면 놓아주지 않아요.',
    palette: { primary: '#8a5a32', secondary: '#e8483a', accent: '#ffd23f', skin: '#e9a777', dark: '#3e2414' },
    hp: 5800,
    moveSpeed: 2.45,
    attack: {
      name: 'Paw Flurry',
      description: '앞발로 빠르게 후려쳐요. 아주 가까이 있어야 맞아요.',
      kind: 'burst',
      damage: 360,
      count: 4,
      spreadDeg: 0,
      burstInterval: 0.08,
      range: 2.2,
      projectileSpeed: 9,
      ammo: 3,
      reload: 1.3,
      superChargePerHit: 0.0648, // 탱커 전원 궁극기 충전 +20%(0.054 → 0.0648, 피격 충전도 파생)
      lateralOffset: 0.25,
    },
    super: {
      name: 'Mountain Drop',
      description: '높이 뛰어올라 조준한 곳을 내려찍어요. 둘레의 적에게 피해를 주고 밀어내며 벽을 부숴요.',
      kind: 'leap',
      damage: 1200,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.5,
      breaksWalls: true,
      knockback: 1.5,
      aoeRadius: 1.6,
      slam: true,
      leapTime: 0.8,
    },
  },
  {
    id: 'prism',
    model: { type: 'primitive' },
    name: 'PRISM',
    group: 'dealer',
    tagline: '거울 갑옷을 입은 빛의 곡예사. 벽 뒤도 안전하지 않아요.',
    palette: { primary: '#b38cff', secondary: '#f4f1ff', accent: '#5ff0d0', skin: '#f3c9a6', dark: '#3a2670' },
    hp: 2500,
    moveSpeed: 2.35,
    attack: {
      name: 'Bounce Beam',
      description: '빛 구슬을 간격을 두고 쏘아요. 벽에 닿으면 튕겨 나가요.',
      kind: 'burst',
      damage: 250, // 패치 1.1.0: 11레벨 500 × 7발 (240 × 5에서)
      count: 7,
      spreadDeg: 0,
      burstInterval: 0.15, // 패치 2.0.2: 탄 사이 간격을 크게(0.08 → 0.15초, 탄 사이 거리 약 1.4칸)
      range: 6.3,
      projectileSpeed: 10.92, // 탄속 +20%(9.1 → 10.92)
      ammo: 3,
      reload: 1.6,
      superChargePerHit: 0.035,
      bounces: 4, // 패치 2.0.2: 5 → 4
      bounceRange: 2, // 튕길 때마다 남은 비행 거리 +2칸
      bounceRangeMax: 2, // 패치 2.0.2: 튕김으로 늘어나는 사거리는 누적 최대 2칸(3 → 2)
      projectileRadius: 0.135, // 탄 크기 -25%(패치 2.0.0). 패치 2.0.2의 크기 50%·원 모양은 롤백(패치 2.0.4)
    },
    super: {
      name: 'Mirror Storm',
      description: '빛 구슬을 길게 쏟아내요. 벽마다 튕기며 멀리 날아가요.',
      kind: 'burst',
      damage: 260,
      count: 12,
      spreadDeg: 0,
      burstInterval: 0.07,
      projectileSpeed: 13.2, // 탄속 +20%(11 → 13.2)
      range: 8.4,
      breaksWalls: false,
      knockback: 0,
      bounces: 3,
      projectileRadius: 0.18, // 패치 2.0.0: 탄 크기 -25%
    },
  },
  {
    id: 'reaper',
    model: { type: 'primitive' },
    name: 'REAPER',
    group: 'assassin',
    tagline: '밤의 장의사. 그림자처럼 파고들어 숨을 거둬 간다.',
    palette: { primary: '#3b2a5c', secondary: '#b8a6ff', accent: '#7cffc4', skin: '#d9c8b8', dark: '#160f24' },
    hp: 3800,
    moveSpeed: 2.6,
    attack: {
      name: 'Shadow Step',
      description: '조준한 쪽으로 짧게 돌진하며 지나가는 적을 벤다. 재장전이 느리다.',
      kind: 'dash',
      damage: 1000, // 11레벨 2000(900 → 1000)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 2.8,
      projectileSpeed: 9,
      ammo: 3,
      reload: 2.4,
      superChargePerHit: 0.2,
    },
    super: {
      name: 'Night Swarm',
      description: '넓게 퍼지는 어둠의 떼를 날려 맞은 적의 체력을 빼앗는다.',
      kind: 'burst',
      damage: 1100,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 9,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      pierce: true,
      lifesteal: 1,
      projectileRadius: 0.9,
    },
  },
  {
    id: 'fister',
    model: { type: 'primitive' },
    name: 'FISTER',
    group: 'assassin',
    tagline: '거리의 싸움꾼. 때릴수록 살아나는 주먹.',
    palette: { primary: '#2d2d34', secondary: '#ff5a3c', accent: '#ffd23f', skin: '#f1c19c', dark: '#121216' },
    hp: 3600,
    moveSpeed: 2.55,
    superChargePerSec: 0.045, // 패치 2.5.0: 자동 충전 -10%(0.05 → 0.045)
    attack: {
      name: 'Rapid Jab',
      description: '아주 가까이에서 빠르게 때리고, 준 피해의 일부만큼 체력을 회복한다.',
      kind: 'burst',
      damage: 600, // 11레벨(×2) 기준 1200×2연타
      count: 2,
      spreadDeg: 0,
      burstInterval: 0.12,
      range: 1.6,
      projectileSpeed: 10,
      ammo: 3,
      reload: 0.6,
      superChargePerHit: 0.03,
      lifesteal: 0.25,
    },
    super: {
      name: 'Rooftop Leap',
      description: '조준한 곳으로 높이 뛰어 들어간다(벽을 넘는다). 궁극기는 시간이 지나면 저절로 찬다.',
      kind: 'leap',
      damage: 0,
      count: 0,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.5,
      breaksWalls: false,
      knockback: 0,
      moveOnly: true,
      leapTime: 0.8, // 패치 2.0.0: 이동 속도 -25%(0.6 → 0.8초)
    },
  },
  {
    id: 'chainer',
    model: { type: 'primitive' },
    name: 'CHAINER',
    group: 'fighter',
    tagline: '쇠사슬과 족쇄를 끊고 탈출한 도주범.',
    palette: { primary: '#8f492d', secondary: '#3b4554', accent: '#ffc45b', skin: '#d6a782', dark: '#25232a' },
    hp: 4200,
    moveSpeed: 2.5,
    attack: {
      name: 'Chain Burst',
      description: '조준한 바닥을 사슬로 내리쳐요. 사슬에 닿으면 피해를 주고, 잠시 뒤 사슬이 만난 자리가 터져요.',
      kind: 'chain',
      damage: 675, // 패치(모든 딜 -10%): 750 → 675, 11레벨 1350
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5,
      projectileSpeed: 8,
      ammo: 3,
      reload: 2.1,
      superChargePerHit: 0.05,
      chainSlam: { radius: 0.65, delay: 0.75, chainDamage: 225 }, // 11레벨(×2) 기준 사슬 450 + 폭발 1350(패치: 모든 딜 -10%)
    },
    super: {
      name: 'Stolen Force',
      description: '사슬로 처음 맞힌 적의 궁극기를 빼앗아요. 복사한 궁극기는 제한 시간 안에 한 번 써야 해요.',
      kind: 'steal',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 11,
      range: 7,
      breaksWalls: false,
      knockback: 0,
    },
    chainKit: {
      passiveRadius: 1.5,
      passiveDamage: 450, // 패치(모든 딜 -10%): 500 → 450, 11레벨 900
      passiveMaxStacks: 3,
      skillCooldown: 7,
      dashRange: 1.5,
      dashSpeed: 9,
      comboWindow: 5,
      pullSpeed: 16,
      chainRange: 4.5,
      chainDamage: 625, // E2 사슬. 11레벨(×2) 기준 1250(-10% 패치 제외)
      stunDuration: 1,
      wRange: 1.5,
      wDash: 0.8,
      wFlatDamage: 625, // 11레벨(×2) 기준 1250(-10% 패치 제외)
      wLostHpDamage: 0.25, // 잃은 체력 비례(-10% 패치 제외)
      wHealFraction: 1,
      stealRange: 7,
      copiedSuperDuration: 15,
    },
  },
  {
    id: 'karia',
    model: { type: 'primitive' },
    name: 'KARIA',
    group: 'assassin',
    tagline: '전장의 모든 것은 여왕의 무기다.',
    palette: { primary: '#7a3fd1', secondary: '#f2c14e', accent: '#7fd8ff', skin: '#f3d3b8', dark: '#241446' },
    hp: 3700, // 11레벨 7400
    moveSpeed: 2.6,
    attack: {
      name: 'Royal Strike',
      description: '원형 왕실 무기를 휘둘러 참격을 날려요. 원소를 흡수했다면 효과가 붙어요.',
      kind: 'burst',
      damage: 675, // 11레벨 1350(패치 2.5.0: -10%, 750 → 675. 원소가 있으면 elementKit.elementQDamage)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 3,
      projectileSpeed: 12,
      projectileRadius: 0.68,
      pierce: true,
      ammo: 3,
      reload: 1.6,
      superChargePerHit: 0.12, // 패치 2.0.0: 궁극기 충전 -20%(0.15 → 0.12)
    },
    super: {
      name: 'End of the Realm',
      description: '충격파로 적을 벽까지 밀고, 벽 테두리를 따라 터뜨려요.',
      kind: 'shockwave',
      damage: 900, // 11레벨 1800 + 대상 최대 체력의 22.5%(레벨 배율 없음). 패치 2.5.0: -10%(1000 → 900, 25% → 22.5%)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5,
      breaksWalls: false,
      knockback: 0,
      shockwave: { width: 3.5, speed: 10, stunSec: 1.5, bandThickness: 1.5, blastSpeed: 20, maxHpDamage: 0.225 },
    },
    elementKit: {
      skillName: 'Royal Authority',
      skillDescription: '적을 보고 쓰면 돌진(E), 지형을 보고 쓰면 원소를 흡수하며 짧게 이동해요(W). W 뒤 5초 안에 E를 쓸 수 있어요. 돌진 직후 평타를 누르면 경로 전체를 베어요(King\'s Verdict).',
      skillCooldown: 7,
      wWindowSec: 5,
      wExpireCooldown: 2,
      dashRange: 3,
      wDashRange: 2,
      dashSpeed: 15,
      dashDamage: 562.5, // E 돌진 피해, 11레벨 1125(패치 2.5.0: -10%, 625 → 562.5. W 돌진은 피해 없음)
      aimConeDeg: 10,
      targetSearchRange: 3.45,
      absorbRange: 7,
      execWindow: 0.15,
      elementQDamage: 900, // 11레벨 1800(패치 2.5.0: -10%, 1000 → 900)
      water: { rootSec: 1, slowSec: 1, slow: 0.2 },
      grass: { stealthSec: 2 },
      earth: { hpBelow: 0.5, bonus: 0.6 },
    },
  },
  {
    id: 'totem',
    model: { type: 'primitive' },
    name: 'TOTEM',
    group: 'dealer',
    tagline: '이끼 낀 숲의 주술사. 잠든 돌덩이를 깨워 함께 싸운다.',
    palette: { primary: '#5f8f3a', secondary: '#6b4a2b', accent: '#d9f07a', skin: '#e4b88e', dark: '#26371a' },
    hp: 3200, // 11레벨 6400
    moveSpeed: 2.4,
    attack: {
      name: 'Moss Slam',
      description: '앞으로 곧게 이끼 충격파를 내뱉어요. 폭이 좁고 적을 뚫고 지나가요.',
      kind: 'burst',
      damage: 900, // 11레벨 1800(패치 2.5.0: -10%, 1000 → 900. 패치 1.0.11: 2400 → 2000)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 4,
      projectileSpeed: 12,
      projectileRadius: 0.5, // 맞히는 폭 1.0. 벽 판정은 작은 탄처럼
      pierce: true,
      ammo: 3,
      reload: 1.6,
      superChargePerHit: 0.2, // 패치 1.0.10: 0.1 → 0.2(2배)
    },
    super: {
      name: 'Rootbound Guardian',
      description: '이끼 골렘을 불러내요. 골렘은 가장 가까운 적에게 걸어가 내리쳐요. 적이 부술 수 있고, 새로 부르면 이전 골렘은 사라져요.',
      kind: 'summon',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5,
      breaksWalls: false,
      knockback: 0,
      // 11레벨: 체력 4800, 내리치기 900(패치 2.5.0: -10%, 500 → 450)
      summon: { hp: 2400, damage: 450, attackInterval: 1.1, reach: 0.9, speed: 2, duration: 10, radius: 0.46, spawnDist: 1.2, spawnDelay: 0.5 },
    },
  },
  {
    id: 'orbit',
    model: { type: 'primitive' },
    name: 'ORBIT',
    group: 'dealer',
    tagline: '위성 관측소의 관측병. 하늘에서 본 것은 반드시 맞힌다.',
    palette: { primary: '#3d5a99', secondary: '#dfe6f5', accent: '#ff9f43', skin: '#e9c7a4', dark: '#141c36' },
    hp: 2500, // 11레벨 5000
    moveSpeed: 2.3,
    attack: {
      name: 'Rail Rocket',
      description: '느리게 날아가는 로켓 한 발. 터진 자리에 타는 불길이 남아요.',
      kind: 'burst',
      damage: ORBIT_ROCKET_DAMAGE, // 11레벨 2350(패치 1.0.11: 2000 → 2350)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 6.5,
      projectileSpeed: 8,
      puddle: { radius: 1, duration: 3, slow: 0, dps: 300 }, // 11레벨 초당 600, 터진 자리(적중·벽·사거리 끝)에 남는 불길 구역
      ammo: 3,
      reload: 3,
      superChargePerHit: 0.04375, // 패치 2.0.0: 0.125 → 0.04375(-65%). 패치 1.0.10: 0.25 → 0.125
      minShotInterval: 0.3, // 패치 2.0.0: 저격수 연발 금지(0.3초 = 9틱)
    },
    super: {
      name: 'Orbital Barrage',
      description: '조준한 곳 주변에 잠시 뒤 포격이 연달아 떨어져요. 아군은 다치지 않아요.',
      kind: 'barrage',
      damage: ORBIT_ROCKET_DAMAGE, // 패치 2.0.0: 포격 1발당 피해 = 평타 한 발(11레벨 2350)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      aoeRadius: 1,
      barrage: { shots: 6, delay: 0.8, interval: 0.25, radius: 1, scatter: 1.6 },
    },
  },
  {
    id: 'alembic',
    model: { type: 'primitive' },
    name: 'ALEMBIC',
    group: 'dealer',
    tagline: '연금술 공방의 조수. 터지는 것보다 타오르는 것이 오래 간다.',
    palette: { primary: '#d9822b', secondary: '#4a2a5e', accent: '#ffe27a', skin: '#f0c9a0', dark: '#2a1437' },
    hp: 2700, // 11레벨 5400
    moveSpeed: 2.3,
    attack: {
      name: 'Ember Flask',
      description: '병을 벽 너머로 던져요. 터진 자리에 타는 불길 웅덩이가 남아요.',
      kind: 'lob',
      damage: 400, // 패치 2.0.0: 2배(200 → 400), 11레벨 800(폭발)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5.8,
      projectileSpeed: 0,
      ammo: 3,
      reload: 2,
      superChargePerHit: 0.05,
      aoeRadius: 0.9,
      fuse: 0.1,
      puddle: { radius: 1.1, duration: 4, slow: 0, dps: 900 }, // 패치 2.0.0: 2배, 11레벨 초당 1800
    },
    super: {
      name: 'Grand Alembic',
      description: '큰 플라스크를 던져 크게 터뜨리고, 넓은 불길 웅덩이를 남겨요.',
      kind: 'lob',
      damage: 1200, // 패치 2.0.0: 2배(600 → 1200), 11레벨 2400
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.8,
      breaksWalls: false,
      knockback: 0,
      aoeRadius: 1.8,
      fuse: 0.25,
      puddle: { radius: 1.8, duration: 6, slow: 0, dps: 1000 }, // 패치 2.0.0: 2배, 11레벨 초당 2000
    },
  },
  {
    id: 'tuner',
    model: { type: 'primitive' },
    name: 'TUNER',
    group: 'support',
    tagline: '소리굽쇠를 든 거리의 악사. 울림 하나로 동료를 일으켜 세운다.',
    palette: { primary: '#2fb7a8', secondary: '#f2e9d0', accent: '#ffd36b', skin: '#f2c9a5', dark: '#12373a' },
    hp: 3400, // 11레벨 6800
    moveSpeed: 2.4,
    attack: {
      name: 'Echo Wave',
      description: '앞쪽으로 넓게 퍼지는 음파를 쏴요. 부채꼴 안의 적이 한꺼번에 맞고, 아군은 다치지 않아요.',
      kind: 'melee',
      damage: 975, // 11레벨 1950 (패치 2.5.0: 2050 → 1950. 패치 2.0.0: 1800 → 2050)
      count: 1,
      spreadDeg: 120,
      burstInterval: 0,
      range: 3.4,
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.3,
      superChargePerHit: 0.189, // 패치 2.0.0: 궁극기 충전 +35%(0.14 → 0.189)
    },
    super: {
      name: 'Grand Resonance',
      description: '크고 멀리 가는 초록 치유파를 퍼뜨려요. 닿은 아군은 체력을 회복하고, 적에게는 아무 효과가 없어요.',
      kind: 'wave',
      damage: 0,
      count: 1,
      spreadDeg: 120,
      burstInterval: 0,
      projectileSpeed: 10,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      wave: { healRatio: 0.3 },
    },
  },
  {
    id: 'bastion',
    model: { type: 'primitive' },
    name: 'BASTION',
    group: 'tank',
    tagline: '낡은 성문을 등에 지고 다니는 방패 격투가. 물러서는 법을 모른다.',
    palette: { primary: '#6b7fa8', secondary: '#c9a24a', accent: '#ffe6a0', skin: '#e0b08a', dark: '#222b44' },
    hp: 5500, // 11레벨 11000
    moveSpeed: 2.3,
    attack: {
      name: 'Plate Jabs',
      description: '방패 모서리로 빠르게 후려쳐요. 아주 가까이 있어야 맞고, 앞쪽 부채꼴 안의 적이 모두 맞아요.',
      kind: 'melee',
      damage: 300, // 11레벨 600 × 3연타
      count: 3,
      spreadDeg: 120,
      burstInterval: 0.1,
      range: 2.66, // 3.1.0: ×1.4(1.9 → 2.66)
      projectileSpeed: 0,
      ammo: 3,
      reload: 1,
      superChargePerHit: 0.048, // 탱커 전원 궁극기 충전 +20%(0.04 → 0.048, 피격 충전도 파생)
    },
    super: {
      name: 'Bulwark Rush',
      description: '방패를 펼쳐요. 움직이지 않는 동안 받는 피해가 크게 줄어요.',
      kind: 'guard',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 0,
      breaksWalls: false,
      knockback: 0,
      guard: { reduce: 0.6, durationSec: 5 },
    },
  },
  {
    id: 'spark',
    model: { type: 'primitive' },
    name: 'SPARK',
    group: 'dealer',
    tagline: '발전소 수리공. 전기가 흐르는 곳이면 어디든 작업장이다.',
    palette: { primary: '#f2c62e', secondary: '#33405c', accent: '#7fe6ff', skin: '#ecc19a', dark: '#1c2236' },
    hp: 2600, // 11레벨 5200
    moveSpeed: 2.4,
    attack: {
      name: 'Arc Bolt',
      description: '전기 구슬을 쏴요. 맞은 적에게서 가장 가까운 다른 적에게 구슬이 다시 날아가요.',
      kind: 'burst',
      damage: 1000, // 11레벨 2000(연쇄 구슬도 같은 피해, 패치 1.1.0)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5.4,
      projectileSpeed: 7.7, // 패치 2.0.0: 탄속 -30%(11 → 7.7). 연쇄 구체도 항상 이 속도
      ammo: 3,
      reload: 1.5,
      superChargePerHit: 0.09,
      chain: { jumps: 2, speedMul: 0.5 }, // 패치 2.0.1: 튕긴 구체 속도 50%
    },
    super: {
      name: 'Auto Sentry',
      description: '자동 포탑을 설치해요. 부서질 때까지 가까운 적을 알아서 쏘고, 적이 부술 수 있어요. 한 번에 하나만 세울 수 있어요.',
      kind: 'turret',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5.2,
      breaksWalls: false,
      knockback: 0,
      // 패치 2.0.0 11레벨: 포탑 체력 5000, 0.5초마다 500
      turret: { hp: 2500, damage: 250, interval: 0.5, range: 5.2, shotSpeed: 11, shotRadius: 0.2, radius: 0.4, spawnDist: 1.4, spawnDelay: 0.5 },
    },
  },
  {
    id: 'snare',
    model: { type: 'primitive' },
    name: 'SNARE',
    group: 'dealer',
    tagline: '정글의 길을 아는 사냥꾼. 밟는 순간 이미 늦었다.',
    palette: { primary: '#3f7d3a', secondary: '#7a4a2a', accent: '#ff7a3c', skin: '#c58a5a', dark: '#1f2d1a' },
    hp: 2600, // 11레벨 5200
    moveSpeed: 2.4,
    attack: {
      name: 'Jungle Volley',
      description: '활로 부채꼴 세 발을 차례로 쏴요. 가까울수록 많이 맞아요.',
      kind: 'burst',
      damage: 625, // 11레벨 1250 × 3발
      count: 3,
      spreadDeg: 18, // 2.4.1: 발 사이 18° → 9°(총 퍼짐 36° → 18°)
      burstInterval: 0.12,
      burstFan: true,
      range: 6.5,
      projectileSpeed: 9, // 패치 2.2.1: 12 → 9(×0.75)
      projectileRadius: 0.27, // 패치 2.2.1: 화살 굵기 ×1.5(0.18 → 0.27)
      ammo: 3,
      reload: 1.8,
      superChargePerHit: 0.08,
    },
    super: {
      name: 'Hidden Snare Field',
      description: '조준한 곳에 숨은 덫을 깔아요. 적이 밟으면 잠시 뒤 터져서 피해를 주고 밀쳐 내요. 새로 깔면 이전 덫은 사라져요.',
      kind: 'trap',
      damage: 800, // 11레벨 1600(덫 하나의 폭발 1회, 대상마다)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 6,
      breaksWalls: false,
      knockback: 1.25,
      trap: { count: 3, spacing: 1.6, radius: 1.2, armSec: 0.5, blinkCount: 3, blinkSec: 0.1667, blastRadius: 1.0, damage: 800, knockback: 1.25, maxAimRange: 6, chargePerEnemy: 0.05, revealSec: 1, fadeSec: 0.5 },
    },
  },
  {
    id: 'velika',
    model: { type: 'primitive' },
    name: 'VELIKA',
    group: 'fighter',
    tagline: '차갑게 설계된 사냥 병기. 벽도 그녀를 막지 못한다.',
    palette: { primary: '#8f9aa6', secondary: '#4a5563', accent: '#6fd6ff', skin: '#d8dde2', dark: '#1d232b' },
    hp: 3500, // 11레벨 7000(탱커 기준 10000 미만)
    moveSpeed: 2.45,
    attack: {
      name: 'Crescent Sweep',
      description: '앞쪽 부채꼴을 벤다. 바깥쪽에 맞은 적은 더 큰 피해와 둔화를 받고, 그만큼 체력을 회복한다.',
      kind: 'melee',
      damage: 750, // 안쪽 적중, 11레벨 1500
      count: 1,
      spreadDeg: 120, // 2.4.1: 100° → 120°
      burstInterval: 0,
      range: 3, // 2.4.1: 2.5 → 3.0
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.4,
      superChargePerHit: 0.12,
      outerFrom: 2.2, // 2.4.1: 1.6 → 2.2(바깥 면적 비율 약 46%)
      windupSec: 0.3,
      outerDamage: 1000, // 외곽 적중 총 피해, 11레벨 2000
      outerSlow: { sec: 1.5, amount: 0.3 },
      lifestealOuter: 0.3,
    },
    super: {
      name: 'Octagon Lock',
      description: '적을 락온해 도약하고 8각형 구속 영역을 세운다. 락온한 적은 영역 밖으로 나갈 수 없다. 영역을 세운 직후의 평타는 치명타가 된다.',
      kind: 'cage',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 3, // 2.4.1: 6.5 → 3(락온 지점·도약 최대 거리)
      breaksWalls: false,
      knockback: 0,
      cage: { lockRadius: 2, innerRadius: 2.8, durationSec: 4, leapSec: 0.35, sides: 8 },
    },
    hookKit: {
      skillName: 'Anchor Hook',
      skillDescription: '갈고리를 쏘아 4칸 안의 벽에 붙고(1단), 벽에 붙어 있는 2초 안에 다시 누르면 벽을 뚫고 돌진해 적을 기절시킨다(2단). 2단을 쓰면 5초 동안 평타 2번이 강화 평타(Q1, Q2 치명타)가 된다.',
      hookRange: 4, // 2.4.1: 3 → 4
      hookSpeed: 20,
      pullSpeed: 14,
      attachSec: 2,
      skillCooldown: 7,
      missCooldown: 3.5,
      dashRange: 2,
      dashRangeLocked: 4,
      dashSpeed: 15, // 요청: 75%(20 → 15)
      aimConeDeg: 10,
      aimSearchRange: 5,
      dashDamage: 625, // 11레벨 1250
      stunSec: 0.75,
      strike: { windowSec: 5, uses: 2, kickRange: 1, q1Damage: 450, q2Mult: 2, q2MaxHpRatio: 0.1, q1Charge: 0.15, q2Charge: 0.3, recoverSec: 0.25 }, // 2.4.1: Q1 11레벨 1800 → 900(데이터 450). Q2 = Q1×2(11레벨 1800, Q1에 연동; 2.4.1 후속으로 1.5 → 2) + 대상 최대 체력 10%. 단일 대상 발차기 1칸(패치 2.7.1: 0.5 → 1, ×2)
    },
  },
  {
    id: 'mite',
    model: { type: 'primitive' },
    name: 'MITE',
    group: 'dealer',
    tagline: '굴러다니는 꼬마 폭탄. 발밑을 조심해, 곧 터질 테니까.',
    palette: { primary: '#e8b73a', secondary: '#3d4654', accent: '#ff4d3d', skin: '#c9ccd2', dark: '#1c2028' },
    hp: 2750, // 11레벨 5500
    moveSpeed: 2.5,
    attack: {
      name: 'Tick Mine',
      description: '삼각형 모양으로 폭탄 세 개를 던져요. 날아가는 동안은 터지지 않고, 착지 후 적이 닿으면 바로 터져요. 3초 뒤엔 저절로 사라져요.',
      kind: 'mine',
      damage: 1000, // 11레벨 2000(접촉한 적 1명)
      count: 3,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5,
      projectileSpeed: 0,
      ammo: 3,
      reload: 2.0,
      superChargePerHit: 0.1,
      // 3.0.0(사용자 요청): 한 변 1.0 → 1.3, 원 반지름 0.5 → 0.65(이웃 원이 딱 맞닿음). 실제 접촉은 touchRadius: 삼각형 정중앙(외접 반지름 1.3/√3 = 0.7506)까지 덮어 가운데에 선 적에게도 터진다
      // 2.5.0: 한 변 0.8 → 1.0(= 반지름×2, 접촉 원이 딱 접함. 접점 틈은 sim의 쓸기 판정·MINE_TOUCH_EPS가 막는다). 2.4.1: 반지름 1.0 → 0.5, 유지 5 → 3초, 비행 0.3 → 0.9초. 한 변 1.6 → 0.8: 접촉이 중심 거리 ≤ 반지름이므로 한 변 ≤ 2×0.5 = 1.0이어야 틈이 없고, 0.8이면 삼각형 중심(0.46)까지 모두 덮여 몸(크기 무관)이 못 지나간다
      mine: { sides: 3, spacing: 1.3, radius: 0.65, touchRadius: 0.76, lifeSec: 3, flightSec: 0.9, blastRadius: 1.2 },
    },
    super: {
      name: 'Time Bomb Head',
      description: '자기 머리를 던져요. 머리는 가장 가까운 적을 끝까지 쫓아가 닿으면 크게 터지고, 부서지면 터지지 않아요.',
      kind: 'head',
      damage: 2000, // 11레벨 4000
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5,
      breaksWalls: false,
      knockback: BOULDER_SUPER_KNOCKBACK,
      head: { hp: 2250, radius: 0.45, speed: 4.0, blastRadius: 1.5, damage: 2000, knockback: BOULDER_SUPER_KNOCKBACK, spawnDist: 0.8 }, // 11레벨 체력 4500
    },
  },
  {
    id: 'arcade',
    model: { type: 'primitive' },
    name: 'ARCADE',
    group: 'dealer',
    tagline: '동전 한 닢이면 충분해. 게임은 이제부터야.',
    palette: { primary: '#8a4dff', secondary: '#1c1b3a', accent: '#34e6d0', skin: '#e9b98f', dark: '#0d0c22' },
    hp: 4950, // 11레벨 9900(탱커 기준 10000 미만)
    moveSpeed: 1.5525, // 2.4.1: 2.3 → 1.38(×0.6) → ×1.5 = 2.07, 2.10.1: −25%
    attack: {
      name: 'Pixel Burst',
      description: '가는 빛줄기 여섯 발을 차례로 쏴요. 멀리서도 좁게 모여 날아가요.',
      kind: 'burst',
      damage: 340, // 11레벨 680 × 6발
      count: 6,
      spreadDeg: 0,
      burstInterval: 0.07,
      range: 7.5,
      projectileSpeed: 8.4, // 2.4.1: 14 → 8.4(×0.6)
      projectileRadius: 0.13, // 처음 0.10 × 1.3(맞히는 반지름과 보이는 굵기 모두)
      projectileLength: 0.504, // 2.4.1: 0.84 → 0.504(×0.6). 탄 사이 간격 = 8.4 × 0.07 = 0.588칸 → 끝과 끝 사이 0.084칸(겹치지 않음)
      spreadJitterDeg: 2,
      ammo: 3,
      reload: 1.9,
      superChargePerHit: 0.04,
    },
    super: {
      name: 'Cabinet Deploy',
      description: '오락실 기계를 세워요. 기계 주변의 아군은 모든 피해가 늘어나요. 기계는 적 탄을 막고, 부서질 때까지 남아요.',
      kind: 'cabinet',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 4, // 2.4.1: 5 → 4
      breaksWalls: false,
      knockback: 0,
      cabinet: { hp: 2800, radius: 0.6, maxAimRange: 4, auraRadius: 2.5, damageBonus: 0.35 }, // 11레벨 체력 5600
    },
  },
  {
    id: 'cask',
    model: { type: 'primitive' },
    name: 'CASK',
    group: 'tank',
    tagline: '한 잔 걸치고 오겠소. 부딪히면 쏟아지는 건 내 쪽이 아니오.',
    palette: { primary: '#b8742f', secondary: '#5a3a1c', accent: '#f0c24b', skin: '#e7b98f', dark: '#24160a' },
    hp: 5600, // 11레벨 11200(탱커 10000 이상)
    moveSpeed: 2.2,
    superChargePerSec: 0.04, // 궁극기 자동 충전(기본 30초 + 탱커 충전 +20% 반영 = 25초)
    attack: {
      name: 'Barrel Volley',
      description: '짧은 거리에서 산탄 네 발을 두 번 연달아 쏴요. 가까울수록 무서워요.',
      kind: 'burst',
      damage: 198, // 11레벨 396 × 4발 × 2회(패치 2.7.1: −10%)
      count: 2, // 연사 2회
      volleySize: 4, // 한 번에 4발 부채꼴
      spreadDeg: 30,
      burstInterval: 0.25,
      range: 3.2,
      projectileSpeed: 8.5,
      ammo: 3,
      reload: 1.8,
      superChargePerHit: 0.03, // 탱커 전원 궁극기 충전 +20%(0.025 → 0.03, 피격 충전도 파생)
    },
    super: {
      name: 'Rolling Cask',
      description: '통 속에 들어가 앞으로 곧장 굴러가요. 부딪힌 적을 밀어내고, 구르는 동안 받는 피해가 줄어요. 기절해도 멈추지 않고, 궁극기는 시간이 지나면 저절로 차요.',
      kind: 'dash',
      damage: 630, // 11레벨 1260(패치 2.7.1: −10%)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 6.5,
      range: 6,
      breaksWalls: false,
      knockback: 2,
      rollReduce: 0.3,
      unstoppable: true,
      rollBounce: true,
    },
  },
  {
    id: 'mortar',
    model: { type: 'primitive' },
    name: 'MORTAR',
    group: 'dealer',
    tagline: '현금 다발을 쏘고 폭탄 포탑을 세우는 돈 많은 포병.',
    palette: { primary: '#2fae6b', secondary: '#1d3b2c', accent: '#f4d35e', skin: '#f0c9a0', dark: '#10241a' },
    hp: 2700, // 11레벨 5400
    moveSpeed: 2.4,
    attack: {
      name: 'Cash Bundle',
      description: '돈다발 한 뭉치를 쏴요. 적을 맞히면 뒤쪽으로 지폐가 퍼져 나가요.',
      kind: 'burst',
      damage: 900, // 11레벨 1800(패치 2.7.1: ×1.5)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 6,
      projectileSpeed: 9,
      ammo: 3,
      reload: 1.8,
      superChargePerHit: 0.1,
      bundle: { count: 5, coneDeg: 70, damage: 300, range: 2.5, speed: 9 }, // 11레벨 지폐 한 장 600(패치 2.7.1: 400 → 600, 적 관통)
    },
    super: {
      name: 'Bomb Battery',
      description: '폭탄 포탑을 세워요. 5초마다 가장 가까운 적에게 대포를 쏴요. 부서지거나 25초가 지나면 사라져요.',
      kind: 'battery',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 5,
      breaksWalls: false,
      knockback: 0,
      // 11레벨 포탑 체력 5000, 포탄 3000
      battery: { hp: 2500, radius: 0.5, lifeSec: 25, interval: 5, fireRange: 8, flightSec: 0.9, aoeRadius: 0.7, damage: 1500 },
    },
  },
  {
    id: 'boomer',
    model: { type: 'primitive' },
    name: 'BOOMER',
    group: 'dealer',
    tagline: '던지면 돌아오는 건 곡괭이만이 아니야. 빚도 돌아오지.',
    palette: { primary: '#d98b2b', secondary: '#3d3326', accent: '#8fd3ff', skin: '#e2b48a', dark: '#1a140c' },
    hp: 4450, // 11레벨 8900(패치 2.7.2: 5800 → 8900)
    moveSpeed: 2.4,
    attack: {
      name: 'Return Pick',
      description: '곡괭이를 던져요. 나갈 때 벽에 맞으면 바로 돌아오고, 돌아올 때는 나를 쫓아와요. 오갈 때 모두 피해를 줘요. 받으면 바로 재장전돼요.',
      kind: 'boomerang',
      damage: 700, // 11레벨 1400(오갈 때 각각)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 6.5,
      projectileSpeed: 10.8, // 탄속 +20%(9 → 10.8)
      ammo: 1,
      reload: 2.5,
      superChargePerHit: 0.12, // 패치 2.7.1: +20%(0.1 → 0.12)
      boomerang: { returnSpeed: 10.8, lifeSec: 4 }, // 돌아올 때도 나갈 때와 같은 속도(10.8)
      projectileRadius: 0.3105, // 반지름 +15%(0.27 → 0.3105)
    },
    super: {
      name: 'Spin Drill',
      description: '3초 동안 몸을 돌리며 움직여요. 주변의 적을 0.3초마다 베고, 이동 속도가 늘지만 공격은 할 수 없어요.',
      kind: 'spin',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 1.6,
      breaksWalls: false,
      knockback: 0,
      spin: { durationSec: 3, speedMult: 1.43, radius: 1.6, interval: 0.3, damage: 270 }, // 이동속도 +10%(1.3 → 1.43), 피해 ×1.5(180 → 270, 11레벨 540씩 0.3초마다 = 초당 1800)
    },
  },
  {
    id: 'slugger',
    model: { type: 'primitive' },
    name: 'SLUGGER',
    group: 'fighter',
    tagline: '풀스윙 한 번이면 오늘 경기는 끝이야.',
    palette: { primary: '#e0484f', secondary: '#2b2f45', accent: '#ffd23f', skin: '#e9bc93', dark: '#1a1420' },
    hp: 4500, // 11레벨 9000
    moveSpeed: 2.5,
    attack: {
      name: 'Full Swing',
      description: '방망이를 넓게 휘둘러요. 풀 스매시가 장전되면 빨라지고, 다음 타격이 적을 밀쳐 내요.',
      kind: 'melee',
      damage: 1300, // 11레벨 2600
      count: 1,
      spreadDeg: 120,
      burstInterval: 0,
      range: 3.1, // 3.1.1: 3.36 → 3.1
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.2,
      superChargePerHit: 0.1,
      windupSec: 0.15,
      smash: { loadSec: 4, knockback: 1.5, speedMult: 1.12 },
    },
    super: {
      name: 'Bubble Ball',
      description: '벽에 튕기는 커다란 풍선껌 공을 날려요. 적을 뚫고 지나가요.',
      kind: 'spread',
      damage: 1200, // 11레벨 2400
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 7,
      range: 36, // 2.9.3: 지속시간 3배(12 → 36칸, 약 5.1초)
      breaksWalls: false,
      knockback: 0,
      pierce: true,
      bounces: 15, // 지속시간 3배에 맞춰 튕김 횟수도 3배
      projectileRadius: 0.5145, // 2.9.2: −30%(0.735 → 0.5145)
    },
  },
  {
    id: 'dune',
    model: { type: 'primitive' },
    name: 'DUNE',
    group: 'support',
    tagline: '바람이 불면 길은 지워지고, 우리는 사라져.',
    palette: { primary: '#d9a95b', secondary: '#2e6f6a', accent: '#f4e2b0', skin: '#c98e62', dark: '#2a1c10' },
    hp: 3800, // 11레벨 7600
    moveSpeed: 2.4,
    attack: {
      name: 'Grit Fan',
      description: '모래바람을 부채꼴로 날려요. 가까운 곳부터 차례로 적을 뚫고 지나가요.',
      kind: 'gust',
      gust: { look: 'sand', speed: 10, depth: 1.4, linger: 0, interval: 1, maxHits: 1 },
      damage: 800, // 11레벨 1600
      count: 1,
      spreadDeg: 60,
      burstInterval: 0,
      range: 5,
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.7,
      superChargePerHit: 0.11,
    },
    super: {
      name: 'Sandstorm',
      description: '모래폭풍을 일으켜요. 안에 있는 아군은 모습이 사라져요(공격하면 잠깐 드러나요).',
      kind: 'storm',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 4,
      breaksWalls: false,
      knockback: 0,
      storm: { radius: 3.5, duration: 8, maxAimRange: 4 },
    },
  },
  {
    id: 'mist',
    model: { type: 'primitive' },
    name: 'MIST',
    group: 'dealer',
    tagline: '향은 눈에 안 보이지만, 너는 이미 취했어.',
    palette: { primary: '#9b6bd6', secondary: '#2f2647', accent: '#ff9ed1', skin: '#eec3a0', dark: '#1c1230' },
    hp: 3600, // 11레벨 7200
    moveSpeed: 2.4,
    attack: {
      name: 'Scent Puff',
      description: '향을 부채꼴로 뿜어요. 사거리 끝에 가까워지면 아주 천천히 퍼지며, 안의 적을 최대 3번 때려요.',
      kind: 'gust',
      gust: { look: 'mist', speed: 7, depth: 1.6, linger: 0, interval: 0.17, maxHits: 3, near: { dist: 2.8, maxHits: 1 }, crawl: { dist: 1.2, speed: 1 } },
      damage: 300, // 피해 +20%(250 → 300, 11레벨 600씩 3번)
      count: 1,
      spreadDeg: 45,
      burstInterval: 0,
      range: 6, // 사거리 +20%(5 → 6)
      projectileSpeed: 0,
      ammo: 3,
      reload: 2,
      superChargePerHit: 0.04,
    },
    super: {
      name: 'Heady Veil',
      description: '5초 동안 몸 주위에 진한 향을 둘러요. 안의 적은 피해를 입고 느려져요.',
      kind: 'aura',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 3,
      breaksWalls: false,
      knockback: 0,
      aura: { radius: 3, duration: 5, interval: 0.5, damage: 250, slow: 0.15 }, // 11레벨 0.5초마다 500 = 초당 1000
    },
  },
  {
    id: 'flint',
    model: { type: 'primitive' },
    name: 'FLINT',
    group: 'dealer',
    tagline: '첫 불똥은 인사, 두 번째가 본론이야.',
    palette: { primary: '#c8552d', secondary: '#3b4252', accent: '#ffb84d', skin: '#d9a47c', dark: '#1c1512' },
    hp: 2500, // 11레벨 5000
    moveSpeed: 2.4,
    attack: {
      name: 'Spark Shot',
      description: '멀리까지 불똥 한 발을 쏴요. 맞히면 다음 한 발이 훨씬 뜨겁게 달궈져요.',
      kind: 'spread',
      damage: 800, // 11레벨 1600
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 7, // 사거리 -2칸(9 → 7)
      projectileSpeed: 10.4, // 탄속 -20%(13 → 10.4)
      ammo: 1,
      reload: 0.9,
      superChargePerHit: 0.17,
      charge: { damage: 2200, windupSec: 0.3, radius: 0.27 }, // 11레벨 4400
    },
    super: {
      name: 'Ember Swarm',
      description: '불똥 드론 일곱 기가 흔들리며 날아가요. 맞은 적은 느려져요.',
      kind: 'spread',
      damage: 500, // 11레벨 1000
      count: 7,
      spreadDeg: 90,
      burstInterval: 0,
      projectileSpeed: 7,
      range: 8,
      breaksWalls: false,
      knockback: 0,
      wobble: { amp: 22, freq: 9 },
      slow: { amount: 0.4, sec: 2 },
    },
  },
  {
    id: 'volta',
    model: { type: 'primitive' },
    name: 'VOLTA',
    group: 'support',
    tagline: '멈추면 늦어. 같이 달려!',
    palette: { primary: '#ffd23f', secondary: '#24305e', accent: '#38d6ff', skin: '#e8b791', dark: '#161a30' },
    hp: 3200, // 11레벨 6400
    moveSpeed: 2.688, // 2.10.2: −15%, 2.10.3: +15%
    superChargeMoving: 0.0175, // 움직이는 동안 약 57초면 가득(2.10.2: −30%)
    attack: {
      name: 'Quad Zap',
      description: '둥근 전기탄 여섯 발을 부채꼴 안에 마구 뿌려요.',
      kind: 'burst',
      damage: 224, // 11레벨 448(2.10.2: −30%)
      count: 6, // 탄환 4 → 6발
      spreadDeg: 30, // 사거리·각도는 RIVET과 같다
      scatter: true,
      burstInterval: 0.08,
      range: 5.25,
      projectileSpeed: 14,
      ammo: 4,
      reload: 1.2,
      superChargePerHit: 0.0245,
    },
    super: {
      name: 'Go Go Go',
      description: '자신과 주변 아군이 4초 동안 빨라져요. 움직이기만 해도 궁극기가 조금씩 차요.',
      kind: 'rush',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 4,
      breaksWalls: false,
      knockback: 0,
      rush: { radius: 4, duration: 4, speedMult: 1.35 },
    },
  },
  {
    id: 'parcel',
    model: { type: 'primitive' },
    name: 'PARCEL',
    group: 'dealer',
    tagline: '반송은 안 받습니다. 착불이에요.',
    palette: { primary: '#2f9e8f', secondary: '#27344a', accent: '#ff8a3d', skin: '#c99271', dark: '#14201f' },
    hp: 2800, // 11레벨 5600
    moveSpeed: 2.35,
    attack: {
      name: 'Toss Parcel',
      description: '짐가방을 던져요. 어딘가에 닿으면 한 번 더 튀어 넘어가 터져요.',
      kind: 'spread',
      damage: 700, // 11레벨 1400
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5, // 2.10.2: −2칸
      projectileSpeed: 9,
      projectileRadius: 0.27,
      ammo: 3,
      reload: 1.6,
      superChargePerHit: 0.12,
      hop: { dist: 2, radius: 0.9, damage: 700, flightSec: 0.4 }, // 원모양 튀는 거리 −1칸(3 → 2), 폭발 반지름 75%(1.2 → 0.9), 11레벨 1400
    },
    super: {
      name: 'Delivery Hub',
      description: '배송 거점을 세워요. 배달 드론이 계속 나와 적을 쫓아가요.',
      kind: 'depot',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 2,
      breaksWalls: false,
      knockback: 0,
      depot: {
        hp: 2500, // 11레벨 5000
        radius: 0.45,
        spawnDist: 1.3,
        firstDelay: 1,
        respawn: 4,
        drone: { hp: 750, radius: 0.3, speed: 2.6, damage: 300, interval: 1, reach: 0.5 }, // 11레벨 체력 2800·피해 600
      },
    },
  },
  {
    id: 'tremor',
    model: { type: 'primitive' },
    name: 'TREMOR',
    group: 'tank',
    tagline: '이 북소리, 발바닥으로 들어 봐!',
    palette: { primary: '#d64545', secondary: '#26304f', accent: '#ffd166', skin: '#c68a5e', dark: '#1b1526' },
    hp: 5400, // 11레벨 10800
    moveSpeed: 2.21, // 3.0.2: -15%(2.6 → 2.21)
    attack: {
      name: 'Ground Beat',
      description: '북을 내리쳐 주위 땅을 울려요. 벽 너머의 적도 맞아요.',
      kind: 'quake',
      damage: 1100, // 11레벨 2200
      count: 1,
      spreadDeg: 360,
      burstInterval: 0,
      range: 2.25, // 3.0.3: 1.5 → 2.25
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.7,
      superChargePerHit: 0.216, // 탱커 전원 궁극기 충전 +20%(0.18 → 0.216, 피격 충전도 파생)
      windupSec: 0.3,
    },
    super: {
      name: 'Grand Drum',
      description: '큰북을 울려 주위 적을 눈앞으로 끌어당겨요.',
      kind: 'drum',
      damage: 0, // 3.0.2: 피해 없음(끌어당기기만)
      count: 1,
      spreadDeg: 360,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 3.25, // 3.0.3: 2.5 → 3.25(×1.3)
      breaksWalls: false,
      knockback: 0,
      drum: { radius: 3.25, pullSec: 0.7, speed: 7 },
    },
  },
  {
    id: 'kiln',
    model: { type: 'primitive' },
    name: 'KILN',
    group: 'dealer',
    tagline: '천천히 구워 줄게. 노릇노릇하게.',
    palette: { primary: '#d98e5f', secondary: '#7a4a38', accent: '#ff7a3d', skin: '#f2dcc2', dark: '#2a1a16' },
    hp: 3400, // 11레벨 6800
    moveSpeed: 2.4,
    attack: {
      name: 'Clay Ball',
      description: '벽을 넘는 흙구슬을 던져요. 떨어진 뒤에도 굴러가다 적에게 닿으면 터져요.',
      kind: 'roll',
      damage: 1050, // 11레벨 2100
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 5,
      projectileSpeed: 9,
      projectileRadius: 0.25,
      ammo: 3,
      reload: 1.8,
      superChargePerHit: 0.19,
      windupSec: 0.15,
      aoeRadius: 1.2,
      roll: { speed: 3, distance: 2, bounceBonus: 1, maxTotal: 8, fuseSec: 1.5 },
    },
    super: {
      name: 'Clay Wall',
      description: '던진 곳에 흙벽을 세워 길을 막아요. 벽을 부수는 스킬에는 부서져요.',
      kind: 'wall',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      wall: { tiles: 3, durationSec: 10 },
    },
  },
  {
    id: 'bellows',
    model: { type: 'primitive' },
    name: 'BELLOWS',
    group: 'support',
    tagline: '어허, 덴다! 화덕 앞에선 물러서거라.',
    palette: { primary: '#6b4f8f', secondary: '#8a5a34', accent: '#ff9f43', skin: '#e3b590', dark: '#221a2c' },
    hp: 3600, // 11레벨 7200
    moveSpeed: 2.4,
    attack: {
      name: 'Spark Breeze',
      description: '불티 여섯 개를 나란히 날려 보내요. 맞은 적은 느려져요.',
      kind: 'spread',
      damage: 280, // 11레벨 560
      count: 6,
      spreadDeg: 0,
      burstInterval: 0,
      range: 8,
      projectileSpeed: 10,
      projectileRadius: 0.2,
      ammo: 3,
      reload: 1.3,
      superChargePerHit: 0.05,
      windupSec: 0.15,
      parallelWidth: 3,
      slow: { amount: 0.15, sec: 1 },
    },
    super: {
      name: 'Furnace Gale',
      description: '벽을 지나는 뜨거운 열풍을 일으켜 적을 멀리 밀어내요.',
      kind: 'gale',
      damage: 600, // 11레벨 1200
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 12,
      range: 8,
      breaksWalls: false,
      knockback: 4,
      gale: { width: 4 },
    },
  },
  {
    id: 'beacon',
    model: { type: 'primitive' },
    name: 'BEACON',
    group: 'dealer',
    tagline: '길을 잃었나요? 이 빛이 끝을 보여 줄 거예요.',
    palette: { primary: '#f2efe6', secondary: '#23406b', accent: '#ffe066', skin: '#d8a986', dark: '#141c2b' },
    hp: 2500, // 11레벨 5000
    moveSpeed: 2.4,
    attack: {
      name: 'Triple Beam',
      description: '빛 세 줄기가 벌어졌다가 조준한 곳에서 모여요. 모인 곳에서 맞히면 가장 아파요.',
      kind: 'converge',
      damage: 625, // 11레벨 1250(3.0.3: 1400 → 1250)
      count: 3,
      spreadDeg: 0,
      burstInterval: 0,
      range: 8.5,
      projectileSpeed: 9, // 3.0.3: 11 → 9
      projectileRadius: 0.13, // 3.0.2: 빛줄기 크기 축소(0.2 → 0.13)
      ammo: 3,
      reload: 1.9,
      superChargePerHit: 0.1,
      windupSec: 0.1,
      converge: { amp: 1.2 },
    },
    super: {
      name: 'Lantern Bird',
      description: '등불 새를 직접 날려요. 적이나 벽에 닿으면 터져요. 조종하는 동안은 움직일 수 없어요.',
      kind: 'bird',
      damage: 2500, // 11레벨 5000
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 5,
      range: 9,
      breaksWalls: true,
      knockback: 0,
      aoeRadius: 0.35, // 3.0.2: 새 크기(bird.radius)만큼만 맞는다
      bird: { controlSec: 6, turnDeg: 420, radius: 0.35 },
    },
  },
  {
    id: 'cog',
    model: { type: 'primitive' },
    name: 'COG',
    group: 'dealer',
    tagline: '태엽을 감을수록, 나는 더 빨라진다!',
    palette: { primary: '#3f7fd1', secondary: '#c9a24b', accent: '#ff5d5d', skin: '#e9c7a0', dark: '#17213a' },
    hp: 3700, // 11레벨 7400
    moveSpeed: 1.6, // 3.0.2: 0단계는 많이 느리다(2.2 → 1.6)
    attack: {
      name: 'Cog Shot',
      description: '톱니 하나를 쏴요. 적을 맞히면 양옆으로 작은 톱니가 갈라져 나가요.',
      kind: 'spread',
      damage: 1100, // 11레벨 2200
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 6.5,
      projectileSpeed: 11,
      projectileRadius: 0.25,
      ammo: 3,
      reload: 1.9,
      superChargePerHit: 0.18,
      windupSec: 0.1,
      gears: { count: 2, countMax: 6, damage: 550, range: 3, speed: 10, radius: 0.18 }, // 11레벨 1100
    },
    super: {
      name: 'Wind Up',
      description: '뛰어올라 내려찍으며 한 단계 강해져요. 빨라지고, 멀리 쏘고, 더 많이 갈라져요. 쓰러지면 처음으로 돌아가요.',
      kind: 'leap',
      damage: 1000, // 11레벨 2000
      count: 1,
      spreadDeg: 360,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 2.5,
      breaksWalls: false,
      knockback: 1.5,
      aoeRadius: 2,
      slam: true,
      leapTime: 0.5,
      // 1단계부터 이동 속도 1.6 × 1.65 = 2.64(전과 같음)
      upgrade: { max: 3, speedMult: 1.65, range: 8.5 },
    },
  },
  {
    id: 'bobbin',
    model: { type: 'primitive' },
    name: 'BOBBIN',
    group: 'dealer',
    tagline: '길이가 안 맞네? 딱 맞게 잘라 줄게.',
    palette: { primary: '#2f8f83', secondary: '#f2e8d5', accent: '#e8577e', skin: '#e3b08c', dark: '#2a2035' },
    hp: 3400, // 11레벨 6800
    moveSpeed: 2.4,
    attack: {
      name: 'Shear Cut',
      description: '재단 가위를 던져 적의 현재 체력 40%만큼 잘라 내요. 체력이 많은 적일수록 아파요.',
      kind: 'spread',
      curHpRatio: 0.4, // 3.1.1: 35% → 40%
      damage: 600, // 최소 피해(11레벨 1200)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 7,
      projectileSpeed: 11,
      projectileRadius: 0.25,
      ammo: 3,
      reload: 1.7,
      superChargePerHit: 0.2,
      windupSec: 0.1,
    },
    super: {
      name: 'Back Stitch',
      description: '바늘처럼 돌진했다가 출발한 자리로 돌아와요. 갈 때와 올 때 각각 최대 체력 20%만큼 피해를 줘요.',
      kind: 'dash',
      maxHpRatio: 0.2,
      roundTrip: true,
      damage: 600, // 소환물에게 주는 고정 피해(11레벨 1200)
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 12,
      range: 6,
      breaksWalls: false,
      knockback: 0,
    },
  },
  {
    id: 'kinger',
    model: { type: 'primitive' },
    name: 'KINGER',
    group: 'assassin',
    tagline: '왕관은 물려받는 게 아니야. 빼앗는 거지.',
    palette: { primary: '#6d57b5', secondary: '#e8b93c', accent: '#8d5bff', skin: '#d9a988', dark: '#17151f' },
    hp: 3600, // 11레벨 7200
    moveSpeed: 2.55,
    attack: {
      name: 'Soul Thrust',
      description: '검을 앞으로 곧게 찔러요. 찔린 적에게는 갈라진 표식이 남아요.',
      kind: 'thrust',
      thrustWidth: 0.9,
      damage: 750, // 11레벨 1500
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 2.8,
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.3,
      superChargePerHit: 0.1667,
      windupSec: 0.1,
    },
    super: {
      name: 'Throne Fall',
      description: '검과 함께 몸을 내리꽂아 떨어진 자리의 적을 쳐요. 체력을 많이 잃은 적일수록 아파요.',
      kind: 'leap',
      slam: true,
      plunge: true,
      lostHpRatio: 0.25,
      damage: 800, // 11레벨 1600
      count: 1,
      spreadDeg: 360,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 3.5, // 3.2.1: 5 → 3.5
      aoeRadius: 1.6,
      windupSec: 0.3, // 3.2.1: 뛰기 전에 떨어질 자리를 보여 준다
      leapTime: 0.45, // 3.2.1: 0.4 → 0.45
      breaksWalls: false,
      knockback: 0,
    },
    soulKit: {
      skillName: 'Soul Cast',
      skillDescription: '누르고 있으면 모으고, 떼면 영혼을 쏴요. 오래 모을수록 멀리 가고 더 아프고 오래 기절시켜요. 쏘면서 앞으로 살짝 나아가요.',
      passiveName: 'Usurper',
      passiveDescription: '표식이 있는 적을 공격하면 추가 피해와 감속을 주고 체력을 회복해요. 내가 공격한 적이 쓰러지면 영혼이 남고, 그 영혼을 밟으면 그 파이터로 변신해요.',
      skillCooldown: 9,
      chargeSec: 1.5,
      holdSec: 1,
      chargeSpeedMult: 0.9,
      range: [3, 8],
      damage: [300, 700], // 11레벨 600 → 1400
      stunSec: [0.4, 1.25],
      speed: 7,
      radius: 0.35,
      lunge: { range: 1.2, speed: 6 }, // 3.2.1: 쏘면서 앞으로 살짝 돌진
      mark: { sec: 4, bonus: 200, slow: 0.2, slowSec: 1, heal: 0.5 }, // 추가 피해 11레벨 400
      soul: { creditSec: 3, soulSec: 5, radius: 0.6, castSec: 1.2, morphSec: 8, healRatio: 0.15 },
    },
  },
  {
    id: 'masque',
    model: { type: 'primitive' },
    name: 'MASQUE',
    group: 'dealer',
    tagline: '기, 승, 전… 그리고 결. 네 번째가 진짜야.',
    palette: { primary: '#a3243b', secondary: '#f4efe6', accent: '#e8b93c', skin: '#f4efe6', dark: '#241a2b' },
    hp: 2600, // 11레벨 5200
    moveSpeed: 2.35,
    attack: {
      name: 'Four Acts',
      description: '네 발을 한 발씩 쏴요. 네 번째 탄은 체력을 많이 잃은 적일수록 아프고, 쏘고 나면 잠깐 빨라져요. 다 쏘면 한꺼번에 재장전해요.',
      kind: 'spread',
      damage: 1100, // 11레벨 2200
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 8,
      projectileSpeed: 14,
      projectileRadius: 0.2,
      ammo: 4,
      reload: 2.5,
      superChargePerHit: 0.1667,
      minShotInterval: 0.5,
      mag: { reloadSec: 2.5, idleSec: 3 },
      fourth: { lostHpRatio: 0.2, speedMult: 1.25, sec: 2 },
    },
    super: {
      name: 'Final Act',
      description: '멈춰 서서 조준한 쪽으로 아주 멀리 네 발을 쏴요. 벽을 꿰뚫어요. 맞은 적은 느려지고, 네 번째 탄은 잃은 체력만큼 더 아파요.',
      kind: 'finale',
      finale: { coneDeg: 60, sec: 8, delaySec: 0.5, intervalSec: 0.7, lostHpRatio: 0.2 },
      damage: 1100, // 11레벨 2200(평타와 같다)
      count: 4,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 18,
      projectileRadius: 0.28,
      range: 14,
      breaksWalls: false,
      knockback: 0,
      slow: { amount: 0.4, sec: 0.5 },
      throughWalls: true, // 3.4.0
    },
    sniperKit: {
      skillName: 'Spotlight',
      skillDescription: '잠깐 겨눈 뒤 적도 벽도 꿰뚫는 일자 총을 쏴요. 방금 우리 팀에게 맞은 적이면 그 자리에 묶여요.',
      skillCooldown: 8,
      range: 9,
      width: 0.6,
      windupSec: 0.4,
      damage: 400, // 11레벨 800
      recentSec: 3,
      rootSec: 1.2,
    },
  },
  {
    id: 'sizzle',
    model: { type: 'primitive' },
    name: 'SIZZLE',
    group: 'dealer',
    tagline: '불맛은 거리가 생명이야. 물러서!',
    palette: { primary: '#f7f3ea', secondary: '#d8402f', accent: '#ffb02e', skin: '#f0b98f', dark: '#2b2430' },
    hp: 3000, // 11레벨 6000
    moveSpeed: 2.4,
    attack: {
      name: 'Wok Fire',
      description: '누르고 있는 동안 불길을 부채꼴로 계속 뿜어요. 범위 안의 적을 모두 태우고, 뿜으면서 움직일 수 있어요. 멈추면 연료가 다시 차요.',
      kind: 'flame',
      damage: 130, // 11레벨 0.1초마다 260
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 6,
      projectileSpeed: 0,
      ammo: 3, // 연료 3초 분량
      reload: 1.5, // 빈 통이 4.5초에 가득
      superChargePerHit: 0.04, // 11레벨 피해 6500
      flame: { arcDeg: 30, speed: 9, hitSec: 0.1, refillDelaySec: 0.5, restartAmmo: 0.3, tapSec: 0.5 },
    },
    super: {
      name: 'Oil Bottle',
      description: '벽 너머로 기름병을 던져 웅덩이를 만들어요. 안의 적은 느려지고, 내 불길이 닿으면 활활 타올라요.',
      kind: 'lob',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 11,
      range: 6,
      breaksWalls: false,
      knockback: 0,
      aoeRadius: 2.2,
      oil: { radius: 2.2, duration: 8, slow: 0.2, burnSec: 3, dps: 600 }, // 11레벨 초당 1200
    },
  },
  {
    id: 'doze',
    model: { type: 'primitive' },
    name: 'DOZE',
    group: 'support',
    tagline: '하나… 둘… 세 마리만 세면 끝이야. 잘 자.',
    palette: { primary: '#fbf7ff', secondary: '#7d8fe0', accent: '#ffd98a', skin: '#5a4a5e', dark: '#332c42' },
    hp: 3200, // 11레벨 6400
    moveSpeed: 2.4,
    attack: {
      name: 'Cotton Balls',
      description: '솜뭉치 세 개를 차례로 던져요. 맞을 때마다 졸음이 쌓이고, 여덟 칸이 차면 잠들어요.',
      kind: 'burst',
      damage: 350, // 11레벨 700
      count: 3,
      spreadDeg: 0,
      burstInterval: 0.13,
      range: 7,
      projectileSpeed: 11,
      projectileRadius: 0.25,
      ammo: 3,
      reload: 1.7,
      superChargePerHit: 0.1112, // 솜뭉치 9발
      drowsy: { max: 8, sleepSec: 1.2, fadeSec: 3, immuneSec: 3 },
    },
    super: {
      name: 'Cloud Blanket',
      description: '폭신한 구름을 깔아요. 안의 적은 계속 졸리고, 바닥이 미끄러워 방향을 바로 못 바꿔요.',
      kind: 'zone',
      damage: 0,
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 6,
      breaksWalls: false,
      knockback: 0,
      zone: { radius: 2.5, duration: 6, slow: 0, dps: 0 },
      cloud: { everySec: 0.6, turn: 2.2 },
    },
  },
  {
    id: 'hive',
    model: { type: 'primitive' },
    name: 'HIVE',
    group: 'support',
    tagline: '따끔하면 약이고, 달콤하면 밥이란다.',
    palette: { primary: '#f6d35b', secondary: '#7a9a5a', accent: '#e08a1e', skin: '#f1cda8', dark: '#4a3322' },
    hp: 2500, // 11레벨 5000
    moveSpeed: 2.35,
    attack: {
      name: 'Bee Sting',
      description: '벌 한 마리를 곧게 날려요. 적은 한동안 따끔거리고, 다친 아군은 같은 만큼 천천히 회복해요.',
      kind: 'spread',
      damage: 350, // 11레벨 700씩 3번
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 8.5,
      projectileSpeed: 12,
      projectileRadius: 0.22,
      ammo: 3,
      reload: 1.8,
      superChargePerHit: 0.0667, // 적을 맞힌 벌침 5번(한 번에 3회)
      sting: { ticks: 3, sec: 2, heal: 600 },
    },
    super: {
      name: 'Honey Jar',
      description: '벽 너머로 꿀단지를 던져요. 적은 다치고, 나와 아군은 회복해요.',
      kind: 'lob',
      damage: 800, // 11레벨 1600
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 11,
      range: 5.5,
      breaksWalls: false,
      knockback: 0,
      aoeRadius: 2,
      honey: { heal: 2000 },
    },
  },
  {
    id: 'kettle',
    model: { type: 'primitive' },
    name: 'KETTLE',
    group: 'tank',
    tagline: '아직 미지근하군. 더 덤벼 보시게!',
    palette: { primary: '#c9d3dc', secondary: '#3f6fb0', accent: '#ff7b4a', skin: '#e9eef2', dark: '#27303c' },
    hp: 5400, // 11레벨 10800
    moveSpeed: 2.15,
    attack: {
      name: 'Boiling Wave',
      description: '앞쪽 바닥에 끓는 물을 확 끼얹어 범위 안의 적을 바로 맞혀요. 피해를 주고받으면 분노가 다섯 칸까지 쌓이고, 쌓일수록 빠르고 세져요.',
      kind: 'thrust',
      damage: 900, // 11레벨 1800, 끓으면 2700
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 2.8,
      projectileSpeed: 0,
      thrustWidth: 1.2,
      ammo: 3,
      reload: 1.6,
      superChargePerHit: 0.1667,
      heat: { full: 2000, stages: 5, speedMult: 2.7 / 2.15, damageMult: 1.5, coolDelaySec: 3, coolPerSec: 15 },
    },
    super: {
      name: 'Teacup Guards',
      description: '찻잔 병정 다섯이 튀어나와 가까운 적을 쫓아가 부딪혀요. 부딪히기 전에 깨질 수도 있어요.',
      kind: 'cups',
      damage: 275, // 11레벨 550
      count: 5,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 0,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      cups: { count: 5, hp: 400, radius: 0.28, speed: 4.2, damage: 275, lifeSec: 5, charge: 0.05 },
    },
  },
  {
    id: 'rally',
    model: { type: 'primitive' },
    name: 'RALLY',
    group: 'support',
    tagline: '자, 한 점씩! 우리 팀 파이팅!',
    palette: { primary: '#2fa36b', secondary: '#f7f7f2', accent: '#ff5a4f', skin: '#d99a6c', dark: '#24332d' },
    hp: 2900, // 11레벨 5800
    moveSpeed: 2.4,
    attack: {
      name: 'Double Serve',
      description: '탁구공 두 개를 나란히 쳐요. 벽에 튕겨 남은 거리만큼 더 날아가요.',
      kind: 'spread',
      damage: 550, // 11레벨 1100
      count: 2,
      spreadDeg: 0,
      burstInterval: 0,
      range: 7.5,
      projectileSpeed: 7.8,
      projectileRadius: 0.18,
      parallelWidth: 0.9,
      bounces: 6,
      ammo: 3,
      reload: 1.6,
      superChargePerHit: 0.1, // 탁구공 10개
    },
    super: {
      name: 'Sports Drink',
      description: '보급 음료를 떨어뜨려 적을 밀쳐 내요. 음료를 먼저 밟은 아군은 쓰러질 때까지 더 세고 튼튼해져요.',
      kind: 'lob',
      damage: 900, // 11레벨 1800
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 11,
      range: 6,
      breaksWalls: false,
      knockback: 1.5,
      aoeRadius: 1.3,
      drink: { sec: 10, radius: 0.45, damageBonus: 0.15, hp: 600 }, // 11레벨 최대 체력 +1200
    },
  },
  {
    id: 'skid',
    model: { type: 'primitive' },
    name: 'SKID',
    group: 'fighter',
    tagline: '주문하신 접시 두 장, 지금 날아갑니다!',
    palette: { primary: '#ff6f61', secondary: '#fff4e0', accent: '#2ec4b6', skin: '#f2bf95', dark: '#3a2436' },
    hp: 3500, // 11레벨 7000
    moveSpeed: 2.5,
    attack: {
      name: 'Hot Plates',
      description: '접시 두 장을 연달아 곧게 던져요.',
      kind: 'burst',
      damage: 500, // 11레벨 1000
      count: 2,
      spreadDeg: 0,
      burstInterval: 0.14,
      range: 5.5,
      projectileSpeed: 12,
      projectileRadius: 0.22,
      ammo: 3,
      reload: 1.5,
      superChargePerHit: 0.5, // 접시 2장
    },
    super: {
      name: 'Hard Turn',
      description: '조준한 쪽으로 짧고 빠르게 미끄러져요. 지나온 길에 불꽃 자국이 남아 적이 밟으면 아파요. 아주 빨리 다시 차요.',
      kind: 'dash',
      damage: 450, // 11레벨 900
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 13,
      range: 3,
      breaksWalls: false,
      knockback: 0,
      trail: { radius: 0.45, duration: 2, dps: 300 }, // 11레벨 초당 600
      chargeCap: 0.25,
    },
  },
  {
    id: 'gavel',
    model: { type: 'primitive' },
    name: 'GAVEL',
    group: 'dealer',
    tagline: '정숙! 본 법정은 아직 은퇴하지 않았다.',
    palette: { primary: '#3b3358', secondary: '#f3ede0', accent: '#d9a441', skin: '#e8b892', dark: '#1f1a30' },
    hp: 2600, // 11레벨 5200
    moveSpeed: 2.35,
    attack: {
      name: 'Order!',
      description: '법봉을 두드려 긴 울림을 보내요. 맞은 적 가까이에 다른 적이 있으면 최대 두 번 옮겨 튀어요.',
      kind: 'spread',
      damage: 1000, // 11레벨 2000
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 8.5,
      projectileSpeed: 13,
      projectileRadius: 0.24,
      ammo: 3,
      reload: 2.1,
      superChargePerHit: 0.2, // 5번
      chain: { jumps: 2, reach: 3, damage: 600, charge: 0.12 }, // 11레벨 1200
    },
    super: {
      name: 'Guilty',
      description: '판결문을 멀리 날려요. 맞은 적은 쓰러질 때까지 우리 팀에게 더 큰 피해를 받아요. 한 번에 한 명에게만 걸려요.',
      kind: 'spread',
      damage: 500, // 11레벨 1000
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 14,
      projectileRadius: 0.35,
      range: 10,
      breaksWalls: false,
      knockback: 0,
      verdict: { bonus: 0.25 },
    },
  },
  {
    id: 'blot',
    model: { type: 'primitive' },
    name: 'BLOT',
    group: 'dealer',
    tagline: '앗, 또 쏟았다! …일부러 그런 건 아니야. 아마도.',
    palette: { primary: '#4a3fb5', secondary: '#cfe3f2', accent: '#ffd166', skin: '#f4c7a1', dark: '#17143a' },
    hp: 3000, // 11레벨 6000
    moveSpeed: 2.4,
    attack: {
      name: 'Sticky Blot',
      description: '벽 너머로 잉크 덩이를 던져요. 적이나 바닥에 붙었다가 잠시 뒤 터져요. 적에게 붙으면 터질 때까지 따라다녀요.',
      kind: 'lob',
      damage: 1100, // 11레벨 2200
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      range: 6,
      projectileSpeed: 11,
      aoeRadius: 1.3,
      fuse: 1,
      stick: { radius: 0.35 },
      ammo: 3,
      reload: 1.9,
      superChargePerHit: 0.2, // 5번
    },
    super: {
      name: 'Ink Bomb',
      description: '큰 잉크 덩이를 던져요. 터지면 작은 덩이 여섯 개로 갈라져 둘레에 떨어지고, 잠시 뒤 또 터져요.',
      kind: 'lob',
      damage: 900, // 11레벨 1800
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 11,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      aoeRadius: 1.8,
      fuse: 1,
      splits: { count: 6, dist: 2.3, damage: 450, aoeRadius: 1, flightSec: 0.35, fuseSec: 1, charge: 0.08 }, // 11레벨 900
    },
  },
  {
    id: 'bait',
    model: { type: 'primitive' },
    name: 'BAIT',
    group: 'assassin',
    tagline: '쉿. 입질이 온다.',
    palette: { primary: '#3f7d58', secondary: '#f0d58a', accent: '#ff7b3a', skin: '#d8a273', dark: '#22322b' },
    hp: 3900, // 11레벨 7800
    moveSpeed: 2.55,
    superChargeNear: { range: 4, sec: 9 },
    attack: {
      name: 'Rod Whip',
      description: '낚싯대로 앞쪽을 빠르게 세 번 후려쳐요. 때리면서 움직일 수 있어요.',
      kind: 'melee',
      damage: 400, // 11레벨 800
      count: 3,
      spreadDeg: 100,
      burstInterval: 0.13,
      range: 2.4,
      projectileSpeed: 0,
      ammo: 3,
      reload: 1.2,
      superChargePerHit: 0.03,
    },
    super: {
      name: 'Big Catch',
      description: '낚싯바늘을 던져요. 적이나 벽에 걸리면 그 앞까지 날아가고, 적이면 멀리서 걸수록 오래 기절시켜요. 적이 가까이 있으면 저절로 차요.',
      kind: 'reel',
      damage: 400, // 11레벨 800
      count: 1,
      spreadDeg: 0,
      burstInterval: 0,
      projectileSpeed: 17,
      projectileRadius: 0.28,
      range: 7,
      breaksWalls: false,
      knockback: 0,
      reel: { tugSec: 0.13, speed: 15, stunMin: 0.5, stunMax: 1 },
    },
  },
  {
    id: 'folio',
    model: { type: 'primitive' },
    name: 'FOLIO',
    group: 'dealer',
    tagline: '반납일이… 어디 보자, 삼 년이나 지났네요?',
    palette: { primary: '#8a4b3a', secondary: '#f7ecd2', accent: '#3fa7a0', skin: '#f0c3a0', dark: '#3a2420' },
    hp: 3400, // 11레벨 6800
    moveSpeed: 2.4,
    attack: {
      name: 'Bookmarks',
      description: '책갈피를 세 장씩 세 번 연달아 날려요. 멀어질수록 벌어져서 가까울수록 많이 맞아요.',
      kind: 'burst',
      damage: 200, // 11레벨 400 × 9
      count: 3,
      volleySize: 3,
      spreadDeg: 18,
      burstInterval: 0.15,
      range: 6.5,
      projectileSpeed: 11,
      ammo: 3,
      reload: 1.8,
      superChargePerHit: 0.05, // 20장
    },
    super: {
      name: 'Page Turner',
      description: '책장 다섯 장을 부채꼴로 날려요. 적을 꿰뚫고 나갔다가 돌아오면서 또 맞혀요. 멀리서 맞을수록 아파요.',
      kind: 'pages',
      damage: 250, // 11레벨 500(가까이)
      damageFar: 500, // 11레벨 1000(끝)
      count: 5,
      spreadDeg: 60,
      burstInterval: 0,
      projectileSpeed: 11,
      projectileRadius: 0.32,
      range: 8,
      breaksWalls: false,
      knockback: 0,
      pages: { returnSpeed: 12, lifeSec: 4 },
    },
  },
];

export function getFighter(id: FighterId): FighterDef {
  const f = FIGHTERS.find((x) => x.id === id);
  if (!f) throw new Error(`Unknown fighter: ${id}`);
  return f;
}

