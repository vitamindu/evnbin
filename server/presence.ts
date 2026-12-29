/**
 * 접속 표시와 방 초대(둘 다 메모리에만 둔다).
 * - 접속: 로그인한 게임은 어느 화면에 있든 몇 초마다 신호(POST /api/presence)를 보낸다. PRESENCE_TTL_MS 안에 신호가 있으면 온라인.
 * - 방 초대: 방에 있는 사람이 접속 중인 친구에게 보낸다. 받은 사람이 수락하면 그 방으로 들어간다(코드 입력 없음).
 *   보낸 사람이 방을 나가거나 방이 없어지면 초대도 무효. ROOM_INVITE_TTL_MS 뒤 사라진다.
 */
export const PRESENCE_TTL_MS = 25_000;
export const ROOM_INVITE_TTL_MS = 120_000;
/** 같은 친구에게 다시 보내기까지 */
export const ROOM_INVITE_COOLDOWN_MS = 5_000;

export type RoomInviteErrorCode = 'self' | 'not_friends' | 'not_in_room' | 'friend_offline' | 'already_in_room' | 'room_full' | 'room_closed' | 'rate_limited_chat';

export class RoomInviteError extends Error {
  constructor(readonly code: RoomInviteErrorCode) {
    super(code);
  }
}

export class PresenceStore {
  private readonly seen = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  beat(key: string) {
    this.seen.set(key, this.now());
  }

  /** 게임을 닫음·로그아웃 */
  leave(key: string) {
    this.seen.delete(key);
  }

  isOnline(key: string): boolean {
    const t = this.seen.get(key);
    return t !== undefined && this.now() - t < PRESENCE_TTL_MS;
  }

  sweep() {
    for (const key of this.seen.keys()) if (!this.isOnline(key)) this.seen.delete(key);
  }
}

/** 초대 판단에 필요한 방 정보(app.ts가 방 목록에서 만든다) */
export interface InviteRoom {
  code: string;
  /** 로비 단계인가(경기 중에는 들어갈 수 없다) */
  open: boolean;
  full: boolean;
}

export interface RoomInviteEntry {
  from: string;
  code: string;
  at: number;
}

export class RoomInviteStore {
  private readonly invites = new Map<string, RoomInviteEntry[]>();
  private readonly lastSent = new Map<string, number>();

  constructor(
    /** 그 계정이 지금 연결돼 있는 방(없으면 null) */
    private readonly roomOf: (key: string) => InviteRoom | null,
    private readonly now: () => number = Date.now,
  ) {}

  private live(key: string): RoomInviteEntry[] {
    const t = this.now();
    const l = (this.invites.get(key) ?? []).filter((i) => t - i.at < ROOM_INVITE_TTL_MS && this.roomOf(i.from)?.code === i.code && this.roomOf(key)?.code !== i.code);
    if (l.length) this.invites.set(key, l);
    else this.invites.delete(key);
    return l;
  }

  /** 받은 초대 중 지금 들어갈 수 있는 것 */
  for(key: string): RoomInviteEntry[] {
    return this.live(key).filter((i) => this.roomOf(i.from)!.open && !this.roomOf(i.from)!.full);
  }

  send(from: string, to: string, areFriends: boolean, toOnline: boolean) {
    if (from === to) throw new RoomInviteError('self');
    if (!areFriends) throw new RoomInviteError('not_friends');
    const room = this.roomOf(from);
    if (!room) throw new RoomInviteError('not_in_room');
    if (!room.open) throw new RoomInviteError('room_closed');
    if (room.full) throw new RoomInviteError('room_full');
    if (this.roomOf(to)?.code === room.code) throw new RoomInviteError('already_in_room');
    if (!toOnline) throw new RoomInviteError('friend_offline');
    const pair = `${from}\n${to}`;
    const t = this.now();
    if (t - (this.lastSent.get(pair) ?? -Infinity) < ROOM_INVITE_COOLDOWN_MS) throw new RoomInviteError('rate_limited_chat');
    this.lastSent.set(pair, t);
    this.invites.set(to, [...this.live(to).filter((i) => i.from !== from), { from, code: room.code, at: t }]);
  }

  /** 수락: 들어갈 방 코드 */
  accept(key: string, from: string): string {
    const inv = this.live(key).find((i) => i.from === from);
    const room = inv ? this.roomOf(from) : null;
    if (!inv || !room || !room.open) throw new RoomInviteError('room_closed');
    if (room.full) throw new RoomInviteError('room_full');
    this.decline(key, from);
    return inv.code;
  }

  decline(key: string, from: string) {
    const l = (this.invites.get(key) ?? []).filter((i) => i.from !== from);
    if (l.length) this.invites.set(key, l);
    else this.invites.delete(key);
  }

  sweep() {
    for (const key of [...this.invites.keys()]) this.live(key);
    const t = this.now();
    for (const [k, at] of this.lastSent) if (t - at >= ROOM_INVITE_COOLDOWN_MS) this.lastSent.delete(k);
  }
}
