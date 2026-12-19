/**
 * 파이터 숙련도(서버·클라이언트 공용). 파이터마다 경험치(xp)가 쌓이고 레벨은 끝없이 오른다.
 * 레벨 L → L+1에 드는 경험치는 100 + 50·L + 5·L² 로 갈수록 커진다.
 * 문양(MasteryTier)은 레벨 구간마다 더 화려해진다. 경험치는 경기가 끝날 때 얻는다(참가·승리·킬·피해량).
 */
export const MASTERY_BASE = 100;

/** 레벨 L에서 다음 레벨까지 필요한 경험치 */
export function masteryCost(level: number): number {
  const l = Math.max(0, Math.floor(level));
  return MASTERY_BASE + 50 * l + 5 * l * l;
}

/** 경기 한 판으로 얻는 경험치: 참가 30 + 승리 20(무승부 10) + 킬당 8 + 피해량 500마다 1(11레벨 피해 기준이 아닌 실제 입힌 피해) */
export function masteryGain(r: { outcome: 'win' | 'loss' | 'draw'; kills?: number; damage?: number }): number {
  const base = 30 + (r.outcome === 'win' ? 20 : r.outcome === 'draw' ? 10 : 0);
  return base + Math.max(0, Math.floor(r.kills ?? 0)) * 8 + Math.floor(Math.max(0, r.damage ?? 0) / 500);
}

export interface MasteryInfo {
  level: number;
  /** 지금 레벨에서 쌓은 경험치 */
  into: number;
  /** 다음 레벨까지 필요한 경험치 */
  need: number;
  /** 0~1 */
  ratio: number;
}

/** 누적 경험치 → 레벨·진행도 */
export function masteryInfo(xp: number): MasteryInfo {
  let left = Math.max(0, Math.floor(xp || 0));
  let level = 0;
  for (;;) {
    const need = masteryCost(level);
    if (left < need) return { level, into: left, need, ratio: left / need };
    left -= need;
    level++;
  }
}

export const masteryLevel = (xp: number): number => masteryInfo(xp).level;

/** 문양 등급. 0 = 문양 없음 */
export interface MasteryTier {
  tier: number;
  id: string;
  name: string;
  /** 이 등급이 시작되는 레벨 */
  from: number;
  /** 문양 주색 */
  color: string;
  /** 문양 보조색(테두리 그라데이션) */
  color2: string;
}

export const MASTERY_TIERS: readonly MasteryTier[] = [
  { tier: 0, id: 'none', name: '입문', from: 0, color: '#8b93a7', color2: '#5b6376' },
  { tier: 1, id: 'bronze', name: '견습', from: 3, color: '#cd8a4b', color2: '#8a4f22' },
  { tier: 2, id: 'silver', name: '숙련', from: 8, color: '#d5dbe6', color2: '#8e9ab0' },
  { tier: 3, id: 'gold', name: '정예', from: 15, color: '#ffd24a', color2: '#e0901c' },
  { tier: 4, id: 'jade', name: '달인', from: 25, color: '#5fe3b0', color2: '#14a37a' },
  { tier: 5, id: 'azure', name: '명인', from: 40, color: '#6fb6ff', color2: '#2b63e6' },
  { tier: 6, id: 'violet', name: '대가', from: 60, color: '#c58bff', color2: '#7a3be0' },
  { tier: 7, id: 'crimson', name: '전설', from: 85, color: '#ff6b6b', color2: '#d11f4a' },
  { tier: 8, id: 'prism', name: '신화', from: 120, color: '#ffffff', color2: '#ff7ad9' },
];

export function masteryTier(level: number): MasteryTier {
  let t = MASTERY_TIERS[0]!;
  for (const x of MASTERY_TIERS) if (level >= x.from) t = x;
  return t;
}
