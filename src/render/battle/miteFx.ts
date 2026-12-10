import * as THREE from 'three';
import type { Mine, Vec2 } from '../../game/types';
import { part, toon } from '../toon';

/**
 * MITE(작은 폭탄 로봇)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다(이미지 파일 없음).
 * - 접촉 폭탄(`Mine`): 양 팀 모두에게 항상 보인다(SNARE 덫과 달리 숨김·페이드 없음). 작은 강철 폭탄 + 윗불빛 + 바닥 접촉 원(반지름 = 판정 반지름).
 *   색은 보는 사람 기준 아군 파랑 / 적 빨강(경고색, 탄 색 규칙). 던져 날아오는 호(throwTick → landTick)는 상태 기반(`mineThrow`의 from만 기억),
 *   착지 후 가동(원이 진해짐), 소멸이 가까울수록(유지 시간의 마지막 절반 → 0) 깜빡임이 빨라진다.
 * - `mineBlast`: auto=true(시간 만료 소멸, 피해 없음)는 작은 연기·불똥뿐, auto=false(접촉 폭발)는 불덩이 + 충격 링 + 불꽃 + 카메라 흔들림.
 * - 궁극기 머리: `headBlast`(큰 불덩이 + 반경 1.5 충격 링 + 넉백 방사 선), `headKilled`(터지지 않는 불발 연기), `headThrown`(던진 자리 팝).
 */

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

interface MineView {
  group: THREE.Group;
  bomb: THREE.Group;
  lamp: THREE.Mesh;
  lampMat: THREE.MeshBasicMaterial;
  disc: THREE.Mesh;
  discMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  pulse: THREE.Mesh;
  pulseMat: THREE.MeshBasicMaterial;
  mine: Mine;
  color: string;
  /** 던지기 시작 위치(mineThrow의 from). 모르면 착지 자리에서 시작 */
  from: Vec2 | null;
  phase: number;
  landedAt: number;
  /** 던진 쪽 팀(폭발 연출 색용) */
  team: number;
}

/** 던져 날아가는 호의 높이 */
const ARC_H = 1.1;
/** 자동 소멸 경고 깜빡임이 빨라지는 구간 = 착지 후 유지 시간(expireTick - landTick)의 마지막 절반(3초면 마지막 1.5초) */
const BLINK_FRACTION = 0.5;

const easeOut = (k: number) => 1 - Math.pow(1 - k, 2);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export class MiteFx {
  private effects: Fx[] = [];
  private readonly mines = new Map<number, MineView>();
  /** mineThrow가 알려 주는 던지기 시작 위치(snapshot보다 사건이 먼저 올 수도, 나중에 올 수도 있다) */
  private readonly origins = new Map<number, Vec2>();
  private readonly teamOf = new Map<number, number>();
  private readonly sphere = new THREE.SphereGeometry(1, 12, 9);
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private readonly ringGeo = new THREE.RingGeometry(0.9, 1, 56).rotateX(-Math.PI / 2);
  private readonly thinRingGeo = new THREE.RingGeometry(0.95, 1, 56).rotateX(-Math.PI / 2);
  private readonly bombGeo = new THREE.SphereGeometry(0.2, 14, 10);
  private readonly capGeo = new THREE.CylinderGeometry(0.07, 0.09, 0.07, 10);
  private readonly lampGeo = new THREE.SphereGeometry(0.06, 8, 6);
  private readonly stripeGeo = new THREE.TorusGeometry(0.2, 0.03, 6, 18);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly shake: (amp: number, dur: number) => void = () => {},
  ) {}

  /** 눈앞의 이펙트·폭탄 수(테스트용) */
  get stats() {
    return { mines: this.mines.size, effects: this.effects.length };
  }

  /** 테스트용: 폭탄 화면 개체(보이는지·착지했는지·색) */
  get mineViews(): readonly { id: number; visible: boolean; landed: boolean; color: string }[] {
    return [...this.mines].map(([id, v]) => ({ id, visible: v.group.visible, landed: v.landedAt >= 0, color: v.color }));
  }

  private basic(color: string, opacity = 1) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void = () => {}) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  frame(dt: number) {
    this.effects = this.effects.filter((e) => {
      e.age += dt;
      const k = Math.min(1, e.age / e.dur);
      e.step(k);
      if (k >= 1) {
        e.dispose();
        return false;
      }
      return true;
    });
  }

  dispose() {
    for (const e of this.effects) e.dispose();
    this.effects = [];
    for (const v of this.mines.values()) this.removeMine(v);
    this.mines.clear();
    for (const g of [this.sphere, this.box, this.discGeo, this.ringGeo, this.thinRingGeo, this.bombGeo, this.capGeo, this.lampGeo, this.stripeGeo]) g.dispose();
  }

  // ───────────── 폭탄(상태 기반) ─────────────

  /** 던지기 사건: 폭탄마다 시작 위치를 기억한다(호 연출용) */
  throwFrom(mineIds: readonly number[], from: Vec2) {
    for (const id of mineIds) {
      this.origins.set(id, { ...from });
      const v = this.mines.get(id);
      if (v) v.from = { ...from };
    }
    if (this.origins.size > 96) {
      const live = new Set(this.mines.keys());
      for (const id of this.origins.keys()) if (!live.has(id) && this.origins.size > 48) this.origins.delete(id);
    }
  }

  /** 스냅샷마다: 목록에 맞춰 폭탄 개체를 만들고 지운다. color(team) = 보는 사람 기준 색 */
  syncMines(list: readonly Mine[], color: (team: number) => string) {
    const seen = new Set<number>();
    for (const m of list) {
      seen.add(m.id);
      this.teamOf.set(m.id, m.team);
      let v = this.mines.get(m.id);
      if (!v) {
        v = this.buildMine(m, color(m.team));
        this.mines.set(m.id, v);
      }
      v.mine = m;
    }
    for (const [id, v] of this.mines) {
      if (seen.has(id)) continue;
      this.removeMine(v);
      this.mines.delete(id);
      // 팀 기록은 mineBlast 사건(같은 틱)이 읽은 뒤 지워도 되도록 잠깐 둔다
    }
    if (this.teamOf.size > 128) for (const id of this.teamOf.keys()) if (!seen.has(id) && this.teamOf.size > 64) this.teamOf.delete(id);
  }

  teamOfMine(id: number): number | undefined {
    return this.teamOf.get(id);
  }

  private buildMine(m: Mine, color: string): MineView {
    const group = new THREE.Group();
    const R = m.radius;
    // 바닥 접촉 원: 옅은 채움 + 굵은 테두리 + 안쪽에서 번지는 맥동 링
    const discMat = this.basic(color, 0.1);
    const disc = new THREE.Mesh(this.discGeo, discMat);
    disc.scale.setScalar(R);
    disc.position.y = 0.012;
    const ringMat = this.basic(color, 0.7);
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.scale.setScalar(R);
    ring.position.y = 0.016;
    const pulseMat = this.basic(color, 0);
    const pulse = new THREE.Mesh(this.thinRingGeo, pulseMat);
    pulse.position.y = 0.018;
    // 폭탄 본체: 강철 구 + 윗면 캡 + 팀 색 불빛(깜빡임)
    const bomb = new THREE.Group();
    const body = part(this.bombGeo, toon('#3d4654'));
    body.position.y = 0.2;
    const cap = part(this.capGeo, toon('#c9ccd2'), { outline: false });
    cap.position.y = 0.4;
    const lampMat = new THREE.MeshBasicMaterial({ color });
    const lamp = new THREE.Mesh(this.lampGeo, lampMat);
    lamp.position.set(0, 0.47, 0);
    const stripe = part(this.stripeGeo, toon('#ffcc33'), { outline: false });
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.2;
    bomb.add(body, cap, lamp, stripe);
    group.add(disc, ring, pulse, bomb);
    group.position.set(m.pos.x, 0, m.pos.y);
    this.scene.add(group);
    return { group, bomb, lamp, lampMat, disc, discMat, ring, ringMat, pulse, pulseMat, mine: m, color, from: this.origins.get(m.id) ?? null, phase: Math.random() * 6, landedAt: -1, team: m.team };
  }

  private removeMine(v: MineView) {
    v.group.removeFromParent();
    for (const m of [v.lampMat, v.discMat, v.ringMat, v.pulseMat]) m.dispose();
  }

  /** 매 프레임: 던지는 호 → 착지 → 가동(깜빡임 가속). tickF = 보간된 틱 */
  update(tickF: number, dt: number) {
    for (const v of this.mines.values()) {
      const m = v.mine;
      const flight = Math.max(1, m.landTick - m.throwTick);
      const k = clamp01((tickF - m.throwTick) / flight);
      const landed = tickF >= m.landTick;
      const from = v.from ?? m.pos;
      // 비행 시간은 sim의 landTick - throwTick(데이터 flightSec). 수평은 등속, 높이만 포물선이라 길게 날아도 자연스럽다
      const x = from.x + (m.pos.x - from.x) * k;
      const z = from.y + (m.pos.y - from.y) * k;
      if (landed && v.landedAt < 0) v.landedAt = tickF;
      const since = v.landedAt >= 0 ? (tickF - v.landedAt) / 30 : 0;
      // 착지 순간 살짝 눌렸다 펴진다
      const squash = landed ? Math.max(0, 1 - since / 0.18) : 0;
      v.bomb.position.set(x - m.pos.x, landed ? 0 : Math.sin(Math.PI * k) * ARC_H, z - m.pos.y);
      v.bomb.scale.set(1 + 0.25 * squash, 1 - 0.3 * squash, 1 + 0.25 * squash);
      v.bomb.rotation.y += dt * (landed ? 0 : 9);
      // 남은 시간에 따라 깜빡임 속도: 경고 구간 시작 2회/초 → 0초 10회/초(경고 구간은 유지 시간의 마지막 절반)
      const remain = Math.max(0, (m.expireTick - tickF) / 30);
      const blinkSec = Math.max(0.2, ((m.expireTick - m.landTick) / 30) * BLINK_FRACTION);
      const speed = landed ? 2 + 8 * (1 - Math.min(1, remain / blinkSec)) : 0;
      v.phase += dt * speed * Math.PI * 2;
      const on = landed ? Math.sin(v.phase) > -0.1 : false;
      v.lampMat.color.set(on ? '#ffffff' : v.color);
      v.lamp.scale.setScalar(on ? 1.5 : 1);
      // 접촉 원: 가동 전에는 옅은 착지 표시만, 가동하면 진하게
      v.discMat.opacity = landed ? (on ? 0.2 : 0.12) : 0.05;
      v.ringMat.opacity = landed ? (on ? 0.95 : 0.7) : 0.25;
      // 맥동 링: 가동 중 1.2초마다 가운데에서 가장자리로 퍼진다
      if (landed) {
        const q = (since * 0.85) % 1;
        v.pulse.scale.setScalar(Math.max(0.05, m.radius * q));
        v.pulseMat.opacity = 0.5 * (1 - q);
      } else v.pulseMat.opacity = 0;
    }
  }

  // ───────────── 폭발 ─────────────

  private flash(at: Vec2, y: number, size: number, color: string, dur: number, grow = 1.8) {
    const mat = this.basic(color, 0.9);
    const m = new THREE.Mesh(this.sphere, mat);
    m.position.set(at.x, y, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(size * (0.4 + grow * easeOut(k)));
      mat.opacity = 0.9 * (1 - k);
    }, () => mat.dispose());
  }

  private ring(at: Vec2, radius: number, color: string, dur: number, startK = 0.25, thin = false, opacity = 0.9) {
    const mat = this.basic(color, opacity);
    const m = new THREE.Mesh(thin ? this.thinRingGeo : this.ringGeo, mat);
    m.position.set(at.x, 0.06, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(Math.max(0.05, radius * (startK + (1 - startK) * easeOut(k))));
      mat.opacity = opacity * (1 - k);
    }, () => mat.dispose());
  }

  private smoke(at: Vec2, y: number, size: number, color: string, dur: number, rise: number, opacity: number, drift: Vec2) {
    const mat = this.basic(color, opacity);
    const m = new THREE.Mesh(this.sphere, mat);
    m.position.set(at.x, y, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(size * (0.5 + easeOut(k)));
      m.position.set(at.x + drift.x * k, y + rise * k, at.y + drift.y * k);
      mat.opacity = opacity * (1 - k);
    }, () => mat.dispose());
  }

  /** 불똥(작은 상자) 방사: 중심에서 사방으로 튀고 중력으로 떨어진다 */
  private sparks(at: Vec2, n: number, power: number, colors: string[], size = 0.07, dur = 0.5) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
      const sp = power * (0.55 + Math.random() * 0.6);
      const up = 1.4 + Math.random() * 1.8;
      const mat = this.basic(colors[i % colors.length]!, 1);
      const m = new THREE.Mesh(this.box, mat);
      m.scale.setScalar(size * (0.7 + Math.random() * 0.8));
      m.position.set(at.x, 0.25, at.y);
      const vx = Math.cos(a) * sp;
      const vz = Math.sin(a) * sp;
      this.add(m, dur * (0.8 + Math.random() * 0.5), (k) => {
        const t = k * dur;
        m.position.set(at.x + vx * t, Math.max(0.03, 0.25 + up * t - 4.5 * t * t), at.y + vz * t);
        m.rotation.set(t * 9, t * 7, 0);
        mat.opacity = 1 - k * k;
      }, () => mat.dispose());
    }
  }

  /** 5초 소멸(피해 없음) 또는 접촉 폭발. color = 폭탄 팀 색(보는 사람 기준), team 색 링은 폭발 쪽만 쓴다 */
  mineBlast(pos: Vec2, auto: boolean, radius: number, color: string) {
    if (auto) {
      // 피해 없는 소멸: 작은 회색 연기 + 몇 개의 불똥, 가는 링 하나
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        this.smoke(pos, 0.3, 0.2 + Math.random() * 0.1, '#9aa0ad', 0.55, 0.5, 0.5, { x: Math.cos(a) * 0.25, y: Math.sin(a) * 0.25 });
      }
      this.sparks(pos, 6, 1.2, ['#ffd24a', '#c9ccd2'], 0.05, 0.4);
      this.ring(pos, radius, color, 0.35, 0.3, true, 0.5);
      return;
    }
    // 접촉 폭발: 불덩이 + 흰 번쩍 + 충격 링(팀 색) + 불꽃 + 연기
    // 연출 크기는 판정 반경(radius = 데이터 blastRadius = 접촉 반지름)에 맞춘다: 링 최대 = radius, 불덩이·불꽃·연기도 비례
    const r = radius;
    const k = r / 1.2;
    this.flash(pos, 0.45, 0.35 * k, '#fff6c8', 0.14, 2.2);
    this.flash(pos, 0.45, 0.4 * k, '#ff9a2a', 0.34, 2.8);
    this.ring(pos, r, color, 0.4, 0.2);
    this.ring(pos, r * 0.7, '#ffffff', 0.28, 0.2, true, 0.8);
    this.sparks(pos, 12, 3.2 * Math.max(0.5, k), ['#ffd24a', '#ff7a2a', '#ffffff'], 0.08, 0.55);
    this.smoke(pos, 0.4, 0.38 * Math.max(0.5, k), '#5b6070', 0.7, 0.8, 0.55, { x: 0.1, y: -0.1 });
    this.shake(0.07, 0.16);
  }

  /** 시한폭탄 머리 폭발(반경 1.5): 더 큰 불덩이·충격 링·넉백 방사 선·불꽃·연기 */
  headBlast(pos: Vec2, radius: number, color: string) {
    this.flash(pos, 0.5, 0.5, '#fff6c8', 0.18, 2.4);
    this.flash(pos, 0.5, 0.55, '#ff9a2a', 0.45, 2.6);
    this.flash(pos, 0.55, 0.45, '#ff4d3d', 0.55, 2.0);
    this.ring(pos, radius * 1.15, color, 0.5, 0.15);
    this.ring(pos, radius * 0.8, '#ffffff', 0.34, 0.15, true, 0.9);
    this.ring(pos, radius * 1.5, '#ffd24a', 0.6, 0.3, true, 0.6);
    // 넉백 방사 선: 바깥으로 뻗는 가는 줄 12개
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const mat = this.basic(color, 0.85);
      const m = new THREE.Mesh(this.box, mat);
      m.position.set(pos.x, 0.08, pos.y);
      m.rotation.y = -a;
      this.add(m, 0.4, (k) => {
        const d = radius * (0.35 + 1.0 * easeOut(k));
        m.scale.set(0.5 * (1 - k * 0.6), 0.04, 0.07);
        m.position.set(pos.x + Math.cos(a) * d, 0.08, pos.y + Math.sin(a) * d);
        mat.opacity = 0.85 * (1 - k);
      }, () => mat.dispose());
    }
    this.sparks(pos, 22, 4.6, ['#ffd24a', '#ff7a2a', '#ffffff', '#ff4d3d'], 0.1, 0.7);
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke(pos, 0.4, 0.45 + Math.random() * 0.2, i % 2 ? '#5b6070' : '#3d4654', 0.9, 1.0, 0.6, { x: Math.cos(a) * 0.7, y: Math.sin(a) * 0.7 });
    }
    this.shake(0.16, 0.3);
  }

  /** 머리가 적에게 부서졌다: 터지지 않고 김만 빠지는 불발(회색 연기 + 몇 개의 부품 조각) */
  headKilled(pos: Vec2) {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke(pos, 0.35, 0.28 + Math.random() * 0.1, '#8b91a0', 0.8, 0.7, 0.55, { x: Math.cos(a) * 0.35, y: Math.sin(a) * 0.35 });
    }
    this.sparks(pos, 9, 1.8, ['#c9ccd2', '#3d4654', '#ffd24a'], 0.07, 0.55);
    this.ring(pos, 0.7, '#9aa0ad', 0.35, 0.3, true, 0.5);
  }

  /** 머리를 던진 자리: 작은 팝(번쩍 + 링) */
  headThrown(pos: Vec2, color: string) {
    this.flash(pos, 0.45, 0.22, '#fff6c8', 0.16, 1.6);
    this.ring(pos, 0.9, color, 0.3, 0.25, true, 0.7);
    this.sparks(pos, 6, 1.6, ['#ffd24a', '#ffffff'], 0.05, 0.35);
  }

  /** 머리가 몸에 다시 돋을 때: 몸 위치에 작은 번쩍 + 별 조각 */
  regrow(pos: Vec2) {
    this.flash(pos, 0.9, 0.18, '#ffffff', 0.2, 2);
    this.sparks(pos, 6, 1.4, ['#ffd24a', '#ffffff'], 0.05, 0.4);
  }
}
