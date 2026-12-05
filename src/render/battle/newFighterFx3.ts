import * as THREE from 'three';
import type { Vec2 } from '../../game/types';

/**
 * 신규 파이터 3명(TUNER·BASTION·SPARK)의 코드 이펙트. 모두 이 프로젝트의 오리지널 도형이다(이미지 파일 없음).
 * - TUNER: 앞쪽 부채꼴 음파(동심 호 3겹), 공명파 링(반지름 3.2 확장) + 치유 반짝임(초록 십자) + 밀리는 줄
 * - BASTION: 방패 3연타 충격 호, 방패 상태 육각 오라(켜짐·꺼짐·피격 번쩍임)
 * - SPARK: 전기 구슬 탄 + 총구 번쩍임, 연쇄 번개 줄기(지그재그 0.2초), 포탑 설치(땅 표식·조립 불꽃)·포탑 파괴 스파크
 * 색 규칙: 탄·번개·방패 막·링 테두리는 호출하는 쪽이 넘기는 팀 색(우리 파랑 / 상대 빨강). 청록·초록(치유)·흰 코어·먼지는 그 위에 얹는 장식색이다.
 * 성능: 지오메트리는 클래스에서 하나씩 공유, 이펙트 재질은 짧게 쓰고 정리하며, 방패 오라는 유닛당 하나를 재사용한다.
 */

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

interface Aura {
  group: THREE.Group;
  prism: THREE.Mesh;
  rings: THREE.Mesh[];
  edges: THREE.Mesh[];
  mats: THREE.MeshBasicMaterial[];
  /** 0(꺼짐)~1(켜짐) */
  k: number;
  flash: number;
  color: string;
  spin: number;
  want: number;
  left: number;
  broke: boolean;
}

const TEAL = '#4fe3d0';
const GOLD = '#ffd36b';
const HEAL = '#6dff9a';
const STEEL = '#b9d4ff';
const CYAN = '#7fe6ff';
const DUST = '#cdbf9a';
/** 카메라 기울기(battleView의 CAM_PITCH와 같다): 십자 반짝임이 카메라를 마주 보게 */
const FACE_PITCH = -THREE.MathUtils.degToRad(56);

const easeOut = (k: number) => 1 - Math.pow(1 - k, 2);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutBack = (k: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};

export class NewFighterFx3 {
  private effects: Fx[] = [];
  private timers: { left: number; fn: () => void }[] = [];
  private readonly auras = new Map<number, Aura>();
  private readonly sphere = new THREE.SphereGeometry(1, 12, 9);
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly tetra = new THREE.TetrahedronGeometry(1, 0);
  private readonly ringGeo = new THREE.RingGeometry(0.88, 1, 56).rotateX(-Math.PI / 2);
  private readonly thinRingGeo = new THREE.RingGeometry(0.95, 1, 56).rotateX(-Math.PI / 2);
  private readonly discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private readonly plane = new THREE.PlaneGeometry(1, 1);
  private readonly hexTorus = new THREE.TorusGeometry(1, 0.03, 4, 6).rotateX(Math.PI / 2);
  private readonly hexPrism = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  private readonly edgeGeo = new THREE.CylinderGeometry(0.03, 0.03, 1, 5);
  private readonly sectors = new Map<number, { arc: THREE.RingGeometry; thin: THREE.RingGeometry; fill: THREE.CircleGeometry }>();
  private crossGeo: THREE.BufferGeometry | null = null;

  constructor(private readonly scene: THREE.Scene) {}

  // ───────────── 공통 ─────────────

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void = () => {}) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  private later(sec: number, fn: () => void) {
    this.timers.push({ left: sec, fn });
  }

  /** 눈앞의 이펙트 수(테스트가 정지 화면에 이펙트가 떠 있는지 확인한다) */
  get active(): number {
    return this.effects.length + this.timers.length;
  }

  frame(dt: number, t: number) {
    if (this.timers.length) {
      const due: (() => void)[] = [];
      this.timers = this.timers.filter((q) => {
        q.left -= dt;
        if (q.left <= 0) {
          due.push(q.fn);
          return false;
        }
        return true;
      });
      for (const f of due) f();
    }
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
    for (const a of this.auras.values()) this.auraFrame(a, dt, t);
  }

  dispose() {
    for (const e of this.effects) e.dispose();
    this.effects = [];
    this.timers = [];
    for (const id of [...this.auras.keys()]) this.dropUnit(id);
    for (const s of this.sectors.values()) (s.arc.dispose(), s.thin.dispose(), s.fill.dispose());
    for (const g of [this.sphere, this.box, this.tetra, this.ringGeo, this.thinRingGeo, this.discGeo, this.plane, this.hexTorus, this.hexPrism, this.edgeGeo]) g.dispose();
    this.crossGeo?.dispose();
  }

  private basic(color: string, opacity = 1, doubleSide = false) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, ...(doubleSide ? { side: THREE.DoubleSide } : {}) });
  }

  private groundRing(at: Vec2, radius: number, color: string, dur: number, startK = 0.3, y = 0.07, thin = false) {
    const mat = this.basic(color, 0.9, true);
    const m = new THREE.Mesh(thin ? this.thinRingGeo : this.ringGeo, mat);
    m.position.set(at.x, y, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(Math.max(0.05, radius * (startK + (1 - startK) * easeOut(k))));
      mat.opacity = 0.9 * (1 - k);
    }, () => mat.dispose());
  }

  private puff(x: number, y: number, z: number, size: number, color: string, dur = 0.5, rise = 0.4, opacity = 0.55) {
    const mat = this.basic(color, opacity);
    const m = new THREE.Mesh(this.sphere, mat);
    m.position.set(x, y, z);
    this.add(m, dur, (k) => {
      m.scale.setScalar(size * (0.5 + k * 1.1));
      m.position.y = y + k * rise;
      mat.opacity = opacity * (1 - k) * (1 - k * 0.3);
    }, () => mat.dispose());
  }

  /** 불꽃 조각: 사방으로 튀었다가 떨어지며 작아진다(밝게 빛나는 조각) */
  private sparks(at: Vec2, n: number, opts: { colors: string[]; speed: number; up: number; size: number; y?: number; dur?: number; spread?: [number, number] }) {
    const group = new THREE.Group();
    const mats = opts.colors.map((c) => this.basic(c, 1));
    const parts: { m: THREE.Mesh; vx: number; vy: number; vz: number; s: number }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.tetra, mats[i % mats.length]!);
      const a = opts.spread ? opts.spread[0] + (opts.spread[1] - opts.spread[0]) * ((i + 0.5) / n) : (i / n) * Math.PI * 2 + i * 0.7;
      const sp = opts.speed * (0.55 + 0.45 * (((i * 37) % 10) / 10));
      const s = opts.size * (0.6 + 0.6 * (((i * 53) % 10) / 10));
      m.scale.setScalar(s);
      parts.push({ m, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: opts.up * (0.6 + 0.4 * (((i * 29) % 10) / 10)), s });
      group.add(m);
    }
    const y0 = opts.y ?? 0.4;
    group.position.set(at.x, y0, at.y);
    const dur = opts.dur ?? 0.45;
    this.add(group, dur, (k) => {
      const t = k * dur;
      for (const p of parts) {
        p.m.position.set(p.vx * t, Math.max(-y0 + 0.03, p.vy * t - 8 * t * t), p.vz * t);
        p.m.rotation.set(t * 9, t * 7, 0);
        p.m.scale.setScalar(p.s * (1 - k * 0.8));
      }
    }, () => {
      for (const m of mats) m.dispose();
    });
  }

  /** 부채꼴 지오메트리(호·바닥): 펼친 각도별로 하나씩 공유한다. 로컬 +x가 중심 방향 */
  private sector(spreadDeg: number) {
    const key = Math.round(spreadDeg);
    let s = this.sectors.get(key);
    if (!s) {
      const spread = THREE.MathUtils.degToRad(Math.max(8, Math.min(360, spreadDeg)));
      s = {
        arc: new THREE.RingGeometry(0.9, 1, 40, 1, -spread / 2, spread).rotateX(-Math.PI / 2),
        thin: new THREE.RingGeometry(0.96, 1, 40, 1, -spread / 2, spread).rotateX(-Math.PI / 2),
        fill: new THREE.CircleGeometry(1, 40, -spread / 2, spread).rotateX(-Math.PI / 2),
      };
      this.sectors.set(key, s);
    }
    return s;
  }

  // ───────────── TUNER ─────────────

  /**
   * 기본 공격(Echo Wave): 앞쪽 부채꼴로 동심 호 3겹이 바깥으로 퍼진다. 호는 흰색·청록, 가장 바깥 호(가장자리)만 팀 색.
   * 음파·치유는 탄이 아니라서 청록이 기본이다.
   */
  soundWave(at: Vec2, dir: number, range: number, spreadDeg: number, teamColor: string) {
    const sec = this.sector(spreadDeg);
    const group = new THREE.Group();
    group.position.set(at.x, 0.08, at.y);
    group.rotation.y = -dir;
    const fillMat = this.basic(TEAL, 0.22, true);
    const fill = new THREE.Mesh(sec.fill, fillMat);
    fill.position.y = -0.01;
    group.add(fill);
    const mats: THREE.MeshBasicMaterial[] = [fillMat];
    const arcs: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial; delay: number; r: number }[] = [];
    const cols = ['#ffffff', TEAL, teamColor];
    // 안쪽 호가 먼저 나가고 가장자리 호(팀 색)가 가장 멀리 간다
    for (let i = 0; i < 3; i++) {
      const mat = this.basic(cols[i]!, 0.95, true);
      mats.push(mat);
      const m = new THREE.Mesh(sec.arc, mat);
      m.position.y = i * 0.004;
      group.add(m);
      arcs.push({ m, mat, delay: i * 0.07, r: range * (0.55 + i * 0.225) });
    }
    this.add(group, 0.5, (k) => {
      const t = k * 0.5;
      for (const a of arcs) {
        const kk = clamp01((t - a.delay) / 0.3);
        a.m.visible = t >= a.delay;
        a.m.scale.setScalar(Math.max(0.05, a.r * (0.25 + 0.75 * easeOut(kk))));
        a.mat.opacity = 0.95 * (1 - Math.pow(kk, 1.5));
      }
      fill.scale.setScalar(Math.max(0.05, range * (0.3 + 0.7 * easeOut(clamp01(t / 0.3)))));
      fillMat.opacity = 0.22 * (1 - k);
    }, () => {
      for (const m of mats) m.dispose();
    });
    // 금빛 음표 알갱이가 부채꼴 안으로 흩어진다
    const spread = THREE.MathUtils.degToRad(spreadDeg);
    this.sparks({ x: at.x + Math.cos(dir) * 0.5, y: at.y + Math.sin(dir) * 0.5 }, 7, {
      colors: [GOLD, '#ffffff', TEAL], speed: range * 1.6, up: 1.2, size: 0.07, y: 0.55, dur: 0.35, spread: [dir - spread / 2, dir + spread / 2],
    });
  }

  /** 궁극기(Grand Resonance) 시전 순간: 몸 주변에 짧은 초록 공명 파동만(파동 본체는 fan 투사체 `buildFan`) */
  resonance(at: Vec2, radius: number, teamColor: string) {
    const fillMat = this.basic(HEAL, 0.3, true);
    const fill = new THREE.Mesh(this.discGeo, fillMat);
    fill.position.set(at.x, 0.05, at.y);
    this.add(fill, 0.4, (k) => {
      fill.scale.setScalar(Math.max(0.05, radius * easeOut(clamp01(k / 0.6))));
      fillMat.opacity = 0.3 * (1 - Math.pow(k, 1.4));
    }, () => fillMat.dispose());
    const cols = [HEAL, '#ffffff', teamColor];
    for (let i = 0; i < 2; i++) this.later(i * 0.06, () => this.groundRing(at, radius * (0.7 + i * 0.3), cols[i * 2]!, 0.4, 0.2, 0.07 + i * 0.005, i === 1));
    this.sparks(at, 10, { colors: [GOLD, '#ffffff', HEAL], speed: radius * 1.6, up: 0.8, size: 0.08, y: 0.3, dur: 0.4 });
  }

  /**
   * 치유파 본체(Grand Resonance의 fan 투사체). 로컬 +x가 부채꼴 중심 방향이고 원점이 시전 위치다.
   * 항상 초록(탄환 색 규칙 예외, 가장자리 팀 구분은 발밑 팀 링). 깊이를 무시해 벽·몸 너머까지 보인다.
   * 구성: 옅게 채운 바닥 + 파면 호(밝고 굵게) + 안쪽 동심 호 3겹. `fanUpdate`가 매 프레임 반지름을 맞춘다.
   */
  buildFan(spreadDeg: number): THREE.Group {
    const sec = this.sector(spreadDeg);
    const g = new THREE.Group();
    g.name = 'heal-fan';
    const mats: THREE.MeshBasicMaterial[] = [];
    const mk = (c: string, base: number) => {
      const m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: base, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
      m.userData.base = base;
      mats.push(m);
      return m;
    };
    const part = (geo: THREE.BufferGeometry, m: THREE.MeshBasicMaterial, y: number, order: number) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.y = y;
      mesh.renderOrder = order;
      g.add(mesh);
      return mesh;
    };
    const fill = part(sec.fill, mk('#3fe27a', 0.2), 0.04, 20);
    const front = part(sec.arc, mk(HEAL, 0.95), 0.07, 22);
    const core = part(sec.thin, mk('#eafff0', 1), 0.075, 23);
    const inner = [0.8, 0.6, 0.4].map((r, i) => ({ r, m: part(sec.thin, mk(i === 0 ? '#9bffb8' : HEAL, 0.55 - i * 0.12), 0.05 + i * 0.002, 21) }));
    g.userData.fan = { fill, front, core, inner, mats };
    g.userData.dispose = () => {
      for (const m of mats) m.dispose();
    };
    return g;
  }

  /** 치유파 매 프레임: 반지름(진행 거리)과 사거리 비율로 크기·투명도를 맞춘다(갈수록 옅어진다) */
  fanUpdate(g: THREE.Group, radius: number, range: number) {
    const f = g.userData.fan as { fill: THREE.Mesh; front: THREE.Mesh; core: THREE.Mesh; inner: { r: number; m: THREE.Mesh }[]; mats: THREE.MeshBasicMaterial[] };
    const r = Math.max(0.05, radius);
    const k = clamp01(radius / Math.max(0.1, range));
    const fade = 1 - 0.65 * k * k;
    f.fill.scale.setScalar(r);
    f.front.scale.setScalar(r);
    f.core.scale.setScalar(r * 0.985);
    for (const i of f.inner) i.m.scale.setScalar(r * i.r);
    // 처음 0.5타일은 빠르게 나타난다
    const appear = clamp01(radius / 0.5);
    for (const m of f.mats) m.opacity = (m.userData.base as number) * fade * appear;
  }

  /** 공명파가 치유한 아군 위: 초록 링 + 십자 반짝임이 떠오른다 */
  healSparkle(at: Vec2) {
    this.groundRing(at, 0.95, HEAL, 0.6, 0.3, 0.09);
    if (!this.crossGeo) {
      const s = new THREE.Shape();
      const a = 0.09;
      const b = 0.3;
      s.moveTo(-a, b);
      s.lineTo(a, b);
      s.lineTo(a, a);
      s.lineTo(b, a);
      s.lineTo(b, -a);
      s.lineTo(a, -a);
      s.lineTo(a, -b);
      s.lineTo(-a, -b);
      s.lineTo(-a, -a);
      s.lineTo(-b, -a);
      s.lineTo(-b, a);
      s.lineTo(-a, a);
      s.closePath();
      this.crossGeo = new THREE.ShapeGeometry(s);
    }
    const group = new THREE.Group();
    group.position.set(at.x, 0.2, at.y);
    const mat = this.basic(HEAL, 1, true);
    const coreMat = this.basic('#ffffff', 0.9, true);
    const crosses: { c: THREE.Group; ox: number; oz: number; delay: number; s: number }[] = [];
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Group();
      const m = new THREE.Mesh(this.crossGeo, mat);
      const core = new THREE.Mesh(this.crossGeo, coreMat);
      core.scale.setScalar(0.45);
      core.position.z = 0.002;
      c.add(m, core);
      c.rotation.x = FACE_PITCH;
      group.add(c);
      const a = (i / 4) * Math.PI * 2 + 0.6;
      crosses.push({ c, ox: Math.cos(a) * 0.38, oz: Math.sin(a) * 0.38, delay: i * 0.07, s: 0.7 + (i % 2) * 0.35 });
    }
    this.add(group, 0.9, (k) => {
      for (const q of crosses) {
        const kk = clamp01((k * 0.9 - q.delay) / 0.75);
        q.c.visible = kk > 0 && kk < 1;
        q.c.position.set(q.ox, 0.3 + kk * 1.1, q.oz);
        q.c.scale.setScalar(q.s * (kk < 0.3 ? kk / 0.3 : 1 - ((kk - 0.3) / 0.7) * 0.6));
      }
      mat.opacity = 1 - clamp01((k - 0.65) / 0.35);
      coreMat.opacity = mat.opacity * 0.9;
    }, () => (mat.dispose(), coreMat.dispose()));
  }

  /** 공명파에 밀려나는 적: 바깥으로 쓸리는 줄 세 개와 먼지 */
  pushMark(at: Vec2, outDir: number) {
    const mat = this.basic('#ffffff', 0.8);
    const group = new THREE.Group();
    group.position.set(at.x, 0.2, at.y);
    group.rotation.y = -outDir;
    const lines: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(this.box, mat);
      m.scale.set(0.7 - i * 0.12, 0.025, 0.04);
      m.position.set(-0.1, 0.15 * (i - 1), (i - 1) * 0.22);
      lines.push(m);
      group.add(m);
    }
    this.add(group, 0.4, (k) => {
      for (let i = 0; i < lines.length; i++) lines[i]!.position.x = -0.1 + k * (0.9 + i * 0.15);
      mat.opacity = 0.8 * (1 - k);
    }, () => mat.dispose());
    this.puff(at.x, 0.15, at.y, 0.2, DUST, 0.45, 0.3, 0.5);
  }

  // ───────────── BASTION ─────────────

  /**
   * 방패 3연타(Plate Jabs) 한 타: 앞쪽 110° 부채꼴 가장자리에 짧은 충격 호가 번쩍인다(0.22초).
   * idx(0~2)마다 커지고 마지막 타는 불꽃·링이 더 크다. 호 가장자리 팀 색, 안쪽 흰색·강철색.
   */
  shieldJab(at: Vec2, dir: number, range: number, spreadDeg: number, teamColor: string, idx: number) {
    const sec = this.sector(spreadDeg);
    const group = new THREE.Group();
    group.position.set(at.x, 0.1 + idx * 0.01, at.y);
    group.rotation.y = -dir + (idx % 2 ? -0.06 : 0.06);
    const big = 1 + idx * 0.06;
    const fillMat = this.basic(STEEL, 0.38, true);
    const fill = new THREE.Mesh(sec.fill, fillMat);
    const edgeMat = this.basic(teamColor, 0.95, true);
    const edge = new THREE.Mesh(sec.arc, edgeMat);
    const coreMat = this.basic('#ffffff', 1, true);
    const core = new THREE.Mesh(sec.arc, coreMat);
    core.position.y = 0.004;
    group.add(fill, edge, core);
    this.add(group, 0.22, (k) => {
      const s = range * big * (0.55 + 0.45 * easeOut(Math.min(1, k * 1.4)));
      fill.scale.setScalar(s * 0.9);
      edge.scale.setScalar(s);
      core.scale.setScalar(s * 0.96);
      fillMat.opacity = 0.38 * (1 - k);
      edgeMat.opacity = 0.95 * (1 - k * k);
      coreMat.opacity = 1 - clamp01(k * 1.8);
    }, () => (fillMat.dispose(), edgeMat.dispose(), coreMat.dispose()));
    const front = { x: at.x + Math.cos(dir) * range * 0.75, y: at.y + Math.sin(dir) * range * 0.75 };
    this.sparks(front, 4 + idx * 2, { colors: ['#ffffff', STEEL, '#ffb35a'], speed: 2.6, up: 1.6, size: 0.07, y: 0.5, dur: 0.3, spread: [dir - 0.9, dir + 0.9] });
    if (idx === 2) this.groundRing(front, 0.9, teamColor, 0.3, 0.3, 0.1);
  }

  // ───────────── BASTION 방패 오라 ─────────────

  /**
   * 방패 상태 동기화(매 틱 호출): active면 몸(root) 주위에 육각 방패 오라가 켜지고, 아니면 꺼진다.
   * secLeft는 남은 시간(끝나기 0.6초 전부터 깜빡인다).
   * 오라는 유닛당 하나를 만들어 재사용한다(꺼진 동안은 숨김).
   */
  syncGuard(id: number, root: THREE.Object3D, active: boolean, secLeft: number, teamColor: string) {
    let a = this.auras.get(id);
    if (!a) {
      if (!active) return;
      a = this.buildAura(teamColor);
      root.add(a.group);
      this.auras.set(id, a);
    }
    if (a.group.parent !== root) root.add(a.group);
    a.color = teamColor;
    if (active && a.want === 0) {
      a.broke = false;
      this.guardPop(root, teamColor, true);
    } else if (!active && a.want === 1 && !a.broke) {
      a.broke = true;
      this.guardPop(root, teamColor, false);
    }
    a.want = active ? 1 : 0;
    a.left = secLeft;
  }

  hasAura(id: number) {
    return this.auras.has(id);
  }

  /** 방패에 맞았을 때: 오라가 번쩍인다 */
  guardFlash(id: number) {
    const a = this.auras.get(id);
    if (a) a.flash = 1;
  }

  /** 사라진 유닛의 오라 정리 */
  dropUnit(id: number) {
    const a = this.auras.get(id);
    if (!a) return;
    a.group.removeFromParent();
    for (const m of a.mats) m.dispose();
    this.auras.delete(id);
  }

  private buildAura(color: string): Aura {
    const group = new THREE.Group();
    group.name = 'guard-aura';
    group.visible = false;
    const mats: THREE.MeshBasicMaterial[] = [];
    const mk = (c: string, opacity: number, doubleSide: boolean) => {
      const m = this.basic(c, opacity, doubleSide);
      m.userData.base = opacity;
      mats.push(m);
      return m;
    };
    const prism = new THREE.Mesh(this.hexPrism, mk(color, 0.16, true));
    prism.scale.set(1.15, 1.5, 1.15);
    prism.position.y = 0.8;
    prism.renderOrder = 4;
    group.add(prism);
    const rings: THREE.Mesh[] = [];
    for (const y of [0.06, 0.8, 1.5]) {
      const r = new THREE.Mesh(this.hexTorus, mk(color, 0.9, false));
      r.scale.setScalar(1.15);
      r.position.y = y;
      r.renderOrder = 5;
      rings.push(r);
      group.add(r);
    }
    const edgeMat = mk(color, 0.8, false);
    const edges: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const e = new THREE.Mesh(this.edgeGeo, edgeMat);
      const a = (i / 6) * Math.PI * 2;
      e.position.set(Math.cos(a) * 1.15, 0.78, Math.sin(a) * 1.15);
      e.scale.y = 1.46;
      e.renderOrder = 5;
      edges.push(e);
      group.add(e);
    }
    return { group, prism, rings, edges, mats, k: 0, flash: 0, color, spin: 0, want: 0, left: 99, broke: false };
  }

  private auraFrame(a: Aura, dt: number, t: number) {
    a.k += (a.want - a.k) * Math.min(1, dt * 9);
    if (Math.abs(a.want - a.k) < 0.01) a.k = a.want;
    a.flash = Math.max(0, a.flash - dt * 4);
    a.group.visible = a.k > 0.02;
    if (!a.group.visible) return;
    a.spin += dt * 0.9;
    // 끝나기 0.6초 전부터 깜빡
    const blink = a.want && a.left < 0.6 ? (Math.sin(t * 28) > 0 ? 1 : 0.35) : 1;
    a.group.scale.setScalar(0.7 + 0.3 * easeOutBack(a.k));
    a.group.rotation.y = a.spin;
    const mult = a.k * blink * (1 + a.flash * 1.6);
    for (const m of a.mats) m.opacity = Math.min(1, (m.userData.base as number) * mult);
    a.rings[0]!.rotation.y = -a.spin * 0.6;
    a.rings[2]!.rotation.y = a.spin * 0.8;
    // 피격 번쩍임: 흰빛이 섞인다
    const tint = a.flash > 0 ? '#ffffff' : a.color;
    (a.prism.material as THREE.MeshBasicMaterial).color.set(tint);
    (a.rings[1]!.material as THREE.MeshBasicMaterial).color.set(tint);
  }

  /** 방패 시전 순간: 몸에서 육각 방패 막(링 3겹)이 위아래로 펼쳐지며 퍼지고 푸른 번쩍임이 인다 */
  private shieldCast(at: Vec2, color: string) {
    const group = new THREE.Group();
    group.position.set(at.x, 0, at.y);
    const mats: THREE.MeshBasicMaterial[] = [];
    const rings: { m: THREE.Mesh; y: number; delay: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const mat = this.basic(i === 1 ? '#ffffff' : color, 0.95);
      mats.push(mat);
      const m = new THREE.Mesh(this.hexTorus, mat);
      m.renderOrder = 6;
      rings.push({ m, y: 0.2 + i * 0.6, delay: i * 0.06 });
      group.add(m);
    }
    const flashMat = this.basic(STEEL, 0.55);
    const flash = new THREE.Mesh(this.sphere, flashMat);
    flash.position.y = 0.8;
    flash.renderOrder = 6;
    group.add(flash);
    this.add(group, 0.5, (k) => {
      for (const r of rings) {
        const kk = clamp01((k - r.delay) / 0.7);
        r.m.scale.setScalar(Math.max(0.05, 0.5 + 0.9 * easeOut(kk)));
        r.m.position.y = r.y;
        r.m.rotation.y = kk * 1.2;
      }
      for (const m of mats) m.opacity = 0.95 * (1 - k * k);
      flash.scale.setScalar(0.5 + 1.5 * easeOut(clamp01(k / 0.5)));
      flashMat.opacity = 0.55 * (1 - clamp01(k / 0.5));
    }, () => (mats.forEach((m) => m.dispose()), flashMat.dispose()));
    this.sparks(at, 8, { colors: ['#ffffff', STEEL, color], speed: 2.4, up: 1.6, size: 0.07, y: 0.8, dur: 0.4 });
  }

  /** 오라 켜짐(on): 발밑에서 육각 링이 번진다 / 꺼짐(off): 육각 조각이 흩어진다 */
  private guardPop(root: THREE.Object3D, color: string, on: boolean) {
    const at = { x: root.position.x, y: root.position.z };
    if (on) {
      this.groundRing(at, 1.5, color, 0.35, 0.4, 0.1);
      this.groundRing(at, 1.1, '#ffffff', 0.25, 0.3, 0.11, true);
      this.shieldCast(at, color);
      return;
    }
    const mat = this.basic(STEEL, 0.9, true);
    const group = new THREE.Group();
    group.position.set(at.x, 0.8, at.y);
    const shards: { m: THREE.Mesh; vx: number; vy: number; vz: number }[] = [];
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(this.hexTorus, mat);
      m.scale.setScalar(0.18);
      const a = (i / 8) * Math.PI * 2;
      shards.push({ m, vx: Math.cos(a) * 1.6, vy: 0.6 + (i % 3) * 0.5, vz: Math.sin(a) * 1.6 });
      group.add(m);
    }
    this.add(group, 0.45, (k) => {
      for (const s of shards) {
        s.m.position.set(s.vx * k, s.vy * k - 1.4 * k * k, s.vz * k);
        s.m.rotation.set(k * 6, k * 4, 0);
        s.m.scale.setScalar(0.18 * (1 - k * 0.6));
      }
      mat.opacity = 0.9 * (1 - k);
    }, () => mat.dispose());
    this.groundRing(at, 1.4, color, 0.3, 0.7, 0.1);
  }

  // ───────────── SPARK ─────────────

  /** 전기 구슬 탄: 흰 코어 + 팀 색 껍데기 + 사방으로 튀는 흰 가시. small이면 포탑 탄 */
  buildOrb(teamColor: string, small: boolean): THREE.Group {
    const s = small ? 0.62 : 1;
    const g = new THREE.Group();
    const mats: THREE.Material[] = [];
    const M = (m: THREE.MeshBasicMaterial) => (mats.push(m), m);
    const core = new THREE.Mesh(this.sphere, M(this.basic('#ffffff', 1)));
    core.scale.setScalar(0.12 * s);
    const halo = new THREE.Mesh(this.sphere, M(this.basic(teamColor, 0.7)));
    halo.scale.setScalar(0.22 * s);
    const glow = new THREE.Mesh(this.sphere, M(this.basic(teamColor, 0.25)));
    glow.scale.setScalar(0.38 * s);
    g.add(glow, halo, core);
    const rods: THREE.Mesh[] = [];
    const rodMat = M(this.basic('#ffffff', 0.95));
    for (let i = 0; i < 4; i++) {
      const r = new THREE.Mesh(this.box, rodMat);
      r.scale.set(0.5 * s, 0.025 * s, 0.025 * s);
      rods.push(r);
      g.add(r);
    }
    g.userData.orb = { halo, rods, base: 0.22 * s };
    g.userData.dispose = () => {
      for (const m of mats) m.dispose();
    };
    return g;
  }

  orbAnim(orb: THREE.Object3D, t: number) {
    const o = orb.userData.orb as { halo: THREE.Mesh; rods: THREE.Mesh[]; base: number } | undefined;
    if (!o) return;
    o.halo.scale.setScalar(o.base * (1 + 0.18 * Math.sin(t * 40)));
    o.rods.forEach((r, i) => r.rotation.set(t * (14 + i * 3) + i, t * (11 - i * 2), i * 0.7 + t * 9));
  }

  /** 지나온 길에 남는 작은 전기 불꽃 */
  orbTrail(x: number, z: number, color: string, y = 0.6) {
    const mat = this.basic(color, 0.75);
    const m = new THREE.Mesh(this.sphere, mat);
    m.position.set(x + (Math.random() - 0.5) * 0.12, y + (Math.random() - 0.5) * 0.12, z + (Math.random() - 0.5) * 0.12);
    this.add(m, 0.22, (k) => {
      m.scale.setScalar(0.07 * (1 - k * 0.7));
      mat.opacity = 0.75 * (1 - k);
    }, () => mat.dispose());
  }

  /** 발사 순간 총구(또는 전극봉 끝) 번쩍임 */
  muzzle(at: Vec2, dir: number, color: string, small = false) {
    const s = small ? 0.6 : 1;
    const mat = this.basic('#ffffff', 1);
    const halo = this.basic(color, 0.7);
    const g = new THREE.Group();
    const core = new THREE.Mesh(this.sphere, mat);
    const hl = new THREE.Mesh(this.sphere, halo);
    g.add(hl, core);
    g.position.set(at.x + Math.cos(dir) * 0.55 * s, 0.7, at.y + Math.sin(dir) * 0.55 * s);
    this.add(g, 0.16, (k) => {
      core.scale.setScalar(0.18 * s * (1 - k * 0.5));
      hl.scale.setScalar(0.34 * s * (1 + k * 0.6));
      mat.opacity = 1 - k;
      halo.opacity = 0.7 * (1 - k);
    }, () => (mat.dispose(), halo.dispose()));
    this.sparks({ x: at.x + Math.cos(dir) * 0.6, y: at.y + Math.sin(dir) * 0.6 }, small ? 3 : 5, { colors: ['#ffffff', color, CYAN], speed: 2.4, up: 0.8, size: 0.05, y: 0.7, dur: 0.22, spread: [dir - 0.7, dir + 0.7] });
  }

  /** 탄이 터진 자리(적중·벽): 작은 전기 폭죽 */
  orbBurst(at: Vec2, color: string, small: boolean) {
    this.groundRing(at, small ? 0.5 : 0.75, color, 0.25, 0.3, 0.1);
    this.sparks(at, small ? 5 : 8, { colors: ['#ffffff', color, CYAN], speed: 3, up: 1.4, size: small ? 0.05 : 0.07, y: 0.55, dur: 0.3 });
  }

  /** 연쇄 번개(arc 사건): 두 점 사이를 지그재그로 잇는 줄기. 0.2초 동안 0.05초마다 모양이 다시 굴러간다 */
  lightning(from: Vec2, to: Vec2, teamColor: string, h = 0.7) {
    const N = 9;
    const group = new THREE.Group();
    const coreMat = this.basic('#ffffff', 1);
    const glowMat = this.basic(teamColor, 0.8);
    const midMat = this.basic(CYAN, 0.55);
    const segs: { core: THREE.Mesh; glow: THREE.Mesh; mid: THREE.Mesh }[] = [];
    for (let i = 0; i < N; i++) {
      const core = new THREE.Mesh(this.box, coreMat);
      const glow = new THREE.Mesh(this.box, glowMat);
      const mid = new THREE.Mesh(this.box, midMat);
      segs.push({ core, glow, mid });
      group.add(glow, mid, core);
    }
    const a = new THREE.Vector3(from.x, h, from.y);
    const b = new THREE.Vector3(to.x, h, to.y);
    const dir = b.clone().sub(a);
    const nrm = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const len = dir.length();
    const pts: THREE.Vector3[] = Array.from({ length: N + 1 }, () => new THREE.Vector3());
    let lastRoll = -1;
    const roll = () => {
      for (let i = 0; i <= N; i++) {
        const edge = i === 0 || i === N;
        const amp = edge ? 0 : Math.min(0.5, 0.18 + len * 0.07);
        pts[i]!.copy(a).addScaledVector(dir, i / N).addScaledVector(nrm, (Math.random() - 0.5) * 2 * amp);
        pts[i]!.y += edge ? 0 : (Math.random() - 0.5) * 0.35;
      }
      for (let i = 0; i < N; i++) {
        const p = pts[i]!;
        const q = pts[i + 1]!;
        const l = Math.max(0.01, p.distanceTo(q));
        for (const [m, w] of [[segs[i]!.core, 0.045], [segs[i]!.mid, 0.1], [segs[i]!.glow, 0.2]] as const) {
          m.position.copy(p).add(q).multiplyScalar(0.5);
          m.updateWorldMatrix(true, false); // lookAt이 월드 위치를 쓴다(아직 장면에 안 붙은 첫 굴림에서도 맞게)
          m.lookAt(q);
          m.scale.set(w, w, l + w * 0.5);
        }
      }
    };
    roll();
    this.add(group, 0.2, (k) => {
      const slot = Math.floor(k * 4);
      if (slot !== lastRoll) {
        lastRoll = slot;
        roll();
      }
      const f = 1 - Math.pow(k, 2);
      coreMat.opacity = f;
      midMat.opacity = 0.55 * f;
      glowMat.opacity = 0.8 * f;
    }, () => (coreMat.dispose(), glowMat.dispose(), midMat.dispose()));
    for (const p of [from, to]) this.sparks(p, 4, { colors: ['#ffffff', teamColor, CYAN], speed: 2.2, up: 1.2, size: 0.05, y: h, dur: 0.25 });
  }

  /** 포탑 설치 표식: 설치 위치에 팀 색 링이 조여들며 모서리 표식이 번쩍인다(0.85초) */
  deployMark(at: Vec2, teamColor: string) {
    const g = new THREE.Group();
    g.position.set(at.x, 0.06, at.y);
    const ringMat = this.basic(teamColor, 0.95, true);
    const ring = new THREE.Mesh(this.thinRingGeo, ringMat);
    const fillMat = this.basic(CYAN, 0.25, true);
    const fill = new THREE.Mesh(this.discGeo, fillMat);
    fill.scale.setScalar(0.75);
    const barMat = this.basic('#ffffff', 0.9);
    const bars: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(this.box, barMat);
      b.scale.set(0.3, 0.02, 0.06);
      b.rotation.y = -((i / 4) * Math.PI * 2 + Math.PI / 4) + Math.PI / 2;
      bars.push(b);
      g.add(b);
    }
    g.add(fill, ring);
    this.add(g, 0.85, (k) => {
      const s = 1.6 - 0.9 * easeOut(clamp01(k / 0.6));
      ring.scale.setScalar(s);
      bars.forEach((b, i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        b.position.set(Math.cos(a) * s * 0.95, 0.01, Math.sin(a) * s * 0.95);
      });
      const fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      ringMat.opacity = 0.95 * fade;
      fillMat.opacity = 0.25 * fade * (0.6 + 0.4 * Math.sin(k * 30));
      barMat.opacity = 0.9 * fade;
    }, () => (ringMat.dispose(), fillMat.dispose(), barMat.dispose()));
  }

  /** 조립 순간(포탑 모델이 땅에서 올라올 때): 설치 표식 + 하늘색 전기 불꽃과 먼지, 바닥 링 */
  sentryAssemble(at: Vec2, teamColor: string) {
    this.deployMark(at, teamColor);
    this.later(0.15, () => {
      this.groundRing(at, 1.2, CYAN, 0.45, 0.2, 0.1);
      this.sparks(at, 12, { colors: ['#ffffff', CYAN, '#f2c62e'], speed: 2.2, up: 4, size: 0.07, y: 0.15, dur: 0.6 });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.5;
        this.puff(at.x + Math.cos(a) * 0.4, 0.15, at.y + Math.sin(a) * 0.4, 0.22, DUST, 0.55, 0.4, 0.5);
      }
    });
  }

  /** 포탑이 부서졌을 때: 금속 조각과 전기 불꽃, 연기 */
  sentryBreak(at: Vec2, teamColor: string) {
    this.groundRing(at, 1.1, teamColor, 0.35, 0.3, 0.1);
    this.sparks(at, 14, { colors: ['#ffffff', CYAN, '#f2c62e', teamColor], speed: 3.2, up: 4.4, size: 0.09, y: 0.7, dur: 0.6 });
    const mat = this.basic('#4b516b', 1);
    const group = new THREE.Group();
    group.position.set(at.x, 0.6, at.y);
    const bits: { m: THREE.Mesh; vx: number; vy: number; vz: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(this.box, mat);
      m.scale.set(0.12, 0.1, 0.16);
      const a = (i / 6) * Math.PI * 2 + 0.4;
      bits.push({ m, vx: Math.cos(a) * 1.7, vy: 2 + (i % 3) * 0.8, vz: Math.sin(a) * 1.7 });
      group.add(m);
    }
    this.add(group, 0.7, (k) => {
      const t = k * 0.7;
      for (const b of bits) {
        b.m.position.set(b.vx * t, Math.max(-0.5, b.vy * t - 8 * t * t), b.vz * t);
        b.m.rotation.set(t * 8, t * 6, 0);
      }
      mat.opacity = 1 - clamp01((k - 0.7) / 0.3);
    }, () => mat.dispose());
    for (let i = 0; i < 3; i++) this.puff(at.x + (i - 1) * 0.25, 0.5, at.y + (i % 2) * 0.2, 0.3, '#6a6f7e', 0.8, 0.8, 0.5);
  }
}
