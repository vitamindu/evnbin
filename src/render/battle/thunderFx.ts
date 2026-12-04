import * as THREE from 'three';
import type { Vec2 } from '../../game/types';
import type { FirePool } from './newFighterFx';

/**
 * 번개 테마 코드 이펙트(ORBIT ZEUS 스킨 전용, `SkinEffects.theme === 'thunder'`). 이미지 파일 없이 도형·재질만 쓴다(모두 오리지널).
 * - 번개창(기본 공격 로켓 대신): 앞이 뾰족한 발광 창 + 뒤로 지글거리는 지그재그 번개 줄기
 * - 전기장(Zone.fire 불길 구역 대신): 판정 반경과 같은 지름의 원, 안에서 번개가 튄다. 테두리는 팀 색
 * - 번개 폭발(포격 낙하·창 적중): 하늘에서 내리꽂는 번개 + 바닥으로 퍼지는 번개 가지 + 팀 색 링
 * - 낙하 표식 번개 문양, 피격 번개 불꽃
 * 탄환·폭탄 색 규칙: 색은 호출하는 쪽이 넘기는 팀 색(우리 파랑 / 상대 빨강)을 밝게 한 것 + 흰 코어. 노랑·보라 등 다른 색조는 쓰지 않는다.
 * 성능: 지오메트리(구·원뿔·링·원판·번개 인덱스)는 모두 공유하고, 재질은 (색, 불투명도)별로 캐시한다. 번개 줄기는 꼭짓점 24개짜리 리본이다.
 */

const SEG = 9;
const WHITE = new THREE.Color('#ffffff');
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** 팀 색을 흰색 쪽으로 섞은 밝은 색 */
function lighten(teamColor: string, k: number): string {
  return `#${new THREE.Color(teamColor).lerp(WHITE, k).getHexString()}`;
}

/** 지그재그 번개 줄기: +x 방향으로 뻗는 십자 리본(y·z 두 장이라 어느 방향에서 봐도 보인다). reshape로 모양을 다시 굴린다 */
class Bolt {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array((SEG + 1) * 4 * 3);
  private readonly attr: THREE.BufferAttribute;

  constructor(index: THREE.BufferAttribute, mat: THREE.Material) {
    const geo = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.attr);
    geo.setIndex(index);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.reshape(1, 0, 0.05);
  }

  /** length: 길이, amp: 옆으로 꺾이는 폭, width: 굵기(끝으로 갈수록 가늘어진다) */
  reshape(length: number, amp: number, width: number, taper = 0.3) {
    const p = this.pos;
    for (let i = 0; i <= SEG; i++) {
      const f = i / SEG;
      const a = i === 0 || i === SEG ? 0 : amp * (0.45 + 0.55 * Math.random());
      const y = (Math.random() * 2 - 1) * a;
      const z = (Math.random() * 2 - 1) * a;
      const x = length * f;
      const w = width * (1 - (1 - taper) * f);
      const o = i * 12;
      p[o] = x; p[o + 1] = y + w; p[o + 2] = z;
      p[o + 3] = x; p[o + 4] = y - w; p[o + 5] = z;
      p[o + 6] = x; p[o + 7] = y; p[o + 8] = z + w;
      p[o + 9] = x; p[o + 10] = y; p[o + 11] = z - w;
    }
    this.attr.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
  }
}

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number, dt: number): void;
  dispose(): void;
}

export class ThunderFx {
  private effects: Fx[] = [];
  private readonly sphere = new THREE.SphereGeometry(1, 12, 8);
  private readonly cone = new THREE.ConeGeometry(1, 1, 6).rotateZ(-Math.PI / 2); // 뾰족한 끝이 +x
  private readonly shaft = new THREE.CylinderGeometry(1, 1, 1, 6).rotateZ(Math.PI / 2); // 길이가 x축
  private readonly tetra = new THREE.TetrahedronGeometry(1, 0);
  private readonly ringGeo = new THREE.RingGeometry(0.8, 1, 48).rotateX(-Math.PI / 2);
  private readonly discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private readonly glyphGeo: THREE.ShapeGeometry;
  private readonly index: THREE.BufferAttribute;
  private readonly mats = new Map<string, THREE.MeshBasicMaterial>();

  constructor(private readonly scene: THREE.Scene) {
    const idx: number[] = [];
    for (let i = 0; i < SEG; i++) {
      const a = i * 4;
      const b = a + 4;
      idx.push(a, a + 1, b, a + 1, b + 1, b, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
    }
    this.index = new THREE.BufferAttribute(new Uint16Array(idx), 1);
    // 번개 문양(낙하 표식 가운데): 위가 -z(화면 위)를 향하는 지그재그 다각형
    const sh = new THREE.Shape();
    const pts: [number, number][] = [[0.2, 1], [-0.45, -0.1], [-0.05, -0.1], [-0.2, -1], [0.45, 0.15], [0.05, 0.15], [0.35, 1]];
    sh.moveTo(pts[0]![0], pts[0]![1]);
    for (const [x, y] of pts.slice(1)) sh.lineTo(x, y);
    sh.closePath();
    this.glyphGeo = new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2);
  }

  // ───────────── 공통 ─────────────

  private mat(color: string, opacity = 1): THREE.MeshBasicMaterial {
    const key = `${color}|${opacity}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
      this.mats.set(key, m);
    }
    return m;
  }

  private bolt(color: string, opacity = 1): Bolt {
    const b = new Bolt(this.index, this.mat(color, opacity));
    b.mesh.renderOrder = 4;
    return b;
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number, dt: number) => void, dispose: () => void = () => {}) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  frame(dt: number) {
    this.effects = this.effects.filter((e) => {
      e.age += dt;
      const k = Math.min(1, e.age / e.dur);
      e.step(k, dt);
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
    for (const g of [this.sphere, this.cone, this.shaft, this.tetra, this.ringGeo, this.discGeo, this.glyphGeo]) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    this.mats.clear();
  }

  /** 바닥에 깔리며 커지는 링 */
  private ring(at: Vec2, radius: number, color: string, dur: number, startK = 0.25, y = 0.09) {
    const m = new THREE.Mesh(this.ringGeo, this.mat(color, 0.9));
    m.position.set(at.x, y, at.y);
    m.renderOrder = 3;
    this.add(m, dur, (k) => m.scale.setScalar(Math.max(0.05, radius * (startK + (1 - startK) * (1 - Math.pow(1 - k, 2)))) * (1 - k * 0.15)));
  }

  /** 빛나는 구(번쩍임): 부풀었다 사라진다 */
  private flash(at: Vec2, y: number, radius: number, dur: number, color: string) {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(this.sphere, this.mat(color, 0.55));
    const core = new THREE.Mesh(this.sphere, this.mat('#ffffff', 0.95));
    outer.renderOrder = core.renderOrder = 4;
    g.add(outer, core);
    g.position.set(at.x, y, at.y);
    this.add(g, dur, (k) => {
      outer.scale.setScalar(radius * (0.4 + 0.6 * (1 - Math.pow(1 - k, 3))) * (1 - k * k));
      core.scale.setScalar(radius * 0.5 * (1 - k));
    });
  }

  /** 튀는 번개 불꽃 조각(흰색·팀 색 밝은색) */
  private sparks(at: Vec2, n: number, speed: number, up: number, size: number, y: number, dur: number, color: string) {
    const g = new THREE.Group();
    const parts: { m: THREE.Mesh; vx: number; vy: number; vz: number; s: number }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.tetra, this.mat(i % 2 ? '#ffffff' : color, 1));
      const a = (i / n) * Math.PI * 2 + i * 0.9;
      const sp = speed * (0.5 + 0.5 * (((i * 37) % 10) / 10));
      const s = size * (0.6 + 0.6 * (((i * 53) % 10) / 10));
      m.scale.setScalar(s);
      m.renderOrder = 4;
      parts.push({ m, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: up * (0.5 + 0.5 * (((i * 29) % 10) / 10)), s });
      g.add(m);
    }
    g.position.set(at.x, y, at.y);
    this.add(g, dur, (k) => {
      const t = k * dur;
      for (const p of parts) {
        p.m.position.set(p.vx * t, Math.max(-y + 0.05, p.vy * t - 9 * t * t), p.vz * t);
        p.m.rotation.set(t * 9, t * 7, 0);
        p.m.scale.setScalar(p.s * (1 - k * k));
      }
    });
  }

  /** 지정한 방향으로 뻗는 번개 가지 여러 개(흰 코어 + 팀 색 굵은 줄기). 짧은 시간 동안 다시 굴려 지글거린다 */
  private burst(at: Vec2, y: number, n: number, length: number, color: string, dur: number, opts: { flat?: boolean; width?: number } = {}) {
    const g = new THREE.Group();
    g.position.set(at.x, y, at.y);
    const width = opts.width ?? 0.05;
    const arms: { core: Bolt; glow: Bolt; pivot: THREE.Group; len: number }[] = [];
    for (let i = 0; i < n; i++) {
      const pivot = new THREE.Group();
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      if (opts.flat) pivot.rotation.y = -a;
      else pivot.rotation.set(Math.random() * 6.28, -a, (Math.random() - 0.5) * 1.6);
      const glow = this.bolt(color, 0.7);
      const core = this.bolt('#ffffff', 1);
      pivot.add(glow.mesh, core.mesh);
      g.add(pivot);
      arms.push({ core, glow, pivot, len: length * (0.7 + 0.3 * Math.random()) });
    }
    let step = -1;
    this.add(g, dur, (k) => {
      const s = Math.floor(k * dur * 22);
      const fade = 1 - k * k;
      for (const a of arms) {
        if (s !== step) {
          a.glow.reshape(a.len, a.len * 0.16, width * 2.6, 0.2);
          a.core.reshape(a.len, a.len * 0.16, width, 0.2);
        }
        a.pivot.scale.set(0.35 + 0.65 * (1 - Math.pow(1 - Math.min(1, k * 4), 2)), fade, fade);
      }
      step = s;
    }, () => {
      for (const a of arms) (a.core.dispose(), a.glow.dispose());
    });
  }

  // ───────────── 번개창(ORBIT 기본 공격 · 포격 비행) ─────────────

  /**
   * 번개창: 로컬 +x가 진행 방향. 앞이 뾰족한 발광 창(흰 코어 + 팀 색 밝은 빛줄기 + 빛 테두리) + 뒤로 지그재그 번개 줄기 + 곁가지 번개.
   * userData.anim(t)이 번개 모양을 짧은 간격으로 다시 굴리고, userData.dispose가 전용 지오메트리를 정리한다.
   */
  buildSpear(teamColor: string): THREE.Group {
    const light = lighten(teamColor, 0.45);
    const g = new THREE.Group();
    const tip = new THREE.Mesh(this.cone, this.mat('#ffffff', 1));
    tip.scale.set(0.62, 0.12, 0.12);
    tip.position.x = 0.62;
    const tipGlow = new THREE.Mesh(this.cone, this.mat(light, 0.6));
    tipGlow.scale.set(0.8, 0.2, 0.2);
    tipGlow.position.x = 0.66;
    const shaft = new THREE.Mesh(this.shaft, this.mat('#ffffff', 1));
    shaft.scale.set(0.9, 0.03, 0.03);
    shaft.position.x = 0.02;
    const shaftGlow = new THREE.Mesh(this.shaft, this.mat(light, 0.6));
    shaftGlow.scale.set(0.95, 0.085, 0.085);
    shaftGlow.position.x = 0.02;
    const halo = new THREE.Mesh(this.sphere, this.mat(teamColor, 0.3));
    halo.scale.set(0.8, 0.3, 0.3);
    halo.position.x = 0.1;
    for (const m of [tip, tipGlow, shaft, shaftGlow, halo]) m.renderOrder = 4;
    g.add(halo, shaftGlow, tipGlow, shaft, tip);
    // 번개 줄기(뒤로 길게) + 곁가지 2개
    const stem = this.bolt(light, 0.75);
    const stemCore = this.bolt('#ffffff', 1);
    const side: Bolt[] = [];
    const sideGlow: Bolt[] = [];
    for (let i = 0; i < 2; i++) {
      const pv = new THREE.Group();
      pv.position.x = 0.1 - i * 0.15;
      pv.rotation.set(i * 2.2, 0, 0);
      const sg = this.bolt(light, 0.7);
      const sc = this.bolt('#ffffff', 1);
      pv.add(sg.mesh, sc.mesh);
      g.add(pv);
      side.push(sc);
      sideGlow.push(sg);
    }
    stem.mesh.position.x = stemCore.mesh.position.x = -0.45;
    stem.mesh.scale.x = stemCore.mesh.scale.x = -1; // 뒤쪽(-x)으로 뻗는다
    g.add(stem.mesh, stemCore.mesh);
    let step = -1;
    g.userData.anim = (t: number) => {
      const s = Math.floor(t * 20);
      halo.scale.set(0.8 + 0.08 * Math.sin(t * 40), 0.3, 0.3);
      if (s === step) return;
      step = s;
      stem.reshape(1.5, 0.2, 0.07, 0.15);
      stemCore.reshape(1.5, 0.2, 0.026, 0.15);
      side.forEach((b, i) => {
        const len = 0.45 + 0.2 * Math.random();
        sideGlow[i]!.reshape(len, 0.12, 0.05, 0.2);
        b.reshape(len, 0.12, 0.018, 0.2);
      });
    };
    g.userData.dispose = () => {
      for (const b of [stem, stemCore, ...side, ...sideGlow]) b.dispose();
    };
    (g.userData.anim as (t: number) => void)(0);
    return g;
  }

  spearAnim(spear: THREE.Object3D, t: number) {
    (spear.userData.anim as ((t: number) => void) | undefined)?.(t);
  }

  /** 창이 지나간 자리에 남는 번쩍임(짧게 사라지는 작은 불꽃 구) */
  spearTrail(x: number, z: number, y = 0.6) {
    this.flash({ x: x + (Math.random() - 0.5) * 0.1, y: z + (Math.random() - 0.5) * 0.1 }, y, 0.16, 0.22, '#9fc6ff');
  }

  /** 번개창이 맞았거나 사거리 끝에 닿았을 때: 작은 번개 폭발(가지 5개 + 번쩍임 + 팀 색 링 + 불꽃) */
  spearBlast(at: Vec2, teamColor: string) {
    const light = lighten(teamColor, 0.45);
    this.flash(at, 0.55, 0.8, 0.3, light);
    this.ring(at, 1.1, teamColor, 0.35, 0.3);
    this.burst(at, 0.35, 6, 1.0, light, 0.38, { flat: true });
    this.sparks(at, 8, 2.6, 3.2, 0.07, 0.5, 0.45, light);
  }

  // ───────────── 번개 폭발(포격 한 발) ─────────────

  /** 하늘에서 내리꽂는 번개 + 큰 번쩍임 + 바닥으로 퍼지는 번개 가지 + 팀 색 링 */
  strikeBlast(at: Vec2, radius: number, teamColor: string) {
    const light = lighten(teamColor, 0.45);
    // 하늘에서 내리꽂는 번개 기둥
    const col = new THREE.Group();
    col.position.set(at.x, 6.5, at.y);
    col.rotation.z = -Math.PI / 2; // +x → 아래
    const glow = this.bolt(light, 0.8);
    const core = this.bolt('#ffffff', 1);
    col.add(glow.mesh, core.mesh);
    let step = -1;
    this.add(col, 0.28, (k) => {
      const s = Math.floor(k * 0.28 * 30);
      if (s !== step) {
        glow.reshape(6.5, 0.5, 0.16, 0.5);
        core.reshape(6.5, 0.5, 0.055, 0.5);
        step = s;
      }
      col.scale.set(1, 1 - k, 1 - k);
    }, () => (glow.dispose(), core.dispose()));
    this.flash(at, 0.5, radius * 1.1, 0.4, light);
    this.ring(at, radius * 1.35, teamColor, 0.45, 0.25);
    this.ring(at, radius * 0.8, '#ffffff', 0.3, 0.2, 0.11);
    this.burst(at, 0.3, 9, radius * 1.25, light, 0.5, { flat: true, width: 0.06 });
    this.burst(at, 0.6, 5, radius * 0.9, light, 0.35);
    this.sparks(at, 12, 3.4, 4.6, 0.09, 0.4, 0.6, light);
  }

  // ───────────── 피격 번개 불꽃 ─────────────

  thunderHit(at: Vec2, teamColor: string) {
    const light = lighten(teamColor, 0.5);
    this.flash(at, 0.7, 0.35, 0.18, light);
    this.burst(at, 0.7, 5, 0.65, light, 0.26, { width: 0.025 });
    this.sparks(at, 6, 2.2, 2.6, 0.05, 0.7, 0.4, light);
  }

  // ───────────── 낙하 표식 번개 문양 ─────────────

  /** 낙하 표식(buildStrikeMarker의 group)에 번개 문양을 얹는다. 반환 함수가 깜빡임·정리를 맡는다 */
  addMarkerGlyph(group: THREE.Group, radius: number, teamColor: string): { update(k: number, t: number): void; dispose(): void } {
    const back = new THREE.Mesh(this.glyphGeo, this.mat(teamColor, 0.55));
    const glyph = new THREE.Mesh(this.glyphGeo, this.mat('#ffffff', 0.95));
    back.scale.setScalar(radius * 0.62);
    glyph.scale.setScalar(radius * 0.46);
    back.position.y = 0.07;
    glyph.position.y = 0.075;
    back.renderOrder = glyph.renderOrder = 3;
    group.add(back, glyph);
    return {
      update: (k, t) => {
        const blink = k > 0.7 ? (Math.sin(t * 40) > 0 ? 1 : 0.4) : 0.75 + 0.25 * Math.sin(t * 9);
        back.scale.setScalar(radius * (0.6 + 0.04 * Math.sin(t * 12) + 0.1 * k) * blink);
        glyph.scale.setScalar(radius * (0.44 + 0.08 * k) * (0.9 + 0.1 * blink));
      },
      dispose: () => (back.removeFromParent(), glyph.removeFromParent()),
    };
  }

  // ───────────── 전기장(Zone.fire 대신) ─────────────

  /**
   * 번개가 튀는 전기장. 지름은 판정 반경과 같고 테두리(팀 색)가 정확한 경계다.
   * 안에서 번개 줄기 4개가 바닥을 가로지르고, 번개 기둥 3개가 깜빡이며 솟는다. 끝나기 0.5초 전부터 잦아든다.
   */
  buildField(at: Vec2, radius: number, teamColor: string, untilTick: number, seed: number): FirePool {
    const light = lighten(teamColor, 0.4);
    const group = new THREE.Group();
    group.userData.kind = 'thunder';
    group.position.set(at.x, 0, at.y);
    const fillMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.2, depthWrite: false });
    const fill = new THREE.Mesh(this.discGeo, fillMat);
    fill.scale.setScalar(radius);
    fill.position.y = 0.04;
    const ringGeo = new THREE.RingGeometry(radius - 0.12, radius, 56).rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.06;
    const innerGeo = new THREE.RingGeometry(radius * 0.62 - 0.03, radius * 0.62, 48).rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({ color: light, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.position.y = 0.055;
    group.add(fill, ring, inner);
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    // 바닥을 가로지르는 번개 줄기
    const arcs: { holder: THREE.Group; glow: Bolt; core: Bolt; next: number }[] = [];
    for (let i = 0; i < 4; i++) {
      const holder = new THREE.Group();
      const glow = this.bolt(light, 0.65);
      const core = this.bolt('#ffffff', 1);
      holder.add(glow.mesh, core.mesh);
      holder.position.y = 0.1;
      group.add(holder);
      arcs.push({ holder, glow, core, next: rnd() * 0.15 });
    }
    // 솟는 번개 기둥
    const spikes: { holder: THREE.Group; glow: Bolt; core: Bolt; next: number; on: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const holder = new THREE.Group();
      holder.rotation.z = Math.PI / 2; // +x → 위
      const a = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * radius * 0.75;
      holder.position.set(Math.cos(a) * rr, 0.05, Math.sin(a) * rr);
      const glow = this.bolt(light, 0.65);
      const core = this.bolt('#ffffff', 1);
      holder.add(glow.mesh, core.mesh);
      group.add(holder);
      spikes.push({ holder, glow, core, next: rnd() * 0.6, on: 0 });
    }
    const reroll = (a: { holder: THREE.Group; glow: Bolt; core: Bolt }) => {
      const a0 = rnd() * Math.PI * 2;
      const r0 = Math.sqrt(rnd()) * radius * 0.85;
      const a1 = a0 + Math.PI * (0.6 + rnd() * 0.8);
      const r1 = Math.sqrt(rnd()) * radius * 0.85;
      const sx = Math.cos(a0) * r0;
      const sz = Math.sin(a0) * r0;
      const dx = Math.cos(a1) * r1 - sx;
      const dz = Math.sin(a1) * r1 - sz;
      const len = Math.hypot(dx, dz);
      a.holder.position.x = sx;
      a.holder.position.z = sz;
      a.holder.rotation.y = -Math.atan2(dz, dx);
      a.glow.reshape(len, 0.22, 0.07, 0.4);
      a.core.reshape(len, 0.22, 0.025, 0.4);
    };
    for (const a of arcs) reroll(a);
    this.scene.add(group);
    let last = 0;
    return {
      group,
      update: (t, tickF) => {
        const left = (untilTick - tickF) / 30;
        const fade = left < 0.5 ? clamp01(left / 0.5) : 1;
        const dt = Math.min(0.1, Math.max(0, t - last));
        last = t;
        fillMat.opacity = (0.16 + 0.07 * Math.sin(t * 9)) * fade;
        ringMat.opacity = 0.95 * (0.8 + 0.2 * Math.sin(t * 11)) * (0.35 + 0.65 * fade);
        innerMat.opacity = 0.5 * fade;
        inner.rotation.y = t * 0.8;
        for (const a of arcs) {
          a.next -= dt;
          if (a.next <= 0) {
            reroll(a);
            a.next = 0.07 + rnd() * 0.12;
          }
          a.holder.scale.setScalar(Math.max(0.001, fade));
        }
        for (const sp of spikes) {
          sp.next -= dt;
          if (sp.next <= 0) {
            sp.on = 0.12;
            sp.next = 0.4 + rnd() * 0.7;
            sp.glow.reshape(1.5, 0.2, 0.09, 0.35);
            sp.core.reshape(1.5, 0.2, 0.03, 0.35);
          }
          sp.on = Math.max(0, sp.on - dt);
          sp.holder.scale.setScalar(sp.on > 0 ? Math.max(0.001, fade) : 0.001);
        }
      },
      dispose: () => {
        group.removeFromParent();
        for (const a of [...arcs, ...spikes]) (a.glow.dispose(), a.core.dispose());
        fillMat.dispose();
        ringMat.dispose();
        innerMat.dispose();
        ringGeo.dispose();
        innerGeo.dispose();
      },
    };
  }
}
