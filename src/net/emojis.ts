/**
 * 이모지 마켓 클라이언트. Network 담당. 올리기·사기·가격 바꾸기는 로그인이 필요하다.
 * 이미지는 로그인 없이 받을 수 있고, 한 번 받은 것은 기억해 둔다(경기 중 다시 받지 않게).
 */
import { applyProfileResponse, authed, call } from './account';
import type { EmojiInfo, EmojisResponse, ProfileResponse } from './accountApi';
import type { Profile } from '../state/profile';

export type { EmojiInfo } from './accountApi';

export const listEmojis = async (): Promise<EmojiInfo[]> => (await authed<EmojisResponse>('GET', '/api/emojis')).emojis;

export async function uploadEmoji(name: string, price: number, image: string): Promise<{ profile: Profile; emojis: EmojiInfo[] }> {
  const r = await authed<ProfileResponse & EmojisResponse>('POST', '/api/emojis', { name, price, image });
  return { profile: applyProfileResponse(r), emojis: r.emojis };
}

export async function buyEmoji(id: string): Promise<{ profile: Profile; emojis: EmojiInfo[] }> {
  const r = await authed<ProfileResponse & EmojisResponse>('POST', '/api/emojis/buy', { id });
  return { profile: applyProfileResponse(r), emojis: r.emojis };
}

export const setEmojiPrice = async (id: string, price: number): Promise<EmojiInfo[]> =>
  (await authed<EmojisResponse>('PUT', '/api/emojis/price', { id, price })).emojis;

export const deleteEmoji = async (id: string): Promise<EmojiInfo[]> =>
  (await authed<EmojisResponse>('DELETE', `/api/emojis/${encodeURIComponent(id)}`)).emojis;

/** 이미지(data URL). 로그인 불필요 */
export async function fetchEmojiImage(id: string): Promise<string> {
  const r = await call<{ image: string }>('GET', `/api/emojis/image?id=${encodeURIComponent(id)}`);
  return r.image;
}
