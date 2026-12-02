import * as THREE from 'three';
import type { Element } from '../../data/fighters';
import type { Shockwave, Vec2 } from '../../game/types';
import { part, toon } from '../toon';

/**
 * KARIA 전용 이펙트·조준 표시 (docs/12-karia-spec.md §7). 렌더 담당.
 * BattleView가 이벤트·스냅샷을 이 클래스에 넘기고, 이 클래스는 장면에 직접 개체를 붙인다.
 * 탄환 색 규칙의 예외(원소 색)는 KARIA의 Q·처형·R에만 쓴다.
 */

export const ELEMENT_COLOR: Record<Element, string> = { water: '#7fd8ff', grass: '#9be15d', earth: '#ff9a2e' };
const PURPLE = '#7a3fd1';
const GOLD = '#f2c14e';
/** 모델 높이 보정(파이터 모델은 MODEL_SCALE로 줄어 있어서 모델의 자식은 그 비율을 이미 받는다) */
const ANKLE_Y = 0.2;

export type AddEffect = (obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void) => void;

interface WaveVisual {
  group: THREE.Group;
  prev: Vec2;
  curr: Vec2;
}

/** 조준 표시에 필요한 입력(BattleView가 매 프레임 계산해 넘긴다) */
export interface QueenAimState {
  /** 내 위치(모델 위치) */
  pos: Vec2;
  dir: number;
  /** 조준 크기 0~1 */
  k: number;
  /** E 대상(있으면 원은 숨기고 외곽선 강조) */
  target: { pos: Vec2; radius: number; root: THREE.Object3D } | null;
  /** W 모드에서 목표 칸의 원소(없으면 바닥 = 취소) */
  element: Element | null;
}

const ICON_PATHS: Record<Element | 'cancel', { fill: string; d: string; extra?: string }> = {
  water: { fill: ELEMENT_COLOR.water, d: 'M24 5C24 5 10 20 10 30a14 14 0 0 0 28 0C38 20 24 5 24 5z' },
  grass: { fill: ELEMENT_COLOR.grass, d: 'M8 40C6 20 18 7 41 7c1 22-9 34-27 34z', extra: 'M10 38C18 28 26 20 36 12' },
  earth: { fill: ELEMENT_COLOR.earth, d: 'M5 37l5-17 10-12 14 3 9 14-3 12z', extra: 'M10 20l11 3 14-12M21 23l-3 14M21 23l13 4' },
  cancel: { fill: '#ff3b4a', d: '' },
};

/** 아이콘을 캔버스에 직접 그려 만든 바닥 표식 텍스처(원소 3종 + 취소 ×) */
function iconTexture(kind: Element | 'cancel'): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.scale(size / 48, size / 48);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const def = ICON_PATHS[kind];
  if (kind === 'cancel') {
    g.strokeStyle = '#12102a';
    g.lineWidth = 11;
    g.beginPath();
    g.moveTo(9, 9);
    g.lineTo(39, 39);
    g.moveTo(39, 9);
    g.lineTo(9, 39);
    g.stroke();
    g.strokeStyle = def.fill;
    g.lineWidth = 6;
    g.stroke();
  } else {
    const path = new Path2D(def.d);
    g.fillStyle = def.fill;
    g.strokeStyle = '#12102a';
    g.lineWidth = 3;
    g.fill(path);
    g.stroke(path);
    if (def.extra) {
      g.strokeStyle = kind === 'grass' ? '#2f8a3c' : '#7a4a24';
      g.lineWidth = 3;
      g.stroke(new Path2D(def.extra));
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 앞(x=0)에서 뒤(-len)로 흐려지는 평평한 띠(XZ 평면) */
function bandGeometry(len: number, w: number): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([0, 0, -w / 2, 0, 0, w / 2, -len, 0, -w / 2, -len, 0, w / 2]);
  const uv = new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  return geo;
}

export class KariaFx {
  /** 조준 표시 개체(BattleView가 aimRoot에 붙인다) */
  readonly aimGroup = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly addEffect: AddEffect;
  private readonly shake: (amp: number, dur: number) => void;
  private readonly trailTex: THREE.Texture;

  private readonly mats = new Map<string, THREE.MeshBasicMaterial>();
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly iconTex = new Map<Element | 'cancel', THREE.CanvasTexture>();
  private readonly ringGeo = this.own(new THREE.TorusGeometry(0.68, 0.08, 10, 40).rotateY(Math.PI / 2));
  private readonly haloGeo = this.own(new THREE.TorusGeometry(0.68, 0.17, 8, 40).rotateY(Math.PI / 2));
  private readonly ringTrailGeo = this.own(bandGeometry(2.2, 1.36));
  private readonly planeGeo = this.own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  private readonly ankleGeo = this.own(new THREE.TorusGeometry(0.15, 0.03, 6, 20).rotateX(Math.PI / 2));
  private readonly orbGeo = this.own(new THREE.SphereGeometry(0.15, 12, 10));
  private readonly orbGroups = new Set<THREE.Group>();
  private readonly capsuleGeo = this.own(new THREE.CapsuleGeometry(0.24, 0.55, 4, 10));

  private readonly waves = new Map<number, WaveVisual>();

  // 조준 표시 부품
  private readonly aimLines: THREE.Mesh[] = [];
  private readonly aimRange: THREE.Mesh;
  private readonly aimCircle = new THREE.Group();
  private readonly aimCircleFill: THREE.Mesh;
  private readonly aimIcon: THREE.Sprite;
  private readonly aimTargetRing: THREE.Mesh;

  // E 대상 외곽선 강조
  private hlRoot: THREE.Object3D | null = null;
  private hlMeshes: THREE.Mesh[] = [];
  private readonly hlMat = new THREE.MeshBasicMaterial({ color: '#ffe14d', side: THREE.BackSide });

  // 은신 반투명
  private readonly ghosts = new WeakMap<THREE.Object3D, { orig: Map<THREE.Mesh, THREE.Material | THREE.Material[]>; clones: THREE.Material[]; alpha: number }>();

  constructor(scene: THREE.Scene, trailTex: THREE.Texture, addEffect: AddEffect, shake: (amp: number, dur: number) => void) {
    this.scene = scene;
    this.trailTex = trailTex;
    this.addEffect = addEffect;
    this.shake = shake;

    // 조준 표시: ±10° 얇은 선 2개, 7타일 범위 고리, 목표 원 + 원소 아이콘, E 대상 발밑 고리
    const lineGeo = this.own(new THREE.PlaneGeometry(3.45, 0.06).rotateX(-Math.PI / 2).translate(3.45 / 2, 0, 0));
    const lineMat = this.mat('aim-line', '#ffffff', 0.7);
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(lineGeo, lineMat);
      m.userData.side = s;
      m.renderOrder = 6;
      this.aimLines.push(m);
      this.aimGroup.add(m);
    }
    this.aimRange = new THREE.Mesh(this.own(new THREE.RingGeometry(6.95, 7, 72).rotateX(-Math.PI / 2)), this.mat('aim-range', '#ffffff', 0.16));
    this.aimRange.renderOrder = 5;
    this.aimGroup.add(this.aimRange);
    this.aimCircleFill = new THREE.Mesh(this.own(new THREE.CircleGeometry(0.62, 32).rotateX(-Math.PI / 2)), this.mat('aim-fill', '#ffffff', 0.3));
    const edge = new THREE.Mesh(this.own(new THREE.RingGeometry(0.55, 0.62, 32).rotateX(-Math.PI / 2)), this.mat('aim-edge', '#ffffff', 0.85));
    // 그 칸의 원소는 바닥에 깔지 않고, 원 위에 떠 있는 포인트(핀)로 보여 준다: 가는 막대 + 위에 선 아이콘
    this.aimIcon = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.iconTexture('water'), transparent: true, depthTest: false }));
    this.aimIcon.position.y = 1.55;
    this.aimIcon.scale.set(0.95, 0.95, 1);
    const pole = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6).translate(0, 0.55, 0)), this.mat('aim-pole', '#ffffff', 0.85));
    pole.renderOrder = 7;
    this.aimIcon.renderOrder = 8;
    this.aimCircleFill.renderOrder = 5;
    edge.renderOrder = 6;
    this.aimCircle.add(this.aimCircleFill, edge, pole, this.aimIcon);
    this.aimGroup.add(this.aimCircle);
    this.aimTargetRing = new THREE.Mesh(this.own(new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2)), this.mat('aim-target', '#ffe14d', 0.95));
    this.aimTargetRing.renderOrder = 7;
    this.aimGroup.add(this.aimTargetRing);
    this.aimGroup.visible = false;
  }

  private own<G extends THREE.BufferGeometry>(g: G): G {
    this.geos.push(g);
    return g;
  }

  private mat(key: string, color: string, opacity: number, extra: Partial<THREE.MeshBasicMaterialParameters> = {}): THREE.MeshBasicMaterial {
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, ...extra });
      this.mats.set(key, m);
    }
    return m;
  }

  private iconTexture(kind: Element | 'cancel'): THREE.CanvasTexture {
    let t = this.iconTex.get(kind);
    if (!t) {
      t = iconTexture(kind);
      this.iconTex.set(kind, t);
    }
    return t;
  }

  // ───────────── Q 링 탄 ─────────────

  /**
   * Q 탄: 세로로 선 속 빈 링(반지름 0.68, 굵기 0.08). 로컬 +x가 진행 방향(링 면이 진행 방향에 수직 = 폭 1.36).
   * 색은 원소 색, 원소가 없으면 팀 색(호출 쪽이 정한다).
   */
  buildRingShot(color: string): THREE.Group {
    const g = new THREE.Group();
    const key = `ring-halo|${color}`;
    const halo = new THREE.Mesh(this.haloGeo, this.mat(key, color, 0.22, { side: THREE.FrontSide }));
    halo.renderOrder = 2;
    const ring = part(this.ringGeo, toon(color, new THREE.Color(color).multiplyScalar(0.45).getStyle()));
    ring.renderOrder = 3;
    const trail = new THREE.Mesh(this.ringTrailGeo, this.trailMat(color));
    trail.position.set(-0.1, -0.1, 0);
    trail.renderOrder = 1;
    g.add(trail, halo, ring);
    return g;
  }

  private trailMat(color: string): THREE.MeshBasicMaterial {
    const key = `ring-trail|${color}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, map: this.trailTex, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
      this.mats.set(key, m);
    }
    return m;
  }

  // ───────────── 처형 경로 / 돌진 잔상 ─────────────

  /** 처형: 시작→끝 경로를 폭 1.35 띠로 원소 색(알파 0.35)으로 칠한다. 원소가 없으면 흰색. 0.4초 */
  executionBand(from: Vec2, to: Vec2, element?: Element) {
    const len = Math.max(0.2, Math.hypot(to.x - from.x, to.y - from.y));
    const ang = Math.atan2(to.y - from.y, to.x - from.x);
    const color = element ? ELEMENT_COLOR[element] : '#ffffff';
    const band = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
    const core = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    const a = new THREE.Mesh(this.planeGeo, band);
    a.scale.set(len, 1, 1.35);
    const b = new THREE.Mesh(this.planeGeo, core);
    b.scale.set(len, 1, 0.1);
    b.position.y = 0.01;
    a.renderOrder = 4;
    b.renderOrder = 5;
    const holder = new THREE.Group();
    holder.add(a, b);
    holder.position.set((from.x + to.x) / 2, 0.09, (from.y + to.y) / 2);
    holder.rotation.y = -ang;
    this.addEffect(holder, 0.4, (k) => {
      band.opacity = 0.35 * (1 - k);
      core.opacity = 0.8 * Math.max(0, 1 - k * 1.4);
    }, () => (band.dispose(), core.dispose()));
  }

  /** 돌진 잔상(간단): 경로를 따라 보라 그림자 4개가 차례로 사라지고 바닥에 얇은 띠가 남는다 */
  /**
   * 은신 중인 KARIA가 공격을 맞았을 때: 모습은 안 보이고 그 자리에 회색 윤곽선만 잠깐 뜬다.
   * 몸 모양 캡슐을 뒤집은 얇은 회색 껍질 + 발밑 회색 고리(위치만 알 수 있게).
   */
  hitOutline(pos: Vec2) {
    const mat = new THREE.MeshBasicMaterial({ color: '#c9cdd8', transparent: true, opacity: 0.55, depthWrite: false, depthTest: false, side: THREE.BackSide });
    const shell = new THREE.Mesh(this.capsuleGeo, mat);
    shell.scale.setScalar(1.18);
    shell.position.set(pos.x, 0.6, pos.y);
    shell.renderOrder = 6;
    const ringMat = new THREE.MeshBasicMaterial({ color: '#c9cdd8', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 28).rotateX(-Math.PI / 2), ringMat);
    ring.position.set(pos.x, 0.06, pos.y);
    const g = new THREE.Group();
    g.add(shell, ring);
    this.addEffect(g, 0.7, (k) => {
      mat.opacity = 0.55 * (1 - k);
      ringMat.opacity = 0.5 * (1 - k);
    }, () => (mat.dispose(), ringMat.dispose(), ring.geometry.dispose()));
  }

  dashAfterimage(from: Vec2, to: Vec2, yaw: number) {
    const len = Math.max(0.2, Math.hypot(to.x - from.x, to.y - from.y));
    const ang = Math.atan2(to.y - from.y, to.x - from.x);
    const ghostMat = new THREE.MeshBasicMaterial({ color: PURPLE, transparent: true, opacity: 0.4, depthWrite: false });
    const bandMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const holder = new THREE.Group();
    const band = new THREE.Mesh(this.planeGeo, bandMat);
    band.scale.set(len, 1, 0.5);
    band.position.set(from.x + (to.x - from.x) / 2, 0.08, from.y + (to.y - from.y) / 2);
    band.rotation.y = -ang;
    holder.add(band);
    const ghosts: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4;
      const m = new THREE.Mesh(this.capsuleGeo, ghostMat);
      m.position.set(from.x + (to.x - from.x) * t, 0.6, from.y + (to.y - from.y) * t);
      m.rotation.y = yaw;
      ghosts.push(m);
      holder.add(m);
    }
    this.addEffect(holder, 0.35, (k) => {
      ghostMat.opacity = 0.4 * (1 - k);
      bandMat.opacity = 0.3 * (1 - k);
      for (let i = 0; i < ghosts.length; i++) ghosts[i]!.scale.setScalar(1 - 0.35 * Math.min(1, k * 1.2 + i * 0.05));
    }, () => (ghostMat.dispose(), bandMat.dispose()));
  }

  // ───────────── R 충격파 ─────────────

  /** 스냅샷마다: 충격파 개체를 만들고, 위치를 기록하고, 사라진 것은 지운다 */
  syncShockwaves(list: readonly Shockwave[]) {
    const seen = new Set<number>();
    for (const w of list) {
      seen.add(w.id);
      let v = this.waves.get(w.id);
      if (!v) {
        v = { group: this.buildWave(w), prev: { ...w.pos }, curr: { ...w.pos } };
        v.group.rotation.y = -w.dir;
        this.scene.add(v.group);
        this.waves.set(w.id, v);
      } else {
        v.prev = v.curr;
        v.curr = { ...w.pos };
      }
    }
    for (const [id, v] of this.waves) {
      if (seen.has(id)) continue;
      v.group.removeFromParent();
      v.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.userData.ownGeo) return;
        m.geometry.dispose();
        if (m.userData.mat) (m.material as THREE.Material).dispose();
      });
      this.waves.delete(id);
    }
  }

  /** 폭 w의 보라 반투명 띠(몸통 0.5 + 뒤로 흐려지는 꼬리) + 앞 금색 선. 로컬 +x가 진행 방향 */
  private buildWave(w: Shockwave): THREE.Group {
    const g = new THREE.Group();
    const bodyGeo = new THREE.PlaneGeometry(0.5, w.width).rotateX(-Math.PI / 2);
    const tailGeo = bandGeometry(1.6, w.width).translate(-0.25, 0, 0);
    const lineGeo = new THREE.PlaneGeometry(0.12, w.width).rotateX(-Math.PI / 2).translate(0.25, 0, 0);
    const body = new THREE.Mesh(bodyGeo, this.mat('wave-body', PURPLE, 0.5));
    const tail = new THREE.Mesh(tailGeo, new THREE.MeshBasicMaterial({ color: PURPLE, map: this.trailTex, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    const line = new THREE.Mesh(lineGeo, this.mat('wave-line', GOLD, 0.95));
    for (const m of [body, tail, line]) m.userData.ownGeo = true;
    body.position.y = 0.1;
    tail.position.y = 0.09;
    line.position.y = 0.12;
    body.renderOrder = 4;
    tail.renderOrder = 3;
    line.renderOrder = 5;
    tail.userData.mat = true;
    g.add(tail, body, line);
    return g;
  }

  /** 프레임마다: 충격파 위치 보간 + 반짝임 */
  private orbMat(element: Element): THREE.MeshBasicMaterial {
    return this.mat(`orb|${element}`, ELEMENT_COLOR[element], 0.95);
  }

  frame(t: number, alpha: number) {
    for (const g of this.orbGroups) {
      if (!g.parent) this.orbGroups.delete(g);
      else g.rotation.y = t * 3.2;
    }
    for (const v of this.waves.values()) {
      v.group.position.set(v.prev.x + (v.curr.x - v.prev.x) * alpha, 0, v.prev.y + (v.curr.y - v.prev.y) * alpha);
      (this.mats.get('wave-line') as THREE.MeshBasicMaterial).opacity = 0.8 + 0.2 * Math.sin(t * 30);
    }
  }

  /**
   * 벽 윤곽 폭발: 접촉 지점에서 가까운 면부터 퍼지며 두께 1.5 띠가 솟았다 사라진다 + 짧은 화면 흔들림.
   * faces의 x,y는 벽 표면 면의 중앙, dir은 바깥 방향(라디안). 띠는 바깥으로 두께 1.5, 면 방향 길이 1.
   */
  blast(pos: Vec2, faces: ReadonlyArray<{ x: number; y: number; dir: number }>) {
    this.shake(0.22, 0.28);
    const n = faces.length;
    if (!n) return;
    const SPEED = 20; // 타일/초: 접촉 지점에서 퍼지는 속도
    const RISE = 0.14;
    const HOLD = 0.35;
    const FADE = 0.4;
    const delays = faces.map((f) => Math.hypot(f.x - pos.x, f.y - pos.y) / SPEED);
    const maxDelay = Math.min(1.4, Math.max(...delays));
    const dur = maxDelay + RISE + HOLD + FADE;
    const bandMat = new THREE.MeshBasicMaterial({ color: PURPLE, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
    const edgeMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
    const bands = new THREE.InstancedMesh(this.planeGeo, bandMat, n);
    const edges = new THREE.InstancedMesh(this.planeGeo, edgeMat, n);
    bands.frustumCulled = edges.frustumCulled = false;
    bands.renderOrder = 4;
    edges.renderOrder = 5;
    const holder = new THREE.Group();
    holder.add(bands, edges);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pv = new THREE.Vector3();
    const sv = new THREE.Vector3();
    const place = (mesh: THREE.InstancedMesh, i: number, thick: number, offset: number, wide: number) => {
      const f = faces[i]!;
      // 평면 +x(로컬)를 바깥 방향으로 돌린다. 길이(x)=두께, 너비(z)=면 방향 길이
      q.setFromAxisAngle(up, -f.dir);
      pv.set(f.x + Math.cos(f.dir) * offset, 0.1, f.y + Math.sin(f.dir) * offset);
      sv.set(Math.max(0.001, thick), 1, wide);
      m.compose(pv, q, sv);
      mesh.setMatrixAt(i, m);
    };
    const step = (k: number) => {
      const time = k * dur;
      const fadeK = Math.max(0, (time - maxDelay - RISE - HOLD) / FADE);
      bandMat.opacity = 0.6 * (1 - fadeK);
      edgeMat.opacity = 0.95 * (1 - fadeK);
      for (let i = 0; i < n; i++) {
        const local = time - delays[i]!;
        const rise = Math.min(1, Math.max(0, local / RISE));
        const ease = 1 - (1 - rise) * (1 - rise);
        const thick = ease * 1.5;
        place(bands, i, thick, thick / 2, rise > 0 ? 1.02 : 0.001);
        // 금색 선은 띠의 바깥 끝에 얇게
        place(edges, i, 0.09, thick, rise > 0 ? 1.02 : 0.001);
      }
      bands.instanceMatrix.needsUpdate = true;
      edges.instanceMatrix.needsUpdate = true;
    };
    step(0);
    this.addEffect(holder, dur, step, () => (bands.dispose(), edges.dispose(), bandMat.dispose(), edgeMat.dispose()));
  }

  // ───────────── 유닛 표식 ─────────────

  /** 파이터마다 매 스냅샷: 발밑 원소 문양, 속박 발목 고리, 은신 반투명 */
  syncUnit(root: THREE.Object3D, o: { element?: Element; rooted: boolean; ghost: boolean; hidden: boolean }) {
    // 먹은 원소: 캐릭터 주위를 빙글빙글 도는 작은 구슬 4개(발밑에 깔지 않는다)
    let orbs = root.userData.elOrbs as THREE.Group | undefined;
    if (o.element) {
      if (!orbs) {
        orbs = new THREE.Group();
        orbs.position.y = 0.95;
        for (let i = 0; i < 4; i++) {
          const m = new THREE.Mesh(this.orbGeo, this.orbMat(o.element));
          const a = (i / 4) * Math.PI * 2;
          m.position.set(Math.cos(a) * 0.78, Math.sin(i * 1.7) * 0.06, Math.sin(a) * 0.78);
          orbs.add(m);
        }
        root.add(orbs);
        root.userData.elOrbs = orbs;
        this.orbGroups.add(orbs);
      }
      if (orbs.userData.kind !== o.element) {
        for (const m of orbs.children) (m as THREE.Mesh).material = this.orbMat(o.element);
        orbs.userData.kind = o.element;
      }
      orbs.visible = true;
    } else if (orbs) {
      orbs.visible = false;
    }
    let rings = root.userData.rootRings as THREE.Group | undefined;
    if (o.rooted) {
      if (!rings) {
        rings = new THREE.Group();
        const mat = this.mat('root-ring', ELEMENT_COLOR.water, 0.95, { side: THREE.FrontSide });
        for (const sx of [-1, 1]) {
          const r = new THREE.Mesh(this.ankleGeo, mat);
          r.position.set(sx * 0.14, ANKLE_Y, 0.02);
          r.renderOrder = 8;
          rings.add(r);
        }
        root.add(rings);
        root.userData.rootRings = rings;
      }
      rings.visible = true;
    } else if (rings) {
      rings.visible = false;
    }
    this.setGhost(root, o.ghost ? 0.45 : 1);
  }

  /** alpha < 1이면 모델의 재질을 반투명 복제본으로 바꾸고, 1이면 되돌린다(외곽선은 숨김) */
  private setGhost(root: THREE.Object3D, alpha: number) {
    let st = this.ghosts.get(root);
    if (alpha >= 1) {
      if (!st || st.alpha >= 1) return;
      for (const [mesh, mat] of st.orig) mesh.material = mat;
      root.traverse((o) => {
        if (o.name === 'outline') o.visible = true;
      });
      for (const c of st.clones) c.dispose();
      st.orig.clear();
      st.clones = [];
      st.alpha = 1;
      return;
    }
    if (st && st.alpha < 1) return;
    if (!st) {
      st = { orig: new Map(), clones: [], alpha: 1 };
      this.ghosts.set(root, st);
    }
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (o.name === 'outline') {
        o.visible = false;
        return;
      }
      if (mesh.userData.keepSolid || Array.isArray(mesh.material)) return;
      const src = mesh.material as THREE.Material;
      if (src.transparent) return; // 그림자·팀 원·표식은 그대로
      const clone = src.clone();
      clone.transparent = true;
      clone.opacity = alpha;
      clone.depthWrite = false;
      st!.orig.set(mesh, src);
      st!.clones.push(clone);
      mesh.material = clone;
    });
    st.alpha = alpha;
  }

  // ───────────── 조준 표시(스킬 W·E) ─────────────

  updateAim(s: QueenAimState | null) {
    if (!s) {
      this.aimGroup.visible = false;
      this.setHighlight(null);
      return;
    }
    this.aimGroup.visible = true;
    const cone = THREE.MathUtils.degToRad(10);
    for (const l of this.aimLines) {
      l.position.set(s.pos.x, 0.05, s.pos.y);
      l.rotation.y = -(s.dir + (l.userData.side as number) * cone);
    }
    this.aimRange.position.set(s.pos.x, 0.04, s.pos.y);
    this.aimRange.visible = !s.target;
    if (s.target) {
      // E: 원은 숨기고 그 적을 강조
      this.aimCircle.visible = false;
      this.aimTargetRing.visible = true;
      this.aimTargetRing.position.set(s.target.pos.x, 0.06, s.target.pos.y);
      this.aimTargetRing.scale.setScalar((s.target.radius + 0.35) * (1 + 0.05 * Math.sin(performance.now() / 120)));
      this.setHighlight(s.target.root);
    } else {
      // W: 7타일 안의 원 목표 + 그 칸의 원소(바닥이면 ×)
      this.setHighlight(null);
      this.aimTargetRing.visible = false;
      const reach = 7 * s.k;
      this.aimCircle.visible = true;
      this.aimCircle.position.set(s.pos.x + Math.cos(s.dir) * reach, 0.05, s.pos.y + Math.sin(s.dir) * reach);
      const kind: Element | 'cancel' = s.element ?? 'cancel';
      (this.aimIcon.material as THREE.SpriteMaterial).map = this.iconTexture(kind);
      this.aimIcon.material.needsUpdate = true;
      this.aimCircleFill.material = this.mat(`aim-fill|${kind}`, s.element ? ELEMENT_COLOR[s.element] : '#ff3b4a', 0.3);
    }
  }

  /** E 대상의 몸 윤곽 바깥에 금색 테두리(뒤집힌 확대 복제 메쉬)를 붙인다. null이면 지운다 */
  private setHighlight(root: THREE.Object3D | null) {
    if (root === this.hlRoot) return;
    for (const m of this.hlMeshes) m.removeFromParent();
    this.hlMeshes = [];
    this.hlRoot = root;
    if (!root) return;
    const list: THREE.Mesh[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || o.name === 'outline' || o.userData.hl) return;
      if ((mesh.material as THREE.Material).transparent) return;
      list.push(mesh);
    });
    for (const mesh of list) {
      const h = new THREE.Mesh(mesh.geometry, this.hlMat);
      h.userData.hl = true;
      h.scale.setScalar(1.14);
      h.raycast = () => {};
      mesh.add(h);
      this.hlMeshes.push(h);
    }
  }

  dispose() {
    this.setHighlight(null);
    for (const v of this.waves.values()) v.group.removeFromParent();
    this.waves.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    for (const t of this.iconTex.values()) t.dispose();
    this.hlMat.dispose();
  }
}
