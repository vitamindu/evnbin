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

// ───────────────────────── TOTEM / ORBIT / ALEMBIC: 최소 도형 모델(오리지널, 정식 모델은 다음 단계) ─────────────────────────
function buildTotem(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.6, torsoH: 0.54, torsoD: 0.44, headR: 0.38, headLift: 0.86,
    legR: 0.12, legLen: 0.2, legX: 0.15, armR: 0.1, armLen: 0.28, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.secondary, shoes: c.dark, skin: c.skin });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.04 });
  // 이끼 덮개 + 뿔 같은 나뭇가지
  const moss = part(g.add(new THREE.SphereGeometry(r * 1.05, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42)), toon(c.accent));
  moss.position.y = r * 0.1;
  rig.head.add(moss);
  for (const sx of [-1, 1]) {
    const horn = part(g.add(new THREE.ConeGeometry(0.06, 0.34, 8)), toon(c.secondary));
    horn.position.set(sx * r * 0.7, r * 1.05, 0);
    horn.rotation.z = -sx * 0.45;
    rig.head.add(horn);
  }
  // 등에 작은 토템 기둥
  const pole = part(g.add(new THREE.CylinderGeometry(0.08, 0.1, 0.7, 10)), toon(c.secondary));
  pole.position.set(0, rig.torso.position.y + 0.2, -p.torsoD / 2 - 0.1);
  rig.body.add(pole);
  const face = part(g.add(new THREE.SphereGeometry(0.1, 12, 10)), toon(c.accent));
  face.position.set(0, rig.torso.position.y + 0.55, -p.torsoD / 2 - 0.1);
  rig.body.add(face);
  return rig;
}

function buildOrbit(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.5, torsoH: 0.52, torsoD: 0.38, headR: 0.37, headLift: 0.85,
    legR: 0.1, legLen: 0.24, legX: 0.13, armR: 0.09, armLen: 0.27, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.primary, legs: c.dark, shoes: c.dark, skin: c.skin, hands: c.secondary });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.04 });
  // 헤드셋 고리 + 한쪽 눈 망원경
  const hoop = part(g.add(new THREE.TorusGeometry(r * 1.02, 0.04, 8, 28, Math.PI)), toon(c.secondary));
  hoop.rotation.set(0, Math.PI / 2, 0);
  hoop.position.y = r * 0.1;
  rig.head.add(hoop);
  const scope = part(g.add(new THREE.CylinderGeometry(0.06, 0.07, 0.22, 12)), toon(c.accent));
  scope.rotation.x = Math.PI / 2;
  scope.position.set(r * 0.4, r * 0.1, r * 0.95);
  rig.head.add(scope);
  // 등에 작은 위성 접시
  const dish = part(g.add(new THREE.SphereGeometry(0.22, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.4)), toon(c.secondary));
  dish.rotation.x = Math.PI * 0.8;
  dish.position.set(0, rig.torso.position.y + 0.3, -p.torsoD / 2 - 0.12);
  rig.body.add(dish);
  return rig;
}

function buildAlembic(def: FighterDef, root: THREE.Group, g: GeoBag): Rig {
  const c = def.palette;
  const p: Proportions = {
    torsoW: 0.54, torsoH: 0.5, torsoD: 0.4, headR: 0.38, headLift: 0.86,
    legR: 0.11, legLen: 0.18, legX: 0.14, armR: 0.09, armLen: 0.26, shoeH: 0.12,
  };
  const rig = buildHumanoid(root, g, p, { top: c.secondary, legs: c.dark, shoes: c.dark, skin: c.skin, hands: c.primary });
  const r = p.headR;
  addEyes(rig.head, g, r, { size: 0.2, spread: 0.32, y: -0.04 });
  // 보안경(이마 위)
  for (const sx of [-1, 1]) {
    const lens = part(g.add(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.06, 18)), toon(c.accent));
    lens.rotation.x = Math.PI / 2 - 0.5;
    lens.position.set(sx * r * 0.3, r * 0.62, r * 0.66);
    rig.head.add(lens);
  }
  // 허리의 앞치마 띠 + 손에 든 플라스크
  const apron = part(g.add(new RoundedBoxGeometry(p.torsoW * 0.8, p.torsoH * 0.6, 0.05, 2, 0.02)), toon(c.primary));
  apron.position.set(0, rig.torso.position.y - 0.05, p.torsoD / 2 + 0.02);
  rig.body.add(apron);
  rig.armR.rotation.set(-0.7, 0, 0.25);
  const flask = part(g.add(new THREE.SphereGeometry(0.15, 16, 12)), toon(c.primary));
  flask.position.copy(rig.handR.position).add(new THREE.Vector3(0, -0.04, 0.12));
  rig.armR.add(flask);
  const neck = part(g.add(new THREE.CylinderGeometry(0.04, 0.05, 0.14, 8)), toon(c.accent));
  neck.position.copy(flask.position).add(new THREE.Vector3(0, 0.17, 0));
  rig.armR.add(neck);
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
};

/** 캐릭터마다 다른 대기 동작 속도 */
const IDLE: Partial<Record<FighterId, { speed: number; bob: number }>> = {
  rivet: { speed: 2.6, bob: 0.025 },
  volley: { speed: 2.0, bob: 0.018 },
  boulder: { speed: 1.6, bob: 0.03 },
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
  if (opts.shadow !== false) root.add(blobShadow(def.id === 'boulder' || def.id === 'grizzle' ? 0.85 : 0.65));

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

  return {
    id: def.id,
    root,
    update(t, dt) {
      walk += ((moving ? 1 : 0) - walk) * Math.min(1, dt * 12);
      if (moving) walkPhase += dt * 13;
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
      recoil = 1;
    },
    dispose() {
      g.dispose();
      root.removeFromParent();
    },
  };
}
