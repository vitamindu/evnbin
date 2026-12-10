import * as THREE from 'three';
import type { Cage, Fighter, Vec2 } from '../../game/types';
import { getFighter } from '../../data/fighters';

/**
 * VELIKA(인공 암살 병기)의 코드 이펙트·조준 표시 (docs/16 §9). 모두 이 프로젝트의 오리지널 도형이다(이미지 파일 없음).
 * - 갈고리 사슬: 하늘색 고리 + 흰 심지 + 닻 모양 머리. 날아갈 때는 느슨하게 출렁이고, 끌려가는 동안·벽에 붙은 동안은 팽팽하다.
 * - E2 돌진: 파란 잔상(실루엣 여러 개 + 빛줄기). 부채꼴 평타 베기: 외곽 고리(outerFrom~)를 더 밝게 구분, 강화 평타 Q1(하늘·흰) / Q2(노랑·주황, 치명타).
 * - 치명타: 별 모양 번쩍임. R 영역: 8각형 바닥 윤곽(팀 색, 하늘색 안쪽 선) + 옅은 채움 + 옅은 빛 장막, 대상 머리 위 락 마크.
 * - 조준 표시: 평타(W) 부채꼴 + 바깥 고리 / 강화 평타는 단일 대상 강조 / E1 직선(hookRange) / E2 직선(dashRange) + 적이 있으면 dashRangeLocked까지 점선 / R 드래그 지점 원. 모든 치수는 데이터에서 읽는다.
 * 탄환 색 규칙은 근접이라 해당 없음. 영역 윤곽만 팀 색(우리 파랑 / 상대 빨강)으로 구분한다.
 */

const SKY = '#6fd6ff';
const SKY_LIGHT = '#c9f0ff';
const WHITE = '#ffffff';
const GOLD = '#ffd23f';
const ORANGE = '#ff8a1f';
const CHAIN_MAX = 28;
/** 사슬을 잡는 손 높이(월드 유닛) */
const HAND_Y = 0.62;

const easeOut = (k: number) => 1 - Math.pow(1 - k, 2);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

interface Fx {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

interface ChainView {
  group: THREE.Group;
  links: THREE.Mesh[];
  core: THREE.Mesh;
  head: THREE.Group;
  /** 마지막으로 그린 머리 위치(끊길 때 조각이 튀는 자리) */
  last: Vec2 | null;
  shown: boolean;
}

interface CageView {
  group: THREE.Group;
  fill: THREE.Mesh;
  band: THREE.Mesh;
  inner: THREE.Mesh;
  curtain: THREE.Mesh;
  rim: THREE.Mesh;
  mats: THREE.MeshBasicMaterial[];
  lock: THREE.Sprite;
  cage: Cage;
  born: number;
  /** 사라지는 중이면 남은 시간(초) */
  fade: number;
}

/** 조준 표시에 필요한 입력(BattleView가 매 프레임 계산해 넘긴다) */
export interface VelikaAimState {
  mode: 'attack' | 'strike' | 'e1' | 'e2' | 'super';
  /** 내 모델 위치 */
  pos: Vec2;
  /** 조준 방향(라디안) */
  dir: number;
  /** 스틱 길이 비율 0~1 */
  k: number;
  /** E1: 갈고리가 붙을 점(없으면 사거리 끝) */
  hookPoint?: Vec2 | null;
  /** E2: 적을 노렸나(±10°·5칸 이내 적 있음) */
  locked?: boolean;
  /** R: 락온 후보(드래그 지점 반경 안에서 가장 가까운 적) */
  candidate?: { pos: Vec2; radius: number } | null;
  /** 평타 사거리·강화 평타 사거리 등 */
  range: number;
  spreadDeg: number;
}

export class VelikaFx {
  private effects: Fx[] = [];
  private readonly chains = new Map<number, ChainView>();
  private readonly cages = new Map<number, CageView>();
  /** 조준 표시 */
  readonly aimGroup = new THREE.Group();
  private readonly aimParts: Record<string, THREE.Object3D> = {};
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly sphere = new THREE.SphereGeometry(1, 12, 9);
  private readonly cone = new THREE.ConeGeometry(1, 1, 6);
  private readonly capsule = new THREE.CapsuleGeometry(0.2, 0.5, 4, 10);
  private readonly linkGeo = new THREE.BoxGeometry(0.075, 0.075, 0.19);
  private readonly ringGeo = new THREE.RingGeometry(0.88, 1, 56).rotateX(-Math.PI / 2);
  private readonly thinRingGeo = new THREE.RingGeometry(0.95, 1, 56).rotateX(-Math.PI / 2);
  private readonly discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private readonly lockTex: THREE.CanvasTexture;
  private readonly sharedMats: THREE.Material[] = [];
  private readonly chainMat: THREE.MeshBasicMaterial;
  private readonly chainCoreMat: THREE.MeshBasicMaterial;
  private readonly headMat: THREE.MeshBasicMaterial;
  private aimBuilt = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly shake: (amp: number, dur: number) => void,
  ) {
    this.chainMat = this.shared(new THREE.MeshBasicMaterial({ color: SKY_LIGHT }));
    this.chainCoreMat = this.shared(new THREE.MeshBasicMaterial({ color: SKY, transparent: true, opacity: 0.55, depthWrite: false }));
    this.headMat = this.shared(new THREE.MeshBasicMaterial({ color: WHITE }));
    this.lockTex = lockTexture();
    this.aimGroup.visible = true;
  }

  private shared<M extends THREE.Material>(m: M): M {
    this.sharedMats.push(m);
    return m;
  }

  /** 테스트용: 지금 보이는 사슬·영역·이펙트 수 */
  get stats() {
    let chains = 0;
    for (const c of this.chains.values()) if (c.shown) chains++;
    return { chains, cages: [...this.cages.values()].filter((c) => c.fade < 0).length, effects: this.effects.length };
  }

  private basic(color: string, opacity = 1, additive = false) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, ...(additive ? { blending: THREE.AdditiveBlending } : {}) });
  }

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void = () => {}) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  frameEffects(dt: number) {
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

  // ───────────── 갈고리 사슬 ─────────────

  private makeChain(): ChainView {
    const group = new THREE.Group();
    const links: THREE.Mesh[] = [];
    for (let i = 0; i < CHAIN_MAX; i++) {
      const m = new THREE.Mesh(this.linkGeo, this.chainMat);
      m.renderOrder = 6;
      m.visible = false;
      links.push(m);
      group.add(m);
    }
    const core = new THREE.Mesh(this.box, this.chainCoreMat);
    core.renderOrder = 5;
    core.visible = false;
    group.add(core);
    // 닻 머리: 가운데 뾰족한 침 + 양옆 갈고리 날 + 고리
    const head = new THREE.Group();
    const spike = new THREE.Mesh(this.cone, this.headMat);
    spike.scale.set(0.09, 0.3, 0.09);
    spike.rotation.x = Math.PI / 2; // +z 방향
    spike.position.z = 0.12;
    head.add(spike);
    for (const sx of [-1, 1]) {
      const barb = new THREE.Mesh(this.cone, this.headMat);
      barb.scale.set(0.06, 0.2, 0.06);
      barb.rotation.set(Math.PI / 2 - 0.2, 0, sx * 0.9);
      barb.position.set(sx * 0.09, 0, -0.02);
      head.add(barb);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.02, 6, 12), this.chainMat);
    ring.position.z = -0.1;
    head.add(ring);
    head.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.renderOrder = 7) : undefined));
    head.visible = false;
    group.add(head);
    this.scene.add(group);
    return { group, links, core, head, last: null, shown: false };
  }

  /** 사슬 하나를 a(손)에서 b(머리)로 그린다. tight 0(느슨)~1(팽팽) */
  private drawChain(c: ChainView, a: THREE.Vector3, b: THREE.Vector3, tight: number, t: number) {
    const len = a.distanceTo(b);
    const dir = new THREE.Vector3().subVectors(b, a);
    if (len < 0.05) {
      this.hideChain(c);
      return;
    }
    dir.divideScalar(len);
    c.shown = true;
    c.head.visible = true;
    c.core.visible = true;
    const n = Math.min(CHAIN_MAX, Math.max(2, Math.round(len / 0.17)));
    const sag = 0.28 * (1 - tight);
    const q = new THREE.Quaternion();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const p = new THREE.Vector3();
    const prev = new THREE.Vector3();
    for (let i = 0; i < CHAIN_MAX; i++) {
      const m = c.links[i]!;
      if (i >= n) {
        m.visible = false;
        continue;
      }
      const s = (i + 0.5) / n;
      p.copy(a).addScaledVector(dir, len * s);
      const wave = Math.sin(s * Math.PI);
      p.y += -wave * sag + Math.sin(t * 22 + i * 0.9) * 0.025 * (1 - tight) * wave;
      // 다음 점 방향으로 고리를 눕힌다
      const s2 = (i + 1.5) / n;
      prev.copy(a).addScaledVector(dir, len * s2);
      prev.y += -Math.sin(s2 * Math.PI) * sag;
      const seg = prev.sub(p).normalize();
      q.setFromUnitVectors(zAxis, seg);
      m.position.copy(p);
      m.quaternion.copy(q);
      m.rotateZ((i % 2) * (Math.PI / 2));
      m.scale.set(1, 1, 1 + tight * 0.15);
      m.visible = true;
    }
    c.core.position.copy(a).addScaledVector(dir, len / 2);
    c.core.quaternion.setFromUnitVectors(zAxis, dir);
    c.core.scale.set(0.035 + 0.03 * tight, 0.035 + 0.03 * tight, len);
    (c.core.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.35 * tight;
    c.head.position.copy(b);
    c.head.quaternion.setFromUnitVectors(zAxis, dir);
    c.last = { x: b.x, y: b.z };
  }

  private hideChain(c: ChainView) {
    c.shown = false;
    c.head.visible = false;
    c.core.visible = false;
    for (const m of c.links) m.visible = false;
  }

  /**
   * 매 프레임: VELIKA 파이터마다 상태(Fighter 필드)에서 사슬을 그린다.
   * hookFlight = 갈고리가 날아가는 중, pull = 끌려가는 중(팽팽), hookAttachedUntilTick > 지금 = 벽에 붙은 상태(팽팽)
   */
  updateChains(
    fighters: readonly { id: number; fighter: Fighter; pos: Vec2; hidden: boolean }[],
    simTick: number,
    tickF: number,
    t: number,
  ) {
    const seen = new Set<number>();
    for (const f of fighters) {
      const kit = getFighter(f.fighter.fighterId).hookKit;
      if (!kit) continue;
      const act = f.fighter.action;
      let head: THREE.Vector3 | null = null;
      let tight = 0;
      if (f.fighter.alive && !f.hidden) {
        if (act?.kind === 'hookFlight') {
          const total = Math.hypot(act.point.x - act.from.x, act.point.y - act.from.y);
          const left = Math.max(0, ((act.endTick - tickF) / 30) * kit.hookSpeed);
          const along = Math.max(0, total - left);
          const k = total > 1e-6 ? along / total : 1;
          head = new THREE.Vector3(act.from.x + (act.point.x - act.from.x) * k, HAND_Y, act.from.y + (act.point.y - act.from.y) * k);
          tight = act.hit ? 0.35 : 0.1;
        } else if ((act?.kind === 'pull' || (f.fighter.hookAttachedUntilTick ?? 0) > simTick) && f.fighter.hookAnchor) {
          head = new THREE.Vector3(f.fighter.hookAnchor.x, HAND_Y, f.fighter.hookAnchor.y);
          tight = 1;
        }
      }
      if (!head) continue;
      seen.add(f.id);
      let c = this.chains.get(f.id);
      if (!c) {
        c = this.makeChain();
        this.chains.set(f.id, c);
      }
      const dx = head.x - f.pos.x;
      const dz = head.z - f.pos.y;
      const dl = Math.max(0.001, Math.hypot(dx, dz));
      const hand = new THREE.Vector3(f.pos.x + (dx / dl) * 0.28, HAND_Y, f.pos.y + (dz / dl) * 0.28);
      this.drawChain(c, hand, head, tight, t);
    }
    for (const [id, c] of this.chains) {
      if (!seen.has(id) && c.shown) this.hideChain(c);
    }
  }

  /** 사슬이 끊겼을 때(기절·넉백 등) 마지막 머리 위치에서 조각이 튄다 */
  chainSnap(unitId: number) {
    const c = this.chains.get(unitId);
    if (!c?.last) return;
    this.sparks(c.last, SKY_LIGHT, 7, 1.8, 0.3);
  }

  hookLaunch(from: Vec2, dir: number) {
    this.groundRing({ x: from.x + Math.cos(dir) * 0.4, y: from.y + Math.sin(dir) * 0.4 }, 0.5, SKY, 0.22, 0.4, 0.5, true);
  }

  /** 갈고리가 벽에 박혔다: 하늘색 불꽃과 충격 링 */
  hookAttach(at: Vec2) {
    this.groundRing(at, 0.9, SKY, 0.3, 0.2, 0.09);
    this.groundRing(at, 0.5, WHITE, 0.2, 0.2, 0.1, true);
    this.sparks(at, SKY_LIGHT, 10, 2.2, 0.35);
    this.shake(0.06, 0.12);
  }

  /** 끌려가기: 지나간 길에 하늘색 빛줄기 */
  hookPull(from: Vec2, to: Vec2) {
    this.streak(from, to, 0.5, 0.28, SKY, 0.5);
  }

  // ───────────── E2 돌진 잔상 ─────────────

  velikaDash(from: Vec2, to: Vec2, locked: boolean) {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    const dir = Math.atan2(to.y - from.y, to.x - from.x);
    this.streak(from, to, 1.0, 0.42, SKY, 0.6);
    this.streak(from, to, 0.35, 0.3, WHITE, 0.85);
    // 잔상 실루엣: 일정 간격으로 하늘색 몸 모양이 서 있다가 순서대로 흐려진다
    const n = Math.max(2, Math.round(len / 0.55));
    for (let i = 0; i < n; i++) {
      const s = i / n;
      const g = new THREE.Group();
      const mat = this.basic(SKY, 0.55, true);
      const body = new THREE.Mesh(this.capsule, mat);
      body.position.y = 0.55;
      const head = new THREE.Mesh(this.sphere, mat);
      head.scale.setScalar(0.19);
      head.position.y = 1.1;
      g.add(body, head);
      g.position.set(from.x + (to.x - from.x) * s, 0, from.y + (to.y - from.y) * s);
      g.rotation.y = Math.PI / 2 - dir;
      this.add(g, 0.38 + s * 0.18, (k) => {
        mat.opacity = 0.55 * (1 - k) * (1 - k);
        g.scale.set(1 - k * 0.2, 1, 1 + k * 0.6);
      }, () => mat.dispose());
    }
    this.groundRing(from, 0.9, SKY, 0.3, 0.2, 0.09);
    this.sparks(from, SKY_LIGHT, 8, 2.4, 0.3);
    if (locked) this.groundRing(to, 0.8, ORANGE, 0.25, 0.3, 0.1, true);
  }

  /** 바닥의 가는 빛줄기(from → to, 폭 w) */
  private streak(from: Vec2, to: Vec2, w: number, dur: number, color: string, opacity: number) {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    if (len < 0.05) return;
    const mat = this.basic(color, opacity, true);
    const m = new THREE.Mesh(this.box, mat);
    m.scale.set(len, 0.02, w);
    const holder = new THREE.Group();
    holder.add(m);
    m.position.x = len / 2;
    holder.position.set(from.x, 0.12, from.y);
    holder.rotation.y = -Math.atan2(to.y - from.y, to.x - from.x);
    this.add(holder, dur, (k) => {
      mat.opacity = opacity * (1 - k);
      m.scale.z = w * (1 - k * 0.7);
    }, () => mat.dispose());
  }

  // ───────────── 평타 베기·치명타 ─────────────

  /**
   * 부채꼴 평타 베기. strike 0 = 일반(100°, 외곽 고리 구분), 1 = Q1(70°, 하늘·흰), 2 = Q2(70°, 노랑·주황 치명타)
   */
  slash(pos: Vec2, dir: number, range: number, spreadDeg: number, strike: 0 | 1 | 2, outerFrom: number) {
    const half = THREE.MathUtils.degToRad(spreadDeg) / 2;
    const inner0 = strike === 0 ? 0.45 : 0.6;
    const holder = new THREE.Group();
    holder.position.set(pos.x, 0.1, pos.y);
    holder.rotation.y = -dir;
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.MeshBasicMaterial[] = [];
    const bands: { geo: THREE.RingGeometry; mat: THREE.MeshBasicMaterial; base: number }[] = [];
    const band = (rIn: number, rOut: number, color: string, opacity: number, y: number, delay = 0) => {
      const geo = new THREE.RingGeometry(rIn, rOut, 36, 1, -half, half * 2);
      geo.rotateX(-Math.PI / 2);
      // 베는 방향: 오른쪽(-각도) → 왼쪽으로 쓸어 가는 모양이 되도록 인덱스 순서로 드러낸다
      const mat = this.basic(color, 0, true);
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      holder.add(m);
      geos.push(geo);
      mats.push(mat);
      bands.push({ geo, mat, base: opacity });
      void delay;
    };
    if (strike === 0) {
      band(inner0, outerFrom, SKY, 0.5, 0);
      band(outerFrom, range, SKY_LIGHT, 0.92, 0.01);
      band(outerFrom - 0.05, outerFrom + 0.03, WHITE, 1, 0.02);
    } else if (strike === 1) {
      band(inner0, range, SKY, 0.6, 0);
      band(range - 0.35, range, WHITE, 0.95, 0.01);
      band(range - 0.04, range + 0.04, SKY_LIGHT, 1, 0.02);
    } else {
      band(inner0, range, ORANGE, 0.7, 0);
      band(range - 0.5, range, GOLD, 0.95, 0.01);
      band(range - 0.05, range + 0.06, WHITE, 1, 0.02);
    }
    const dur = strike === 2 ? 0.34 : 0.26;
    this.add(holder, dur, (k) => {
      const sweep = clamp01(k / 0.5);
      for (const b of bands) {
        const total = b.geo.index!.count;
        b.geo.setDrawRange(0, Math.max(6, Math.floor((total / 6) * easeOut(sweep)) * 6));
        b.mat.opacity = b.base * (k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5);
      }
    }, () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    });
    if (strike > 0) {
      const tip = { x: pos.x + Math.cos(dir) * range * 0.8, y: pos.y + Math.sin(dir) * range * 0.8 };
      this.sparks(tip, strike === 2 ? GOLD : SKY_LIGHT, strike === 2 ? 10 : 5, 2.2, 0.25);
    }
  }

  /**
   * W 선딜 경고(적·아군 모두에게 보임): 부채꼴 범위가 선딜 시간 동안 안쪽에서 차오르고 깜빡이며, 바깥 고리(outerFrom~range)는 더 진하고 경계선이 있다.
   * 색은 보는 사람 기준 팀 색(아군 파랑 / 적 빨강). fireTick에 판정된다
   */
  private readonly warns = new Set<THREE.Group>();

  /** 테스트·디버그: 지금 떠 있는 W 예고 부채꼴의 위치(x, z)와 방향 */
  get warnings(): { x: number; z: number; rotY: number }[] {
    return [...this.warns].filter((g) => g.parent).map((g) => ({ x: g.position.x, z: g.position.z, rotY: g.rotation.y }));
  }

  /** 시전자를 따라다니는 W 예고: follow가 위치를 주면 매 프레임 그 자리로 옮기고(방향은 고정), 없으면 from에 둔다 */
  sweepWarn(from: Vec2, dir: number, range: number, arcDeg: number, outerFrom: number, durSec: number, color: string, follow?: () => Vec2 | null) {
    const half = THREE.MathUtils.degToRad(arcDeg) / 2;
    const holder = new THREE.Group();
    holder.position.set(from.x, 0.09, from.y);
    holder.rotation.y = -dir;
    this.warns.add(holder);
    const mats: THREE.MeshBasicMaterial[] = [];
    const geos: THREE.BufferGeometry[] = [];
    const flatMesh = (geo: THREE.BufferGeometry, mat: THREE.MeshBasicMaterial, y: number) => {
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.renderOrder = 3;
      holder.add(m);
      geos.push(geo);
      mats.push(mat);
      return m;
    };
    const base = flatMesh(new THREE.CircleGeometry(range, 40, -half, half * 2), this.basic(color, 0.16), 0);
    const outer = flatMesh(new THREE.RingGeometry(outerFrom, range, 40, 1, -half, half * 2), this.basic(color, 0.3), 0.01);
    const edge = flatMesh(new THREE.RingGeometry(outerFrom - 0.04, outerFrom + 0.04, 40, 1, -half, half * 2), this.basic('#ffffff', 0.9), 0.02);
    const rim = flatMesh(new THREE.RingGeometry(range - 0.06, range, 40, 1, -half, half * 2), this.basic(color, 0.95), 0.02);
    // 차오르는 채움: 반지름이 0에서 range까지 커지는 부채꼴
    const fillMat = this.basic(color, 0.45);
    const fillGeo = new THREE.CircleGeometry(1, 40, -half, half * 2).rotateX(-Math.PI / 2);
    const fill = new THREE.Mesh(fillGeo, fillMat);
    fill.position.y = 0.005;
    holder.add(fill);
    geos.push(fillGeo);
    mats.push(fillMat);
    void base;
    this.add(holder, durSec + 0.05, (k) => {
      const fp = follow?.();
      if (fp) holder.position.set(fp.x, 0.09, fp.y);
      const p = clamp01(k * (durSec + 0.05) / durSec);
      fill.scale.setScalar(Math.max(0.01, range * p));
      const blink = 0.55 + 0.45 * Math.sin(p * Math.PI * 7);
      outer.material = outer.material as THREE.MeshBasicMaterial;
      (outer.material as THREE.MeshBasicMaterial).opacity = 0.3 + 0.35 * blink * p;
      (edge.material as THREE.MeshBasicMaterial).opacity = 0.9;
      (rim.material as THREE.MeshBasicMaterial).opacity = 0.5 + 0.45 * p;
      fillMat.opacity = 0.2 + 0.3 * p;
      if (k > 0.9) for (const m of mats) m.opacity *= 1 - (k - 0.9) * 10;
    }, () => {
      this.warns.delete(holder);
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    });
  }

  /** 강화 평타 발차기 적중: 대상 위치에 충격(Q1 하늘·흰 / Q2 노랑·주황 더 크게) */
  kickHit(at: Vec2, strike: 1 | 2) {
    const big = strike === 2;
    this.groundRing(at, big ? 1.3 : 0.85, big ? GOLD : SKY_LIGHT, big ? 0.32 : 0.24, 0.2, 0.12);
    this.groundRing(at, big ? 0.8 : 0.5, WHITE, 0.2, 0.2, 0.13, true);
    this.sparks(at, big ? ORANGE : SKY_LIGHT, big ? 14 : 8, big ? 3 : 2.2, 0.3);
    this.shake(big ? 0.12 : 0.05, big ? 0.2 : 0.1);
  }

  // ───────────── R 영역 ─────────────

  /** 정팔각형(안쪽 반지름 apothem, 면의 바깥 방향이 k×45°) 위의 한 모서리 반지름 */
  private static circum(apothem: number, sides: number) {
    return apothem / Math.cos(Math.PI / sides);
  }

  private octRingGeo(R: number, width: number, sides: number) {
    const outer = new THREE.Shape();
    const inner = new THREE.Path();
    const r2 = R - width;
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const [ox, oy] = [Math.cos(a) * R, Math.sin(a) * R];
      const [ix, iy] = [Math.cos(a) * r2, Math.sin(a) * r2];
      if (i === 0) {
        outer.moveTo(ox, oy);
        inner.moveTo(ix, iy);
      } else {
        outer.lineTo(ox, oy);
        inner.lineTo(ix, iy);
      }
    }
    outer.closePath();
    inner.closePath();
    outer.holes.push(inner);
    return new THREE.ShapeGeometry(outer).rotateX(-Math.PI / 2);
  }

  /** 스냅샷마다: 영역 목록과 맞춘다. 새 영역은 만들고, 사라진 영역은 페이드 아웃 */
  syncCages(cages: readonly Cage[], myTeam: number, allyColor: string, enemyColor: string) {
    const live = new Set<number>();
    for (const c of cages) {
      live.add(c.id);
      if (this.cages.has(c.id)) continue;
      this.cages.set(c.id, this.makeCage(c, c.team === myTeam ? allyColor : enemyColor, c.team === myTeam));
    }
    for (const v of this.cages.values()) {
      if (!live.has(v.cage.id) && v.fade < 0) v.fade = 0.35;
    }
  }

  private makeCage(c: Cage, teamColor: string, ally: boolean): CageView {
    const R = VelikaFx.circum(c.apothem, c.sides);
    const group = new THREE.Group();
    group.position.set(c.pos.x, 0, c.pos.y);
    const mats: THREE.MeshBasicMaterial[] = [];
    const mk = (color: string, opacity: number, additive = false) => {
      const m = this.basic(color, opacity, additive);
      mats.push(m);
      return m;
    };
    const fillGeo = new THREE.CircleGeometry(R, c.sides, Math.PI / c.sides).rotateX(-Math.PI / 2);
    const fill = new THREE.Mesh(fillGeo, mk(teamColor, 0.14));
    fill.position.y = 0.05;
    fill.renderOrder = 1;
    const bandGeo = this.octRingGeo(R, 0.16, c.sides);
    const band = new THREE.Mesh(bandGeo, mk(teamColor, 0.95));
    band.position.y = 0.07;
    band.renderOrder = 3;
    const innerGeo = this.octRingGeo(R - 0.2, 0.05, c.sides);
    const inner = new THREE.Mesh(innerGeo, mk(ally ? SKY_LIGHT : '#ffd0d0', 0.9, true));
    inner.position.y = 0.075;
    inner.renderOrder = 4;
    const curtainGeo = new THREE.CylinderGeometry(R, R, 0.9, c.sides, 1, true);
    const curtain = new THREE.Mesh(curtainGeo, mk(teamColor, 0.16, true));
    curtain.rotation.y = Math.PI / c.sides;
    curtain.position.y = 0.45;
    curtain.renderOrder = 2;
    const rimGeo = this.octRingGeo(R, 0.05, c.sides);
    const rim = new THREE.Mesh(rimGeo, mk(ally ? SKY_LIGHT : '#ffd0d0', 0.55, true));
    rim.position.y = 0.9;
    rim.renderOrder = 4;
    group.add(fill, band, inner, curtain, rim);
    const lockMat = new THREE.SpriteMaterial({ map: this.lockTex, transparent: true, depthTest: false });
    const lock = new THREE.Sprite(lockMat);
    lock.scale.set(0.4, 0.4, 1);
    lock.renderOrder = 20;
    this.scene.add(group, lock);
    // 등장: 가운데에서 8각형이 펼쳐지며 먼지 링
    this.groundRing(c.pos, R, ally ? SKY : teamColor, 0.4, 0.3, 0.1);
    this.sparks(c.pos, ally ? SKY_LIGHT : '#ffd0d0', 8, 2.0, 0.3);
    this.shake(0.1, 0.18);
    const view: CageView = { group, fill, band, inner, curtain, rim, mats, lock, cage: c, born: -1, fade: -1 };
    (view as unknown as { geos: THREE.BufferGeometry[]; lockMat: THREE.SpriteMaterial }).geos = [fillGeo, bandGeo, innerGeo, curtainGeo, rimGeo];
    (view as unknown as { lockMat: THREE.SpriteMaterial }).lockMat = lockMat;
    return view;
  }

  private disposeCage(v: CageView) {
    const x = v as unknown as { geos: THREE.BufferGeometry[]; lockMat: THREE.SpriteMaterial };
    v.group.removeFromParent();
    v.lock.removeFromParent();
    for (const g of x.geos) g.dispose();
    for (const m of v.mats) m.dispose();
    x.lockMat.dispose();
  }

  /** 영역 갱신: 펼침·끝나기 직전 깜빡임·사라짐, 락 마크가 대상 머리 위를 따라다닌다 */
  updateCages(simTick: number, t: number, dt: number, posOf: (id: number) => Vec2 | undefined) {
    for (const [id, v] of this.cages) {
      if (v.fade >= 0) {
        v.fade -= dt;
        const k = Math.max(0, v.fade / 0.35);
        v.group.scale.setScalar(1 + (1 - k) * 0.06);
        for (const m of v.mats) m.opacity *= 0.82;
        (v.lock.material as THREE.SpriteMaterial).opacity = k;
        if (v.fade <= 0) {
          this.disposeCage(v);
          this.cages.delete(id);
        }
        continue;
      }
      if (v.born < 0) v.born = t;
      const open = clamp01((t - v.born) / 0.22);
      v.group.scale.set(0.5 + 0.5 * easeOut(open), 1, 0.5 + 0.5 * easeOut(open));
      const left = (v.cage.untilTick - simTick) / 30;
      // 끝나기 0.8초 전부터 윤곽이 빨라지며 깜빡인다
      const blink = left < 0.8 ? 0.5 + 0.5 * Math.sin(t * 26) : 1;
      v.mats[1]!.opacity = (0.8 + 0.15 * Math.sin(t * 4)) * blink;
      v.mats[0]!.opacity = (0.12 + 0.04 * Math.sin(t * 3)) * blink;
      const p = posOf(v.cage.targetId);
      if (p) {
        const bob = Math.sin(t * 4) * 0.05;
        v.lock.position.set(p.x, 2.05 + bob, p.y);
        v.lock.visible = true;
        const s = 0.36 + 0.03 * Math.sin(t * 6);
        v.lock.scale.set(s, s, 1);
      } else v.lock.visible = false;
    }
  }

  /** R 도약 시작: 바닥에 도약 궤적 빛줄기 */
  cageLeap(from: Vec2, to: Vec2) {
    this.streak(from, to, 0.7, 0.4, SKY, 0.55);
    this.groundRing(from, 0.8, SKY, 0.3, 0.3, 0.1, true);
  }

  // ───────────── 공통 조각 ─────────────

  private groundRing(at: Vec2, radius: number, color: string, dur: number, startK = 0.3, y = 0.08, thin = false) {
    const mat = this.basic(color, 0.9);
    const m = new THREE.Mesh(thin ? this.thinRingGeo : this.ringGeo, mat);
    m.position.set(at.x, y, at.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(Math.max(0.05, radius * (startK + (1 - startK) * easeOut(k))));
      mat.opacity = 0.9 * (1 - k);
    }, () => mat.dispose());
  }

  private sparks(at: Vec2, color: string, n: number, speed: number, dur: number) {
    const group = new THREE.Group();
    group.position.set(at.x, 0.55, at.y);
    const mat = this.basic(color, 1, true);
    const parts: { m: THREE.Mesh; vx: number; vy: number; vz: number }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.box, mat);
      m.scale.set(0.05, 0.05, 0.16);
      const a = (i / n) * Math.PI * 2 + i * 0.7;
      const sp = speed * (0.55 + 0.45 * (((i * 37) % 10) / 10));
      parts.push({ m, vx: Math.cos(a) * sp, vy: 0.8 + (i % 3) * 0.5, vz: Math.sin(a) * sp });
      m.rotation.y = -a;
      group.add(m);
    }
    this.add(group, dur, (k) => {
      const tt = k * dur;
      for (const p of parts) {
        p.m.position.set(p.vx * tt, p.vy * tt - 5 * tt * tt, p.vz * tt);
        p.m.scale.z = 0.16 * (1 - k * 0.7);
      }
      mat.opacity = 1 - k;
    }, () => mat.dispose());
  }

  // ───────────── 조준 표시 ─────────────

  private buildAim() {
    if (this.aimBuilt) return;
    this.aimBuilt = true;
    const flat = (geo: THREE.BufferGeometry, mat: THREE.Material, y = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      return m;
    };
    const mWhite = this.shared(this.basic(WHITE, 0.36));
    const mSky = this.shared(this.basic(SKY, 0.5));
    const mSkyLine = this.shared(this.basic(SKY_LIGHT, 0.95));
    const mGold = this.shared(this.basic(GOLD, 0.45));
    const mGoldLine = this.shared(this.basic(ORANGE, 0.95));
    const reg = (name: string, obj: THREE.Object3D) => {
      obj.visible = false;
      this.aimParts[name] = obj;
      this.aimGroup.add(obj);
      return obj;
    };
    const fan = (range: number, deg: number, half: THREE.Material, y: number) => flat(new THREE.CircleGeometry(range, 40, -THREE.MathUtils.degToRad(deg) / 2, THREE.MathUtils.degToRad(deg)), half, y);
    // 일반 평타(W): 부채꼴 + 외곽 고리 옅은 하늘색 + 경계 호. 사거리·각도·바깥 시작은 모두 데이터(FIGHTERS.velika)에서 읽는다
    const vdef = getFighter('velika');
    const kit = vdef.hookKit!;
    const aRange = vdef.attack.range;
    const aDeg = vdef.attack.spreadDeg;
    const aOuter = vdef.attack.outerFrom ?? 0;
    const aHalf = THREE.MathUtils.degToRad(aDeg) / 2;
    const attack = new THREE.Group();
    attack.add(fan(aRange, aDeg, mWhite, 0.03));
    attack.add(flat(new THREE.RingGeometry(aOuter, aRange, 40, 1, -aHalf, aHalf * 2), mSky, 0.04));
    attack.add(flat(new THREE.RingGeometry(aOuter - 0.03, aOuter + 0.04, 40, 1, -aHalf, aHalf * 2), mSkyLine, 0.05));
    reg('attack', attack);
    // 강화 평타: 70° 부채꼴(노란 빛)
    // 강화 평타(발차기): 부채꼴 없음. 몸 가장자리 0.5칸 안의 가장 가까운 단일 적을 금색 링으로 강조
    const strike = new THREE.Group();
    const kRing = flat(new THREE.RingGeometry(0.82, 1, 40), mGoldLine, 0.07);
    kRing.name = 'kRing';
    const kFill = flat(new THREE.CircleGeometry(1, 40), mGold, 0.06);
    kFill.name = 'kFill';
    strike.add(kRing, kFill);
    reg('strike', strike);
    // E1: 길이 hookRange 가는 직선 + 끝 표시(붙는 점)
    const e1 = new THREE.Group();
    const e1Line = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.1).rotateX(-Math.PI / 2).translate(0.5, 0, 0), this.shared(this.basic(SKY_LIGHT, 0.85)));
    e1Line.name = 'line';
    e1Line.position.y = 0.05;
    const e1End = flat(new THREE.RingGeometry(0.18, 0.28, 24), this.shared(this.basic(SKY_LIGHT, 0.95)), 0.06);
    e1End.name = 'end';
    e1.add(e1Line, e1End);
    reg('e1', e1);
    // E2: 길이 dashRange 직선 + dashRangeLocked까지 점선(적을 노릴 때만)
    const e2 = new THREE.Group();
    const e2Line = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.12).rotateX(-Math.PI / 2).translate(0.5, 0, 0), this.shared(this.basic(SKY_LIGHT, 0.9)));
    e2Line.name = 'line';
    e2Line.scale.x = kit.dashRange;
    e2Line.position.y = 0.05;
    const dots = new THREE.Group();
    dots.name = 'dots';
    const dotMat = this.shared(this.basic(ORANGE, 0.95));
    for (let i = 0; i < 6; i++) {
      const d = flat(new THREE.CircleGeometry(0.075, 10), dotMat, 0.06);
      d.position.x = kit.dashRange + ((i + 0.5) * (kit.dashRangeLocked - kit.dashRange)) / 6;
      dots.add(d);
    }
    const e2End = flat(new THREE.RingGeometry(0.18, 0.28, 24), this.shared(this.basic(SKY_LIGHT, 0.95)), 0.06);
    e2End.name = 'end';
    e2.add(e2Line, dots, e2End);
    reg('e2', e2);
    // R: 드래그 지점 락온 원(반경 cage.lockRadius) + 가운데 점 + 내 둘레 사거리 링(super.range) + 연결선
    const lockR = vdef.super.cage!.lockRadius;
    const sup = new THREE.Group();
    const circleFill = flat(new THREE.CircleGeometry(lockR, 48), this.shared(this.basic(SKY, 0.2)), 0.03);
    circleFill.name = 'fill';
    const circleRing = flat(new THREE.RingGeometry(lockR - 0.08, lockR, 48), this.shared(this.basic(SKY_LIGHT, 0.9)), 0.05);
    circleRing.name = 'ring';
    const centerDot = flat(new THREE.CircleGeometry(0.12, 12), this.shared(this.basic(WHITE, 0.95)), 0.06);
    const rangeRing = flat(new THREE.RingGeometry(vdef.super.range - 0.06, vdef.super.range, 72), this.shared(this.basic(SKY, 0.3)), 0.03);
    rangeRing.name = 'range';
    const link = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.07).rotateX(-Math.PI / 2).translate(0.5, 0, 0), this.shared(this.basic(SKY_LIGHT, 0.55)));
    link.name = 'link';
    link.position.y = 0.04;
    const candRing = flat(new THREE.RingGeometry(0.82, 1, 40), this.shared(this.basic(GOLD, 0.95)), 0.07);
    candRing.name = 'cand';
    const candFill = flat(new THREE.CircleGeometry(1, 40), this.shared(this.basic(GOLD, 0.28)), 0.06);
    candFill.name = 'candFill';
    sup.add(circleFill, circleRing, centerDot, rangeRing, link, candRing, candFill);
    reg('super', sup);
    const lockMat = new THREE.SpriteMaterial({ map: this.lockTex, transparent: true, depthTest: false });
    this.sharedMats.push(lockMat);
    const lock = new THREE.Sprite(lockMat);
    lock.scale.set(0.42, 0.42, 1);
    lock.renderOrder = 20;
    lock.name = 'lock';
    reg('lock', lock);
  }

  /** 조준 표시를 갱신한다(null이면 모두 끈다) */
  updateAim(s: VelikaAimState | null, t: number) {
    this.buildAim();
    for (const o of Object.values(this.aimParts)) o.visible = false;
    if (!s) return;
    const place = (o: THREE.Object3D) => {
      o.visible = true;
      o.position.set(s.pos.x, 0.03, s.pos.y);
      o.rotation.y = -s.dir;
    };
    if (s.mode === 'attack') place(this.aimParts.attack!);
    else if (s.mode === 'strike') {
      const g = this.aimParts.strike!;
      g.visible = !!s.candidate;
      const lock = this.aimParts.lock!;
      lock.visible = !!s.candidate;
      if (s.candidate) {
        g.position.set(s.candidate.pos.x, 0.03, s.candidate.pos.y);
        const r = s.candidate.radius + 0.25 + 0.05 * Math.sin(t * 9);
        g.scale.setScalar(r);
        lock.position.set(s.candidate.pos.x, 2.05, s.candidate.pos.y);
        const sc = 0.4 + 0.04 * Math.sin(t * 9);
        lock.scale.set(sc, sc, 1);
      }
    }
    else if (s.mode === 'e1') {
      const g = this.aimParts.e1!;
      place(g);
      const line = g.getObjectByName('line')!;
      const end = g.getObjectByName('end')!;
      const dist = s.hookPoint ? Math.hypot(s.hookPoint.x - s.pos.x, s.hookPoint.y - s.pos.y) : s.range;
      line.scale.x = Math.max(0.1, Math.min(s.range, dist));
      end.position.x = line.scale.x;
      end.scale.setScalar(s.hookPoint ? 1.15 + 0.1 * Math.sin(t * 9) : 0.7);
      ((end as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = s.hookPoint ? 0.95 : 0.4;
      ((line as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = s.hookPoint ? 0.9 : 0.5;
    } else if (s.mode === 'e2') {
      const g = this.aimParts.e2!;
      place(g);
      const dots = g.getObjectByName('dots')!;
      dots.visible = !!s.locked;
      const end = g.getObjectByName('end')!;
      end.position.x = s.range;
      ((g.getObjectByName('line') as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(s.locked ? GOLD : SKY_LIGHT);
    } else {
      const g = this.aimParts.super!;
      g.visible = true;
      const reach = s.range * s.k;
      const px = s.pos.x + Math.cos(s.dir) * reach;
      const pz = s.pos.y + Math.sin(s.dir) * reach;
      g.position.set(0, 0.03, 0);
      g.rotation.y = 0;
      const circle = ['fill', 'ring'].map((n) => g.getObjectByName(n)!);
      for (const c of circle) c.position.set(px, c.position.y, pz);
      // 가운데 점은 이름이 없으므로 children에서 찾는다(3번째)
      g.children[2]!.position.set(px, 0.06, pz);
      const range = g.getObjectByName('range')!;
      range.position.set(s.pos.x, 0.03, s.pos.y);
      const link = g.getObjectByName('link')!;
      link.position.set(s.pos.x, 0.04, s.pos.y);
      link.rotation.y = -s.dir;
      link.scale.x = Math.max(0.01, reach);
      const ok = !!s.candidate;
      const ringMat = ((g.getObjectByName('ring') as THREE.Mesh).material as THREE.MeshBasicMaterial);
      ringMat.color.set(ok ? SKY_LIGHT : '#ff6b6b');
      ((g.getObjectByName('fill') as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(ok ? SKY : '#ff5a5a');
      const cr = g.getObjectByName('cand')!;
      const cf = g.getObjectByName('candFill')!;
      cr.visible = cf.visible = ok;
      const lock = this.aimParts.lock!;
      lock.visible = ok;
      if (s.candidate) {
        const r = s.candidate.radius + 0.32 + 0.06 * Math.sin(t * 8);
        for (const o of [cr, cf]) {
          o.position.set(s.candidate.pos.x, o.position.y, s.candidate.pos.y);
          o.scale.setScalar(r);
        }
        lock.position.set(s.candidate.pos.x, 2.05, s.candidate.pos.y);
        const sc = 0.42 + 0.04 * Math.sin(t * 8);
        lock.scale.set(sc, sc, 1);
      }
    }
  }

  dispose() {
    for (const e of this.effects) e.dispose();
    this.effects = [];
    for (const c of this.chains.values()) {
      c.group.removeFromParent();
      c.head.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry !== this.cone) m.geometry.dispose();
      });
    }
    this.chains.clear();
    for (const v of this.cages.values()) this.disposeCage(v);
    this.cages.clear();
    this.aimGroup.removeFromParent();
    this.aimGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const m of this.sharedMats) m.dispose();
    for (const g of [this.box, this.sphere, this.cone, this.capsule, this.linkGeo, this.ringGeo, this.thinRingGeo, this.discGeo]) g.dispose();
    this.lockTex.dispose();
  }
}

/** 락 마크(자물쇠): 하늘색 몸통 + 흰 고리, 어두운 외곽선. 캔버스에 직접 그린다 */
function lockTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.scale(size / 48, size / 48);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  // 고리
  g.strokeStyle = '#12102a';
  g.lineWidth = 9;
  g.beginPath();
  g.arc(24, 19, 8.5, Math.PI, 0);
  g.lineTo(32.5, 24);
  g.moveTo(15.5, 19);
  g.lineTo(15.5, 24);
  g.stroke();
  g.strokeStyle = '#e8f8ff';
  g.lineWidth = 4.5;
  g.stroke();
  // 몸통
  g.fillStyle = SKY;
  g.strokeStyle = '#12102a';
  g.lineWidth = 3.2;
  g.beginPath();
  g.roundRect(9, 22, 30, 21, 5);
  g.fill();
  g.stroke();
  // 열쇠 구멍
  g.fillStyle = '#12102a';
  g.beginPath();
  g.arc(24, 30.5, 3, 0, Math.PI * 2);
  g.fill();
  g.fillRect(22.7, 31, 2.6, 6);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
