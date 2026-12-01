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
  private readonly iconMats = new Map<Element | 'cancel', THREE.MeshBasicMaterial>();
  private readonly ringGeo = this.own(new THREE.TorusGeometry(0.68, 0.08, 10, 40).rotateY(Math.PI / 2));
  private readonly haloGeo = this.own(new THREE.TorusGeometry(0.68, 0.17, 8, 40).rotateY(Math.PI / 2));
  private readonly ringTrailGeo = this.own(bandGeometry(2.2, 1.36));
  private readonly planeGeo = this.own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  private readonly ankleGeo = this.own(new THREE.TorusGeometry(0.15, 0.03, 6, 20).rotateX(Math.PI / 2));
  private readonly markerGeo = this.own(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2));
  private readonly capsuleGeo = this.own(new THREE.CapsuleGeometry(0.24, 0.55, 4, 10));

  private readonly waves = new Map<number, WaveVisual>();

  // 조준 표시 부품
  private readonly aimLines: THREE.Mesh[] = [];
  private readonly aimRange: THREE.Mesh;
  private readonly aimCircle = new THREE.Group();
  private readonly aimCircleFill: THREE.Mesh;
  private readonly aimIcon: THREE.Mesh;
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
    this.aimIcon = new THREE.Mesh(this.markerGeo, this.iconMat('water'));
    this.aimIcon.position.y = 0.02;
    this.aimCircleFill.renderOrder = 5;
    edge.renderOrder = 6;
    this.aimIcon.renderOrder = 7;
    this.aimCircle.add(this.aimCircleFill, edge, this.aimIcon);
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

  private iconMat(kind: Element | 'cancel'): THREE.MeshBasicMaterial {
    let m = this.iconMats.get(kind);
    if (!m) {
      let t = this.iconTex.get(kind);
      if (!t) {
        t = iconTexture(kind);
        this.iconTex.set(kind, t);
      }
      m = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      this.iconMats.set(kind, m);
    }
    return m;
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
   * 숨어 있는(수풀·은신) KARIA의 돌진·처형: 모습은 안 보이고 지나간 자리에 옅은 회색 선만 잠깐 남긴다.
   * 피해는 그대로 들어간다(판정은 sim이 한다).
   */
  ghostLine(from: Vec2, to: Vec2) {
    const len = Math.max(0.2, Math.hypot(to.x - from.x, to.y - from.y));
    const mat = new THREE.MeshBasicMaterial({ color: '#b8bcc8', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const line = new THREE.Mesh(this.planeGeo, mat);
    line.scale.set(len, 1, 0.14);
    line.position.set(from.x + (to.x - from.x) / 2, 0.1, from.y + (to.y - from.y) / 2);
    line.rotation.y = -Math.atan2(to.y - from.y, to.x - from.x);
    this.addEffect(line, 0.4, (k) => (mat.opacity = 0.3 * (1 - k)), () => mat.dispose());
  }

  /** 숨은 KARIA의 Q: 링은 안 보이고 옅은 회색 선만 날아간다 */
  buildGhostShot(): THREE.Group {
    const mat = this.mat('ghost-shot', '#b8bcc8', 0.28, { side: THREE.DoubleSide });
    const line = new THREE.Mesh(this.planeGeo, mat);
    line.scale.set(1.6, 1, 0.12);
    line.position.x = -0.6;
    const g = new THREE.Group();
    g.add(line);
    return g;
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
  frame(t: number, alpha: number) {
    for (const v of this.waves.values()) {
      v.group.position.set(v.prev.x + (v.curr.x - v.prev.x) * alpha, 0, v.prev.y + (v.curr.y - v.prev.y) * alpha);
      (this.mats.get('wave-line') as THREE.MeshBasicMaterial).opacity = 0.8 + 0.2 * Math.sin(t * 30);
    }
  }

  /**
   * 벽 윤곽 폭발: 접촉 지점에서 가까운 면부터 퍼지며 두께 1.0 띠가 솟았다 사라진다 + 짧은 화면 흔들림.
   * faces의 x,y는 벽 표면 면의 중앙, dir은 바깥 방향(라디안). 띠는 바깥으로 두께 1.0, 면 방향 길이 1.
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
        const thick = ease * 1.0;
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
    let marker = root.userData.elMarker as THREE.Mesh | undefined;
    if (o.element) {
      if (!marker) {
        marker = new THREE.Mesh(this.markerGeo, this.iconMat(o.element));
        marker.position.set(0, 0.04, 0);
        marker.scale.setScalar(1.15);
        marker.renderOrder = -1;
        marker.userData.kind = o.element;
        root.add(marker);
        root.userData.elMarker = marker;
      } else if (marker.userData.kind !== o.element) {
        marker.material = this.iconMat(o.element);
        marker.userData.kind = o.element;
      }
      marker.visible = true;
    } else if (marker) {
      marker.visible = false;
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
      this.aimIcon.material = this.iconMat(kind);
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
    for (const m of this.iconMats.values()) m.dispose();
    for (const t of this.iconTex.values()) t.dispose();
    this.hlMat.dispose();
  }
}
