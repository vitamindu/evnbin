import * as THREE from 'three';

/**
 * 뼈대 있는(skinned) glb 캐릭터의 절차적 모션(ORBIT ZEUS). AnimationMixer 클립 없이 뼈 17개의 회전만 직접 정한다.
 * 뼈는 모두 기본(rest) 회전이 단위이고 뼈 축은 월드 축과 같다(x 좌우, y 위, z 앞). 그래서 아래 각도는 "기본 자세에서 더하는 값"이다.
 *   - 아래로 늘어진 뼈(팔·다리)는 rotation.x 가 음수면 앞으로, 양수면 뒤로 간다.
 *   - 위로 솟은 뼈(척추)는 rotation.x 가 양수면 앞으로 숙이고, 음수면 뒤로 젖힌다.
 *   - rotation.z 가 양수면 뼈 끝이 왼쪽(+x)으로 간다.
 * 모든 각도·시간 상수는 이 파일 맨 위 MOTION 한 곳에 모았다.
 */

const D = Math.PI / 180;

export const MOTION = {
  idle: {
    /** 호흡 속도(rad/s)와 가슴·척추 숙임 */
    breathSpeed: 2.1,
    chest: 0.03,
    spine: 0.012,
    /** 머리 좌우 흔들림(y)·끄덕임(x) */
    headYaw: 0.1,
    headPitch: 0.03,
    /** 팔 미세 흔들림 */
    armSway: 0.05,
    foreSway: 0.04,
    /** 천이 있는 몸 기울임(엉덩이 z·x) */
    hipsLean: 0.022,
    hipsPitch: 0.012,
    /** 숨 쉴 때 엉덩이 높이 */
    bob: 0.008,
  },
  walk: {
    /** 걸음 속도(rad/s): 한 걸음 주기 = 2π / freq */
    freq: 12,
    /** 위다리 ±35°, 무릎 굽힘 최대, 팔 ±25° */
    leg: 35 * D,
    knee: 55 * D,
    arm: 25 * D,
    /** 걸을 때 팔꿈치는 조금 굽힌다 */
    elbow: 22 * D,
    /** 몸통 비틀기(y), 좌우 기울기(z), 앞으로 숙임(x), 위아래 튐 */
    twist: 0.1,
    roll: 0.035,
    lean: 0.1,
    bounce: 0.035,
    /** 머리는 몸 비틀기를 반대로 받아 정면 유지 */
    headCounter: 0.5,
    /** 서기↔걷기 전환 속도(1/초) */
    blend: 12,
  },
  attack: {
    /** 오른팔을 앞으로 올리는 각도(90°), 팔을 몸 쪽으로 모으는 z 보정 */
    raise: 90 * D,
    inward: 0.38,
    elbow: 8 * D,
    /** 올림 0.15초 → 유지 0.25초(마지막에 반동) → 복귀 0.3초 */
    up: 0.15,
    hold: 0.25,
    down: 0.3,
    /** 유지 구간 앞쪽에 팔이 더 올라갔다 돌아오는 반동량 */
    kick: 9 * D,
    /** 몸통을 뒤로 젖히는 양(척추·가슴) */
    torsoBack: 0.1,
    /** 쏘는 동안 머리는 정면 유지하며 살짝 든다 */
    headUp: 0.05,
  },
  hit: {
    dur: 0.32,
    /** 가슴·척추를 뒤로 젖히는 양, 머리 뒤로, 엉덩이 뒤로 밀림 */
    back: 0.34,
    head: 0.22,
    arms: 0.3,
  },
  celebrate: {
    /** body 그룹(루트)이 점프하고 한 바퀴 돈다: 기존 정적 모델과 같다 */
    dur: 0.7,
    jump: 0.35,
    /** 두 팔을 번쩍 드는 각도 */
    armUp: 150 * D,
  },
  /** 걷기 주기에 상관없이 자세를 보간하는 속도 */
  poseBlend: 18,
} as const;

export const BONE_NAMES = [
  'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'UpperArm_L', 'UpperArm_R', 'ForeArm_L', 'ForeArm_R', 'Hand_L', 'Hand_R',
  'UpperLeg_L', 'UpperLeg_R', 'LowerLeg_L', 'LowerLeg_R', 'Foot_L', 'Foot_R',
] as const;
export type BoneName = (typeof BONE_NAMES)[number];

/** 이 모델 안에서 뼈를 이름으로 찾는다(복제본마다 따로). 하나라도 없으면 null */
export function findBones(root: THREE.Object3D): Record<BoneName, THREE.Bone> | null {
  const found: Partial<Record<BoneName, THREE.Bone>> = {};
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && (BONE_NAMES as readonly string[]).includes(o.name)) found[o.name as BoneName] = o as THREE.Bone;
  });
  return BONE_NAMES.every((n) => found[n]) ? (found as Record<BoneName, THREE.Bone>) : null;
}

const smooth = (k: number) => {
  const x = Math.max(0, Math.min(1, k));
  return x * x * (3 - 2 * x);
};

export interface BoneMotion {
  update(t: number, dt: number): void;
  attack(): void;
  hit(): void;
  celebrate(): void;
  setMoving(m: boolean): void;
  /** 루트(body 그룹)에 얹는 점프 높이·회전 */
  readonly rootY: number;
  readonly rootYaw: number;
}

/** 위·아래 몸통 숙임 등 뼈별 목표 회전을 한 번에 쌓는 버퍼(매 프레임 재사용) */
type Rot = [number, number, number];

export function createBoneMotion(bones: Record<BoneName, THREE.Bone>): BoneMotion {
  const M = MOTION;
  const phase = Math.random() * Math.PI * 2;
  const hipsY = bones.Hips.position.y;
  // 뼈마다 목표 회전(현재 자세에서 부드럽게 따라간다: 전환 블렌드)
  const goal = {} as Record<BoneName, Rot>;
  const cur = {} as Record<BoneName, Rot>;
  for (const n of BONE_NAMES) {
    goal[n] = [0, 0, 0];
    cur[n] = [0, 0, 0];
  }
  let hipsGoalY = 0;
  let hipsCurY = 0;
  let moving = false;
  let walk = 0;
  let walkPhase = 0;
  let attackT = -1;
  let hitT = -1;
  let celebrateT = -1;
  let first = true;
  const out = { rootY: 0, rootYaw: 0 };

  const A = M.attack;
  const attackEnd = A.up + A.hold + A.down;
  /** 공격 모션의 세기(0~1): 올림 → 유지 → 복귀 */
  const attackEnv = (): number => {
    if (attackT < 0) return 0;
    if (attackT < A.up) return smooth(attackT / A.up);
    if (attackT < A.up + A.hold) return 1;
    return 1 - smooth((attackT - A.up - A.hold) / A.down);
  };

  const motion: BoneMotion = {
    get rootY() {
      return out.rootY;
    },
    get rootYaw() {
      return out.rootYaw;
    },
    setMoving(m) {
      moving = m;
    },
    attack() {
      attackT = 0;
    },
    hit() {
      hitT = 0;
    },
    celebrate() {
      celebrateT = 0;
    },
    update(t, dt) {
      const I = M.idle;
      const W = M.walk;
      walk += ((moving ? 1 : 0) - walk) * Math.min(1, dt * W.blend);
      if (moving) walkPhase += dt * W.freq;
      const idleK = 1 - walk;
      const br = Math.sin(t * I.breathSpeed + phase);
      const sw = Math.sin(t * 1.1 + phase);
      const sw2 = Math.sin(t * 0.8 + phase * 1.7);

      // 1) 대기: 가슴 호흡, 머리·팔 미세 흔들림, 몸 기울임
      const g = goal;
      for (const n of BONE_NAMES) g[n][0] = g[n][1] = g[n][2] = 0;
      g.Chest[0] = br * I.chest * idleK;
      g.Spine[0] = br * I.spine * idleK;
      g.Hips[2] = sw * I.hipsLean * idleK;
      g.Hips[0] = sw2 * I.hipsPitch * idleK;
      g.Spine[2] = -sw * I.hipsLean * 0.6 * idleK;
      g.Head[1] = Math.sin(t * 0.55 + phase) * I.headYaw * idleK;
      g.Head[0] = Math.sin(t * 0.9 + phase) * I.headPitch;
      g.UpperArm_L[0] = Math.sin(t * I.breathSpeed + phase + 0.8) * I.armSway * idleK;
      g.UpperArm_R[0] = Math.sin(t * I.breathSpeed + phase + 1.6) * I.armSway * idleK;
      g.ForeArm_L[0] = -(0.5 + 0.5 * Math.sin(t * I.breathSpeed + phase + 0.3)) * I.foreSway * idleK;
      g.ForeArm_R[0] = -(0.5 + 0.5 * Math.sin(t * I.breathSpeed + phase + 1.1)) * I.foreSway * idleK;
      hipsGoalY = br * I.bob * idleK;

      // 2) 걷기: 다리 ±35° + 무릎, 팔 ±25° 반대 스윙, 몸통 비틀기·바운스
      if (walk > 0.001) {
        const s = Math.sin(walkPhase);
        const c = Math.cos(walkPhase);
        const k = walk;
        g.UpperLeg_L[0] += -s * W.leg * k;
        g.UpperLeg_R[0] += s * W.leg * k;
        g.LowerLeg_L[0] += Math.max(0, c) * W.knee * k; // 앞으로 나가는 중(c>0)에 무릎이 굽는다
        g.LowerLeg_R[0] += Math.max(0, -c) * W.knee * k;
        g.UpperArm_L[0] += s * W.arm * k;
        g.UpperArm_R[0] += -s * W.arm * k;
        g.ForeArm_L[0] += -(W.elbow + Math.max(0, s) * W.elbow * 0.8) * k;
        g.ForeArm_R[0] += -(W.elbow + Math.max(0, -s) * W.elbow * 0.8) * k;
        g.Foot_L[0] += s * 0.18 * k;
        g.Foot_R[0] += -s * 0.18 * k;
        g.Spine[1] += s * W.twist * k;
        g.Chest[1] += s * W.twist * 0.6 * k;
        g.Head[1] += -s * W.twist * W.headCounter * k;
        g.Hips[1] += -s * W.twist * 0.7 * k;
        g.Hips[2] += Math.sin(walkPhase) * W.roll * k;
        g.Spine[0] += W.lean * 0.6 * k;
        g.Chest[0] += W.lean * 0.4 * k;
        hipsGoalY += -Math.abs(Math.cos(walkPhase)) * W.bounce * k + W.bounce * 0.5 * k;
      }

      // 3) 피격: 가슴·척추·머리를 뒤로 젖혔다 돌아온다
      if (hitT >= 0) {
        hitT += dt;
        const H = M.hit;
        const k = hitT / H.dur;
        if (k >= 1) hitT = -1;
        else {
          const env = k < 0.3 ? smooth(k / 0.3) : 1 - smooth((k - 0.3) / 0.7);
          g.Chest[0] += -H.back * 0.6 * env;
          g.Spine[0] += -H.back * 0.4 * env;
          g.Head[0] += -H.head * env;
          g.UpperArm_L[0] += -H.arms * env;
          g.UpperArm_R[0] += -H.arms * env;
          g.Hips[0] += 0.06 * env;
        }
      }

      // 4) 승리: 두 팔을 번쩍 들고 루트가 점프+회전(루트는 glbFighter가 body에 적용)
      out.rootY = 0;
      out.rootYaw = 0;
      if (celebrateT >= 0) {
        celebrateT += dt;
        const C = M.celebrate;
        const k = Math.min(1, celebrateT / C.dur);
        const env = Math.sin(Math.PI * k);
        out.rootY = env * C.jump;
        out.rootYaw = (1 - Math.pow(1 - k, 3)) * Math.PI * 2;
        g.UpperArm_L[2] += env * C.armUp * 0.75;
        g.UpperArm_R[2] += -env * C.armUp * 0.75;
        g.UpperArm_L[0] += -env * 0.5;
        g.UpperArm_R[0] += -env * 0.5;
        g.Chest[0] += -env * 0.08;
        if (k >= 1) celebrateT = -1;
      }

      // 5) 공격: 오른팔을 앞으로 90°까지 들어 쏘는 동작(위의 자세 위에 덮어 쓴다), 몸통은 살짝 뒤로
      if (attackT >= 0) {
        attackT += dt;
        if (attackT >= attackEnd) attackT = -1;
      }
      const e = attackEnv();
      if (e > 0) {
        // 유지 구간의 앞 절반에 반동(팔이 조금 더 올라갔다 내려온다)
        let kick = 0;
        if (attackT >= A.up && attackT < A.up + A.hold) kick = Math.exp(-1.5 * ((attackT - A.up) / (A.hold * 0.35)) ** 2);
        const rx = -A.raise - kick * A.kick;
        g.UpperArm_R[0] = g.UpperArm_R[0] + (rx - g.UpperArm_R[0]) * e;
        g.UpperArm_R[2] = g.UpperArm_R[2] + (A.inward - g.UpperArm_R[2]) * e; // 오른팔(-x쪽)을 가운데로 모은다
        g.ForeArm_R[0] = g.ForeArm_R[0] + (-A.elbow - g.ForeArm_R[0]) * e;
        g.Spine[0] += -A.torsoBack * 0.5 * e;
        g.Chest[0] += -A.torsoBack * 0.5 * e - kick * 0.03;
        g.Head[0] += A.headUp * e;
      }

      // 6) 현재 자세가 목표로 부드럽게 따라간다(전환 블렌드). 첫 프레임은 바로 맞춘다
      const b = first ? 1 : Math.min(1, dt * M.poseBlend);
      first = false;
      for (const n of BONE_NAMES) {
        const c = cur[n];
        const gg = g[n];
        c[0] += (gg[0] - c[0]) * b;
        c[1] += (gg[1] - c[1]) * b;
        c[2] += (gg[2] - c[2]) * b;
        bones[n].rotation.set(c[0], c[1], c[2]);
      }
      hipsCurY += (hipsGoalY - hipsCurY) * b;
      bones.Hips.position.y = hipsY + hipsCurY;
    },
  };
  return motion;
}
