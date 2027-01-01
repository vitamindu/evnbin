import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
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
  /** KINGER: 손에 든 검(찌를 때 팔과 함께 앞으로 뻗는다) */
  weapon?: THREE.Group;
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

// ───────────────────────── RIVET: 근거리 산탄형 정비공 ─────────────────────────
function buildRivet(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.5, torsoD: 0.42, headR: 0.4, headLift: 0.85,
    legR: 0.12, legLen: 0.16, legX: 0.15, armR: 0.095, armLen: 0.26, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: '#3b2b25', skin: c.skin });
  const r = p.headR;

  addEyes(rig.head, g, r, { size: 0.21, spread: 0.33, y: 0.02 });
  // 웃는 입
  const mouth = part(g.add(new THREE.TorusGeometry(r * 0.13, r * 0.035, 6, 16, Math.PI)), toon(DARK_INK), { outline: false });
  const my = -r * 0.32;
  mouth.position.set(0, my, onSphere(r * 0.98, 0, my));
  mouth.rotation.z = Math.PI;
  rig.head.add(mouth);
  // 작업모: 돔 + 챙
  const cap = part(g.add(new THREE.SphereGeometry(r * 1.05, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.4)), toon(c.secondary));
  cap.rotation.x = -0.18;
  rig.head.add(cap);
  const brim = part(g.add(new RoundedBoxGeometry(r * 1.25, 0.05, r * 0.7, 2, 0.022)), toon(c.secondary));
  brim.position.set(0, r * 0.4, r * 0.82);
  brim.rotation.x = 0.1;
  rig.head.add(brim);
  const badge = part(g.add(new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.03, 16)), toon(c.accent));
  badge.rotation.x = Math.PI / 2 - 0.55;
  badge.position.set(0, r * 0.68, r * 0.76);
  rig.head.add(badge);

  // 멜빵 + 허리띠
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.08, p.torsoD * 1.06, 2, 0.03)), toon(c.dark));
  belt.position.y = rig.torso.position.y - p.torsoH * 0.36;
  rig.body.add(belt);
  for (const sx of [-1, 1]) {
    const strap = part(g.add(new RoundedBoxGeometry(0.08, p.torsoH * 0.9, 0.03, 1, 0.012)), toon(c.secondary), { outline: false });
    strap.position.set(sx * p.torsoW * 0.26, rig.torso.position.y, p.torsoD / 2 + 0.005);
    rig.body.add(strap);
  }

  // 리벳 캐논(오른손)
  rig.armR.rotation.set(-0.5, 0, 0.25);
  rig.armL.rotation.set(-0.35, 0, -0.12);
  const gun = new THREE.Group();
  gun.position.copy(rig.handR.position);
  gun.rotation.set(0.5, 0.7, 0);
  const gunBody = part(g.add(new RoundedBoxGeometry(0.22, 0.22, 0.42, 3, 0.06)), toon(c.secondary));
  gunBody.position.z = 0.08;
  gun.add(gunBody);
  const barrel = part(g.add(new THREE.CylinderGeometry(0.1, 0.13, 0.34, 18)), toon(METAL));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.42;
  gun.add(barrel);
  const muzzle = part(g.add(new THREE.TorusGeometry(0.1, 0.03, 8, 18)), toon('#5b6378'));
  muzzle.position.z = 0.6;
  gun.add(muzzle);
  const drum = part(g.add(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 18)), toon(c.accent));
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0.14, 0.02, 0.1);
  gun.add(drum);
  rig.armR.add(gun);
  return rig;
}

// ───────────────────────── VOLLEY: 원거리 연사형 저격수 ─────────────────────────
function buildVolley(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.5, torsoH: 0.6, torsoD: 0.36, headR: 0.35, headLift: 0.9,
    legR: 0.11, legLen: 0.24, legX: 0.13, armR: 0.085, armLen: 0.3, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: '#1a1a2a', skin: c.skin, hands: '#24304f' });
  const r = p.headR;

  // 허리띠 + 주머니
  const vBelt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.05, 0.08, p.torsoD * 1.08, 2, 0.03)), toon(c.secondary));
  vBelt.position.y = rig.torso.position.y - p.torsoH * 0.38;
  rig.body.add(vBelt);
  for (const sx of [-1, 1]) {
    const pouch = part(g.add(new RoundedBoxGeometry(0.12, 0.12, 0.08, 2, 0.03)), toon(c.accent));
    pouch.position.set(sx * p.torsoW * 0.32, vBelt.position.y - 0.02, p.torsoD * 0.55);
    rig.body.add(pouch);
  }
  // 목도리
  const scarf = part(g.add(new THREE.TorusGeometry(r * 0.62, 0.07, 10, 22)), toon(c.secondary));
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = rig.torso.position.y + p.torsoH / 2 + 0.02;
  rig.body.add(scarf);

  // 머리카락(뒤로 뻗친 뿔 머리)
  const hairMat = toon('#1b2242');
  const hairCap = part(g.add(new THREE.SphereGeometry(r * 1.04, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.45)), hairMat);
  hairCap.rotation.x = -0.35;
  rig.head.add(hairCap);
  const spikeGeo = g.add(new THREE.ConeGeometry(r * 0.32, r * 0.95, 10));
  [
    [0, 0.75, -0.35, -1.0],
    [-0.38, 0.6, -0.4, -1.15],
    [0.38, 0.6, -0.4, -1.15],
  ].forEach(([x, y, z, rx]) => {
    const s = part(spikeGeo, hairMat);
    s.position.set(x * r, y * r, z * r);
    s.rotation.set(rx, 0, -x * 1.2);
    rig.head.add(s);
  });

  // 바이저(눈 대신)
  const visor = part(g.add(new RoundedBoxGeometry(r * 1.75, r * 0.42, r * 0.6, 3, r * 0.15)), toon('#121a36'));
  visor.position.set(0, r * 0.12, r * 0.66);
  rig.head.add(visor);
  const glow = new THREE.Mesh(g.add(new RoundedBoxGeometry(r * 1.45, r * 0.12, 0.02, 1, 0.008)), new THREE.MeshBasicMaterial({ color: c.accent }));
  glow.position.set(0, r * 0.12, r * 0.97);
  rig.head.add(glow);
  // 안테나
  const ant = part(g.add(new THREE.CylinderGeometry(0.015, 0.015, r * 0.9, 6)), toon(METAL));
  ant.position.set(r * 0.92, r * 0.55, -r * 0.1);
  ant.rotation.z = -0.25;
  rig.head.add(ant);
  const antTip = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.05, 10, 8)), new THREE.MeshBasicMaterial({ color: c.accent }));
  antTip.position.set(r * 1.03, r * 1.0, -r * 0.1);
  rig.head.add(antTip);

  // 장총: 가슴 앞에 비스듬히 든다(양손)
  rig.armR.rotation.set(-0.7, 0, -0.45);
  rig.armL.rotation.set(-1.05, 0, 0.75);
  const rifle = new THREE.Group();
  rifle.position.set(0.02, rig.torso.position.y + 0.02, p.torsoD / 2 + 0.17);
  rifle.rotation.set(0.15, 0, 0.75);
  const stock = part(g.add(new RoundedBoxGeometry(0.13, 0.62, 0.11, 2, 0.04)), toon(c.secondary));
  rifle.add(stock);
  const rBarrel = part(g.add(new THREE.CylinderGeometry(0.035, 0.04, 0.55, 10)), toon(METAL));
  rBarrel.position.y = 0.56;
  rifle.add(rBarrel);
  const scope = part(g.add(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 12)), toon('#2b3150'));
  scope.position.set(0, 0.12, 0.1);
  rifle.add(scope);
  const lens = new THREE.Mesh(g.add(new THREE.CircleGeometry(0.035, 12)), new THREE.MeshBasicMaterial({ color: c.accent }));
  lens.rotation.x = -Math.PI / 2;
  lens.position.set(0, 0.245, 0.1);
  rifle.add(lens);
  const muzzle = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.045, 10, 8)), new THREE.MeshBasicMaterial({ color: c.accent }));
  muzzle.position.y = 0.84;
  rifle.add(muzzle);
  rig.body.add(rifle);
  return rig;
}

// ───────────────────────── BOULDER: 근접 탱커 채석장 일꾼 ─────────────────────────
function buildBoulder(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.98, torsoH: 0.74, torsoD: 0.7, headR: 0.3, headLift: 0.62,
    legR: 0.16, legLen: 0.1, legX: 0.24, armR: 0.13, armLen: 0.3, shoeH: 0.15,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: '#4b3b2e', shoes: '#2a2320', skin: c.skin, hands: c.secondary });
  const r = p.headR;

  // 큰 돌 주먹
  rig.handL.scale.setScalar(1.35);
  rig.handR.scale.setScalar(1.35);
  rig.armL.rotation.set(-0.15, 0, -0.32);
  rig.armR.rotation.set(-0.15, 0, 0.32);

  addEyes(rig.head, g, r, { size: 0.19, spread: 0.36, y: 0.02 });
  // 화난 눈썹
  const browGeo = g.add(new RoundedBoxGeometry(r * 0.5, r * 0.13, r * 0.14, 1, r * 0.05));
  for (const sx of [-1, 1]) {
    const brow = part(browGeo, toon(DARK_INK), { outline: false });
    const x = sx * r * 0.34;
    const y = r * 0.3;
    brow.position.set(x, y, onSphere(r * 1.0, x, y));
    brow.rotation.z = sx * -0.38;
    rig.head.add(brow);
  }
  // 안전모
  const hat = part(g.add(new THREE.SphereGeometry(r * 1.08, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.45)), toon(c.accent));
  hat.position.y = r * 0.05;
  rig.head.add(hat);
  const rim = part(g.add(new THREE.CylinderGeometry(r * 1.3, r * 1.3, 0.05, 28)), toon(c.accent));
  rim.position.y = r * 0.22;
  rig.head.add(rim);
  const lamp = new THREE.Mesh(g.add(new THREE.CircleGeometry(r * 0.17, 14)), new THREE.MeshBasicMaterial({ color: '#fff6c8' }));
  lamp.position.set(0, r * 0.6, r * 0.93);
  lamp.rotation.x = -0.6;
  rig.head.add(lamp);

  // 돌 어깨 보호대
  const rockGeo = g.add(new THREE.IcosahedronGeometry(0.26, 0));
  for (const sx of [-1, 1]) {
    const rock = part(rockGeo, toon(c.secondary));
    rock.position.set(sx * (p.torsoW / 2 + 0.02), rig.torso.position.y + p.torsoH * 0.38, 0);
    rock.rotation.set(0.4, sx * 0.6, 0.3);
    rock.scale.set(1.1, 0.85, 1);
    rig.body.add(rock);
  }
  // 허리띠 + 버클
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.03, 0.11, p.torsoD * 1.04, 2, 0.04)), toon('#3a2a1e'));
  belt.position.y = rig.torso.position.y - p.torsoH * 0.34;
  rig.body.add(belt);
  const buckle = part(g.add(new RoundedBoxGeometry(0.16, 0.12, 0.04, 1, 0.02)), toon(c.accent));
  buckle.position.set(0, belt.position.y, p.torsoD * 0.53);
  rig.body.add(buckle);
  return rig;
}

// ───────────────────────── FUSE: 투척형 불꽃놀이 장인(오리지널) ─────────────────────────
function buildFuse(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.56, torsoH: 0.5, torsoD: 0.4, headR: 0.38, headLift: 0.86,
    legR: 0.11, legLen: 0.18, legX: 0.14, armR: 0.09, armLen: 0.26, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: '#2a2238', skin: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.04 });
  // 축제 머리띠 + 매듭 리본
  const band = part(g.add(new THREE.TorusGeometry(r * 0.98, 0.05, 8, 28)), toon(c.accent));
  band.rotation.x = Math.PI / 2 - 0.15;
  band.position.y = r * 0.35;
  rig.head.add(band);
  for (const sx of [-1, 1]) {
    const tail = part(g.add(new RoundedBoxGeometry(0.1, 0.22, 0.04, 1, 0.02)), toon(c.accent));
    tail.position.set(sx * 0.07, r * 0.2, -r * 0.98);
    tail.rotation.set(0.3, 0, sx * 0.5);
    rig.head.add(tail);
  }
  // 둥근 고글(이마 위로 올림)
  for (const sx of [-1, 1]) {
    const lens = part(g.add(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.06, 18)), toon('#7fe4ff'));
    lens.rotation.x = Math.PI / 2 - 0.5;
    lens.position.set(sx * r * 0.3, r * 0.62, r * 0.66);
    rig.head.add(lens);
  }
  // 등에 로켓 통 3개
  const tubeGeo = g.add(new THREE.CylinderGeometry(0.07, 0.07, 0.5, 12));
  const capGeo = g.add(new THREE.ConeGeometry(0.08, 0.14, 12));
  [-0.14, 0, 0.14].forEach((x, i) => {
    const tube = part(tubeGeo, toon(i === 1 ? c.accent : c.primary));
    tube.position.set(x, rig.torso.position.y + 0.12, -p.torsoD / 2 - 0.08);
    rig.body.add(tube);
    const cap = part(capGeo, toon(c.secondary));
    cap.position.set(x, rig.torso.position.y + 0.44, -p.torsoD / 2 - 0.08);
    rig.body.add(cap);
  });
  // 손에 든 폭죽 폭탄(심지에 불꽃)
  rig.armR.rotation.set(-0.7, 0, 0.25);
  const bomb = part(g.add(new THREE.SphereGeometry(0.15, 16, 12)), toon(c.secondary));
  bomb.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.04, 0.12));
  rig.armR.add(bomb);
  const stripe = part(g.add(new THREE.TorusGeometry(0.15, 0.025, 6, 20)), toon(c.accent), { outline: false });
  stripe.position.copy(bomb.position);
  rig.armR.add(stripe);
  const spark = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.05, 8, 6)), new THREE.MeshBasicMaterial({ color: '#fff3a0' }));
  spark.position.copy(bomb.position).add(new THREE.Vector3(0, 0.2, 0));
  rig.armR.add(spark);
  return rig;
}

// ───────────────────────── SHARD: 얼음 수정 아이(오리지널) ─────────────────────────
function buildShard(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.52, torsoH: 0.52, torsoD: 0.42, headR: 0.37, headLift: 0.85,
    legR: 0.11, legLen: 0.18, legX: 0.14, armR: 0.09, armLen: 0.26, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: '#1a2440', skin: c.skin, hands: c.primary });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.22, spread: 0.32, y: 0.0 });
  // 머리 위 얼음 가시(각진 원뿔 5개)
  const spikeGeo = g.add(new THREE.ConeGeometry(r * 0.22, r * 0.85, 5));
  [[0, 1.0, 0, 0], [-0.45, 0.82, 0, 0.5], [0.45, 0.82, 0, -0.5], [-0.25, 0.85, -0.35, 0.3], [0.25, 0.85, -0.35, -0.3]].forEach(([x, y, z, rz]) => {
    const s = part(spikeGeo, toon(c.primary));
    s.position.set(x! * r, y! * r, z! * r);
    s.rotation.set(z! ? -0.4 : 0, 0, rz!);
    rig.head.add(s);
  });
  // 어깨 수정 덩어리
  const crystalGeo = g.add(new THREE.OctahedronGeometry(0.17, 0));
  for (const sx of [-1, 1]) {
    const cr = part(crystalGeo, toon(c.primary));
    cr.position.set(sx * (p.torsoW / 2 + 0.04), rig.torso.position.y + p.torsoH * 0.42, 0);
    cr.scale.set(0.8, 1.4, 0.8);
    cr.rotation.z = sx * -0.4;
    rig.body.add(cr);
  }
  // 가슴의 빛나는 얼음 핵
  const core = new THREE.Mesh(g.add(new THREE.OctahedronGeometry(0.1, 0)), new THREE.MeshBasicMaterial({ color: c.accent }));
  core.position.set(0, rig.torso.position.y + 0.05, p.torsoD / 2 + 0.03);
  rig.body.add(core);
  // 손 위에 떠 있는 얼음 결정
  rig.armR.rotation.set(-0.8, 0, 0.2);
  const orb = part(g.add(new THREE.OctahedronGeometry(0.12, 0)), toon(c.primary));
  orb.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.05, 0.18));
  rig.armR.add(orb);
  return rig;
}

// ───────────────────────── GRIZZLE: 곰 탈 씨름꾼(오리지널) ─────────────────────────
function buildGrizzle(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.78, torsoH: 0.62, torsoD: 0.56, headR: 0.36, headLift: 0.86,
    legR: 0.15, legLen: 0.18, legX: 0.2, armR: 0.14, armLen: 0.3, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.skin, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.primary });
  const r = p.headR;
  // 곰 탈: 머리를 덮는 갈색 반구 + 둥근 귀 + 주둥이
  const hood = part(g.add(new THREE.SphereGeometry(r * 1.06, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55)), toon(c.primary));
  hood.position.y = r * 0.2;
  rig.head.add(hood);
  const earGeo = g.add(new THREE.SphereGeometry(r * 0.3, 14, 10));
  for (const sx of [-1, 1]) {
    const ear = part(earGeo, toon(c.primary));
    ear.position.set(sx * r * 0.72, r * 0.8, -r * 0.05);
    ear.scale.set(1, 1, 0.6);
    rig.head.add(ear);
    const inner = part(g.add(new THREE.SphereGeometry(r * 0.16, 10, 8)), toon(c.secondary), { outline: false });
    inner.position.set(sx * r * 0.72, r * 0.8, r * 0.1);
    inner.scale.set(1, 1, 0.4);
    rig.head.add(inner);
  }
  const snout = part(g.add(new THREE.SphereGeometry(r * 0.32, 14, 10)), toon('#c99566'));
  snout.position.set(0, r * 0.62, r * 0.78);
  snout.scale.set(1, 0.7, 0.8);
  rig.head.add(snout);
  const nose = part(g.add(new THREE.SphereGeometry(r * 0.1, 10, 8)), toon(c.dark), { outline: false });
  nose.position.set(0, r * 0.68, r * 1.02);
  rig.head.add(nose);
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.3, y: -0.05 });
  // 씨름 샅바(허리띠)
  const belt = part(g.add(new THREE.TorusGeometry(p.torsoW * 0.5, 0.07, 8, 24)), toon(c.secondary));
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1, p.torsoD / p.torsoW, 1);
  belt.position.y = rig.torso.position.y - p.torsoH * 0.38;
  rig.body.add(belt);
  // 큰 곰 장갑(발톱 3개씩)
  const clawGeo = g.add(new THREE.ConeGeometry(0.035, 0.11, 6));
  for (const arm of [rig.armL, rig.armR]) {
    const hand = arm === rig.armL ? rig.handL : rig.handR;
    hand.scale.setScalar(1.35);
    [-0.06, 0, 0.06].forEach((x) => {
      const claw = part(clawGeo, toon(c.accent), { outline: false });
      claw.position.copy(hand.position).add(new THREE.Vector3(x, -0.02, 0.15));
      claw.rotation.x = Math.PI / 2;
      arm.add(claw);
    });
  }
  return rig;
}

// ───────────────────────── PRISM: 거울 갑옷 빛 곡예사(오리지널) ─────────────────────────
function buildPrism(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.5, torsoH: 0.5, torsoD: 0.38, headR: 0.36, headLift: 0.84,
    legR: 0.1, legLen: 0.2, legX: 0.13, armR: 0.085, armLen: 0.27, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: c.primary, skin: c.skin, hands: c.secondary });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.21, spread: 0.3, y: 0.0 });
  // 보라색 단발 + 이마의 작은 프리즘
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.04, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5)), toon(c.primary));
  hair.position.y = r * 0.12;
  hair.rotation.x = -0.2;
  rig.head.add(hair);
  const gem = new THREE.Mesh(g.add(new THREE.OctahedronGeometry(r * 0.16, 0)), new THREE.MeshBasicMaterial({ color: c.accent }));
  gem.position.set(0, r * 0.62, r * 0.86);
  gem.scale.set(0.8, 1.2, 0.6);
  rig.head.add(gem);
  // 가슴·어깨의 거울 판(각진 판)
  const plateGeo = g.add(new THREE.BoxGeometry(0.2, 0.04, 0.2));
  for (const sx of [-1, 1]) {
    const plate = part(plateGeo, toon('#e3ecff'));
    plate.position.set(sx * (p.torsoW / 2 + 0.02), rig.torso.position.y + p.torsoH * 0.45, 0);
    plate.rotation.z = sx * -0.45;
    rig.body.add(plate);
  }
  const chest = part(g.add(new THREE.OctahedronGeometry(0.11, 0)), toon(c.accent));
  chest.position.set(0, rig.torso.position.y + 0.04, p.torsoD / 2 + 0.03);
  chest.scale.set(1, 1.3, 0.5);
  rig.body.add(chest);
  // 손에 든 거울 원반(빛 구슬을 튕겨 쏜다)
  rig.armR.rotation.set(-0.75, 0, 0.2);
  const disc = part(g.add(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 6)), toon('#e3ecff'));
  disc.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0, 0.14));
  disc.rotation.x = Math.PI / 2;
  rig.armR.add(disc);
  const orb = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.06, 10, 8)), new THREE.MeshBasicMaterial({ color: c.accent }));
  orb.position.copy(disc.position).add(new THREE.Vector3(0, 0, 0.05));
  rig.armR.add(orb);
  return rig;
}

// ───────────────────────── HINAKO: 벚꽃 저격수(기본 외형, 오리지널) ─────────────────────────
function buildHinako(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.46, torsoH: 0.56, torsoD: 0.36, headR: 0.36, headLift: 0.88,
    legR: 0.1, legLen: 0.24, legX: 0.12, armR: 0.08, armLen: 0.3, shoeH: 0.11,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.21, spread: 0.3, y: -0.02 });
  // 흰 긴 머리: 윗머리 + 양옆으로 내려오는 머리 + 등까지 내려오는 뒷머리
  const HAIR = '#f4f1fa';
  const hairMat = toon(HAIR);
  const top = part(g.add(new THREE.SphereGeometry(r * 1.05, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.42)), hairMat);
  top.rotation.x = -0.4;
  rig.head.add(top);
  const sideGeo = g.add(new RoundedBoxGeometry(r * 0.34, r * 1.5, r * 0.5, 2, 0.08));
  for (const sx of [-1, 1]) {
    const side = part(sideGeo, hairMat);
    side.position.set(sx * r * 0.9, -r * 0.25, -r * 0.05);
    side.rotation.z = sx * 0.08;
    rig.head.add(side);
  }
  const back = part(g.add(new RoundedBoxGeometry(r * 1.8, r * 2.2, r * 0.5, 3, 0.14)), hairMat);
  back.position.set(0, -r * 0.5, -r * 0.7);
  rig.head.add(back);
  // 벚꽃 머리핀(꽃잎 5장)
  const petalGeo = g.add(new THREE.SphereGeometry(0.055, 8, 6));
  const pin = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const petal = part(petalGeo, toon(c.accent), { outline: false });
    petal.position.set(Math.cos(a) * 0.06, Math.sin(a) * 0.06, 0);
    petal.scale.set(1, 1, 0.4);
    pin.add(petal);
  }
  const heart = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.03, 8, 6)), new THREE.MeshBasicMaterial({ color: '#ffd23f' }));
  pin.add(heart);
  pin.position.set(-r * 0.72, r * 0.6, r * 0.45);
  pin.rotation.y = -0.9;
  rig.head.add(pin);
  // 기모노풍 깃(V자) + 허리띠 + 매듭
  for (const sx of [-1, 1]) {
    const collar = part(g.add(new RoundedBoxGeometry(0.07, p.torsoH * 0.75, 0.03, 1, 0.012)), toon(c.accent), { outline: false });
    collar.position.set(sx * 0.07, rig.torso.position.y + p.torsoH * 0.08, p.torsoD / 2 + 0.006);
    collar.rotation.z = sx * 0.35;
    rig.body.add(collar);
  }
  const obi = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.06, 0.12, p.torsoD * 1.08, 2, 0.04)), toon(c.secondary));
  obi.position.y = rig.torso.position.y - p.torsoH * 0.2;
  rig.body.add(obi);
  const bow = part(g.add(new RoundedBoxGeometry(0.26, 0.12, 0.08, 2, 0.04)), toon(c.accent));
  bow.position.set(0, rig.torso.position.y - p.torsoH * 0.2, -p.torsoD / 2 - 0.06);
  rig.body.add(bow);
  // 긴 저격총: 몸 앞에 비스듬히 든다
  rig.armR.rotation.set(-1.05, 0, -0.75);
  rig.armL.rotation.set(-0.7, 0, 0.45);
  const rifle = new THREE.Group();
  rifle.position.set(-0.02, rig.torso.position.y + 0.02, p.torsoD / 2 + 0.17);
  rifle.rotation.set(0.15, 0, -0.75);
  const stock = part(g.add(new RoundedBoxGeometry(0.12, 0.5, 0.1, 2, 0.04)), toon(c.dark));
  rifle.add(stock);
  const barrel = part(g.add(new THREE.CylinderGeometry(0.03, 0.035, 0.75, 10)), toon(METAL));
  barrel.position.y = 0.6;
  rifle.add(barrel);
  const scope = part(g.add(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 12)), toon(c.secondary));
  scope.position.set(0, 0.14, 0.09);
  rifle.add(scope);
  const lens = new THREE.Mesh(g.add(new THREE.CircleGeometry(0.035, 12)), new THREE.MeshBasicMaterial({ color: '#7fe4ff' }));
  lens.rotation.x = -Math.PI / 2;
  lens.position.set(0, 0.265, 0.09);
  rifle.add(lens);
  const charm = part(petalGeo, toon(c.accent), { outline: false });
  charm.position.set(0.08, -0.1, 0);
  rifle.add(charm);
  rig.body.add(rifle);
  return rig;
}

// ───────────────────────── REAPER: 밤의 장의사(오리지널 임시 모델) ─────────────────────────
function buildReaper(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.42, torsoH: 0.62, torsoD: 0.34, headR: 0.32, headLift: 0.9,
    legR: 0.09, legLen: 0.26, legX: 0.11, armR: 0.075, armLen: 0.34, shoeH: 0.1,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.dark, skin: c.skin, hands: c.secondary });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.3, y: 0.02 });
  // 뾰족한 두건
  const hood = part(g.add(new THREE.ConeGeometry(r * 1.15, r * 2.1, 18, 1, true)), toon(c.primary));
  hood.position.set(0, r * 0.55, -r * 0.12);
  hood.rotation.x = -0.18;
  rig.head.add(hood);
  // 긴 망토 자락
  const cape = part(g.add(new THREE.ConeGeometry(p.torsoW * 0.95, p.torsoH * 1.25, 16, 1, true)), toon(c.dark));
  cape.position.set(0, rig.torso.position.y - 0.04, -0.06);
  rig.body.add(cape);
  // 초승달 낫(빛나는 날)
  rig.armR.rotation.set(-0.6, 0, 0.15);
  const pole = part(g.add(new THREE.CylinderGeometry(0.025, 0.025, 0.9, 8)), toon(METAL));
  pole.position.copy(rig.handR.position);
  rig.armR.add(pole);
  const blade = new THREE.Mesh(g.add(new THREE.TorusGeometry(0.22, 0.035, 6, 18, Math.PI * 0.9)), new THREE.MeshBasicMaterial({ color: c.accent }));
  blade.position.set(rig.handR.position.x, rig.handR.position.y + 0.42, 0.12);
  blade.rotation.y = Math.PI / 2;
  rig.armR.add(blade);
  return rig;
}

// ───────────────────────── FISTER: 거리 싸움꾼(오리지널 임시 모델) ─────────────────────────
function buildFister(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.46, torsoH: 0.5, torsoD: 0.36, headR: 0.33, headLift: 0.88,
    legR: 0.1, legLen: 0.24, legX: 0.12, armR: 0.085, armLen: 0.28, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.secondary });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: 0.0 });
  // 이마 띠
  const band = part(g.add(new THREE.TorusGeometry(r * 0.98, r * 0.09, 8, 28)), toon(c.secondary), { outline: false });
  band.rotation.x = Math.PI / 2;
  band.position.y = r * 0.42;
  rig.head.add(band);
  // 큰 권투 장갑
  const glove = g.add(new THREE.SphereGeometry(p.armR * 2.1, 16, 12));
  for (const hand of [rig.handL, rig.handR]) {
    const gl = part(glove, toon(c.secondary));
    gl.position.copy(hand.position);
    gl.scale.set(1, 0.9, 1.15);
    hand.parent!.add(gl);
  }
  rig.armL.rotation.x = -0.9;
  rig.armR.rotation.x = -0.9;
  return rig;
}

// ───────────────────────── CHAINER: 족쇄를 끊고 탈출한 도주범 ─────────────────────────
function buildChainer(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.48, torsoH: 0.56, torsoD: 0.34, headR: 0.32, headLift: 0.9,
    legR: 0.095, legLen: 0.27, legX: 0.12, armR: 0.085, armLen: 0.31, shoeH: 0.11,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.secondary });
  addEyes(rig.head, g, p.headR, { size: 0.19, spread: 0.3, y: 0.02 });
  // 해진 죄수 조끼와 팔목의 부러진 족쇄
  const stripe = part(g.add(new RoundedBoxGeometry(p.torsoW * 0.76, 0.11, 0.035, 3, 0.025)), toon(c.accent), { outline: false });
  stripe.position.set(0, rig.torso.position.y + 0.08, p.torsoD / 2 + 0.025);
  rig.body.add(stripe);
  for (const hand of [rig.handL, rig.handR]) {
    const cuff = part(g.add(new THREE.TorusGeometry(0.105, 0.045, 8, 18)), toon(c.secondary));
    cuff.rotation.x = Math.PI / 2;
    cuff.position.copy(hand.position);
    hand.parent!.add(cuff);
  }
  // 끊어진 사슬 끝을 몸 앞에 드리운다
  const link = part(g.add(new THREE.TorusGeometry(0.075, 0.025, 6, 12)), toon('#c3c7ce'));
  link.position.set(0.15, rig.torso.position.y - 0.22, p.torsoD / 2 + 0.06);
  link.rotation.set(0.4, 0.3, 0.5);
  rig.body.add(link);
  const loose = part(g.add(new THREE.TorusGeometry(0.065, 0.022, 6, 12)), toon('#c3c7ce'));
  loose.position.set(0.24, rig.torso.position.y - 0.33, p.torsoD / 2 + 0.055);
  loose.rotation.set(-0.45, 0.2, -0.7);
  rig.body.add(loose);
  rig.armL.rotation.x = -0.35;
  rig.armR.rotation.x = -0.75;
  return rig;
}

// ───────────────────────── KARIA: 절대왕권의 여왕(오리지널 임시 모델) ─────────────────────────
function buildKaria(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.4, torsoH: 0.58, torsoD: 0.3, headR: 0.3, headLift: 0.9,
    legR: 0.08, legLen: 0.4, legX: 0.1, armR: 0.068, armLen: 0.32, shoeH: 0.1,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: c.secondary });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.3, y: 0.0 });
  // 머리카락: 위·뒤를 덮는 어두운 보라 모자 모양(이마와 눈은 드러난다)
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.07, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.53)), toon(c.dark));
  hair.rotation.x = -0.58;
  rig.head.add(hair);
  // 금색 왕관: 띠 + 원뿔 5개(앞쪽 가운데가 가장 크다) + 하늘색 보석
  const crown = new THREE.Group();
  const gold = toon(c.secondary);
  const band = part(g.add(new THREE.TorusGeometry(r * 0.66, r * 0.07, 6, 24)), gold, { outline: false });
  band.rotation.x = Math.PI / 2;
  crown.add(band);
  const spikeBig = g.add(new THREE.ConeGeometry(r * 0.19, r * 0.7, 8));
  const spike = g.add(new THREE.ConeGeometry(r * 0.15, r * 0.52, 8));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 2; // i=0이 정면(+z)
    const big = i === 0;
    const s = part(big ? spikeBig : spike, gold, { outline: false });
    s.position.set(Math.cos(a) * r * 0.66, (big ? r * 0.35 : r * 0.26) + r * 0.04, Math.sin(a) * r * 0.66);
    s.rotation.set(Math.sin(a) * 0.16, 0, -Math.cos(a) * 0.16);
    crown.add(s);
  }
  const gem = part(g.add(new THREE.SphereGeometry(r * 0.09, 10, 8)), toon(c.accent), { outline: false });
  gem.position.set(0, 0, r * 0.7);
  crown.add(gem);
  crown.position.set(0, r * 0.72, r * 0.1);
  crown.rotation.x = -0.14;
  rig.head.add(crown);
  // 열린 원뿔 망토: 앞이 터진 원뿔을 목에서 뒤로 늘어뜨린다 + 금색 밑단
  const capeH = 0.78;
  const capeR = 0.46;
  // 위에서 내려다보면 망토가 몸을 가리므로 어두운 보라가 아니라 주색과 어두운 색의 중간색(눈에 띄게)
  const capeColor = `#${new THREE.Color(c.primary).lerp(new THREE.Color(c.dark), 0.4).getHexString()}`;
  const capeMat = g.mat(new THREE.MeshToonMaterial({ color: capeColor, gradientMap: toon(c.dark).gradientMap, side: THREE.DoubleSide }));
  const capeGeo = g.add(new THREE.ConeGeometry(capeR, capeH, 28, 1, true, Math.PI * 0.275, Math.PI * 1.45));
  const cape = new THREE.Mesh(capeGeo, capeMat);
  cape.position.set(0, torsoTop - capeH / 2 + 0.02, -0.05);
  cape.rotation.x = 0.14;
  const hem = part(g.add(new THREE.TorusGeometry(capeR, 0.02, 6, 32, Math.PI * 1.45).rotateZ(Math.PI * 0.775).rotateX(Math.PI / 2)), gold, { outline: false });
  hem.position.y = -capeH / 2;
  cape.add(hem);
  rig.body.add(cape);
  // 허리띠 + 어깨 장식(금색)
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.06, 0.07, p.torsoD * 1.1, 2, 0.03)), gold, { outline: false });
  belt.position.y = torsoY - p.torsoH * 0.3;
  rig.body.add(belt);
  const padGeo = g.add(new THREE.SphereGeometry(p.armR * 1.45, 12, 8));
  for (const sx of [-1, 1]) {
    const pad = part(padGeo, gold, { outline: false });
    pad.position.set(sx * (p.torsoW / 2 + p.armR * 0.75), torsoTop - p.armR * 0.6, 0);
    rig.body.add(pad);
  }
  // 허리 옆의 훌라후프 무기: 속이 빈 금색 고리(가운데가 뚫려 보인다)
  const hoop = part(g.add(new THREE.TorusGeometry(0.25, 0.034, 8, 28)), gold);
  hoop.position.set(p.torsoW / 2 + 0.2, belt.position.y - 0.1, 0.02);
  hoop.rotation.set(0.15, Math.PI / 2, 0.25);
  rig.body.add(hoop);
  rig.armR.rotation.z = 0.12;
  return rig;
}

// ───────────────────────── TOTEM / ORBIT / ALEMBIC: 오리지널 도형 모델(§10 방식) ─────────────────────────
const mix = (a: string, b: string, k: number) => `#${new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString()}`;

/** 빛나는(조명 안 받는) 재질. 모델 전용이라 GeoBag이 정리한다 */
function glowMat(g: GeoBag, color: string, opacity = 1) {
  return g.mat(new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }));
}

/** 플라스크(둥근 병 + 목 + 마개). 액체는 안 받는 빛, 유리는 반투명. 원점이 병 몸통 중심, 위가 +y */
function makeFlask(g: GeoBag, size: number, liquid: string, cork: string): THREE.Group {
  const f = new THREE.Group();
  const glass = g.mat(new THREE.MeshToonMaterial({ color: '#dff6ff', transparent: true, opacity: 0.55, depthWrite: false }));
  const body = new THREE.Mesh(g.add(new THREE.SphereGeometry(size, 18, 14)), glass);
  const neck = new THREE.Mesh(g.add(new THREE.CylinderGeometry(size * 0.3, size * 0.34, size * 0.9, 12)), glass);
  neck.position.y = size * 1.05;
  const fill = new THREE.Mesh(g.add(new THREE.SphereGeometry(size * 0.84, 16, 12, 0, Math.PI * 2, Math.PI * 0.32, Math.PI * 0.68)), glowMat(g, liquid));
  const plug = part(g.add(new THREE.CylinderGeometry(size * 0.28, size * 0.22, size * 0.32, 10)), toon(cork), { outline: false });
  plug.position.y = size * 1.62;
  const rim = part(g.add(new THREE.TorusGeometry(size * 0.33, size * 0.07, 6, 12)), toon('#c9d6dc'), { outline: false });
  rim.rotation.x = Math.PI / 2;
  rim.position.y = size * 1.5;
  f.add(body, neck, fill, plug, rim);
  return f;
}

function buildTotem(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.6, torsoH: 0.54, torsoD: 0.44, headR: 0.38, headLift: 0.86,
    legR: 0.12, legLen: 0.2, legX: 0.15, armR: 0.1, armLen: 0.28, shoeH: 0.12,
  };
  const wood = c.secondary;
  const barkDark = mix(wood, '#000000', 0.35);
  const mossDark = mix(c.primary, c.dark, 0.5);
  const rig = buildHumanoid(root, g, p, { top: mix(wood, c.primary, 0.25), legs: mossDark, shoes: barkDark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;

  // 토템 가면: 얼굴 앞을 덮는 나무 판. 파인 눈구멍 안에서 이끼빛 눈이 빛난다
  const mask = part(g.add(new RoundedBoxGeometry(r * 1.32, r * 1.34, 0.16, 3, 0.07)), toon(wood));
  mask.position.set(0, -r * 0.02, r * 0.86);
  mask.rotation.x = -0.06;
  rig.head.add(mask);
  const browGeo = g.add(new RoundedBoxGeometry(r * 1.4, r * 0.2, 0.2, 2, 0.05));
  const brow = part(browGeo, toon(barkDark), { outline: false });
  brow.position.set(0, r * 0.28, r * 0.9);
  rig.head.add(brow);
  const eyeGeo = g.add(new THREE.CapsuleGeometry(r * 0.09, r * 0.2, 4, 8));
  for (const sx of [-1, 1]) {
    const socket = part(g.add(new THREE.SphereGeometry(r * 0.2, 12, 10)), toon('#12150c'), { outline: false });
    socket.scale.set(1, 0.9, 0.5);
    socket.position.set(sx * r * 0.3, r * 0.06, r * 0.93);
    rig.head.add(socket);
    const eye = new THREE.Mesh(eyeGeo, glowMat(g, c.accent));
    eye.rotation.z = Math.PI / 2 - sx * 0.2;
    eye.position.set(sx * r * 0.3, r * 0.06, r * 0.99);
    rig.head.add(eye);
  }
  // 코 기둥 + 입 홈 + 작은 엄니
  const nose = part(g.add(new RoundedBoxGeometry(r * 0.2, r * 0.5, 0.14, 2, 0.04)), toon(barkDark), { outline: false });
  nose.position.set(0, -r * 0.14, r * 0.98);
  rig.head.add(nose);
  const mouth = part(g.add(new RoundedBoxGeometry(r * 0.62, r * 0.12, 0.1, 2, 0.03)), toon('#12150c'), { outline: false });
  mouth.position.set(0, -r * 0.46, r * 0.95);
  rig.head.add(mouth);
  for (const sx of [-1, 1]) {
    const tusk = part(g.add(new THREE.ConeGeometry(r * 0.07, r * 0.2, 6)), toon('#f1e8c8'), { outline: false });
    tusk.position.set(sx * r * 0.2, -r * 0.4, r * 0.98);
    tusk.rotation.x = Math.PI;
    rig.head.add(tusk);
  }
  // 이끼 모자 + 나뭇가지 뿔 + 풀잎
  const moss = part(g.add(new THREE.SphereGeometry(r * 1.06, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.46)), toon(c.primary));
  moss.position.y = r * 0.12;
  moss.rotation.x = -0.12;
  rig.head.add(moss);
  const tuftGeo = g.add(new THREE.SphereGeometry(r * 0.22, 10, 8));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const tuft = part(tuftGeo, toon(i % 2 ? c.accent : mix(c.primary, c.accent, 0.5)), { outline: false });
    tuft.position.set(Math.cos(a) * r * 0.62, r * (0.78 + (i % 3) * 0.06), Math.sin(a) * r * 0.62 - r * 0.08);
    rig.head.add(tuft);
  }
  for (const sx of [-1, 1]) {
    const antler = new THREE.Group();
    const main = part(g.add(new THREE.CylinderGeometry(r * 0.05, r * 0.08, r * 0.95, 6)), toon(barkDark), { outline: false });
    main.position.y = r * 0.42;
    const twig = part(g.add(new THREE.CylinderGeometry(r * 0.03, r * 0.05, r * 0.5, 6)), toon(barkDark), { outline: false });
    twig.position.set(sx * r * 0.18, r * 0.62, 0);
    twig.rotation.z = -sx * 0.9;
    const leaf = part(g.add(new THREE.ConeGeometry(r * 0.1, r * 0.26, 6)), toon(c.accent), { outline: false });
    leaf.position.set(0, r * 0.98, 0);
    antler.add(main, twig, leaf);
    antler.position.set(sx * r * 0.62, r * 0.7, -r * 0.1);
    antler.rotation.z = -sx * 0.5;
    rig.head.add(antler);
  }
  // 이끼 망토: 목에서 등으로 늘어지는 열린 원뿔 + 이끼 뭉치 어깨 + 밑단 잎사귀
  const capeH = 0.7;
  const capeR = 0.5;
  const capeMat = g.mat(new THREE.MeshToonMaterial({ color: mossDark, gradientMap: toon(c.dark).gradientMap, side: THREE.DoubleSide }));
  const cape = new THREE.Mesh(g.add(new THREE.ConeGeometry(capeR, capeH, 24, 1, true, Math.PI * 0.28, Math.PI * 1.44)), capeMat);
  cape.position.set(0, torsoTop - capeH / 2 + 0.02, -0.06);
  cape.rotation.x = 0.12;
  rig.body.add(cape);
  const leafGeo = g.add(new THREE.ConeGeometry(0.05, 0.15, 5));
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * 0.28 + (i / 8) * Math.PI * 1.44 + Math.PI / 2; // 열린 쪽(앞)을 피해 뒤쪽에만
    const lf = part(leafGeo, toon(i % 2 ? c.primary : mix(c.primary, c.accent, 0.4)), { outline: false });
    lf.position.set(Math.cos(a) * capeR * 0.98, -capeH / 2 - 0.02, Math.sin(a) * capeR * 0.98);
    lf.rotation.x = Math.PI;
    cape.add(lf);
  }
  for (const sx of [-1, 1]) {
    const pad = part(g.add(new THREE.SphereGeometry(p.armR * 1.9, 14, 10)), toon(c.primary));
    pad.scale.set(1, 0.8, 1);
    pad.position.set(sx * (p.torsoW / 2 + p.armR * 0.7), torsoTop - p.armR * 0.3, 0);
    rig.body.add(pad);
    const tuft = part(g.add(new THREE.SphereGeometry(p.armR * 0.9, 10, 8)), toon(c.accent), { outline: false });
    tuft.position.set(sx * (p.torsoW / 2 + p.armR * 0.9), torsoTop + p.armR * 0.7, 0.02);
    rig.body.add(tuft);
  }
  // 덩굴 허리띠 + 매달린 작은 토템 부적
  const belt = part(g.add(new THREE.TorusGeometry(p.torsoW * 0.5, 0.04, 6, 20)), toon(c.primary), { outline: false });
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1, p.torsoD / p.torsoW + 0.06, 1);
  belt.position.y = torsoY - p.torsoH * 0.34;
  rig.body.add(belt);
  const charm = part(g.add(new RoundedBoxGeometry(0.1, 0.16, 0.06, 2, 0.02)), toon(wood), { outline: false });
  charm.position.set(0.12, belt.position.y - 0.1, p.torsoD / 2 + 0.05);
  rig.body.add(charm);
  const charmEye = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.02, 6, 6)), glowMat(g, c.accent));
  charmEye.position.set(0.12, belt.position.y - 0.08, p.torsoD / 2 + 0.085);
  rig.body.add(charmEye);
  // 나무 지팡이: 오른손에 쥔 구불구불한 막대 + 끝의 이끼 구슬(빛남)
  const staff = new THREE.Group();
  const shaft = part(g.add(new THREE.CylinderGeometry(0.035, 0.05, 1.5, 8)), toon(barkDark), { outline: false });
  shaft.position.y = 0.38;
  const knot = part(g.add(new THREE.TorusGeometry(0.12, 0.035, 6, 14)), toon(barkDark), { outline: false });
  knot.position.y = 1.18;
  const orb = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.075, 12, 10)), glowMat(g, c.accent));
  orb.position.y = 1.18;
  const lump = part(g.add(new THREE.SphereGeometry(0.09, 8, 6)), toon(c.primary), { outline: false });
  lump.position.set(0.04, 0.55, 0.03);
  staff.add(shaft, knot, orb, lump);
  staff.position.copy(rig.handR.position);
  staff.rotation.x = 0.55; // 팔을 들어 올린 만큼 되돌려 곧게 세운다
  rig.armR.add(staff);
  rig.armR.rotation.x = -0.55;
  rig.armR.rotation.z = 0.08;
  return rig;
}

function buildOrbit(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.5, torsoH: 0.52, torsoD: 0.38, headR: 0.37, headLift: 0.85,
    legR: 0.1, legLen: 0.24, legX: 0.13, armR: 0.09, armLen: 0.27, shoeH: 0.12,
  };
  // 회색·청록 관측복: 데이터 팔레트(파랑·흰색·주황)의 주황은 경고등·띠로만 쓴다
  const suit = '#5c7f88';
  const suitDark = '#3a4a55';
  const panel = c.secondary;
  const rig = buildHumanoid(root, g, p, { top: suit, legs: suitDark, shoes: '#262d38', skin: c.skin, hands: '#2f3a46' });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.06 });
  // 헬멧 모자 + 주황 띠 + 이마 센서
  const cap = part(g.add(new THREE.SphereGeometry(r * 1.07, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.46)), toon(panel));
  cap.rotation.x = -0.16;
  rig.head.add(cap);
  const stripe = part(g.add(new THREE.TorusGeometry(r * 0.9, r * 0.05, 6, 24, Math.PI)), toon(c.accent), { outline: false });
  stripe.rotation.set(Math.PI / 2 - 0.2, 0, Math.PI / 2);
  stripe.position.set(0, r * 0.3, r * 0.04);
  stripe.scale.z = 1.0;
  rig.head.add(stripe);
  // 고글: 청록 렌즈 두 개(반투명이라 눈이 비친다) + 어두운 테 + 머리띠
  const lensMat = glowMat(g, '#7ff0e6', 0.5);
  for (const sx of [-1, 1]) {
    const x = sx * r * 0.34;
    const y = -r * 0.04;
    const z = onSphere(r * 1.02, x, y);
    const rim = part(g.add(new THREE.TorusGeometry(r * 0.25, r * 0.07, 8, 18)), toon('#1f2733'), { outline: false });
    rim.position.set(x, y, z);
    rim.lookAt(x * 3, y * 3, z * 3);
    rig.head.add(rim);
    const lens = new THREE.Mesh(g.add(new THREE.CircleGeometry(r * 0.25, 18)), lensMat);
    lens.position.set(x * 1.01, y, z + 0.012);
    lens.lookAt(x * 3, y * 3, z * 3);
    rig.head.add(lens);
  }
  const bridge = part(g.add(new THREE.CylinderGeometry(r * 0.05, r * 0.05, r * 0.3, 6)), toon('#1f2733'), { outline: false });
  bridge.rotation.z = Math.PI / 2;
  bridge.position.set(0, -r * 0.04, r * 1.01);
  rig.head.add(bridge);
  const band = part(g.add(new THREE.TorusGeometry(r * 1.0, r * 0.06, 6, 28)), toon('#1f2733'), { outline: false });
  band.rotation.x = Math.PI / 2;
  band.position.y = -r * 0.04;
  rig.head.add(band);
  // 헤드셋 안테나 한 가닥
  const mic = part(g.add(new THREE.CylinderGeometry(r * 0.025, r * 0.025, r * 0.7, 6)), toon('#c9d3de'), { outline: false });
  mic.position.set(-r * 1.0, r * 0.52, 0);
  mic.rotation.z = 0.12;
  rig.head.add(mic);
  const micTip = new THREE.Mesh(g.add(new THREE.SphereGeometry(r * 0.07, 8, 6)), glowMat(g, c.accent));
  micTip.position.set(-r * 1.04, r * 0.9, 0);
  rig.head.add(micTip);
  // 안테나 배낭: 상자 + 위성 접시 + 긴 안테나(끝의 주황 불빛)
  const pack = part(g.add(new RoundedBoxGeometry(0.42, 0.46, 0.2, 3, 0.05)), toon(panel));
  pack.position.set(0, torsoY + 0.02, -p.torsoD / 2 - 0.1);
  rig.body.add(pack);
  const dish = part(g.add(new THREE.SphereGeometry(0.2, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.42)), toon('#b9c6d6'));
  dish.rotation.x = Math.PI * 0.62;
  dish.position.set(0, torsoY + 0.34, -p.torsoD / 2 - 0.2);
  rig.body.add(dish);
  const feed = part(g.add(new THREE.CylinderGeometry(0.012, 0.012, 0.18, 6)), toon('#6b7683'), { outline: false });
  feed.rotation.x = Math.PI * 0.62 - Math.PI / 2 + Math.PI;
  feed.position.set(0, torsoY + 0.42, -p.torsoD / 2 - 0.12);
  rig.body.add(feed);
  const ant = part(g.add(new THREE.CylinderGeometry(0.018, 0.025, 0.9, 6)), toon('#8993a1'), { outline: false });
  ant.position.set(0.15, torsoTop + 0.38, -p.torsoD / 2 - 0.12);
  ant.rotation.z = -0.1;
  rig.body.add(ant);
  const lamp = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.045, 10, 8)), glowMat(g, c.accent));
  lamp.position.set(0.19, torsoTop + 0.84, -p.torsoD / 2 - 0.12);
  rig.body.add(lamp);
  // 가슴 주머니·견장 + 허리띠
  const chest = part(g.add(new RoundedBoxGeometry(0.2, 0.14, 0.04, 2, 0.015)), toon(suitDark), { outline: false });
  chest.position.set(-0.1, torsoY + 0.1, p.torsoD / 2 + 0.01);
  rig.body.add(chest);
  const chestLamp = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.025, 8, 6)), glowMat(g, '#7ff0e6'));
  chestLamp.position.set(-0.1, torsoY + 0.1, p.torsoD / 2 + 0.04);
  rig.body.add(chestLamp);
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.07, p.torsoD * 1.06, 2, 0.025)), toon('#262d38'), { outline: false });
  belt.position.y = torsoY - p.torsoH * 0.33;
  rig.body.add(belt);
  // 어깨 로켓 발사관: 오른쪽 어깨에 얹은 긴 관 + 주황 띠 + 앞으로 살짝 나온 로켓 머리
  const tube = new THREE.Group();
  const barrel = part(g.add(new THREE.CylinderGeometry(0.1, 0.1, 0.86, 14)), toon('#a9b3c0'));
  barrel.rotation.x = Math.PI / 2;
  tube.add(barrel);
  for (const z of [-0.24, 0.12]) {
    const b = part(g.add(new THREE.TorusGeometry(0.1, 0.03, 6, 16)), toon(c.accent), { outline: false });
    b.position.z = z;
    tube.add(b);
  }
  const muzzle = part(g.add(new THREE.TorusGeometry(0.1, 0.04, 6, 16)), toon('#4a5564'), { outline: false });
  muzzle.position.z = 0.43;
  tube.add(muzzle);
  const nose = part(g.add(new THREE.ConeGeometry(0.075, 0.22, 12)), toon('#d9d4c4'), { outline: false });
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 0.48;
  tube.add(nose);
  const rest = part(g.add(new RoundedBoxGeometry(0.12, 0.08, 0.2, 2, 0.02)), toon('#262d38'), { outline: false });
  rest.position.set(0, -0.1, -0.1);
  tube.add(rest);
  tube.position.set(p.torsoW / 2 + p.armR * 0.2, torsoTop + 0.18, -0.02);
  tube.rotation.set(0.05, 0.42, 0); // 몸 밖으로 비스듬히 겨눠 정면에서도 긴 관으로 보인다
  rig.body.add(tube);
  rig.armR.rotation.set(-1.15, 0, -0.1);
  rig.armL.rotation.x = -0.1;
  return rig;
}

function buildAlembic(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.5, torsoD: 0.4, headR: 0.38, headLift: 0.86,
    legR: 0.11, legLen: 0.18, legX: 0.14, armR: 0.09, armLen: 0.26, shoeH: 0.12,
  };
  const leather = mix(c.primary, '#5a3417', 0.55);
  const brass = c.accent;
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: mix(c.secondary, c.dark, 0.5), shoes: '#3a2414', skin: c.skin, hands: leather });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.08 });
  // 헝클어진 머리: 어두운 보라 돔 + 삐죽 머리 + 그을음 볼
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.06, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.45)), toon(c.dark));
  hair.rotation.x = -0.35;
  rig.head.add(hair);
  const spikeGeo = g.add(new THREE.ConeGeometry(r * 0.16, r * 0.45, 6));
  for (let i = 0; i < 5; i++) {
    const a = -0.9 + i * 0.45;
    const sp = part(spikeGeo, toon(c.dark), { outline: false });
    sp.position.set(Math.sin(a) * r * 0.7, r * 0.82 + (i % 2) * r * 0.06, -r * 0.18 + Math.cos(a) * r * 0.1);
    sp.rotation.z = -a * 0.7;
    rig.head.add(sp);
  }
  // 이마 위로 올린 고글: 황동 테 + 주황빛 렌즈 + 가죽 띠
  const strap = part(g.add(new THREE.TorusGeometry(r * 1.0, r * 0.075, 6, 28)), toon(leather), { outline: false });
  strap.rotation.x = Math.PI / 2 - 0.3;
  strap.position.set(0, r * 0.4, -r * 0.04);
  rig.head.add(strap);
  for (const sx of [-1, 1]) {
    const x = sx * r * 0.34;
    const y = r * 0.5;
    const z = onSphere(r * 1.02, x, y) + r * 0.06;
    const tilt = -0.35;
    const rim = part(g.add(new THREE.TorusGeometry(r * 0.25, r * 0.07, 8, 20)), toon(brass), { outline: false });
    rim.position.set(x, y, z);
    rim.rotation.x = tilt;
    rig.head.add(rim);
    const lens = new THREE.Mesh(g.add(new THREE.CircleGeometry(r * 0.25, 20)), glowMat(g, '#ffb35a', 0.9));
    lens.position.set(x, y, z + 0.006);
    lens.rotation.x = tilt;
    rig.head.add(lens);
  }
  // 가죽 앞치마(주머니) + 어깨끈 + 허리띠
  const apron = part(g.add(new RoundedBoxGeometry(p.torsoW * 0.78, p.torsoH * 0.78, 0.05, 2, 0.02)), toon(leather));
  apron.position.set(0, torsoY - 0.05, p.torsoD / 2 + 0.02);
  rig.body.add(apron);
  const pocket = part(g.add(new RoundedBoxGeometry(p.torsoW * 0.5, 0.1, 0.045, 2, 0.015)), toon(mix(leather, '#000000', 0.2)), { outline: false });
  pocket.position.set(0, torsoY - 0.12, p.torsoD / 2 + 0.06);
  rig.body.add(pocket);
  for (const sx of [-1, 1]) {
    const sb = part(g.add(new RoundedBoxGeometry(0.06, p.torsoH * 0.52, 0.05, 2, 0.015)), toon(leather), { outline: false });
    sb.position.set(sx * p.torsoW * 0.24, torsoTop - p.torsoH * 0.22, p.torsoD / 2 + 0.02);
    sb.rotation.z = sx * 0.12;
    rig.body.add(sb);
    const rivet = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.018, 6, 6)), glowMat(g, brass));
    rivet.position.set(sx * p.torsoW * 0.26, torsoTop - 0.04, p.torsoD / 2 + 0.05);
    rig.body.add(rivet);
  }
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.07, p.torsoD * 1.06, 2, 0.025)), toon('#4a2d18'), { outline: false });
  belt.position.y = torsoY - p.torsoH * 0.34;
  rig.body.add(belt);
  const buckle = part(g.add(new RoundedBoxGeometry(0.1, 0.08, 0.03, 2, 0.01)), toon(brass), { outline: false });
  buckle.position.set(0, belt.position.y, p.torsoD * 0.53 + 0.02);
  rig.body.add(buckle);
  // 허리 플라스크 세 개(주황·보라·노랑 액체)
  const liquids = [c.primary, '#b46cff', c.accent];
  liquids.forEach((col, i) => {
    const f = makeFlask(g, 0.055, col, '#8a5a30');
    f.position.set(-0.2 + i * 0.1, belt.position.y - 0.09 - (i === 1 ? 0.03 : 0), p.torsoD * 0.53 + 0.045);
    f.rotation.z = (i - 1) * 0.12;
    rig.body.add(f);
  });
  // 구리 증류 배낭: 둥근 탱크 + 연결 관 + 김 나오는 꼭지
  const tank = part(g.add(new THREE.CapsuleGeometry(0.15, 0.22, 8, 16)), toon(mix(c.primary, '#b87333', 0.5)));
  tank.position.set(0, torsoY + 0.02, -p.torsoD / 2 - 0.15);
  rig.body.add(tank);
  const band = part(g.add(new THREE.TorusGeometry(0.152, 0.02, 6, 20)), toon(brass), { outline: false });
  band.rotation.x = Math.PI / 2;
  band.position.set(0, torsoY - 0.06, -p.torsoD / 2 - 0.15);
  rig.body.add(band);
  const cap2 = part(g.add(new THREE.SphereGeometry(0.06, 10, 8)), toon(brass), { outline: false });
  cap2.position.set(0, torsoY + 0.3, -p.torsoD / 2 - 0.15);
  rig.body.add(cap2);
  const pipe = part(g.add(new THREE.TorusGeometry(0.16, 0.025, 6, 16, Math.PI * 1.1)), toon('#b87333'), { outline: false });
  pipe.rotation.set(0, Math.PI / 2, 0.4);
  pipe.position.set(0.14, torsoY + 0.1, -p.torsoD / 2 - 0.02);
  rig.body.add(pipe);
  // 오른손에 든 큰 플라스크(주황 불꽃빛 액체)
  const flask = makeFlask(g, 0.14, c.primary, '#8a5a30');
  flask.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.05, 0.14));
  rig.armR.add(flask);
  rig.armR.rotation.set(-0.75, 0, 0.2);
  rig.armL.rotation.set(-0.2, 0, -0.1);
  return rig;
}

// ───────────────────────── TUNER / BASTION / SPARK: 오리지널 도형 모델(§10 방식) ─────────────────────────

/** 소리굽쇠(U자 두 가닥 + 둥근 밑 + 손잡이). 원점이 U자 밑, 위가 +y. 끝에 빛나는 구슬 */
function makeTuningFork(g: GeoBag, size: number, metal: string, grip: string, glow: string): THREE.Group {
  const f = new THREE.Group();
  const prongGeo = g.add(new THREE.CapsuleGeometry(size * 0.085, size * 0.95, 4, 10));
  for (const sx of [-1, 1]) {
    const prong = part(prongGeo, toon(metal), { outline: size > 0.3 });
    prong.position.set(sx * size * 0.2, size * 0.62, 0);
    f.add(prong);
    const tip = new THREE.Mesh(g.add(new THREE.SphereGeometry(size * 0.085, 10, 8)), glowMat(g, glow));
    tip.position.set(sx * size * 0.2, size * 1.2, 0);
    f.add(tip);
  }
  const bend = part(g.add(new THREE.TorusGeometry(size * 0.2, size * 0.085, 8, 14, Math.PI)), toon(metal), { outline: size > 0.3 });
  bend.rotation.z = Math.PI;
  f.add(bend);
  const stem = part(g.add(new THREE.CylinderGeometry(size * 0.075, size * 0.09, size * 0.5, 8)), toon(metal), { outline: false });
  stem.position.y = -size * 0.42;
  f.add(stem);
  const handle = part(g.add(new THREE.CylinderGeometry(size * 0.11, size * 0.11, size * 0.34, 10)), toon(grip), { outline: false });
  handle.position.y = -size * 0.78;
  f.add(handle);
  return f;
}

/** TUNER: 소리굽쇠를 든 거리의 악사. 청록 재킷·흰 목도리·금색 헤드폰, 등에 큰 소리굽쇠 배낭, 오른손에 작은 소리굽쇠 지팡이 */
function buildTuner(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.56, torsoD: 0.44, headR: 0.36, headLift: 0.86,
    legR: 0.12, legLen: 0.22, legX: 0.15, armR: 0.1, armLen: 0.28, shoeH: 0.12,
  };
  const teal = c.primary;
  const tealDark = mix(c.primary, c.dark, 0.55);
  const cream = c.secondary;
  const gold = c.accent;
  const rig = buildHumanoid(root, g, p, { top: teal, legs: tealDark, shoes: '#2b2a24', skin: c.skin, hands: cream });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: 0.0 });
  // 머리카락: 짙은 청록 앞머리 + 옆 뭉치
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.06, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.48)), toon(tealDark));
  hair.rotation.x = -0.4;
  hair.position.y = r * 0.02;
  rig.head.add(hair);
  const fringe = part(g.add(new THREE.ConeGeometry(r * 0.18, r * 0.5, 6)), toon(tealDark), { outline: false });
  fringe.position.set(r * 0.22, r * 0.62, r * 0.74);
  fringe.rotation.set(Math.PI * 0.62, 0, -0.5);
  rig.head.add(fringe);
  // 헤드폰: 머리띠(윗둥) + 양쪽 금색 귀덮개 + 청록 중심
  const band = part(g.add(new THREE.TorusGeometry(r * 1.06, r * 0.075, 8, 28, Math.PI)), toon(cream), { outline: false });
  band.position.y = r * 0.02;
  rig.head.add(band);
  for (const sx of [-1, 1]) {
    const cup = part(g.add(new THREE.CylinderGeometry(r * 0.34, r * 0.34, r * 0.22, 18)), toon(gold));
    cup.rotation.z = Math.PI / 2;
    cup.position.set(sx * r * 1.08, r * 0.02, 0);
    rig.head.add(cup);
    const core = new THREE.Mesh(g.add(new THREE.CircleGeometry(r * 0.2, 16)), glowMat(g, teal));
    core.rotation.y = sx * Math.PI / 2;
    core.position.set(sx * r * 1.2, r * 0.02, 0);
    rig.head.add(core);
  }
  // 목도리(흰색 고리 + 늘어진 끝) + 가슴 금 단추 + 음파 무늬(금빛 호 3겹)
  const scarf = part(g.add(new THREE.TorusGeometry(p.torsoW * 0.36, 0.07, 8, 22)), toon(cream), { outline: false });
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = torsoTop - 0.02;
  rig.body.add(scarf);
  const tail = part(g.add(new RoundedBoxGeometry(0.11, 0.3, 0.05, 2, 0.02)), toon(cream), { outline: false });
  tail.position.set(0.16, torsoTop - 0.17, p.torsoD / 2 + 0.03);
  tail.rotation.z = 0.12;
  rig.body.add(tail);
  for (let i = 0; i < 3; i++) {
    const arc = new THREE.Mesh(g.add(new THREE.TorusGeometry(0.06 + i * 0.05, 0.012, 6, 14, Math.PI * 0.7)), glowMat(g, gold, 1 - i * 0.2));
    arc.rotation.z = -Math.PI * 0.35;
    arc.position.set(-0.1, torsoY - 0.02, p.torsoD / 2 + 0.03);
    rig.body.add(arc);
  }
  const hem = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.07, p.torsoD * 1.06, 2, 0.025)), toon(cream), { outline: false });
  hem.position.y = torsoY - p.torsoH * 0.38;
  rig.body.add(hem);
  // 손목 금 띠
  for (const arm of [rig.armL, rig.armR]) {
    const cuff = part(g.add(new THREE.TorusGeometry(p.armR * 1.05, p.armR * 0.28, 6, 14)), toon(gold), { outline: false });
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -(p.armLen + p.armR * 0.1), 0);
    arm.add(cuff);
  }
  // 등: 큰 소리굽쇠 배낭(어깨 위로 솟고, 청록 끈 두 줄) + 받침 판
  const plate = part(g.add(new RoundedBoxGeometry(0.34, 0.4, 0.07, 3, 0.03)), toon(tealDark));
  plate.position.set(0, torsoY, -p.torsoD / 2 - 0.05);
  rig.body.add(plate);
  const big = makeTuningFork(g, 0.62, cream, gold, gold);
  big.position.set(0, torsoY - 0.1, -p.torsoD / 2 - 0.14);
  big.rotation.x = -0.12;
  rig.body.add(big);
  for (const sx of [-1, 1]) {
    const strap = part(g.add(new RoundedBoxGeometry(0.06, p.torsoH * 0.9, 0.05, 2, 0.015)), toon(gold), { outline: false });
    strap.position.set(sx * p.torsoW * 0.25, torsoY, 0);
    strap.scale.z = p.torsoD / 0.05 * 1.04;
    rig.body.add(strap);
  }
  // 오른손: 작은 소리굽쇠 지팡이
  const small = makeTuningFork(g, 0.26, gold, '#7a5a2a', teal);
  small.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.1, 0.1));
  small.rotation.x = 0.3;
  rig.armR.add(small);
  rig.armR.rotation.set(-0.7, 0, 0.18);
  rig.armL.rotation.set(-0.15, 0, -0.12);
  return rig;
}

/** BASTION: 방패 격투가. 강철 투구(주황 볏)·넓은 어깨 갑옷·주황 허리띠, 왼팔에 큰 원형 방패 */
function buildBastion(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.96, torsoH: 0.72, torsoD: 0.66, headR: 0.3, headLift: 0.62,
    legR: 0.17, legLen: 0.1, legX: 0.25, armR: 0.14, armLen: 0.3, shoeH: 0.15,
  };
  const steel = mix(c.primary, '#aab2c0', 0.35);
  const steelDark = mix(c.primary, c.dark, 0.5);
  const orange = '#f08a2e';
  const rig = buildHumanoid(root, g, p, { top: steel, legs: steelDark, shoes: '#262b3b', skin: c.skin, hands: steelDark });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.19, spread: 0.36, y: -0.04 });
  // 투구: 강철 반구 + 이마 가리개 + 주황 볏(앞뒤로 긴 반원) + 볼 가리개
  const helm = part(g.add(new THREE.SphereGeometry(r * 1.1, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.52)), toon(steel));
  helm.position.y = r * 0.1;
  rig.head.add(helm);
  const brow = part(g.add(new THREE.TorusGeometry(r * 1.08, r * 0.08, 8, 28, Math.PI * 1.1)), toon(steelDark), { outline: false });
  brow.rotation.set(Math.PI / 2, 0, Math.PI * 0.95);
  brow.position.y = r * 0.18;
  rig.head.add(brow);
  const crest = part(g.add(new THREE.TorusGeometry(r * 1.12, r * 0.09, 8, 24, Math.PI)), toon(orange));
  crest.rotation.y = Math.PI / 2;
  crest.position.y = r * 0.1;
  rig.head.add(crest);
  for (const sx of [-1, 1]) {
    const cheek = part(g.add(new RoundedBoxGeometry(r * 0.2, r * 0.7, r * 0.5, 2, 0.02)), toon(steel), { outline: false });
    cheek.position.set(sx * r * 0.98, -r * 0.1, r * 0.1);
    rig.head.add(cheek);
  }
  // 어깨 갑옷: 큰 반구 + 주황 테
  const plateGeo = g.add(new THREE.SphereGeometry(0.27, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5));
  const plateRim = g.add(new THREE.TorusGeometry(0.27, 0.035, 6, 20));
  for (const sx of [-1, 1]) {
    const plate = part(plateGeo, toon(steel));
    plate.position.set(sx * (p.torsoW / 2 + 0.03), torsoTop - 0.02, 0);
    plate.rotation.z = -sx * 0.45;
    rig.body.add(plate);
    const rim = part(plateRim, toon(orange), { outline: false });
    rim.rotation.x = Math.PI / 2;
    plate.add(rim);
  }
  // 가슴: 주황 십자 띠 + 허리 벨트와 버클 + 앞치마
  const chestBand = part(g.add(new RoundedBoxGeometry(0.16, p.torsoH * 0.9, 0.05, 2, 0.015)), toon(orange), { outline: false });
  chestBand.position.set(0, torsoY, p.torsoD / 2 + 0.012);
  rig.body.add(chestBand);
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.12, p.torsoD * 1.06, 2, 0.03)), toon('#3a2a1c'), { outline: false });
  belt.position.y = torsoY - p.torsoH * 0.36;
  rig.body.add(belt);
  const buckle = part(g.add(new RoundedBoxGeometry(0.2, 0.14, 0.04, 2, 0.015)), toon(orange), { outline: false });
  buckle.position.set(0, belt.position.y, p.torsoD * 0.53 + 0.02);
  rig.body.add(buckle);
  // 팔 보호대(주황 띠)
  for (const arm of [rig.armL, rig.armR]) {
    const guard = part(g.add(new THREE.CylinderGeometry(p.armR * 1.25, p.armR * 1.25, 0.14, 14)), toon(orange), { outline: false });
    guard.position.set(0, -(p.armLen * 0.8), 0);
    arm.add(guard);
  }
  // 왼팔: 큰 원형 방패(강철 면 + 주황 테 + 동심 링 + 가운데 볼록 장식 + 못)
  const shield = new THREE.Group();
  const R = 0.52;
  const disc = part(g.add(new THREE.CylinderGeometry(R, R, 0.08, 28)), toon(steel));
  disc.rotation.x = Math.PI / 2;
  shield.add(disc);
  const rim = part(g.add(new THREE.TorusGeometry(R, 0.05, 8, 32)), toon(orange), { outline: false });
  rim.position.z = 0.01;
  shield.add(rim);
  const ringIn = part(g.add(new THREE.TorusGeometry(R * 0.62, 0.025, 6, 28)), toon(steelDark), { outline: false });
  ringIn.position.z = 0.05;
  shield.add(ringIn);
  const boss = part(g.add(new THREE.SphereGeometry(0.13, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)), toon(orange), { outline: false });
  boss.rotation.x = Math.PI / 2;
  boss.position.z = 0.04;
  shield.add(boss);
  const studGeo = g.add(new THREE.SphereGeometry(0.03, 8, 6));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const st = part(studGeo, toon('#ffe6a0'), { outline: false });
    st.position.set(Math.cos(a) * R * 0.82, Math.sin(a) * R * 0.82, 0.05);
    shield.add(st);
  }
  shield.position.copy(rig.handL.position).add(new THREE.Vector3(-0.04, 0.12, 0.3));
  rig.armL.add(shield);
  rig.armL.rotation.set(-0.55, 0, -0.12);
  rig.armR.rotation.set(-0.3, 0, 0.28);
  return rig;
}

/** SPARK: 전기 기술자. 노랑·검정·보라 작업복, 이마 위 고글, 등에 코일·전선 배낭, 손에 전극봉 */
function buildSpark(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.6, torsoH: 0.54, torsoD: 0.42, headR: 0.36, headLift: 0.86,
    legR: 0.12, legLen: 0.22, legX: 0.15, armR: 0.1, armLen: 0.28, shoeH: 0.12,
  };
  const yellow = c.primary;
  const black = '#1d2030';
  const purple = '#7b4bd8';
  const cyan = c.accent;
  const rig = buildHumanoid(root, g, p, { top: black, legs: mix(black, purple, 0.2), shoes: '#12141f', skin: c.skin, hands: yellow });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.1 });
  // 삐죽 솟은 머리(노랑) + 이마 위로 올린 고글(검은 띠, 보라 테, 하늘색 렌즈)
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.05, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.46)), toon(yellow));
  hair.rotation.x = -0.3;
  rig.head.add(hair);
  const spikeGeo = g.add(new THREE.ConeGeometry(r * 0.2, r * 0.7, 5));
  for (let i = 0; i < 5; i++) {
    const a = -0.8 + i * 0.4;
    const sp = part(spikeGeo, toon(i % 2 ? yellow : purple), { outline: false });
    sp.position.set(Math.sin(a) * r * 0.78, r * 0.86 + (i % 2) * r * 0.08, Math.cos(a) * r * 0.05 - r * 0.1);
    sp.rotation.z = -a * 0.9;
    rig.head.add(sp);
  }
  const strap = part(g.add(new THREE.TorusGeometry(r * 1.02, r * 0.085, 6, 28)), toon(black), { outline: false });
  strap.rotation.x = Math.PI / 2 - 0.25;
  strap.position.set(0, r * 0.44, -r * 0.02);
  rig.head.add(strap);
  for (const sx of [-1, 1]) {
    const x = sx * r * 0.36;
    const y = r * 0.5;
    const z = onSphere(r * 1.03, x, y) + r * 0.06;
    const tilt = -0.3;
    const rim = part(g.add(new THREE.TorusGeometry(r * 0.27, r * 0.075, 8, 20)), toon(purple), { outline: false });
    rim.position.set(x, y, z);
    rim.rotation.x = tilt;
    rig.head.add(rim);
    const lens = new THREE.Mesh(g.add(new THREE.CircleGeometry(r * 0.27, 20)), glowMat(g, cyan, 0.92));
    lens.position.set(x, y, z + 0.006);
    lens.rotation.x = tilt;
    rig.head.add(lens);
  }
  // 작업복: 노란 가슴 번개 + 어깨 노랑 줄 + 허리 공구띠(보라) + 가슴 주머니
  const boltShape = new THREE.Shape();
  boltShape.moveTo(0.05, 0.16);
  boltShape.lineTo(-0.07, -0.01);
  boltShape.lineTo(0.0, -0.01);
  boltShape.lineTo(-0.05, -0.16);
  boltShape.lineTo(0.08, 0.02);
  boltShape.lineTo(0.01, 0.02);
  boltShape.closePath();
  const bolt = new THREE.Mesh(g.add(new THREE.ShapeGeometry(boltShape)), glowMat(g, yellow));
  bolt.position.set(0, torsoY + 0.04, p.torsoD / 2 + 0.03);
  rig.body.add(bolt);
  for (const sx of [-1, 1]) {
    const stripe = part(g.add(new RoundedBoxGeometry(0.07, p.torsoH * 0.92, p.torsoD * 1.04, 2, 0.02)), toon(yellow), { outline: false });
    stripe.position.set(sx * p.torsoW * 0.36, torsoY, 0);
    rig.body.add(stripe);
  }
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.06, 0.09, p.torsoD * 1.08, 2, 0.03)), toon(purple), { outline: false });
  belt.position.y = torsoY - p.torsoH * 0.36;
  rig.body.add(belt);
  for (let i = 0; i < 3; i++) {
    const tool = part(g.add(new THREE.CylinderGeometry(0.025, 0.025, 0.14, 6)), toon(i === 1 ? yellow : '#8c93a8'), { outline: false });
    tool.position.set(-0.17 + i * 0.07, belt.position.y - 0.1, p.torsoD * 0.53 + 0.02);
    tool.rotation.z = (i - 1) * 0.15;
    rig.body.add(tool);
  }
  // 등: 코일 배낭(검정 통 + 구리 코일 3겹 + 하늘색 안테나) + 어깨에서 늘어진 전선
  const pack = part(g.add(new RoundedBoxGeometry(0.38, 0.44, 0.2, 3, 0.05)), toon('#2a2e44'));
  pack.position.set(0, torsoY, -p.torsoD / 2 - 0.1);
  rig.body.add(pack);
  const coilGeo = g.add(new THREE.TorusGeometry(0.13, 0.035, 8, 20));
  for (let i = 0; i < 3; i++) {
    const coil = part(coilGeo, toon(i === 1 ? '#c8873a' : '#e0a050'), { outline: false });
    coil.position.set(0, torsoY - 0.1 + i * 0.1, -p.torsoD / 2 - 0.23);
    rig.body.add(coil);
  }
  const ant = part(g.add(new THREE.CylinderGeometry(0.014, 0.014, 0.55, 6)), toon('#8c93a8'), { outline: false });
  ant.position.set(0.12, torsoY + 0.45, -p.torsoD / 2 - 0.12);
  rig.body.add(ant);
  const antTip = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.05, 10, 8)), glowMat(g, cyan));
  antTip.position.set(0.12, torsoY + 0.74, -p.torsoD / 2 - 0.12);
  rig.body.add(antTip);
  for (const sx of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.12, torsoY + 0.2, -p.torsoD / 2 - 0.15),
      new THREE.Vector3(sx * 0.32, torsoTop + 0.04, -0.05),
      new THREE.Vector3(sx * 0.36, torsoY, 0.05),
      new THREE.Vector3(sx * 0.3, torsoY - 0.22, -0.12),
    ]);
    const wire = part(g.add(new THREE.TubeGeometry(curve, 16, 0.016, 5, false)), toon(sx < 0 ? purple : yellow), { outline: false });
    rig.body.add(wire);
  }
  // 손목 노랑 장갑 띠
  for (const arm of [rig.armL, rig.armR]) {
    const cuff = part(g.add(new THREE.TorusGeometry(p.armR * 1.05, p.armR * 0.3, 6, 14)), toon(yellow), { outline: false });
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -(p.armLen + p.armR * 0.1), 0);
    arm.add(cuff);
  }
  // 오른손: 전극봉(검은 손잡이 + 은색 봉 + 갈라진 두 극 + 빛나는 불꽃 구슬)
  const rod = new THREE.Group();
  const handle = part(g.add(new THREE.CylinderGeometry(0.04, 0.04, 0.22, 8)), toon(black), { outline: false });
  handle.rotation.x = Math.PI / 2;
  const shaft = part(g.add(new THREE.CylinderGeometry(0.022, 0.022, 0.3, 8)), toon('#b8bfd0'), { outline: false });
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = 0.26;
  rod.add(handle, shaft);
  for (const sx of [-1, 1]) {
    const pole = part(g.add(new THREE.CylinderGeometry(0.014, 0.014, 0.15, 6)), toon('#b8bfd0'), { outline: false });
    pole.rotation.x = Math.PI / 2;
    pole.position.set(sx * 0.045, 0, 0.47);
    rod.add(pole);
  }
  const ball = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.05, 10, 8)), glowMat(g, cyan));
  ball.position.z = 0.5;
  rod.add(ball);
  rod.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.05, 0.1));
  rig.armR.add(rod);
  rig.armR.rotation.set(-0.75, 0, 0.16);
  rig.armL.rotation.set(-0.15, 0, -0.14);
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

/** SNARE: 정글 사냥꾼. 녹색 튜닉·갈색 바지, 머리 뒤로 퍼진 깃털 장식, 주황 얼굴 칠, 등에 큰 활과 화살통(기본 공격 때 활을 손에 들고 당긴다) */
function buildSnare(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.56, torsoH: 0.52, torsoD: 0.4, headR: 0.34, headLift: 0.86,
    legR: 0.115, legLen: 0.24, legX: 0.15, armR: 0.1, armLen: 0.3, shoeH: 0.12,
  };
  const green = c.primary;
  const bark = c.secondary;
  const orange = c.accent;
  const leafLight = mix(green, '#c8f08a', 0.45);
  const rig = buildHumanoid(root, g, p, { top: green, legs: bark, shoes: mix(bark, '#000000', 0.4), skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: 0.0 });
  // 주황 얼굴 칠: 눈 아래 가로 줄 + 뺨 사선 줄 + 이마 세로 줄
  const paintGeo = g.add(new THREE.SphereGeometry(1, 10, 8));
  const paintMat = glowMat(g, orange);
  const paint = (x: number, y: number, w: number, h: number, rz: number) => {
    const m = new THREE.Mesh(paintGeo, paintMat);
    m.position.set(x * r, y * r, onSphere(r, x * r, y * r) + 0.004);
    m.rotation.order = 'YXZ';
    m.rotation.set(-Math.asin(Math.max(-0.95, Math.min(0.95, y))), Math.atan2(x, onSphere(1, x, y)), rz);
    m.scale.set(r * w, r * h, r * 0.025);
    rig.head.add(m);
  };
  for (const sx of [-1, 1]) {
    paint(sx * 0.42, -0.22, 0.2, 0.034, sx * 0.25);
    paint(sx * 0.5, -0.34, 0.16, 0.03, sx * 0.55);
    paint(sx * 0.3, 0.28, 0.034, 0.12, sx * 0.4);
  }
  paint(0, 0.5, 0.035, 0.16, 0);
  // 이마 띠(갈색 + 주황 줄)와 머리 뒤로 퍼진 깃털 5장
  const band = part(g.add(new THREE.TorusGeometry(r * 0.99, r * 0.07, 6, 28)), toon(bark), { outline: false });
  band.rotation.x = Math.PI / 2 - 0.12;
  band.position.y = r * 0.42;
  rig.head.add(band);
  const bandStripe = part(g.add(new THREE.TorusGeometry(r * 1.0, r * 0.03, 6, 28)), toon(orange), { outline: false });
  bandStripe.rotation.x = Math.PI / 2 - 0.12;
  bandStripe.position.y = r * 0.36;
  rig.head.add(bandStripe);
  const featherGeo = g.add(new THREE.SphereGeometry(1, 10, 8));
  const featherCols = [orange, green, '#ffffff', green, orange];
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * 0.42;
    const mid = 2 - Math.abs(i - 2);
    const pivot = new THREE.Group();
    pivot.position.set(Math.sin(a) * r * 0.82, r * 0.5 + mid * r * 0.05, -r * 0.55);
    pivot.rotation.set(-0.55 - mid * 0.12, 0, -a * 0.85);
    const f = part(featherGeo, toon(featherCols[i]!));
    f.scale.set(r * 0.13, r * 0.78, r * 0.04);
    f.position.y = r * 0.7;
    pivot.add(f);
    const tip = part(featherGeo, toon(i % 2 === 0 ? '#fff3d6' : leafLight), { outline: false });
    tip.scale.set(r * 0.08, r * 0.2, r * 0.045);
    tip.position.y = r * 1.32;
    pivot.add(tip);
    rig.head.add(pivot);
  }
  // 잎사귀 목깃 + 갈색 허리띠·주황 매듭 + 가슴을 비스듬히 지나는 활끈
  const leafGeo = g.add(new THREE.ConeGeometry(r * 0.2, r * 0.6, 5));
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.2;
    const lf = part(leafGeo, toon(i % 2 ? green : leafLight), { outline: false });
    lf.position.set(Math.sin(a) * p.torsoW * 0.42, torsoTop - 0.02, Math.cos(a) * p.torsoD * 0.45);
    lf.rotation.set(Math.cos(a) * 1.15, 0, -Math.sin(a) * 1.15);
    lf.scale.z = 0.5;
    rig.body.add(lf);
  }
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.05, 0.08, p.torsoD * 1.08, 2, 0.03)), toon(bark), { outline: false });
  belt.position.y = torsoY - p.torsoH * 0.34;
  rig.body.add(belt);
  const knot = part(g.add(new THREE.SphereGeometry(0.05, 8, 6)), toon(orange), { outline: false });
  knot.position.set(0.1, belt.position.y, p.torsoD * 0.55);
  rig.body.add(knot);
  const sling = part(g.add(new RoundedBoxGeometry(0.08, p.torsoH * 1.25, p.torsoD * 1.06, 2, 0.02)), toon(bark), { outline: false });
  sling.position.set(0, torsoY, 0);
  sling.rotation.z = 0.62;
  rig.body.add(sling);
  // 등: 화살통(기울어진 통 + 화살 3대)
  const quiver = new THREE.Group();
  quiver.position.set(0.17, torsoY + 0.02, -p.torsoD / 2 - 0.1);
  quiver.rotation.z = -0.38;
  quiver.add(part(g.add(new THREE.CylinderGeometry(0.075, 0.065, 0.46, 10)), toon(mix(bark, '#000000', 0.15))));
  const arrowShaft = g.add(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 5));
  const arrowFletch = g.add(new THREE.ConeGeometry(0.035, 0.1, 5));
  for (let i = 0; i < 3; i++) {
    const sh = part(arrowShaft, toon('#e9d9b0'), { outline: false });
    sh.position.set((i - 1) * 0.04, 0.3, 0);
    const fl = part(arrowFletch, toon(i === 1 ? green : orange), { outline: false });
    fl.position.set((i - 1) * 0.04, 0.4, 0);
    quiver.add(sh, fl);
  }
  rig.body.add(quiver);
  // 등에 멘 큰 활(배가 바깥 = -z, 어깨에서 비스듬히)과 손에 드는 활(평소에는 숨김)
  const wood = mix(bark, '#d9a05a', 0.35);
  const back = makeBow(g, 0.58, wood, orange, false);
  // 등에 붙여 눕힌 활: 활이 이루는 평면이 등과 나란하고(뒤에서 보면 큰 'D'), 어깨에서 허리 쪽으로 비스듬히
  back.grp.position.set(-0.04, torsoY + 0.02, -p.torsoD / 2 - 0.07);
  back.grp.rotation.set(0, 0, 0.55);
  rig.body.add(back.grp);
  const held = makeBow(g, 0.5, wood, orange, true);
  held.grp.visible = false;
  rig.body.add(held.grp);
  rig.bow = { back: back.grp, held: held.grp, setPull: held.setPull };
  for (const arm of [rig.armL, rig.armR]) {
    const cuff = part(g.add(new THREE.TorusGeometry(p.armR * 1.05, p.armR * 0.3, 6, 14)), toon(orange), { outline: false });
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -(p.armLen + p.armR * 0.1), 0);
    arm.add(cuff);
  }
  rig.armR.rotation.set(-0.12, 0, 0.1);
  rig.armL.rotation.set(-0.1, 0, -0.1);
  return rig;
}

/** VELIKA: 인공 암살 병기(여성형). 회색 장갑 + 하늘색 발광선(눈·관절·허리), 양팔 아래로 뻗은 기계식 블레이드 */
function buildVelika(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.46, torsoH: 0.5, torsoD: 0.32, headR: 0.3, headLift: 0.8,
    legR: 0.1, legLen: 0.3, legX: 0.13, armR: 0.075, armLen: 0.32, shoeH: 0.12,
  };
  const steel = c.primary;
  const dark = c.secondary;
  const glow = c.accent;
  const rig = buildHumanoid(root, g, p, { top: steel, legs: dark, shoes: mix(dark, '#000000', 0.35), skin: c.skin, hands: dark });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  const torsoTop = torsoY + p.torsoH / 2;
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

/** MITE: 작은 폭탄 로봇. 노랑 둥근 몸 + 시한폭탄 모양 머리(강철 구 + 빨간 띠 + 심지·불꽃 + 빨간 타이머 눈). 머리는 Fighter.headless이면 숨긴다 */
function buildMite(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.52, torsoH: 0.4, torsoD: 0.44, headR: 0.4, headLift: 0.78,
    legR: 0.1, legLen: 0.12, legX: 0.14, armR: 0.085, armLen: 0.2, shoeH: 0.1,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.secondary });
  const r = p.headR;
  // 사람 머리(구) 대신 폭탄 머리: 기본 머리 구는 숨기고 강철 구를 쓴다
  (rig.head.children[0] as THREE.Object3D).visible = false;
  const shell = part(g.add(new THREE.SphereGeometry(r, 28, 20)), toon(c.secondary));
  rig.head.add(shell);
  const band = part(g.add(new THREE.TorusGeometry(r * 0.99, r * 0.07, 8, 32)), toon(c.accent), { outline: false });
  band.rotation.x = Math.PI / 2 - 0.1;
  band.position.y = -r * 0.2;
  rig.head.add(band);
  // 정면 화면: 어두운 패널 + 빨간 타이머 눈 두 개
  const panel = part(g.add(new RoundedBoxGeometry(r * 1.2, r * 0.5, r * 0.12, 2, r * 0.06)), toon(c.dark), { outline: false });
  panel.position.set(0, r * 0.12, onSphere(r, 0, r * 0.12) * 0.98);
  rig.head.add(panel);
  const eyeMat = glowMat(g, '#ff4d3d');
  const eyes: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(g.add(new THREE.BoxGeometry(r * 0.2, r * 0.2, r * 0.05)), eyeMat);
    eye.position.set(sx * r * 0.28, r * 0.14, onSphere(r, 0, r * 0.12) * 0.98 + r * 0.08);
    rig.head.add(eye);
    eyes.push(eye);
  }
  // 심지 + 불꽃
  const fuse = part(g.add(new THREE.CylinderGeometry(r * 0.07, r * 0.09, r * 0.34, 8)), toon('#c8a46a'), { outline: false });
  fuse.position.set(0, r * 1.05, 0);
  fuse.rotation.z = 0.25;
  rig.head.add(fuse);
  const cap = part(g.add(new THREE.CylinderGeometry(r * 0.2, r * 0.26, r * 0.12, 12)), toon(c.dark), { outline: false });
  cap.position.set(0, r * 0.93, 0);
  rig.head.add(cap);
  const sparkMat = glowMat(g, '#ffd24a');
  const spark = new THREE.Mesh(g.add(new THREE.SphereGeometry(r * 0.14, 8, 6)), sparkMat);
  spark.position.set(-r * 0.07, r * 1.26, 0);
  rig.head.add(spark);
  // 어깨 볼트 + 배의 경고 줄무늬
  const stripe = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.07, p.torsoD * 1.04, 2, 0.03)), toon(c.accent), { outline: false });
  stripe.position.y = rig.torso.position.y - 0.04;
  rig.body.add(stripe);
  // 배: 둥글게 부풀린 느낌
  rig.torso.scale.set(1.08, 1.05, 1.08);
  rig.armR.rotation.set(-0.15, 0, 0.12);
  rig.armL.rotation.set(-0.1, 0, -0.12);
  rig.animate = (t) => {
    const k = 0.5 + 0.5 * Math.sin(t * 9);
    sparkMat.color.set('#ff9a2a').lerp(new THREE.Color('#fff3a0'), k);
    spark.scale.setScalar(0.8 + 0.5 * k);
    eyeMat.color.set('#7a1f18').lerp(new THREE.Color('#ff5a48'), 0.5 + 0.5 * Math.sin(t * 5));
    eyes[0]!.visible = eyes[1]!.visible = Math.sin(t * 2.2) > -0.85;
  };
  return rig;
}

/** ARCADE: 오락실 기계를 닮은 소년. 보라 기계 몸통(조이스틱·버튼 조작판) + 어두운 화면 머리(픽셀 얼굴) + 머리 위 네온 간판 */
function buildArcade(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.56, torsoH: 0.56, torsoD: 0.42, headR: 0.3, headLift: 0.78,
    legR: 0.105, legLen: 0.2, legX: 0.15, armR: 0.085, armLen: 0.28, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  (rig.head.children[0] as THREE.Object3D).visible = false;
  // 머리 = 화면 달린 상자(CRT): 어두운 몸체 + 앞쪽 짙은 화면 + 픽셀 얼굴
  const crt = part(g.add(new RoundedBoxGeometry(r * 2.1, r * 1.8, r * 1.8, 3, r * 0.3)), toon(c.secondary));
  rig.head.add(crt);
  const screen = part(g.add(new RoundedBoxGeometry(r * 1.7, r * 1.3, r * 0.1, 2, r * 0.12)), toon('#0b0a22'), { outline: false });
  screen.position.set(0, 0, r * 0.9);
  rig.head.add(screen);
  const pixMat = glowMat(g, c.accent);
  const px = (x: number, y: number, w = 1) => {
    const m = new THREE.Mesh(g.add(new THREE.BoxGeometry(r * 0.2 * w, r * 0.2, r * 0.05)), pixMat);
    m.position.set(x * r, y * r, r * 0.97);
    rig.head.add(m);
    return m;
  };
  // 눈 두 칸 + 웃는 입(픽셀 U자)
  px(-0.38, 0.2);
  px(0.38, 0.2);
  px(-0.5, -0.22);
  px(0.5, -0.22);
  px(-0.25, -0.4);
  px(0.25, -0.4);
  px(0, -0.42);
  // 간판(마퀴): 머리 위 가는 상자 + 네온 띠
  const marq = part(g.add(new RoundedBoxGeometry(r * 1.9, r * 0.32, r * 1.5, 2, r * 0.08)), toon(c.primary));
  marq.position.set(0, r * 0.98, 0);
  rig.head.add(marq);
  const neonMat = glowMat(g, '#ff7ad9');
  const neon = new THREE.Mesh(g.add(new THREE.BoxGeometry(r * 1.6, r * 0.1, r * 0.06)), neonMat);
  neon.position.set(0, r * 0.98, r * 0.78);
  rig.head.add(neon);
  // 몸통: 기계 옆면 무늬(밝은 줄) + 조작판(기울어진 판 + 조이스틱 + 버튼 3개)
  const sideMat = glowMat(g, c.accent);
  for (const sx of [-1, 1]) {
    const line = new THREE.Mesh(g.add(new THREE.BoxGeometry(0.03, p.torsoH * 0.8, p.torsoD * 0.7)), sideMat);
    line.position.set(sx * (p.torsoW / 2 + 0.003), torsoY, 0);
    rig.body.add(line);
  }
  const deck = part(g.add(new RoundedBoxGeometry(p.torsoW * 0.9, 0.08, p.torsoD * 0.55, 2, 0.03)), toon(c.secondary), { outline: false });
  deck.position.set(0, torsoY + 0.02, p.torsoD / 2 + 0.01);
  deck.rotation.x = -0.35;
  rig.body.add(deck);
  const stick = part(g.add(new THREE.CylinderGeometry(0.018, 0.018, 0.1, 6)), toon('#c9ccd2'), { outline: false });
  stick.position.set(-0.13, torsoY + 0.08, p.torsoD / 2 + 0.07);
  rig.body.add(stick);
  const ball = part(g.add(new THREE.SphereGeometry(0.05, 10, 8)), toon('#ff4d3d'), { outline: false });
  ball.position.set(-0.13, torsoY + 0.14, p.torsoD / 2 + 0.075);
  rig.body.add(ball);
  [c.accent, '#ffd24a', '#ff7ad9'].forEach((col, i) => {
    const b = part(g.add(new THREE.CylinderGeometry(0.036, 0.036, 0.03, 10)), toon(col), { outline: false });
    b.position.set(0.02 + i * 0.09, torsoY + 0.09, p.torsoD / 2 + 0.065 - i * 0.004);
    b.rotation.x = Math.PI / 2 - 0.35;
    rig.body.add(b);
  });
  rig.armR.rotation.set(-0.2, 0, 0.1);
  rig.armL.rotation.set(-0.1, 0, -0.1);
  rig.animate = (t) => {
    const k = 0.75 + 0.25 * Math.sin(t * 7);
    pixMat.color.set(c.accent).multiplyScalar(k);
    neonMat.color.set('#ff7ad9').lerp(new THREE.Color('#7ad9ff'), 0.5 + 0.5 * Math.sin(t * 3));
  };
  return rig;
}

/** CASK: 술통 갑옷 전사. 나무통 몸통(쇠테 두 줄), 통 뚜껑 투구, 굵은 팔 */
function buildCask(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.94, torsoH: 0.74, torsoD: 0.7, headR: 0.3, headLift: 0.6,
    legR: 0.17, legLen: 0.1, legX: 0.24, armR: 0.15, armLen: 0.3, shoeH: 0.15,
  };
  const wood = c.primary;
  const woodDark = mix(c.primary, c.dark, 0.5);
  const iron = '#8a919e';
  const rig = buildHumanoid(root, g, p, { top: wood, legs: woodDark, shoes: '#2a2018', skin: c.skin, hands: woodDark });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.19, spread: 0.36, y: -0.04 });
  // 통 뚜껑 투구(위가 납작한 원통) + 쇠테
  const lid = part(g.add(new THREE.CylinderGeometry(r * 1.05, r * 1.15, r * 0.7, 20)), toon(woodDark));
  lid.position.y = r * 0.55;
  rig.head.add(lid);
  const lidRing = part(g.add(new THREE.TorusGeometry(r * 1.1, r * 0.07, 6, 24)), toon(iron), { outline: false });
  lidRing.rotation.x = Math.PI / 2;
  lidRing.position.y = r * 0.35;
  rig.head.add(lidRing);
  // 몸통을 두르는 쇠테 두 줄
  for (const dy of [-0.2, 0.2]) {
    const band = part(g.add(new THREE.TorusGeometry(p.torsoW * 0.5, 0.035, 6, 28)), toon(iron), { outline: false });
    band.rotation.x = Math.PI / 2;
    band.scale.set(1, p.torsoD / p.torsoW, 1);
    band.position.y = torsoY + dy;
    rig.body.add(band);
  }
  rig.armL.rotation.set(-0.4, 0, -0.2);
  rig.armR.rotation.set(-0.4, 0, 0.2);
  return rig;
}

/** MORTAR: 현금 포병. 초록 정장 + 노란 지폐 리본, 어깨의 작은 대포, 손에 돈다발 */
function buildMortar(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.52, torsoD: 0.44, headR: 0.37, headLift: 0.85,
    legR: 0.12, legLen: 0.18, legX: 0.15, armR: 0.1, armLen: 0.27, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.accent });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.33, y: -0.02 });
  // 중절모(검은 초록 + 노란 띠)
  const brim = part(g.add(new THREE.CylinderGeometry(r * 1.25, r * 1.25, 0.04, 22)), toon(c.secondary));
  brim.position.y = r * 0.55;
  rig.head.add(brim);
  const crown = part(g.add(new THREE.CylinderGeometry(r * 0.7, r * 0.8, r * 0.7, 20)), toon(c.secondary));
  crown.position.y = r * 0.9;
  rig.head.add(crown);
  const hatBand = part(g.add(new THREE.CylinderGeometry(r * 0.82, r * 0.82, r * 0.14, 20)), toon(c.accent), { outline: false });
  hatBand.position.y = r * 0.68;
  rig.head.add(hatBand);
  // 어깨 대포: 짧은 통 + 입구
  const cannon = part(g.add(new THREE.CylinderGeometry(0.09, 0.12, 0.42, 14)), toon(c.dark));
  cannon.rotation.x = Math.PI / 2 - 0.5;
  cannon.position.set(0.3, torsoY + p.torsoH * 0.55, -0.08);
  rig.body.add(cannon);
  // 손의 돈다발(노란 묶음 + 초록 띠)
  const bundle = part(g.add(new RoundedBoxGeometry(0.2, 0.12, 0.1, 2, 0.02)), toon(c.accent));
  bundle.position.set(0, -0.04, 0.12);
  rig.handR.add(bundle);
  const wrap = part(g.add(new RoundedBoxGeometry(0.06, 0.13, 0.11, 2, 0.01)), toon(c.primary), { outline: false });
  wrap.position.copy(bundle.position);
  rig.handR.add(wrap);
  rig.armR.rotation.set(-0.6, 0, 0.2);
  return rig;
}

/** BOOMER: 곡괭이 광부. 주황 안전모(+헤드램프), 갈색 작업복, 손에 푸른 날의 곡괭이 */
function buildBoomer(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.64, torsoH: 0.52, torsoD: 0.44, headR: 0.38, headLift: 0.85,
    legR: 0.12, legLen: 0.17, legX: 0.15, armR: 0.1, armLen: 0.27, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: mix(c.secondary, c.dark, 0.4), shoes: c.dark, skin: c.skin, hands: '#5a4a38' });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.34, y: 0 });
  // 안전모 + 챙 + 헤드램프
  const helm = part(g.add(new THREE.SphereGeometry(r * 1.1, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.5)), toon(c.primary));
  helm.position.y = r * 0.12;
  rig.head.add(helm);
  const visor = part(g.add(new THREE.CylinderGeometry(r * 1.2, r * 1.2, 0.04, 22, 1, false, -Math.PI / 2, Math.PI)), toon(c.primary), { outline: false });
  visor.position.set(0, r * 0.15, r * 0.1);
  rig.head.add(visor);
  const lamp = part(g.add(new THREE.SphereGeometry(r * 0.2, 12, 10)), toon('#fff3b0'), { outline: false });
  lamp.position.set(0, r * 0.55, r * 1.0);
  rig.head.add(lamp);
  // 가슴 멜빵 띠
  const strap = part(g.add(new RoundedBoxGeometry(0.1, p.torsoH * 0.95, 0.04, 2, 0.01)), toon(c.primary), { outline: false });
  strap.position.set(0.14, torsoY, p.torsoD / 2 + 0.01);
  rig.body.add(strap);
  // 곡괭이: 나무 자루 + 양끝으로 휜 푸른 날
  const pick = new THREE.Group();
  const shaft = part(g.add(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 8)), toon('#8a5a2b'));
  pick.add(shaft);
  const blade = part(g.add(new THREE.TorusGeometry(0.2, 0.035, 6, 14, Math.PI * 0.8)), toon(c.accent));
  blade.position.y = 0.38;
  blade.rotation.z = Math.PI / 2 + Math.PI * 0.1;
  pick.add(blade);
  pick.position.copy(rig.handR.position).add(new THREE.Vector3(0.02, 0.1, 0.12));
  pick.rotation.x = -0.3;
  rig.armR.add(pick);
  rig.armR.rotation.set(-0.7, 0, 0.2);
  return rig;
}

function buildSlugger(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.52, torsoD: 0.42, headR: 0.39, headLift: 0.85,
    legR: 0.11, legLen: 0.19, legX: 0.14, armR: 0.095, armLen: 0.28, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.21, spread: 0.34, y: 0 });
  // 거꾸로 쓴 야구 모자 + 양 갈래 머리
  const cap = part(g.add(new THREE.SphereGeometry(r * 1.08, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.46)), toon(c.secondary));
  cap.position.y = r * 0.14;
  rig.head.add(cap);
  const brim = part(g.add(new RoundedBoxGeometry(r * 0.9, 0.05, r * 0.6, 2, 0.02)), toon(c.secondary), { outline: false });
  brim.position.set(0, r * 0.45, -r * 1.05);
  rig.head.add(brim);
  for (const s of [-1, 1]) {
    const tail = part(g.add(new THREE.SphereGeometry(r * 0.36, 14, 12)), toon(c.accent));
    tail.position.set(s * r * 1.08, -r * 0.15, -r * 0.25);
    rig.head.add(tail);
  }
  // 방망이
  const bat = new THREE.Group();
  const barrel = part(g.add(new THREE.CylinderGeometry(0.1, 0.04, 0.85, 12)), toon('#c98a4b'));
  barrel.position.y = 0.3;
  bat.add(barrel);
  const tape = part(g.add(new THREE.CylinderGeometry(0.047, 0.047, 0.18, 10)), toon(c.accent), { outline: false });
  tape.position.y = -0.04;
  bat.add(tape);
  bat.position.copy(rig.handR.position).add(new THREE.Vector3(0.02, 0.05, 0.12));
  bat.rotation.x = -0.35;
  rig.armR.add(bat);
  rig.armR.rotation.set(-0.7, 0, 0.25);
  return rig;
}

function buildDune(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.66, torsoH: 0.56, torsoD: 0.46, headR: 0.38, headLift: 0.85,
    legR: 0.12, legLen: 0.18, legX: 0.15, armR: 0.1, armLen: 0.27, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.32, y: 0.02 });
  // 두건(터번) + 입을 가린 천
  const hood = part(g.add(new THREE.SphereGeometry(r * 1.13, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.48)), toon(c.secondary));
  hood.position.y = r * 0.12;
  rig.head.add(hood);
  const veil = part(g.add(new THREE.CylinderGeometry(r * 1.03, r * 0.85, r * 0.62, 22, 1, true, -Math.PI * 0.55, Math.PI * 1.1)), toon(c.accent), { outline: false });
  veil.position.y = -r * 0.5;
  rig.head.add(veil);
  // 긴 목도리 자락 + 모래 주머니
  const scarf = part(g.add(new RoundedBoxGeometry(0.16, 0.6, 0.06, 2, 0.02)), toon(c.accent));
  scarf.position.set(-0.18, torsoY - 0.05, -p.torsoD / 2 - 0.05);
  scarf.rotation.x = 0.35;
  rig.body.add(scarf);
  const pouch = part(g.add(new THREE.SphereGeometry(0.15, 14, 12)), toon('#a9743f'));
  pouch.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.02, 0.1));
  rig.armR.add(pouch);
  rig.armR.rotation.set(-0.6, 0, 0.2);
  return rig;
}

function buildMist(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.56, torsoH: 0.54, torsoD: 0.4, headR: 0.39, headLift: 0.86,
    legR: 0.1, legLen: 0.2, legX: 0.13, armR: 0.085, armLen: 0.27, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.21, spread: 0.34, y: 0 });
  // 단발머리 + 올림 머리 장식
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.1, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.52)), toon(c.secondary));
  hair.position.y = r * 0.08;
  hair.rotation.x = -0.25;
  rig.head.add(hair);
  const bun = part(g.add(new THREE.SphereGeometry(r * 0.42, 16, 12)), toon(c.secondary));
  bun.position.set(0, r * 1.15, -r * 0.1);
  rig.head.add(bun);
  const pin = part(g.add(new THREE.SphereGeometry(r * 0.16, 10, 8)), toon(c.accent), { outline: false });
  pin.position.set(r * 0.35, r * 1.25, 0);
  rig.head.add(pin);
  // 향수병 분무기
  const bottle = new THREE.Group();
  const body = part(g.add(new THREE.SphereGeometry(0.15, 16, 12)), toon(c.accent));
  bottle.add(body);
  const neck = part(g.add(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 10)), toon('#f4e2b0'));
  neck.position.y = 0.17;
  bottle.add(neck);
  const bulb = part(g.add(new THREE.SphereGeometry(0.07, 12, 10)), toon(c.primary));
  bulb.position.set(0, 0.2, -0.12);
  bottle.add(bulb);
  bottle.position.copy(rig.handR.position).add(new THREE.Vector3(0.02, 0.05, 0.14));
  rig.armR.add(bottle);
  rig.armR.rotation.set(-0.8, 0, 0.15);
  return rig;
}

function buildFlint(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.58, torsoH: 0.55, torsoD: 0.42, headR: 0.37, headLift: 0.85,
    legR: 0.1, legLen: 0.23, legX: 0.13, armR: 0.085, armLen: 0.29, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.19, spread: 0.32, y: 0 });
  // 챙 넓은 모자 + 이마의 고글
  const brim = part(g.add(new THREE.CylinderGeometry(r * 1.55, r * 1.55, 0.05, 28)), toon(c.secondary));
  brim.position.y = r * 0.62;
  rig.head.add(brim);
  const crown = part(g.add(new THREE.CylinderGeometry(r * 0.72, r * 0.9, r * 0.7, 24)), toon(c.secondary));
  crown.position.y = r * 0.98;
  rig.head.add(crown);
  for (const s of [-1, 1]) {
    const lens = part(g.add(new THREE.TorusGeometry(r * 0.2, r * 0.06, 8, 16)), toon(c.accent), { outline: false });
    lens.position.set(s * r * 0.34, r * 0.82, r * 0.8);
    rig.head.add(lens);
  }
  // 긴 부싯돌 총(총구에 불씨)
  const gun = new THREE.Group();
  const barrel = part(g.add(new THREE.CylinderGeometry(0.045, 0.055, 0.95, 10)), toon('#59606f'));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.34;
  gun.add(barrel);
  const stock = part(g.add(new RoundedBoxGeometry(0.11, 0.15, 0.34, 2, 0.03)), toon('#8a5a34'));
  stock.position.set(0, -0.04, -0.14);
  gun.add(stock);
  const ember = part(g.add(new THREE.SphereGeometry(0.06, 10, 8)), toon(c.accent), { outline: false });
  ember.position.z = 0.83;
  gun.add(ember);
  gun.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0.03, 0.1));
  gun.rotation.x = 0.9;
  rig.armR.add(gun);
  rig.armR.rotation.set(-0.9, 0, 0.15);
  return rig;
}
function buildVolta(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.5, torsoD: 0.38, headR: 0.39, headLift: 0.86,
    legR: 0.095, legLen: 0.24, legX: 0.13, armR: 0.08, armLen: 0.27, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.22, spread: 0.34, y: 0 });
  // 헬멧 + 번개 장식 + 뒤로 날리는 머리
  const helmet = part(g.add(new THREE.SphereGeometry(r * 1.12, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.46)), toon(c.primary));
  helmet.position.y = r * 0.14;
  rig.head.add(helmet);
  const bolt = part(g.add(new THREE.ConeGeometry(r * 0.16, r * 0.8, 4)), toon(c.accent), { outline: false });
  bolt.position.set(0, r * 1.3, -r * 0.1);
  bolt.rotation.x = -0.7;
  rig.head.add(bolt);
  const tail = part(g.add(new THREE.ConeGeometry(r * 0.34, r * 1.3, 12)), toon(c.secondary));
  tail.position.set(0, r * 0.05, -r * 1.35);
  tail.rotation.x = -Math.PI / 2 - 0.25;
  rig.head.add(tail);
  // 배달 가방 + 손목 전기 발사기
  const pack = part(g.add(new RoundedBoxGeometry(0.36, 0.34, 0.18, 2, 0.05)), toon(c.secondary));
  pack.position.set(0, torsoY, -p.torsoD / 2 - 0.1);
  rig.body.add(pack);
  const emitter = part(g.add(new THREE.CylinderGeometry(0.08, 0.1, 0.26, 12)), toon(c.accent));
  emitter.rotation.x = Math.PI / 2;
  emitter.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0, 0.1));
  rig.armR.add(emitter);
  rig.armR.rotation.set(-0.9, 0, 0.15);
  return rig;
}
function buildParcel(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.66, torsoH: 0.56, torsoD: 0.46, headR: 0.37, headLift: 0.84,
    legR: 0.12, legLen: 0.2, legX: 0.15, armR: 0.1, armLen: 0.28, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.17, spread: 0.32, y: -0.02 });
  // 배달 모자 + 콧수염
  const cap = part(g.add(new THREE.CylinderGeometry(r * 0.92, r * 1.04, r * 0.55, 26)), toon(c.primary));
  cap.position.y = r * 0.8;
  rig.head.add(cap);
  const visor = part(g.add(new RoundedBoxGeometry(r * 1.2, 0.05, r * 0.6, 2, 0.02)), toon(c.secondary));
  visor.position.set(0, r * 0.57, r * 1.02);
  rig.head.add(visor);
  const badge = part(g.add(new THREE.SphereGeometry(r * 0.14, 10, 8)), toon(c.accent), { outline: false });
  badge.position.set(0, r * 0.82, r * 0.99);
  rig.head.add(badge);
  const stache = part(g.add(new THREE.CapsuleGeometry(r * 0.09, r * 0.6, 4, 8)), toon(c.dark), { outline: false });
  stache.rotation.z = Math.PI / 2;
  stache.position.set(0, -r * 0.38, r * 0.95);
  rig.head.add(stache);
  // 손에 든 짐가방
  const bag = part(g.add(new RoundedBoxGeometry(0.42, 0.3, 0.16, 2, 0.04)), toon(c.accent));
  bag.position.copy(rig.handR.position).add(new THREE.Vector3(0.04, -0.16, 0.06));
  rig.armR.add(bag);
  const strap = part(g.add(new THREE.TorusGeometry(0.09, 0.02, 6, 14, Math.PI)), toon(c.secondary), { outline: false });
  strap.position.copy(bag.position).add(new THREE.Vector3(0, 0.15, 0));
  rig.armR.add(strap);
  rig.armR.rotation.set(-0.3, 0, 0.25);
  return rig;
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
// ───────────────────────── BOBBIN: 바늘꽂이 모자를 쓴 재단사 ─────────────────────────
function buildBobbin(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.56, torsoD: 0.38, headR: 0.38, headLift: 0.85,
    legR: 0.1, legLen: 0.24, legX: 0.13, armR: 0.088, armLen: 0.3, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: '#7a4a32', skin: c.skin, hands: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.33, y: -0.02 });
  // 조끼 앞판 두 장 + 등판 + 단추
  for (const s of [-1, 1]) {
    const v = part(g.add(new RoundedBoxGeometry(0.21, p.torsoH * 0.92, 0.08, 2, 0.03)), toon(c.primary));
    v.position.set(s * 0.165, torsoY - 0.02, p.torsoD / 2);
    v.rotation.z = s * 0.1;
    rig.body.add(v);
    const cuff = part(g.add(new THREE.CylinderGeometry(p.armR * 1.25, p.armR * 1.25, 0.07, 14)), toon(c.accent), { outline: false });
    cuff.position.y = -p.armLen * 0.55;
    (s < 0 ? rig.armL : rig.armR).add(cuff);
  }
  const backing = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, p.torsoH * 0.92, 0.1, 2, 0.04)), toon(c.primary));
  backing.position.set(0, torsoY - 0.02, -p.torsoD / 2 + 0.01);
  rig.body.add(backing);
  // 목에 걸친 노란 줄자(양 끝이 앞으로 늘어진다) + 눈금
  const collar = part(g.add(new THREE.TorusGeometry(0.2, 0.05, 8, 24)), toon('#ffd23f'));
  collar.rotation.x = Math.PI / 2 - 0.2;
  collar.position.y = torsoY + p.torsoH * 0.5;
  rig.body.add(collar);
  for (const s of [-1, 1]) {
    const len = s < 0 ? 0.46 : 0.34;
    const tape = part(g.add(new RoundedBoxGeometry(0.085, len, 0.03, 1, 0.01)), toon('#ffd23f'));
    tape.position.set(s * 0.14, torsoY + p.torsoH * 0.42 - len / 2, p.torsoD / 2 + 0.07);
    rig.body.add(tape);
    for (let i = 0; i < 4; i++) {
      const tick = part(g.add(new THREE.BoxGeometry(0.045, 0.014, 0.012)), toon(c.dark), { outline: false });
      tick.position.set(s * 0.14 - 0.015, tape.position.y + len * (0.32 - i * 0.2), p.torsoD / 2 + 0.09);
      rig.body.add(tick);
    }
  }
  // 갈색 머리 + 콧수염
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.05, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52)), toon('#5a3826'));
  hair.rotation.x = -0.35;
  hair.position.z = -r * 0.05;
  rig.head.add(hair);
  for (const s of [-1, 1]) {
    const m = part(g.add(new THREE.CapsuleGeometry(r * 0.075, r * 0.24, 4, 8)), toon('#5a3826'), { outline: false });
    m.rotation.z = s * 1.15;
    m.position.set(s * r * 0.2, -r * 0.36, r * 0.93);
    rig.head.add(m);
  }
  // 바늘꽂이 모자: 골이 진 붉은 쿠션 + 띠 + 머리가 둥근 핀
  const hat = new THREE.Group();
  const cushion = part(g.add(new THREE.SphereGeometry(r * 0.72, 24, 16).scale(1, 0.68, 1)), toon(c.accent));
  hat.add(cushion);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const seam = part(g.add(new THREE.CapsuleGeometry(r * 0.035, r * 0.42, 3, 6)), toon('#b53a5e'), { outline: false });
    seam.position.set(Math.cos(a) * r * 0.5, r * 0.34, Math.sin(a) * r * 0.5);
    seam.rotation.set(Math.sin(a) * 0.95, 0, -Math.cos(a) * -0.95);
    hat.add(seam);
  }
  const pins = ['#ffd23f', '#5fd0ff', '#ffffff', '#8be07a'];
  pins.forEach((col, i) => {
    const a = 0.5 + i * 1.7;
    const pin = new THREE.Group();
    const stem = part(g.add(new THREE.CylinderGeometry(0.014, 0.014, 0.24, 6)), toon(METAL), { outline: false });
    stem.position.y = 0.12;
    const ball = part(g.add(new THREE.SphereGeometry(0.052, 10, 8)), toon(col));
    ball.position.y = 0.26;
    pin.add(stem, ball);
    pin.position.set(Math.cos(a) * r * 0.32, r * 0.38, Math.sin(a) * r * 0.32);
    pin.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
    hat.add(pin);
  });
  hat.position.set(0, r * 1.02, -r * 0.05);
  hat.rotation.z = -0.12;
  rig.head.add(hat);
  // 등에 멘 큰 실패(실은 앞치마와 같은 붉은색)
  const spool = new THREE.Group();
  const yarn = part(g.add(new THREE.CylinderGeometry(0.15, 0.15, 0.34, 20)), toon(c.accent));
  spool.add(yarn);
  for (const y of [-0.2, 0.2]) {
    const cap = part(g.add(new THREE.CylinderGeometry(0.21, 0.21, 0.06, 20)), toon('#c98d54'));
    cap.position.y = y;
    spool.add(cap);
  }
  for (const y of [-0.1, 0, 0.1]) {
    const line = part(g.add(new THREE.TorusGeometry(0.152, 0.012, 6, 22)), toon('#b53a5e'), { outline: false });
    line.rotation.x = Math.PI / 2;
    line.position.y = y;
    spool.add(line);
  }
  spool.position.set(0, torsoY + 0.02, -p.torsoD / 2 - 0.22);
  spool.rotation.z = 0.5;
  rig.body.add(spool);
  // 오른손의 큰 재단 가위(가끔 싹둑)
  const shears = new THREE.Group();
  const halves = [-1, 1].map((s) => {
    const h = new THREE.Group();
    const blade = part(g.add(new THREE.ConeGeometry(0.075, 0.52, 4).scale(1, 1, 0.4)), toon('#d5dbe6'));
    blade.position.set(s * 0.025, 0.3, 0);
    const loop = part(g.add(new THREE.TorusGeometry(0.09, 0.032, 8, 18)), toon(c.primary));
    loop.position.set(-s * 0.1, -0.1, 0);
    h.add(blade, loop);
    shears.add(h);
    return h;
  });
  shears.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.02, 0.12));
  shears.rotation.x = 1.9;
  rig.armR.add(shears);
  rig.armR.rotation.set(-0.8, 0, 0.2);
  rig.animate = (t) => {
    const open = 0.1 + 0.2 * Math.max(0, Math.sin(t * 3.2));
    halves[0]!.rotation.z = open;
    halves[1]!.rotation.z = -open;
  };
  return rig;
}

const bothSides = new Map<string, THREE.MeshToonMaterial>();
/** 앞뒤가 다 보이는 toon 재질(천·가면). 색마다 하나를 함께 쓴다 */
function toonBoth(color: string): THREE.MeshToonMaterial {
  let m = bothSides.get(color);
  if (!m) {
    m = toon(color).clone();
    m.side = THREE.DoubleSide;
    bothSides.set(color, m);
  }
  return m;
}

// ───────────────────────── KINGER: 너무 큰 왕관을 빼앗아 쓴 찬탈자 ─────────────────────────

/** 빼앗은 왕관. r = 머리 반지름. 원점은 왕관 띠의 가운데 */
function stolenCrown(r: number): THREE.Group {
  const crown = new THREE.Group();
  const gold = toon('#f2c230');
  crown.add(part(new THREE.CylinderGeometry(r * 0.98, r * 0.9, r * 0.42, 24, 1, true), toonBoth('#f2c230')));
  const rim = part(new THREE.TorusGeometry(r * 0.92, r * 0.09, 8, 28).rotateX(Math.PI / 2), gold);
  rim.position.y = -r * 0.2;
  crown.add(rim);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 2;
    const spike = part(new THREE.ConeGeometry(r * 0.24, r * 0.6, 4), gold);
    spike.position.set(Math.cos(a) * r * 0.94, r * 0.46, Math.sin(a) * r * 0.94);
    const gem = part(new THREE.SphereGeometry(r * 0.1, 10, 8), toon(i % 2 ? '#8d5bff' : '#e0324c'));
    gem.position.set(Math.cos(a) * r * 0.96, r * 0.8, Math.sin(a) * r * 0.96);
    crown.add(spike, gem);
  }
  return crown;
}

/** 변신한 KINGER 표시: 어떤 파이터의 모습이든 비뚤어진 왕관과 보랏빛 테두리가 남는다. root 크기를 바꾸기 전에 부른다 */
export function wearStolenCrown(root: THREE.Group) {
  const box = new THREE.Box3().setFromObject(root);
  const top = Number.isFinite(box.max.y) ? Math.max(1.1, Math.min(1.9, box.max.y)) : 1.5;
  const crown = stolenCrown(0.3);
  crown.position.set(0.04, top + 0.06, 0.02);
  crown.rotation.set(0.1, 0, -0.28);
  crown.name = 'stolenCrown';
  const aura = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.62, top * 0.75, 28, 1, true),
    new THREE.MeshBasicMaterial({ color: '#a274ff', transparent: true, opacity: 0.28, depthWrite: false, side: THREE.BackSide }),
  );
  aura.position.y = top * 0.4;
  const rim = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.54, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#a274ff', transparent: true, opacity: 0.95, depthWrite: false }));
  rim.position.y = 0.03;
  root.add(crown, aura, rim);
  root.userData.disposeCrown = () => {
    for (const o of [crown, aura, rim]) o.traverse((m) => (m as THREE.Mesh).isMesh && (m as THREE.Mesh).geometry.dispose());
    (aura.material as THREE.Material).dispose();
    (rim.material as THREE.Material).dispose();
  };
}

/** KINGER: 가만히 들고 있을 때 검을 바깥으로 눕히는 각도(얼굴을 가리지 않게) */
const SWORD_REST_TILT = -0.75;

function buildKinger(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.56, torsoD: 0.4, headR: 0.36, headLift: 0.86,
    legR: 0.105, legLen: 0.25, legX: 0.14, armR: 0.095, armLen: 0.3, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: '#2b2a38', legs: c.dark, shoes: c.dark, skin: c.skin, hands: '#2b2a38' });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.19, spread: 0.33, y: -0.12 });
  // 짧고 헝클어진 검붉은 머리
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.06, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55)), toon('#5a2030'));
  hair.rotation.x = -0.3;
  hair.position.z = -r * 0.05;
  rig.head.add(hair);
  // 비웃는 입
  const smirk = part(g.add(new THREE.CapsuleGeometry(r * 0.04, r * 0.26, 3, 8)), toon(DARK_INK), { outline: false });
  smirk.rotation.z = Math.PI / 2 + 0.3;
  smirk.position.set(r * 0.12, -r * 0.45, r * 0.88);
  rig.head.add(smirk);
  // 머리보다 큰 왕관이 한쪽 눈까지 비뚤게 내려와 있다
  const crown = stolenCrown(r * 1.12);
  crown.traverse((o) => (o as THREE.Mesh).isMesh && g.add((o as THREE.Mesh).geometry));
  crown.position.set(r * 0.1, r * 0.36, r * 0.06);
  crown.rotation.set(0.12, 0, -0.36);
  rig.head.add(crown);
  // 갑옷: 가슴판의 금 세로줄, 어깨 보호대, 허리띠
  const plate = part(g.add(new RoundedBoxGeometry(p.torsoW * 0.8, p.torsoH * 0.66, 0.08, 2, 0.03)), toon('#3b3a4e'));
  plate.position.set(0, torsoY + 0.05, p.torsoD / 2);
  const stripe = part(g.add(new RoundedBoxGeometry(0.07, p.torsoH * 0.62, 0.04, 1, 0.01)), toon(c.secondary), { outline: false });
  stripe.position.set(0, torsoY + 0.05, p.torsoD / 2 + 0.05);
  const belt = part(g.add(new RoundedBoxGeometry(p.torsoW * 1.04, 0.1, p.torsoD * 1.06, 2, 0.03)), toon(c.secondary));
  belt.position.y = torsoY - p.torsoH * 0.36;
  rig.body.add(plate, stripe, belt);
  for (const s of [-1, 1]) {
    const pad = part(g.add(new THREE.SphereGeometry(0.17, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.6)), toon('#3b3a4e'));
    pad.position.set(s * (p.torsoW / 2 + 0.05), torsoY + p.torsoH * 0.36, 0);
    pad.rotation.z = -s * 0.35;
    const trim = part(g.add(new THREE.TorusGeometry(0.16, 0.022, 8, 22).rotateX(Math.PI / 2)), toon(c.secondary), { outline: false });
    trim.position.copy(pad.position);
    trim.rotation.z = -s * 0.35;
    rig.body.add(pad, trim);
  }
  // 바닥에 끌리는 붉은 망토 + 흰 털 깃·끝단
  const cape = new THREE.Group();
  const cloth = part(g.add(new THREE.CylinderGeometry(0.3, 0.52, 0.98, 20, 1, true, Math.PI * 0.6, Math.PI * 0.8)), toonBoth('#b3202f'));
  cloth.position.y = -0.46;
  cape.add(cloth);
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * (0.66 + i * 0.136);
    const puff = part(g.add(new THREE.SphereGeometry(0.1, 10, 8)), toon('#f4efe6'));
    puff.position.set(Math.sin(a) * 0.53, -0.94, Math.cos(a) * 0.53);
    cape.add(puff);
  }
  const collar = part(g.add(new THREE.TorusGeometry(0.25, 0.085, 10, 24).rotateX(Math.PI / 2)), toon('#f4efe6'));
  cape.add(collar);
  cape.position.set(0, torsoY + p.torsoH * 0.46, -0.05);
  rig.body.add(cape);
  // 가운데가 갈라져 보랏빛 영혼이 새는 넓은 검(날은 로컬 +y)
  const sword = new THREE.Group();
  for (const s of [-1, 1]) {
    const half = new THREE.Shape();
    half.moveTo(s * 0.035, 0.16);
    half.lineTo(s * 0.15, 0.2);
    half.lineTo(s * 0.13, 0.86);
    half.lineTo(s * 0.03, 1.12);
    half.lineTo(s * 0.05, 0.7);
    half.lineTo(s * 0.02, 0.45);
    const blade = part(g.add(new THREE.ExtrudeGeometry(half, { depth: 0.05, bevelEnabled: false }).translate(0, 0, -0.025)), toon('#cdd3e2'));
    sword.add(blade);
  }
  const leak = new THREE.Mesh(g.add(new THREE.PlaneGeometry(0.07, 0.82)), new THREE.MeshBasicMaterial({ color: c.accent, side: THREE.DoubleSide }));
  leak.position.y = 0.58;
  const guard = part(g.add(new RoundedBoxGeometry(0.42, 0.08, 0.1, 2, 0.03)), toon(c.secondary));
  guard.position.y = 0.14;
  const gem = part(g.add(new THREE.SphereGeometry(0.06, 12, 10)), toon(c.accent));
  gem.position.set(0, 0.14, 0.05);
  const grip = part(g.add(new THREE.CylinderGeometry(0.03, 0.03, 0.26, 8)), toon(c.dark));
  sword.add(leak, guard, gem, grip);
  sword.position.copy(rig.handR.position);
  rig.armR.rotation.set(-0.5, 0, 0.15);
  sword.rotation.set(0.95, 0, SWORD_REST_TILT);
  rig.armR.add(sword);
  rig.weapon = sword;
  rig.animate = (t) => {
    leak.scale.x = 0.8 + 0.5 * Math.abs(Math.sin(t * 5));
    cape.rotation.x = 0.1 + 0.05 * Math.sin(t * 2.4);
  };
  return rig;
}

// ───────────────────────── MASQUE: 네 막을 고집하는 가면 배우 ─────────────────────────
function buildMasque(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.46, torsoH: 0.6, torsoD: 0.34, headR: 0.35, headLift: 0.9,
    legR: 0.09, legLen: 0.3, legX: 0.12, armR: 0.08, armLen: 0.32, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.dark, legs: '#3a2c46', shoes: c.dark, skin: '#3a2c46', hands: c.secondary });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  // 반은 웃고 반은 우는 가면: 흰 반쪽과 검은 반쪽
  for (const s of [-1, 1]) {
    const half = part(g.add(new THREE.SphereGeometry(r * 1.05, 20, 16, s > 0 ? Math.PI * 0.5 : 0, Math.PI * 0.5, Math.PI * 0.14, Math.PI * 0.72)), toonBoth(s > 0 ? '#f7f3ea' : '#2a2030'));
    half.position.z = r * 0.03;
    rig.head.add(half);
    const ink = s > 0 ? '#2a2030' : '#f7f3ea';
    // 눈: 웃는 쪽은 위로 휜 활, 우는 쪽은 아래로 휜 활
    const eye = part(g.add(new THREE.TorusGeometry(r * 0.2, r * 0.07, 6, 14, Math.PI)), toon(ink), { outline: false });
    const ex = s * r * 0.4;
    eye.position.set(ex, s > 0 ? r * 0.02 : r * 0.16, r * 0.99);
    eye.rotation.z = s > 0 ? 0 : Math.PI;
    const mouth = part(g.add(new THREE.TorusGeometry(r * 0.34, r * 0.065, 6, 14, Math.PI * 0.5)), toon(ink), { outline: false });
    // 입: 한쪽 끝은 올라가고 한쪽 끝은 내려간다
    mouth.position.set(0, s > 0 ? -r * 0.22 : -r * 0.7, r * 1.02);
    mouth.rotation.z = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    rig.head.add(eye, mouth);
  }
  const tear = part(g.add(new THREE.SphereGeometry(r * 0.08, 10, 8).scale(0.8, 1.4, 0.6)), toon(c.primary), { outline: false });
  tear.position.set(-r * 0.4, -r * 0.16, r * 1.02);
  rig.head.add(tear);
  // 챙이 넓은 모자 + 금띠 + 붉은 깃털
  const hat = new THREE.Group();
  const brim = part(g.add(new THREE.CylinderGeometry(r * 1.35, r * 1.4, r * 0.12, 28)), toon(c.primary));
  const top = part(g.add(new THREE.CylinderGeometry(r * 0.72, r * 0.86, r * 0.62, 24)), toon(c.primary));
  top.position.y = r * 0.34;
  const band = part(g.add(new THREE.CylinderGeometry(r * 0.87, r * 0.89, r * 0.16, 24)), toon(c.accent), { outline: false });
  band.position.y = r * 0.14;
  const feather = part(g.add(new THREE.SphereGeometry(r * 0.55, 14, 10).scale(0.22, 1, 0.42)), toon('#f7f3ea'));
  feather.position.set(r * 0.85, r * 0.72, -r * 0.2);
  feather.rotation.set(-0.5, 0, -0.45);
  hat.add(brim, top, band, feather);
  hat.position.set(0, r * 0.78, -r * 0.08);
  hat.rotation.set(-0.14, 0, 0.12);
  rig.head.add(hat);
  // 주름 잡힌 목 장식
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const ruff = part(g.add(new THREE.SphereGeometry(0.085, 10, 8).scale(1, 0.6, 1)), toon('#f7f3ea'));
    ruff.position.set(Math.cos(a) * 0.23, torsoY + p.torsoH * 0.5, Math.sin(a) * 0.2);
    rig.body.add(ruff);
  }
  // 무대 막을 뜯어 만든 망토: 세로 주름 + 금 술
  const curtain = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.62 + i * 0.127);
    const fold = part(g.add(new THREE.CapsuleGeometry(0.085, 0.62, 4, 10)), toon(i % 2 ? '#8b1c31' : c.primary));
    fold.position.set(Math.sin(a) * 0.33, -0.36, Math.cos(a) * 0.3);
    fold.rotation.set(-Math.cos(a) * 0.2, 0, -Math.sin(a) * -0.2);
    const fringe = part(g.add(new THREE.SphereGeometry(0.055, 8, 6)), toon(c.accent), { outline: false });
    fringe.position.set(Math.sin(a) * 0.41, -0.77, Math.cos(a) * 0.38);
    curtain.add(fold, fringe);
  }
  curtain.position.set(0, torsoY + p.torsoH * 0.42, -0.02);
  rig.body.add(curtain);
  // 앞자락의 금 단추 네 개
  for (let i = 0; i < 4; i++) {
    const b = part(g.add(new THREE.SphereGeometry(0.035, 8, 6)), toon(c.accent), { outline: false });
    b.position.set(0, torsoY + 0.17 - i * 0.115, p.torsoD / 2 + 0.02);
    rig.body.add(b);
  }
  // 금 고리 네 개를 두른 긴 총(두 손으로 든다). 총구는 로컬 +z
  const gun = new THREE.Group();
  const barrel = part(g.add(new THREE.CylinderGeometry(0.04, 0.048, 0.95, 12).rotateX(Math.PI / 2)), toon('#4a4458'));
  barrel.position.z = 0.5;
  const stock = part(g.add(new RoundedBoxGeometry(0.09, 0.14, 0.42, 2, 0.03)), toon('#7a3b2a'));
  stock.position.set(0, -0.04, -0.08);
  gun.add(barrel, stock);
  const bands: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const b = part(g.add(new THREE.TorusGeometry(0.056, 0.019, 8, 18)), toon(c.accent));
    b.position.z = 0.24 + i * 0.2;
    bands.push(b);
    gun.add(b);
  }
  gun.position.set(p.torsoW * 0.36, torsoY + 0.02, p.torsoD / 2 + 0.1);
  gun.rotation.y = -0.12;
  rig.body.add(gun);
  rig.armR.rotation.set(-1.0, 0, 0.1);
  rig.armL.rotation.set(-1.25, 0, 0.55);
  rig.animate = (t) => {
    // 기, 승, 전, 결: 고리가 차례로 커진다
    const beat = Math.floor(t * 2) % 4;
    bands.forEach((b, i) => b.scale.setScalar(i === beat ? 1.35 : 1));
    feather.rotation.x = -0.5 + 0.1 * Math.sin(t * 2.2);
  };
  return rig;
}

/** SIZZLE: 높은 요리사 모자에 빨간 스카프, 오른손에는 몸통만 한 웍 */
function buildSizzle(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.64, torsoH: 0.56, torsoD: 0.44, headR: 0.37, headLift: 0.84,
    legR: 0.115, legLen: 0.22, legX: 0.145, armR: 0.1, armLen: 0.29, shoeH: 0.15,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.secondary, skin: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.33, y: 0.02 });
  for (const s of [-1, 1]) {
    // 불길 모양으로 치켜 올라간 눈썹 + 겹여밈 단추
    const brow = part(g.add(new THREE.CapsuleGeometry(r * 0.07, r * 0.26, 4, 8)), toon(c.dark), { outline: false });
    brow.rotation.z = Math.PI / 2 + s * 0.4;
    brow.position.set(s * r * 0.34, r * 0.34, r * 0.9);
    rig.head.add(brow);
    for (const y of [0.1, -0.05, -0.2]) {
      const b = part(g.add(new THREE.SphereGeometry(0.032, 8, 6)), toon(c.secondary), { outline: false });
      b.position.set(s * 0.11, torsoY + y, p.torsoD / 2 + 0.01);
      rig.body.add(b);
    }
    const whisker = part(g.add(new THREE.CapsuleGeometry(r * 0.07, r * 0.3, 4, 8)), toon(c.dark), { outline: false });
    whisker.rotation.z = Math.PI / 2 - s * 0.5;
    whisker.position.set(s * r * 0.2, -r * 0.34, r * 0.92);
    rig.head.add(whisker);
  }
  const hair = part(g.add(new THREE.SphereGeometry(r * 0.9, 22, 16)), toon(c.dark));
  hair.position.set(0, r * 0.1, -r * 0.2);
  rig.head.add(hair);
  // 목에 두른 스카프
  const scarf = part(g.add(new THREE.TorusGeometry(0.2, 0.075, 10, 24)), toon(c.secondary));
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = torsoY + p.torsoH / 2;
  rig.body.add(scarf);
  const knot = part(g.add(new THREE.ConeGeometry(0.1, 0.22, 4)), toon(c.secondary));
  knot.rotation.x = Math.PI;
  knot.position.set(0, torsoY + p.torsoH / 2 - 0.12, p.torsoD / 2 + 0.02);
  rig.body.add(knot);
  // 부풀어 오른 요리사 모자
  const band = part(g.add(new THREE.CylinderGeometry(r * 0.86, r * 0.82, r * 0.5, 24)), toon(c.primary));
  band.position.y = r * 0.82;
  rig.head.add(band);
  const ribbon = part(g.add(new THREE.CylinderGeometry(r * 0.88, r * 0.85, r * 0.14, 24)), toon(c.secondary), { outline: false });
  ribbon.position.y = r * 0.64;
  rig.head.add(ribbon);
  for (const [x, y, z, k] of [[-0.45, 1.36, 0.1, 0.52], [0.45, 1.36, 0.1, 0.52], [0, 1.4, 0.4, 0.5], [0, 1.4, -0.4, 0.52], [0, 1.68, 0, 0.6]] as const) {
    const puff = part(g.add(new THREE.SphereGeometry(r * k, 16, 12)), toon(c.primary));
    puff.position.set(r * x, r * y, r * z);
    rig.head.add(puff);
  }
  // 웍: 움푹한 쇠 그릇 + 긴 나무 손잡이 + 안에서 이는 불꽃
  const wok = new THREE.Group();
  const bowl = part(g.add(new THREE.SphereGeometry(0.36, 24, 12, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45)), toonBoth(c.dark), { outline: false });
  bowl.position.y = 0.16;
  wok.add(bowl);
  const lip = part(g.add(new THREE.TorusGeometry(0.355, 0.035, 8, 32)), toon('#58616e'));
  lip.rotation.x = Math.PI / 2;
  lip.position.y = 0.105;
  wok.add(lip);
  const handle = part(g.add(new THREE.CylinderGeometry(0.045, 0.045, 0.4, 10)), toon('#9a5b2e'));
  handle.rotation.x = Math.PI / 2;
  handle.position.set(0, 0.1, -0.52);
  wok.add(handle);
  const flames: THREE.Mesh[] = [];
  for (const [x, z, k] of [[0, 0, 1], [-0.15, 0.06, 0.7], [0.15, 0.04, 0.75], [0.02, -0.15, 0.6]] as const) {
    const f = part(g.add(new THREE.ConeGeometry(0.11 * k + 0.03, 0.42 * k, 10).translate(0, 0.2 * k, 0)), toon(k > 0.9 ? c.accent : '#ff7a2e'), { outline: false });
    f.position.set(x, 0.02, z);
    flames.push(f);
    wok.add(f);
  }
  wok.position.copy(rig.handR.position).add(new THREE.Vector3(-0.1, -0.52, 0.06));
  wok.rotation.x = Math.PI / 2;
  // 팔을 앞으로 뻗어 웍을 받친다: 팔 회전만큼 되돌려 그릇이 위를 보게 한다
  rig.armR.rotation.x = -1.2;
  wok.rotation.x = 1.2;
  rig.armR.add(wok);
  rig.armL.rotation.set(-0.35, 0, -0.3);
  rig.animate = (t) => {
    flames.forEach((f, i) => f.scale.set(1, 0.85 + 0.3 * Math.sin(t * (9 + i * 2) + i * 2), 1));
  };
  return rig;
}

/** DOZE: 줄무늬 잠옷에 취침 모자를 쓴 양. 품에는 커다란 솜베개 */
function buildDoze(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.54, torsoD: 0.5, headR: 0.34, headLift: 0.86,
    legR: 0.1, legLen: 0.2, legX: 0.15, armR: 0.1, armLen: 0.25, shoeH: 0.13,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.secondary, shoes: c.dark, skin: c.skin, hands: c.dark });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  // 잠옷의 흰 세로줄 + 단추
  for (const x of [-0.2, 0.2]) {
    const stripe = part(g.add(new RoundedBoxGeometry(0.06, p.torsoH * 0.86, 0.03, 1, 0.012)), toon(c.primary), { outline: false });
    stripe.position.set(x, torsoY, p.torsoD / 2 + 0.005);
    rig.body.add(stripe);
  }
  // 몽실한 양털: 목둘레와 머리
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const w = part(g.add(new THREE.SphereGeometry(0.13, 12, 10)), toon(c.primary));
    w.position.set(Math.cos(a) * 0.25, torsoY + p.torsoH / 2 - 0.01, Math.sin(a) * 0.21);
    rig.body.add(w);
  }
  for (const [x, y, z, k] of [[0, 0.72, 0.42, 0.42], [-0.5, 0.62, 0.12, 0.42], [0.5, 0.62, 0.12, 0.42], [-0.62, 0.16, -0.32, 0.44], [0.62, 0.16, -0.32, 0.44], [0, 0.72, -0.42, 0.56], [-0.32, -0.1, -0.72, 0.5], [0.32, -0.1, -0.72, 0.5]] as const) {
    const w = part(g.add(new THREE.SphereGeometry(r * k, 14, 10)), toon(c.primary));
    w.position.set(r * x, r * y, r * z);
    rig.head.add(w);
  }
  for (const s of [-1, 1]) {
    // 처진 귀
    const ear = part(g.add(new THREE.SphereGeometry(r * 0.3, 14, 10).scale(1.4, 0.5, 0.7)), toon(c.skin));
    ear.position.set(s * r * 1.12, r * 0.12, 0);
    ear.rotation.z = -s * 0.5;
    rig.head.add(ear);
    // 반쯤 감긴 눈
    const eye = part(g.add(new THREE.SphereGeometry(r * 0.17, 14, 10)), toon(EYE_WHITE), { outline: false });
    eye.scale.set(1, 0.6, 0.5);
    eye.position.set(s * r * 0.36, r * 0.02, r * 0.87);
    rig.head.add(eye);
    const pupil = part(g.add(new THREE.SphereGeometry(r * 0.09, 10, 8)), toon(DARK_INK), { outline: false });
    pupil.position.set(s * r * 0.36, -r * 0.02, r * 0.95);
    rig.head.add(pupil);
    const lid = part(g.add(new THREE.CapsuleGeometry(r * 0.055, r * 0.26, 4, 8)), toon(c.dark), { outline: false });
    lid.rotation.z = Math.PI / 2 - s * 0.15;
    lid.position.set(s * r * 0.36, r * 0.1, r * 0.96);
    rig.head.add(lid);
  }
  const snout = part(g.add(new THREE.SphereGeometry(r * 0.36, 16, 12).scale(1, 0.7, 0.7)), toon('#7a6880'));
  snout.position.set(0, -r * 0.4, r * 0.8);
  rig.head.add(snout);
  // 취침 모자: 옆으로 꺾여 방울이 달랑인다
  const cap = new THREE.Group();
  const cone = part(g.add(new THREE.ConeGeometry(r * 0.72, r * 1.1, 20).translate(0, r * 0.45, 0)), toon(c.secondary));
  cap.add(cone);
  const cuff = part(g.add(new THREE.TorusGeometry(r * 0.68, r * 0.15, 10, 24)), toon(c.accent));
  cuff.rotation.x = Math.PI / 2;
  cap.add(cuff);
  const tail = new THREE.Group();
  const tip = part(g.add(new THREE.ConeGeometry(r * 0.3, r * 0.9, 14).translate(0, r * 0.4, 0)), toon(c.secondary));
  tail.add(tip);
  const pom = part(g.add(new THREE.SphereGeometry(r * 0.24, 14, 10)), toon(c.accent));
  pom.position.y = r * 0.95;
  tail.add(pom);
  tail.position.y = r * 0.8;
  tail.rotation.z = -1.7;
  cap.add(tail);
  cap.position.set(0, r * 0.95, -r * 0.1);
  cap.rotation.x = -0.12;
  rig.head.add(cap);
  // 두 팔로 안은 솜베개
  const pillow = new THREE.Group();
  const cushion = part(g.add(new RoundedBoxGeometry(0.62, 0.42, 0.24, 5, 0.11)), toon(c.primary));
  pillow.add(cushion);
  const patch = part(g.add(new THREE.SphereGeometry(0.1, 14, 10).scale(1, 1, 0.3)), toon(c.accent), { outline: false });
  patch.position.set(0.12, 0.02, 0.115);
  pillow.add(patch);
  pillow.position.set(0, torsoY - 0.02, 0.42);
  pillow.rotation.z = 0.12;
  rig.body.add(pillow);
  rig.armL.rotation.set(-1.0, 0, 0.3);
  rig.armR.rotation.set(-1.0, 0, -0.3);
  rig.animate = (t) => {
    tail.rotation.z = -1.7 + 0.12 * Math.sin(t * 2.4);
    pillow.scale.setScalar(1 + 0.03 * Math.sin(t * 2.2));
  };
  return rig;
}

/** HIVE: 챙 넓은 망사 모자를 쓴 할머니. 등에는 꿀이 흘러내리는 단지, 둘레로 벌이 돈다 */
function buildHive(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.56, torsoD: 0.46, headR: 0.36, headLift: 0.8,
    legR: 0.1, legLen: 0.16, legX: 0.14, armR: 0.095, armLen: 0.26, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.secondary, skin: c.skin, hands: '#fbf6e8' });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.14, spread: 0.34, y: 0 });
  // 앞치마 치마
  const skirt = part(g.add(new THREE.CylinderGeometry(0.33, 0.46, 0.34, 24)), toon(c.primary));
  skirt.position.y = torsoY - 0.3;
  rig.body.add(skirt);
  const apron = part(g.add(new RoundedBoxGeometry(0.4, 0.52, 0.05, 2, 0.02)), toon(c.secondary));
  apron.position.set(0, torsoY - 0.16, 0.4);
  apron.rotation.x = -0.3;
  rig.body.add(apron);
  // 흰 머리(옆머리 + 뒤 쪽머리)와 동그란 안경
  const grey = '#eceaf0';
  for (const s of [-1, 1]) {
    const curl = part(g.add(new THREE.SphereGeometry(r * 0.36, 14, 10)), toon(grey));
    curl.position.set(s * r * 0.85, r * 0.12, r * 0.12);
    rig.head.add(curl);
    const rim = part(g.add(new THREE.TorusGeometry(r * 0.24, r * 0.045, 8, 22)), toon(c.accent), { outline: false });
    rim.position.set(s * r * 0.34, 0, r * 0.98);
    rig.head.add(rim);
    const blush = part(g.add(new THREE.SphereGeometry(r * 0.15, 10, 8).scale(1, 0.8, 0.3)), toon('#f29a8a'), { outline: false });
    blush.position.set(s * r * 0.55, -r * 0.36, r * 0.78);
    rig.head.add(blush);
  }
  const bun = part(g.add(new THREE.SphereGeometry(r * 0.46, 16, 12)), toon(grey));
  bun.position.set(0, r * 0.05, -r * 0.95);
  rig.head.add(bun);
  const smile = part(g.add(new THREE.TorusGeometry(r * 0.17, r * 0.035, 6, 14, Math.PI)), toon(c.dark), { outline: false });
  smile.rotation.z = Math.PI;
  smile.position.set(0, -r * 0.34, r * 0.92);
  rig.head.add(smile);
  // 챙 넓은 모자 + 뒤로 걷어 올린 망사
  const brim = part(g.add(new THREE.CylinderGeometry(r * 1.55, r * 1.62, r * 0.12, 32)), toon('#f2e3b8'));
  brim.position.y = r * 0.6;
  brim.rotation.x = -0.08;
  rig.head.add(brim);
  const crown = part(g.add(new THREE.SphereGeometry(r * 0.88, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)), toon('#f2e3b8'));
  crown.position.y = r * 0.62;
  rig.head.add(crown);
  const band = part(g.add(new THREE.CylinderGeometry(r * 0.9, r * 0.92, r * 0.18, 26)), toon(c.secondary), { outline: false });
  band.position.y = r * 0.74;
  rig.head.add(band);
  const veil = new THREE.Mesh(
    g.add(new THREE.CylinderGeometry(r * 1.5, r * 1.25, r * 1.1, 28, 1, true, Math.PI * 0.55, Math.PI * 0.9)),
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false }),
  );
  veil.position.y = r * 0.05;
  rig.head.add(veil);
  // 등에 멘 꿀단지
  const pot = new THREE.Group();
  const jar = part(g.add(new THREE.SphereGeometry(0.3, 22, 16).scale(1, 1.05, 0.9)), toon(c.accent));
  pot.add(jar);
  const neck = part(g.add(new THREE.CylinderGeometry(0.21, 0.21, 0.1, 22)), toon('#b9651a'));
  neck.position.y = 0.3;
  pot.add(neck);
  for (const [x, y, k] of [[-0.12, 0.2, 1], [0.05, 0.14, 1.3], [0.17, 0.22, 0.8]] as const) {
    const drip = part(g.add(new THREE.CapsuleGeometry(0.045, 0.12 * k, 4, 10)), toon('#ffcf3f'), { outline: false });
    drip.position.set(x, y, -0.25);
    pot.add(drip);
  }
  pot.position.set(0, torsoY + 0.06, -0.46);
  rig.body.add(pot);
  // 작은 벌집 훈연기(오른손)
  const smoker = new THREE.Group();
  const can = part(g.add(new THREE.CylinderGeometry(0.11, 0.13, 0.26, 16)), toon('#9aa3ad'));
  smoker.add(can);
  const spout = part(g.add(new THREE.ConeGeometry(0.1, 0.2, 14)), toon('#9aa3ad'));
  spout.position.set(0, 0.2, 0.05);
  spout.rotation.x = 0.5;
  smoker.add(spout);
  smoker.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.02, 0.16));
  smoker.rotation.x = 0.7;
  rig.armR.add(smoker);
  rig.armR.rotation.x = -0.8;
  rig.armL.rotation.set(-0.45, 0, -0.2);
  // 둘레를 도는 벌 세 마리
  const bees: THREE.Group[] = [];
  for (let i = 0; i < 3; i++) {
    const bee = new THREE.Group();
    const b = part(g.add(new THREE.SphereGeometry(0.075, 12, 10).scale(1.35, 1, 1)), toon('#ffc928'));
    const st = part(g.add(new THREE.TorusGeometry(0.068, 0.02, 6, 14).rotateY(Math.PI / 2)), toon(DARK_INK), { outline: false });
    bee.add(b, st);
    for (const s of [-1, 1]) {
      const wing = part(g.add(new THREE.SphereGeometry(0.06, 8, 6).scale(0.8, 0.2, 1.2)), toon('#ffffff'), { outline: false });
      wing.position.set(0, 0.08, s * 0.06);
      bee.add(wing);
    }
    bees.push(bee);
    rig.body.add(bee);
  }
  rig.animate = (t) => {
    bees.forEach((bee, i) => {
      const a = t * (1.5 + i * 0.25) + (i * Math.PI * 2) / 3;
      bee.position.set(Math.cos(a) * 0.72, torsoY + 0.25 + 0.16 * Math.sin(t * 3 + i * 2), Math.sin(a) * 0.66);
      bee.rotation.y = -a - Math.PI / 2;
    });
  };
  return rig;
}

/** KETTLE: 몸통이 통째로 둥근 주전자인 기사. 앞으로 뻗은 주둥이와 뚜껑에서 김이 샌다 */
function buildKettle(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.8, torsoH: 0.62, torsoD: 0.66, headR: 0.31, headLift: 1.12,
    legR: 0.13, legLen: 0.16, legX: 0.19, armR: 0.12, armLen: 0.28, shoeH: 0.16,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: c.secondary, skin: c.primary, hands: c.primary });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  rig.torso.visible = false;
  // 주전자 몸통 + 파란 띠 + 바닥 굽
  const belly = part(g.add(new THREE.SphereGeometry(0.52, 30, 22).scale(1, 0.84, 0.94)), toon(c.primary));
  belly.position.y = torsoY;
  rig.body.add(belly);
  const sash = part(g.add(new THREE.TorusGeometry(0.5, 0.055, 10, 36).scale(1, 0.94, 1)), toon(c.secondary), { outline: false });
  sash.rotation.x = Math.PI / 2;
  sash.position.y = torsoY + 0.02;
  rig.body.add(sash);
  const crest = part(g.add(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 6)), toon(c.accent));
  crest.rotation.x = Math.PI / 2;
  crest.position.set(-0.12, torsoY + 0.02, 0.5);
  rig.body.add(crest);
  const lid = part(g.add(new THREE.CylinderGeometry(0.3, 0.36, 0.09, 26)), toon(c.secondary));
  lid.position.y = torsoY + 0.42;
  rig.body.add(lid);
  // 앞으로 휘어 오르는 주둥이
  const spout = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, -0.12, 0), new THREE.Vector3(0, -0.06, 0.2), new THREE.Vector3(0, 0.12, 0.3), new THREE.Vector3(0, 0.24, 0.42)]);
  const pipe = part(g.add(new THREE.TubeGeometry(curve, 16, 0.085, 12)), toon(c.primary));
  spout.add(pipe);
  const mouth = part(g.add(new THREE.TorusGeometry(0.088, 0.03, 8, 18)), toon(c.accent));
  mouth.position.set(0, 0.24, 0.42);
  mouth.rotation.x = -0.7;
  spout.add(mouth);
  spout.position.set(0.24, torsoY, 0.38);
  rig.body.add(spout);
  // 등 뒤의 둥근 손잡이
  const grip = part(g.add(new THREE.TorusGeometry(0.25, 0.055, 10, 24, Math.PI)), toon(c.dark));
  grip.rotation.set(0, -Math.PI / 2, Math.PI / 2);
  grip.position.set(0, torsoY + 0.02, -0.46);
  rig.body.add(grip);
  // 투구: 가로 눈구멍과 깃 대신 뚜껑 꼭지
  const visor = part(g.add(new RoundedBoxGeometry(r * 1.45, r * 0.4, r * 0.5, 3, r * 0.14)), toon(c.dark), { outline: false });
  visor.position.set(0, r * 0.08, r * 0.74);
  rig.head.add(visor);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(g.add(new THREE.SphereGeometry(r * 0.13, 12, 10)), new THREE.MeshBasicMaterial({ color: '#ffd9a0' }));
    eye.position.set(s * r * 0.34, r * 0.08, r * 0.99);
    rig.head.add(eye);
    const pad = part(g.add(new THREE.SphereGeometry(0.17, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)), toon(c.secondary));
    pad.position.set(s * 0.5, torsoY + 0.2, 0);
    rig.body.add(pad);
  }
  const rimBand = part(g.add(new THREE.TorusGeometry(r * 0.97, r * 0.09, 8, 28)), toon(c.secondary), { outline: false });
  rimBand.rotation.x = Math.PI / 2;
  rimBand.position.y = r * 0.42;
  rig.head.add(rimBand);
  const knob = part(g.add(new THREE.SphereGeometry(r * 0.24, 14, 10)), toon(c.accent));
  knob.position.y = r * 1.1;
  rig.head.add(knob);
  // 주둥이에서 피어오르는 김
  const puffs: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(g.add(new THREE.SphereGeometry(0.1, 12, 10)), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, depthWrite: false }));
    puffs.push(m);
    rig.body.add(m);
  }
  rig.armL.position.x -= 0.1;
  rig.armR.position.x += 0.1;
  rig.armL.rotation.set(-0.3, 0, -0.35);
  rig.armR.rotation.set(-0.3, 0, 0.35);
  rig.animate = (t) => {
    puffs.forEach((m, i) => {
      const k = (t * 0.7 + i / 3) % 1;
      m.position.set(0.24 + 0.06 * Math.sin(t * 3 + i * 2), torsoY + 0.3 + 0.5 * k, 0.84 + 0.12 * k);
      m.scale.setScalar(0.5 + 1.1 * k);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.65 * (1 - k);
    });
  };
  return rig;
}

/** RALLY: 머리띠를 두른 탁구 코치. 오른손에 얼굴만 한 라켓, 목에는 호루라기 */
function buildRally(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.62, torsoH: 0.56, torsoD: 0.42, headR: 0.37, headLift: 0.84,
    legR: 0.115, legLen: 0.23, legX: 0.145, armR: 0.1, armLen: 0.29, shoeH: 0.15,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.primary, shoes: c.secondary, skin: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.18, spread: 0.34, y: 0 });
  // 짧은 곱슬머리 + 머리띠
  for (const [x, y, z, k] of [[0, 0.78, 0.2, 0.42], [-0.45, 0.68, 0.05, 0.42], [0.45, 0.68, 0.05, 0.42], [0, 0.8, -0.35, 0.5], [-0.6, 0.35, -0.4, 0.42], [0.6, 0.35, -0.4, 0.42], [0, 0.05, -0.62, 0.62], [-0.45, -0.1, -0.55, 0.5], [0.45, -0.1, -0.55, 0.5]] as const) {
    const h = part(g.add(new THREE.SphereGeometry(r * k, 14, 10)), toon(c.dark));
    h.position.set(r * x, r * y, r * z);
    rig.head.add(h);
  }
  const band = part(g.add(new THREE.TorusGeometry(r * 0.95, r * 0.13, 10, 32)), toon(c.accent));
  band.rotation.x = Math.PI / 2 - 0.14;
  band.position.y = r * 0.4;
  rig.head.add(band);
  for (const s of [-1, 1]) {
    const brow = part(g.add(new THREE.CapsuleGeometry(r * 0.055, r * 0.24, 4, 8)), toon(c.dark), { outline: false });
    brow.rotation.z = Math.PI / 2 + s * 0.2;
    brow.position.set(s * r * 0.34, r * 0.24, r * 0.95);
    rig.head.add(brow);
    // 운동복 어깨·바지 흰 줄
    const stripe = part(g.add(new RoundedBoxGeometry(0.06, p.torsoH * 0.9, 0.2, 1, 0.012)), toon(c.secondary), { outline: false });
    stripe.position.set(s * (p.torsoW / 2 - 0.02), torsoY, 0);
    rig.body.add(stripe);
  }
  const grin = part(g.add(new RoundedBoxGeometry(r * 0.42, r * 0.14, r * 0.08, 2, r * 0.04)), toon(EYE_WHITE), { outline: false });
  grin.position.set(0, -r * 0.4, r * 0.9);
  rig.head.add(grin);
  const zip = part(g.add(new RoundedBoxGeometry(0.035, p.torsoH * 0.8, 0.03, 1, 0.01)), toon(c.secondary), { outline: false });
  zip.position.set(0, torsoY, p.torsoD / 2 + 0.005);
  rig.body.add(zip);
  // 호루라기
  const whistle = part(g.add(new THREE.CylinderGeometry(0.06, 0.06, 0.07, 14)), toon('#ffd24a'));
  whistle.rotation.z = Math.PI / 2;
  whistle.position.set(0, torsoY + 0.06, p.torsoD / 2 + 0.07);
  rig.body.add(whistle);
  // 손목 보호대 + 큰 라켓
  const wrist = part(g.add(new THREE.CylinderGeometry(0.125, 0.125, 0.09, 16)), toon(c.secondary), { outline: false });
  wrist.position.copy(rig.handL.position).add(new THREE.Vector3(0, 0.12, 0));
  rig.armL.add(wrist);
  const paddle = new THREE.Group();
  const face = part(g.add(new THREE.CylinderGeometry(0.31, 0.31, 0.05, 30)), toon(c.accent));
  const back = part(g.add(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 30)), toon(c.dark), { outline: false });
  back.position.y = -0.025;
  const grip = part(g.add(new RoundedBoxGeometry(0.1, 0.08, 0.3, 2, 0.03)), toon('#c98d4f'));
  grip.position.z = -0.42;
  const ball = part(g.add(new THREE.SphereGeometry(0.09, 14, 10)), toon('#ffffff'));
  paddle.add(face, back, grip, ball);
  paddle.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.36, 0.04));
  paddle.rotation.x = 1.15;
  rig.armR.rotation.x = -1.15;
  rig.armR.add(paddle);
  rig.armL.rotation.set(-0.2, 0, -0.3);
  rig.animate = (t) => {
    ball.position.y = 0.12 + 0.42 * Math.abs(Math.sin(t * 3.2));
  };
  return rig;
}

// ───────────────────────── SKID: 롤러스케이트를 탄 식당 점원 ─────────────────────────
function buildSkid(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.56, torsoH: 0.54, torsoD: 0.38, headR: 0.37, headLift: 0.84,
    legR: 0.1, legLen: 0.26, legX: 0.14, armR: 0.09, armLen: 0.28, shoeH: 0.15,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.skin, shoes: c.secondary, skin: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.19, spread: 0.34, y: 0 });
  // 롤러스케이트 바퀴
  const wheels: THREE.Mesh[] = [];
  for (const leg of rig.legs) {
    for (const z of [-0.07, 0.15]) {
      for (const s of [-1, 1]) {
        const w = part(g.add(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 12).rotateZ(Math.PI / 2)), toon(c.accent));
        w.position.set(s * 0.08, 0.02 - leg.position.y, z);
        leg.add(w);
        wheels.push(w);
      }
    }
  }
  // 줄무늬 반바지 치마 + 앞치마
  const skirt = part(g.add(new THREE.CylinderGeometry(0.28, 0.42, 0.26, 24)), toon(c.secondary));
  skirt.position.y = torsoY - 0.28;
  rig.body.add(skirt);
  const apron = part(g.add(new RoundedBoxGeometry(0.34, 0.5, 0.05, 2, 0.02)), toon('#ffffff'));
  apron.position.set(0, torsoY - 0.06, 0.25);
  apron.rotation.x = -0.18;
  rig.body.add(apron);
  for (const s of [-1, 1]) {
    const bow = part(g.add(new THREE.ConeGeometry(0.07, 0.14, 12).rotateZ(s * Math.PI / 2)), toon(c.accent));
    bow.position.set(s * 0.07, torsoY + 0.2, 0.25);
    rig.body.add(bow);
  }
  // 뒤로 묶은 머리 + 종이 모자
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.07, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.5)), toon(c.dark));
  hair.position.set(0, r * 0.08, -r * 0.1);
  hair.rotation.x = -0.35;
  rig.head.add(hair);
  const tail = part(g.add(new THREE.CapsuleGeometry(r * 0.3, r * 0.9, 6, 12)), toon(c.dark));
  tail.position.set(0, r * 0.1, -r * 1.35);
  tail.rotation.x = 0.75;
  rig.head.add(tail);
  const tie = part(g.add(new THREE.TorusGeometry(r * 0.24, r * 0.1, 8, 16)), toon(c.accent), { outline: false });
  tie.position.set(0, r * 0.45, -r * 1.02);
  rig.head.add(tie);
  const cap = part(g.add(new RoundedBoxGeometry(r * 1.15, r * 0.5, r * 0.62, 2, r * 0.14)), toon(c.primary));
  cap.position.set(0, r * 1.02, 0);
  cap.rotation.z = 0.12;
  rig.head.add(cap);
  const capBand = part(g.add(new RoundedBoxGeometry(r * 1.18, r * 0.16, r * 0.66, 2, r * 0.05)), toon(c.secondary), { outline: false });
  capBand.position.set(0, r * 0.88, 0);
  capBand.rotation.z = 0.12;
  rig.head.add(capBand);
  const grin = part(g.add(new THREE.TorusGeometry(r * 0.22, r * 0.05, 6, 16, Math.PI)), toon(c.dark), { outline: false });
  grin.rotation.z = Math.PI;
  grin.position.set(0, -r * 0.28, r * 0.93);
  rig.head.add(grin);
  // 왼손 쟁반 위의 컵과 햄버거
  const tray = new THREE.Group();
  const plate = part(g.add(new THREE.CylinderGeometry(0.34, 0.3, 0.05, 28)), toon('#c9d6de'));
  const cup = part(g.add(new THREE.CylinderGeometry(0.09, 0.07, 0.24, 14)), toon(c.accent));
  cup.position.set(-0.13, 0.15, 0.04);
  const straw = part(g.add(new THREE.CylinderGeometry(0.018, 0.018, 0.22, 6)), toon('#ffffff'), { outline: false });
  straw.position.set(-0.1, 0.32, 0.04);
  straw.rotation.z = -0.25;
  const bunLow = part(g.add(new THREE.CylinderGeometry(0.13, 0.13, 0.07, 18)), toon('#d9964a'));
  const patty = part(g.add(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 18)), toon('#7a3f2a'), { outline: false });
  const bunTop = part(g.add(new THREE.SphereGeometry(0.14, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), toon('#e8ab5c'));
  bunLow.position.set(0.12, 0.06, 0);
  patty.position.set(0.12, 0.11, 0);
  bunTop.position.set(0.12, 0.13, 0);
  tray.add(plate, cup, straw, bunLow, patty, bunTop);
  tray.position.set(-0.52, torsoY + 0.34, 0.16);
  rig.body.add(tray);
  rig.armL.rotation.set(-2.5, 0, -0.35);
  rig.armR.rotation.x = -0.5;
  // 오른손 접시
  const dish = part(g.add(new THREE.CylinderGeometry(0.2, 0.13, 0.06, 22)), toon(c.secondary));
  dish.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.06, 0.12));
  dish.rotation.x = 0.5;
  rig.armR.add(dish);
  rig.animate = (t) => {
    for (const w of wheels) w.rotation.x = t * 6;
    tray.rotation.z = 0.06 * Math.sin(t * 2.3);
    tail.rotation.z = 0.18 * Math.sin(t * 2.6);
  };
  return rig;
}

// ───────────────────────── GAVEL: 은퇴한 판사 ─────────────────────────
function buildGavel(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.64, torsoH: 0.58, torsoD: 0.46, headR: 0.36, headLift: 0.82,
    legR: 0.1, legLen: 0.18, legX: 0.14, armR: 0.11, armLen: 0.26, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.dark, skin: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.14, spread: 0.34, y: -0.02 });
  // 바닥까지 오는 법복
  const robe = part(g.add(new THREE.CylinderGeometry(0.34, 0.5, 0.5, 26)), toon(c.primary));
  robe.position.y = torsoY - 0.36;
  rig.body.add(robe);
  const hem = part(g.add(new THREE.CylinderGeometry(0.5, 0.51, 0.06, 26)), toon(c.accent), { outline: false });
  hem.position.y = torsoY - 0.58;
  rig.body.add(hem);
  for (const s of [-1, 1]) {
    // 가슴의 흰 목띠 두 갈래와 법복 금 줄
    const jabot = part(g.add(new RoundedBoxGeometry(0.1, 0.24, 0.04, 2, 0.015)), toon(c.secondary));
    jabot.position.set(s * 0.065, torsoY + 0.1, p.torsoD / 2 + 0.02);
    jabot.rotation.z = s * 0.16;
    rig.body.add(jabot);
    const line = part(g.add(new RoundedBoxGeometry(0.045, 0.56, 0.03, 1, 0.01)), toon(c.accent), { outline: false });
    line.position.set(s * 0.2, torsoY - 0.05, p.torsoD / 2 + 0.01);
    rig.body.add(line);
    const cuff = part(g.add(new THREE.CylinderGeometry(0.15, 0.17, 0.12, 16)), toon(c.accent));
    const hand = s < 0 ? rig.handL : rig.handR;
    cuff.position.copy(hand.position).add(new THREE.Vector3(0, 0.13, 0));
    (s < 0 ? rig.armL : rig.armR).add(cuff);
    // 눈썹과 콧수염
    const brow = part(g.add(new THREE.CapsuleGeometry(r * 0.09, r * 0.26, 4, 8)), toon('#ffffff'), { outline: false });
    brow.rotation.z = Math.PI / 2 + s * 0.35;
    brow.position.set(s * r * 0.35, r * 0.27, r * 0.95);
    rig.head.add(brow);
    const stache = part(g.add(new THREE.CapsuleGeometry(r * 0.12, r * 0.3, 4, 10)), toon('#ffffff'));
    stache.rotation.z = Math.PI / 2 - s * 0.45;
    stache.position.set(s * r * 0.22, -r * 0.36, r * 0.92);
    rig.head.add(stache);
    // 곱슬 가발: 옆으로 말린 세 겹
    for (let i = 0; i < 3; i++) {
      const roll = part(g.add(new THREE.CapsuleGeometry(r * 0.2, r * 0.42, 6, 12).rotateX(Math.PI / 2)), toon(c.secondary));
      roll.position.set(s * r * (0.95 + i * 0.05), r * (0.35 - i * 0.42), -r * 0.05);
      rig.head.add(roll);
    }
  }
  const wig = part(g.add(new THREE.SphereGeometry(r * 1.1, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.52)), toon(c.secondary));
  wig.position.set(0, r * 0.12, -r * 0.08);
  wig.rotation.x = -0.3;
  rig.head.add(wig);
  for (const [x, y, z] of [[-0.45, 0.82, 0.5], [0, 0.95, 0.5], [0.45, 0.82, 0.5], [-0.25, 1.15, 0], [0.25, 1.15, 0]] as const) {
    const curl = part(g.add(new THREE.SphereGeometry(r * 0.27, 12, 10)), toon(c.secondary));
    curl.position.set(r * x, r * y, r * z);
    rig.head.add(curl);
  }
  const nose = part(g.add(new THREE.SphereGeometry(r * 0.16, 12, 10)), toon('#dd9a78'), { outline: false });
  nose.position.set(0, -r * 0.12, r * 1.03);
  rig.head.add(nose);
  // 커다란 법봉
  const mallet = new THREE.Group();
  const pole = part(g.add(new THREE.CylinderGeometry(0.05, 0.06, 0.95, 12)), toon('#8a5a35'));
  const head = part(g.add(new THREE.CylinderGeometry(0.21, 0.21, 0.58, 22).rotateZ(Math.PI / 2)), toon('#9c6237'));
  head.position.y = 0.5;
  mallet.add(pole, head);
  for (const s of [-1, 1]) {
    const band = part(g.add(new THREE.CylinderGeometry(0.235, 0.235, 0.09, 22).rotateZ(Math.PI / 2)), toon(c.accent));
    band.position.set(s * 0.23, 0.5, 0);
    mallet.add(band);
  }
  mallet.position.copy(rig.handR.position).add(new THREE.Vector3(0.02, 0.02, 0.1));
  mallet.rotation.x = 1.35;
  rig.armR.add(mallet);
  rig.armR.rotation.x = -1.1;
  // 왼손의 두루마리
  const scroll = part(g.add(new THREE.CylinderGeometry(0.075, 0.075, 0.36, 14).rotateZ(Math.PI / 2)), toon('#fff8e6'));
  scroll.position.copy(rig.handL.position).add(new THREE.Vector3(0, -0.02, 0.1));
  rig.armL.add(scroll);
  rig.armL.rotation.set(-0.7, 0, 0.15);
  return rig;
}

// ───────────────────────── BLOT: 잉크병을 뒤집어쓴 아이 ─────────────────────────
function buildBlot(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.46, torsoD: 0.38, headR: 0.38, headLift: 0.86,
    legR: 0.105, legLen: 0.16, legX: 0.13, armR: 0.095, armLen: 0.22, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: c.primary, skin: c.skin, hands: c.primary });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.21, spread: 0.36, y: -0.08 });
  // 머리에 거꾸로 쓴 잉크병
  const glass = part(g.add(new RoundedBoxGeometry(r * 2.1, r * 1.35, r * 2.05, 4, r * 0.35)), toon(c.primary));
  glass.position.y = r * 1.02;
  rig.head.add(glass);
  const base = part(g.add(new RoundedBoxGeometry(r * 1.85, r * 0.18, r * 1.8, 3, r * 0.08)), toon('#8f86ea'));
  base.position.y = r * 1.74;
  rig.head.add(base);
  const label = part(g.add(new RoundedBoxGeometry(r * 1.15, r * 0.66, r * 0.06, 2, r * 0.03)), toon('#fff6dd'));
  label.position.set(0, r * 1.12, r * 1.04);
  rig.head.add(label);
  const spot = part(g.add(new THREE.SphereGeometry(r * 0.2, 14, 10).scale(1, 1.15, 0.25)), toon(c.dark), { outline: false });
  spot.position.set(0, r * 1.1, r * 1.09);
  rig.head.add(spot);
  // 병 입구 테두리에서 흘러내리는 잉크
  const rim = part(g.add(new THREE.TorusGeometry(r * 0.98, r * 0.13, 10, 30).rotateX(Math.PI / 2)), toon(c.accent));
  rim.position.y = r * 0.36;
  rig.head.add(rim);
  for (const [a, l] of [[0.95, 0.5], [2.35, 0.34], [3.6, 0.6], [5.1, 0.42], [1.75, 0.2]] as const) {
    const drip = part(g.add(new THREE.CapsuleGeometry(r * 0.12, r * l, 4, 10)), toon(c.primary));
    drip.position.set(Math.cos(a) * r * 0.99, r * (0.24 - l / 2), Math.sin(a) * r * 0.99);
    rig.head.add(drip);
  }
  const mouth = part(g.add(new THREE.SphereGeometry(r * 0.14, 12, 10).scale(1, 1.1, 0.4)), toon('#7a2f45'), { outline: false });
  mouth.position.set(0, -r * 0.44, r * 0.88);
  rig.head.add(mouth);
  // 멜빵바지와 옷에 튄 얼룩
  const bib = part(g.add(new RoundedBoxGeometry(0.36, 0.3, 0.05, 2, 0.02)), toon(c.dark));
  bib.position.set(0, torsoY - 0.06, p.torsoD / 2 + 0.01);
  rig.body.add(bib);
  for (const [x, y, z, k] of [[-0.19, 0.12, 0.19, 0.07], [0.2, 0.05, 0.19, 0.055], [0.1, 0.17, 0.19, 0.04]] as const) {
    const s = part(g.add(new THREE.SphereGeometry(k, 10, 8).scale(1, 1.1, 0.35)), toon(c.primary), { outline: false });
    s.position.set(x, torsoY + y, z);
    rig.body.add(s);
  }
  // 손에 든 잉크 덩이
  const glob = new THREE.Group();
  glob.add(part(g.add(new THREE.SphereGeometry(0.17, 18, 14)), toon(c.primary)));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const b = part(g.add(new THREE.SphereGeometry(0.07, 10, 8)), toon(c.dark), { outline: false });
    b.position.set(Math.cos(a) * 0.13, -0.05, Math.sin(a) * 0.13);
    glob.add(b);
  }
  glob.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.2, 0.02));
  rig.armR.add(glob);
  rig.armR.rotation.x = -1.3;
  rig.armL.rotation.set(-0.3, 0, -0.5);
  // 발밑 얼룩
  const puddle = new THREE.Mesh(g.add(new THREE.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2)), g.mat(new THREE.MeshBasicMaterial({ color: c.primary, transparent: true, opacity: 0.35, depthWrite: false })));
  puddle.position.y = 0.012;
  root.add(puddle);
  rig.animate = (t) => {
    glob.scale.set(1 + 0.08 * Math.sin(t * 5), 1 - 0.08 * Math.sin(t * 5), 1);
    puddle.scale.setScalar(0.9 + 0.1 * Math.sin(t * 2));
  };
  return rig;
}

// ───────────────────────── BAIT: 밀짚모자 낚시꾼 ─────────────────────────
function buildBait(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.64, torsoH: 0.56, torsoD: 0.42, headR: 0.36, headLift: 0.84,
    legR: 0.13, legLen: 0.22, legX: 0.16, armR: 0.11, armLen: 0.3, shoeH: 0.17,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.accent, shoes: c.accent, skin: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.16, spread: 0.34, y: 0 });
  // 장화 목
  for (const leg of rig.legs) {
    const cuff = part(g.add(new THREE.CylinderGeometry(0.165, 0.155, 0.09, 18)), toon(c.dark));
    cuff.position.y = -0.04;
    leg.add(cuff);
  }
  // 주머니 많은 조끼
  for (const s of [-1, 1]) {
    const flap = part(g.add(new RoundedBoxGeometry(0.25, 0.52, 0.06, 2, 0.02)), toon(c.secondary));
    flap.position.set(s * 0.19, torsoY - 0.01, p.torsoD / 2 + 0.01);
    rig.body.add(flap);
    for (const y of [0.1, -0.13]) {
      const pocket = part(g.add(new RoundedBoxGeometry(0.17, 0.14, 0.05, 2, 0.02)), toon('#d9b665'));
      pocket.position.set(s * 0.19, torsoY + y, p.torsoD / 2 + 0.05);
      rig.body.add(pocket);
    }
    const stubble = part(g.add(new THREE.SphereGeometry(r * 0.46, 14, 10).scale(1, 0.75, 0.6)), toon(c.dark), { outline: false });
    stubble.position.set(s * r * 0.3, -r * 0.52, r * 0.55);
    rig.head.add(stubble);
  }
  const mouth = part(g.add(new THREE.CapsuleGeometry(r * 0.045, r * 0.26, 4, 8).rotateZ(Math.PI / 2)), toon('#f6e2c8'), { outline: false });
  mouth.position.set(0, -r * 0.42, r * 0.97);
  rig.head.add(mouth);
  const stalk = part(g.add(new THREE.CylinderGeometry(0.012, 0.018, 0.26, 6)), toon('#c8d86a'), { outline: false });
  stalk.position.set(r * 0.32, -r * 0.35, r * 1.15);
  stalk.rotation.set(1, 0, -0.7);
  rig.head.add(stalk);
  // 밀짚모자(모자 띠에 낚시찌)
  const brim = part(g.add(new THREE.CylinderGeometry(r * 1.6, r * 1.72, r * 0.12, 30)), toon(c.secondary));
  brim.position.y = r * 0.56;
  brim.rotation.x = -0.14;
  rig.head.add(brim);
  const crown = part(g.add(new THREE.CylinderGeometry(r * 0.68, r * 0.92, r * 0.66, 24)), toon(c.secondary));
  crown.position.y = r * 0.9;
  rig.head.add(crown);
  const band = part(g.add(new THREE.CylinderGeometry(r * 0.88, r * 0.94, r * 0.2, 24)), toon(c.accent), { outline: false });
  band.position.y = r * 0.7;
  rig.head.add(band);
  const lure = part(g.add(new THREE.SphereGeometry(r * 0.17, 12, 10)), toon('#ff4f5e'));
  lure.position.set(r * 0.5, r * 0.78, r * 0.72);
  rig.head.add(lure);
  // 등의 물고기 바구니
  const creel = part(g.add(new RoundedBoxGeometry(0.44, 0.36, 0.24, 3, 0.07)), toon('#b98345'));
  creel.position.set(0, torsoY - 0.02, -0.34);
  rig.body.add(creel);
  const fish = part(g.add(new THREE.ConeGeometry(0.1, 0.24, 4)), toon('#8fd0e6'));
  fish.position.set(0.08, torsoY + 0.24, -0.34);
  rig.body.add(fish);
  // 긴 낚싯대
  const rod = new THREE.Group();
  const grip = part(g.add(new THREE.CylinderGeometry(0.05, 0.05, 0.34, 12)), toon(c.dark));
  const pole = part(g.add(new THREE.CylinderGeometry(0.016, 0.036, 1.5, 10)), toon('#e6c58d'));
  pole.position.y = 0.9;
  const reel = part(g.add(new THREE.CylinderGeometry(0.1, 0.1, 0.09, 18).rotateZ(Math.PI / 2)), toon(c.accent));
  reel.position.set(0, 0.2, 0.09);
  const line = part(g.add(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 4)), toon('#ffffff'), { outline: false });
  const bob = part(g.add(new THREE.SphereGeometry(0.075, 14, 10)), toon('#ff4f5e'));
  const dangle = new THREE.Group();
  line.position.y = -0.25;
  bob.position.y = -0.52;
  dangle.add(line, bob);
  dangle.position.y = 1.64;
  rod.add(grip, pole, reel, dangle);
  rod.position.copy(rig.handR.position).add(new THREE.Vector3(0, 0, 0.05));
  rod.rotation.x = 1.75;
  rig.armR.add(rod);
  rig.armR.rotation.x = -1.05;
  rig.armL.rotation.set(-0.5, 0, 0.2);
  rig.animate = (t) => {
    // 줄은 늘 아래로 늘어진다
    dangle.rotation.x = -0.7 + 0.18 * Math.sin(t * 2.4);
    reel.rotation.x = t * 2;
  };
  return rig;
}

// ───────────────────────── FOLIO: 도서관 사서 ─────────────────────────
function buildFolio(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.58, torsoD: 0.38, headR: 0.36, headLift: 0.84,
    legR: 0.1, legLen: 0.26, legX: 0.135, armR: 0.095, armLen: 0.28, shoeH: 0.14,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: c.primary, skin: c.skin });
  const r = p.headR;
  const torsoY = rig.torso.position.y;
  addEyes(rig.head, g, r, { size: 0.16, spread: 0.36, y: 0 });
  // 조끼와 긴 치마
  for (const s of [-1, 1]) {
    const vest = part(g.add(new RoundedBoxGeometry(0.23, 0.54, 0.44, 3, 0.05)), toon(c.primary));
    vest.position.set(s * 0.19, torsoY - 0.01, 0);
    rig.body.add(vest);
    const rim = part(g.add(new THREE.TorusGeometry(r * 0.29, r * 0.055, 8, 24)), toon(c.accent), { outline: false });
    rim.position.set(s * r * 0.37, 0, r * 0.99);
    rig.head.add(rim);
  }
  const bridge = part(g.add(new THREE.CapsuleGeometry(r * 0.035, r * 0.12, 4, 6).rotateZ(Math.PI / 2)), toon(c.accent), { outline: false });
  bridge.position.set(0, r * 0.05, r * 1.04);
  rig.head.add(bridge);
  const skirt = part(g.add(new THREE.CylinderGeometry(0.27, 0.4, 0.34, 24)), toon(c.primary));
  skirt.position.y = torsoY - 0.36;
  rig.body.add(skirt);
  const tie = part(g.add(new THREE.ConeGeometry(0.08, 0.28, 4)), toon(c.accent));
  tie.rotation.x = Math.PI;
  tie.position.set(0, torsoY + 0.08, p.torsoD / 2 + 0.03);
  rig.body.add(tie);
  // 올림머리에 꽂은 연필, 단정한 앞머리
  const hair = part(g.add(new THREE.SphereGeometry(r * 1.08, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.55)), toon(c.dark));
  hair.position.set(0, r * 0.1, -r * 0.1);
  hair.rotation.x = -0.4;
  rig.head.add(hair);
  const bang = part(g.add(new THREE.SphereGeometry(r * 0.5, 16, 10).scale(1.5, 0.55, 0.6)), toon(c.dark));
  bang.position.set(-r * 0.2, r * 0.68, r * 0.55);
  bang.rotation.z = 0.3;
  rig.head.add(bang);
  const bun = part(g.add(new THREE.SphereGeometry(r * 0.48, 16, 12)), toon(c.dark));
  bun.position.set(0, r * 1.02, -r * 0.6);
  rig.head.add(bun);
  const pencil = part(g.add(new THREE.CylinderGeometry(r * 0.06, r * 0.06, r * 1.7, 8)), toon('#f2c14e'));
  pencil.position.copy(bun.position);
  pencil.rotation.z = 1.05;
  rig.head.add(pencil);
  const smile = part(g.add(new THREE.TorusGeometry(r * 0.14, r * 0.035, 6, 14, Math.PI)), toon(c.dark), { outline: false });
  smile.rotation.z = Math.PI;
  smile.position.set(0, -r * 0.38, r * 0.92);
  rig.head.add(smile);
  // 두 손으로 펼쳐 든 커다란 책
  const book = new THREE.Group();
  for (const s of [-1, 1]) {
    const side = new THREE.Group();
    const cover = part(g.add(new RoundedBoxGeometry(0.34, 0.05, 0.46, 2, 0.02)), toon(c.accent));
    const pages = part(g.add(new RoundedBoxGeometry(0.3, 0.07, 0.41, 2, 0.02)), toon('#fffaf0'), { outline: false });
    cover.position.x = pages.position.x = s * 0.17;
    pages.position.y = 0.05;
    side.add(cover, pages);
    for (let i = 0; i < 3; i++) {
      const ln = part(g.add(new THREE.BoxGeometry(0.2, 0.012, 0.025)), toon('#a99fb5'), { outline: false });
      ln.position.set(s * 0.17, 0.09, -0.11 + i * 0.11);
      side.add(ln);
    }
    side.rotation.z = s * 0.28;
    book.add(side);
  }
  const leaf = part(g.add(new THREE.BoxGeometry(0.28, 0.012, 0.38).translate(0.14, 0, 0)), toon('#fffaf0'));
  leaf.position.y = 0.1;
  book.add(leaf);
  book.position.set(0, torsoY - 0.02, 0.48);
  book.rotation.x = 0.55;
  rig.body.add(book);
  rig.armL.rotation.set(-1.05, 0, 0.35);
  rig.armR.rotation.set(-1.05, 0, -0.35);
  // 가끔 책장이 한 장 넘어간다
  rig.animate = (t) => {
    const k = Math.min(1, (t % 2.6) / 0.55);
    leaf.rotation.z = 0.3 + (Math.PI - 0.6) * (k * k * (3 - 2 * k));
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
  bobbin: buildBobbin,
  kinger: buildKinger,
  masque: buildMasque,
  sizzle: buildSizzle,
  doze: buildDoze,
  hive: buildHive,
  kettle: buildKettle,
  rally: buildRally,
  skid: buildSkid,
  gavel: buildGavel,
  blot: buildBlot,
  bait: buildBait,
  folio: buildFolio,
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
  if (opts.shadow !== false) root.add(blobShadow(def.id === 'boulder' || def.id === 'grizzle' || def.id === 'bastion' || def.id === 'cask' || def.id === 'tremor' || def.id === 'kettle' ? 0.85 : 0.65));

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
      // KINGER: 검을 앞으로 곧게 찌르고 되돌린다
      if (def.id === 'kinger' && rig.weapon) {
        let k = preK >= 0 ? -0.25 * Math.min(1, preK / 0.8) : 0;
        if (swingT >= 0) {
          swingT += dt;
          const q = Math.min(1, swingT / 0.3);
          k = q < 0.25 ? q / 0.25 : 1 - (q - 0.25) / 0.75;
          if (q >= 1) swingT = -1;
        }
        const w = Math.max(-0.25, k);
        rig.armR.rotation.set(-0.5 - 1.0 * w, 0, 0.15 * (1 - w));
        rig.weapon.rotation.set(0.95 + 2.1 * w, 0, SWORD_REST_TILT * (1 - Math.max(0, w)));
        rig.body.rotation.y = 0.35 * w;
        rig.body.rotation.x += 0.16 * Math.max(0, w);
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
      else if (def.id === 'tremor' || def.id === 'kiln' || def.id === 'bellows' || def.id === 'kinger') swingT = 0;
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
