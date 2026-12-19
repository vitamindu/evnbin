import { el } from '../core/dom';
import { masteryInfo, masteryTier } from '../data/mastery';

/**
 * 숙련도 표시(UI). 레벨 숫자 + 등급 문양. 등급이 오를수록 테두리·장식·반짝임이 화려해진다(css/main.css `.mastery-*`).
 * 문양 등급은 `data-tier`(0~8)로 스타일이 정해진다.
 */
export function masteryBadge(xp: number | undefined, opts: { big?: boolean } = {}): HTMLElement {
  const info = masteryInfo(xp ?? 0);
  const t = masteryTier(info.level);
  const stars = Math.min(5, t.tier);
  const b = el('span', `mastery-badge${opts.big ? ' is-big' : ''}`, [
    el('span', 'mb-wing mb-wing-l'),
    el('span', 'mb-core', [el('span', 'mb-lv', ['Lv']), el('span', 'mb-num', [String(info.level)])]),
    el('span', 'mb-wing mb-wing-r'),
    stars ? el('span', 'mb-stars', ['★'.repeat(stars)]) : null,
  ].filter(Boolean) as Node[]);
  b.dataset.tier = String(t.tier);
  b.style.setProperty('--m1', t.color);
  b.style.setProperty('--m2', t.color2);
  b.title = `숙련도 ${t.name} · Lv ${info.level}`;
  return b;
}

/** 숙련도 진행 막대(상세·프로필): 레벨 이름 + 다음 레벨까지 */
export function masteryBar(xp: number | undefined): HTMLElement {
  const info = masteryInfo(xp ?? 0);
  const t = masteryTier(info.level);
  const fill = el('i');
  fill.style.width = `${Math.round(info.ratio * 100)}%`;
  const bar = el('div', 'mastery-bar', [
    el('div', 'mastery-bar-top', [masteryBadge(xp, { big: true }), el('span', 'mastery-bar-name', [`숙련도 · ${t.name}`]), el('span', 'mastery-bar-xp', [`${info.into} / ${info.need}`])]),
    el('div', 'mastery-bar-track', [fill]),
  ]);
  bar.dataset.tier = String(t.tier);
  bar.style.setProperty('--m1', t.color);
  bar.style.setProperty('--m2', t.color2);
  return bar;
}

/** 카드·초상화 틀에 붙이는 등급 클래스/속성 */
export function applyMasteryFrame(target: HTMLElement, xp: number | undefined) {
  const t = masteryTier(masteryInfo(xp ?? 0).level);
  target.dataset.mtier = String(t.tier);
  target.style.setProperty('--m1', t.color);
  target.style.setProperty('--m2', t.color2);
}
