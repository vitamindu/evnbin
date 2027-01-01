import * as THREE from 'three';
import type { EntityId, Projectile, Vec2, Zone } from '../../game/types';
import { part, toon } from '../toon';

/**
 * SIZZLE·DOZE·HIVE·KETTLE·RALLY(docs/29)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다.
 * 탄·범위의 주색은 보는 사람 기준 팀 색을 받아 쓰고, 불꽃·꿀·김의 색은 장식에만 쓴다.
 */
const FIRE = '#ff8a2a';
const EMBER = '#ffd24a';
const HONEY = '#ffb52e';
const HEAL = '#6dff9a';
const DRINK = '#5fe3ff';

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
}

/** 던지는 병 종류 */
export type BottleKind = 'oil' | 'honey' | 'drink';

export const ring = (r0: number, r1: number, seg = 48) => new THREE.RingGeometry(r0, r1, seg).rotateX(-Math.PI / 2);
export const disc = (r: number, seg = 40) => new THREE.CircleGeometry(r, seg).rotateX(-Math.PI / 2);
export const flatMat = (color: THREE.ColorRepresentation, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
export const pale = (color: string, k: number) => new THREE.Color(color).lerp(new THREE.Color('#ffffff'), k);
const RISE = new THREE.Vector3();
/** 씨앗이 같으면 늘 같은 0~1 값(다시 그려도 모양이 바뀌지 않게) */
export const rnd = (n: number) => {
  const s = Math.sin(n * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
};

export function drop(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    // toon() 재질은 모두가 함께 쓰므로 지우지 않는다
    if ((m.material as THREE.Material).type === 'MeshBasicMaterial') (m.material as THREE.Material).dispose();
  });
  o.removeFromParent();
}

/** 울퉁불퉁한 웅덩이 모양(가장자리는 판정 반지름을 넘지 않는다) */
export function blob(radius: number, seed: number): THREE.ShapeGeometry {
  const pts: THREE.Vector2[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = radius * (0.84 + 0.13 * rnd(seed + i));
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  const curve = new THREE.SplineCurve([...pts, pts[0]!]);
  const g = new THREE.ShapeGeometry(new THREE.Shape(curve.getPoints(70)));
  g.rotateX(-Math.PI / 2);
  return g;
}

export class KitchenFx {
  private fx: Fx[] = [];
  /** 유닛에 붙어 있는 동안만 보이는 표시. 한 프레임이라도 부르지 않으면 치운다 */
  private readonly held = new Map<string, { obj: THREE.Group; seen: boolean }>();

  constructor(private readonly scene: THREE.Scene) {}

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
    if (p.isSuper) return null;
    if (ownerId === 'doze') return { obj: this.cotton(color, p.radius), lift: 0.65 };
    if (ownerId === 'hive') return { obj: this.bee(color, p.radius), lift: 0.8 };
    if (ownerId === 'rally') return { obj: this.pingPong(color, p.radius), lift: 0.6 };
    return null;
  }

  private own(g: THREE.Group, anim?: (t: number) => void): THREE.Group {
    g.userData.dispose = () => drop(g);
    if (anim) g.userData.anim = anim;
    return g;
  }

  /** DOZE 솜뭉치: 팀 색 솜 + 흰 보풀 */
  private cotton(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const ball = new THREE.Group();
    ball.add(part(new THREE.SphereGeometry(r * 0.8, 14, 10), toon(color)));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const puff = part(new THREE.SphereGeometry(r * 0.48, 10, 8), toon(i % 3 === 0 ? '#ffffff' : color), { outline: false });
      puff.position.set(Math.cos(a) * r * 0.6, r * 0.45 * Math.sin(i * 2.1), Math.sin(a) * r * 0.6);
      ball.add(puff);
    }
    g.add(ball);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(r * 0.8, r * 4, 12, 1, true).rotateZ(Math.PI / 2).translate(-r * 2.4, 0, 0), flatMat(color, 0.28));
    g.add(tail);
    return this.own(g, (t) => ball.rotation.set(t * 5, t * 7, 0));
  }

  /** HIVE 벌: 팀 색 몸통에 검은 줄무늬, 파닥이는 흰 날개 */
  private bee(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const body = part(new THREE.SphereGeometry(r, 16, 12).scale(1.45, 0.95, 1), toon(color));
    g.add(body);
    for (const x of [-0.45, 0.25]) {
      const band = part(new THREE.TorusGeometry(r * 0.88, r * 0.17, 8, 18).rotateY(Math.PI / 2), toon('#2a2030'), { outline: false });
      band.position.x = x * r;
      g.add(band);
    }
    const sting = part(new THREE.ConeGeometry(r * 0.25, r * 0.8, 8).rotateZ(-Math.PI / 2), toon('#2a2030'), { outline: false });
    sting.position.x = r * 1.7;
    g.add(sting);
    const wings = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.position.set(-r * 0.1, r * 0.75, s * r * 0.3);
      const w = new THREE.Mesh(new THREE.SphereGeometry(r * 0.75, 10, 8).scale(0.65, 0.12, 1.2).translate(0, 0, s * r * 0.85), flatMat('#ffffff', 0.8));
      pivot.add(w);
      g.add(pivot);
      return pivot;
    });
    const trail = [1, 2, 3].map((i) => {
      const d = new THREE.Mesh(new THREE.SphereGeometry(r * (0.34 - i * 0.07), 8, 6), flatMat(color, 0.75 - i * 0.17));
      d.position.x = -r * (1.3 + i * 1.15);
      g.add(d);
      return d;
    });
    return this.own(g, (t) => {
      wings.forEach((w, i) => (w.rotation.x = (i ? -1 : 1) * Math.sin(t * 70) * 0.7));
      trail.forEach((d, i) => (d.position.z = Math.sin(t * 14 - i) * r * 0.5));
    });
  }

  /** RALLY 탁구공: 팀 색 공에 흰 이음매, 짧은 잔상 */
  private pingPong(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const ball = new THREE.Group();
    ball.add(part(new THREE.SphereGeometry(r, 18, 14), toon(color)));
    ball.add(part(new THREE.TorusGeometry(r * 0.98, r * 0.1, 6, 22), toon('#ffffff'), { outline: false }));
    g.add(ball);
    for (let i = 1; i <= 3; i++) {
      const ghost = new THREE.Mesh(new THREE.SphereGeometry(r * (1 - i * 0.2), 10, 8), flatMat(color, 0.4 - i * 0.09));
      ghost.position.x = -r * i * 1.5;
      g.add(ghost);
    }
    return this.own(g, (t) => (ball.rotation.z = -t * 18));
  }

  // ───────────── SIZZLE 불길 ─────────────

  /**
   * 불길: 판정과 같은 부채꼴(팀 색) 위로 불덩이가 퍼져 나간다.
   * reaches = 왼쪽 끝에서 오른쪽 끝까지 고르게 나눈 방향마다 지금 닿는 거리(벽에서 끊긴다)
   */
  flame(id: EntityId, pos: Vec2, dir: number, reaches: readonly number[], arc: number, color: string, t: number) {
    const N = 34;
    const n = reaches.length;
    const g = this.hold(`flame:${id}`, pos, () => {
      const m = new THREE.Group();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((n + 1) * 3), 3));
      geo.setIndex(Array.from({ length: n - 1 }, (_, i) => [0, i + 2, i + 1]).flat());
      const fan = new THREE.Mesh(geo, flatMat(color, 0.34));
      fan.name = 'band';
      fan.frustumCulled = false;
      fan.position.y = 0.06;
      m.add(fan);
      for (let i = 0; i < N; i++) {
        const puff = new THREE.Group();
        puff.name = 'puff';
        // 팀 색 겉불 + 노란 속불
        puff.add(new THREE.Mesh(new THREE.SphereGeometry(0.4 + 0.12 * rnd(i + 5), 12, 10), flatMat(color, 0.36)));
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.18 + 0.14 * rnd(i), 10, 8).scale(1.7, 0.8, 0.8), flatMat(i % 3 ? FIRE : EMBER, 0.85));
        core.position.y = 0.12;
        core.renderOrder = 1 + (i % 3 ? 0 : 1);
        puff.add(core);
        m.add(puff);
      }
      return m;
    });
    g.rotation.y = -dir;
    const at = (g.getObjectByName('band') as THREE.Mesh).geometry.attributes.position as THREE.BufferAttribute;
    reaches.forEach((r, i) => {
      const a = (i / (n - 1) - 0.5) * arc;
      at.setXYZ(i + 1, Math.cos(a) * r, 0, Math.sin(a) * r);
    });
    at.needsUpdate = true;
    let i = 0;
    for (const c of g.children) {
      if (c.name !== 'puff') continue;
      const lane = (i * 0.618) % 1;
      const a = (lane - 0.5) * arc * 0.86;
      const reach = Math.max(0.4, reaches[Math.round(lane * (n - 1))]!);
      const k = (t * 1.7 + rnd(i + 40)) % 1;
      const r = 0.3 + (reach - 0.3) * k;
      const s = 0.35 + 0.17 * r;
      c.position.set(Math.cos(a) * r, 0.62 + 0.12 * Math.sin(t * 11 + i * 2.3), Math.sin(a) * r);
      c.rotation.y = -a;
      c.scale.setScalar(s * (k > 0.85 ? 1 - (k - 0.85) * 3 : 1));
      i++;
    }
  }

  /** KETTLE 끼얹기: 쏘는 순간 판정 범위 전체가 끓는 물로 덮인다. reach = 벽까지의 거리 */
  scald(pos: Vec2, dir: number, reach: number, width: number, color: string, hot: number) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    g.rotation.y = -dir;
    const fillM = flatMat(color, 0.6);
    const edgeM = flatMat(color, 0.95);
    const box = (w: number, d: number, x: number, z: number, m: THREE.Material, y: number) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m);
      p.position.set(x, y, z);
      g.add(p);
    };
    box(reach, width, reach / 2, 0, fillM, 0.06);
    for (const s of [-1, 1]) box(reach, 0.08, reach / 2, s * (width / 2 - 0.04), edgeM, 0.07);
    box(0.08, width, reach - 0.04, 0, edgeM, 0.07);
    const foam: THREE.Mesh[] = [];
    const steam: THREE.Mesh[] = [];
    for (let i = 0; i < 16; i++) {
      const f = part(new THREE.SphereGeometry(0.11 + 0.1 * rnd(i), 10, 8), toon(i % 3 ? color : '#ffffff'), { outline: false });
      f.position.set(reach * ((i + 0.5) / 16), 0, (rnd(i + 3) - 0.5) * width * 0.85);
      foam.push(f);
      g.add(f);
      if (i % 2) continue;
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), flatMat(hot > 0.5 && i % 4 === 0 ? '#ffd2bd' : '#ffffff', 0.5));
      s.position.copy(f.position);
      steam.push(s);
      g.add(s);
    }
    this.add(g, 0.42, (k) => {
      fillM.opacity = 0.6 * (1 - k);
      edgeM.opacity = 0.95 * (1 - k);
      foam.forEach((f, i) => {
        f.position.y = 0.1 + (2 + rnd(i)) * k * (1 - k) * 1.6;
        f.scale.setScalar(Math.max(0.01, 1 - k * k));
      });
      steam.forEach((s, i) => {
        s.position.y = 0.3 + 1.3 * k;
        s.scale.setScalar(0.6 + 1.2 * k + 0.2 * rnd(i));
        (s.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - k);
      });
    });
  }

  /** 발밑 게이지 호(SIZZLE 연료, KETTLE 분노). k = 0~1, cells가 있으면 그만큼 칸을 나눈다 */
  gauge(id: EntityId, pos: Vec2, k: number, color: string, full: boolean, t: number, cells = 0) {
    const q = Math.round(Math.max(0, Math.min(1, k)) * 40) / 40;
    const g = this.hold(`gauge:${id}`, pos, () => {
      const m = new THREE.Group();
      const back = new THREE.Mesh(ring(0.8, 0.92), flatMat('#1a1530', 0.4));
      const fill = new THREE.Mesh(new THREE.BufferGeometry(), flatMat(color, 0.95));
      back.position.y = 0.03;
      fill.position.y = 0.04;
      fill.name = 'fill';
      m.userData.q = -1;
      m.add(back, fill);
      for (let i = 0; i < cells; i++) {
        const gap = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.07).rotateX(-Math.PI / 2).translate(0.86, 0.045, 0), flatMat('#1a1530', 1));
        gap.rotation.y = Math.PI / 2 + (i * Math.PI * 2) / cells;
        m.add(gap);
      }
      return m;
    });
    const fill = g.getObjectByName('fill') as THREE.Mesh;
    if (g.userData.q !== q) {
      g.userData.q = q;
      fill.geometry.dispose();
      fill.geometry = q > 0 ? new THREE.RingGeometry(0.8, 0.92, 48, 1, Math.PI / 2, Math.PI * 2 * q).rotateX(-Math.PI / 2) : new THREE.BufferGeometry();
    }
    (fill.material as THREE.MeshBasicMaterial).opacity = full ? 0.7 + 0.3 * Math.sin(t * 9) : 0.95;
  }

  // ───────────── 유닛 표시 ─────────────

  /** KETTLE: 뜨거울수록 김이 많이 솟는다. 가득 끓으면 몸 둘레가 붉게 달아오른다 */
  steam(id: EntityId, pos: Vec2, k: number, t: number) {
    const g = this.hold(`steam:${id}`, pos, () => {
      const m = new THREE.Group();
      for (let i = 0; i < 7; i++) {
        const p = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), flatMat('#ffffff', 0.5));
        p.name = 'puff';
        m.add(p);
      }
      const glow = new THREE.Mesh(ring(0.55, 0.95), flatMat('#ff5a2e', 0.8));
      glow.name = 'glow';
      glow.position.y = 0.035;
      m.add(glow);
      return m;
    });
    g.children.forEach((c, i) => {
      const m = c as THREE.Mesh;
      if (c.name === 'glow') {
        c.visible = k >= 1;
        (m.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.3 * Math.sin(t * 9);
        return;
      }
      c.visible = i < Math.round(k * 7);
      const q = (t * (0.7 + 0.5 * k) + i / 7) % 1;
      const a = i * 2.4 + t * 0.6;
      c.position.set(Math.cos(a) * 0.35, 1.5 + q * 1.1, Math.sin(a) * 0.35);
      c.scale.setScalar(0.6 + q * 1.1);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - q);
    });
  }

  /** 잠든 유닛: 머리 위로 떠오르는 zzZ */
  asleep(id: EntityId, pos: Vec2, camera: THREE.Quaternion, t: number) {
    const g = this.hold(`sleep:${id}`, pos, () => {
      const m = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const z = new THREE.Group();
        const mat = flatMat('#ffffff', 1);
        mat.depthTest = false;
        for (const y of [-0.13, 0.13]) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.05), mat);
          bar.position.y = y;
          z.add(bar);
        }
        const slash = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.07, 0.05), mat);
        slash.rotation.z = 0.76;
        z.add(slash);
        // 벽에 가리지 않게, 어두운 테두리 위에 얹는다
        const back = z.clone();
        back.traverse((o) => {
          const b = o as THREE.Mesh;
          if (!b.isMesh) return;
          b.geometry = new THREE.BoxGeometry(0.42, 0.17, 0.02);
          b.material = Object.assign(flatMat('#1a1530', 1), { depthTest: false });
          b.renderOrder = 20;
        });
        for (const c of z.children) c.renderOrder = 21;
        z.add(back);
        m.add(z);
      }
      return m;
    });
    g.children.forEach((z, i) => {
      const k = (t * 0.6 + i / 3) % 1;
      const o = k < 0.75 ? 1 : (1 - k) * 4;
      z.quaternion.copy(camera);
      z.position.set(0.55 + 0.05 * Math.sin(t * 3 + i), 1.2 + 0.4 * k, 0).add(RISE.set(0.45 * k, 0.95 * k, 0).applyQuaternion(camera));
      z.scale.setScalar(0.55 + 0.75 * k);
      z.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = o;
      });
    });
  }

  /** 벌에 쏘인 동안: 벌 한 마리가 둘레를 돈다(아군이면 초록 회복 방울) */
  stung(id: EntityId, pos: Vec2, heal: boolean, color: string, t: number) {
    const g = this.hold(`stung:${id}:${heal}`, pos, () => {
      const m = new THREE.Group();
      const b = new THREE.Group();
      b.add(part(new THREE.SphereGeometry(0.12, 12, 10).scale(1.4, 1, 1), toon(color)));
      b.add(part(new THREE.TorusGeometry(0.11, 0.028, 6, 14).rotateY(Math.PI / 2), toon('#2a2030'), { outline: false }));
      m.add(b);
      for (let i = 0; i < 4; i++) m.add(new THREE.Mesh(new THREE.SphereGeometry(heal ? 0.09 : 0.06, 8, 6), flatMat(heal ? HEAL : HONEY, 0.9)));
      return m;
    });
    g.children.forEach((c, i) => {
      const a = t * 6 - i * 0.42;
      if (i === 0 || !heal) {
        c.position.set(Math.cos(a) * 0.75, 1.15 + 0.2 * Math.sin(t * 5 - i * 0.3), Math.sin(a) * 0.75);
        c.rotation.y = -a - Math.PI / 2;
        return;
      }
      const k = (t * 0.9 + i / 4) % 1;
      c.position.set(Math.cos(i * 1.7) * 0.5, 0.3 + 1.5 * k, Math.sin(i * 1.7) * 0.5);
      ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
    });
  }

  /** 음료를 마신 유닛: 발밑을 도는 화살표 셋 */
  refreshed(id: EntityId, pos: Vec2, t: number) {
    const g = this.hold(`drink:${id}`, pos, () => {
      const m = new THREE.Group();
      const shape = new THREE.Shape([new THREE.Vector2(-0.16, -0.12), new THREE.Vector2(0.02, 0), new THREE.Vector2(-0.16, 0.12), new THREE.Vector2(-0.04, 0.12), new THREE.Vector2(0.16, 0), new THREE.Vector2(-0.04, -0.12)]);
      for (let i = 0; i < 3; i++) {
        const c = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), flatMat(DRINK, 0.95));
        const a = (i / 3) * Math.PI * 2;
        c.position.set(Math.cos(a) * 1.02, 0.05, Math.sin(a) * 1.02);
        c.rotation.y = -a - Math.PI / 2;
        m.add(c);
      }
      return m;
    });
    g.rotation.y = -t * 2.2;
  }

  // ───────────── 던지는 병 ─────────────

  /** 기름병·꿀단지·음료캔. 주색은 팀 색, 속은 내용물 색 */
  buildBottle(kind: BottleKind, color: string): THREE.Mesh {
    const shell = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    if (kind === 'honey') {
      shell.add(part(new THREE.SphereGeometry(0.34, 18, 14).scale(1, 0.95, 1), toon(color)));
      const top = part(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 18), toon(HONEY));
      top.position.y = 0.33;
      shell.add(top);
    } else if (kind === 'drink') {
      shell.add(part(new THREE.CylinderGeometry(0.2, 0.2, 0.56, 18), toon(color)));
      const label = part(new THREE.CylinderGeometry(0.21, 0.21, 0.18, 18), toon('#ffffff'), { outline: false });
      const lid = part(new THREE.CylinderGeometry(0.15, 0.2, 0.08, 18), toon(DRINK));
      lid.position.y = 0.32;
      shell.add(label, lid);
    } else {
      shell.add(part(new THREE.CylinderGeometry(0.22, 0.25, 0.44, 16), toon(color)));
      const neck = part(new THREE.CylinderGeometry(0.08, 0.14, 0.24, 12), toon(color));
      neck.position.y = 0.33;
      const cork = part(new THREE.CylinderGeometry(0.09, 0.09, 0.1, 12), toon('#c98d4f'), { outline: false });
      cork.position.y = 0.48;
      shell.add(neck, cork);
    }
    shell.userData.dispose = () => drop(shell);
    // 떨어진 뒤 깜빡이는 처리는 재질 색을 바꾸는 대신 그대로 둔다
    shell.userData.flash = () => undefined;
    shell.userData.baseScale = 1;
    return shell;
  }

  /** 병이 깨지는 순간 */
  splash(pos: Vec2, radius: number, color: string, kind: BottleKind) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const rimMat = flatMat(color, 0.95);
    const fillMat = flatMat(color, 0.35);
    const rim = new THREE.Mesh(ring(0.9, 1), rimMat);
    const fill = new THREE.Mesh(disc(1), fillMat);
    rim.position.y = 0.08;
    fill.position.y = 0.07;
    g.add(rim, fill);
    const tint = kind === 'honey' ? HONEY : kind === 'drink' ? DRINK : '#6b4a2a';
    const drops = Array.from({ length: 12 }, (_, i) => {
      const d = part(new THREE.SphereGeometry(0.1 + 0.07 * rnd(i), 8, 6), toon(tint), { outline: false });
      g.add(d);
      return d;
    });
    this.add(g, 0.5, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      rim.scale.setScalar(radius * (0.3 + 0.7 * e));
      fill.scale.setScalar(radius * (0.3 + 0.7 * e));
      rimMat.opacity = 0.95 * (1 - k);
      fillMat.opacity = 0.35 * (1 - k);
      drops.forEach((d, i) => {
        const a = (i / 12) * Math.PI * 2 + rnd(i);
        const r = radius * (0.35 + 0.6 * rnd(i + 20)) * e;
        d.position.set(Math.cos(a) * r, 0.15 + 3.4 * k * (1 - k), Math.sin(a) * r);
        d.scale.setScalar(Math.max(0.01, 1 - k * k));
      });
    });
  }

  // ───────────── 지대 ─────────────

  /** 기름 웅덩이·불붙은 기름·구름 이불·음료. 테두리는 팀 색 */
  buildZone(z: Zone, color: string): THREE.Group {
    const g = new THREE.Group();
    g.userData.still = true;
    const rim = new THREE.Mesh(ring(z.radius - 0.1, z.radius, 56), flatMat(color, 0.95));
    rim.position.y = 0.05;
    g.add(rim);
    if (z.look === 'cloud') this.fillCloud(g, z, color);
    else if (z.look === 'drink') this.fillDrink(g, z, color);
    else this.fillOil(g, z, color);
    return g;
  }

  private fillOil(g: THREE.Group, z: Zone, color: string) {
    const pool = new THREE.Mesh(blob(z.radius, z.id), flatMat(z.lit ? '#ff7a22' : '#3a2a1c', z.lit ? 0.7 : 0.72));
    pool.position.y = 0.035;
    const tint = new THREE.Mesh(disc(z.radius), flatMat(color, z.lit ? 0.22 : 0.16));
    tint.position.y = 0.03;
    g.add(tint, pool);
    if (!z.lit) {
      const shines = [0, 1, 2, 3].map((i) => {
        const a = i * 1.7 + rnd(z.id);
        const r = z.radius * (0.25 + 0.14 * i);
        const s = new THREE.Mesh(disc(0.2 - i * 0.02, 18).scale(1.9, 1, 0.7), flatMat('#ffe2a6', 0.5));
        s.position.set(Math.cos(a) * r, 0.045, Math.sin(a) * r);
        s.rotation.y = a;
        g.add(s);
        return s;
      });
      g.userData.anim = (t: number) => shines.forEach((s, i) => ((s.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.2 * Math.sin(t * 2.4 + i * 1.6)));
      return;
    }
    const tongues = Array.from({ length: 28 }, (_, i) => {
      const a = i * 2.4;
      const r = z.radius * 0.92 * Math.sqrt((i + 0.5) / 28);
      const f = new THREE.Group();
      // 겉불은 팀 색, 속불은 노랑·주황
      const outer = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 12).scale(1, 1.9, 1).translate(0, 0.45, 0), flatMat(color, 0.4));
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.95, 9).translate(0, 0.45, 0), flatMat(i % 3 ? FIRE : EMBER, 0.95));
      inner.renderOrder = 1;
      f.add(outer, inner);
      f.position.set(Math.cos(a) * r, 0.02, Math.sin(a) * r);
      g.add(f);
      return f;
    });
    g.userData.anim = (t: number) => tongues.forEach((f, i) => f.scale.set(0.85 + 0.15 * Math.sin(t * 8 + i), 0.7 + 0.5 * Math.abs(Math.sin(t * (6 + (i % 4)) + i * 1.3)), 0.85));
  }

  private fillCloud(g: THREE.Group, z: Zone, color: string) {
    const tint = new THREE.Mesh(disc(z.radius, 48), flatMat(color, 0.24));
    tint.position.y = 0.03;
    g.add(tint);
    const puffs: THREE.Mesh[] = [];
    // 가장자리를 따라 도톰하게, 안쪽은 납작하게 깔아 유닛을 가리지 않는다
    for (let i = 0; i < 18; i++) {
      const edge = i < 12;
      const a = edge ? (i / 12) * Math.PI * 2 : i * 2.4;
      const r = edge ? z.radius - 0.42 : z.radius * (0.2 + 0.09 * (i - 12));
      const s = edge ? 0.38 + 0.08 * rnd(i) : 0.42;
      const p = new THREE.Mesh(new THREE.SphereGeometry(s, 14, 10).scale(1.15, edge ? 0.55 : 0.28, 1.15), flatMat(edge && i % 2 ? pale(color, 0.7) : '#ffffff', edge ? 0.78 : 0.5));
      p.position.set(Math.cos(a) * r, 0.08, Math.sin(a) * r);
      puffs.push(p);
      g.add(p);
    }
    g.userData.anim = (t: number) => {
      puffs.forEach((p, i) => p.scale.setScalar(1 + 0.06 * Math.sin(t * 1.8 + i * 1.3)));
      g.rotation.y = t * 0.12;
    };
  }

  private fillDrink(g: THREE.Group, z: Zone, color: string) {
    const tint = new THREE.Mesh(disc(z.radius), flatMat(color, 0.4));
    tint.position.y = 0.04;
    const can = this.buildBottle('drink', color);
    can.scale.setScalar(1.15);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(z.radius * 0.75, z.radius * 0.95, 1.5, 24, 1, true).translate(0, 0.75, 0), flatMat(DRINK, 0.18));
    g.add(tint, can, beam);
    g.userData.anim = (t: number) => {
      can.position.y = 0.62 + 0.1 * Math.sin(t * 3);
      can.rotation.y = t * 1.8;
    };
  }

  /** 기름에 불이 확 옮겨붙는다 */
  ignite(pos: Vec2, radius: number, color: string) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const mat = flatMat(color, 0.9);
    const hot = flatMat(EMBER, 0.8);
    const rim = new THREE.Mesh(ring(0.86, 1), mat);
    const flash = new THREE.Mesh(disc(1), hot);
    rim.position.y = 0.09;
    flash.position.y = 0.08;
    g.add(rim, flash);
    this.add(g, 0.4, (k) => {
      const e = radius * (1 - Math.pow(1 - k, 2));
      rim.scale.setScalar(Math.max(0.05, e));
      flash.scale.setScalar(Math.max(0.05, e));
      mat.opacity = 0.9 * (1 - k);
      hot.opacity = 0.8 * (1 - k) * (1 - k);
    });
  }

  /** 잠드는 순간: 솜털이 퐁 */
  dozeOff(pos: Vec2) {
    this.burst(pos, '#ffffff', '#cfd6ff', 1.1, 9, 0.5);
  }

  /** 찻잔이 부딪혀 깨진다 */
  cupBreak(pos: Vec2, color: string) {
    this.burst(pos, color, '#fbf4e6', 0.9, 8, 0.4);
  }

  /** 음료를 마셨다 */
  sip(pos: Vec2) {
    this.burst(pos, DRINK, '#ffffff', 1.2, 10, 0.55);
  }

  private burst(pos: Vec2, rimColor: string, bitColor: string, radius: number, n: number, dur: number) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const mat = flatMat(rimColor, 0.95);
    const rim = new THREE.Mesh(ring(0.84, 1), mat);
    rim.position.y = 0.1;
    g.add(rim);
    const bits = Array.from({ length: n }, (_, i) => {
      const b = part(new THREE.IcosahedronGeometry(0.11 + 0.05 * rnd(i), 0), toon(bitColor), { outline: false });
      g.add(b);
      return b;
    });
    this.add(g, dur, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      rim.scale.setScalar(radius * (0.3 + 0.7 * e));
      mat.opacity = 0.95 * (1 - k);
      bits.forEach((b, i) => {
        const a = (i / n) * Math.PI * 2;
        b.position.set(Math.cos(a) * radius * e, 0.6 + 2.6 * k * (1 - k), Math.sin(a) * radius * e);
        b.rotation.set(k * 9, k * 7, 0);
        b.scale.setScalar(Math.max(0.01, 1 - k * k));
      });
    });
  }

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
