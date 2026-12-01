import { el } from '../../core/dom';
import type { Screen } from '../../core/screens';
import { sfx } from '../../audio/sfx';
import { BUILTIN_EMOJIS, EMOJI_PRICE_MAX, builtinChar, builtinId } from '../../data/emojis';
import { LOADOUT_MAX, LOADOUT_MIN, toggleLoadout } from '../../data/emojiLoadout';
import { loadLoadout, saveLoadout } from '../account/emojiLoadoutStore';
import { getProfile } from '../../state/profile';
import { accountErrorCode, accountErrorText, getAccount } from '../account/accountApi';
import { buyEmoji, deleteEmoji, emojiImage, listEmojis, setEmojiPrice, type EmojiInfo } from '../account/emojiApi';
import type { AppContext } from '../context';
import { openEmojiUpload } from '../overlays/emojiUpload';
import { toast } from '../overlays/toast';
import { button, currencyBar, header, iconEl, txt } from '../widgets';

/**
 * 이모지 마켓(상점 → 이모지). 서버 모두가 올린 이모지가 보이고, 다이아로 살 수 있다.
 * 산 다이아는 올린 사람에게 간다. 내가 올린 것은 가격을 바꾸거나 지울 수 있다.
 */
export function createEmojisScreen(ctx: AppContext): Screen {
  let busy = false;
  let items: EmojiInfo[] = [];
  let loadedOnce = false;
  const grid = el('div', 'emoji-market');
  // 전투 중 이모지 창에 넣을 구성(최대 6개, 최소 1개). 편집은 여기(로비)에서만 한다
  let loadout: string[] = [];
  const setTitle = txt('', 'emoji-set-title');
  const setGrid = el('div', 'emoji-set-grid');
  const setBox = el('div', 'emoji-set panel', [setTitle, el('p', 'emoji-set-note', ['눌러서 넣고 빼요. 전투 중 말풍선 버튼에 이 이모지들이 나와요.']), setGrid]);
  const empty = txt('', 'emoji-empty');
  const upload = button('emoji-upload-btn', [txt('+ 내 이모지 올리기')], () => {
    if (!getAccount()) return toast('로그인하면 이모지를 올릴 수 있어요');
    openEmojiUpload(ctx, () => void refresh());
  });
  const root = el('div', 'emoji-screen', [header('이모지', () => ctx.go.shop(), currencyBar(() => ctx.go.shop())), el('div', 'emoji-body', [setBox, upload, empty, grid])]);

  const cardFor = (e: EmojiInfo): HTMLElement => {
    const img = el('img') as HTMLImageElement;
    img.alt = '';
    img.draggable = false;
    void emojiImage(e.id).then((src) => (img.src = src)).catch(() => {});
    const status = e.mine ? '내가 올림' : e.owned ? '보유 중' : null;
    const buyLabel = e.price === 0 ? '무료로 받기' : getProfile().admin ? '무료' : String(e.price);
    const actions: HTMLElement[] = [];
    if (!e.owned) actions.push(button('shop-buy emoji-buy', e.price === 0 ? [txt(buyLabel)] : [iconEl('crystal'), txt(buyLabel)], () => void buy(e), false));
    if (e.mine) {
      actions.push(button('emoji-mini', [txt('가격')], () => void changePrice(e)));
      actions.push(button('emoji-mini is-del', [txt('삭제')], () => void remove(e)));
    }
    const c = el('div', `emoji-card${e.owned ? ' is-owned' : ''}`, [
      el('span', 'emoji-art', [img]),
      txt(e.name, 'emoji-name'),
      txt(e.ownerName, 'emoji-owner'),
      status ? txt(status, 'emoji-state') : el('span', 'emoji-price', e.price === 0 ? [txt('무료')] : [iconEl('crystal'), txt(String(e.price))]),
      el('div', 'emoji-actions', actions),
    ]);
    c.dataset.emoji = e.id;
    return c;
  };

  const setCell = (id: string, picked: boolean): HTMLElement => {
    const b = el('button', `emoji-cell${picked ? ' is-picked' : ''}`) as HTMLButtonElement;
    b.type = 'button';
    b.dataset.emoji = id;
    const ch = builtinChar(id);
    if (ch) b.textContent = ch;
    else {
      const img = el('img') as HTMLImageElement;
      img.alt = '';
      img.draggable = false;
      void emojiImage(id).then((src) => (img.src = src)).catch(() => {});
      b.append(img);
    }
    b.addEventListener('click', () => {
      const r = toggleLoadout(loadout, id);
      if (r.error === 'max') toast(`최대 ${LOADOUT_MAX}개까지 넣을 수 있어요`);
      else if (r.error === 'min') toast(`이모지는 최소 ${LOADOUT_MIN}개가 필요해요`);
      else {
        loadout = r.list;
        saveLoadout(r.list);
        sfx('tap');
      }
      renderSet();
    });
    return b;
  };

  /** 구성 편집 칸: 기본 이모지 + 내가 쓸 수 있는 올린 이모지 */
  const renderSet = () => {
    setTitle.textContent = `내 이모지 창 ${loadout.length}/${LOADOUT_MAX}`;
    const ids = [...BUILTIN_EMOJIS.map((_, i) => builtinId(i)), ...items.filter((e) => e.owned).map((e) => e.id)];
    setGrid.replaceChildren(...ids.map((id) => setCell(id, loadout.includes(id))));
  };

  const render = () => {
    renderSet();
    grid.replaceChildren(...items.map(cardFor));
    empty.textContent = !getAccount() ? '로그인하면 이모지를 사고팔 수 있어요' : loadedOnce && !items.length ? '아직 올라온 이모지가 없어요. 첫 이모지를 올려 보세요!' : '';
  };

  async function refresh() {
    loadout = loadLoadout();
    if (!getAccount()) {
      items = [];
      return render();
    }
    try {
      items = await listEmojis();
      loadedOnce = true;
      // 지워졌거나 못 쓰는 이모지는 구성에서 뺀다
      const ok = new Set([...BUILTIN_EMOJIS.map((_, i) => builtinId(i)), ...items.filter((e) => e.owned).map((e) => e.id)]);
      loadout = loadLoadout(ok);
      saveLoadout(loadout);
    } catch (e) {
      toast(accountErrorText(accountErrorCode(e)));
    }
    render();
  }

  async function buy(e: EmojiInfo) {
    if (busy) return;
    if (e.price > 0 && !getProfile().admin && getProfile().crystals < e.price) return toast('다이아가 부족해요');
    busy = true;
    try {
      items = await buyEmoji(e.id);
      sfx('select');
      toast(`'${e.name}' 이모지를 얻었어요! 전투 중 말풍선 버튼에서 써요`);
    } catch (err) {
      toast(accountErrorText(accountErrorCode(err)));
    } finally {
      busy = false;
      render();
    }
  }

  async function changePrice(e: EmojiInfo) {
    const v = window.prompt(`'${e.name}' 새 가격(다이아, 0~${EMOJI_PRICE_MAX})`, String(e.price));
    if (v === null) return;
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n < 0 || n > EMOJI_PRICE_MAX) return toast('가격이 올바르지 않아요');
    try {
      items = await setEmojiPrice(e.id, n);
      toast('가격을 바꿨어요');
    } catch (err) {
      toast(accountErrorText(accountErrorCode(err)));
    }
    render();
  }

  async function remove(e: EmojiInfo) {
    if (!window.confirm(`'${e.name}' 이모지를 지울까요? 산 사람도 더는 쓸 수 없어요.`)) return;
    try {
      items = await deleteEmoji(e.id);
      toast('지웠어요');
    } catch (err) {
      toast(accountErrorText(accountErrorCode(err)));
    }
    render();
  }

  return {
    el: root,
    bg: 'online',
    onShow() {
      ctx.stage.setView(null);
      void refresh();
    },
  };
}
