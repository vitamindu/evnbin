import * as real from '../../net/userProfile';
import type { PublicProfile } from '../../net/accountApi';
import type { FighterId } from '../../data/fighters';
import { fakeNet, getAccount, isFakeAccounts } from './accountApi';

export type { PublicProfile } from '../../net/accountApi';

/** 다른 사람 프로필 UI 입구. ?fakeonline이면 가짜 사람(화면 확인·E2E용) */
const FAKE_MAIN: Record<string, FighterId> = { 탄탄: 'boulder', 픽셀: 'volley', 모찌: 'hinako', 주노: 'fuse' };

async function fakeProfile(nickname: string): Promise<PublicProfile> {
  if (!getAccount()) throw Object.assign(new Error('unauthorized'), { code: 'unauthorized' });
  await fakeNet();
  const fighterId = FAKE_MAIN[nickname] ?? 'rivet';
  return {
    nickname,
    tag: 'FAKE0001',
    rankPoints: 650,
    guild: '벚꽃연합',
    fighterId,
    fighters: { [fighterId]: { trophies: 320, games: 54, mastery: 5200 } },
    totals: { games: 54, wins: 30, draws: 2, losses: 22, kills: 120, deaths: 80, damage: 210000, mvps: 9 },
  };
}

export const getUserProfile = (nickname: string): Promise<PublicProfile> => (isFakeAccounts() ? fakeProfile(nickname) : real.getUserProfile(nickname));
