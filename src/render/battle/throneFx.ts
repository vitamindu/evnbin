import * as THREE from 'three';
import type { EntityId, Projectile, Soul, Vec2 } from '../../game/types';
import { part, toon } from '../toon';

/**
 * KINGER(docs/27)·MASQUE(docs/28)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다.
 * 탄·범위의 주색은 보는 사람 기준 팀 색을 받아 쓰고, 영혼의 보라·무대의 금색은 장식에만 쓴다.
 */
const SOUL = '#a274ff';
const GOLD = '#ffd24a';

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
}

const ring = (r0: number, r1: number, seg = 48) => new THREE.RingGeometry(r0, r1, seg).rotateX(-Math.PI / 2);
const disc = (r: number, seg = 40) => new THREE.CircleGeometry(r, seg).rotateX(-Math.PI / 2);
const strip = (len: number, w: number) => new THREE.PlaneGeometry(len, w).rotateX(-Math.PI / 2).translate(len / 2, 0, 0);
const flatMat = (color: THREE.ColorRepresentation, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
const pale = (color: string, k: number) => new THREE.Color(color).lerp(new THREE.Color('#ffffff'), k);

function drop(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    // toon() 재질은 모두가 함께 쓰므로 지우지 않는다
    if ((m.material as THREE.Material).type === 'MeshBasicMaterial') (m.material as THREE.Material).dispose();
  });
  o.removeFromParent();
}

export class ThroneFx {
  private fx: Fx[] = [];
  /** 유닛이나 영혼에 붙어 있는 동안만 보이는 표시. 한 프레임이라도 부르지 않으면 치운다 */
  private readonly held = new Map<string, { obj: THREE.Group; seen: boolean }>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly shake: (amp: number, dur: number) => void,
  ) {}

  /** 테스트용: 지금 보이는 표시 키 */
  get markers(): string[] {
    return [...this.held.keys()];
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void) {
    this.scene.add(obj);
    this.fx.push({ obj, age: 0, dur, step });
  }

  private hold(key: string, pos: Vec2, build: () => THREE.Group): THREE.Group {
    let h = this.held.get(key);
    if (!h) {
      h = { obj: build(), seen: true };
      this.held.set(key, h);
      this.scene.add(h.obj);
    }
    h.seen = true;
    h.obj.position.set(pos.x, 0, pos.y);
    return h.obj;
  }

  // ───────────── 투사체 ─────────────

  buildShot(p: Projectile, color: string, ownerId?: string): { obj: THREE.Group; lift: number } | null {
    if (p.soul) return { obj: this.buildSoulShot(color, p.radius, p.soul.k), lift: 0.7 };
    if (ownerId === 'masque') return { obj: this.buildBullet(color, p.radius, !!p.lostHpRatio), lift: 0.65 };
    return null;
  }

  /** 영혼 사출: 팀 색 불덩이 + 보랏빛 속심 + 뒤로 갈라진 꼬리 */
  private buildSoulShot(color: string, r: number, k: number): THREE.Group {
    const g = new THREE.Group();
    const s = 1 + 0.25 * k;
    const head = part(new THREE.SphereGeometry(r * s, 18, 14).scale(1.15, 0.9, 1), toon(color));
    const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.5 * s, 12, 10), new THREE.MeshBasicMaterial({ color: '#efe4ff' }));
    core.position.set(r * 0.35, r * 0.6, 0);
    const halo = new THREE.Mesh(disc(r * 1.7 * s), flatMat(SOUL, 0.35));
    halo.position.y = -0.1;
    g.add(halo, head, core);
    for (const z of [-0.5, 0, 0.5]) {
      const len = r * (z === 0 ? 3.4 : 2.4) * s;
      const tail = new THREE.Mesh(new THREE.ConeGeometry(r * 0.45, len, 10, 1, true).rotateZ(Math.PI / 2), flatMat(z === 0 ? color : SOUL, 0.6));
      tail.position.set(-len / 2 - r * 0.4, 0, z * r * 1.1);
      tail.rotation.y = z * 0.25;
      g.add(tail);
    }
    g.userData.dispose = () => drop(g);
    return g;
  }

  /** MASQUE 탄: 길쭉한 총알. 네 번째는 크고 금띠를 둘렀다 */
  private buildBullet(color: string, r: number, last: boolean): THREE.Group {
    const g = new THREE.Group();
    const R = r * (last ? 1.45 : 1);
    const body = part(new THREE.CapsuleGeometry(R * 0.75, R * 2.4, 6, 12).rotateZ(Math.PI / 2), toon(color));
    const tip = new THREE.Mesh(new THREE.ConeGeometry(R * 0.5, R * 1.3, 12).rotateZ(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: pale(color, 0.75) }));
    tip.position.x = R * 2;
    const tail = new THREE.Mesh(strip(R * (last ? 9 : 6), R * 1.2).rotateY(Math.PI), flatMat(color, 0.4));
    g.add(tail, body, tip);
    if (last) {
      for (const x of [-0.7, 0.3]) {
        const band = part(new THREE.TorusGeometry(R * 0.85, R * 0.2, 8, 20).rotateY(Math.PI / 2), toon(GOLD), { outline: false });
        band.position.x = x * R;
        g.add(band);
      }
      const halo = new THREE.Mesh(disc(R * 2.2), flatMat(GOLD, 0.4));
      halo.position.y = -0.05;
      g.add(halo);
    }
    g.userData.dispose = () => drop(g);
    return g;
  }

  // ───────────── KINGER ─────────────

  /** 찌르기: 판정과 같은 길이·폭의 검광이 앞으로 뻗었다 사라진다 */
  thrust(pos: Vec2, dir: number, range: number, width: number, color: string) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    g.rotation.y = -dir;
    const shape = new THREE.Shape();
    shape.moveTo(0.2, -width * 0.32);
    shape.lineTo(range - width * 0.9, -width / 2);
    shape.lineTo(range, 0);
    shape.lineTo(range - width * 0.9, width / 2);
    shape.lineTo(0.2, width * 0.32);
    const outer = flatMat(color, 0.85);
    const inner = flatMat('#ffffff', 0.95);
    const blade = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), outer);
    const core = new THREE.Mesh(strip(range - 0.3, width * 0.16), inner);
    const crack = flatMat(SOUL, 0.9);
    const split = new THREE.Mesh(strip(range * 0.75, width * 0.3), crack);
    blade.position.y = 0.4;
    split.position.set(0.3, 0.41, 0);
    core.position.set(0.15, 0.42, 0);
    g.add(blade, split, core);
    this.add(g, 0.24, (k) => {
      const e = 1 - Math.pow(1 - Math.min(1, k * 2.5), 3);
      g.scale.set(Math.max(0.05, e), 1, 1 - 0.5 * k);
      outer.opacity = 0.85 * (1 - k);
      crack.opacity = 0.9 * (1 - k);
      inner.opacity = 0.95 * (1 - k * k);
    });
  }

  /** 갈라진 표식: 몸 둘레의 보랏빛 금 고리 + 머리 위 영혼 조각. left = 남은 비율 */
  mark(id: EntityId, pos: Vec2, left: number, t: number) {
    const g = this.hold(`mark:${id}`, pos, () => {
      const m = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const arc = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 14, 1, (i * Math.PI * 2) / 3, 1.5).rotateX(-Math.PI / 2), flatMat(SOUL, 0.95));
        arc.position.y = 0.05;
        m.add(arc);
      }
      for (const s of [-1, 1]) {
        const shard = part(new THREE.OctahedronGeometry(0.2, 0).scale(0.55, 1.35, 0.55), toon(SOUL));
        shard.name = 'shard';
        shard.position.set(s * 0.1, 2.15, 0);
        shard.rotation.z = s * -0.35;
        m.add(shard);
      }
      return m;
    });
    g.rotation.y = t * 1.6;
    // 사라지기 직전에는 깜빡인다
    g.visible = left > 0.25 || Math.sin(t * 26) > -0.2;
  }

  /** 표식이 터졌다: 보랏빛 파편과 KINGER에게 빨려 가는 빛 */
  markPop(pos: Vec2, to: Vec2 | null) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const mat = flatMat(SOUL);
    const r = new THREE.Mesh(ring(0.8, 1), mat);
    r.position.y = 0.09;
    g.add(r);
    const bits: THREE.Mesh[] = [];
    for (let i = 0; i < 8; i++) {
      const b = part(new THREE.OctahedronGeometry(0.11, 0), toon(i % 2 ? SOUL : '#e9dcff'), { outline: false });
      bits.push(b);
      g.add(b);
    }
    const dx = to ? to.x - pos.x : 0;
    const dy = to ? to.y - pos.y : 0;
    this.add(g, 0.5, (k) => {
      r.scale.setScalar(0.4 + 1.1 * k);
      mat.opacity = 1 - k;
      bits.forEach((b, i) => {
        const a = (i / 8) * Math.PI * 2;
        const out = Math.sin(Math.min(1, k * 2) * (Math.PI / 2)) * 0.8 * (1 - k);
        b.position.set(Math.cos(a) * out + dx * k * k, 1 + 0.3 * Math.sin(Math.PI * k), Math.sin(a) * out + dy * k * k);
        b.scale.setScalar(Math.max(0.01, 1.2 - k));
      });
    });
  }

  /** 모으는 중: 몸 앞에서 커지는 영혼 */
  charge(id: EntityId, pos: Vec2, facing: number, k: number, color: string, t: number) {
    const g = this.hold(`charge:${id}`, pos, () => {
      const m = new THREE.Group();
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 12), new THREE.MeshBasicMaterial({ color }));
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), flatMat(SOUL, 0.4));
      orb.name = 'orb';
      const base = new THREE.Mesh(ring(0.9, 1), flatMat(SOUL, 0.8));
      base.name = 'base';
      base.position.y = 0.05;
      orb.add(halo);
      m.add(orb, base);
      return m;
    });
    const orb = g.getObjectByName('orb')!;
    orb.position.set(Math.cos(facing) * 0.75, 0.85, Math.sin(facing) * 0.75);
    orb.scale.setScalar(0.35 + 0.65 * k + (k >= 1 ? 0.1 * Math.sin(t * 24) : 0));
    // 바닥 고리는 다 모일수록 조여든다
    g.getObjectByName('base')!.scale.setScalar(1.5 - 0.75 * k);
  }

  /** 왕좌 강하: 떨어질 자리의 판정 원 */
  plunge(id: EntityId, pos: Vec2, radius: number, color: string, t: number) {
    const g = this.hold(`plunge:${id}`, pos, () => {
      const m = new THREE.Group();
      const fill = new THREE.Mesh(disc(radius), flatMat(color, 0.28));
      const rim = new THREE.Mesh(ring(radius - 0.1, radius), flatMat(color, 0.95));
      fill.position.y = 0.05;
      rim.position.y = 0.06;
      m.add(fill, rim);
      for (let i = 0; i < 5; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.55, 4).translate(0, 0.27, 0), flatMat(SOUL, 0.85));
        const a = (i / 5) * Math.PI * 2;
        spike.position.set(Math.cos(a) * radius * 0.85, 0, Math.sin(a) * radius * 0.85);
        m.add(spike);
      }
      return m;
    });
    g.rotation.y = t * 7;
  }

  /** 착지: 왕관 모양으로 솟는 가시와 바닥에 꽂힌 금 */
  crash(pos: Vec2, radius: number, color: string) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const rimMat = flatMat(color);
    const crackMat = flatMat(SOUL);
    const rim = new THREE.Mesh(ring(0.86, 1), rimMat);
    rim.position.y = 0.08;
    g.add(rim);
    const spikes: THREE.Mesh[] = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const s = part(new THREE.ConeGeometry(0.2, 1.1, 4).translate(0, 0.55, 0), toon(i % 2 ? GOLD : SOUL));
      s.position.set(Math.cos(a) * radius * 0.72, 0, Math.sin(a) * radius * 0.72);
      s.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
      spikes.push(s);
      const c = new THREE.Mesh(strip(radius * 0.8, 0.1), crackMat);
      c.position.y = 0.07;
      c.rotation.y = a + 0.4;
      g.add(s, c);
    }
    this.add(g, 0.55, (k) => {
      rim.scale.setScalar(Math.max(0.05, radius * (1 - Math.pow(1 - Math.min(1, k * 2), 3))));
      rimMat.opacity = 1 - k;
      crackMat.opacity = 1 - k * k;
      const h = k < 0.2 ? k / 0.2 : Math.max(0.01, 1 - (k - 0.2) / 0.8);
      for (const s of spikes) s.scale.set(1, h, 1);
    });
    this.shake(0.16, 0.28);
  }

  /** 바닥에 남은 영혼들. 마지막 1.5초는 깜빡인다 */
  souls(list: readonly Soul[], colorOf: (s: Soul) => string, tick: number, t: number) {
    for (const s of list) {
      const g = this.hold(`soul:${s.id}`, s.pos, () => {
        const m = new THREE.Group();
        const ghost = new THREE.Group();
        ghost.name = 'ghost';
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 14).scale(1, 1.15, 1), flatMat(SOUL, 0.85));
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), new THREE.MeshBasicMaterial({ color: '#f4ecff' }));
        ghost.add(body, core);
        for (let i = 0; i < 3; i++) {
          const wisp = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.6, 8).rotateX(Math.PI), flatMat(SOUL, 0.6));
          wisp.position.set((i - 1) * 0.2, -0.5, 0);
          ghost.add(wisp);
        }
        const base = new THREE.Mesh(ring(0.52, 0.66), flatMat(colorOf(s), 0.95));
        base.position.y = 0.05;
        const glow = new THREE.Mesh(disc(0.52), flatMat(SOUL, 0.3));
        glow.position.y = 0.045;
        m.add(ghost, base, glow);
        return m;
      });
      const ghost = g.getObjectByName('ghost')!;
      ghost.position.y = 1.05 + 0.12 * Math.sin(t * 3 + s.id);
      ghost.rotation.y = t * 1.4;
      g.visible = s.untilTick - tick > 45 || Math.sin(t * 24) > 0;
    }
  }

  /** 변신하거나 풀리는 순간: 보랏빛 기둥 */
  morph(pos: Vec2, on: boolean, castSec = 0.75) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const mat = flatMat(SOUL, 0.6);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.95, 3, 24, 1, true).translate(0, 1.5, 0), mat);
    const rimMat = flatMat(GOLD);
    const rim = new THREE.Mesh(ring(0.88, 1), rimMat);
    rim.position.y = 0.08;
    g.add(col, rim);
    const bits: THREE.Mesh[] = [];
    for (let i = 0; i < (on ? 12 : 6); i++) {
      const b = part(new THREE.OctahedronGeometry(0.1, 0), toon(i % 3 ? SOUL : GOLD), { outline: false });
      bits.push(b);
      g.add(b);
    }
    this.add(g, on ? castSec : 0.35, (k) => {
      const open = Math.sin(Math.PI * Math.min(1, k * 1.1));
      col.scale.set(Math.max(0.05, open), 1, Math.max(0.05, open));
      col.rotation.y = k * 5;
      mat.opacity = 0.6 * (1 - k);
      rim.scale.setScalar(0.5 + 1.5 * k);
      rimMat.opacity = 1 - k;
      bits.forEach((b, i) => {
        const a = (i / bits.length) * Math.PI * 2 + k * 8;
        b.position.set(Math.cos(a) * 0.9 * (1 - 0.5 * k), 0.2 + k * 2.4 + (i % 3) * 0.2, Math.sin(a) * 0.9 * (1 - 0.5 * k));
        b.scale.setScalar(Math.max(0.01, 1 - k * k));
      });
    });
  }

  // ───────────── MASQUE ─────────────

  /** 저격을 겨누는 중: 판정 폭 그대로의 예고선이 차오른다 */
  castLine(id: EntityId, pos: Vec2, dir: number, len: number, width: number, k: number, color: string) {
    const g = this.hold(`cast:${id}`, pos, () => {
      const m = new THREE.Group();
      const back = new THREE.Mesh(strip(1, width), flatMat(color, 0.22));
      const fill = new THREE.Mesh(strip(1, width), flatMat(color, 0.45));
      fill.name = 'fill';
      back.name = 'back';
      back.position.y = 0.05;
      fill.position.y = 0.055;
      m.add(back, fill);
      return m;
    });
    g.rotation.y = -dir;
    g.getObjectByName('back')!.scale.x = Math.max(0.01, len);
    const fill = g.getObjectByName('fill')!;
    fill.scale.set(Math.max(0.01, len), 1, Math.max(0.02, k));
  }

  /** 꿰뚫는 총알이 지나간 자리 */
  lineShot(from: Vec2, to: Vec2, width: number, color: string) {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    const g = new THREE.Group();
    g.position.set(from.x, 0.6, from.y);
    g.rotation.y = -Math.atan2(to.y - from.y, to.x - from.x);
    const outer = flatMat(color, 0.8);
    const inner = flatMat('#ffffff');
    const flash = flatMat(GOLD);
    g.add(new THREE.Mesh(strip(len, width), outer));
    const core = new THREE.Mesh(strip(len, width * 0.3), inner);
    core.position.y = 0.02;
    const star = new THREE.Mesh(new THREE.CircleGeometry(0.55, 4).rotateX(-Math.PI / 2), flash);
    star.position.set(0.7, 0.03, 0);
    g.add(core, star);
    this.add(g, 0.32, (k) => {
      g.scale.z = Math.max(0.02, 1 - k);
      outer.opacity = 0.8 * (1 - k);
      inner.opacity = 1 - k * k;
      flash.opacity = Math.max(0, 1 - k * 2.5);
    });
    this.shake(0.05, 0.14);
  }

  /** 무대: 쏠 수 있는 부채꼴과 발밑 조명, 남은 발(등불 네 개) */
  stage(id: EntityId, pos: Vec2, dir: number, coneDeg: number, range: number, left: number, color: string, t: number) {
    const half = THREE.MathUtils.degToRad(coneDeg) / 2;
    const g = this.hold(`stage:${id}`, pos, () => {
      const m = new THREE.Group();
      const cone = new THREE.Mesh(new THREE.CircleGeometry(range, 40, -half, half * 2).rotateX(-Math.PI / 2), flatMat(color, 0.1));
      cone.position.y = 0.04;
      m.add(cone);
      for (const s of [-1, 1]) {
        const edge = new THREE.Mesh(strip(range, 0.09), flatMat(color, 0.7));
        edge.position.y = 0.045;
        edge.rotation.y = s * half;
        m.add(edge);
      }
      const spot = new THREE.Mesh(disc(1.15), flatMat('#fff1b8', 0.4));
      spot.position.y = 0.05;
      const rim = new THREE.Mesh(ring(1.07, 1.17), flatMat(GOLD, 0.9));
      rim.position.y = 0.055;
      m.add(spot, rim);
      for (let i = 0; i < 4; i++) {
        const lamp = part(new THREE.SphereGeometry(0.15, 12, 10), toon(GOLD));
        const a = Math.PI + (i - 1.5) * 0.5;
        lamp.name = `lamp${i}`;
        lamp.position.set(Math.cos(a) * 1.12, 0.2, Math.sin(a) * 1.12);
        m.add(lamp);
      }
      return m;
    });
    g.rotation.y = -dir;
    for (let i = 0; i < 4; i++) g.getObjectByName(`lamp${i}`)!.visible = i < left && (left > 1 || Math.sin(t * 16) > -0.4);
  }

  // ───────────── 공통 ─────────────

  frame(dt: number) {
    this.fx = this.fx.filter((f) => {
      f.age += dt;
      const k = Math.min(1, f.age / f.dur);
      f.step(k);
      if (k < 1) return true;
      drop(f.obj);
      return false;
    });
    for (const [key, h] of this.held) {
      if (!h.seen) {
        drop(h.obj);
        this.held.delete(key);
      }
      h.seen = false;
    }
  }

  dispose() {
    for (const f of this.fx) drop(f.obj);
    this.fx = [];
    for (const h of this.held.values()) drop(h.obj);
    this.held.clear();
  }
}
