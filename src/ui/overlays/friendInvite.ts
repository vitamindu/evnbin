import { el } from '../../core/dom';
import { accountErrorCode, accountErrorText } from '../account/accountApi';
import { listFriends, type Friend } from '../account/friendsApi';
import { avatarEl } from '../avatar';
import type { AppContext } from '../context';
import { button, iconEl, txt } from '../widgets';
import { toast } from './toast';

export interface FriendInviteOptions {
  title: string;
  /** 이미 같이 있어 목록에서 뺄 닉네임(열려 있는 동안 계속 묻는다) */
  exclude(): ReadonlySet<string>;
  /** 초대 보내기. 실패하면 던진다 */
  invite(nickname: string): Promise<void>;
  /** 오프라인 친구에게도 보낼 수 있는가 */
  allowOffline?: boolean;
  /** 보낸 뒤에도 창을 열어 둔다(여러 명 초대) */
  keepOpen?: boolean;
  onClose?(): void;
}

const REFRESH_MS = 4000;
/** 보낸 뒤 '보냄'으로 두는 시간 */
const SENT_MS = 8000;

/** 친구 목록에서 골라 초대하는 창(파티·방 공용). 돌려준 함수로 닫는다 */
export function openFriendInvite(ctx: AppContext, o: FriendInviteOptions): () => void {
  let friends: Friend[] | null = null;
  let closed = false;
  let shownKey = '';
  const sent = new Map<string, number>();
  const list = el('div', 'pi-list', [el('p', 'fr-empty', ['불러오는 중…'])]);
  const panel = el('div', 'pi-panel panel', [el('div', 'set-head', [txt(o.title, 'set-title'), button('btn-close', [iconEl('close')], () => close(), 'back')]), list]);
  const ov = el('div', 'overlay', [panel]);
  ov.addEventListener('click', (e) => {
    if (e.target === ov) close();
  });

  async function send(f: Friend) {
    sent.set(f.nickname, performance.now());
    if (!o.keepOpen) close();
    else render();
    try {
      await o.invite(f.nickname);
    } catch (e) {
      sent.delete(f.nickname);
      if (!closed) render();
      toast(accountErrorText(accountErrorCode(e)));
    }
  }

  function render() {
    if (!friends) return;
    const skip = o.exclude();
    const rows = friends
      .filter((f) => !skip.has(f.nickname))
      .sort((a, b) => Number(b.online) - Number(a.online) || Number(a.inRoom) - Number(b.inRoom))
      .map((f) => ({ f, waiting: performance.now() - (sent.get(f.nickname) ?? -Infinity) < SENT_MS }));
    // 그대로면 다시 그리지 않는다(누르는 중이던 버튼·스크롤이 사라지지 않게)
    const key = JSON.stringify(rows.map((r) => [r.f.nickname, r.f.online, r.f.inRoom, r.waiting]));
    if (key === shownKey) return;
    shownKey = key;
    list.replaceChildren(
      ...(rows.length
        ? rows.map(({ f, waiting }) => {
            const can = f.online || !!o.allowOffline;
            const b = button(`fr-add pi-invite${can && !waiting ? '' : ' is-off'}`, [txt(waiting ? '보냄' : '초대')], () => {
              if (waiting) return;
              if (!can) return toast('친구가 지금 접속해 있지 않아요');
              void send(f);
            }, 'select');
            const row = el('div', `fr-row is-${!f.online ? 'off' : f.inRoom ? 'room' : 'on'}`, [
              el('i', 'fr-dot'),
              avatarEl(f.nickname, f.avatar, 'fr-avatar'),
              el('span', 'fr-names', [txt(f.nickname, 'fr-name'), txt(!f.online ? '오프라인' : f.inRoom ? '온라인 · 방에 있음' : '온라인', 'fr-rank')]),
              b,
            ]);
            row.dataset.nickname = f.nickname;
            return row;
          })
        : [el('p', 'fr-empty', [friends.length ? '초대할 친구가 없어요' : '친구가 없어요. 친구 화면에서 먼저 친구를 추가해 주세요'])]),
    );
  }

  async function load() {
    try {
      friends = await listFriends();
      if (!closed) render();
    } catch (e) {
      if (!closed && !friends) list.replaceChildren(el('p', 'fr-empty', [accountErrorText(accountErrorCode(e))]));
    }
  }

  const loadTimer = window.setInterval(() => void load(), REFRESH_MS);
  const drawTimer = window.setInterval(render, 500);
  function close() {
    if (closed) return;
    closed = true;
    window.clearInterval(loadTimer);
    window.clearInterval(drawTimer);
    ov.remove();
    o.onClose?.();
  }
  ctx.overlayLayer.append(ov);
  void load();
  return close;
}
