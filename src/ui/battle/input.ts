import type { BattleLike } from '../../battle/types';
import { getFighter, hasSkillButton } from '../../data/fighters';
import { EVOLUTION_ABILITY } from '../../data/evolution';
import { rageStacks, attackDefOf, effectiveAttackRange, effectiveRange, effectiveSkillCooldown, superUsable } from '../../game/evolution';
import type { Vec2 } from '../../game/types';
import type { UiMetrics } from './metrics';
import { AimStickView, MoveStickView, STICK_R } from './sticks';

/**
 * 전투 조작. UI 담당.
 * 터치(docs/03 "조작"):
 *  - 왼쪽 절반 아무 곳: 그 자리에 이동 조이스틱(반경 80, 데드존 12%). 반경 밖으로 끌면 받침이 따라온다.
 *  - 오른쪽 아래 공격 스틱(중심 1140,640): 20px 미만으로 떼면 자동 조준, 끌면 조준선, 떼면 발사,
 *    끈 뒤 시작점 20px 안으로 되돌리면 취소.
 *  - 궁극기 버튼(중심 1010,700): 같은 방식. 게이지가 차지 않았으면 흔들리기만 한다.
 *  - 손가락마다 pointerId로 따로 추적(이동 + 조준 동시에).
 * PC: WASD/방향키 이동, 왼쪽 클릭 = 클릭한 바닥 쪽으로 공격, 오른쪽 클릭 = 궁극기, Space = 자동 공격, E = 자동 궁극기.
 */

const DEAD_ZONE = 0.12;
/** SIZZLE: 공격 스틱을 누르고 이 시간(ms)까지는 조준하는 중으로 보고 아직 안 뿜는다. 그 전에 떼면 톡 친 것 */
const FLAME_HOLD_MS = 110;
/** 자동 조준 ↔ 수동 조준 경계(설계 px) */
const AIM_MIN = 20;
/** 공격 스틱 중심: 오른쪽·아래 모서리에서 떨어진 거리(1280×800에서 (1140, 640)) */
const ATTACK_FROM_EDGE = { right: 140, bottom: 160 };
const ATTACK_HIT_R = 100;
/** 궁극기 버튼 중심(1280×800에서 (1010, 700)) */
const SUPER_FROM_EDGE = { right: 270, bottom: 100 };
const SUPER_HIT_R = 66;
/** 손을 뗀 이동 조이스틱이 쉬는 자리(왼쪽 아래 모서리 기준) */
const MOVE_IDLE_FROM_EDGE = { left: 190, bottom: 170 };

type Which = 'attack' | 'super' | 'skill';

/** 조준 없이 버튼을 누르는 순간 발동하는 궁극기 종류(BASTION 방패, MITE 시한폭탄 머리) */
const INSTANT_SUPER = new Set(['guard', 'head', 'drum', 'cups']);

interface MoveTrack {
  kind: 'move';
  id: number;
  cx: number;
  cy: number;
  vec: Vec2;
}

interface AimTrack {
  kind: 'aim';
  id: number;
  which: Which;
  x0: number;
  y0: number;
  aim: Vec2;
  /** 20px 이상 끌어서 수동 조준이 된 적이 있는가 */
  aimed: boolean;
  /** 수동 조준 후 시작점 근처로 돌아와 취소 상태인가 */
  cancel: boolean;
  /** 플레이어가 쓰러지는 등으로 무효가 됨 */
  dead: boolean;
  touch: boolean;
  /** 누른 시각(ms) / 누르고 있는 평타(SIZZLE)가 이미 나갔는가 */
  since: number;
  held?: boolean;
}

export interface InputFeedback {
  /** 발사 입력을 보냈다(touch=손가락 입력) */
  fired(which: Which, touch: boolean): void;
  /** 탄이 없을 때 공격을 눌렀다 */
  empty(): void;
  /** 궁극기가 안 찼는데 눌렀다 */
  denied(): void;
}

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyE', 'KeyF',
]);

export class BattleInput {
  readonly moveStick = new MoveStickView();
  readonly attackStick = new AimStickView('attack');
  readonly superStick = new AimStickView('super');
  readonly skillStick = new AimStickView('skill');

  private session: BattleLike | null = null;
  private root: HTMLElement | null = null;
  private readonly metrics: UiMetrics;
  private readonly feedback: InputFeedback;
  private readonly keys = new Set<string>();
  private keyMove: Vec2 = { x: 0, y: 0 };
  private move: MoveTrack | null = null;
  private aimTrack: AimTrack | null = null;
  /** PC: 왼쪽 버튼을 누르고 있는 화면 자리(SIZZLE 불길) */
  private mouseHold: { id: number; x: number; y: number } | null = null;

  constructor(metrics: UiMetrics, feedback: InputFeedback) {
    this.metrics = metrics;
    this.feedback = feedback;
    this.attackStick.setState('idle');
    this.superStick.setState('idle');
    this.superStick.setCharge(0);
    this.skillStick.el.hidden = true;
    this.layout();
  }

  /** 창 크기가 바뀌면 쉬는 이동 조이스틱 위치를 다시 잡는다 */
  layout() {
    if (!this.move) this.moveStick.place(MOVE_IDLE_FROM_EDGE.left, this.metrics.height - MOVE_IDLE_FROM_EDGE.bottom);
  }

  bind(session: BattleLike, root: HTMLElement) {
    this.unbind();
    this.session = session;
    this.root = root;
    root.addEventListener('pointerdown', this.onDown);
    root.addEventListener('pointermove', this.onMove);
    root.addEventListener('pointerup', this.onUp);
    root.addEventListener('pointercancel', this.onCancel);
    root.addEventListener('lostpointercapture', this.onCancel);
    root.addEventListener('contextmenu', this.onContextMenu);
    root.addEventListener('touchmove', this.onTouchMove, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.releaseAll);
    // 포커스가 버튼에 남아 있으면 Space가 그 버튼을 누르므로 비워 둔다
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  unbind() {
    const root = this.root;
    if (root) {
      root.removeEventListener('pointerdown', this.onDown);
      root.removeEventListener('pointermove', this.onMove);
      root.removeEventListener('pointerup', this.onUp);
      root.removeEventListener('pointercancel', this.onCancel);
      root.removeEventListener('lostpointercapture', this.onCancel);
      root.removeEventListener('contextmenu', this.onContextMenu);
      root.removeEventListener('touchmove', this.onTouchMove);
    }
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.releaseAll);
    this.releaseAll();
    this.session = null;
    this.root = null;
  }

  /** 매 프레임(session.onFrame): 궁극기 게이지, 사망 시 조준 무효화 */
  frame() {
    const s = this.session;
    if (!s) return;
    const p = s.player;
    // BEACON: 새를 조종하는 동안 궁극기 버튼은 '터뜨리기'(누르는 순간 폭발), 링은 남은 조종 시간
    this.superStick.setCharge(superUsable(p) ? 1 : p.superCharge);
    this.superStick.setStock(p.fighterId === 'skid' && p.evolved && !p.copiedSuperId ? [p.superCharge, p.superStock ?? 0] : null);
    this.syncHold();
    const skillBtn = hasSkillButton(getFighter(p.fighterId)) && s.state.ball?.carrierId !== s.playerId;
    this.skillStick.el.hidden = !skillBtn;
    this.attackStick.el.classList.toggle('is-locked', this.locked('attack'));
    this.skillStick.el.classList.toggle('is-locked', this.locked('skill'));
    const chainer = skillBtn && !!getFighter(p.fighterId).chainKit;
    const hooker = skillBtn && !!getFighter(p.fighterId).hookKit;
    const simple = skillBtn && (!!getFighter(p.fighterId).soulKit || !!getFighter(p.fighterId).sniperKit);
    this.skillStick.setElementKit(skillBtn && !chainer && !hooker && !simple);
    this.skillStick.setRing(chainer || hooker || simple);
    this.skillStick.setSkillIcon(hooker ? 'hook' : simple ? (getFighter(p.fighterId).soulKit ? 'soul' : 'scope') : 'chain');
    this.skillStick.el.classList.toggle('is-hook', hooker);
    // VELIKA 강화 평타 표시(평타 버튼 둘레): 남은 시간 링 + 남은 횟수 점 + Q1/Q2. R 직후 Q2는 점등
    {
      const kit = getFighter(p.fighterId).hookKit;
      const tick = s.state.tick;
      const left = kit && (p.empowerLeft ?? 0) > 0 && tick < (p.empowerUntilTick ?? 0) ? p.empowerLeft ?? 0 : 0;
      const timeK = kit && left > 0 ? Math.max(0, (p.empowerUntilTick ?? 0) - tick) / Math.max(1, kit.strike.windowSec * 30) : 0;
      const label = p.cageQ2 ? 'Q2' : left > 0 ? (left >= (kit?.strike.uses ?? 2) ? 'Q1' : 'Q2') : '';
      this.attackStick.setEmpower(timeK, left, label, !!kit && !!p.cageQ2);
      // 강화 평타는 몸 가장자리 kickRange 안에 적이 없으면 불발: 버튼을 살짝 흐리게(대상 없음)
      let noTarget = false;
      if (kit && (left > 0 || p.cageQ2)) {
        noTarget = true;
        for (const u of s.state.units) {
          if (u.team === p.team || !u.alive) continue;
          if (Math.hypot(u.pos.x - p.pos.x, u.pos.y - p.pos.y) - p.radius - u.radius <= kit.strike.kickRange) {
            noTarget = false;
            break;
          }
        }
      }
      this.attackStick.el.classList.toggle('is-no-target', noTarget);
    }
    // 진화 ORBIT: 평타 버튼 둘레 강력 로켓 충전 링(차오름 → 장전되면 가득 + READY)
    {
      const heavy = p.fighterId === 'orbit' && !!p.evolved && p.heavyRocketAtTick !== undefined && p.alive;
      const total = Math.max(1, EVOLUTION_ABILITY.orbit.loadSec * 30);
      const k = p.heavyRocketReady ? 1 : 1 - ((p.heavyRocketAtTick ?? 0) - s.state.tick) / total;
      // SLUGGER 풀 스매시도 같은 링
      const smash = p.fighterId === 'slugger' && p.smashAtTick !== undefined && p.alive;
      const smashTotal = Math.max(1, (getFighter('slugger').attack.smash?.loadSec ?? 1) * 30);
      const sk = p.smashReady ? 1 : 1 - ((p.smashAtTick ?? 0) - s.state.tick) / smashTotal;
      // FLINT 달궈짐: 가득 찬 링 + READY
      const hot = p.fighterId === 'flint' && !!p.charged && p.alive;
      // COG 단계: 세 칸 링
      const stage = p.fighterId === 'cog' && p.alive ? p.cogStage ?? 0 : 0;
      // MASQUE(와 그 모습을 빼앗은 KINGER): 네 칸 링, 다음이 네 번째 탄이면 READY
      const act = attackDefOf(p).attack.fourth && p.alive ? (p.ammo < 1 ? 0 : p.maxAmmo - Math.floor(p.ammo) + 1) : 0;
      // SIZZLE 연료·KETTLE 분노 다섯 칸(빼앗은 KINGER도): 버튼 둘레 링
      const basic = attackDefOf(p).attack;
      const fuel = !!basic.flame && p.alive;
      const heat = !!basic.heat && p.alive;
      const hotK = rageStacks(p.heat) / (basic.heat?.stages ?? 5);
      this.attackStick.el.classList.toggle('is-fuel', fuel);
      this.attackStick.el.classList.toggle('is-heat', heat);
      this.attackStick.setCells(heat ? basic.heat!.stages : act > 0 ? 4 : stage > 0 ? 3 : 0);
      this.attackStick.el.classList.toggle('is-fourth', act === 4);
      this.attackStick.setHeavy(heavy || smash || hot || stage > 0 || act > 0 || fuel || heat, fuel ? p.ammo / p.maxAmmo : heat ? hotK : act > 0 ? act / 4 : stage > 0 ? stage / getFighter('cog').super.upgrade!.max : hot ? 1 : smash ? sk : k, act === 4 || hot || (heat && hotK >= 1) || (smash ? !!p.smashReady : heavy && !!p.heavyRocketReady));
    }
    if (hooker) {
      // VELIKA E: 쿨다운 링 + 단계 태그(E1 준비 / 벽에 붙음 E2 남은 초 / 쿨다운 남은 초)
      const kit = getFighter(p.fighterId).hookKit!;
      const tick = s.state.tick;
      const attached = Math.max(0, (p.hookAttachedUntilTick ?? 0) - tick);
      const flying = p.action?.kind === 'hookFlight' || p.action?.kind === 'pull';
      const remaining = Math.max(0, (p.hookReadyTick ?? 0) - tick);
      const cd = Math.max(1, kit.skillCooldown * 30);
      this.skillStick.setCooldownProgress(attached > 0 || flying || remaining <= 0 ? 1 : 1 - Math.min(1, remaining / cd));
      this.skillStick.setTag(attached > 0 ? `E2 ${(attached / 30).toFixed(1)}` : flying ? '…' : remaining > 0 ? `${(remaining / 30).toFixed(1)}` : 'E1');
      this.skillStick.el.classList.toggle('is-cooldown', attached <= 0 && !flying && remaining > 0);
      this.skillStick.setWReady(attached > 0);
    }
    if (simple) {
      // KINGER 영혼 사출(모으는 동안은 링이 차오른다)·MASQUE 저격: 쿨타임 링 + 남은 초
      const kit = getFighter(p.fighterId).soulKit;
      const tick = s.state.tick;
      const remaining = Math.max(0, (p.skillReadyTick ?? 0) - tick);
      const total = Math.max(1, (kit ?? getFighter(p.fighterId).sniperKit!).skillCooldown * 30);
      const charging = kit && p.soulCharge ? Math.min(1, (tick - p.soulCharge.startTick) / (kit.chargeSec * 30)) : null;
      this.skillStick.setCooldownProgress(charging ?? 1 - Math.min(1, remaining / total));
      this.skillStick.setTag(this.locked('skill') ? '' : charging !== null ? (charging >= 1 ? '최대' : `${Math.round(charging * 100)}%`) : remaining > 0 ? `${(remaining / 30).toFixed(1)}` : '');
      this.skillStick.el.classList.toggle('is-cooldown', charging === null && remaining > 0);
      this.skillStick.setWReady(charging !== null && charging >= 1);
    }
    if (skillBtn && !chainer && !hooker && !simple) {
      // KARIA: 가운데 원소 아이콘 + 쿨타임 링(남은 초는 숫자 태그). W를 쓰면 5초 동안 "E n"(E만 가능), 못 쓰고 지나면 2초 쿨타임
      const kit = getFighter(p.fighterId).elementKit;
      const total = Math.max(1, effectiveSkillCooldown(p, kit?.skillCooldown ?? 7) * 30);
      const remaining = Math.max(0, (p.skillReadyTick ?? 0) - s.state.tick);
      this.skillStick.setElement(p.element);
      this.skillStick.setCooldownProgress(1 - Math.min(1, remaining / total));
      const window = Math.max(0, (p.skillWindowUntil ?? 0) - s.state.tick);
      this.skillStick.setTag(remaining > 0 ? `${Math.ceil(remaining / 30)}` : window > 0 ? `E ${Math.ceil(window / 30)}` : '');
      this.skillStick.el.classList.toggle('is-cooldown', remaining > 0);
      this.skillStick.setWReady(remaining <= 0 && window > 0);
    }
    if (chainer) {
      const phase = p.chainSkillPhase;
      const remaining = Math.max(0, (p.chainSkillReadyTick ?? 0) - s.state.tick);
      // E 재사용 대기시간 링: 진화한 CHAINER는 7초가 아니라 5초(effectiveSkillCooldown)를 한 바퀴로 본다
      const cd = Math.max(1, effectiveSkillCooldown(p, getFighter(p.fighterId).chainKit?.skillCooldown ?? 7) * 30);
      this.skillStick.setCooldownProgress(phase || remaining <= 0 ? 1 : 1 - Math.min(1, remaining / cd));
      // 단계 표시: E1(준비) → E2·W(남은 초) → 대기시간(남은 초)
      const left = Math.max(0, Math.ceil(((p.chainSkillUntilTick ?? 0) - s.state.tick) / 30));
      this.skillStick.setTag(phase === 'w' ? `W ${left}` : phase === 'chain' ? `E2 ${left}` : phase === 'chainFlight' ? '…' : remaining > 0 ? `${(remaining / 30).toFixed(1)}` : 'E1');
      this.skillStick.el.classList.toggle('is-cooldown', !phase && remaining > 0);
      this.skillStick.setWReady(phase === 'w');
    }
    // MITE: 머리 없음(궁극기 사용 불가) 표시. 게이지는 계속 차오른다
    const headless = !!p.headless && !p.copiedSuperId && p.alive;
    this.superStick.el.classList.toggle('is-headless', headless);
    if (headless) this.superStick.setTag('머리 없음');
    else if (p.copiedSuperId && p.copiedSuperExpiresTick) this.superStick.setTag(`${Math.max(0, (p.copiedSuperExpiresTick - s.state.tick) / 30).toFixed(0)}s`);
    else if (p.finale) this.superStick.setTag(`${p.finale.left}발 남음`);
    else if (p.morph) this.superStick.setTag(`변신 ${Math.max(0, Math.ceil((p.morph.untilTick - s.state.tick) / 30))}초`);
    else this.superStick.setTag('');
    const t = this.aimTrack;
    if (t && !t.dead && !p.alive) {
      t.dead = true;
      this.showAim(t);
    }
  }

  // ───────────── 위치 판정 ─────────────

  private attackCenter() {
    return { x: this.metrics.width - ATTACK_FROM_EDGE.right, y: this.metrics.height - ATTACK_FROM_EDGE.bottom };
  }

  private superCenter() {
    return { x: this.metrics.width - SUPER_FROM_EDGE.right, y: this.metrics.height - SUPER_FROM_EDGE.bottom };
  }

  private skillCenter() {
    return { x: this.metrics.width - ATTACK_FROM_EDGE.right, y: this.metrics.height - 325 };
  }

  /** 두 버튼의 판정 원이 겹치면 (거리 / 판정 반경)이 작은 쪽 */
  private hitControl(x: number, y: number): Which | null {
    const a = this.attackCenter();
    const s = this.superCenter();
    const k = this.skillCenter();
    const ka = Math.hypot(x - a.x, y - a.y) / ATTACK_HIT_R;
    const ks = Math.hypot(x - s.x, y - s.y) / SUPER_HIT_R;
    const kk = Math.hypot(x - k.x, y - k.y) / SUPER_HIT_R;
    const candidates: [Which, number][] = [['attack', ka], ['super', ks]];
    if (this.session && hasSkillButton(getFighter(this.session.player.fighterId)) && this.session.state.ball?.carrierId !== this.session.playerId) candidates.push(['skill', kk]);
    const hit = candidates.filter(([, d]) => d < 1).sort((a, b) => a[1] - b[1])[0];
    return hit?.[0] ?? null;
  }

  // ───────────── 포인터 ─────────────

  private readonly onDown = (e: PointerEvent) => {
    const s = this.session;
    if (!s || !this.root) return;
    // 나가기 등 진짜 버튼 위의 터치는 버튼이 처리한다
    if ((e.target as Element | null)?.closest?.('button')) return;
    const { x, y } = this.metrics.toDesign(e.clientX, e.clientY);
    const mouse = e.pointerType === 'mouse';
    if (mouse && e.button !== 0 && e.button !== 2) return;

    const ctl = mouse && e.button === 2 ? null : this.hitControl(x, y);
    if (ctl) {
      if (this.aimTrack) return; // 조준은 한 번에 하나
      if (ctl === 'super' && (!superUsable(s.player) || s.player.birdId !== undefined)) {
        this.superStick.shake();
        this.feedback.denied();
        return;
      }
      // MITE: 머리가 날아가 있는 동안(머리 없음)에는 궁극기를 쓸 수 없다(게이지는 계속 찬다)
      if (ctl === 'super' && s.player.headless && !s.player.copiedSuperId) {
        this.superStick.shake();
        this.feedback.denied();
        return;
      }
      if (ctl === 'skill' && !hasSkillButton(getFighter(s.player.fighterId))) return;
      if (this.denyLocked(ctl)) return;
      // 즉발 궁극기(BASTION 방패 `guard`, MITE 머리 `head`): 조준이 없으니 누르는 순간 바로 발동한다(스틱·조준 표시 없음)
      if (ctl === 'super' && s.player.alive && INSTANT_SUPER.has(getFighter(s.player.copiedSuperId ?? s.player.fighterId).super.kind)) {
        this.fire('super', null, !mouse);
        e.preventDefault();
        return;
      }
      this.aimTrack = {
        kind: 'aim',
        id: e.pointerId,
        which: ctl,
        x0: x,
        y0: y,
        aim: { x: 0, y: 0 },
        aimed: false,
        cancel: false,
        dead: !s.player.alive,
        touch: !mouse,
        since: performance.now(),
      };
      this.showAim(this.aimTrack);
    } else if (mouse) {
      // PC: 클릭한 바닥 지점 쪽으로 바로 발사
      this.fireAtGround(x, y, e.button === 2 ? 'super' : 'attack');
      e.preventDefault();
      if (e.button !== 0 || !this.flameBasic()) return;
      this.mouseHold = { id: e.pointerId, x, y };
      this.syncHold();
    } else if (x < this.metrics.width / 2) {
      if (this.move) return;
      this.move = { kind: 'move', id: e.pointerId, cx: x, cy: y, vec: { x: 0, y: 0 } };
      this.moveStick.place(x, y);
      this.moveStick.setKnob(0, 0);
      this.moveStick.setActive(true);
      this.syncMove();
    } else {
      return;
    }
    e.preventDefault();
    try {
      this.root.setPointerCapture(e.pointerId);
    } catch {
      /* 이미 끝난 포인터 */
    }
  };

  private readonly onMove = (e: PointerEvent) => {
    const m = this.move;
    const a = this.aimTrack;
    if (this.mouseHold?.id === e.pointerId) this.mouseHold = { id: e.pointerId, ...this.metrics.toDesign(e.clientX, e.clientY) };
    if (m && m.id === e.pointerId) {
      const { x, y } = this.metrics.toDesign(e.clientX, e.clientY);
      let dx = x - m.cx;
      let dy = y - m.cy;
      const d = Math.hypot(dx, dy);
      if (d > STICK_R) {
        // 반경 밖으로 끌면 받침이 손가락을 따라온다(방향 전환이 빨라진다)
        m.cx += (dx / d) * (d - STICK_R);
        m.cy += (dy / d) * (d - STICK_R);
        dx = x - m.cx;
        dy = y - m.cy;
        this.moveStick.place(m.cx, m.cy);
      }
      this.moveStick.setKnob(dx, dy);
      const k = Math.min(1, Math.hypot(dx, dy) / STICK_R);
      // 데드존 밖이면 항상 최고 속도(docs/03: 가속 없음)
      m.vec = k < DEAD_ZONE ? { x: 0, y: 0 } : { x: dx / (k * STICK_R), y: dy / (k * STICK_R) };
      this.syncMove();
    } else if (a && a.id === e.pointerId) {
      const { x, y } = this.metrics.toDesign(e.clientX, e.clientY);
      const dx = x - a.x0;
      const dy = y - a.y0;
      const d = Math.hypot(dx, dy);
      if (d >= AIM_MIN) a.aimed = true;
      a.cancel = a.aimed && d < AIM_MIN;
      const k = Math.min(1, d / STICK_R);
      a.aim = d > 0 ? { x: (dx / d) * k, y: (dy / d) * k } : { x: 0, y: 0 };
      this.showAim(a);
    }
  };

  private readonly onUp = (e: PointerEvent) => this.end(e.pointerId, true);
  private readonly onCancel = (e: PointerEvent) => this.end(e.pointerId, false);

  private end(id: number, release: boolean) {
    if (this.mouseHold?.id === id) {
      this.mouseHold = null;
      this.syncHold();
    }
    if (this.move && this.move.id === id) {
      this.move = null;
      this.moveStick.setActive(false);
      this.moveStick.setKnob(0, 0);
      this.layout();
      this.syncMove();
    }
    const a = this.aimTrack;
    if (a && a.id === id) {
      this.aimTrack = null;
      this.syncHold();
      if (release && !a.dead && !a.cancel && !a.held) this.fire(a.which, a.aimed ? a.aim : null, a.touch);
      this.showAim(null, a.which);
    }
  }

  private readonly onContextMenu = (e: Event) => e.preventDefault();

  /**
   * 전투 화면은 touch-action: none이라 핀치·스크롤이 이미 막혀 있고, 크롬은 이때 touchmove를 취소 불가로 보낸다.
   * 전역 멀티터치 가드(core/device.ts)가 그런 touchmove에 preventDefault를 부르면 콘솔 오류가 쌓이므로
   * (이동 + 조준 두 손가락마다) 취소할 수 없는 touchmove는 여기서 멈춘다.
   */
  private readonly onTouchMove = (e: TouchEvent) => {
    if (!e.cancelable) e.stopPropagation();
  };

  /** 모든 손가락·키를 놓은 상태로(창 포커스 잃음, 화면 나감) */
  private readonly releaseAll = () => {
    if (this.move) this.end(this.move.id, false);
    if (this.aimTrack) this.end(this.aimTrack.id, false);
    if (this.mouseHold) this.end(this.mouseHold.id, false);
    this.keys.clear();
    this.keyMove = { x: 0, y: 0 };
    this.syncMove();
  };

  /** 지금 평타가 누르고 있는 동안 나가는 불길인가(SIZZLE, 그 모습을 빼앗은 KINGER). 공을 들었으면 평타는 차기라 아니다 */
  private flameBasic(): boolean {
    const s = this.session;
    return !!s && s.player.alive && !!attackDefOf(s.player).attack.flame && s.state.ball?.carrierId !== s.playerId;
  }

  /** 모으는 스킬(KINGER)은 버튼(또는 F)을, 불길(SIZZLE)은 공격을 누르고 있는 동안 조준을 계속 알린다 */
  private syncHold() {
    const s = this.session;
    if (!s) return;
    const t = this.aimTrack;
    if (this.flameBasic()) {
      if (t?.which === 'attack' && !t.dead && !t.cancel && (t.aimed || performance.now() - t.since >= FLAME_HOLD_MS)) {
        t.held = true;
        s.controls.hold = t.aimed ? s.view.screenToWorld(t.aim) : null;
        return;
      }
      if (this.mouseHold) {
        const g = s.view.groundAtDesign(this.mouseHold.x, this.mouseHold.y);
        const dx = g ? g.x - s.player.pos.x : 0;
        const dy = g ? g.y - s.player.pos.y : 0;
        const l = Math.hypot(dx, dy);
        s.controls.hold = l > 1e-3 ? { x: dx / l, y: dy / l } : null;
        return;
      }
      if (this.keys.has('Space')) {
        s.controls.hold = null;
        return;
      }
    }
    const kinger = !!getFighter(s.player.fighterId).soulKit;
    if (kinger && t?.which === 'skill' && !t.dead && !t.cancel) s.controls.hold = t.aimed ? s.view.screenToWorld(t.aim) : null;
    else if (kinger && this.keys.has('KeyF')) s.controls.hold = null;
    else delete s.controls.hold;
  }

  // ───────────── 조준 표시 ─────────────

  /** 스틱 모양 + 3D 조준선을 트랙 상태에 맞춘다. null이면 둘 다 끈다 */
  private showAim(t: AimTrack | null, which?: Which) {
    const s = this.session;
    const w = t?.which ?? which ?? 'attack';
    const view = w === 'attack' ? this.attackStick : w === 'super' ? this.superStick : this.skillStick;
    if (!t) {
      view.setState('idle');
      view.setKnob(0, 0);
      s?.view.setAim(null);
      return;
    }
    const ballCarrier = !!s && s.state.ball?.carrierId === s.playerId;
    const manual = t.aimed && !t.cancel && !t.dead;
    view.setState(t.dead ? 'idle' : t.cancel ? 'cancel' : t.aimed ? 'aiming' : 'held');
    view.setKnob(t.aim.x * STICK_R, t.aim.y * STICK_R);
    // 스틱 벡터는 화면 기준(오른쪽 +x, 아래 +y). 3D 조준 표시는 세계 방향이라 screenToWorld로 바꿔 넘긴다.
    if (s) {
      const sourceId = t.which === 'super' ? s.player.copiedSuperId : undefined;
      const skillPhase = s.player.chainSkillPhase;
      const skillKit = getFighter(s.player.fighterId).chainKit;
      // Chainer 패시브 중첩이 있으면 평타 조준은 내 주변 원(Q 내리치기가 아니라 회오리)
      const passiveAim = t.which === 'attack' && s.player.fighterId === 'chainer' && (s.player.passiveStacks ?? 0) > 0;
      // 진화 VOLLEY는 평타·궁극기 사거리 +1칸(effectiveRange). 바뀌지 않으면 undefined로 두어 기존 조준 모양을 그대로 쓴다
      const baseRange = t.which === 'attack' ? attackDefOf(s.player).attack.range : !sourceId && t.which === 'super' ? getFighter(s.player.fighterId).super.range : undefined;
      const evo = baseRange === undefined ? undefined : t.which === 'attack' ? effectiveAttackRange(s.player, baseRange) : effectiveRange(s.player, baseRange);
      const evoRange = evo !== baseRange && !passiveAim ? evo : undefined;
      const range = passiveAim ? skillKit?.passiveRadius : t.which === 'skill' ? (skillPhase === 'w' ? skillKit?.wRange : skillPhase === 'chain' ? skillKit?.chainRange : skillKit?.dashRange) : evoRange;
      const kindOverride = passiveAim ? 'melee' : t.which === 'skill' ? (skillPhase === 'w' ? 'melee' : skillPhase === 'chain' ? 'chain' : 'dash') : undefined;
      // KARIA 스킬(W·E 한 버튼)은 전용 조준 표시(7타일 원 + ±10° 선 / E 대상 강조)를 쓴다
      // KINGER 영혼 사출·MASQUE 저격과 궁극기 한 발: 일자 조준선(길이는 battleView가 정한다)
      const def = getFighter(s.player.fighterId);
      const line = t.which === 'skill' ? !!def.soulKit || !!def.sniperKit : t.which === 'super' && !!s.player.finale;
      const queenSkill = t.which === 'skill' && (!!getFighter(s.player.fighterId).elementKit || !!getFighter(s.player.fighterId).hookKit);
      s.view.setAim((manual || ballCarrier) && !t.cancel && !t.dead ? { unitId: s.playerId, which: queenSkill ? 'skill' : t.which === 'super' ? 'super' : 'attack', aim: s.view.screenToWorld(t.aim), ...(sourceId ? { superSourceId: sourceId } : {}), ...(range && !line ? { range } : {}), ...(line ? { kindOverride: 'line' as const } : kindOverride ? { kindOverride } : {}) } : null);
    }
  }

  /** 지금 못 쓰는 버튼: MASQUE 궁극기 중에는 궁극기만, KINGER 변신 중에는 스킬 불가 */
  private locked(which: Which): boolean {
    const p = this.session?.player;
    return !!p && ((which !== 'super' && !!p.finale) || (which === 'skill' && !!p.morph));
  }

  private denyLocked(which: Which): boolean {
    if (!this.locked(which)) return false;
    (which === 'attack' ? this.attackStick : this.skillStick).shake();
    this.feedback.denied();
    return true;
  }

  // ───────────── 발사 ─────────────

  /** aim: 화면 기준 조준 벡터(world=true면 이미 세계 방향) */
  private fire(which: Which, aim: Vec2 | null, touch: boolean, world = false) {
    const s = this.session;
    if (!s) return;
    const p = s.player;
    if (!p.alive) return;
    if (this.denyLocked(which)) return;
    if (aim && !world) aim = s.view.screenToWorld(aim); // 화면 기준 조준 → 세계 방향
    if (which === 'attack') {
      if (p.ammo < (attackDefOf(p).attack.flame?.restartAmmo ?? 1)) this.feedback.empty();
      s.queueAttack(aim);
    } else if (which === 'skill') {
      s.queueSkill(aim);
    } else {
      if (!superUsable(p) || p.birdId !== undefined) {
        this.superStick.shake();
        this.feedback.denied();
        return;
      }
      if (p.headless && !p.copiedSuperId) {
        this.superStick.shake();
        this.feedback.denied();
        return;
      }
      s.queueSuper(aim);
    }
    this.feedback.fired(which, touch);
  }

  /** PC 마우스: 설계 좌표 (x, y) 아래 바닥 지점 쪽으로. 사거리보다 멀면 길이 1로 자른다 */
  private fireAtGround(x: number, y: number, which: Which) {
    const s = this.session;
    if (!s) return;
    const g = s.view.groundAtDesign(x, y);
    if (!g) return;
    const p = s.player;
    const def = getFighter(p.fighterId);
    const range = which === 'attack' ? effectiveAttackRange(p, attackDefOf(p).attack.range) : which === 'skill' ? (p.chainSkillPhase === 'w' ? def.chainKit?.wRange ?? 1 : p.chainSkillPhase === 'chain' ? def.chainKit?.chainRange ?? 1 : def.chainKit?.dashRange ?? 1) : (p.copiedSuperId ? getFighter(p.copiedSuperId).super.range : effectiveRange(p, def.super.range));
    const dx = (g.x - p.pos.x) / range;
    const dy = (g.y - p.pos.y) / range;
    const l = Math.hypot(dx, dy);
    this.fire(which, l > 1 ? { x: dx / l, y: dy / l } : { x: dx, y: dy }, false, true);
  }

  // ───────────── 키보드 ─────────────

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (!GAME_KEYS.has(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if (e.code === 'Space') this.fire('attack', null, false);
    if (e.code === 'KeyE') this.fire('super', null, false);
    if (e.code === 'KeyF') {
      // KINGER는 누르고 있는 동안 모으고 떼면 쏜다
      if (this.session && getFighter(this.session.player.fighterId).soulKit) this.syncHold();
      else this.fire('skill', null, false);
    }
    this.updateKeyMove();
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    if (!GAME_KEYS.has(e.code)) return;
    e.preventDefault();
    const held = this.keys.delete(e.code);
    if (e.code === 'KeyF' && held && this.session && getFighter(this.session.player.fighterId).soulKit) {
      this.syncHold();
      this.fire('skill', null, false);
    }
    this.updateKeyMove();
  };

  private updateKeyMove() {
    const k = this.keys;
    let x = 0;
    let y = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y += 1;
    const l = Math.hypot(x, y) || 1;
    this.keyMove = { x: x / l, y: y / l };
    this.syncMove();
  }

  /** 이동 입력: 터치 조이스틱을 쥐고 있으면 그것, 아니면 키보드 */
  private syncMove() {
    const s = this.session;
    if (!s) return;
    // 화면 기준 입력(위 = 화면 위)을 세계 방향으로(시점이 뒤집혀 있으면 반전)
    s.controls.move = s.view.screenToWorld(this.move ? this.move.vec : this.keyMove);
  }
}
