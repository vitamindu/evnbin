import * as THREE from 'three';
import type { Vec2 } from '../../game/types';

/**
 * ARCADE(오락실 기계 소년)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다(이미지 파일 없음).
 * - 평타 빛줄기(`Pixel Burst`): 가는 직사각 조각 4개를 이어 만든 "픽셀 느낌" 빛줄기. 길이 = `Projectile.length`, 굵기 = `Projectile.radius`×2,
 *   `Projectile.roll`만큼 진행 축 둘레로 돌려 놓는다. 색은 탄 색 규칙(보는 사람 기준 아군 파랑 / 상대 빨강)이고 꼬리 → 머리로 갈수록
 *   보라빛으로 번지는 그라데이션, 가운데에는 흰 심지. 발사 순간 작은 네모 불꽃, 맞으면 네모 파편이 튄다.
 * - 궁극기 기계(`Dummy` behavior 'cabinet')의 영역: 바닥에 반경 3칸 보라색 원(모두에게 보임, 옅은 채움 + 가장자리 링 + 도는 점선 링).
 *   설치(`cabinetDeployed`)는 반경까지 퍼지는 파동 + 네모 불꽃, 파괴(`cabinetBroken`)는 불꽃·파편·연기.
 * - 진화: 영역 안 아군의 이동 속도 증가(`Fighter.arcadeSpeed`)는 몸 둘레를 위로 올라가는 작은 화살표 3개.
 */

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

interface AuraView {
  group: THREE.Group;
  mats: THREE.MeshBasicMaterial[];
  dashes: THREE.Group;
}

interface SpeedView {
  group: THREE.Group;
  arrows: THREE.Mesh[];
  mat: THREE.MeshBasicMaterial;
  root: THREE.Object3D;
}

const PURPLE = '#9b5cff';
const LAVENDER = '#d9b8ff';
const TIP = new THREE.Color('#c27cff');
const easeOut = (k: number) => 1 - Math.pow(1 - k, 2);

/** 빛줄기 조각 수와 조각 사이 틈(길이 비율) */
const CHUNKS = 4;
const GAP = 0.03;

export class ArcadeFx {
  private effects: Fx[] = [];
  private readonly auras = new Map<number, AuraView>();
  private readonly speeds = new Map<number, SpeedView>();
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly discGeo = new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2);
  private readonly ringGeo = new THREE.RingGeometry(0.965, 1, 96).rotateX(-Math.PI / 2);
  private readonly thinRingGeo = new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2);
  private readonly arcGeo = new THREE.RingGeometry(0.9, 0.935, 6, 1, 0, (Math.PI * 2) / 24).rotateX(-Math.PI / 2);
  private readonly sphere = new THREE.SphereGeometry(1, 10, 8);
  private readonly arrowGeo = new THREE.ConeGeometry(0.17, 0.4, 6);
  private readonly stemGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.3, 5);
  private readonly beamGeos = new Map<string, THREE.BufferGeometry[]>();
  private readonly beamMats = new Map<string, THREE.MeshBasicMaterial[]>();
  private readonly coreMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });

  constructor(private readonly scene: THREE.Scene) {}

  /** 눈앞의 이펙트·영역 수(테스트용) */
  get stats() {
    return { effects: this.effects.length, auras: this.auras.size, speeds: this.speeds.size };
  }

  private basic(color: string, opacity = 1) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void = () => {}) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  frame(dt: number, t: number) {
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
    for (const a of this.auras.values()) {
      a.dashes.rotation.y = -t * 0.35;
      a.mats[0]!.opacity = 0.13 + 0.03 * Math.sin(t * 2.4);
      a.mats[1]!.opacity = 0.8 + 0.15 * Math.sin(t * 3.1);
    }
    for (const s of this.speeds.values()) {
      s.group.rotation.y = t * 1.6;
      for (let i = 0; i < s.arrows.length; i++) {
        const k = (t * 0.9 + i / s.arrows.length) % 1;
        s.arrows[i]!.position.y = 0.1 + k * 1.15;
        s.arrows[i]!.scale.setScalar(0.7 + 0.3 * Math.sin(Math.PI * k));
      }
      s.mat.opacity = 0.95;
    }
  }

  dispose() {
    for (const e of this.effects) e.dispose();
    this.effects = [];
    for (const a of this.auras.values()) this.removeAura(a);
    this.auras.clear();
    for (const id of [...this.speeds.keys()]) this.dropUnit(id);
    for (const g of [this.box, this.discGeo, this.ringGeo, this.thinRingGeo, this.arcGeo, this.sphere, this.arrowGeo, this.stemGeo, this.coreMat as unknown as THREE.BufferGeometry]) (g as { dispose(): void }).dispose();
    for (const list of this.beamGeos.values()) for (const g of list) g.dispose();
    for (const list of this.beamMats.values()) for (const m of list) m.dispose();
    this.beamGeos.clear();
    this.beamMats.clear();
  }

  // ───────────── 빛줄기 ─────────────

  /**
   * 빛줄기 한 발. 로컬 +x가 진행 방향(BattleView가 rotation.y로 돌린다). 안쪽 그룹을 `roll`만큼 +x 축으로 돌려 납작한 띠가 탄마다 다르게 보이게 한다.
   * 조각 재질·지오메트리는 (색, 길이, 굵기)별로 공유한다.
   */
  buildBeam(color: string, radius: number, length: number, roll: number): THREE.Group {
    const key = `${color}|${length.toFixed(3)}|${radius.toFixed(3)}`;
    let geos = this.beamGeos.get(key);
    let mats = this.beamMats.get(key);
    const w = radius * 2;
    const chunkLen = (length - GAP * length * (CHUNKS - 1)) / CHUNKS;
    if (!geos || !mats) {
      geos = [];
      mats = [];
      const base = new THREE.Color(color);
      for (let i = 0; i < CHUNKS; i++) {
        // 꼬리에서 머리로 갈수록 보라빛 + 밝게. 가운데 두 조각이 가장 굵고 머리 조각은 살짝 가늘다(픽셀 계단 느낌)
        const k = i / (CHUNKS - 1);
        const c = base.clone().lerp(TIP, 0.65 * k).lerp(new THREE.Color('#ffffff'), 0.15 * k);
        mats.push(new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.55 + 0.45 * k, depthWrite: false }));
        const thick = [0.65, 0.9, 1, 0.8][i]!;
        geos.push(new THREE.BoxGeometry(chunkLen, w * 0.45, w * thick));
      }
      this.beamGeos.set(key, geos);
      this.beamMats.set(key, mats);
    }
    const out = new THREE.Group();
    const inner = new THREE.Group();
    inner.rotation.x = roll;
    for (let i = 0; i < CHUNKS; i++) {
      const m = new THREE.Mesh(geos[i]!, mats[i]!);
      m.position.x = -length / 2 + chunkLen / 2 + i * (chunkLen + GAP * length);
      m.renderOrder = 3;
      inner.add(m);
    }
    // 흰 심지(가늘고 머리 쪽으로 치우침)
    const core = new THREE.Mesh(this.box, this.coreMat);
    core.scale.set(length * 0.7, w * 0.16, w * 0.3);
    core.position.x = length * 0.1;
    core.renderOrder = 4;
    inner.add(core);
    out.add(inner);
    return out;
  }

  /** 발사 순간: 총구에 작은 네모 불꽃 */
  muzzle(pos: Vec2, dir: number, color: string) {
    for (let i = 0; i < 3; i++) {
      const mat = this.basic(i === 0 ? '#ffffff' : color, 0.95);
      const m = new THREE.Mesh(this.box, mat);
      const a = dir + (Math.random() - 0.5) * 1.0;
      const sp = 1.4 + Math.random() * 1.6;
      const sz = 0.05 + Math.random() * 0.03;
      m.scale.setScalar(sz);
      this.add(m, 0.22, (k) => {
        const d = sp * 0.22 * easeOut(k);
        m.position.set(pos.x + Math.cos(a) * d, 0.55, pos.y + Math.sin(a) * d);
        m.rotation.set(k * 5, k * 4, 0);
        mat.opacity = 0.95 * (1 - k);
      }, () => mat.dispose());
    }
  }

  /** 맞았거나 벽에 닿았다: 네모 파편이 튄다(벽이면 작고 어둡게) */
  beamHit(pos: Vec2, color: string, wall: boolean) {
    const n = wall ? 3 : 6;
    for (let i = 0; i < n; i++) {
      const mat = this.basic(i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? color : LAVENDER, 1);
      const m = new THREE.Mesh(this.box, mat);
      const a = Math.random() * Math.PI * 2;
      const sp = 1.2 + Math.random() * 2.2;
      const sz = (wall ? 0.04 : 0.06) + Math.random() * 0.04;
      m.scale.setScalar(sz);
      const up = 0.8 + Math.random() * 1.2;
      this.add(m, 0.32, (k) => {
        const t = k * 0.32;
        m.position.set(pos.x + Math.cos(a) * sp * t, Math.max(0.05, 0.5 + up * t - 4 * t * t), pos.y + Math.sin(a) * sp * t);
        m.rotation.set(k * 6, k * 5, 0);
        mat.opacity = 1 - k * k;
      }, () => mat.dispose());
    }
  }

  // ───────────── 기계 영역 ─────────────

  /** 영역 원 하나를 (반경 radius) 만든다. 이미 있으면 위치만 맞춘다 */
  syncAuras(list: readonly { id: number; pos: Vec2; alive: boolean }[], radius: number) {
    const seen = new Set<number>();
    for (const c of list) {
      if (!c.alive) continue;
      seen.add(c.id);
      let a = this.auras.get(c.id);
      if (!a) {
        a = this.buildAura(radius);
        this.auras.set(c.id, a);
      }
      a.group.position.set(c.pos.x, 0.02, c.pos.y);
    }
    for (const [id, a] of this.auras) {
      if (seen.has(id)) continue;
      this.removeAura(a);
      this.auras.delete(id);
    }
  }

  private buildAura(radius: number): AuraView {
    const group = new THREE.Group();
    group.name = 'arcade-aura';
    const disc = new THREE.Mesh(this.discGeo, this.basic(PURPLE, 0.14));
    disc.scale.setScalar(radius);
    disc.renderOrder = -3;
    const ring = new THREE.Mesh(this.ringGeo, this.basic(PURPLE, 0.85));
    ring.scale.setScalar(radius);
    ring.position.y = 0.004;
    ring.renderOrder = -3;
    const inner = new THREE.Mesh(this.thinRingGeo, this.basic(LAVENDER, 0.28));
    inner.scale.setScalar(radius * 0.55);
    inner.position.y = 0.003;
    inner.renderOrder = -3;
    const dashes = new THREE.Group();
    const dashMat = this.basic('#e7d3ff', 0.55);
    for (let i = 0; i < 12; i++) {
      const d = new THREE.Mesh(this.arcGeo, dashMat);
      d.rotation.y = (i / 12) * Math.PI * 2;
      d.scale.setScalar(radius);
      d.position.y = 0.005;
      d.renderOrder = -3;
      dashes.add(d);
    }
    group.add(disc, ring, inner, dashes);
    this.scene.add(group);
    return { group, mats: [disc.material as THREE.MeshBasicMaterial, ring.material as THREE.MeshBasicMaterial, inner.material as THREE.MeshBasicMaterial, dashMat], dashes };
  }

  private removeAura(a: AuraView) {
    a.group.removeFromParent();
    for (const m of a.mats) m.dispose();
  }

  /** 설치: 영역 반경까지 퍼지는 파동 두 겹 + 네모 불꽃 */
  cabinetDeployed(pos: Vec2, radius: number) {
    for (const [r, dur, col] of [[radius, 0.55, PURPLE], [radius * 0.65, 0.4, LAVENDER]] as const) {
      const mat = this.basic(col, 0.9);
      const m = new THREE.Mesh(this.ringGeo, mat);
      m.position.set(pos.x, 0.05, pos.y);
      this.add(m, dur, (k) => {
        m.scale.setScalar(Math.max(0.05, r * (0.1 + 0.9 * easeOut(k))));
        mat.opacity = 0.9 * (1 - k);
      }, () => mat.dispose());
    }
    this.pixels(pos, 14, 3.0, ['#34e6d0', '#ff7ad9', '#ffd24a', '#ffffff'], 0.08, 0.6);
  }

  /** 파괴: 네모 파편·불꽃 + 어두운 연기 */
  cabinetBroken(pos: Vec2) {
    this.pixels(pos, 22, 4.2, ['#8a4dff', '#34e6d0', '#ff7ad9', '#ffd24a', '#1c1b3a'], 0.12, 0.75);
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const mat = this.basic('#3a3550', 0.6);
      const m = new THREE.Mesh(this.sphere, mat);
      const dx = Math.cos(a) * 0.5;
      const dz = Math.sin(a) * 0.5;
      this.add(m, 0.8, (k) => {
        m.scale.setScalar(0.3 + 0.3 * easeOut(k));
        m.position.set(pos.x + dx * k, 0.5 + 0.9 * k, pos.y + dz * k);
        mat.opacity = 0.6 * (1 - k);
      }, () => mat.dispose());
    }
    const flash = this.basic('#ffffff', 0.9);
    const f = new THREE.Mesh(this.sphere, flash);
    f.position.set(pos.x, 0.7, pos.y);
    this.add(f, 0.18, (k) => {
      f.scale.setScalar(0.4 + 1.3 * easeOut(k));
      flash.opacity = 0.9 * (1 - k);
    }, () => flash.dispose());
  }

  private pixels(at: Vec2, n: number, power: number, colors: string[], size: number, dur: number) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const sp = power * (0.5 + Math.random() * 0.6);
      const up = 1.4 + Math.random() * 1.8;
      const mat = this.basic(colors[i % colors.length]!, 1);
      const m = new THREE.Mesh(this.box, mat);
      m.scale.setScalar(size * (0.7 + Math.random() * 0.8));
      this.add(m, dur * (0.8 + Math.random() * 0.5), (k) => {
        const t = k * dur;
        m.position.set(at.x + Math.cos(a) * sp * t, Math.max(0.04, 0.4 + up * t - 4.5 * t * t), at.y + Math.sin(a) * sp * t);
        m.rotation.set(t * 8, t * 6, 0);
        mat.opacity = 1 - k * k;
      }, () => mat.dispose());
    }
  }

  // ───────────── 진화: 이동 속도 증가 표시 ─────────────

  /** 영역 안 아군이 이동 속도 +25%를 받는 동안 몸 둘레를 올라가는 작은 화살표 3개 */
  syncSpeed(id: number, root: THREE.Object3D, on: boolean) {
    let s = this.speeds.get(id);
    if (!on) {
      if (s) this.dropUnit(id);
      return;
    }
    if (s) return;
    const group = new THREE.Group();
    group.name = 'arcade-speed';
    const mat = new THREE.MeshBasicMaterial({ color: '#f3e4ff', transparent: true, opacity: 0.95, depthWrite: false, depthTest: false });
    const arrows: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const arrow = new THREE.Mesh(this.arrowGeo, mat);
      const stem = new THREE.Mesh(this.stemGeo, mat);
      stem.position.y = -0.3;
      arrow.add(stem);
      arrow.renderOrder = 10;
      stem.renderOrder = 10;
      arrow.position.set(Math.cos(a) * 0.7, 0.3, Math.sin(a) * 0.7);
      group.add(arrow);
      arrows.push(arrow);
    }
    root.add(group);
    s = { group, arrows, mat, root };
    this.speeds.set(id, s);
  }

  dropUnit(id: number) {
    const s = this.speeds.get(id);
    if (!s) return;
    s.group.removeFromParent();
    s.mat.dispose();
    this.speeds.delete(id);
  }
}
