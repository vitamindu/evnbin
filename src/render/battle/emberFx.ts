import * as THREE from 'three';
import type { Vec2 } from '../../game/types';

/**
 * 불꽃(엠버) 테마 코드 이펙트(VOLLEY HIGH NOON 스킨 전용, `SkinEffects.theme === 'ember'`). 이미지 파일 없이 도형·재질만 쓴다(모두 오리지널).
 * - 불꽃탄(기본 공격 Pulse Burst · 궁극기 Overdrive): 밝은 흰 코어 + 팀 색 발광 껍질 + 뒤로 길게 끌리는 팀 색 불꽃 꼬리 + 날아가며 흩날리는 불티.
 *   궁극기는 더 굵고 길며, 팀 색의 넓은 열기 잔상(반투명 꼬리 한 겹 더)을 끈다.
 * - 총구 불꽃(발사 순간 별 모양 섬광) + 짧은 화약 연기(몸 옆에서 피어올라 흩어짐)
 * - 피격 불꽃(맞은 자리에서 불티가 튄다) / 벽에 맞으면 불씨
 * 탄환·폭탄 색 규칙: 발광·테두리·꼬리의 주색은 호출하는 쪽이 넘기는 팀 색(우리 파랑 / 상대 빨강)이다. 코어의 흰색과 아주 작은 불티·연기만 장식색이다.
 * 성능: 지오메트리(구·원뿔·사면체·링)는 모두 하나씩 공유하고 재질은 (색, 불투명도)별로 캐시한다. 불티는 고정 크기 풀(SPARKS)을 돌려 쓰고,
 * 연기 조각도 풀(PUFFS)이라 발사체·피격마다 새 지오메트리·재질을 만들지 않는다. 발사체 하나는 메쉬 8개 안팎(껍질 3 + 꼬리 2~3 + 코어)다.
 */

const WHITE = new THREE.Color('#ffffff');
const SPARKS = 200;
const PUFFS = 20;

/** 팀 색을 흰색 쪽으로 섞은 밝은 색 */
function lighten(teamColor: string, k: number): string {
  return `#${new THREE.Color(teamColor).lerp(WHITE, k).getHexString()}`;
}

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
}

interface Spark {
  m: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  size: number;
  grav: number;
}

interface Puff {
  m: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vz: number;
  life: number;
  max: number;
  size: number;
}

export class EmberFx {
  private effects: Fx[] = [];
  private readonly sphere = new THREE.SphereGeometry(1, 12, 8);
  /** 뾰족한 끝이 +x인 원뿔(길이 1, 밑 반지름 1) */
  private readonly cone = new THREE.ConeGeometry(1, 1, 8).rotateZ(-Math.PI / 2);
  private readonly tetra = new THREE.TetrahedronGeometry(1, 0);
  private readonly ringGeo = new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2);
  private readonly mats = new Map<string, THREE.MeshBasicMaterial>();
  private readonly sparks: Spark[] = [];
  private readonly puffs: Puff[] = [];
  private sparkCursor = 0;
  private puffCursor = 0;
  private readonly group = new THREE.Group();

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'emberFx';
    scene.add(this.group);
    for (let i = 0; i < SPARKS; i++) {
      const m = new THREE.Mesh(this.tetra, this.mat('#ffffff', 1));
      m.visible = false;
      m.renderOrder = 4;
      m.raycast = () => {};
      this.group.add(m);
      this.sparks.push({ m, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.05, grav: 0 });
    }
    for (let i = 0; i < PUFFS; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#e6e0d6', transparent: true, opacity: 0, depthWrite: false });
      const m = new THREE.Mesh(this.sphere, mat);
      m.visible = false;
      m.renderOrder = 3;
      m.raycast = () => {};
      this.group.add(m);
      this.puffs.push({ m, mat, vx: 0, vz: 0, life: 0, max: 1, size: 0.2 });
    }
  }

  // ───────────── 공통 ─────────────

  private mat(color: string, opacity = 1, onTop = false): THREE.MeshBasicMaterial {
    const key = `${color}|${opacity}|${onTop ? 1 : 0}`;
    let m = this.mats.get(key);
    if (!m) {
      // onTop: 몸에 가려지지 않고 항상 위에 그린다(총구 섬광: 총잡이 뒤쪽으로 쏠 때도 보이게)
      m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: !onTop, side: THREE.DoubleSide });
      this.mats.set(key, m);
    }
    return m;
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step });
  }

  frame(dt: number) {
    this.effects = this.effects.filter((e) => {
      e.age += dt;
      const k = Math.min(1, e.age / e.dur);
      e.step(k);
      if (k >= 1) {
        e.obj.removeFromParent();
        return false;
      }
      return true;
    });
    for (const s of this.sparks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.m.visible = false;
        continue;
      }
      const k = 1 - s.life / s.max;
      s.vy -= s.grav * dt;
      const p = s.m.position;
      p.x += s.vx * dt;
      p.y = Math.max(0.04, p.y + s.vy * dt);
      p.z += s.vz * dt;
      s.m.rotation.x += dt * 9;
      s.m.rotation.y += dt * 7;
      s.m.scale.setScalar(s.size * (1 - k * k));
    }
    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.m.visible = false;
        continue;
      }
      const k = 1 - p.life / p.max;
      p.m.position.x += p.vx * dt;
      p.m.position.z += p.vz * dt;
      p.m.position.y += dt * (0.5 - k * 0.3);
      p.m.scale.setScalar(p.size * (0.5 + 0.9 * (1 - (1 - k) * (1 - k))));
      p.mat.opacity = 0.6 * (1 - k) * Math.min(1, k * 8);
    }
  }

  dispose() {
    for (const e of this.effects) e.obj.removeFromParent();
    this.effects = [];
    this.group.removeFromParent();
    for (const g of [this.sphere, this.cone, this.tetra, this.ringGeo]) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    for (const p of this.puffs) p.mat.dispose();
    this.mats.clear();
  }

  /** 불티 한 알을 풀에서 꺼내 쓴다(다 쓰고 있으면 가장 오래된 것을 다시 쓴다) */
  private spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, color: string, grav = 6) {
    const s = this.sparks[this.sparkCursor]!;
    this.sparkCursor = (this.sparkCursor + 1) % SPARKS;
    s.m.material = this.mat(color, 1);
    s.m.position.set(x, y, z);
    s.m.scale.setScalar(size);
    s.m.visible = true;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.life = s.max = life;
    s.size = size;
    s.grav = grav;
  }

  /** 불티 여러 알을 사방으로(조각마다 흰색·팀 색 밝은색, 가끔 옅은 주황 불씨) */
  private scatter(at: Vec2, y: number, n: number, speed: number, up: number, size: number, life: number, color: string, dirAngle?: number, cone = Math.PI) {
    const light = lighten(color, 0.4);
    for (let i = 0; i < n; i++) {
      const a = (dirAngle ?? 0) + (dirAngle === undefined ? Math.random() * Math.PI * 2 : (Math.random() - 0.5) * cone);
      const sp = speed * (0.45 + 0.55 * Math.random());
      const c = i % 4 === 0 ? '#ffc27a' : i % 2 ? '#ffffff' : light;
      this.spark(at.x, y, at.y, Math.cos(a) * sp, up * (0.4 + 0.6 * Math.random()), Math.sin(a) * sp, size * (0.6 + 0.7 * Math.random()), life * (0.6 + 0.4 * Math.random()), c);
    }
  }

  /** 팀 색 발광 구가 부풀었다 사라지는 번쩍임(흰 코어 포함) */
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

  /** 바닥에 깔리며 커지는 링 */
  private ring(at: Vec2, radius: number, color: string, dur: number, y = 0.09) {
    const m = new THREE.Mesh(this.ringGeo, this.mat(color, 0.85));
    m.position.set(at.x, y, at.y);
    m.renderOrder = 3;
    this.add(m, dur, (k) => m.scale.setScalar(Math.max(0.05, radius * (0.25 + 0.75 * (1 - Math.pow(1 - k, 2)))) * (1 - k * 0.2)));
  }

  /** 연기 조각 하나 */
  private puff(x: number, y: number, z: number, vx: number, vz: number, size: number, life: number) {
    const p = this.puffs[this.puffCursor]!;
    this.puffCursor = (this.puffCursor + 1) % PUFFS;
    p.m.position.set(x, y, z);
    p.m.scale.setScalar(size * 0.5);
    p.m.visible = true;
    p.vx = vx;
    p.vz = vz;
    p.life = p.max = life;
    p.size = size;
    p.mat.opacity = 0;
  }

  // ───────────── 불꽃탄 ─────────────

  /**
   * 불꽃탄: 로컬 +x가 진행 방향. 흰 코어 + 팀 색 밝은 껍질 + 팀 색 발광 + 뒤로 끌리는 팀 색 불꽃 꼬리(안쪽은 밝게).
   * big(궁극기)이면 더 굵고 꼬리가 길며 넓은 열기 잔상 꼬리가 한 겹 더 붙는다. userData.anim(t)이 꼬리를 일렁이게 한다.
   */
  buildBullet(teamColor: string, big: boolean): THREE.Group {
    const light = lighten(teamColor, 0.5);
    const k = big ? 1.45 : 1;
    const g = new THREE.Group();
    const core = new THREE.Mesh(this.sphere, this.mat('#fff4e2', 1));
    core.scale.set(0.17 * k, 0.11 * k, 0.11 * k);
    const shell = new THREE.Mesh(this.sphere, this.mat(light, 0.95));
    shell.scale.set(0.25 * k, 0.16 * k, 0.16 * k);
    const glow = new THREE.Mesh(this.sphere, this.mat(teamColor, 0.4));
    glow.scale.set(0.38 * k, 0.25 * k, 0.25 * k);
    glow.position.x = -0.03;
    // 꼬리(끝이 뒤 -x): 바깥 팀 색 + 안쪽 밝은 색
    const tailLen = big ? 1.7 : 1.0;
    const tw = 0.12 * k;
    const tail = new THREE.Mesh(this.cone, this.mat(teamColor, 0.5));
    tail.scale.set(-tailLen, tw, tw);
    tail.position.x = -tailLen / 2;
    const tailIn = new THREE.Mesh(this.cone, this.mat(light, 0.75));
    tailIn.scale.set(-tailLen * 0.6, tw * 0.5, tw * 0.5);
    tailIn.position.x = (-tailLen * 0.6) / 2;
    const parts: THREE.Mesh[] = [glow, shell, core, tail, tailIn];
    const order = [5, 6, 7, 3, 4];
    let heat: THREE.Mesh | null = null;
    if (big) {
      // 열기 잔상: 더 넓고 더 길게 번지는 반투명 꼬리(주색은 팀 색)
      heat = new THREE.Mesh(this.cone, this.mat(teamColor, 0.16));
      heat.scale.set(-2.6, 0.3, 0.3);
      heat.position.x = -1.3;
      parts.push(heat);
      order.push(2);
    }
    parts.forEach((m, i) => {
      m.renderOrder = order[i]!;
      m.raycast = () => {};
    });
    g.add(...parts);
    g.userData.anim = (t: number) => {
      const w = Math.sin(t * 46) * 0.5 + Math.sin(t * 29 + 1) * 0.5;
      tail.scale.set(-tailLen * (1 + 0.1 * w), tw * (1 + 0.12 * w), tw * (1 + 0.12 * w));
      tail.position.x = (-tailLen * (1 + 0.1 * w)) / 2;
      glow.scale.set(0.38 * k * (1 + 0.06 * w), 0.25 * k, 0.25 * k);
      if (heat) heat.scale.set(-2.6 * (1 + 0.08 * w), 0.3 * (1 + 0.1 * w), 0.3 * (1 + 0.1 * w));
    };
    return g;
  }

  bulletAnim(bullet: THREE.Object3D, t: number) {
    (bullet.userData.anim as ((t: number) => void) | undefined)?.(t);
  }

  /** 날아가는 불꽃탄에서 흩날리는 불티(진행 방향 반대로 살짝 밀려 나며 위로 뜬다). dir: 진행 각도 */
  trailSpark(x: number, z: number, y: number, dir: number, color: string, big: boolean) {
    const back = dir + Math.PI;
    const n = big ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const a = back + (Math.random() - 0.5) * 1.6;
      const sp = 0.5 + Math.random() * 1.1;
      const c = Math.random() < 0.22 ? '#ffc27a' : Math.random() < 0.5 ? '#ffffff' : lighten(color, 0.4);
      this.spark(x + (Math.random() - 0.5) * 0.12, y + (Math.random() - 0.5) * 0.12, z + (Math.random() - 0.5) * 0.12, Math.cos(a) * sp, 0.5 + Math.random() * 0.9, Math.sin(a) * sp, (big ? 0.075 : 0.055) * (0.6 + 0.8 * Math.random()), 0.32 + Math.random() * 0.2, c, 2.2);
    }
  }

  // ───────────── 총구 불꽃·화약 연기 ─────────────

  /** 발사 순간 총구 섬광: 진행 방향으로 뻗는 별 모양 불꽃(흰 코어 + 팀 색 발광) + 불티. dir: 진행 각도(평면) */
  muzzleFlash(at: Vec2, dir: number, color: string, big: boolean) {
    const light = lighten(color, 0.5);
    const k = big ? 1.35 : 1;
    const g = new THREE.Group();
    g.position.set(at.x + Math.cos(dir) * 0.42, 0.78, at.y + Math.sin(dir) * 0.42);
    g.rotation.y = -dir;
    const mk = (len: number, w: number, c: string, o: number, rot = 0) => {
      const m = new THREE.Mesh(this.cone, this.mat(c, o, true));
      m.scale.set(len * k, w * k, w * k);
      m.position.x = (len * k) / 2;
      m.rotation.x = rot;
      m.renderOrder = 8;
      m.raycast = () => {};
      g.add(m);
      return m;
    };
    const long = mk(0.8, 0.22, light, 0.85);
    const longCore = mk(0.62, 0.11, '#fff6e6', 1);
    const side1 = mk(0.42, 0.12, color, 0.75, Math.PI / 2);
    const side2 = mk(0.42, 0.12, color, 0.75, Math.PI / 4);
    const side3 = mk(0.38, 0.11, color, 0.7, -Math.PI / 4);
    const ball = new THREE.Mesh(this.sphere, this.mat(color, 0.55, true));
    ball.scale.setScalar(0.26 * k);
    ball.renderOrder = 8;
    g.add(ball);
    this.add(g, 0.18, (t) => {
      const s = (0.6 + 0.4 * (1 - Math.pow(1 - Math.min(1, t * 3), 2))) * (1 - t * t);
      g.scale.setScalar(Math.max(0.01, s));
      for (const m of [long, longCore, side1, side2, side3]) m.visible = s > 0.05;
    });
    this.scatter({ x: g.position.x, y: g.position.z }, 0.78, big ? 5 : 3, 2.6, 1.2, 0.045, 0.3, color, dir, 0.9);
  }

  /** 총을 쏜 총잡이 몸 옆에서 피어오르는 짧은 화약 연기(회색 조각 3~5개, 0.7초) */
  gunSmoke(at: Vec2, dir: number, big: boolean) {
    const n = big ? 5 : 3;
    // 총잡이 오른쪽(진행 방향 기준)에서 총구 쪽으로
    const side = dir + Math.PI / 2;
    for (let i = 0; i < n; i++) {
      const f = 0.2 + i * 0.12;
      this.puff(
        at.x + Math.cos(dir) * f + Math.cos(side) * -0.28,
        0.7 + i * 0.05,
        at.y + Math.sin(dir) * f + Math.sin(side) * -0.28,
        Math.cos(dir) * 0.35 + (Math.random() - 0.5) * 0.3,
        Math.sin(dir) * 0.35 + (Math.random() - 0.5) * 0.3,
        (big ? 0.4 : 0.3) * (0.8 + 0.4 * Math.random()),
        0.6 + Math.random() * 0.25,
      );
    }
  }

  /** 궁극기를 쏠 때 총잡이 발밑에서 번지는 열기 링 */
  heatRing(at: Vec2, color: string) {
    this.ring(at, 1.5, color, 0.45);
    this.ring(at, 0.95, lighten(color, 0.5), 0.32, 0.1);
  }

  // ───────────── 피격·벽 ─────────────

  /** 맞은 자리에서 불티가 튀는 피격 불꽃: 번쩍임 + 불티 + 작은 링 */
  emberHit(at: Vec2, color: string, big: boolean) {
    this.flash(at, 0.7, big ? 0.5 : 0.38, 0.2, lighten(color, 0.4));
    this.scatter(at, 0.7, big ? 14 : 10, 2.8, 3.4, 0.06, 0.55, color);
    this.ring(at, big ? 0.9 : 0.65, color, 0.28, 0.12);
  }

  /** 벽에 맞았을 때 튀는 불씨 */
  wallEmbers(at: Vec2, color: string) {
    this.flash(at, 0.55, 0.26, 0.16, lighten(color, 0.4));
    this.scatter(at, 0.55, 6, 1.9, 2.2, 0.05, 0.5, color);
  }

  /** 정지 화면 검증용: 지금 살아 있는 불티·연기 개수 */
  get live(): { sparks: number; puffs: number; effects: number } {
    return { sparks: this.sparks.filter((s) => s.life > 0).length, puffs: this.puffs.filter((p) => p.life > 0).length, effects: this.effects.length };
  }
}
