// 27-bone quadruped body skeleton (+ 2-bone head/jaw skeleton) for the corgi/terrier pup,
// analytic bone-capsule skin weights, FK/bone-matrix updates, chain-aiming helpers used by the
// leg IK, and the calibrated stand / sit / play-bow poses.
//
// Model frame (the dog's root group): +Z nose direction, +Y up, +X the dog's own left side,
// ground at y = 0. The rest (bind) pose is a neutral standing pose with every bone rotation
// at identity, so bind matrices are pure translations.

import * as THREE from 'three';
import { smoothstep } from './mathUtil.ts';

export const BODY_BONE_COUNT = 27;
export const HEAD_BONE_COUNT = 2;

export const BONE = {
  PELVIS: 0,
  LUMBAR: 1,
  THORAX: 2,
  NECK: 3,
  HEAD_ANCHOR: 4,
  TAIL0: 5,
  TAIL1: 6,
  TAIL2: 7,
  TAIL3: 8,
  FL_SHOULDER: 9,
  FL_ELBOW: 10,
  FL_WRIST: 11,
  FL_PAW: 12,
  FR_SHOULDER: 13,
  FR_ELBOW: 14,
  FR_WRIST: 15,
  FR_PAW: 16,
  HL_HIP: 17,
  HL_STIFLE: 18,
  HL_HOCK: 19,
  HL_PAW: 20,
  HR_HIP: 21,
  HR_STIFLE: 22,
  HR_HOCK: 23,
  HR_PAW: 24,
  // Shoulder blades: they hang off the thorax and carry the fore limbs (ids appended so the others keep theirs)
  FL_SCAPULA: 25,
  FR_SCAPULA: 26,
} as const;

export type BoneRegion = 'torso' | 'neck' | 'tail' | 'FL' | 'FR' | 'HL' | 'HR';

export interface BoneDef {
  id: number;
  parent: number;
  restPos: [number, number, number];
  capsuleEnd: [number, number, number];
  radius: number;
  region: BoneRegion;
}

type V3 = [number, number, number];

// ---------------------------------------------------------------------------
// Standing rest landmarks (photo-calibrated corgi/terrier: withers ~0.245 m, belly clearance
// ~0.12 m, chest-to-rump ~0.42 m)
// ---------------------------------------------------------------------------
const PELVIS: V3 = [0, 0.192, -0.155];
const LUMBAR: V3 = [0, 0.2, -0.055];
const THORAX: V3 = [0, 0.202, 0.055];
const NECK: V3 = [0, 0.245, 0.088];
const HEAD_ANCHOR: V3 = [0, 0.292, 0.112];
export const TAIL_REST: readonly V3[] = [
  [0, 0.196, -0.215],
  [0, 0.181, -0.262],
  [0, 0.166, -0.31],
  [0, 0.15, -0.358],
  [0, 0.135, -0.405],
];
const FORE_X = 0.048;
const HIND_X = 0.052;
// (y, z) per joint. The fore limb hangs from a sloping shoulder blade: the point of the shoulder sits
// forward, the elbow back under the withers, and the forearm drops straight. The hind limb is well
// angulated: stifle forward, hock back, with an upright metatarsus.
const SCAPULA_TOP: V3 = [0.036, 0.234, 0.05];
const FORE_JOINTS: Array<[number, number]> = [
  [0.177, 0.09], // point of the shoulder
  [0.118, 0.052], // elbow
  [0.043, 0.06], // wrist (carpus)
  [0.012, 0.071], // paw (metacarpophalangeal / pad)
];
const FORE_TOE: [number, number] = [0.01, 0.095];
const HIND_JOINTS: Array<[number, number]> = [
  [0.19, -0.156], // hip
  [0.122, -0.112], // stifle
  [0.056, -0.176], // hock
  [0.012, -0.168], // paw
];
const HIND_TOE: [number, number] = [0.01, -0.142];

function limb(side: 1 | -1, x: number, joints: Array<[number, number]>, toe: [number, number], parent: number, first: number, region: BoneRegion, radii: number[]): BoneDef[] {
  const defs: BoneDef[] = [];
  for (let k = 0; k < 4; k++) {
    const [y, z] = joints[k];
    const end = k < 3 ? joints[k + 1] : toe;
    defs.push({
      id: first + k,
      parent: k === 0 ? parent : first + k - 1,
      restPos: [side * x, y, z],
      capsuleEnd: [side * x, end[0], end[1]],
      radius: radii[k],
      region,
    });
  }
  return defs;
}

export const BODY_BONES: readonly BoneDef[] = [
  { id: 0, parent: -1, restPos: PELVIS, capsuleEnd: LUMBAR, radius: 0.05, region: 'torso' },
  { id: 1, parent: 0, restPos: LUMBAR, capsuleEnd: THORAX, radius: 0.05, region: 'torso' },
  { id: 2, parent: 1, restPos: THORAX, capsuleEnd: [0, 0.19, 0.115], radius: 0.05, region: 'torso' },
  { id: 3, parent: 2, restPos: NECK, capsuleEnd: HEAD_ANCHOR, radius: 0.034, region: 'neck' },
  { id: 4, parent: 3, restPos: HEAD_ANCHOR, capsuleEnd: [0, 0.31, 0.13], radius: 0.03, region: 'neck' },
  { id: 5, parent: 0, restPos: TAIL_REST[0], capsuleEnd: TAIL_REST[1], radius: 0.016, region: 'tail' },
  { id: 6, parent: 5, restPos: TAIL_REST[1], capsuleEnd: TAIL_REST[2], radius: 0.016, region: 'tail' },
  { id: 7, parent: 6, restPos: TAIL_REST[2], capsuleEnd: TAIL_REST[3], radius: 0.016, region: 'tail' },
  { id: 8, parent: 7, restPos: TAIL_REST[3], capsuleEnd: TAIL_REST[4], radius: 0.016, region: 'tail' },
  ...limb(1, FORE_X, FORE_JOINTS, FORE_TOE, BONE.FL_SCAPULA, BONE.FL_SHOULDER, 'FL', [0.018, 0.015, 0.012, 0.012]),
  ...limb(-1, FORE_X, FORE_JOINTS, FORE_TOE, BONE.FR_SCAPULA, BONE.FR_SHOULDER, 'FR', [0.018, 0.015, 0.012, 0.012]),
  ...limb(1, HIND_X, HIND_JOINTS, HIND_TOE, BONE.PELVIS, BONE.HL_HIP, 'HL', [0.022, 0.016, 0.012, 0.012]),
  ...limb(-1, HIND_X, HIND_JOINTS, HIND_TOE, BONE.PELVIS, BONE.HR_HIP, 'HR', [0.022, 0.016, 0.012, 0.012]),
  ...([1, -1] as const).map((side): BoneDef => ({
    id: side > 0 ? BONE.FL_SCAPULA : BONE.FR_SCAPULA,
    parent: BONE.THORAX,
    restPos: [side * SCAPULA_TOP[0], SCAPULA_TOP[1], SCAPULA_TOP[2]],
    capsuleEnd: [side * FORE_X, FORE_JOINTS[0][0], FORE_JOINTS[0][1]],
    radius: 0.02,
    region: side > 0 ? 'FL' : 'FR',
  })),
];

/** Bone ids with every parent ahead of its children (the shoulder blades' ids come after the legs'). */
const UPDATE_ORDER: readonly number[] = [
  BONE.PELVIS, BONE.LUMBAR, BONE.THORAX, BONE.FL_SCAPULA, BONE.FR_SCAPULA,
  ...BODY_BONES.map((b) => b.id).filter((id) => id > BONE.THORAX && id < BONE.FL_SCAPULA),
];

/** Rest segment length from bone `id` to its first child joint (or capsule end for paws). */
export function boneLength(id: number): number {
  const b = BODY_BONES[id];
  const e = b.capsuleEnd;
  return Math.hypot(e[0] - b.restPos[0], e[1] - b.restPos[1], e[2] - b.restPos[2]);
}

/** Leg chains in footfall order used by the gait engine: LH, LF, RH, RF. */
export const LEG_CHAINS: ReadonlyArray<{ name: 'HL' | 'FL' | 'HR' | 'FR'; hind: boolean; side: 1 | -1; bones: readonly [number, number, number, number] }> = [
  { name: 'HL', hind: true, side: 1, bones: [BONE.HL_HIP, BONE.HL_STIFLE, BONE.HL_HOCK, BONE.HL_PAW] },
  { name: 'FL', hind: false, side: 1, bones: [BONE.FL_SHOULDER, BONE.FL_ELBOW, BONE.FL_WRIST, BONE.FL_PAW] },
  { name: 'HR', hind: true, side: -1, bones: [BONE.HR_HIP, BONE.HR_STIFLE, BONE.HR_HOCK, BONE.HR_PAW] },
  { name: 'FR', hind: false, side: -1, bones: [BONE.FR_SHOULDER, BONE.FR_ELBOW, BONE.FR_WRIST, BONE.FR_PAW] },
];

// ---------------------------------------------------------------------------
// Runtime skeleton
// ---------------------------------------------------------------------------
export interface DogPose {
  rootOffset: THREE.Vector3;
  boneRotations: THREE.Euler[];
  jawOpenRad: number;
}

export interface DogSkeletonRuntime {
  localPos: THREE.Vector3[];
  localQuat: THREE.Quaternion[];
  worldMat: THREE.Matrix4[];
  /** World (model-frame) rotation of each bone, refreshed by updateBodyMatrices. */
  worldQuat: THREE.Quaternion[];
  boneMatrices: THREE.Matrix4[];
  headBoneMatrices: THREE.Matrix4[];
  updateBodyMatrices(): void;
  updateHeadMatrices(jawOpenRad: number): void;
  getBoneWorldPos(boneId: number, out: THREE.Vector3): THREE.Vector3;
}

/** Jaw hinge in the head-local frame (origin at the top of the neck, +Z nose). */
export const JAW_HINGE: V3 = [0, 0.012, 0.018];
/** Head-local landmarks shared by the head SDF (dog.ts) and the carry-fit tests. */
export const EYE_CENTER: V3 = [0.0235, 0.0475, 0.042];
export const NOSE_CENTER: V3 = [0, 0.031, 0.0975];
/** Centre of the carried ball (head-local; the ball is far larger than the gape, so the jaws grip its rear). */
export const BALL_SOCKET: V3 = [0, -0.026, 0.132];

export function restLocalOffset(id: number, out = new THREE.Vector3()): THREE.Vector3 {
  const b = BODY_BONES[id];
  if (b.parent < 0) return out.set(b.restPos[0], b.restPos[1], b.restPos[2]);
  const p = BODY_BONES[b.parent].restPos;
  return out.set(b.restPos[0] - p[0], b.restPos[1] - p[1], b.restPos[2] - p[2]);
}

export function createDogSkeleton(): DogSkeletonRuntime {
  const localPos = BODY_BONES.map((b) => restLocalOffset(b.id));
  const localQuat = BODY_BONES.map(() => new THREE.Quaternion());
  const worldMat = BODY_BONES.map(() => new THREE.Matrix4());
  const worldQuat = BODY_BONES.map(() => new THREE.Quaternion());
  const boneMatrices = BODY_BONES.map(() => new THREE.Matrix4());
  const invBind = BODY_BONES.map((b) => new THREE.Matrix4().makeTranslation(-b.restPos[0], -b.restPos[1], -b.restPos[2]));
  const headBoneMatrices = [new THREE.Matrix4(), new THREE.Matrix4()];
  const local = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  const hingeT = new THREE.Matrix4().makeTranslation(JAW_HINGE[0], JAW_HINGE[1], JAW_HINGE[2]);
  const hingeInv = new THREE.Matrix4().makeTranslation(-JAW_HINGE[0], -JAW_HINGE[1], -JAW_HINGE[2]);
  const rot = new THREE.Matrix4();

  const skel: DogSkeletonRuntime = {
    localPos,
    localQuat,
    worldMat,
    worldQuat,
    boneMatrices,
    headBoneMatrices,
    updateBodyMatrices() {
      for (const i of UPDATE_ORDER) {
        const parent = BODY_BONES[i].parent;
        local.compose(localPos[i], localQuat[i], one);
        if (parent < 0) {
          worldMat[i].copy(local);
          worldQuat[i].copy(localQuat[i]);
        } else {
          worldMat[i].multiplyMatrices(worldMat[parent], local);
          worldQuat[i].multiplyQuaternions(worldQuat[parent], localQuat[i]);
        }
        boneMatrices[i].multiplyMatrices(worldMat[i], invBind[i]);
      }
    },
    updateHeadMatrices(jawOpenRad: number) {
      headBoneMatrices[0].identity();
      const a = Number.isFinite(jawOpenRad) ? jawOpenRad : 0;
      rot.makeRotationX(a);
      headBoneMatrices[1].multiplyMatrices(hingeT, rot).multiply(hingeInv);
    },
    getBoneWorldPos(boneId: number, out: THREE.Vector3) {
      return out.setFromMatrixPosition(worldMat[boneId]);
    },
  };
  skel.updateBodyMatrices();
  skel.updateHeadMatrices(0);
  return skel;
}

// ---------------------------------------------------------------------------
// Chain aiming + analytic two-bone IK (shared by poses and the gait engine)
// ---------------------------------------------------------------------------
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _e3 = new THREE.Vector3();
const _mA = new THREE.Matrix4();
const _mB = new THREE.Matrix4();
const _restDir = new THREE.Vector3();
const _lat = new THREE.Vector3();

function basisMatrix(dir: THREE.Vector3, lateral: THREE.Vector3, out: THREE.Matrix4): THREE.Matrix4 {
  _e2.copy(dir).normalize();
  _e1.copy(lateral).addScaledVector(_e2, -lateral.dot(_e2));
  if (_e1.lengthSq() < 1e-10) {
    // Lateral parallel to the bone: pick any perpendicular
    _e1.set(Math.abs(_e2.y) < 0.9 ? 0 : 1, Math.abs(_e2.y) < 0.9 ? 1 : 0, 0).cross(_e2);
  }
  _e1.normalize();
  _e3.crossVectors(_e1, _e2);
  return out.makeBasis(_e1, _e2, _e3);
}

/**
 * World rotation that turns the bone's rest direction into `dir` while keeping its rest +X
 * (the dog's lateral axis) as close as possible to `lateral`.
 */
export function aimQuaternion(boneId: number, dir: THREE.Vector3, lateral: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const b = BODY_BONES[boneId];
  _restDir.set(b.capsuleEnd[0] - b.restPos[0], b.capsuleEnd[1] - b.restPos[1], b.capsuleEnd[2] - b.restPos[2]);
  basisMatrix(dir, lateral, _mA);
  _lat.set(1, 0, 0);
  basisMatrix(_restDir, _lat, _mB);
  _mA.multiply(_mB.transpose());
  return out.setFromRotationMatrix(_mA).normalize();
}

const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _d = new THREE.Vector3();

/**
 * Aim a chain of bones through world (model-frame) joint points: bone k points from
 * points[k] to points[k+1]. The chain's parent world rotation must be current. Writes local
 * quaternions; call updateBodyMatrices afterwards.
 */
export function aimChain(skel: DogSkeletonRuntime, bones: readonly number[], points: readonly THREE.Vector3[], lateral: THREE.Vector3): void {
  const parent = BODY_BONES[bones[0]].parent;
  _pq.copy(parent >= 0 ? skel.worldQuat[parent] : _wq.identity());
  for (let k = 0; k < bones.length; k++) {
    _d.subVectors(points[k + 1], points[k]);
    if (_d.lengthSq() < 1e-12 || !Number.isFinite(_d.x + _d.y + _d.z)) {
      skel.localQuat[bones[k]].identity();
      _pq.multiply(skel.localQuat[bones[k]]);
      continue;
    }
    aimQuaternion(bones[k], _d, lateral, _wq);
    skel.localQuat[bones[k]].copy(_pq).invert().multiply(_wq).normalize();
    _pq.copy(_wq);
  }
}

const _ab = new THREE.Vector3();
const _bend = new THREE.Vector3();

/**
 * Analytic law-of-cosines two-bone IK. `outEnd` is the reachable point closest to `targetPos`;
 * `outMid` bends toward `bendDir`. Never produces NaN, even for degenerate targets.
 */
export function solveTwoBoneIK(
  rootPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  len1: number,
  len2: number,
  bendDir: THREE.Vector3,
  outMid: THREE.Vector3,
  outEnd: THREE.Vector3
): void {
  _ab.subVectors(targetPos, rootPos);
  let dist = _ab.length();
  if (!Number.isFinite(dist)) {
    _ab.set(0, -1, 0);
    dist = len1 + len2;
  }
  if (dist < 1e-9) {
    _ab.set(0, -1, 0);
    dist = 1e-9;
  } else {
    _ab.divideScalar(dist);
  }
  const minD = Math.abs(len1 - len2) + 1e-4;
  const maxD = len1 + len2 - 1e-4;
  const d = Math.min(Math.max(dist, minD), maxD);
  // Bend direction orthogonal to the root→target axis
  _bend.copy(bendDir).addScaledVector(_ab, -bendDir.dot(_ab));
  if (_bend.lengthSq() < 1e-10) {
    _bend.set(0, 0, -1).addScaledVector(_ab, _ab.z);
    if (_bend.lengthSq() < 1e-10) _bend.set(0, 1, 0).addScaledVector(_ab, -_ab.y);
  }
  _bend.normalize();
  const a = (len1 * len1 - len2 * len2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, len1 * len1 - a * a));
  outEnd.copy(rootPos).addScaledVector(_ab, d);
  outMid.copy(rootPos).addScaledVector(_ab, a).addScaledVector(_bend, h);
}

// ---------------------------------------------------------------------------
// Leg solvers (model frame)
// ---------------------------------------------------------------------------
const FORE_LEN = [boneLength(BONE.FL_SHOULDER), boneLength(BONE.FL_ELBOW), boneLength(BONE.FL_WRIST), boneLength(BONE.FL_PAW)];
const HIND_LEN = [boneLength(BONE.HL_HIP), boneLength(BONE.HL_STIFLE), boneLength(BONE.HL_HOCK), boneLength(BONE.HL_PAW)];
export const FORELIMB_LENGTHS: readonly number[] = FORE_LEN;
export const HINDLIMB_LENGTHS: readonly number[] = HIND_LEN;

const _pts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _root = new THREE.Vector3();
const _distal = new THREE.Vector3();
const _bendV = new THREE.Vector3();

export interface LegSolveSpec {
  /** Paw joint (pad) target in the model frame. */
  paw: THREE.Vector3;
  /** Unit vector from the paw joint up to the wrist/hock (pastern / metatarsus direction). */
  distalDir: THREE.Vector3;
  /** Unit direction from the paw joint toward the toe tips. */
  toeDir: THREE.Vector3;
  /** Model-frame body forward (for the bend plane) and lateral (bone twist reference). */
  forward: THREE.Vector3;
  lateral: THREE.Vector3;
}

/** How much of the fore limb's swing the shoulder blade takes, and its limits (rad, + = drawn back). */
const SCAPULA_SHARE = 0.6;
const SCAPULA_FORWARD = -0.5;
const SCAPULA_BACK = 0.36;
const _scapV = new THREE.Vector3();
const _scapQ = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);
const _scapM = new THREE.Matrix4();
const SCAPULA_REST_ANGLE = Math.atan2(FORE_JOINTS[3][1] - SCAPULA_TOP[2], SCAPULA_TOP[1] - FORE_JOINTS[3][0]);

/**
 * Turn the shoulder blade with its paw: reaching, its lower end glides forward and up; pushing off,
 * back and down (`share` scales the turn). That carries the point of the shoulder (the limb's root), which is where most of a
 * dog's fore stride comes from. Writes the scapula's local rotation and world transform; the
 * thorax's must be current.
 */
export function aimScapula(skel: DogSkeletonRuntime, chainIndex: number, paw: THREE.Vector3, share = 1): void {
  const id = chainIndex === 1 ? BONE.FL_SCAPULA : BONE.FR_SCAPULA;
  const thorax = BONE.THORAX;
  // Paw as seen from the top of the blade, in the thorax frame
  _scapV.copy(skel.localPos[id]).applyMatrix4(skel.worldMat[thorax]);
  _scapV.subVectors(paw, _scapV).applyQuaternion(_scapQ.copy(skel.worldQuat[thorax]).invert());
  const swing = Math.atan2(_scapV.z, Math.max(-_scapV.y, 0.02)) - SCAPULA_REST_ANGLE;
  const a = Number.isFinite(swing) ? Math.min(SCAPULA_BACK, Math.max(SCAPULA_FORWARD, -SCAPULA_SHARE * swing)) * share : 0;
  skel.localQuat[id].set(Math.sin(a / 2), 0, 0, Math.cos(a / 2));
  _scapM.compose(skel.localPos[id], skel.localQuat[id], _one);
  skel.worldMat[id].multiplyMatrices(skel.worldMat[thorax], _scapM);
  skel.worldQuat[id].multiplyQuaternions(skel.worldQuat[thorax], skel.localQuat[id]);
}

// The hind limb as a pantograph: the thigh and the metatarsus turn together (the muscles that cross
// stifle and hock fold and straighten both at once), so thigh + metatarsus act as one rigid link.
const _femurRest = [HIND_JOINTS[1][0] - HIND_JOINTS[0][0], HIND_JOINTS[1][1] - HIND_JOINTS[0][1]];
const _metaRest = [HIND_JOINTS[3][0] - HIND_JOINTS[2][0], HIND_JOINTS[3][1] - HIND_JOINTS[2][1]];
const PANTO_LEN = Math.hypot(_femurRest[0] + _metaRest[0], _femurRest[1] + _metaRest[1]);
/** Angle (from straight down, + = forward) of the metatarsus relative to that link. */
const PANTO_META = Math.atan2(_metaRest[1], -_metaRest[0]) - Math.atan2(_femurRest[1] + _metaRest[1], -(_femurRest[0] + _metaRest[0]));
const _pMid = new THREE.Vector3();
const _pEnd = new THREE.Vector3();
const _pFwd = new THREE.Vector3(0, 0, 1);

/** Direction from the hind paw up to the hock that folds stifle and hock together for this hip and paw. */
export function hindDistalDir(hip: THREE.Vector3, paw: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  solveTwoBoneIK(hip, paw, PANTO_LEN, HIND_LEN[1], _pFwd, _pMid, _pEnd);
  const a = Math.atan2(_pMid.z - hip.z, hip.y - _pMid.y) + PANTO_META;
  // (sideways lean follows the leg)
  const lean = (hip.x - paw.x) * 0.5;
  return out.set(lean / Math.max(0.05, hip.y - paw.y), Math.cos(a), -Math.sin(a)).normalize();
}

/**
 * Pose one leg chain to reach a paw target: places the wrist/hock above the paw along the
 * distal segment, solves shoulder→elbow→wrist (elbow bends caudally) or hip→stifle→hock
 * (stifle bends cranially) analytically, and aims every bone. The chain parent's world
 * transform must be current. Returns the achieved paw position in `outPaw`.
 */
export function solveLeg(skel: DogSkeletonRuntime, chainIndex: number, spec: LegSolveSpec, outPaw?: THREE.Vector3): void {
  const chain = LEG_CHAINS[chainIndex];
  const lens = chain.hind ? HIND_LEN : FORE_LEN;
  const b0 = chain.bones[0];
  if (!chain.hind) aimScapula(skel, chainIndex, spec.paw);
  // Joint 0 position follows from the parent only (its own rotation doesn't move it)
  const parent = BODY_BONES[b0].parent;
  _root.copy(skel.localPos[b0]).applyMatrix4(skel.worldMat[parent]);
  _distal.copy(spec.paw).addScaledVector(spec.distalDir, lens[2]);
  if (!chain.hind) {
    // Reaching forward lifts the shoulder; at full stretch the blade gives back just enough of its
    // swing for the paw to stay on the ground
    const reach = (lens[0] + lens[1]) * 0.992;
    if (skel.localQuat[parent].x < 0 && _root.distanceTo(_distal) > reach) {
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2;
        aimScapula(skel, chainIndex, spec.paw, mid);
        if (_root.copy(skel.localPos[b0]).applyMatrix4(skel.worldMat[parent]).distanceTo(_distal) > reach) hi = mid;
        else lo = mid;
      }
      aimScapula(skel, chainIndex, spec.paw, lo);
      _root.copy(skel.localPos[b0]).applyMatrix4(skel.worldMat[parent]);
    }
  }
  _bendV.copy(spec.forward).multiplyScalar(chain.hind ? 1 : -1);
  solveTwoBoneIK(_root, _distal, lens[0], lens[1], _bendV, _pts[1], _pts[2]);
  _pts[0].copy(_root);
  // If the distal joint was clamped (unreachable), slide the paw with it
  _pts[3].copy(_pts[2]).addScaledVector(spec.distalDir, -lens[2]);
  _pts[4].copy(_pts[3]).addScaledVector(spec.toeDir, lens[3]);
  aimChain(skel, chain.bones, _pts, spec.lateral);
  if (outPaw) outPaw.copy(_pts[3]);
}

// ---------------------------------------------------------------------------
// Analytic skin weights
// ---------------------------------------------------------------------------
function capsuleDist(x: number, y: number, z: number, a: V3, b: V3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((x - a[0]) * abx + (y - a[1]) * aby + (z - a[2]) * abz) / l2 : 0;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(x - a[0] - abx * t, y - a[1] - aby * t, z - a[2] - abz * t);
}

// Gaussian falloff widths (bigger = softer bends). The thigh and shoulder are broad muscle; the joints
// below them are crisp, so a leg bends at its joints instead of curving like a hose.
const SIGMA_TORSO = 0.052;
const SIGMA_NECK = 0.03;
const SIGMA_TAIL = 0.016;
const SIGMA_FORE = [0.024, 0.0145, 0.0115, 0.012];
const SIGMA_HIND = [0.031, 0.0165, 0.0115, 0.012];
const SIGMA_SCAPULA = 0.026;
const SIGMA: readonly number[] = BODY_BONES.map((b) => {
  if (b.id >= BONE.FL_SCAPULA) return SIGMA_SCAPULA;
  if (b.region === 'torso') return SIGMA_TORSO;
  if (b.region === 'neck') return SIGMA_NECK;
  if (b.region === 'tail') return SIGMA_TAIL;
  return b.id >= BONE.HL_HIP ? SIGMA_HIND[(b.id - BONE.HL_HIP) % 4] : SIGMA_FORE[(b.id - BONE.FL_SHOULDER) % 4];
});

type SkinResult = { indices: [number, number, number, number]; weights: [number, number, number, number] };

function topFour(raw: Float64Array | number[]): SkinResult {
  const idx = [0, 0, 0, 0];
  const w = [0, 0, 0, 0];
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (!(v > 0)) continue;
    for (let k = 0; k < 4; k++) {
      if (v > w[k]) {
        for (let m = 3; m > k; m--) {
          w[m] = w[m - 1];
          idx[m] = idx[m - 1];
        }
        w[k] = v;
        idx[k] = i;
        break;
      }
    }
  }
  const sum = w[0] + w[1] + w[2] + w[3];
  if (sum <= 0) return { indices: [BONE.THORAX, 0, 0, 0], weights: [1, 0, 0, 0] };
  // Drop negligible influences so legs never pull on far-away skin
  for (let k = 0; k < 4; k++) if (w[k] / sum < 0.01) w[k] = 0;
  const s2 = w[0] + w[1] + w[2] + w[3];
  return {
    indices: [idx[0], idx[1], idx[2], idx[3]],
    weights: [w[0] / s2, w[1] / s2, w[2] / s2, w[3] / s2],
  };
}

const _raw = new Float64Array(BODY_BONE_COUNT);

/**
 * How much a standing-rest body point belongs to the tail (behind the rump near the tail axis).
 * Gates the tail skin weights and blends in the tail's own coat bake (dog.ts).
 */
export function tailZone(x: number, y: number, z: number): number {
  return smoothstep(-0.2, -0.226, z) * smoothstep(0.05, 0.03, Math.abs(x)) * smoothstep(0.09, 0.12, y);
}

/**
 * Smooth 4-bone weights for a rest-pose (standing) body vertex from Gaussian bone-capsule
 * distances with anatomical region gating: limbs never pull on the opposite leg or ribcage,
 * tail skin only follows the tail + pelvis. `harness` straps ride the trunk and give with
 * the shoulder they lie over exactly like the coat under them (never with the free leg). `coat` leaves
 * out the muscle that slides over the trunk: the saddle's markings are laid out with it.
 */
export function computeBodySkinWeights(x: number, y: number, z: number, mask: 'body' | 'harness' | 'coat' = 'body'): SkinResult {
  const ax = Math.abs(x);
  const side = x >= 0 ? 1 : -1;
  _raw.fill(0);
  const kernel = (i: number): number => {
    const b = BODY_BONES[i];
    const d = capsuleDist(x, y, z, b.restPos, b.capsuleEnd);
    const s = SIGMA[i];
    return Math.exp(-(d * d) / (2 * s * s)) + 1e-12;
  };

  // Free leg: below the belly line and out to the side of the midline
  const lateral = smoothstep(0.016, 0.03, ax);
  const free = mask === 'harness' ? 0 : 1;
  const foreZone = free * smoothstep(0.162, 0.128, y) * smoothstep(-0.008, 0.016, z) * lateral;
  const hindZone = free * smoothstep(0.174, 0.136, y) * smoothstep(-0.055, -0.085, z) * smoothstep(-0.262, -0.236, z) * lateral;
  // Muscle over the trunk that moves with the limb: the shoulder and upper arm, the thigh
  const shoulderZone = 0.85 * smoothstep(0.262, 0.2, y) * smoothstep(0.008, 0.06, ax) * smoothstep(-0.004, 0.034, z) * smoothstep(0.148, 0.104, z);
  const thighZone = 0.95 * smoothstep(0.236, 0.168, y) * smoothstep(0.028, 0.058, ax) * smoothstep(-0.03, -0.1, z) * smoothstep(-0.262, -0.232, z);
  const foreTop = mask === 'coat' ? foreZone : Math.max(foreZone, shoulderZone);
  const hindTop = mask === 'body' ? Math.max(hindZone, thighZone) : hindZone;
  const legZone = Math.max(foreTop, hindTop);
  const tail = tailZone(x, y, z);

  for (let i = 0; i < BODY_BONE_COUNT; i++) {
    const b = BODY_BONES[i];
    let aff = 1;
    switch (b.region) {
      case 'torso':
        aff = (1 - legZone) * (1 - tail * (i === BONE.PELVIS ? 0.75 : 1));
        if (i === BONE.THORAX) aff *= smoothstep(-0.13, -0.06, z);
        if (i === BONE.PELVIS) aff *= smoothstep(0.05, -0.02, z);
        break;
      case 'neck':
        aff = smoothstep(0.035, 0.07, z) * smoothstep(0.19, 0.225, y) * (1 - legZone);
        if (i === BONE.HEAD_ANCHOR) aff *= smoothstep(0.255, 0.285, y);
        // (webbing stays round the base of the neck when the head goes down)
        if (mask === 'harness') aff *= 0.3;
        break;
      case 'tail':
        aff = tail;
        break;
      case 'FL':
      case 'FR':
      case 'HL':
      case 'HR': {
        const s = b.region === 'FL' || b.region === 'HL' ? 1 : -1;
        if (s !== side && ax > 1e-4) {
          aff = 0;
          break;
        }
        const fore = b.region === 'FL' || b.region === 'FR';
        // The blade, the upper arm and the thigh move the muscle over the trunk; the rest only the free leg
        const top = i >= BONE.FL_SCAPULA || i === BONE.FL_SHOULDER || i === BONE.FR_SHOULDER || i === BONE.HL_HIP || i === BONE.HR_HIP;
        aff = fore ? (top ? foreTop : foreZone) : top ? hindTop : hindZone;
        if (i >= BONE.FL_SCAPULA) aff *= smoothstep(0.125, 0.16, y);
        aff *= 1 - tail;
        break;
      }
    }
    if (aff > 0) _raw[i] = kernel(i) * aff;
  }
  return topFour(_raw);
}

/** Lip line (head-local y) and where the mouth slit opens (z), shared with the head SDF. */
export const MOUTH_SLIT_Y = 0.0165;
export const MOUTH_SLIT_Z0 = 0.032;

/**
 * Head (bone 0) vs lower jaw (bone 1) weights in the head-local frame. In front of the mouth
 * corners the split is crisp at the lip line (the SDF carves a slit there); behind them the
 * cheeks blend softly so the commissure stretches instead of tearing.
 */
export function computeHeadSkinWeights(x: number, y: number, z: number): SkinResult {
  void x;
  const soft = smoothstep(JAW_HINGE[1] + 0.012, JAW_HINGE[1] - 0.004, y);
  const crisp = smoothstep(MOUTH_SLIT_Y + 0.0012, MOUTH_SLIT_Y - 0.0012, y);
  const front = smoothstep(MOUTH_SLIT_Z0, MOUTH_SLIT_Z0 + 0.012, z);
  const jaw = (soft + (crisp - soft) * front) * smoothstep(JAW_HINGE[2] - 0.012, JAW_HINGE[2] + 0.004, z);
  if (jaw >= 0.5) return { indices: [1, 0, 0, 0], weights: [jaw, 1 - jaw, 0, 0] };
  return { indices: [0, 1, 0, 0], weights: [1 - jaw, jaw, 0, 0] };
}

// ---------------------------------------------------------------------------
// Poses
// ---------------------------------------------------------------------------
function blankPose(): DogPose {
  return {
    rootOffset: new THREE.Vector3(),
    boneRotations: BODY_BONES.map(() => new THREE.Euler()),
    jawOpenRad: 0,
  };
}

export function applyPoseToSkeleton(skel: DogSkeletonRuntime, pose: DogPose): void {
  for (let i = 0; i < BODY_BONE_COUNT; i++) {
    restLocalOffset(i, skel.localPos[i]);
    skel.localQuat[i].setFromEuler(pose.boneRotations[i]);
  }
  skel.localPos[BONE.PELVIS].add(pose.rootOffset);
  skel.updateBodyMatrices();
  skel.updateHeadMatrices(pose.jawOpenRad);
}

function poseFromSkeleton(skel: DogSkeletonRuntime, rootOffset: THREE.Vector3, jaw: number): DogPose {
  const pose = blankPose();
  pose.rootOffset.copy(rootOffset);
  for (let i = 0; i < BODY_BONE_COUNT; i++) pose.boneRotations[i].setFromQuaternion(skel.localQuat[i]);
  pose.jawOpenRad = jaw;
  return pose;
}

const FORWARD = new THREE.Vector3(0, 0, 1);
const LATERAL = new THREE.Vector3(1, 0, 0);

export function createStandPose(): DogPose {
  return blankPose();
}

/** Build a pose from spine/tail rotations, then plant the four paws with the leg IK. */
function buildPose(opts: {
  rootOffset: V3;
  spine: Array<[number, V3]>;
  paws: Array<{ paw: V3; distal: V3; toe: V3 }>;
  jaw?: number;
}): DogPose {
  const skel = createDogSkeleton();
  for (const [id, e] of opts.spine) skel.localQuat[id].setFromEuler(new THREE.Euler(e[0], e[1], e[2]));
  skel.localPos[BONE.PELVIS].set(PELVIS[0] + opts.rootOffset[0], PELVIS[1] + opts.rootOffset[1], PELVIS[2] + opts.rootOffset[2]);
  skel.updateBodyMatrices();
  for (let c = 0; c < 4; c++) {
    const p = opts.paws[c];
    solveLeg(skel, c, {
      paw: new THREE.Vector3(...p.paw),
      distalDir: new THREE.Vector3(...p.distal).normalize(),
      toeDir: new THREE.Vector3(...p.toe).normalize(),
      forward: FORWARD,
      lateral: LATERAL,
    });
  }
  skel.updateBodyMatrices();
  return poseFromSkeleton(skel, new THREE.Vector3(...opts.rootOffset), opts.jaw ?? 0);
}

/**
 * Relaxed corgi sit (IMG_3534): rump on the ground, spine pitched ~25° up, straight front legs,
 * hind legs folded with the long hind feet flat and forward, tail curled round to the left.
 */
export function createSitPose(): DogPose {
  const pitch = -0.44;
  return buildPose({
    rootOffset: [0, -0.112, 0.012],
    spine: [
      [BONE.PELVIS, [pitch, 0, 0]],
      [BONE.LUMBAR, [-0.06, 0, 0]],
      [BONE.THORAX, [0.08, 0, 0]],
      [BONE.NECK, [0.3, 0, 0]],
      [BONE.HEAD_ANCHOR, [0.12, 0, 0]],
      [BONE.TAIL0, [0.62, -0.35, 0]],
      [BONE.TAIL1, [0.1, -0.5, 0]],
      [BONE.TAIL2, [0.02, -0.55, 0]],
      [BONE.TAIL3, [0, -0.5, 0]],
    ],
    paws: [
      // LH: hock on the ground under the hip, long hind foot flat and pointing forward
      { paw: [0.068, 0.012, -0.075], distal: [0, 0.12, -1], toe: [0, -0.05, 1] },
      // LF: straight, near-vertical front leg
      { paw: [0.046, 0.012, 0.078], distal: [0, 1, -0.1], toe: [0, -0.06, 1] },
      { paw: [-0.068, 0.012, -0.075], distal: [0, 0.12, -1], toe: [0, -0.05, 1] },
      { paw: [-0.046, 0.012, 0.078], distal: [0, 1, -0.1], toe: [0, -0.06, 1] },
    ],
  });
}

/**
 * Lying down (sphinx): belly on the ground, elbows down with the forearms flat and the paws
 * forward, hind legs folded beside the flanks with the hocks on the ground, head up, tail
 * resting along the ground and curled a little to one side.
 */
export function createLiePose(): DogPose {
  return buildPose({
    rootOffset: [0, -0.104, 0.004],
    spine: [
      [BONE.PELVIS, [0.02, 0, 0]],
      [BONE.LUMBAR, [0.0, 0, 0]],
      [BONE.THORAX, [-0.03, 0, 0]],
      [BONE.NECK, [-0.18, 0, 0]],
      [BONE.HEAD_ANCHOR, [0.1, 0, 0]],
      // Tail tucked round toward the left hind foot, lying on the ground
      [BONE.TAIL0, [0.06, -0.42, 0]],
      [BONE.TAIL1, [-0.1, -0.5, 0]],
      [BONE.TAIL2, [-0.04, -0.5, 0]],
      [BONE.TAIL3, [0, -0.44, 0]],
    ],
    paws: [
      // LH: folded beside the flank, hock on the ground by the seat, foot flat and forward
      { paw: [0.08, 0.012, -0.118], distal: [0.1, 0.1, -1], toe: [0, -0.05, 1] },
      // LF: elbow on the ground, forearm flat, paw forward. The two fore paws rest a little
      // unevenly (one ahead, toes turned out a touch), not side by side like a statue.
      { paw: [0.054, 0.012, 0.171], distal: [0.04, 0.16, -1], toe: [0.17, -0.1, 1] },
      { paw: [-0.08, 0.012, -0.118], distal: [-0.1, 0.1, -1], toe: [0, -0.05, 1] },
      { paw: [-0.045, 0.012, 0.186], distal: [-0.02, 0.17, -1], toe: [-0.08, -0.12, 1] },
    ],
  });
}

/** Play bow: chest and elbows down, forearms flat, rump high, head up, tail raised in an arch. */
export function createPlayBowPose(): DogPose {
  return buildPose({
    rootOffset: [0, 0.012, 0.0],
    spine: [
      [BONE.PELVIS, [0.36, 0, 0]],
      [BONE.LUMBAR, [0.04, 0, 0]],
      [BONE.THORAX, [-0.02, 0, 0]],
      [BONE.NECK, [-0.55, 0, 0]],
      [BONE.HEAD_ANCHOR, [-0.2, 0, 0]],
      // Raised in an arch off the high rump (not a pole: the live carriage adds to this)
      [BONE.TAIL0, [0.5, 0, 0]],
      [BONE.TAIL1, [0.1, 0, 0]],
      [BONE.TAIL2, [0.05, 0, 0]],
      [BONE.TAIL3, [0.02, 0, 0]],
    ],
    paws: [
      { paw: [0.052, 0.012, -0.15], distal: [0, 0.94, -0.34], toe: [0, -0.05, 1] },
      // Forearms flat along the ground, paws stretched forward
      { paw: [0.054, 0.012, 0.19], distal: [0, 0.3, -1], toe: [0, -0.1, 1] },
      { paw: [-0.052, 0.012, -0.15], distal: [0, 0.94, -0.34], toe: [0, -0.05, 1] },
      { paw: [-0.054, 0.012, 0.19], distal: [0, 0.3, -1], toe: [0, -0.1, 1] },
    ],
  });
}
