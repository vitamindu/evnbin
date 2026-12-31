import * as THREE from 'three';
import type { DummyBehavior } from '../../game/types';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { blobShadow, part, toon } from '../toon';

/**
 * 연습장 더미: 스프링 받침 위의 둥근 과녁 로봇(오리지널 디자인).
 * 행동별로 색이 다르다: idle 빨강, patrol 주황, turret 보라(작은 포신).
 */
export interface DummyModel {
  readonly root: THREE.Group;
  update(t: number, dt: number): void;
  setMoving(m: boolean): void;
  attack(): void;
  hit(): void;
  /** 소환물(골렘): 땅에서 솟아오르는 연출을 처음부터 다시 */
  emerge?(): void;
  /** SPARK 포탑: 몸의 팀 링 색(보는 사람 기준 우리 파랑 / 상대 빨강) */
  setTeamColor?(color: string): void;
  dispose(): void;
}

const COLORS: Record<DummyBehavior, string> = { idle: '#e84a4a', patrol: '#ff9a2a', turret: '#9b5cf0', golem: '#6f9a3c', head: '#e8b73a', cabinet: '#8a4dff', depot: '#2f9e8f', drone: '#2f9e8f', cup: '#fbf4e6' };

/** sentry: SPARK가 세운 자동 포탑(turret 더미 중 ownerId가 있는 것). 연습장 turret 더미는 false */
export function buildDummyModel(behavior: DummyBehavior, sentry = false): DummyModel {
  if (behavior === 'golem') return buildGolemModel();
  if (behavior === 'turret' && sentry) return buildSentryModel();
  if (behavior === 'depot') return buildDepotModel();
  if (behavior === 'drone') return buildDroneModel();
  if (behavior === 'cup') return buildCupModel();
  if (behavior === 'head') return buildHeadModel();
  if (behavior === 'cabinet') return buildCabinetModel();
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const G = <T extends THREE.BufferGeometry>(g: T) => (geos.push(g), g);
  const color = COLORS[behavior];

  const base = part(G(new THREE.CylinderGeometry(0.42, 0.48, 0.16, 24)), toon('#4a4f63'));
  base.position.y = 0.08;
  root.add(base);
  const spring = part(G(new THREE.TorusGeometry(0.16, 0.05, 8, 18)), toon('#c9cedb'));
  const spring2 = spring.clone();
  spring.rotation.x = spring2.rotation.x = Math.PI / 2;
  spring.position.y = 0.24;
  spring2.position.y = 0.34;
  root.add(spring, spring2);

  const top = new THREE.Group();
  top.position.y = 0.42;
  root.add(top);
  const body = part(G(new THREE.CapsuleGeometry(0.34, 0.42, 8, 18)), toon(color));
  body.position.y = 0.55;
  top.add(body);
  // 정면 과녁 무늬
  const ringW = part(G(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 24)), toon('#ffffff'), { outline: false });
  ringW.rotation.x = Math.PI / 2;
  ringW.position.set(0, 0.55, 0.32);
  top.add(ringW);
  const ringR = part(G(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 24)), toon(color), { outline: false });
  ringR.rotation.x = Math.PI / 2;
  ringR.position.set(0, 0.55, 0.335);
  top.add(ringR);
  const bull = part(G(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 16)), toon('#ffffff'), { outline: false });
  bull.rotation.x = Math.PI / 2;
  bull.position.set(0, 0.55, 0.35);
  top.add(bull);
  // 눈 두 개(화면) + 안테나
  const visor = part(G(new THREE.CapsuleGeometry(0.07, 0.28, 4, 10)), toon('#222740'));
  visor.rotation.z = Math.PI / 2;
  visor.position.set(0, 0.92, 0.27);
  top.add(visor);
  const ant = part(G(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 6)), toon('#c9cedb'));
  ant.position.y = 1.22;
  top.add(ant);
  const tip = new THREE.Mesh(G(new THREE.SphereGeometry(0.06, 10, 8)), new THREE.MeshBasicMaterial({ color: '#ffe066' }));
  tip.position.y = 1.38;
  top.add(tip);
  if (behavior === 'turret') {
    const barrel = part(G(new THREE.CylinderGeometry(0.07, 0.09, 0.4, 12)), toon('#4a4f63'));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0.3, 0.6, 0.25);
    top.add(barrel);
  }
  root.add(blobShadow(0.55));

  let wobble = 0;
  let moving = false;
  return {
    root,
    update(t, dt) {
      wobble = Math.max(0, wobble - dt * 2.5);
      const w = Math.sin(t * 24) * wobble * 0.35;
      top.rotation.x = w;
      top.position.y = 0.42 + (moving ? Math.abs(Math.sin(t * 10)) * 0.05 : 0);
      (tip.material as THREE.MeshBasicMaterial).color.setHSL(0.13, 1, 0.55 + 0.15 * Math.sin(t * 5));
    },
    setMoving(m) {
      moving = m;
    },
    attack() {
      wobble = Math.max(wobble, 0.3);
    },
    hit() {
      wobble = 1;
    },
    dispose() {
      for (const g of geos) g.dispose();
      root.removeFromParent();
    },
  };
}

/**
 * 이끼 골렘(TOTEM 궁극기 소환물, 오리지널 디자인): 이끼가 자란 돌덩이 몸통, 작은 돌 머리, 몸보다 큰 두 주먹.
 * 시작할 때 땅에서 솟아오르고(emerge), 걸을 때 몸이 뒤뚱거리고, attack()은 두 주먹을 들어 내리찍는다.
 */
function buildGolemModel(): DummyModel {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const G = <T extends THREE.BufferGeometry>(g: T) => (geos.push(g), g);
  const stone = '#7d8274';
  const stoneDark = '#5a5f54';
  const moss = '#6f9a3c';
  const mossLight = '#a8d65a';
  const glowColor = '#d9f07a';

  const top = new THREE.Group();
  root.add(top);
  const rock = (r: number, detail = 0) => G(new THREE.DodecahedronGeometry(r, detail));

  // 발: 납작한 돌덩이 둘
  const feet: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const foot = part(rock(0.22), toon(stoneDark));
    foot.scale.set(1.05, 0.7, 1.25);
    foot.position.set(sx * 0.28, 0.16, 0.05);
    root.add(foot);
    feet.push(foot);
  }
  // 몸통: 큼직한 돌 + 이끼 덮개 + 가슴의 빛나는 룬
  const body = part(rock(0.52, 1), toon(stone));
  body.scale.set(1.05, 0.95, 0.9);
  body.position.y = 0.82;
  top.add(body);
  const mossCap = part(G(new THREE.SphereGeometry(0.5, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.4)), toon(moss), { outline: false });
  mossCap.position.set(0, 0.98, -0.06);
  mossCap.scale.set(1.08, 0.9, 1);
  top.add(mossCap);
  for (const [x, y, z, s] of [[-0.3, 1.05, 0.1, 0.16], [0.28, 1.0, 0.12, 0.13], [0.0, 0.7, -0.42, 0.2], [-0.4, 0.7, -0.15, 0.14]] as const) {
    const m = part(G(new THREE.SphereGeometry(s, 10, 8)), toon(mossLight), { outline: false });
    m.scale.y = 0.7;
    m.position.set(x, y, z);
    top.add(m);
  }
  const glowMat = new THREE.MeshBasicMaterial({ color: glowColor });
  mats.push(glowMat);
  const runeV = new THREE.Mesh(G(new THREE.BoxGeometry(0.05, 0.3, 0.03)), glowMat);
  runeV.position.set(0, 0.8, 0.47);
  const runeH = new THREE.Mesh(G(new THREE.BoxGeometry(0.22, 0.05, 0.03)), glowMat);
  runeH.position.set(0, 0.86, 0.47);
  top.add(runeV, runeH);
  // 머리: 작은 돌 + 눈 두 개 + 이끼 머리카락과 풀잎
  const head = new THREE.Group();
  head.position.set(0, 1.42, 0.06);
  top.add(head);
  const skull = part(rock(0.26, 0), toon(stone));
  skull.scale.set(1.1, 0.9, 1);
  head.add(skull);
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(G(new THREE.BoxGeometry(0.1, 0.05, 0.04)), glowMat);
    eye.position.set(sx * 0.1, 0.03, 0.235);
    eye.rotation.z = -sx * 0.25;
    head.add(eye);
  }
  const hair = part(G(new THREE.SphereGeometry(0.25, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45)), toon(moss), { outline: false });
  hair.position.y = 0.08;
  head.add(hair);
  for (const [x, a] of [[-0.1, -0.3], [0.05, 0.05], [0.13, 0.35]] as const) {
    const leaf = part(G(new THREE.ConeGeometry(0.05, 0.2, 5)), toon(mossLight), { outline: false });
    leaf.position.set(x, 0.3, -0.02);
    leaf.rotation.z = -a;
    head.add(leaf);
  }
  // 팔: 어깨 피벗 + 돌 윗팔 + 몸보다 큰 주먹(손가락 마디 돌 세 개)
  const arms: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(sx * 0.6, 1.08, 0.02);
    const upper = part(G(new THREE.CapsuleGeometry(0.15, 0.34, 6, 10)), toon(stone));
    upper.position.y = -0.3;
    arm.add(upper);
    const shoulder = part(rock(0.2), toon(moss), { outline: false });
    shoulder.scale.y = 0.7;
    shoulder.position.y = 0.03;
    arm.add(shoulder);
    const fist = part(rock(0.3, 0), toon(stoneDark));
    fist.position.set(0, -0.72, 0.04);
    arm.add(fist);
    for (const kx of [-0.14, 0, 0.14]) {
      const knuckle = part(rock(0.09), toon(stone), { outline: false });
      knuckle.position.set(kx, -0.7, 0.3);
      arm.add(knuckle);
    }
    top.add(arm);
    arms.push(arm);
  }
  root.add(blobShadow(0.7));

  const armBase = 0.15;
  let moving = false;
  let walkT = 0;
  let wobble = 0;
  let swing = -1;
  let emergeT = 0; // 0.5초 동안 솟아오른다(처음 만들 때도 시작)
  const EMERGE = 0.5;
  const SWING = 0.5;

  return {
    root,
    update(t, dt) {
      wobble = Math.max(0, wobble - dt * 2.5);
      if (moving) walkT += dt * 8;
      const step = Math.sin(walkT);
      const walk = moving ? 1 : 0;
      let rise = 1;
      if (emergeT < EMERGE) {
        emergeT += dt;
        rise = Math.min(1, emergeT / EMERGE);
      }
      const ease = 1 - Math.pow(1 - rise, 3);
      // 솟아오르는 동안 땅속에서 떨며 올라온다
      top.position.y = -0.95 * (1 - ease) + Math.abs(step) * 0.07 * walk + Math.sin(t * 1.6) * 0.015;
      top.scale.setScalar(0.55 + 0.45 * ease);
      top.rotation.z = step * 0.08 * walk + (rise < 1 ? Math.sin(emergeT * 60) * 0.06 * (1 - rise) : 0) + Math.sin(t * 24) * wobble * 0.18;
      top.rotation.x = 0.1 * walk;
      feet[0]!.position.z = 0.05 + step * 0.16 * walk;
      feet[1]!.position.z = 0.05 - step * 0.16 * walk;
      feet[0]!.position.y = 0.16 + Math.max(0, step) * 0.1 * walk;
      feet[1]!.position.y = 0.16 + Math.max(0, -step) * 0.1 * walk;
      head.rotation.y = Math.sin(t * 0.7) * 0.12;
      let armX = armBase - step * 0.3 * walk;
      let armX2 = armBase + step * 0.3 * walk;
      if (swing >= 0) {
        swing += dt;
        const k = Math.min(1, swing / SWING);
        // 0~0.45: 두 주먹을 번쩍 들었다가 0.45~1: 내리찍는다
        const a = k < 0.45 ? -2.5 * Math.pow(k / 0.45, 0.6) : -2.5 + 2.9 * Math.pow((k - 0.45) / 0.55, 2);
        armX = armX2 = a;
        top.rotation.x += k < 0.45 ? -0.15 * (k / 0.45) : 0.28 * Math.sin(Math.PI * Math.min(1, (k - 0.45) / 0.4));
        if (k >= 1) swing = -1;
      }
      arms[0]!.rotation.x = armX;
      arms[1]!.rotation.x = armX2;
      arms[0]!.rotation.z = -0.12;
      arms[1]!.rotation.z = 0.12;
      glowMat.color.set(glowColor).multiplyScalar(0.8 + 0.2 * Math.sin(t * 4));
    },
    setMoving(m) {
      moving = m;
    },
    attack() {
      swing = 0;
    },
    hit() {
      wobble = 1;
    },
    emerge() {
      emergeT = 0;
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      root.removeFromParent();
    },
  };
}

/**
 * SPARK 자동 포탑(오리지널 디자인): 육각 받침 + 구리 코일을 감은 기둥 + 위에서 도는 포신 머리(하늘색 방전구, 팀 색 링).
 * emerge()는 땅에서 받침 → 기둥 → 코일 → 머리 순서로 조립되고(0.5초), attack()은 포신이 뒤로 튕기며 방전구가 번쩍인다.
 */
function buildSentryModel(): DummyModel {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const G = <T extends THREE.BufferGeometry>(g: T) => (geos.push(g), g);
  const cyan = '#7fe6ff';
  const copper = '#d99a48';
  const yellow = '#f2c62e';
  const dark = '#2a2e44';

  const base = part(G(new THREE.CylinderGeometry(0.4, 0.46, 0.14, 6)), toon(dark));
  base.position.y = 0.07;
  root.add(base);
  const baseStripe = part(G(new THREE.TorusGeometry(0.43, 0.025, 6, 6)), toon(yellow), { outline: false });
  baseStripe.rotation.x = Math.PI / 2;
  baseStripe.rotation.z = Math.PI / 6;
  baseStripe.position.y = 0.15;
  root.add(baseStripe);

  const pillar = new THREE.Group();
  root.add(pillar);
  const shaft = part(G(new THREE.CylinderGeometry(0.13, 0.16, 0.7, 12)), toon('#4b516b'));
  shaft.position.y = 0.5;
  pillar.add(shaft);
  const coilGeo = G(new THREE.TorusGeometry(0.2, 0.05, 8, 18));
  const coils: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const coil = part(coilGeo, toon(copper), { outline: false });
    coil.rotation.x = Math.PI / 2;
    coil.position.y = 0.3 + i * 0.16;
    pillar.add(coil);
    coils.push(coil);
  }
  const glowMat = new THREE.MeshBasicMaterial({ color: cyan });
  mats.push(glowMat);
  // 팀 링: 기둥 위쪽을 감싸는 얇은 고리(색은 setTeamColor가 정한다)
  const teamMat = new THREE.MeshBasicMaterial({ color: '#4f8bff' });
  mats.push(teamMat);
  const teamRing = new THREE.Mesh(G(new THREE.TorusGeometry(0.24, 0.035, 8, 24)), teamMat);
  teamRing.rotation.x = Math.PI / 2;
  teamRing.position.y = 0.97;
  pillar.add(teamRing);

  const head = new THREE.Group();
  head.position.y = 1.12;
  root.add(head);
  const dome = part(G(new THREE.SphereGeometry(0.24, 16, 12)), toon(yellow));
  dome.scale.y = 0.85;
  head.add(dome);
  const barrel = new THREE.Group();
  const tube = part(G(new THREE.CylinderGeometry(0.06, 0.08, 0.42, 10)), toon(dark));
  tube.rotation.x = Math.PI / 2;
  tube.position.z = 0.32;
  barrel.add(tube);
  const muzzleRing = part(G(new THREE.TorusGeometry(0.075, 0.022, 6, 12)), toon(copper), { outline: false });
  muzzleRing.position.z = 0.5;
  barrel.add(muzzleRing);
  const orb = new THREE.Mesh(G(new THREE.SphereGeometry(0.07, 10, 8)), glowMat);
  orb.position.z = 0.56;
  barrel.add(orb);
  head.add(barrel);
  const eye = new THREE.Mesh(G(new THREE.CircleGeometry(0.07, 14)), glowMat);
  eye.position.set(0, 0.04, 0.235);
  head.add(eye);
  // 윗면 안테나
  const ant = part(G(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6)), toon('#b8bfd0'), { outline: false });
  ant.position.set(-0.1, 0.32, -0.04);
  head.add(ant);
  const antTip = new THREE.Mesh(G(new THREE.SphereGeometry(0.035, 8, 6)), glowMat);
  antTip.position.set(-0.1, 0.48, -0.04);
  head.add(antTip);
  root.add(blobShadow(0.5));

  let recoil = 0;
  let wobble = 0;
  let emergeT = 0;
  const EMERGE = 0.5;

  return {
    root,
    update(t, dt) {
      recoil = Math.max(0, recoil - dt * 7);
      wobble = Math.max(0, wobble - dt * 2.5);
      let rise = 1;
      if (emergeT < EMERGE) {
        emergeT += dt;
        rise = Math.min(1, emergeT / EMERGE);
      }
      // 조립: 받침(0~0.25) → 기둥·코일(0.2~0.7) → 머리(0.6~1)
      const kBase = Math.min(1, rise / 0.25);
      const kPillar = Math.max(0, Math.min(1, (rise - 0.2) / 0.5));
      const kHead = Math.max(0, Math.min(1, (rise - 0.6) / 0.4));
      const ease = (k: number) => 1 - Math.pow(1 - k, 3);
      base.scale.set(ease(kBase), ease(kBase), ease(kBase));
      baseStripe.scale.setScalar(ease(kBase));
      pillar.scale.set(1, Math.max(0.001, ease(kPillar)), 1);
      pillar.position.y = 0;
      head.scale.setScalar(Math.max(0.001, ease(kHead)));
      head.position.y = 1.12 + (1 - ease(kHead)) * 0.6 + Math.sin(t * 2) * 0.012;
      head.rotation.x = Math.sin(t * 24) * wobble * 0.3;
      barrel.position.z = -recoil * 0.12;
      const flash = 1 + recoil * 0.9;
      orb.scale.setScalar(flash);
      glowMat.color.set(cyan).multiplyScalar(0.85 + 0.15 * Math.sin(t * 6) + recoil * 0.4);
      teamRing.scale.setScalar(1 + recoil * 0.1);
      for (let i = 0; i < coils.length; i++) coils[i]!.rotation.z = t * (i % 2 ? 2 : -2);
    },
    setMoving() {},
    attack() {
      recoil = 1;
    },
    hit() {
      wobble = 1;
    },
    emerge() {
      emergeT = 0;
    },
    setTeamColor(color) {
      teamMat.color.set(color);
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      root.removeFromParent();
    },
  };
}

/**
 * MITE 궁극기 머리(오리지널): 강철 구 + 빨간 띠 + 심지 불꽃 + 앞면 LCD 타이머(숫자가 1초마다 줄어든다). 몸은 이동하는 동안 앞으로 구르고,
 * 멈추면 심지 불꽃이 더 빠르게 깜빡인다. 반지름 0.45(월드)이므로 모델 반지름은 MODEL_SCALE 0.85를 감안해 0.5.
 */
function buildHeadModel(): DummyModel {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const G = <T extends THREE.BufferGeometry>(g: T) => (geos.push(g), g);
  const R = 0.5;
  const ball = new THREE.Group();
  ball.position.y = R;
  root.add(ball);
  // 구르는 몸(구 + 띠 + 안테나 볼트)만 굴리고 LCD·심지는 몸 위에 고정해 숫자가 읽히게 한다
  const rolling = new THREE.Group();
  ball.add(rolling);
  rolling.add(part(G(new THREE.SphereGeometry(R, 24, 18)), toon('#3d4654')));
  const band = part(G(new THREE.TorusGeometry(R * 0.995, R * 0.07, 8, 32)), toon('#ff4d3d'), { outline: false });
  band.rotation.y = Math.PI / 2;
  rolling.add(band);
  const band2 = band.clone();
  band2.rotation.y = 0;
  rolling.add(band2);
  for (const [x, y, z] of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]] as const) {
    const bolt = part(G(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 8)), toon('#c9ccd2'), { outline: false });
    bolt.position.set(x * R, y * R, z * R);
    bolt.lookAt(x * 4, y * 4, z * 4);
    bolt.rotateX(Math.PI / 2);
    rolling.add(bolt);
  }
  // LCD 타이머(앞면 고정): 캔버스 텍스처의 숫자를 1초마다 바꾼다
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 64;
  const g2 = cv.getContext('2d')!;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const lcdMat = new THREE.MeshBasicMaterial({ map: tex });
  mats.push(lcdMat, ({ dispose: () => tex.dispose() } as unknown) as THREE.Material);
  let shown = -1;
  const draw = (n: number) => {
    g2.fillStyle = '#12151c';
    g2.fillRect(0, 0, 128, 64);
    g2.fillStyle = '#ff5a48';
    g2.font = 'bold 52px "Lilita One", monospace';
    g2.textAlign = 'center';
    g2.textBaseline = 'middle';
    g2.fillText(`0:0${n}`, 64, 34);
    tex.needsUpdate = true;
  };
  const lcd = new THREE.Mesh(G(new THREE.PlaneGeometry(0.46, 0.23)), lcdMat);
  lcd.position.set(0, 0.12, R * 0.9 + 0.03);
  lcd.rotation.x = -0.12;
  ball.add(lcd);
  const lcdFrame = part(G(new RoundedBoxGeometry(0.52, 0.29, 0.05, 2, 0.04)), toon('#1c2028'), { outline: false });
  lcdFrame.position.set(0, 0.12, R * 0.9);
  lcdFrame.rotation.x = -0.12;
  ball.add(lcdFrame);
  // 심지 + 불꽃
  const fuse = part(G(new THREE.CylinderGeometry(0.04, 0.05, 0.22, 8)), toon('#c8a46a'), { outline: false });
  fuse.position.set(0, R + 0.08, 0);
  fuse.rotation.z = 0.3;
  ball.add(fuse);
  const sparkMat = new THREE.MeshBasicMaterial({ color: '#ffd24a' });
  mats.push(sparkMat);
  const spark = new THREE.Mesh(G(new THREE.SphereGeometry(0.075, 8, 6)), sparkMat);
  spark.position.set(-0.05, R + 0.22, 0);
  ball.add(spark);
  root.add(blobShadow(0.5));

  let rollAngle = 0;
  let moving = false;
  let wobble = 0;
  let emergeT = 0.4;
  return {
    root,
    update(t, dt) {
      wobble = Math.max(0, wobble - dt * 3);
      if (moving) rollAngle += dt * (4.0 / 0.45);
      rolling.rotation.x = rollAngle;
      const n = 9 - (Math.floor(t) % 10);
      if (n !== shown) {
        shown = n;
        draw(n);
      }
      const fast = moving ? 11 : 7;
      const k = 0.5 + 0.5 * Math.sin(t * fast);
      sparkMat.color.set('#ff9a2a').lerp(new THREE.Color('#fff3a0'), k);
      spark.scale.setScalar(0.8 + 0.6 * k);
      emergeT = Math.min(0.4, emergeT + dt);
      const e = emergeT / 0.4;
      const pop = 1 + 0.25 * Math.sin(Math.PI * e) * (1 - e);
      ball.scale.setScalar(Math.max(0.2, e < 1 ? 0.4 + 0.6 * e * pop : 1));
      ball.position.y = R + (moving ? Math.abs(Math.sin(rollAngle * 2)) * 0.03 : 0) + Math.sin(t * 24) * wobble * 0.02;
    },
    setMoving(m) {
      moving = m;
    },
    attack() {},
    hit() {
      wobble = 1;
    },
    emerge() {
      emergeT = 0;
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      root.removeFromParent();
    },
  };
}

/**
 * ARCADE 궁극기 오락실 기계(오리지널): 보라 상자 본체 + 비스듬한 조작판(조이스틱·버튼) + 화면(빛나는 픽셀 얼굴) + 위 네온 간판.
 * emerge()는 위에서 툭 떨어져 자리를 잡는다. 바닥 영역 원은 ArcadeFx가 그린다.
 */
function buildCabinetModel(): DummyModel {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const G = <T extends THREE.BufferGeometry>(g: T) => (geos.push(g), g);
  const glow = (color: string) => {
    const m = new THREE.MeshBasicMaterial({ color });
    mats.push(m);
    return m;
  };
  const body = new THREE.Group();
  root.add(body);
  const base = part(G(new RoundedBoxGeometry(0.78, 0.5, 0.7, 3, 0.08)), toon('#3b2a78'));
  base.position.y = 0.25;
  body.add(base);
  const upper = part(G(new RoundedBoxGeometry(0.7, 0.9, 0.56, 3, 0.08)), toon('#8a4dff'));
  upper.position.set(0, 0.95, -0.04);
  body.add(upper);
  // 화면
  const bezel = part(G(new RoundedBoxGeometry(0.56, 0.46, 0.06, 2, 0.05)), toon('#0b0a22'), { outline: false });
  bezel.position.set(0, 1.08, 0.25);
  body.add(bezel);
  const scrMat = glow('#34e6d0');
  const scr = new THREE.Mesh(G(new THREE.PlaneGeometry(0.46, 0.36)), scrMat);
  scr.position.set(0, 1.08, 0.285);
  body.add(scr);
  const pixMat = glow('#0b0a22');
  const pix: THREE.Mesh[] = [];
  const pixel = (x: number, y: number) => {
    const m = new THREE.Mesh(G(new THREE.PlaneGeometry(0.07, 0.07)), pixMat);
    m.position.set(x, 1.08 + y, 0.29);
    body.add(m);
    pix.push(m);
  };
  pixel(-0.1, 0.07);
  pixel(0.1, 0.07);
  pixel(-0.14, -0.06);
  pixel(0.14, -0.06);
  pixel(-0.07, -0.1);
  pixel(0.07, -0.1);
  pixel(0, -0.1);
  // 조작판
  const deck = part(G(new RoundedBoxGeometry(0.66, 0.1, 0.34, 2, 0.04)), toon('#1c1b3a'), { outline: false });
  deck.position.set(0, 0.66, 0.34);
  deck.rotation.x = -0.35;
  body.add(deck);
  const stick = part(G(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 6)), toon('#c9ccd2'), { outline: false });
  stick.position.set(-0.17, 0.74, 0.36);
  body.add(stick);
  const knob = part(G(new THREE.SphereGeometry(0.055, 10, 8)), toon('#ff4d3d'), { outline: false });
  knob.position.set(-0.17, 0.81, 0.37);
  body.add(knob);
  ['#34e6d0', '#ffd24a', '#ff7ad9'].forEach((col, i) => {
    const b = part(G(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 10)), toon(col), { outline: false });
    b.position.set(0.0 + i * 0.1, 0.7, 0.34);
    b.rotation.x = Math.PI / 2 - 0.35;
    body.add(b);
  });
  // 간판
  const marq = part(G(new RoundedBoxGeometry(0.72, 0.2, 0.5, 2, 0.05)), toon('#5b2fd1'));
  marq.position.set(0, 1.5, -0.04);
  body.add(marq);
  const neonMat = glow('#ff7ad9');
  const neon = new THREE.Mesh(G(new THREE.BoxGeometry(0.6, 0.06, 0.03)), neonMat);
  neon.position.set(0, 1.5, 0.22);
  body.add(neon);
  // 옆면 빛 줄
  const sideMat = glow('#34e6d0');
  for (const sx of [-1, 1]) {
    const line = new THREE.Mesh(G(new THREE.BoxGeometry(0.02, 0.8, 0.3)), sideMat);
    line.position.set(sx * 0.355, 0.95, -0.04);
    body.add(line);
  }
  root.add(blobShadow(0.7));

  let wobble = 0;
  let emergeT = 0.5;
  return {
    root,
    update(t, dt) {
      wobble = Math.max(0, wobble - dt * 3);
      const flick = 0.78 + 0.22 * Math.sin(t * 6);
      scrMat.color.set('#34e6d0').multiplyScalar(flick);
      neonMat.color.set('#ff7ad9').lerp(new THREE.Color('#7ad9ff'), 0.5 + 0.5 * Math.sin(t * 3));
      // 픽셀 얼굴: 가끔 눈 깜빡임
      const blink = Math.sin(t * 1.3) > 0.93;
      pix[0]!.visible = pix[1]!.visible = !blink;
      emergeT = Math.min(0.5, emergeT + dt);
      const e = emergeT / 0.5;
      // 위에서 떨어져 두 번 튕기며 자리 잡는다
      const drop = e < 1 ? (1 - e) * (1 - e) * 1.6 + Math.abs(Math.sin(e * Math.PI * 2.5)) * 0.12 * (1 - e) : 0;
      body.position.y = drop;
      body.scale.set(1, e < 1 ? 1 - 0.12 * Math.sin(Math.PI * Math.min(1, e * 1.5)) * (1 - e) : 1, 1);
      body.rotation.z = Math.sin(t * 30) * wobble * 0.05;
    },
    setMoving() {},
    attack() {},
    hit() {
      wobble = 1;
    },
    emerge() {
      emergeT = 0;
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      root.removeFromParent();
    },
  };
}

/** PARCEL 배송 거점·드론 공통 뼈대: 팀 색 고리(setTeamColor) + 위아래로 흔들림 */
function parcelModel(build: (add: (geo: THREE.BufferGeometry, color: string, outline?: boolean) => THREE.Mesh, body: THREE.Group) => (t: number) => void, ringR: number, ringY: number): DummyModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const geos: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, color: string, outline = true) => {
    geos.push(geo);
    const m = part(geo, toon(color), { outline });
    body.add(m);
    return m;
  };
  const teamMat = new THREE.MeshBasicMaterial({ color: '#4f8bff' });
  const ringGeo = new THREE.TorusGeometry(ringR, 0.04, 8, 28);
  geos.push(ringGeo);
  const ring = new THREE.Mesh(ringGeo, teamMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = ringY;
  body.add(ring);
  const shadow = blobShadow(ringR + 0.2);
  root.add(shadow);
  const anim = build(add, body);
  let flash = 0;
  return {
    root,
    update(t, dt) {
      anim(t);
      flash = Math.max(0, flash - dt * 6);
      body.scale.setScalar(1 + flash * 0.12);
    },
    setMoving() {},
    attack: () => (flash = 0.8),
    hit: () => (flash = 1),
    setTeamColor: (color) => void teamMat.color.set(color),
    dispose() {
      root.removeFromParent();
      geos.forEach((g) => g.dispose());
      teamMat.dispose();
    },
  };
}

function buildDepotModel(): DummyModel {
  return parcelModel(
    (add) => {
      add(new RoundedBoxGeometry(0.9, 0.55, 0.9, 2, 0.08), '#2f9e8f').position.y = 0.32;
      const roof = add(new THREE.ConeGeometry(0.75, 0.42, 4), '#27344a');
      roof.position.y = 0.82;
      roof.rotation.y = Math.PI / 4;
      add(new THREE.BoxGeometry(0.34, 0.34, 0.05), '#14201f', false).position.set(0, 0.24, 0.46);
      add(new THREE.BoxGeometry(0.26, 0.22, 0.26), '#ff8a3d').position.set(0.42, 0.14, 0.45);
      const lamp = add(new THREE.SphereGeometry(0.09, 10, 8), '#ff8a3d', false);
      lamp.position.y = 1.1;
      return (t) => lamp.scale.setScalar(1 + 0.25 * Math.sin(t * 5));
    },
    0.66,
    0.06,
  );
}

/** KETTLE 찻잔 병정: 짧은 다리로 뛰는 찻잔(손잡이 = 팔, 안에 찰랑이는 차) */
function buildCupModel(): DummyModel {
  return parcelModel(
    (add, body) => {
      const cup = add(new THREE.CylinderGeometry(0.25, 0.16, 0.32, 18), '#fbf4e6');
      cup.position.y = 0.34;
      add(new THREE.TorusGeometry(0.255, 0.028, 8, 22).rotateX(Math.PI / 2), '#3f6fb0', false).position.y = 0.5;
      add(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 18), '#b8662e', false).position.y = 0.49;
      const ear = add(new THREE.TorusGeometry(0.1, 0.032, 8, 16).rotateY(Math.PI / 2), '#fbf4e6');
      ear.position.set(0, 0.36, -0.26);
      for (const x of [-0.08, 0.08]) add(new THREE.SphereGeometry(0.032, 8, 6), '#27303c', false).position.set(x, 0.38, 0.205);
      const legs = [-0.09, 0.09].map((x) => {
        const l = add(new THREE.CapsuleGeometry(0.035, 0.12, 4, 8), '#3f6fb0');
        l.position.set(x, 0.1, 0);
        return l;
      });
      return (t) => {
        legs.forEach((l, i) => (l.rotation.x = Math.sin(t * 22 + i * Math.PI) * 0.9));
        body.position.y = Math.abs(Math.sin(t * 22)) * 0.06;
        body.rotation.z = Math.sin(t * 22) * 0.12;
      };
    },
    0.32,
    0.05,
  );
}

function buildDroneModel(): DummyModel {
  return parcelModel(
    (add, body) => {
      add(new RoundedBoxGeometry(0.34, 0.24, 0.34, 2, 0.07), '#2f9e8f').position.y = 0.7;
      add(new THREE.BoxGeometry(0.22, 0.16, 0.22), '#ff8a3d').position.y = 0.48;
      add(new THREE.SphereGeometry(0.07, 10, 8), '#ffffff', false).position.set(0, 0.72, 0.18);
      const rotors = [-1, 1].flatMap((x) =>
        [-1, 1].map((z) => {
          const rotor = add(new THREE.BoxGeometry(0.28, 0.02, 0.05), '#27344a', false);
          rotor.position.set(x * 0.25, 0.86, z * 0.25);
          return rotor;
        }),
      );
      return (t) => {
        rotors.forEach((r, i) => (r.rotation.y = t * 30 + i));
        body.position.y = Math.sin(t * 4) * 0.06;
      };
    },
    0.3,
    0.7,
  );
}
