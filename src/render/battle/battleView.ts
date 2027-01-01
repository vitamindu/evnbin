import { gustFront } from '../../game/gust';
import { bounceWallRadius, traceBouncePath } from '../../game/bouncePath';
import * as THREE from 'three';
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '../../config';
import { getFighter } from '../../data/fighters';
import { EVOLUTION_ABILITY } from '../../data/evolution';
import { getSkin, type SkinEffects } from '../../data/skins';
import { ThunderFx } from './thunderFx';
import { EmberFx } from './emberFx';
import type { Zone, Projectile, EntityId, Fighter, SimEvent, SimView, Team, Unit, Vec2 } from '../../game/types';
import { Tile, sweepCircle, type Grid } from '../../game/world';
import { angleDiff } from '../../game/geom';
import { isVisibleTo } from '../../game/visibility';
import { buildFighterModel, wearStolenCrown, type FighterModel } from '../fighterModel';
import { addStandardLights, toon } from '../toon';
import { MapRenderer } from '../world/mapRenderer';
import { buildDummyModel, type DummyModel } from './dummyModel';
import { ChainLine, ChainSprite, burstTexture, type ChainPath } from './chainFx';
import { ELEMENT_COLOR, KariaFx } from './kariaFx';
import { NewFighterFx, type FirePool, type LobFx } from './newFighterFx';
import { NewFighterFx3 } from './newFighterFx3';
import { SnareFx, ARROW_HIT_R, ARROW_TIP } from './snareFx';
import { MiteFx } from './miteFx';
import { ArcadeFx } from './arcadeFx';
import { VelikaFx, type VelikaAimState } from './velikaFx';
import { EvolveFx } from './evolveFx';
import { WorkshopFx } from './workshopFx';
import { ThroneFx } from './throneFx';
import { KitchenFx, type BottleKind } from './kitchenFx';
import { attackDefOf, rageStacks } from '../../game/evolution';
import { TroupeFx } from './troupeFx';
import { nextPrev } from './tickInterp';
import { Sim, absorbElement, probeHook } from '../../game/sim';
import { BALL_FRICTION, BALL_KICK_SPEED, BALL_POWER_KICK_SPEED, BALL_STOP_SPEED, CHAIN_HAND_SPREAD, CHAIN_SLAM_MIN_DIST, LOB_MIN_DIST, PROJECTILE_RADIUS, ZONE_MIN_DIST } from '../../game/rules';

/**
 * 전투 화면의 3D 표현. Lead 담당.
 * 시뮬레이션(평면 x, y)을 3D(x, 0, z=y)로 옮겨 그린다. 틱 사이는 보간한다.
 */

const MODEL_SCALE = 0.85;
/** 발밑 팀 표시 원: 나 / 아군 / 적 */
const TEAM_RING = { me: '#3ec8ff', ally: '#4f8bff', enemy: '#ff4f5e' };
const CAM_PITCH = THREE.MathUtils.degToRad(56);
const CAM_DIST = 17;
const LOB_HEIGHT = 2.6;

interface UnitVisual {
  /** KINGER가 변신한 모습(모델을 다시 만들지 판단) */
  morphId?: Fighter['fighterId'];
  unit: Unit;
  model: FighterModel | DummyModel;
  prev: Vec2;
  curr: Vec2;
  facingPrev: number;
  facingCurr: number;
  hidden: boolean;
  /** 물 위 돌진 뒤 땅으로 옮겨질 때(dashTeleport): 보간 위치에 더하는 오프셋이 0.25초 동안 줄어들며 옆으로 미끄러진다 */
  glide?: { dx: number; dy: number; age: number };
}

/** BOULDER 물 위 이동 연출 시간(초) */
const GLIDE_SEC = 0.25;
/** SIZZLE 불길 부채꼴을 나누는 방향 수(벽에서 끊기는 모양) */
const FLAME_RAYS = 13;

interface ShotVisual {
  /** WorkshopFx가 만든 투사체(매 프레임 animateShot) */
  shop?: true;
  /** BAIT 낚싯바늘: 쏜 사람 손에서 바늘까지 줄을 그린다 */
  ropeOf?: EntityId;
  ropeColor?: string;
  obj: THREE.Group;
  prev: Vec2;
  curr: Vec2;
  /** 사슬 투사체(Chainer E·R): 쏜 사람 손에서 탄 머리까지 이어지는 사슬 */
  chain?: ChainPath;
  ownerId?: EntityId;
  /** 바닥에서 띄운 높이(기본 0.6). KARIA 링 탄은 반지름이 커서 더 띄운다 */
  lift?: number;
  /** ORBIT 로켓: 연기 꼬리를 내는 탄 */
  rocket?: { last: Vec2 | null };
  /** ORBIT ZEUS 번개창(rocket과 같이 켜진다): 연기 대신 번쩍임 꼬리, 번개 줄기를 계속 다시 굴린다 */
  thunder?: true;
  /** VOLLEY HIGH NOON 불꽃탄: 날아가며 불티를 흩날린다(진행 방향·팀 색·궁극기 여부를 기억) */
  ember?: { last: Vec2 | null; dir: number; color: string; big: boolean };
  /** TOTEM 기본 공격: 일직선 이끼 충격파(띠 길이는 지나온 거리, 이끼 먼지는 지나온 길을 따라) */
  moss?: { origin: Vec2; last: Vec2 | null };
  /** SPARK 전기 구슬 탄(포탑 탄은 small): 날아가며 불꽃이 지나온 길에 남는다 */
  orb?: { last: Vec2 | null; color: string; small: boolean };
  /** TUNER 치유파(fan 투사체): 시전 지점 origin 기준으로 반지름 = 파면까지의 거리인 초록 부채꼴을 그린다 */
  fan?: { origin: Vec2; range: number };
}

/** 투사체 몸통 색(카툰 명암을 받는다). 빛 테두리·꼬리는 이 색을 흰색 쪽으로 섞은 밝은 색 */
const SHOT_COLOR: Record<string, string> = {
  rivet: '#ee5a00',
  volley: '#1554e0',
  boulder: '#4d5270',
  hinako: '#ec2a7c',
  dummy: '#cf1d2c',
  /** 우리 팀 탄환(캐릭터와 상관없이) */
  ally: '#1e63f0',
  /** 상대 팀 탄환(캐릭터와 상관없이) */
  enemy: '#e01b2b',
};

/** 가로(u) 방향으로 앞→뒤 투명해지고, 세로(v) 가장자리가 부드러운 꼬리 텍스처 */
function trailTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = Math.abs(y / (h - 1) - 0.5) * 2; // 0 가운데 ~ 1 가장자리
    const edge = Math.max(0, 1 - v * v);
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1); // 0 탄 쪽 ~ 1 꼬리 끝
      const a = Math.pow(1 - u, 1.6) * edge;
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 부드러운 원형 그림자 텍스처 */
function softDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

/** 앞(x=0)에서 뒤(x=-len)로 가늘어지는 평평한 꼬리 띠(XZ 평면) */
function trailGeometry(len: number, w0: number, w1: number): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([0, 0, -w0 / 2, 0, 0, w0 / 2, -len, 0, -w1 / 2, -len, 0, w1 / 2]);
  const uv = new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  return geo;
}

interface Effect {
  obj: THREE.Object3D;
  age: number;
  dur: number;
  step(k: number): void;
  dispose(): void;
}

/** 조준 표시: 누구의 어떤 공격을 어느 방향으로 (aim 길이 0~1 = 사거리 비율) */
/** 잠깐 보여 주는 탄: 최소 비행 거리(타일)와 시간(틱) */
const GHOST_MIN_DIST = 2;
const GHOST_TICKS = 6;

export interface AimSpec {
  unitId: EntityId;
  /** skill: KARIA 스킬(W·E) 조준 — 도형은 KariaFx가 그린다 */
  which: 'attack' | 'super' | 'skill';
  aim: Vec2;
  superSourceId?: Fighter['fighterId'];
  range?: number;
  /** line: 길이가 그때그때 달라지는 일자(KINGER 영혼 사출, MASQUE 저격·궁극기 한 발) */
  kindOverride?: 'dash' | 'chain' | 'melee' | 'line';
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
function lerpAngle(a: number, b: number, k: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
/** 평면 각도 → 모델 y 회전(모델 정면 +z) */
/** SPARK 포탑(ownerId가 있는 turret 더미). 연습장 turret 더미는 false */
const isSentry = (u: Unit) => u.type === 'dummy' && u.behavior === 'turret' && u.ownerId !== undefined;
const yawOf = (facing: number) => Math.PI / 2 - facing;

export class BattleView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 1, 0.5, 200);
  private readonly grid: Grid;
  private readonly map: MapRenderer;
  private readonly units = new Map<EntityId, UnitVisual>();
  private readonly shots = new Map<EntityId, ShotVisual>();
  private readonly lobs = new Map<EntityId, { shell: THREE.Mesh; marker: THREE.Mesh; from: Vec2; to: Vec2; start: number; end: number; land?: number; slam?: boolean; chains?: ChainPath[]; ownerId?: EntityId; color?: string; radius?: number; flask?: boolean; /** BLOT 잉크: 붙은 적(stuck)을 따라다닌다 */ ink?: { color: string; radius: number }; stuck?: EntityId; fx?: LobFx }>();
  private readonly nfx: NewFighterFx;
  /** TUNER·BASTION·SPARK 이펙트 */
  private readonly nfx3: NewFighterFx3;
  /** SNARE 화살·덫 이펙트 */
  private readonly snare: SnareFx;
  /** VELIKA 갈고리·잔상·베기·치명타·구속 영역·조준 표시 */
  private readonly velika: VelikaFx;
  /** MITE 접촉 폭탄·머리 폭발 이펙트 */
  private readonly mite: MiteFx;
  /** TREMOR·KILN·BELLOWS·BEACON·COG 투사체·이펙트·조준 도형 */
  private readonly shop: WorkshopFx;
  /** SIZZLE·DOZE·HIVE·KETTLE·RALLY 이펙트 */
  private readonly kitchen: KitchenFx;
  /** SKID·GAVEL·BLOT·BAIT·FOLIO 이펙트 */
  private readonly troupe: TroupeFx;
  /** KINGER·MASQUE 이펙트 */
  private readonly throne: ThroneFx;
  /** 흙구슬·등불 새 투사체 id → 터질 때 이펙트 */
  private readonly burstShots = new Map<EntityId, { kind: 'clay' | 'bird'; color: string }>();
  /** ARCADE 빛줄기·기계 영역 이펙트 */
  private readonly arcade: ArcadeFx;
  /** ARCADE 빛줄기 탄 id → 팀 색(끝나는 자리 이펙트에 쓴다) */
  private readonly beamShots = new Map<EntityId, string>();
  /** SNARE 화살 탄 id → 팀 색(끝나는 자리 이펙트에 쓴다) */
  /** E2 돌진 잔상: 돌진이 끝나면 실제 멈춘 위치까지만 그린다 */
  private readonly pendingDash = new Map<EntityId, { from: Vec2; to: Vec2; locked: boolean; startTick: number }>();
  private readonly arrowShots = new Map<EntityId, string>();
  /** 덫 id → 소유 팀(폭발 사건이 올 때는 덫이 이미 목록에서 지워져서 따로 기억한다) */
  private readonly trapTeam = new Map<EntityId, Team>();
  /** 진화 표시(연보라 원·GRIZZLE 화살표·FISTER 금·PRISM 빛 등, docs/14) */
  private readonly evo: EvolveFx;
  /** SPARK 전기 구슬 탄: 탄 id → 팀 색·포탑 탄 여부(projectileEnd에서 터지는 모양을 정한다) */
  private readonly orbShots = new Map<EntityId, { color: string; small: boolean }>();
  /** BASTION 방패 3연타: 유닛별 지금 몇 번째 타인지 */
  private readonly jabs = new Map<EntityId, { n: number; tick: number }>();
  /** ORBIT ZEUS 스킨의 번개 테마 이펙트(번개창·전기장·번개 폭발·번개 불꽃) */
  private readonly thunder: ThunderFx;
  private readonly thunderShots = new Map<EntityId, string>();
  /** VOLLEY HIGH NOON 스킨의 불꽃 테마 이펙트(불꽃탄·총구 불꽃·화약 연기·피격 불티) */
  private readonly ember: EmberFx;
  private readonly emberShots = new Map<EntityId, { color: string; big: boolean }>();
  /** 로켓 탄 id → 팀 색(폭발 때 쓴다) */
  private readonly rocketShots = new Map<EntityId, string>();
  /** 이끼 충격파 탄 id → 팀 색·진행 방향(끝나는 자리 이펙트에 쓴다) */
  private readonly mossShots = new Map<EntityId, { color: string; dir: number }>();
  /** ALEMBIC·ORBIT 특수 폭발(터질 때 일반 링 대신 전용 폭발을 그린다): 위치 → 종류 */
  private readonly blastQueue: { x: number; y: number; kind: 'flask' | 'strike' | 'clay' | 'bird' | 'ink' | BottleKind; /** BLOT 잉크의 폭발 반지름(붙은 적을 따라 움직여 위치를 느슨하게 찾는다) */ ink?: number; color: string; big: boolean; age: number; thunder?: boolean }[] = [];
  private readonly firePools = new Map<EntityId, FirePool>();
  private readonly chainMats = new Map<string, THREE.MeshBasicMaterial>();
  private effects: Effect[] = [];
  private readonly shotGeo = new THREE.SphereGeometry(0.22, 14, 10);
  private readonly discMats = new Map<string, { fill: THREE.MeshBasicMaterial; rim: THREE.MeshBasicMaterial }>();
  private readonly shotKits = new Map<string, { core: THREE.BufferGeometry; halo: THREE.BufferGeometry; trail: THREE.BufferGeometry; shadow: THREE.BufferGeometry; r: number }>();
  private readonly flintKits = new Map<string, { core: THREE.BufferGeometry; shell: THREE.BufferGeometry; halo: THREE.BufferGeometry; trail: THREE.BufferGeometry; shadow: THREE.BufferGeometry; ring?: THREE.BufferGeometry }>();
  private readonly trailTex = trailTexture();
  private readonly dotTex = softDotTexture();
  private readonly shadowMat = new THREE.MeshBasicMaterial({ color: '#000000', map: this.dotTex, transparent: true, opacity: 0.32, depthWrite: false });
  private readonly glowMats = new Map<string, { halo: THREE.MeshBasicMaterial; trail: THREE.MeshBasicMaterial }>();
  private dustTimer = 0;
  /** 지대(SHARD 서리 지대 등): 서리 원판 + 팀 색 테두리 */
  private readonly zones = new Map<EntityId, THREE.Group>();
  /** 크리스탈 러시: 바닥의 크리스탈(오리지널 디자인: 깎인 보석 + 바닥 빛 고리) */
  private readonly crystals = new Map<EntityId, THREE.Group>();
  /** 파이터 볼의 공(모델, 이전/현재 위치, 들고 있는 사람) */
  private ballView: { root: THREE.Group; prev: Vec2; curr: Vec2; carrierId: EntityId | null; spin: number } | null = null;
  private readonly crystalGeo = new THREE.OctahedronGeometry(0.32, 0).scale(0.8, 1.25, 0.8);
  private readonly crystalMat = new THREE.MeshToonMaterial({ color: '#b46cff', emissive: new THREE.Color('#5a1fa8'), emissiveIntensity: 0.5 });
  private readonly crystalRingGeo = new THREE.RingGeometry(0.28, 0.4, 28).rotateX(-Math.PI / 2);
  private readonly crystalRingMat = new THREE.MeshBasicMaterial({ color: '#e2c6ff', transparent: true, opacity: 0.6, depthWrite: false });
  private readonly camTarget = new THREE.Vector3();
  private camInit = false;
  private w = 1;
  private h = 1;
  private simTick = 0;
  private aim: AimSpec | null = null;
  private readonly aimRoot = new THREE.Group();
  private readonly aimShapes = new Map<string, THREE.Object3D>();
  private readonly bounceAimGroup = new THREE.Group();
  private readonly bounceSegGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
  private readonly bounceJointGeo = new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2);
  private readonly bounceDotGeo = new THREE.RingGeometry(0.32, 0.48, 20).rotateX(-Math.PI / 2);
  private readonly bounceSegMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide });
  private readonly bounceDotMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
  private readonly bounceSegs: THREE.Mesh[] = [];
  private readonly bounceJoints: THREE.Mesh[] = [];
  private readonly bounceDots: THREE.Mesh[] = [];
  private readonly ballAimGroup = new THREE.Group();
  private readonly ballAimLineGeo = new THREE.PlaneGeometry(1, 0.12).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
  private readonly ballAimLineMat = new THREE.MeshBasicMaterial({ color: '#79e8ff', transparent: true, opacity: 0.68, depthWrite: false, side: THREE.DoubleSide });
  private readonly ballAimEndGeo = new THREE.RingGeometry(0.2, 0.28, 24).rotateX(-Math.PI / 2);
  private readonly ballAimEndMat = new THREE.MeshBasicMaterial({ color: '#79e8ff', transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  private readonly ballAimDotGeo = new THREE.CircleGeometry(0.055, 8).rotateX(-Math.PI / 2);
  private readonly ballAimDots: THREE.Mesh[] = [];
  private readonly ballAimDotMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  private readonly ballHaloGeo = new THREE.TorusGeometry(0.53, 0.055, 8, 32);
  private readonly ballHaloMat = new THREE.MeshBasicMaterial({ color: '#ffe14d', transparent: true, opacity: 0.9, depthWrite: false });
  private readonly raycaster = new THREE.Raycaster();
  /** KARIA 전용 이펙트·조준 표시 */
  private readonly karia: KariaFx;
  private lastSim: SimView | null = null;
  private ghosts: { shot: Projectile; step: Vec2; left: number }[] = [];
  private shakeAmp = 0;
  private shakeLeft = 0;
  private shakeDur = 1;
  readonly followId: EntityId;
  /** 보는 사람의 팀(발밑 원·탄환 색 기준) */
  private myTeam: Team = 0;
  /**
   * 시점 고정(docs/08 §5): 내 팀이 항상 화면 아래쪽에 보이게 한다.
   * 내 팀 출발 지점이 맵 위쪽(z가 작은 쪽)이면 카메라를 맵 중심 기준 yaw π 돌려 세계를 180° 뒤집어 본다.
   * true면 화면 오른쪽 = 세계 -x, 화면 아래 = 세계 -z. 입력(스틱·키보드·조준)은 `screenToWorld`로 바꿔서 sim에 넣는다.
   */
  readonly flipped: boolean;

  /** 유닛이 입은 스킨(세션이 첫 snapshot 전에 정한다) */
  skinOf: (id: EntityId) => string | undefined = () => undefined;

  /** viewerTeam: 보는 사람의 팀(바닥 출발 지점 색. 발밑 원·탄환은 sim에서 다시 읽는다) */
  constructor(grid: Grid, followId: EntityId, viewerTeam: Team = 0) {
    this.myTeam = viewerTeam;
    this.grid = grid;
    this.followId = followId;
    const mySpawns = grid.teamSpawns[viewerTeam] ?? [];
    this.flipped = mySpawns.length > 0 && mySpawns.reduce((a, p) => a + p.y, 0) / mySpawns.length < grid.height / 2;
    this.scene.background = new THREE.Color(grid.theme === 'neon' ? '#0b0a22' : '#1c2a52');
    addStandardLights(this.scene);
    // 조명도 같이 돌려서 그림자·음영 방향이 화면 기준으로 같게 보이게 한다
    if (this.flipped) this.scene.traverse((o) => { if ((o as THREE.DirectionalLight).isDirectionalLight) { o.position.x *= -1; o.position.z *= -1; } });
    this.map = new MapRenderer(grid, viewerTeam);
    const line = new THREE.Mesh(this.ballAimLineGeo, this.ballAimLineMat);
    line.position.y = 0.09;
    line.renderOrder = 5;
    const end = new THREE.Mesh(this.ballAimEndGeo, this.ballAimEndMat);
    end.name = 'ball-aim-end';
    end.position.y = 0.1;
    end.renderOrder = 6;
    this.ballAimGroup.add(line, end);
    for (let i = 0; i < 14; i++) {
      const dot = new THREE.Mesh(this.ballAimDotGeo, this.ballAimDotMat);
      dot.position.y = 0.11;
      dot.renderOrder = 7;
      this.ballAimDots.push(dot);
      this.ballAimGroup.add(dot);
    }
    this.ballAimGroup.visible = false;
    for (let i = 0; i < 16; i++) {
      const seg = new THREE.Mesh(this.bounceSegGeo, this.bounceSegMat);
      seg.visible = false;
      this.bounceSegs.push(seg);
      this.bounceAimGroup.add(seg);
    }
    for (let i = 0; i < 15; i++) {
      const joint = new THREE.Mesh(this.bounceJointGeo, this.bounceSegMat);
      joint.visible = false;
      this.bounceJoints.push(joint);
      const bdot = new THREE.Mesh(this.bounceDotGeo, this.bounceDotMat);
      bdot.visible = false;
      this.bounceDots.push(bdot);
      this.bounceAimGroup.add(joint, bdot);
    }
    this.bounceAimGroup.visible = false;
    this.aimRoot.add(this.ballAimGroup, this.bounceAimGroup);
    this.scene.add(this.map.object, this.aimRoot);
    this.karia = new KariaFx(this.scene, this.trailTex, (o, d, st, x) => this.addEffect(o, d, st, x), (a, d) => this.shakeCamera(a, d));
    this.aimRoot.add(this.karia.aimGroup);
    this.nfx = new NewFighterFx(this.scene);
    this.nfx3 = new NewFighterFx3(this.scene);
    this.nfx3.flipped = this.flipped;
    this.snare = new SnareFx(this.scene);
    this.velika = new VelikaFx(this.scene, (a, d) => this.shakeCamera(a, d));
    this.mite = new MiteFx(this.scene, (a, d) => this.shakeCamera(a, d));
    this.arcade = new ArcadeFx(this.scene);
    this.shop = new WorkshopFx(this.scene, (a, d) => this.shakeCamera(a, d));
    this.kitchen = new KitchenFx(this.scene);
    this.troupe = new TroupeFx(this.scene);
    this.throne = new ThroneFx(this.scene, (a, d) => this.shakeCamera(a, d));
    this.aimRoot.add(this.velika.aimGroup);
    this.evo = new EvolveFx(this.scene, (id) => { const r = this.units.get(id)?.model.root.position; return r ? { x: r.x, y: r.z } : undefined; }, (a, d) => this.shakeCamera(a, d));
    this.thunder = new ThunderFx(this.scene);
    this.ember = new EmberFx(this.scene);
  }

  /** 화면 흔들림(벽 윤곽 폭발 등): amp 타일, dur 초에 걸쳐 약해진다 */
  private shakeCamera(amp: number, dur: number) {
    this.shakeAmp = amp;
    this.shakeLeft = dur;
    this.shakeDur = dur;
  }

  resize(w: number, h: number) {
    this.w = w;
    this.h = h;
  }

  // ───────────── 시뮬레이션 → 화면 ─────────────

  /** 시뮬레이션이 한 틱 진행한 직후 호출: 이전/현재 상태를 기록한다 */
  snapshot(sim: SimView) {
    this.simTick = sim.tick;
    this.lastSim = sim;
    // 내 팀은 sim에서 바로 읽는다(위쪽 팀이면 내 모델이 팀원보다 늦게 만들어진다)
    this.myTeam = sim.getUnit(this.followId)?.team ?? this.myTeam;
    const seen = new Set<EntityId>();
    for (const u of sim.units) {
      seen.add(u.id);
      let v = this.units.get(u.id);
      if (!v) {
        const model = this.buildUnitModel(u);
        v = { unit: u, model, prev: { ...u.pos }, curr: { ...u.pos }, facingPrev: u.facing, facingCurr: u.facing, hidden: false };
        this.units.set(u.id, v);
      }
      const shape = u.type === 'fighter' ? u.morph?.id : undefined;
      if (shape !== v.morphId) {
        // KINGER 변신: 모델에 붙은 표시들을 떼고 새 모델로 갈아 끼운다
        this.nfx3.dropUnit(u.id);
        this.evo.dropUnit(u.id);
        this.arcade.dropUnit(u.id);
        (v.model.root.userData.disposeCrown as (() => void) | undefined)?.();
        v.model.dispose();
        v.model = this.buildUnitModel(u);
        v.model.root.position.set(v.curr.x, 0, v.curr.y);
        v.morphId = shape;
      }
      v.unit = this.lookOf(u);
      // 순간이동(부활 등)은 보간하지 않는다
      v.prev = nextPrev(v.curr, u.pos);
      v.curr = { ...u.pos };
      v.facingPrev = v.facingCurr;
      v.facingCurr = u.facing;
      v.model.setMoving(u.type === 'fighter' ? u.moving : u.behavior === 'golem' || u.behavior === 'head' || u.behavior === 'drone' || u.behavior === 'cup' ? Math.hypot(u.pos.x - v.prev.x, u.pos.y - v.prev.y) > 0.01 : false);
      v.hidden = !u.alive || this.hiddenFromViewer(sim, u);
      if (u.type === 'fighter') this.syncHaste(u, v.model.root, sim.tick);
      if (u.type === 'fighter') {
        this.evo.syncUnit(u, v.model.root, sim.tick);
        // MITE: 궁극기 머리가 날아가 있는 동안 머리 없는 몸 / ARCADE 진화: 영역 안 이동 속도 증가 화살표
        (v.model as FighterModel).setHeadless?.(!!u.headless && u.alive);
        this.arcade.syncSpeed(u.id, v.model.root, u.alive && !!u.arcadeSpeed);
        // BASTION 방패 상태(받는 피해 감소 중): 몸 주위 육각 오라. 오라가 이미 있으면 꺼질 때까지 계속 맞춘다
        const guarded = u.alive && (u.damageReduceUntilTick ?? 0) > sim.tick;
        if (guarded || this.nfx3.hasAura(u.id)) {
          this.nfx3.syncGuard(u.id, v.model.root, guarded, ((u.damageReduceUntilTick ?? 0) - sim.tick) / 30, this.shotColor(u));
        }
        this.karia.syncUnit(v.model.root, {
          ...(u.element ? { element: u.element } : {}),
          rooted: (u.rootedUntilTick ?? 0) > sim.tick && u.alive,
          ghost: (u.stealthUntilTick ?? 0) > sim.tick && u.alive,
          hidden: v.hidden,
        });
      }
    }
    for (const [id, v] of this.units) {
      if (!seen.has(id)) {
        this.nfx3.dropUnit(id);
        this.evo.dropUnit(id);
        this.arcade.dropUnit(id);
        this.shop.syncTremor(id, v.curr, null, false, '#ffffff', 0, false);
        v.model.dispose();
        this.units.delete(id);
      }
    }

    this.karia.syncShockwaves(sim.shockwaves ?? []);
    const shotSeen = new Set<EntityId>();
    for (const p of this.withGhostShots(sim.projectiles)) {
      shotSeen.add(p.id);
      let s = this.shots.get(p.id);
      if (!s) {
        const owner = this.lookOf(sim.getUnit(p.ownerId));
        const isChainShot = !!(p.chainSkill || p.stealsSuper);
        const fxSuper = p.isSuper ? this.skinFx(p.ownerId)?.superShot : undefined;
        const skinChain = isChainShot && !!this.skinFx(p.ownerId)?.chain;
        // KARIA Q: 세로로 선 속 빈 링. 원소가 있으면 원소 색(탄환 색 규칙의 예외), 없으면 팀 색
        const ringShot = !p.isSuper && owner?.type === 'fighter' && !!getFighter(owner.fighterId).elementKit;
        // ORBIT 기본 공격: 길쭉한 로켓(팀 색 몸통 + 연기 꼬리). 탄환 색 규칙은 그대로 우리 파랑 / 상대 빨강
        const isRocket = !p.isSuper && owner?.type === 'fighter' && owner.fighterId === 'orbit';
        // TOTEM 기본 공격: 일직선 관통 이끼 충격파(긴 띠 + 파편, 가장자리만 팀 색)
        const isMoss = !p.isSuper && owner?.type === 'fighter' && owner.fighterId === 'totem';
        // SPARK 기본 공격·포탑(ownerId가 있는 turret 더미) 탄: 전기 구슬(팀 색 껍데기 + 흰 코어)
        const sentryShot = owner?.type === 'dummy' && isSentry(owner);
        // SNARE 기본 공격: 가늘고 긴 화살(막대 + 촉 + 깃, 팀 색)
        const isArrow = !p.isSuper && owner?.type === 'fighter' && owner.fighterId === 'snare';
        const isOrb = !p.isSuper && ((owner?.type === 'fighter' && owner.fighterId === 'spark') || sentryShot);
        // ARCADE 평타: 가는 빛줄기(Projectile.length·roll, 파랑 → 보라 그라데이션을 팀 색으로)
        const isBeam = p.length !== undefined && !p.isSuper;
        // 넓은 탄(REAPER 궁극기, TOTEM 충격파 등): 맞히는 지름과 똑같은 원판 하나가 날아간다(너무 커 보이지 않게)
        const isFan = !!p.fan;
        const isDisc = !isFan && !isBeam && !ringShot && !isRocket && !isOrb && !isArrow && !isChainShot && !fxSuper && p.radius > 0.4;
        // ZEUS 스킨: 로켓 대신 번개창(색은 같은 팀 색 규칙)
        const isSpear = isRocket && this.skinFx(p.ownerId)?.theme === 'thunder';
        // VOLLEY HIGH NOON 스킨: 불꽃탄(기본·궁극기 모두, 색은 같은 팀 색 규칙)
        const isEmber = owner?.type === 'fighter' && owner.fighterId === 'volley' && this.skinFx(p.ownerId)?.theme === 'ember';
        // FLINT 평타: 날카로운 부싯돌 불똥 쐐기 탄(달궈진 탄은 과열 링 추가, 팀 색 규칙 준수)
        const isFlint = !p.isSuper && !p.wobble && owner?.type === 'fighter' && owner.fighterId === 'flint';
        const ownerFighter = owner?.type === 'fighter' ? owner.fighterId : undefined;
        const own = this.throne.buildShot(p, this.shotColor(owner), ownerFighter) ?? this.troupe.buildShot(p, this.shotColor(owner), ownerFighter) ?? this.kitchen.buildShot(p, this.shotColor(owner), ownerFighter) ?? this.shop.buildShot(p, this.shotColor(owner), ownerFighter);
        if (own && (p.clay || p.bird)) this.burstShots.set(p.id, { kind: p.bird ? 'bird' : 'clay', color: this.shotColor(owner) });
        const obj = own
          ? own.obj
          : p.boomerang
          ? this.buildPick(this.shotColor(owner))
          : p.fragment || p.bill
          ? this.buildFragment(this.shotColor(owner))
          : isFan
          ? this.nfx3.buildFan(p.fan!.spreadDeg)
          : isEmber
          ? this.ember.buildBullet(this.shotColor(owner), !!p.isSuper)
          : isSpear
          ? this.thunder.buildSpear(this.shotColor(owner))
          : isRocket
          ? this.nfx.buildRocket(this.shotColor(owner))
          : isBeam
          ? this.arcade.buildBeam(this.shotColor(owner), p.radius, p.length!, p.roll ?? 0)
          : isArrow
          ? this.snare.buildArrow(this.shotColor(owner))
          : isOrb
          ? this.nfx3.buildOrb(this.shotColor(owner), sentryShot)
          : isFlint
          ? this.buildFlintShot(owner, p.radius > 0.2)
          : owner?.type === 'fighter' && owner.fighterId === 'slugger' && p.isSuper
          ? this.buildGumBall(this.shotColor(owner), p.radius)
          : p.hop
          ? this.buildBag(this.shotColor(owner))
          : p.wobble
          ? this.buildEmberDrone(this.shotColor(owner))
          : isDisc
          ? this.buildDiscShot(this.shotColor(owner), p.radius)
          : ringShot
          ? this.karia.buildRingShot(p.element ? ELEMENT_COLOR[p.element] : this.shotColor(owner))
          : skinChain ? new THREE.Group() : isChainShot ? this.buildChainHead(owner) : fxSuper ? this.buildFxShot(owner, fxSuper) : this.buildShot(owner, p.isSuper, this.isPeaShot(owner, p.isSuper) || this.isPrismShot(owner, p.isSuper));
        obj.rotation.y = isFan ? -p.fan!.dir : -Math.atan2(p.vel.y, p.vel.x);
        if (p.boomerang && !own) obj.scale.setScalar(p.radius / 0.18); // 곡괭이는 맞히는 크기에 맞춰 키운다
        // 넓은 탄(REAPER 궁극기 등): 판정 반지름에 맞춰 키운다(링 탄은 처음부터 실제 크기)
        const base = p.isSuper ? 0.24 : 0.18;
        // 기본 반지름과 다르면 맞는 크기에 맞춰 키우거나 줄인다(VOLLEY·PRISM처럼 작아진 탄도 보이는 크기가 줄어든다). 콩알(산탄)은 그대로
        if (!own && !isFan && !isBeam && !ringShot && !isRocket && !isDisc && !isEmber && !isOrb && !isArrow && !isFlint && !this.isPeaShot(owner, p.isSuper) && !this.isPrismShot(owner, p.isSuper) && !p.fragment && !p.bill && !p.boomerang && !(owner?.type === 'fighter' && owner.fighterId === 'slugger' && p.isSuper) && !p.hop && !p.wobble && Math.abs(p.radius - base) > 0.005) obj.scale.setScalar(p.radius / base);
        // SHARD 평타 구슬·파편 삼각형: 맞히는 크기(0.27)에 맞춰 기본(0.18) 대비 키운다
        if (owner?.type === 'fighter' && owner.fighterId === 'shard' && !p.isSuper && Math.abs(p.radius - 0.18) > 0.005) obj.scale.setScalar(p.radius / 0.18);
        // SNARE 화살: 맞히는 굵기(0.27)에 맞춰 기본(0.18) 대비 가로·세로만 키운다(길이는 그대로, 패치 2.2.1)
        if (isArrow) {
          if (Math.abs(p.radius - ARROW_HIT_R) > 0.005) obj.scale.set(1, p.radius / ARROW_HIT_R, p.radius / ARROW_HIT_R);
          // 촉 끝이 판정 원의 앞 가장자리(Projectile.pos + radius)에 오도록 몸통을 민다
          const ab = obj.getObjectByName('arrowBody');
          if (ab) ab.position.x = -(ARROW_TIP - p.radius);
        }
        this.scene.add(obj);
        s = { obj, prev: { ...p.pos }, curr: { ...p.pos }, ...(own ? { shop: true as const, lift: own.lift } : {}), ...(p.reel ? { ropeOf: p.ownerId, ropeColor: this.shotColor(owner) } : {}), ...(ringShot ? { lift: 0.74 } : {}), ...(isRocket ? { rocket: { last: null } } : {}), ...(isSpear ? { thunder: true as const } : {}), ...(isEmber ? { ember: { last: null, dir: Math.atan2(p.vel.y, p.vel.x), color: this.shotColor(owner), big: !!p.isSuper } } : {}), ...(isFan ? { lift: 0.06, fan: { origin: { ...p.fan!.origin }, range: p.fan!.range } } : {}), ...(isDisc ? { lift: 0.06 } : {}), ...(isMoss ? { moss: { origin: { ...p.pos }, last: null } } : {}), ...(isOrb ? { orb: { last: null, color: this.shotColor(owner), small: sentryShot } } : {}) };
        if (isBeam) {
          this.beamShots.set(p.id, this.shotColor(owner));
          this.arcade.muzzle(p.pos, Math.atan2(p.vel.y, p.vel.x), this.shotColor(owner));
        }
        if (isArrow) {
          this.arrowShots.set(p.id, this.shotColor(owner));
          this.snare.muzzle(p.pos, Math.atan2(p.vel.y, p.vel.x), this.shotColor(owner));
        }
        if (isOrb) {
          this.orbShots.set(p.id, { color: this.shotColor(owner), small: sentryShot });
          this.nfx3.muzzle(p.pos, Math.atan2(p.vel.y, p.vel.x), this.shotColor(owner), sentryShot);
        }
        if (isEmber) {
          const dir = Math.atan2(p.vel.y, p.vel.x);
          this.emberShots.set(p.id, { color: this.shotColor(owner), big: !!p.isSuper });
          this.ember.muzzleFlash(p.pos, dir, this.shotColor(owner), !!p.isSuper);
        }
        if (isSpear) this.thunderShots.set(p.id, this.shotColor(owner));
        else if (isRocket) this.rocketShots.set(p.id, this.shotColor(owner));
        if (isMoss) {
          const dir = Math.atan2(p.vel.y, p.vel.x);
          this.mossShots.set(p.id, { color: this.shotColor(owner), dir });
          this.nfx.mossMuzzle(p.pos, dir, this.shotColor(owner));
        }
        if (isChainShot) {
          s.chain = this.makeChain(p.ownerId, this.shotColor(owner), 1, 0.45);
          s.ownerId = p.ownerId;
          this.scene.add(s.chain.mesh);
        }
        this.shots.set(p.id, s);
      } else {
        s.prev = s.curr;
        s.curr = { ...p.pos };
        // 돌아오는 책장은 나는 쪽을 본다
        if (p.boomerang?.page) s.obj.rotation.y = -Math.atan2(p.vel.y, p.vel.x);
      }
      if (p.bouncedBoost || p.heavyRocket) this.evo.syncShot(s.obj, p, this.shotColor(sim.getUnit(p.ownerId)));
    }
    for (const [id, s] of this.shots) {
      if (!shotSeen.has(id)) {
        s.chain?.dispose();
        s.obj.removeFromParent();
        (s.obj.userData.dispose as (() => void) | undefined)?.();
        this.shots.delete(id);
      }
    }

    const crySeen = new Set<EntityId>();
    this.syncBall(sim);
    for (const c of sim.crystals ?? []) {
      crySeen.add(c.id);
      if (!this.crystals.has(c.id)) {
        const g = new THREE.Group();
        const gem = new THREE.Mesh(this.crystalGeo, this.crystalMat);
        gem.name = 'gem';
        const ring = new THREE.Mesh(this.crystalRingGeo, this.crystalRingMat);
        ring.position.y = 0.03;
        g.add(gem, ring);
        g.position.set(c.pos.x, 0, c.pos.y);
        g.userData.phase = (c.id * 0.7) % (Math.PI * 2);
        this.scene.add(g);
        this.crystals.set(c.id, g);
      } else {
        this.crystals.get(c.id)!.position.set(c.pos.x, 0, c.pos.y);
      }
    }
    for (const [id, g] of this.crystals) {
      if (!crySeen.has(id)) {
        g.removeFromParent();
        this.crystals.delete(id);
      }
    }

    const zoneSeen = new Set<EntityId>();
    const myTeam = sim.getUnit(this.followId)?.team ?? 0;
    for (const z of sim.zones ?? []) {
      zoneSeen.add(z.id);
      // SIZZLE 기름에 불이 붙으면 모습을 다시 만든다
      const drawn = this.zones.get(z.id);
      if (drawn && !!z.lit !== !!drawn.userData.lit) {
        this.dropZone(drawn);
        this.zones.delete(z.id);
      }
      if (drawn && z.look === 'trail') this.troupe.syncTrail(drawn, z);
      if (this.zones.has(z.id) || this.firePools.has(z.id)) continue;
      if (z.fire) {
        // Zone.fire: ALEMBIC(소유자 fighterId)은 독 웅덩이, ORBIT 로켓 구역은 불꽃 원(둘 다 테두리만 팀 색)
        const zo = this.lookOf(sim.getUnit(z.ownerId));
        const poison = (zo?.type === 'fighter' && zo.fighterId === 'alembic') || z.superSourceId === 'alembic';
        const teamCol = z.team === myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!;
        // ORBIT ZEUS: 불길 구역 대신 전기장(같은 판정 지름)
        const electric = !poison && this.skinFx(z.ownerId)?.theme === 'thunder';
        const pool = poison
          ? this.nfx.buildPoisonPool(z.pos, z.radius, teamCol, z.untilTick, z.id)
          : electric
          ? this.thunder.buildField(z.pos, z.radius, teamCol, z.untilTick, z.id)
          : this.nfx.buildFirePool(z.pos, z.radius, teamCol, z.untilTick, z.id);
        pool.group.userData.untilTick = z.untilTick;
        this.firePools.set(z.id, pool);
        continue;
      }
      if (z.look) {
        const tc = z.team === myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!;
        const g = z.gust ? this.buildGust(z, tc) : z.look === 'trail' ? this.troupe.buildTrail(z, tc) : z.look === 'oil' || z.look === 'cloud' || z.look === 'drink' ? this.kitchen.buildZone(z, tc) : this.buildSpecialZone(z.look as 'aura' | 'storm', z.radius, tc);
        g.position.set(z.pos.x, 0, z.pos.y);
        g.userData.lit = !!z.lit;
        if (z.followOwner) g.userData.followId = z.ownerId;
        this.scene.add(g);
        this.zones.set(z.id, g);
        continue;
      }
      const g = new THREE.Group();
      const fillMat = new THREE.MeshBasicMaterial({ color: '#bff3ff', transparent: true, opacity: 0.35, depthWrite: false });
      const fill = new THREE.Mesh(new THREE.CircleGeometry(z.radius, 40).rotateX(-Math.PI / 2), fillMat);
      const ringMat = new THREE.MeshBasicMaterial({ color: z.team === myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!, transparent: true, opacity: 0.8, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(z.radius - 0.12, z.radius, 48).rotateX(-Math.PI / 2), ringMat);
      fill.position.y = 0.04;
      ring.position.y = 0.05;
      g.add(fill, ring);
      // 서리 결정 몇 개
      for (let i = 0; i < 6; i++) {
        const a2 = (i / 6) * Math.PI * 2;
        const m = new THREE.Mesh(this.crystalGeo, this.crystalRingMat);
        m.scale.setScalar(0.45);
        m.position.set(Math.cos(a2) * z.radius * 0.55, 0.2, Math.sin(a2) * z.radius * 0.55);
        g.add(m);
      }
      g.position.set(z.pos.x, 0, z.pos.y);
      this.scene.add(g);
      this.zones.set(z.id, g);
    }
    for (const [id, g] of this.zones) {
      // 시전자를 따라다니는 장막(MIST)은 모델 위치에 붙인다
      const follow = g.userData.followId !== undefined ? this.units.get(g.userData.followId as EntityId) : undefined;
      if (follow) g.position.set(follow.model.root.position.x, 0, follow.model.root.position.z);
      if (zoneSeen.has(id)) continue;
      this.dropZone(g);
      this.zones.delete(id);
    }
    for (const [id, pool] of this.firePools) {
      if (zoneSeen.has(id)) continue;
      pool.dispose();
      this.firePools.delete(id);
    }

    // SNARE 덫: 적 팀의 대기 중인 덫은 그리지 않는다(깜빡이는 덫만 모두에게 보인다)
    for (const t of sim.traps ?? []) this.trapTeam.set(t.id, t.team);
    if (this.trapTeam.size > 64) {
      const live = new Set((sim.traps ?? []).map((t) => t.id));
      for (const id of this.trapTeam.keys()) if (!live.has(id)) this.trapTeam.delete(id);
    }
    const freshTraps = this.snare.syncTraps(sim.traps ?? [], myTeam, (team) => (team === myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!));
    const placedNow = freshTraps.filter((t) => t.state === 'armed' && sim.tick <= t.revealUntilTick && t.placedTick >= sim.tick - 2);
    if (placedNow.length) this.snare.trapPlaced(placedNow.map((t) => t.pos));

    this.velika.syncCages(sim.cages ?? [], myTeam, SHOT_COLOR.ally!, SHOT_COLOR.enemy!);
    // MITE 접촉 폭탄(양 팀 모두에게 항상 보인다, 색만 보는 사람 기준) / ARCADE 기계 영역(모두에게 보이는 보라 원)
    this.mite.syncMines(sim.mines ?? [], (team) => (team === myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!));
    this.arcade.syncAuras(
      sim.units.filter((u): u is Extract<Unit, { type: 'dummy' }> => u.type === 'dummy' && u.behavior === 'cabinet').map((u) => ({ id: u.id, pos: u.pos, alive: u.alive })),
      getFighter('arcade').super.cabinet!.auraRadius,
    );

    const lobSeen = new Set<EntityId>();
    for (const l of sim.lobs) {
      lobSeen.add(l.id);
      const known = this.lobs.get(l.id);
      if (known?.ink) {
        // 적에게 붙은 잉크는 그 적을 따라다닌다
        known.to = l.to;
        known.stuck = l.stuckTo;
        known.land = l.landTick;
        known.end = l.endTick;
      }
      if (!known) {
        const owner = this.lookOf(sim.getUnit(l.ownerId));
        const baseColor = this.shotColor(owner);
        if (l.strike) {
          // ORBIT 상공 포격 한 발: 날아오는 탄이 아니라 지면 낙하 표식(원 + 점점 차는 링) + 마지막에 내리꽂히는 빛줄기
          const zeus = this.skinFx(l.ownerId)?.theme === 'thunder';
          const marker0 = this.nfx.buildStrikeMarker(l.to, l.aoeRadius, baseColor, l.startTick, l.endTick);
          const glyph = zeus ? this.thunder.addMarkerGlyph(marker0.group, l.aoeRadius, baseColor) : null;
          // ORBIT 몸에서 발사되어 지정 지점으로 날아가 꽂히는 로켓(발사 순간 ORBIT 위치에서 출발)
          const rk = this.nfx.buildStrikeRocket(l.to, baseColor, l.startTick, l.endTick, () => {
            const ou = this.units.get(l.ownerId);
            return ou ? { x: ou.model.root.position.x, y: ou.model.root.position.z } : null;
          }, zeus ? { build: (c) => this.thunder.buildSpear(c), anim: (o, t) => this.thunder.spearAnim(o, t), trail: (x, z, y) => this.thunder.spearTrail(x, z, y) } : undefined);
          const span = Math.max(1, l.endTick - l.startTick);
          const sm: LobFx = {
            update: (tickF, t) => (marker0.update(tickF, t), glyph?.update(Math.max(0, Math.min(1, (tickF - l.startTick) / span)), t), rk.update(tickF, t)),
            dispose: () => (glyph?.dispose(), marker0.dispose(), rk.dispose()),
          };
          const shell = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
          const marker = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
          shell.visible = marker.visible = false;
          this.blastQueue.push({ x: l.to.x, y: l.to.y, kind: 'strike', color: baseColor, big: true, age: 0, ...(zeus ? { thunder: true } : {}) });
          this.lobs.set(l.id, { shell, marker, from: l.from, to: l.to, start: l.startTick, end: l.endTick, fx: sm });
          continue;
        }
        const flask = !!l.puddle || !!l.battery;
        const ink = !!l.stick || !!l.splits || !!l.droplet;
        const bottle: BottleKind | null = l.oil ? 'oil' : l.honey ? 'honey' : l.drink ? 'drink' : null;
        let shell: THREE.Mesh;
        if (bottle) {
          shell = this.kitchen.buildBottle(bottle, baseColor);
          this.blastQueue.push({ x: l.to.x, y: l.to.y, kind: bottle, color: baseColor, big: false, age: 0 });
        } else if (ink) {
          shell = this.troupe.buildInk(l, baseColor);
        } else if (l.parcel) {
          shell = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.32, 0.28), new THREE.MeshToonMaterial({ color: baseColor }));
        } else if (flask) {
          // ALEMBIC 병: 액체 색은 팀 색(우리 파랑 / 상대 빨강). 날아가며 빙글 돈다
          shell = this.nfx.buildFlask(baseColor, l.isSuper ? 2.2 : 1.5);
          this.blastQueue.push({ x: l.to.x, y: l.to.y, kind: 'flask', color: baseColor, big: l.isSuper, age: 0 });
        } else if (l.clay) {
          // KILN 흙구슬: 구르는 구슬과 같은 모양으로 날아온다
          const ball = this.shop.buildClay(baseColor, l.clay.radius);
          ball.getObjectByName('clayShadow')!.visible = false;
          shell = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
          shell.add(ball);
          shell.userData.dispose = ball.userData.dispose;
          this.blastQueue.push({ x: l.to.x, y: l.to.y, kind: 'clay', color: baseColor, big: false, age: 0 });
        } else {
          const shellMat = new THREE.MeshToonMaterial({ color: baseColor });
          shell = new THREE.Mesh(this.shotGeo, shellMat);
          const shellGlow = new THREE.Mesh(this.shotGeo, this.glow(baseColor).halo);
          shellGlow.scale.setScalar(1.4);
          shell.add(shellGlow);
          shell.scale.setScalar(1.1);
        }
        shell.visible = !l.slam; // 사슬 내려치기는 날아가는 구슬이 없다(사슬이 뻗어 내리친다)
        // 사슬 내려치기는 폭탄이 아니라 공격이라 경고 원도 팀 색(우리 파랑 / 상대 빨강)
        const marker = new THREE.Mesh(
          new THREE.RingGeometry(Math.max(0.1, l.aoeRadius - 0.08), l.aoeRadius, 40),
          new THREE.MeshBasicMaterial({ color: l.slam || flask || bottle || ink || l.parcel || l.clay ? baseColor : '#ff5a5a', transparent: true, opacity: 0.55, depthWrite: false }),
        );
        marker.rotation.x = -Math.PI / 2;
        marker.position.set(l.to.x, 0.04, l.to.y);
        this.scene.add(shell, marker);
        shell.userData.baseColor = baseColor;
        let chains: ChainPath[] | undefined;
        if (l.slam) {
          chains = [this.makeChain(l.ownerId, baseColor, 0.95), this.makeChain(l.ownerId, baseColor, 0.95)];
          for (const c of chains) this.scene.add(c.mesh);
        }
        this.lobs.set(l.id, {
          shell, marker, from: l.from, to: l.to, start: l.startTick, end: l.endTick, land: l.landTick,
          ...(l.slam ? { slam: true, chains, ownerId: l.ownerId, color: baseColor, radius: l.aoeRadius } : {}),
          ...(flask || bottle ? { flask: true } : {}),
          ...(ink ? { ink: { color: baseColor, radius: l.aoeRadius }, stuck: l.stuckTo } : {}),
        });
      }
    }
    for (const [id, l] of this.lobs) {
      if (!lobSeen.has(id)) {
        if (l.ink) this.blastQueue.push({ x: l.to.x, y: l.to.y, kind: 'ink', ink: l.ink.radius, color: l.ink.color, big: false, age: 7.5 });
        if (l.slam) this.slamImpact(l.to, l.color ?? '#ff4b4b', l.radius ?? 1, l.ownerId);
        for (const c of l.chains ?? []) c.dispose();
        l.shell.removeFromParent();
        l.marker.removeFromParent();
        l.marker.geometry.dispose();
        (l.marker.material as THREE.Material).dispose();
        l.fx?.dispose();
        if (l.fx) l.shell.geometry.dispose();
        if (l.shell.userData.dispose) (l.shell.userData.dispose as () => void)();
        else (l.shell.material as THREE.Material).dispose();
        this.lobs.delete(id);
      }
    }
  }

  private dropZone(g: THREE.Group) {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry !== this.crystalGeo) m.geometry.dispose();
    });
    g.removeFromParent();
  }

  /** SIZZLE 불길, KETTLE 김, 잠·벌침·음료처럼 유닛에 붙어 있는 동안만 보이는 표시 */
  private kitchenMarks(v: UnitVisual, x: number, y: number, tickF: number, t: number) {
    const u = v.unit;
    if (v.hidden || !u.alive) return;
    const pos = { x, y };
    if (u.sleep && u.sleep.untilTick > this.simTick) this.kitchen.asleep(u.id, pos, this.camera.quaternion, t);
    if (u.stung && u.stung.untilTick > this.simTick) {
      const mine = u.stung.heal ? u.team === this.myTeam : u.team !== this.myTeam;
      this.kitchen.stung(u.id, pos, !!u.stung.heal, mine ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!, t);
    }
    if (u.guilty) this.troupe.guilty(u.id, pos, u.guilty.team === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!, t);
    if (u.type !== 'fighter') return;
    if (u.action?.kind === 'reel') this.troupe.rope(u.id, pos, u.action.hook, this.shotColor(u));
    if (u.drink) this.kitchen.refreshed(u.id, pos, t);
    const a = attackDefOf(u).attack; // 빼앗은 KINGER도
    if (a.flame) {
      if (u.id === this.followId) this.kitchen.gauge(u.id, pos, u.ammo / u.maxAmmo, '#ff8a2a', false, t);
      const f = u.flame;
      if (f && this.simTick - f.lastTick <= 2) {
        const grown = Math.min(a.range, ((tickF - f.startTick + 1) / 30) * a.flame.speed);
        // 몸이 돌아가는 동안에도 불길은 실제 판정 방향으로 나간다
        const aim = u.facing;
        const arc = THREE.MathUtils.degToRad(a.flame.arcDeg);
        const reaches = Array.from({ length: FLAME_RAYS }, (_, i) => this.reachOf(pos, aim + (i / (FLAME_RAYS - 1) - 0.5) * arc, Math.max(0.05, grown)));
        this.kitchen.flame(u.id, pos, aim, reaches, arc, this.shotColor(u), t);
      }
    }
    if (a.heat) {
      const k = rageStacks(u.heat) / a.heat.stages;
      if (k > 0) {
        this.kitchen.gauge(u.id, pos, k, '#ff6a3a', k >= 1, t, a.heat.stages);
        this.kitchen.steam(u.id, pos, k, t);
      }
    }
  }

  /** 내 팀에게 보이지 않는 유닛(수풀 속 적 등). 규칙은 src/game/visibility.ts */
  private hiddenFromViewer(sim: SimView, u: Unit): boolean {
    const me = sim.getUnit(this.followId);
    return me ? !isVisibleTo(sim, u, me.team) : false;
  }

  /** 발밑 팀 색 원(모델 크기에 맞춰 함께 커진다) */
  /** BOOMER 회전 베기: 도는 동안 몸이 빙글 돌고, 베기 반경만큼의 팀 색 링이 발밑에 깔린다 */
  private updateSpin(v: { unit: Unit; model: { root: THREE.Group } }, t: number) {
    const u = v.unit as Fighter;
    const on = u.alive && (u.spinUntilTick ?? 0) > this.simTick;
    let ring = v.model.root.userData.spinRing as THREE.Mesh | undefined;
    if (on && !ring) {
      const R = (getFighter('boomer').super.spin?.radius ?? 1.6) / MODEL_SCALE;
      ring = new THREE.Mesh(new THREE.RingGeometry(R - 0.08, R, 48), new THREE.MeshBasicMaterial({ color: this.shotColor(u), transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      v.model.root.add(ring);
      v.model.root.userData.spinRing = ring;
    }
    if (ring) ring.visible = on;
    if (on) v.model.root.rotation.y = t * 16;
  }

  /** 변신한 KINGER는 그리기에서만 빼앗은 파이터로 다룬다(공격 이펙트·탄 모양). 진화 능력 표시는 빼앗지 않는다 */
  private lookOf<T extends Unit | undefined>(u: T): T {
    return u?.type === 'fighter' && u.morph ? { ...u, fighterId: u.morph.id, evolved: false } : u;
  }

  private buildUnitModel(u: Unit): UnitVisual['model'] {
    const sentry = u.type === 'dummy' && isSentry(u);
    const delivery = u.type === 'dummy' && (u.behavior === 'depot' || u.behavior === 'drone' || u.behavior === 'cup');
    const model = u.type === 'fighter' ? buildFighterModel(getFighter(u.morph?.id ?? u.fighterId), { skin: u.morph ? undefined : this.skinOf(u.id) }) : buildDummyModel(u.behavior, sentry);
    if (u.type === 'fighter' && u.morph) wearStolenCrown(model.root);
    model.root.scale.setScalar(MODEL_SCALE);
    model.root.userData.unitId = u.id;
    if (u.type === 'fighter' || u.behavior === 'golem' || u.behavior === 'head' || u.behavior === 'cabinet' || sentry) model.root.add(this.teamRing(u));
    // SPARK 포탑의 팀 링(몸의 고리)은 보는 사람 기준 우리 파랑 / 상대 빨강
    if ((sentry || delivery) && 'setTeamColor' in model) model.setTeamColor?.(this.shotColor(u));
    this.scene.add(model.root);
    return model;
  }

  /** KINGER·MASQUE: 유닛에 붙어 있는 동안만 보이는 표시(표식·모으기·강하·겨누기·무대) */
  private throneMarks(v: UnitVisual, x: number, y: number, tickF: number, t: number) {
    const u = v.unit;
    const root = v.model.root;
    const morphing = u.type === 'fighter' && u.action?.kind === 'morph' ? Math.max(0, Math.min(1, 1 - (u.action.endTick - tickF) / (getFighter('kinger').soulKit!.soul.castSec * 30))) : null;
    if (morphing !== null || root.userData.popping) {
      // 변신 모션: 작아졌다 튀어 오르며 한 바퀴
      const k = morphing ?? 1;
      root.scale.setScalar(MODEL_SCALE * (k >= 1 ? 1 : 0.25 + 0.75 * Math.min(1, k * 1.25) + 0.2 * Math.sin(Math.PI * k)));
      root.rotation.y += (1 - k) * Math.PI * 4;
      root.userData.popping = morphing !== null;
    }
    if (v.hidden || !u.alive) return;
    const pos = { x, y };
    const color = this.shotColor(u);
    const mark = getFighter('kinger').soulKit!.mark;
    if (u.mark && u.mark.untilTick > this.simTick) this.throne.mark(u.id, pos, (u.mark.untilTick - tickF) / (mark.sec * 30), t);
    if (u.type !== 'fighter') return;
    if (u.soulCharge) this.throne.charge(u.id, pos, u.facing, Math.min(1, (tickF - u.soulCharge.startTick) / (getFighter('kinger').soulKit!.chargeSec * 30)), color, t);
    const act = u.action;
    if (act?.kind === 'leap') {
      const s = getFighter(act.superSourceId ?? u.fighterId).super;
      // 피해가 들어가는 곳(떨어질 자리)에 원을 보여 준다
      if (s.plunge) this.throne.plunge(u.id, act.to, s.aoeRadius ?? 1.6, color, t);
    }
    if (act?.kind === 'cast') {
      const kit = getFighter('masque').sniperKit!;
      this.throne.castLine(u.id, pos, act.dir, kit.range, kit.width, Math.min(1, (tickF - act.startTick) / Math.max(1, act.fireTick - act.startTick)), color);
    }
    if (u.finale) {
      const s = getFighter(u.finale.superSourceId ?? 'masque').super;
      this.throne.stage(u.id, pos, u.finale.dir, s.finale!.coneDeg, s.range, u.finale.left, color, t);
    }
  }

  /** 벽까지(최대 range) 곧게 갈 수 있는 거리 */
  private reachOf(from: Vec2, dir: number, range: number): number {
    const to = { x: from.x + Math.cos(dir) * range, y: from.y + Math.sin(dir) * range };
    const s = sweepCircle(this.grid, from, to, PROJECTILE_RADIUS, {});
    return s.hit ? Math.hypot(s.point.x - from.x, s.point.y - from.y) : range;
  }

  private teamRing(u: Unit): THREE.Mesh {
    // 보는 사람 기준: 나 / 같은 팀 / 상대 팀
    const color = u.id === this.followId ? TEAM_RING.me : u.team === this.myTeam ? TEAM_RING.ally : TEAM_RING.enemy;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.7, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    ring.renderOrder = -1;
    return ring;
  }

  private shotColor(owner: Unit | undefined): string {
    if (!owner) return SHOT_COLOR.enemy!;
    // 규칙: 우리 팀 탄환은 무조건 파란색, 상대 팀은 무조건 빨간색(CLAUDE.md)
    return owner.team === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!;
  }

  /** 몸통 재질(카툰 명암) */
  private shotMaterial(owner: Unit | undefined, _isSuper: boolean): THREE.Material {
    return toon(this.shotColor(owner));
  }

  private glow(color: string) {
    let g = this.glowMats.get(color);
    if (!g) {
      const light = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.45);
      g = {
        halo: new THREE.MeshBasicMaterial({ color: light, transparent: true, opacity: 0.5, depthWrite: false }),
        trail: new THREE.MeshBasicMaterial({ color: light, map: this.trailTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      };
      this.glowMats.set(color, g);
    }
    return g;
  }

  /**
   * 투사체: 카툰 명암을 받는 둥근 탄 + 밝은 반투명 빛 테두리 + 뒤로 흐려지는 꼬리 + 흐릿한 바닥 그림자.
   * 로컬 +x가 진행 방향(그룹을 y축으로 돌려서 맞춘다).
   */
  /**
   * 넓은 탄을 맞히는 지름과 똑같은 원판으로 그린다: 바닥에 눕힌 반투명 원 + 밝은 테두리 + 안쪽 링.
   * 색은 탄환 색 규칙(우리 팀 파랑 / 상대 빨강)대로 호출하는 쪽이 정한다.
   */
  private buildDiscShot(color: string, radius: number): THREE.Group {
    const key = `disc|${color}`;
    let mats = this.discMats.get(key);
    if (!mats) {
      const c = new THREE.Color(color);
      const light = c.clone().lerp(new THREE.Color('#ffffff'), 0.5);
      mats = {
        fill: new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }),
        rim: new THREE.MeshBasicMaterial({ color: light, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }),
      };
      this.discMats.set(key, mats);
    }
    const g = new THREE.Group();
    const fill = new THREE.Mesh(new THREE.CircleGeometry(radius, 32).rotateX(-Math.PI / 2), mats.fill);
    const rim = new THREE.Mesh(new THREE.RingGeometry(radius * 0.9, radius, 40).rotateX(-Math.PI / 2), mats.rim);
    const inner = new THREE.Mesh(new THREE.RingGeometry(radius * 0.42, radius * 0.5, 32).rotateX(-Math.PI / 2), mats.rim);
    fill.renderOrder = 2;
    rim.renderOrder = 3;
    inner.renderOrder = 3;
    rim.position.y = 0.01;
    inner.position.y = 0.01;
    g.add(fill, rim, inner);
    return g;
  }

  /** 산탄(kind 'spread') 파이터의 탄은 콩알 모양으로 그린다 */
  private isPeaShot(owner: Unit | undefined, isSuper: boolean): boolean {
    if (owner?.type !== 'fighter') return false;
    const d = getFighter(owner.fighterId);
    // FLINT는 한 발씩 쏘는 spread라 콩알이 아니라 보통 탄으로 그린다
    if (!isSuper && d.attack.scatter) return true; // VOLTA: 둥근 탄
    return (isSuper ? d.super : d.attack).kind === 'spread' && !d.attack.charge;
  }

  /** PRISM 탄(기본·궁극기 모두): 캡슐이 아니라 동그란 구슬 */
  private isPrismShot(owner: Unit | undefined, isSuper = false): boolean {
    // SHARD 평타 탄도 동그란 구슬(궁극기·파편은 제외)
    return owner?.type === 'fighter' && (owner.fighterId === 'prism' || (owner.fighterId === 'shard' && !isSuper));
  }

  /** SHARD 평타 파편: 작은 삼각형(팀 색, 납작하게 눕혀 빙글빙글 돈다) */
  /** BOOMER 곡괭이: 자루 + 양쪽으로 휜 날(팀 색), 날아가며 빙글 돈다 */
  private buildPick(color: string): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.05), new THREE.MeshBasicMaterial({ color: '#8a5a2b' }));
    const blade = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.04, 6, 14, Math.PI * 0.9), mat);
    blade.rotation.set(Math.PI / 2, 0, -Math.PI * 0.45);
    blade.position.x = 0.2;
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18, depthWrite: false }));
    g.add(shaft, blade, halo);
    g.userData.spin = 14;
    return g;
  }

  private buildFragment(color: string): THREE.Group {
    const g = new THREE.Group();
    const shape = new THREE.Shape();
    shape.moveTo(0.16, 0);
    shape.lineTo(-0.1, 0.11);
    shape.lineTo(-0.1, -0.11);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
    const tri = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    const edge = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).scale(1.35, 1, 1.35), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
    edge.position.y = -0.005;
    g.add(edge, tri);
    g.userData.spin = 9;
    g.userData.dispose = () => {
      geo.dispose();
      (tri.material as THREE.Material).dispose();
      edge.geometry.dispose();
      (edge.material as THREE.Material).dispose();
    };
    return g;
  }

  private buildShot(owner: Unit | undefined, isSuper: boolean, pea = false): THREE.Group {
    const prism = this.isPrismShot(owner, isSuper);
    const key = `${isSuper ? 's' : 'n'}${pea ? 'p' : ''}${prism ? 'r' : ''}`;
    let kit = this.shotKits.get(key);
    if (!kit) {
      if (pea) {
        // 산탄 알갱이(RIVET·BOULDER): 타원형이 아니라 조그만 콩알(동그란 구슬). 판정 크기는 그대로, 보이는 크기만 작다
        const r = prism ? (isSuper ? 0.22 : 0.17) : isSuper ? 0.12 : 0.1;
        const core = new THREE.SphereGeometry(r, 14, 10);
        const halo = new THREE.SphereGeometry(r * 1.5, 10, 8);
        const trail = trailGeometry(isSuper ? 0.9 : 0.7, r * 1.6, r * 0.4);
        const shadow = new THREE.PlaneGeometry(r * 3, r * 3).rotateX(-Math.PI / 2);
        kit = { core, halo, trail, shadow, r };
      } else {
        const r = isSuper ? 0.25 : 0.19;
        const len = isSuper ? 0.42 : 0.3;
        const core = new THREE.CapsuleGeometry(r, len, 6, 14).rotateZ(Math.PI / 2);
        const halo = new THREE.CapsuleGeometry(r * 1.45, len * 1.1, 6, 14).rotateZ(Math.PI / 2);
        const trailLen = isSuper ? 2.0 : 1.5;
        const trail = trailGeometry(trailLen, r * 2.3, r * 0.5).translate(-len / 2, 0, 0);
        const shadow = new THREE.PlaneGeometry(len + r * 3, r * 2.6).rotateX(-Math.PI / 2);
        kit = { core, halo, trail, shadow, r };
      }
      this.shotKits.set(key, kit);
    }
    const color = this.shotColor(owner);
    const glow = this.glow(color);
    const g = new THREE.Group();
    const trail = new THREE.Mesh(kit.trail, glow.trail);
    trail.renderOrder = 1;
    const halo = new THREE.Mesh(kit.halo, glow.halo);
    halo.renderOrder = 2;
    const core = new THREE.Mesh(kit.core, this.shotMaterial(owner, isSuper));
    core.renderOrder = 3;
    const shadow = new THREE.Mesh(kit.shadow, this.shadowMat);
    shadow.position.y = -0.56;
    g.add(shadow, trail, halo, core);
    return g;
  }

  /** KILN 흙벽이 설 칸: 맵이 상자로 그리지 않게 미리 알린다(온라인은 격자가 사건보다 먼저 바뀐다) */
  markClay(tiles: readonly Vec2[]) {
    this.map.markClay(tiles);
  }

  /**
   * FLINT 평타: 부싯돌·불똥 저격수 컨셉의 날카로운 불똥 쐐기 탄환(지오메트리·재질 캐시 공유).
   * 달궈진 탄(charged)은 더 크고 선명한 과열 창촉 + 회전하는 과열 고리가 붙는다. 색은 탄환 색 규칙(팀 색 + 흰 코어).
   */
  private buildFlintShot(owner: Unit | undefined, charged: boolean): THREE.Group {
    const key = charged ? 'c' : 'n';
    let kit = this.flintKits.get(key);
    if (!kit) {
      const r = charged ? 0.27 : 0.18;
      const sx = charged ? 2.6 : 2.55;
      const sy = charged ? 0.78 : 0.72;
      const shell = new THREE.OctahedronGeometry(r, 0);
      shell.scale(sx, sy, sy);
      const core = new THREE.OctahedronGeometry(r * (charged ? 0.68 : 0.6), 0);
      core.scale(sx * 0.95, sy * 0.76, sy * 0.76);
      core.translate(r * 0.35, 0, 0);
      const halo = new THREE.OctahedronGeometry(r * 1.32, 0);
      halo.scale(sx * 1.08, sy * 1.25, sy * 1.25);
      const trail = trailGeometry(charged ? 2.5 : 1.7, r * 2.5, r * 0.32).translate(-r * 0.9, 0, 0);
      const shadow = new THREE.PlaneGeometry(r * 5.2, r * 2.4).rotateX(-Math.PI / 2);
      const ring = charged ? new THREE.TorusGeometry(r * 1.18, 0.036, 6, 18).rotateY(Math.PI / 2) : undefined;
      kit = { core, shell, halo, trail, shadow, ...(ring ? { ring } : {}) };
      this.flintKits.set(key, kit);
    }
    const color = this.shotColor(owner);
    const glow = this.glow(color);
    const g = new THREE.Group();
    const trail = new THREE.Mesh(kit.trail, glow.trail);
    trail.renderOrder = 1;
    const halo = new THREE.Mesh(kit.halo, glow.halo);
    halo.renderOrder = 2;
    const shell = new THREE.Mesh(kit.shell, toon(color));
    shell.renderOrder = 3;
    const core = new THREE.Mesh(kit.core, toon('#ffffff', '#ffffff'));
    core.renderOrder = 4;
    const shadow = new THREE.Mesh(kit.shadow, this.shadowMat);
    shadow.position.y = -0.56;
    g.add(shadow, trail, halo, shell, core);
    if (kit.ring) {
      const ring = new THREE.Mesh(kit.ring, glow.halo);
      ring.rotation.z = 0.38;
      ring.position.x = -0.05;
      ring.renderOrder = 4;
      g.add(ring);
      g.userData.rollObj = ring;
    }
    return g;
  }

  applyEvents(events: readonly SimEvent[]) {
    for (const e of events) {
      this.evo.onEvent(e, (id) => this.shotColor(this.units.get(id)?.unit));
      switch (e.type) {
        case 'attack': {
          const v = this.units.get(e.unitId);
          v?.model.attack();
          if (v && v.unit.type === 'fighter' && this.skinFx(e.unitId)?.theme === 'ember') {
            this.ember.gunSmoke(v.curr, e.dir, e.isSuper);
            if (e.isSuper) this.ember.heatRing(v.curr, this.shotColor(v.unit));
          }
          const trail = this.skinFx(e.unitId)?.trail;
          if (trail && v && v.unit.type === 'fighter') {
            const spec = e.isSuper ? getFighter(v.unit.fighterId).super : getFighter(v.unit.fighterId).attack;
            if (spec.kind === 'dash') this.fxTrail(trail, this.shotColor(v.unit), v.curr, e.dir, spec.range);
          }
          break;
        }
        case 'hit': {
          const v = this.units.get(e.targetId);
          if (v && 'hit' in v.model) v.model.hit();
          // 은신 중인 KARIA가 맞으면(내 눈에는 숨어 있다) 모습 대신 회색 윤곽선만 잠깐 뜬다
          if (v?.hidden && v.unit.type === 'fighter' && v.unit.stealthUntilTick !== undefined) this.karia.hitOutline(v.curr);
          if (this.skinFx(e.sourceId)?.theme === 'ember') this.ember.emberHit(e.pos, this.shotColor(this.units.get(e.sourceId)?.unit), e.isSuper);
          if (this.skinFx(e.sourceId)?.theme === 'thunder') this.thunder.thunderHit(e.pos, this.shotColor(this.units.get(e.sourceId)?.unit));
          const hitFx = this.skinFx(e.sourceId)?.hit;
          if (hitFx) this.fxHit(hitFx, this.shotColor(this.units.get(e.sourceId)?.unit), e.pos, e.isSuper);
          this.nfx3.guardFlash(e.targetId);
          const color = e.targetId === this.followId ? '#ff3658' : e.sourceId === this.followId ? '#ffe14d' : e.isSuper ? '#ff9d37' : '#ffffff';
          this.hitImpact(e.pos, color, e.targetId === this.followId ? 0.9 : e.sourceId === this.followId ? 0.82 : e.isSuper ? 0.65 : 0.5);
          break;
        }
        case 'death': {
          const du = this.units.get(e.unitId)?.unit;
          if (du?.type === 'dummy' && du.behavior === 'golem') this.nfx.golemCrumble(e.pos);
          else if (du && isSentry(du)) this.nfx3.sentryBreak(e.pos, this.shotColor(du));
          else if (du?.type === 'dummy' && (du.behavior === 'head' || du.behavior === 'cabinet')) break; // headBlast·headKilled·cabinetBroken이 그린다
          else this.puff(e.pos);
          break;
        }
        case 'crystalPickup': {
          const v = this.units.get(e.unitId);
          if (v) this.spark({ x: v.model.root.position.x, y: v.model.root.position.z }, '#d9a8ff', 0.6);
          break;
        }
        case 'crystalDrop':
          this.ring(e.pos, 1.2, '#c48bff');
          break;
        case 'ballPickup': {
          const v = this.units.get(e.unitId);
          const pos = v ? { x: v.model.root.position.x, y: v.model.root.position.z } : { x: 0, y: 0 };
          this.ring(pos, 1.8, '#ffe14d');
          this.ring(pos, 1.05, '#ffffff');
          this.spark({ x: pos.x, y: pos.y }, '#fff4aa', 0.9);
          break;
        }
        case 'explode': {
          // ALEMBIC 병·ORBIT 포격은 전용 폭발(위치로 찾는다), 그 밖은 기존 링
          const bi = this.blastQueue.findIndex((b) => (b.ink === undefined ? Math.hypot(b.x - e.pos.x, b.y - e.pos.y) < 0.02 : Math.abs(b.ink - e.radius) < 0.01 && Math.hypot(b.x - e.pos.x, b.y - e.pos.y) < 0.6));
          if (bi >= 0) {
            const b = this.blastQueue.splice(bi, 1)[0]!;
            if (b.ink !== undefined) this.troupe.inkBurst(e.pos, e.radius, b.color);
            else if (b.kind === 'clay') this.shop.clayBurst(e.pos, e.radius, b.color);
            else if (b.kind === 'oil' || b.kind === 'honey' || b.kind === 'drink') this.kitchen.splash(e.pos, e.radius, b.color, b.kind);
            else if (b.kind === 'bird') this.shop.birdBurst(e.pos, e.radius, b.color);
            else if (b.kind === 'strike') (b.thunder ? this.thunder : this.nfx).strikeBlast(e.pos, e.radius, b.color);
            else {
              this.nfx.flaskBlast(e.pos, e.radius, b.color, b.big);
              if (b.big) this.shakeCamera(0.12, 0.25);
            }
            break;
          }
          {
            // KINGER 왕좌 강하의 착지
            const kv = [...this.units.values()].find((v) => {
              const a = v.unit.type === 'fighter' && v.unit.fighterId === 'kinger' ? v.curr : null;
              return e.isSuper && a && Math.hypot(a.x - e.pos.x, a.y - e.pos.y) < 0.6;
            });
            if (kv) {
              this.throne.crash(e.pos, e.radius, this.shotColor(kv.unit));
              break;
            }
          }
          this.ring(e.pos, e.radius, e.isSuper ? '#ffe14d' : '#ff9a3c');
          break;
        }
        case 'speedBoost': {
        const su = this.units.get(e.unitId)?.unit;
        if (su?.type === 'fighter' && su.fighterId === 'volta') this.ring(su.pos, getFighter('volta').super.rush!.radius, this.shotColor(su));
        break;
      }
      case 'melee': {
          // Chainer 패시브(주변 360도 원형 타격)는 사슬을 휘두르는 회오리, 그 밖은 부채꼴 휘두르기
          const mv = this.units.get(e.unitId);
          const u = mv?.unit;
          const fx = this.skinFx(e.unitId);
          if (mv && u?.type === 'dummy' && u.behavior === 'golem') {
            // 이끼 골렘 내리치기: 주먹을 찍고 발밑에서 충격 링
            mv.model.attack();
            this.nfx.golemSlam({ x: mv.model.root.position.x, y: mv.model.root.position.z }, e.range, this.shotColor(u));
          } else if (mv && u?.type === 'fighter' && u.fighterId === 'tuner') {
            this.nfx3.soundWave({ x: mv.model.root.position.x, y: mv.model.root.position.z }, e.dir, e.range, e.spreadDeg, this.shotColor(u));
          } else if (mv && u?.type === 'fighter' && u.fighterId === 'bastion') {
            // 0.1초 간격 3연타: 0.4초 안에 이어진 타는 다음 번호
            const j = this.jabs.get(e.unitId);
            const n = j && this.simTick - j.tick <= 12 ? (j.n + 1) % 3 : 0;
            this.jabs.set(e.unitId, { n, tick: this.simTick });
            this.nfx3.shieldJab({ x: mv.model.root.position.x, y: mv.model.root.position.z }, e.dir, e.range, e.spreadDeg, this.shotColor(u), n);
          } else if (mv && u?.type === 'fighter' && u.fighterId === 'velika') {
            this.velika.slash({ x: mv.model.root.position.x, y: mv.model.root.position.z }, e.dir, e.range, e.spreadDeg, 0, getFighter('velika').attack.outerFrom ?? 0);
            (mv.model as FighterModel).swing?.('sweep');
          } else if (mv && u?.type === 'fighter' && u.fighterId === 'slugger') {
            this.batSwing(e.unitId, e.dir, e.range, e.spreadDeg);
            (mv.model as FighterModel).swing?.('sweep');
          } else if (e.spreadDeg >= 360 && u?.type === 'fighter' && getFighter(u.fighterId).chainKit) {
            if (fx?.whirl) this.whirlImage(e.unitId, e.range, fx.whirl);
            else this.chainWhirl(e.unitId, e.range);
          } else if (e.at && fx?.wave) this.waveImage(e.at, this.shotColor(this.units.get(e.unitId)?.unit), fx.wave, e.unitId);
          else this.arc(e.unitId, e.dir, e.range, e.spreadDeg);
          break;
        }
        case 'execution':
          this.karia.executionBand(e.from, e.to, e.element);
          break;
        case 'queenDash':
          this.karia.dashAfterimage(e.from, e.to, -Math.atan2(e.to.y - e.from.y, e.to.x - e.from.x));
          break;
        case 'shockwaveBlast':
          this.karia.blast(e.faces);
          break;
        case 'elementAbsorbed': {
          const v = this.units.get(e.unitId);
          if (v) this.ring({ x: v.model.root.position.x, y: v.model.root.position.z }, 1.3, ELEMENT_COLOR[e.element]);
          break;
        }
        case 'root': {
          const v = this.units.get(e.unitId);
          if (v) this.ring({ x: v.model.root.position.x, y: v.model.root.position.z }, 0.9, ELEMENT_COLOR.water);
          break;
        }
        case 'summon': {
          {
            const gm = this.units.get(e.golemId)?.model;
            if (gm && 'emerge' in gm) gm.emerge?.();
          }
          this.nfx.summonRise(e.pos, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        }
        case 'resonance': {
          // TUNER 궁극기 시전 순간: 몸 주변 짧은 파동만. 파동 본체는 fan 투사체(buildFan), 치유 반짝임은 heal 사건에서
          const rv = this.units.get(e.unitId);
          this.nfx3.resonance(rv ? { x: rv.model.root.position.x, y: rv.model.root.position.z } : e.pos, 1.4, this.shotColor(rv?.unit));
          break;
        }
        case 'heal': {
          const src = e.sourceId !== undefined ? this.units.get(e.sourceId)?.unit : undefined;
          if (src?.type === 'fighter' && (src.fighterId === 'tuner' || src.copiedSuperId === 'tuner') && e.amount > 0) this.nfx3.healSparkle(e.pos);
          break;
        }
        case 'chainHop':
          // 연쇄 구슬은 일반 투사체로 그려진다(번개 없음). 필요하면 여기서 튕김 이펙트를 추가
          break;
        case 'dashTeleport': {
          // BOULDER 돌진이 물 위에서 끝나 가까운 땅으로 이동(e.from → e.to). 엔진 위치는 이미 to지만 모델은 jump 없이
          // 지금 그려진 자리에서 to까지 0.25초 동안 미끄러진다(오프라인·온라인 모두: 현재 화면 위치 − 새 위치를 오프셋으로 두고 줄인다)
          const tv = this.units.get(e.unitId);
          if (!tv) break;
          const pos = tv.model.root.position;
          const dx = pos.x - tv.curr.x;
          const dy = pos.z - tv.curr.y;
          if (Math.hypot(dx, dy) > 0.05) tv.glide = { dx, dy, age: 0 };
          this.nfx3.dashSplash(e.from, e.to);
          break;
        }
        case 'turret': {
          const tv = this.units.get(e.turretId);
          const tm = tv?.model;
          // 교체: 이전 포탑이 있던 자리에서 스파크와 함께 사라진다(같은 개체를 새 자리로 옮기므로 직전 틱 위치)
          if (e.replaced && tv && Math.hypot(tv.prev.x - e.pos.x, tv.prev.y - e.pos.y) > 0.3) this.nfx3.sentryBreak(tv.prev, this.shotColor(this.units.get(e.turretId)?.unit));
          if (tm && 'emerge' in tm) tm.emerge?.();
          this.nfx3.sentryAssemble(e.pos, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        }
        case 'battery': {
          const tv = this.units.get(e.turretId);
          const tm = tv?.model;
          if (e.replaced && tv && Math.hypot(tv.prev.x - e.pos.x, tv.prev.y - e.pos.y) > 0.3) this.nfx3.sentryBreak(tv.prev, this.shotColor(tv.unit));
          if (tm && 'emerge' in tm) tm.emerge?.();
          this.nfx3.sentryAssemble(e.pos, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        }
        case 'batteryEnd':
          this.nfx3.sentryBreak(e.pos, this.shotColor(this.units.get(e.turretId)?.unit));
          break;
        case 'barrage': {
          const b = getFighter('orbit').super.barrage;
          const secs = e.delayTicks / 30 + ((b?.shots ?? 6) - 1) * (b?.interval ?? 0.25) + 0.2;
          this.nfx.barrageReticle(e.center, b?.scatter ?? 1.6, secs, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        }
        case 'mineThrow': {
          // 던지는 팔 동작은 일반 attack 사건이 맡고, 여기서는 날아오는 호의 시작 위치만 기억한다
          this.mite.throwFrom(e.mineIds, e.from);
          break;
        }
        case 'mineSetPlaced':
          // 육각형(진화 머리 폭발 자리)은 폭발 자리에서 퍼져 나가 착지하므로 시작 위치를 그쪽으로 잡는다
          if (e.shape === 'hexagon') this.mite.throwFrom(e.mineIds, e.from);
          break;
        case 'mineBlast': {
          const team = this.mite.teamOfMine(e.mineId);
          this.mite.mineBlast(e.pos, e.auto, e.radius, team === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!);
          break;
        }
        case 'headThrown': {
          const hv = this.units.get(e.headId);
          if (hv && 'emerge' in hv.model) hv.model.emerge?.();
          this.mite.headThrown(e.pos, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        }
        case 'headBlast':
          this.mite.headBlast(e.pos, e.radius, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        case 'headKilled':
          this.mite.headKilled(e.pos);
          break;
        case 'headRegrow': {
          const rv = this.units.get(e.unitId);
          (rv?.model as FighterModel | undefined)?.popHead?.();
          if (rv) this.mite.regrow({ x: rv.model.root.position.x, y: rv.model.root.position.z });
          break;
        }
        case 'cabinetDeployed': {
          const cm = this.units.get(e.cabinetId)?.model;
          if (cm && 'emerge' in cm) cm.emerge?.();
          this.arcade.cabinetDeployed(e.pos, e.auraRadius);
          break;
        }
        case 'cabinetBroken':
          this.arcade.cabinetBroken(e.pos);
          break;
        case 'velikaSweepWarn': {
          const owner = this.units.get(e.unitId)?.unit;
          const col = owner && owner.team === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!;
          // 2.4.1: 예고 부채꼴은 시전자를 따라다닌다(판정도 틱마다 시전자 위치). 방향만 누른 순간으로 고정
          const wid = e.unitId;
          this.velika.sweepWarn(e.from, e.dir, e.range, e.arc, e.outerFrom, Math.max(0.1, (e.fireTick - e.startTick) / 30), col, () => {
            const wv = this.units.get(wid);
            return wv && !wv.hidden ? { x: wv.model.root.position.x, y: wv.model.root.position.z } : null;
          });
          break;
        }
        case 'velikaKick': {
          (this.units.get(e.unitId)?.model as FighterModel | undefined)?.swing?.(e.strike === 2 ? 'kick2' : 'kick1');
          const tv = this.units.get(e.targetId);
          this.velika.kickHit(tv ? { x: tv.model.root.position.x, y: tv.model.root.position.z } : { x: 0, y: 0 }, e.strike);
          break;
        }
        case 'hookLaunch':
          this.velika.hookLaunch(e.from, Math.atan2(e.to.y - e.from.y, e.to.x - e.from.x));
          break;
        case 'hookAttach':
          this.velika.hookAttach(e.pos);
          break;
        case 'hookPull':
          this.velika.hookPull(e.from, e.to);
          break;
        case 'hookEnd':
          if (e.reason === 'interrupt') this.velika.chainSnap(e.unitId);
          break;
        case 'velikaDash':
          // e.to는 사거리 끝이다. 적에게 닿아 먼저 멈추면 잔상이 그 앞에서 끊기도록, 돌진이 끝난 뒤 실제 멈춘 자리로 그린다(frame의 pendingDash)
          this.pendingDash.set(e.unitId, { from: e.from, to: e.to, locked: e.locked, startTick: this.simTick });
          break;
          break;
        case 'cageLeap':
          this.velika.cageLeap(e.from, e.to);
          break;
        case 'trapPlaced':
          // 설치 먼지는 덫이 처음 스냅샷에 나타날 때(공개 구간이면 적에게도) 그린다: snapshot 참고
          break;
        case 'trapBlink': {
          const tr = this.lastSim?.traps?.find((t) => t.id === e.trapId);
          this.snare.trapBlink(e.pos, e.step, tr && tr.team === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!);
          break;
        }
        case 'trapBlast': {
          const tr = this.trapTeam.get(e.trapId);
          this.snare.trapBlast(e.pos, e.radius, tr === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!);
          this.shakeCamera(0.1, 0.22);
          this.trapTeam.delete(e.trapId);
          break;
        }
        case 'thrust': {
          const tv = this.units.get(e.unitId);
          if (!tv) break;
          const tp = { x: tv.model.root.position.x, y: tv.model.root.position.z };
          const kettle = this.lookOf(tv.unit);
          if (kettle.type === 'fighter' && kettle.fighterId === 'kettle') this.kitchen.scald(tp, e.dir, this.reachOf(tp, e.dir, e.range), e.width, this.shotColor(tv.unit), rageStacks(kettle.heat) / 5);
          else this.throne.thrust(tp, e.dir, e.range, e.width, this.shotColor(tv.unit));
          break;
        }
        case 'markPop': {
          const kv = this.units.get(e.unitId);
          this.throne.markPop(e.pos, kv ? { x: kv.model.root.position.x, y: kv.model.root.position.z } : null);
          break;
        }
        case 'guilty': {
          const gu = this.units.get(e.unitId);
          if (gu && !gu.hidden) this.troupe.convict(gu.curr, gu.unit.team === this.myTeam ? SHOT_COLOR.enemy! : SHOT_COLOR.ally!, e.from);
          break;
        }
        case 'inkStick': {
          const iu = this.units.get(e.unitId);
          if (iu && !iu.hidden) this.troupe.inkStick(iu.curr);
          break;
        }
        case 'reel':
          this.troupe.hooked(e.hook, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        case 'reelSlam':
          this.troupe.reelSlam(e.pos, e.radius, this.shotColor(this.units.get(e.unitId)?.unit));
          this.shakeCamera(0.1, 0.2);
          break;
        case 'ignite': {
          const lit = this.lastSim?.zones?.find((z) => z.id === e.zoneId);
          this.kitchen.ignite(e.pos, e.radius, lit && lit.team !== this.myTeam ? SHOT_COLOR.enemy! : SHOT_COLOR.ally!);
          break;
        }
        case 'sleep': {
          const nv = this.units.get(e.unitId);
          if (nv && !nv.hidden) this.kitchen.dozeOff(nv.curr);
          break;
        }
        case 'cupBreak':
          this.kitchen.cupBreak(e.pos, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        case 'drink':
          this.kitchen.sip(e.pos);
          break;
        case 'soulDrop':
          this.throne.morph(e.pos, false);
          break;
        case 'morph':
          this.throne.morph(e.pos, !!e.fighterId, getFighter('kinger').soulKit!.soul.castSec);
          break;
        case 'lineShot':
          this.throne.lineShot(e.from, e.to, e.width, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        case 'quake': {
          const qv = this.units.get(e.unitId);
          this.shop.quake(qv ? { x: qv.model.root.position.x, y: qv.model.root.position.z } : e.pos, e.radius, e.isSuper, this.shotColor(qv?.unit));
          break;
        }
        case 'wallsBuilt':
          this.markClay(e.tiles);
          this.shop.wallsBuilt(e.tiles, e.untilTick, this.shotColor(this.units.get(e.unitId)?.unit));
          break;
        case 'wallsCleared':
          this.map.clearClay(e.tiles);
          this.shop.wallsCleared(e.tiles);
          if (e.broken) for (const t of e.tiles) this.debris({ x: t.x + 0.5, y: t.y + 0.5 });
          break;
        case 'cogStage': {
          const cv = this.units.get(e.unitId);
          if (cv && e.stage > 0) this.shop.cogUp({ x: cv.model.root.position.x, y: cv.model.root.position.z }, e.stage, this.shotColor(cv.unit));
          break;
        }
        case 'wallsBroken':
          for (const t of e.tiles) this.debris({ x: t.x + 0.5, y: t.y + 0.5 });
          break;
        case 'projectileEnd': {
          if (e.shot && !this.shots.has(e.id)) this.addGhostShot(e.shot, e.pos);
          const boom = this.burstShots.get(e.id);
          if (boom) {
            // 이어서 오는 explode 사건이 이 자리의 폭발을 그린다(본체가 쓰러져 사라진 새는 explode가 없다)
            this.burstShots.delete(e.id);
            this.blastQueue.push({ x: e.pos.x, y: e.pos.y, kind: boom.kind, color: boom.color, big: false, age: 7.5 });
            break;
          }
          const rocketColor = this.rocketShots.get(e.id);
          const spearColor = this.thunderShots.get(e.id);
          const emberShot = this.emberShots.get(e.id);
          const orbShot = this.orbShots.get(e.id);
          const arrowColor = this.arrowShots.get(e.id);
          const beamColor = this.beamShots.get(e.id);
          if (beamColor) {
            this.beamShots.delete(e.id);
            if (e.reason !== 'range') this.arcade.beamHit(e.pos, beamColor, e.reason === 'wall');
          } else if (arrowColor) {
            this.arrowShots.delete(e.id);
            if (e.reason !== 'range') this.snare.arrowHit(e.pos, arrowColor, e.reason === 'wall');
          } else if (orbShot) {
            this.orbShots.delete(e.id);
            if (e.reason !== 'range') this.nfx3.orbBurst(e.pos, orbShot.color, orbShot.small);
          } else if (emberShot) {
            this.emberShots.delete(e.id);
            if (e.reason === 'wall') this.ember.wallEmbers(e.pos, emberShot.color);
          } else if (spearColor) {
            this.thunderShots.delete(e.id);
            if (e.reason !== 'range') this.thunder.spearBlast(e.pos, spearColor);
            else this.thunder.spearTrail(e.pos.x, e.pos.y);
          } else if (rocketColor) {
            this.rocketShots.delete(e.id);
            if (e.reason === 'range') this.nfx.rocketSmoke(e.pos.x, e.pos.y);
            else this.nfx.rocketBlast(e.pos, rocketColor);
          } else if (this.mossShots.has(e.id)) {
            const m = this.mossShots.get(e.id)!;
            this.mossShots.delete(e.id);
            this.nfx.mossWaveEnd(e.pos, m.dir, m.color, e.reason === 'wall');
          } else if (e.reason === 'wall') this.spark(e.pos, '#d9c7a0', 0.3);
          break;
        }
        default:
          break;
      }
    }
  }

  /** 붙어서 쏜 탄처럼 생기자마자 끝난 탄: 총구에서 GHOST_MIN_DIST칸은 날아가는 것을 보여 준다(판정과 무관) */
  private addGhostShot(shot: Projectile, end: Vec2) {
    const speed = Math.hypot(shot.vel.x, shot.vel.y) || 1;
    const len = Math.max(GHOST_MIN_DIST, Math.hypot(end.x - shot.pos.x, end.y - shot.pos.y));
    const step = { x: ((shot.vel.x / speed) * len) / GHOST_TICKS, y: ((shot.vel.y / speed) * len) / GHOST_TICKS };
    this.ghosts.push({ shot: { ...shot, pos: { ...shot.pos } }, step, left: GHOST_TICKS });
  }

  /** snapshot(틱마다 한 번)에서 그릴 탄: 진짜 탄 + 잠깐 보여 주는 탄(한 틱씩 나아간다) */
  private withGhostShots(real: readonly Projectile[]): readonly Projectile[] {
    if (!this.ghosts.length) return real;
    const out = [...real];
    this.ghosts = this.ghosts.filter((g) => {
      if (g.left <= 0) {
        const id = g.shot.id;
        for (const m of [this.beamShots, this.arrowShots, this.orbShots, this.emberShots, this.thunderShots, this.rocketShots, this.mossShots]) m.delete(id);
        return false;
      }
      out.push({ ...g.shot, pos: { ...g.shot.pos } });
      g.shot.pos = { x: g.shot.pos.x + g.step.x, y: g.shot.pos.y + g.step.y };
      g.left--;
      return true;
    });
    return out;
  }

  /** 공: 처음 보이면 만들고, 위치·들고 있는 사람을 기록한다 */
  private syncBall(sim: SimView) {
    const b = sim.ball;
    if (!b) {
      if (this.ballView) {
        this.ballView.root.removeFromParent();
        this.ballView = null;
      }
      return;
    }
    if (!this.ballView) {
      const root = new THREE.Group();
      root.name = 'ball';
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), new THREE.MeshToonMaterial({ color: '#ffffff' }));
      body.name = 'ball-body';
      // 공 무늬(어두운 띠 두 줄) + 외곽선
      for (const rot of [0, Math.PI / 2]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 8, 32), new THREE.MeshBasicMaterial({ color: '#2b2f6b' }));
        band.rotation.y = rot;
        body.add(band);
      }
      const outline = new THREE.Mesh(new THREE.SphereGeometry(0.33, 20, 14), new THREE.MeshBasicMaterial({ color: '#1a1530', side: THREE.BackSide }));
      body.add(outline);
      root.add(body);
      const halo = new THREE.Mesh(this.ballHaloGeo, this.ballHaloMat);
      halo.name = 'ball-halo';
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 0.08;
      halo.visible = false;
      root.add(halo);
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.3, 20), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.25, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.02;
      shadow.name = 'ball-shadow';
      root.add(shadow);
      this.scene.add(root);
      this.ballView = { root, prev: { ...b.pos }, curr: { ...b.pos }, carrierId: b.carrierId, spin: 0 };
    }
    const v = this.ballView;
    const jumped = Math.hypot(b.pos.x - v.curr.x, b.pos.y - v.curr.y) > 3; // 킥오프로 가운데 돌아감
    v.prev = jumped ? { ...b.pos } : v.curr;
    v.curr = { ...b.pos };
    v.carrierId = b.carrierId;
  }

  // ───────────── 매 프레임 ─────────────

  /** alpha: 이전 틱→현재 틱 사이 진행률(0~1) */
  frame(t: number, dt: number, alpha: number) {
    const tickF = this.simTick + alpha;
    for (const g of this.zones.values()) if (g.userData.gust) this.animateGust(g, tickF);
    for (const v of this.units.values()) {
      let x = lerp(v.prev.x, v.curr.x, alpha);
      let y = lerp(v.prev.y, v.curr.y, alpha);
      if (v.glide) {
        v.glide.age += dt;
        const k = Math.min(1, v.glide.age / GLIDE_SEC);
        const rest = 1 - k * k * (3 - 2 * k); // smoothstep으로 줄어든다
        x += v.glide.dx * rest;
        y += v.glide.dy * rest;
        if (k >= 1) v.glide = undefined;
      }
      let h = 0;
      const act = v.unit.type === 'fighter' ? v.unit.action : null;
      if (act?.kind === 'leap' || act?.kind === 'cageLeap') {
        const k = Math.min(1, Math.max(0, (tickF - act.startTick) / Math.max(1, act.endTick - act.startTick)));
        const dist = Math.hypot(act.to.x - act.from.x, act.to.y - act.from.y);
        h = 4 * (0.8 + dist * 0.18) * k * (1 - k);
      }
      v.model.root.position.set(x, h, y);
      v.model.root.rotation.y = yawOf(lerpAngle(v.facingPrev, v.facingCurr, Math.min(1, alpha * 1.5)));
      v.model.root.visible = !v.hidden;
      this.throneMarks(v, x, y, tickF, t);
      this.kitchenMarks(v, x, y, tickF, t);
      if (v.unit.type === 'fighter' && v.unit.fighterId === 'boomer') this.updateSpin(v, t);
      if (v.unit.type === 'fighter') {
        const act = v.unit.action;
        const home = v.unit.alive && !v.hidden && act?.kind === 'dash' && act.home ? act.home : null;
        this.shop.syncThread(v.unit.id, home, { x, y }, home && act?.kind === 'dash' ? act.dir : 0, this.shotColor(v.unit));
      }
      if (v.unit.type === 'fighter' && (v.unit.fighterId === 'tremor' || v.unit.drumUntilTick !== undefined)) {
        const u = v.unit;
        const wind = Math.max(1, (getFighter('tremor').attack.windupSec ?? 0.3) * 30);
        const sk = u.alive && u.fighterId === 'tremor' && u.sweep && tickF < u.sweep.fireTick ? 1 - (u.sweep.fireTick - tickF) / wind : null;
        const drum = u.alive && (u.drumUntilTick ?? 0) > this.simTick;
        this.shop.syncTremor(u.id, { x, y }, sk, drum, this.shotColor(u), t, !v.hidden);
        // 궁극기 동안에는 북채가 쉬지 않고 오르내린다
        if (drum && u.fighterId === 'tremor') (v.model as FighterModel).setSweep?.(0.4 + 0.4 * Math.abs(Math.sin(t * 16)));
      }
      if (v.unit.type === 'fighter' && 'setSweep' in v.model && !((v.unit.drumUntilTick ?? 0) > this.simTick && v.unit.alive)) {
        const sw = v.unit.alive ? v.unit.sweep : undefined;
        const wind = Math.max(1, (getFighter(v.unit.fighterId).attack.windupSec ?? 0.3) * 30);
        v.model.setSweep?.(sw && tickF < sw.fireTick ? 1 - (sw.fireTick - tickF) / wind : null);
      }
      if (v.unit.type === 'fighter' && 'setWallPose' in v.model) v.model.setWallPose?.((v.unit.hookAttachedUntilTick ?? 0) > this.simTick && v.unit.alive);
      v.model.update(t, dt);
    }
    {
      const vf: { id: EntityId; fighter: Fighter; pos: Vec2; hidden: boolean }[] = [];
      for (const v of this.units.values()) if (v.unit.type === 'fighter' && v.unit.fighterId === 'velika') vf.push({ id: v.unit.id, fighter: v.unit, pos: { x: v.model.root.position.x, y: v.model.root.position.z }, hidden: v.hidden });
      this.velika.updateChains(vf, this.simTick, tickF, t);
      this.velika.updateCages(this.simTick, t, dt, (id) => { const r = this.units.get(id); return r && !r.hidden ? { x: r.model.root.position.x, y: r.model.root.position.z } : undefined; });
      for (const [id, pd] of this.pendingDash) {
        const dv = this.units.get(id);
        const u = dv?.unit;
        const dashing = u?.type === 'fighter' && u.action?.kind === 'hookDash';
        if (dashing && this.simTick - pd.startTick < 60) continue;
        this.pendingDash.delete(id);
        const stop = u && u.type === 'fighter' ? { ...u.pos } : pd.to;
        // 실제 멈춘 자리(사거리 끝을 넘지 않게)
        const full = Math.hypot(pd.to.x - pd.from.x, pd.to.y - pd.from.y) || 1;
        const got = Math.min(full, Math.hypot(stop.x - pd.from.x, stop.y - pd.from.y));
        const end = got < 0.3 ? pd.from : { x: pd.from.x + ((pd.to.x - pd.from.x) / full) * got, y: pd.from.y + ((pd.to.y - pd.from.y) / full) * got };
        if (got >= 0.3) this.velika.velikaDash(pd.from, end, pd.locked && got >= full - 0.05);
      }
      this.velika.frameEffects(dt);
    }
    for (const s of this.shots.values()) {
      s.obj.position.set(lerp(s.prev.x, s.curr.x, alpha), s.lift ?? 0.6, lerp(s.prev.y, s.curr.y, alpha));
      if (s.shop) this.shop.animateShot(s.obj, { x: s.curr.x - s.prev.x, y: s.curr.y - s.prev.y }, Math.hypot(s.curr.x - s.prev.x, s.curr.y - s.prev.y) * 30 * dt, t, dt);
      (s.obj.userData.anim as ((tt: number) => void) | undefined)?.(t);
      if (s.ropeOf !== undefined) {
        const o = this.units.get(s.ropeOf)?.model.root.position;
        if (o) this.troupe.rope(s.ropeOf, { x: o.x, y: o.z }, { x: s.obj.position.x, y: s.obj.position.z }, s.ropeColor!);
      }
      if (s.obj.userData.spin) s.obj.rotation.y += dt * (s.obj.userData.spin as number);
      if (s.obj.userData.rollObj) (s.obj.userData.rollObj as THREE.Object3D).rotation.x += dt * 11;
      if (s.fan) {
        // 치유파: 원점은 시전 지점에 두고 반지름만 (보간된) 파면 거리로 키운다
        const r = Math.hypot(s.obj.position.x - s.fan.origin.x, s.obj.position.z - s.fan.origin.y);
        s.obj.position.set(s.fan.origin.x, 0.06, s.fan.origin.y);
        this.nfx3.fanUpdate(s.obj, r, s.fan.range);
        continue;
      }
      if (s.chain) {
        const owner = s.ownerId !== undefined ? this.units.get(s.ownerId) : undefined;
        const o = owner ? owner.model.root.position : s.obj.position;
        const to = s.obj.position;
        const dx = to.x - o.x;
        const dz = to.z - o.z;
        const dl = Math.max(0.001, Math.hypot(dx, dz));
        s.chain.setPath({ x: o.x + (dx / dl) * 0.3, y: 0.6, z: o.z + (dz / dl) * 0.3 }, { x: to.x, y: 0.6, z: to.z }, 1);
      }
    }
    for (const l of this.lobs.values()) {
      if (l.fx) {
        l.fx.update(tickF, t);
        continue;
      }
      if (l.slam) {
        // 양손에서 직선으로 뻗은 사슬 두 가닥이 조준 지점에서 만난다(처음 0.17초 동안 뻗고, 터질 때까지 팽팽). 원은 점점 진해진다
        const k = Math.min(1, Math.max(0, (tickF - l.start) / Math.max(1, l.end - l.start)));
        (l.marker.material as THREE.MeshBasicMaterial).opacity = 0.3 + 0.5 * k;
        const owner = l.ownerId !== undefined ? this.units.get(l.ownerId) : undefined;
        const op = owner ? owner.model.root.position : { x: l.from.x, z: l.from.y };
        const dirX = l.to.x - op.x;
        const dirZ = l.to.y - op.z;
        const dl = Math.max(0.001, Math.hypot(dirX, dirZ));
        const px = -dirZ / dl;
        const pz = dirX / dl;
        const reach = 1 - Math.pow(1 - Math.min(1, (tickF - l.start) / 5), 3);
        (l.chains ?? []).forEach((c, i) => {
          const side = i === 0 ? 1 : -1;
          c.setPath({ x: op.x + px * CHAIN_HAND_SPREAD * side, y: 0.55, z: op.z + pz * CHAIN_HAND_SPREAD * side }, { x: l.to.x, y: 0.3, z: l.to.y }, reach);
        });
        continue;
      }
      const total = Math.max(1, l.end - l.start);
      const dist = Math.hypot(l.to.x - l.from.x, l.to.y - l.from.y);
      // 짧게 던지는 폭탄(점프 폭탄 등)은 0.3초 만에 떨어져 바닥에서 깜빡이다 터진다. 긴 포물선은 끝까지 날아간다.
      // landTick이 있으면(FUSE 등) 그때 떨어져 터질 때까지 깜빡인다
      const flight = l.land !== undefined ? Math.max(1, l.land - l.start) : dist < 2 ? Math.min(total, 9) : total;
      const e = tickF - l.start;
      const k = Math.min(1, Math.max(0, e / flight));
      const height = dist < 2 ? 1.2 : LOB_HEIGHT;
      l.shell.position.set(lerp(l.from.x, l.to.x, k), 0.3 + 4 * height * k * (1 - k), lerp(l.from.y, l.to.y, k));
      if (l.ink) {
        const host = k >= 1 && l.stuck !== undefined ? this.units.get(l.stuck) : undefined;
        if (host) l.shell.position.set(host.model.root.position.x, 1.15, host.model.root.position.z + 0.35);
        else if (k >= 1) l.shell.position.y = 0.2;
        l.shell.visible = !host?.hidden;
        l.marker.position.set(host ? host.model.root.position.x : l.to.x, 0.04, host ? host.model.root.position.z : l.to.y);
        l.marker.visible = !host?.hidden;
      }
      if (l.flask) {
        l.shell.rotation.z = t * 14;
        l.shell.rotation.x = t * 5;
        (l.shell.userData.anim as ((tt: number) => void) | undefined)?.(t);
      }
      if (k >= 1) {
        const left = Math.max(0, (l.end - tickF) / 30);
        const freq = left > 1 ? 3 : left > 0.4 ? 7 : 14;
        const on = Math.sin(t * freq * Math.PI * 2) > 0;
        const flash = l.shell.userData.flash as ((o: boolean, c: string) => void) | undefined;
        if (flash) flash(on, this.shotColorFromMarker(l));
        else (l.shell.material as THREE.MeshToonMaterial).color.set(on ? '#ffffff' : this.shotColorFromMarker(l));
        l.shell.scale.setScalar(((l.shell.userData.baseScale as number | undefined) ?? 1.1) + (on ? 0.15 : 0));
      }
    }
    for (const g of this.zones.values()) {
      if (!g.userData.gust && !g.userData.still) g.rotation.y = t * 0.3;
      (g.userData.anim as ((tt: number) => void) | undefined)?.(t);
    }
    for (const pool of this.firePools.values()) pool.update(t, tickF);
    for (const s of this.shots.values()) {
      if (s.orb) {
        this.nfx3.orbAnim(s.obj, t);
        const now = { x: s.obj.position.x, y: s.obj.position.z };
        const last = s.orb.last ?? now;
        const n = Math.min(8, Math.floor(Math.hypot(now.x - last.x, now.y - last.y) / 0.4));
        for (let i = 1; i <= n; i++) this.nfx3.orbTrail(lerp(last.x, now.x, i / n), lerp(last.y, now.y, i / n), s.orb.color, s.obj.position.y);
        s.orb.last = n > 0 ? now : last;
        continue;
      }
      if (s.ember) {
        this.ember.bulletAnim(s.obj, t);
        // 불티는 프레임 수와 상관없이 지나온 길을 따라 0.45타일마다
        const now = { x: s.obj.position.x, y: s.obj.position.z };
        const last = s.ember.last ?? now;
        const n = Math.min(8, Math.floor(Math.hypot(now.x - last.x, now.y - last.y) / 0.45));
        for (let i = 1; i <= n; i++) this.ember.trailSpark(lerp(last.x, now.x, i / n), lerp(last.y, now.y, i / n), s.obj.position.y, s.ember.dir, s.ember.color, s.ember.big);
        s.ember.last = n > 0 ? now : last;
        continue;
      }
      if (s.moss) {
        const now = { x: s.obj.position.x, y: s.obj.position.z };
        // 이끼 먼지: 지나온 길을 따라 0.5타일마다 하나
        const last = s.moss.last ?? now;
        const n = Math.min(10, Math.floor(Math.hypot(now.x - last.x, now.y - last.y) / 0.5));
        for (let i = 1; i <= n; i++) this.nfx.mossTrail(lerp(last.x, now.x, i / n), lerp(last.y, now.y, i / n));
        s.moss.last = n > 0 ? now : last;
        continue;
      }
      if (!s.rocket) continue;
      if (s.thunder) this.thunder.spearAnim(s.obj, t);
      else this.nfx.rocketAnim(s.obj, t);
      // 연기는 프레임 수와 상관없이 지나온 길을 따라 0.3타일마다 하나씩(느린 화면에서도 꼬리가 끊기지 않게)
      const now = { x: s.obj.position.x, y: s.obj.position.z };
      const last = s.rocket.last ?? now;
      const n = Math.min(12, Math.floor(Math.hypot(now.x - last.x, now.y - last.y) / 0.3));
      for (let i = 1; i <= n; i++) {
        const k = i / n;
        if (s.thunder) this.thunder.spearTrail(lerp(last.x, now.x, k), lerp(last.y, now.y, k));
        else this.nfx.rocketSmoke(lerp(last.x, now.x, k), lerp(last.y, now.y, k));
      }
      s.rocket.last = n > 0 ? now : last;
    }
    for (let i = this.blastQueue.length - 1; i >= 0; i--) {
      this.blastQueue[i]!.age += dt;
      if (this.blastQueue[i]!.age > 8) this.blastQueue.splice(i, 1); // 터지지 않고 사라진 병(오래된 기록)
    }
    this.nfx.frame(dt);
    this.nfx3.frame(dt, t);
    this.snare.update(tickF, t);
    this.snare.frame(dt);
    this.mite.update(tickF, dt);
    this.mite.frame(dt);
    this.arcade.frame(dt, t);
    this.shop.frame(dt, t, tickF);
    this.throne.souls(this.lastSim?.souls ?? [], (s) => (s.team === this.myTeam ? SHOT_COLOR.ally! : SHOT_COLOR.enemy!), tickF, t);
    this.throne.frame(dt);
    this.kitchen.frame(dt);
    this.troupe.frame(dt);
    this.evo.frame(dt, t);
    this.thunder.frame(dt);
    this.ember.frame(dt);
    this.karia.frame(t, alpha);
    if (this.ballView) {
      const bv = this.ballView;
      const body = bv.root.getObjectByName('ball-body')!;
      const carrier = bv.carrierId !== null ? this.units.get(bv.carrierId) : undefined;
      if (carrier && !carrier.hidden) {
        // 든 사람 앞쪽 발밑에 붙인다(바라보는 방향)
        const p = carrier.model.root.position;
        const yaw = carrier.model.root.rotation.y;
        bv.root.position.set(p.x + Math.sin(yaw) * 0.55, 0, p.z + Math.cos(yaw) * 0.55);
        body.position.y = 0.32 + Math.abs(Math.sin(t * 9)) * 0.08;
        body.scale.setScalar(1.12 + 0.06 * (0.5 + 0.5 * Math.sin(t * 8)));
        const halo = bv.root.getObjectByName('ball-halo') as THREE.Mesh | undefined;
        if (halo) {
          halo.visible = true;
          halo.rotation.y = t * 1.8;
          halo.scale.setScalar(1 + 0.12 * Math.sin(t * 8));
          this.ballHaloMat.opacity = 0.72 + 0.2 * (0.5 + 0.5 * Math.sin(t * 8));
        }
      } else {
        const x = lerp(bv.prev.x, bv.curr.x, alpha);
        const y = lerp(bv.prev.y, bv.curr.y, alpha);
        const moved = Math.hypot(x - bv.root.position.x, y - bv.root.position.z);
        bv.spin += moved / 0.3;
        bv.root.position.set(x, 0, y);
        body.position.y = 0.3;
        body.scale.setScalar(1);
        body.rotation.x = bv.spin;
        const halo = bv.root.getObjectByName('ball-halo') as THREE.Mesh | undefined;
        if (halo) halo.visible = false;
      }
      bv.root.visible = !carrier?.hidden;
    }
    for (const g of this.crystals.values()) {
      const gem = g.getObjectByName('gem')!;
      const ph = g.userData.phase as number;
      gem.position.y = 0.6 + Math.sin(t * 2.4 + ph) * 0.1;
      gem.rotation.y = t * 1.6 + ph;
    }
    // 돌진 중이면 발밑에서 먼지
    this.dustTimer -= dt;
    if (this.dustTimer <= 0) {
      this.dustTimer = 0.07;
      for (const v of this.units.values()) {
        if (v.unit.type === 'fighter' && v.unit.action?.kind === 'dash') {
          this.dust({ x: v.model.root.position.x, y: v.model.root.position.z });
        }
      }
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

    const me = this.units.get(this.followId);
    // BEACON: 등불 새를 조종하는 동안 화면은 새를 따라간다
    const bird = me?.unit.type === 'fighter' && me.unit.birdId !== undefined ? this.shots.get(me.unit.birdId) : undefined;
    const focus = bird ? new THREE.Vector3(bird.obj.position.x, 0, bird.obj.position.z) : me ? me.model.root.position.clone() : new THREE.Vector3(this.grid.width / 2, 0, this.grid.height / 2);
    // MASQUE 궁극기: 쏘는 쪽이 멀리 보이도록 화면을 민다
    if (me?.unit.type === 'fighter' && me.unit.finale) focus.add(new THREE.Vector3(Math.cos(me.unit.finale.dir) * 5, 0, Math.sin(me.unit.finale.dir) * 4));
    this.updateAim(me);
    this.map.update(t, dt, me ? { x: focus.x, y: focus.z } : null);
    this.updateCamera(focus, dt);
  }

  private updateCamera(focus: THREE.Vector3, dt: number) {
    // 맵 가장자리 밖을 너무 많이 보여주지 않도록 초점을 제한한다
    const halfH = CAM_DIST * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfW = halfH * (this.w / this.h);
    const clamp = (v: number, size: number, half: number, margin: number) =>
      size <= half * 2 - margin * 2 ? size / 2 : Math.min(Math.max(v, half - margin), size - half + margin);
    const tx = clamp(focus.x, this.grid.width, halfW * 0.9, 1);
    const tz = clamp(focus.z, this.grid.height, halfH * 0.75, 1.5);
    const goal = new THREE.Vector3(tx, 0, tz);
    if (!this.camInit) {
      this.camTarget.copy(goal);
      this.camInit = true;
    } else {
      this.camTarget.lerp(goal, 1 - Math.exp(-dt * 8));
    }
    const back = CAM_DIST * Math.cos(CAM_PITCH) * (this.flipped ? -1 : 1);
    this.camera.position.set(this.camTarget.x, CAM_DIST * Math.sin(CAM_PITCH), this.camTarget.z + back);
    if (this.shakeLeft > 0) {
      this.shakeLeft = Math.max(0, this.shakeLeft - dt);
      const off = this.shakeAmp * (this.shakeLeft / this.shakeDur);
      this.camera.position.x += (Math.random() - 0.5) * 2 * off;
      this.camera.position.z += (Math.random() - 0.5) * 2 * off;
    }
    this.camera.lookAt(this.camTarget);
  }

  // ───────────── 조준 표시 ─────────────

  setAim(spec: AimSpec | null) {
    this.aim = spec;
  }

  private aimShape(fighterId: string, which: 'attack' | 'super', rangeOverride?: number, kindOverride?: AimSpec['kindOverride']): THREE.Object3D {
    const key = `${fighterId}|${which}|${rangeOverride ?? ''}|${kindOverride ?? ''}|${this.skinOf(this.followId) ?? ''}`;
    let obj = this.aimShapes.get(key);
    if (obj) return obj;
    const def = getFighter(fighterId as Fighter['fighterId']);
    const sourceDef = which === 'super' && this.aim?.superSourceId ? getFighter(this.aim.superSourceId) : def;
    const d = which === 'attack' ? def.attack : sourceDef.super;
    // 사슬 내려치기(Chainer Q)는 직선이 아니라 조준 지점의 원
    const slamRadius = which === 'attack' && !kindOverride && 'chainSlam' in d && d.chainSlam ? d.chainSlam.radius : 0;
    const kind = slamRadius ? 'lob' : (kindOverride ?? d.kind);
    const range = kindOverride === 'line' ? 1 : rangeOverride ?? d.range;
    const color = which === 'attack' ? '#ffffff' : '#ffd23f';
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide });
    const group = new THREE.Group();
    const flat = (geo: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      group.add(m);
      return m;
    };
    switch (kind) {
      case 'spread':
      case 'melee': {
        // BELLOWS: 나란히 나가는 폭만큼의 띠
        const band = 'parallelWidth' in d && d.parallelWidth ? d.parallelWidth : 0;
        if (band) {
          flat(new THREE.PlaneGeometry(range, band).translate(range / 2, 0, 0));
          break;
        }
        // 한 발이 곧게 나가는 spread(FLINT·PARCEL·COG 평타, SLUGGER 궁극기): 일자 표시(멀리 튕기는 공은 12칸까지만)
        if (kind === 'spread' && ((d.count === 1 && d.spreadDeg === 0) || ('charge' in d && d.charge) || ('gears' in d && d.gears) || ('hop' in d && d.hop))) {
          const len = Math.min(range, 12);
          const geo = new THREE.PlaneGeometry(len, 'projectileRadius' in d && d.projectileRadius ? d.projectileRadius * 2 : 0.35);
          geo.translate(len / 2, 0, 0);
          flat(geo);
          break;
        }
        const spread = THREE.MathUtils.degToRad(kindOverride === 'melee' ? 360 : Math.max(8, d.spreadDeg));
        // 로컬 +x 방향을 중심으로 한 부채꼴 (평면 → 회전 후 월드 +x)
        // 아주 멀리 튕겨 다니는 공(SLUGGER 36칸)은 조준 표시를 12칸까지만 그린다
        flat(new THREE.CircleGeometry(Math.min(range, 12), 40, -spread / 2, spread));
        break;
      }
      case 'burst':
      case 'dash': {
        // VOLTA: 흩뿌리는 평타는 RIVET처럼 부채꼴
        if (kind === 'burst' && 'scatter' in d && d.scatter) {
          const sc = THREE.MathUtils.degToRad(d.spreadDeg);
          flat(new THREE.CircleGeometry(range, 40, -sc / 2, sc));
          break;
        }
        // CASK 산탄 두 번: 한 번에 나가는 volleySize발의 부채꼴(spreadDeg) 전체를 사거리까지 보여 준다
        if (kind === 'burst' && 'volleySize' in d && d.volleySize && d.volleySize > 1) {
          const vs = THREE.MathUtils.degToRad(d.spreadDeg);
          flat(new THREE.CircleGeometry(range, 40, -vs / 2, vs));
          break;
        }
        // SNARE 부채꼴(burstFan): 퍼짐 각도를 발 수로 나눈 방향선 3개(-spreadDeg/2 … +spreadDeg/2, 2.4.1 기준 -9° / 0° / +9°), 길이 = 사거리
        if (kind === 'burst' && 'burstFan' in d && d.burstFan && d.count > 1) {
          const half = THREE.MathUtils.degToRad(d.spreadDeg) / 2;
          for (let i = 0; i < d.count; i++) {
            const ang = -half + (i * 2 * half) / (d.count - 1);
            const pivot = new THREE.Group();
            pivot.rotation.y = -ang;
            const lineGeo = new THREE.PlaneGeometry(range, 0.2);
            lineGeo.translate(range / 2, 0, 0);
            const line = new THREE.Mesh(lineGeo, mat);
            line.rotation.x = -Math.PI / 2;
            pivot.add(line);
            // 화살이 닿는 끝 표시(얇은 사각 점)
            const tipGeo = new THREE.CircleGeometry(0.2, 16);
            const tip = new THREE.Mesh(tipGeo, mat);
            tip.rotation.x = -Math.PI / 2;
            tip.position.set(range, 0, 0);
            pivot.add(tip);
            group.add(pivot);
          }
          break;
        }
        // 넓은 탄(KARIA Q 폭 1.35)은 탄 지름만큼 넓게
        const wide = 'projectileRadius' in d && d.projectileRadius ? d.projectileRadius * 2 : 0;
        const width = kind === 'dash' ? 0.9 : wide || 0.35;
        const geo = new THREE.PlaneGeometry(range, width);
        geo.translate(range / 2, 0, 0);
        flat(geo);
        break;
      }
      case 'shockwave': {
        // KARIA R: 폭 3.5 × 이동 거리 5 직사각형
        const w = 'shockwave' in d && d.shockwave ? d.shockwave.width : 3.5;
        const geo = new THREE.PlaneGeometry(range, w);
        geo.translate(range / 2, 0, 0);
        flat(geo);
        break;
      }
      case 'chain':
      case 'steal': {
        const geo = new THREE.PlaneGeometry(range, 0.35);
        geo.translate(range / 2, 0, 0);
        flat(geo);
        break;
      }
      case 'radial':
        flat(new THREE.CircleGeometry(range, 48));
        break;
      case 'lob': {
        const r = slamRadius || ('aoeRadius' in d && d.aoeRadius) || 1.5;
        const target = flat(new THREE.CircleGeometry(r, 40));
        target.name = 'lobTarget';
        // ALEMBIC: 터지는 범위(안쪽 원) 밖에 불길 웅덩이 반지름 링을 따로 보여 준다
        const pool = 'puddle' in d && d.puddle ? d.puddle.radius : 0;
        if (pool) flat(new THREE.RingGeometry(pool - 0.07, pool, 40));
        // BLOT 궁극기: 작은 덩이가 떨어질 자리
        if ('splits' in d && d.splits) {
          const sp = d.splits;
          for (let i = 0; i < sp.count; i++) {
            const sa = (i * Math.PI * 2) / sp.count;
            flat(new THREE.RingGeometry(sp.aoeRadius - 0.06, sp.aoeRadius, 28)).position.set(Math.cos(sa) * sp.dist, 0, Math.sin(sa) * sp.dist);
          }
        }
        if (slamRadius) {
          // 사슬 내려치기: 목표 원 + 양손에서 뻗어 조준 지점에서 만나는 직선 사슬 두 가닥(위치는 setAim이 매 프레임 갱신)
          flat(new THREE.RingGeometry(r - 0.07, r, 40));
          const chains = [this.makeChain(this.followId, SHOT_COLOR.ally!, 0.75), this.makeChain(this.followId, SHOT_COLOR.ally!, 0.75)]; // 내 조준이라 우리 팀 파랑
          for (const c of chains) group.add(c.mesh);
          group.userData.chains = chains;
          group.userData.slam = true;
        }
        break;
      }
      case 'summon': {
        // TOTEM 골렘: 앞쪽 소환 위치(spawnDist)의 원 + 그 방향의 얇은 길(사거리)
        const sm = 'summon' in d && d.summon ? d.summon : null;
        const at = sm?.spawnDist ?? 1.2;
        const rr = (sm?.radius ?? 0.46) + 0.2;
        const lane = new THREE.PlaneGeometry(range, 0.28);
        lane.translate(range / 2, 0, 0);
        flat(lane);
        // 소환 위치는 길보다 진하게(골렘이 서는 자리)
        const spotMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
        for (const geo of [new THREE.CircleGeometry(rr, 28), new THREE.RingGeometry(rr + 0.05, rr + 0.16, 28)]) {
          const m = new THREE.Mesh(geo, spotMat);
          m.rotation.x = -Math.PI / 2;
          m.position.set(at, 0.01, 0);
          group.add(m);
        }
        break;
      }
      case 'wave': {
        // TUNER 치유 공명파(임시): 조준 방향 부채꼴(데이터 각도·사거리), 치유라 초록
        const healMat = new THREE.MeshBasicMaterial({ color: '#6dff9a', transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide });
        const wspread = THREE.MathUtils.degToRad(Math.max(8, d.spreadDeg));
        const m = new THREE.Mesh(new THREE.CircleGeometry(range, 48, -wspread / 2, wspread), healMat);
        m.rotation.x = -Math.PI / 2;
        group.add(m);
        break;
      }
      case 'trap': {
        // SNARE 숨은 덫: 조준 지점을 중심으로 한 정삼각형 꼭짓점 3곳에 덫 판정 크기(반지름 1.2)의 점. 꼭짓점 하나가 조준 방향(+x)이다
        const tp = 'trap' in d && d.trap ? d.trap : null;
        const R = (tp?.spacing ?? 1.6) / Math.sqrt(3);
        const tr = tp?.radius ?? 1.2;
        const coreMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
        for (let i = 0; i < (tp?.count ?? 3); i++) {
          const a = (i * Math.PI * 2) / (tp?.count ?? 3);
          const x = Math.cos(a) * R;
          const z = Math.sin(a) * R;
          for (const [geo, mt] of [[new THREE.CircleGeometry(tr, 28), mat], [new THREE.RingGeometry(tr - 0.07, tr, 28), coreMat], [new THREE.CircleGeometry(0.12, 12), coreMat]] as const) {
            const m = new THREE.Mesh(geo, mt);
            m.rotation.x = -Math.PI / 2;
            m.position.set(x, 0.01, z);
            group.add(m);
          }
        }
        break;
      }
      case 'gust': {
        const sp = THREE.MathUtils.degToRad(d.spreadDeg);
        flat(new THREE.CircleGeometry(range, 40, -sp / 2, sp));
        break;
      }
      case 'storm': {
        // DUNE 모래폭풍: 조준 지점에 반지름 원(지점 조준)
        const zr = 'storm' in d && d.storm ? d.storm.radius : 1.5;
        const target = flat(new THREE.CircleGeometry(zr, 48));
        target.name = 'lobTarget';
        flat(new THREE.RingGeometry(zr - 0.08, zr, 48));
        break;
      }
      case 'aura':
        flat(new THREE.RingGeometry(('aura' in d && d.aura ? d.aura.radius : 3) - 0.1, 'aura' in d && d.aura ? d.aura.radius : 3, 64));
        break;
      case 'rush': {
        const rr = 'rush' in d && d.rush ? d.rush.radius : 4;
        flat(new THREE.RingGeometry(rr - 0.1, rr, 64));
        break;
      }
      case 'depot': {
        const at = 'depot' in d && d.depot ? d.depot.spawnDist : 1.3;
        const spot = flat(new THREE.CircleGeometry(0.66, 28));
        spot.position.x = at;
        break;
      }
      case 'reel':
        flat(new THREE.PlaneGeometry(range, (('projectileRadius' in d && d.projectileRadius) || 0.25) * 2).translate(range / 2, 0, 0));
        flat(new THREE.RingGeometry(0.28, 0.4, 24)).position.x = range;
        break;
      case 'pages': {
        const sp = THREE.MathUtils.degToRad(d.spreadDeg);
        flat(new THREE.CircleGeometry(range, 40, -sp / 2, sp));
        break;
      }
      case 'flame': {
        // SIZZLE 불길: 판정 그대로의 부채꼴
        const arc = THREE.MathUtils.degToRad('flame' in d && d.flame ? d.flame.arcDeg : 30);
        flat(new THREE.CircleGeometry(range, 32, -arc / 2, arc));
        break;
      }
      case 'cups':
      case 'guard':
      case 'drum':
      case 'spin':
      case 'head':
        // BASTION 방패·MITE 머리·KETTLE 찻잔: 이동·조준 없는 즉시 발동이라 조준 표시를 그리지 않는다
        break;
      case 'mine': {
        // MITE 폭탄: 던지는 지점(스틱 비율 × 사거리, 최소 LOB_MIN_DIST 0.2칸) 중심의 정n각형 꼭짓점에 접촉 원(반지름 = 데이터 mine.radius) + 폭탄 자리 점.
        // 꼭짓점 하나가 조준 방향(+x). sim의 polygonSpots와 같은 외접 반지름(한 변 / (2 sin(π/n)))이라 미리보기와 착지 위치가 같다
        const mk = 'mine' in d && d.mine ? d.mine : null;
        const n = mk?.sides ?? 3;
        const R = (mk?.spacing ?? 0.8) / (2 * Math.sin(Math.PI / n));
        const cr = mk?.radius ?? 0.5;
        const coreMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide });
        for (let i = 0; i < n; i++) {
          const a = (i * Math.PI * 2) / n;
          const x = Math.cos(a) * R;
          const z = Math.sin(a) * R;
          for (const [geo, mt] of [[new THREE.CircleGeometry(cr, 36), mat], [new THREE.RingGeometry(cr - 0.07, cr, 36), coreMat], [new THREE.CircleGeometry(0.14, 12), coreMat]] as const) {
            const m = new THREE.Mesh(geo, mt);
            m.rotation.x = -Math.PI / 2;
            m.position.set(x, 0.01, z);
            group.add(m);
          }
        }
        break;
      }
      case 'cabinet': {
        // ARCADE 기계: 조준 지점(스틱 비율 × cabinet.maxAimRange)에 기계 자리(작은 원) + auraRadius 보라 원 미리보기
        const cb = 'cabinet' in d && d.cabinet ? d.cabinet : null;
        const ar = cb?.auraRadius ?? 2.5;
        const purple = new THREE.MeshBasicMaterial({ color: '#9b5cff', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
        const purpleEdge = new THREE.MeshBasicMaterial({ color: '#b98cff', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
        for (const [geo, mt, y] of [[new THREE.CircleGeometry(ar, 64), purple, 0.005], [new THREE.RingGeometry(ar - 0.08, ar, 64), purpleEdge, 0.008], [new THREE.CircleGeometry((cb?.radius ?? 0.6) + 0.1, 24), purpleEdge, 0.012]] as const) {
          const m = new THREE.Mesh(geo, mt);
          m.rotation.x = -Math.PI / 2;
          m.position.y = y;
          group.add(m);
        }
        break;
      }
      case 'battery': {
        // MORTAR 폭탄 포탑: 조준 지점(스틱 비율 × 사거리)에 포탑 자리 원 + 포탄 사거리(fireRange) 옅은 링
        const bt = 'battery' in d && d.battery ? d.battery : null;
        const rr = (bt?.radius ?? 0.5) + 0.2;
        const rng = bt?.fireRange ?? 8;
        const spotMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
        const faint = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
        for (const [geo, mt, y] of [[new THREE.CircleGeometry(rr, 28), spotMat, 0.01], [new THREE.RingGeometry(rr + 0.05, rr + 0.14, 28), spotMat, 0.01], [new THREE.RingGeometry(rng - 0.07, rng, 64), faint, 0.005]] as const) {
          const m = new THREE.Mesh(geo, mt);
          m.rotation.x = -Math.PI / 2;
          m.position.y = y;
          group.add(m);
        }
        break;
      }
      case 'turret': {
        // SPARK 포탑: 설치 위치(앞 spawnDist) 원 + 그 자리를 중심으로 한 사거리 옅은 링
        const tt = 'turret' in d && d.turret ? d.turret : null;
        const at = tt?.spawnDist ?? 1.4;
        const rr = (tt?.radius ?? 0.4) + 0.2;
        const rng = tt?.range ?? range;
        const spotMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
        const faint = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
        for (const [geo, mt, y] of [[new THREE.CircleGeometry(rr, 28), spotMat, 0.01], [new THREE.RingGeometry(rr + 0.05, rr + 0.14, 28), spotMat, 0.01], [new THREE.RingGeometry(rng - 0.07, rng, 64), faint, 0.005]] as const) {
          const m = new THREE.Mesh(geo, mt);
          m.rotation.x = -Math.PI / 2;
          m.position.set(at, y, 0);
          group.add(m);
        }
        break;
      }
      case 'barrage': {
        // ORBIT 포격: 조준 원(흩어짐 반지름) + 한 발의 폭발 반지름 + 낙하 지점 점들(대략적인 예시 위치)
        const b = 'barrage' in d && d.barrage ? d.barrage : null;
        const scatter = b?.scatter ?? 1.6;
        const blast = b?.radius ?? 1;
        const target = flat(new THREE.CircleGeometry(scatter, 48));
        target.name = 'lobTarget';
        flat(new THREE.RingGeometry(scatter - 0.07, scatter, 48));
        flat(new THREE.RingGeometry(blast - 0.05, blast, 32));
        const dotMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
        const n = b?.shots ?? 6;
        for (let i = 0; i < n; i++) {
          const a = i * 2.4;
          const rr = i === 0 ? 0 : scatter * 0.72 * (0.45 + 0.55 * ((i * 5) % n) / n);
          const dot = new THREE.Mesh(new THREE.CircleGeometry(0.1, 12), dotMat);
          dot.rotation.x = -Math.PI / 2;
          dot.position.set(Math.cos(a) * rr, 0.01, Math.sin(a) * rr);
          group.add(dot);
        }
        break;
      }
      case 'quake':
        // TREMOR: 내 주위 원(벽 너머도 맞는다)
        flat(new THREE.CircleGeometry(range, 56));
        flat(new THREE.RingGeometry(range - 0.08, range, 56));
        break;
      case 'roll':
        group.add(WorkshopFx.rollAim(mat));
        break;
      case 'converge':
        group.add(WorkshopFx.convergeAim(mat));
        break;
      case 'wall': {
        // KILN 흙벽: 실제로 설 칸에 맞춰 한 칸씩(위치는 updateAim이 격자에 맞춘다)
        const n = 'wall' in d && d.wall ? d.wall.tiles : 3;
        for (let i = 0; i < n; i++) flat(new THREE.PlaneGeometry(0.94, 0.94)).position.x = i - (n - 1) / 2;
        break;
      }
      case 'gale':
        flat(new THREE.PlaneGeometry(range, 'gale' in d && d.gale ? d.gale.width : 4).translate(range / 2, 0, 0));
        break;
      case 'line': {
        // 길이 1칸짜리 띠를 updateAim이 실제 길이로 늘인다
        const w = which === 'super' ? (sourceDef.super.projectileRadius ?? 0.25) * 2 : def.sniperKit?.width ?? (def.soulKit?.radius ?? 0.3) * 2;
        flat(new THREE.PlaneGeometry(1, w).translate(0.5, 0, 0));
        break;
      }
      case 'thrust':
        flat(new THREE.PlaneGeometry(range, 'thrustWidth' in d ? d.thrustWidth ?? 0.9 : 0.9).translate(range / 2, 0, 0));
        break;
      case 'finale': {
        const cone = THREE.MathUtils.degToRad('finale' in d && d.finale ? d.finale.coneDeg : 60);
        flat(new THREE.CircleGeometry(range, 40, -cone / 2, cone));
        break;
      }
      case 'bird': {
        // BEACON 등불 새: 처음 날아갈 방향(길이는 화면 안까지만)
        flat(new THREE.PlaneGeometry(range, 0.5).translate(range / 2, 0, 0));
        break;
      }
      case 'leap': {
        if (('upgrade' in d && d.upgrade) || ('plunge' in d && d.plunge)) {
          // COG·KINGER: 내려찍는 범위 그대로
          const sr = d.aoeRadius ?? 2;
          flat(new THREE.CircleGeometry(sr, 40));
          flat(new THREE.RingGeometry(sr - 0.08, sr, 40));
          break;
        }
        flat(new THREE.CircleGeometry(0.7, 32));
        flat(new THREE.RingGeometry(0.8, 0.95, 32));
        break;
      }
      case 'zone': {
        // SHARD 궁극기 같은 지대: 조준 지점에 깔릴 지대 반지름의 원 + 테두리 링(지점 조준이라 lob처럼 움직인다)
        const zr = 'zone' in d && d.zone ? d.zone.radius : 2;
        const target = flat(new THREE.CircleGeometry(zr, 48));
        target.name = 'lobTarget';
        flat(new THREE.RingGeometry(zr - 0.08, zr, 48));
        break;
      }
    }
    // 방어선: 새 종류를 데이터에 추가하고 위 switch에 넣는 것을 잊으면 아무것도 안 보이는 조각이 되므로, 사거리 직선이라도 그린다
    if (kind !== 'guard' && kind !== 'head' && kind !== 'drum' && kind !== 'cups' && !group.children.length) {
      const geo = new THREE.PlaneGeometry(range, 0.5);
      geo.translate(range / 2, 0, 0);
      flat(geo);
    }
    obj = group;
    obj.position.y = 0.03;
    obj.userData.kind = kind === 'barrage' || kind === 'zone' || kind === 'storm' ? 'lob' : kind;
    obj.userData.srcKind = kind;
    obj.userData.range = kind === 'trap' && 'trap' in d && d.trap ? Math.min(d.trap.maxAimRange, range) : kind === 'cabinet' && 'cabinet' in d && d.cabinet ? Math.min(d.cabinet.maxAimRange, range) : range;
    this.aimRoot.add(obj);
    this.aimShapes.set(key, obj);
    return obj;
  }

  private updateAim(me: UnitVisual | undefined) {
    for (const o of this.aimShapes.values()) o.visible = false;
    this.ballAimGroup.visible = false;
    this.bounceAimGroup.visible = false;
    this.karia.updateAim(null);
    this.velika.updateAim(null, 0);
    const a = this.aim;
    if (!a) return;
    const v = this.units.get(a.unitId) ?? me;
    if (!v || v.unit.type !== 'fighter' || !v.unit.alive) return;
    if (this.ballView?.carrierId === v.unit.id) {
      const manual = Math.hypot(a.aim.x, a.aim.y) > 0.02;
      let dir = manual ? Math.atan2(a.aim.y, a.aim.x) : v.unit.facing;
      if (!manual) {
        const goal = this.grid.goalTiles[v.unit.team === 0 ? 1 : 0];
        if (goal.length) {
          const x = goal.reduce((sum, tile) => sum + tile.x + 0.5, 0) / goal.length;
          const y = goal.reduce((sum, tile) => sum + tile.y + 0.5, 0) / goal.length;
          dir = Math.atan2(y - v.unit.pos.y, x - v.unit.pos.x);
        }
      }
      const power = a.which === 'super';
      const color = power ? '#ffd34d' : '#79e8ff';
      const distance = this.ballTravelDistance(power ? BALL_POWER_KICK_SPEED : BALL_KICK_SPEED);
      this.ballAimLineMat.color.set(color);
      this.ballAimEndMat.color.set(color);
      this.ballAimGroup.position.set(this.ballView.root.position.x, 0, this.ballView.root.position.z);
      this.ballAimGroup.rotation.y = -dir;
      this.ballAimGroup.getObjectByName('ball-aim-end')!.position.x = distance;
      const line = this.ballAimGroup.children[0] as THREE.Mesh;
      line.scale.x = distance;
      for (let i = 0; i < this.ballAimDots.length; i++) this.ballAimDots[i]!.position.x = (distance * (i + 1)) / (this.ballAimDots.length + 1);
      this.ballAimGroup.visible = true;
      return;
    }
    if (this.velikaAim(v, a)) return;
    if (a.which === 'skill') {
      this.updateQueenAim(v, a);
      return;
    }
    if (this.updateBounceAim(v, a)) return;
    // 변신한 KINGER의 궁극기와 스킬은 자기 것이다
    const ownId = v.unit.morph && a.which !== 'attack' ? 'kinger' : v.unit.fighterId;
    const shape = this.aimShape(a.which === 'super' && a.superSourceId ? a.superSourceId : ownId, a.which, a.range, a.kindOverride);
    shape.visible = true;
    // 진화 ORBIT: 강력 로켓이 장전돼 있으면 탄 폭이 1.5배(조준선도 같이 굵어진다)
    if (v.unit.fighterId === 'orbit' && a.which === 'attack') shape.scale.z = v.unit.evolved && v.unit.heavyRocketReady ? EVOLUTION_ABILITY.orbit.hitRadiusMult : 1;
    const p = v.model.root.position;
    let dir = Math.atan2(a.aim.y, a.aim.x);
    const k = Math.min(1, Math.hypot(a.aim.x, a.aim.y));
    if (a.kindOverride === 'line') {
      const u = v.unit;
      const def = getFighter(ownId);
      let len = def.sniperKit?.range ?? 0;
      if (a.which === 'super' && u.finale) {
        const s = getFighter(u.finale.superSourceId ?? 'masque').super;
        const half = THREE.MathUtils.degToRad(s.finale!.coneDeg) / 2;
        dir = u.finale.dir + Math.max(-half, Math.min(half, angleDiff(dir, u.finale.dir)));
        len = s.range;
      } else if (def.soulKit) {
        const c = u.soulCharge ? Math.min(1, (this.simTick - u.soulCharge.startTick) / (def.soulKit.chargeSec * 30)) : 0;
        len = def.soulKit.range[0] + (def.soulKit.range[1] - def.soulKit.range[0]) * c;
      }
      // MASQUE의 저격과 궁극기는 벽을 꿰뚫는다
      shape.scale.x = def.soulKit && !u.finale ? this.reachOf({ x: p.x, y: p.z }, dir, len) : len;
      shape.position.set(p.x, 0.03, p.z);
      shape.rotation.y = -dir;
      return;
    }
    if (shape.userData.kind === 'lob' || shape.userData.kind === 'leap') {
      const r = shape.userData.range as number;
      // 최소 거리는 sim과 같다(던지기·포격 LOB_MIN_DIST 0.2, 사슬 CHAIN_SLAM_MIN_DIST, 지대 ZONE_MIN_DIST): 스틱을 살짝만 끌어도 표시가 내 발밑에 겹치지 않는다
      const kk = shape.userData.kind === 'leap' ? Math.max(2 / r, k) : Math.max((shape.userData.slam ? CHAIN_SLAM_MIN_DIST : ['zone', 'storm'].includes(shape.userData.srcKind) ? ZONE_MIN_DIST : LOB_MIN_DIST) / r, k);
      shape.position.set(p.x + Math.cos(dir) * r * kk, 0.03, p.z + Math.sin(dir) * r * kk);
      shape.rotation.y = 0;
      if (shape.userData.slam) {
        // 조준 지점 원을 기준(원점)으로, 내 위치에서 양손 사슬이 모이는 모양. 최소 거리는 sim의 CHAIN_SLAM_MIN_DIST와 같다
        const d = Math.max(CHAIN_SLAM_MIN_DIST, r * kk);
        const sx = -Math.cos(dir) * d;
        const sz = -Math.sin(dir) * d;
        const px = -Math.sin(dir);
        const pz = Math.cos(dir);
        (shape.userData.chains as ChainPath[]).forEach((c, i) => {
          const side = i === 0 ? 1 : -1;
          c.setPath({ x: sx + px * CHAIN_HAND_SPREAD * side, y: 0.5, z: sz + pz * CHAIN_HAND_SPREAD * side }, { x: 0, y: 0.25, z: 0 }, 1);
        });
      }
    } else if (shape.userData.kind === 'mine' || shape.userData.kind === 'cabinet') {
      // MITE 폭탄 세트 중심(최소 = sim의 LOB_MIN_DIST)·ARCADE 기계 자리(최소 거리 없음): 스틱 길이 비율 × 사거리
      const r = shape.userData.range as number;
      const dd = shape.userData.kind === 'mine' ? Math.max(LOB_MIN_DIST, r * k) : r * k;
      shape.position.set(p.x + Math.cos(dir) * dd, 0.03, p.z + Math.sin(dir) * dd);
      shape.rotation.y = shape.userData.kind === 'mine' ? -dir : 0;
    } else if (shape.userData.kind === 'wall') {
      // sim.planWall과 같은 식: 조준 지점의 칸을 가운데로, 조준 방향에 수직인 축으로 나란히
      const r = shape.userData.range as number;
      const dd = Math.max(1, r * k);
      const ax = Math.floor(p.x + Math.cos(dir) * dd);
      const az = Math.floor(p.z + Math.sin(dir) * dd);
      const vertical = Math.abs(Math.cos(dir)) > Math.abs(Math.sin(dir));
      shape.position.set(0, 0.03, 0);
      shape.children.forEach((c, i) => {
        const o = i - (shape.children.length - 1) / 2;
        const tx = ax + (vertical ? 0 : o);
        const tz = az + (vertical ? o : 0);
        c.position.set(tx + 0.5, 0, tz + 0.5);
        const tile = this.grid.get(tx, tz);
        c.visible = tile === Tile.Floor || tile === Tile.Bush;
      });
    } else if (shape.userData.kind === 'roll' || shape.userData.kind === 'converge') {
      shape.position.set(p.x, 0.03, p.z);
      shape.rotation.y = -dir;
      if (shape.userData.kind === 'converge') WorkshopFx.updateConverge(shape.children[0]!, k);
      else WorkshopFx.updateRoll(shape.children[0]!, Math.max(LOB_MIN_DIST, (shape.userData.range as number) * k), !!v.unit.evolved);
    } else if (shape.userData.kind === 'trap') {
      // 덫 3개의 중심 = 조준 지점(스틱 길이 비율 × 최대 6.0칸). 삼각형은 꼭짓점 하나가 조준 방향
      const r = shape.userData.range as number;
      shape.position.set(p.x + Math.cos(dir) * r * k, 0.03, p.z + Math.sin(dir) * r * k);
      shape.rotation.y = -dir;
    } else {
      shape.position.set(p.x, 0.03, p.z);
      shape.rotation.y = -dir;
    }
  }

  /**
   * 벽에 튕기는 투사체(PRISM 평타·궁극기, SLUGGER 궁극기 등)의 조준 표시.
   * sim과 같은 traceBouncePath로 꺾이는 경로를 실시간 계산해 풀 메쉬만 옮겨 그린다(0 할당).
   */
  private updateBounceAim(v: UnitVisual, a: AimSpec): boolean {
    if (a.kindOverride || (a.which !== 'attack' && a.which !== 'super')) return false;
    const f = v.unit as Fighter;
    const srcId = a.which === 'super' && a.superSourceId ? a.superSourceId : f.fighterId;
    const def = getFighter(srcId);
    const d = a.which === 'attack' ? def.attack : def.super;
    const bounces = 'bounces' in d && d.bounces ? d.bounces : 0;
    if (bounces <= 0) return false;
    const p = v.model.root.position;
    const dir = Math.atan2(a.aim.y, a.aim.x);
    const range = a.range ?? d.range;
    const isSuper = a.which === 'super';
    const wallR = bounceWallRadius('projectileRadius' in d ? d.projectileRadius : undefined, isSuper);
    const width = 'projectileRadius' in d && d.projectileRadius ? d.projectileRadius * 2 : 0.35;
    const maxDisplayRange = range > 12 ? 12 : undefined;
    // RALLY: 나란히 나가는 공마다 한 줄(출발 자리는 sim의 fireParallel과 같다)
    const band = 'parallelWidth' in d ? d.parallelWidth ?? 0 : 0;
    const lanes = band ? d.count : 1;
    const lane = (i: number): Vec2 => {
      if (lanes < 2) return { x: p.x, y: p.z };
      const off = ((i - (lanes - 1) / 2) * band) / lanes;
      return sweepCircle(this.grid, { x: p.x, y: p.z }, { x: p.x - Math.sin(dir) * off, y: p.z + Math.cos(dir) * off }, wallR, {}).point;
    };
    const paths = Array.from({ length: lanes }, (_, i) => traceBouncePath(this.grid, lane(i), dir, {
      range,
      radius: wallR,
      bounces,
      ...('bounceRange' in d && d.bounceRange ? { bounceRange: d.bounceRange } : {}),
      ...('bounceRangeMax' in d && d.bounceRangeMax !== undefined ? { bounceRangeMax: d.bounceRangeMax } : {}),
      ...(maxDisplayRange !== undefined ? { maxDisplayRange } : {}),
    }));
    const color = isSuper ? '#ffd23f' : '#ffffff';
    this.bounceSegMat.color.set(color);
    this.bounceDotMat.color.set(color);
    for (const s of this.bounceSegs) s.visible = false;
    for (const j of this.bounceJoints) j.visible = false;
    for (const dt of this.bounceDots) dt.visible = false;
    let segAt = 0;
    let jointAt = 0;
    for (const pts of paths) {
      const segCount = Math.min(this.bounceSegs.length - segAt, Math.max(0, pts.length - 1));
      for (let i = 0; i < segCount; i++) {
        const a0 = pts[i]!;
        const b0 = pts[i + 1]!;
        const dx = b0.x - a0.x;
        const dy = b0.y - a0.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen < 1e-4) continue;
        const seg = this.bounceSegs[segAt++]!;
        seg.position.set(a0.x, 0.03, a0.y);
        seg.rotation.y = -Math.atan2(dy, dx);
        seg.scale.set(segLen, 1, width);
        seg.visible = true;
      }
      const jointCount = Math.min(this.bounceJoints.length - jointAt, Math.max(0, pts.length - 2));
      for (let i = 0; i < jointCount; i++) {
        const pt = pts[i + 1]!;
        const j = this.bounceJoints[jointAt]!;
        j.position.set(pt.x, 0.031, pt.y);
        j.scale.setScalar(width);
        j.visible = true;
        const dt = this.bounceDots[jointAt++]!;
        dt.position.set(pt.x, 0.036, pt.y);
        dt.scale.setScalar(Math.max(0.45, width * 0.95));
        dt.visible = true;
      }
    }
    this.bounceAimGroup.visible = true;
    return true;
  }

  /**
   * VELIKA 조준 표시(docs/16 §9): 평타(W) 부채꼴 + 바깥 고리 / 강화 평타 단일 대상 / E1 직선 / E2 직선(+적 있으면 점선) / R 드래그 지점 원. 치수는 전부 FIGHTERS.velika 데이터.
   * 읽기 전용이며 판정은 sim이 한다. 처리했으면 true
   */
  private velikaAim(v: UnitVisual, a: AimSpec): boolean {
    const f = v.unit as Fighter;
    const srcId = a.which === 'super' ? (a.superSourceId ?? f.fighterId) : f.fighterId;
    if (srcId !== 'velika') return false;
    const sim = this.lastSim;
    if (!sim) return false;
    const def = getFighter('velika');
    const kit = def.hookKit!;
    const p = v.model.root.position;
    const pos = { x: p.x, y: p.z };
    const dir = Math.atan2(a.aim.y, a.aim.x);
    const k = Math.min(1, Math.hypot(a.aim.x, a.aim.y));
    const t = performance.now() / 1000;
    const enemies = (): { pos: Vec2; radius: number }[] => {
      const out: { pos: Vec2; radius: number }[] = [];
      for (const u of sim.units) {
        if (u.team === f.team || !u.alive || u.type === 'dummy' && (u.behavior === 'golem' || isSentry(u))) continue;
        const uv = this.units.get(u.id);
        if (uv?.hidden) continue;
        out.push({ pos: uv ? { x: uv.model.root.position.x, y: uv.model.root.position.z } : u.pos, radius: u.radius });
      }
      return out;
    };
    const base = { pos, dir, k, range: 0, spreadDeg: 0 };
    let st: VelikaAimState | null = null;
    if (a.which === 'attack' && srcId === f.fighterId) {
      const strike = !!f.cageQ2 || ((f.empowerLeft ?? 0) > 0 && sim.tick < (f.empowerUntilTick ?? 0));
      let cand: { pos: Vec2; radius: number } | null = null;
      if (strike) {
        let bestGap = kit.strike.kickRange;
        for (const e of enemies()) {
          const gap = Math.hypot(e.pos.x - pos.x, e.pos.y - pos.y) - f.radius - e.radius;
          if (gap <= bestGap) {
            bestGap = gap;
            cand = e;
          }
        }
      }
      st = { ...base, mode: strike ? 'strike' : 'attack', range: strike ? kit.strike.kickRange : def.attack.range, spreadDeg: strike ? 0 : def.attack.spreadDeg, candidate: cand };
    } else if (a.which === 'skill') {
      if ((f.hookAttachedUntilTick ?? 0) > sim.tick) {
        const cone = THREE.MathUtils.degToRad(kit.aimConeDeg) + 1e-9;
        const locked = enemies().some((e) => {
          const d = Math.hypot(e.pos.x - pos.x, e.pos.y - pos.y);
          if (d > kit.aimSearchRange) return false;
          let da = Math.atan2(e.pos.y - pos.y, e.pos.x - pos.x) - dir;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          return Math.abs(da) <= cone;
        });
        st = { ...base, mode: 'e2', locked, range: locked ? kit.dashRangeLocked : kit.dashRange };
      } else {
        const probe = probeHook(this.grid, f.pos, dir, kit.hookRange, f.radius);
        st = { ...base, mode: 'e1', range: kit.hookRange, hookPoint: probe.hit ? probe.point : null };
      }
    } else if (a.which === 'super') {
      const c = getFighter('velika').super.cage!;
      const reach = def.super.range * k;
      const pt = { x: pos.x + Math.cos(dir) * reach, y: pos.y + Math.sin(dir) * reach };
      let best: { pos: Vec2; radius: number } | null = null;
      let bestD = Infinity;
      for (const e of enemies()) {
        if (Math.hypot(e.pos.x - pos.x, e.pos.y - pos.y) - e.radius > def.super.range) continue;
        const d = Math.hypot(e.pos.x - pt.x, e.pos.y - pt.y);
        if (d > c.lockRadius || d >= bestD) continue;
        best = e;
        bestD = d;
      }
      st = { ...base, mode: 'super', range: def.super.range, candidate: best };
    }
    if (!st) return false;
    this.velika.updateAim(st, t);
    return true;
  }

  /**
   * KARIA 스킬(W·E) 조준: 읽기 전용으로 sim.findQueenTarget(서버와 같은 판정 함수)과 타일 조회를 불러 표시만 한다.
   * 실제 판정은 서버가 한다.
   */
  private updateQueenAim(v: UnitVisual, a: AimSpec) {
    const f = v.unit as Fighter;
    const sim = this.lastSim;
    if (!sim || !getFighter(f.fighterId).elementKit) return;
    const dir = Math.atan2(a.aim.y, a.aim.x);
    const k = Math.min(1, Math.hypot(a.aim.x, a.aim.y));
    const found = (Sim.prototype.findQueenTarget as (this: SimView, f: Fighter, dir: number) => Unit | null).call(sim, f, dir);
    const tv = found ? this.units.get(found.id) : undefined;
    const p = v.model.root.position;
    let element = null as ReturnType<typeof absorbElement>;
    // W를 쓴 뒤 5초 안에는 W를 다시 못 쓴다(대상이 없으면 ×)
    const wLocked = (f.skillWindowUntil ?? 0) > sim.tick;
    if (!found && !wLocked) {
      const reach = getFighter(f.fighterId).elementKit!.absorbRange * k;
      element = absorbElement(this.grid.get(Math.floor(f.pos.x + Math.cos(dir) * reach), Math.floor(f.pos.y + Math.sin(dir) * reach)));
    }
    this.karia.updateAim({
      pos: { x: p.x, y: p.z },
      dir,
      k,
      target: found && tv ? { pos: { x: tv.model.root.position.x, y: tv.model.root.position.z }, radius: found.radius, root: tv.model.root } : null,
      element,
    });
  }

  /** 바닥에서 멈출 때까지 공이 굴러갈 대략적인 거리를 틱 단위로 계산한다. */
  private ballTravelDistance(initialSpeed: number) {
    let speed = initialSpeed;
    let distance = 0;
    for (let i = 0; i < 180 && speed > 0; i++) {
      distance += speed / 30;
      speed = Math.max(0, speed - BALL_FRICTION / 30);
      if (speed < BALL_STOP_SPEED) speed = 0;
    }
    return distance;
  }

  // ───────────── 좌표 변환(UI용) ─────────────

  /**
   * 화면 방향 벡터(오른쪽 +x, 아래 +y: 스틱·키보드·조준 스틱) → 세계 방향 벡터.
   * 시점이 뒤집혀 있으면(내 팀이 맵 위쪽) 부호를 반전한다. 입력 변환은 이 한 곳만 쓴다.
   */
  screenToWorld(v: Vec2): Vec2 {
    return this.flipped ? { x: -v.x, y: -v.y } : { x: v.x, y: v.y };
  }

  /** 평면 위치(높이 h)를 UI 설계 좌표(1280×800 기준 px)로 */
  toDesign(pos: Vec2, height = 0): { x: number; y: number; onScreen: boolean } {
    const v = new THREE.Vector3(pos.x, height, pos.y).project(this.camera);
    const s = Math.min(this.w / DESIGN_WIDTH, this.h / DESIGN_HEIGHT);
    return {
      x: (((v.x + 1) / 2) * this.w) / s,
      y: (((1 - v.y) / 2) * this.h) / s,
      onScreen: v.z < 1 && Math.abs(v.x) <= 1.1 && Math.abs(v.y) <= 1.1,
    };
  }

  /** 유닛의 화면 위치(보간된 현재 위치, 머리 위 높이 h) */
  unitToDesign(id: EntityId, height = 1.5): { x: number; y: number; onScreen: boolean } | null {
    const v = this.units.get(id);
    if (!v || v.hidden) return null;
    const p = v.model.root.position;
    return this.toDesign({ x: p.x, y: p.z }, height);
  }

  /** UI 설계 좌표 → 바닥(평면) 위치 */
  groundAtDesign(dx: number, dy: number): Vec2 | null {
    const s = Math.min(this.w / DESIGN_WIDTH, this.h / DESIGN_HEIGHT);
    const ndc = new THREE.Vector2(((dx * s) / this.w) * 2 - 1, -(((dy * s) / this.h) * 2 - 1));
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    const ok = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit);
    return ok ? { x: hit.x, y: hit.z } : null;
  }

  // ───────────── 효과 ─────────────

  // ───────────── 사슬 이펙트(Chainer) ─────────────

  /** 사슬 고리 재질(팀 색을 흰색 쪽으로 조금 섞은 밝은 색). 색·투명도별로 공유 */
  private chainMat(color: string, opacity: number): THREE.MeshBasicMaterial {
    const key = `${color}|${opacity}`;
    let m = this.chainMats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.35),
        transparent: opacity < 1,
        opacity,
        depthWrite: false,
        depthTest: false,
      });
      this.chainMats.set(key, m);
    }
    return m;
  }

  /**
   * 스킨 이펙트 색. 스킨에 shade(0~1)가 있으면 팀 색을 거의 검은색 쪽으로 (1 - shade)만큼 섞어 어둡고 탁하게 만든다
   * (작을수록 검다). 없으면 팀 색에 fallback 밝기를 곱한다. 색조는 팀 색 그대로라 우리 파랑 / 상대 빨강 규칙은 유지된다.
   */
  private fxColor(ownerId: EntityId | undefined, teamColor: string, fallback: number): THREE.Color {
    const shade = ownerId !== undefined ? this.skinFx(ownerId)?.shade : undefined;
    const c = new THREE.Color(teamColor);
    return shade === undefined ? c.multiplyScalar(fallback) : c.lerp(new THREE.Color('#101018'), 1 - shade);
  }

  /** 사슬 한 가닥: 소유자의 스킨에 사슬 이미지가 있으면 이미지 사슬, 없으면 3D 고리 사슬 */
  private makeChain(ownerId: EntityId | undefined, color: string, opacity = 1, width = 0.55): ChainPath {
    const path = ownerId !== undefined ? this.skinFx(ownerId)?.chain : undefined;
    return path ? new ChainSprite(this.fxTexture(path), this.fxColor(ownerId, color, 1.6), opacity, 1.9, width) : new ChainLine(this.chainMat(color, opacity));
  }

  /** Chainer 패시브(스킨): 소용돌이 고리 이미지가 몸 둘레에서 빠르게 돈다(두 겹이 서로 반대로) */
  private whirlImage(unitId: EntityId, range: number, path: string) {
    const v = this.units.get(unitId);
    if (!v) return;
    const color = this.fxColor(unitId, this.shotColor(v.unit), 1.6);
    const group = new THREE.Group();
    group.name = 'chain-whirl-image';
    const size = range * 2.3;
    const geo = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
    const layers = [1, 0.78].map((scale, i) => {
      const mat = new THREE.MeshBasicMaterial({ map: this.fxTexture(path), color, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 6 + i;
      m.scale.setScalar(scale);
      group.add(m);
      return { m, mat, dir: i === 0 ? 1 : -1 };
    });
    this.addEffect(group, 0.45, (k) => {
      const p = v.model.root.position;
      group.position.set(p.x, 0.35, p.z);
      const fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      const pop = 0.6 + 0.4 * Math.min(1, k * 4);
      for (const l of layers) {
        l.m.rotation.y = l.dir * k * Math.PI * 7; // 0.45초 동안 세 바퀴 반(고속)
        l.m.scale.setScalar((l.dir === 1 ? 1 : 0.78) * pop);
        l.mat.opacity = (l.dir === 1 ? 1 : 0.75) * fade;
      }
    }, () => {
      geo.dispose();
      for (const l of layers) l.mat.dispose();
    });
  }

  /** Chainer W(스킨): 맞은 대상에게 겹쳐 터지는 충격파. 이미지의 아래쪽 끝이 터지는 중심 */
  private waveImage(at: Vec2, teamColor: string, path: string, ownerId?: EntityId) {
    const mat = new THREE.SpriteMaterial({
      map: this.fxTexture(path),
      color: this.fxColor(ownerId, teamColor, 1.6),
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const s = new THREE.Sprite(mat);
    s.center.set(0.3, 0.12);
    s.position.set(at.x, 0.2, at.y);
    s.renderOrder = 7;
    this.addEffect(s, 0.5, (k) => {
      const g = 0.75 + Math.min(1, k * 3) * 0.35;
      s.scale.set(1.9 * g * (356 / 512), 1.9 * g, 1); // 이미지 가로세로 비율(356×512)
      mat.opacity = k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
    }, () => mat.dispose());
  }

  /** 사슬 투사체의 머리(E·R): 뾰족한 갈고리 날. 진행 방향 +x */
  private buildChainHead(owner: Unit | undefined): THREE.Group {
    const color = this.shotColor(owner);
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.5, 6).rotateZ(-Math.PI / 2), toon(color));
    head.position.x = 0.1;
    head.renderOrder = 6;
    const glow = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.64, 6).rotateZ(-Math.PI / 2), this.glow(color).halo);
    glow.position.x = 0.1;
    g.add(head, glow);
    return g;
  }

  /**
   * Chainer 패시브: 사슬이 몸 둘레의 원 궤도를 따라 고속으로 돈다. 사슬 모양은 거의 안 보이고,
   * 유성우처럼 꼬리를 끄는 빛줄기 열 개가 궤도를 돌며 지나간다(머리에 아주 짧은 사슬 조각만 비친다).
   * 빛줄기마다 궤도 반지름·속도·높이·꼬리 길이가 달라 겹겹이 흩날리는 느낌이다. 0.4초.
   * 중심은 매 프레임 쓴 사람의 현재 위치다.
   */
  private chainWhirl(unitId: EntityId, range: number) {
    const v = this.units.get(unitId);
    if (!v) return;
    const color = this.shotColor(v.unit);
    const group = new THREE.Group();
    group.name = 'chain-whirl';
    const trailMat = this.glow(color).trail.clone();
    const linkMat = this.chainMat(color, 1).clone();
    linkMat.transparent = true;
    const N = 10;
    const geos: THREE.BufferGeometry[] = [];
    const streaks = Array.from({ length: N }, (_, i) => {
      const len = 1.0 + (i % 3) * 0.4;
      const geo = trailGeometry(len, 0.34, 0.03);
      geos.push(geo);
      const trail = new THREE.Mesh(geo, trailMat);
      trail.renderOrder = 6;
      const link = new ChainLine(linkMat);
      group.add(trail, link.mesh);
      return {
        trail,
        link,
        phase: (i / N) * Math.PI * 2 + (i % 3) * 0.35,
        turns: 2.6 + (i % 4) * 0.45, // 0.4초 동안 도는 바퀴 수(고속)
        r: range * (0.78 + 0.22 * (i / (N - 1))),
        y: 0.3 + (i % 5) * 0.11,
      };
    });
    const ringGeo = new THREE.RingGeometry(range - 0.05, range, 56).rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthWrite: false, depthTest: false });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.renderOrder = 4;
    group.add(ring);
    trailMat.depthTest = false;
    this.addEffect(group, 0.4, (k) => {
      const p = v.model.root.position;
      for (const st of streaks) {
        const a = st.phase + k * st.turns * Math.PI * 2;
        const hx = p.x + Math.cos(a) * st.r;
        const hz = p.z + Math.sin(a) * st.r;
        st.trail.position.set(hx, st.y, hz);
        st.trail.rotation.y = -(a + Math.PI / 2); // 진행 방향(반시계)으로 꼬리가 뒤에 남는다
        const back = a - 0.5 / st.r;
        st.link.setPath(
          { x: p.x + Math.cos(back) * st.r, y: st.y, z: p.z + Math.sin(back) * st.r },
          { x: hx, y: st.y, z: hz },
          1,
        );
      }
      ring.position.set(p.x, 0.05, p.z);
      const fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      trailMat.opacity = fade;
      linkMat.opacity = 0.7 * fade;
      ringMat.opacity = 0.25 * fade;
    }, () => {
      for (const st of streaks) st.link.dispose();
      for (const g of geos) g.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      trailMat.dispose();
      linkMat.dispose();
    });
  }

  /** 사슬이 바닥을 내리친 순간: 원 안을 번쩍이는 빛줄기 + 퍼지는 고리 */
  private slamImpact(to: Vec2, color: string, radius: number, ownerId?: EntityId) {
    const blast = ownerId !== undefined ? this.skinFx(ownerId)?.blast : undefined;
    const size = radius * (blast ? 3.4 : 2.7);
    const geo = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: blast ? this.fxTexture(blast) : burstTexture(),
      color: blast ? this.fxColor(ownerId, color, 1.7) : new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.4).multiplyScalar(1.4),
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(to.x, 0.25, to.y);
    m.renderOrder = 6;
    this.addEffect(m, 0.8, (k) => {
      m.scale.setScalar(0.55 + k * 0.7);
      m.rotation.y = k * 0.5;
      mat.opacity = k < 0.4 ? 1 : 1 - (k - 0.4) / 0.6;
    }, () => (geo.dispose(), mat.dispose()));
  }

  // ───────────── 전설 스킨 이펙트(흑백 이미지 × 팀 색) ─────────────

  private fxTextures = new Map<string, THREE.Texture>();
  private fxMats = new Map<string, THREE.MeshBasicMaterial>();

  /** 이 유닛(파이터)이 입은 스킨의 이펙트. 없으면 undefined */
  private skinFx(id: EntityId): SkinEffects | undefined {
    return getSkin(this.skinOf(id))?.effects;
  }

  private fxTexture(path: string): THREE.Texture {
    let t = this.fxTextures.get(path);
    if (!t) {
      t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}${path}`);
      t.colorSpace = THREE.SRGBColorSpace;
      this.fxTextures.set(path, t);
    }
    return t;
  }

  /** 팀 색으로 칠한 이펙트 재질(공유). 규칙: 우리 팀 파랑, 상대 빨강 */
  private fxMat(path: string, color: string): THREE.MeshBasicMaterial {
    const key = `${path}|${color}`;
    let m = this.fxMats.get(key);
    if (!m) {
      const c = new THREE.Color(color).multiplyScalar(1.6);
      m = new THREE.MeshBasicMaterial({ map: this.fxTexture(path), color: c, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
      this.fxMats.set(key, m);
    }
    return m;
  }

  /** 이미지 탄: 바닥과 나란한 판. 크기는 snapshot에서 판정 반지름에 맞춰 키운다 */
  private buildFxShot(owner: Unit | undefined, path: string): THREE.Group {
    const g = new THREE.Group();
    const size = 0.24 * 2 * 1.5;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(size * 1.36, size).rotateX(-Math.PI / 2), this.fxMat(path, this.shotColor(owner)));
    plane.renderOrder = 3;
    g.add(plane);
    return g;
  }

  /** 돌진 잔상: 출발점에서 dir 방향으로 len 길이의 띠, 서서히 사라진다 */
  private fxTrail(path: string, color: string, from: Vec2, dir: number, len: number) {
    const mat = this.fxMat(path, color).clone();
    const geo = new THREE.PlaneGeometry(len * 1.15, len * 0.5).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(from.x + Math.cos(dir) * len * 0.5, 0.25, from.y + Math.sin(dir) * len * 0.5);
    m.rotation.y = -dir;
    m.renderOrder = 2;
    this.addEffect(m, 0.7, (k) => {
      mat.opacity = k < 0.1 ? k / 0.1 : 1 - Math.pow((k - 0.1) / 0.9, 2);
    }, () => (geo.dispose(), mat.dispose()));
  }

  /** 적중: 맞은 자리에서 솟아오르는 이미지(카메라를 향함) */
  private fxHit(path: string, color: string, pos: Vec2, big: boolean) {
    const mat = new THREE.SpriteMaterial({ map: this.fxTexture(path), color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, depthWrite: false, depthTest: false });
    const s = new THREE.Sprite(mat);
    const w = big ? 2.2 : 1.5;
    s.center.set(0.5, 0.15);
    s.position.set(pos.x, 0.1, pos.y);
    s.renderOrder = 4;
    this.addEffect(s, 0.4, (k) => {
      const g = 0.7 + Math.min(1, k * 3) * 0.5;
      s.scale.set(w * g, w * 0.57 * g, 1);
      mat.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
    }, () => mat.dispose());
  }

  private addEffect(obj: THREE.Object3D, dur: number, step: (k: number) => void, dispose: () => void) {
    this.scene.add(obj);
    this.effects.push({ obj, age: 0, dur, step, dispose: () => (obj.removeFromParent(), dispose()) });
  }

  private spark(pos: Vec2, color: string, size: number) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const geo = new THREE.IcosahedronGeometry(size * 0.5, 0);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos.x, 0.7, pos.y);
    this.addEffect(m, 0.22, (k) => {
      m.scale.setScalar(0.6 + k * 1.4);
      m.rotation.y = k * 3;
      mat.opacity = 1 - k;
    }, () => (geo.dispose(), mat.dispose()));
  }

  /** 맞은 위치에 역할별 색의 큰 충격 고리와 밝은 중심광을 표시한다. */
  /**
   * DUNE 모래바람·MIST 향: 앞머리 호(팀 색) + 띠 안에 흩어진 알갱이/연기. 매 프레임 animateGust가 앞머리 위치를 옮긴다.
   * 탄환 색 규칙: 팀 색이 주색
   */
  private buildGust(z: Zone, teamColor: string): THREE.Group {
    const gust = z.gust!;
    const sand = z.look === 'sand';
    const g = new THREE.Group();
    g.rotation.y = -gust.dir;
    const half = (gust.arc * Math.PI) / 360;
    const edgeMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
    const fillMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
    const edge = new THREE.Mesh(new THREE.BufferGeometry(), edgeMat);
    const fill = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
    g.add(fill, edge);
    const main = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: sand ? 0.85 : 0.5, depthWrite: false });
    const tint = new THREE.MeshBasicMaterial({ color: sand ? '#ffe9b8' : '#ffd1ee', transparent: true, opacity: sand ? 0.8 : 0.45, depthWrite: false });
    const geo = sand ? new THREE.TetrahedronGeometry(1) : new THREE.SphereGeometry(1, 10, 8);
    const n = sand ? 60 : 30;
    const bits: { m: THREE.Mesh; a: number; d: number; s: number }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, i % 3 === 0 ? tint : main);
      // 황금비 분포: 각도·띠 안 깊이를 고르게
      const a = ((i * 0.618034) % 1) * 2 - 1;
      const d = (i * 0.754877) % 1;
      const s = sand ? 0.07 + (i % 4) * 0.025 : 0.1 + (i % 5) * 0.03;
      m.scale.setScalar(s);
      g.add(m);
      bits.push({ m, a: a * half, d, s });
    }
    g.userData.gust = { born: z.bornTick ?? this.simTick, range: z.radius, speed: gust.speed, crawl: gust.crawl, depth: gust.depth, half, bits, edge, fill, sand };
    return g;
  }

  private animateGust(g: THREE.Group, tickF: number) {
    const u = g.userData.gust as { born: number; range: number; speed: number; crawl?: { dist: number; speed: number }; depth: number; half: number; bits: { m: THREE.Mesh; a: number; d: number; s: number }[]; edge: THREE.Mesh; fill: THREE.Mesh; sand: boolean; front?: number };
    const age = Math.max(0, tickF - u.born + 1) / 30;
    const front = Math.max(0.15, gustFront(age, u.range, u));
    const back = Math.max(0, front - u.depth);
    if (u.front !== front) {
      u.front = front;
      u.edge.geometry.dispose();
      u.fill.geometry.dispose();
      u.edge.geometry = new THREE.RingGeometry(Math.max(0, front - 0.14), front, 28, 1, -u.half, u.half * 2).rotateX(-Math.PI / 2);
      u.fill.geometry = new THREE.RingGeometry(back, front, 28, 1, -u.half, u.half * 2).rotateX(-Math.PI / 2);
      u.edge.position.y = 0.09;
      u.fill.position.y = 0.06;
    }
    u.bits.forEach((b, i) => {
      const r = Math.max(0.1, back + (front - back) * (0.15 + 0.85 * b.d));
      const sway = Math.sin(age * (u.sand ? 18 : 6) + i) * (u.sand ? 0.02 : 0.06);
      b.m.position.set(Math.cos(b.a + sway) * r, (u.sand ? 0.2 : 0.35) + (i % 5) * 0.1 + Math.sin(age * 8 + i) * 0.06, -Math.sin(b.a + sway) * r);
      if (u.sand) b.m.rotation.set(age * 9 + i, age * 7, i);
      else b.m.scale.setScalar(b.s * (0.6 + 0.8 * Math.min(1, age * 3)));
    });
  }

  /** SLUGGER 방망이 휘두르기: 부채꼴을 한쪽에서 반대쪽으로 쓸고 지나가는 궤적 + 먼지 */
  private batSwing(unitId: EntityId, dir: number, range: number, spreadDeg: number) {
    const v = this.units.get(unitId);
    if (!v) return;
    const half = (spreadDeg * Math.PI) / 360;
    const color = this.shotColor(v.unit);
    const holder = new THREE.Group();
    holder.position.set(v.model.root.position.x, 0.55, v.model.root.position.z);
    holder.rotation.y = -dir;
    const mats = [color, '#ffffff'].map((c, i) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: i ? 0.9 : 0.75, depthWrite: false, side: THREE.DoubleSide }));
    const trail = new THREE.Mesh(new THREE.BufferGeometry(), mats[0]!);
    const tip = new THREE.Mesh(new THREE.BufferGeometry(), mats[1]!);
    holder.add(trail, tip);
    this.addEffect(holder, 0.32, (k) => {
      const e = Math.min(1, k / 0.45);
      const end = half - 2 * half * (1 - Math.pow(1 - e, 2));
      trail.geometry.dispose();
      tip.geometry.dispose();
      trail.geometry = new THREE.RingGeometry(range * 0.35, range, 28, 1, end, Math.max(0.01, half - end)).rotateX(-Math.PI / 2);
      tip.geometry = new THREE.RingGeometry(range * 0.3, range * 1.04, 8, 1, end, 0.14).rotateX(-Math.PI / 2);
      const fade = k < 0.45 ? 1 : 1 - (k - 0.45) / 0.55;
      mats[0]!.opacity = 0.75 * fade;
      mats[1]!.opacity = 0.9 * fade;
    }, () => (trail.geometry.dispose(), tip.geometry.dispose(), mats.forEach((m) => m.dispose())));
    const at = { x: v.model.root.position.x + Math.cos(dir) * range * 0.7, y: v.model.root.position.z + Math.sin(dir) * range * 0.7 };
    this.dust(at);
    this.ring(at, range * 0.45, color);
    this.shakeCamera(0.06, 0.15);
  }

  /** VOLTA 질주 중인 파이터 발밑의 팀 색 속도 고리 */
  private syncHaste(u: Fighter, root: THREE.Object3D, tick: number) {
    const on = u.alive && (u.hasteUntilTick ?? 0) > tick;
    let ring = root.getObjectByName('hasteRing') as THREE.Group | undefined;
    if (on && !ring) {
      ring = new THREE.Group();
      ring.name = 'hasteRing';
      // 내 발밑의 팀 색 원과 겹치지 않게 흰 호 + 팀 색 바깥 호
      for (const [color, r0, r1] of [['#ffffff', 0.55, 0.72], [this.shotColor(u), 1.08, 1.26]] as const) {
        const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
        for (let i = 0; i < 3; i++) ring.add(new THREE.Mesh(new THREE.RingGeometry(r0, r1, 12, 1, (i * Math.PI * 2) / 3, Math.PI / 3).rotateX(-Math.PI / 2), mat));
      }
      ring.position.y = 0.1;
      root.add(ring);
    }
    if (!ring) return;
    ring.visible = on;
    ring.rotation.y = -tick * 0.35;
  }

  /** PARCEL 짐가방(팀 색) */
  private buildBag(color: string): THREE.Group {
    const g = new THREE.Group();
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.52), new THREE.MeshBasicMaterial({ color }));
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.1), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    g.add(bag, band);
    g.position.y = 0.5;
    return g;
  }

  /** FLINT 불똥 드론(팀 색 몸 + 흰 날개) */
  private buildEmberDrone(color: string): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 8).rotateZ(-Math.PI / 2), new THREE.MeshBasicMaterial({ color }));
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.52), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    g.add(body, wing);
    g.position.y = 0.6;
    return g;
  }

  /** SLUGGER 풍선껌 공: 팀 색 큰 구슬 + 광택 */
  private buildGumBall(color: string, radius: number): THREE.Group {
    const g = new THREE.Group();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(radius, 24, 16), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
    const shine = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.28, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    shine.position.set(-radius * 0.35, radius * 0.62, -radius * 0.35);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.04, radius * 0.08, 8, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 }));
    g.add(ball, shine, rim);
    return g;
  }

  /** MIST 장막, DUNE 모래폭풍: 바닥 원 + 팀 색 테두리(탄환 색 규칙) + 떠 있는 덩어리 */
  private buildSpecialZone(look: 'aura' | 'storm', radius: number, teamColor: string): THREE.Group {
    const storm = look === 'storm';
    const tint = storm ? '#e8c07a' : '#d9a6ff';
    const g = new THREE.Group();
    const flat = (geo: THREE.BufferGeometry, color: string, opacity: number, y: number) => {
      const m = new THREE.Mesh(geo.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.position.y = y;
      g.add(m);
    };
    flat(new THREE.CircleGeometry(radius, 40), tint, storm ? 0.32 : 0.2, 0.04);
    flat(new THREE.RingGeometry(radius - 0.12, radius, 48), teamColor, 0.85, 0.05);
    const n = storm ? 22 : 14;
    const puff = new THREE.SphereGeometry(1, 10, 8);
    const mat = new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: storm ? 0.3 : 0.38, depthWrite: false });
    for (let i = 0; i < n; i++) {
      const a = i * 2.4;
      const r = radius * 0.85 * Math.sqrt((i + 0.5) / n);
      const m = new THREE.Mesh(puff, mat);
      m.scale.setScalar(storm ? 0.28 + (i % 3) * 0.1 : 0.22 + (i % 3) * 0.08);
      m.position.set(Math.cos(a) * r, 0.25 + (i % 4) * 0.14, Math.sin(a) * r);
      g.add(m);
    }
    return g;
  }

  private hitImpact(pos: Vec2, color: string, size: number) {
    this.ring(pos, size, color);
    this.spark(pos, color, size * 0.9);
    this.spark({ x: pos.x - size * 0.25, y: pos.y + size * 0.12 }, '#ffffff', size * 0.36);
    this.spark({ x: pos.x + size * 0.2, y: pos.y - size * 0.2 }, color, size * 0.42);
  }

  private shotColorFromMarker(l: { shell: THREE.Mesh }): string {
    return (l.shell.userData.baseColor as string) ?? '#ff2f92';
  }

  private dust(pos: Vec2) {
    const mat = new THREE.MeshBasicMaterial({ color: '#d8c49a', transparent: true, depthWrite: false });
    const geo = new THREE.SphereGeometry(0.28, 10, 8);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos.x + (Math.random() - 0.5) * 0.4, 0.15, pos.y + (Math.random() - 0.5) * 0.4);
    this.addEffect(m, 0.45, (k) => {
      m.scale.setScalar(0.6 + k * 1.2);
      m.position.y = 0.15 + k * 0.3;
      mat.opacity = 0.8 * (1 - k);
    }, () => (geo.dispose(), mat.dispose()));
  }

  private puff(pos: Vec2) {
    const mat = new THREE.MeshBasicMaterial({ color: '#e8ecff', transparent: true, depthWrite: false });
    const geo = new THREE.SphereGeometry(0.6, 16, 12);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos.x, 0.6, pos.y);
    this.addEffect(m, 0.5, (k) => {
      m.scale.setScalar(0.5 + k * 1.6);
      mat.opacity = 0.9 * (1 - k);
    }, () => (geo.dispose(), mat.dispose()));
  }

  private ring(pos: Vec2, radius: number, color: string) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const geo = new THREE.RingGeometry(0.8, 1, 48);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x, 0.06, pos.y);
    this.addEffect(m, 0.35, (k) => {
      m.scale.setScalar(Math.max(0.05, radius * (0.3 + 0.7 * k)));
      mat.opacity = 1 - k;
    }, () => (geo.dispose(), mat.dispose()));
  }

  private arc(unitId: EntityId, dir: number, range: number, spreadDeg: number) {
    const v = this.units.get(unitId);
    if (!v) return;
    const spread = THREE.MathUtils.degToRad(spreadDeg);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const geo = new THREE.CircleGeometry(range, 32, -spread / 2, spread);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    const holder = new THREE.Group();
    holder.add(m);
    holder.position.set(v.model.root.position.x, 0.08, v.model.root.position.z);
    holder.rotation.y = -dir;
    this.addEffect(holder, 0.2, (k) => {
      mat.opacity = 0.6 * (1 - k);
    }, () => (geo.dispose(), mat.dispose()));
  }

  private debris(pos: Vec2) {
    const mat = new THREE.MeshLambertMaterial({ color: '#b0744a', transparent: true });
    const geo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
    const group = new THREE.Group();
    const parts: { m: THREE.Mesh; vx: number; vy: number; vz: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(geo, mat);
      const a = (i / 6) * Math.PI * 2 + Math.random();
      parts.push({ m, vx: Math.cos(a) * 2.5, vy: 3 + Math.random() * 2, vz: Math.sin(a) * 2.5 });
      group.add(m);
    }
    group.position.set(pos.x, 0.5, pos.y);
    const dur = 0.6;
    this.addEffect(group, dur, (k) => {
      const t = k * dur;
      for (const p of parts) {
        p.m.position.set(p.vx * t, p.vy * t - 9 * t * t, p.vz * t);
        p.m.rotation.set(t * 8, t * 6, 0);
      }
      mat.opacity = 1 - k * k;
    }, () => (geo.dispose(), mat.dispose()));
  }

  dispose() {
    for (const v of this.units.values()) v.model.dispose();
    for (const e of this.effects) e.dispose();
    this.karia.dispose();
    this.nfx.dispose();
    this.nfx3.dispose();
    this.snare.dispose();
    this.velika.dispose();
    this.mite.dispose();
    this.arcade.dispose();
    this.shop.dispose();
    this.throne.dispose();
    this.kitchen.dispose();
    this.troupe.dispose();
    this.evo.dispose();
    this.thunder.dispose();
    this.ember.dispose();
    for (const pool of this.firePools.values()) pool.dispose();
    this.map.dispose();
    this.shotGeo.dispose();
    for (const k of this.shotKits.values()) for (const g of [k.core, k.halo, k.trail, k.shadow]) g.dispose();
    for (const k of this.flintKits.values()) for (const g of [k.core, k.shell, k.halo, k.trail, k.shadow, ...(k.ring ? [k.ring] : [])]) g.dispose();
    for (const g of this.glowMats.values()) (g.halo.dispose(), g.trail.dispose());
    this.trailTex.dispose();
    this.crystalGeo.dispose();
    this.crystalMat.dispose();
    this.crystalRingGeo.dispose();
    this.crystalRingMat.dispose();
    this.bounceSegGeo.dispose();
    this.bounceJointGeo.dispose();
    this.bounceDotGeo.dispose();
    this.bounceSegMat.dispose();
    this.bounceDotMat.dispose();
    this.ballAimLineGeo.dispose();
    this.ballAimLineMat.dispose();
    this.ballAimEndGeo.dispose();
    this.ballAimEndMat.dispose();
    this.ballAimDotGeo.dispose();
    this.ballAimDotMat.dispose();
    this.ballHaloGeo.dispose();
    this.ballHaloMat.dispose();
    this.dotTex.dispose();
    this.shadowMat.dispose();
    this.scene.clear();
  }
}
