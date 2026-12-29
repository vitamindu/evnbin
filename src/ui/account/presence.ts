import * as real from '../../net/presence';
import type { RoomInvite } from '../../net/accountApi';
import { fakeNet, getAccount, isFakeAccounts, onAccountChange } from './accountApi';

export type { RoomInvite } from '../../net/accountApi';

/**
 * 접속 신호 + 방 초대 UI 입구(앱 수명 동안 한 번 startPresence).
 * 로그인해 있으면 어느 화면에 있든 BEAT_MS마다 서버에 신호를 보낸다 → 친구 목록에 온라인. 응답에 받은 방 초대가 담겨 온다.
 * ?fakeonline이면 가짜: 받은 초대는 localStorage(fg.fakeroominvites.v1, 닉네임 배열), 초대한 친구는 잠시 뒤 가짜 방에 들어온다.
 */
const BEAT_MS = 5000;
const FAKE_KEY = 'fg.fakeroominvites.v1';

type Api = Pick<typeof real, 'beat' | 'inviteToRoom' | 'acceptRoomInvite' | 'declineRoomInvite' | 'sendOffline'>;

function fakeApi(): Api {
  const read = (): string[] => {
    try {
      return JSON.parse(localStorage.getItem(FAKE_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  };
  const list = (): RoomInvite[] => read().map((from) => ({ from, at: 0 }));
  const drop = (from: string) => localStorage.setItem(FAKE_KEY, JSON.stringify(read().filter((f) => f !== from)));
  return {
    beat: async () => list(),
    async inviteToRoom(nickname) {
      await fakeNet();
      (window as unknown as { __fgFakeOnline?: { friendJoin(n: string): void } }).__fgFakeOnline?.friendJoin(nickname);
      return list();
    },
    async acceptRoomInvite(from) {
      await fakeNet();
      drop(from);
      return 'PQRS';
    },
    async declineRoomInvite(from) {
      await fakeNet();
      drop(from);
      return list();
    },
    sendOffline() {},
  };
}

const api: Api = isFakeAccounts() ? fakeApi() : real;

let current: RoomInvite[] = [];
const listeners = new Set<(l: readonly RoomInvite[]) => void>();
let started = false;
let beating = false;
/** 수락·거절이 끝난 뒤, 그 전에 떠난 신호의 옛 목록이 덮어쓰지 않게 */
let version = 0;

function set(l: RoomInvite[]) {
  const same = l.length === current.length && l.every((x, i) => x.from === current[i]!.from && x.at === current[i]!.at);
  current = l;
  if (!same) for (const cb of [...listeners]) cb(l);
}

async function beatNow() {
  if (!getAccount()) return set([]);
  if (beating) return;
  beating = true;
  const v = version;
  try {
    const l = await api.beat();
    if (v === version) set(getAccount() ? l : []);
  } catch {
    /* 다음 차례에 다시 */
  } finally {
    beating = false;
  }
}

export function startPresence() {
  if (started) return;
  started = true;
  onAccountChange(() => void beatNow());
  window.setInterval(() => void beatNow(), BEAT_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void beatNow();
  });
  window.addEventListener('pageshow', () => void beatNow());
  window.addEventListener('pagehide', () => api.sendOffline());
  void beatNow();
}

export const roomInvites = (): readonly RoomInvite[] => current;

export function onRoomInvites(cb: (l: readonly RoomInvite[]) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export async function inviteToRoom(nickname: string): Promise<void> {
  await api.inviteToRoom(nickname);
}

/** 수락: 들어갈 방 코드. 실패하면(방이 없어짐 등) 그 초대는 목록에서 뺀다 */
export async function acceptRoomInvite(from: string): Promise<string> {
  version++;
  try {
    return await api.acceptRoomInvite(from);
  } finally {
    version++;
    set(current.filter((i) => i.from !== from));
  }
}

export async function declineRoomInvite(from: string): Promise<void> {
  version++;
  set(current.filter((i) => i.from !== from));
  try {
    await api.declineRoomInvite(from);
  } finally {
    version++;
  }
}
