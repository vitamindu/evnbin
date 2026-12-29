import { getFighter } from '../../data/fighters';
import * as THREE from 'three';
import { bastionInBush, boulderEnraged, grizzleBoosted } from '../../game/evolution';
import type { EntityId, Fighter, Projectile, SimEvent, Vec2 } from '../../game/types';
import { EVOLUTION_ABILITY } from '../../data/evolution';

/**
 * 진화(docs/14-evolution-spec.md) 표시 전용 이펙트. 전부 과하지 않게(작고 옅게).
 * - 진화한 파이터 발밑: 옅은 연보라 원(모든 플레이어에게 보임, Fighter.evolved 기준)
 * - GRIZZLE 이동속도 증가: 약간 주황색의 엄청 작은 위쪽 화살표가 발밑에서 올라온다
 * - FISTER 착지(fisterLand): 바닥이 살짝 갈라지는 금(crack)
 * - PRISM 강화 탄(Projectile.bouncedBoost): 약간 빛난다(팀 색을 밝게 섞은 빛, 탄환 색 규칙 유지)
 * - BOULDER 격노: 몸이 약간 붉어짐 / FUSE 부양: 바람 반짝임 / SHARD 소용돌이 파편 / ORBIT 강력 로켓 장전·탄·파괴
 * - BASTION 수풀 강화: 작은 녹색 + / RIVET 둔화: 작은 아래쪽 화살표 / HINAKO 즉시 재장전 반짝임
 * 판정·수치는 sim이 정한다. 여기는 그리기만 한다. 비용: 모델마다 연보라 원 메시 하나, 입자는 짧게 살다 사라진다.
 */

/** 연보라(진화 표시 색, docs/08 §2) */
export const EVOLVE_COLOR = '#c9b3ff';
const RAGE_TINT = new THREE.Color('#ff3b30');
const RAGE_EMISSIVE = new THREE.Color('#5c0c0c');
/** ARCADE 기계 영역 안 아군: 살짝 보라색 틴트 */
const BUFF_TINT = new THREE.Color('#9b5cff');
const BUFF_EMISSIVE = new THREE.Color('#2a1260');

interface Particle {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

interface UnitState {
  disc?: THREE.Mesh;
  rim?: THREE.Mesh;
  /** BOULDER 격노로 바꿔 둔 메시: 원래 재질 */
  tinted?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  clones?: THREE.Material[];
  /** ARCADE 영역 버프로 바꿔 둔 메시: 원래 재질(BOULDER 격노와 겹치면 격노 우선) */
  buffed?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  buffClones?: THREE.Material[];
  /** ORBIT 장전 표시(몸에 붙은 작은 빛) */
  ready?: THREE.Sprite;
  /** ORBIT 강력 로켓 충전 게이지: 발밑 둘레 호(모두에게 보임). 충전 비율만큼 호가 차오르고, 장전되면 가득 + 주황 맥동 */
  gauge?: { group: THREE.Group; arcGeo: THREE.RingGeometry; trackGeo: THREE.RingGeometry; arcMat: THREE.MeshBasicMaterial; trackMat: THREE.MeshBasicMaterial; k: number; ready: boolean };
  /** 입자 만들기 타이머 */
  boostT: number;
  bushT: number;
  slowT: number;
  levT: number;
  slowUntil: number;
  levUntil: number;
  grizzle: boolean;
  bastion: boolean;
  root?: THREE.Object3D;
}

const lerpColor = (hex: string, to: string, k: number) => new THREE.Color(hex).lerp(new THREE.Color(to), k);

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class EvolveFx {
  private readonly parts: Particle[] = [];
  private readonly units = new Map<EntityId, UnitState>();
  private readonly discGeo = new THREE.CircleGeometry(0.95, 40).rotateX(-Math.PI / 2);
  private readonly rimGeo = new THREE.RingGeometry(0.88, 0.95, 40).rotateX(-Math.PI / 2);
  private readonly discMat = new THREE.MeshBasicMaterial({ color: EVOLVE_COLOR, transparent: true, opacity: 0.26, depthWrite: false });
  private readonly rimMat = new THREE.MeshBasicMaterial({ color: EVOLVE_COLOR, transparent: true, opacity: 0.4, depthWrite: false });
  private readonly arrowTex = canvasTex(64, (g) => {
    g.beginPath();
    g.moveTo(32, 4);
    g.lineTo(58, 33);
    g.lineTo(43, 33);
    g.lineTo(43, 60);
    g.lineTo(21, 60);
    g.lineTo(21, 33);
    g.lineTo(6, 33);
    g.closePath();
    g.fillStyle = '#ffa23c';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = '#4a2200';
    g.lineJoin = 'round';
    g.stroke();
    g.fill();
  });
  private readonly downTex = canvasTex(64, (g) => {
    g.beginPath();
    g.moveTo(32, 60);
    g.lineTo(58, 31);
    g.lineTo(43, 31);
    g.lineTo(43, 4);
    g.lineTo(21, 4);
    g.lineTo(21, 31);
    g.lineTo(6, 31);
    g.closePath();
    g.fillStyle = '#8fdcff';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = '#08304a';
    g.lineJoin = 'round';
    g.stroke();
    g.fill();
  });
  private readonly plusTex = canvasTex(64, (g) => {
    g.beginPath();
    g.rect(24, 6, 16, 52);
    g.rect(6, 24, 52, 16);
    g.fillStyle = '#8be86a';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = '#123d0a';
    g.stroke();
    g.fillRect(25, 25, 14, 14);
  });
  private readonly glowTex = canvasTex(64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  });
  private tick = 0;

  /** posOf: 유닛 id → 지금 화면에 그려진 월드 좌표(x, z), shake: 화면 흔들림 */
  constructor(
    private readonly scene: THREE.Scene,
    private readonly posOf: (id: EntityId) => Vec2 | undefined,
    private readonly shake: (amp: number, dur: number) => void,
  ) {}

  // ───────────── 입자 도구 ─────────────

  private add(obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void) {
    this.scene.add(obj);
    this.parts.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  /** 작은 스프라이트 입자(항상 카메라를 본다) */
  private sprite(tex: THREE.Texture, x: number, y: number, z: number, w: number, h: number, dur: number, move: (k: number, s: THREE.Sprite, mat: THREE.SpriteMaterial) => void, opts: { color?: THREE.ColorRepresentation; additive?: boolean } = {}) {
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, ...(opts.color !== undefined ? { color: opts.color } : {}), ...(opts.additive ? { blending: THREE.AdditiveBlending } : {}) });
    const s = new THREE.Sprite(mat);
    s.position.set(x, y, z);
    s.scale.set(w, h, 1);
    this.add(s, dur, (k) => move(k, s, mat), () => mat.dispose());
  }

  private flatRing(pos: Vec2, r0: number, r1: number, dur: number, color: THREE.ColorRepresentation, opacity = 0.7, y = 0.06) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const geo = new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos.x, y, pos.y);
    this.add(m, dur, (k) => {
      m.scale.setScalar(Math.max(0.05, r0 + (r1 - r0) * (1 - Math.pow(1 - k, 2))));
      mat.opacity = opacity * (1 - k);
    }, () => (geo.dispose(), mat.dispose()));
  }

  // ───────────── 유닛 동기화(매 snapshot) ─────────────

  /** 진화한 파이터에 연보라 원·상태 표시를 맞춘다. root = 모델 루트(발밑 원은 그 자식) */
  syncUnit(u: Fighter, root: THREE.Object3D, tick: number) {
    this.tick = tick;
    let st = this.units.get(u.id);
    if (!st && !u.evolved && u.fighterId !== 'slugger' && u.fighterId !== 'flint' && u.fighterId !== 'cog') return;
    if (!st) {
      st = { boostT: 0, bushT: 0, slowT: 0, levT: 0, slowUntil: 0, levUntil: 0, grizzle: false, bastion: false };
      this.units.set(u.id, st);
    }
    st.root = root;
    if (u.evolved && !st.disc) {
      const disc = new THREE.Mesh(this.discGeo, this.discMat);
      const rim = new THREE.Mesh(this.rimGeo, this.rimMat);
      disc.position.y = 0.012;
      rim.position.y = 0.014;
      disc.renderOrder = -2;
      rim.renderOrder = -2;
      disc.name = 'evolve-disc';
      root.add(disc, rim);
      st.disc = disc;
      st.rim = rim;
    }
    st.grizzle = u.alive && grizzleBoosted(u, tick);
    st.bastion = u.alive && bastionInBush(u);
    const rage = u.alive && boulderEnraged(u);
    if (rage) this.setBuff(st, root, false);
    this.setRage(st, root, rage);
    if (!rage) this.setBuff(st, root, u.alive && !!u.arcadeBuffed);
    this.setReady(st, root, u.alive && !!u.evolved && u.fighterId === 'orbit' && !!u.heavyRocketReady);
    this.syncGauge(st, root, u, tick);
  }

  /** 진화 ORBIT 강력 로켓 충전 게이지(발밑 호). 진화하지 않았거나 죽었으면 없다 */
  private syncGauge(st: UnitState, root: THREE.Object3D, u: Fighter, tick: number) {
    // SLUGGER 풀 스매시(진화 무관)도 같은 발밑 게이지를 쓴다
    const smash = u.fighterId === 'slugger' && u.smashAtTick !== undefined;
    const hot = u.fighterId === 'flint' && !!u.charged;
    // COG 단계: 세 칸짜리 호
    const cog = u.fighterId === 'cog' && (u.cogStage ?? 0) > 0;
    const on = u.alive && (hot || smash || cog || (!!u.evolved && u.fighterId === 'orbit' && u.heavyRocketAtTick !== undefined));
    if (!on) {
      if (st.gauge) this.removeGauge(st);
      return;
    }
    if (!st.gauge) {
      const trackGeo = new THREE.RingGeometry(1.0, 1.07, 56).rotateX(-Math.PI / 2);
      const arcGeo = new THREE.RingGeometry(1.0, 1.07, 56).rotateX(-Math.PI / 2);
      const trackMat = new THREE.MeshBasicMaterial({ color: '#2a1d0c', transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
      const arcMat = new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
      const group = new THREE.Group();
      const track = new THREE.Mesh(trackGeo, trackMat);
      const arc = new THREE.Mesh(arcGeo, arcMat);
      group.position.y = 0.02;
      track.renderOrder = -1;
      arc.position.y = 0.004;
      arc.renderOrder = -1;
      group.name = 'orbit-gauge';
      group.add(track, arc);
      if (cog) {
        // 단계 사이를 끊어 세 칸으로 보이게 한다
        for (let i = 0; i < 3; i++) {
          const gap = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.09).rotateX(-Math.PI / 2).translate(1.035, 0.008, 0), new THREE.MeshBasicMaterial({ color: '#1c1206' }));
          gap.rotation.y = (i * Math.PI * 2) / 3;
          group.add(gap);
        }
      }
      root.add(group);
      st.gauge = { group, arcGeo, trackGeo, arcMat, trackMat, k: -1, ready: false };
    }
    const g = st.gauge;
    const total = Math.max(1, (smash ? getFighter('slugger').attack.smash!.loadSec : EVOLUTION_ABILITY.orbit.loadSec) * 30);
    const ready = hot || (smash ? !!u.smashReady : !!u.heavyRocketReady);
    const k = cog ? (u.cogStage ?? 0) / getFighter('cog').super.upgrade!.max : ready ? 1 : Math.max(0, Math.min(1, 1 - (((smash ? u.smashAtTick : u.heavyRocketAtTick) ?? 0) - tick) / total));
    g.ready = ready;
    const q = Math.round(k * 100) / 100;
    if (q !== g.k) {
      g.k = q;
      const segs = g.arcGeo.index!.count / 6;
      g.arcGeo.setDrawRange(0, Math.max(0, Math.round(segs * q)) * 6);
    }
  }

  private removeGauge(st: UnitState) {
    const g = st.gauge;
    if (!g) return;
    g.group.removeFromParent();
    g.arcGeo.dispose();
    g.trackGeo.dispose();
    g.arcMat.dispose();
    g.trackMat.dispose();
    st.gauge = undefined;
  }

  /** 테스트용: 진화 ORBIT 충전 게이지가 있는 유닛 수와 상태 */
  gaugeStates(): { id: EntityId; k: number; ready: boolean }[] {
    return [...this.units].filter(([, st]) => st.gauge).map(([id, st]) => ({ id, k: st.gauge!.k, ready: st.gauge!.ready }));
  }

  dropUnit(id: EntityId) {
    const st = this.units.get(id);
    if (!st) return;
    this.setBuff(st, st.root as THREE.Object3D, false);
    this.setRage(st, st.root as THREE.Object3D, false);
    this.removeGauge(st);
    this.units.delete(id);
  }

  /** BOULDER 격노: 몸 재질을 복제해 붉게 섞는다(재질 캐시는 모델끼리 공유라 직접 바꾸지 않는다) */
  private setRage(st: UnitState, root: THREE.Object3D, on: boolean) {
    if (on === !!st.tinted) return;
    if (on) {
      st.tinted = new Map();
      st.clones = [];
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.name === 'evolve-disc' || (m.material as THREE.Material).type === 'ShaderMaterial' || m.userData.evolveSkip) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const clones = mats.map((src) => {
          const c = src.clone();
          const cc = c as THREE.MeshToonMaterial;
          if (cc.color) cc.color.lerp(RAGE_TINT, 0.4);
          if (cc.emissive) {
            cc.emissive.copy(RAGE_EMISSIVE);
            cc.emissiveIntensity = 1;
          }
          return c;
        });
        st.tinted!.set(m, m.material);
        st.clones!.push(...clones);
        m.material = Array.isArray(m.material) ? clones : clones[0]!;
      });
    } else {
      for (const [m, orig] of st.tinted ?? []) m.material = orig;
      for (const c of st.clones ?? []) c.dispose();
      st.tinted = undefined;
      st.clones = undefined;
    }
  }

  /** ARCADE 영역 안 아군: 몸 재질을 복제해 살짝 보라색으로 섞는다(격노와 같은 방식, 재질 캐시는 공유라 직접 바꾸지 않는다) */
  private setBuff(st: UnitState, root: THREE.Object3D | undefined, on: boolean) {
    if (!root || on === !!st.buffed) return;
    if (on) {
      st.buffed = new Map();
      st.buffClones = [];
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.name === 'evolve-disc' || (m.material as THREE.Material).type === 'ShaderMaterial' || m.userData.evolveSkip) return;
        // 빛 재질(MeshBasicMaterial: 눈·화면·불빛)은 그대로 둔다
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        if (mats.some((x) => (x as THREE.Material).type === 'MeshBasicMaterial')) return;
        const clones = mats.map((src) => {
          const c = src.clone();
          const cc = c as THREE.MeshToonMaterial;
          if (cc.color) cc.color.lerp(BUFF_TINT, 0.32);
          if (cc.emissive) {
            cc.emissive.copy(BUFF_EMISSIVE);
            cc.emissiveIntensity = 1;
          }
          return c;
        });
        st.buffed!.set(m, m.material);
        st.buffClones!.push(...clones);
        m.material = Array.isArray(m.material) ? clones : clones[0]!;
      });
    } else {
      for (const [m, orig] of st.buffed ?? []) m.material = orig;
      for (const c of st.buffClones ?? []) c.dispose();
      st.buffed = undefined;
      st.buffClones = undefined;
    }
  }

  /** ORBIT 장전 표시: 머리 옆에 맥박치는 작은 빛 */
  private setReady(st: UnitState, root: THREE.Object3D, on: boolean) {
    if (on && !st.ready) {
      const mat = new THREE.SpriteMaterial({ map: this.glowTex, color: '#ffd27a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const s = new THREE.Sprite(mat);
      s.position.set(0.62, 1.75, 0);
      s.scale.set(0.5, 0.5, 1);
      root.add(s);
      st.ready = s;
    } else if (!on && st.ready) {
      st.ready.removeFromParent();
      (st.ready.material as THREE.Material).dispose();
      st.ready = undefined;
    }
  }

  /** 투사체마다 매 snapshot: PRISM 강화 탄 빛, ORBIT 강력 로켓을 더 크고 밝게. teamColor는 탄환 색 규칙(우리 파랑/상대 빨강) 색 */
  syncShot(obj: THREE.Object3D, p: Projectile, teamColor: string) {
    if (p.bouncedBoost && !obj.userData.evoGlow) {
      obj.userData.evoGlow = this.addGlow(obj, teamColor, 0.9, 0.55);
    }
    if (p.heavyRocket && !obj.userData.evoHeavy) {
      obj.userData.evoHeavy = true;
      obj.scale.multiplyScalar(1.5);
      this.addGlow(obj, teamColor, 1.1, 0.7);
    }
  }

  private addGlow(obj: THREE.Object3D, teamColor: string, size: number, opacity: number): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({ map: this.glowTex, color: lerpColor(teamColor, '#ffffff', 0.5), transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
    const s = new THREE.Sprite(mat);
    s.scale.set(size, size, 1);
    s.userData.base = size;
    s.userData.opacity = opacity;
    obj.add(s);
    const prev = obj.userData.dispose as (() => void) | undefined;
    obj.userData.dispose = () => {
      mat.dispose();
      prev?.();
    };
    this.glows.push(s);
    return s;
  }
  private readonly glows: THREE.Sprite[] = [];

  // ───────────── 사건 ─────────────

  onEvent(e: SimEvent, color: (id: EntityId) => string) {
    switch (e.type) {
      case 'fisterLand':
        this.crack(e.pos, e.radius);
        break;
      case 'speedBoost': {
        // 시작 순간 한 번 몸 아래로 작은 화살표 몇 개
        const p = this.posOf(e.unitId);
        if (p) for (let i = 0; i < 3; i++) this.upArrow(p.x + (i - 1) * 0.28, p.y);
        break;
      }
      case 'bounceBoost': {
        const p = this.posOf(e.targetId);
        if (p) {
          const c = lerpColor(color(e.unitId), '#ffffff', 0.55);
          this.flatRing(p, 0.2, 0.9, 0.3, c, 0.75, 0.5);
          this.sprite(this.glowTex, p.x, 0.8, p.y, 1.1, 1.1, 0.25, (k, s, m) => ((m.opacity = 0.9 * (1 - k)), s.scale.setScalar(1.1 + k * 0.5)), { color: c, additive: true });
        }
        break;
      }
      case 'levitate': {
        const st = this.stateOf(e.unitId);
        st.levUntil = e.endTick;
        const from = { x: e.from.x, y: e.from.y };
        this.flatRing(from, 0.3, 1.1, 0.4, EVOLVE_COLOR, 0.6);
        break;
      }
      case 'slow': {
        const st = this.stateOf(e.unitId);
        st.slowUntil = e.untilTick;
        const p = this.posOf(e.unitId);
        if (p) this.flatRing(p, 0.3, 0.9, 0.35, '#8fdcff', 0.7);
        break;
      }
      case 'shardScatter':
        this.swirl(e.pos, e.count, color(e.unitId));
        break;
      case 'evolveReload': {
        const p = this.posOf(e.unitId);
        if (p) {
          this.sprite(this.plusTex, p.x, 0.9, p.y, 0.26, 0.26, 0.5, (k, s, m) => ((s.position.y = 0.9 + k * 0.7), (m.opacity = 1 - k * k)), { color: '#ffe98a' });
          this.flatRing(p, 0.3, 0.75, 0.3, '#ffe98a', 0.6);
        }
        break;
      }
      case 'heavyRocketReady': {
        const p = this.posOf(e.unitId);
        if (p) {
          this.flatRing(p, 0.3, 1.3, 0.45, '#ffd27a', 0.7);
          this.sprite(this.glowTex, p.x, 1.3, p.y, 1.0, 1.0, 0.4, (k, s, m) => ((m.opacity = 0.9 * (1 - k)), s.scale.setScalar(1 + k * 0.6)), { color: '#ffd27a', additive: true });
        }
        break;
      }
      case 'heavyRocketBlast': {
        const pos = { x: e.pos.x, y: e.pos.y };
        const c = lerpColor(color(e.unitId), '#ffffff', 0.5);
        this.flatRing(pos, 0.3, e.radius * 1.6, 0.45, c, 0.85);
        this.flatRing(pos, 0.2, e.radius * 0.9, 0.3, '#fff3d0', 0.9, 0.08);
        this.sprite(this.glowTex, pos.x, 0.7, pos.y, 2.4, 2.4, 0.35, (k, s, m) => ((m.opacity = 0.85 * (1 - k)), s.scale.setScalar(2.4 + k * 1.2)), { color: c, additive: true });
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
          const sp = 1.8 + Math.random() * 1.2;
          this.sprite(this.glowTex, pos.x, 0.5, pos.y, 0.22, 0.22, 0.5, (k, s, m) => {
            s.position.set(pos.x + Math.cos(a) * sp * k, 0.5 + Math.sin(k * Math.PI) * 0.7, pos.y + Math.sin(a) * sp * k);
            m.opacity = 1 - k;
          }, { color: '#ffd9a0', additive: true });
        }
        this.shake(0.1, 0.2);
        break;
      }
      default:
        break;
    }
  }

  private stateOf(id: EntityId): UnitState {
    let st = this.units.get(id);
    if (!st) {
      st = { boostT: 0, bushT: 0, slowT: 0, levT: 0, slowUntil: 0, levUntil: 0, grizzle: false, bastion: false };
      this.units.set(id, st);
    }
    return st;
  }

  // ───────────── 개별 연출 ─────────────

  /** 발밑에서 작게 올라가는 주황 화살표(GRIZZLE) */
  private upArrow(x: number, z: number) {
    const jitter = (Math.random() - 0.5) * 0.18;
    this.sprite(this.arrowTex, x + jitter, 0.2, z + (Math.random() - 0.5) * 0.3, 0.13, 0.17, 0.6, (k, s, m) => {
      s.position.y = 0.2 + k * 0.95;
      m.opacity = k < 0.2 ? k / 0.2 : 1 - Math.max(0, (k - 0.55) / 0.45);
    }, { color: '#ffffff' });
  }

  /** FISTER 착지: 바닥이 살짝 갈라진다(어두운 금 + 옅은 흙먼지 고리) */
  private crack(pos: Vec2, radius: number) {
    const cracks = 7;
    const verts: number[] = [];
    const idx: number[] = [];
    const quad = (ax: number, az: number, bx: number, bz: number, w0: number, w1: number) => {
      const dx = bx - ax;
      const dz = bz - az;
      const l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l;
      const nz = dx / l;
      const b = verts.length / 3;
      verts.push(ax + nx * w0, 0, az + nz * w0, ax - nx * w0, 0, az - nz * w0, bx - nx * w1, 0, bz - nz * w1, bx + nx * w1, 0, bz + nz * w1);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    const seed = Math.random() * 6.28;
    for (let i = 0; i < cracks; i++) {
      let a = seed + (i / cracks) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      let x = 0;
      let z = 0;
      const len = radius * (0.95 + Math.random() * 0.7);
      const segs = 4;
      let w = 0.075;
      for (let s = 0; s < segs; s++) {
        const step = (len / segs) * (0.8 + Math.random() * 0.4);
        a += (Math.random() - 0.5) * 0.7;
        const nx = x + Math.cos(a) * step;
        const nz = z + Math.sin(a) * step;
        quad(x, z, nx, nz, w, w * 0.62);
        // 가끔 곁가지
        if (s === 1 && i % 2 === 0) {
          const ba = a + (Math.random() < 0.5 ? 0.9 : -0.9);
          quad(nx, nz, nx + Math.cos(ba) * step * 0.7, nz + Math.sin(ba) * step * 0.7, w * 0.55, 0.01);
        }
        x = nx;
        z = nz;
        w *= 0.62;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color: '#2b1a10', transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const glowMat = new THREE.MeshBasicMaterial({ color: '#ffb25a', transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const g = new THREE.Group();
    const glow = new THREE.Mesh(geo, glowMat);
    glow.scale.set(1.35, 1, 1.35);
    glow.position.y = 0.031;
    glow.renderOrder = 1;
    const dark = new THREE.Mesh(geo, mat);
    dark.position.y = 0.036;
    dark.renderOrder = 2;
    g.add(glow, dark);
    g.position.set(pos.x, 0, pos.y);
    this.add(g, 1.5, (k) => {
      const grow = Math.min(1, k / 0.12);
      g.scale.set(0.35 + 0.65 * grow, 1, 0.35 + 0.65 * grow);
      const fade = k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
      mat.opacity = 0.8 * fade;
      glowMat.opacity = 0.7 * fade * Math.max(0, 1 - k * 2.2);
    }, () => (geo.dispose(), mat.dispose(), glowMat.dispose()));
    this.flatRing(pos, radius * 0.4, radius * 1.15, 0.4, '#d8c49a', 0.55);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + seed;
      this.sprite(this.glowTex, pos.x, 0.12, pos.y, 0.34, 0.34, 0.6, (k, s, m) => {
        s.position.set(pos.x + Math.cos(a) * radius * (0.5 + k * 0.7), 0.12 + k * 0.3, pos.y + Math.sin(a) * radius * (0.5 + k * 0.7));
        m.opacity = 0.55 * (1 - k);
      }, { color: '#cdb98f' });
    }
    this.shake(0.08, 0.16);
  }

  /** SHARD 소용돌이 파편: 시계 방향으로 돌며 퍼져 사라지는 하얀 조각 */
  private swirl(pos: Vec2, count: number, teamColor: string) {
    const c = lerpColor(teamColor, '#ffffff', 0.7);
    const n = Math.max(3, count);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      this.sprite(this.glowTex, pos.x, 0.5, pos.y, 0.26, 0.26, 0.5, (k, s, m) => {
        const a = a0 + k * 1.6;
        const r = 0.25 + k * 1.5;
        s.position.set(pos.x + Math.cos(a) * r, 0.5, pos.y + Math.sin(a) * r);
        m.opacity = 0.9 * (1 - k);
      }, { color: c, additive: true });
    }
    this.flatRing(pos, 0.2, 1.2, 0.35, c, 0.5);
  }

  // ───────────── 매 프레임 ─────────────

  frame(dt: number, t: number) {
    // 상태 기반 입자: GRIZZLE 화살표 / BASTION + / 둔화 화살표 / 부양 반짝임
    for (const [id, st] of this.units) {
      const root = st.root;
      if (!root || !root.visible) continue;
      const x = root.position.x;
      const z = root.position.z;
      if (st.grizzle) {
        st.boostT -= dt;
        if (st.boostT <= 0) {
          st.boostT = 0.14;
          this.upArrow(x, z);
        }
      }
      if (st.bastion) {
        st.bushT -= dt;
        if (st.bushT <= 0) {
          st.bushT = 0.5;
          const ox = (Math.random() - 0.5) * 0.7;
          const oz = (Math.random() - 0.5) * 0.7;
          this.sprite(this.plusTex, x + ox, 0.4, z + oz, 0.16, 0.16, 0.8, (k, s, m) => ((s.position.y = 0.4 + k * 0.9), (m.opacity = 0.85 * (1 - k))), { color: '#ffffff' });
        }
      }
      if (st.slowUntil > this.tick) {
        st.slowT -= dt;
        if (st.slowT <= 0) {
          st.slowT = 0.3;
          this.sprite(this.downTex, x + (Math.random() - 0.5) * 0.4, 1.5, z + (Math.random() - 0.5) * 0.3, 0.13, 0.17, 0.55, (k, s, m) => ((s.position.y = 1.5 - k * 0.9), (m.opacity = 1 - k * k)), { color: '#ffffff' });
        }
      }
      if (st.levUntil > this.tick) {
        st.levT -= dt;
        if (st.levT <= 0) {
          st.levT = 0.09;
          this.sprite(this.glowTex, x + (Math.random() - 0.5) * 0.8, root.position.y + 0.1, z + (Math.random() - 0.5) * 0.8, 0.22, 0.22, 0.5, (k, _s, m) => (m.opacity = 0.7 * (1 - k)), { color: EVOLVE_COLOR, additive: true });
        }
      }
      if (st.gauge) {
        const g = st.gauge;
        if (g.ready) {
          const pl = 0.5 + 0.5 * Math.sin(t * 8 + id);
          g.arcMat.color.set('#ffd27a');
          g.arcMat.opacity = 0.7 + 0.3 * pl;
          g.group.scale.setScalar(1 + 0.05 * pl);
          g.trackMat.opacity = 0.2;
        } else {
          g.arcMat.color.set('#ffb347');
          g.arcMat.opacity = 0.75;
          g.group.scale.setScalar(1);
          g.trackMat.opacity = 0.35;
        }
      }
      if (st.ready) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 6 + id);
        st.ready.scale.setScalar(0.42 + 0.14 * pulse);
        (st.ready.material as THREE.SpriteMaterial).opacity = 0.65 + 0.3 * pulse;
      }
    }
    // PRISM 강화 탄 / ORBIT 강력 로켓의 빛은 살짝 숨 쉰다
    for (let i = this.glows.length - 1; i >= 0; i--) {
      const s = this.glows[i]!;
      if (!s.parent) {
        this.glows.splice(i, 1);
        continue;
      }
      const base = s.userData.base as number;
      s.scale.setScalar(base * (0.92 + 0.12 * Math.sin(t * 14 + i)));
    }
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]!;
      p.age += dt;
      const k = Math.min(1, p.age / p.dur);
      p.step(k);
      if (k >= 1) {
        p.dispose();
        this.parts.splice(i, 1);
      }
    }
  }

  dispose() {
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    for (const [id] of this.units) this.dropUnit(id);
    this.discGeo.dispose();
    this.rimGeo.dispose();
    this.discMat.dispose();
    this.rimMat.dispose();
    for (const t of [this.arrowTex, this.downTex, this.plusTex, this.glowTex]) t.dispose();
  }
}
