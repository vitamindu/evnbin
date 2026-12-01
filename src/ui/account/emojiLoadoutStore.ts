import { normalizeLoadout } from '../../data/emojiLoadout';
import { getAccount } from './accountApi';

/** 이모지 창 구성 저장(기기 localStorage, 계정별). 편집은 로비(이모지 마켓)에서만 한다 */
const storeKey = () => `fg.emojiset.v1:${getAccount()?.username.toLowerCase() ?? 'guest'}`;

export function loadLoadout(available?: ReadonlySet<string>): string[] {
  let raw: unknown = null;
  try {
    raw = JSON.parse(localStorage.getItem(storeKey()) ?? 'null');
  } catch {
    /* 없는 것으로 */
  }
  return normalizeLoadout(raw, available);
}

export function saveLoadout(list: string[]) {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(list));
  } catch {
    /* 저장 못 해도 이번 실행에는 쓴다 */
  }
}
