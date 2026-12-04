import * as THREE from 'three';
import type { Vec2 } from '../../game/types';

/**
 * 신규 파이터 3명(TOTEM·ORBIT·ALEMBIC)의 이펙트. 모두 이 프로젝트의 오리지널 도형이다.
 * - TOTEM: 이끼 충격파(일직선 띠), 골렘 솟아오름, 골렘 내리치기·부서짐
 * - ORBIT: 로켓 탄(연기 꼬리), 로켓 폭발, 상공 포격(낙하 표식·낙하 줄기·폭발·조준 원)
 * - ALEMBIC: 날아가는 플라스크, 깨지며 터지는 폭발, 불길 웅덩이
 * 탄환·폭탄 색 규칙: 탄·병·표식·테두리는 호출하는 쪽이 넘기는 팀 색(우리 파랑 / 상대 빨강)이고,
 * 불꽃·이끼·연기는 그 위에 얹는 장식색이다.
 */

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

export interface LobFx {
  update(tickF: number, t: number): void;
  dispose(): void;
}

export interface FirePool {
  group: THREE.Group;
  update(t: number, tickF: number): void;
  dispose(): void;
}

const FIRE = '#ff8a1f';
const FIRE_HOT = '#ffd35a';
const EMBER = '#ff5a1a';
const MOSS = '#7fb446';
const MOSS_LIGHT = '#d9f07a';
const BARK = '#6b4a2b';
const STONE = '#7d8274';

/** 포격 로켓 비행 시간(틱): 0.8초 = 엔진의 포격 지연과 같다(첫 발은 시전 순간에 나간다) */
const STRIKE_FLIGHT_TICKS = 24;
/** 포격 로켓 발사 높이(ORBIT 가슴)와 호의 꼭대기 높이 */
const STRIKE_START_Y = 1.0;
const STRIKE_APEX = 3;
const UNIT_X = new THREE.Vector3(1, 0, 0);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export class NewFighterFx {
  private effects: Fx[] = [];
  private readonly sphere = new THREE.SphereGeometry(1, 14, 10);
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly tetra = new THREE.TetrahedronGeometry(1, 0);
  private readonly rock = new THREE.DodecahedronGeometry(1, 0);
  private readonly cone = new THREE.ConeGeometry(1, 1, 6);
  private readonly ringGeo = new THREE.RingGeometry(0.8, 1, 48).rotateX(-Math.PI / 2);
  private readonly discGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
  private readonly ownGeos: THREE.BufferGeometry[] = [];
  private poolTex: THREE.CanvasTexture | null = null;

  constructor(private readonly scene: THREE.Scene) {}

  // ───────────── 공통 ─────────────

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
    for (const g of [this.sphere, this.box, this.tetra, this.rock, this.cone, this.ringGeo, this.discGeo, ...this.ownGeos]) g.dispose();
    this.poolTex?.dispose();
  }

  private basic(color: string, opacity = 1, doubleSide = false) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, ...(doubleSide ? { side: THREE.DoubleSide } : {}) });
  }

  /** 바닥에 깔리며 커지는 링(팀 색 테두리 등) */
  private groundRing(at: Vec2, radius: number, color: string, dur: number, startK = 0.3, y = 0.07) {
    const mat = this.basic(color, 0.9, true);
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.position.set(at.x, y, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(Math.max(0.05, radius * (startK + (1 - startK) * (1 - Math.pow(1 - k, 2)))));
      mat.opacity = 0.9 * (1 - k);
    }, () => mat.dispose());
  }

  /** 먼지 덩이: 부풀며 사라지는 구 */
  private puff(x: number, y: number, z: number, size: number, color: string, dur = 0.55, rise = 0.5, opacity = 0.6) {
    const mat = this.basic(color, opacity);
    const m = new THREE.Mesh(this.sphere, mat);
    m.position.set(x, y, z);
    this.add(m, dur, (k) => {
      m.scale.setScalar(size * (0.5 + k * 1.1));
      m.position.y = y + k * rise;
      mat.opacity = opacity * (1 - k) * (1 - k * 0.3);
    }, () => mat.dispose());
  }

  /** 파편: 위로 튀었다가 떨어지며 사라지는 조각 여러 개 */
  private debris(at: Vec2, n: number, opts: { colors: string[]; speed: number; up: number; size: number; geo?: 'tetra' | 'rock' | 'box' | 'cone'; y?: number; dur?: number; spread?: [number, number] }) {
    const group = new THREE.Group();
    const mats = opts.colors.map((c) => new THREE.MeshToonMaterial({ color: c, transparent: true }));
    const geo = opts.geo === 'rock' ? this.rock : opts.geo === 'box' ? this.box : opts.geo === 'cone' ? this.cone : this.tetra;
    const parts: { m: THREE.Mesh; vx: number; vy: number; vz: number; s: number; sx: number; sy: number }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, mats[i % mats.length]!);
      const a = opts.spread ? opts.spread[0] + (opts.spread[1] - opts.spread[0]) * ((i + 0.5) / n) : (i / n) * Math.PI * 2 + i * 0.7;
      const sp = opts.speed * (0.55 + 0.45 * ((i * 37) % 10) / 10);
      const s = opts.size * (0.6 + 0.6 * ((i * 53) % 10) / 10);
      m.scale.setScalar(s);
      parts.push({ m, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: opts.up * (0.6 + 0.4 * ((i * 29) % 10) / 10), s, sx: 4 + (i % 5), sy: 3 + (i % 4) });
      group.add(m);
    }
    group.position.set(at.x, opts.y ?? 0.3, at.y);
    const dur = opts.dur ?? 0.7;
    this.add(group, dur, (k) => {
      const t = k * dur;
      for (const p of parts) {
        p.m.position.set(p.vx * t, Math.max(-(opts.y ?? 0.3) + 0.04, p.vy * t - 9 * t * t), p.vz * t);
        p.m.rotation.set(t * p.sx, t * p.sy, 0);
        p.m.scale.setScalar(p.s * (k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1));
      }
      for (const m of mats) m.opacity = 1;
    }, () => {
      for (const m of mats) m.dispose();
    });
  }

  // ───────────── TOTEM ─────────────

  /**
   * 기본 공격(일직선 관통 충격파): 로컬 +x가 진행 방향. 바닥에 깔린 긴 이끼 띠(폭 1.0) + 양쪽 가장자리 팀 색 띠 + 머리 쪽 화살촉,
   * 띠 위로 튀는 이끼·돌 파편. 띠 길이는 mossWaveAnim이 지나온 거리에 맞춰 늘린다(0.7 ~ 2.6타일).
   * 가장자리 색만 팀 색(우리 파랑 / 상대 빨강)이고 나머지는 이끼 장식색이다.
   */
  buildMossWave(teamColor: string): THREE.Group {
    const g = new THREE.Group();
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const G = <T extends THREE.BufferGeometry>(x: T) => (geos.push(x), x);
    const M = <T extends THREE.Material>(x: T) => (mats.push(x), x);
    // 단위 길이 띠: x는 -1..0(머리가 0), z는 -0.5..0.5. 길이는 scale.x로
    const strip = G(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(-0.5, 0, 0));
    const body = new THREE.Mesh(strip, M(this.basic(MOSS, 0.72, true)));
    body.position.y = 0.04;
    const core = new THREE.Mesh(strip, M(this.basic(MOSS_LIGHT, 0.6, true)));
    core.scale.z = 0.45;
    core.position.y = 0.05;
    const railGeo = G(new THREE.PlaneGeometry(1, 0.1).rotateX(-Math.PI / 2).translate(-0.5, 0, 0));
    const railMat = M(this.basic(teamColor, 0.95, true));
    const railL = new THREE.Mesh(railGeo, railMat);
    const railR = new THREE.Mesh(railGeo, railMat);
    railL.position.set(0, 0.06, -0.45);
    railR.position.set(0, 0.06, 0.45);
    // 머리 화살촉: 폭 1.0의 판정 앞에 붙는 뾰족한 이끼 촉
    const tip = new THREE.Shape();
    tip.moveTo(0.5, 0);
    tip.lineTo(0, 0.5);
    tip.lineTo(0, -0.5);
    tip.closePath();
    const tipMesh = new THREE.Mesh(G(new THREE.ShapeGeometry(tip).rotateX(-Math.PI / 2)), M(this.basic(MOSS_LIGHT, 0.85, true)));
    tipMesh.position.y = 0.07;
    const tipEdge = new THREE.Mesh(G(new THREE.RingGeometry(0.34, 0.5, 3, 1, -Math.PI / 3, (Math.PI * 2) / 3).rotateX(-Math.PI / 2)), railMat);
    tipEdge.position.set(0, 0.08, 0);
    g.add(body, core, railL, railR, tipMesh, tipEdge);
    // 띠 위의 파편: 이끼 덩이·돌·가시
    const cols = [MOSS, MOSS_LIGHT, BARK, STONE];
    const frags: { m: THREE.Mesh; f: number; z: number; ph: number; s: number }[] = [];
    const fragGeos = [this.tetra, this.rock, this.cone, this.tetra, this.rock];
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(fragGeos[i % fragGeos.length]!, M(new THREE.MeshToonMaterial({ color: cols[i % cols.length]! })));
      const s0 = 0.07 + 0.05 * ((i * 7) % 4) / 3;
      m.scale.setScalar(s0);
      frags.push({ m, f: (i + 0.5) / 9, z: (((i * 5) % 9) / 8 - 0.5) * 0.8, ph: i * 1.7, s: s0 });
      g.add(m);
    }
    g.userData.moss = { body, core, railL, railR, frags };
    g.userData.dispose = () => {
      for (const x of geos) x.dispose();
      for (const m of mats) m.dispose();
    };
    return g;
  }

  /** 이끼 충격파 매 프레임: 띠 길이를 지나온 거리에 맞추고 파편을 튀긴다 */
  mossWaveAnim(wave: THREE.Object3D, travelled: number, t: number) {
    const o = wave.userData.moss as { body: THREE.Mesh; core: THREE.Mesh; railL: THREE.Mesh; railR: THREE.Mesh; frags: { m: THREE.Mesh; f: number; z: number; ph: number; s: number }[] } | undefined;
    if (!o) return;
    const len = Math.max(0.7, Math.min(2.6, travelled + 0.7));
    for (const m of [o.body, o.core, o.railL, o.railR]) m.scale.x = len;
    for (const f of o.frags) {
      const hop = Math.abs(Math.sin(t * 11 + f.ph));
      f.m.position.set(-f.f * len, 0.1 + hop * 0.28, f.z + Math.sin(t * 5 + f.ph) * 0.06);
      f.m.rotation.set(t * 6 + f.ph, t * 4, 0);
    }
  }

  /** 충격파 지나간 자리에 남는 이끼 먼지(느린 화면에서도 끊기지 않게 호출하는 쪽이 지나온 길을 따라 부른다) */
  mossTrail(x: number, z: number) {
    this.puff(x + (Math.random() - 0.5) * 0.3, 0.12, z + (Math.random() - 0.5) * 0.5, 0.17, '#b9c98a', 0.4, 0.25, 0.6);
  }

  /** 발사 순간: 손앞에서 이끼 먼지와 파편이 튄다 */
  mossMuzzle(at: Vec2, dir: number, teamColor: string) {
    this.groundRing({ x: at.x + Math.cos(dir) * 0.3, y: at.y + Math.sin(dir) * 0.3 }, 0.7, teamColor, 0.3, 0.3);
    this.debris({ x: at.x + Math.cos(dir) * 0.4, y: at.y + Math.sin(dir) * 0.4 }, 6, {
      colors: [MOSS, MOSS_LIGHT, BARK], speed: 2.2, up: 2.4, size: 0.08, geo: 'tetra', y: 0.3, dur: 0.4,
      spread: [dir - 0.6, dir + 0.6],
    });
  }

  /** 충격파가 끝나는 자리(벽·사거리 끝·소멸): 이끼 파편과 먼지. 적중이 아니라 모양만 마무리한다 */
  mossWaveEnd(at: Vec2, dir: number, teamColor: string, wall: boolean) {
    this.groundRing(at, wall ? 0.9 : 0.7, teamColor, 0.35, 0.3);
    this.debris(at, wall ? 9 : 6, {
      colors: [MOSS, MOSS_LIGHT, BARK, STONE], speed: 2.4, up: 3.4, size: 0.1, geo: 'rock', y: 0.2, dur: 0.5,
      spread: [dir - 1.4, dir + 1.4],
    });
    for (let i = 0; i < 3; i++) this.puff(at.x + (i - 1) * 0.25, 0.2, at.y + (i % 2) * 0.2, 0.26, '#cdbf9a', 0.5, 0.4, 0.5);
  }

  /** 골렘의 360도 내리치기: 발밑에서 퍼지는 충격 링과 돌 파편 */
  golemSlam(at: Vec2, range: number, teamColor: string) {
    this.groundRing(at, range + 0.35, teamColor, 0.4, 0.25);
    this.groundRing(at, range * 0.7, MOSS_LIGHT, 0.3, 0.2, 0.09);
    const mat = this.basic(MOSS, 0.55);
    const disc = new THREE.Mesh(this.discGeo, mat);
    disc.position.set(at.x, 0.06, at.y);
    this.add(disc, 0.3, (k) => {
      disc.scale.setScalar(Math.max(0.05, (range + 0.2) * (0.4 + 0.6 * k)));
      mat.opacity = 0.55 * (1 - k);
    }, () => mat.dispose());
    this.debris(at, 10, { colors: [STONE, '#5a5f54', MOSS], speed: 3.4, up: 4.2, size: 0.13, geo: 'rock', y: 0.35, dur: 0.6 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      this.puff(at.x + Math.cos(a) * range * 0.8, 0.2, at.y + Math.sin(a) * range * 0.8, 0.34, '#cdbf9a', 0.5, 0.45, 0.55);
    }
  }

  /** 소환: 땅이 갈라지고 이끼 먼지와 돌·풀잎이 솟는다(골렘 모델은 스스로 솟아오른다) */
  summonRise(at: Vec2, teamColor: string) {
    this.groundRing(at, 1.5, teamColor, 0.6, 0.2);
    this.groundRing(at, 1.0, MOSS_LIGHT, 0.5, 0.15, 0.09);
    // 갈라진 땅: 사방으로 뻗는 어두운 금
    const crackMat = this.basic('#2a2014', 0.85);
    const cracks = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      const len = 0.8 + (i % 3) * 0.25;
      const c = new THREE.Mesh(this.box, crackMat);
      c.scale.set(len, 0.02, 0.07);
      c.position.set(Math.cos(a) * len * 0.55, 0.05, Math.sin(a) * len * 0.55);
      c.rotation.y = -a;
      cracks.add(c);
    }
    cracks.position.set(at.x, 0, at.y);
    this.add(cracks, 0.9, (k) => {
      crackMat.opacity = 0.85 * (k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4);
    }, () => crackMat.dispose());
    // 이끼 빛기둥(옅은 초록 원기둥이 솟았다 사라진다)
    const colGeo = new THREE.CylinderGeometry(0.55, 0.7, 1, 18, 1, true);
    const colMat = this.basic(MOSS_LIGHT, 0.4, true);
    const col = new THREE.Mesh(colGeo, colMat);
    col.position.set(at.x, 0, at.y);
    this.add(col, 0.55, (k) => {
      col.scale.set(1 + k * 0.3, 0.2 + 2.2 * (1 - Math.pow(1 - k, 2)), 1 + k * 0.3);
      col.position.y = col.scale.y / 2;
      colMat.opacity = 0.4 * (1 - k);
    }, () => (colGeo.dispose(), colMat.dispose()));
    this.debris(at, 12, { colors: [STONE, '#5a5f54', BARK], speed: 2.4, up: 5.2, size: 0.15, geo: 'rock', y: 0.1, dur: 0.8 });
    this.debris(at, 10, { colors: [MOSS, MOSS_LIGHT], speed: 1.6, up: 4.2, size: 0.13, geo: 'cone', y: 0.2, dur: 0.9 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.puff(at.x + Math.cos(a) * 0.5, 0.15, at.y + Math.sin(a) * 0.5, 0.36, '#bfae86', 0.7, 0.6, 0.55);
    }
  }

  /** 골렘이 시간이 다 되어 사라지거나 부서질 때: 돌 파편과 이끼 먼지 */
  golemCrumble(at: Vec2) {
    this.debris(at, 14, { colors: [STONE, '#5a5f54', MOSS, MOSS_LIGHT], speed: 2.6, up: 4.4, size: 0.16, geo: 'rock', y: 0.5, dur: 0.75 });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.2;
      this.puff(at.x + Math.cos(a) * 0.4, 0.3, at.y + Math.sin(a) * 0.4, 0.44, '#bfae86', 0.65, 0.7, 0.6);
    }
  }

  // ───────────── ORBIT ─────────────

  /**
   * 로켓 탄: 로컬 +x가 진행 방향. **길쭉한 네모(직육면체) 몸통**(팀 색) + 네모 뿔(뾰족한 코) + 꼬리 날개 + 뒤로 불꽃.
   * userData.flame을 매 프레임 흔들어 쓴다. 길이 약 1.0 · 굵기 0.2.
   */
  buildRocket(teamColor: string): THREE.Group {
    const g = new THREE.Group();
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const G = <T extends THREE.BufferGeometry>(x: T) => (geos.push(x), x);
    const M = <T extends THREE.Material>(x: T) => (mats.push(x), x);
    const bodyMat = M(new THREE.MeshToonMaterial({ color: teamColor }));
    const body = new THREE.Mesh(G(new THREE.BoxGeometry(0.66, 0.2, 0.2)), bodyMat);
    // 뾰족한 코: 네 모서리가 몸통과 맞는 사각뿔(원뿔 4각형을 45도 돌려 모서리를 맞춘다)
    const noseMat = M(new THREE.MeshToonMaterial({ color: '#eef1f6' }));
    const nose = new THREE.Mesh(G(new THREE.ConeGeometry(0.1414, 0.3, 4).rotateY(Math.PI / 4).rotateZ(-Math.PI / 2)), noseMat);
    nose.position.x = 0.48;
    // 몸통 가운데 띠(밝은 회색 네모 고리)
    const band = new THREE.Mesh(G(new THREE.BoxGeometry(0.09, 0.215, 0.215)), noseMat);
    band.position.x = 0.1;
    // 뒤쪽 노즐
    const nozzle = new THREE.Mesh(G(new THREE.BoxGeometry(0.1, 0.14, 0.14)), M(new THREE.MeshToonMaterial({ color: '#3a3f4c' })));
    nozzle.position.x = -0.36;
    // 꼬리 날개 4장(십자)
    const finMat = M(new THREE.MeshToonMaterial({ color: new THREE.Color(teamColor).multiplyScalar(0.6) }));
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(G(new THREE.BoxGeometry(0.2, 0.17, 0.03)), finMat);
      const holder = new THREE.Group();
      holder.rotation.x = (i / 4) * Math.PI * 2;
      fin.position.set(-0.24, 0.17, 0);
      holder.add(fin);
      g.add(holder);
    }
    // 팀 색 빛 테두리(멀리서도 파랑/빨강으로 읽히게): 몸통을 감싸는 옅은 네모
    const haloMat = M(new THREE.MeshBasicMaterial({ color: new THREE.Color(teamColor).lerp(new THREE.Color('#ffffff'), 0.4), transparent: true, opacity: 0.4, depthWrite: false }));
    const halo = new THREE.Mesh(G(new THREE.BoxGeometry(0.9, 0.34, 0.34)), haloMat);
    halo.position.x = 0.12;
    halo.renderOrder = 2;
    const flameMat = M(new THREE.MeshBasicMaterial({ color: FIRE_HOT, transparent: true, opacity: 0.95, depthWrite: false }));
    const flame = new THREE.Mesh(G(new THREE.ConeGeometry(0.08, 0.5, 8).rotateZ(Math.PI / 2)), flameMat);
    flame.position.x = -0.62;
    flame.renderOrder = 3;
    const outerMat = M(new THREE.MeshBasicMaterial({ color: FIRE, transparent: true, opacity: 0.6, depthWrite: false }));
    const outer = new THREE.Mesh(G(new THREE.ConeGeometry(0.13, 0.75, 8).rotateZ(Math.PI / 2)), outerMat);
    outer.position.x = -0.73;
    outer.renderOrder = 2;
    g.add(body, nose, band, nozzle, halo, flame, outer);
    g.userData.flame = [flame, outer];
    g.userData.dispose = () => {
      for (const x of geos) x.dispose();
      for (const m of mats) m.dispose();
    };
    return g;
  }

  /** 로켓 불꽃 흔들림 */
  rocketAnim(rocket: THREE.Object3D, t: number) {
    const f = rocket.userData.flame as THREE.Mesh[] | undefined;
    if (!f) return;
    const s = 0.85 + 0.3 * Math.sin(t * 60);
    f[0]!.scale.set(s, 1, 1);
    f[1]!.scale.set(1.1 - (s - 0.85), 1, 1);
  }

  /** 로켓 뒤에 남는 연기(탄속 8에 맞춰 짧게 사라진다: 꼬리 길이 약 3타일) */
  rocketSmoke(x: number, z: number, y = 0.55) {
    this.puff(x + (Math.random() - 0.5) * 0.08, y, z + (Math.random() - 0.5) * 0.08, 0.24, '#f1f3f8', 0.55, 0.35, 0.8);
  }

  /** 로켓 폭발: 주황 불덩이 + 팀 색 충격 링 + 연기 */
  rocketBlast(at: Vec2, teamColor: string) {
    this.fireball(at, 0.9, 0.34, 0.7);
    this.groundRing(at, 1.1, teamColor, 0.35, 0.3);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.5;
      this.puff(at.x + Math.cos(a) * 0.25, 0.5, at.y + Math.sin(a) * 0.25, 0.28, '#d5d9e0', 0.7, 0.6, 0.6);
    }
    this.debris(at, 7, { colors: [FIRE, FIRE_HOT, '#3a3a44'], speed: 2.6, up: 3.4, size: 0.07, geo: 'tetra', y: 0.5, dur: 0.45 });
  }

  /** 불덩이: 흰 중심 → 노랑 → 주황 → 사라짐 */
  private fireball(at: Vec2, radius: number, dur: number, y = 0.5) {
    const outerMat = this.basic(FIRE, 0.85);
    const outer = new THREE.Mesh(this.sphere, outerMat);
    const midMat = this.basic(FIRE_HOT, 0.95);
    const mid = new THREE.Mesh(this.sphere, midMat);
    const coreMat = this.basic('#ffffff', 1);
    const core = new THREE.Mesh(this.sphere, coreMat);
    const g = new THREE.Group();
    g.add(outer, mid, core);
    g.position.set(at.x, y, at.y);
    this.add(g, dur, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      outer.scale.setScalar(radius * (0.35 + 0.65 * e));
      mid.scale.setScalar(radius * 0.72 * (0.3 + 0.7 * e));
      core.scale.setScalar(radius * 0.4 * (1 - k));
      outerMat.opacity = 0.85 * (1 - k * k);
      midMat.opacity = 0.95 * (1 - k);
      g.position.y = y + k * radius * 0.25;
    }, () => (outerMat.dispose(), midMat.dispose(), coreMat.dispose()));
  }

  /**
   * 상공 포격 한 발 폭발: 불덩이 + 그을음 자국 + 팀 색 충격 링 + 파편·연기.
   */
  strikeBlast(at: Vec2, radius: number, teamColor: string) {
    this.fireball(at, radius * 1.15, 0.45, 0.5);
    this.groundRing(at, radius * 1.35, teamColor, 0.45, 0.25);
    this.groundRing(at, radius * 0.8, FIRE_HOT, 0.3, 0.2, 0.09);
    const scorchMat = this.basic('#1c1410', 0.5);
    const scorch = new THREE.Mesh(this.discGeo, scorchMat);
    scorch.position.set(at.x, 0.045, at.y);
    scorch.scale.setScalar(radius * 0.85);
    this.add(scorch, 1.1, (k) => {
      scorchMat.opacity = 0.5 * (k < 0.4 ? 1 : 1 - (k - 0.4) / 0.6);
    }, () => scorchMat.dispose());
    this.debris(at, 8, { colors: ['#5b5448', '#3a362e', FIRE], speed: 3.2, up: 4.6, size: 0.1, geo: 'rock', y: 0.4, dur: 0.6 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.3;
      this.puff(at.x + Math.cos(a) * radius * 0.4, 0.5, at.y + Math.sin(a) * radius * 0.4, 0.34, '#9a9ca6', 0.8, 0.9, 0.55);
    }
  }

  /** 포격 시작: 조준 지점 주변에 점선 원이 돌며 떨어질 범위를 알려 준다 */
  barrageReticle(center: Vec2, scatter: number, dur: number, teamColor: string) {
    const group = new THREE.Group();
    group.position.set(center.x, 0.06, center.y);
    const mat = this.basic(teamColor, 0.85, true);
    const segGeo = new THREE.RingGeometry(scatter - 0.07, scatter + 0.07, 8, 1, 0, (Math.PI * 2) / 24).rotateX(-Math.PI / 2);
    const ring = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(segGeo, mat);
      m.rotation.y = -(i / 12) * Math.PI * 2;
      ring.add(m);
    }
    group.add(ring);
    const tickGeo = new THREE.PlaneGeometry(0.3, 0.07).rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const t = new THREE.Mesh(tickGeo, mat);
      const a = (i / 4) * Math.PI * 2;
      t.position.set(Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25);
      t.rotation.y = -a;
      group.add(t);
    }
    this.add(group, dur, (k) => {
      ring.rotation.y = k * 3;
      group.scale.setScalar(1 + (1 - Math.min(1, k * 6)) * 0.4);
      mat.opacity = 0.85 * (k > 0.8 ? (1 - k) / 0.2 : 0.7 + 0.3 * Math.sin(k * dur * 14));
    }, () => (segGeo.dispose(), tickGeo.dispose(), mat.dispose()));
  }

  /**
   * 낙하 표식(포격 한 발): 바닥에 외곽 링이 깔리고 안쪽 원이 점점 차오른다(땅에서 솟는 빛기둥은 없다. 로켓은 buildStrikeRocket).
   * 반환값의 update(tickF, t)를 매 프레임, dispose()를 사라질 때 부른다.
   */
  buildStrikeMarker(at: Vec2, radius: number, teamColor: string, startTick: number, endTick: number): { group: THREE.Group } & LobFx {
    const group = new THREE.Group();
    group.position.set(at.x, 0, at.y);
    const ringMat = this.basic(teamColor, 0.9, true);
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.scale.setScalar(radius);
    ring.position.y = 0.05;
    const fillMat = this.basic(teamColor, 0.5, true);
    const fill = new THREE.Mesh(this.discGeo, fillMat);
    fill.position.y = 0.045;
    // 안쪽 하얀 링: 점점 커져 외곽에 닿으면 터진다
    const growMat = this.basic('#ffffff', 0.85, true);
    const grow = new THREE.Mesh(this.ringGeo, growMat);
    grow.position.y = 0.055;
    // 십자 조준선
    const crossMat = this.basic(teamColor, 0.9, true);
    const crossGeo = new THREE.PlaneGeometry(radius * 0.7, 0.06).rotateX(-Math.PI / 2);
    const c1 = new THREE.Mesh(crossGeo, crossMat);
    const c2 = new THREE.Mesh(crossGeo, crossMat);
    c1.position.y = c2.position.y = 0.06;
    c2.rotation.y = Math.PI / 2;
    group.add(ring, fill, grow, c1, c2);
    this.scene.add(group);
    const total = Math.max(1, endTick - startTick);
    return {
      group,
      update: (tickF, t) => {
        const k = clamp01((tickF - startTick) / total);
        fill.scale.setScalar(Math.max(0.02, radius * k));
        grow.scale.setScalar(Math.max(0.02, radius * (0.2 + 0.8 * k)));
        growMat.opacity = 0.85 * (1 - k * 0.5);
        const blink = k > 0.7 ? (Math.sin(t * 40) > 0 ? 1 : 0.45) : 1;
        ringMat.opacity = 0.9 * blink;
        crossMat.opacity = 0.9 * blink;
        c1.rotation.y = k * 2;
        c2.rotation.y = k * 2 + Math.PI / 2;
      },
      dispose: () => {
        group.removeFromParent();
        for (const m of [ringMat, fillMat, growMat, crossMat]) m.dispose();
        crossGeo.dispose();
      },
    };
  }

  /**
   * 포격 로켓 한 발: ORBIT 몸에서 발사되어 지정 지점으로 날아가 정확히 endTick에 꽂힌다(폭발은 sim의 explode 사건이 낸다).
   * 발사 시각 = endTick - FLIGHT(0.8초)이므로 첫 발은 시전 순간, 이후 발은 0.25초 간격으로 차례로 나간다.
   * 경로는 위로 솟았다가 내리꽂는 호(꼭대기 높이 3). 로켓 코가 항상 진행 방향을 향한다.
   * originAt()은 발사 순간 ORBIT의 위치(바닥 평면)를 돌려준다. 몸통은 팀 색(우리 파랑 / 상대 빨강).
   */
  buildStrikeRocket(to: Vec2, teamColor: string, startTick: number, endTick: number, originAt: () => Vec2 | null): { obj: THREE.Group } & LobFx {
    const rocket = this.buildRocket(teamColor);
    rocket.scale.setScalar(1.3);
    rocket.visible = false;
    this.scene.add(rocket);
    const launch = Math.max(startTick, endTick - STRIKE_FLIGHT_TICKS);
    const dir = new THREE.Vector3();
    const from = { x: to.x, y: to.y };
    let fromSet = false;
    let last: THREE.Vector3 | null = null;
    return {
      obj: rocket,
      update: (tickF, t) => {
        if (tickF < launch || tickF >= endTick) {
          rocket.visible = false;
          return;
        }
        if (!fromSet) {
          const o = originAt();
          if (o) {
            from.x = o.x;
            from.y = o.y;
          }
          fromSet = true;
        }
        const k = clamp01((tickF - launch) / Math.max(1, endTick - launch));
        const y0 = STRIKE_START_Y;
        const y1 = 0.25;
        const x = from.x + (to.x - from.x) * k;
        const z = from.y + (to.y - from.y) * k;
        const y = y0 + (y1 - y0) * k + 4 * STRIKE_APEX * k * (1 - k);
        // 진행 방향 = 호의 접선(위로 솟다가 꼭대기에서 눕고, 내리꽂힌다)
        dir.set(to.x - from.x, (y1 - y0) + 4 * STRIKE_APEX * (1 - 2 * k), to.y - from.y).normalize();
        rocket.quaternion.setFromUnitVectors(UNIT_X, dir);
        rocket.position.set(x, y, z);
        rocket.visible = true;
        this.rocketAnim(rocket, t);
        // 연기 꼬리: 지나온 길을 따라 일정 간격(느린 화면에서도 끊기지 않게)
        const now = rocket.position.clone();
        if (last) {
          const n = Math.min(10, Math.floor(last.distanceTo(now) / 0.35));
          for (let i = 1; i <= n; i++) {
            const f = i / n;
            this.rocketSmoke(last.x + (now.x - last.x) * f, last.z + (now.z - last.z) * f, last.y + (now.y - last.y) * f);
          }
          if (n > 0) last = now;
        } else last = now;
      },
      dispose: () => {
        rocket.removeFromParent();
        (rocket.userData.dispose as (() => void) | undefined)?.();
      },
    };
  }

  // ───────────── ALEMBIC ─────────────

  /**
   * 날아가는 플라스크. 몸통(액체)이 Mesh 본체이고(터지기 직전 깜빡임이 이 재질 색을 바꾼다),
   * 유리 구·목·마개가 자식이다. 액체 색 = 팀 색(폭탄 색 규칙).
   * userData.dispose로 모델 전용 geometry·재질을 정리한다.
   */
  buildFlask(teamColor: string, scale = 1): THREE.Mesh {
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const G = <T extends THREE.BufferGeometry>(x: T) => (geos.push(x), x);
    const M = <T extends THREE.Material>(x: T) => (mats.push(x), x);
    const liquid = new THREE.Mesh(G(new THREE.SphereGeometry(0.2, 16, 12)), M(new THREE.MeshToonMaterial({ color: teamColor })));
    const glass = new THREE.Mesh(G(new THREE.SphereGeometry(0.27, 16, 12)), M(new THREE.MeshBasicMaterial({ color: '#e8fbff', transparent: true, opacity: 0.38, depthWrite: false })));
    const neck = new THREE.Mesh(G(new THREE.CylinderGeometry(0.07, 0.085, 0.28, 10)), glass.material);
    neck.position.y = 0.34;
    const cork = new THREE.Mesh(G(new THREE.CylinderGeometry(0.075, 0.06, 0.1, 8)), M(new THREE.MeshToonMaterial({ color: '#8a5a30' })));
    cork.position.y = 0.52;
    const haloMat = M(new THREE.MeshBasicMaterial({ color: new THREE.Color(teamColor).lerp(new THREE.Color('#ffffff'), 0.4), transparent: true, opacity: 0.35, depthWrite: false }));
    const halo = new THREE.Mesh(G(new THREE.SphereGeometry(0.42, 12, 10)), haloMat);
    liquid.add(glass, neck, cork, halo);
    liquid.scale.setScalar(scale);
    liquid.userData.baseScale = scale;
    liquid.userData.dispose = () => {
      for (const x of geos) x.dispose();
      for (const m of mats) m.dispose();
    };
    return liquid;
  }

  /** 플라스크 폭발: 깨진 유리 + 불덩이 + 불꽃 혀 + 팀 색 충격 링 */
  flaskBlast(at: Vec2, radius: number, teamColor: string, big: boolean) {
    this.fireball(at, radius * 1.0, big ? 0.55 : 0.4, 0.5);
    this.groundRing(at, radius * 1.3, teamColor, big ? 0.55 : 0.4, 0.25);
    if (big) this.groundRing(at, radius * 0.85, FIRE_HOT, 0.4, 0.2, 0.09);
    this.debris(at, big ? 14 : 9, { colors: ['#dff6ff', '#bfeaff', '#ffffff'], speed: radius * 2.4, up: 4.4, size: big ? 0.11 : 0.08, geo: 'tetra', y: 0.4, dur: 0.6 });
    // 불꽃 혀
    const n = big ? 8 : 5;
    const g = new THREE.Group();
    const mats: THREE.MeshBasicMaterial[] = [];
    const tongues: { m: THREE.Mesh; h: number }[] = [];
    for (let i = 0; i < n; i++) {
      const mat = this.basic(i % 2 ? FIRE : FIRE_HOT, 0.9);
      mats.push(mat);
      const m = new THREE.Mesh(this.cone, mat);
      const a = (i / n) * Math.PI * 2 + 0.4;
      const rr = radius * (0.25 + 0.5 * ((i * 7) % 5) / 5);
      m.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr);
      tongues.push({ m, h: (big ? 1.3 : 0.9) * (0.7 + 0.3 * ((i * 3) % 4) / 3) });
      g.add(m);
    }
    g.position.set(at.x, 0.05, at.y);
    this.add(g, 0.5, (k) => {
      const e = Math.sin(Math.PI * Math.min(1, k * 1.15));
      for (const t of tongues) {
        t.m.scale.set(0.17, Math.max(0.01, t.h * e), 0.17);
        t.m.position.y = (t.h * e) / 2;
      }
      for (const m of mats) m.opacity = 0.9 * (1 - k * k);
    }, () => mats.forEach((m) => m.dispose()));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 1;
      this.puff(at.x + Math.cos(a) * radius * 0.3, 0.5, at.y + Math.sin(a) * radius * 0.3, 0.3, '#8c8791', 0.8, 0.8, 0.45);
    }
  }

  // ───────────── 불길 웅덩이(Zone.fire) ─────────────

  private poolTexture(): THREE.CanvasTexture {
    if (this.poolTex) return this.poolTex;
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,230,120,0.95)');
    grad.addColorStop(0.45, 'rgba(255,140,30,0.85)');
    grad.addColorStop(0.85, 'rgba(210,60,20,0.65)');
    grad.addColorStop(1, 'rgba(120,30,10,0.0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    this.poolTex = new THREE.CanvasTexture(c);
    this.poolTex.colorSpace = THREE.SRGBColorSpace;
    return this.poolTex;
  }

  /**
   * 불꽃 웅덩이: 그을린 바닥 + 일렁이는 주황 원 + 솟는 불꽃 혀 + 튀는 불씨. 테두리 링만 팀 색(우리 파랑 / 상대 빨강).
   * 끝나기 0.5초 전부터 잦아든다.
   */
  buildFirePool(at: Vec2, radius: number, teamColor: string, untilTick: number, seed: number): FirePool {
    const group = new THREE.Group();
    group.position.set(at.x, 0, at.y);
    const mats: THREE.Material[] = [];
    const geos: THREE.BufferGeometry[] = [];
    const M = <T extends THREE.Material>(m: T) => (mats.push(m), m);
    const scorch = new THREE.Mesh(this.discGeo, M(this.basic('#1c1410', 0.55)));
    scorch.scale.setScalar(radius * 1.02);
    scorch.position.y = 0.035;
    const glowMat = M(new THREE.MeshBasicMaterial({ map: this.poolTexture(), transparent: true, opacity: 0.9, depthWrite: false }));
    const glow = new THREE.Mesh(this.discGeo, glowMat);
    glow.scale.setScalar(radius);
    glow.position.y = 0.05;
    const ringMat = M(this.basic(teamColor, 0.95, true));
    const ringGeo = new THREE.RingGeometry(radius - 0.12, radius, 56).rotateX(-Math.PI / 2);
    geos.push(ringGeo);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.065;
    group.add(scorch, glow, ring);
    // 불꽃 혀
    const tongues: { m: THREE.Mesh; phase: number; h: number; mat: THREE.MeshBasicMaterial }[] = [];
    const count = Math.max(8, Math.round(radius * 9));
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * radius * 0.82;
      const hot = rnd() > 0.5;
      const mat = M(this.basic(hot ? FIRE_HOT : FIRE, 0.88));
      const m = new THREE.Mesh(this.cone, mat);
      m.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr);
      tongues.push({ m, phase: rnd() * 6.28, h: 0.4 + rnd() * 0.5, mat });
      group.add(m);
    }
    // 불씨
    const embers: { m: THREE.Mesh; phase: number; x: number; z: number }[] = [];
    const emberMat = M(this.basic(EMBER, 0.9));
    for (let i = 0; i < 6; i++) {
      const a = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * radius * 0.8;
      const m = new THREE.Mesh(this.sphere, emberMat);
      m.scale.setScalar(0.05);
      embers.push({ m, phase: rnd(), x: Math.cos(a) * rr, z: Math.sin(a) * rr });
      group.add(m);
    }
    this.scene.add(group);
    return {
      group,
      update: (t, tickF) => {
        const left = (untilTick - tickF) / 30;
        const fade = left < 0.5 ? clamp01(left / 0.5) : 1;
        glowMat.opacity = (0.82 + 0.1 * Math.sin(t * 5)) * fade;
        glow.rotation.y = t * 0.5;
        glow.scale.setScalar(radius * (0.96 + 0.04 * Math.sin(t * 7)));
        ringMat.opacity = 0.95 * (0.8 + 0.2 * Math.sin(t * 6)) * (0.35 + 0.65 * fade);
        for (const f of tongues) {
          const w = 0.55 + 0.45 * Math.sin(t * 9 + f.phase);
          const h = f.h * (0.4 + 0.6 * w) * fade;
          f.m.scale.set(0.15 + 0.03 * w, Math.max(0.01, h), 0.15 + 0.03 * w);
          f.m.position.y = h / 2;
          f.m.rotation.z = Math.sin(t * 4 + f.phase) * 0.18;
          f.mat.opacity = 0.88 * fade;
        }
        for (const e of embers) {
          const k = (t * 0.7 + e.phase) % 1;
          e.m.position.set(e.x + Math.sin(k * 6 + e.phase * 9) * 0.1, 0.1 + k * 1.1, e.z);
          e.m.scale.setScalar(0.05 * (1 - k) * fade);
        }
      },
      dispose: () => {
        group.removeFromParent();
        for (const m of mats) m.dispose();
        for (const g of geos) g.dispose();
      },
    };
  }
}
