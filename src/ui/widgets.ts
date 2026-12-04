import { el, icon, onTap } from '../core/dom';
import { sfx } from '../audio/sfx';
import { GROUP_LABEL, getFighter, type FighterGroup, type FighterId } from '../data/fighters';
import { getProfile, onProfileChange } from '../state/profile';
import { ICONS, type IconName } from './icons';

/** 외곽선 글자 */
export function txt(text: string, className = ''): HTMLSpanElement {
  return el('span', `t-outline ${className}`.trim(), [text]);
}

/** 기본 버튼. sound=false면 효과음 없음 */
export function button(className: string, children: (Node | string)[], fn: () => void, sound: 'tap' | 'back' | 'select' | false = 'tap') {
  const b = el('button', `btn ${className}`, children);
  b.type = 'button';
  onTap(b, () => {
    if (sound) sfx(sound);
    fn();
  });
  return b;
}

export function iconEl(name: IconName, className = 'ico') {
  return icon(ICONS[name], className);
}

/** 분류(역할군) 아이콘: 탱커 방패, 딜러 조준, 인파이터 산탄, 서포터 플러스, 암살자 공격 */
const GROUP_ICON: Record<FighterGroup, IconName> = { tank: 'tank', dealer: 'marksman', fighter: 'scatter', support: 'plus', assassin: 'attack' };

/** 파이터 칩: 재정의한 분류 이름(탱커·딜러·인파이터·서포터·암살자)을 보여 준다(예전 '산탄형' 같은 세부 역할 이름은 쓰지 않는다) */
export function roleChip(id: FighterId) {
  const f = getFighter(id);
  const chip = el('span', 'role-chip', [iconEl(GROUP_ICON[f.group]), txt(GROUP_LABEL[f.group])]);
  chip.style.setProperty('--c', f.palette.primary);
  chip.dataset.group = f.group;
  return chip;
}

/** 코인·크리스탈 표시. 프로필이 바뀌면 자동 갱신 */
export function currencyBar(onTapAny: () => void) {
  const coins = txt('0');
  const crystals = txt('0');
  const render = () => {
    const p = getProfile();
    // 관리자 계정은 코인·다이아가 무한(레벨 업·스킨에 들지 않는다)
    coins.textContent = p.admin ? '∞' : p.coins.toLocaleString('en-US');
    crystals.textContent = p.admin ? '∞' : p.crystals.toLocaleString('en-US');
  };
  render();
  onProfileChange(render);
  return el('div', 'currencies', [
    button('currency', [iconEl('coin'), coins], onTapAny),
    button('currency', [iconEl('crystal'), crystals], onTapAny),
  ]);
}

/** 화면 상단의 뒤로 가기 + 제목 줄 */
export function header(title: string, onBack: () => void, right?: HTMLElement) {
  return el('div', 'hdr', [
    button('btn-back', [iconEl('back')], onBack, 'back'),
    txt(title, 'hdr-title'),
    el('div', 'hdr-spacer'),
    right ?? null,
  ]);
}

/** pointerup 직후 따라오는 click 하나를 화면 어디서든 무시한다(최대 500ms) */
function swallowNextClick() {
  const stop = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    window.removeEventListener('click', stop, true);
  };
  window.addEventListener('click', stop, true);
  window.setTimeout(() => window.removeEventListener('click', stop, true), 500);
}

/** 손가락 드래그(캐릭터 돌리기)와 짧은 탭을 구분한다. dx는 설계 좌표(px) 기준. */
export function attachDrag(
  target: HTMLElement,
  h: { onStart?(): void; onDrag(dx: number): void; onEnd?(): void; onTap?(): void },
) {
  let lastX = 0;
  let moved = 0;
  let active = -1;
  const scale = () => Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1;
  target.addEventListener('pointerdown', (e) => {
    if (active !== -1) return;
    active = e.pointerId;
    lastX = e.clientX;
    moved = 0;
    target.setPointerCapture(e.pointerId);
    h.onStart?.();
  });
  target.addEventListener('pointermove', (e) => {
    if (e.pointerId !== active) return;
    const dx = (e.clientX - lastX) / scale();
    lastX = e.clientX;
    moved += Math.abs(dx);
    h.onDrag(dx);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== active) return;
    active = -1;
    h.onEnd?.();
    if (moved < 8 && e.type === 'pointerup' && h.onTap) {
      // 탭으로 화면이 바뀌면, 같은 탭의 click이 새 화면의 버튼을 눌러 버린다(유령 클릭). 바로 뒤 click 하나를 삼킨다.
      swallowNextClick();
      h.onTap();
    }
  };
  target.addEventListener('pointerup', end);
  target.addEventListener('pointercancel', end);
}

/**
 * 세로 스크롤 목록을 손가락 드래그로 민다(touch-action: none + 포인터 직접 처리, 캐릭터 고르기 팝업과 같은 방식).
 * 6픽셀 넘게 끌면 스크롤로 보고, 끝난 직후의 클릭은 막아 카드가 눌리지 않게 한다.
 */
export function attachDragScroll(list: HTMLElement) {
  let pointer: { id: number; startY: number; startScroll: number; moved: boolean } | null = null;
  let suppressClickUntil = 0;
  list.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pointer = { id: e.pointerId, startY: e.clientY, startScroll: list.scrollTop, moved: false };
  });
  list.addEventListener('pointermove', (e) => {
    if (!pointer || e.pointerId !== pointer.id) return;
    // 화면이 설계 좌표에서 커지거나 작아진 비율만큼 움직임을 되돌린다(clientY는 화면 픽셀)
    const scale = list.getBoundingClientRect().height / list.offsetHeight || 1;
    const dy = (e.clientY - pointer.startY) / scale;
    if (!pointer.moved && Math.abs(dy) < 6) return;
    pointer.moved = true;
    if (!list.hasPointerCapture(e.pointerId)) list.setPointerCapture(e.pointerId);
    list.scrollTop = pointer.startScroll - dy;
    e.preventDefault();
  });
  const end = (e: PointerEvent) => {
    if (!pointer || e.pointerId !== pointer.id) return;
    if (pointer.moved) suppressClickUntil = performance.now() + 350;
    pointer = null;
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
  list.addEventListener(
    'click',
    (e) => {
      if (performance.now() > suppressClickUntil) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}
