import * as THREE from 'three';
import { EVOLUTION_ABILITY } from '../../data/evolution';
import { getFighter } from '../../data/fighters';
import { CONVERGE_MIN_DIST, convergeOffset } from '../../game/sim';
import type { EntityId, Projectile, Vec2 } from '../../game/types';
import { part, toon } from '../toon';

/**
 * TREMOR·KILN·BELLOWS·BEACON·COG의 코드 이펙트·투사체·조준 도형. 모두 이 프로젝트의 오리지널 도형이다(이미지 파일 없음).
 * 판정·수치는 sim과 FIGHTERS가 정하고 여기는 그리기만 한다. 탄·범위 색은 보는 사람 기준 우리 파랑 / 상대 빨강을 받아 쓴다.
 */

const AIM_SEG = 28;
/** 던진 구슬이 솟는 높이(battleView의 LOB_HEIGHT와 같다) */
const LOB_HEIGHT = 2.6;

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

interface ClayTile {
  group: THREE.Group;
  untilTick: number;
  age: number;
}

interface TremorView {
  group: THREE.Group;
  fill: THREE.Mesh;
  rim: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  rimMat: THREE.MeshBasicMaterial;
  beat: number;
}

const flatRing = (r0: number, r1: number, seg = 56) => new THREE.RingGeometry(r0, r1, seg).rotateX(-Math.PI / 2);
const flatDisc = (r: number, seg = 48) => new THREE.CircleGeometry(r, seg).rotateX(-Math.PI / 2);
const light = (color: string, k = 0.5) => new THREE.Color(color).lerp(new THREE.Color('#ffffff'), k);

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if ((c as THREE.Sprite).isSprite) return void (c as THREE.Sprite).material.dispose();
    if (!m.isMesh) return;
    m.geometry.dispose();
    // toon() 재질은 모두가 함께 쓰므로 지우지 않는다
    if ((m.material as THREE.Material).type === 'MeshBasicMaterial') (m.material as THREE.Material).dispose();
  });
  o.removeFromParent();
}

/** 톱니 모양(바깥 반지름 r) */
function gearShape(r: number, teeth: number): THREE.Shape {
  const s = new THREE.Shape();
  const n = teeth * 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = i % 4 < 2 ? r : r * 0.74;
    if (i === 0) s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, r * 0.28, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return s;
}

const FLAME_HOT = new THREE.Color('#ffe27a');
const FLAME_MID = new THREE.Color('#ff9430');
const FLAME_END = new THREE.Color('#e8481c');
let flameTex: THREE.Texture | null = null;
/** 가장자리가 흐린 둥근 불길 한 덩이(흰색, 재질 색을 곱한다). 모두가 함께 쓴다 */
function flameTexture(): THREE.Texture {
  if (flameTex) return flameTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const grad = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = grad;
  x.fillRect(0, 0, 64, 64);
  flameTex = new THREE.CanvasTexture(c);
  return flameTex;
}

const THREAD_STITCHES = 16;
interface ThreadView {
  group: THREE.Group;
  stitches: THREE.Mesh[];
  band: THREE.Mesh;
  needle: THREE.Mesh;
  home: Vec2;
}

export class WorkshopFx {
  private fx: Fx[] = [];
  private readonly clay = new Map<string, ClayTile>();
  private readonly tremor = new Map<EntityId, TremorView>();
  private readonly thread = new Map<EntityId, ThreadView>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly shake: (amp: number, dur: number) => void,
  ) {}

  /** 테스트용: 서 있는 흙벽 칸 수 / 지금 보이는 이펙트 수 */
  get clayCount(): number {
    return this.clay.size;
  }
  get active(): number {
    return this.fx.length;
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void) {
    this.scene.add(obj);
    this.fx.push({ obj, age: 0, dur, step, dispose: () => disposeTree(obj) });
  }

  // ───────────── 투사체 ─────────────

  /** 다섯 파이터의 전용 투사체. 해당 없으면 null */
  buildShot(p: Projectile, color: string, ownerId?: string): { obj: THREE.Group; lift: number } | null {
    if (p.gale) return { obj: this.buildGale(p.gale.width, color), lift: 0.1 };
    if (p.bird) return { obj: this.buildBird(color, p.bird.aoeRadius), lift: 1.0 };
    if (p.clay) return { obj: this.buildClay(color, p.radius), lift: p.radius + 0.06 };
    if (p.gear || (ownerId === 'cog' && !p.isSuper)) return { obj: this.buildGear(color, p.radius), lift: 0.6 };
    if (p.curHpRatio) return { obj: this.buildScissors(color, p.radius), lift: 0.7 };
    if (p.curve) return { obj: this.buildLight(color, p.radius), lift: 0.7 };
    return null;
  }

  /** 날아가는 중이거나 구르는 흙구슬: 팀 색 구슬 + 찰흙 얼룩 */
  buildClay(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const ball = new THREE.Group();
    ball.name = 'clayBall';
    ball.add(part(new THREE.SphereGeometry(r * 1.15, 18, 14), toon(color)));
    for (let i = 0; i < 7; i++) {
      const spot = part(new THREE.SphereGeometry(r * 0.42, 8, 6), toon('#a8623c'), { outline: false });
      const a = i * 2.4;
      const y = 1 - (2 * (i + 0.5)) / 7;
      const q = Math.sqrt(1 - y * y);
      spot.position.set(Math.cos(a) * q, y, Math.sin(a) * q).multiplyScalar(r * 0.86);
      ball.add(spot);
    }
    const shadow = new THREE.Mesh(flatDisc(r * 1.2, 20), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.25, depthWrite: false }));
    shadow.position.y = -r - 0.03;
    shadow.name = 'clayShadow';
    g.add(ball, shadow);
    g.userData.dispose = () => disposeTree(g);
    return g;
  }

  private buildGear(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const R = r * 1.45;
    const body = part(new THREE.ExtrudeGeometry(gearShape(R, 8), { depth: 0.1, bevelEnabled: false }).rotateX(-Math.PI / 2), toon(color));
    const hub = new THREE.Mesh(flatRing(R * 0.3, R * 0.5, 20), new THREE.MeshBasicMaterial({ color: light(color, 0.75) }));
    hub.position.y = 0.11;
    const halo = new THREE.Mesh(flatDisc(R * 1.25, 24), new THREE.MeshBasicMaterial({ color: light(color), transparent: true, opacity: 0.35, depthWrite: false }));
    halo.position.y = -0.02;
    g.add(body, hub, halo);
    g.userData.spin = 13;
    g.userData.dispose = () => disposeTree(g);
    return g;
  }

  /** BOBBIN 재단 가위: 앞으로 날아가며 두 날이 싹둑거린다. 날과 손잡이 모두 팀 색 */
  private buildScissors(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const k = r / 0.25;
    for (const s of [-1, 1]) {
      const half = new THREE.Group();
      half.name = s < 0 ? 'bladeL' : 'bladeR';
      const blade = part(new THREE.ConeGeometry(0.085, 0.62, 4).rotateZ(-Math.PI / 2).scale(1, 0.45, 1), toon(light(color, 0.55).getStyle()));
      blade.position.set(0.3, 0, s * 0.03);
      const arm = part(new THREE.CapsuleGeometry(0.04, 0.2, 4, 8).rotateZ(Math.PI / 2), toon(color));
      arm.position.set(-0.12, 0, -s * 0.04);
      const loop = part(new THREE.TorusGeometry(0.12, 0.045, 8, 18).rotateX(Math.PI / 2), toon(color));
      loop.position.set(-0.34, 0, -s * 0.13);
      half.add(blade, arm, loop);
      g.add(half);
    }
    const halo = new THREE.Mesh(flatDisc(0.36, 24), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false }));
    halo.position.y = -0.05;
    g.add(halo);
    g.scale.setScalar(k);
    g.userData.heading = true;
    g.userData.dispose = () => disposeTree(g);
    return g;
  }

  // ───────────── BOBBIN ─────────────

  /** 왕복 박음질: 출발한 자리와 몸 사이에 팀 색 실(땀)을 잇고 앞에 바늘을 띄운다. home이 없으면 치운다 */
  syncThread(id: EntityId, home: Vec2 | null, pos: Vec2, dir: number, color: string) {
    let v = this.thread.get(id);
    if (!home) {
      if (v) {
        this.thread.delete(id);
        disposeTree(v.group);
      }
      return;
    }
    if (!v) {
      const group = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color });
      const stitches: THREE.Mesh[] = [];
      for (let i = 0; i < THREAD_STITCHES; i++) {
        const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.24, 3, 8).rotateZ(Math.PI / 2), mat);
        stitches.push(m);
        group.add(m);
      }
      const band = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false }));
      band.position.y = 0.05;
      const needle = part(new THREE.ConeGeometry(0.09, 1.1, 10).rotateZ(-Math.PI / 2), toon(light(color, 0.6).getStyle()));
      group.add(band, needle);
      this.scene.add(group);
      v = { group, stitches, band, needle, home: { ...home } };
      this.thread.set(id, v);
    }
    const dx = pos.x - home.x;
    const dy = pos.y - home.y;
    const l = Math.hypot(dx, dy);
    v.group.position.set(home.x, 0, home.y);
    if (l > 0.05) v.group.rotation.y = -Math.atan2(dy, dx);
    v.stitches.forEach((m, i) => {
      const x = 0.2 + i * 0.42;
      m.visible = x < l;
      m.position.set(x, 0.12 + (i % 2) * 0.05, 0);
    });
    v.band.scale.x = Math.max(0.01, l);
    v.band.position.x = l / 2;
    const forward = Math.cos(dir) * dx + Math.sin(dir) * dy >= 0;
    v.needle.position.set(l + (forward ? 0.85 : -0.85), 0.6, 0);
    v.needle.rotation.y = forward ? 0 : Math.PI;
  }

  /** BEACON 빛줄기 한 발: 앞이 뾰족한 빛 조각 + 꼬리 */
  private buildLight(color: string, r: number): THREE.Group {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(r, 0).scale(2.4, 0.8, 0.8), new THREE.MeshBasicMaterial({ color: light(color, 0.8) }));
    const shell = new THREE.Mesh(new THREE.OctahedronGeometry(r * 1.5, 0).scale(2.3, 0.8, 0.9), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false }));
    const tail = new THREE.Mesh(new THREE.ConeGeometry(r * 0.9, 1.0, 10, 1, true).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }));
    tail.position.x = -0.75;
    g.add(tail, shell, core);
    g.userData.heading = true;
    g.userData.dispose = () => disposeTree(g);
    return g;
  }

  /** BEACON 등불 새: 몸 = 등불, 팔랑이는 날개, 바닥에는 터질 범위 */
  private buildBird(color: string, blast: number): THREE.Group {
    const g = new THREE.Group();
    const bird = new THREE.Group();
    bird.name = 'bird';
    const body = part(new THREE.SphereGeometry(0.24, 16, 12).scale(1.35, 1, 1), toon(color));
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), new THREE.MeshBasicMaterial({ color: '#fff3b0' }));
    belly.position.set(0.1, 0.12, 0);
    const head = part(new THREE.SphereGeometry(0.16, 14, 10), toon(color));
    head.position.set(0.34, 0.16, 0);
    const beak = part(new THREE.ConeGeometry(0.06, 0.18, 8).rotateZ(-Math.PI / 2), toon('#ffb52e'), { outline: false });
    beak.position.set(0.53, 0.15, 0);
    const tail = part(new THREE.ConeGeometry(0.13, 0.34, 8).rotateZ(Math.PI / 2), toon(color));
    tail.position.set(-0.4, 0.04, 0);
    bird.add(body, belly, head, beak, tail);
    for (const s of [-1, 1]) {
      const eye = part(new THREE.SphereGeometry(0.035, 8, 6), toon('#20162e'), { outline: false });
      eye.position.set(0.42, 0.22, s * 0.1);
      bird.add(eye);
      const wing = new THREE.Group();
      wing.name = s < 0 ? 'wingL' : 'wingR';
      const w = part(new THREE.SphereGeometry(0.3, 14, 10).scale(0.62, 0.14, 1.15), toon(light(color, 0.3).getStyle()));
      w.position.z = s * 0.34;
      wing.add(w);
      wing.position.set(0, 0.08, s * 0.14);
      bird.add(wing);
    }
    const ring = new THREE.Mesh(flatRing(blast - 0.07, blast, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false }));
    ring.position.y = -0.95;
    const glow = new THREE.Mesh(flatDisc(blast, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, depthWrite: false }));
    glow.position.y = -0.96;
    g.add(bird, ring, glow);
    g.userData.heading = true;
    g.userData.dispose = () => disposeTree(g);
    return g;
  }

  /** BELLOWS 열풍: 로컬 +x로 나아가는 폭 width의 불바람. 앞머리 선(= 판정선)과 바닥 띠·양옆 테두리는 팀 색, 그 위로 불꽃·불티가 인다 */
  private buildGale(width: number, color: string): THREE.Group {
    const g = new THREE.Group();
    const flat = (len: number, w: number, c: THREE.ColorRepresentation, opacity: number, x: number, y: number, z = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity, depthWrite: false }));
      m.position.set(x, y, z);
      g.add(m);
    };
    flat(2.2, width, color, 0.34, -1.1, -0.03);
    flat(1.5, width * 0.94, '#ff7a1f', 0.3, -0.85, -0.02);
    flat(0.7, width * 0.94, '#ffc14a', 0.36, -0.42, -0.01);
    for (const s of [-1, 1]) flat(2.2, 0.1, color, 0.9, -1.1, 0, (s * width) / 2);
    flat(0.2, width, color, 1, 0, 0.01);
    // 앞머리에서 일어나 뒤로 말려 사라지는 부드러운 불길(밝은 노랑 → 주황 → 붉은 끝)
    const n = 40;
    for (let i = 0; i < n; i++) {
      const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTexture(), transparent: true, depthWrite: false }));
      f.name = 'flame';
      f.userData.phase = (i * 0.618) % 1;
      f.userData.size = 0.5 + ((i * 7) % 5) * 0.11;
      f.position.z = -width / 2 + 0.2 + ((((i * 13) % n) + 0.5) * (width - 0.4)) / n;
      g.add(f);
    }
    // 뒤로 흩날리는 불티와 열기 줄기
    for (let i = 0; i < 12; i++) {
      const ember = new THREE.Mesh(new THREE.SphereGeometry(0.05 + (i % 3) * 0.015, 6, 5), new THREE.MeshBasicMaterial({ color: i % 2 ? '#ffe08a' : '#ff8a2a', transparent: true, depthWrite: false }));
      ember.name = 'ember';
      ember.userData.phase = (i * 0.37) % 1;
      ember.position.z = -width / 2 + ((((i * 5) % 12) + 0.5) * width) / 12;
      g.add(ember);
    }
    for (let i = 0; i < 6; i++) {
      const streak = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.9 + (i % 3) * 0.25, 3, 6).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: 0.6, depthWrite: false }));
      streak.name = 'streak';
      streak.userData.phase = i * 1.7;
      streak.position.set(-1.1 - (i % 2) * 0.3, 0.3 + (i % 3) * 0.28, -width / 2 + ((i + 0.5) * width) / 6);
      g.add(streak);
    }
    g.userData.dispose = () => disposeTree(g);
    return g;
  }

  /** 매 프레임: 구르기·날갯짓·진행 방향. vel은 마지막 틱의 이동량 */
  animateShot(obj: THREE.Object3D, move: Vec2, moved: number, t: number, dt: number) {
    if (obj.userData.heading && Math.hypot(move.x, move.y) > 1e-3) obj.rotation.y = -Math.atan2(move.y, move.x);
    const bl = obj.getObjectByName('bladeL');
    if (bl) {
      const open = 0.12 + 0.3 * Math.abs(Math.sin(t * 16));
      bl.rotation.y = open;
      obj.getObjectByName('bladeR')!.rotation.y = -open;
    }
    const ball = obj.getObjectByName('clayBall');
    if (ball) {
      ball.rotation.z -= moved * 3.2;
      // 멈춰 서면 곧 터진다는 표시로 부풀었다 줄었다 한다
      ball.scale.setScalar(moved < 1e-4 ? 1 + 0.14 * Math.abs(Math.sin(t * 14)) : 1);
    }
    const bird = obj.getObjectByName('bird');
    if (bird) {
      bird.position.y = Math.sin(t * 6) * 0.06;
      const flap = Math.sin(t * 22) * 0.7;
      obj.getObjectByName('wingL')!.rotation.x = flap;
      obj.getObjectByName('wingR')!.rotation.x = -flap;
    }
    for (const c of obj.children) {
      const phase = c.userData.phase as number;
      if (c.name === 'streak') c.position.x -= Math.sin(t * 9 + phase) * dt * 1.4;
      else if (c.name === 'flame') {
        const k = (t * 2.2 + phase) % 1;
        const m = (c as THREE.Sprite).material;
        c.position.x = -0.05 - k * 1.7;
        c.position.y = 0.2 + Math.sin(k * Math.PI * 0.6) * 0.6;
        c.scale.setScalar((c.userData.size as number) * (0.75 + 0.5 * Math.sin(Math.PI * Math.min(1, k * 1.3))));
        if (k < 0.4) m.color.copy(FLAME_HOT).lerp(FLAME_MID, k / 0.4);
        else m.color.copy(FLAME_MID).lerp(FLAME_END, (k - 0.4) / 0.6);
        m.opacity = 0.9 * Math.min(1, k * 8) * (1 - k * k);
      } else if (c.name === 'ember') {
        const k = (t * 1.9 + phase) % 1;
        c.position.x = -0.2 - k * 2.1;
        c.position.y = 0.25 + k * 0.9;
        ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - k;
      }
    }
  }

  // ───────────── TREMOR ─────────────

  /** 북 치기 예고 원(선딜 진행 k 0~1)과 궁극기 범위 원. 둘 다 아니면 치운다 */
  syncTremor(id: EntityId, pos: Vec2, windup: number | null, drum: boolean, color: string, t: number, visible: boolean) {
    let v = this.tremor.get(id);
    if ((windup === null && !drum) || !visible) {
      if (v) {
        disposeTree(v.group);
        this.tremor.delete(id);
      }
      return;
    }
    if (!v) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false });
      const rimMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false });
      const group = new THREE.Group();
      const fill = new THREE.Mesh(flatDisc(1, 56), mat);
      const rim = new THREE.Mesh(flatRing(0.975, 1, 64), rimMat);
      fill.position.y = 0.045;
      rim.position.y = 0.05;
      group.add(fill, rim);
      this.scene.add(group);
      v = { group, fill, rim, mat, rimMat, beat: 0 };
      this.tremor.set(id, v);
    }
    const def = getFighter('tremor');
    const R = drum ? def.super.drum!.radius : def.attack.range;
    v.group.position.set(pos.x, 0, pos.y);
    v.rim.scale.setScalar(R);
    v.fill.scale.setScalar(drum ? R : Math.max(0.05, R * (windup ?? 1)));
    v.mat.opacity = drum ? 0.14 + 0.08 * Math.abs(Math.sin(t * 16)) : 0.24;
    // 끌어당기는 동안: 바깥에서 안으로 조여드는 고리
    if (drum && t - v.beat > 0.14) {
      v.beat = t;
      const mat = new THREE.MeshBasicMaterial({ color: light(color, 0.35), transparent: true, opacity: 0.8, depthWrite: false });
      const m = new THREE.Mesh(flatRing(0.93, 1, 56), mat);
      const g = v.group;
      this.add(m, 0.45, (k) => {
        m.position.set(g.position.x, 0.07, g.position.z);
        m.scale.setScalar(Math.max(0.3, R * (1 - 0.85 * k)));
        mat.opacity = 0.8 * (1 - k * k);
      });
    }
  }

  /** 북을 친 순간: 충격 고리 두 겹 + 바닥 금 + 튀어 오르는 돌 */
  quake(pos: Vec2, radius: number, isSuper: boolean, color: string) {
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.y);
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const inMat = new THREE.MeshBasicMaterial({ color: light(color, 0.7), transparent: true, depthWrite: false });
    const discMat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const crackMat = new THREE.MeshBasicMaterial({ color: '#3a2416', transparent: true, depthWrite: false });
    const outer = new THREE.Mesh(flatRing(0.88, 1, 64), ringMat);
    const inner = new THREE.Mesh(flatRing(0.93, 1, 64), inMat);
    const disc = new THREE.Mesh(flatDisc(radius, 56), discMat);
    outer.position.y = 0.09;
    inner.position.y = 0.1;
    disc.position.y = 0.05;
    group.add(disc, outer, inner);
    const rocks: { m: THREE.Mesh; a: number; r: number; h: number }[] = [];
    const n = isSuper ? 12 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.3;
      const crack = new THREE.Mesh(new THREE.PlaneGeometry(radius * 0.5, 0.07).rotateX(-Math.PI / 2).translate(radius * 0.42, 0, 0), crackMat);
      crack.rotation.y = a + (i % 2 ? 0.12 : -0.1);
      crack.position.y = 0.06;
      group.add(crack);
      const m = part(new THREE.DodecahedronGeometry(0.1 + (i % 3) * 0.03, 0), toon('#b99b72'));
      rocks.push({ m, a: a + 0.2, r: radius * (0.35 + 0.5 * ((i * 5) % 7) / 7), h: 0.7 + (i % 3) * 0.3 });
      group.add(m);
    }
    this.add(group, isSuper ? 0.6 : 0.45, (k) => {
      const e = 1 - Math.pow(1 - Math.min(1, k * 1.8), 3);
      outer.scale.setScalar(Math.max(0.05, radius * e));
      inner.scale.setScalar(Math.max(0.05, radius * 0.72 * e));
      ringMat.opacity = 0.95 * (1 - k);
      inMat.opacity = 0.9 * (1 - k);
      discMat.opacity = 0.3 * (1 - k);
      crackMat.opacity = 0.7 * (1 - k * k);
      for (const r of rocks) {
        r.m.position.set(Math.cos(r.a) * r.r, 0.1 + 4 * r.h * k * (1 - k), Math.sin(r.a) * r.r);
        r.m.rotation.set(k * 6, k * 4, 0);
        r.m.scale.setScalar(Math.max(0.01, 1 - k * k));
      }
    });
    this.shake(isSuper ? 0.16 : 0.07, isSuper ? 0.3 : 0.18);
  }

  // ───────────── KILN ─────────────

  wallsBuilt(tiles: readonly Vec2[], untilTick: number, color: string) {
    for (const t of tiles) {
      const key = `${t.x},${t.y}`;
      const old = this.clay.get(key);
      if (old) disposeTree(old.group);
      const group = new THREE.Group();
      const body = part(new THREE.BoxGeometry(0.98, 1.0, 0.98), toon('#c27a4c'));
      body.position.y = 0.5;
      group.add(body);
      for (const [y, off] of [[0.22, 0.24], [0.5, 0], [0.78, 0.24]] as const) {
        const seam = part(new THREE.BoxGeometry(1.0, 0.035, 1.0), toon('#8f5230'), { outline: false });
        seam.position.y = y;
        const joint = part(new THREE.BoxGeometry(0.04, 0.24, 1.01), toon('#8f5230'), { outline: false });
        joint.position.set(off, y - 0.13, 0);
        group.add(seam, joint);
      }
      // 윗면 테두리는 세운 팀의 색
      const cap = part(new THREE.BoxGeometry(0.8, 0.05, 0.8), toon(color), { outline: false });
      cap.position.y = 1.02;
      const top = part(new THREE.BoxGeometry(0.62, 0.06, 0.62), toon('#d89465'), { outline: false });
      top.position.y = 1.03;
      group.add(cap, top);
      group.position.set(t.x + 0.5, 0, t.y + 0.5);
      group.scale.y = 0.05;
      this.scene.add(group);
      this.clay.set(key, { group, untilTick, age: 0 });
      this.dust({ x: t.x + 0.5, y: t.y + 0.5 }, '#d9a679', 0.5);
    }
  }

  /** 없어진 흙벽: 부서졌으면 true를 돌려준 칸에 파편을 뿌린다(호출하는 쪽) */
  wallsCleared(tiles: readonly Vec2[]) {
    for (const t of tiles) {
      const key = `${t.x},${t.y}`;
      const c = this.clay.get(key);
      if (!c) continue;
      this.clay.delete(key);
      disposeTree(c.group);
      this.dust({ x: t.x + 0.5, y: t.y + 0.5 }, '#d9a679', 0.6);
    }
  }

  private dust(pos: Vec2, color: string, size: number) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const g = new THREE.Group();
    const puffs: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(size * 0.4, 8, 6), mat);
      puffs.push(m);
      g.add(m);
    }
    g.position.set(pos.x, 0.2, pos.y);
    this.add(g, 0.4, (k) => {
      puffs.forEach((m, i) => {
        const a = i * 1.26;
        m.position.set(Math.cos(a) * size * (0.5 + k), k * 0.5, Math.sin(a) * size * (0.5 + k));
        m.scale.setScalar(1 - 0.6 * k);
      });
      mat.opacity = 0.7 * (1 - k);
    });
  }

  /** 흙구슬이 터질 때 튀는 조각 */
  clayBurst(pos: Vec2, radius: number, color: string) {
    this.burst(pos, radius, color, '#b96f48', 9);
  }

  /** 등불 새 폭발: 큰 빛 + 고리 */
  birdBurst(pos: Vec2, radius: number, color: string) {
    this.burst(pos, radius, color, '#ffe27a', 14);
    const mat = new THREE.MeshBasicMaterial({ color: '#fff6c8', transparent: true, depthWrite: false });
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), mat);
    m.position.set(pos.x, 0.5, pos.y);
    this.add(m, 0.3, (k) => {
      m.scale.setScalar(radius * (0.25 + 0.6 * k));
      mat.opacity = 0.75 * (1 - k);
    });
    this.shake(0.16, 0.3);
  }

  private burst(pos: Vec2, radius: number, color: string, bit: string, n: number) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const fillMat = new THREE.MeshBasicMaterial({ color: light(color, 0.4), transparent: true, depthWrite: false });
    const ring = new THREE.Mesh(flatRing(0.86, 1, 48), ringMat);
    const fill = new THREE.Mesh(flatDisc(radius, 40), fillMat);
    ring.position.y = 0.08;
    fill.position.y = 0.06;
    g.add(ring, fill);
    const bits: THREE.Mesh[] = [];
    for (let i = 0; i < n; i++) {
      const m = part(new THREE.DodecahedronGeometry(0.08 + (i % 3) * 0.03, 0), toon(bit), { outline: false });
      bits.push(m);
      g.add(m);
    }
    this.add(g, 0.42, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      ring.scale.setScalar(Math.max(0.05, radius * (0.3 + 0.7 * e)));
      ringMat.opacity = 1 - k;
      fillMat.opacity = 0.4 * (1 - k);
      bits.forEach((m, i) => {
        const a = (i / n) * Math.PI * 2 + i * 0.4;
        const r = radius * (0.5 + 0.5 * ((i * 3) % 5) / 5) * e;
        m.position.set(Math.cos(a) * r, 0.25 + 3.2 * k * (1 - k), Math.sin(a) * r);
        m.scale.setScalar(Math.max(0.01, 1 - k * k));
      });
    });
  }

  // ───────────── COG ─────────────

  /** 태엽을 감아 한 단계 오른 순간: 머리 위로 떠오르며 도는 톱니 + 발밑 고리 */
  cogUp(pos: Vec2, stage: number, color: string) {
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.y);
    const gears: THREE.Mesh[] = [];
    for (let i = 0; i < stage; i++) {
      const m = part(new THREE.ExtrudeGeometry(gearShape(0.26, 8), { depth: 0.07, bevelEnabled: false }).rotateX(-Math.PI / 2), toon('#ffc83d'));
      gears.push(m);
      g.add(m);
    }
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const ring = new THREE.Mesh(flatRing(0.9, 1, 48), mat);
    ring.position.y = 0.08;
    g.add(ring);
    this.add(g, 0.8, (k) => {
      gears.forEach((m, i) => {
        m.position.set((i - (stage - 1) / 2) * 0.6, 2.2 + 0.7 * k, 0);
        m.rotation.set(1.0, 0, 0);
        m.rotateY(k * 7 * (i % 2 ? -1 : 1));
        m.scale.setScalar(k < 0.2 ? k * 5 : Math.max(0.01, 1 - Math.max(0, k - 0.7) / 0.3));
      });
      ring.scale.setScalar(0.5 + 1.5 * k);
      mat.opacity = 1 - k;
    });
  }

  // ───────────── 조준 도형 ─────────────

  /** BEACON: 세 줄기 띠. 매 프레임 updateConverge가 모이는 거리에 맞춰 휜다 */
  static convergeAim(mat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const n = getFighter('beacon').attack.count;
    for (let i = 0; i < n; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((AIM_SEG + 1) * 6), 3));
      const idx: number[] = [];
      for (let k = 0; k < AIM_SEG; k++) idx.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      m.name = 'convergeLine';
      m.userData.side = i - (n - 1) / 2;
      g.add(m);
    }
    const meet = new THREE.Mesh(flatRing(0.24, 0.36, 24), mat);
    meet.name = 'meet';
    g.add(meet);
    WorkshopFx.updateConverge(g, 1);
    return g;
  }

  static updateConverge(g: THREE.Object3D, ratio: number) {
    const a = getFighter('beacon').attack;
    const dist = Math.max(CONVERGE_MIN_DIST, a.range * Math.min(1, ratio));
    const half = a.projectileRadius ?? 0.2;
    const amp = a.converge!.amp * Math.min(1, dist / 4);
    for (const c of g.children) {
      if (c.name === 'meet') c.position.set(dist, 0.01, 0);
      if (c.name !== 'convergeLine') continue;
      const pos = (c as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let k = 0; k <= AIM_SEG; k++) {
        const s = (a.range * k) / AIM_SEG;
        const off = convergeOffset({ side: c.userData.side as number, amp, dist }, s);
        pos.setXYZ(k * 2, s, 0, off - half);
        pos.setXYZ(k * 2 + 1, s, 0, off + half);
      }
      pos.needsUpdate = true;
      (c as THREE.Mesh).geometry.computeBoundingBox();
    }
  }

  /** KILN: 던지는 포물선 점 + 떨어지는 자리의 폭발 원 + 이어서 구르는 길 */
  static rollAim(mat: THREE.Material): THREE.Group {
    const a = getFighter('kiln').attack;
    const r = a.aoeRadius ?? 1.2;
    const g = new THREE.Group();
    const land = new THREE.Group();
    land.name = 'land';
    land.add(new THREE.Mesh(flatDisc(r, 40), mat), new THREE.Mesh(flatRing(r - 0.07, r, 40), mat));
    const path = new THREE.Mesh(new THREE.PlaneGeometry(a.roll!.distance, (a.projectileRadius ?? 0.25) * 2).rotateX(-Math.PI / 2).translate(a.roll!.distance / 2, 0.004, 0), mat);
    land.add(path);
    // 진화: 처음 떨어진 자리에서는 더 넓게 터진다
    const wide = EVOLUTION_ABILITY.kiln.landRadius;
    const evo = new THREE.Mesh(flatRing(wide - 0.06, wide, 44), mat);
    evo.name = 'evoLand';
    evo.visible = false;
    land.add(evo);
    g.add(land);
    const dot = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false });
    for (let i = 1; i < 9; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), dot);
      m.name = 'arc';
      m.userData.k = i / 9;
      g.add(m);
    }
    WorkshopFx.updateRoll(g, 1);
    return g;
  }

  static updateRoll(g: THREE.Object3D, dist: number, evolved = false) {
    g.getObjectByName('evoLand')!.visible = evolved;
    const h = dist < 2 ? 1.2 : LOB_HEIGHT;
    for (const c of g.children) {
      if (c.name === 'land') c.position.x = dist;
      if (c.name === 'arc') {
        const k = c.userData.k as number;
        c.position.set(dist * k, 0.3 + 4 * h * k * (1 - k), 0);
      }
    }
  }

  // ───────────── 매 프레임 ─────────────

  frame(dt: number, t: number, tickF: number) {
    this.fx = this.fx.filter((f) => {
      f.age += dt;
      const k = Math.min(1, f.age / f.dur);
      f.step(k);
      if (k < 1) return true;
      f.dispose();
      return false;
    });
    for (const c of this.clay.values()) {
      c.age += dt;
      const up = Math.min(1, c.age / 0.18);
      const left = (c.untilTick - tickF) / 30;
      // 솟아오르고, 사라지기 1.5초 전부터 떨린다
      c.group.scale.y = Math.max(0.05, 1 - Math.pow(1 - up, 3));
      const shake = left < 1.5 ? 0.03 * Math.sin(t * 40) : 0;
      c.group.rotation.z = shake;
    }
  }

  dispose() {
    for (const f of this.fx) f.dispose();
    this.fx = [];
    for (const c of this.clay.values()) disposeTree(c.group);
    this.clay.clear();
    for (const v of this.tremor.values()) disposeTree(v.group);
    this.tremor.clear();
    for (const v of this.thread.values()) disposeTree(v.group);
    this.thread.clear();
  }
}

