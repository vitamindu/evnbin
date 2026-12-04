import * as THREE from 'three';
import type { DummyBehavior } from '../../game/types';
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
  dispose(): void;
}

const COLORS: Record<DummyBehavior, string> = { idle: '#e84a4a', patrol: '#ff9a2a', turret: '#9b5cf0', golem: '#6f9a3c' };

export function buildDummyModel(behavior: DummyBehavior): DummyModel {
  if (behavior === 'golem') return buildGolemModel();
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
