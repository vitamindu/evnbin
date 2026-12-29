import { el } from '../core/dom';
import { accountErrorCode, accountErrorText } from './account/accountApi';
import { acceptRoomInvite, declineRoomInvite, onRoomInvites, roomInvites, type RoomInvite } from './account/presence';
import { avatarEl } from './avatar';
import type { AppContext } from './context';
import { getOnlineClient } from './online/clientFactory';
import { toast } from './overlays/toast';
import { button, txt } from './widgets';

let busy = false;

async function accept(ctx: AppContext, from: string) {
  if (busy) return;
  busy = true;
  try {
    const code = await acceptRoomInvite(from);
    ctx.go.online({ join: code });
  } catch (e) {
    toast(accountErrorText(accountErrorCode(e)));
  } finally {
    busy = false;
  }
}

/** 받은 방 초대 한 줄: 사진·이름·수락·거절(화면 위 알림과 온라인 첫 화면이 같이 쓴다) */
export function roomInviteRow(ctx: AppContext, inv: RoomInvite, className: string) {
  const box = el('div', className, [
    avatarEl(inv.from, inv.avatar, 'fr-avatar'),
    el('span', 'pv-text', [txt(inv.from, 'pv-from'), txt('님의 방 초대', 'pv-sub')]),
    button('fr-add pv-accept', [txt('수락')], () => void accept(ctx, inv.from), 'select'),
    button('cp-btn is-back pv-decline', [txt('거절')], () => void declineRoomInvite(inv.from).catch(() => {}), 'back'),
  ]);
  box.dataset.from = inv.from;
  return box;
}

/** 어느 화면에서나 위에 뜨는 방 초대 알림. 온라인 경기 중에는 가리고, 온라인 첫 화면은 자기 목록이 있으니 띄우지 않는다 */
export function initRoomInviteBanner(ctx: AppContext) {
  const box = el('div', 'party-invites room-invites');
  ctx.overlayLayer.append(box);
  let key = '';
  const render = () => {
    const playing = getOnlineClient().room?.phase === 'playing' || !!document.querySelector('.online[data-view="hub"]');
    const l = playing ? [] : roomInvites().slice(0, 2);
    const k = l.map((i) => `${i.from}:${i.at}`).join('|');
    if (k === key) return;
    key = k;
    box.replaceChildren(...l.map((i) => roomInviteRow(ctx, i, 'party-invite room-invite panel')));
  };
  onRoomInvites(render);
  window.setInterval(render, 500);
}
