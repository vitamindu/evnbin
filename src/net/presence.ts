/** 접속 신호와 방 초대 클라이언트(로그인 필요). 서버는 메모리에 둔다(server/presence.ts). */
import { apiBase, authed, getToken } from './account';
import type { PresenceResponse, RoomAcceptResponse, RoomInvite } from './accountApi';

export type { RoomInvite } from './accountApi';

const invites = (p: Promise<PresenceResponse>): Promise<RoomInvite[]> => p.then((r) => r.invites);

/** 접속 중이라고 알리고, 받은 방 초대를 가져온다 */
export const beat = () => invites(authed<PresenceResponse>('POST', '/api/presence', {}));
export const inviteToRoom = (nickname: string) => invites(authed<PresenceResponse>('POST', '/api/room/invite', { nickname }));
export const acceptRoomInvite = async (from: string) => (await authed<RoomAcceptResponse>('POST', '/api/room/accept', { from })).code;
export const declineRoomInvite = (from: string) => invites(authed<PresenceResponse>('POST', '/api/room/decline', { from }));

/** 게임을 닫는 중: 페이지가 사라져도 끝까지 보내지는 요청(실패해도 서버가 잠시 뒤 오프라인으로 본다) */
export function sendOffline() {
  const token = getToken();
  if (!token) return;
  void fetch(`${apiBase()}/api/presence`, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: '{"off":true}',
  }).catch(() => {});
}
