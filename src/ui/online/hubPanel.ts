import { el } from '../../core/dom';
import { getFighter } from '../../data/fighters';
import { getServerUrl } from '../../net/config';
import { equippedSkin, getProfile, updateProfile } from '../../state/profile';
import type { AppContext } from '../context';
import { getAccount } from '../account/accountApi';
import { openFighterPicker } from '../overlays/fighterPicker';
import { openSettings } from '../overlays/settings';
import { button, iconEl, roleChip, txt } from '../widgets';
import { onRoomInvites, roomInvites } from '../account/presence';
import { roomInviteRow } from '../roomInvites';
import { cleanName, portrait } from './widgets';

/**
 * 온라인 첫 화면(연결된 뒤, 방 밖): 내 이름·캐릭터, 방 만들기, 받은 방 초대.
 * 입력란은 진짜 <input>이라 태블릿 키보드가 뜬다. 키보드가 화면 아래쪽 절반을 덮어도 보이도록 입력란은 위쪽에 둔다.
 */
export interface HubActions {
  create(): Promise<void>;
}

export function createHubPanel(ctx: AppContext, actions: HubActions) {
  // ── 내 이름·캐릭터
  const nameInput = el('input', 'name-input');
  nameInput.type = 'text';
  nameInput.maxLength = 12;
  nameInput.spellcheck = false;
  nameInput.autocomplete = 'off';
  nameInput.setAttribute('autocapitalize', 'characters');
  nameInput.enterKeyHint = 'done';
  nameInput.setAttribute('aria-label', 'Your name');
  const commitName = () => {
    const acct = getAccount();
    if (acct) return acct.profile.name;
    const v = cleanName(nameInput.value) || '플레이어';
    nameInput.value = v;
    if (v !== getProfile().name) {
      updateProfile((p) => {
        p.name = v;
      });
    }
    return v;
  };
  nameInput.addEventListener('change', commitName);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') nameInput.blur();
  });

  const pfBox = el('span', 'hub-pf');
  const fighterName = txt('', 'hub-fname');
  const fighterRole = el('span', 'hub-frole');
  const fighterBtn = button('hub-fighter', [pfBox, el('span', 'hub-fcol', [txt('캐릭터', 'hub-label'), fighterName, fighterRole]), txt('바꾸기', 'hub-change')], () =>
    openFighterPicker(ctx, getProfile().selected, (id) => {
      updateProfile((p) => {
        p.selected = id;
      });
      refresh();
    }),
  );
  // 로그인 중이면 이름은 계정 이름(고칠 수 없음)이라 입력칸 대신 이름표만
  const nameBox = el('label', 'hub-namebox', [txt('내 이름', 'hub-label'), el('span', 'name-field', [nameInput, iconEl('pencil', 'ico name-pencil')])]);
  const acctName = txt('', 'hub-acct-name');
  const acctBox = el('div', 'hub-namebox hub-acct', [txt('플레이어', 'hub-label'), el('span', 'hub-acct-row', [acctName, txt('계정', 'slot-tag tag-you')])]);
  const playerCard = el('div', 'hub-player panel', [nameBox, acctBox, fighterBtn]);

  // ── 방 만들기
  const createLabel = txt('만들기');
  const createBtn = button('hc-btn hc-create-btn', [createLabel], () => void actions.create(), 'select');
  const createCard = el('div', 'hub-card hub-create panel', [
    el('span', 'hc-art', [el('span', 'hc-glow'), iconEl('crown', 'ico hc-ico')]),
    txt('방 만들기', 'hc-title'),
    el('p', 'hc-desc', ['방을 만들고 친구를 바로 초대해 보세요']),
    createBtn,
  ]);

  // ── 받은 초대: 친구가 방에서 초대하면 여기서 수락한다(코드 입력 없음)
  const inviteList = el('div', 'hub-invites');
  const joinCard = el('div', 'hub-card hub-join panel', [txt('받은 초대', 'hc-title'), el('p', 'hc-desc', ['친구가 초대하면 여기에 떠요']), inviteList]);
  const renderInvites = () => {
    const l = roomInvites();
    if (!getAccount()) {
      inviteList.replaceChildren(
        el('p', 'hub-inv-empty', ['로그인하면 친구를 초대하고 초대받을 수 있어요']),
        button('cp-btn is-go hub-login', [txt('로그인')], () => ctx.go.login(), 'select'),
      );
    } else if (l.length) inviteList.replaceChildren(...l.map((i) => roomInviteRow(ctx, i, 'hub-invite')));
    else inviteList.replaceChildren(iconEl('friends', 'ico hub-inv-ico'), el('p', 'hub-inv-empty', ['아직 받은 초대가 없어요']));
  };
  onRoomInvites(renderInvites);

  // ── 서버 주소(바꾸려면 설정)
  const serverText = el('span', 'hub-server-url');
  const serverRow = el('div', 'hub-server', [txt('서버', 'hub-label'), serverText, button('hub-server-btn', [iconEl('gear')], () => openSettings(ctx))]);

  const root = el('div', 'hub', [playerCard, el('div', 'hub-cards', [createCard, joinCard]), serverRow]);

  function refresh() {
    const p = getProfile();
    const acct = getAccount();
    nameBox.hidden = !!acct;
    acctBox.hidden = !acct;
    acctName.textContent = acct?.profile.name ?? '';
    if (document.activeElement !== nameInput) nameInput.value = p.name;
    const f = getFighter(p.selected);
    pfBox.replaceChildren(portrait(ctx, f.id, 'portrait hub-portrait', equippedSkin(p, f.id)));
    fighterName.textContent = f.name;
    fighterRole.replaceChildren(roleChip(f.id));
    serverText.textContent = getServerUrl();
    renderInvites();
  }

  return {
    el: root,
    refresh,
    commitName,
    /** 진행 중인 요청 표시(버튼 글자·눌림 막기) */
    setBusy(kind: 'create' | 'join' | null) {
      root.classList.toggle('is-busy', kind !== null);
      createLabel.textContent = kind === 'create' ? '만드는 중…' : '만들기';
    },
    blurInputs() {
      nameInput.blur();
    },
  };
}
