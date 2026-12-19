/** 다른 사람 프로필(로그인 필요). 닉네임이 없으면 AccountError not_found */
import { authed } from './account';
import type { PublicProfile } from './accountApi';

export type { PublicProfile } from './accountApi';

export const getUserProfile = (nickname: string) => authed<PublicProfile>('GET', `/api/user?nickname=${encodeURIComponent(nickname)}`);
