import * as THREE from 'three';
import type { Trap, Vec2 } from '../../game/types';
import { getFighter } from '../../data/fighters';

/**
 * SNARE(정글 사냥꾼)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다(이미지 파일 없음).
 * - 화살: 가늘고 긴 막대 + 촉 + 깃 + 꼬리 줄기(탄환 색 규칙: 막대·꼬리는 팀 색 = 우리 파랑 / 상대 빨강), 발사 순간 잎 조각이 튀는 머즐
 * - 덫(docs/15 §4·§6): 소유 팀(소유자·아군)에게는 가동 전·후 모두 옅게 은신한 반투명 원으로 보이고,
 *   적 팀에게는 덫이 목록에 오더라도(서버가 깜빡이는 것만 보낸다) armed 상태는 아무것도 그리지 않는다.
 *   깜빡이는(blinking) 덫은 모두에게 경고 빛이 세 번 깜빡이고(상태 기반: blinkStartTick부터 5틱 간격), 폭발 범위 링이 같이 반짝인다.
 *   폭발(trapBlast)은 먼지·잎 조각·충격 링. 덫이 그냥 사라질 때(새 설치로 교체 등)는 아무 흔적도 남기지 않는다.
 * 적에게 보이는 단서는 깜빡임뿐이다: 설치 이펙트(trapPlaced)는 소유 팀에게만 그린다.
 */

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

/** 덫 하나의 화면 개체 */
interface TrapView {
  group: THREE.Group;
  disc: THREE.Mesh;
  ring: THREE.Mesh;
  glow: THREE.Mesh;
  blast: THREE.Mesh;
  blastRing: THREE.Mesh;
  mats: THREE.MeshBasicMaterial[];
  trap: Trap;
  mine: boolean;
  /** 가동 순간 번쩍임 시작 시각(초, t 기준). 아직 안 켜졌으면 -1 */
  armedAt: number;
}


/** 몸 반지름(피해 범위는 폭발 반지름 + 대상 몸 반지름까지 닿는다) */
const BODY_REACH = 0.4;
/** 덫 폭발이 실제로 닿는 반지름: 데이터 blastRadius + 대상 몸 반지름(2.4.1: 1.0 + 0.4 = 1.4). 경고 링·폭발 링이 같은 크기 */
export const trapReach = (blastRadius = getFighter('snare').super.trap!.blastRadius) => blastRadius + BODY_REACH;
/** 화살 모델의 촉 끝(몸통 로컬 x)과 기준 판정 반지름(battleView가 p.radius / 이 값으로 굵기를 맞춘다) */
export const ARROW_TIP = 0.59;
export const ARROW_HIT_R = 0.18;
const TICKS_PER_BLINK = 5;

const DUST = '#cdbf9a';
const LEAF_COLORS = ['#3f7d3a', '#7fd24a', '#b6ec6e', '#2c5a2a'];
const WARM = '#ffd06b';

const easeOut = (k: number) => 1 - Math.pow(1 - k, 2);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export class SnareFx {
  private effects: Fx[] = [];
  private readonly traps = new Map<number, TrapView>();
  private readonly sphere = new THREE.SphereGeometry(1, 12, 9);
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly tetra = new THREE.TetrahedronGeometry(1, 0);
  private readonly ringGeo = new THREE.RingGeometry(0.88, 1, 56).rotateX(-Math.PI / 2);
  private readonly thinRingGeo = new THREE.RingGeometry(0.95, 1, 56).rotateX(-Math.PI / 2);
  private readonly discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);

  constructor(private readonly scene: THREE.Scene) {}

  /** 눈앞의 이펙트·덫 수(테스트가 정지 화면에 이펙트가 떠 있는지 확인한다) */
  get active(): number {
    return this.effects.length;
  }

  /** 지금 화면에 그려지는(보이는) 덫 수 */
  get visibleTraps(): number {
    let n = 0;
    for (const v of this.traps.values()) if (v.group.visible) n++;
    return n;
  }

  /** 테스트용: 덫 화면 개체 목록 */
  get trapViews(): readonly { id: number; visible: boolean; state: string; mine: boolean }[] {
    return [...this.traps].map(([id, v]) => ({ id, visible: v.group.visible, state: v.trap.state, mine: v.mine }));
  }

  private basic(color: string, opacity = 1, doubleSide = false) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, ...(doubleSide ? { side: THREE.DoubleSide } : {}) });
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
    for (const v of this.traps.values()) this.removeTrap(v);
    this.traps.clear();
    for (const g of [this.sphere, this.box, this.tetra, this.ringGeo, this.thinRingGeo, this.discGeo]) g.dispose();
  }

  // ───────────── 공통 조각 ─────────────

  private groundRing(at: Vec2, radius: number, color: string, dur: number, startK = 0.3, y = 0.07, thin = false) {
    const mat = this.basic(color, 0.9, true);
    const m = new THREE.Mesh(thin ? this.thinRingGeo : this.ringGeo, mat);
    m.position.set(at.x, y, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(Math.max(0.05, radius * (startK + (1 - startK) * easeOut(k))));
      mat.opacity = 0.9 * (1 - k);
    }, () => mat.dispose());
  }

  private puff(x: number, y: number, z: number, size: number, color: string, dur = 0.5, rise = 0.4, opacity = 0.55, drift?: Vec2) {
    const mat = this.basic(color, opacity);
    const m = new THREE.Mesh(this.sphere, mat);
    m.position.set(x, y, z);
    this.add(m, dur, (k) => {
      m.scale.setScalar(size * (0.5 + k * 1.1));
      m.position.set(x + (drift?.x ?? 0) * easeOut(k), y + k * rise, z + (drift?.y ?? 0) * easeOut(k));
      mat.opacity = opacity * (1 - k) * (1 - k * 0.3);
    }, () => mat.dispose());
  }

  /** 잎 조각(납작한 마름모 모양 정사면체): 사방으로 튀고 돌며 떨어진다 */
  private leaves(at: Vec2, n: number, opts: { speed: number; up: number; size: number; y?: number; dur?: number; spread?: [number, number]; colors?: string[] }) {
    const group = new THREE.Group();
    const cols = opts.colors ?? LEAF_COLORS;
    const mats = cols.map((c) => this.basic(c, 1, true));
    const parts: { m: THREE.Mesh; vx: number; vy: number; vz: number; s: number; rx: number; rz: number }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.tetra, mats[i % mats.length]!);
      const a = opts.spread ? opts.spread[0] + (opts.spread[1] - opts.spread[0]) * ((i + 0.5) / n) : (i / n) * Math.PI * 2 + i * 0.7;
      const sp = opts.speed * (0.5 + 0.5 * (((i * 37) % 10) / 10));
      const s = opts.size * (0.6 + 0.6 * (((i * 53) % 10) / 10));
      m.scale.set(s * 1.6, s * 0.35, s);
      parts.push({ m, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: opts.up * (0.6 + 0.4 * (((i * 29) % 10) / 10)), s, rx: 5 + (i % 4), rz: 4 + (i % 3) });
      group.add(m);
    }
    const y0 = opts.y ?? 0.3;
    group.position.set(at.x, y0, at.y);
    const dur = opts.dur ?? 0.6;
    this.add(group, dur, (k) => {
      const t = k * dur;
      for (const p of parts) {
        p.m.position.set(p.vx * t, Math.max(-y0 + 0.03, p.vy * t - 6 * t * t), p.vz * t);
        p.m.rotation.set(t * p.rx, t * 6, t * p.rz);
        p.m.scale.set(p.s * 1.6 * (1 - k * 0.5), p.s * 0.35, p.s * (1 - k * 0.5));
      }
    }, () => {
      for (const m of mats) m.dispose();
    });
  }

  // ───────────── 화살 ─────────────

  /** 화살 탄: 로컬 +x가 진행 방향. 막대 + 꼬리 줄기는 팀 색, 촉은 밝은 은색, 깃은 팀 색 + 흰색 */
  buildArrow(teamColor: string): THREE.Group {
    const g = new THREE.Group();
    // 화살 촉이 판정 원(반지름 = Projectile.radius)의 앞 가장자리에 오도록 몸통을 뒤로 민다: 벽·적에 닿는 순간 촉이 닿는다
    const body = new THREE.Group();
    body.name = 'arrowBody';
    body.position.x = -(ARROW_TIP - ARROW_HIT_R);
    g.add(body);
    const mats: THREE.Material[] = [];
    const M = <T extends THREE.MeshBasicMaterial>(m: T) => (mats.push(m), m);
    const shaftMat = M(this.basic(teamColor, 1));
    const glowMat = M(this.basic(teamColor, 0.28));
    const whiteMat = M(this.basic('#ffffff', 0.95));
    const headMat = M(this.basic('#f2f6ff', 1));
    const shaft = new THREE.Mesh(this.box, shaftMat);
    shaft.scale.set(0.8, 0.075, 0.075);
    shaft.position.x = -0.04;
    const glow = new THREE.Mesh(this.box, glowMat);
    glow.scale.set(0.86, ARROW_HIT_R * 2, ARROW_HIT_R * 2); // 보이는 굵기 = 맞히는 지름(p.radius에 맞춰 늘어난다)
    glow.position.x = -0.04;
    const core = new THREE.Mesh(this.box, whiteMat);
    core.scale.set(0.6, 0.016, 0.016);
    core.position.x = -0.06;
    body.add(glow, shaft, core);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 6).rotateZ(-Math.PI / 2), headMat);
    head.position.x = 0.46;
    body.add(head);
    // 깃: 꼬리 쪽 십자 판 2장(팀 색 / 흰색)
    for (let i = 0; i < 2; i++) {
      const f = new THREE.Mesh(this.box, M(this.basic(i === 0 ? teamColor : '#ffffff', 0.9)));
      f.scale.set(0.2, 0.014, 0.12);
      f.position.x = -0.36;
      f.rotation.x = (i * Math.PI) / 2 + Math.PI / 4;
      body.add(f);
    }
    // 꼬리 줄기: 점점 옅어지는 얇은 띠 3개
    for (let i = 0; i < 3; i++) {
      const t = new THREE.Mesh(this.box, M(this.basic(teamColor, 0.34 - i * 0.1)));
      t.scale.set(0.34, 0.045 - i * 0.01, 0.045 - i * 0.01);
      t.position.x = -0.55 - i * 0.3;
      body.add(t);
    }
    g.userData.dispose = () => {
      head.geometry.dispose();
      for (const m of mats) m.dispose();
    };
    return g;
  }

  /** 발사 순간: 활시위를 놓는 번쩍임(흰 줄기 + 팀 색 링) + 앞으로 튀는 잎 조각 */
  muzzle(at: Vec2, dir: number, color: string) {
    const g = new THREE.Group();
    g.position.set(at.x, 0.6, at.y);
    g.rotation.y = -dir;
    const mat = this.basic('#ffffff', 0.95);
    const halo = this.basic(color, 0.6);
    const streak = new THREE.Mesh(this.box, mat);
    const glow = new THREE.Mesh(this.box, halo);
    g.add(glow, streak);
    this.add(g, 0.16, (k) => {
      const len = 0.5 + 1.2 * easeOut(k);
      streak.scale.set(len, 0.035 * (1 - k), 0.035 * (1 - k));
      streak.position.x = len / 2 - 0.2;
      glow.scale.set(len * 0.9, 0.16 * (1 - k * 0.6), 0.16 * (1 - k * 0.6));
      glow.position.x = len * 0.45 - 0.2;
      mat.opacity = 0.95 * (1 - k);
      halo.opacity = 0.6 * (1 - k);
    }, () => (mat.dispose(), halo.dispose()));
    this.leaves({ x: at.x + Math.cos(dir) * 0.15, y: at.y + Math.sin(dir) * 0.15 }, 4, { speed: 2.2, up: 1.1, size: 0.05, y: 0.55, dur: 0.35, spread: [dir - 0.6, dir + 0.6] });
  }

  /** 화살이 맞았거나 벽에 박힌 자리: 작은 팀 색 링 + 잎·불꽃 몇 조각(벽이면 먼지) */
  arrowHit(at: Vec2, color: string, wall: boolean) {
    this.groundRing(at, 0.5, color, 0.22, 0.3, 0.1, true);
    this.leaves(at, wall ? 3 : 5, { speed: 2.6, up: 1.6, size: 0.05, y: 0.5, dur: 0.35, colors: wall ? ['#d9c7a0', '#a98f63'] : ['#ffffff', color, '#b6ec6e'] });
    if (wall) this.puff(at.x, 0.4, at.y, 0.14, DUST, 0.35, 0.25, 0.45);
  }

  // ───────────── 덫 ─────────────

  /**
   * 덫 목록을 화면과 맞춘다(없어진 덫은 흔적 없이 지운다). 적 팀의 가동 전·가동된(armed) 덫은 그리지 않는다(서버가 안 보내지만 한 번 더 막는다).
   * 오프라인(fakeSession)은 모든 덫이 목록에 오므로 이 필터가 실제로 쓰인다.
   */
  syncTraps(list: readonly Trap[], myTeam: number, teamColor: (team: number) => string): Trap[] {
    const seen = new Set<number>();
    const fresh: Trap[] = [];
    for (const t of list) {
      seen.add(t.id);
      let v = this.traps.get(t.id);
      if (!v) {
        v = this.buildTrap(t, t.team === myTeam, teamColor(t.team));
        this.traps.set(t.id, v);
        fresh.push(t);
      }
      v.trap = t;
      v.mine = t.team === myTeam;
    }
    for (const [id, v] of this.traps) {
      if (seen.has(id)) continue;
      this.removeTrap(v);
      this.traps.delete(id);
    }
    return fresh;
  }

  private buildTrap(t: Trap, mine: boolean, teamColor: string): TrapView {
    const group = new THREE.Group();
    group.position.set(t.pos.x, 0.05, t.pos.y);
    const R = t.radius;
    const mats: THREE.MeshBasicMaterial[] = [];
    const M = (m: THREE.MeshBasicMaterial) => (mats.push(m), m);
    // 옅은 은신 원: 바닥색에 섞이는 연한 풀빛 원판 + 얇은 테두리 + 안쪽 작은 잎 표식
    const disc = new THREE.Mesh(this.discGeo, M(this.basic('#d4efc8', 0.2, true)));
    disc.scale.setScalar(R);
    const ring = new THREE.Mesh(this.thinRingGeo, M(this.basic('#e6f7d8', 0.4, true)));
    ring.scale.setScalar(R);
    ring.position.y = 0.002;
    // 깜빡일 때의 경고 빛(따뜻한 원판)과 폭발 범위(원판 + 팀 색 링)
    const glow = new THREE.Mesh(this.discGeo, M(this.basic(WARM, 0, true)));
    glow.scale.setScalar(R);
    glow.position.y = 0.004;
    const blast = new THREE.Mesh(this.discGeo, M(this.basic('#ff9a3c', 0, true)));
    blast.scale.setScalar(trapReach());
    blast.position.y = -0.01;
    const blastRing = new THREE.Mesh(this.thinRingGeo, M(this.basic(teamColor, 0, true)));
    blastRing.scale.setScalar(trapReach());
    blastRing.position.y = 0.006;
    group.add(blast, disc, ring, glow, blastRing);
    // 안쪽 표식: 가운데 점 + 십자 흔적(덫의 판정 중심)
    const dot = new THREE.Mesh(this.discGeo, M(this.basic('#f3ffe6', 0.35, true)));
    dot.scale.setScalar(R * 0.16);
    dot.position.y = 0.003;
    group.add(dot);
    this.scene.add(group);
    return { group, disc, ring, glow, blast, blastRing, mats, trap: t, mine, armedAt: -1 };
  }

  private removeTrap(v: TrapView) {
    v.group.removeFromParent();
    for (const m of v.mats) m.dispose();
  }

  /** 매 프레임: 가동 전·후 은신 원(소유 팀) / 깜빡임(모두) / 적에게 안 보임 */
  update(tickF: number, t: number) {
    for (const v of this.traps.values()) {
      const tr = v.trap;
      const mats = v.mats;
      // mats: [disc, ring, glow, blast, blastRing, dot]
      const [mDisc, mRing, mGlow, mBlast, mBlastRing, mDot] = mats as [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
      const R = tr.radius;
      if (tr.state === 'blinking') {
        v.group.visible = true;
        const el = Math.max(0, (tickF - (tr.blinkStartTick ?? tickF)) / TICKS_PER_BLINK);
        const frac = el - Math.floor(el);
        const on = el < 3;
        // 한 번 깜빡일 때마다 빛이 확 켜졌다 꺼진다(구간의 앞 70%)
        const flash = on && frac < 0.7 ? Math.sin(Math.PI * (frac / 0.7)) : 0;
        mGlow.opacity = 0.85 * flash;
        v.glow.scale.setScalar(R * (1 + 0.5 * flash));
        mDisc.opacity = 0.3 + 0.3 * flash;
        mRing.opacity = 0.55 + 0.45 * flash;
        mDot.opacity = 0.35 + 0.5 * flash;
        // 폭발 범위: 깜빡임 동안 옅게 깔려 있다가 깜빡일 때 진해진다(팀 색 테두리)
        mBlast.opacity = 0.08 + 0.2 * flash;
        mBlastRing.opacity = 0.35 + 0.6 * flash;
        continue;
      }
      // 대기(armed): 설치 직후 1초는 적·아군 모두 또렷하게, 이어 0.5초 동안 페이드. 이후 적에게는 안 그리고 아군은 옅은 은신 표시
      const k = tickF <= tr.revealUntilTick ? 1 : tickF >= tr.fadeUntilTick ? 0 : 1 - (tickF - tr.revealUntilTick) / Math.max(1, tr.fadeUntilTick - tr.revealUntilTick);
      if (!v.mine && k <= 0) {
        v.group.visible = false;
        continue;
      }
      v.group.visible = true;
      mGlow.opacity = 0;
      mBlast.opacity = 0;
      mBlastRing.opacity = 0;
      const armed = tickF >= tr.armTick;
      if (armed && v.armedAt < 0) v.armedAt = t;
      const pop = armed && v.mine ? clamp01(1 - (t - v.armedAt) / 0.35) : 0;
      const shimmer = 0.85 + 0.15 * Math.sin(t * 2.4 + tr.id);
      const base = armed || k > 0 ? 1 : 0.5;
      // 옅은 은신(아군 평상시) ↔ 또렷한 공개(k)
      const sub = { disc: 0.17 * shimmer + 0.25 * pop, ring: 0.34 * shimmer + 0.4 * pop, dot: 0.3 + 0.3 * pop };
      const bright = { disc: 0.6, ring: 1, dot: 0.9 };
      const mix = (lo: number, hi: number) => (v.mine ? lo + (hi - lo) * k : hi * k);
      mDisc.opacity = mix(sub.disc, bright.disc) * base;
      mRing.opacity = mix(sub.ring, bright.ring) * base;
      mDot.opacity = mix(sub.dot, bright.dot) * base;
      v.ring.scale.setScalar(R * (1 + 0.12 * pop));
    }
  }

  /** 덫이 처음 보일 때(공개 구간 안): 설치 자리에 먼지와 잎이 살짝 일고 옅은 원이 스며든다 */
  trapPlaced(spots: readonly Vec2[]) {
    for (const s of spots) {
      this.groundRing(s, 0.8, '#d4efc8', 0.4, 0.4, 0.08, true);
      this.leaves(s, 4, { speed: 1.2, up: 1.4, size: 0.05, y: 0.15, dur: 0.45 });
      this.puff(s.x, 0.1, s.y, 0.16, DUST, 0.45, 0.25, 0.4);
    }
  }

  /** 깜빡일 때마다(step 1~3) 덫 중심에서 팀 색 링이 작게 퍼진다 */
  trapBlink(at: Vec2, step: number, teamColor: string) {
    this.groundRing(at, 0.95 + step * 0.1, teamColor, 0.22, 0.5, 0.09, true);
  }

  /** 폭발: 충격 링(반지름 = radius) + 바닥 번쩍임 + 먼지 고리 + 잎 조각 */
  trapBlast(at: Vec2, blastRadius: number, teamColor: string) {
    const radius = trapReach(blastRadius);
    this.groundRing(at, radius, teamColor, 0.4, 0.15, 0.1);
    this.groundRing(at, radius * 0.7, '#ffffff', 0.28, 0.1, 0.11, true);
    // 바닥 번쩍임(원판)
    const fm = this.basic('#ffb347', 0.75, true);
    const flash = new THREE.Mesh(this.discGeo, fm);
    flash.position.set(at.x, 0.06, at.y);
    this.add(flash, 0.3, (k) => {
      flash.scale.setScalar(radius * (0.5 + 0.5 * easeOut(k)));
      fm.opacity = 0.75 * (1 - k) * (1 - k);
    }, () => fm.dispose());
    // 먼지: 폭발 반지름 안쪽 둘레에서 바깥·위로 피어오른다
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.3;
      const r0 = radius * 0.45;
      this.puff(at.x + Math.cos(a) * r0, 0.2, at.y + Math.sin(a) * r0, 0.3 + (i % 3) * 0.06, i % 2 ? DUST : '#a98f63', 0.65, 0.6, 0.55, { x: Math.cos(a) * radius * 0.45, y: Math.sin(a) * radius * 0.45 });
    }
    // 잎 조각
    this.leaves(at, 16, { speed: 3.4, up: 4.4, size: 0.1, y: 0.25, dur: 0.8 });
    this.leaves(at, 8, { speed: 2.2, up: 3.2, size: 0.07, y: 0.25, dur: 0.7, colors: [DUST, '#a98f63'] });
  }
}
