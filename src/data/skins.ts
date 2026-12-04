import type { FighterDef, FighterId } from './fighters';

/**
 * 스킨: 같은 캐릭터의 다른 외형. 능력·수치는 바뀌지 않는다.
 * - 기본 외형은 스킨이 아니다(skinId 없음 = 기본).
 * - 관리자(admin) 계정은 모든 스킨을 가진다.
 * - SKIN_SHOP_OPEN이 true면 누구나 다이아(price, 프로필의 crystals)로 산다(서버도 이 값을 따른다). false면 관리자 전용.
 * - 다이아는 아직 얻는 방법이 없다(이후 추가).
 */
export const SKIN_SHOP_OPEN = true;

export interface SkinDef {
  id: string;
  fighterId: FighterId;
  name: string;
  /** 다이아 가격(profile.crystals) */
  price: number;
  model: FighterDef['model'];
  /** 등급: 서사(epic) < 전설(legendary). 전설 스킨은 스킬 이펙트까지 바뀐다 */
  rarity: SkinRarity;
  /** 전설 스킨의 이펙트 교체(흑백 이미지 → 팀 색으로 칠한다. 우리 팀 파랑 / 상대 빨강 규칙 유지) */
  effects?: SkinEffects;
  /**
   * false면 미출시: 상점·시즌 패스·상자에 나오지 않고 서버도 구매를 거절한다. 일반 계정은 입을 수 없고 관리자만 쓴다.
   * 없으면 출시된 스킨. 서버·클라이언트가 같은 값(isSkinReleased)을 본다.
   */
  released?: false;
}

/** 출시된 스킨인가(미출시는 관리자 전용) */
export const isSkinReleased = (s: Pick<SkinDef, 'released'>): boolean => s.released !== false;

export type SkinRarity = 'epic' | 'legendary';
export const RARITY_LABEL: Record<SkinRarity, string> = { epic: '서사', legendary: '전설' };
/** 등급별 기본 가격(다이아) */
export const RARITY_PRICE: Record<SkinRarity, number> = { epic: 100, legendary: 1000 };

/** 이펙트 이미지 경로(public/ 기준). 없는 항목은 기본 이펙트 */
export interface SkinEffects {
  attackShot?: string;
  superShot?: string;
  trail?: string;
  hit?: string;
  superCast?: string;
  /** 스킨 이펙트의 어두운 정도(0~1): 팀 색을 검은색 쪽으로 (1 - shade)만큼 섞는다. 없으면 기본 밝은 팀 색. 작을수록 검은 느낌, 색조는 팀 색(우리 파랑 / 상대 빨강) 그대로 */
  shade?: number;
  /** 코드로 그리는 이펙트 테마(이미지 파일 없음). 'thunder' = 번개창·전기장·번개 폭발·번개 불꽃(ORBIT), 'ember' = 불꽃탄·총구 불꽃·피격 불티(VOLLEY) */
  theme?: 'thunder' | 'ember';
  /** Chainer: 모든 사슬(Q·E2·R·조준)을 이 이미지로 그린다. 가로로 눕힌 사슬(왼쪽→오른쪽), 길이에 맞춰 이어 붙인다 */
  chain?: string;
  /** Chainer 패시브(원형 타격): 빠르게 도는 소용돌이 고리 이미지(정사각, 가운데 정렬) */
  whirl?: string;
  /** Chainer W: 맞은 대상에게 겹쳐 터지는 충격파(아래쪽 끝이 터지는 중심) */
  wave?: string;
  /** Chainer Q: 두 사슬이 만난 자리의 폭발(에너지 볼, 정사각) */
  blast?: string;
}

export const SKINS: readonly SkinDef[] = [
  {
    id: 'hinako_sakura',
    fighterId: 'hinako',
    name: 'SAKURA HINAKO',
    price: RARITY_PRICE.epic,
    rarity: 'epic',
    model: { type: 'glb', body: 'models/hinako.glb', weapon: 'models/hinako_gun.glb' },
  },
  {
    id: 'reaper_trueform',
    fighterId: 'reaper',
    name: 'TRUE FORM REAPER',
    price: RARITY_PRICE.legendary,
    rarity: 'legendary',
    model: {
      type: 'glb',
      body: 'models/reaper.glb',
      weapon: 'models/reaper_scythe.glb',
      weaponFit: { axis: 'y', length: 1.7, grip: -0.15, hand: [-0.42, 0.85, 0.12], rot: [0.15, 0, 0.12] },
    },
    effects: {
      trail: 'effects/reaper/trail.png',
      superShot: 'effects/reaper/super.png',
      hit: 'effects/reaper/hit.png',
    },
  },
  {
    id: 'chainer_crimson',
    fighterId: 'chainer',
    name: 'CRIMSON CHAINER',
    price: RARITY_PRICE.legendary,
    rarity: 'legendary',
    model: { type: 'glb', body: 'models/chainer_crimson.glb' },
    effects: {
      chain: 'effects/chainer_crimson/chain.png',
      whirl: 'effects/chainer_crimson/whirl.png',
      wave: 'effects/chainer_crimson/wave.png',
      blast: 'effects/chainer_crimson/blast.png',
      shade: 0.5,
    },
  },
  {
    id: 'orbit_zeus',
    fighterId: 'orbit',
    name: 'ZEUS ORBIT',
    price: RARITY_PRICE.legendary,
    rarity: 'legendary',
    model: { type: 'glb', body: 'models/orbit_zeus.glb' },
    effects: { theme: 'thunder' },
  },
  {
    // 미출시(관리자 전용). id는 계정에 저장되므로 바꾸지 않는다. 표시 이름만 HIGH NOON VOLLEY
    id: 'volley_ember',
    fighterId: 'volley',
    name: 'HIGH NOON VOLLEY',
    price: RARITY_PRICE.legendary,
    rarity: 'legendary',
    model: { type: 'glb', body: 'models/volley_ember.glb' },
    effects: { theme: 'ember' },
    released: false,
  },
];

export const getSkin = (id: string | null | undefined): SkinDef | undefined => (id ? SKINS.find((s) => s.id === id) : undefined);
export const skinsOf = (fighterId: FighterId): SkinDef[] => SKINS.filter((s) => s.fighterId === fighterId);
/** 상점·상자·시즌 패스·일반 계정이 볼 수 있는 스킨(미출시 제외) */
export const RELEASED_SKINS: readonly SkinDef[] = SKINS.filter(isSkinReleased);
