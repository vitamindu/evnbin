import type { BattleLike } from '../../battle/types';
import { el } from '../../core/dom';
import { BUILTIN_EMOJIS, EMOJI_BUTTON_LOCK_MS, EMOJI_SHOW_SEC, builtinChar, builtinId } from '../../data/emojis';
import { LOADOUT_MAX, defaultLoadout, normalizeLoadout, toggleLoadout } from '../../data/emojiLoadout';
import { toast } from '../overlays/toast';
import type { EntityId } from '../../game/types';
import { emojiImage, listEmojis, type EmojiInfo } from '../account/emojiApi';
import { getAccount } from '../account/accountApi';
import { txt } from '../widgets';

/**
 * 전투 이모지. UI 담당.
 * - 말풍선 버튼(스킬 버튼 오른쪽 위, 작게). 누르면 선택창이 뜨고, 다시 누르면 닫힌다.
 * - 이모지를 고르면 `onPick(id)` → 내 캐릭터 머리 위에 EMOJI_SHOW_SEC(2.5초) 동안 작게 뜬다.
 * - 다른 사람 것도 같은 층에서 `show(entityId, id)`로 그린다. 같은 캐릭터가 또 쓰면 새것으로 바뀐다.
 * 성능: 요소는 캐릭터당 하나를 재사용하고 transform으로만 옮긴다. 이미지는 id별로 한 번만 받는다(emojiApi.emojiImage).
 */

/** 머리 위 기준점 높이(월드 유닛)에서 위로 띄우는 거리(px): 닉네임·체력 막대 위 */
const LIFT = 52;
/** 풍선 크기·기준점에서의 오프셋(battle.css .emoji-pop과 맞춘다) */
const BUBBLE_W = 72;
const BUBBLE_DX = 8;
const BUBBLE_UP = 64;

interface Shown {
  root: HTMLElement;
  until: number;
}

export class BattleEmoji {
  /** 머리 위 표시 층 */
  readonly layer = el('div', 'emoji-layer');
  /** 말풍선 버튼 + 선택창 */
  readonly ui: HTMLElement;
  private readonly btn: HTMLButtonElement;
  private readonly btnTime: HTMLElement;
  private readonly picker: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly title: HTMLElement;
  private readonly editBtn: HTMLButtonElement;
  private readonly shown = new Map<EntityId, Shown>();
  private session: BattleLike | null = null;
  private onPick: (id: string) => void = () => {};
  private open = false;
  private editing = false;
  /** 내 이모지 창 구성(최대 6, 최소 1) */
  private loadout: string[] = defaultLoadout();
  /** 지금 쓸 수 있는 이모지(기본 + 산/올린 것). 아직 못 불러왔으면 null */
  private owned: EmojiInfo[] | null = null;
  /** 이 시각(ms)까지 버튼 잠금 */
  private lockedUntil = 0;
  private lockShown = -1;

  constructor() {
    this.btn = el('button', 'emoji-btn') as HTMLButtonElement;
    this.btn.type = 'button';
    this.btn.setAttribute('aria-label', '이모지');
    this.btnTime = el('span', 'emoji-btn-time');
    this.btn.append(bubbleIcon(), this.btnTime);
    // 이동 조이스틱을 누른 채(두 번째 손가락)로도 눌리게 click이 아니라 포인터 이벤트로 받는다
    this.btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() < this.lockedUntil) return;
      this.setOpen(!this.open);
    });
    this.grid = el('div', 'emoji-grid');
    this.title = txt('이모지', 'emoji-title');
    this.editBtn = el('button', 'emoji-edit') as HTMLButtonElement;
    this.editBtn.type = 'button';
    this.editBtn.addEventListener('pointerup', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.setEditing(!this.editing);
    });
    this.picker = el('div', 'emoji-picker panel', [el('div', 'emoji-head', [this.title, this.editBtn]), this.grid]);
    this.picker.hidden = true;
    this.ui = el('div', 'emoji-ui', [this.picker, this.btn]);
    this.setEditing(false);
  }

  bind(session: BattleLike, onPick: (id: string) => void) {
    this.unbind();
    this.session = session;
    this.onPick = onPick;
    this.owned = null;
    this.lockedUntil = 0;
    this.loadout = normalizeLoadout(loadSaved());
    this.render();
  }

  unbind() {
    this.session = null;
    this.setOpen(false);
    for (const s of this.shown.values()) s.root.remove();
    this.shown.clear();
  }

  private setOpen(v: boolean) {
    this.open = v;
    this.picker.hidden = !v;
    this.btn.classList.toggle('is-open', v);
    if (!v) this.editing = false;
    this.setEditing(this.editing);
    if (v) void this.loadOwned();
  }

  private setEditing(v: boolean) {
    this.editing = v;
    this.editBtn.textContent = v ? '완료' : '편집';
    this.picker.classList.toggle('is-editing', v);
    this.render();
  }

  /** 로그인했으면 내가 쓸 수 있는 올린 이모지를 불러온다(편집에서 고를 수 있게). 못 불러와도 기본 이모지는 쓴다 */
  private async loadOwned() {
    if (!getAccount()) return;
    try {
      const all = await listEmojis();
      this.owned = all.filter((e) => e.owned);
      // 지워졌거나 더는 못 쓰는 것은 구성에서 뺀다
      const ok = new Set([...BUILTIN_EMOJIS.map((_, i) => builtinId(i)), ...this.owned.map((e) => e.id)]);
      const next = normalizeLoadout(this.loadout, ok);
      if (next.join() !== this.loadout.join()) {
        this.loadout = next;
        save(next);
      }
      if (this.open) this.render();
    } catch {
      /* 무시 */
    }
  }

  private render() {
    if (this.editing) {
      this.title.textContent = `이모지 구성 ${this.loadout.length}/${LOADOUT_MAX}`;
      const ids = [...BUILTIN_EMOJIS.map((_, i) => builtinId(i)), ...(this.owned ?? []).map((e) => e.id)];
      this.grid.replaceChildren(...ids.map((id) => this.cell(id, () => this.toggle(id), this.loadout.includes(id))));
    } else {
      this.title.textContent = '이모지';
      this.grid.replaceChildren(...this.loadout.map((id) => this.cell(id, () => this.pick(id), false)));
    }
  }

  private toggle(id: string) {
    const r = toggleLoadout(this.loadout, id);
    if (r.error === 'max') toast(`최대 ${LOADOUT_MAX}개까지 넣을 수 있어요`);
    else if (r.error === 'min') toast('이모지는 최소 1개가 필요해요');
    else {
      this.loadout = r.list;
      save(r.list);
    }
    this.render();
  }

  private cell(id: string, fn: () => void, picked: boolean): HTMLElement {
    const b = el('button', `emoji-cell${picked ? ' is-picked' : ''}`) as HTMLButtonElement;
    b.type = 'button';
    b.dataset.emoji = id;
    const ch = builtinChar(id);
    if (ch) b.textContent = ch;
    else void fillImage(b, id);
    b.addEventListener('pointerup', (e) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    });
    return b;
  }

  private pick(id: string) {
    if (performance.now() < this.lockedUntil) return;
    this.setOpen(false);
    // 한 번 쓰면 3초 동안 버튼이 잠긴다(서버도 비슷한 간격을 둔다)
    this.lockedUntil = performance.now() + EMOJI_BUTTON_LOCK_MS;
    this.onPick(id);
    if (this.session) this.show(this.session.playerId, id);
  }

  /** 그 캐릭터 머리 위에 이모지를 띄운다(이미 떠 있으면 바꾼다) */
  show(entityId: EntityId, id: string) {
    if (!this.session) return;
    let s = this.shown.get(entityId);
    if (!s) {
      s = { root: el('div', 'emoji-pop'), until: 0 };
      s.root.hidden = true;
      this.layer.append(s.root);
      this.shown.set(entityId, s);
    }
    const root = s.root;
    root.replaceChildren();
    const ch = builtinChar(id);
    if (ch) root.textContent = ch;
    else void fillImage(root, id);
    s.until = performance.now() + EMOJI_SHOW_SEC * 1000;
    root.hidden = false;
  }

  /** 잠금 표시: 남은 초를 버튼에 보여 주고 비활성 모양으로 */
  private updateLock(now: number) {
    const left = Math.max(0, Math.ceil((this.lockedUntil - now) / 1000));
    if (left === this.lockShown) return;
    this.lockShown = left;
    this.btn.classList.toggle('is-locked', left > 0);
    this.btn.setAttribute('aria-disabled', left > 0 ? 'true' : 'false');
    this.btnTime.textContent = left > 0 ? String(left) : '';
  }

  /** 매 프레임: 위치를 따라가고 시간이 지나면 지운다 */
  frame() {
    const s = this.session;
    if (!s) return;
    const now = performance.now();
    this.updateLock(now);
    for (const [id, sh] of this.shown) {
      const u = s.state.getUnit(id);
      const p = u && u.alive ? s.view.unitToDesign(id, 1.7) : null;
      if (now >= sh.until || !p) {
        sh.root.remove();
        this.shown.delete(id);
        continue;
      }
      sh.root.hidden = !p.onScreen;
      // 풍선이 화면 밖으로 잘리지 않게: 위·아래는 안으로 밀고, 오른쪽 끝에서는 왼쪽으로 뒤집는다
      const w = this.layer.offsetWidth || 1280;
      const h = this.layer.offsetHeight || 800;
      const flip = p.x + BUBBLE_DX + BUBBLE_W + 6 > w;
      const x = flip ? Math.max(p.x, BUBBLE_DX + BUBBLE_W + 6) : Math.max(p.x, 6 - BUBBLE_DX);
      const y = Math.min(h - 28, Math.max(p.y - LIFT, BUBBLE_UP + 6));
      sh.root.classList.toggle('is-flip', flip);
      sh.root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  }
}

/** 구성은 기기에 계정별로 저장한다(서버 저장은 아니다) */
const storeKey = () => `fg.emojiset.v1:${getAccount()?.username.toLowerCase() ?? 'guest'}`;
function loadSaved(): unknown {
  try {
    return JSON.parse(localStorage.getItem(storeKey()) ?? 'null');
  } catch {
    return null;
  }
}
function save(list: string[]) {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(list));
  } catch {
    /* 저장 못 해도 이번 판에는 쓴다 */
  }
}

async function fillImage(box: HTMLElement, id: string) {
  try {
    const src = await emojiImage(id);
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.draggable = false;
    box.replaceChildren(img);
  } catch {
    /* 못 받으면 빈 칸 */
  }
}

/** 말풍선 모양 아이콘(작은 SVG) */
function bubbleIcon(): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'emoji-btn-ico');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z');
  path.setAttribute('fill', '#fff');
  path.setAttribute('stroke', '#1b1b2f');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  for (const cx of [8, 12, 16]) {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', '10.5');
    c.setAttribute('r', '1.3');
    c.setAttribute('fill', '#1b1b2f');
    svg.append(c);
  }
  return svg;
}
