// ORBIT ZEUS 스킨 glb 제작 스크립트 (설명은 README.md).
// 원본(Meshy, 리깅 없음) -> 관절 좌표계로 정규화 -> 정적으로 줄이기 -> A자세 굳히기 -> 뼈대·가중치 -> meshopt glb
//
//   node build.mjs <원본.glb> --config zeus.json|volley.json [--out 출력.glb] [--ratio 0.08] [--tex 1024] [--work 임시폴더]
//
// 모델마다 다른 값(관절 좌표·정규화 계수·팔 각도·가중치 구간)은 전부 설정 JSON에 있다.
//
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { textureCompress, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- 인자
const args = process.argv.slice(2);
const opt = { out: null, ratio: null, error: null, work: null, tex: 1024, config: path.join(HERE, 'zeus.json') };
let input = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out') opt.out = path.resolve(args[++i]);
  else if (a === '--config') { const c = args[++i]; opt.config = fs.existsSync(c) ? path.resolve(c) : path.join(HERE, c); }
  else if (a === '--ratio') opt.ratio = parseFloat(args[++i]);
  else if (a === '--error') opt.error = parseFloat(args[++i]);
  else if (a === '--work') opt.work = path.resolve(args[++i]);
  else if (a === '--tex') opt.tex = parseInt(args[++i], 10);
  else input = path.resolve(a);
}
if (!input) {
  console.error('사용법: node build.mjs <원본.glb> --config zeus.json|volley.json [--out 출력.glb] [--ratio 0.08] [--work 임시폴더] [--tex 1024]');
  process.exit(1);
}
opt.work ??= fs.mkdtempSync(path.join(os.tmpdir(), 'zeus-rig-'));
fs.mkdirSync(opt.work, { recursive: true });

// ---------------------------------------------------------------- 설정(JSON)과 상수
const cfg = JSON.parse(fs.readFileSync(opt.config, 'utf8'));
opt.out ??= path.join(HERE, '../..', cfg.defaultOut);
opt.ratio ??= cfg.ratio ?? 0.08;
opt.error ??= cfg.error ?? 0.004;
// 원본 좌표 -> 관절 좌표계(발바닥 y=0, 키 cfg.height). 원본 y 범위: cfg.srcYMin ~ cfg.srcYMax
const SC = cfg.height / (cfg.srcYMax - cfg.srcYMin);
const DY = -cfg.srcYMin * SC;
// 정규화한 좌표의 관절(왼쪽 +x, T자세). 오른쪽은 x 부호 반전. 마지막에 엉덩이를 x,z=0으로 옮긴다.
const J0 = cfg.joints;
const THETA = (cfg.armDown * Math.PI) / 180; // 위팔을 내리는 각도
const PHI = (cfg.elbowBend * Math.PI) / 180; // 팔꿈치 추가 굽힘
const CW = cfg.weights;
const X0 = J0.Hips[0], Z0 = J0.Hips[2];
const shiftJ = (p) => [p[0] - X0, p[1], p[2] - Z0];

// ---------------------------------------------------------------- 수학 도우미
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** 선분 a-b 위 p의 가장 가까운 점: [거리, 선분 위 위치 0~1] */
function segDist(p, a, b) {
  const ab = sub(b, a), ap = sub(p, a);
  const t = Math.min(1, Math.max(0, dot(ap, ab) / dot(ab, ab)));
  const c = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return [Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]), t];
}
/** z축 회전(팔은 x방향으로 뻗음) */
function rotZ(v, pivot, a) {
  const dx = v[0] - pivot[0], dy = v[1] - pivot[1], c = Math.cos(a), s = Math.sin(a);
  return [pivot[0] + dx * c - dy * s, pivot[1] + dx * s + dy * c, v[2]];
}
function rotZn(n, a) { const c = Math.cos(a), s = Math.sin(a); return [n[0] * c - n[1] * s, n[0] * s + n[1] * c, n[2]]; }

// ---------------------------------------------------------------- 1) 읽기·정규화
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({
  'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder,
});
await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const doc = await io.read(input);
const root = doc.getRoot();
const mesh0 = root.listMeshes()[0];
const prim = mesh0.listPrimitives()[0];
const mat = prim.getMaterial();

// 정점 데이터를 평범한 배열로 꺼낸다(원본 노드 변환은 단위 행렬이라고 가정: bb.mjs로 확인함)
const P = Float32Array.from(prim.getAttribute('POSITION').getArray());
const N = Float32Array.from(prim.getAttribute('NORMAL').getArray());
const UV = Float32Array.from(prim.getAttribute('TEXCOORD_0').getArray());
let IDX = Uint32Array.from(prim.getIndices().getArray());
console.log(`원본: 정점 ${P.length / 3}, 삼각형 ${IDX.length / 3}`);
for (let i = 0; i < P.length; i += 3) {
  P[i] = P[i] * SC - X0;
  P[i + 1] = P[i + 1] * SC + DY;
  P[i + 2] = P[i + 2] * SC - Z0;
}

// ---------------------------------------------------------------- 2) 정적으로 줄이기 (T자세 그대로)
MeshoptSimplifier.useExperimentalFeatures = true;
const nv0 = P.length / 3;
// 속성(UV·노멀)을 같이 보게 해서 UV 이음매에서 텍스처가 번지는 것을 막는다
const ATTR = new Float32Array(nv0 * 5);
for (let i = 0; i < nv0; i++) {
  ATTR[i * 5] = UV[i * 2]; ATTR[i * 5 + 1] = UV[i * 2 + 1];
  ATTR[i * 5 + 2] = N[i * 3]; ATTR[i * 5 + 3] = N[i * 3 + 1]; ATTR[i * 5 + 4] = N[i * 3 + 2];
}
const target = Math.floor((IDX.length * opt.ratio) / 3) * 3;
const [sIdx, sErr] = MeshoptSimplifier.simplifyWithAttributes(IDX, P, 3, ATTR, 5, [2.0, 2.0, 0.3, 0.3, 0.3], null, target, opt.error, ['Sparse']);
// 쓰는 정점만 남겨 다시 번호 매기기
const remap = new Int32Array(nv0).fill(-1);
let nv = 0;
for (const i of sIdx) if (remap[i] < 0) remap[i] = nv++;
const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
for (let i = 0; i < nv0; i++) {
  const r = remap[i];
  if (r < 0) continue;
  pos.set(P.subarray(i * 3, i * 3 + 3), r * 3);
  nor.set(N.subarray(i * 3, i * 3 + 3), r * 3);
  uv.set(UV.subarray(i * 2, i * 2 + 2), r * 2);
}
const idx = Uint32Array.from(sIdx, (i) => remap[i]);
console.log(`줄이기: 정점 ${nv}, 삼각형 ${idx.length / 3} (목표 비율 ${opt.ratio}, 오차 ${sErr.toFixed(5)})`);


const JL = {}; // 왼쪽(+x) 관절의 정규화된 T자세 좌표
for (const [k, v] of Object.entries(J0)) JL[k] = shiftJ(v);

// ---------------------------------------------------------------- 3) 뼈대 정의
const BONES = [
  ['Hips', null], ['Spine', 'Hips'], ['Chest', 'Spine'], ['Neck', 'Chest'], ['Head', 'Neck'],
  ['UpperArm_L', 'Chest'], ['ForeArm_L', 'UpperArm_L'], ['Hand_L', 'ForeArm_L'],
  ['UpperArm_R', 'Chest'], ['ForeArm_R', 'UpperArm_R'], ['Hand_R', 'ForeArm_R'],
  ['UpperLeg_L', 'Hips'], ['LowerLeg_L', 'UpperLeg_L'], ['Foot_L', 'LowerLeg_L'],
  ['UpperLeg_R', 'Hips'], ['LowerLeg_R', 'UpperLeg_R'], ['Foot_R', 'LowerLeg_R'],
];
const B = Object.fromEntries(BONES.map(([n], i) => [n, i]));
const NB = BONES.length;

// ---------------------------------------------------------------- 4) 가중치 (T자세 좌표에서 계산한다. 팔을 내리기 전)
const legL = [JL.UpperLeg, JL.LowerLeg, JL.Foot, JL.Toe];
function polyDist(poly, p) {
  let d = 1e9;
  for (let i = 0; i + 1 < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[i + 1])[0]);
  return d;
}
const CLOTH_LEG = CW.clothLegMax; // 멀리 떨어진 치마·천이 다리에 묶이는 최대 비중(나머지는 Hips)
const lerp = (a, b, t) => a + (b - a) * t;

const AR_SKIN = CW.armSkin;
/** 팔 영향도 w(0~1)와 아래팔 비중 wf, 손 비중 hh. q = (|x|,y,z) */
function armParams(q) {
  let d = 1e9;
  for (const [a, b] of armSegsT) d = Math.min(d, segDist(q, a, b)[0]);
  const w = (1 - ss(CW.armPose[0], CW.armPose[1], d)) * ss(CW.armX[0], CW.armX[1], q[0]); // 팔 내리기(자세 굳히기)에 쓰는 영향도
  // 스킨 가중치용: 팔에서 조금만 떨어져도(소매에 늘어진 천) 팔을 따라가지 않도록 더 가파르게 줄인다
  const wSkin = (1 - ss(AR_SKIN[0], AR_SKIN[1], d)) * ss(CW.armX[0], CW.armX[1], q[0]);
  const wf = ss(E[0] - CW.elbowHalf, E[0] + CW.elbowHalf, q[0]);
  const hh = ss(Wr[0] - CW.wristHalf, Wr[0] + CW.wristHalf, q[0]);
  return { w, wSkin, wf, hh };
}
const S = JL.UpperArm, E = JL.ForeArm, Wr = JL.Hand, T = JL.HandTip;
const armSegsT = [[S, E], [E, Wr], [Wr, T]];

function computeWeights(p) {
  const W = new Float64Array(NB);
  const y = p[1];
  const side = p[0] >= 0 ? 1 : -1;
  const q = [Math.abs(p[0]), y, p[2]];
  const { wSkin: wArm, wf, hh } = armParams(q);
  const sfx = side > 0 ? '_L' : '_R';
  W[B['UpperArm' + sfx]] += wArm * (1 - wf);
  W[B['ForeArm' + sfx]] += wArm * wf * (1 - hh);
  W[B['Hand' + sfx]] += wArm * wf * hh;
  const rest = 1 - wArm;
  if (rest <= 0) return W;
  // 다리 비중: 다리에 붙은 살은 엉덩이 관절 높이 근처에서 바로 다리로, 멀리 떨어진 치마·천은 서서히
  const dl = polyDist(legL, p);
  const dr = polyDist(legL, [-p[0], p[1], p[2]]);
  const cloth = ss(CW.clothNear[0], CW.clothNear[1], Math.min(dl, dr));
  const sLeg = lerp(1 - ss(CW.legBlend[0], CW.legBlend[1], y), CLOTH_LEG * ss(CW.clothLegY[0], CW.clothLegY[1], y), cloth);
  // 몸통·머리 높이 분배
  const c1 = ss(CW.neck[0], CW.neck[1], y), c2 = ss(CW.head[0], CW.head[1], y);
  const t1 = ss(CW.spine[0], CW.spine[1], y), t2 = ss(CW.chest[0], CW.chest[1], y);
  const up = (1 - sLeg) * rest;
  W[B.Head] += up * c2;
  W[B.Neck] += up * (c1 - c2);
  W[B.Chest] += up * (1 - c1) * t1 * t2;
  W[B.Spine] += up * (1 - c1) * t1 * (1 - t2);
  W[B.Hips] += up * (1 - c1) * (1 - t1);
  // 다리 분배: 좌우는 더 가까운 쪽(가운데는 반반), 위아래는 높이로
  const lg = sLeg * rest;
  if (lg > 0) {
    const wl = ss(-0.05, 0.05, dr - dl);
    const ks = ss(CW.knee[0], CW.knee[1], y);
    const fs = ss(CW.ankle[0], CW.ankle[1], y) * (1 - CW.ankleClothReduce * cloth);
    for (const [s, f] of [['_L', wl], ['_R', 1 - wl]]) {
      if (f <= 0) continue;
      W[B['UpperLeg' + s]] += lg * f * (1 - ks);
      W[B['LowerLeg' + s]] += lg * f * ks * (1 - fs);
      W[B['Foot' + s]] += lg * f * ks * fs;
    }
  }
  return W;
}

const joints = new Uint8Array(nv * 4), weights = new Float32Array(nv * 4);
for (let i = 0; i < nv; i++) {
  const W = computeWeights([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
  const order = Array.from(W.keys()).sort((a, b) => W[b] - W[a]).slice(0, 4);
  let sum = 0;
  for (const k of order) sum += W[k];
  order.forEach((k, j) => { joints[i * 4 + j] = k; weights[i * 4 + j] = sum > 0 ? W[k] / sum : (j === 0 ? 1 : 0); });
}

// ---------------------------------------------------------------- 5) 팔 내리기 (A자세를 기본 자세로 굳힌다)
{
  const p = [0, 0, 0], n = [0, 0, 0];
  let moved = 0;
  for (let i = 0; i < nv; i++) {
    for (let k = 0; k < 3; k++) { p[k] = pos[i * 3 + k]; n[k] = nor[i * 3 + k]; }
    const side = p[0] >= 0 ? 1 : -1;
    const q = [Math.abs(p[0]), p[1], p[2]];
    const nq = [n[0] * side, n[1], n[2]];
    const { w, wf } = armParams(q);
    if (w <= 1e-4) continue;
    const a1 = -THETA;
    const pu = rotZ(q, S, a1), nu = rotZn(nq, a1);
    const Eu = rotZ(E, S, a1);
    const pf = rotZ(pu, Eu, -PHI), nf = rotZn(nu, -PHI);
    const bp = [0, 1, 2].map((k) => pu[k] * (1 - wf) + pf[k] * wf);
    const bn = [0, 1, 2].map((k) => nu[k] * (1 - wf) + nf[k] * wf);
    const np = [0, 1, 2].map((k) => q[k] * (1 - w) + bp[k] * w);
    const nn = [0, 1, 2].map((k) => nq[k] * (1 - w) + bn[k] * w);
    const l = Math.hypot(...nn) || 1;
    pos[i * 3] = np[0] * side; pos[i * 3 + 1] = np[1]; pos[i * 3 + 2] = np[2];
    nor[i * 3] = (nn[0] / l) * side; nor[i * 3 + 1] = nn[1] / l; nor[i * 3 + 2] = nn[2] / l;
    moved++;
  }
  console.log(`팔 내림: 이동한 정점 ${moved}`);
}
// 내린 자세의 관절 위치 (왼쪽 +x)
const E1 = rotZ(E, S, -THETA);
const Wr1 = rotZ(rotZ(Wr, S, -THETA), E1, -PHI);
const JR = { ...JL, ForeArm: E1, Hand: Wr1 };
const restPos = {
  Hips: JR.Hips, Spine: JR.Spine, Chest: JR.Chest, Neck: JR.Neck, Head: JR.Head,
};
for (const s of ['L', 'R']) {
  const m = (v) => (s === 'L' ? v : [-v[0], v[1], v[2]]);
  restPos['UpperArm_' + s] = m(JR.UpperArm); restPos['ForeArm_' + s] = m(JR.ForeArm); restPos['Hand_' + s] = m(JR.Hand);
  restPos['UpperLeg_' + s] = m(JR.UpperLeg); restPos['LowerLeg_' + s] = m(JR.LowerLeg); restPos['Foot_' + s] = m(JR.Foot);
}

// ---------------------------------------------------------------- 6) glb 만들기 (뼈대·스킨·재질 정리)
const buffer = root.listBuffers()[0];
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
// 용량을 줄이는 양자화(스킨 위치는 float 유지, 값만 1/16384 단위로 반올림해 압축이 잘 되게 한다)
const pos16 = Float32Array.from(pos, (v) => Math.round(v * 16384) / 16384);
const nor8 = Int8Array.from(nor, (v) => Math.round(v * 127));
let uvMin = 9, uvMax = -9;
for (const v of uv) { uvMin = Math.min(uvMin, v); uvMax = Math.max(uvMax, v); }
if (uvMin < 0 || uvMax > 1) console.warn(`경고: UV가 0~1 밖(${uvMin}~${uvMax}) -> float 유지`);
const uvQ = uvMin >= 0 && uvMax <= 1;
const uv16 = uvQ ? Uint16Array.from(uv, (v) => Math.round(v * 65535)) : uv;
// 가중치 u8: 합이 정확히 255가 되도록 가장 큰 가중치에 오차를 몰아준다
const w8 = new Uint8Array(nv * 4);
for (let i = 0; i < nv; i++) {
  let sum = 0, big = 0;
  for (let k = 0; k < 4; k++) { w8[i * 4 + k] = Math.round(weights[i * 4 + k] * 255); sum += w8[i * 4 + k]; if (w8[i * 4 + k] > w8[i * 4 + big]) big = k; }
  w8[i * 4 + big] += 255 - sum;
}
prim.setAttribute('POSITION', acc('VEC3', pos16));
prim.setAttribute('NORMAL', acc('VEC3', nor8).setNormalized(true));
prim.setAttribute('TEXCOORD_0', acc('VEC2', uv16).setNormalized(uvQ));
prim.setAttribute('JOINTS_0', acc('VEC4', joints));
prim.setAttribute('WEIGHTS_0', acc('VEC4', w8).setNormalized(true));
prim.setIndices(acc('SCALAR', nv < 65535 ? Uint16Array.from(idx) : idx));

// 게임은 baseColor·normal만 쓴다 -> metallicRoughness 텍스처는 버린다
mat.setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(1).setName(cfg.materialName);
mesh0.setName(cfg.meshName);

const scene = root.listScenes()[0];
const meshNode = root.listNodes().find((n) => n.getMesh());
meshNode.setName(cfg.meshName).setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
const nodes = {};
for (const [name, parent] of BONES) {
  const node = doc.createNode(name);
  const wp = restPos[name];
  const pp = parent ? restPos[parent] : [0, 0, 0];
  node.setTranslation([wp[0] - pp[0], wp[1] - pp[1], wp[2] - pp[2]]);
  if (parent) nodes[parent].addChild(node);
  nodes[name] = node;
}
scene.addChild(nodes.Hips);
const ibm = new Float32Array(NB * 16);
BONES.forEach(([name], i) => {
  const wp = restPos[name];
  ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -wp[0], -wp[1], -wp[2], 1], i * 16);
});
const skin = doc.createSkin(cfg.skinName).setSkeleton(nodes.Hips).setInverseBindMatrices(acc('MAT4', ibm));
BONES.forEach(([name]) => skin.addJoint(nodes[name]));
meshNode.setSkin(skin);

// ---------------------------------------------------------------- 7) 텍스처 webp + meshopt 압축 후 저장
const sharpEncoder = sharp;
await doc.transform(
  prune(),
  textureCompress({ encoder: sharpEncoder, targetFormat: 'webp', resize: [opt.tex, opt.tex], quality: 82, slots: /baseColor/ }),
  textureCompress({ encoder: sharpEncoder, targetFormat: 'webp', resize: [Math.min(opt.tex, 512), Math.min(opt.tex, 512)], quality: 75, slots: /normal/ }),

);
// meshopt 압축(필터 방식: 위치·노멀을 양자화해 압축하되 읽을 때 float으로 복원된다 -> 스킨 정점 위치 그대로)
doc.createExtension(EXTMeshoptCompression).setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
fs.mkdirSync(path.dirname(opt.out), { recursive: true });
await io.write(opt.out, doc);
const size = fs.statSync(opt.out).size;
console.log(`저장: ${opt.out} (${(size / 1048576).toFixed(3)} MB, 정점 ${nv}, 삼각형 ${idx.length / 3}, 뼈 ${NB})`);
fs.writeFileSync(path.join(opt.work, 'rest.json'), JSON.stringify(restPos));
