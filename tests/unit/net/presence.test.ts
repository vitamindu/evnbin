import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type RunningServer } from '../../../server/app';
import { PRESENCE_TTL_MS, PresenceStore, ROOM_INVITE_TTL_MS, RoomInviteStore, type InviteRoom } from '../../../server/presence';
import type { FriendsResponse, PresenceResponse } from '../../../src/net/accountApi';
import { PROTOCOL_VERSION, type RoomState, type ServerMsg } from '../../../src/net/protocol';

describe('접속 표시', () => {
  it('신호가 오면 온라인, 끊기면 잠시 뒤 오프라인, 닫으면 바로 오프라인', () => {
    let t = 0;
    const p = new PresenceStore(() => t);
    expect(p.isOnline('a')).toBe(false);
    p.beat('a');
    t += PRESENCE_TTL_MS - 1;
    expect(p.isOnline('a')).toBe(true);
    t += 1;
    expect(p.isOnline('a')).toBe(false);
    p.beat('a');
    p.leave('a');
    expect(p.isOnline('a')).toBe(false);
  });
});

describe('방 초대', () => {
  const setup = () => {
    let t = 0;
    const rooms = new Map<string, InviteRoom>([['host', { code: 'ABCD', open: true, full: false }]]);
    const s = new RoomInviteStore((k) => rooms.get(k) ?? null, () => t);
    return { s, rooms, advance: (ms: number) => (t += ms) };
  };

  it('접속 중인 친구에게만, 방에 있을 때만 보낸다', () => {
    const { s, rooms } = setup();
    const code = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        return (e as { code: string }).code;
      }
      return null;
    };
    expect(code(() => s.send('host', 'host', true, true))).toBe('self');
    expect(code(() => s.send('host', 'b', false, true))).toBe('not_friends');
    expect(code(() => s.send('host', 'b', true, false))).toBe('friend_offline');
    expect(code(() => s.send('b', 'host', true, true))).toBe('not_in_room');
    expect(code(() => s.send('host', 'b', true, true))).toBeNull();
    expect(code(() => s.send('host', 'b', true, true))).toBe('rate_limited_chat');
    rooms.set('c', rooms.get('host')!);
    expect(code(() => s.send('host', 'c', true, true))).toBe('already_in_room');
    rooms.set('host', { code: 'ABCD', open: true, full: true });
    expect(code(() => s.send('host', 'd', true, true))).toBe('room_full');
  });

  it('수락하면 방 코드를 받고 초대는 사라진다. 거절·시간 초과·방을 나감도 사라진다', () => {
    const { s, rooms, advance } = setup();
    s.send('host', 'b', true, true);
    expect(s.for('b')).toHaveLength(1);
    expect(s.accept('b', 'host')).toBe('ABCD');
    expect(s.for('b')).toHaveLength(0);
    expect(() => s.accept('b', 'host')).toThrow();
    advance(10_000);
    s.send('host', 'b', true, true);
    s.decline('b', 'host');
    expect(s.for('b')).toHaveLength(0);
    advance(10_000);
    s.send('host', 'b', true, true);
    advance(ROOM_INVITE_TTL_MS);
    expect(s.for('b')).toHaveLength(0);
    s.send('host', 'b', true, true);
    rooms.delete('host');
    expect(s.for('b')).toHaveLength(0);
  });
});

describe('진짜 서버', () => {
  let server: RunningServer | null = null;
  const sockets: WebSocket[] = [];
  let dir = '';
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.terminate();
    await server?.close();
    server = null;
    rmSync(dir, { recursive: true, force: true });
  });

  it('로비에만 있어도 친구에게 온라인으로 보이고, 방에서 초대 → 수락 → 같은 방', async () => {
    dir = mkdtempSync(join(tmpdir(), 'fg-pres-'));
    server = await startServer({ port: 0, dataDir: dir, log: () => {} });
    const base = `127.0.0.1:${server.port}`;
    const api = async <T>(method: string, path: string, token: string | null, body?: unknown) => {
      const r = await fetch(`http://${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as T };
    };
    const signup = async (u: string, n: string) => (await api<{ token: string }>('POST', '/api/signup', null, { username: u, password: 'password', nickname: n })).body.token;
    const a = await signup('user_a', 'Alpha');
    const b = await signup('user_b', 'Bravo');
    await api('POST', '/api/friends', a, { nickname: 'Bravo' });
    const bravo = async () => (await api<FriendsResponse>('GET', '/api/friends', a)).body.friends[0]!;
    expect((await bravo()).online).toBe(false);
    await api('POST', '/api/presence', b, {});
    expect(await bravo()).toMatchObject({ online: true, inRoom: false });
    expect((await api('POST', '/api/presence', null, {})).status).toBe(401);

    /** 소켓 하나: 방 상태가 올 때까지 기다린다 */
    const open = async (token: string) => {
      const ws = new WebSocket(`ws://${base}`);
      sockets.push(ws);
      await new Promise((r) => ws.once('open', r));
      ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'x', fighterId: 'rivet', token }));
      const room = () =>
        new Promise<RoomState>((r) => {
          const on = (d: WebSocket.RawData) => {
            const m = JSON.parse(String(d)) as ServerMsg;
            if (m.t !== 'room') return;
            ws.off('message', on);
            r(m.room);
          };
          ws.on('message', on);
        });
      return { ws, room };
    };
    const wa = await open(a);
    const created = wa.room();
    wa.ws.send(JSON.stringify({ t: 'create' }));
    await created;
    const sent = await api('POST', '/api/room/invite', a, { nickname: 'Bravo' });
    expect(sent.status).toBe(200);
    expect((await api<PresenceResponse>('POST', '/api/presence', b, {})).body.invites.map((i) => i.from)).toEqual(['Alpha']);
    const { code } = (await api<{ code: string }>('POST', '/api/room/accept', b, { from: 'Alpha' })).body;
    const wb = await open(b);
    const joined = wb.room();
    wb.ws.send(JSON.stringify({ t: 'join', code }));
    expect((await joined).players.map((p) => p.name).sort()).toEqual(['Alpha', 'Bravo']);
    wb.ws.terminate();
    await api('POST', '/api/presence', b, { off: true });
    await expect.poll(async () => (await bravo()).online).toBe(false);
  });
});
