import * as THREE from 'three';
import type { EntityId, Lob, Projectile, Vec2, Zone } from '../../game/types';
import { part, toon } from '../toon';
import { blob, disc, drop, flatMat, pale, ring, rnd } from './kitchenFx';

/**
 * SKID·GAVEL·BLOT·BAIT·FOLIO(docs/30)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다.
 * 탄·범위의 주색은 보는 사람 기준 팀 색을 받아 쓰고, 크림·금·잉크 색은 장식에만 쓴다.
 */
const CREAM = '#fff4e0';
const GOLD = '#f2c14e';
const INK = '#17143a';
const SPARK = '#ffd24a';

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
}

export class TroupeFx {
  private fx: Fx[] = [];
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
    if (p.boomerang?.page) return { obj: this.page(color, p.radius), lift: 0.65 };
    if (p.verdict) return { obj: this.scroll(color, p.radius), lift: 0.7 };
    if (p.reel) return { obj: this.hook(color, p.radius), lift: 0.75 };
    if (p.isSuper) return null;
    if (ownerId === 'skid') return { obj: this.plate(color, p.radius), lift: 0.65 };
    if (ownerId === 'gavel') return { obj: this.echo(color, p.radius), lift: 0.7 };
    if (ownerId === 'folio') return { obj: this.bookmark(color, p.radius), lift: 0.6 };
    return null;
  }

  private own(g: THREE.Group, anim?: (t: number) => void): THREE.Group {
    g.userData.dispose = () => drop(g);
    if (anim) g.userData.anim = anim;
    return g;
  }

  private tail(g: THREE.Group, r: number, len: number, color: string, opacity = 0.3) {
    g.add(new THREE.Mesh(new THREE.ConeGeometry(r, len, 12, 1, true).rotateZ(Math.PI / 2).translate(-len / 2, 0, 0), flatMat(color, opacity)));
  }

  /** SKID 접시: 팀 색 테두리에 크림색 가운데, 핑그르르 돈다 */
  private plate(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const dish = new THREE.Group();
    dish.add(part(new THREE.CylinderGeometry(r * 1.3, r * 0.8, r * 0.4, 26), toon(color)));
    const well = part(new THREE.CylinderGeometry(r * 0.85, r * 0.85, r * 0.1, 24), toon(CREAM), { outline: false });
    well.position.y = r * 0.2;
    dish.add(well);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const pea = part(new THREE.SphereGeometry(r * 0.22, 10, 8), toon(i ? '#2ec4b6' : SPARK), { outline: false });
      pea.position.set(Math.cos(a) * r * 0.4, r * 0.34, Math.sin(a) * r * 0.4);
      dish.add(pea);
    }
    g.add(dish);
    this.tail(g, r * 0.9, r * 5, color);
    return this.own(g, (t) => (dish.rotation.y = t * 16));
  }

  /** GAVEL 울림: 앞으로 밀려가는 동그란 소리 고리 셋 */
  private echo(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const rings = [0, 1, 2].map((i) => {
      const m = part(new THREE.TorusGeometry(r * (1.15 - i * 0.25), r * 0.2, 8, 26).rotateY(Math.PI / 2), toon(i === 1 ? pale(color, 0.55) : color), { outline: i === 0 });
      m.position.x = -i * r * 1.5;
      g.add(m);
      return m;
    });
    const core = part(new THREE.OctahedronGeometry(r * 0.55, 0).scale(1.8, 1, 1), toon(GOLD));
    g.add(core);
    this.tail(g, r * 0.7, r * 7, color, 0.25);
    return this.own(g, (t) => {
      rings.forEach((m, i) => m.scale.setScalar(1 + 0.16 * Math.sin(t * 22 - i * 1.4)));
      core.rotation.x = t * 12;
    });
  }

  /** GAVEL 판결문: 팀 색 두루마리에 금 도장 */
  private scroll(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const paper = new THREE.Group();
    paper.add(part(new THREE.BoxGeometry(r * 2, r * 0.18, r * 2.2), toon(CREAM)));
    for (const s of [-1, 1]) {
      const rod = part(new THREE.CylinderGeometry(r * 0.24, r * 0.24, r * 2.5, 14).rotateX(Math.PI / 2), toon(color));
      rod.position.set(s * r, r * 0.05, 0);
      paper.add(rod);
    }
    for (let i = 0; i < 3; i++) {
      const line = part(new THREE.BoxGeometry(r * 0.13, r * 0.06, r * (1.5 - i * 0.25)), toon(color), { outline: false });
      line.position.set(r * (0.5 - i * 0.36), r * 0.14, 0);
      paper.add(line);
    }
    const seal = part(new THREE.CylinderGeometry(r * 0.3, r * 0.3, r * 0.16, 16), toon(GOLD));
    seal.position.set(-r * 0.6, r * 0.16, r * 0.45);
    paper.add(seal);
    paper.rotation.z = 0.5;
    g.add(paper);
    this.tail(g, r * 0.95, r * 5.5, color, 0.35);
    return this.own(g, (t) => (paper.rotation.x = Math.sin(t * 9) * 0.35));
  }

  /** BAIT 낚싯바늘: 팀 색 찌와 쇠 갈고리. 줄은 rope()가 그린다 */
  private hook(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const bob = part(new THREE.SphereGeometry(r * 0.85, 18, 14), toon(color));
    const belt = part(new THREE.TorusGeometry(r * 0.83, r * 0.14, 8, 22).rotateY(Math.PI / 2), toon('#ffffff'), { outline: false });
    const bend = part(new THREE.TorusGeometry(r * 0.72, r * 0.17, 8, 20, Math.PI * 1.25).rotateZ(-Math.PI * 0.75), toon('#dfe6ee'));
    bend.position.x = r * 1.5;
    const barb = part(new THREE.ConeGeometry(r * 0.28, r * 0.7, 8), toon('#dfe6ee'));
    barb.position.set(r * 1.05, r * 0.72, 0);
    barb.rotation.z = 0.7;
    g.add(bob, belt, bend, barb);
    return this.own(g, (t) => (g.rotation.x = Math.sin(t * 18) * 0.25));
  }

  /** FOLIO 책갈피: 팀 색 길쭉한 쪽지에 노란 술 */
  private bookmark(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const card = new THREE.Group();
    const s = new THREE.Shape([new THREE.Vector2(r * 1.5, 0), new THREE.Vector2(r * 0.9, r * 0.75), new THREE.Vector2(-r * 1.3, r * 0.75), new THREE.Vector2(-r * 1.3, -r * 0.75), new THREE.Vector2(r * 0.9, -r * 0.75)]);
    card.add(part(new THREE.ExtrudeGeometry(s, { depth: r * 0.22, bevelEnabled: false }).rotateX(-Math.PI / 2), toon(color)));
    const stripe = part(new THREE.BoxGeometry(r * 1.6, r * 0.08, r * 0.28), toon(CREAM), { outline: false });
    stripe.position.set(-r * 0.2, r * 0.26, 0);
    card.add(stripe);
    const tassel = part(new THREE.CapsuleGeometry(r * 0.13, r * 1.1, 4, 8).rotateZ(Math.PI / 2), toon(GOLD), { outline: false });
    tassel.position.x = -r * 1.9;
    card.add(tassel);
    g.add(card);
    return this.own(g, (t) => (card.rotation.x = Math.sin(t * 24) * 0.5));
  }

  /** FOLIO 책장: 펄럭이는 커다란 낱장. 테두리는 팀 색 */
  private page(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const leaf = new THREE.Group();
    const wings = [-1, 1].map((s) => {
      const w = new THREE.Group();
      const edge = part(new THREE.BoxGeometry(r * 2, r * 0.14, r * 1.05), toon(color));
      const sheet = part(new THREE.BoxGeometry(r * 1.62, r * 0.17, r * 0.78), toon(CREAM), { outline: false });
      edge.position.z = sheet.position.z = s * r * 0.55;
      w.add(edge, sheet);
      for (let i = 0; i < 3; i++) {
        const ln = part(new THREE.BoxGeometry(r * 1.2, r * 0.19, r * 0.07), toon('#8a7f95'), { outline: false });
        ln.position.z = s * r * (0.34 + i * 0.2);
        w.add(ln);
      }
      leaf.add(w);
      return w;
    });
    g.add(leaf);
    this.tail(g, r * 0.9, r * 4, color, 0.3);
    return this.own(g, (t) => {
      wings.forEach((w, i) => (w.rotation.x = (i ? -1 : 1) * (0.25 + 0.4 * Math.sin(t * 15))));
      leaf.rotation.y = t * 4;
    });
  }

  // ───────────── BLOT 잉크 ─────────────

  /** 잉크 덩이: 팀 색 물방울에 짙은 남색 얼룩. 작은 덩이는 갈라져 나온 것 */
  buildInk(l: Lob, color: string): THREE.Mesh {
    const k = l.droplet ? 0.2 : l.isSuper ? 0.42 : 0.28;
    const shell = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const body = part(new THREE.SphereGeometry(k, 20, 16), toon(color));
    shell.add(body);
    // 삐죽삐죽 튄 물방울(팀 색)과 아래로 흘러내리는 짙은 잉크
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      const up = 0.75 - (i / 8) * 1.5;
      const w = Math.sqrt(1 - Math.min(0.95, up * up));
      const d = part(new THREE.SphereGeometry(k * (0.24 + 0.2 * rnd(i + k)), 12, 10), toon(color));
      d.position.set(Math.cos(a) * k * 0.95 * w, k * up, Math.sin(a) * k * 0.95 * w);
      shell.add(d);
    }
    const sag = part(new THREE.SphereGeometry(k * 0.98, 18, 12, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38), toon(INK), { outline: false });
    sag.scale.setScalar(1.06);
    shell.add(sag);
    const shine = part(new THREE.SphereGeometry(k * 0.2, 8, 6), toon('#ffffff'), { outline: false });
    shine.position.set(-k * 0.35, k * 0.8, k * 0.25);
    shell.add(shine);
    const white = toon(`#${pale(color, 0.6).getHexString()}`);
    const base = body.material;
    shell.userData.flash = (on: boolean) => (body.material = on ? white : base);
    shell.userData.baseScale = 1;
    shell.userData.dispose = () => drop(shell);
    return shell;
  }

  /** 잉크가 터진다 */
  inkBurst(pos: Vec2, radius: number, color: string) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const stain = flatMat(INK, 0.6);
    const fillM = flatMat(color, 0.55);
    const rimM = flatMat(color, 0.95);
    const pool = new THREE.Mesh(blob(1, Math.round(pos.x * 7 + pos.y * 13)), stain);
    const fill = new THREE.Mesh(disc(1), fillM);
    const rim = new THREE.Mesh(ring(0.9, 1), rimM);
    pool.position.y = 0.08;
    fill.position.y = 0.07;
    rim.position.y = 0.09;
    g.add(pool, fill, rim);
    const drops = Array.from({ length: 11 }, (_, i) => {
      const d = part(new THREE.SphereGeometry(0.1 + 0.08 * rnd(i), 9, 7), toon(i % 2 ? INK : color), { outline: false });
      g.add(d);
      return d;
    });
    this.add(g, 0.5, (k) => {
      const e = radius * (1 - Math.pow(1 - Math.min(1, k * 1.5), 3));
      for (const m of [pool, fill, rim]) m.scale.setScalar(Math.max(0.05, e));
      stain.opacity = 0.6 * (1 - k * k);
      fillM.opacity = 0.55 * (1 - k);
      rimM.opacity = 0.95 * (1 - k);
      drops.forEach((d, i) => {
        const a = (i / 11) * Math.PI * 2 + rnd(i);
        const r = e * (0.4 + 0.6 * rnd(i + 9));
        d.position.set(Math.cos(a) * r, 0.2 + 3.6 * k * (1 - k), Math.sin(a) * r);
        d.scale.setScalar(Math.max(0.01, 1 - k * k));
      });
    });
  }

  /** 잉크가 적에게 철썩 붙는다 */
  inkStick(pos: Vec2) {
    this.burst(pos, INK, INK, 0.8, 7, 0.3);
  }

  // ───────────── SKID ─────────────

  /** 불꽃 자국: 판정과 같은 폭의 둥근 띠. 길이는 syncTrail이 맞춘다 */
  buildTrail(z: Zone, color: string): THREE.Group {
    const g = new THREE.Group();
    g.userData.still = true;
    const band = new THREE.Mesh(new THREE.PlaneGeometry(1, z.radius * 2).rotateX(-Math.PI / 2).translate(0.5, 0, 0), flatMat(color, 0.45));
    band.name = 'band';
    band.position.y = 0.04;
    const caps = [-1, 1].map((s) => {
      const c = new THREE.Mesh(new THREE.CircleGeometry(z.radius, 20, s < 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2), flatMat(color, 0.45));
      c.position.y = 0.04;
      c.name = s < 0 ? 'start' : 'end';
      return c;
    });
    // 바퀴 자국 두 줄
    for (const s of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.1).rotateX(-Math.PI / 2).translate(0.5, 0, s * z.radius * 0.45), flatMat(INK, 0.55));
      rail.name = 'rail';
      rail.position.y = 0.05;
      g.add(rail);
    }
    g.add(band, ...caps);
    const fires = Array.from({ length: 12 }, (_, i) => {
      const f = new THREE.Group();
      const outer = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10).scale(1, 1.9, 1).translate(0, 0.25, 0), flatMat(color, 0.5));
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.5, 8).translate(0, 0.25, 0), flatMat(i % 2 ? '#ff8a2a' : SPARK, 0.95));
      inner.renderOrder = 1;
      f.add(outer, inner);
      g.add(f);
      return f;
    });
    g.userData.fires = fires;
    g.userData.anim = (t: number) => fires.forEach((f, i) => f.scale.set(1, 0.6 + 0.6 * Math.abs(Math.sin(t * (7 + (i % 3)) + i * 1.7)), 1));
    this.syncTrail(g, z);
    return g;
  }

  /** 미끄러지는 동안 띠가 늘어난다 */
  syncTrail(g: THREE.Group, z: Zone) {
    const end = z.end ?? z.pos;
    const dx = end.x - z.pos.x;
    const dy = end.y - z.pos.y;
    const len = Math.max(0.01, Math.hypot(dx, dy));
    g.rotation.y = -Math.atan2(dy, dx);
    for (const c of g.children) if (c.name === 'band' || c.name === 'rail') c.scale.x = len;
    g.getObjectByName('end')!.position.x = len;
    (g.userData.fires as THREE.Group[]).forEach((f, i) => f.position.set((len * (i + 0.5)) / 12, 0.02, (rnd(i) - 0.5) * z.radius * 1.3));
  }

  // ───────────── GAVEL ─────────────

  /** 유죄 표시: 발밑의 팀 색 톱니 고리 + 옆에 뜬 작은 법봉 */
  guilty(id: EntityId, pos: Vec2, color: string, t: number) {
    const g = this.hold(`guilty:${id}`, pos, () => {
      const m = new THREE.Group();
      const seal = new THREE.Group();
      seal.name = 'seal';
      seal.add(new THREE.Mesh(ring(0.78, 0.9), flatMat(color, 0.95)));
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const d = new THREE.Mesh(new THREE.CircleGeometry(0.1, 3).rotateX(-Math.PI / 2), flatMat(GOLD, 1));
        d.position.set(Math.cos(a) * 0.95, 0.005, Math.sin(a) * 0.95);
        d.rotation.y = -a;
        seal.add(d);
      }
      seal.position.y = 0.045;
      const gavel = new THREE.Group();
      gavel.name = 'gavel';
      const head = part(new THREE.CylinderGeometry(0.13, 0.13, 0.36, 14).rotateZ(Math.PI / 2), toon(GOLD));
      const grip = part(new THREE.CylinderGeometry(0.045, 0.045, 0.42, 8).translate(0, -0.28, 0), toon('#7a4a2c'));
      gavel.add(head, grip);
      m.add(seal, gavel);
      return m;
    });
    g.getObjectByName('seal')!.rotation.y = t * 0.9;
    const gv = g.getObjectByName('gavel')!;
    gv.position.set(0.72, 1.35 + 0.05 * Math.sin(t * 3), 0);
    gv.rotation.z = -0.35 - 0.5 * Math.max(0, Math.sin(t * 5));
  }

  /** 판결이 내려진 순간: 법봉이 쾅. from이 있으면 거기서 옮겨 온다 */
  convict(pos: Vec2, color: string, from?: Vec2) {
    this.burst(pos, color, GOLD, 1.3, 10, 0.45);
    if (from) this.zap(from, pos, GOLD);
  }

  private zap(a: Vec2, b: Vec2, color: string) {
    const g = new THREE.Group();
    g.position.set(a.x, 0.7, a.y);
    const len = Math.max(0.01, Math.hypot(b.x - a.x, b.y - a.y));
    g.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
    const mat = flatMat(color, 0.9);
    g.add(new THREE.Mesh(new THREE.PlaneGeometry(len, 0.16).rotateX(-Math.PI / 2).translate(len / 2, 0, 0), mat));
    this.add(g, 0.35, (k) => (mat.opacity = 0.9 * (1 - k)));
  }

  // ───────────── BAIT ─────────────

  /** 낚싯줄: 손에서 바늘까지. 한 프레임이라도 안 부르면 사라진다 */
  rope(id: EntityId, from: Vec2, to: Vec2, color: string) {
    const g = this.hold(`rope:${id}`, from, () => {
      const m = new THREE.Group();
      m.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 8).rotateZ(Math.PI / 2).translate(0.5, 0, 0), flatMat(color, 0.55)));
      m.add(new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1, 6).rotateZ(Math.PI / 2).translate(0.5, 0, 0), flatMat('#ffffff', 1)));
      return m;
    });
    g.position.y = 0.85;
    g.rotation.y = -Math.atan2(to.y - from.y, to.x - from.x);
    g.scale.x = Math.max(0.01, Math.hypot(to.x - from.x, to.y - from.y));
  }

  /** 바늘이 걸렸다 */
  hooked(pos: Vec2, color: string) {
    this.burst(pos, color, '#dff4ff', 0.9, 8, 0.35);
  }

  /** 진화 BAIT: 벽에 도착하며 둘레를 기절시킨다 */
  reelSlam(pos: Vec2, radius: number, color: string) {
    this.burst(pos, color, '#bfe9ff', radius, 14, 0.5);
  }

  // ───────────── 공통 ─────────────

  private burst(pos: Vec2, rimColor: string, bitColor: string, radius: number, n: number, dur: number) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const mat = flatMat(rimColor, 0.95);
    const rim = new THREE.Mesh(ring(0.84, 1), mat);
    rim.position.y = 0.1;
    g.add(rim);
    const bits = Array.from({ length: n }, (_, i) => {
      const b = part(new THREE.IcosahedronGeometry(0.1 + 0.05 * rnd(i), 0), toon(bitColor), { outline: false });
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
