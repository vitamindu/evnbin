import { el } from '../../core/dom';
import type { Element } from '../../data/fighters';
import { iconEl } from '../widgets';
import type { IconName } from '../icons';

/**
 * 전투 조작부의 보이는 부분(조이스틱·버튼). 입력 판정은 `input.ts`가 하고, 여기서는 그리기만 한다.
 * 모든 요소는 pointer-events: none 이며 위치·손잡이 이동은 transform으로만 바꾼다.
 */

/** 조이스틱 반경(설계 px). 이동·공격·궁극기 공통 */
export const STICK_R = 80;

export type StickState = 'idle' | 'held' | 'aiming' | 'cancel';

/** 화면 왼쪽 절반 어디든 누르면 그 자리에 나타나는 이동 조이스틱 */
export class MoveStickView {
  readonly el: HTMLElement;
  private readonly knob: HTMLElement;

  constructor() {
    this.knob = el('div', 'stick-knob', [el('div', 'knob-face')]);
    this.el = el('div', 'stick stick-move', [el('div', 'stick-base'), this.knob]);
  }

  /** 조이스틱 중심(설계 px) */
  place(x: number, y: number) {
    this.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  setKnob(dx: number, dy: number) {
    this.knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  }

  setActive(on: boolean) {
    this.el.classList.toggle('is-active', on);
  }
}

const RING_R = 54;
const RING_C = 2 * Math.PI * RING_R;

/** 오른쪽 아래 고정 조준 스틱(공격) 또는 궁극기 버튼 */
export class AimStickView {
  readonly el: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly ringFill: SVGCircleElement | null = null;
  private readonly tag: HTMLElement | null;
  /** KARIA 스킬 버튼: 가운데 원소 아이콘 자리와 쿨타임 링 */
  private readonly elSlot: HTMLElement | null = null;
  private elShown: Element | null = null;
  private cooldownK = -1;
  private state: StickState = 'idle';
  private charge = -1;
  private ready: boolean | null = null;
  /** VELIKA 강화 평타: 평타 버튼 둘레 남은 시간 링 + 남은 횟수 점 + Q 태그 */
  private empowerFill: SVGCircleElement | null = null;
  private empowerDots: HTMLElement[] = [];
  private qTag: HTMLElement | null = null;
  /** 진화 ORBIT 강력 로켓 충전 링 */
  private heavyFill: SVGCircleElement | null = null;
  private heavyGaps: SVGGElement | null = null;
  private heavyCells = 0;
  /** 진화 SKID: 모아 둔 궁극기 수를 보여 주는 점 둘 */
  private stockDots: HTMLElement[] = [];
  private stockBox: HTMLElement | null = null;
  private stockState = '';
  private heavyK = -1;
  private heavyReady: boolean | null = null;
  private heavyOn: boolean | null = null;
  private empowerK = -1;
  private empowerState = '';
  private skillIcon: HTMLElement | null = null;
  private skillIconName: IconName = 'chain';

  constructor(kind: 'attack' | 'super' | 'skill') {
    const faceKids: HTMLElement[] = [iconEl(kind === 'skill' ? 'chain' : kind, 'ico knob-ico'), el('i', 'knob-x')];
    if (kind === 'skill') {
      this.elSlot = el('span', 'knob-el');
      faceKids.push(this.elSlot);
    }
    if (kind === 'skill') this.skillIcon = faceKids[0]!;
    const face = el('div', 'knob-face', faceKids);
    this.knob = el('div', 'stick-knob', [face]);
    const parts: HTMLElement[] = [el('div', 'stick-base')];
    if (kind === 'super') {
      const ring = el('div', 'super-ring');
      ring.innerHTML =
        `<svg viewBox="0 0 128 128" aria-hidden="true">` +
        `<circle class="ring-track" cx="64" cy="64" r="${RING_R}"/>` +
        `<circle class="ring-fill" cx="64" cy="64" r="${RING_R}" stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${RING_C.toFixed(2)}"/>` +
        `</svg>`;
      this.ringFill = ring.querySelector('.ring-fill');
      this.stockDots = [el('i'), el('i')];
      this.stockBox = el('div', 'stock-dots', this.stockDots);
      this.stockBox.hidden = true;
      parts.push(el('div', 'super-glow'), ring, this.stockBox);
    }
    if (kind === 'skill') {
      const ring = el('div', 'skill-ring');
      ring.innerHTML =
        `<svg viewBox="0 0 128 128" aria-hidden="true">` +
        `<circle class="ring-track" cx="64" cy="64" r="${RING_R}"/>` +
        `<circle class="ring-fill" cx="64" cy="64" r="${RING_R}" stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="0"/>` +
        `</svg>`;
      this.ringFill = ring.querySelector('.ring-fill');
      parts.push(ring);
    }
    if (kind === 'attack') {
      const ring = el('div', 'empower-ring');
      ring.innerHTML =
        `<svg viewBox="0 0 128 128" aria-hidden="true">` +
        `<circle class="ring-track" cx="64" cy="64" r="${RING_R + 6}"/>` +
        `<circle class="ring-fill" cx="64" cy="64" r="${RING_R + 6}" stroke-dasharray="${(2 * Math.PI * (RING_R + 6)).toFixed(2)}" stroke-dashoffset="0"/>` +
        `</svg>`;
      this.empowerFill = ring.querySelector('.ring-fill');
      this.empowerDots = [el('i', 'empower-dot'), el('i', 'empower-dot')];
      this.qTag = el('span', 'stick-q');
      const hr = el('div', 'heavy-ring');
      hr.innerHTML =
        `<svg viewBox="0 0 128 128" aria-hidden="true">` +
        `<circle class="ring-track" cx="64" cy="64" r="${RING_R + 6}"/>` +
        `<circle class="ring-fill" cx="64" cy="64" r="${RING_R + 6}" stroke-dasharray="${(2 * Math.PI * (RING_R + 6)).toFixed(2)}" stroke-dashoffset="${(2 * Math.PI * (RING_R + 6)).toFixed(2)}"/>` +
        `<g class="ring-gaps"></g></svg>`;
      this.heavyFill = hr.querySelector('.ring-fill');
      this.heavyGaps = hr.querySelector('.ring-gaps');
      parts.push(ring, hr, el('div', 'empower-dots', this.empowerDots), this.qTag, el('span', 'stick-ready', ['READY']));
    }
    parts.push(this.knob);
    this.tag = kind === 'skill' || kind === 'super' ? el('span', 'stick-tag', [kind === 'skill' ? 'E' : '']) : null;
    if (this.tag) parts.push(this.tag);
    this.el = el('div', `stick stick-${kind}`, parts);
  }

  /**
   * VELIKA 강화 평타 표시. timeK = 남은 시간 비율(1 → 0), left = 남은 횟수(0이면 꺼짐), label = 'Q1'/'Q2'/''(비어 있으면 숨김).
   * cageQ2면 R 직후 Q2 점등(is-cage-q2)
   */
  setEmpower(timeK: number, left: number, label: string, cageQ2: boolean) {
    const on = left > 0 || cageQ2;
    const state = `${on}|${left}|${label}|${cageQ2}`;
    if (state !== this.empowerState) {
      this.empowerState = state;
      this.el.classList.toggle('is-empower', left > 0);
      this.el.classList.toggle('is-cage-q2', cageQ2);
      this.empowerDots.forEach((d, i) => d.classList.toggle('is-on', i < left));
      if (this.qTag) this.qTag.textContent = on ? label : '';
    }
    const q = Math.round(Math.min(1, Math.max(0, timeK)) * 100) / 100;
    if (q !== this.empowerK && this.empowerFill) {
      this.empowerK = q;
      this.empowerFill.style.strokeDashoffset = (2 * Math.PI * (RING_R + 6) * (1 - q)).toFixed(2);
    }
  }

  /**
   * 진화 ORBIT 강력 로켓 충전 링. on=false면 숨김. k = 충전 비율 0~1, ready = 장전됨(가득 찬 밝은 링 + READY 맥동)
   */
  setHeavy(on: boolean, k: number, ready: boolean) {
    if (on !== this.heavyOn) {
      this.heavyOn = on;
      this.el.classList.toggle('is-heavy', on);
    }
    if (ready !== this.heavyReady) {
      this.heavyReady = ready;
      this.el.classList.toggle('is-heavy-ready', ready);
    }
    const q = Math.round(Math.min(1, Math.max(0, k)) * 100) / 100;
    if (q !== this.heavyK && this.heavyFill) {
      this.heavyK = q;
      this.heavyFill.style.strokeDashoffset = (2 * Math.PI * (RING_R + 6) * (1 - q)).toFixed(2);
    }
  }

  /** 평타 버튼 링을 n칸으로 끊는다(COG 3, MASQUE 4, KETTLE 5. 0이면 안 끊음) */
  setCells(n: number) {
    if (n === this.heavyCells || !this.heavyGaps) return;
    this.heavyCells = n;
    this.heavyGaps.innerHTML = Array.from({ length: n }, (_, i) => `<line class="ring-gap" x1="${64 + RING_R}" y1="64" x2="${64 + RING_R + 12}" y2="64" transform="rotate(${(i * 360) / n} 64 64)"/>`).join('');
  }

  /** 궁극기를 둘까지 모으는 파이터(진화 SKID): 첫 칸·둘째 칸이 찬 정도(null이면 숨김) */
  setStock(ks: [number, number] | null) {
    if (!this.stockBox) return;
    const q = ks ? ks.map((k) => Math.round(Math.min(1, Math.max(0, k)) * 50) / 50) : null;
    const state = q ? q.join() : '';
    if (state === this.stockState) return;
    this.stockState = state;
    this.stockBox.hidden = !q;
    q?.forEach((k, i) => {
      this.stockDots[i]!.style.setProperty('--k', `${k * 100}%`);
      this.stockDots[i]!.classList.toggle('is-full', k >= 1);
    });
  }

  /** 스킬 버튼 아이콘(기본 사슬, VELIKA는 갈고리) */
  setSkillIcon(name: IconName) {
    if (!this.skillIcon || name === this.skillIconName) return;
    this.skillIconName = name;
    const next = iconEl(name, 'ico knob-ico');
    this.skillIcon.replaceWith(next);
    this.skillIcon = next;
  }

  setTag(text: string) {
    if (this.tag && this.tag.textContent !== text) this.tag.textContent = text;
  }

  /** KARIA 스킬 버튼 모양(원소 아이콘 + 쿨타임 링)으로 바꾼다. 아니면 CHAINER 모양 */
  setElementKit(on: boolean) {
    this.el.classList.toggle('is-element', on);
  }

  /** 쿨타임 링만 보이게 한다(CHAINER E: 기존 모양 + 링) */
  setRing(on: boolean) {
    this.el.classList.toggle('has-ring', on);
  }

  /** 지금 흡수한 원소(없으면 빈 칸). 바뀔 때만 DOM을 건드린다 */
  setElement(e: Element | undefined) {
    const next = e ?? null;
    if (!this.elSlot || next === this.elShown) return;
    this.elShown = next;
    this.elSlot.replaceChildren(...(next ? [iconEl(next === 'water' ? 'elWater' : next === 'grass' ? 'elGrass' : 'elEarth', 'ico knob-el-ico')] : []));
    this.el.dataset.element = next ?? '';
  }

  /** 쿨타임 진행 0(방금 씀)~1(준비 완료). 링이 채워지고, 1이면 꽉 찬 상태 */
  setCooldownProgress(k: number) {
    const q = Math.round(Math.min(1, Math.max(0, k)) * 100) / 100;
    if (q === this.cooldownK || !this.ringFill) return;
    this.cooldownK = q;
    this.ringFill.style.strokeDashoffset = (RING_C * (1 - q)).toFixed(2);
    this.el.classList.toggle('is-skill-ready', q >= 1);
  }

  setWReady(ready: boolean) {
    this.el.classList.toggle('is-w-ready', ready);
  }

  setKnob(dx: number, dy: number) {
    this.knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  }

  setState(s: StickState) {
    if (s === this.state) return;
    this.el.classList.remove(`is-${this.state}`);
    this.state = s;
    this.el.classList.add(`is-${s}`);
  }

  /** 궁극기 충전 0~1. 바뀐 경우에만 DOM을 건드린다 */
  setCharge(k: number) {
    const q = Math.round(Math.min(1, Math.max(0, k)) * 200) / 200;
    if (q !== this.charge && this.ringFill) {
      this.charge = q;
      this.ringFill.style.strokeDashoffset = (RING_C * (1 - q)).toFixed(2);
    }
    const ready = q >= 1;
    if (ready !== this.ready) {
      this.ready = ready;
      this.el.classList.toggle('is-ready', ready);
      this.el.classList.toggle('is-charging', !ready);
    }
  }

  /** 충전 안 됐을 때 누르면 살짝 흔든다(애니메이션 재시작은 두 이름을 번갈아 써서 reflow 없이) */
  private shakeFlip = false;
  shake() {
    this.shakeFlip = !this.shakeFlip;
    this.el.classList.toggle('shake-a', this.shakeFlip);
    this.el.classList.toggle('shake-b', !this.shakeFlip);
  }
}
