import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FighterDef, FighterId } from '../data/fighters';
import { blobShadow, part, toon } from './toon';
import { buildGlbFighterModel } from './glbFighter';
import { getSkin } from '../data/skins';

/**
 * 스켈레톤(임시) 3D 캐릭터. 기본 도형을 조합해 만들며, 최종 모델(glTF)이 준비되면
 * 같은 FighterModel 인터페이스를 구현하는 로더로 교체한다.
 * 좌표: 발바닥 y=0, 정면 +z, 키 약 1.7유닛.
 */
export interface FighterModel {
  readonly id: FighterId;
  readonly root: THREE.Group;
  update(t: number, dt: number): void;
  /** 선택했을 때의 짧은 점프+회전 */
  celebrate(): void;
  /** 걷기 동작 켜기/끄기 */
  setMoving(moving: boolean): void;
  /** 공격 반동 */
  attack(): void;
  /** VELIKA: 벽에 붙은 포즈(앞으로 기대어 팔을 짚고 한쪽 다리를 든다). 없는 모델은 무시 */
  setWallPose?(on: boolean): void;
  /** VELIKA: 평타 선딜 진행(0~1, null이면 아님): 살짝 점프해 발을 뒤로 젖힌다 */
  setSweep?(progress: number | null): void;
  /** MITE: 궁극기 머리가 날아가 있는 동안 머리를 숨긴다(머리 없는 몸). 없는 모델은 무시 */
  setHeadless?(on: boolean): void;
  /** MITE: 머리가 다시 돋아나는 짧은 팝 연출 */
  popHead?(): void;
  /** VELIKA: 발 동작. sweep = W 쓸어내림, kick1/kick2 = 강화 평타 발차기(2가 더 크고 강함) */
  swing?(kind: 'sweep' | 'kick1' | 'kick2'): void;
  dispose(): void;
}

interface Rig {
  legs: THREE.Group[];
  body: THREE.Group;
  torso: THREE.Mesh;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  handL: THREE.Object3D;
  handR: THREE.Object3D;
  bodyBaseY: number;
  /** SNARE: 등의 활과 손에 든 활(기본 공격 때 바꿔 든다) */
  bow?: BowRig;
  /** 매 프레임 호출되는 장식 애니메이션(심지 불꽃·화면 깜빡임 등, t = 초) */
  animate?(t: number): void;
}

/** 활 한 쌍(등에 멘 활 / 손에 든 활)과 당기는 동작에 쓰는 부품 */
interface BowRig {
  back: THREE.Group;
  held: THREE.Group;
  /** pull: 시위를 당긴 정도(0~) — 손에 든 활의 시위 V자와 걸린 화살을 갱신 */
  setPull(pull: number): void;
}

class GeoBag {
  private readonly list: THREE.BufferGeometry[] = [];
  /** 모델 전용(공유 캐시가 아닌) 재질 */
  private readonly mats: THREE.Material[] = [];
  add<G extends THREE.BufferGeometry>(g: G): G {
    this.list.push(g);
    return g;
  }
  mat<M extends THREE.Material>(m: M): M {
    this.mats.push(m);
    return m;
  }
  dispose() {
    for (const g of this.list) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

const DARK_INK = '#1a1530';
const EYE_WHITE = '#ffffff';
const METAL = '#9aa3b5';

/** 구 표면 위 (x, y) 지점의 z 좌표 */
function onSphere(r: number, x: number, y: number) {
  return Math.sqrt(Math.max(0, r * r - x * x - y * y));
}

function addEyes(head: THREE.Group, g: GeoBag, r: number, opts: { size?: number; spread?: number; y?: number } = {}) {
  const size = opts.size ?? 0.2;
  const spread = opts.spread ?? 0.34;
  const y = (opts.y ?? 0.06) * r;
  const white = g.add(new THREE.SphereGeometry(r * size, 16, 12));
  const pupil = g.add(new THREE.SphereGeometry(r * size * 0.52, 12, 10));
  for (const sx of [-1, 1]) {
    const x = sx * spread * r;
    const z = onSphere(r * 0.93, x, y);
    const eye = part(white, toon(EYE_WHITE), { outline: false });
    eye.scale.set(0.85, 1.2, 0.55);
    eye.position.set(x, y, z);
    eye.lookAt(x * 3, y * 3, z * 3);
    head.add(eye);
    const pu = part(pupil, toon(DARK_INK), { outline: false });
    pu.position.set(x * 1.02, y + r * 0.01, z + r * size * 0.32);
    head.add(pu);
  }
}

interface BakedPiece {
  geo: THREE.BufferGeometry;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

/**
 * 같은 재질·같은 부모에 붙는 정적 부품들을 하나의 BufferGeometry로 합쳐 드로우콜을 크게 줄인다.
 * 입력 geo는 합친 직후 dispose하고, 결과 지오메트리는 GeoBag에 등록한다.
 */
function bakeParts(
  g: GeoBag,
  mat: THREE.Material,
  pieces: BakedPiece[],
  opts: { outline?: boolean } = {},
): THREE.Mesh {
  const dummy = new THREE.Object3D();
  const ready: THREE.BufferGeometry[] = [];
  for (const p of pieces) {
    dummy.position.set(...(p.pos ?? [0, 0, 0]));
    dummy.rotation.set(...(p.rot ?? [0, 0, 0]));
    dummy.scale.set(...(p.scale ?? [1, 1, 1]));
    dummy.updateMatrix();
    const src = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    src.applyMatrix4(dummy.matrix);
    if (!src.attributes.normal) src.computeVertexNormals();
    for (const name of Object.keys(src.attributes)) {
      if (name !== 'position' && name !== 'normal') src.deleteAttribute(name);
    }
    ready.push(src);
    p.geo.dispose();
  }
  const merged = mergeGeometries(ready, false);
  for (const r of ready) r.dispose();
  if (!merged) throw new Error('bakeParts: mergeGeometries failed');
  return part(g.add(merged), mat, opts);
}

type TorsoStyle = 'v' | 'coat' | 'crystal' | 'barrel' | 'box';
type HeadStyle = 'human' | 'crystal' | 'helm' | 'hood' | 'none';

interface StyledSpec {
  torsoStyle: TorsoStyle;
  headStyle: HeadStyle;
  torsoW: number;
  torsoH: number;
  torsoD: number;
  headR: number;
  headLift: number;
  legR: number;
  legLen: number;
  legX: number;
  armR: number;
  armLen: number;
  shoeH: number;
  /** 몸통 기본 띄움(REAPER 부유 등) */
  bodyLift?: number;
  colors: {
    top: string;
    topAlt?: string;
    legs: string;
    shoes: string;
    skin: string;
    hands?: string;
    cuff?: string;
    neck?: string;
  };
}

/**
 * 컨셉별 체형(V자 역삼각·A자 코트/로브·다면체 수정·술통/원통·작업복)으로 관절(Rig) 자체를 재구성한다.
 * 다리+부츠, 팔+손목+손을 bakeParts로 병합해 디테일을 높이면서도 드로우콜을 최소화한다.
 */
function buildStyledRig(root: THREE.Group, g: GeoBag, s: StyledSpec): Rig {
  const legH = s.legLen + s.legR * 1.8;
  const hipY = s.shoeH * 0.65 + legH - s.legR * 0.9;
  const legs: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * s.legX, hipY, 0);
    // 부츠(발목+앞코+밑창 일체) — 1메쉬
    const bootPieces: BakedPiece[] = [
      { geo: new RoundedBoxGeometry(s.legR * 2.15, s.shoeH * 0.88, s.legR * 2.95, 2, s.shoeH * 0.35), pos: [0, s.shoeH * 0.44 - hipY, s.legR * 0.4] },
      { geo: new THREE.CylinderGeometry(s.legR * 1.12, s.legR * 1.08, s.shoeH * 0.65, 10), pos: [0, s.shoeH * 0.9 - hipY, 0] },
    ];
    hip.add(bakeParts(g, toon(s.colors.shoes), bootPieces));
    // 다리(살짝 테이퍼드) — 1메쉬
    const legGeo =
      s.torsoStyle === 'crystal'
        ? new THREE.CylinderGeometry(s.legR * 1.05, s.legR * 0.8, legH, 6)
        : new THREE.CylinderGeometry(s.legR * 1.06, s.legR * 0.9, legH, 10);
    const leg = part(g.add(legGeo), toon(s.colors.legs));
    leg.position.set(0, s.shoeH * 0.72 + legH / 2 - hipY, 0);
    hip.add(leg);
    root.add(hip);
    legs.push(hip);
  }

  const body = new THREE.Group();
  const bodyBaseY = s.bodyLift ?? 0;
  body.position.y = bodyBaseY;
  root.add(body);

  // 체형별 상체 지오메트리
  let torsoGeo: THREE.BufferGeometry;
  let torsoYOffset = 0;
  if (s.torsoStyle === 'v') {
    // 역삼각 상체(넓은 어깨 + 잘록한 허리)
    torsoGeo = new THREE.CylinderGeometry(0.56, 0.36, s.torsoH, 8);
    torsoGeo.rotateY(Math.PI / 8);
    torsoGeo.scale(s.torsoW, 1, s.torsoD);
  } else if (s.torsoStyle === 'coat') {
    // 상체는 슬림하고 허리에서 살짝 들어갔다가 코트/기모노/로브 밑단으로 퍼지는 실루엣
    const h = s.torsoH;
    const pts = [
      new THREE.Vector2(0.01, -h * 0.72),
      new THREE.Vector2(0.62, -h * 0.7),
      new THREE.Vector2(0.52, -h * 0.34),
      new THREE.Vector2(0.39, -h * 0.02),
      new THREE.Vector2(0.45, h * 0.44),
      new THREE.Vector2(0.36, h * 0.5),
      new THREE.Vector2(0.01, h * 0.5),
    ];
    torsoGeo = new THREE.LatheGeometry(pts, 12);
    torsoGeo.scale(s.torsoW, 1, s.torsoD);
  } else if (s.torsoStyle === 'crystal') {
    // 각진 6각 수정/프리즘 상체
    torsoGeo = new THREE.CylinderGeometry(0.55, 0.33, s.torsoH, 6);
    torsoGeo.scale(s.torsoW, 1, s.torsoD);
  } else if (s.torsoStyle === 'barrel') {
    // 곡선으로 배가 볼록한 원통/술통/보디 실루엣
    const h = s.torsoH;
    const pts = [
      new THREE.Vector2(0.01, -h * 0.5),
      new THREE.Vector2(0.43, -h * 0.49),
      new THREE.Vector2(0.54, -h * 0.12),
      new THREE.Vector2(0.54, h * 0.14),
      new THREE.Vector2(0.44, h * 0.49),
      new THREE.Vector2(0.01, h * 0.5),
    ];
    torsoGeo = new THREE.LatheGeometry(pts, 14);
    torsoGeo.scale(s.torsoW, 1, s.torsoD);
  } else {
    torsoGeo = new RoundedBoxGeometry(s.torsoW, s.torsoH, s.torsoD, 3, Math.min(s.torsoW, s.torsoD) * 0.24);
  }
  const torso = part(g.add(torsoGeo), toon(s.colors.top));
  torso.position.y = hipY + s.torsoH / 2 - 0.04 + torsoYOffset;
  body.add(torso);
  const torsoTop = torso.position.y + s.torsoH / 2;

  // 목 기둥(실루엣 분리)
  if (s.headStyle !== 'none') {
    const neck = part(g.add(new THREE.CylinderGeometry(s.headR * 0.3, s.headR * 0.36, 0.14, 10)), toon(s.colors.neck ?? s.colors.skin), { outline: false });
    neck.position.y = torsoTop + 0.02;
    body.add(neck);
  }

  const head = new THREE.Group();
  head.position.y = torsoTop + s.headR * s.headLift;
  body.add(head);

  if (s.headStyle === 'human') {
    // 살짝 턱선이 있는 스타일라이즈드 머리
    const skullGeo = new THREE.SphereGeometry(s.headR, 24, 18);
    skullGeo.scale(0.98, 1.03, 0.96);
    head.add(part(g.add(skullGeo), toon(s.colors.skin)));
  } else if (s.headStyle === 'crystal') {
    const crGeo = new THREE.OctahedronGeometry(s.headR * 1.08, 1);
    crGeo.scale(0.95, 1.06, 0.92);
    head.add(part(g.add(crGeo), toon(s.colors.skin)));
  } else if (s.headStyle === 'helm') {
    const helmGeo = new THREE.CylinderGeometry(s.headR * 0.92, s.headR * 0.82, s.headR * 1.75, 8);
    helmGeo.rotateY(Math.PI / 8);
    head.add(part(g.add(helmGeo), toon(s.colors.topAlt ?? s.colors.top)));
  } else if (s.headStyle === 'hood') {
    // 어두운 그림자 얼굴
    head.add(part(g.add(new THREE.SphereGeometry(s.headR * 0.92, 18, 14)), toon('#0d0b1a'), { outline: false }));
  }

  const shoulderFactor = s.torsoStyle === 'v' || s.torsoStyle === 'crystal' ? 0.55 : s.torsoStyle === 'coat' ? 0.44 : 0.51;
  const makeArm = (sx: number) => {
    const pivot = new THREE.Group();
    const shoulderX = sx * (s.torsoW * shoulderFactor + s.armR * 0.72);
    pivot.position.set(shoulderX, torsoTop - s.armR * 1.25, 0);
    const armGeo =
      s.torsoStyle === 'crystal'
        ? new THREE.CylinderGeometry(s.armR * 1.05, s.armR * 0.85, s.armLen + s.armR * 1.2, 6)
        : new THREE.CapsuleGeometry(s.armR, s.armLen, 5, 10);
    const arm = part(g.add(armGeo), toon(s.colors.topAlt ?? s.colors.top));
    arm.position.y = -(s.armLen / 2 + s.armR * 0.4);
    pivot.add(arm);
    if (s.colors.cuff) {
      const cuff = part(g.add(new THREE.CylinderGeometry(s.armR * 1.22, s.armR * 1.15, 0.075, 10)), toon(s.colors.cuff), { outline: false });
      cuff.position.y = -(s.armLen + s.armR * 0.25);
      pivot.add(cuff);
    }
    const handGeo =
      s.torsoStyle === 'crystal'
        ? new THREE.OctahedronGeometry(s.armR * 1.45, 0)
        : new THREE.SphereGeometry(s.armR * 1.28, 12, 10);
    const hand = part(g.add(handGeo), toon(s.colors.hands ?? s.colors.skin));
    hand.position.y = -(s.armLen + s.armR * 1.08);
    pivot.add(hand);
    body.add(pivot);
    return { pivot, hand };
  };
  const l = makeArm(-1);
  const r = makeArm(1);

  return { legs, body, torso, head, armL: l.pivot, armR: r.pivot, handL: l.hand, handR: r.hand, bodyBaseY };
}

/** 캐릭터 성격에 맞는 표정(눈·눈썹·입)을 최소 메쉬로 추가 */
function addFace(
  head: THREE.Group,
  g: GeoBag,
  r: number,
  opts: { mood: 'confident' | 'fierce' | 'calm' | 'glow'; glowColor?: string; y?: number; spread?: number; size?: number; browColor?: string } = { mood: 'confident' },
) {
  const y = (opts.y ?? 0.02) * r;
  const spread = opts.spread ?? 0.33;
  const size = opts.size ?? 0.2;
  if (opts.mood === 'glow') {
    const pieces: BakedPiece[] = [];
    for (const sx of [-1, 1]) {
      const x = sx * spread * r;
      const z = onSphere(r * 0.94, x, y);
      pieces.push({ geo: new RoundedBoxGeometry(r * size * 1.5, r * size * 0.72, r * 0.08, 1, r * 0.03), pos: [x, y, z], rot: [0, sx * 0.28, sx * -0.18] });
    }
    head.add(bakeParts(g, glowMat(g, opts.glowColor ?? '#7cffc4'), pieces, { outline: false }));
    return;
  }
  addEyes(head, g, r, { size, spread, y: opts.y ?? 0.02 });
  const darkPieces: BakedPiece[] = [];
  const browSlope = opts.mood === 'fierce' ? 0.34 : opts.mood === 'calm' ? -0.05 : 0.14;
  for (const sx of [-1, 1]) {
    const bx = sx * spread * r;
    const by = y + r * (opts.mood === 'fierce' ? 0.22 : 0.24);
    darkPieces.push({
      geo: new RoundedBoxGeometry(r * 0.32, r * (opts.mood === 'calm' ? 0.06 : 0.09), r * 0.07, 1, r * 0.025),
      pos: [bx, by, onSphere(r * 0.99, bx, by)],
      rot: [0, sx * 0.22, sx * browSlope],
    });
  }
  if (opts.mood === 'confident') {
    const my = y - r * 0.32;
    darkPieces.push({ geo: new THREE.TorusGeometry(r * 0.13, r * 0.034, 6, 12, Math.PI), pos: [0, my, onSphere(r * 0.97, 0, my)], rot: [0, 0, Math.PI] });
  } else if (opts.mood === 'fierce') {
    const my = y - r * 0.32;
    darkPieces.push({ geo: new RoundedBoxGeometry(r * 0.26, r * 0.065, r * 0.06, 1, r * 0.02), pos: [0, my, onSphere(r * 0.97, 0, my)] });
  }
  head.add(bakeParts(g, toon(opts.browColor ?? DARK_INK), darkPieces, { outline: false }));
}

// ───────────────────────── RIVET: 근거리 산탄형 고물상 정비공 ─────────────────────────
function buildRivet(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p = {
    torsoW: 0.64, torsoH: 0.52, torsoD: 0.43, headR: 0.39, headLift: 0.86,
    legR: 0.125, legLen: 0.16, legX: 0.155, armR: 0.098, armLen: 0.26, shoeH: 0.14,
  };
  const gloveCol = '#472818';
  const metalDark = '#525b6e';
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'box', headStyle: 'human',
    ...p,
    colors: { top: c.primary, topAlt: c.primary, legs: c.dark, shoes: '#362620', skin: c.skin, hands: gloveCol },
  });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;

  // 얼굴: 눈 + 당찬 눈썹 + 장난기 있는 웃는 입 + 고글 가죽 끈(1메쉬 병합)
  addEyes(rig.head, g, r, { size: 0.21, spread: 0.33, y: 0.01 });
  const my = -r * 0.31;
  const faceDarkPieces: BakedPiece[] = [
    { geo: new THREE.TorusGeometry(r * 0.14, r * 0.036, 6, 14, Math.PI), pos: [0, my, onSphere(r * 0.98, 0, my)], rot: [0, 0, Math.PI] },
    { geo: new THREE.TorusGeometry(r * 1.04, r * 0.06, 6, 22), pos: [0, r * 0.42, -r * 0.05], rot: [Math.PI / 2 - 0.28, 0, 0] },
  ];
  for (const sx of [-1, 1]) {
    const bx = sx * r * 0.34;
    const by = r * 0.21;
    faceDarkPieces.push({
      geo: new RoundedBoxGeometry(r * 0.32, r * 0.085, r * 0.08, 1, r * 0.03),
      pos: [bx, by, onSphere(r * 1.0, bx, by)],
      rot: [0, 0, sx * 0.14],
    });
  }
  rig.head.add(bakeParts(g, toon(DARK_INK), faceDarkPieces, { outline: false }));

  // 청록 작업모(돔 + 살짝 젖힌 챙 + 뒷조절 띠) — 1메쉬
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.SphereGeometry(r * 1.06, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), rot: [-0.24, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 1.28, 0.055, r * 0.72, 2, 0.024), pos: [0, r * 0.38, r * 0.84], rot: [0.04, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.56, 0.07, 0.06, 1, 0.02), pos: [0, r * 0.28, -r * 1.01] },
    ]),
  );

  // 용접 고글 황동 프레임 + 브리지 + 모자 육각 리벳 배지 — 1메쉬
  const goggleTilt = Math.PI / 2 - 0.46;
  const brassHeadPieces: BakedPiece[] = [
    { geo: new THREE.CylinderGeometry(r * 0.14, r * 0.14, 0.04, 6), pos: [0, r * 0.96, r * 0.34], rot: [Math.PI / 2 - 0.95, 0, 0] },
    { geo: new RoundedBoxGeometry(r * 0.26, r * 0.07, r * 0.08, 1, 0.02), pos: [0, r * 0.65, r * 0.77], rot: [-0.46, 0, 0] },
  ];
  const lensPieces: BakedPiece[] = [];
  for (const sx of [-1, 1]) {
    const gx = sx * r * 0.33;
    const gy = r * 0.66;
    const gz = r * 0.72;
    brassHeadPieces.push(
      { geo: new THREE.CylinderGeometry(r * 0.24, r * 0.25, r * 0.14, 14), pos: [gx, gy, gz], rot: [goggleTilt, 0, sx * -0.14] },
      { geo: new THREE.SphereGeometry(r * 0.06, 6, 6), pos: [sx * r * 0.56, r * 0.62, r * 0.61] },
    );
    lensPieces.push({
      geo: new THREE.CylinderGeometry(r * 0.17, r * 0.17, r * 0.16, 12),
      pos: [gx, gy, gz],
      rot: [goggleTilt, 0, sx * -0.14],
    });
  }
  rig.head.add(bakeParts(g, toon(c.accent), brassHeadPieces));
  rig.head.add(bakeParts(g, glowMat(g, '#7cf6eb'), lensPieces, { outline: false }));

  // 몸통: 청록 오버롤(가슴 턱받이·앞 주머니·앞 멜빵·뒤 X자 멜빵) — 1메쉬
  const overallPieces: BakedPiece[] = [
    { geo: new RoundedBoxGeometry(p.torsoW * 0.66, p.torsoH * 0.54, 0.055, 2, 0.02), pos: [0, torsoY - 0.04, p.torsoD / 2 + 0.015] },
    { geo: new RoundedBoxGeometry(p.torsoW * 0.42, p.torsoH * 0.24, 0.04, 1, 0.015), pos: [0, torsoY - 0.07, p.torsoD / 2 + 0.042] },
  ];
  for (const sx of [-1, 1]) {
    overallPieces.push(
      { geo: new RoundedBoxGeometry(0.085, p.torsoH * 0.88, 0.04, 1, 0.015), pos: [sx * p.torsoW * 0.25, torsoY + 0.03, p.torsoD / 2 + 0.014] },
      { geo: new RoundedBoxGeometry(0.085, p.torsoH * 0.92, 0.04, 1, 0.015), pos: [sx * p.torsoW * 0.16, torsoY + 0.03, -p.torsoD / 2 - 0.012], rot: [0, 0, sx * 0.36] },
    );
  }
  rig.body.add(bakeParts(g, toon(c.secondary), overallPieces));

  // 두꺼운 가죽 공구 벨트 + 좌우 공구 파우치 + 등 탱크 고정대 — 1메쉬
  const beltY = torsoY - p.torsoH * 0.35;
  rig.body.add(
    bakeParts(g, toon(c.dark), [
      { geo: new RoundedBoxGeometry(p.torsoW * 1.06, 0.095, p.torsoD * 1.08, 2, 0.032), pos: [0, beltY, 0] },
      { geo: new RoundedBoxGeometry(0.11, 0.16, 0.16, 2, 0.03), pos: [-p.torsoW / 2 - 0.04, beltY - 0.01, 0.03] },
      { geo: new RoundedBoxGeometry(0.11, 0.14, 0.15, 2, 0.03), pos: [p.torsoW / 2 + 0.04, beltY - 0.01, -0.02] },
      { geo: new RoundedBoxGeometry(0.32, 0.06, 0.24, 1, 0.02), pos: [-0.06, torsoY + 0.04, -p.torsoD / 2 - 0.12] },
    ]),
  );

  // 고철 강철 파츠: 오른쪽 고철 어깨 견갑 + 벨트 버클 + 등 압축 공기 탱크 + 대각선 스패너(렌치) — 1메쉬
  const tankX = -0.07;
  const tankZ = -p.torsoD / 2 - 0.14;
  const wrenchX = 0.14;
  const wrenchY = torsoY + 0.16;
  const wrenchZ = -p.torsoD / 2 - 0.1;
  rig.body.add(
    bakeParts(g, toon(METAL), [
      // 오른쪽 고철 어깨 견갑(닫힌 아치형 장갑판)
      { geo: new RoundedBoxGeometry(0.24, 0.14, 0.3, 2, 0.05), pos: [p.torsoW / 2 + 0.05, torsoTop - 0.02, 0], rot: [0, 0, -0.34] },
      { geo: new RoundedBoxGeometry(0.16, 0.07, 0.24, 2, 0.025), pos: [p.torsoW / 2 + 0.09, torsoTop + 0.04, 0], rot: [0, 0, -0.34] },
      // 벨트 강철 버클
      { geo: new RoundedBoxGeometry(0.15, 0.11, 0.045, 1, 0.02), pos: [0, beltY, p.torsoD * 0.54 + 0.01] },
      // 등 압축 공기 탱크(리벳 캐논 동력원)
      { geo: new THREE.CapsuleGeometry(0.125, 0.24, 6, 14), pos: [tankX, torsoY + 0.04, tankZ] },
      { geo: new THREE.CylinderGeometry(0.05, 0.05, 0.08, 10), pos: [tankX, torsoY + 0.29, tankZ] },
      // 등에 대각선으로 꽂힌 큰 스패너(어깨 위로 머리가 보여 정면 실루엣 강화)
      { geo: new RoundedBoxGeometry(0.07, 0.54, 0.032, 1, 0.012), pos: [wrenchX, wrenchY, wrenchZ], rot: [0, 0, -0.38] },
      { geo: new THREE.TorusGeometry(0.095, 0.032, 6, 12, Math.PI * 1.35), pos: [wrenchX + 0.11, wrenchY + 0.27, wrenchZ], rot: [0, 0, 0.65] },
      { geo: new THREE.TorusGeometry(0.075, 0.026, 6, 12, Math.PI * 1.35), pos: [wrenchX - 0.1, wrenchY - 0.25, wrenchZ], rot: [0, 0, -2.5] },
    ]),
  );

  // 황동/노랑 포인트: 멜빵 리벳 단추 2 + 어깨 견갑 리벳 2 + 탱크 밸브 휠 & 게이지 — 1메쉬(외곽선 생략)
  rig.body.add(
    bakeParts(
      g,
      toon(c.accent),
      [
        { geo: new THREE.CylinderGeometry(0.032, 0.032, 0.025, 10), pos: [-p.torsoW * 0.25, torsoY + 0.17, p.torsoD / 2 + 0.038], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.032, 0.032, 0.025, 10), pos: [p.torsoW * 0.25, torsoY + 0.17, p.torsoD / 2 + 0.038], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.SphereGeometry(0.03, 6, 6), pos: [p.torsoW / 2 + 0.14, torsoTop + 0.01, 0.09] },
        { geo: new THREE.SphereGeometry(0.03, 6, 6), pos: [p.torsoW / 2 + 0.14, torsoTop + 0.01, -0.09] },
        { geo: new THREE.TorusGeometry(0.075, 0.02, 6, 12), pos: [tankX, torsoY + 0.34, tankZ], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.TorusGeometry(0.128, 0.018, 6, 16), pos: [tankX, torsoY + 0.11, tankZ], rot: [Math.PI / 2, 0, 0] },
      ],
      { outline: false },
    ),
  );

  // 양팔 정비공 장갑 커프스
  const cuffGeo = g.add(new THREE.CylinderGeometry(p.armR * 1.24, p.armR * 1.18, 0.08, 12));
  for (const arm of [rig.armL, rig.armR]) {
    const cuff = part(cuffGeo, toon(c.dark), { outline: false });
    cuff.position.y = -(p.armLen + p.armR * 0.25);
    arm.add(cuff);
  }

  // 리벳 대포(오른손): 산업용 공압 리벳 캐논 — 재질별 4메쉬로 병합
  rig.armR.rotation.set(-0.55, 0, 0.22);
  rig.armL.rotation.set(-0.34, 0, -0.14);
  const gun = new THREE.Group();
  gun.position.copy(rig.handR.position);
  gun.rotation.set(0.55, 0.65, 0);

  // 1) 청록 본체 + 상단 보호 롤바 핸들 + 측면 보강판
  gun.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(0.24, 0.23, 0.44, 2, 0.055), pos: [0, 0, 0.1] },
      { geo: new RoundedBoxGeometry(0.06, 0.05, 0.32, 1, 0.02), pos: [0, 0.17, 0.12] },
      { geo: new RoundedBoxGeometry(0.06, 0.08, 0.05, 1, 0.015), pos: [0, 0.13, -0.02] },
      { geo: new RoundedBoxGeometry(0.06, 0.08, 0.05, 1, 0.015), pos: [0, 0.13, 0.26] },
      { geo: new RoundedBoxGeometry(0.27, 0.11, 0.16, 1, 0.025), pos: [0, -0.02, 0.25] },
    ]),
  );

  // 2) 강철 총열 + 냉각 링 2 + 플랜지 머즐 + 하단 공압 실린더
  gun.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.CylinderGeometry(0.095, 0.125, 0.38, 14), pos: [0, 0.01, 0.46], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.TorusGeometry(0.115, 0.026, 6, 14), pos: [0, 0.01, 0.4] },
      { geo: new THREE.TorusGeometry(0.105, 0.024, 6, 14), pos: [0, 0.01, 0.52] },
      { geo: new THREE.CylinderGeometry(0.135, 0.11, 0.09, 14), pos: [0, 0.01, 0.64], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.045, 0.045, 0.34, 10), pos: [0, -0.11, 0.42], rot: [Math.PI / 2, 0, 0] },
    ]),
  );

  // 3) 황동/노랑 회전 리벳 드럼 탄창(바깥쪽·약간 위로 배치해 정면에서도 돋보이게) + 볼트 4개 + 후면 압력 캡
  const drumPieces: BakedPiece[] = [
    { geo: new THREE.CylinderGeometry(0.15, 0.15, 0.14, 14), pos: [-0.15, 0.04, 0.12], rot: [0, 0, Math.PI / 2] },
    { geo: new THREE.CylinderGeometry(0.075, 0.075, 0.07, 10), pos: [0, 0.02, -0.14], rot: [Math.PI / 2, 0, 0] },
  ];
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    drumPieces.push({
      geo: new THREE.CylinderGeometry(0.028, 0.028, 0.03, 6),
      pos: [-0.225, 0.04 + Math.sin(a) * 0.08, 0.12 + Math.cos(a) * 0.08],
      rot: [0, 0, Math.PI / 2],
    });
  }
  gun.add(bakeParts(g, toon(c.accent), drumPieces));

  // 4) 총구 어두운 구멍 + 열기 벤트 불빛(외곽선 생략)
  const bore = part(g.add(new THREE.CircleGeometry(0.085, 12)), toon(metalDark), { outline: false });
  bore.position.set(0, 0.01, 0.688);
  gun.add(bore);
  gun.add(
    bakeParts(
      g,
      glowMat(g, '#ffe066'),
      [
        { geo: new RoundedBoxGeometry(0.03, 0.045, 0.12, 1, 0.01), pos: [-0.125, 0.04, 0.16] },
        { geo: new RoundedBoxGeometry(0.03, 0.045, 0.12, 1, 0.01), pos: [0.125, 0.06, 0.25] },
      ],
      { outline: false },
    ),
  );

  rig.armR.add(gun);
  return rig;
}

// ───────────────────────── VOLLEY: 원거리 연사형 저격수(전술 펄스 라이플) ─────────────────────────
function buildVolley(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.34;
  const torsoW = 0.56;
  const torsoH = 0.62;
  const torsoD = 0.38;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.92,
    legR: 0.105, legLen: 0.26, legX: 0.135, armR: 0.084, armLen: 0.3, shoeH: 0.13,
    colors: { top: c.primary, topAlt: c.secondary, legs: c.secondary, shoes: '#161b2e', skin: c.skin, hands: '#202a46', cuff: c.accent, neck: '#1b2242' },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 전술 칼라·스카프 + 비대칭 왼쪽 어깨 장갑 + 허리 탄약 벨트(1메쉬)
  const beltY = torsoY - torsoH * 0.36;
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.TorusGeometry(r * 0.66, 0.065, 8, 18), pos: [0, torsoTop + 0.01, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new RoundedBoxGeometry(0.14, 0.34, 0.04, 1, 0.015), pos: [-0.08, torsoTop - 0.16, -torsoD * 0.52], rot: [0.22, 0, 0.2] },
      { geo: new RoundedBoxGeometry(0.1, 0.26, 0.035, 1, 0.015), pos: [0.06, torsoTop - 0.12, -torsoD * 0.52], rot: [0.25, 0, -0.18] },
      { geo: new RoundedBoxGeometry(torsoW * 0.94, 0.085, torsoD * 0.96, 2, 0.025), pos: [0, beltY, 0] },
      { geo: new RoundedBoxGeometry(0.22, 0.14, 0.24, 2, 0.04), pos: [-torsoW * 0.54, torsoTop - 0.02, 0], rot: [0, 0, 0.35] },
      // 등 전술 배터리팩
      { geo: new RoundedBoxGeometry(0.24, 0.32, 0.13, 2, 0.03), pos: [0, torsoY + 0.05, -torsoD * 0.56] },
    ]),
  );
  // 가슴 전술 하네스 + 탄창 파우치 + 강조선
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(0.11, 0.14, 0.075, 1, 0.02), pos: [-torsoW * 0.28, beltY - 0.01, torsoD * 0.46] },
      { geo: new RoundedBoxGeometry(0.11, 0.14, 0.075, 1, 0.02), pos: [torsoW * 0.28, beltY - 0.01, torsoD * 0.46] },
      { geo: new RoundedBoxGeometry(0.06, torsoH * 0.68, 0.03, 1, 0.01), pos: [0.08, torsoY + 0.02, torsoD * 0.46], rot: [0, 0, -0.45] },
    ], { outline: false }),
  );

  // 머리: 뒤로 날카롭게 뻗친 스파이크 헤어 + 각진 전술 바이저 + 통신 안테나
  rig.head.add(
    bakeParts(g, toon('#1b2242'), [
      { geo: new THREE.SphereGeometry(r * 1.05, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), rot: [-0.34, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.32, r * 1.05, 7), pos: [0, r * 0.72, -r * 0.42], rot: [-1.1, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.28, r * 0.92, 7), pos: [-r * 0.44, r * 0.56, -r * 0.46], rot: [-1.2, 0, 0.5] },
      { geo: new THREE.ConeGeometry(r * 0.28, r * 0.92, 7), pos: [r * 0.44, r * 0.56, -r * 0.46], rot: [-1.2, 0, -0.5] },
      // 각진 랩어라운드 전술 바이저
      { geo: new RoundedBoxGeometry(r * 1.82, r * 0.42, r * 0.62, 2, r * 0.1), pos: [0, r * 0.12, r * 0.62] },
      // 귀 통신 이어컵
      { geo: new THREE.CylinderGeometry(r * 0.24, r * 0.24, r * 0.14, 10), pos: [r * 0.95, r * 0.1, 0], rot: [0, 0, Math.PI / 2] },
      { geo: new THREE.CylinderGeometry(r * 0.24, r * 0.24, r * 0.14, 10), pos: [-r * 0.95, r * 0.1, 0], rot: [0, 0, Math.PI / 2] },
    ]),
  );
  // 자신감 있는 입 + 안테나
  const mouthY = -r * 0.34;
  rig.head.add(
    bakeParts(g, toon(DARK_INK), [
      { geo: new THREE.TorusGeometry(r * 0.12, r * 0.03, 6, 10, Math.PI), pos: [0.02, mouthY, onSphere(r * 0.97, 0.02, mouthY)], rot: [0, 0, Math.PI - 0.15] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.CylinderGeometry(0.016, 0.016, r * 0.95, 6), pos: [r * 0.98, r * 0.58, -r * 0.06], rot: [0, 0, -0.22] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new RoundedBoxGeometry(r * 1.54, r * 0.11, 0.03, 1, 0.01), pos: [0, r * 0.12, r * 0.93] },
      { geo: new THREE.SphereGeometry(0.048, 8, 6), pos: [r * 1.08, r * 1.04, -r * 0.06] },
    ], { outline: false }),
  );

  // 양손으로 비스듬히 잡은 펄스 레일 라이플
  rig.armR.rotation.set(-0.7, 0, -0.42);
  rig.armL.rotation.set(-1.05, 0, 0.72);
  const rifle = new THREE.Group();
  rifle.position.set(0.02, torsoY + 0.02, torsoD * 0.52 + 0.18);
  rifle.rotation.set(0.15, 0, 0.74);
  rifle.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(0.13, 0.66, 0.12, 2, 0.035), pos: [0, 0, 0] },
      { geo: new RoundedBoxGeometry(0.11, 0.24, 0.15, 2, 0.03), pos: [0, -0.34, -0.02] },
      { geo: new RoundedBoxGeometry(0.16, 0.26, 0.08, 1, 0.02), pos: [0, 0.44, 0] },
    ]),
  );
  rifle.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.CylinderGeometry(0.032, 0.038, 0.64, 10), pos: [0, 0.62, 0.02] },
      { geo: new THREE.CylinderGeometry(0.022, 0.022, 0.52, 8), pos: [0, 0.58, -0.045] },
      { geo: new THREE.CylinderGeometry(0.046, 0.046, 0.26, 10), pos: [0, 0.16, 0.11] },
    ]),
  );
  rifle.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new RoundedBoxGeometry(0.04, 0.42, 0.03, 1, 0.01), pos: [0, 0.55, 0.055] },
      { geo: new THREE.SphereGeometry(0.042, 8, 6), pos: [0, 0.96, 0.02] },
      { geo: new THREE.CylinderGeometry(0.034, 0.034, 0.02, 10), pos: [0, 0.295, 0.11] },
    ], { outline: false }),
  );
  rig.body.add(rifle);
  return rig;
}

// ───────────────────────── BOULDER: 근접 탱커 채석장 거한 ─────────────────────────
function buildBoulder(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.3;
  const torsoW = 1.02;
  const torsoH = 0.76;
  const torsoD = 0.7;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.6,
    legR: 0.165, legLen: 0.1, legX: 0.25, armR: 0.138, armLen: 0.3, shoeH: 0.15,
    colors: { top: c.primary, topAlt: c.primary, legs: '#4b3b2e', shoes: '#2a2320', skin: c.skin, hands: c.secondary },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 험악한 표정
  addFace(rig.head, g, r, { mood: 'fierce', size: 0.19, spread: 0.35, y: 0.02 });
  // 깔끔한 채석장 안전모 + 헤드램프
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.SphereGeometry(r * 1.1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.46), pos: [0, r * 0.06, 0] },
      { geo: new THREE.CylinderGeometry(r * 1.3, r * 1.32, 0.05, 20), pos: [0, r * 0.23, r * 0.04] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, '#fff6c8'), [
      { geo: new THREE.CylinderGeometry(r * 0.18, r * 0.18, 0.05, 12), pos: [0, r * 0.6, r * 0.96], rot: [Math.PI / 2 - 0.38, 0, 0] },
    ], { outline: false }),
  );

  // 돌 어깨 보호대
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.DodecahedronGeometry(0.27, 0), pos: [-torsoW * 0.52, torsoTop - 0.04, 0], rot: [0.3, -0.5, 0.25], scale: [1.1, 0.85, 1.0] },
      { geo: new THREE.DodecahedronGeometry(0.27, 0), pos: [torsoW * 0.52, torsoTop - 0.04, 0], rot: [0.3, 0.5, -0.25], scale: [1.1, 0.85, 1.0] },
    ]),
  );
  // 단순한 허리띠 + 버클
  const beltY = torsoY - torsoH * 0.34;
  rig.body.add(
    bakeParts(g, toon('#3a2a1e'), [
      { geo: new RoundedBoxGeometry(torsoW * 0.88, 0.11, torsoD * 0.9, 2, 0.035), pos: [0, beltY, 0] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(0.18, 0.12, 0.05, 1, 0.02), pos: [0, beltY, torsoD * 0.46] },
    ], { outline: false }),
  );

  // 각진 돌 주먹
  rig.handL.visible = false;
  rig.handR.visible = false;
  for (const sx of [-1, 1]) {
    const arm = sx < 0 ? rig.armL : rig.armR;
    const hp = sx < 0 ? rig.handL.position : rig.handR.position;
    arm.add(
      bakeParts(g, toon(c.secondary), [
        { geo: new THREE.DodecahedronGeometry(0.23, 0), pos: [hp.x, hp.y - 0.01, hp.z + 0.02], scale: [1.05, 0.98, 1.1] },
      ]),
    );
  }
  rig.armL.rotation.set(-0.18, 0, -0.3);
  rig.armR.rotation.set(-0.18, 0, 0.3);
  return rig;
}

// ───────────────────────── FUSE: 투척형 불꽃놀이 장인 ─────────────────────────
function buildFuse(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.37;
  const torsoW = 0.6;
  const torsoH = 0.54;
  const torsoD = 0.42;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.105, legLen: 0.19, legX: 0.14, armR: 0.095, armLen: 0.25, shoeH: 0.12,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: '#261e36', skin: c.skin, cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.2, spread: 0.32, y: -0.05 });

  // 삐죽한 검은 머리 + 비튼 축제 머리띠 & 뒤로 날리는 리본
  rig.head.add(
    bakeParts(g, toon('#221b33'), [
      { geo: new THREE.SphereGeometry(r * 1.04, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), rot: [-0.26, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.24, r * 0.65, 6), pos: [-r * 0.35, r * 0.88, -r * 0.15], rot: [-0.4, 0, 0.45] },
      { geo: new THREE.ConeGeometry(r * 0.26, r * 0.72, 6), pos: [r * 0.1, r * 0.96, -r * 0.2], rot: [-0.5, 0, -0.15] },
      { geo: new THREE.ConeGeometry(r * 0.22, r * 0.58, 6), pos: [r * 0.42, r * 0.8, -r * 0.1], rot: [-0.35, 0, -0.5] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(r * 1.01, 0.052, 8, 22), pos: [0, r * 0.36, 0], rot: [Math.PI / 2 - 0.16, 0, 0] },
      { geo: new RoundedBoxGeometry(0.11, 0.28, 0.04, 1, 0.015), pos: [-0.09, r * 0.18, -r * 1.02], rot: [0.35, 0, 0.45] },
      { geo: new RoundedBoxGeometry(0.11, 0.24, 0.04, 1, 0.015), pos: [0.09, r * 0.2, -r * 1.02], rot: [0.3, 0, -0.45] },
      // 이마 고글 프레임
      { geo: new THREE.CylinderGeometry(r * 0.23, r * 0.23, 0.08, 14), pos: [-r * 0.3, r * 0.64, r * 0.68], rot: [Math.PI / 2 - 0.5, 0, 0] },
      { geo: new THREE.CylinderGeometry(r * 0.23, r * 0.23, 0.08, 14), pos: [r * 0.3, r * 0.64, r * 0.68], rot: [Math.PI / 2 - 0.5, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, '#7fe4ff'), [
      { geo: new THREE.CylinderGeometry(r * 0.17, r * 0.17, 0.09, 12), pos: [-r * 0.3, r * 0.64, r * 0.68], rot: [Math.PI / 2 - 0.5, 0, 0] },
      { geo: new THREE.CylinderGeometry(r * 0.17, r * 0.17, 0.09, 12), pos: [r * 0.3, r * 0.64, r * 0.68], rot: [Math.PI / 2 - 0.5, 0, 0] },
    ], { outline: false }),
  );

  // 핫피 축제 깃 + 허리 띠 매듭 + 등 삼연장 불꽃 로켓 팩
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(0.08, torsoH * 0.85, 0.04, 1, 0.015), pos: [-0.09, torsoY + 0.02, torsoD * 0.44], rot: [0, 0, -0.22] },
      { geo: new RoundedBoxGeometry(0.08, torsoH * 0.85, 0.04, 1, 0.015), pos: [0.09, torsoY + 0.02, torsoD * 0.44], rot: [0, 0, 0.22] },
      { geo: new RoundedBoxGeometry(torsoW * 0.96, 0.11, torsoD * 0.98, 2, 0.03), pos: [0, torsoY - torsoH * 0.16, 0] },
      // 로켓 원뿔 탄두 3개
      { geo: new THREE.ConeGeometry(0.085, 0.16, 10), pos: [-0.17, torsoTop + 0.22, -torsoD * 0.52], rot: [-0.15, 0, 0.16] },
      { geo: new THREE.ConeGeometry(0.09, 0.18, 10), pos: [0, torsoTop + 0.28, -torsoD * 0.55], rot: [-0.15, 0, 0] },
      { geo: new THREE.ConeGeometry(0.085, 0.16, 10), pos: [0.17, torsoTop + 0.22, -torsoD * 0.52], rot: [-0.15, 0, -0.16] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.CylinderGeometry(0.072, 0.072, 0.46, 10), pos: [-0.15, torsoY + 0.14, -torsoD * 0.5], rot: [-0.15, 0, 0.16] },
      { geo: new THREE.CylinderGeometry(0.078, 0.078, 0.5, 10), pos: [0, torsoY + 0.18, -torsoD * 0.53], rot: [-0.15, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.072, 0.072, 0.46, 10), pos: [0.15, torsoY + 0.14, -torsoD * 0.5], rot: [-0.15, 0, -0.16] },
      { geo: new RoundedBoxGeometry(0.14, 0.1, 0.08, 1, 0.025), pos: [0, torsoY - torsoH * 0.16, torsoD * 0.5] },
    ]),
  );

  // 오른손에 든 대형 불꽃 폭탄(줄무늬 + 타오르는 심지)
  rig.armR.rotation.set(-0.72, 0, 0.26);
  rig.armL.rotation.set(-0.25, 0, -0.18);
  const bp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.SphereGeometry(0.17, 14, 10), pos: [bp.x, bp.y - 0.03, bp.z + 0.14] },
      { geo: new THREE.CylinderGeometry(0.055, 0.065, 0.07, 10), pos: [bp.x, bp.y + 0.14, bp.z + 0.14] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(0.172, 0.026, 6, 16), pos: [bp.x, bp.y - 0.03, bp.z + 0.14], rot: [Math.PI / 2, 0.25, 0] },
    ], { outline: false }),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, '#fff396'), [
      { geo: new THREE.OctahedronGeometry(0.065, 0), pos: [bp.x, bp.y + 0.24, bp.z + 0.14] },
    ], { outline: false }),
  );
  return rig;
}

// ───────────────────────── SHARD: 얼음 수정 정령(완전 다면체 결정체) ─────────────────────────
function buildShard(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.58;
  const torsoH = 0.56;
  const torsoD = 0.44;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'crystal', headStyle: 'crystal',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.11, legLen: 0.19, legX: 0.145, armR: 0.09, armLen: 0.27, shoeH: 0.13,
    colors: { top: c.secondary, topAlt: c.dark, legs: c.dark, shoes: '#162442', skin: c.skin, hands: c.primary },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 발광하는 다이아몬드 눈
  addFace(rig.head, g, r, { mood: 'glow', glowColor: '#e2ffff', size: 0.22, spread: 0.33, y: 0.0 });

  // 비대칭 얼음 왕관 가시 6개(1메쉬 병합)
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.ConeGeometry(r * 0.26, r * 1.1, 5), pos: [0, r * 1.08, -r * 0.05] },
      { geo: new THREE.ConeGeometry(r * 0.22, r * 0.92, 5), pos: [-r * 0.5, r * 0.84, 0], rot: [0, 0, 0.52] },
      { geo: new THREE.ConeGeometry(r * 0.22, r * 0.88, 5), pos: [r * 0.48, r * 0.86, 0], rot: [0, 0, -0.48] },
      { geo: new THREE.ConeGeometry(r * 0.2, r * 0.86, 5), pos: [-r * 0.28, r * 0.82, -r * 0.46], rot: [-0.48, 0, 0.26] },
      { geo: new THREE.ConeGeometry(r * 0.2, r * 0.86, 5), pos: [r * 0.28, r * 0.82, -r * 0.46], rot: [-0.48, 0, -0.26] },
      { geo: new THREE.ConeGeometry(r * 0.16, r * 0.56, 5), pos: [0, r * 0.62, -r * 0.68], rot: [-0.95, 0, 0] },
    ]),
  );

  // 어깨·등 수정 결정 군집
  rig.body.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.OctahedronGeometry(0.21, 0), pos: [-torsoW * 0.56, torsoTop + 0.02, 0], rot: [0, 0, 0.45], scale: [0.75, 1.5, 0.75] },
      { geo: new THREE.OctahedronGeometry(0.21, 0), pos: [torsoW * 0.56, torsoTop + 0.02, 0], rot: [0, 0, -0.45], scale: [0.75, 1.5, 0.75] },
      { geo: new THREE.ConeGeometry(0.11, 0.44, 5), pos: [-0.12, torsoY + 0.16, -torsoD * 0.56], rot: [-0.7, 0, 0.35] },
      { geo: new THREE.ConeGeometry(0.12, 0.52, 5), pos: [0.1, torsoY + 0.2, -torsoD * 0.58], rot: [-0.65, 0, -0.3] },
      // 수정 갈비뼈 장갑
      { geo: new RoundedBoxGeometry(torsoW * 0.62, 0.09, 0.08, 1, 0.02), pos: [0, torsoY - 0.12, torsoD * 0.42] },
    ]),
  );
  // 빛나는 얼음 심장 핵
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.13, 0), pos: [0, torsoY + 0.08, torsoD * 0.46], scale: [0.9, 1.35, 0.6] },
    ], { outline: false }),
  );

  // 손 위에 떠 있는 대형 얼음 창 결정
  rig.armR.rotation.set(-0.82, 0, 0.24);
  rig.armL.rotation.set(-0.32, 0, -0.18);
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.OctahedronGeometry(0.16, 0), pos: [hp.x, hp.y + 0.04, hp.z + 0.22], scale: [0.75, 1.4, 0.75] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.075, 0), pos: [hp.x + 0.12, hp.y + 0.16, hp.z + 0.18] },
      { geo: new THREE.OctahedronGeometry(0.065, 0), pos: [hp.x - 0.12, hp.y - 0.06, hp.z + 0.2] },
    ], { outline: false }),
  );
  return rig;
}

// ───────────────────────── GRIZZLE: 곰 탈 씨름꾼 ─────────────────────────
function buildGrizzle(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.9;
  const torsoH = 0.66;
  const torsoD = 0.62;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.84,
    legR: 0.155, legLen: 0.17, legX: 0.22, armR: 0.145, armLen: 0.3, shoeH: 0.13,
    colors: { top: c.skin, topAlt: c.skin, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.primary, cuff: c.secondary },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'fierce', size: 0.2, spread: 0.3, y: -0.08 });

  // 두툼한 곰 머리 탈(귀·옆털 갈기·윗턱 일체)
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(r * 1.12, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), pos: [0, r * 0.16, 0], rot: [-0.08, 0, 0] },
      { geo: new THREE.SphereGeometry(r * 0.32, 12, 10), pos: [-r * 0.78, r * 0.82, -r * 0.04], scale: [1, 1, 0.65] },
      { geo: new THREE.SphereGeometry(r * 0.32, 12, 10), pos: [r * 0.78, r * 0.82, -r * 0.04], scale: [1, 1, 0.65] },
      // 옆 갈기 털
      { geo: new THREE.ConeGeometry(r * 0.26, r * 0.62, 6), pos: [-r * 0.98, r * 0.12, -r * 0.05], rot: [0, 0, 1.2] },
      { geo: new THREE.ConeGeometry(r * 0.26, r * 0.62, 6), pos: [r * 0.98, r * 0.12, -r * 0.05], rot: [0, 0, -1.2] },
    ]),
  );
  // 곰 주둥이 + 귓속 + 송곳니
  rig.head.add(
    bakeParts(g, toon('#d4a373'), [
      { geo: new THREE.SphereGeometry(r * 0.35, 12, 10), pos: [0, r * 0.58, r * 0.84], scale: [1.08, 0.72, 0.85] },
      { geo: new THREE.SphereGeometry(r * 0.16, 8, 8), pos: [-r * 0.78, r * 0.82, r * 0.12], scale: [1, 1, 0.4] },
      { geo: new THREE.SphereGeometry(r * 0.16, 8, 8), pos: [r * 0.78, r * 0.82, r * 0.12], scale: [1, 1, 0.4] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.SphereGeometry(r * 0.12, 10, 8), pos: [0, r * 0.64, r * 1.12], scale: [1.2, 0.8, 0.8] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon('#f7f2e8'), [
      { geo: new THREE.ConeGeometry(r * 0.07, r * 0.2, 6), pos: [-r * 0.24, r * 0.32, r * 0.96], rot: [Math.PI, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.07, r * 0.2, 6), pos: [r * 0.24, r * 0.32, r * 0.96], rot: [Math.PI, 0, 0] },
    ], { outline: false }),
  );

  // 어깨 모피 망토 숄더 + 대각선 씨름 어깨끈 + 샅바 허리띠 & 뒤 매듭
  const beltY = torsoY - torsoH * 0.34;
  rig.body.add(
    bakeParts(g, toon(c.primary), [
      { geo: new RoundedBoxGeometry(torsoW * 0.96, 0.18, torsoD * 0.96, 2, 0.06), pos: [0, torsoTop - 0.05, -0.02] },
      { geo: new RoundedBoxGeometry(0.14, torsoH * 0.92, 0.06, 1, 0.02), pos: [0, torsoY + 0.02, torsoD * 0.46], rot: [0, 0, 0.55] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.TorusGeometry(torsoW * 0.45, 0.085, 8, 22), pos: [0, beltY, 0], rot: [Math.PI / 2, 0, 0], scale: [1, torsoD / torsoW, 1] },
      { geo: new RoundedBoxGeometry(0.28, 0.26, 0.06, 2, 0.02), pos: [0, beltY - 0.12, torsoD * 0.44] },
      // 뒤 샅바 큰 매듭
      { geo: new RoundedBoxGeometry(0.32, 0.18, 0.14, 2, 0.05), pos: [0, beltY + 0.02, -torsoD * 0.48] },
    ]),
  );

  // 거대 곰 발톱 장갑
  for (const arm of [rig.armL, rig.armR]) {
    const hp = (arm === rig.armL ? rig.handL : rig.handR).position;
    (arm === rig.armL ? rig.handL : rig.handR).scale.set(1.42, 1.25, 1.48);
    arm.add(
      bakeParts(g, toon(c.accent), [
        { geo: new THREE.ConeGeometry(0.038, 0.14, 6), pos: [hp.x - 0.08, hp.y - 0.02, hp.z + 0.2], rot: [Math.PI / 2 + 0.15, 0, 0.12] },
        { geo: new THREE.ConeGeometry(0.04, 0.16, 6), pos: [hp.x, hp.y - 0.02, hp.z + 0.22], rot: [Math.PI / 2 + 0.15, 0, 0] },
        { geo: new THREE.ConeGeometry(0.038, 0.14, 6), pos: [hp.x + 0.08, hp.y - 0.02, hp.z + 0.2], rot: [Math.PI / 2 + 0.15, 0, -0.12] },
      ], { outline: false }),
    );
  }
  rig.armL.rotation.set(-0.35, 0, -0.22);
  rig.armR.rotation.set(-0.35, 0, 0.22);
  return rig;
}

// ───────────────────────── PRISM: 거울 갑옷 빛 곡예사 ─────────────────────────
function buildPrism(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.35;
  const torsoW = 0.54;
  const torsoH = 0.54;
  const torsoD = 0.4;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'crystal', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.1, legLen: 0.22, legX: 0.13, armR: 0.084, armLen: 0.28, shoeH: 0.12,
    colors: { top: c.secondary, topAlt: c.dark, legs: c.dark, shoes: c.primary, skin: c.skin, hands: '#e3ecff', cuff: c.primary },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.2, spread: 0.31, y: 0.0 });

  // 비대칭 각진 보라 단발 헤어 + 뒤쪽 포인트
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(r * 1.06, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), pos: [0, r * 0.1, 0], rot: [-0.22, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.42, r * 1.12, r * 0.54, 2, 0.06), pos: [-r * 0.82, -r * 0.1, -r * 0.06], rot: [0, 0, 0.16] },
      { geo: new RoundedBoxGeometry(r * 0.36, r * 0.92, r * 0.5, 2, 0.06), pos: [r * 0.82, 0.02, -r * 0.06], rot: [0, 0, -0.14] },
      { geo: new RoundedBoxGeometry(r * 1.55, r * 0.85, r * 0.45, 2, 0.08), pos: [0, -r * 0.12, -r * 0.72] },
    ]),
  );
  // 이마 다이아몬드 프리즘
  rig.head.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(r * 0.18, 0), pos: [0, r * 0.6, r * 0.86], scale: [0.75, 1.35, 0.55] },
    ], { outline: false }),
  );

  // 각진 거울 갑주(어깨 반사판 + 등 프리즘 날개 2장 + 허리 코트 자락)
  rig.body.add(
    bakeParts(g, toon('#e3ecff'), [
      { geo: new THREE.BoxGeometry(0.26, 0.045, 0.24), pos: [-torsoW * 0.56, torsoTop + 0.02, 0], rot: [0.1, 0.2, 0.52] },
      { geo: new THREE.BoxGeometry(0.26, 0.045, 0.24), pos: [torsoW * 0.56, torsoTop + 0.02, 0], rot: [0.1, -0.2, -0.52] },
      // 등 반사경 핀
      { geo: new THREE.BoxGeometry(0.045, 0.52, 0.22), pos: [-0.22, torsoY + 0.12, -torsoD * 0.54], rot: [0.18, -0.45, 0.35] },
      { geo: new THREE.BoxGeometry(0.045, 0.52, 0.22), pos: [0.22, torsoY + 0.12, -torsoD * 0.54], rot: [0.18, 0.45, -0.35] },
    ]),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.12, 0), pos: [0, torsoY + 0.06, torsoD * 0.45], scale: [0.9, 1.35, 0.45] },
    ], { outline: false }),
  );

  // 오른손 육각 거울 반사 발사기 + 떠 있는 광구
  rig.armR.rotation.set(-0.78, 0, 0.22);
  rig.armL.rotation.set(-0.35, 0, -0.22);
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon('#e3ecff'), [
      { geo: new THREE.CylinderGeometry(0.19, 0.19, 0.04, 6), pos: [hp.x, hp.y, hp.z + 0.16], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.TorusGeometry(0.19, 0.024, 6, 6), pos: [hp.x, hp.y, hp.z + 0.16] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.075, 0), pos: [hp.x, hp.y, hp.z + 0.24] },
    ], { outline: false }),
  );
  return rig;
}

// ───────────────────────── HINAKO: 벚꽃 저격수(기모노·하카마) ─────────────────────────
function buildHinako(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.35;
  const torsoW = 0.52;
  const torsoH = 0.6;
  const torsoD = 0.38;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.9,
    legR: 0.095, legLen: 0.25, legX: 0.12, armR: 0.08, armLen: 0.3, shoeH: 0.11,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin, cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;

  addFace(rig.head, g, r, { mood: 'calm', size: 0.2, spread: 0.3, y: -0.02 });

  // 흐르는 백발(윗머리 + 옆머리 + 길게 흩날리는 뒷머리 1메쉬 병합)
  rig.head.add(
    bakeParts(g, toon('#f4f1fa'), [
      { geo: new THREE.SphereGeometry(r * 1.06, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.44), rot: [-0.36, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.34, r * 1.55, r * 0.48, 2, 0.07), pos: [-r * 0.88, -r * 0.28, -r * 0.02], rot: [0, 0, 0.08] },
      { geo: new RoundedBoxGeometry(r * 0.34, r * 1.55, r * 0.48, 2, 0.07), pos: [r * 0.88, -r * 0.28, -r * 0.02], rot: [0, 0, -0.08] },
      { geo: new RoundedBoxGeometry(r * 1.75, r * 2.35, r * 0.44, 3, 0.12), pos: [0, -r * 0.6, -r * 0.68], rot: [0.1, 0, 0] },
    ]),
  );
  // 벚꽃 머리핀(꽃잎 5장 병합 + 황금 꽃술)
  const pinPieces: BakedPiece[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    pinPieces.push({
      geo: new THREE.SphereGeometry(0.056, 8, 6),
      pos: [-r * 0.72 + Math.cos(a) * 0.04, r * 0.58 + Math.sin(a) * 0.06, r * 0.48 - Math.cos(a) * 0.04],
      scale: [0.9, 1.0, 0.45],
    });
  }
  rig.head.add(bakeParts(g, toon(c.accent), pinPieces, { outline: false }));
  rig.head.add(
    bakeParts(g, glowMat(g, '#ffd23f'), [
      { geo: new THREE.SphereGeometry(0.032, 8, 6), pos: [-r * 0.72, r * 0.58, r * 0.5] },
    ], { outline: false }),
  );

  // 기모노 V깃 + 넓은 오비 허리띠 + 등 큰 오비 리본 매듭
  const obiY = torsoY - torsoH * 0.14;
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(torsoW * 0.94, 0.15, torsoD * 0.94, 2, 0.04), pos: [0, obiY, 0] },
      { geo: new RoundedBoxGeometry(0.14, 0.26, 0.04, 1, 0.015), pos: [-0.1, obiY - 0.18, -torsoD * 0.54], rot: [0.18, 0, 0.25] },
      { geo: new RoundedBoxGeometry(0.14, 0.26, 0.04, 1, 0.015), pos: [0.1, obiY - 0.18, -torsoD * 0.54], rot: [0.18, 0, -0.25] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(0.075, torsoH * 0.72, 0.035, 1, 0.012), pos: [-0.075, torsoY + 0.08, torsoD * 0.43], rot: [0, 0, -0.34] },
      { geo: new RoundedBoxGeometry(0.075, torsoH * 0.72, 0.035, 1, 0.012), pos: [0.075, torsoY + 0.08, torsoD * 0.43], rot: [0, 0, 0.34] },
      { geo: new RoundedBoxGeometry(0.32, 0.14, 0.1, 2, 0.04), pos: [0, obiY + 0.02, -torsoD * 0.52] },
    ]),
  );

  // 의장용 장총(저격총)
  rig.armR.rotation.set(-1.02, 0, -0.72);
  rig.armL.rotation.set(-0.68, 0, 0.44);
  const rifle = new THREE.Group();
  rifle.position.set(-0.02, torsoY + 0.02, torsoD * 0.48 + 0.18);
  rifle.rotation.set(0.15, 0, -0.74);
  rifle.add(
    bakeParts(g, toon(c.dark), [
      { geo: new RoundedBoxGeometry(0.11, 0.56, 0.1, 2, 0.035), pos: [0, -0.02, 0] },
      { geo: new RoundedBoxGeometry(0.09, 0.22, 0.13, 2, 0.03), pos: [0, -0.34, -0.02] },
    ]),
  );
  rifle.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.CylinderGeometry(0.028, 0.035, 0.82, 10), pos: [0, 0.62, 0] },
      { geo: new THREE.CylinderGeometry(0.048, 0.04, 0.08, 10), pos: [0, 1.02, 0] },
    ]),
  );
  rifle.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.CylinderGeometry(0.044, 0.044, 0.26, 10), pos: [0, 0.16, 0.09] },
    ]),
  );
  rifle.add(
    bakeParts(g, glowMat(g, '#7fe4ff'), [
      { geo: new THREE.CylinderGeometry(0.034, 0.034, 0.02, 10), pos: [0, 0.295, 0.09] },
    ], { outline: false }),
  );
  rifle.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.SphereGeometry(0.055, 8, 6), pos: [0.09, -0.1, 0], scale: [1, 1, 0.45] },
    ], { outline: false }),
  );
  rig.body.add(rifle);
  return rig;
}

// ───────────────────────── REAPER: 밤의 장의사(부유 망령 로브) ─────────────────────────
function buildReaper(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.34;
  const torsoW = 0.52;
  const torsoH = 0.66;
  const torsoD = 0.4;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'hood',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.9,
    legR: 0.07, legLen: 0.22, legX: 0.09, armR: 0.078, armLen: 0.33, shoeH: 0.08,
    bodyLift: 0.12,
    colors: { top: c.primary, topAlt: c.dark, legs: c.dark, shoes: '#0c0916', skin: c.skin, hands: c.secondary, neck: '#0d0b1a' },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 어둠 속 발광 민트 눈빛
  addFace(rig.head, g, r, { mood: 'glow', glowColor: c.accent, size: 0.22, spread: 0.32, y: 0.02 });

  // 깊은 뾰족 두건(얼굴 주위 그림자 테두리 + 뒤로 꺾인 뾰족 꼬리)
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(r * 1.18, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), pos: [0, r * 0.12, -r * 0.1], rot: [-0.36, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.98, r * 1.45, 10), pos: [0, r * 0.84, -r * 0.54], rot: [-0.72, 0, 0] },
      { geo: new THREE.TorusGeometry(r * 0.96, r * 0.13, 8, 18), pos: [0, r * 0.04, r * 0.32] },
    ]),
  );

  // 어깨 망토 칼라 + 찢어진 로브 자락 + 금속 버클
  rig.body.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.CylinderGeometry(torsoW * 0.66, torsoW * 0.92, 0.24, 10), pos: [0, torsoTop - 0.08, -0.02] },
      // 뒤로 나부끼는 찢어진 망토 꼬리 3갈래
      { geo: new THREE.ConeGeometry(0.18, 0.62, 5), pos: [-0.18, torsoY - 0.34, -torsoD * 0.52], rot: [0.22, 0, 0.12] },
      { geo: new THREE.ConeGeometry(0.22, 0.72, 5), pos: [0, torsoY - 0.38, -torsoD * 0.58], rot: [0.28, 0, 0] },
      { geo: new THREE.ConeGeometry(0.18, 0.62, 5), pos: [0.18, torsoY - 0.34, -torsoD * 0.52], rot: [0.22, 0, -0.12] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.OctahedronGeometry(0.09, 0), pos: [0, torsoTop - 0.08, torsoD * 0.45], scale: [1.1, 1.3, 0.5] },
      { geo: new RoundedBoxGeometry(torsoW * 0.78, 0.06, torsoD * 0.82, 1, 0.02), pos: [0, torsoY - 0.08, 0] },
    ]),
  );

  // 초승달 영혼 낫(오른손)
  rig.armR.rotation.set(-0.62, 0, 0.18);
  rig.armL.rotation.set(-0.28, 0, -0.2);
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.CylinderGeometry(0.028, 0.032, 1.12, 8), pos: [hp.x, hp.y + 0.08, hp.z] },
      { geo: new THREE.OctahedronGeometry(0.07, 0), pos: [hp.x, hp.y + 0.65, hp.z], scale: [0.9, 1.2, 1.4] },
      { geo: new THREE.TorusGeometry(0.26, 0.038, 6, 16, Math.PI * 0.85), pos: [hp.x, hp.y + 0.52, hp.z + 0.16], rot: [0, Math.PI / 2, 0.25] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.TorusGeometry(0.295, 0.02, 6, 16, Math.PI * 0.85), pos: [hp.x, hp.y + 0.52, hp.z + 0.16], rot: [0, Math.PI / 2, 0.25] },
    ], { outline: false }),
  );
  return rig;
}

// ───────────────────────── FISTER: 거리 싸움꾼(스트리트 복서) ─────────────────────────
function buildFister(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.34;
  const torsoW = 0.58;
  const torsoH = 0.54;
  const torsoD = 0.38;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.105, legLen: 0.24, legX: 0.135, armR: 0.09, armLen: 0.27, shoeH: 0.13,
    colors: { top: c.primary, topAlt: c.skin, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.secondary, cuff: '#f0ece0' },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'fierce', size: 0.2, spread: 0.32, y: 0.0 });

  // 거친 스파이크 헤어 + 빨간 투지 머리띠 & 나부끼는 끝자락
  rig.head.add(
    bakeParts(g, toon('#1e182e'), [
      { geo: new THREE.SphereGeometry(r * 1.05, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.46), rot: [-0.26, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.28, r * 0.82, 6), pos: [0, r * 0.94, r * 0.1], rot: [0.3, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.25, r * 0.72, 6), pos: [-r * 0.38, r * 0.84, -r * 0.05], rot: [-0.2, 0, 0.5] },
      { geo: new THREE.ConeGeometry(r * 0.25, r * 0.72, 6), pos: [r * 0.38, r * 0.84, -r * 0.05], rot: [-0.2, 0, -0.5] },
      { geo: new THREE.ConeGeometry(r * 0.24, r * 0.7, 6), pos: [0, r * 0.76, -r * 0.42], rot: [-0.8, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.TorusGeometry(r * 1.01, r * 0.09, 8, 22), pos: [0, r * 0.42, 0], rot: [Math.PI / 2 - 0.1, 0, 0] },
      { geo: new RoundedBoxGeometry(0.09, 0.34, 0.035, 1, 0.015), pos: [-0.08, r * 0.24, -r * 1.06], rot: [0.45, 0, 0.35] },
      { geo: new RoundedBoxGeometry(0.09, 0.28, 0.035, 1, 0.015), pos: [0.09, r * 0.26, -r * 1.06], rot: [0.4, 0, -0.4] },
    ]),
  );

  // 민소매 스트리트 후드 조끼 칼라 + 등 접힌 후드 + 허리 챔피언 벨트
  rig.body.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.TorusGeometry(r * 0.65, 0.075, 8, 16), pos: [0, torsoTop + 0.01, -0.04], rot: [Math.PI / 2 + 0.22, 0, 0] },
      { geo: new RoundedBoxGeometry(0.32, 0.2, 0.16, 2, 0.06), pos: [0, torsoTop - 0.08, -torsoD * 0.56] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(torsoW * 0.82, 0.1, torsoD * 0.88, 2, 0.03), pos: [0, torsoY - torsoH * 0.36, 0] },
      { geo: new RoundedBoxGeometry(0.08, torsoH * 0.72, 0.035, 1, 0.01), pos: [0, torsoY + 0.04, torsoD * 0.45] },
    ], { outline: false }),
  );

  // 거대 권투 글러브(엄지+골드 너클 밴드 포함)
  rig.handL.visible = false;
  rig.handR.visible = false;
  for (const sx of [-1, 1]) {
    const arm = sx < 0 ? rig.armL : rig.armR;
    const hp = (sx < 0 ? rig.handL : rig.handR).position;
    arm.add(
      bakeParts(g, toon(c.secondary), [
        { geo: new THREE.SphereGeometry(0.2, 14, 10), pos: [hp.x, hp.y - 0.02, hp.z + 0.04], scale: [1.0, 0.92, 1.18] },
        { geo: new THREE.SphereGeometry(0.095, 10, 8), pos: [hp.x - sx * 0.15, hp.y + 0.02, hp.z + 0.08] },
      ]),
    );
    arm.add(
      bakeParts(g, toon(c.accent), [
        { geo: new RoundedBoxGeometry(0.24, 0.07, 0.08, 1, 0.02), pos: [hp.x, hp.y + 0.01, hp.z + 0.22] },
      ], { outline: false }),
    );
  }
  rig.armL.rotation.set(-0.96, 0, -0.22);
  rig.armR.rotation.set(-0.92, 0, 0.22);
  return rig;
}

// ───────────────────────── CHAINER: 족쇄를 끊고 탈출한 도주범 ─────────────────────────
function buildChainer(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.34;
  const torsoW = 0.6;
  const torsoH = 0.58;
  const torsoD = 0.38;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.9,
    legR: 0.1, legLen: 0.26, legX: 0.13, armR: 0.09, armLen: 0.31, shoeH: 0.12,
    colors: { top: c.primary, topAlt: c.skin, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.skin },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'fierce', size: 0.19, spread: 0.31, y: 0.02 });

  // 헝클어진 거친 단발 헤어
  rig.head.add(
    bakeParts(g, toon('#1d192b'), [
      { geo: new THREE.SphereGeometry(r * 1.07, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), rot: [-0.22, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.26, r * 0.66, 6), pos: [-r * 0.72, r * 0.12, r * 0.2], rot: [0.2, 0, 0.85] },
      { geo: new THREE.ConeGeometry(r * 0.26, r * 0.66, 6), pos: [r * 0.72, r * 0.12, r * 0.2], rot: [0.2, 0, -0.85] },
      { geo: new THREE.ConeGeometry(r * 0.28, r * 0.76, 6), pos: [0, r * 0.82, -r * 0.28], rot: [-0.75, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.22, r * 0.58, 6), pos: [-r * 0.2, r * 0.52, r * 0.68], rot: [1.05, 0, 0.22] },
    ]),
  );

  // 죄수 줄무늬 띠 + 해진 허리띠
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(torsoW * 0.84, 0.095, torsoD * 0.88, 2, 0.025), pos: [0, torsoY + 0.12, 0] },
      { geo: new RoundedBoxGeometry(torsoW * 0.76, 0.085, torsoD * 0.82, 2, 0.025), pos: [0, torsoY - 0.08, 0] },
    ], { outline: false }),
  );
  // 무거운 쇠 목걸이(족쇄 칼라) + 대각선 끊어진 사슬
  const chainPieces: BakedPiece[] = [
    { geo: new THREE.TorusGeometry(r * 0.62, 0.055, 8, 16), pos: [0, torsoTop + 0.01, 0], rot: [Math.PI / 2, 0, 0] },
  ];
  for (let i = 0; i < 4; i++) {
    chainPieces.push({
      geo: new THREE.TorusGeometry(0.068, 0.022, 6, 12),
      pos: [-0.14 + i * 0.11, torsoY + 0.16 - i * 0.13, torsoD * 0.48],
      rot: [i % 2 ? 0.35 : -0.35, i % 2 ? 0.8 : 0.15, 0.5],
    });
  }
  rig.body.add(bakeParts(g, toon('#b9c0cc'), chainPieces));

  // 양 팔목 대형 철 족쇄 + 매달린 사슬 고리(각 팔에 병합되어 함께 흔들린다)
  for (const sx of [-1, 1]) {
    const arm = sx < 0 ? rig.armL : rig.armR;
    const hp = (sx < 0 ? rig.handL : rig.handR).position;
    arm.add(
      bakeParts(g, toon(c.secondary), [
        { geo: new THREE.CylinderGeometry(0.13, 0.13, 0.11, 10), pos: [hp.x, hp.y + 0.09, hp.z] },
      ]),
    );
    arm.add(
      bakeParts(g, toon('#c3c7ce'), [
        { geo: new THREE.TorusGeometry(0.07, 0.022, 6, 12), pos: [hp.x + sx * 0.06, hp.y - 0.02, hp.z + 0.08], rot: [0.3, 0.2, 0.4] },
        { geo: new THREE.TorusGeometry(0.068, 0.022, 6, 12), pos: [hp.x + sx * 0.1, hp.y - 0.12, hp.z + 0.12], rot: [-0.4, 0.9, -0.3] },
        { geo: new THREE.TorusGeometry(0.064, 0.02, 6, 12), pos: [hp.x + sx * 0.12, hp.y - 0.22, hp.z + 0.12], rot: [0.2, 0.1, 0.6] },
      ]),
    );
  }
  rig.armL.rotation.set(-0.35, 0, -0.15);
  rig.armR.rotation.set(-0.78, 0, 0.18);
  return rig;
}

// ───────────────────────── KARIA: 절대왕권의 여왕(왕실 로브·왕관·차크람) ─────────────────────────
function buildKaria(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.31;
  const torsoW = 0.48;
  const torsoH = 0.62;
  const torsoD = 0.34;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.92,
    legR: 0.082, legLen: 0.36, legX: 0.105, armR: 0.072, armLen: 0.31, shoeH: 0.11,
    colors: { top: c.primary, topAlt: c.dark, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.secondary, cuff: c.secondary },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'calm', size: 0.19, spread: 0.31, y: 0.0 });

  // 우아한 다크 퍼플 단발 헤어 + 옆머리
  rig.head.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.SphereGeometry(r * 1.07, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), rot: [-0.46, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.32, r * 1.15, r * 0.44, 2, 0.06), pos: [-r * 0.86, -r * 0.14, -r * 0.08], rot: [0, 0, 0.1] },
      { geo: new RoundedBoxGeometry(r * 0.32, r * 1.15, r * 0.44, 2, 0.06), pos: [r * 0.86, -r * 0.14, -r * 0.08], rot: [0, 0, -0.1] },
      { geo: new RoundedBoxGeometry(r * 1.55, r * 1.15, r * 0.38, 2, 0.08), pos: [0, -r * 0.24, -r * 0.68] },
    ]),
  );
  // 금색 5첨 왕관(1메쉬 병합) + 중앙 하늘색 보석
  const crownPieces: BakedPiece[] = [
    { geo: new THREE.TorusGeometry(r * 0.68, r * 0.075, 6, 20), pos: [0, r * 0.72, r * 0.08], rot: [Math.PI / 2 - 0.14, 0, 0] },
  ];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
    const big = i === 0;
    crownPieces.push({
      geo: new THREE.ConeGeometry(big ? r * 0.2 : r * 0.15, big ? r * 0.76 : r * 0.54, 6),
      pos: [Math.cos(a) * r * 0.68, r * 0.74 + (big ? r * 0.36 : r * 0.26), r * 0.08 + Math.sin(a) * r * 0.68],
      rot: [Math.sin(a) * 0.16 - 0.12, 0, -Math.cos(a) * 0.16],
    });
  }
  rig.head.add(bakeParts(g, toon(c.secondary), crownPieces));
  rig.head.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(r * 0.12, 0), pos: [0, r * 0.74, r * 0.78], scale: [0.8, 1.2, 0.5] },
    ], { outline: false }),
  );

  // 왕실 열린 망토 + 금색 테두리·하이칼라·견장·허리띠
  const capeH = 0.84;
  const capeR = 0.48;
  const capeColor = `#${new THREE.Color(c.primary).lerp(new THREE.Color(c.dark), 0.38).getHexString()}`;
  const capeMat = g.mat(new THREE.MeshToonMaterial({ color: capeColor, gradientMap: toon(c.dark).gradientMap, side: THREE.DoubleSide }));
  const cape = new THREE.Mesh(g.add(new THREE.ConeGeometry(capeR, capeH, 22, 1, true, Math.PI * 0.275, Math.PI * 1.45)), capeMat);
  cape.position.set(0, torsoTop - capeH / 2 + 0.02, -0.05);
  cape.rotation.x = 0.14;
  rig.body.add(cape);

  const beltY = torsoY - torsoH * 0.16;
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(torsoW * 0.92, 0.08, torsoD * 0.96, 2, 0.025), pos: [0, beltY, 0] },
      { geo: new THREE.TorusGeometry(capeR, 0.022, 6, 24, Math.PI * 1.45), pos: [0, torsoTop - capeH + 0.02, -0.16], rot: [Math.PI / 2 + 0.14, 0, Math.PI * 0.775] },
      // 왕실 하이칼라 + 금색 어깨 장갑
      { geo: new THREE.CylinderGeometry(r * 0.82, r * 0.62, 0.16, 10, 1, false, Math.PI * 0.2, Math.PI * 1.6), pos: [0, torsoTop + 0.05, -0.05] },
      { geo: new THREE.OctahedronGeometry(0.11, 0), pos: [-torsoW * 0.48, torsoTop + 0.01, 0], scale: [1.1, 0.75, 1.1] },
      { geo: new THREE.OctahedronGeometry(0.11, 0), pos: [torsoW * 0.48, torsoTop + 0.01, 0], scale: [1.1, 0.75, 1.1] },
      // 가슴 중앙 장식선
      { geo: new RoundedBoxGeometry(0.06, torsoH * 0.68, 0.03, 1, 0.01), pos: [0, torsoY + 0.02, torsoD * 0.42] },
    ]),
  );
  // 왕실 차크람(속이 빈 금색 고리 + 4방향 빛 보석)
  rig.armR.rotation.set(-0.24, 0, 0.18);
  rig.armL.rotation.set(-0.1, 0, -0.14);
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.TorusGeometry(0.27, 0.036, 8, 24), pos: [hp.x + 0.04, hp.y - 0.02, hp.z + 0.12], rot: [0.15, Math.PI / 2, 0.2] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.05, 0), pos: [hp.x + 0.04, hp.y + 0.25, hp.z + 0.12] },
      { geo: new THREE.OctahedronGeometry(0.05, 0), pos: [hp.x + 0.04, hp.y - 0.29, hp.z + 0.12] },
    ], { outline: false }),
  );
  return rig;
}

// ───────────────────────── TOTEM / ORBIT / ALEMBIC: 오리지널 도형 모델 ─────────────────────────
const mix = (a: string, b: string, k: number) => `#${new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString()}`;

/** 빛나는(조명 안 받는) 재질. 모델 전용이라 GeoBag이 정리한다 */
function glowMat(g: GeoBag, color: string, opacity = 1) {
  return g.mat(new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }));
}

/** 플라스크(둥근 병 + 목 + 마개). 액체는 안 받는 빛, 유리는 반투명. 원점이 병 몸통 중심, 위가 +y */
function makeFlask(g: GeoBag, size: number, liquid: string, cork: string): THREE.Group {
  const f = new THREE.Group();
  const glass = g.mat(new THREE.MeshToonMaterial({ color: '#dff6ff', transparent: true, opacity: 0.55, depthWrite: false }));
  f.add(
    bakeParts(g, glass, [
      { geo: new THREE.SphereGeometry(size, 14, 10) },
      { geo: new THREE.CylinderGeometry(size * 0.3, size * 0.34, size * 0.9, 10), pos: [0, size * 1.05, 0] },
    ], { outline: false }),
  );
  const fill = new THREE.Mesh(g.add(new THREE.SphereGeometry(size * 0.84, 14, 10, 0, Math.PI * 2, Math.PI * 0.32, Math.PI * 0.68)), glowMat(g, liquid));
  const plug = part(g.add(new THREE.CylinderGeometry(size * 0.28, size * 0.22, size * 0.32, 8)), toon(cork), { outline: false });
  plug.position.y = size * 1.62;
  f.add(fill, plug);
  return f;
}

/** TOTEM: 숲의 나무 토템 주술사(나무 기둥 몸통 + 조각 가면 머리 + 사슴뿔 나뭇가지 + 룬 지팡이) */
function buildTotem(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.38;
  const torsoW = 0.64;
  const torsoH = 0.62;
  const torsoD = 0.48;
  const wood = c.secondary;
  const barkDark = mix(wood, '#000000', 0.35);
  const mossDark = mix(c.primary, c.dark, 0.5);
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'barrel', headStyle: 'none',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.84,
    legR: 0.12, legLen: 0.18, legX: 0.16, armR: 0.1, armLen: 0.28, shoeH: 0.12,
    colors: { top: mix(wood, c.primary, 0.22), topAlt: barkDark, legs: mossDark, shoes: barkDark, skin: c.skin, hands: barkDark },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 조각된 나무 토템 기둥 머리(사람 구 대신 각진 나무 원통/블록 토템 헤드!)
  rig.head.add(
    bakeParts(g, toon(wood), [
      { geo: new RoundedBoxGeometry(r * 1.65, r * 1.9, r * 1.45, 2, r * 0.18), pos: [0, r * 0.02, 0] },
      { geo: new RoundedBoxGeometry(r * 1.76, r * 0.26, r * 0.28, 2, r * 0.06), pos: [0, r * 0.38, r * 0.72] },
    ]),
  );
  // 짙은 나무 조각(코 기둥 + 가지 뿔 2쌍 + 턱 조각)
  rig.head.add(
    bakeParts(g, toon(barkDark), [
      { geo: new RoundedBoxGeometry(r * 0.26, r * 0.66, r * 0.22, 1, 0.03), pos: [0, -r * 0.06, r * 0.78] },
      // 좌우 사슴뿔 나뭇가지
      { geo: new THREE.CylinderGeometry(r * 0.055, r * 0.095, r * 1.1, 6), pos: [-r * 0.74, r * 1.15, -r * 0.08], rot: [0, 0, 0.45] },
      { geo: new THREE.CylinderGeometry(r * 0.035, r * 0.055, r * 0.56, 6), pos: [-r * 1.02, r * 1.32, -r * 0.08], rot: [0, 0, 1.25] },
      { geo: new THREE.CylinderGeometry(r * 0.055, r * 0.095, r * 1.1, 6), pos: [r * 0.74, r * 1.15, -r * 0.08], rot: [0, 0, -0.45] },
      { geo: new THREE.CylinderGeometry(r * 0.035, r * 0.055, r * 0.56, 6), pos: [r * 1.02, r * 1.32, -r * 0.08], rot: [0, 0, -1.25] },
    ]),
  );
  // 파인 눈구멍·입 + 엄니 + 빛나는 이끼 눈빛
  rig.head.add(
    bakeParts(g, toon('#12150c'), [
      { geo: new RoundedBoxGeometry(r * 0.42, r * 0.3, r * 0.14, 1, 0.03), pos: [-r * 0.38, r * 0.1, r * 0.72] },
      { geo: new RoundedBoxGeometry(r * 0.42, r * 0.3, r * 0.14, 1, 0.03), pos: [r * 0.38, r * 0.1, r * 0.72] },
      { geo: new RoundedBoxGeometry(r * 0.88, r * 0.2, r * 0.14, 1, 0.03), pos: [0, -r * 0.48, r * 0.72] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new RoundedBoxGeometry(r * 0.26, r * 0.12, r * 0.08, 1, 0.02), pos: [-r * 0.38, r * 0.1, r * 0.8], rot: [0, 0, -0.2] },
      { geo: new RoundedBoxGeometry(r * 0.26, r * 0.12, r * 0.08, 1, 0.02), pos: [r * 0.38, r * 0.1, r * 0.8], rot: [0, 0, 0.2] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon('#f1e8c8'), [
      { geo: new THREE.ConeGeometry(r * 0.08, r * 0.24, 6), pos: [-r * 0.26, -r * 0.44, r * 0.78], rot: [Math.PI, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.08, r * 0.24, 6), pos: [r * 0.26, -r * 0.44, r * 0.78], rot: [Math.PI, 0, 0] },
    ], { outline: false }),
  );
  // 머리 위 풍성한 이끼 왕관 + 뿔 끝 잎사귀
  const mossHead: BakedPiece[] = [
    { geo: new THREE.SphereGeometry(r * 0.56, 12, 8), pos: [0, r * 1.0, 0], scale: [1.45, 0.55, 1.3] },
    { geo: new THREE.SphereGeometry(r * 0.34, 10, 8), pos: [-r * 0.54, r * 0.92, r * 0.1] },
    { geo: new THREE.SphereGeometry(r * 0.34, 10, 8), pos: [r * 0.54, r * 0.92, -r * 0.05] },
    { geo: new THREE.ConeGeometry(r * 0.14, r * 0.32, 5), pos: [-r * 1.0, r * 1.66, -r * 0.08], rot: [0, 0, 0.45] },
    { geo: new THREE.ConeGeometry(r * 0.14, r * 0.32, 5), pos: [r * 1.0, r * 1.66, -r * 0.08], rot: [0, 0, -0.45] },
  ];
  rig.head.add(bakeParts(g, toon(c.primary), mossHead));

  // 몸통: 이끼 어깨 뭉치 + 덩굴 띠 + 등 이끼 망토
  const capeMat = g.mat(new THREE.MeshToonMaterial({ color: mossDark, gradientMap: toon(c.dark).gradientMap, side: THREE.DoubleSide }));
  const cape = new THREE.Mesh(g.add(new THREE.ConeGeometry(0.52, 0.72, 18, 1, true, Math.PI * 0.28, Math.PI * 1.44)), capeMat);
  cape.position.set(0, torsoTop - 0.34, -0.06);
  cape.rotation.x = 0.12;
  rig.body.add(cape);
  rig.body.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(0.2, 10, 8), pos: [-torsoW * 0.52, torsoTop - 0.04, 0], scale: [1.0, 0.78, 1.0] },
      { geo: new THREE.SphereGeometry(0.2, 10, 8), pos: [torsoW * 0.52, torsoTop - 0.04, 0], scale: [1.0, 0.78, 1.0] },
      { geo: new THREE.TorusGeometry(torsoW * 0.48, 0.048, 6, 18), pos: [0, torsoY - torsoH * 0.3, 0], rot: [Math.PI / 2, 0, 0], scale: [1, torsoD / torsoW + 0.08, 1] },
    ]),
  );
  // 가슴 새겨진 발광 토템 룬 + 허리 부적
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.08, 0), pos: [0, torsoY + 0.06, torsoD * 0.54], scale: [0.85, 1.4, 0.4] },
      { geo: new RoundedBoxGeometry(0.18, 0.032, 0.03, 1, 0.01), pos: [0, torsoY - 0.1, torsoD * 0.53] },
    ], { outline: false }),
  );

  // 오른손 룬 나무 지팡이
  const hp = rig.handR.position;
  const staff = new THREE.Group();
  staff.position.copy(hp);
  staff.rotation.x = 0.55;
  staff.add(
    bakeParts(g, toon(barkDark), [
      { geo: new THREE.CylinderGeometry(0.038, 0.055, 1.54, 8), pos: [0, 0.38, 0] },
      { geo: new THREE.TorusGeometry(0.13, 0.036, 6, 14), pos: [0, 1.2, 0] },
    ]),
  );
  staff.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.085, 0), pos: [0, 1.2, 0] },
    ], { outline: false }),
  );
  rig.armR.add(staff);
  rig.armR.rotation.set(-0.55, 0, 0.1);
  rig.armL.rotation.set(-0.18, 0, -0.14);
  return rig;
}

/** ORBIT: 궤도 관측병(날렵한 우주비행 슈트 + 돔 바이저 헬멧 + 파라볼라 위성 배낭 + 어깨 로켓관) */
function buildOrbit(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.56;
  const torsoH = 0.54;
  const torsoD = 0.4;
  const suit = '#5c7f88';
  const suitDark = '#344450';
  const panel = c.secondary;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.105, legLen: 0.24, legX: 0.135, armR: 0.09, armLen: 0.27, shoeH: 0.13,
    colors: { top: suit, topAlt: suitDark, legs: suitDark, shoes: '#222834', skin: c.skin, hands: '#2a3442', cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.19, spread: 0.32, y: -0.05 });

  // 유선형 관측 헬멧 + 양쪽 이어유닛 + 고글 프레임
  rig.head.add(
    bakeParts(g, toon(panel), [
      { geo: new THREE.SphereGeometry(r * 1.1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), rot: [-0.14, 0, 0] },
      { geo: new THREE.CylinderGeometry(r * 0.28, r * 0.28, r * 0.16, 12), pos: [-r * 0.98, r * 0.04, 0], rot: [0, 0, Math.PI / 2] },
      { geo: new THREE.CylinderGeometry(r * 0.28, r * 0.28, r * 0.16, 12), pos: [r * 0.98, r * 0.04, 0], rot: [0, 0, Math.PI / 2] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon('#1f2733'), [
      { geo: new THREE.TorusGeometry(r * 0.25, r * 0.06, 6, 16), pos: [-r * 0.34, -r * 0.04, r * 0.96], rot: [0, -0.3, 0] },
      { geo: new THREE.TorusGeometry(r * 0.25, r * 0.06, 6, 16), pos: [r * 0.34, -r * 0.04, r * 0.96], rot: [0, 0.3, 0] },
      { geo: new THREE.CylinderGeometry(r * 0.045, r * 0.045, r * 0.3, 6), pos: [0, -r * 0.04, r * 1.0], rot: [0, 0, Math.PI / 2] },
      { geo: new THREE.CylinderGeometry(0.016, 0.016, r * 0.72, 6), pos: [-r * 1.04, r * 0.54, 0], rot: [0, 0, 0.12] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, '#7ff0e6', 0.48), [
      { geo: new THREE.CircleGeometry(r * 0.24, 14), pos: [-r * 0.34, -r * 0.04, r * 0.98], rot: [0, -0.3, 0] },
      { geo: new THREE.CircleGeometry(r * 0.24, 14), pos: [r * 0.34, -r * 0.04, r * 0.98], rot: [0, 0.3, 0] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.TorusGeometry(r * 0.92, r * 0.05, 6, 18, Math.PI), pos: [0, r * 0.32, r * 0.04], rot: [Math.PI / 2 - 0.18, 0, Math.PI / 2] },
      { geo: new THREE.SphereGeometry(r * 0.075, 8, 6), pos: [-r * 1.08, r * 0.92, 0] },
    ], { outline: false }),
  );

  // 우주 흉갑 패널 + 위성 통신 배낭 + 파라볼라 접시 + 긴 송신 안테나
  rig.body.add(
    bakeParts(g, toon(panel), [
      { geo: new RoundedBoxGeometry(0.42, 0.48, 0.2, 2, 0.045), pos: [0, torsoY + 0.02, -torsoD * 0.54 - 0.08] },
      { geo: new THREE.SphereGeometry(0.23, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.44), pos: [0, torsoY + 0.36, -torsoD * 0.54 - 0.18], rot: [Math.PI * 0.62, 0, 0] },
      { geo: new RoundedBoxGeometry(0.32, 0.18, 0.06, 2, 0.02), pos: [0, torsoY + 0.08, torsoD * 0.44] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon('#262d38'), [
      { geo: new RoundedBoxGeometry(torsoW * 0.88, 0.08, torsoD * 0.92, 2, 0.02), pos: [0, torsoY - torsoH * 0.34, 0] },
      { geo: new THREE.CylinderGeometry(0.018, 0.024, 0.9, 6), pos: [0.16, torsoTop + 0.38, -torsoD * 0.54 - 0.1], rot: [0, 0, -0.1] },
      { geo: new THREE.CylinderGeometry(0.012, 0.012, 0.18, 6), pos: [0, torsoY + 0.44, -torsoD * 0.54 - 0.1], rot: [Math.PI * 0.12, 0, 0] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.SphereGeometry(0.048, 8, 6), pos: [0.2, torsoTop + 0.84, -torsoD * 0.54 - 0.1] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, '#7ff0e6'), [
      { geo: new RoundedBoxGeometry(0.14, 0.05, 0.03, 1, 0.01), pos: [0, torsoY + 0.08, torsoD * 0.48] },
    ], { outline: false }),
  );

  // 오른쪽 어깨 대형 궤도 로켓 발사관
  const tube = new THREE.Group();
  tube.position.set(torsoW * 0.52 + 0.04, torsoTop + 0.17, -0.02);
  tube.rotation.set(0.05, 0.42, 0);
  tube.add(
    bakeParts(g, toon('#a9b3c0'), [
      { geo: new THREE.CylinderGeometry(0.105, 0.105, 0.9, 14), rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.TorusGeometry(0.11, 0.036, 6, 14), pos: [0, 0, 0.45] },
      { geo: new THREE.ConeGeometry(0.08, 0.24, 10), pos: [0, 0, 0.52], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  tube.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(0.108, 0.028, 6, 14), pos: [0, 0, -0.24] },
      { geo: new THREE.TorusGeometry(0.108, 0.028, 6, 14), pos: [0, 0, 0.14] },
    ], { outline: false }),
  );
  rig.body.add(tube);
  rig.armR.rotation.set(-1.12, 0, -0.1);
  rig.armL.rotation.set(-0.14, 0, -0.12);
  return rig;
}

/** ALEMBIC: 연금술사(코트+가죽 앞치마 + 헝클어진 머리·황동 고글 + 구리 증류 배낭 + 플라스크) */
function buildAlembic(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.37;
  const torsoW = 0.58;
  const torsoH = 0.54;
  const torsoD = 0.42;
  const leather = mix(c.primary, '#5a3417', 0.55);
  const brass = c.accent;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.105, legLen: 0.19, legX: 0.14, armR: 0.09, armLen: 0.26, shoeH: 0.12,
    colors: { top: c.secondary, topAlt: c.secondary, legs: mix(c.secondary, c.dark, 0.5), shoes: '#3a2414', skin: c.skin, hands: leather, cuff: brass },
  });
  const torsoY = rig.torso.position.y;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.2, spread: 0.32, y: -0.07 });

  // 헝클어진 보라 연구원 헤어
  const hairPieces: BakedPiece[] = [
    { geo: new THREE.SphereGeometry(r * 1.07, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), rot: [-0.34, 0, 0] },
  ];
  for (let i = 0; i < 5; i++) {
    const a = -0.85 + i * 0.42;
    hairPieces.push({
      geo: new THREE.ConeGeometry(r * 0.18, r * 0.52, 6),
      pos: [Math.sin(a) * r * 0.7, r * 0.86 + (i % 2) * r * 0.07, -r * 0.16 + Math.cos(a) * r * 0.08],
      rot: [-0.25, 0, -a * 0.75],
    });
  }
  rig.head.add(bakeParts(g, toon(c.dark), hairPieces));
  // 황동 고글 + 가죽 띠 + 빛나는 주황 렌즈
  rig.head.add(
    bakeParts(g, toon(leather), [
      { geo: new THREE.TorusGeometry(r * 1.02, r * 0.07, 6, 22), pos: [0, r * 0.42, -r * 0.04], rot: [Math.PI / 2 - 0.3, 0, 0] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(brass), [
      { geo: new THREE.TorusGeometry(r * 0.25, r * 0.07, 6, 16), pos: [-r * 0.34, r * 0.52, r * 0.86], rot: [-0.35, -0.25, 0] },
      { geo: new THREE.TorusGeometry(r * 0.25, r * 0.07, 6, 16), pos: [r * 0.34, r * 0.52, r * 0.86], rot: [-0.35, 0.25, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, '#ffb35a', 0.92), [
      { geo: new THREE.CircleGeometry(r * 0.23, 14), pos: [-r * 0.34, r * 0.52, r * 0.88], rot: [-0.35, -0.25, 0] },
      { geo: new THREE.CircleGeometry(r * 0.23, 14), pos: [r * 0.34, r * 0.52, r * 0.88], rot: [-0.35, 0.25, 0] },
    ], { outline: false }),
  );

  // 가죽 앞치마 + 허리 벨트 + 구리 증류기 배낭
  const beltY = torsoY - torsoH * 0.16;
  rig.body.add(
    bakeParts(g, toon(leather), [
      { geo: new RoundedBoxGeometry(torsoW * 0.64, torsoH * 0.82, 0.06, 2, 0.02), pos: [0, torsoY - 0.08, torsoD * 0.44] },
      { geo: new RoundedBoxGeometry(torsoW * 0.92, 0.08, torsoD * 0.94, 2, 0.025), pos: [0, beltY, 0] },
      { geo: new RoundedBoxGeometry(0.065, torsoH * 0.56, 0.05, 1, 0.015), pos: [-torsoW * 0.22, torsoY + 0.08, torsoD * 0.44], rot: [0, 0, -0.1] },
      { geo: new RoundedBoxGeometry(0.065, torsoH * 0.56, 0.05, 1, 0.015), pos: [torsoW * 0.22, torsoY + 0.08, torsoD * 0.44], rot: [0, 0, 0.1] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(mix(c.primary, '#b87333', 0.5)), [
      { geo: new THREE.CapsuleGeometry(0.155, 0.24, 6, 14), pos: [0, torsoY + 0.02, -torsoD * 0.56 - 0.1] },
      { geo: new THREE.TorusGeometry(0.16, 0.026, 6, 14, Math.PI * 1.15), pos: [0.14, torsoY + 0.12, -torsoD * 0.52], rot: [0, Math.PI / 2, 0.4] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(brass), [
      { geo: new RoundedBoxGeometry(0.11, 0.09, 0.04, 1, 0.01), pos: [0, beltY, torsoD * 0.49] },
      { geo: new THREE.TorusGeometry(0.158, 0.022, 6, 16), pos: [0, torsoY - 0.06, -torsoD * 0.56 - 0.1], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.SphereGeometry(0.065, 10, 8), pos: [0, torsoY + 0.31, -torsoD * 0.56 - 0.1] },
    ], { outline: false }),
  );
  // 허리 미니 플라스크 3개 + 오른손 대형 연금술 플라스크
  [c.primary, '#b46cff', c.accent].forEach((col, i) => {
    const f = makeFlask(g, 0.055, col, '#8a5a30');
    f.position.set(-0.2 + i * 0.1, beltY - 0.1 - (i === 1 ? 0.03 : 0), torsoD * 0.52 + 0.02);
    f.rotation.z = (i - 1) * 0.14;
    rig.body.add(f);
  });
  const flask = makeFlask(g, 0.15, c.primary, '#8a5a30');
  flask.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.04, 0.15));
  rig.armR.add(flask);
  rig.armR.rotation.set(-0.76, 0, 0.22);
  rig.armL.rotation.set(-0.22, 0, -0.14);
  return rig;
}

// ───────────────────────── TUNER / BASTION / SPARK ─────────────────────────

/** 소리굽쇠(U자 두 가닥 + 둥근 밑 + 손잡이). 원점이 U자 밑, 위가 +y. 끝에 빛나는 구슬 */
function makeTuningFork(g: GeoBag, size: number, metal: string, grip: string, glow: string): THREE.Group {
  const f = new THREE.Group();
  f.add(
    bakeParts(g, toon(metal), [
      { geo: new THREE.CapsuleGeometry(size * 0.085, size * 0.95, 4, 10), pos: [-size * 0.2, size * 0.62, 0] },
      { geo: new THREE.CapsuleGeometry(size * 0.085, size * 0.95, 4, 10), pos: [size * 0.2, size * 0.62, 0] },
      { geo: new THREE.TorusGeometry(size * 0.2, size * 0.085, 6, 12, Math.PI), rot: [0, 0, Math.PI] },
      { geo: new THREE.CylinderGeometry(size * 0.075, size * 0.09, size * 0.5, 8), pos: [0, -size * 0.42, 0] },
    ], { outline: size > 0.3 }),
  );
  f.add(
    bakeParts(g, toon(grip), [
      { geo: new THREE.CylinderGeometry(size * 0.11, size * 0.11, size * 0.34, 10), pos: [0, -size * 0.78, 0] },
    ], { outline: false }),
  );
  f.add(
    bakeParts(g, glowMat(g, glow), [
      { geo: new THREE.SphereGeometry(size * 0.09, 8, 6), pos: [-size * 0.2, size * 1.2, 0] },
      { geo: new THREE.SphereGeometry(size * 0.09, 8, 6), pos: [size * 0.2, size * 1.2, 0] },
    ], { outline: false }),
  );
  return f;
}

/** TUNER: 소리굽쇠를 든 거리의 악사(테일러드 청록 재킷 + 황금 스튜디오 헤드폰 + 대형 소리굽쇠 배낭) */
function buildTuner(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.35;
  const torsoW = 0.6;
  const torsoH = 0.58;
  const torsoD = 0.42;
  const teal = c.primary;
  const tealDark = mix(c.primary, c.dark, 0.55);
  const cream = c.secondary;
  const gold = c.accent;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.11, legLen: 0.23, legX: 0.145, armR: 0.092, armLen: 0.28, shoeH: 0.13,
    colors: { top: teal, topAlt: teal, legs: tealDark, shoes: '#262420', skin: c.skin, hands: cream, cuff: gold },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.2, spread: 0.32, y: 0.0 });

  // 스웨프트 청록 헤어
  rig.head.add(
    bakeParts(g, toon(tealDark), [
      { geo: new THREE.SphereGeometry(r * 1.07, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), pos: [0, r * 0.02, 0], rot: [-0.38, 0, 0] },
      { geo: new THREE.ConeGeometry(r * 0.2, r * 0.56, 6), pos: [r * 0.24, r * 0.62, r * 0.74], rot: [Math.PI * 0.62, 0, -0.5] },
      { geo: new THREE.ConeGeometry(r * 0.18, r * 0.48, 6), pos: [-r * 0.16, r * 0.66, r * 0.72], rot: [Math.PI * 0.58, 0, 0.3] },
    ]),
  );
  // 크림 헤드밴드 + 대형 황금 스튜디오 헤드폰 + 발광 청록 코어
  rig.head.add(
    bakeParts(g, toon(cream), [
      { geo: new THREE.TorusGeometry(r * 1.08, r * 0.075, 8, 22, Math.PI), pos: [0, r * 0.04, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(gold), [
      { geo: new THREE.CylinderGeometry(r * 0.36, r * 0.36, r * 0.22, 16), pos: [-r * 1.08, r * 0.04, 0], rot: [0, 0, Math.PI / 2] },
      { geo: new THREE.CylinderGeometry(r * 0.36, r * 0.36, r * 0.22, 16), pos: [r * 1.08, r * 0.04, 0], rot: [0, 0, Math.PI / 2] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, teal), [
      { geo: new THREE.CircleGeometry(r * 0.21, 14), pos: [-r * 1.2, r * 0.04, 0], rot: [0, -Math.PI / 2, 0] },
      { geo: new THREE.CircleGeometry(r * 0.21, 14), pos: [r * 1.2, r * 0.04, 0], rot: [0, Math.PI / 2, 0] },
    ], { outline: false }),
  );

  // 크림 머플러 + 재킷 라펠·밑단 + 등 받침판 + 황금 음파 엠블럼
  rig.body.add(
    bakeParts(g, toon(cream), [
      { geo: new THREE.TorusGeometry(torsoW * 0.36, 0.075, 8, 18), pos: [0, torsoTop - 0.01, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new RoundedBoxGeometry(0.12, 0.36, 0.05, 2, 0.02), pos: [0.16, torsoTop - 0.2, torsoD * 0.48], rot: [0, 0, 0.14] },
      { geo: new RoundedBoxGeometry(torsoW * 0.84, 0.08, torsoD * 0.88, 2, 0.025), pos: [0, torsoY - torsoH * 0.38, 0] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(tealDark), [
      { geo: new RoundedBoxGeometry(0.36, 0.42, 0.08, 2, 0.03), pos: [0, torsoY, -torsoD * 0.54] },
    ]),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, gold), [
      { geo: new THREE.TorusGeometry(0.06, 0.014, 6, 12, Math.PI * 0.75), pos: [-0.08, torsoY, torsoD * 0.46], rot: [0, 0, -Math.PI * 0.38] },
      { geo: new THREE.TorusGeometry(0.11, 0.014, 6, 12, Math.PI * 0.75), pos: [-0.08, torsoY, torsoD * 0.46], rot: [0, 0, -Math.PI * 0.38] },
      { geo: new THREE.TorusGeometry(0.16, 0.014, 6, 12, Math.PI * 0.75), pos: [-0.08, torsoY, torsoD * 0.46], rot: [0, 0, -Math.PI * 0.38] },
    ], { outline: false }),
  );
  const big = makeTuningFork(g, 0.64, cream, gold, gold);
  big.position.set(0, torsoY - 0.08, -torsoD * 0.54 - 0.1);
  big.rotation.x = -0.12;
  rig.body.add(big);

  // 오른손 소리굽쇠 지휘봉
  const small = makeTuningFork(g, 0.28, gold, '#7a5a2a', teal);
  small.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.1, 0.11));
  small.rotation.x = 0.32;
  rig.armR.add(small);
  rig.armR.rotation.set(-0.72, 0, 0.2);
  rig.armL.rotation.set(-0.18, 0, -0.14);
  return rig;
}

/** BASTION: 성채 방패 기사(각진 강철 투구 + 성벽 흉갑·견갑 + 대형 성문 방패) */
function buildBastion(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.31;
  const torsoW = 1.04;
  const torsoH = 0.76;
  const torsoD = 0.68;
  const steel = mix(c.primary, '#aab2c0', 0.35);
  const steelDark = mix(c.primary, c.dark, 0.5);
  const orange = '#f08a2e';
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'helm',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.66,
    legR: 0.17, legLen: 0.1, legX: 0.255, armR: 0.145, armLen: 0.3, shoeH: 0.16,
    colors: { top: steel, topAlt: steelDark, legs: steelDark, shoes: '#222736', skin: c.skin, hands: steelDark, cuff: orange, neck: steelDark },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 성채 기사 풀헬름(T자 바이저 슬릿 + 빛나는 눈빛 + 볼갑 + 주황 볏)
  rig.head.add(
    bakeParts(g, toon('#101422'), [
      { geo: new RoundedBoxGeometry(r * 1.18, r * 0.22, r * 0.16, 1, 0.02), pos: [0, r * 0.04, r * 0.82] },
      { geo: new RoundedBoxGeometry(r * 0.22, r * 0.78, r * 0.16, 1, 0.02), pos: [0, -r * 0.26, r * 0.82] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, '#ffca78'), [
      { geo: new RoundedBoxGeometry(r * 0.24, r * 0.1, r * 0.05, 1, 0.01), pos: [-r * 0.28, r * 0.04, r * 0.9] },
      { geo: new RoundedBoxGeometry(r * 0.24, r * 0.1, r * 0.05, 1, 0.01), pos: [r * 0.28, r * 0.04, r * 0.9] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(orange), [
      { geo: new THREE.TorusGeometry(r * 0.96, r * 0.11, 8, 18, Math.PI), pos: [0, r * 0.56, 0], rot: [0, Math.PI / 2, 0] },
    ]),
  );

  // 성벽형 대형 어깨 갑주(양쪽) + 가슴 장갑판 + 흉갑 주황 십자 문장
  const beltY = torsoY - torsoH * 0.34;
  rig.body.add(
    bakeParts(g, toon(steel), [
      { geo: new RoundedBoxGeometry(0.34, 0.26, 0.44, 2, 0.06), pos: [-torsoW * 0.54, torsoTop + 0.02, 0], rot: [0, 0, 0.35] },
      { geo: new RoundedBoxGeometry(0.34, 0.26, 0.44, 2, 0.06), pos: [torsoW * 0.54, torsoTop + 0.02, 0], rot: [0, 0, -0.35] },
      { geo: new RoundedBoxGeometry(torsoW * 0.74, torsoH * 0.52, 0.12, 2, 0.04), pos: [0, torsoY + 0.1, torsoD * 0.44] },
      { geo: new RoundedBoxGeometry(0.38, 0.28, 0.12, 2, 0.03), pos: [0, beltY - 0.12, torsoD * 0.44] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(orange), [
      { geo: new RoundedBoxGeometry(0.15, torsoH * 0.84, 0.06, 1, 0.015), pos: [0, torsoY + 0.04, torsoD * 0.49] },
      { geo: new RoundedBoxGeometry(0.46, 0.12, 0.06, 1, 0.015), pos: [0, torsoY + 0.16, torsoD * 0.49] },
      { geo: new RoundedBoxGeometry(0.38, 0.07, 0.46, 1, 0.02), pos: [-torsoW * 0.54, torsoTop + 0.14, 0], rot: [0, 0, 0.35] },
      { geo: new RoundedBoxGeometry(0.38, 0.07, 0.46, 1, 0.02), pos: [torsoW * 0.54, torsoTop + 0.14, 0], rot: [0, 0, -0.35] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon('#3a2a1c'), [
      { geo: new RoundedBoxGeometry(torsoW * 0.88, 0.12, torsoD * 0.92, 2, 0.03), pos: [0, beltY, 0] },
    ], { outline: false }),
  );

  // 왼팔 대형 육각 성문 방패(강철 본체 + 주황 테두리·보스 + 황동 못 1메쉬씩)
  const shield = new THREE.Group();
  const R = 0.54;
  shield.position.copy(rig.handL.position).add(new THREE.Vector3(-0.04, 0.12, 0.3));
  shield.add(
    bakeParts(g, toon(steel), [
      { geo: new THREE.CylinderGeometry(R, R, 0.09, 8), rot: [Math.PI / 2, Math.PI / 8, 0] },
    ]),
  );
  shield.add(
    bakeParts(g, toon(orange), [
      { geo: new THREE.TorusGeometry(R * 0.96, 0.052, 6, 8), pos: [0, 0, 0.01], rot: [0, 0, Math.PI / 8] },
      { geo: new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), pos: [0, 0, 0.04], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  const studPieces: BakedPiece[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    studPieces.push({ geo: new THREE.SphereGeometry(0.032, 6, 6), pos: [Math.cos(a) * R * 0.78, Math.sin(a) * R * 0.78, 0.055] });
  }
  shield.add(bakeParts(g, toon('#ffe6a0'), studPieces, { outline: false }));
  rig.armL.add(shield);
  rig.armL.rotation.set(-0.56, 0, -0.14);
  rig.armR.rotation.set(-0.32, 0, 0.28);
  return rig;
}

/** SPARK: 전기 기술자(절연 슈트 + 스파이크 헤어·고글 + 트윈 테슬라 코일 배낭 + 전극봉) */
function buildSpark(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.35;
  const torsoW = 0.58;
  const torsoH = 0.56;
  const torsoD = 0.42;
  const yellow = c.primary;
  const black = '#1d2030';
  const purple = '#7b4bd8';
  const cyan = c.accent;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'box', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.115, legLen: 0.22, legX: 0.145, armR: 0.095, armLen: 0.28, shoeH: 0.13,
    colors: { top: black, topAlt: black, legs: mix(black, purple, 0.22), shoes: '#12141f', skin: c.skin, hands: yellow, cuff: yellow },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.2, spread: 0.32, y: -0.09 });

  // 번개처럼 솟은 노랑/보라 스파이크 헤어 + 고글
  const hairY: BakedPiece[] = [
    { geo: new THREE.SphereGeometry(r * 1.06, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), rot: [-0.28, 0, 0] },
    { geo: new THREE.ConeGeometry(r * 0.22, r * 0.82, 5), pos: [-r * 0.44, r * 0.9, -r * 0.08], rot: [-0.15, 0, 0.52] },
    { geo: new THREE.ConeGeometry(r * 0.24, r * 0.92, 5), pos: [0, r * 0.98, -r * 0.06], rot: [-0.1, 0, 0] },
    { geo: new THREE.ConeGeometry(r * 0.22, r * 0.82, 5), pos: [r * 0.44, r * 0.9, -r * 0.08], rot: [-0.15, 0, -0.52] },
  ];
  rig.head.add(bakeParts(g, toon(yellow), hairY));
  rig.head.add(
    bakeParts(g, toon(purple), [
      { geo: new THREE.ConeGeometry(r * 0.2, r * 0.72, 5), pos: [-r * 0.68, r * 0.72, -r * 0.14], rot: [-0.2, 0, 0.85] },
      { geo: new THREE.ConeGeometry(r * 0.2, r * 0.72, 5), pos: [r * 0.68, r * 0.72, -r * 0.14], rot: [-0.2, 0, -0.85] },
      { geo: new THREE.TorusGeometry(r * 0.26, r * 0.075, 6, 16), pos: [-r * 0.36, r * 0.5, r * 0.88], rot: [-0.3, -0.25, 0] },
      { geo: new THREE.TorusGeometry(r * 0.26, r * 0.075, 6, 16), pos: [r * 0.36, r * 0.5, r * 0.88], rot: [-0.3, 0.25, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, cyan, 0.92), [
      { geo: new THREE.CircleGeometry(r * 0.24, 14), pos: [-r * 0.36, r * 0.5, r * 0.9], rot: [-0.3, -0.25, 0] },
      { geo: new THREE.CircleGeometry(r * 0.24, 14), pos: [r * 0.36, r * 0.5, r * 0.9], rot: [-0.3, 0.25, 0] },
    ], { outline: false }),
  );

  // 절연 작업복 띠 + 보라 공구 벨트 + 트윈 테슬라 코일 배낭
  const beltY = torsoY - torsoH * 0.35;
  rig.body.add(
    bakeParts(g, toon(yellow), [
      { geo: new RoundedBoxGeometry(0.08, torsoH * 0.92, torsoD * 1.04, 1, 0.02), pos: [-torsoW * 0.34, torsoY, 0] },
      { geo: new RoundedBoxGeometry(0.08, torsoH * 0.92, torsoD * 1.04, 1, 0.02), pos: [torsoW * 0.34, torsoY, 0] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, toon(purple), [
      { geo: new RoundedBoxGeometry(torsoW * 1.06, 0.095, torsoD * 1.08, 2, 0.03), pos: [0, beltY, 0] },
    ]),
  );
  // 가슴 번개 마크
  const boltShape = new THREE.Shape();
  boltShape.moveTo(0.055, 0.17);
  boltShape.lineTo(-0.075, -0.01);
  boltShape.lineTo(0.0, -0.01);
  boltShape.lineTo(-0.055, -0.17);
  boltShape.lineTo(0.085, 0.02);
  boltShape.lineTo(0.01, 0.02);
  boltShape.closePath();
  const bolt = new THREE.Mesh(g.add(new THREE.ShapeGeometry(boltShape)), glowMat(g, yellow));
  bolt.position.set(0, torsoY + 0.04, torsoD / 2 + 0.015);
  rig.body.add(bolt);

  // 등 테슬라 코일 팩(구리 코일 3겹 + 트윈 전극 안테나)
  rig.body.add(
    bakeParts(g, toon('#2a2e44'), [
      { geo: new RoundedBoxGeometry(0.4, 0.46, 0.22, 2, 0.05), pos: [0, torsoY + 0.02, -torsoD / 2 - 0.11] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon('#df9e4c'), [
      { geo: new THREE.TorusGeometry(0.14, 0.034, 6, 16), pos: [0, torsoY - 0.08, -torsoD / 2 - 0.24] },
      { geo: new THREE.TorusGeometry(0.14, 0.034, 6, 16), pos: [0, torsoY + 0.02, -torsoD / 2 - 0.24] },
      { geo: new THREE.TorusGeometry(0.14, 0.034, 6, 16), pos: [0, torsoY + 0.12, -torsoD / 2 - 0.24] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, toon(METAL), [
      { geo: new THREE.CylinderGeometry(0.016, 0.016, 0.56, 6), pos: [-0.12, torsoTop + 0.22, -torsoD / 2 - 0.12], rot: [0, 0, 0.14] },
      { geo: new THREE.CylinderGeometry(0.016, 0.016, 0.56, 6), pos: [0.12, torsoTop + 0.22, -torsoD / 2 - 0.12], rot: [0, 0, -0.14] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, cyan), [
      { geo: new THREE.SphereGeometry(0.055, 8, 6), pos: [-0.16, torsoTop + 0.51, -torsoD / 2 - 0.12] },
      { geo: new THREE.SphereGeometry(0.055, 8, 6), pos: [0.16, torsoTop + 0.51, -torsoD / 2 - 0.12] },
    ], { outline: false }),
  );

  // 오른손 전극봉
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(black), [
      { geo: new THREE.CylinderGeometry(0.044, 0.044, 0.24, 8), pos: [hp.x, hp.y + 0.04, hp.z + 0.08], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, toon('#b8bfd0'), [
      { geo: new THREE.CylinderGeometry(0.024, 0.024, 0.34, 8), pos: [hp.x, hp.y + 0.04, hp.z + 0.34], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.016, 0.016, 0.18, 6), pos: [hp.x - 0.05, hp.y + 0.04, hp.z + 0.56], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.016, 0.016, 0.18, 6), pos: [hp.x + 0.05, hp.y + 0.04, hp.z + 0.56], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, cyan), [
      { geo: new THREE.OctahedronGeometry(0.068, 0), pos: [hp.x, hp.y + 0.04, hp.z + 0.6] },
    ], { outline: false }),
  );
  rig.armR.rotation.set(-0.76, 0, 0.18);
  rig.armL.rotation.set(-0.18, 0, -0.14);
  return rig;
}

/** 활 하나(원점 = 손잡이, 배(볼록한 쪽)가 +x, 끝이 ±y). 시위는 setPull(d)로 뒤(-x)로 당긴다. 걸린 화살은 pull>0일 때만 보인다 */
function makeBow(g: GeoBag, R: number, wood: string, wrap: string, withArrow: boolean) {
  const grp = new THREE.Group();
  const arc = Math.PI * 0.78;
  const limbGeo = g.add(new THREE.TorusGeometry(R, 0.028, 6, 26, arc));
  limbGeo.rotateZ(-arc / 2);
  limbGeo.translate(-R, 0, 0);
  const limb = part(limbGeo, toon(wood));
  grp.add(limb);
  const tipX = R * Math.cos(arc / 2) - R;
  const tipY = R * Math.sin(arc / 2);
  for (const sy of [-1, 1]) {
    const cap = part(g.add(new THREE.SphereGeometry(0.04, 8, 6)), toon(wrap), { outline: false });
    cap.position.set(tipX, sy * tipY, 0);
    grp.add(cap);
  }
  const grip = part(g.add(new THREE.CylinderGeometry(0.045, 0.045, 0.2, 8)), toon(wrap), { outline: false });
  grp.add(grip);
  const stringMat = glowMat(g, '#f3ead2');
  const segGeo = g.add(new THREE.BoxGeometry(1, 0.014, 0.014));
  const segs = [new THREE.Mesh(segGeo, stringMat), new THREE.Mesh(segGeo, stringMat)];
  grp.add(...segs);
  let arrow: THREE.Group | null = null;
  if (withArrow) {
    arrow = new THREE.Group();
    const shaft = part(g.add(new THREE.CylinderGeometry(0.016, 0.016, 0.62, 6)), toon('#e9d9b0'), { outline: false });
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.31;
    const head = part(g.add(new THREE.ConeGeometry(0.04, 0.12, 6)), toon('#cfd6e2'), { outline: false });
    head.rotation.z = -Math.PI / 2;
    head.position.x = 0.66;
    arrow.add(shaft, head);
    for (const sy of [-1, 1]) {
      const fl = part(g.add(new THREE.BoxGeometry(0.1, 0.05, 0.008)), toon(sy < 0 ? '#ff7a3c' : '#3f7d3a'), { outline: false });
      fl.position.set(0.04, sy * 0.025, 0);
      arrow.add(fl);
    }
    grp.add(arrow);
  }
  const setPull = (d: number) => {
    const nx = tipX - d;
    for (let i = 0; i < 2; i++) {
      const sy = i === 0 ? 1 : -1;
      const dx = nx - tipX;
      const dy = -sy * tipY;
      segs[i]!.scale.x = Math.hypot(dx, dy);
      segs[i]!.position.set(tipX + dx / 2, sy * tipY + dy / 2, 0);
      segs[i]!.rotation.z = Math.atan2(dy, dx);
    }
    if (arrow) {
      arrow.visible = d > 0.01;
      arrow.position.x = nx;
    }
  };
  setPull(0);
  return { grp, setPull };
}

/** SNARE: 정글 사냥꾼(날렵한 사냥꾼 V튜닉 + 깃털 머리장식·얼굴 페인트 + 잎사귀 어깨망토 + 화살통·활) */
function buildSnare(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.34;
  const torsoW = 0.56;
  const torsoH = 0.54;
  const torsoD = 0.38;
  const green = c.primary;
  const bark = c.secondary;
  const orange = c.accent;
  const leafLight = mix(green, '#c8f08a', 0.45);
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.105, legLen: 0.25, legX: 0.14, armR: 0.09, armLen: 0.3, shoeH: 0.12,
    colors: { top: green, topAlt: c.skin, legs: bark, shoes: mix(bark, '#000000', 0.4), skin: c.skin, hands: c.skin, cuff: orange },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'fierce', size: 0.19, spread: 0.32, y: 0.0 });

  // 어두운 사냥꾼 헤어 + 가죽 이마띠
  rig.head.add(
    bakeParts(g, toon('#201916'), [
      { geo: new THREE.SphereGeometry(r * 1.05, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), rot: [-0.22, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(bark), [
      { geo: new THREE.TorusGeometry(r * 1.01, r * 0.072, 6, 22), pos: [0, r * 0.42, 0], rot: [Math.PI / 2 - 0.12, 0, 0] },
    ], { outline: false }),
  );
  // 주황 얼굴 문양 + 주황 깃털(병합)
  const orangeHead: BakedPiece[] = [
    { geo: new THREE.TorusGeometry(r * 1.02, r * 0.03, 6, 20), pos: [0, r * 0.36, 0], rot: [Math.PI / 2 - 0.12, 0, 0] },
    { geo: new RoundedBoxGeometry(r * 0.26, r * 0.06, r * 0.06, 1, 0.01), pos: [-r * 0.46, -r * 0.22, r * 0.86], rot: [0, -0.45, -0.2] },
    { geo: new RoundedBoxGeometry(r * 0.26, r * 0.06, r * 0.06, 1, 0.01), pos: [r * 0.46, -r * 0.22, r * 0.86], rot: [0, 0.45, 0.2] },
    { geo: new RoundedBoxGeometry(r * 0.06, r * 0.24, r * 0.06, 1, 0.01), pos: [0, r * 0.5, r * 0.86] },
  ];
  const greenFeathers: BakedPiece[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * 0.42;
    const mid = 2 - Math.abs(i - 2);
    const piece: BakedPiece = {
      geo: new THREE.ConeGeometry(r * 0.16, r * 1.15, 5),
      pos: [Math.sin(a) * r * 0.85, r * 0.92 + mid * r * 0.08, -r * 0.62],
      rot: [-0.55 - mid * 0.1, 0, -a * 0.85],
      scale: [1, 1, 0.35],
    };
    if (i === 0 || i === 4) orangeHead.push(piece);
    else greenFeathers.push(piece);
  }
  rig.head.add(bakeParts(g, toon(orange), orangeHead));
  rig.head.add(bakeParts(g, toon(leafLight), greenFeathers));

  // 잎사귀 어깨 망토 + 가죽 대각선 끈·허리띠 + 화살통
  const leafPieces: BakedPiece[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    leafPieces.push({
      geo: new THREE.ConeGeometry(0.085, 0.24, 5),
      pos: [Math.sin(a) * torsoW * 0.44, torsoTop - 0.03, Math.cos(a) * torsoD * 0.45],
      rot: [Math.cos(a) * 1.15, 0, -Math.sin(a) * 1.15],
      scale: [1, 1, 0.45],
    });
  }
  rig.body.add(bakeParts(g, toon(leafLight), leafPieces));
  rig.body.add(
    bakeParts(g, toon(bark), [
      { geo: new RoundedBoxGeometry(torsoW * 0.86, 0.085, torsoD * 0.9, 2, 0.025), pos: [0, torsoY - torsoH * 0.34, 0] },
      { geo: new RoundedBoxGeometry(0.08, torsoH * 1.18, torsoD * 0.96, 1, 0.02), pos: [0, torsoY, 0], rot: [0, 0, 0.6] },
      { geo: new THREE.CylinderGeometry(0.08, 0.068, 0.48, 10), pos: [0.18, torsoY + 0.02, -torsoD * 0.56], rot: [0, 0, -0.38] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(orange), [
      { geo: new THREE.ConeGeometry(0.04, 0.12, 5), pos: [0.27, torsoY + 0.34, -torsoD * 0.56], rot: [0, 0, -0.38] },
      { geo: new THREE.ConeGeometry(0.04, 0.12, 5), pos: [0.32, torsoY + 0.31, -torsoD * 0.54], rot: [0, 0, -0.38] },
      { geo: new THREE.SphereGeometry(0.055, 8, 6), pos: [0.1, torsoY - torsoH * 0.34, torsoD * 0.48] },
    ], { outline: false }),
  );

  // 등에 멘 큰 활 + 공격 시 손에 드는 활(SNARE_DRAW 호환 필수)
  const wood = mix(bark, '#d9a05a', 0.35);
  const back = makeBow(g, 0.58, wood, orange, false);
  back.grp.position.set(-0.04, torsoY + 0.02, -torsoD * 0.56);
  back.grp.rotation.set(0, 0, 0.55);
  rig.body.add(back.grp);
  const held = makeBow(g, 0.5, wood, orange, true);
  held.grp.visible = false;
  rig.body.add(held.grp);
  rig.bow = { back: back.grp, held: held.grp, setPull: held.setPull };

  rig.armR.rotation.set(-0.14, 0, 0.12);
  rig.armL.rotation.set(-0.12, 0, -0.12);
  return rig;
}

/** VELIKA: 인공 암살 병기(여성형). 회색 장갑 + 하늘색 발광선(눈·관절·허리), 양팔 아래로 뻗은 기계식 블레이드 */
function buildVelika(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p = {
    torsoW: 0.46, torsoH: 0.5, torsoD: 0.32, headR: 0.3, headLift: 0.8,
    legR: 0.1, legLen: 0.3, legX: 0.13, armR: 0.075, armLen: 0.32, shoeH: 0.12,
  };
  const steel = c.primary;
  const dark = c.secondary;
  const glow = c.accent;
  // 원래 VELIKA 기본 골격 그대로 복원
  const legH = p.legLen + p.legR * 2;
  const hipY = p.shoeH * 0.6 + legH - p.legR;
  const legs: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * p.legX, hipY, 0);
    const shoe = part(g.add(new RoundedBoxGeometry(p.legR * 2.1, p.shoeH, p.legR * 2.8, 3, p.shoeH * 0.45)), toon(mix(dark, '#000000', 0.35)));
    shoe.position.set(0, p.shoeH / 2 - hipY, p.legR * 0.35);
    hip.add(shoe);
    const leg = part(g.add(new THREE.CapsuleGeometry(p.legR, p.legLen, 6, 14)), toon(dark));
    leg.position.set(0, p.shoeH * 0.6 + legH / 2 - hipY, 0);
    hip.add(leg);
    root.add(hip);
    legs.push(hip);
  }
  const body = new THREE.Group();
  root.add(body);
  const torso = part(
    g.add(new RoundedBoxGeometry(p.torsoW, p.torsoH, p.torsoD, 4, Math.min(p.torsoW, p.torsoD) * 0.32)),
    toon(steel),
  );
  torso.position.y = hipY + p.torsoH / 2 - 0.04;
  body.add(torso);
  const torsoY = torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  const head = new THREE.Group();
  head.position.y = torsoTop + p.headR * p.headLift;
  body.add(head);
  head.add(part(g.add(new THREE.SphereGeometry(p.headR, 32, 24)), toon(c.skin)));
  const makeArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * (p.torsoW / 2 + p.armR * 0.75), torsoTop - p.armR * 1.5, 0);
    const arm = part(g.add(new THREE.CapsuleGeometry(p.armR, p.armLen, 6, 12)), toon(steel));
    arm.position.y = -(p.armLen / 2 + p.armR * 0.4);
    pivot.add(arm);
    const hand = part(g.add(new THREE.SphereGeometry(p.armR * 1.3, 16, 12)), toon(dark));
    hand.position.y = -(p.armLen + p.armR * 1.1);
    pivot.add(hand);
    body.add(pivot);
    return { pivot, hand };
  };
  const l = makeArm(-1);
  const rArm = makeArm(1);
  const rig: Rig = { legs, body, torso, head, armL: l.pivot, armR: rArm.pivot, handL: l.hand, handR: rArm.hand, bodyBaseY: 0 };

  const r = p.headR;
  // 눈: 하늘색으로 빛나는 가는 가로 눈(흰자·눈동자 없음)
  for (const sx of [-1, 1]) {
    const x = sx * 0.34 * r;
    const y = 0.04 * r;
    const eye = new THREE.Mesh(g.add(new THREE.SphereGeometry(r * 0.2, 12, 8)), glowMat(g, glow));
    eye.scale.set(1.0, 0.38, 0.4);
    eye.position.set(x, y, onSphere(r * 0.95, x, y));
    eye.lookAt(x * 3, y * 3, onSphere(r * 0.95, x, y) * 3);
    rig.head.add(eye);
  }
  // 머리: 회색 투구 캡(윗부분) + 뒤로 뻗은 두 가닥 센서 안테나 + 이마 하늘색 선
  const cap = part(g.add(new THREE.SphereGeometry(r * 1.06, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.46)), toon(dark));
  cap.position.y = r * 0.04;
  rig.head.add(cap);
  const brow = part(g.add(new THREE.TorusGeometry(r * 1.02, r * 0.03, 6, 28)), glowMat(g, glow), { outline: false });
  brow.rotation.x = Math.PI / 2 - 0.2;
  brow.position.y = r * 0.38;
  rig.head.add(brow);
  for (const sx of [-1, 1]) {
    const ant = part(g.add(new THREE.CapsuleGeometry(r * 0.05, r * 1.1, 4, 8)), toon(steel), { outline: false });
    ant.position.set(sx * r * 0.62, r * 0.35, -r * 0.7);
    ant.rotation.set(-1.15, 0, sx * -0.35);
    rig.head.add(ant);
    const tip = new THREE.Mesh(g.add(new THREE.SphereGeometry(r * 0.07, 8, 6)), glowMat(g, glow));
    tip.position.set(sx * r * 0.85, r * 0.0, -r * 1.3);
    rig.head.add(tip);
  }
  // 가슴: 하늘색 코어 + 갈빗대 선, 허리 발광 띠, 어깨 장갑
  const core = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.06, 12, 8)), glowMat(g, glow));
  core.scale.z = 0.45;
  core.position.set(0, torsoY + 0.07, p.torsoD / 2 + 0.005);
  rig.body.add(core);
  for (const dy of [-0.06, -0.12]) {
    const rib = new THREE.Mesh(g.add(new THREE.BoxGeometry(p.torsoW * 0.78, 0.012, 0.01)), glowMat(g, glow, 0.9));
    rib.position.set(0, torsoY + dy, p.torsoD / 2 + 0.004);
    rig.body.add(rib);
  }
  const waist = new THREE.Mesh(g.add(new THREE.TorusGeometry(p.torsoW * 0.5, 0.018, 6, 24)), glowMat(g, glow));
  waist.rotation.x = Math.PI / 2;
  waist.scale.set(1, p.torsoD / p.torsoW + 0.1, 1);
  waist.position.y = torsoY - p.torsoH * 0.38;
  rig.body.add(waist);
  const skirt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.12, 0.1, p.torsoD * 1.25, 2, 0.04)), toon(dark), { outline: false });
  skirt.position.y = torsoY - p.torsoH * 0.5;
  rig.body.add(skirt);
  for (const sx of [-1, 1]) {
    const pad = part(g.add(new THREE.SphereGeometry(0.1, 12, 8)), toon(steel));
    pad.scale.set(1.0, 0.7, 1.0);
    pad.position.set(sx * (p.torsoW / 2 + 0.05), torsoTop - 0.03, 0);
    rig.body.add(pad);
  }
  // 등: 작은 추진 날개 2장(뒤로 비스듬히)
  for (const sx of [-1, 1]) {
    const fin = part(g.add(new THREE.BoxGeometry(0.05, 0.3, 0.12)), toon(dark));
    fin.position.set(sx * 0.14, torsoY + 0.02, -p.torsoD / 2 - 0.08);
    fin.rotation.set(0.4, 0, sx * -0.35);
    rig.body.add(fin);
  }
  // 양팔 기계식 블레이드: 팔뚝에서 손 너머로 뻗은 얇은 칼날 + 하늘색 날 선, 팔목 발광 고리, 팔꿈치 관절
  const bladeGeo = g.add(new THREE.BoxGeometry(0.035, 0.5, 0.11));
  const edgeGeo = g.add(new THREE.BoxGeometry(0.012, 0.46, 0.012));
  const tipGeo = g.add(new THREE.ConeGeometry(0.055, 0.14, 4));
  for (const arm of [rig.armL, rig.armR]) {
    const sx = arm === rig.armL ? -1 : 1;
    const blade = part(bladeGeo, toon('#c8d0da'));
    blade.position.set(sx * 0.03, -(p.armLen + 0.34), 0.03);
    arm.add(blade);
    const tip = part(tipGeo, toon('#c8d0da'), { outline: false });
    tip.rotation.x = Math.PI;
    tip.scale.set(0.5, 1, 1.0);
    tip.position.set(sx * 0.03, -(p.armLen + 0.34 + 0.32), 0.03);
    arm.add(tip);
    const edge = new THREE.Mesh(edgeGeo, glowMat(g, glow));
    edge.position.set(sx * 0.03 + sx * 0.02, -(p.armLen + 0.34), 0.09);
    arm.add(edge);
    const wrist = new THREE.Mesh(g.add(new THREE.TorusGeometry(p.armR * 1.2, p.armR * 0.28, 6, 14)), glowMat(g, glow));
    wrist.rotation.x = Math.PI / 2;
    wrist.position.set(0, -(p.armLen + p.armR * 0.2), 0);
    arm.add(wrist);
    const elbow = new THREE.Mesh(g.add(new THREE.SphereGeometry(p.armR * 0.7, 8, 6)), glowMat(g, glow));
    elbow.position.set(0, -p.armLen * 0.45, 0);
    arm.add(elbow);
  }
  // 발끝 칼날: 신발 앞으로 뻗은 얇은 날 + 하늘색 날 선(W 쓸어내림·발차기에 쓴다)
  for (const leg of rig.legs) {
    const shoe = leg.children[0] as THREE.Object3D;
    const fb = part(g.add(new THREE.BoxGeometry(0.035, 0.05, 0.4)), toon('#c8d0da'));
    fb.position.set(0, shoe.position.y + 0.02, shoe.position.z + 0.3);
    leg.add(fb);
    const fe = new THREE.Mesh(g.add(new THREE.BoxGeometry(0.014, 0.014, 0.38)), glowMat(g, glow));
    fe.position.set(0, shoe.position.y + 0.05, shoe.position.z + 0.3);
    leg.add(fe);
  }
  // 무릎 관절 발광
  for (const leg of rig.legs) {
    const knee = new THREE.Mesh(g.add(new THREE.SphereGeometry(p.legR * 0.55, 8, 6)), glowMat(g, glow));
    knee.position.set(0, -0.1, p.legR * 0.7);
    leg.add(knee);
  }
  rig.armR.rotation.set(-0.15, 0, 0.18);
  rig.armL.rotation.set(-0.15, 0, -0.18);
  return rig;
}

/** MITE: 기계 폭탄 봇(볼록한 노랑 기계 배럴 몸통 + 시한폭탄 머리. rig.head가 headless로 숨겨짐) */
function buildMite(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.41;
  const torsoW = 0.56;
  const torsoH = 0.42;
  const torsoD = 0.48;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'barrel', headStyle: 'none',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.82,
    legR: 0.1, legLen: 0.12, legX: 0.145, armR: 0.085, armLen: 0.2, shoeH: 0.1,
    colors: { top: c.primary, topAlt: c.secondary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.dark },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  // 시한폭탄 강철 머리(rig.head 안에 넣어 setHeadless/popHead 유지)
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.SphereGeometry(r, 22, 16) },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.CylinderGeometry(r * 0.24, r * 0.3, r * 0.14, 12), pos: [0, r * 0.94, 0] },
      { geo: new RoundedBoxGeometry(r * 1.24, r * 0.52, r * 0.16, 2, r * 0.06), pos: [0, r * 0.12, r * 0.92] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(r * 0.99, r * 0.072, 6, 24), pos: [0, -r * 0.22, 0], rot: [Math.PI / 2 - 0.1, 0, 0] },
    ], { outline: false }),
  );
  const fuse = part(g.add(new THREE.CylinderGeometry(r * 0.07, r * 0.09, r * 0.36, 8)), toon('#c8a46a'), { outline: false });
  fuse.position.set(0, r * 1.08, 0);
  fuse.rotation.z = 0.26;
  rig.head.add(fuse);

  const eyeMat = glowMat(g, '#ff4d3d');
  const eyes: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(g.add(new THREE.BoxGeometry(r * 0.22, r * 0.22, r * 0.05)), eyeMat);
    eye.position.set(sx * r * 0.28, r * 0.14, r * 1.0);
    rig.head.add(eye);
    eyes.push(eye);
  }
  const sparkMat = glowMat(g, '#ffd24a');
  const spark = new THREE.Mesh(g.add(new THREE.OctahedronGeometry(r * 0.16, 0)), sparkMat);
  spark.position.set(-r * 0.08, r * 1.3, 0);
  rig.head.add(spark);

  // 로봇 몸통: 철 목 칼라 + 경고 띠 + 등 작은 태엽 키
  rig.body.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.CylinderGeometry(0.22, 0.28, 0.08, 12), pos: [0, torsoTop + 0.01, 0] },
      { geo: new THREE.CylinderGeometry(0.03, 0.03, 0.16, 6), pos: [0, torsoY + 0.02, -torsoD * 0.56], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.TorusGeometry(0.08, 0.022, 6, 12), pos: [0, torsoY + 0.09, -torsoD * 0.64] },
      { geo: new THREE.TorusGeometry(0.08, 0.022, 6, 12), pos: [0, torsoY - 0.05, -torsoD * 0.64] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(torsoW * 0.52, 0.035, 6, 20), pos: [0, torsoY - 0.04, 0], rot: [Math.PI / 2, 0, 0], scale: [1, torsoD / torsoW, 1] },
    ], { outline: false }),
  );

  rig.armR.rotation.set(-0.2, 0, 0.14);
  rig.armL.rotation.set(-0.15, 0, -0.14);
  rig.animate = (t) => {
    const k = 0.5 + 0.5 * Math.sin(t * 9);
    sparkMat.color.set('#ff9a2a').lerp(new THREE.Color('#fff3a0'), k);
    spark.scale.setScalar(0.8 + 0.5 * k);
    spark.rotation.y = t * 5;
    eyeMat.color.set('#7a1f18').lerp(new THREE.Color('#ff5a48'), 0.5 + 0.5 * Math.sin(t * 5));
    eyes[0]!.visible = eyes[1]!.visible = Math.sin(t * 2.2) > -0.85;
  };
  return rig;
}

/** ARCADE: 레트로 오락기 봇(기계 캐비닛 몸통 + 조이스틱·버튼 데크 + CRT 모니터 머리 + 네온 마퀴) */
function buildArcade(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.31;
  const torsoW = 0.6;
  const torsoH = 0.58;
  const torsoD = 0.46;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'box', headStyle: 'none',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.84,
    legR: 0.105, legLen: 0.2, legX: 0.155, armR: 0.086, armLen: 0.28, shoeH: 0.12,
    colors: { top: c.primary, topAlt: c.secondary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.accent },
  });
  const torsoY = rig.torso.position.y;

  // CRT 모니터 머리(깊은 브라운관 후면 + 스크린 베젤 + 상단 마퀴)
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(r * 2.18, r * 1.82, r * 1.65, 3, r * 0.22), pos: [0, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 1.55, r * 1.25, r * 0.6, 2, r * 0.15), pos: [0, -r * 0.04, -r * 0.85] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new RoundedBoxGeometry(r * 2.02, r * 0.36, r * 1.48, 2, r * 0.08), pos: [0, r * 1.0, r * 0.05] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon('#0b0a22'), [
      { geo: new RoundedBoxGeometry(r * 1.76, r * 1.32, r * 0.12, 2, r * 0.1), pos: [0, 0, r * 0.82] },
    ], { outline: false }),
  );
  // 픽셀 얼굴(1메쉬 병합, pixMat로 깜빡임)
  const pixMat = glowMat(g, c.accent);
  const pxCoords: [number, number][] = [
    [-0.4, 0.22], [0.4, 0.22],
    [-0.5, -0.2], [0.5, -0.2], [-0.25, -0.38], [0.25, -0.38], [0, -0.4],
  ];
  rig.head.add(
    bakeParts(
      g,
      pixMat,
      pxCoords.map(([x, y]) => ({ geo: new THREE.BoxGeometry(r * 0.21, r * 0.21, r * 0.05), pos: [x * r, y * r, r * 0.9] })),
      { outline: false },
    ),
  );
  const neonMat = glowMat(g, '#ff7ad9');
  const neon = new THREE.Mesh(g.add(new THREE.BoxGeometry(r * 1.68, r * 0.13, r * 0.06)), neonMat);
  neon.position.set(0, r * 1.0, r * 0.8);
  rig.head.add(neon);

  // 캐비닛 조작 데크 + 동전 투입구 + 측면 네온 스트립
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(torsoW * 0.96, 0.1, torsoD * 0.62, 2, 0.025), pos: [0, torsoY + 0.04, torsoD * 0.54], rot: [-0.34, 0, 0] },
      { geo: new RoundedBoxGeometry(0.22, 0.16, 0.05, 1, 0.015), pos: [0, torsoY - 0.17, torsoD * 0.52] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon('#c9ccd2'), [
      { geo: new THREE.CylinderGeometry(0.018, 0.018, 0.12, 6), pos: [-0.14, torsoY + 0.12, torsoD * 0.66] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, toon('#ff4d3d'), [
      { geo: new THREE.SphereGeometry(0.055, 10, 8), pos: [-0.14, torsoY + 0.19, torsoD * 0.67] },
      { geo: new RoundedBoxGeometry(0.06, 0.04, 0.03, 1, 0.008), pos: [-0.04, torsoY - 0.17, torsoD * 0.55] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.BoxGeometry(0.032, torsoH * 0.82, torsoD * 0.72), pos: [-torsoW / 2 - 0.004, torsoY, 0] },
      { geo: new THREE.BoxGeometry(0.032, torsoH * 0.82, torsoD * 0.72), pos: [torsoW / 2 + 0.004, torsoY, 0] },
      { geo: new THREE.CylinderGeometry(0.036, 0.036, 0.035, 8), pos: [0.02, torsoY + 0.11, torsoD * 0.66], rot: [Math.PI / 2 - 0.34, 0, 0] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, '#ffd24a'), [
      { geo: new THREE.CylinderGeometry(0.036, 0.036, 0.035, 8), pos: [0.11, torsoY + 0.11, torsoD * 0.65], rot: [Math.PI / 2 - 0.34, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.036, 0.036, 0.035, 8), pos: [0.2, torsoY + 0.11, torsoD * 0.64], rot: [Math.PI / 2 - 0.34, 0, 0] },
    ], { outline: false }),
  );

  // 오른손 픽셀 레이저 블래스터
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(0.14, 0.14, 0.32, 2, 0.03), pos: [hp.x, hp.y, hp.z + 0.16] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.BoxGeometry(0.07, 0.07, 0.06), pos: [hp.x, hp.y, hp.z + 0.33] },
    ], { outline: false }),
  );
  rig.armR.rotation.set(-0.35, 0, 0.14);
  rig.armL.rotation.set(-0.15, 0, -0.14);
  rig.animate = (t) => {
    const k = 0.75 + 0.25 * Math.sin(t * 7);
    pixMat.color.set(c.accent).multiplyScalar(k);
    neonMat.color.set('#ff7ad9').lerp(new THREE.Color('#7ad9ff'), 0.5 + 0.5 * Math.sin(t * 3));
  };
  return rig;
}

/** CASK: 진짜 오크 술통 갑옷 전사(곡선 오크 술통 몸통 + 쇠테·수도꼭지 + 뚜껑 투구 + 쌍열 블런더버스) */
function buildCask(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.3;
  const torsoW = 1.02;
  const torsoH = 0.78;
  const torsoD = 0.86;
  const wood = c.primary;
  const woodDark = mix(c.primary, c.dark, 0.5);
  const iron = '#7d8696';
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'barrel', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.62,
    legR: 0.17, legLen: 0.1, legX: 0.24, armR: 0.145, armLen: 0.28, shoeH: 0.15,
    colors: { top: wood, topAlt: woodDark, legs: woodDark, shoes: '#261d16', skin: c.skin, hands: '#3a281d', cuff: iron },
  });
  const torsoY = rig.torso.position.y;

  // 험악한 표정 + 풍성한 해적/술통꾼 턱수염
  addFace(rig.head, g, r, { mood: 'fierce', size: 0.19, spread: 0.34, y: -0.04 });
  rig.head.add(
    bakeParts(g, toon('#402818'), [
      { geo: new RoundedBoxGeometry(r * 1.25, r * 0.55, r * 0.62, 2, r * 0.18), pos: [0, -r * 0.66, r * 0.52] },
    ], { outline: false }),
  );
  // 오크 뚜껑 투구 + 철제 테두리 + 손잡이 링
  rig.head.add(
    bakeParts(g, toon(woodDark), [
      { geo: new THREE.CylinderGeometry(r * 1.12, r * 1.22, r * 0.68, 16), pos: [0, r * 0.56, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(iron), [
      { geo: new THREE.TorusGeometry(r * 1.18, r * 0.075, 6, 18), pos: [0, r * 0.32, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.TorusGeometry(r * 1.12, r * 0.06, 6, 18), pos: [0, r * 0.84, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.TorusGeometry(r * 0.26, r * 0.055, 6, 12), pos: [0, r * 1.0, 0] },
    ]),
  );

  // 술통 몸통: 3줄 철제 쇠테 + 양옆 철 리벳 + 앞 황동 탭 꼭지 + 세로 판자선
  const hoopPieces: BakedPiece[] = [];
  for (const [dy, scaleR] of [[-0.27, 0.48], [0, 0.545], [0.27, 0.48]] as const) {
    hoopPieces.push({
      geo: new THREE.TorusGeometry(torsoW * scaleR, 0.036, 6, 22),
      pos: [0, torsoY + dy, 0],
      rot: [Math.PI / 2, 0, 0],
      scale: [1, torsoD / torsoW, 1],
    });
  }
  rig.body.add(bakeParts(g, toon(iron), hoopPieces));
  // 세로 나무판자 음영 줄 4개
  rig.body.add(
    bakeParts(g, toon(woodDark), [
      { geo: new THREE.BoxGeometry(0.035, torsoH * 0.9, 0.04), pos: [-0.24, torsoY, torsoD * 0.48] },
      { geo: new THREE.BoxGeometry(0.035, torsoH * 0.9, 0.04), pos: [0.24, torsoY, torsoD * 0.48] },
      { geo: new THREE.BoxGeometry(0.035, torsoH * 0.9, 0.04), pos: [-0.24, torsoY, -torsoD * 0.48] },
      { geo: new THREE.BoxGeometry(0.035, torsoH * 0.9, 0.04), pos: [0.24, torsoY, -torsoD * 0.48] },
    ], { outline: false }),
  );
  // 배 정면 황동 탭 마개
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.CylinderGeometry(0.045, 0.055, 0.14, 10), pos: [0, torsoY - 0.12, torsoD * 0.56], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.03, 0.03, 0.12, 8), pos: [0, torsoY - 0.05, torsoD * 0.62] },
      { geo: new RoundedBoxGeometry(0.14, 0.035, 0.035, 1, 0.01), pos: [0, torsoY + 0.01, torsoD * 0.62] },
    ]),
  );

  // 오른손 쌍열 블런더버스(짧고 굵은 통 대포)
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(woodDark), [
      { geo: new RoundedBoxGeometry(0.18, 0.16, 0.34, 2, 0.04), pos: [hp.x, hp.y - 0.02, hp.z + 0.12] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, toon(iron), [
      { geo: new THREE.CylinderGeometry(0.07, 0.055, 0.34, 10), pos: [hp.x - 0.06, hp.y + 0.02, hp.z + 0.36], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.07, 0.055, 0.34, 10), pos: [hp.x + 0.06, hp.y + 0.02, hp.z + 0.36], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  rig.armL.rotation.set(-0.42, 0, -0.22);
  rig.armR.rotation.set(-0.48, 0, 0.22);
  return rig;
}

/** MORTAR: 현금 포병(부호 연미복 코트 + 실크햇·모노클 + 황동 어깨 박격포 + 황금 돈다발) */
function buildMortar(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.64;
  const torsoH = 0.56;
  const torsoD = 0.44;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.115, legLen: 0.19, legX: 0.15, armR: 0.095, armLen: 0.27, shoeH: 0.12,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: '#f4f0e4', cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'calm', size: 0.2, spread: 0.33, y: -0.02 });
  // 부호 실크햇 + 금색 모자띠 + 외알 안경(모노클) + 콧수염
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.CylinderGeometry(r * 1.32, r * 1.32, 0.05, 18), pos: [0, r * 0.54, 0] },
      { geo: new THREE.CylinderGeometry(r * 0.78, r * 0.84, r * 0.82, 16), pos: [0, r * 0.96, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.CylinderGeometry(r * 0.86, r * 0.86, r * 0.16, 16), pos: [0, r * 0.66, 0] },
      { geo: new THREE.TorusGeometry(r * 0.23, r * 0.04, 6, 14), pos: [r * 0.33, -r * 0.02, r * 0.94], rot: [0, 0.25, 0] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon('#342416'), [
      { geo: new THREE.CapsuleGeometry(r * 0.075, r * 0.34, 4, 8), pos: [0, -r * 0.31, r * 0.96], rot: [0, 0, Math.PI / 2] },
    ], { outline: false }),
  );

  // 연미복 라펠 + 금색 단추·벨트·넥타이 + 어깨 황동 현금 박격포
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(0.1, torsoH * 0.62, 0.04, 1, 0.015), pos: [-0.11, torsoY + 0.1, torsoD * 0.44], rot: [0, 0, -0.22] },
      { geo: new RoundedBoxGeometry(0.1, torsoH * 0.62, 0.04, 1, 0.015), pos: [0.11, torsoY + 0.1, torsoD * 0.44], rot: [0, 0, 0.22] },
      { geo: new RoundedBoxGeometry(torsoW * 0.9, 0.08, torsoD * 0.92, 2, 0.025), pos: [0, torsoY - torsoH * 0.16, 0] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.dark), [
      // 어깨 현금 박격포 통 + 포구 테두리 + 받침대
      { geo: new THREE.CylinderGeometry(0.13, 0.15, 0.56, 14), pos: [0.34, torsoTop + 0.14, -0.06], rot: [Math.PI / 2 - 0.55, 0, 0] },
      { geo: new THREE.SphereGeometry(0.145, 12, 8), pos: [0.34, torsoTop - 0.02, -0.28] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(0.135, 0.032, 6, 14), pos: [0.34, torsoTop + 0.3, 0.16], rot: [-0.55, 0, 0] },
      { geo: new RoundedBoxGeometry(0.08, 0.24, 0.04, 1, 0.01), pos: [0, torsoY + 0.12, torsoD * 0.46] },
      { geo: new RoundedBoxGeometry(0.12, 0.09, 0.04, 1, 0.01), pos: [0, torsoY - torsoH * 0.16, torsoD * 0.48] },
    ]),
  );

  // 오른손 두꺼운 지폐 다발
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(0.24, 0.14, 0.13, 2, 0.02), pos: [hp.x, hp.y - 0.04, hp.z + 0.13] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, toon(c.primary), [
      { geo: new RoundedBoxGeometry(0.075, 0.15, 0.14, 1, 0.015), pos: [hp.x, hp.y - 0.04, hp.z + 0.13] },
    ], { outline: false }),
  );
  rig.armR.rotation.set(-0.62, 0, 0.22);
  rig.armL.rotation.set(-0.18, 0, -0.14);
  return rig;
}

/** BOOMER: 곡괭이 광부(역삼각 작업 조끼 + 광석 배낭 + 헤드램프 안전모 + 빛나는 부메랑 곡괭이) */
function buildBoomer(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.37;
  const torsoW = 0.64;
  const torsoH = 0.54;
  const torsoD = 0.44;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.85,
    legR: 0.115, legLen: 0.18, legX: 0.15, armR: 0.1, armLen: 0.27, shoeH: 0.13,
    colors: { top: c.secondary, topAlt: '#6e5842', legs: mix(c.secondary, c.dark, 0.4), shoes: c.dark, skin: c.skin, hands: '#4c3a2a', cuff: c.primary },
  });
  const torsoY = rig.torso.position.y;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.2, spread: 0.33, y: 0.0 });
  // 리브 광부 안전모 + 챙 + 헤드램프
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(r * 1.12, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), pos: [0, r * 0.12, 0] },
      { geo: new RoundedBoxGeometry(r * 0.26, r * 0.2, r * 1.9, 2, r * 0.05), pos: [0, r * 1.14, 0] },
      { geo: new THREE.CylinderGeometry(r * 1.24, r * 1.26, 0.05, 18, 1, false, -Math.PI * 0.6, Math.PI * 1.2), pos: [0, r * 0.18, r * 0.08] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.CylinderGeometry(r * 0.24, r * 0.24, 0.12, 12), pos: [0, r * 0.56, r * 0.96], rot: [Math.PI / 2 - 0.25, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, '#fff3a8'), [
      { geo: new THREE.CylinderGeometry(r * 0.18, r * 0.18, 0.13, 10), pos: [0, r * 0.56, r * 0.98], rot: [Math.PI / 2 - 0.25, 0, 0] },
    ], { outline: false }),
  );

  // 가슴 X멜빵 + 공구 벨트 + 등 광석 바구니 배낭(빛나는 수정 광석 가득!)
  const beltY = torsoY - torsoH * 0.34;
  rig.body.add(
    bakeParts(g, toon(c.primary), [
      { geo: new RoundedBoxGeometry(0.09, torsoH * 0.92, 0.045, 1, 0.015), pos: [-0.15, torsoY + 0.02, torsoD * 0.46] },
      { geo: new RoundedBoxGeometry(0.09, torsoH * 0.92, 0.045, 1, 0.015), pos: [0.15, torsoY + 0.02, torsoD * 0.46] },
    ], { outline: false }),
  );
  rig.body.add(
    bakeParts(g, toon(c.dark), [
      { geo: new RoundedBoxGeometry(torsoW * 0.88, 0.1, torsoD * 0.92, 2, 0.025), pos: [0, beltY, 0] },
      { geo: new RoundedBoxGeometry(0.38, 0.38, 0.22, 2, 0.04), pos: [0, torsoY + 0.02, -torsoD * 0.56 - 0.08] },
    ]),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.11, 0), pos: [-0.08, torsoY + 0.28, -torsoD * 0.56 - 0.08], rot: [0.2, 0.4, 0.3], scale: [0.8, 1.3, 0.8] },
      { geo: new THREE.OctahedronGeometry(0.13, 0), pos: [0.07, torsoY + 0.32, -torsoD * 0.56 - 0.06], rot: [-0.2, -0.3, -0.25], scale: [0.8, 1.4, 0.8] },
    ], { outline: false }),
  );

  // 오른손 부메랑 곡괭이(자루 꼭대기를 양쪽으로 휘감는 일체형 에너지 곡괭이 날)
  const hp = rig.handR.position;
  const pick = new THREE.Group();
  pick.position.set(hp.x + 0.02, hp.y + 0.1, hp.z + 0.14);
  pick.rotation.x = -0.32;
  pick.add(
    bakeParts(g, toon('#8a5a2b'), [
      { geo: new THREE.CylinderGeometry(0.032, 0.038, 0.88, 8) },
    ]),
  );
  pick.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(0.24, 0.044, 6, 16, Math.PI * 0.84), pos: [0, 0.2, 0], rot: [0, 0, Math.PI * 0.08] },
      { geo: new THREE.ConeGeometry(0.052, 0.15, 5), pos: [-0.24, 0.24, 0], rot: [0, 0, 2.75] },
      { geo: new THREE.ConeGeometry(0.052, 0.15, 5), pos: [0.24, 0.24, 0], rot: [0, 0, -2.75] },
    ]),
  );
  rig.armR.add(pick);
  rig.armR.rotation.set(-0.72, 0, 0.22);
  rig.armL.rotation.set(-0.22, 0, -0.16);
  return rig;
}

/** SLUGGER: 스트리트 야구 타자(바시티 재킷 + 거꾸로 쓴 캡·트윈테일 + 대형 방망이. setSweep/swing 호환) */
function buildSlugger(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.37;
  const torsoW = 0.6;
  const torsoH = 0.54;
  const torsoD = 0.42;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.105, legLen: 0.2, legX: 0.14, armR: 0.092, armLen: 0.28, shoeH: 0.13,
    colors: { top: c.primary, topAlt: '#f2edf7', legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.dark, cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.21, spread: 0.33, y: 0.0 });
  // 거꾸로 쓴 야구모자 + 뒷챙 + 머리카락 앞머리 + 양갈래 트윈테일
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.SphereGeometry(r * 1.09, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.48), pos: [0, r * 0.12, 0] },
      { geo: new RoundedBoxGeometry(r * 1.0, 0.055, r * 0.7, 2, 0.02), pos: [0, r * 0.44, -r * 1.08], rot: [-0.08, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      // 양갈래 트윈테일(물방울형 테이퍼) + 모자 버튼
      { geo: new THREE.SphereGeometry(r * 0.36, 12, 10), pos: [-r * 1.05, -r * 0.1, -r * 0.24], scale: [0.85, 1.35, 0.85] },
      { geo: new THREE.SphereGeometry(r * 0.36, 12, 10), pos: [r * 1.05, -r * 0.1, -r * 0.24], scale: [0.85, 1.35, 0.85] },
      { geo: new THREE.ConeGeometry(r * 0.24, r * 0.52, 6), pos: [-r * 0.3, r * 0.5, r * 0.82], rot: [0.95, 0, 0.32] },
      { geo: new THREE.SphereGeometry(r * 0.1, 8, 6), pos: [0, r * 1.2, 0] },
    ]),
  );

  // 바시티 재킷 칼라·밑단 줄무늬 + 가슴 엠블럼
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(r * 0.62, 0.052, 6, 16), pos: [0, torsoTop, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new RoundedBoxGeometry(torsoW * 0.8, 0.085, torsoD * 0.84, 2, 0.025), pos: [0, torsoY - torsoH * 0.36, 0] },
      { geo: new RoundedBoxGeometry(0.16, 0.16, 0.04, 1, 0.015), pos: [-0.12, torsoY + 0.12, torsoD * 0.46] },
    ], { outline: false }),
  );

  // 대형 야구 방망이(rig.armR에 직접 부착 → setSweep/swing 완벽 호환)
  const hp = rig.handR.position;
  const bat = new THREE.Group();
  bat.position.set(hp.x + 0.02, hp.y + 0.05, hp.z + 0.12);
  bat.rotation.x = -0.35;
  bat.add(
    bakeParts(g, toon('#c98a4b'), [
      { geo: new THREE.CylinderGeometry(0.11, 0.042, 0.94, 12), pos: [0, 0.34, 0] },
      { geo: new THREE.SphereGeometry(0.108, 10, 8), pos: [0, 0.81, 0], scale: [1, 0.55, 1] },
      { geo: new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10), pos: [0, -0.14, 0] },
    ]),
  );
  bat.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.CylinderGeometry(0.049, 0.049, 0.22, 10), pos: [0, -0.02, 0] },
      { geo: new THREE.TorusGeometry(0.096, 0.018, 6, 14), pos: [0, 0.62, 0], rot: [Math.PI / 2, 0, 0] },
    ], { outline: false }),
  );
  rig.armR.add(bat);
  rig.armR.rotation.set(-0.7, 0, 0.25);
  rig.armL.rotation.set(-0.35, 0, -0.2);
  return rig;
}

/** DUNE: 사막 유목민(휘날리는 사막 망토·로브 + 터번·복면 + 모래 주머니) */
function buildDune(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.62;
  const torsoH = 0.58;
  const torsoD = 0.44;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.11, legLen: 0.2, legX: 0.145, armR: 0.095, armLen: 0.27, shoeH: 0.13,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin, cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'calm', size: 0.18, spread: 0.32, y: 0.06 });

  // 감아올린 사막 터번(다층 링 + 돔 + 뒤로 늘어진 천) + 복면
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.SphereGeometry(r * 1.12, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), pos: [0, r * 0.14, 0] },
      { geo: new THREE.TorusGeometry(r * 1.02, r * 0.18, 8, 18), pos: [0, r * 0.42, 0], rot: [Math.PI / 2 - 0.12, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.72, r * 0.9, r * 0.22, 2, 0.04), pos: [0, -r * 0.26, -r * 0.96], rot: [0.18, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      // 얼굴 하단 사막 복면
      { geo: new THREE.CylinderGeometry(r * 1.02, r * 0.84, r * 0.6, 16), pos: [0, -r * 0.52, r * 0.06] },
      { geo: new THREE.OctahedronGeometry(r * 0.16, 0), pos: [0, r * 0.56, r * 1.1], scale: [0.85, 1.3, 0.45] },
    ]),
  );

  // 어깨 사막 숄 + 흩날리는 긴 스카프 꼬리 + 대각선 가죽띠
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(torsoW * 0.42, 0.095, 8, 18), pos: [0, torsoTop - 0.02, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new RoundedBoxGeometry(0.2, 0.72, 0.055, 2, 0.02), pos: [-0.2, torsoY - 0.12, -torsoD * 0.56], rot: [0.36, 0, 0.14] },
      { geo: new RoundedBoxGeometry(torsoW * 0.92, 0.1, torsoD * 0.94, 2, 0.03), pos: [0, torsoY - torsoH * 0.16, 0] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon('#8c5b2b'), [
      { geo: new RoundedBoxGeometry(0.08, torsoH * 1.05, 0.045, 1, 0.015), pos: [0, torsoY + 0.02, torsoD * 0.45], rot: [0, 0, 0.55] },
    ], { outline: false }),
  );

  // 오른손 모래 주머니 + 떠 있는 모래 회오리 구슬
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon('#a9743f'), [
      { geo: new THREE.SphereGeometry(0.16, 12, 10), pos: [hp.x, hp.y - 0.03, hp.z + 0.12] },
      { geo: new THREE.ConeGeometry(0.08, 0.12, 8), pos: [hp.x, hp.y + 0.13, hp.z + 0.12], rot: [Math.PI, 0, 0] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, '#ffe394'), [
      { geo: new THREE.TorusGeometry(0.16, 0.022, 6, 14), pos: [hp.x, hp.y + 0.16, hp.z + 0.12], rot: [Math.PI / 2 + 0.3, 0, 0] },
    ], { outline: false }),
  );
  rig.armR.rotation.set(-0.62, 0, 0.22);
  rig.armL.rotation.set(-0.24, 0, -0.18);
  return rig;
}

/** MIST: 우아한 조향사(잘록한 허리·플레어 드레스 코트 + 올림머리·비녀 + 빈티지 향수 분무기) */
function buildMist(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.54;
  const torsoH = 0.58;
  const torsoD = 0.4;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.095, legLen: 0.22, legX: 0.125, armR: 0.082, armLen: 0.27, shoeH: 0.13,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: '#f6eff8', cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'calm', size: 0.21, spread: 0.33, y: 0.0 });
  // 우아한 단발 + 풍성한 상투 올림머리 + 금비녀·진주 장식
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.SphereGeometry(r * 1.1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), pos: [0, r * 0.14, 0], rot: [-0.28, 0, 0] },
      { geo: new THREE.SphereGeometry(r * 0.44, 14, 10), pos: [0, r * 1.18, -r * 0.1] },
      { geo: new RoundedBoxGeometry(r * 0.32, r * 0.9, r * 0.42, 2, 0.06), pos: [-r * 0.88, -r * 0.12, -r * 0.08] },
      { geo: new RoundedBoxGeometry(r * 0.32, r * 0.9, r * 0.42, 2, 0.06), pos: [r * 0.88, -r * 0.12, -r * 0.08] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon('#f4e2b0'), [
      { geo: new THREE.CylinderGeometry(0.018, 0.018, r * 1.4, 6), pos: [0, r * 1.18, -r * 0.1], rot: [0, 0, Math.PI / 2 - 0.22] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.SphereGeometry(r * 0.16, 10, 8), pos: [r * 0.58, r * 1.32, -r * 0.06] },
      { geo: new THREE.TorusGeometry(r * 0.45, r * 0.06, 6, 14), pos: [0, r * 0.98, -r * 0.1], rot: [Math.PI / 2, 0, 0] },
    ]),
  );

  // 프릴 칼라 + 허리 리본 새시 + 등 큰 버슬 리본
  const waistY = torsoY - torsoH * 0.14;
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.TorusGeometry(r * 0.62, 0.065, 6, 18), pos: [0, torsoTop, 0], rot: [Math.PI / 2, 0, 0] },
      { geo: new RoundedBoxGeometry(torsoW * 0.9, 0.095, torsoD * 0.92, 2, 0.03), pos: [0, waistY, 0] },
      { geo: new RoundedBoxGeometry(0.32, 0.14, 0.1, 2, 0.04), pos: [0, waistY, -torsoD * 0.52] },
    ]),
  );

  // 오른손 다면체 향수 분무기(크리스탈 보틀 + 금목 + 빈티지 펌프 벌브)
  const hp = rig.handR.position;
  const bottle = new THREE.Group();
  bottle.position.set(hp.x + 0.02, hp.y + 0.04, hp.z + 0.16);
  bottle.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.OctahedronGeometry(0.16, 1) },
    ]),
  );
  bottle.add(
    bakeParts(g, toon('#f4e2b0'), [
      { geo: new THREE.CylinderGeometry(0.046, 0.052, 0.14, 10), pos: [0, 0.18, 0] },
      { geo: new THREE.CylinderGeometry(0.02, 0.02, 0.12, 8), pos: [0, 0.22, 0.06], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  bottle.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(0.075, 10, 8), pos: [0, 0.21, -0.13] },
    ]),
  );
  rig.armR.add(bottle);
  rig.armR.rotation.set(-0.8, 0, 0.16);
  rig.armL.rotation.set(-0.22, 0, -0.14);
  return rig;
}

/** FLINT: 부싯돌 불꽃 저격수(개척자 더스터 코트·판초 + 챙 넓은 모자·고글 + 부싯돌 장총) */
function buildFlint(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.35;
  const torsoW = 0.58;
  const torsoH = 0.58;
  const torsoD = 0.42;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.105, legLen: 0.23, legX: 0.135, armR: 0.088, armLen: 0.29, shoeH: 0.13,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: '#462c1c', cuff: c.dark },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'fierce', size: 0.19, spread: 0.32, y: -0.02 });
  // 개척자 챙 넓은 모자(살짝 젖힌 형태) + 황동 조준 고글
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.CylinderGeometry(r * 1.62, r * 1.62, 0.055, 20), pos: [0, r * 0.58, 0], rot: [-0.08, 0, 0] },
      { geo: new THREE.CylinderGeometry(r * 0.72, r * 0.94, r * 0.74, 18), pos: [0, r * 0.96, -r * 0.02], rot: [-0.08, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.CylinderGeometry(r * 0.96, r * 0.96, r * 0.13, 18), pos: [0, r * 0.68, -r * 0.01], rot: [-0.08, 0, 0] },
      { geo: new THREE.TorusGeometry(r * 0.22, r * 0.06, 6, 14), pos: [-r * 0.34, r * 0.84, r * 0.82], rot: [-0.15, -0.25, 0] },
      { geo: new THREE.TorusGeometry(r * 0.22, r * 0.06, 6, 14), pos: [r * 0.34, r * 0.84, r * 0.82], rot: [-0.15, 0.25, 0] },
    ]),
  );

  // 어깨 개척자 판초 + 목 스카프 + 대각선 탄띠
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.CylinderGeometry(torsoW * 0.48, torsoW * 0.78, 0.22, 10), pos: [0, torsoTop - 0.08, 0] },
      { geo: new RoundedBoxGeometry(torsoW * 0.92, 0.085, torsoD * 0.94, 2, 0.025), pos: [0, torsoY - torsoH * 0.16, 0] },
    ]),
  );
  rig.body.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.ConeGeometry(0.16, 0.22, 4), pos: [0, torsoTop - 0.06, torsoD * 0.46], rot: [Math.PI, Math.PI / 4, 0] },
      { geo: new RoundedBoxGeometry(0.075, torsoH * 0.96, 0.045, 1, 0.015), pos: [0, torsoY + 0.02, torsoD * 0.45], rot: [0, 0, -0.5] },
    ], { outline: false }),
  );

  // 오른손 부싯돌 장총(개머리판 + 긴 총열 + 부싯돌 격철 + 타오르는 불씨 총구)
  const hp = rig.handR.position;
  const gun = new THREE.Group();
  gun.position.set(hp.x, hp.y + 0.03, hp.z + 0.12);
  gun.rotation.x = 0.86;
  gun.add(
    bakeParts(g, toon('#8a5a34'), [
      { geo: new RoundedBoxGeometry(0.11, 0.16, 0.44, 2, 0.03), pos: [0, -0.04, -0.1] },
      { geo: new RoundedBoxGeometry(0.09, 0.12, 0.42, 2, 0.025), pos: [0, -0.04, 0.26] },
    ]),
  );
  gun.add(
    bakeParts(g, toon('#59606f'), [
      { geo: new THREE.CylinderGeometry(0.042, 0.055, 1.06, 10), pos: [0, 0.02, 0.4], rot: [Math.PI / 2, 0, 0] },
      { geo: new THREE.CylinderGeometry(0.062, 0.05, 0.09, 10), pos: [0, 0.02, 0.92], rot: [Math.PI / 2, 0, 0] },
      // 부싯돌 격철 해머
      { geo: new RoundedBoxGeometry(0.04, 0.12, 0.08, 1, 0.01), pos: [0.06, 0.08, 0.06], rot: [0.4, 0, 0] },
    ]),
  );
  gun.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.OctahedronGeometry(0.068, 0), pos: [0, 0.02, 0.99] },
      { geo: new THREE.SphereGeometry(0.032, 6, 6), pos: [0.06, 0.14, 0.09] },
    ], { outline: false }),
  );
  rig.armR.add(gun);
  rig.armR.rotation.set(-0.88, 0, 0.16);
  rig.armL.rotation.set(-0.35, 0, -0.2);
  return rig;
}

/** VOLTA: 초고속 전기 배달원(에어로 레이싱 V슈트 + 번개 헬멧·포니테일 + 에너지 배달팩 + 손목 이미터) */
function buildVolta(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.56;
  const torsoH = 0.52;
  const torsoD = 0.38;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'v', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.88,
    legR: 0.098, legLen: 0.25, legX: 0.135, armR: 0.084, armLen: 0.28, shoeH: 0.14,
    colors: { top: c.primary, topAlt: c.secondary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.dark, cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;

  addFace(rig.head, g, r, { mood: 'confident', size: 0.21, spread: 0.33, y: 0.0 });
  // 에어로 헬멧 + 측면 이어핀 + 번개 볏 + 뒤로 길게 날리는 포니테일
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.SphereGeometry(r * 1.12, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), pos: [0, r * 0.14, 0], rot: [-0.14, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.18, r * 0.44, r * 0.56, 2, 0.04), pos: [-r * 1.04, r * 0.22, -r * 0.1], rot: [-0.3, 0, 0] },
      { geo: new RoundedBoxGeometry(r * 0.18, r * 0.44, r * 0.56, 2, 0.04), pos: [r * 1.04, r * 0.22, -r * 0.1], rot: [-0.3, 0, 0] },
    ]),
  );
  rig.head.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.ConeGeometry(r * 0.18, r * 0.92, 4), pos: [0, r * 1.28, -r * 0.16], rot: [-0.72, 0, 0] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.ConeGeometry(r * 0.34, r * 1.4, 10), pos: [0, r * 0.08, -r * 1.38], rot: [-Math.PI / 2 - 0.26, 0, 0] },
    ]),
  );

  // 가슴 에어로 V줄무늬 + 등 초고속 배달 배터리팩 + 소형 에어로 핀
  rig.body.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(0.38, 0.38, 0.18, 2, 0.05), pos: [0, torsoY + 0.02, -torsoD * 0.56 - 0.06] },
      { geo: new RoundedBoxGeometry(torsoW * 0.82, 0.08, torsoD * 0.86, 2, 0.025), pos: [0, torsoY - torsoH * 0.35, 0] },
    ]),
  );
  rig.body.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new RoundedBoxGeometry(0.28, 0.055, 0.03, 1, 0.01), pos: [0, torsoY + 0.12, torsoD * 0.46], rot: [0, 0, 0.3] },
      { geo: new RoundedBoxGeometry(0.28, 0.055, 0.03, 1, 0.01), pos: [0, torsoY + 0.12, torsoD * 0.46], rot: [0, 0, -0.3] },
      { geo: new THREE.BoxGeometry(0.04, 0.26, 0.14), pos: [-0.22, torsoY + 0.1, -torsoD * 0.56 - 0.14], rot: [0.2, 0, 0.4] },
      { geo: new THREE.BoxGeometry(0.04, 0.26, 0.14), pos: [0.22, torsoY + 0.1, -torsoD * 0.56 - 0.14], rot: [0.2, 0, -0.4] },
    ], { outline: false }),
  );

  // 오른손 스파크 이미터 건틀릿
  const hp = rig.handR.position;
  rig.armR.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.CylinderGeometry(0.095, 0.11, 0.28, 10), pos: [hp.x, hp.y, hp.z + 0.12], rot: [Math.PI / 2, 0, 0] },
    ]),
  );
  rig.armR.add(
    bakeParts(g, glowMat(g, c.accent), [
      { geo: new THREE.TorusGeometry(0.1, 0.022, 6, 12), pos: [hp.x, hp.y, hp.z + 0.22] },
      { geo: new THREE.OctahedronGeometry(0.065, 0), pos: [hp.x, hp.y, hp.z + 0.3] },
    ], { outline: false }),
  );
  rig.armR.rotation.set(-0.9, 0, 0.16);
  rig.armL.rotation.set(-0.35, 0, -0.18);
  return rig;
}

/** PARCEL: 호텔 벨보이 특급 짐꾼(더블 브레스티드 벨보이 제복 코트 + 필박스 모자·콧수염 + 여행 가방) */
function buildParcel(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const r = 0.36;
  const torsoW = 0.64;
  const torsoH = 0.58;
  const torsoD = 0.46;
  const rig = buildStyledRig(root, g, {
    torsoStyle: 'coat', headStyle: 'human',
    torsoW, torsoH, torsoD, headR: r, headLift: 0.86,
    legR: 0.115, legLen: 0.2, legX: 0.15, armR: 0.096, armLen: 0.28, shoeH: 0.14,
    colors: { top: c.primary, topAlt: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: '#f4f0e8', cuff: c.accent },
  });
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + torsoH / 2;

  addFace(rig.head, g, r, { mood: 'calm', size: 0.18, spread: 0.32, y: -0.02 });
  // 삐딱하게 쓴 벨보이 모자 + 챙 + 황금 배지 + 멋들어진 핸들바 콧수염
  rig.head.add(
    bakeParts(g, toon(c.primary), [
      { geo: new THREE.CylinderGeometry(r * 0.94, r * 1.04, r * 0.58, 18), pos: [0, r * 0.8, 0], rot: [0, 0, -0.1] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new RoundedBoxGeometry(r * 1.24, 0.055, r * 0.62, 2, 0.02), pos: [0, r * 0.54, r * 0.98], rot: [0.06, 0, -0.08] },
    ]),
  );
  rig.head.add(
    bakeParts(g, toon(c.accent), [
      { geo: new THREE.CylinderGeometry(r * 1.05, r * 1.05, r * 0.1, 18), pos: [0, r * 0.58, 0], rot: [0, 0, -0.1] },
      { geo: new THREE.OctahedronGeometry(r * 0.15, 0), pos: [0.03, r * 0.82, r * 0.98], scale: [1.0, 1.0, 0.5] },
    ], { outline: false }),
  );
  rig.head.add(
    bakeParts(g, toon(c.dark), [
      { geo: new THREE.CapsuleGeometry(r * 0.085, r * 0.34, 4, 8), pos: [-r * 0.24, -r * 0.3, r * 0.94], rot: [0, 0, Math.PI / 2 + 0.28] },
      { geo: new THREE.CapsuleGeometry(r * 0.085, r * 0.34, 4, 8), pos: [r * 0.24, -r * 0.3, r * 0.94], rot: [0, 0, Math.PI / 2 - 0.28] },
    ], { outline: false }),
  );

  // 벨보이 제복: 금색 스탠딩 칼라 + 견장 2개 + 2열 황동 단추 6개 + 허리띠
  const goldPieces: BakedPiece[] = [
    { geo: new THREE.CylinderGeometry(r * 0.66, r * 0.68, 0.1, 14), pos: [0, torsoTop + 0.02, 0] },
    { geo: new RoundedBoxGeometry(0.18, 0.065, 0.14, 1, 0.02), pos: [-torsoW * 0.45, torsoTop + 0.02, 0], rot: [0, 0, 0.2] },
    { geo: new RoundedBoxGeometry(0.18, 0.065, 0.14, 1, 0.02), pos: [torsoW * 0.45, torsoTop + 0.02, 0], rot: [0, 0, -0.2] },
    { geo: new RoundedBoxGeometry(torsoW * 0.9, 0.08, torsoD * 0.92, 2, 0.025), pos: [0, torsoY - torsoH * 0.16, 0] },
  ];
  for (const sx of [-1, 1]) {
    for (const dy of [0.16, 0.05, -0.06]) {
      goldPieces.push({
        geo: new THREE.SphereGeometry(0.028, 6, 6),
        pos: [sx * 0.1, torsoY + dy, torsoD * 0.44],
      });
    }
  }
  rig.body.add(bakeParts(g, toon(c.accent), goldPieces, { outline: false }));

  // 오른손 특급 여행 가방(가죽 띠 2줄 + 손잡이 + 황동 모서리 보호대)
  const hp = rig.handR.position;
  const bag = new THREE.Group();
  bag.position.set(hp.x + 0.04, hp.y - 0.18, hp.z + 0.06);
  bag.add(
    bakeParts(g, toon(c.accent), [
      { geo: new RoundedBoxGeometry(0.46, 0.34, 0.18, 2, 0.035) },
    ]),
  );
  bag.add(
    bakeParts(g, toon(c.secondary), [
      { geo: new THREE.TorusGeometry(0.095, 0.022, 6, 12, Math.PI), pos: [0, 0.17, 0] },
      { geo: new RoundedBoxGeometry(0.05, 0.36, 0.195, 1, 0.01), pos: [-0.12, 0, 0] },
      { geo: new RoundedBoxGeometry(0.05, 0.36, 0.195, 1, 0.01), pos: [0.12, 0, 0] },
    ], { outline: false }),
  );
  rig.armR.add(bag);
  rig.armR.rotation.set(-0.32, 0, 0.25);
  rig.armL.rotation.set(-0.18, 0, -0.15);
  return rig;
}
// ───────────── 3.0.0 파이터 5명(TREMOR·KILN·BELLOWS·BEACON·COG)이 쓰는 기본 사람형 몸 ─────────────

interface Proportions {
  torsoW: number;
  torsoH: number;
  torsoD: number;
  headR: number;
  /** 머리 중심이 몸통 위로 올라가는 정도(머리 반지름 배수) */
  headLift: number;
  legR: number;
  legLen: number;
  legX: number;
  armR: number;
  armLen: number;
  shoeH: number;
}

function buildHumanoid(root: THREE.Group, g: GeoBag, p: Proportions, c: { top: string; legs: string; shoes: string; skin: string; hands?: string }): Rig {
  // 신발 + 다리(엉덩이 높이를 축으로 흔들리도록 그룹으로 묶는다)
  const legH = p.legLen + p.legR * 2;
  const hipY = p.shoeH * 0.6 + legH - p.legR;
  const legs: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * p.legX, hipY, 0);
    const shoe = part(g.add(new RoundedBoxGeometry(p.legR * 2.1, p.shoeH, p.legR * 2.8, 3, p.shoeH * 0.45)), toon(c.shoes));
    shoe.position.set(0, p.shoeH / 2 - hipY, p.legR * 0.35);
    hip.add(shoe);
    const leg = part(g.add(new THREE.CapsuleGeometry(p.legR, p.legLen, 6, 14)), toon(c.legs));
    leg.position.set(0, p.shoeH * 0.6 + legH / 2 - hipY, 0);
    hip.add(leg);
    root.add(hip);
    legs.push(hip);
  }

  const body = new THREE.Group();
  root.add(body);

  const torso = part(
    g.add(new RoundedBoxGeometry(p.torsoW, p.torsoH, p.torsoD, 4, Math.min(p.torsoW, p.torsoD) * 0.32)),
    toon(c.top),
  );
  torso.position.y = hipY + p.torsoH / 2 - 0.04;
  body.add(torso);
  const torsoTop = torso.position.y + p.torsoH / 2;

  const head = new THREE.Group();
  head.position.y = torsoTop + p.headR * p.headLift;
  body.add(head);
  const skull = part(g.add(new THREE.SphereGeometry(p.headR, 32, 24)), toon(c.skin));
  head.add(skull);

  const makeArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * (p.torsoW / 2 + p.armR * 0.75), torsoTop - p.armR * 1.5, 0);
    const arm = part(g.add(new THREE.CapsuleGeometry(p.armR, p.armLen, 6, 12)), toon(c.top));
    arm.position.y = -(p.armLen / 2 + p.armR * 0.4);
    pivot.add(arm);
    const hand = part(g.add(new THREE.SphereGeometry(p.armR * 1.3, 16, 12)), toon(c.hands ?? c.skin));
    hand.position.y = -(p.armLen + p.armR * 1.1);
    pivot.add(hand);
    body.add(pivot);
    return { pivot, hand };
  };
  const l = makeArm(-1);
  const r = makeArm(1);

  return { legs, body, torso, head, armL: l.pivot, armR: r.pivot, handL: l.hand, handR: r.hand, bodyBaseY: 0 };
}

function buildTremor(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.84, torsoH: 0.62, torsoD: 0.56, headR: 0.39, headLift: 0.84,
    legR: 0.14, legLen: 0.2, legX: 0.19, armR: 0.13, armLen: 0.3, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: '#f4ead6', shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.32, y: 0 });
  // 머리띠와 뒤로 묶은 매듭, 짧은 머리
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.05, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.36)), toon(c.dark));
  hair.position.y = r * 0.06;
  rig.head.add(hair);
  const band = part(g.add(new THREE.TorusGeometry(r * 0.94, r * 0.12, 10, 30)), toon('#fbf6ea'));
  band.rotation.x = Math.PI / 2;
  band.position.y = r * 0.42;
  rig.head.add(band);
  const dot = part(g.add(new THREE.SphereGeometry(r * 0.13, 10, 8)), toon(c.primary), { outline: false });
  dot.position.set(0, r * 0.42, r * 1.02);
  rig.head.add(dot);
  for (const s of [-1, 1]) {
    const tail = part(g.add(new THREE.CapsuleGeometry(r * 0.09, r * 0.5, 4, 8)), toon('#fbf6ea'));
    tail.position.set(s * r * 0.3, r * 0.55, -r * 1.12);
    tail.rotation.z = -s * 0.9;
    rig.head.add(tail);
  }
  // 겉옷 깃과 허리띠
  for (const s of [-1, 1]) {
    const lapel = part(g.add(new RoundedBoxGeometry(0.09, p.torsoH * 0.9, 0.05, 2, 0.02)), toon('#fbf6ea'), { outline: false });
    lapel.position.set(s * 0.13, torsoY + 0.02, p.torsoD / 2 + 0.01);
    lapel.rotation.z = s * 0.18;
    rig.body.add(lapel);
  }
  const sash = part(g.add(new THREE.CylinderGeometry(p.torsoW * 0.53, p.torsoW * 0.53, 0.12, 26)), toon(c.primary));
  sash.scale.z = p.torsoD / p.torsoW + 0.08;
  sash.position.y = torsoY - p.torsoH * 0.36;
  rig.body.add(sash);
  // 등에 진 큰북: 가죽 면이 뒤를 본다
  const drum = new THREE.Group();
  const shell = part(g.add(new THREE.CylinderGeometry(0.5, 0.5, 0.42, 30)), toon(c.primary));
  drum.add(shell);
  for (const s of [-1, 1]) {
    const skin = part(g.add(new THREE.CylinderGeometry(0.47, 0.47, 0.03, 30)), toon('#f7e9c9'), { outline: false });
    skin.position.y = s * 0.215;
    drum.add(skin);
    const rim = part(g.add(new THREE.TorusGeometry(0.49, 0.035, 8, 32)), toon(c.accent), { outline: false });
    rim.rotation.x = Math.PI / 2;
    rim.position.y = s * 0.2;
    drum.add(rim);
  }
  drum.rotation.x = Math.PI / 2;
  drum.position.set(0, torsoY + 0.12, -p.torsoD / 2 - 0.26);
  rig.body.add(drum);
  // 양손 북채
  for (const [arm, hand] of [[rig.armL, rig.handL], [rig.armR, rig.handR]] as const) {
    const stick = part(g.add(new THREE.CylinderGeometry(0.035, 0.045, 0.62, 10)), toon('#c99a62'));
    stick.position.copy(hand.position).add(new THREE.Vector3(0, 0.02, 0.24));
    stick.rotation.x = Math.PI / 2 - 0.2;
    arm.add(stick);
    const tip = part(g.add(new THREE.SphereGeometry(0.075, 12, 10)), toon('#fbf6ea'));
    tip.position.copy(hand.position).add(new THREE.Vector3(0, 0.08, 0.55));
    arm.add(tip);
  }
  rig.armL.rotation.set(-0.5, 0, -0.35);
  rig.armR.rotation.set(-0.5, 0, 0.35);
  return rig;
}
function buildKiln(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.72, torsoH: 0.6, torsoD: 0.6, headR: 0.36, headLift: 0.86,
    legR: 0.11, legLen: 0.17, legX: 0.16, armR: 0.09, armLen: 0.27, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.17, spread: 0.34, y: -0.02 });
  // 몸통 = 벽돌 가마: 둥근 배 + 벽돌 줄 + 불이 보이는 아궁이
  const belly = part(g.add(new THREE.SphereGeometry(0.44, 28, 20)), toon(c.primary));
  belly.scale.set(1, 0.92, 0.92);
  belly.position.y = torsoY - 0.02;
  rig.body.add(belly);
  for (const [y, k] of [[-0.16, 0.92], [0.02, 1], [0.2, 0.86]] as const) {
    const row = part(g.add(new THREE.TorusGeometry(0.435 * k, 0.018, 6, 36)), toon(c.secondary), { outline: false });
    row.rotation.x = Math.PI / 2;
    row.scale.y = 0.94;
    row.position.y = torsoY + y;
    rig.body.add(row);
  }
  const arch = part(g.add(new THREE.TorusGeometry(0.17, 0.05, 10, 22, Math.PI)), toon(c.secondary));
  arch.position.set(0, torsoY - 0.06, 0.4);
  rig.body.add(arch);
  const mouth = part(g.add(new THREE.CircleGeometry(0.16, 22, 0, Math.PI)), toon(c.dark), { outline: false });
  mouth.position.set(0, torsoY - 0.06, 0.425);
  rig.body.add(mouth);
  const flames: THREE.Object3D[] = [];
  for (const [x, h] of [[-0.07, 0.11], [0, 0.16], [0.07, 0.1]] as const) {
    const f = new THREE.Mesh(g.add(new THREE.ConeGeometry(0.045, h, 8)), new THREE.MeshBasicMaterial({ color: x === 0 ? '#ffd35a' : c.accent }));
    f.position.set(x, torsoY - 0.06 + h / 2, 0.44);
    rig.body.add(f);
    flames.push(f);
  }
  // 도자기 얼굴: 볼터치 + 유약 흐른 머리 + 굴뚝
  for (const s of [-1, 1]) {
    const blush = part(g.add(new THREE.SphereGeometry(r * 0.15, 10, 8)), toon('#f29a86'), { outline: false });
    blush.scale.z = 0.3;
    blush.position.set(s * r * 0.58, -r * 0.3, r * 0.76);
    rig.head.add(blush);
  }
  const glaze = part(g.add(new THREE.SphereGeometry(r * 1.06, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.4)), toon('#4f8f8a'));
  glaze.position.y = r * 0.04;
  rig.head.add(glaze);
  for (const [a, y] of [[-0.75, 0.24], [0.1, 0.16], [0.85, 0.28]] as const) {
    const drip = part(g.add(new THREE.CapsuleGeometry(r * 0.12, r * 0.22, 4, 8)), toon('#4f8f8a'), { outline: false });
    drip.position.set(Math.sin(a) * r * 0.96, r * y + r * 0.1, Math.cos(a) * r * 0.96);
    rig.head.add(drip);
  }
  const chimney = part(g.add(new THREE.CylinderGeometry(r * 0.3, r * 0.36, r * 0.62, 18)), toon(c.primary));
  chimney.position.y = r * 1.22;
  rig.head.add(chimney);
  const lip = part(g.add(new THREE.TorusGeometry(r * 0.31, r * 0.08, 8, 20)), toon(c.secondary), { outline: false });
  lip.rotation.x = Math.PI / 2;
  lip.position.y = r * 1.54;
  rig.head.add(lip);
  // 손에 든 흙구슬
  const clay = part(g.add(new THREE.SphereGeometry(0.15, 16, 12)), toon('#b96f48'));
  clay.position.copy(rig.handR.position).add(new THREE.Vector3(0.02, 0.02, 0.14));
  rig.armR.add(clay);
  rig.armR.rotation.set(-0.9, 0, 0.2);
  rig.animate = (t) => flames.forEach((f, i) => f.scale.set(1, 1 + 0.25 * Math.sin(t * 11 + i * 2.1), 1));
  return rig;
}
function buildBellows(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  // 대장장이 할아버지: 넓은 어깨, 굵은 팔, 짧은 다리
  const p: Proportions = {
    torsoW: 0.76, torsoH: 0.52, torsoD: 0.48, headR: 0.37, headLift: 0.8,
    legR: 0.125, legLen: 0.2, legX: 0.16, armR: 0.125, armLen: 0.27, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.15, spread: 0.32, y: -0.02 });
  // 가죽 앞치마 + 멜빵
  const apron = part(g.add(new RoundedBoxGeometry(0.5, 0.62, 0.05, 2, 0.02)), toon(c.secondary));
  apron.position.set(0, torsoY - 0.14, p.torsoD / 2 + 0.02);
  rig.body.add(apron);
  for (const s of [-1, 1]) {
    const strap = part(g.add(new RoundedBoxGeometry(0.07, 0.3, 0.04, 1, 0.015)), toon(c.secondary), { outline: false });
    strap.position.set(s * 0.17, torsoY + 0.2, p.torsoD / 2 + 0.015);
    rig.body.add(strap);
  }
  // 벗어진 정수리: 귀 위로만 남은 흰 머리 + 이마로 올린 용접 안경
  const white = '#eceaf0';
  for (const s of [-1, 1]) {
    for (const [y, z, k] of [[0.1, -0.12, 0.34], [-0.14, -0.3, 0.32], [0.16, -0.5, 0.3]] as const) {
      const tuft = part(g.add(new THREE.SphereGeometry(r * k, 14, 10)), toon(white));
      tuft.position.set(s * r * (0.98 - Math.abs(z) * 0.3), r * y, r * z);
      rig.head.add(tuft);
    }
  }
  const nape = part(g.add(new THREE.SphereGeometry(r * 0.62, 18, 12)), toon(white));
  nape.scale.set(1.25, 0.8, 0.6);
  nape.position.set(0, -r * 0.05, -r * 0.8);
  rig.head.add(nape);
  const band = part(g.add(new THREE.TorusGeometry(r * 0.93, r * 0.07, 8, 32)), toon(c.dark), { outline: false });
  band.rotation.x = Math.PI / 2 - 0.12;
  band.position.y = r * 0.48;
  rig.head.add(band);
  for (const s of [-1, 1]) {
    const rim = part(g.add(new THREE.CylinderGeometry(r * 0.24, r * 0.24, r * 0.2, 18)), toon('#6d7482'));
    rim.rotation.x = Math.PI / 2 - 0.45;
    rim.position.set(s * r * 0.3, r * 0.56, r * 0.86);
    rig.head.add(rim);
    const glass = part(g.add(new THREE.CylinderGeometry(r * 0.17, r * 0.17, r * 0.22, 18)), toon(c.accent), { outline: false });
    glass.rotation.copy(rim.rotation);
    glass.position.copy(rim.position);
    rig.head.add(glass);
    // 덥수룩한 흰 눈썹
    const brow = part(g.add(new THREE.CapsuleGeometry(r * 0.09, r * 0.24, 4, 8)), toon(white), { outline: false });
    brow.rotation.z = Math.PI / 2 - s * 0.28;
    brow.position.set(s * r * 0.34, r * 0.22, r * 0.95);
    rig.head.add(brow);
    // 양쪽으로 처진 콧수염
    const mous = part(g.add(new THREE.SphereGeometry(r * 0.24, 14, 10)), toon(white));
    mous.scale.set(1.35, 0.6, 0.6);
    mous.rotation.z = -s * 0.35;
    mous.position.set(s * r * 0.24, -r * 0.36, r * 0.95);
    rig.head.add(mous);
  }
  const nose = part(g.add(new THREE.SphereGeometry(r * 0.17, 14, 10)), toon('#d99a78'));
  nose.position.set(0, -r * 0.18, r * 1.02);
  rig.head.add(nose);
  // 풍성한 흰 수염(풀무 위까지만 내려온다)
  for (const [x, y, z, k] of [[-0.5, -0.42, 0.62, 0.36], [0.5, -0.42, 0.62, 0.36], [-0.26, -0.68, 0.72, 0.4], [0.26, -0.68, 0.72, 0.4], [0, -0.92, 0.72, 0.36]] as const) {
    const lock = part(g.add(new THREE.SphereGeometry(r * k, 16, 12)), toon(white));
    lock.position.set(r * x, r * y, r * z);
    rig.head.add(lock);
  }
  // 두 손으로 안은 풀무: 나무판 두 장 + 주름 가죽 + 쇠 주둥이
  const bellows = new THREE.Group();
  const boards: THREE.Object3D[] = [];
  for (const s of [-1, 1]) {
    const board = part(g.add(new THREE.CylinderGeometry(0.27, 0.27, 0.05, 24)), toon(c.secondary));
    board.scale.z = 1.25;
    board.position.y = s * 0.11;
    bellows.add(board);
    boards.push(board);
  }
  const folds: THREE.Object3D[] = [];
  for (const y of [-0.05, 0.05]) {
    const fold = part(g.add(new THREE.CylinderGeometry(0.23, 0.23, 0.07, 24)), toon('#c0563f'), { outline: false });
    fold.scale.z = 1.25;
    fold.position.y = y;
    bellows.add(fold);
    folds.push(fold);
  }
  const nozzle = part(g.add(new THREE.ConeGeometry(0.09, 0.36, 14)), toon('#6d7482'));
  nozzle.rotation.x = Math.PI / 2;
  nozzle.position.z = 0.46;
  bellows.add(nozzle);
  const glow = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.05, 10, 8)), new THREE.MeshBasicMaterial({ color: c.accent }));
  glow.position.z = 0.62;
  bellows.add(glow);
  bellows.position.set(0, torsoY + 0.02, 0.5);
  rig.body.add(bellows);
  rig.armL.rotation.set(-1.15, 0, 0.35);
  rig.armR.rotation.set(-1.15, 0, -0.35);
  rig.animate = (t) => {
    const k = 0.11 + 0.025 * Math.sin(t * 3);
    boards[0]!.position.y = -k;
    boards[1]!.position.y = k;
  };
  return rig;
}
function buildBeacon(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.56, torsoH: 0.56, torsoD: 0.4, headR: 0.37, headLift: 0.85,
    legR: 0.1, legLen: 0.2, legX: 0.13, armR: 0.09, armLen: 0.29, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: '#e2b33c', skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.32, y: -0.04 });
  // 긴 외투 자락 + 노란 목도리 + 단추
  const coat = part(g.add(new THREE.CylinderGeometry(0.28, 0.4, 0.36, 24)), toon(c.secondary));
  coat.position.y = torsoY - p.torsoH * 0.48;
  rig.body.add(coat);
  const scarf = part(g.add(new THREE.TorusGeometry(0.23, 0.075, 10, 24)), toon(c.accent));
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = torsoY + p.torsoH * 0.5;
  rig.body.add(scarf);
  for (const y of [0.1, -0.06, -0.22]) {
    const b = part(g.add(new THREE.SphereGeometry(0.035, 8, 6)), toon(c.accent), { outline: false });
    b.position.set(0, torsoY + y, p.torsoD / 2 + 0.04 + Math.max(0, -y) * 0.35);
    rig.body.add(b);
  }
  // 등대 모자: 챙 + 줄무늬 탑 + 난간 + 등실 + 지붕
  const brim = part(g.add(new THREE.CylinderGeometry(r * 1.32, r * 1.38, 0.06, 28)), toon(c.secondary));
  brim.position.y = r * 0.5;
  rig.head.add(brim);
  const levels = 3;
  for (let i = 0; i < levels; i++) {
    const r0 = r * (0.86 - i * 0.13);
    const seg = part(g.add(new THREE.CylinderGeometry(r0 - r * 0.1, r0, r * 0.34, 24)), toon(i % 2 ? '#d9483b' : c.primary));
    seg.position.y = r * (0.72 + i * 0.34);
    rig.head.add(seg);
  }
  const deck = part(g.add(new THREE.CylinderGeometry(r * 0.62, r * 0.62, r * 0.09, 22)), toon(c.secondary));
  deck.position.y = r * 1.61;
  rig.head.add(deck);
  const lamp = new THREE.Mesh(g.add(new THREE.CylinderGeometry(r * 0.34, r * 0.34, r * 0.36, 18)), new THREE.MeshBasicMaterial({ color: '#fff3b0' }));
  lamp.position.y = r * 1.82;
  rig.head.add(lamp);
  const roof = part(g.add(new THREE.ConeGeometry(r * 0.5, r * 0.36, 20)), toon('#d9483b'));
  roof.position.y = r * 2.16;
  rig.head.add(roof);
  // 천천히 도는 빛줄기
  const beam = new THREE.Mesh(g.add(new THREE.ConeGeometry(r * 0.34, r * 1.7, 14, 1, true)), new THREE.MeshBasicMaterial({ color: c.accent, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
  beam.rotation.x = -Math.PI / 2;
  beam.position.z = r * 1.05;
  const turn = new THREE.Group();
  turn.position.y = r * 1.82;
  turn.add(beam);
  rig.head.add(turn);
  // 손에 든 등불
  const lantern = new THREE.Group();
  const cage = part(g.add(new THREE.CylinderGeometry(0.1, 0.12, 0.2, 8)), toon('#e2b33c'));
  lantern.add(cage);
  const light = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.085, 12, 10)), new THREE.MeshBasicMaterial({ color: '#fff3b0' }));
  light.position.z = 0.07;
  lantern.add(light);
  const ring = part(g.add(new THREE.TorusGeometry(0.07, 0.016, 6, 16)), toon(c.dark), { outline: false });
  ring.position.y = 0.16;
  lantern.add(ring);
  lantern.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.06, 0.14));
  lantern.rotation.x = 0.9;
  rig.armR.add(lantern);
  rig.armR.rotation.set(-1.0, 0, 0.15);
  rig.animate = (t) => (turn.rotation.y = t * 1.6);
  return rig;
}
function buildCog(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.58, torsoH: 0.56, torsoD: 0.42, headR: 0.37, headLift: 0.85,
    legR: 0.11, legLen: 0.22, legX: 0.14, armR: 0.09, armLen: 0.29, shoeH: 0.15,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: '#f3efe4', shoes: c.dark, skin: c.skin, hands: '#f3efe4' });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.34, y: 0 });
  for (const s of [-1, 1]) {
    const blush = part(g.add(new THREE.SphereGeometry(r * 0.16, 10, 8)), toon(c.accent), { outline: false });
    blush.scale.z = 0.3;
    blush.position.set(s * r * 0.58, -r * 0.28, r * 0.77);
    rig.head.add(blush);
    // 어깨 장식
    const pad = part(g.add(new THREE.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)), toon(c.secondary));
    pad.position.set(s * (p.torsoW / 2 + 0.04), torsoY + p.torsoH * 0.36, 0);
    rig.body.add(pad);
    // 앞섶 단추 두 줄
    for (const y of [0.14, 0, -0.14]) {
      const b = part(g.add(new THREE.SphereGeometry(0.03, 8, 6)), toon(c.secondary), { outline: false });
      b.position.set(s * 0.1, torsoY + y, p.torsoD / 2 + 0.01);
      rig.body.add(b);
    }
  }
  // 원통 군모 + 깃털
  const hat = part(g.add(new THREE.CylinderGeometry(r * 0.88, r * 0.8, r * 0.95, 24)), toon(c.accent));
  hat.position.y = r * 1.06;
  rig.head.add(hat);
  const hatBand = part(g.add(new THREE.CylinderGeometry(r * 0.85, r * 0.85, r * 0.16, 24)), toon(c.secondary), { outline: false });
  hatBand.position.y = r * 0.68;
  rig.head.add(hatBand);
  const visor = part(g.add(new RoundedBoxGeometry(r * 1.1, 0.05, r * 0.5, 2, 0.02)), toon(c.dark));
  visor.position.set(0, r * 0.58, r * 0.92);
  rig.head.add(visor);
  const plume = part(g.add(new THREE.CapsuleGeometry(r * 0.15, r * 0.4, 4, 10)), toon('#f3efe4'));
  plume.position.set(0, r * 1.75, r * 0.5);
  rig.head.add(plume);
  // 등의 태엽 열쇠(천천히 돈다)
  const key = new THREE.Group();
  const shaft = part(g.add(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 10)), toon(c.secondary));
  shaft.rotation.x = Math.PI / 2;
  key.add(shaft);
  for (const s of [-1, 1]) {
    const loop = part(g.add(new THREE.TorusGeometry(0.14, 0.05, 10, 22)), toon(c.secondary));
    loop.position.set(s * 0.17, 0, -0.14);
    key.add(loop);
  }
  key.position.set(0, torsoY + 0.06, -p.torsoD / 2 - 0.12);
  rig.body.add(key);
  // 톱니 발사기
  const gun = new THREE.Group();
  const tube = part(g.add(new THREE.CylinderGeometry(0.085, 0.1, 0.42, 14)), toon(c.dark));
  tube.rotation.x = Math.PI / 2;
  gun.add(tube);
  const gear = new THREE.Group();
  const disc = part(g.add(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 20)), toon(c.secondary));
  gear.add(disc);
  for (let i = 0; i < 8; i++) {
    const tooth = part(g.add(new THREE.BoxGeometry(0.06, 0.06, 0.07)), toon(c.secondary), { outline: false });
    const a = (i * Math.PI) / 4;
    tooth.position.set(Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16);
    tooth.rotation.y = -a;
    gear.add(tooth);
  }
  gear.position.set(0, 0.12, 0.06);
  gun.add(gear);
  gun.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.02, 0.2));
  gun.rotation.x = 0.9;
  rig.armR.add(gun);
  rig.armR.rotation.set(-0.95, 0, 0.15);
  rig.animate = (t) => {
    key.rotation.z = t * 1.4;
    gear.rotation.y = t * 1.8;
  };
  return rig;
}
const BUILDERS: Partial<Record<FighterId, (def: FighterDef, root: THREE.Group, g: GeoBag) => Rig>> = {
  rivet: buildRivet,
  volley: buildVolley,
  boulder: buildBoulder,
  hinako: buildHinako,
  fuse: buildFuse,
  shard: buildShard,
  grizzle: buildGrizzle,
  prism: buildPrism,
  reaper: buildReaper,
  fister: buildFister,
  chainer: buildChainer,
  karia: buildKaria,
  totem: buildTotem,
  orbit: buildOrbit,
  alembic: buildAlembic,
  tuner: buildTuner,
  bastion: buildBastion,
  spark: buildSpark,
  snare: buildSnare,
  velika: buildVelika,
  mite: buildMite,
  arcade: buildArcade,
  cask: buildCask,
  mortar: buildMortar,
  boomer: buildBoomer,
  slugger: buildSlugger,
  dune: buildDune,
  mist: buildMist,
  flint: buildFlint,
  volta: buildVolta,
  parcel: buildParcel,
  tremor: buildTremor,
  kiln: buildKiln,
  bellows: buildBellows,
  beacon: buildBeacon,
  cog: buildCog,
};

/** 캐릭터마다 다른 대기 동작 속도 */
const IDLE: Partial<Record<FighterId, { speed: number; bob: number }>> = {
  rivet: { speed: 2.6, bob: 0.025 },
  volley: { speed: 2.0, bob: 0.018 },
  boulder: { speed: 1.6, bob: 0.03 },
};

/** SNARE 활 당기기 동작(초): 발사는 0 / 0.133 / 0.267초(sim의 0·4·8틱), 이후 내려놓는다 */
const SNARE_DRAW = {
  shots: [0, 0.133, 0.267],
  raise: 0.07,
  release: 0.035,
  redraw: 0.09,
  relaxAfter: 0.2,
  holdUntil: 0.5,
  total: 0.66,
  pull: 0.3,
  armL: { x: -1.3, y: 0, z: 0.3 },
  armR: { x: -0.7, y: 0, z: -0.85 },
};

/** opts.skin: 입힌 스킨 id(src/data/skins.ts). 그 캐릭터의 스킨이면 외형만 바꾼다 */
export function buildFighterModel(def: FighterDef, opts: { shadow?: boolean; skin?: string } = {}): FighterModel {
  const skin = getSkin(opts.skin);
  if (skin && skin.fighterId === def.id) def = { ...def, model: skin.model };
  if (def.model.type === 'glb') return buildGlbFighterModel(def, opts);
  const root = new THREE.Group();
  root.name = `fighter:${def.id}`;
  const g = new GeoBag();
  const builder = BUILDERS[def.id] ?? buildRivet;
  const rig = builder(def, root, g);
  if (opts.shadow !== false) root.add(blobShadow(def.id === 'boulder' || def.id === 'grizzle' || def.id === 'bastion' || def.id === 'cask' || def.id === 'tremor' ? 0.85 : 0.65));

  const baseArmL = rig.armL.rotation.x;
  const baseArmR = rig.armR.rotation.x;
  const idle = IDLE[def.id] ?? { speed: 2.2, bob: 0.02 };
  const phase = Math.random() * Math.PI * 2;
  let celebrateT = -1;
  let moving = false;
  /** 0(서 있음)~1(걷기) 사이를 부드럽게 오간다 */
  let walk = 0;
  let walkPhase = 0;
  let recoil = 0;
  let wallK = 0;
  let wallTarget = 0;
  let swingT = -1;
  let swingKind: 'sweep' | 'kick1' | 'kick2' = 'sweep';
  let preK = -1;
  let headless = false;
  /** MITE: 던지는 팔 동작(초, -1이면 아님) / 머리 돋는 팝 연출(초, -1이면 아님) */
  let throwT = -1;
  let popT = -1;
  // 걸음 속도 ∝ 이동 속도: 기준(2.4칸/초) 이상은 그대로, 느린 파이터(ARCADE 1.38)는 걸음 주기를 늘려 미끄러져 보이지 않게 한다
  const strideK = Math.max(0.55, Math.min(1, def.moveSpeed / 2.4));
  // SNARE: 기본 공격 때 등의 활을 손에 들고 시위를 당긴다(부채꼴 3발 = 0 / 0.133 / 0.267초에 한 발씩 놓는다)
  const baseL = rig.armL.rotation.clone();
  const baseR = rig.armR.rotation.clone();
  let drawT = -1;
  const tmp = new THREE.Vector3();

  return {
    id: def.id,
    root,
    update(t, dt) {
      walk += ((moving ? 1 : 0) - walk) * Math.min(1, dt * 12);
      if (moving) walkPhase += dt * 13 * strideK;
      const stride = Math.sin(walkPhase);
      const s = Math.sin(t * idle.speed + phase);
      rig.body.position.y = rig.bodyBaseY + s * idle.bob * (1 - walk) + Math.abs(stride) * 0.06 * walk;
      rig.body.rotation.x = 0.12 * walk;
      rig.legs[0]!.rotation.x = stride * 0.6 * walk;
      rig.legs[1]!.rotation.x = -stride * 0.6 * walk;
      rig.torso.scale.set(1 + s * 0.012, 1 + s * 0.02, 1 + s * 0.012);
      rig.head.rotation.y = Math.sin(t * 0.55 + phase) * 0.14 * (1 - walk);
      rig.head.rotation.z = Math.sin(t * 0.9 + phase) * 0.04;
      rig.armL.rotation.x = baseArmL + Math.sin(t * idle.speed + phase + 0.8) * 0.05 - stride * 0.25 * walk;
      rig.armR.rotation.x = baseArmR + Math.sin(t * idle.speed + phase + 1.6) * 0.04;

      if (recoil > 0) {
        recoil = Math.max(0, recoil - dt * 6);
        rig.body.position.z = -recoil * 0.12;
        rig.armR.rotation.x = baseArmR - recoil * 0.5;
      } else {
        rig.body.position.z = 0;
      }

      if (rig.bow) {
        const b = rig.bow;
        if (drawT >= 0) drawT += dt;
        const D = SNARE_DRAW;
        if (drawT >= 0 && drawT < D.total) {
          // 팔 올림(빠르게) → 3발 동안 유지 → 내림
          const up = Math.min(1, drawT / D.raise);
          const down = Math.min(1, Math.max(0, (drawT - D.holdUntil) / (D.total - D.holdUntil)));
          const k = (1 - Math.pow(1 - up, 2)) * (1 - down * down);
          // 마지막으로 놓은 발 이후 경과 시간으로 시위를 놓았다 다시 당긴다
          let since = drawT;
          for (const ts of D.shots) if (drawT >= ts) since = drawT - ts;
          const pulled = drawT > D.shots[2]! + D.relaxAfter ? 0 : since < D.release ? 0 : Math.min(1, (since - D.release) / D.redraw);
          rig.armL.rotation.set(THREE.MathUtils.lerp(rig.armL.rotation.x, D.armL.x, k), baseL.y + (D.armL.y - baseL.y) * k, baseL.z + (D.armL.z - baseL.z) * k);
          rig.armR.rotation.set(THREE.MathUtils.lerp(rig.armR.rotation.x, D.armR.x, k), baseR.y + (D.armR.y - baseR.y) * k, baseR.z + (D.armR.z - baseR.z) * k);
          rig.body.rotation.x -= 0.1 * k;
          b.back.visible = false;
          b.held.visible = true;
          // 손에 든 활: 왼손 위치에서 배가 앞(+z)으로 향한다
          rig.armL.updateMatrix();
          tmp.copy(rig.handL.position).applyEuler(rig.armL.rotation).add(rig.armL.position);
          b.held.position.set(tmp.x, tmp.y + 0.02, tmp.z + 0.06);
          b.held.rotation.set(0, -Math.PI / 2, 0);
          b.held.scale.setScalar(0.4 + 0.6 * k);
          b.setPull(D.pull * pulled * k);
        } else {
          if (drawT >= D.total) drawT = -1;
          b.back.visible = true;
          b.held.visible = false;
        }
      }

      rig.animate?.(t);
      if (def.id === 'mite') {
        // 던지기: 팔을 뒤로 젖혔다가(0~0.12초) 앞으로 휙 뿌린다(~0.3초)
        if (throwT >= 0) {
          throwT += dt;
          const k = Math.min(1, throwT / 0.34);
          const a = k < 0.35 ? -2.2 * (k / 0.35) : -2.2 + 3.4 * Math.pow((k - 0.35) / 0.65, 0.6);
          rig.armR.rotation.x = a;
          rig.body.rotation.x += 0.18 * Math.sin(Math.PI * k);
          if (k >= 1) throwT = -1;
        }
        // 머리 팝: 작게 시작해 살짝 커졌다 제 크기로
        if (popT >= 0) {
          popT += dt;
          const k = Math.min(1, popT / 0.35);
          const sc = k < 0.6 ? 1.3 * (k / 0.6) : 1.3 - 0.3 * ((k - 0.6) / 0.4);
          rig.head.scale.setScalar(Math.max(0.05, sc));
          if (k >= 1) {
            popT = -1;
            rig.head.scale.setScalar(1);
          }
        }
        rig.head.visible = !headless;
      }
      if (def.id === 'velika') {
        rig.armL.rotation.z = baseL.z;
        rig.armR.rotation.z = baseR.z;
        rig.legs[1]!.rotation.z = 0;
        rig.legs[0]!.rotation.z = 0;
      }
      // VELIKA: W 선딜(살짝 점프해 발을 젖힘) → 쓸어내림 / 강화 평타 발차기. 발의 칼날로 벤다
      if (def.id === 'velika') {
        if (preK >= 0) {
          const up = Math.min(1, preK / 0.6);
          rig.body.position.y += 0.3 * Math.sin(up * Math.PI * 0.5) * (1 - Math.max(0, preK - 0.85) * 2);
          rig.body.rotation.x -= 0.25 * preK;
          rig.legs[1]!.rotation.x = 0.9 * preK;
          rig.legs[1]!.rotation.z = 0.8 * preK;
          rig.legs[0]!.rotation.x = -0.3 * preK;
          rig.armL.rotation.set(-0.6, 0, -0.9 * preK);
          rig.armR.rotation.set(-0.6, 0, 0.9 * preK);
        }
        if (swingT >= 0) {
          swingT += dt;
          const dur = swingKind === 'kick2' ? 0.3 : swingKind === 'kick1' ? 0.22 : 0.22;
          const k = Math.min(1, swingT / dur);
          const e = 1 - Math.pow(1 - k, 2);
          const arc = Math.sin(Math.PI * Math.min(1, k * 1.15));
          if (swingKind === 'sweep') {
            rig.legs[1]!.rotation.x = -1.35 * arc;
            rig.legs[1]!.rotation.z = THREE.MathUtils.lerp(0.8, -1.0, e);
            rig.body.position.y += 0.22 * (1 - k);
            rig.body.rotation.y = THREE.MathUtils.lerp(0.45, -0.45, e) * (1 - k * 0.4);
          } else {
            const big = swingKind === 'kick2';
            rig.legs[1]!.rotation.x = -(big ? 1.9 : 1.35) * arc;
            rig.legs[1]!.rotation.z = 0;
            rig.body.rotation.x -= (big ? 0.35 : 0.18) * arc;
            if (big) {
              rig.body.position.y += 0.25 * arc;
              rig.body.rotation.y = THREE.MathUtils.lerp(-0.7, 0.2, e);
            }
            rig.armL.rotation.set(-0.5 * arc, 0, -0.6 * arc);
            rig.armR.rotation.set(-0.5 * arc, 0, 0.6 * arc);
          }
          if (k >= 1) {
            swingT = -1;
            rig.body.rotation.y = 0;
          }
        }
      }
      // SLUGGER: 선딜에는 방망이를 뒤로 당기고, 판정 순간 크게 휘두른다
      if (def.id === 'slugger') {
        rig.body.rotation.y = 0;
        if (preK >= 0) {
          const up = Math.min(1, preK / 0.8);
          rig.body.rotation.y = 1.1 * up;
          rig.body.rotation.x -= 0.12 * up;
          rig.armR.rotation.set(-1.3 * up - 0.7 * (1 - up), 0, 0.9 * up);
        }
        if (swingT >= 0) {
          swingT += dt;
          const k = Math.min(1, swingT / 0.3);
          const e = 1 - Math.pow(1 - Math.min(1, k / 0.45), 2);
          const back = Math.max(0, (k - 0.45) / 0.55);
          rig.body.rotation.y = THREE.MathUtils.lerp(1.1, -1.3, e) * (1 - back);
          rig.armR.rotation.set(THREE.MathUtils.lerp(-1.6, -0.7, back), 0, THREE.MathUtils.lerp(0.9, 0.25, e));
          if (k >= 1) swingT = -1;
        }
      }
      // TREMOR: 선딜에는 북채 두 개를 머리 위로 들고, 치는 순간 바닥으로 내리친다(궁극기 동안은 계속 오르내린다)
      if (def.id === 'tremor') {
        if (preK >= 0) {
          const up = Math.min(1, preK / 0.8);
          rig.armL.rotation.set(-0.5 - 2.3 * up, 0, -0.35 + 0.2 * up);
          rig.armR.rotation.set(-0.5 - 2.3 * up, 0, 0.35 - 0.2 * up);
          rig.body.rotation.x -= 0.16 * up;
        } else if (swingT >= 0) {
          swingT += dt;
          const k = Math.min(1, swingT / 0.28);
          const hit = Math.min(1, k / 0.3);
          const back = Math.max(0, (k - 0.3) / 0.7);
          const a = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-2.8, 0.1, hit), -0.5, back);
          rig.armL.rotation.set(a, 0, -0.25);
          rig.armR.rotation.set(a, 0, 0.25);
          rig.body.rotation.x += 0.38 * hit * (1 - back);
          rig.body.position.y -= 0.08 * hit * (1 - back);
          if (k >= 1) swingT = -1;
        } else {
          rig.armL.rotation.z = -0.35;
          rig.armR.rotation.z = 0.35;
        }
      }
      // KILN: 팔을 뒤로 젖혔다가 던진다 / BELLOWS: 풀무를 앞으로 민다
      if (def.id === 'kiln') {
        if (preK >= 0) rig.armR.rotation.x = -0.9 - 1.7 * preK;
        else if (swingT >= 0) {
          swingT += dt;
          const k = Math.min(1, swingT / 0.25);
          rig.armR.rotation.x = k < 0.4 ? THREE.MathUtils.lerp(-2.6, 0.2, k / 0.4) : THREE.MathUtils.lerp(0.2, -0.9, (k - 0.4) / 0.6);
          rig.body.rotation.x += 0.2 * Math.sin(Math.PI * k);
          if (k >= 1) swingT = -1;
        }
      }
      if (def.id === 'bellows') {
        if (preK >= 0) rig.body.rotation.x -= 0.18 * preK;
        else if (swingT >= 0) {
          swingT += dt;
          const k = Math.min(1, swingT / 0.25);
          rig.body.rotation.x += 0.26 * Math.sin(Math.PI * k);
          rig.body.position.z = 0.1 * Math.sin(Math.PI * k);
          if (k >= 1) swingT = -1;
        }
      }
      // 벽에 붙은 포즈
      wallK += (wallTarget - wallK) * Math.min(1, dt * 14);
      if (wallK > 0.01) {
        rig.body.rotation.x += 0.5 * wallK;
        rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -1.9, wallK);
        rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, -1.9, wallK);
        rig.armL.rotation.z = -0.35 * wallK;
        rig.armR.rotation.z = 0.35 * wallK;
        rig.legs[1]!.rotation.x = -1.0 * wallK;
        rig.legs[0]!.rotation.x = 0.15 * wallK;
      }

      if (celebrateT >= 0) {
        celebrateT += dt;
        const d = 0.7;
        const k = Math.min(1, celebrateT / d);
        rig.body.position.y += Math.sin(Math.PI * k) * 0.35;
        rig.body.rotation.y = (1 - Math.pow(1 - k, 3)) * Math.PI * 2;
        if (k >= 1) {
          celebrateT = -1;
          rig.body.rotation.y = 0;
        }
      }
    },
    celebrate() {
      celebrateT = 0;
    },
    setMoving(m) {
      moving = m;
    },
    attack() {
      if (rig.bow) drawT = 0;
      else if (def.id === 'velika') return;
      else if (def.id === 'mite') throwT = 0;
      else if (def.id === 'tremor' || def.id === 'kiln' || def.id === 'bellows') swingT = 0;
      else recoil = 1;
    },
    setWallPose(on) {
      wallTarget = on ? 1 : 0;
    },
    setHeadless(on) {
      headless = on;
      if (on) popT = -1;
    },
    popHead() {
      popT = 0;
      headless = false;
    },
    setSweep(progress) {
      preK = progress === null ? -1 : Math.max(0, Math.min(1, progress));
    },
    swing(kind) {
      swingKind = kind;
      swingT = 0;
    },
    dispose() {
      g.dispose();
      root.removeFromParent();
    },
  };
}
