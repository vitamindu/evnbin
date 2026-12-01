import { BUILTIN_EMOJIS, builtinId } from './emojis';

/**
 * 이모지 창 구성(내가 고른 이모지). 최대 6개, 최소 1개. DOM 없음.
 * 저장은 UI가 기기(localStorage)에 계정별로 한다. 여기서는 규칙만.
 */
export const LOADOUT_MAX = 6;
export const LOADOUT_MIN = 1;

/** 처음 구성: 기본 이모지 앞 6개 */
export const defaultLoadout = (): string[] => BUILTIN_EMOJIS.slice(0, LOADOUT_MAX).map((_, i) => builtinId(i));

/**
 * 저장된 구성을 정리한다: 문자열만, 중복 제거, 최대 6개. 비면 기본 구성.
 * available를 주면 쓸 수 없는 것(산 적 없거나 지워진 것)은 뺀다(그래서 비면 기본 구성).
 */
export function normalizeLoadout(saved: unknown, available?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  if (Array.isArray(saved)) {
    for (const v of saved) {
      if (typeof v !== 'string' || out.includes(v) || (available && !available.has(v))) continue;
      out.push(v);
      if (out.length >= LOADOUT_MAX) break;
    }
  }
  return out.length >= LOADOUT_MIN ? out : defaultLoadout();
}

/** 넣고 빼기. 6개를 넘기거나 1개 밑으로 내려가면 바꾸지 않고 이유를 돌려준다 */
export function toggleLoadout(list: readonly string[], id: string): { list: string[]; error?: 'max' | 'min' } {
  if (list.includes(id)) {
    if (list.length <= LOADOUT_MIN) return { list: [...list], error: 'min' };
    return { list: list.filter((x) => x !== id) };
  }
  if (list.length >= LOADOUT_MAX) return { list: [...list], error: 'max' };
  return { list: [...list, id] };
}
