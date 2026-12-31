import * as THREE from 'three';
import { edgeTable, triTable } from 'three/addons/objects/MarchingCubes.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildGuardHairs } from './dogHair.ts';
import {
  bodySlabRanges,
  loadCachedDogFur,
  mergeFurMeshData,
  saveCachedDogFur,
  type DogFurBake,
  type DogFurPartId,
  type DogFurTask,
  type FurMeshData,
  type PlainMeshData,
} from './dogFurMesh.ts';
export type { DogFurBake, DogFurPartId, DogFurTask, FurMeshData };
import { mulberry32 } from './noise';
import { clamp01, smoothstep } from './mathUtil';
import { boundPupBlockers, setRoomBlocker } from './roomShadows';
import { snowAsWet } from './snowCoat';
import {
  BODY_BONE_COUNT,
  BALL_SOCKET,
  BONE,
  EYE_CENTER,
  HEAD_BONE_COUNT,
  JAW_HINGE,
  LEG_CHAINS,
  MOUTH_SLIT_Y,
  MOUTH_SLIT_Z0,
  NOSE_CENTER,
  TAIL_REST,
  applyPoseToSkeleton,
  computeBodySkinWeights,
  computeHeadSkinWeights,
  createDogSkeleton,
  createSitPose,
  tailZone,
} from './dogSkeleton';
import { createDogGaitEngine, type DebugPoseName, type GaitCommand } from './dogGait';
import {
  createDogBehavior,
  type BallSnapshot,
  type DogBehaviorState,
  type ExpressionKind,
  type IdleActivityKind,
  type LeafSnapshot,
  type PetInput,
  type SnowFlakeSnapshot,
} from './dogBehavior';
import type { XZ } from './yard';
import type { BallBlocker } from './ball';
import type { Bird } from './birds';
import type { Flyer } from './butterflyFlight';
import { getYardSurface, inDoorSweep as pointInDoorSweep } from './yard';

export interface DogFetchCallbacks {
  onCatchBall(): void;
  onDropBall(worldPos: THREE.Vector3, forwardXZ: { x: number; z: number }): void;
  /** The pup pounced on the blowing leaf with this id. */
  onPounceLeaf?(id: number): void;
  /** Gripped the dragged ball for a brief tug-of-war. */
  onStartTug?(): void;
  /** Ended a tug-of-war (`won`: user let go so Tuck keeps the ball). */
  onEndTug?(won: boolean): void;
}

/** Something pressing the grass down this frame (see forEachGroundContact). */
export type GroundContactFn = (x: number, z: number, radiusX: number, radiusZ: number, yaw: number, strength: number, dirX: number, dirZ: number) => void;

export interface DogController {
  group: THREE.Group;
  hitTarget: THREE.Object3D;
  triggerHappy: () => void;
  call(spot: XZ): boolean;
  /** Doors open: the pup moves aside onto the bricks (and back when they close). */
  setSteppedAside: (aside: boolean) => void;
  /** Eased door swing 0..1 while the doors move: the pup's door keep-outs grow with it. */
  setDoorSwing: (amount: number) => void;
  /** On a shed visit, in the doorway or inside: don't close the doors yet. */
  readonly holdsDoors: boolean;
  /** Is any part of the pup's body inside the area the door leaves sweep? */
  inDoorSweep(): boolean;
  /** The pup's body as an obstacle for the free ball (refreshed by update). */
  readonly ballBlocker: BallBlocker;
  /** Upper bound on fur shells (quality setting, 8 – 28). */
  setMaxFurShells: (count: number) => void;
  /** Pick the shell count from the dog's on-screen size: distant dogs need far fewer shells. */
  updateLod: (camera: THREE.PerspectiveCamera, viewportHeightPx: number) => void;
  /** Shells currently drawn per furred part (for stats). */
  readonly furShellCount: number;
  readonly behaviorState: DogBehaviorState;
  readonly carryingBall: boolean;
  readonly tuggingBall: boolean;
  onBallDragStart(ballPos: THREE.Vector3): void;
  onBallReleased(ballPos: THREE.Vector3): void;
  onBallDragCancelled(): void;
  /** World transform of the ball socket between the jaws. */
  getMouthBallTransform(outPos: THREE.Vector3, outQuat: THREE.Quaternion): void;
  /** Debug: pin a pose / gait (optionally at a fixed speed & stride phase); null resumes the AI. */
  setDebugPose(pose: DebugPoseName | null, speed?: number, phase?: number): void;
  /** The pup is at rest and can be stroked. */
  readonly canPet: boolean;
  /** Stroke the pup this frame (null: the hand lifted). See DogBehaviorController.setPetting. */
  setPetting(pet: PetInput | null): void;
  /** Watch this point for a couple of seconds (the pointer moving near the pup). */
  setAttention(point: THREE.Vector3 | null): void;
  /**
   * Where the pup should bring the ball when it fetches it by itself after being left alone;
   * return null when there's nowhere in view (it then just waits). Without a provider it never does.
   */
  setOfferSpotProvider(fn: ((dogPos: THREE.Vector3) => XZ | null) | null): void;
  /** Where to nap: a sunny spot in view (null: by the steps). */
  setNapSpotProvider(fn: ((dogPos: THREE.Vector3) => XZ | null) | null): void;
  /** Prefer fence patrols when the Pup camera is following him. */
  setPreferFence(fn: (() => boolean) | null): void;
  /** Idle activities (pottering about, naps, zoomies, chasing leaves) on / off. */
  setIdleActivities(on: boolean): void;
  /** What the pup is up to by itself ('' if nothing), e.g. 'nap:sleep'. */
  readonly activity: string;
  /** Debug: start an idle activity now (from rest). */
  startActivity(kind: IdleActivityKind): boolean;
  /** Snow is falling (Christmas mode): snowflake play, shaking off, footprints. */
  setSnowing(on: boolean): void;
  /** The snowflake the pup is watching, or null. */
  readonly snowFlake: SnowFlakeSnapshot | null;
  /** It's raining (rain mode): it keeps under the roof when left to itself. */
  setRaining(on: boolean): void;
  /** How wet the coat is 0..1 (a soaked pup shakes when it gets home). */
  setCoatWet(wet: number): void;
  /** How much snow lies on the coat 0..1 (it shakes that off at home, too). */
  setCoatSnow(snow: number): void;
  /** How hard the pup is shaking itself off right now, 0..1. */
  readonly shakeAmount: number;
  /** Follows the head (skull frame: +Y up, +Z the nose), for things worn on it. */
  readonly headAttachment: THREE.Object3D;
  /** The leaf blowing about the yard this frame, or null. */
  setLeaf(leaf: LeafSnapshot | null): void;
  /**
   * Paws on the ground (and the body while lying or sitting) this frame, as ellipses pressing the
   * grass down; `strength` is per second, `dir` the way the grass is pushed (unit, or 0 to splay).
   * `snow`: paw-sized prints on every surface (lawn, bricks, steps) instead of the grass presses.
   */
  forEachGroundContact(fn: GroundContactFn, snow?: boolean): void;
  /** World position of the head (between the eyes). */
  getHeadPosition(out: THREE.Vector3): THREE.Vector3;
  /** The tip of the nose and the way it points (unit), world space. */
  getNose(out: THREE.Vector3, dir: THREE.Vector3): void;
  /** Describe the pup's body to the shed's night light, which it shades (see roomShadows.ts). */
  castRoomShadow(): void;
  /** Panting amount 0..1 this frame (0 while carrying the ball). */
  readonly pantAmount: number;
  /** Ground speed (m/s). */
  readonly speed: number;
  /** A paw touched down (not in debug poses). `speed` is the pup's ground speed. */
  onFootfall: ((pos: THREE.Vector3, hind: boolean, speed: number) => void) | null;
  /** A hop landed. */
  onLand: ((pos: THREE.Vector3) => void) | null;
  /** A burst of sniffs began (nose position). */
  onSniff: ((nose: THREE.Vector3) => void) | null;
  /** Lay down (a contented sigh). */
  onLieDown: ((head: THREE.Vector3) => void) | null;
  /** Snapped at a snowflake (mouth position). */
  onSnap: ((mouth: THREE.Vector3, caught: boolean) => void) | null;
  /** Began shaking itself off (body centre). */
  onShake: ((body: THREE.Vector3) => void) | null;
  /** A bark (mouth position; `muffled`: a dream "wuff" with the mouth shut). */
  onBark: ((mouth: THREE.Vector3, intensity: number, pitch: number, muffled: boolean) => void) | null;
  /** A yawn began (mouth position). */
  onYawn: ((mouth: THREE.Vector3) => void) | null;
  /** A playful growl through the ball for `dur` s (mouth position). */
  onGrowl: ((mouth: THREE.Vector3, dur: number) => void) | null;
  /** A seated ear-scratch began (head position), `dur` s. */
  onScratch: ((head: THREE.Vector3, dur: number) => void) | null;
  /** The tongue met the water in the bowl (mouth position), a few times a second while he drinks. */
  onLap: ((mouth: THREE.Vector3) => void) | null;
  /** Over on his back in the grass (body centre), wriggling for about `dur` s. */
  onRoll: ((body: THREE.Vector3, dur: number) => void) | null;
  /** The expression showing now ('' if none), e.g. 'bark', 'scratch', 'tilt' (see DogBehaviorController). */
  readonly expression: string;
  /** Debug: show an expression now if it can be. */
  express(kind: ExpressionKind): boolean;
  /** Debug (with setDebugPose): extra gait command fields to hold, e.g. { barkWeight: 1 }; null clears them. */
  setDebugCommand(fields: Partial<GaitCommand> | null): void;
  /** Debug: the last gait command (pose weights, petting response). */
  readonly lastCommand: Readonly<GaitCommand> | null;
  update: (dt: number, elapsed: number, ball?: BallSnapshot, cameraPos?: THREE.Vector3, cb?: DogFetchCallbacks) => void;
}


// Scruffy corgi/terrier mix modeled after IMG_2428.jpeg, IMG_3534.jpeg and IMG_3781.heic:
// - Long, low body with short sturdy legs, sitting with the back sloping down to the rump.
// - Grizzled black/silver head with black eye patches, tan brow spots, a thin grey-white blaze,
//   small dark deep-set eyes under a shaggy brow fringe, white bearded muzzle, big black nose.
// - Long straight drop ears: black at the root, grizzled grey/silver toward the fringe.
// - Solid black saddle over back, flanks and rump; white chest, legs and belly with grey ticking.
// - Bushy black tail lying on the ground with a white plume tip.
// - Blue step-in harness (neck loop, sternum strap, girth strap) with a copper-rose ID tag.
//
// Furred parts are SDFs polygonized with marching cubes; markings/fur length/comb are baked into
// vertex attributes. The shell undercoat and tuft cards use alpha-to-coverage (a plain cut-out
// without MSAA); individual guard hairs have geometric edges.
//
// Part-local frames: +Z is the dog's nose direction, +Y up, +X the dog's own left side.

type Vec3 = [number, number, number];
type Sdf = (x: number, y: number, z: number) => number;

interface FurSample {
  r: number;
  g: number;
  b: number;
  length: number;
  combX: number;
  combY: number;
  combZ: number;
  grizzle: number;
}

type FurBake = (x: number, y: number, z: number, nx: number, ny: number, nz: number, out: FurSample) => void;

// Up to 28 tightly spaced shells (~0.4-0.6 mm step) for velvety continuous locks; where the coat
// is seen edge-on the outer shells thin out and continuous guard hairs take over. The live
// count is chosen per frame from the on-screen fur size.
const FUR_SHELL_COUNT = 28;
// Distant dogs keep ~30% of the configured shells (4 – 8): below that the coat starts to speckle
const FUR_SHELL_MIN_FRACTION = 0.3;
// Longest fur (m) used to estimate how many pixels the shell stack spans on screen
const FUR_LOD_LENGTH = 0.022;
// Target screen-space spacing between shells (px); finer than this is invisible
const FUR_LOD_PX_PER_SHELL = 1.25;
// Switch furred parts to their half-resolution mesh when a coarse lattice cell is below this (px)
const FUR_COARSE_PX = 1.5;
/** Keep Low on the cheaper shells and cards alone. */
const GUARD_MIN_SHELLS = 16;
// Left alone at rest this long (s), the pup fetches the ball by itself and brings it to the viewer
const SELF_FETCH_AFTER = 40;
// Seconds at rest before the pup finds something to do by itself (a stroll, a nap, zoomies...)
const IDLE_AFTER: readonly [number, number] = [14, 32];

// ---------------------------------------------------------------------------
// Math / noise helpers
// ---------------------------------------------------------------------------
function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function latticeHash(i: number, j: number, k: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c000 = latticeHash(ix, iy, iz);
  const c100 = latticeHash(ix + 1, iy, iz);
  const c010 = latticeHash(ix, iy + 1, iz);
  const c110 = latticeHash(ix + 1, iy + 1, iz);
  const c001 = latticeHash(ix, iy, iz + 1);
  const c101 = latticeHash(ix + 1, iy, iz + 1);
  const c011 = latticeHash(ix, iy + 1, iz + 1);
  const c111 = latticeHash(ix + 1, iy + 1, iz + 1);
  const x00 = mix(c000, c100, ux);
  const x10 = mix(c010, c110, ux);
  const x01 = mix(c001, c101, ux);
  const x11 = mix(c011, c111, ux);
  return mix(mix(x00, x10, uy), mix(x01, x11, uy), uz);
}

function fbmSigned(x: number, y: number, z: number): number {
  const n =
    valueNoise3(x, y, z) * 0.5 +
    valueNoise3(x * 2.03 + 17.1, y * 2.03 + 3.7, z * 2.03 + 9.2) * 0.25 +
    valueNoise3(x * 4.11 + 31.4, y * 4.11 + 11.9, z * 4.11 + 5.3) * 0.125;
  return (n / 0.875 - 0.5) * 2;
}

/** Soft, subtle dusty-grey leg freckling matching IMG_3534. */
function ticking(x: number, y: number, z: number, cellSize: number, probability: number, rMin: number, rMax: number): number {
  const qx = x / cellSize;
  const qy = y / cellSize;
  const qz = z / cellSize;
  const cx = Math.floor(qx);
  const cy = Math.floor(qy);
  const cz = Math.floor(qz);
  let best = 0;
  for (let k = -1; k <= 1; k++) {
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const a = cx + i;
        const b = cy + j;
        const c = cz + k;
        if (latticeHash(a, b, c) > probability) continue;
        const px = a + latticeHash(a + 71, b, c);
        const py = b + latticeHash(a, b + 53, c);
        const pz = c + latticeHash(a, b, c + 37);
        const r = mix(rMin, rMax, latticeHash(a + 11, b + 13, c + 17)) / cellSize;
        const d = Math.sqrt((qx - px) ** 2 + (qy - py) ** 2 + (qz - pz) ** 2);
        best = Math.max(best, smoothstep(r, r * 0.4, d));
      }
    }
  }
  return best;
}

function ellipsoidRadius(x: number, y: number, z: number, c: Vec3, r: Vec3): number {
  const dx = (x - c[0]) / r[0];
  const dy = (y - c[1]) / r[1];
  const dz = (z - c[2]) / r[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function gaussian(x: number, y: number, z: number, c: Vec3, sigma: number): number {
  const d2 = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2;
  return Math.exp(-d2 / (2 * sigma * sigma));
}

function srgbToLinear(c: number): number {
  return Math.pow(clamp01(c), 2.2);
}

// ---------------------------------------------------------------------------
// Signed-distance primitives
// ---------------------------------------------------------------------------
function sdSphere(x: number, y: number, z: number, c: Vec3, r: number): number {
  return Math.sqrt((x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2) - r;
}

function sdEllipsoid(x: number, y: number, z: number, c: Vec3, r: Vec3): number {
  const px = x - c[0];
  const py = y - c[1];
  const pz = z - c[2];
  const k0 = Math.sqrt((px / r[0]) ** 2 + (py / r[1]) ** 2 + (pz / r[2]) ** 2);
  const k1 = Math.sqrt((px / (r[0] * r[0])) ** 2 + (py / (r[1] * r[1])) ** 2 + (pz / (r[2] * r[2])) ** 2);
  if (k1 < 1e-9) return -Math.min(r[0], r[1], r[2]);
  return (k0 * (k0 - 1)) / k1;
}

function sdRoundCone(x: number, y: number, z: number, a: Vec3, b: Vec3, r1: number, r2: number): number {
  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const pax = x - a[0];
  const pay = y - a[1];
  const paz = z - a[2];
  const yy = pax * bax + pay * bay + paz * baz;
  const zz = yy - l2;
  const qx = pax * l2 - bax * yy;
  const qy = pay * l2 - bay * yy;
  const qz = paz * l2 - baz * yy;
  const x2 = qx * qx + qy * qy + qz * qz;
  const y2 = yy * yy * l2;
  const z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
}

function sdfGradient(sdf: Sdf, x: number, y: number, z: number, eps: number, out: Vec3): Vec3 {
  const gx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
  const gy = sdf(x, y + eps, z) - sdf(x, y - eps, z);
  const gz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
  const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
  out[0] = gx / len;
  out[1] = gy / len;
  out[2] = gz / len;
  return out;
}

// ---------------------------------------------------------------------------
// Marching cubes polygonizer
// ---------------------------------------------------------------------------
const MC_EDGE_LATTICE: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 0],
  [1, 0, 0, 1],
  [0, 1, 0, 0],
  [0, 0, 0, 1],
  [0, 0, 1, 0],
  [1, 0, 1, 1],
  [0, 1, 1, 0],
  [0, 0, 1, 1],
  [0, 0, 0, 2],
  [1, 0, 0, 2],
  [1, 1, 0, 2],
  [0, 1, 0, 2],
];
const MC_CORNERS: ReadonlyArray<Vec3> = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];

// Narrow-band marching cubes settings (see polygonizeSdfLod)
const MC_TOP_BLOCK = 8;
// Safety factor on the SDF's Lipschitz constant (smooth unions / ellipsoid bounds aren't exact)
const MC_LIPSCHITZ = 1.6;
// Far-block margin in cells: no lattice edge up to this long (the stride-2 LOD) may leave a
// sign-only block across the surface
const MC_EDGE_MARGIN = 2;

function furMeshGeometry(d: FurMeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(d.color, 3));
  geometry.setAttribute('furLength', new THREE.BufferAttribute(d.furLength, 1));
  geometry.setAttribute('furComb', new THREE.BufferAttribute(d.furComb, 3));
  geometry.setAttribute('furGrizzle', new THREE.BufferAttribute(d.furGrizzle, 1));
  geometry.setIndex(new THREE.BufferAttribute(d.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Polygonize an SDF into plain meshes. `strides` selects levels of detail extracted from the same
 * field: 1 = full resolution, 2 = every other lattice node (1/4 of the triangles, used for distant
 * views (skin and shells)). Optional `kRange = [k0, k1]` restricts extraction to a contiguous
 * Z-slab of global lattice planes (inclusive, with `k0` a multiple of every stride).
 */
function polygonizeSdfLod(
  sdf: Sdf,
  min: Vec3,
  max: Vec3,
  cell: number,
  strides: number[],
  kRange?: readonly [number, number]
): PlainMeshData[] {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const fullNz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const kStart = kRange ? kRange[0] : 0;
  const kEnd = kRange ? kRange[1] : fullNz - 1;
  const nz = kEnd - kStart + 1;
  const sliceXY = nx * ny;
  const field = new Float32Array(nx * ny * nz);
  // Hierarchical narrow-band evaluation. Marching cubes only needs exact values on edges that
  // cross the surface; everywhere else the sign alone decides the cube case. A block of nodes
  // whose centre lies far enough from the surface (Lipschitz bound + one cell, so no edge out of
  // the block can cross either) is filled with the centre value; other blocks are subdivided
  // 8 -> 4 -> 2 -> exact. Output is identical to dense sampling with ~4x fewer SDF calls.
  const fillBlock = (i0: number, j0: number, k0: number, size: number): void => {
    const i1 = Math.min(nx, i0 + size);
    const j1 = Math.min(ny, j0 + size);
    const k1 = Math.min(nz, k0 + size);
    if (size > 1) {
      const half = (size - 1) * 0.5;
      const dc = sdf(min[0] + (i0 + half) * cell, min[1] + (j0 + half) * cell, min[2] + (kStart + k0 + half) * cell);
      if (Math.abs(dc) > MC_LIPSCHITZ * cell * (Math.sqrt(3) * half + MC_EDGE_MARGIN)) {
        for (let k = k0; k < k1; k++) {
          for (let j = j0; j < j1; j++) {
            const row = nx * j + sliceXY * k;
            field.fill(dc, i0 + row, i1 + row);
          }
        }
        return;
      }
      if (size > 2) {
        const h = size >> 1;
        for (let dk = 0; dk < size; dk += h) {
          for (let dj = 0; dj < size; dj += h) {
            for (let di = 0; di < size; di += h) {
              if (i0 + di < nx && j0 + dj < ny && k0 + dk < nz) fillBlock(i0 + di, j0 + dj, k0 + dk, h);
            }
          }
        }
        return;
      }
    }
    for (let k = k0; k < k1; k++) {
      const z = min[2] + (kStart + k) * cell;
      for (let j = j0; j < j1; j++) {
        const y = min[1] + j * cell;
        const row = nx * j + sliceXY * k;
        for (let i = i0; i < i1; i++) field[i + row] = sdf(min[0] + i * cell, y, z);
      }
    }
  };
  for (let k = 0; k < nz; k += MC_TOP_BLOCK) {
    for (let j = 0; j < ny; j += MC_TOP_BLOCK) {
      for (let i = 0; i < nx; i += MC_TOP_BLOCK) fillBlock(i, j, k, MC_TOP_BLOCK);
    }
  }

  const extract = (stride: number): PlainMeshData => {
    const c = cell * stride;
    const ckStart = kStart / stride;
    const cnx = Math.floor((nx - 1) / stride) + 1;
    const cny = Math.floor((ny - 1) / stride) + 1;
    const cnz = Math.floor((nz - 1) / stride) + 1;
    const cslice = cnx * cny;
    const fieldAt = (i: number, j: number, k: number): number => field[i * stride + nx * (j * stride) + sliceXY * (k * stride)];
    const edgeVertex = new Int32Array(cnx * cny * cnz * 3).fill(-1);
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    const grad: Vec3 = [0, 0, 0];
    const gradEps = c * 0.35;

    const vertexOnEdge = (i: number, j: number, k: number, axis: number): number => {
      const key = (i + cnx * j + cslice * k) * 3 + axis;
      const existing = edgeVertex[key];
      if (existing >= 0) return existing;
      const va = fieldAt(i, j, k);
      const vb = fieldAt(i + (axis === 0 ? 1 : 0), j + (axis === 1 ? 1 : 0), k + (axis === 2 ? 1 : 0));
      const t = Math.abs(va - vb) < 1e-12 ? 0.5 : va / (va - vb);
      let x = min[0] + i * c;
      let y = min[1] + j * c;
      let z = min[2] + (ckStart + k) * c;
      if (axis === 0) x += t * c;
      else if (axis === 1) y += t * c;
      else z += t * c;
      const d = sdf(x, y, z);
      sdfGradient(sdf, x, y, z, gradEps, grad);
      if (Math.abs(d) < c) {
        x -= d * grad[0];
        y -= d * grad[1];
        z -= d * grad[2];
        sdfGradient(sdf, x, y, z, gradEps, grad);
      }
      const index = positions.length / 3;
      positions.push(x, y, z);
      normals.push(grad[0], grad[1], grad[2]);
      edgeVertex[key] = index;
      return index;
    };

    const cellVerts = new Int32Array(12);
    for (let k = 0; k < cnz - 1; k++) {
      for (let j = 0; j < cny - 1; j++) {
        for (let i = 0; i < cnx - 1; i++) {
          let cubeIndex = 0;
          for (let corner = 0; corner < 8; corner++) {
            const o = MC_CORNERS[corner];
            const v = fieldAt(i + o[0], j + o[1], k + o[2]);
            if (v < 0) cubeIndex |= 1 << corner;
          }
          const bits = edgeTable[cubeIndex];
          if (bits === 0) continue;
          for (let e = 0; e < 12; e++) {
            if (bits & (1 << e)) {
              const l = MC_EDGE_LATTICE[e];
              cellVerts[e] = vertexOnEdge(i + l[0], j + l[1], k + l[2], l[3]);
            }
          }
          const base = cubeIndex << 4;
          for (let t = 0; triTable[base + t] !== -1; t += 3) {
            const a = cellVerts[triTable[base + t]];
            const b = cellVerts[triTable[base + t + 1]];
            const v2 = cellVerts[triTable[base + t + 2]];
            if (a === b || b === v2 || a === v2) continue;
            const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
            const e1x = positions[b * 3] - ax, e1y = positions[b * 3 + 1] - ay, e1z = positions[b * 3 + 2] - az;
            const e2x = positions[v2 * 3] - ax, e2y = positions[v2 * 3 + 1] - ay, e2z = positions[v2 * 3 + 2] - az;
            const cx = e1y * e2z - e1z * e2y;
            const cy = e1z * e2x - e1x * e2z;
            const cz = e1x * e2y - e1y * e2x;
            const sx = normals[a * 3] + normals[b * 3] + normals[v2 * 3];
            const sy = normals[a * 3 + 1] + normals[b * 3 + 1] + normals[v2 * 3 + 1];
            const sz = normals[a * 3 + 2] + normals[b * 3 + 2] + normals[v2 * 3 + 2];
            if (cx * sx + cy * sy + cz * sz >= 0) indices.push(a, b, v2);
            else indices.push(a, v2, b);
          }
        }
      }
    }

    const vertexCount = positions.length / 3;
    return {
      position: new Float32Array(positions),
      normal: new Float32Array(normals),
      // Same index width three.js picks for a plain index array
      index: vertexCount > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
    };
  };
  return strides.map(extract);
}

function polygonizeFurLodData(
  sdf: Sdf,
  min: Vec3,
  max: Vec3,
  cell: number,
  bake: FurBake,
  strides: number[],
  kRange?: readonly [number, number]
): FurMeshData[] {
  const sample: FurSample = { r: 1, g: 1, b: 1, length: 0, combX: 0, combY: -1, combZ: 0, grizzle: 0 };
  return polygonizeSdfLod(sdf, min, max, cell, strides, kRange).map((mesh) => {
    const { position, normal, index } = mesh;
    const vertexCount = position.length / 3;
    const colors = new Float32Array(vertexCount * 3);
    const furLength = new Float32Array(vertexCount);
    const furComb = new Float32Array(vertexCount * 3);
    const furGrizzle = new Float32Array(vertexCount);
    for (let v = 0; v < vertexCount; v++) {
      const x = position[v * 3], y = position[v * 3 + 1], z = position[v * 3 + 2];
      const nxv = normal[v * 3], nyv = normal[v * 3 + 1], nzv = normal[v * 3 + 2];
      bake(x, y, z, nxv, nyv, nzv, sample);
      colors[v * 3] = srgbToLinear(sample.r);
      colors[v * 3 + 1] = srgbToLinear(sample.g);
      colors[v * 3 + 2] = srgbToLinear(sample.b);
      furLength[v] = sample.length;
      const dn = sample.combX * nxv + sample.combY * nyv + sample.combZ * nzv;
      furComb[v * 3] = sample.combX - dn * nxv;
      furComb[v * 3 + 1] = sample.combY - dn * nyv;
      furComb[v * 3 + 2] = sample.combZ - dn * nzv;
      furGrizzle[v] = sample.grizzle;
    }
    return { position, normal, color: colors, furLength, furComb, furGrizzle, index };
  });
}

function polygonizePlain(sdf: Sdf, min: Vec3, max: Vec3, cell: number): THREE.BufferGeometry {
  const d = polygonizeSdfLod(sdf, min, max, cell, [1])[0];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3));
  geometry.setIndex(new THREE.BufferAttribute(d.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------------------
// GPU linear-blend skinning injected into the standard / depth shaders. The rig's meshes are
// plain Meshes (not THREE.SkinnedMesh) carrying their own skinIndex/skinWeight attributes and a
// shared bone-matrix uniform array, so fur shells can keep sampling their strands in the
// unskinned rest pose (vFurRest = position) while everything else follows the bones.
// ---------------------------------------------------------------------------
interface SkinBinding {
  uniform: { value: THREE.Matrix4[] };
  count: number;
  key: string;
}

function skinParsGlsl(count: number): string {
  return /* glsl */ `
uniform mat4 uBoneMatrices[${count}];
attribute vec4 skinIndex;
attribute vec4 skinWeight;
mat4 tjSkinMatrix() {
  return skinWeight.x * uBoneMatrices[int(skinIndex.x)] + skinWeight.y * uBoneMatrices[int(skinIndex.y)] +
    skinWeight.z * uBoneMatrices[int(skinIndex.z)] + skinWeight.w * uBoneMatrices[int(skinIndex.w)];
}`;
}

type ShaderLike = { uniforms: Record<string, unknown>; vertexShader: string };

function injectSkinning(shader: ShaderLike, skin: SkinBinding, opts: { position: boolean; normal: boolean }): void {
  shader.uniforms.uBoneMatrices = skin.uniform;
  let vs = shader.vertexShader
    .replace('#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${skinParsGlsl(skin.count)}`)
    .replace('#include <skinbase_vertex>', '#include <skinbase_vertex>\nmat4 tjSkin = tjSkinMatrix();');
  if (opts.normal) vs = vs.replace('#include <skinnormal_vertex>', '#include <skinnormal_vertex>\nobjectNormal = normalize(mat3(tjSkin) * objectNormal);');
  if (opts.position) vs = vs.replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed = (tjSkin * vec4(transformed, 1.0)).xyz;');
  shader.vertexShader = vs;
}

/** Shadow-map material that deforms exactly like the skinned mesh it shadows. */
function createSkinnedDepthMaterial(skin: SkinBinding): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (shader) => injectSkinning(shader, skin, { position: true, normal: false });
  m.customProgramCacheKey = () => `tj-dog-depth-${skin.key}`;
  return m;
}

/**
 * GTAO normal/depth pre-pass material that deforms like the skinned mesh. The pre-pass draws the
 * scene with one override material, which can't skin; quality.ts swaps this in for meshes that
 * carry it as `userData.aoMaterial` (allowOverride = false keeps it under the override).
 */
function createSkinnedNormalMaterial(skin: SkinBinding): THREE.MeshNormalMaterial {
  const m = new THREE.MeshNormalMaterial();
  m.blending = THREE.NoBlending;
  m.allowOverride = false;
  m.onBeforeCompile = (shader) => injectSkinning(shader, skin, { position: true, normal: true });
  m.customProgramCacheKey = () => `tj-dog-ao-normal-${skin.key}`;
  return m;
}

type WeightFn = (x: number, y: number, z: number) => { indices: [number, number, number, number]; weights: [number, number, number, number] };

/** Bake 4-bone skin weights onto a geometry, evaluated per vertex. */
function attachSkinAttributes(geometry: THREE.BufferGeometry, weightFn: WeightFn): void {
  const pos = geometry.getAttribute('position');
  const idx = new Float32Array(pos.count * 4);
  const wts = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const r = weightFn(pos.getX(i), pos.getY(i), pos.getZ(i));
    for (let k = 0; k < 4; k++) {
      idx[i * 4 + k] = r.indices[k];
      wts[i * 4 + k] = r.weights[k];
    }
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(wts, 4));
}

/** CPU linear-blend skinning matrix: the weighted sum of up to 4 bone matrices, written to `out`. */
function blendBoneMatrices(mats: readonly THREE.Matrix4[], w: { indices: readonly number[]; weights: readonly number[] }, out: THREE.Matrix4): THREE.Matrix4 {
  const e = out.elements;
  e.fill(0);
  for (let k = 0; k < 4; k++) {
    const wk = w.weights[k];
    if (wk <= 0) continue;
    const b = mats[w.indices[k]].elements;
    for (let i = 0; i < 16; i++) e[i] += b[i] * wk;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shared coat shading and shell undercoat
// ---------------------------------------------------------------------------
const FUR_COMMON_GLSL = /* glsl */ `
varying vec3 vFurRest;
varying float vFurH;
varying float vFurLength;
varying float vFurGrizzle;
varying vec3 vFurViewDir;
varying vec3 vFurWorldNorm;
`;

/**
 * Strand colour (LINEAR) for the shells and guard hairs, from the bake colour `base`, the strand's lock
 * (`lockRnd`) and own (`furRnd`) randoms, its height along the strand `furT` and the shell height
 * `furH`. Grizzle comes in whole locks, not single strands: in dark fur each lock is black to
 * charcoal, and a grizzle-weighted share of locks fades to warm taupe / soft silver toward the
 * tips; in white fur the same locks get a faint grey ticking. Needs FUR_COMMON_GLSL.
 */
const FUR_STRAND_COLOR_GLSL = /* glsl */ `
vec3 tjFurStrandColor(vec3 base, vec3 lockRnd, vec3 furRnd, float furT, float furH) {
  float furLum = dot(base, vec3(0.2126, 0.7152, 0.0722));
  float isDark = 1.0 - smoothstep(0.03, 0.16, furLum);
  float isLight = smoothstep(0.25, 0.6, furLum);
  float furG = clamp(vFurGrizzle, 0.0, 1.0);
  float grizzleLock = smoothstep(1.0 - furG * 1.25, 1.3 - furG * 1.25, lockRnd.z);
  float tipT = smoothstep(0.3, 1.0, furT);
  float strandJit = 0.45 + 0.55 * furRnd.y;
  vec3 lockDark = mix(base, vec3(0.014, 0.0135, 0.013), lockRnd.x * 0.5);
  vec3 grizzleCol = mix(vec3(0.075, 0.062, 0.05), vec3(0.19, 0.18, 0.168), lockRnd.y);
  vec3 darkCol = mix(lockDark, grizzleCol, grizzleLock * tipT * strandJit * 0.55);
  vec3 lightCol = base * mix(1.0, 0.68, grizzleLock * tipT * 0.55);
  vec3 c = mix(base, darkCol, isDark);
  c = mix(c, lightCol, isLight);
  // Gentle per-lock tone and root-to-tip shading (lighter at the roots of white fur, so the gaps
  // between strands don't read as dark specks)
  c *= mix(0.9, 1.06, mix(lockRnd.y, furRnd.z, 0.3));
  c *= mix(mix(0.72, 0.86, isLight), 1.02, smoothstep(0.0, 0.8, furH));
  // Soft backlit rim on the outer tips
  float rim = pow(1.0 - clamp(abs(dot(normalize(vFurWorldNorm), normalize(vFurViewDir))), 0.0, 1.0), 2.5);
  c += mix(vec3(0.008, 0.0075, 0.007), vec3(0.03, 0.028, 0.025), 1.0 - isDark) * rim * furT;
  return c;
}
`;

/**
 * Kajiya-Kay strand highlight for hair (shells and cards), added to every direct light after the
 * standard physical BRDF, so it is shadowed and masked exactly like the rest of the lighting.
 * `vHairTanView` is the view-space strand direction; `tjFurSheen` is set per fragment in
 * color_fragment (0 = none).
 */
const FUR_SHEEN_GLSL = /* glsl */ `
float tjFurSheen = 0.0;
vec3 tjFurTint = vec3(1.0);
void RE_Direct_Fur( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  // Light scattered by neighbouring hairs wraps into the shadow side of the white beard
  // and chest. Keep it proportional to the incident light, including shadowing and weather.
  float nl = dot(geometryNormal, directLight.direction);
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * (0.029 * (1.0 - abs(nl)));
  if ( tjFurSheen <= 0.0 || dot( directLight.color, vec3( 1.0 ) ) < 1e-4 ) return;
  // One lobe, shifted slightly toward the root, white at its peak and tinted by the hair around it
  float th = dot( normalize( vHairTanView ) - geometryNormal * 0.1, normalize( directLight.direction + geometryViewDir ) );
  float sk = pow( max( 0.0, 1.0 - th * th ), 24.0 );
  float wrapNL = clamp( dot( geometryNormal, directLight.direction ) * 0.6 + 0.4, 0.0, 1.0 );
  reflectedLight.directSpecular += directLight.color * ( wrapNL * tjFurSheen * sk ) * mix( tjFurTint, vec3( 1.0 ), sk );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Fur
`;

/**
 * The skin under the fur shells. `mouthShut` (head only, 1 = jaw closed) darkens the mouth
 * interior, which the head bake flags with a negative fur length.
 */
function createFurSkinMaterial(skin?: SkinBinding, mouthShut?: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    if (skin) injectSkinning(shader, skin, { position: true, normal: true });
    if (mouthShut) shader.uniforms.uMouthShut = mouthShut;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float furLength;\nvarying float vFurLength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvFurLength = furLength;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFurLength;${mouthShut ? '\nuniform float uMouthShut;' : ''}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= mix(1.0, 0.74, smoothstep(0.002, 0.01, vFurLength));${
          mouthShut ? '\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.0025, 0.002, 0.002), clamp(-vFurLength, 0.0, 1.0) * uMouthShut);' : ''
        }`
      );
  };
  material.defines = { ...material.defines, ...snowCoatDefines('0.0', skin) };
  material.customProgramCacheKey = () => `tj-dog-fur-skin-v5-${skin?.key ?? 'rigid'}${mouthShut ? '-mouth' : ''}`;
  return material;
}

/**
 * Shared fur look settings: live uniforms, so the lab (`doglab.html`) and `__tj.furTuning` can
 * A/B them without rebuilding the shaders.
 */
export const FUR_TUNING = {
  /** 0..1: thin the outer shells where the coat is seen edge-on. */
  grazeFade: { value: 1 },
  /** Shell strand lattice (cells per metre, rest frame); finer strands read as silkier hair. */
  density: { value: 1000 },
  /** Shell strand radius at the root / tip (lattice cells). */
  rootR: { value: 0.65 },
  tipR: { value: 0.1 },
  /** Extra strand width (px) so thin strands don't break up into dots. */
  widen: { value: 0.3 },
  /** Maximum half-width (m) of the individual guard hairs. */
  guardWidth: { value: 0.00018 },
  /**
   * Steepness of the strand edges' coverage ramp around 0.5 (1 = the full soft ~1 px ramp).
   * Every fur layer with the same partial alpha gets the same MSAA sample mask, so partial
   * coverage never adds up across the 28 shells: a soft ramp leaves the whole coat see-through
   * (a screen-door veil over whatever is behind it). A steep ramp keeps the strands solid and
   * leaves partial coverage only on a thin antialiasing band at their edges.
   */
  edgeSharpness: { value: 3 },
};

/** Shared fragment code: a strand's soft coverage (0..1) to the alpha-to-coverage alpha. */
const FUR_COVERAGE_GLSL = /* glsl */ `
uniform float uFurEdgeSharpness;
float tjFurCoverageAlpha(float cov) {
  float a = clamp((cov - 0.5) * uFurEdgeSharpness + 0.5, 0.0, 1.0);
  if (a < 0.02) discard;
  return a;
}
`;

// Cards and ribbons use the outward skin normal on BOTH faces, not the winding of the strip.
// Flipping it on back faces painted black slashes across white cheeks and paws.
const FUR_NORMAL_GLSL = THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '');

/**
 * Fur shell vertex placement: the root follows the skin, the strand rises
 * along the normal and bends along the comb (plus gravity and a slow sway) toward the tip.
 */
function furVertexGlsl(skin: SkinBinding | undefined): string {
  return `float furH = (float(gl_InstanceID) + 1.0) / uFurShellCount;
vec3 furGravity = transpose(mat3(modelMatrix)) * vec3(0.0, -1.0, 0.0);
vec3 furSway = vec3(
  sin(uFurTime * 1.8 + position.y * 42.0 + position.x * 28.0),
  0.0,
  cos(uFurTime * 1.3 + position.z * 38.0 + position.y * 20.0)) * 0.045;
float drape = furH * furH;
${skin ? `vec3 furPos = (tjSkin * vec4(position, 1.0)).xyz;
vec3 furNrm = normalize(mat3(tjSkin) * normal);
vec3 furCmb = mat3(tjSkin) * furComb;` : `vec3 furPos = position;
vec3 furNrm = normal;
vec3 furCmb = furComb;`}
vec3 furBend = furCmb * 0.95 + furGravity * 0.32 + furSway;
vec3 transformed = furPos + furLength * (furNrm * furH + furBend * drape) * 0.74;
// Strand direction at this height (d transformed / d furH): out of the skin at the root, along the comb at the tip
vHairTanView = normalize(mat3(modelViewMatrix) * (furNrm + furBend * (2.0 * furH)));
// Strands are anchored to the UNSKINNED rest pose so they never swim over the moving skin
vFurRest = position;
vFurH = furH;
vFurLength = furLength;
vFurGrizzle = furGrizzle;
vec4 furWp = modelMatrix * vec4(transformed, 1.0);
vFurViewDir = normalize(cameraPosition - furWp.xyz);
vFurWorldNorm = normalize(mat3(modelMatrix) * furNrm);`;
}

/**
 * Where the snow settles on a coat material (see TJ_SNOW_COAT in snowShader.ts): `tip` is the GLSL for how
 * far out along the hair a fragment is (0..1). The head and the ears hold about half as much as the back.
 */
function snowCoatDefines(tip: string, skin: SkinBinding | undefined): Record<string, string> {
  return { TJ_COAT_TIP: tip, TJ_COAT_AMOUNT: skin?.key.startsWith('body') ? '1.0' : '0.5' };
}

const FUR_HASH_GLSL = /* glsl */ `
vec3 furHash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
`;

/**
 * Fur shells. `flow` is the part's dominant comb direction (rest frame): lock cells are stretched
 * along it so neighbouring strands share a colour and read as combed locks, not isolated dots.
 */
function createFurShellMaterial(timeUniform: { value: number }, shellCountUniform: { value: number }, skin: SkinBinding | undefined, flow: Vec3, lockScale: number): THREE.MeshStandardMaterial {
  // Alpha-to-coverage: a thin band at the strands' edges becomes partial MSAA coverage (no
  // sorting, depth still written; see FUR_TUNING.edgeSharpness); without MSAA it acts as a plain
  // cut at half coverage
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, alphaToCoverage: true });
  const flowDir = new THREE.Vector3(...flow).normalize();
  material.onBeforeCompile = (shader) => {
    // Normals (lighting) are skinned here; positions/combs are skinned inside begin_vertex below
    if (skin) injectSkinning(shader, skin, { position: false, normal: true });
    shader.uniforms.uFurTime = timeUniform;
    shader.uniforms.uFurShellCount = shellCountUniform;
    shader.uniforms.uFurFlow = { value: flowDir };
    shader.uniforms.uFurLockScale = { value: lockScale };
    shader.uniforms.uFurGrazeFade = FUR_TUNING.grazeFade;
    shader.uniforms.uFurDensity = FUR_TUNING.density;
    shader.uniforms.uFurRootR = FUR_TUNING.rootR;
    shader.uniforms.uFurTipR = FUR_TUNING.tipR;
    shader.uniforms.uFurWiden = FUR_TUNING.widen;
    shader.uniforms.uFurEdgeSharpness = FUR_TUNING.edgeSharpness;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uFurTime;
uniform float uFurShellCount;
attribute float furLength;
attribute vec3 furComb;
attribute float furGrizzle;
varying vec3 vHairTanView;
${FUR_COMMON_GLSL}`
      )
      .replace('#include <begin_vertex>', furVertexGlsl(skin));
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uFurFlow;
uniform float uFurLockScale;
uniform float uFurGrazeFade;
uniform float uFurDensity;
uniform float uFurRootR;
uniform float uFurTipR;
uniform float uFurWiden;
varying vec3 vHairTanView;
${FUR_COMMON_GLSL}
${FUR_STRAND_COLOR_GLSL}
${FUR_HASH_GLSL}
${FUR_COVERAGE_GLSL}`
      )
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FUR_SHEEN_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (vFurLength * vFurH < 0.0003) discard;

// Locks: coarse cells, stretched ~3x along the part's comb flow (a constant linear map, so no
// distortion), pull their strands together toward the tips and share one colour.
vec3 flowRest = vFurRest - uFurFlow * (dot(vFurRest, uFurFlow) * 0.7);
vec3 lockQ = flowRest * uFurLockScale;
vec3 lockCell = floor(lockQ);
vec3 lockCenter = lockCell + 0.5 + (furHash3(lockCell) - 0.5) * 0.65;
vec3 lockPull = (lockCenter - lockQ) * (0.24 * vFurH);

// Strands: a jittered fibre lattice inside the locks
vec3 furQ = vFurRest * uFurDensity + lockPull * 2.0;
vec3 furCell = floor(furQ);
vec3 furDir = sign(furQ - furCell - 0.5);
float furBest = 1e9;
vec3 furBestCell = furCell;
for (int i = 0; i < 8; i++) {
  vec3 c = furCell + vec3(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1)) * furDir;
  vec3 dv = furQ - (c + 0.18 + 0.64 * furHash3(c));
  float d = dot(dv, dv);
  if (d < furBest) { furBest = d; furBestCell = c; }
}
furBest = sqrt(furBest);
vec3 furRnd = furHash3(furBestCell + 19.19);
// Each strand takes its colour from the lock its root falls in, jittered by up to half a lock, so
// lock edges are ragged at strand scale instead of straight grid lines
vec3 strandRest = (furBestCell + 0.5 - lockPull * 2.0) / uFurDensity;
vec3 strandLockQ = (strandRest - uFurFlow * (dot(strandRest, uFurFlow) * 0.7)) * uFurLockScale + (furRnd - 0.5) * 1.1;
vec3 lockRnd = furHash3(floor(strandLockQ) + 7.31);

float furStrandLen = mix(0.38, 1.0, mix(sqrt(furRnd.x), lockRnd.x, 0.35));
float furT = vFurH / furStrandLen;
if (furT > 1.0) discard;
float furPx = length(fwidth(furQ));
float furRadius = mix(uFurRootR, uFurTipR, pow(furT, 0.9));
// Soft strand edges (~1 px), sharpened into a thin partial-coverage band by tjFurCoverageAlpha
// (alpha-to-coverage) instead of a hard on / off cut. Strands are widened by ~half a pixel so
// thin ones don't break up: the coat stays as dense as it reads (half coverage sits where the
// hard cut used to be).
float furREff = furRadius + furPx * uFurWiden;
float furAA = max(furPx * 0.5, 0.02);
float furCov = 1.0 - smoothstep(furREff - furAA, furREff + furAA, furBest);
// Seen edge-on (silhouettes, grazing views) each shell's strand discs smear into flat slices;
// thin the outer shells there so the stack doesn't read as layered sheets
float furNdV = abs(dot(normalize(vFurWorldNorm), normalize(vFurViewDir)));
furCov *= mix(1.0, smoothstep(0.04, 0.4, furNdV), smoothstep(0.3, 1.0, furT) * uFurGrazeFade);
if (furCov < 0.02) discard;
diffuseColor.a = tjFurCoverageAlpha(furCov);

float furLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
diffuseColor.rgb = tjFurStrandColor(diffuseColor.rgb, lockRnd, furRnd, furT, vFurH);

// Silky strand highlight on the dark coat's outer strands (on white fur it barely shows, so it is
// skipped there: most of the pup is white and the highlight costs a little per light)
tjFurSheen = 0.06 * (1.0 - smoothstep(0.08, 0.25, furLum)) * smoothstep(0.15, 0.85, furT);
tjFurTint = min(diffuseColor.rgb * 4.0 + 0.04, vec3(1.0));`
      );
  };
  material.defines = { ...material.defines, ...snowCoatDefines('furT', skin) };
  material.customProgramCacheKey = () => `tj-dog-fur-shell-v7-${skin?.key ?? 'rigid'}`;
  return material;
}

// ---------------------------------------------------------------------------
// Grow continuous, tapered guard hairs over the dense undercoat. At portrait distance the
// shells alone break into dotted rows, especially on the cheeks and long ear curtains.
// ---------------------------------------------------------------------------
function createGuardHairMaterial(time: { value: number }, skin: SkinBinding | undefined, flow: Vec3, lockScale: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const ear = !skin;
  material.onBeforeCompile = (shader) => {
    if (skin) injectSkinning(shader, skin, { position: false, normal: true });
    shader.uniforms.uFurTime = time;
    shader.uniforms.uFurFlow = { value: new THREE.Vector3(...flow).normalize() };
    shader.uniforms.uFurLockScale = { value: lockScale };
    shader.uniforms.uGuardWidth = FUR_TUNING.guardWidth;
    const varyings = FUR_COMMON_GLSL + `
varying vec3 vHairTanView;
varying vec3 vLockRnd;
varying vec3 vHairRnd;`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uFurTime;
uniform vec3 uFurFlow;
uniform float uFurLockScale;
uniform float uGuardWidth;
attribute vec3 hairRoot;
attribute float furLength;
attribute vec3 furComb;
attribute float furGrizzle;
${varyings}
${FUR_HASH_GLSL}`)
      .replace('#include <begin_vertex>', `
vec3 root = ${skin ? '(tjSkin * vec4(hairRoot, 1.0)).xyz' : 'hairRoot'};
vec3 comb = ${skin ? 'mat3(tjSkin) * furComb' : 'furComb'};
vec3 n = normalize(objectNormal);
vec3 down = transpose(mat3(modelMatrix)) * vec3(0.0, -1.0, 0.0);
vec3 flow = hairRoot - uFurFlow * (dot(hairRoot, uFurFlow) * 0.7);
vec3 rnd = furHash3(hairRoot * 734.1);
vec3 lockRnd = furHash3(floor(flow * uFurLockScale + (rnd - 0.5) * 0.65) + 7.31);
// The hairs in a lock share a slight wave but part at the ends. The ears have long curtains,
// not the same short radial tufts as the legs. Width is in metres, tapered to a fine tip.
float h = position.x;
float len = furLength * (0.65 + 0.34 * rnd.x + 0.23 * lockRnd.x);
vec3 lift = n * ${ear ? '0.66' : '0.78'} + comb * ${ear ? '0.92' : '0.44'};
vec3 bend = comb * ${ear ? '0.68' : '0.58'} + down * 0.29 + (rnd - 0.5) * 0.35;
vec3 wave = (lockRnd - 0.5) * 0.35;
float phase = 4.5 * h + lockRnd.z * 6.28 + 0.3 * sin(uFurTime * 1.8 + hairRoot.y * 42.0);
vec3 center = root + len * h * (lift + h * bend + wave * sin(phase));
vec3 tangent = lift + 2.0 * h * bend + wave * (sin(phase) + h * 4.5 * cos(phase));
vec3 eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix) - center;
vec3 across = cross(tangent, eye);
float radius = uGuardWidth * (0.7 + 0.6 * rnd.y) * (1.0 - 0.93 * h * h);
vec3 transformed = center + position.y * radius * across * inversesqrt(max(dot(across, across), 1e-10));
vHairTanView = normalize(mat3(modelViewMatrix) * tangent);
vFurViewDir = mat3(modelMatrix) * eye;
vFurWorldNorm = mat3(modelMatrix) * n;
vFurH = h;
vFurGrizzle = furGrizzle;
vHairRnd = rnd;
vLockRnd = lockRnd;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${varyings}\n${FUR_STRAND_COLOR_GLSL}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FUR_SHEEN_GLSL}`)
      .replace('#include <normal_fragment_begin>', FUR_NORMAL_GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb = tjFurStrandColor(diffuseColor.rgb, vLockRnd, vHairRnd, vFurH, vFurH);
tjFurSheen = 0.045 * (1.0 - smoothstep(0.08, 0.25, diffuseColor.g)) * vFurH;
tjFurTint = min(diffuseColor.rgb * 4.0 + 0.04, vec3(1.0));`);
  };
  material.defines = { ...material.defines, ...snowCoatDefines('vFurH', skin), TJ_COAT_REST: 'hairRoot' };
  material.customProgramCacheKey = () => `tj-dog-guard-hair-${skin?.key ?? 'rigid'}`;
  return material;
}

/**
 * The fragment alpha selects MSAA samples, but each covered sample is opaque. Replace its
 * colour and write zero in the HDR alpha channel to exclude that sample from GTAO (quality.ts).
 * For direct-to-canvas previews there's no AO or output pass: preserve opaque canvas alpha.
 */
function markFurCoverage(mesh: THREE.Mesh): void {
  const material = mesh.material as THREE.Material;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.ZeroFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.ZeroFactor;
  mesh.onBeforeRender = (renderer) => {
    if (renderer.getRenderTarget()) return;
    renderer.state.buffers.color.setMask(true);
    renderer.getContext().colorMask(true, true, true, false);
  };
  mesh.onAfterRender = (renderer) => {
    if (renderer.getRenderTarget()) return;
    renderer.getContext().colorMask(true, true, true, true);
  };
}

/** A furred part with a full-resolution and a coarse (stride-2) mesh for distant views. */
interface FurredPart {
  skin: THREE.Mesh;
  shells: THREE.InstancedMesh;
  guards: THREE.Mesh<THREE.InstancedBufferGeometry>;
  guardCount: number;
  fine: THREE.BufferGeometry;
  coarse: THREE.BufferGeometry;
  /** Lattice spacing of the coarse mesh (m). */
  coarseCell: number;
  usingCoarse: boolean;
}

function createFurredPart(
  name: string,
  [geometry, coarse]: THREE.BufferGeometry[],
  cell: number,
  skinMaterial: THREE.Material,
  shellMaterial: THREE.Material,
  guardMaterial: THREE.Material,
  parent: THREE.Object3D,
  rig?: { weightFn: WeightFn; depth: THREE.Material; ao: THREE.Material }
): FurredPart {
  if (rig) {
    attachSkinAttributes(geometry, rig.weightFn);
    attachSkinAttributes(coarse, rig.weightFn);
  }
  const skin = new THREE.Mesh(geometry, skinMaterial);
  skin.name = `${name}Skin`;
  if (rig) {
    skin.customDepthMaterial = rig.depth;
    // Skinned bounds change every frame; the dog is a handful of draws, so skip culling
    skin.frustumCulled = false;
    // GTAO's normal pre-pass draws everything with one unskinned override material, which would
    // see the unposed rest mesh (a ghost); it draws this skinned copy instead (excluding it would
    // let the AO behind the dog show through).
    skin.userData.aoMaterial = rig.ao;
  }
  parent.add(skin);

  const shells = new THREE.InstancedMesh(geometry, shellMaterial, FUR_SHELL_COUNT);
  shells.name = `${name}FurShells`;
  shells.computeBoundingSphere();
  if (shells.boundingSphere) shells.boundingSphere.radius += 0.03;
  shells.castShadow = false;
  shells.receiveShadow = true;
  shells.userData.noAO = true;
  shells.raycast = () => {};
  if (rig) shells.frustumCulled = false;
  markFurCoverage(shells);
  parent.add(shells);

  const budget = name === 'DogBody' ? 26000 : name === 'DogHead' ? 22000 : 9000;
  const guards = new THREE.Mesh(buildGuardHairs(geometry, budget, name === 'DogEarLeft' ? 784 : 783), guardMaterial);
  guards.name = `${name}GuardHairs`;
  guards.frustumCulled = false; // position holds the ribbon template, not the root
  guards.receiveShadow = true;
  guards.userData.noAO = true;
  guards.raycast = () => {};
  markFurCoverage(guards);
  parent.add(guards);
  return { skin, shells, guards, guardCount: guards.geometry.instanceCount, fine: geometry, coarse, coarseCell: cell * 2, usingCoarse: false };
}

// ---------------------------------------------------------------------------
// Crisp silky hair-lock cards for long flowing fringes (zero translucent fog!)
// ---------------------------------------------------------------------------
function createFurTuftTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    const rng = mulberry32(42109);
    ctx.lineCap = 'round';
    // A feathery bundle of fine opaque strands (alphaTest keeps them crisp): a few sub-locks, each
    // with its own wave and length, so the card reads as soft wisps with ragged, uneven ends
    // rather than one solid tapering wedge. Roots along the bottom edge (v = 0).
    const clumps = 6;
    for (let c = 0; c < clumps; c++) {
      const cx = 0.5 + (c / (clumps - 1) - 0.5) * 0.56 + (rng() - 0.5) * 0.06;
      const clumpLen = 0.5 + rng() * 0.45;
      const drift = (rng() - 0.5) * 0.18 + (cx - 0.5) * 0.35;
      const wave = (rng() - 0.5) * 0.12;
      const strands = 14 + Math.floor(rng() * 8);
      for (let i = 0; i < strands; i++) {
        const rootX = w * (cx + (rng() - 0.5) * 0.15);
        const rootY = h * (1.0 + rng() * 0.02);
        // Varied lengths: most strands stop short of the lock's end, a few wisps run past it
        let len = clumpLen * (0.45 + 0.55 * Math.sqrt(rng()));
        if (rng() < 0.12) len = Math.min(0.97, len * 1.25);
        const tipY = rootY - len * h;
        const tipX = mix(rootX, w * (cx + drift), 0.55) + (rng() - 0.5) * 14;
        const sway = wave * w + (rng() - 0.5) * 8;
        const cp1X = mix(rootX, tipX, 0.33) + sway;
        const cp1Y = mix(rootY, tipY, 0.33);
        const cp2X = mix(rootX, tipX, 0.7) - sway * 0.6;
        const cp2Y = mix(rootY, tipY, 0.7);
        const at = (u: number): [number, number] => {
          const om = 1 - u;
          return [
            om * om * om * rootX + 3 * om * om * u * cp1X + 3 * om * u * u * cp2X + u * u * u * tipX,
            om * om * om * rootY + 3 * om * om * u * cp1Y + 3 * om * u * u * cp2Y + u * u * u * tipY,
          ];
        };
        const lum = 175 + rng() * 80;
        const rootW = 1.5 + rng() * 1.1;
        // Taper in 6 steps from a fine root to a hair-thin tip
        const steps = 6;
        for (let k = 0; k < steps; k++) {
          const u0 = k / steps;
          const u1 = (k + 1) / steps;
          const [x0, y0] = at(u0);
          const [xm, ym] = at((u0 + u1) * 0.5);
          const [x1, y1] = at(u1);
          const b = Math.min(255, Math.round(lum * mix(0.88, 1.06, u1)));
          ctx.strokeStyle = `rgb(${b},${b},${b})`;
          ctx.lineWidth = Math.max(0.8, rootW * (1 - 0.72 * u1));
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(xm, ym, x1, y1);
          ctx.stroke();
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

interface TuftCardSpec {
  root: Vec3;
  dir: Vec3;
  outNormal: Vec3;
  length: number;
  width: number;
  bend: number;
  droop: number;
  cup: number;
  twist?: number;
  rootColor: Vec3; // sRGB
  tipColor: Vec3; // sRGB
}

function buildTuftCardsGeometry(cards: TuftCardSpec[], weightFn?: WeightFn): THREE.BufferGeometry {
  const segU = 2;
  const segV = 4;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const vDir = new THREE.Vector3();
  const vNorm = new THREE.Vector3();
  const vSide = new THREE.Vector3();
  const vOrthoNorm = new THREE.Vector3();
  const vPos = new THREE.Vector3();
  const vN = new THREE.Vector3();
  const skinIdx: number[] = [];
  const skinWts: number[] = [];
  const tans: number[] = [];

  for (const card of cards) {
    // Every vertex of a card shares the weights at its root: cards move rigidly, never shear
    const sw = weightFn ? weightFn(card.root[0], card.root[1], card.root[2]) : null;
    vDir.set(card.dir[0], card.dir[1], card.dir[2]).normalize();
    vNorm.set(card.outNormal[0], card.outNormal[1], card.outNormal[2]).normalize();
    vSide.crossVectors(vNorm, vDir);
    if (vSide.lengthSq() < 1e-6) {
      vSide.set(1, 0, 0).cross(vDir);
      if (vSide.lengthSq() < 1e-6) vSide.set(0, 0, 1).cross(vDir);
    }
    vSide.normalize();
    vOrthoNorm.crossVectors(vDir, vSide).normalize();

    if (card.twist) {
      const c = Math.cos(card.twist);
      const s = Math.sin(card.twist);
      const sx = vSide.x, sy = vSide.y, sz = vSide.z;
      const nx = vOrthoNorm.x, ny = vOrthoNorm.y, nz = vOrthoNorm.z;
      vSide.set(sx * c + nx * s, sy * c + ny * s, sz * c + nz * s);
      vOrthoNorm.set(nx * c - sx * s, ny * c - sy * s, nz * c - sz * s);
    }

    const baseVert = positions.length / 3;
    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      const widthScale = 0.74 + Math.sin(v * Math.PI * 0.78) * 0.36;
      const bendOffset = card.bend * v * v;
      const droopOffset = -card.droop * v * v;

      const rCol = mix(card.rootColor[0], card.tipColor[0], smoothstep(0.15, 0.92, v));
      const gCol = mix(card.rootColor[1], card.tipColor[1], smoothstep(0.15, 0.92, v));
      const bCol = mix(card.rootColor[2], card.tipColor[2], smoothstep(0.15, 0.92, v));
      const rootAO = mix(0.86, 1.03, smoothstep(0.0, 0.55, v));

      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const su = (u - 0.5) * card.width * widthScale;
        const cupOffset = -Math.abs(u - 0.5) * 2 * card.cup * (0.4 + 0.6 * v);

        vPos.set(card.root[0], card.root[1], card.root[2]);
        vPos.addScaledVector(vDir, v * card.length);
        vPos.addScaledVector(vSide, su);
        vPos.addScaledVector(vOrthoNorm, bendOffset + cupOffset);
        vPos.y += droopOffset;

        // Shade cards with (mostly) the skin normal so they blend into the shell coat instead
        // of catching light as flat chips.
        vN.copy(vNorm)
          .multiplyScalar(0.75)
          .addScaledVector(vOrthoNorm, 0.25)
          .addScaledVector(vSide, (u - 0.5) * 0.25)
          .normalize();

        positions.push(vPos.x, vPos.y, vPos.z);
        if (sw) {
          skinIdx.push(...sw.indices);
          skinWts.push(...sw.weights);
        }
        normals.push(vN.x, vN.y, vN.z);
        // Strand direction along the card (with its bend), for the hair highlight
        tans.push(vDir.x + vOrthoNorm.x * card.bend * 2 * v / card.length, vDir.y + vOrthoNorm.y * card.bend * 2 * v / card.length - card.droop * 2 * v / card.length, vDir.z + vOrthoNorm.z * card.bend * 2 * v / card.length);
        uvs.push(u, v);
        colors.push(srgbToLinear(rCol * rootAO), srgbToLinear(gCol * rootAO), srgbToLinear(bCol * rootAO));
      }
    }

    const row = segU + 1;
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = baseVert + iv * row + iu;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('hairTan', new THREE.Float32BufferAttribute(tans, 3));
  if (weightFn) {
    geo.setAttribute('skinIndex', new THREE.Float32BufferAttribute(skinIdx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWts, 4));
  }
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function createTuftCardMaterial(tuftTex: THREE.Texture, timeUniform: { value: number }, skin?: SkinBinding): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: tuftTex,
    vertexColors: true,
    alphaTest: 0.45,
    // Soft, antialiased card edges with MSAA (three.js sharpens the alpha test into coverage)
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    if (skin) injectSkinning(shader, skin, { position: true, normal: true });
    shader.uniforms.uFurTime = timeUniform;
    shader.uniforms.uFurEdgeSharpness = FUR_TUNING.edgeSharpness;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uFurTime;\nattribute vec3 hairTan;\nvarying float vCardTip;\nvarying vec3 vHairTanView;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vCardTip = uv.y;
vHairTanView = normalize(mat3(modelViewMatrix) * (${skin ? 'mat3(tjSkin) * hairTan' : 'hairTan'}));
float cardSway = uv.y * uv.y * 0.0018;
transformed.x += sin(uFurTime * 1.9 + position.y * 38.0 + position.z * 26.0) * cardSway;
transformed.z += cos(uFurTime * 1.4 + position.x * 34.0 + position.y * 22.0) * cardSway;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vCardTip;\nvarying vec3 vHairTanView;\n${FUR_COVERAGE_GLSL}`)
      .replace('#include <normal_fragment_begin>', FUR_NORMAL_GLSL)
      // The same thin coverage band as the shells (three's own alpha-to-coverage test ramps over
      // a full fwidth above the threshold, which leaves fine strands half see-through)
      .replace(
        '#include <alphatest_fragment>',
        `{
  float cardFw = max(fwidth(diffuseColor.a), 1e-4);
  diffuseColor.a = tjFurCoverageAlpha(smoothstep(alphaTest - cardFw * 0.5, alphaTest + cardFw * 0.5, diffuseColor.a));
}`
      )
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FUR_SHEEN_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Transparent texels in the mipmaps are black. Undo their contribution before the
// coverage test, or the feathered edges form dark fringes at a distance.
diffuseColor.rgb /= max(diffuseColor.a, 0.25);
diffuseColor.rgb *= mix(0.94, 1.07, vCardTip);
// Fine strands average away in the smaller mips; boost alpha with the mip level so distant cards
// keep their wisps instead of dissolving under the alpha test
{
  vec2 texel = vMapUv * 256.0;
  float mipLevel = 0.5 * log2(max(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel))), 1.0));
  diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + mipLevel * 0.14));
}
tjFurSheen = 0.05 * (1.0 - smoothstep(0.08, 0.25, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)))) * smoothstep(0.1, 0.7, vCardTip);
tjFurTint = min(diffuseColor.rgb * 4.0 + 0.04, vec3(1.0));`
      );
  };
  mat.defines = { ...mat.defines, ...snowCoatDefines('vCardTip', skin) };
  mat.customProgramCacheKey = () => `tj-dog-tuft-cards-v4-${skin?.key ?? 'rigid'}`;
  return mat;
}

function addTuftMesh(name: string, cards: TuftCardSpec[], mat: THREE.Material, parent: THREE.Object3D, weightFn?: WeightFn): void {
  if (cards.length === 0) return;
  const mesh = new THREE.Mesh(buildTuftCardsGeometry(cards, weightFn), mat);
  if (weightFn) mesh.frustumCulled = false;
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.noAO = true;
  mesh.raycast = () => {};
  markFurCoverage(mesh);
  parent.add(mesh);
}

// ---------------------------------------------------------------------------
// Coat palette (sRGB) sampled from IMG_2428.jpeg, IMG_3534.jpeg & IMG_3781.heic
// ---------------------------------------------------------------------------
const COAT_WHITE: Vec3 = [0.93, 0.92, 0.895];
const COAT_CREAM: Vec3 = [0.87, 0.845, 0.8];
const COAT_BLACK: Vec3 = [0.05, 0.049, 0.053];
const COAT_CHARCOAL: Vec3 = [0.15, 0.145, 0.145];
const COAT_GREY: Vec3 = [0.4, 0.39, 0.38];
const COAT_SILVER: Vec3 = [0.62, 0.605, 0.585];
const COAT_TAN: Vec3 = [0.56, 0.44, 0.32];
const COAT_EAR_TIP: Vec3 = [0.5, 0.48, 0.455];
const COAT_TICK: Vec3 = [0.34, 0.335, 0.33];
/** The crown's silvery taupe (IMG_2428), light enough to survive the shells' dark-coat grizzle. */
const COAT_CROWN: Vec3 = [0.6, 0.575, 0.54];

function writeCoatColor(out: FurSample, whiteness: number, speckle: number, warmth: number): void {
  const w = clamp01(whiteness);
  const s = clamp01(speckle) * w;
  for (let c = 0; c < 3; c++) {
    const white = mix(COAT_WHITE[c], COAT_CREAM[c], warmth);
    const base = mix(COAT_BLACK[c], white, w);
    const value = mix(base, COAT_TICK[c], s);
    if (c === 0) out.r = value;
    else if (c === 1) out.g = value;
    else out.b = value;
  }
}

function blendColor(out: FurSample, target: Vec3, amount: number): void {
  const t = clamp01(amount);
  out.r = mix(out.r, target[0], t);
  out.g = mix(out.g, target[1], t);
  out.b = mix(out.b, target[2], t);
}

function mixColor(a: Vec3, b: Vec3, t: number): Vec3 {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

function writeComb(out: FurSample, x: number, y: number, z: number, cx: number, cy: number, cz: number, wildness: number): void {
  const f = 60;
  out.combX = cx + fbmSigned(x * f + 5.1, y * f, z * f) * wildness;
  out.combY = cy + fbmSigned(x * f, y * f + 9.7, z * f) * wildness;
  out.combZ = cz + fbmSigned(x * f, y * f, z * f + 2.3) * wildness;
}

function patch(x: number, y: number, z: number, c: Vec3, r: Vec3, raggedness: number): number {
  const jitter = fbmSigned(x * 54 + 3.3, y * 54, z * 54) * raggedness;
  return smoothstep(1.12, 0.88, ellipsoidRadius(x, y, z, c, r) + jitter);
}

// ---------------------------------------------------------------------------
// Harness strap
// ---------------------------------------------------------------------------
interface StrapSample {
  origin: Vec3;
  direction: Vec3;
}

function castToSurface(sdf: Sdf, origin: Vec3, direction: Vec3): THREE.Vector3 {
  const len = Math.hypot(direction[0], direction[1], direction[2]);
  const dx = direction[0] / len, dy = direction[1] / len, dz = direction[2] / len;
  let lo = 0;
  let hi = 0.25;
  for (let t = 0; t < 0.25; t += 0.002) {
    if (sdf(origin[0] + dx * t, origin[1] + dy * t, origin[2] + dz * t) > 0) {
      hi = t;
      break;
    }
    lo = t;
  }
  for (let it = 0; it < 14; it++) {
    const mid = (lo + hi) * 0.5;
    if (sdf(origin[0] + dx * mid, origin[1] + dy * mid, origin[2] + dz * mid) > 0) hi = mid;
    else lo = mid;
  }
  const t = (lo + hi) * 0.5;
  return new THREE.Vector3(origin[0] + dx * t, origin[1] + dy * t, origin[2] + dz * t);
}

function strapPath(sdf: Sdf, samples: StrapSample[], closed: boolean): THREE.Vector3[] {
  let points = samples.map((s) => castToSurface(sdf, s.origin, s.direction));
  const grad: Vec3 = [0, 0, 0];
  for (let pass = 0; pass < 4; pass++) {
    points = points.map((p, i) => {
      if (!closed && (i === 0 || i === points.length - 1)) return p.clone();
      const prev = points[(i - 1 + points.length) % points.length];
      const next = points[(i + 1) % points.length];
      return p.clone().multiplyScalar(0.5).addScaledVector(prev, 0.25).addScaledVector(next, 0.25);
    });
    for (const p of points) {
      const d = sdf(p.x, p.y, p.z);
      if (d < 0) {
        sdfGradient(sdf, p.x, p.y, p.z, 0.001, grad);
        p.x -= d * grad[0];
        p.y -= d * grad[1];
        p.z -= d * grad[2];
      }
    }
  }
  return points;
}

function strapRibbon(sdf: Sdf, points: THREE.Vector3[], closed: boolean, width: number, lift: number, thickness: number): THREE.BufferGeometry {
  const count = points.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const grad: Vec3 = [0, 0, 0];
  const n = new THREE.Vector3();
  const t = new THREE.Vector3();
  const b = new THREE.Vector3();
  let arc = 0;
  const ringCount = closed ? count + 1 : count;
  for (let r = 0; r < ringCount; r++) {
    const i = r % count;
    const p = points[i];
    const prev = closed ? points[(i - 1 + count) % count] : points[Math.max(i - 1, 0)];
    const next = closed ? points[(i + 1) % count] : points[Math.min(i + 1, count - 1)];
    if (r > 0) arc += p.distanceTo(points[(r - 1) % count]);
    t.subVectors(next, prev).normalize();
    sdfGradient(sdf, p.x, p.y, p.z, 0.001, grad);
    n.set(grad[0], grad[1], grad[2]);
    b.crossVectors(n, t).normalize();
    n.crossVectors(t, b).normalize();
    const u = arc / 0.05;
    // Edge, flat top and edge as separate faces (split vertices), so the webbing shades flat
    // instead of like a rounded cord
    const profile: Array<[number, number, number]> = [
      [-0.5, lift, 0],
      [-0.5, lift + thickness, 0.15],
      [-0.5, lift + thickness, 0.15],
      [0.5, lift + thickness, 0.85],
      [0.5, lift + thickness, 0.85],
      [0.5, lift, 1],
    ];
    for (const [side, up, v] of profile) {
      positions.push(p.x + b.x * side * width + n.x * up, p.y + b.y * side * width + n.y * up, p.z + b.z * side * width + n.z * up);
      uvs.push(u, v);
    }
  }
  for (let r = 0; r < ringCount - 1; r++) {
    for (const f of [0, 2, 4]) {
      const a = r * 6 + f;
      const c = (r + 1) * 6 + f;
      indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createHarnessTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Worn slate-denim webbing (IMG_3534): muted blue with a woven twill, soft grey-blue piping
    // and a faded print, nothing bright
    const base = '#46597a';
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 128, 32);
    const rng = mulberry32(77);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 128; x += 2) {
        const twill = (x + y * 2) % 8 < 4 ? 0.07 : -0.05;
        const v = twill + (rng() - 0.5) * 0.08;
        ctx.fillStyle = v > 0 ? `rgba(200,212,230,${v.toFixed(3)})` : `rgba(14,20,34,${(-v).toFixed(3)})`;
        ctx.fillRect(x, y, 2, 1);
      }
    }
    ctx.fillStyle = 'rgba(150,166,190,0.75)';
    ctx.fillRect(0, 1, 128, 2);
    ctx.fillRect(0, 29, 128, 2);
    ctx.fillStyle = 'rgba(166,182,206,0.68)';
    for (let x = 3; x < 124; ) {
      const glyphW = 3 + Math.floor(rng() * 4);
      const tall = rng() < 0.5;
      ctx.fillRect(x, tall ? 11 : 13, glyphW, tall ? 10 : 6);
      x += glyphW + 2 + (rng() < 0.18 ? 6 : 0);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// ---------------------------------------------------------------------------
// Dog anatomy (meters). Rig-local frame: +Z nose direction, +Y up, +X the dog's left, ground y = 0.
// The body is modelled ONCE in a neutral standing rest pose that matches the bones in
// dogSkeleton.ts (withers ~0.245 m, belly clearance ~0.12 m, chest-to-rump ~0.42 m): level back,
// deep chest over short sturdy front legs, digitigrade hind legs, and the bushy tail extending
// back-and-down. Every other posture (the relaxed corgi sit, play bow, gaits, leaps) is a pose of
// the GPU-skinned skeleton. Limbs are kept clear of the trunk below the elbow / stifle so the
// marching cubes give crisp armpits and groin without webbing.
// ---------------------------------------------------------------------------

// Head-local landmarks (origin at the top of the neck = HEAD_ANCHOR bone)
const EYE_RADIUS = 0.0072;
const EAR_ROOT: Vec3 = [0.04, 0.076, -0.012];
/** Ear pivot yaw: the drop ears turn slightly forward to frame the face. */
const EAR_YAW = 0.3;
/** Extra outward roll of the ears at rest, so the feathered ears flare from the skull like a hood (IMG_2428). */
const EAR_FLARE = 0.12;

/** Dominant comb direction per furred part (rest frame), for the shells' lock stretch. */
const BODY_FUR_FLOW: Vec3 = [0, -0.7, -0.7];
const HEAD_FUR_FLOW: Vec3 = [0, -0.85, -0.5];
const EAR_FUR_FLOW: Vec3 = [0, -1, 0];

const TAIL_RADII = [0.019, 0.019, 0.017, 0.0135, 0.009];

function bodySdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  // Deep chest / prosternum between the front legs
  let d = sdEllipsoid(x, y, z, [0, 0.186, 0.068], [0.055, 0.069, 0.058]);
  // Long level trunk: ribcage into the loin with a slight tuck-up
  d = smin(d, sdRoundCone(x, y, z, [0, 0.198, 0.03], [0, 0.197, -0.13], 0.056, 0.054), 0.035);
  // Rump / croup
  d = smin(d, sdEllipsoid(x, y, z, [0, 0.19, -0.176], [0.062, 0.062, 0.064]), 0.03);
  // Neck rising forward into the head
  d = smin(d, sdRoundCone(x, y, z, [0, 0.222, 0.076], [0, 0.29, 0.108], 0.047, 0.035), 0.03);

  // Front legs: shoulder muscle over the blade, upper arm slanting back to the elbow, a straight
  // forearm tapering to the wrist, short pastern
  let leg = sdRoundCone(ax, y, z, [0.036, 0.222, 0.054], [0.044, 0.18, 0.082], 0.024, 0.026);
  leg = smin(leg, sdRoundCone(ax, y, z, [0.045, 0.178, 0.084], [0.048, 0.122, 0.054], 0.0265, 0.0195), 0.012);
  leg = smin(leg, sdRoundCone(ax, y, z, [0.048, 0.118, 0.054], [0.048, 0.047, 0.06], 0.0185, 0.0125), 0.01);
  leg = smin(leg, sdRoundCone(ax, y, z, [0.048, 0.045, 0.06], [0.048, 0.02, 0.069], 0.0125, 0.0125), 0.008);
  let paw = sdEllipsoid(ax, y, z, [0.048, 0.0125, 0.079], [0.02, 0.0125, 0.024]);
  for (let t = 0; t < 4; t++) {
    const tx = 0.048 + (t - 1.5) * 0.0085;
    const tz = 0.095 - Math.abs(t - 1.5) * 0.004;
    paw = smin(paw, sdSphere(ax, y, z, [tx, 0.0075, tz], 0.0075), 0.0045);
  }
  leg = smin(leg, paw, 0.012);
  d = smin(d, leg, 0.018);

  // Hind legs: deep thigh (quadriceps to the stifle, hamstrings down the back), gaskin tapering to
  // the hock, upright metatarsus
  let hind = sdRoundCone(ax, y, z, [0.047, 0.182, -0.156], [0.053, 0.126, -0.115], 0.044, 0.0255);
  hind = smin(hind, sdRoundCone(ax, y, z, [0.046, 0.176, -0.186], [0.052, 0.112, -0.148], 0.037, 0.0185), 0.02);
  hind = smin(hind, sdRoundCone(ax, y, z, [0.053, 0.12, -0.116], [0.054, 0.062, -0.171], 0.0215, 0.013), 0.012);
  hind = smin(hind, sdRoundCone(ax, y, z, [0.054, 0.057, -0.176], [0.054, 0.02, -0.17], 0.0125, 0.012), 0.008);
  let hindPaw = sdEllipsoid(ax, y, z, [0.054, 0.012, -0.157], [0.019, 0.012, 0.024]);
  for (let t = 0; t < 4; t++) {
    const tx = 0.054 + (t - 1.5) * 0.008;
    const tz = -0.141 - Math.abs(t - 1.5) * 0.004;
    hindPaw = smin(hindPaw, sdSphere(ax, y, z, [tx, 0.007, tz], 0.007), 0.004);
  }
  hind = smin(hind, hindPaw, 0.012);
  d = smin(d, hind, 0.034);

  // Bushy tail (4 bones) out of the top of the rump
  let tail = 1;
  for (let i = 0; i < TAIL_REST.length - 1; i++) {
    tail = smin(tail, sdRoundCone(x, y, z, TAIL_REST[i] as Vec3, TAIL_REST[i + 1] as Vec3, TAIL_RADII[i], TAIL_RADII[i + 1]), 0.012);
  }
  d = smin(d, tail, 0.015);

  return smax(d, -y + 0.002, 0.006);
}

/** The head without the mouth slit (also gives the bake the depth inside the lips). */
function headSdfSolid(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = sdEllipsoid(x, y, z, [0, 0.046, -0.002], [0.048, 0.039, 0.047]); // broad, slightly flat terrier skull
  d = smin(d, sdEllipsoid(x, y, z, [0, 0.01, -0.012], [0.036, 0.032, 0.034]), 0.02); // jaw hinge / upper neck
  d = smin(d, sdRoundCone(x, y, z, [0, 0.03, 0.034], [0, 0.027, 0.086], 0.023, 0.019), 0.016); // medium muzzle
  d = smin(d, sdSphere(ax, y, z, [0.0135, 0.019, 0.075], 0.0142), 0.01); // whisker pads
  d = smin(d, sdRoundCone(x, y, z, [0, 0.006, 0.028], [0, 0.011, 0.078], 0.016, 0.0105), 0.014); // lower jaw
  d = smin(d, sdEllipsoid(ax, y, z, [0.031, 0.027, 0.021], [0.021, 0.021, 0.024]), 0.018); // cheeks
  d = smin(d, sdEllipsoid(ax, y, z, [0.021, 0.0605, 0.034], [0.016, 0.0075, 0.012]), 0.012); // brow ridge
  // Give the socket a raised, sloping rim. Without it the outside of the eyeball (past
  // the cheek) was completely exposed, even with a narrow opening cut into the skull.
  d = smin(d, sdEllipsoid(ax, y, z, [0.022, 0.0475, 0.037], [0.014, 0.012, 0.011]), 0.006);
  const r = EYE_RADIUS + 0.0006;
  d = smax(d, -sdEllipsoid(ax, y, z, [EYE_CENTER[0], EYE_CENTER[1], EYE_CENTER[2] + 0.003], [r, r * 0.68, r]), 0.0015);
  return d;
}

function headSdf(x: number, y: number, z: number): number {
  // Mouth slit along the lip line so the skinned lower jaw can drop open without tearing the muzzle
  const slitHalf = 0.0021 * smoothstep(MOUTH_SLIT_Z0, MOUTH_SLIT_Z0 + 0.014, z);
  const slit = Math.max(Math.abs(y - MOUTH_SLIT_Y) - slitHalf, MOUTH_SLIT_Z0 - z);
  return smax(headSdfSolid(x, y, z), -slit, 0.0012);
}

// Ear flap centerline (ear-local, matching earSdf) used to root hair cards on the flap surface
function earCenterX(y: number): number {
  if (y > -0.036) return mix(0.004, 0.018, clamp01((y + 0.004) / -0.032));
  return mix(0.018, 0.028, clamp01((y + 0.036) / -0.036));
}

// Long drop ear: thin leather hanging flat beside the head from high on the skull
function earSdf(side: number): Sdf {
  return (x, y, z) => {
    const sx = x * side;
    // (slimmer front-to-back toward the tip, so in profile it hangs like a curtain of hair, not a
    // round pad over the cheek)
    let d = sdEllipsoid(sx, y, z, [0.004, -0.004, -0.002], [0.011, 0.015, 0.02]);
    d = smin(d, sdEllipsoid(sx, y, z, [0.018, -0.036, 0.002], [0.0085, 0.03, 0.022]), 0.016);
    d = smin(d, sdEllipsoid(sx, y, z, [0.027, -0.076, 0.001], [0.0075, 0.03, 0.0185]), 0.016);
    return d;
  };
}

/** Normalized position (0 = root, 1 = tip) and direction along the rest-pose tail spline. */
function tailParam(x: number, y: number, z: number, outDir?: Vec3): number {
  let bestT = 0;
  let bestD = Infinity;
  const n = TAIL_REST.length - 1;
  for (let i = 0; i < n; i++) {
    const a = TAIL_REST[i];
    const b = TAIL_REST[i + 1];
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const len2 = abx * abx + aby * aby + abz * abz;
    const proj = clamp01(((x - a[0]) * abx + (y - a[1]) * aby + (z - a[2]) * abz) / len2);
    const d = Math.hypot(x - a[0] - abx * proj, y - a[1] - aby * proj, z - a[2] - abz * proj);
    if (d < bestD) {
      bestD = d;
      bestT = (i + proj) / n;
      if (outDir) {
        const l = Math.sqrt(len2);
        outDir[0] = abx / l;
        outDir[1] = aby / l;
        outDir[2] = abz / l;
      }
    }
  }
  return bestT;
}

function noseSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const c = NOSE_CENTER;
  // Broad, slightly flattened leather with a squared front and flared nostril wings
  let d = sdEllipsoid(x, y, z, c, [0.0136, 0.0104, 0.011]);
  d = smin(d, sdEllipsoid(x, y, z, [c[0], c[1] + 0.0028, c[2] - 0.0035], [0.0118, 0.0072, 0.0092]), 0.004);
  d = smin(d, sdEllipsoid(ax, y, z, [0.0068, c[1] - 0.002, c[2] + 0.002], [0.0068, 0.007, 0.0086]), 0.003);
  d = smax(d, -sdEllipsoid(ax, y, z, [0.0062, c[1] - 0.0021, c[2] + 0.0108], [0.003, 0.0028, 0.0025]), 0.001);
  d = smax(d, -sdRoundCone(x, y, z, [0, c[1] - 0.0035, c[2] + 0.0115], [0, c[1] - 0.011, c[2] + 0.006], 0.0009, 0.0009), 0.001);
  return d;
}

// ---------------------------------------------------------------------------
// Coat bakes
// ---------------------------------------------------------------------------
/**
 * The coat as painted on the original seated model (IMG_3534 / IMG_3781): black saddle over the
 * back, flanks, rump and back of the neck; white chest, legs and belly with grey roan ticking.
 * Evaluated in SEATED coordinates; createStandingBodyBake maps standing-rest vertices into it.
 */
function createSeatedBodyBake(): FurBake {
  return (x, y, z, _nx, _ny, nz, out) => {
    const ax = Math.abs(x);
    const n = fbmSigned(x * 42 + 4.1, y * 42, z * 42) * 0.016;
    // Ragged, feathered edge for the saddle's lower line (long locks of black over the white)
    const rag = n * 1.3 + fbmSigned(x * 130 + 7.7, y * 40, z * 130) * 0.007;

    // Solid black saddle (IMG_3534): back + flanks above a line from behind the elbow to just
    // above the stifle, running up the back of the neck to the head and down over the rump.
    const flankLine = 0.15 + z * 0.3;
    const flank = smoothstep(-0.009, 0.011, y - flankLine + rag);
    const frontEdge = -0.006 + (y - 0.16) * 0.45;
    const behindShoulder = smoothstep(0.012, -0.01, z - frontEdge + rag);
    const neckAxisZ = 0.038 + (y - 0.215) * 0.39;
    const neckBack = smoothstep(0.004, -0.012, z - neckAxisZ + n * 0.8) * smoothstep(0.205, 0.235, y + n);
    const rump = smoothstep(-0.192, -0.226, z + n) * smoothstep(0.035, 0.075, y + n);
    const dark = clamp01(Math.max(flank * behindShoulder, neckBack, rump));
    const white = 1 - dark;

    // Grey roan ticking on the white coat, heavier on the legs (IMG_3781 / IMG_3534)
    const legZone = smoothstep(0.13, 0.05, y);
    const speckle = ticking(x, y, z, 0.0085, mix(0.08, 0.3, legZone), 0.0013, 0.0029) * mix(0.32, 0.6, legZone) * white;
    const warmth = clamp01(0.12 + fbmSigned(x * 22, y * 22, z * 22) * 0.18 + smoothstep(0.03, 0.0, y) * 0.22);
    writeCoatColor(out, white, speckle, warmth);

    const edge = dark * white * 4;
    out.grizzle = 0.025 * white + 0.012 * dark + 0.12 * edge;

    // Medium-length, scruffy coat
    let len = 0.016 + dark * 0.003;
    len += gaussian(x, y, z, [0, 0.19, 0.1], 0.045) * 0.006; // chest ruff
    len += gaussian(x, y, z, [0, 0.25, 0.06], 0.04) * 0.003; // neck ruff
    len += smoothstep(0.13, 0.09, y) * smoothstep(0.0, -0.08, z) * smoothstep(0.02, 0.05, ax) * 0.004; // belly fringe
    const frontLeg = smoothstep(0.12, 0.08, y) * smoothstep(0.045, 0.06, z);
    len *= mix(1, 0.82, frontLeg);
    const onPaws = smoothstep(0.034, 0.012, y);
    len *= mix(1.0, 0.7, onPaws);
    len *= 0.82 + 0.36 * valueNoise3(x * 105, y * 105, z * 105);
    out.length = len;

    const back = smoothstep(0.12, 0.2, y) * smoothstep(0.03, -0.05, z);
    writeComb(out, x, y, z, Math.sign(x) * (0.25 + 0.3 * onPaws), -0.85, -0.55 * back + 0.25 * onPaws + 0.15 * Math.max(nz, 0), 0.55);
  };
}

/**
 * Coat bake for the standing rest mesh: each vertex is carried into the relaxed sit with the
 * skeleton's own skinning (sit pose) and the seated coat is sampled there, so markings line up
 * exactly with the familiar seated pup and stay put in every other pose. Combs are mapped back
 * into the rest frame; the tail gets its own black-to-white plume bake; fur is shortened under
 * the harness straps.
 */
function createStandingBodyBake(strapPoints: THREE.Vector3[]): FurBake {
  const seated = createSeatedBodyBake();
  const tail = createTailBake();
  const sitSkel = createDogSkeleton();
  applyPoseToSkeleton(sitSkel, createSitPose());
  const sitMats = sitSkel.boneMatrices;
  const m = new THREE.Matrix4();
  const lin = new THREE.Matrix3();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tailS: FurSample = { r: 1, g: 1, b: 1, length: 0, combX: 0, combY: -1, combZ: 0, grizzle: 0 };
  return (x, y, z, nx, ny, nz, out) => {
    blendBoneMatrices(sitMats, computeBodySkinWeights(x, y, z, 'coat'), m);
    p.set(x, y, z).applyMatrix4(m);
    lin.setFromMatrix4(m);
    n.set(nx, ny, nz).applyMatrix3(lin).normalize();
    seated(p.x, p.y, p.z, n.x, n.y, n.z, out);
    // Comb back into the rest frame
    n.set(out.combX, out.combY, out.combZ).applyMatrix3(lin.invert());
    out.combX = n.x;
    out.combY = n.y;
    out.combZ = n.z;

    const tw = tailZone(x, y, z);
    if (tw > 0) {
      tail(x, y, z, nx, ny, nz, tailS);
      out.r = mix(out.r, tailS.r, tw);
      out.g = mix(out.g, tailS.g, tw);
      out.b = mix(out.b, tailS.b, tw);
      out.length = mix(out.length, tailS.length, tw);
      out.grizzle = mix(out.grizzle, tailS.grizzle, tw);
      out.combX = mix(out.combX, tailS.combX, tw);
      out.combY = mix(out.combY, tailS.combY, tw);
      out.combZ = mix(out.combZ, tailS.combZ, tw);
    }

    let strapDist = 1;
    for (const sp of strapPoints) {
      const d2 = (x - sp.x) ** 2 + (y - sp.y) ** 2 + (z - sp.z) ** 2;
      if (d2 < strapDist) strapDist = d2;
    }
    // (full length again just past the strap's edge, so the coat stands level with the webbing
    // and it sits down in the fur instead of in a trench)
    out.length *= mix(0.15, 1.0, smoothstep(0.011, 0.019, Math.sqrt(strapDist)));
  };
}

function createHeadBake(): FurBake {
  return (x, y, z, _nx, _ny, _nz, out) => {
    const ax = Math.abs(x);
    const n = fbmSigned(x * 70 + 1.3, y * 70, z * 70);

    // White muzzle, mustache, chin & throat (IMG_2428)
    let white = patch(x, y, z, [0, 0.022, 0.088], [0.034, 0.029, 0.04], 0.22);
    white = Math.max(white, patch(x, y, z, [0, -0.004, 0.054], [0.035, 0.024, 0.05], 0.22));
    white = Math.max(white, smoothstep(0.004, -0.018, y + n * 0.006) * smoothstep(-0.035, 0.005, z));
    // The top of the muzzle is grizzled grey-white rather than clean white
    const bridgeTick = smoothstep(0.027, 0.042, y + n * 0.004) * smoothstep(0.04, 0.062, z) * 0.55;

    // Feathered silver blaze: narrow on the forehead, widening down the bridge into the muzzle
    const blazeHalf = 0.0035 + n * 0.0016 + smoothstep(0.066, 0.044, y) * 0.0065;
    const blaze =
      smoothstep(blazeHalf + 0.0065, blazeHalf - 0.0015, ax) * smoothstep(0.094, 0.066, y) * smoothstep(0.004, 0.03, z);
    writeCoatColor(out, white, bridgeTick, 0.05);
    blendColor(out, mixColor(COAT_SILVER, COAT_WHITE, smoothstep(0.066, 0.046, y)), blaze * (1 - white) * 0.85);
    const whiteness = Math.max(white, blaze * 0.7);

    // White cheeks: the muzzle's white runs back under the eyes toward the ears (IMG_2428), so
    // the side profile is white muzzle → grizzled cheek → ear, not a dark skull behind a white snout
    const cheekWhite = patch(ax, y, z, [0.029, 0.016, 0.05], [0.025, 0.023, 0.034], 0.25) * (1 - white);
    blendColor(out, mixColor(COAT_WHITE, COAT_SILVER, 0.35), cheekWhite * 0.98);
    // Grizzled grey under the eyes where the dark eye patch meets the white
    const cheekGrey = gaussian(ax, y, z, [0.03, 0.033, 0.046], 0.011) * (1 - white * 0.5);
    blendColor(out, COAT_GREY, cheekGrey * 0.45);
    // Silvery taupe grizzled crown (IMG_2428), reaching down the sides of the skull to the ear
    // roots. (The shells re-darken anything darker than ~0.44 sRGB, so the crown's base must be
    // light for it to read silver rather than charcoal; the streaks keep darker locks in it.)
    const crownStreak = valueNoise3(x * 80, y * 30, z * 80);
    const crown = smoothstep(0.05, 0.078, y + n * 0.004) * (0.55 + 0.45 * crownStreak) * (1 - blaze);
    blendColor(out, COAT_CROWN, crown * 0.98);
    const skullSide = smoothstep(0.026, 0.04, ax) * smoothstep(0.03, 0.05, y) * smoothstep(0.03, 0.005, z) * (1 - crown);
    blendColor(out, mixColor(COAT_GREY, COAT_CROWN, crownStreak), skullSide * 0.6);
    // Warm tan brows and a wash of tan at the outer corners of the eyes
    const brow = gaussian(ax, y, z, [0.019, 0.0625, 0.04], 0.0075) * (1 - blaze);
    blendColor(out, COAT_TAN, brow * 0.5);
    const temple = gaussian(ax, y, z, [0.036, 0.042, 0.032], 0.009) * (1 - white);
    blendColor(out, COAT_TAN, temple * 0.4);
    // Dark patches around the eyes
    const eyeDist = Math.hypot(ax - EYE_CENTER[0], y - EYE_CENTER[1], z - EYE_CENTER[2]);
    const eyePatch = smoothstep(0.022, 0.012, eyeDist);
    blendColor(out, COAT_BLACK, eyePatch * 0.88);

    out.grizzle = (1 - whiteness) * mix(0.34, 0.05, eyePatch) + whiteness * 0.05 + bridgeTick * 0.3;

    // The mouth: a crisp black lip line along the slit; inside the lips (depth into the closed
    // head) gums and a hint of incisors at the front, the palate fading dark further back. With
    // the jaw shut only the black lips show.
    // (a thin line: a wider bare band read as a dark underside to the muzzle in profile)
    const nearSlit = smoothstep(0.0036, 0.0023, Math.abs(y - MOUTH_SLIT_Y)) * smoothstep(MOUTH_SLIT_Z0 + 0.002, MOUTH_SLIT_Z0 + 0.01, z);
    let mouth = 0;
    let inner = 0;
    if (nearSlit > 0) {
      const depth = -headSdfSolid(x, y, z);
      mouth = nearSlit;
      // (black lips for the first 6 mm inside)
      inner = smoothstep(0.0055, 0.0068, depth);
      const back = smoothstep(0.014, 0.03, depth);
      const front = smoothstep(0.062, 0.072, z) * smoothstep(0.014, 0.009, ax);
      const teeth = smoothstep(0.006, 0.0068, depth) * smoothstep(0.0095, 0.0085, depth) * front;
      const gumR = mix(0.5, 0.16, back);
      const gumG = mix(0.24, 0.07, back);
      const gumB = mix(0.26, 0.08, back);
      const r = mix(mix(0.045, gumR, inner), 0.86, teeth);
      const g = mix(mix(0.038, gumG, inner), 0.84, teeth);
      const b = mix(mix(0.038, gumB, inner), 0.78, teeth);
      out.r = mix(out.r, r, mouth);
      out.g = mix(out.g, g, mouth);
      out.b = mix(out.b, b, mouth);
    }

    let len = 0.0125;
    len += gaussian(ax, y, z, [0.02, 0.066, 0.036], 0.014) * 0.007; // brow fringe
    len += smoothstep(0.06, 0.09, y) * 0.006; // crown
    len += gaussian(ax, y, z, [0.036, 0.02, 0.03], 0.018) * 0.006; // cheeks
    len += gaussian(x, y, z, [0, -0.008, 0.06], 0.02) * 0.01; // beard
    len += gaussian(ax, y, z, [0.025, 0.004, 0.048], 0.015) * 0.007; // white jowls (IMG_2428's fluffy lower cheeks)
    len += gaussian(ax, y, z, [0.016, 0.022, 0.078], 0.014) * 0.005; // mustache
    len *= smoothstep(0.0095, 0.017, eyeDist);
    // Short fur lying flat down the bridge, so there is a stop and the eyes show above the muzzle
    const bridge = smoothstep(0.036, 0.046, y) * smoothstep(0.072, 0.058, y) * smoothstep(0.016, 0.006, ax) * smoothstep(0.036, 0.05, z);
    len *= 1 - 0.62 * bridge;
    const noseDist = Math.hypot(x - NOSE_CENTER[0], y - NOSE_CENTER[1], z - NOSE_CENTER[2]);
    // Dark, bare skin under the leather, including the backs of the nostrils.
    blendColor(out, COAT_BLACK, smoothstep(0.013, 0.010, noseDist));
    len *= smoothstep(0.011, 0.0155, noseDist);
    len *= 0.82 + 0.36 * valueNoise3(x * 130, y * 130, z * 130);
    len *= 1 - mouth;
    // (the upper lip's fur hangs over the lip line, but only just)
    len *= mix(0.6, 1, smoothstep(0.0036, 0.009, Math.abs(y - MOUTH_SLIT_Y) + smoothstep(0.05, 0.04, z)));
    // Inside the lips (no fur): a negative length flags the mouth interior for the skin shader,
    // which keeps it dark while the jaw is shut (the slit is open geometry, so the gums and teeth
    // would otherwise show through it)
    out.length = mouth * inner > 0.001 ? -mouth * inner : len;

    // Comb: crown back, brow fringe forward over the eyes, muzzle out and down (a forward comb
    // made the mustache a beak in profile), cheeks & chin down
    const side = Math.sign(x || 0.001);
    const muzzle = smoothstep(0.05, 0.075, z) * smoothstep(0.05, 0.03, y);
    const lower = smoothstep(0.02, -0.005, y);
    const browZone = smoothstep(0.05, 0.064, y) * smoothstep(0.015, 0.035, z);
    const crownZone = smoothstep(0.07, 0.09, y) * smoothstep(0.03, 0.0, z);
    let cx = side * 0.5;
    let cy = -0.75;
    let cz = -0.3;
    cx = mix(cx, side * 0.75, muzzle);
    cy = mix(cy, -0.7, muzzle);
    cz = mix(cz, 0.35, muzzle);
    cx = mix(cx, side * 0.25, lower);
    cy = mix(cy, -1, lower);
    cz = mix(cz, 0.3, lower);
    cx = mix(cx, side * 0.1, bridge);
    cy = mix(cy, -0.25, bridge);
    cz = mix(cz, 0.95, bridge);
    cx = mix(cx, side * 0.8, browZone);
    cy = mix(cy, 0.3, browZone);
    cz = mix(cz, 0.25, browZone);
    cx = mix(cx, side * 0.3, crownZone);
    cy = mix(cy, 0.2, crownZone);
    cz = mix(cz, -0.9, crownZone);
    writeComb(out, x, y, z, cx, cy, cz, 0.5);
  };
}

function createEarBake(side: number): FurBake {
  return (x, y, z, _nx, _ny, _nz, out) => {
    // Black at the root, grizzled grey with silver/tan ends toward the long fringe (IMG_2428)
    const tipGrad = smoothstep(-0.03, -0.105, y + fbmSigned(x * 60, y * 60, z * 60) * 0.01);
    const streak = valueNoise3(x * 90 + side * 7.3, y * 25, z * 90);
    out.r = mix(COAT_BLACK[0], COAT_CHARCOAL[0], streak * 0.7);
    out.g = mix(COAT_BLACK[1], COAT_CHARCOAL[1], streak * 0.7);
    out.b = mix(COAT_BLACK[2], COAT_CHARCOAL[2], streak * 0.7);
    // Charcoal leather-side fading to grizzled grey and silver toward the long fringe (a taupe
    // fringe read as a dark-brown pad in shade); the top shares the crown's silvery hood
    blendColor(out, COAT_GREY, tipGrad * 0.6 + streak * 0.12);
    blendColor(out, COAT_SILVER, tipGrad * streak * 0.45);
    blendColor(out, COAT_CROWN, smoothstep(-0.018, 0.0, y) * (0.3 + 0.4 * streak));
    out.grizzle = 0.23 + tipGrad * 0.16;
    let len = mix(0.016, 0.021, smoothstep(-0.01, -0.08, y));
    len *= 0.84 + 0.32 * valueNoise3(x * 105 + side * 7, y * 105, z * 105);
    out.length = len;
    writeComb(out, x, y, z, side * 0.08, -1.0, 0.05, 0.25);
  };
}

function createTailBake(): FurBake {
  const dir: Vec3 = [1, 0, 0];
  return (x, y, z, _nx, _ny, _nz, out) => {
    const t = tailParam(x, y, z, dir);
    const noise = fbmSigned(x * 55, y * 55, z * 55) * 0.08;
    // IMG_3534: jet black from the root, bright white plume over the last third
    const whiteness = smoothstep(0.68, 0.8, t + noise);
    writeCoatColor(out, whiteness, 0, 0.08);
    out.grizzle = 0.05 + 0.2 * whiteness * (1 - whiteness) * 4;
    out.length = mix(0.017, 0.022, smoothstep(0.1, 0.7, t)) * (0.85 + 0.3 * valueNoise3(x * 100, y * 100, z * 100));
    writeComb(out, x, y, z, dir[0], dir[1] * 0.5 + 0.05, dir[2], 0.4);
  };
}

// ---------------------------------------------------------------------------
// Hair cards: long ear fringe, facial furnishings, chest/leg feathering, tail plume and
// a scatter of flyaway scruff over every furred part for the wiry, unkempt silhouette.
// ---------------------------------------------------------------------------
function surfaceRoot(sdf: Sdf, origin: Vec3, direction: Vec3, sink = 0.0015): Vec3 {
  const p = castToSurface(sdf, origin, direction);
  const l = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  return [p.x - (direction[0] / l) * sink, p.y - (direction[1] / l) * sink, p.z - (direction[2] / l) * sink];
}

function scatterScruffCards(
  geometry: THREE.BufferGeometry,
  bake: FurBake,
  count: number,
  seed: number,
  opts: { lenScale: [number, number]; width: number; minFur: number; lift: number; avoid?: readonly THREE.Vector3[]; lowDamp?: boolean }
): TuftCardSpec[] {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const rng = mulberry32(seed);
  const s: FurSample = { r: 1, g: 1, b: 1, length: 0, combX: 0, combY: -1, combZ: 0, grizzle: 0 };
  const cards: TuftCardSpec[] = [];
  let attempts = 0;
  while (cards.length < count && attempts < count * 8) {
    attempts++;
    const i = Math.floor(rng() * pos.count);
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
    bake(x, y, z, nx, ny, nz, s);
    if (s.length < opts.minFur) continue;
    let cx = s.combX, cy = s.combY, cz = s.combZ;
    const dn = cx * nx + cy * ny + cz * nz;
    cx -= dn * nx;
    cy -= dn * ny;
    cz -= dn * nz;
    // Fewer and shorter flyaways on the legs and belly, so the lower silhouette reads soft
    const low = opts.lowDamp ? smoothstep(0.15, 0.08, y) : 0;
    if (low > 0 && rng() < low * 0.55) continue;
    const len = s.length * mix(opts.lenScale[0], opts.lenScale[1], rng()) * (1 - 0.3 * low);
    const tip: Vec3 = [s.r, s.g, s.b];
    // Grizzled strands: some dark-coat tufts get silver tips, some white tufts grey roots
    const lum = s.r * 0.3 + s.g * 0.6 + s.b * 0.1;
    let tipCol = tip;
    if (lum < 0.3 && rng() < s.grizzle * 0.45) tipCol = mixColor(tip, COAT_GREY, 0.5 + rng() * 0.4);
    const rootCol: Vec3 = [tip[0] * 0.92, tip[1] * 0.92, tip[2] * 0.92];
    const card: TuftCardSpec = {
      root: [x - nx * 0.002, y - ny * 0.002, z - nz * 0.002],
      dir: [nx * opts.lift + cx, ny * opts.lift + cy - 0.15, nz * opts.lift + cz],
      outNormal: [nx, ny, nz],
      length: len,
      width: opts.width * (0.75 + 0.5 * rng()),
      bend: len * (0.08 + rng() * 0.12),
      droop: len * 0.12,
      cup: 0.0015,
      twist: (rng() - 0.5) * 0.7,
      rootColor: rootCol,
      tipColor: tipCol,
    };
    if (opts.avoid && cardNearPoints(card, opts.avoid, STRAP_CLEARANCE)) continue;
    cards.push(card);
  }
  return cards;
}

/** Half the harness strap width plus a margin: hair cards closer than this would poke through it. */
const STRAP_CLEARANCE = 0.017;

/** Whether any point along the card (root to tip) comes within `radius` of the given points. */
function cardNearPoints(card: TuftCardSpec, points: readonly THREE.Vector3[], radius: number): boolean {
  const l = Math.hypot(card.dir[0], card.dir[1], card.dir[2]) || 1;
  const r2 = radius * radius;
  for (let k = 0; k <= 4; k++) {
    const t = (k / 4) * card.length;
    const x = card.root[0] + (card.dir[0] / l) * t;
    const y = card.root[1] + (card.dir[1] / l) * t - card.droop * (k / 4) ** 2;
    const z = card.root[2] + (card.dir[2] / l) * t;
    for (const p of points) if ((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < r2) return true;
  }
  return false;
}

function buildEarTuftCards(side: number): TuftCardSpec[] {
  const rng = mulberry32(side > 0 ? 1107 : 2209);
  const sdf = earSdf(side);
  const cards: TuftCardSpec[] = [];
  // Layered straight curtains on the outer face, hanging well past the leather (IMG_2428/IMG_3534)
  const rows = [
    { y: -0.006, count: 6, zSpan: 0.03, rootCol: COAT_CHARCOAL, tipCol: COAT_GREY },
    { y: -0.026, count: 8, zSpan: 0.04, rootCol: COAT_BLACK, tipCol: COAT_EAR_TIP },
    { y: -0.046, count: 9, zSpan: 0.04, rootCol: COAT_CHARCOAL, tipCol: COAT_EAR_TIP },
    { y: -0.066, count: 9, zSpan: 0.036, rootCol: COAT_GREY, tipCol: COAT_SILVER },
    { y: -0.084, count: 8, zSpan: 0.03, rootCol: COAT_GREY, tipCol: COAT_SILVER },
  ];
  for (const row of rows) {
    for (let i = 0; i < row.count; i++) {
      const t = i / (row.count - 1) - 0.5;
      const y = row.y + (rng() - 0.5) * 0.006;
      const z = 0.002 + t * row.zSpan + (rng() - 0.5) * 0.004;
      const root = surfaceRoot(sdf, [side * earCenterX(y), y, z], [side, 0, 0]);
      // (ragged ends: the long wisps of IMG_2428 rather than a trimmed edge)
      const tipY = -0.11 - rng() * rng() * 0.031;
      const length = Math.max(0.03, root[1] - tipY);
      const silverTip = rng() < 0.35;
      cards.push({
        root,
        dir: [side * (0.08 + rng() * 0.08), -1, t * 0.22 + (rng() - 0.5) * 0.08],
        outNormal: [side, 0, t * 0.3],
        length,
        width: 0.017 + rng() * 0.006,
        bend: 0.004 + rng() * 0.003,
        droop: 0.002,
        cup: 0.003,
        twist: (rng() - 0.5) * 0.3,
        rootColor: row.rootCol,
        tipColor: silverTip ? COAT_SILVER : row.tipCol,
      });
    }
  }
  // Inner-edge locks so the ears frame the face from the front
  for (let i = 0; i < 6; i++) {
    const y = -0.03 - i * 0.011;
    const root: Vec3 = [side * (earCenterX(y) - 0.004), y, 0.021 + (rng() - 0.5) * 0.004];
    cards.push({
      root,
      dir: [-side * 0.05, -1, 0.12],
      outNormal: [side * 0.4, 0, 0.9],
      length: root[1] + 0.125 + rng() * 0.02,
      width: 0.016,
      bend: 0.003,
      droop: 0.002,
      cup: 0.002,
      twist: (rng() - 0.5) * 0.3,
      rootColor: COAT_CHARCOAL,
      tipColor: rng() < 0.5 ? COAT_EAR_TIP : COAT_GREY,
    });
  }
  return cards;
}

function buildHeadTuftCards(): TuftCardSpec[] {
  const rng = mulberry32(3309);
  const cards: TuftCardSpec[] = [];
  const whiteish = (): Vec3 => mixColor(COAT_WHITE, COAT_SILVER, rng() * 0.45);

  for (const side of [-1, 1]) {
    // Shaggy white mustache fanning out and down from the whisker pads (more out than forward,
    // so it frames the nose instead of jutting past it like a beak)
    for (let i = 0; i < 11; i++) {
      const u = i / 10;
      const origin: Vec3 = [side * mix(0.004, 0.012, u), mix(0.03, 0.014, u), 0.07];
      const root = surfaceRoot(headSdf, origin, [side * mix(0.35, 0.9, u), mix(0.6, -0.2, u), 0.7]);
      cards.push({
        root,
        dir: [side * mix(0.55, 0.85, u), mix(-0.4, -0.85, u), mix(0.28, 0.1, u)],
        outNormal: [side * 0.5, 0.2, 0.84],
        length: 0.018 + rng() * 0.008,
        width: 0.011 + rng() * 0.004,
        bend: 0.004,
        droop: 0.007,
        cup: 0.002,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_WHITE,
        tipColor: whiteish(),
      });
    }

    // Eyebrow fringe arching forward over the eyes: black/grey with tan & silver tips
    for (let i = 0; i < 5; i++) {
      const u = i / 4;
      const origin: Vec3 = [side * mix(0.008, 0.032, u), 0.06, 0.02];
      const root = surfaceRoot(headSdf, origin, [side * 0.15, 0.75, 0.65]);
      const tipPick = rng();
      cards.push({
        root,
        dir: [side * mix(0.25, 0.7, u), 0.35, 0.85],
        outNormal: [side * 0.2, 0.8, 0.55],
        length: 0.018 + rng() * 0.007,
        width: 0.012 + rng() * 0.003,
        bend: 0.003,
        droop: 0.004,
        cup: 0.002,
        twist: (rng() - 0.5) * 0.4,
        rootColor: u < 0.2 ? COAT_GREY : COAT_BLACK,
        tipColor: tipPick < 0.25 ? COAT_TAN : tipPick < 0.7 ? COAT_SILVER : COAT_GREY,
      });
    }

    // Hood: crown hair spilling over the ear roots, so the ears grow out of the skull's coat
    // instead of hanging beside a crease
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      const origin: Vec3 = [side * 0.02, 0.06, mix(0.012, -0.024, u)];
      const root = surfaceRoot(headSdf, origin, [side, 0.55, 0]);
      cards.push({
        root,
        dir: [side * 0.75, -0.6, -0.1 + (rng() - 0.5) * 0.2],
        outNormal: [side * 0.6, 0.8, 0],
        length: 0.026 + rng() * 0.01,
        width: 0.018,
        bend: 0.004,
        droop: 0.006,
        cup: 0.002,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_CHARCOAL,
        tipColor: rng() < 0.45 ? COAT_CROWN : rng() < 0.6 ? COAT_SILVER : COAT_GREY,
      });
    }

    // Grizzled cheek furnishings sweeping down and back toward the ears
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      const origin: Vec3 = [side * 0.02, mix(0.036, 0.006, u), mix(0.04, 0.03, u)];
      const root = surfaceRoot(headSdf, origin, [side, -0.1, 0.35]);
      cards.push({
        root,
        dir: [side * 0.45, -0.85, -0.15],
        outNormal: [side * 0.85, 0.0, 0.5],
        length: 0.026 + rng() * 0.01,
        width: 0.016,
        bend: 0.005,
        droop: 0.005,
        cup: 0.0025,
        twist: (rng() - 0.5) * 0.4,
        rootColor: u < 0.4 ? COAT_GREY : COAT_SILVER,
        tipColor: u < 0.4 ? COAT_SILVER : whiteish(),
      });
    }
  }

  // Fluffy white jowls below the cheeks, so in profile the white muzzle carries a full beard
  // rather than ending in a point (IMG_2428)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const u = i / 4;
      const origin: Vec3 = [side * 0.012, mix(0.012, 0.0, u), mix(0.058, 0.036, u)];
      const root = surfaceRoot(headSdf, origin, [side, -0.35, 0.15]);
      cards.push({
        root,
        dir: [side * 0.4, -0.9, mix(0.25, -0.05, u)],
        outNormal: [side * 0.85, -0.3, 0.3],
        length: 0.026 + rng() * 0.012,
        width: 0.016,
        bend: 0.004,
        droop: 0.005,
        cup: 0.002,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_WHITE,
        tipColor: whiteish(),
      });
    }
  }

  // White chin beard
  for (let i = 0; i < 9; i++) {
    const t = i / 8 - 0.5;
    const root = surfaceRoot(headSdf, [t * 0.02, 0.01, 0.055], [t * 0.8, -1, 0.35]);
    cards.push({
      root,
      dir: [t * 0.5, -0.9, 0.35],
      outNormal: [t * 0.4, -0.1, 0.9],
      length: 0.026 + rng() * 0.012,
      width: 0.015,
      bend: 0.004,
      droop: 0.004,
      cup: 0.002,
      twist: (rng() - 0.5) * 0.4,
      rootColor: COAT_WHITE,
      tipColor: whiteish(),
    });
  }



  // Messy grizzled crown: black roots with silver tips sticking up and back
  for (let i = 0; i < 9; i++) {
    const a = (rng() - 0.5) * 1.8;
    const b = rng() * 0.9;
    const dirOut: Vec3 = [Math.sin(a) * 0.8, 0.9, Math.cos(a) * 0.5 - b];
    const root = surfaceRoot(headSdf, [0, 0.05, 0], dirOut);
    cards.push({
      root,
      dir: [dirOut[0] * 0.8, 0.55, -0.6 + (rng() - 0.5) * 0.4],
      outNormal: dirOut,
      length: 0.018 + rng() * 0.01,
      width: 0.014,
      bend: 0.005,
      droop: 0.007,
      cup: 0.002,
      twist: (rng() - 0.5) * 0.6,
      rootColor: COAT_CHARCOAL,
      tipColor: rng() < 0.4 ? COAT_SILVER : rng() < 0.7 ? COAT_CROWN : COAT_GREY,
    });
  }

  return cards;
}

function buildBodyTuftCards(): TuftCardSpec[] {
  const rng = mulberry32(4409);
  const cards: TuftCardSpec[] = [];
  const whiteish = (): Vec3 => mixColor(COAT_WHITE, COAT_SILVER, rng() * 0.35);

  // Shaggy white chest ruff hanging down the front of the prosternum
  for (let row = 0; row < 3; row++) {
    const count = 7 - row;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1) - 0.5;
      const y = 0.222 - row * 0.03 + (rng() - 0.5) * 0.006;
      const root = surfaceRoot(bodySdf, [0, y, 0.07], [t * 1.3, -0.15, 1]);
      cards.push({
        root,
        dir: [t * 0.4, -0.95, 0.25],
        outNormal: [t, 0.05, 0.9],
        length: 0.036 + rng() * 0.012,
        width: 0.02,
        bend: 0.006,
        droop: 0.005,
        cup: 0.0025,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_WHITE,
        tipColor: whiteish(),
      });
    }
  }

  for (const side of [-1, 1]) {
    // Feathering down the back of the short front legs
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      const y = mix(0.15, 0.05, u);
      const root = surfaceRoot(bodySdf, [side * 0.047, y, mix(0.054, 0.06, u)], [side * 0.6, 0, -0.8]);
      cards.push({
        root,
        dir: [side * 0.2, -0.85, -0.45],
        outNormal: [side * 0.6, 0, -0.8],
        length: 0.03 + rng() * 0.01,
        width: 0.017,
        bend: 0.004,
        droop: 0.004,
        cup: 0.002,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_WHITE,
        tipColor: whiteish(),
      });
    }
    // Shaggy toe tufts on all four paws
    for (const [px, pz] of [
      [0.048, 0.081],
      [0.054, -0.155],
    ]) {
      for (let i = 0; i < 3; i++) {
        const a = (i - 1) * 0.6;
        const root = surfaceRoot(bodySdf, [side * px, 0.014, pz], [side * Math.sin(a), 0.5, Math.cos(a)]);
        cards.push({
          root,
          dir: [side * Math.sin(a) * 0.6, -0.35, 0.9],
          outNormal: [side * 0.3, 0.8, 0.5],
          length: 0.018 + rng() * 0.006,
          width: 0.014,
          bend: 0.003,
          droop: 0.004,
          cup: 0.002,
          rootColor: COAT_WHITE,
          tipColor: whiteish(),
        });
      }
    }
    // White belly fringe hanging between front and hind legs
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      const z = mix(0.02, -0.11, u);
      const root = surfaceRoot(bodySdf, [side * 0.02, 0.17, z], [side * 0.7, -0.7, 0]);
      cards.push({
        root,
        dir: [side * 0.3, -0.95, -0.1],
        outNormal: [side * 0.9, -0.2, 0],
        length: 0.034 + rng() * 0.01,
        width: 0.02,
        bend: 0.005,
        droop: 0.004,
        cup: 0.0025,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_WHITE,
        tipColor: whiteish(),
      });
    }
    // Shaggy black saddle fringe along the flank
    for (let i = 0; i < 9; i++) {
      const u = i / 8;
      const z = mix(0.02, -0.15, u);
      // (over the haunch the saddle's edge runs higher, above the white thigh)
      const y = 0.19 + 0.045 * smoothstep(-0.06, -0.12, z) + rng() * 0.03;
      const root = surfaceRoot(bodySdf, [0, y, z], [side, 0.15, -0.05]);
      cards.push({
        root,
        dir: [side * 0.3, -0.9, -0.3],
        outNormal: [side, 0.1, 0],
        length: 0.032 + rng() * 0.012,
        width: 0.02,
        bend: 0.006,
        droop: 0.004,
        cup: 0.0025,
        twist: (rng() - 0.5) * 0.4,
        rootColor: COAT_BLACK,
        tipColor: rng() < 0.25 ? COAT_CHARCOAL : COAT_BLACK,
      });
    }
    // Feathered "trousers" on the back of the thigh
    for (let i = 0; i < 4; i++) {
      const u = i / 3;
      const root = surfaceRoot(bodySdf, [side * 0.053, mix(0.15, 0.09, u), mix(-0.17, -0.155, u)], [side * 0.6, 0, -0.8]);
      cards.push({
        root,
        dir: [side * 0.35, -0.7, -0.6],
        outNormal: [side * 0.6, 0, -0.8],
        length: 0.03 + rng() * 0.01,
        width: 0.018,
        bend: 0.005,
        droop: 0.004,
        cup: 0.002,
        rootColor: COAT_WHITE,
        tipColor: whiteish(),
      });
    }
  }
  return cards;
}

function buildTailTuftCards(): TuftCardSpec[] {
  const rng = mulberry32(5509);
  const cards: TuftCardSpec[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const tan = new THREE.Vector3();
  const perp = new THREE.Vector3();
  const n = TAIL_REST.length - 1;
  // Plume (IMG_3534): feathering lies back along the tail and hangs from its sides and underside
  // like a flag, longest mid-tail and tapering to a soft white tip
  const down = new THREE.Vector3(0, -1, 0);
  for (let i = 0; i < n; i++) {
    const a = TAIL_REST[i];
    const b = TAIL_REST[i + 1];
    tan.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    perp.crossVectors(tan, up).normalize();
    for (let s = 0; s < 5; s++) {
      const frac = (s + rng() * 0.5) / 5;
      const t = (i + frac) / n;
      const c: Vec3 = [mix(a[0], b[0], frac), mix(a[1], b[1], frac), mix(a[2], b[2], frac)];
      const white = t > 0.74;
      const edgeT = t > 0.66 && t <= 0.74;
      const plume = 0.028 + 0.03 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.85));
      for (const k of [-1, 0, 1, 2]) {
        const out = new THREE.Vector3();
        if (k === 0) out.copy(up);
        else if (k === 2) out.copy(down);
        else out.copy(perp).multiplyScalar(k * 0.85).addScaledVector(up, -0.3).normalize();
        const root = surfaceRoot(bodySdf, c, [out.x, out.y, out.z]);
        // (at the base the ray can come out through the haunch: those would swing with the thigh)
        if (tailZone(root[0], root[1], root[2]) < 0.5) continue;
        const dir = new THREE.Vector3().addScaledVector(tan, 0.9).addScaledVector(out, k === 0 ? 0.15 : 0.32);
        cards.push({
          root,
          dir: [dir.x, dir.y - 0.12, dir.z],
          outNormal: [out.x, out.y, out.z],
          length: plume * (k === 2 ? 1.1 : 1) * (0.85 + rng() * 0.3),
          width: 0.018 + rng() * 0.005,
          bend: 0.006,
          droop: 0.006,
          cup: 0.003,
          twist: (rng() - 0.5) * 0.4,
          rootColor: white ? COAT_WHITE : COAT_BLACK,
          tipColor: white || edgeT ? COAT_WHITE : rng() < 0.2 ? COAT_CHARCOAL : COAT_BLACK,
        });
      }
    }
  }
  // Soft white tip
  const tipP = TAIL_REST[n];
  const prevP = TAIL_REST[n - 1];
  tan.set(tipP[0] - prevP[0], tipP[1] - prevP[1], tipP[2] - prevP[2]).normalize();
  for (let i = 0; i < 3; i++) {
    const a = (i - 1) * 0.35;
    const dir = new THREE.Vector3().copy(tan).applyAxisAngle(up, a);
    dir.y -= 0.05;
    cards.push({
      root: [tipP[0] - tan.x * 0.01, tipP[1] - tan.y * 0.01, tipP[2] - tan.z * 0.01],
      dir: [dir.x, dir.y, dir.z],
      outNormal: [0, 1, 0],
      length: 0.032 + rng() * 0.008,
      width: 0.02,
      bend: 0.005,
      droop: 0.006,
      cup: 0.003,
      rootColor: COAT_WHITE,
      tipColor: COAT_WHITE,
    });
  }
  return cards;
}

// ---------------------------------------------------------------------------
// Harness layout + fur bake (DOM-free: also runs in the bake worker, dogFur.worker.ts)
// ---------------------------------------------------------------------------
interface HarnessLayout {
  neckPoints: THREE.Vector3[];
  girthPoints: THREE.Vector3[];
  sternumPoints: THREE.Vector3[];
  neckFront: THREE.Vector3;
  chestFwd: THREE.Vector3;
}

/** Strap paths on the standing rest body, laid out where they sit on the seated pup (IMG_3534). */
function computeHarnessLayout(): HarnessLayout {
  // Map the seated harness layout onto the standing rest body
  const sitSkel = createDogSkeleton();
  applyPoseToSkeleton(sitSkel, createSitPose());
  const blendSit = (x: number, y: number, z: number, out: THREE.Matrix4): THREE.Matrix4 =>
    blendBoneMatrices(sitSkel.boneMatrices, computeBodySkinWeights(x, y, z, 'coat'), out);
  const mTmp = new THREE.Matrix4();
  /** Standing-rest point whose sit-pose image is the given seated point. */
  const seatedToStanding = (sp: Vec3): THREE.Vector3 => {
    const target = new THREE.Vector3(sp[0], sp[1], sp[2]);
    const q = target.clone();
    for (let it = 0; it < 8; it++) {
      blendSit(q.x, q.y, q.z, mTmp).invert();
      q.copy(target).applyMatrix4(mTmp);
    }
    return q;
  };
  const seatedDirToStanding = (at: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 => {
    blendSit(at.x, at.y, at.z, mTmp).invert();
    return dir.clone().transformDirection(mTmp);
  };

  const loop = (origin: Vec3, axis: THREE.Vector3): StrapSample[] => {
    const u = new THREE.Vector3(1, 0, 0);
    const v = new THREE.Vector3().crossVectors(axis, u).normalize();
    const samples: StrapSample[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      samples.push({ origin, direction: [c * u.x + s * v.x, c * u.y + s * v.y, c * u.z + s * v.z] });
    }
    return samples;
  };
  // Step-in harness (IMG_3534): tilted neck loop, girth strap behind the elbows, sternum strap between
  const neckO = seatedToStanding([0, 0.226, 0.046]);
  const neckAxis = seatedDirToStanding(neckO, new THREE.Vector3(0, 0.8, 0.6).normalize());
  const girthO = seatedToStanding([0, 0.16, -0.016]);
  const girthAxis = seatedDirToStanding(girthO, new THREE.Vector3(0, 0.47, 0.88).normalize());
  const neckPoints = strapPath(bodySdf, loop([neckO.x, neckO.y, neckO.z], neckAxis), true);
  const girthPoints = strapPath(bodySdf, loop([girthO.x, girthO.y, girthO.z], girthAxis), true);
  const chestFwd = seatedDirToStanding(seatedToStanding([0, 0.165, 0.025]), new THREE.Vector3(0, 0, 1));
  let neckFront = neckPoints[0];
  for (const p of neckPoints) if (p.dot(chestFwd) - p.y * 0.3 > neckFront.dot(chestFwd) - neckFront.y * 0.3) neckFront = p;
  let girthBottom = girthPoints[0];
  for (const p of girthPoints) if (p.y < girthBottom.y) girthBottom = p;
  const sternumSamples: StrapSample[] = [];
  const chestCoreV = seatedToStanding([0, 0.165, 0.025]);
  const chestCore: Vec3 = [chestCoreV.x, chestCoreV.y, chestCoreV.z];
  for (let i = 0; i <= 14; i++) {
    const p = new THREE.Vector3().lerpVectors(neckFront, girthBottom, i / 14);
    p.addScaledVector(chestFwd, Math.sin((i / 14) * Math.PI) * 0.03);
    sternumSamples.push({ origin: chestCore, direction: [p.x - chestCore[0], p.y - chestCore[1], p.z - chestCore[2]] });
  }
  const sternumPoints = strapPath(bodySdf, sternumSamples, false);
  return { neckPoints, girthPoints, sternumPoints, neckFront, chestFwd };
}

interface FurPartSpec {
  sdf: Sdf;
  min: Vec3;
  max: Vec3;
  cell: number;
  bake: FurBake;
}

const DOG_FUR_PARTS: DogFurPartId[] = ['body', 'head', 'earL', 'earR'];
const BODY_MIN: Vec3 = [-0.125, -0.004, -0.44];
const BODY_MAX: Vec3 = [0.125, 0.33, 0.155];
const BODY_CELL = 0.004;
const BODY_NZ = Math.ceil((BODY_MAX[2] - BODY_MIN[2]) / BODY_CELL) + 1;

function furPartSpecs(harness: HarnessLayout): Record<DogFurPartId, FurPartSpec> {
  const ear = (side: number): FurPartSpec => ({
    sdf: earSdf(side),
    min: [side > 0 ? -0.015 : -0.048, -0.12, -0.04],
    max: [side > 0 ? 0.048 : 0.015, 0.02, 0.045],
    cell: 0.0024,
    bake: createEarBake(side),
  });
  return {
    body: {
      sdf: bodySdf,
      min: BODY_MIN,
      max: BODY_MAX,
      cell: BODY_CELL,
      bake: createStandingBodyBake([...harness.neckPoints, ...harness.girthPoints, ...harness.sternumPoints]),
    },
    head: { sdf: headSdf, min: [-0.075, -0.035, -0.06], max: [0.075, 0.1, 0.12], cell: 0.0025, bake: createHeadBake() },
    earL: ear(1),
    earR: ear(-1),
  };
}

const NO_HARNESS: HarnessLayout = { neckPoints: [], girthPoints: [], sternumPoints: [], neckFront: new THREE.Vector3(), chestFwd: new THREE.Vector3() };

/** Marching cubes + fur attribute bake for the given furred parts (the slow part of building the dog). */
export function bakeDogFur(parts: readonly DogFurPartId[] = DOG_FUR_PARTS): Partial<DogFurBake> {
  // Only the body bake needs the harness layout (to tint fur under the straps)
  const specs = furPartSpecs(parts.includes('body') ? computeHarnessLayout() : NO_HARNESS);
  const out: Partial<DogFurBake> = {};
  for (const id of parts) {
    const p = specs[id];
    out[id] = polygonizeFurLodData(p.sdf, p.min, p.max, p.cell, p.bake, [1, 2]);
  }
  return out;
}

/** Run one worker task: either a list of whole parts or a single Z-slab of the body mesh. */
export function bakeDogFurTask(task: DogFurTask): Partial<DogFurBake> {
  if (task.kind === 'parts') return bakeDogFur(task.parts);
  const p = furPartSpecs(computeHarnessLayout()).body;
  return { body: polygonizeFurLodData(p.sdf, p.min, p.max, p.cell, p.bake, [1, 2], task.kRange) };
}

/** Buffers to transfer (not copy) when posting a bake from the worker. */
export function dogFurTransferables(bake: Partial<DogFurBake>): ArrayBuffer[] {
  const list: ArrayBuffer[] = [];
  for (const lods of Object.values(bake)) {
    for (const d of lods) {
      for (const a of [d.position, d.normal, d.color, d.furLength, d.furComb, d.furGrizzle, d.index]) list.push(a.buffer as ArrayBuffer);
    }
  }
  return list;
}

function furCacheHash(): string | null {
  if (!import.meta.env?.PROD) return null;
  return typeof __DOG_FUR_HASH__ === 'string' && __DOG_FUR_HASH__.length > 0 ? __DOG_FUR_HASH__ : null;
}

/**
 * Start the fur bake: checks the content-hashed IndexedDB cache first (instant warm boot in prod),
 * and on a cold boot splits the body across z-slab workers in parallel with head + ears so the
 * bake finishes while the shed and yard are built. Falls back to the main thread if workers fail.
 */
export async function startDogFurBake(): Promise<DogFurBake> {
  const cacheKey = furCacheHash();
  if (cacheKey) {
    const cached = await loadCachedDogFur(cacheKey);
    if (cached) return cached;
  }

  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency ?? 2) : 2;
  let bake: DogFurBake;
  if (cores >= 4 && typeof Worker !== 'undefined') {
    const slabCount = cores >= 6 ? 3 : 2;
    const bodyRanges = bodySlabRanges(BODY_NZ, slabCount);
    const bodyJobs = bodyRanges.map((kRange) => bakeTaskInWorker({ kind: 'bodySlab', kRange }));
    const headJob = bakeTaskInWorker({ kind: 'parts', parts: ['head', 'earL', 'earR'] });
    const [headResult, ...bodySlabs] = await Promise.all([headJob, ...bodyJobs]);
    const lod0 = mergeFurMeshData(bodySlabs.map((r) => r.body![0]));
    const lod1 = mergeFurMeshData(bodySlabs.map((r) => r.body![1]));
    bake = { ...(headResult as Omit<DogFurBake, 'body'>), body: [lod0, lod1] };
  } else {
    bake = (await bakeTaskInWorker({ kind: 'parts', parts: DOG_FUR_PARTS })) as DogFurBake;
  }

  if (cacheKey) void saveCachedDogFur(cacheKey, bake);
  return bake;
}

function bakeTaskInWorker(task: DogFurTask): Promise<Partial<DogFurBake>> {
  const label = task.kind === 'parts' ? task.parts.join(', ') : `body[${task.kRange[0]}..${task.kRange[1]}]`;
  const onMainThread = (): Promise<Partial<DogFurBake>> =>
    new Promise((resolve, reject) =>
      setTimeout(() => {
        try {
          resolve(bakeDogFurTask(task));
        } catch (err) {
          reject(err);
        }
      }, 0)
    );
  if (typeof Worker === 'undefined') return onMainThread();
  return new Promise((resolve, reject) => {
    let worker: Worker | undefined;
    let settled = false;
    const fallback = (reason: unknown): void => {
      if (settled) return;
      settled = true;
      worker?.terminate();
      console.warn(`Dog fur bake worker failed (${label}); baking on the main thread.`, reason);
      void onMainThread().then(resolve, reject);
    };
    try {
      worker = new Worker(new URL('./dogFur.worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      fallback(err);
      return;
    }
    worker.onmessage = (e: MessageEvent<Partial<DogFurBake> | { error: string }>) => {
      if ('error' in e.data) {
        fallback(e.data.error);
        return;
      }
      settled = true;
      worker?.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      fallback(e.message);
    };
    worker.onmessageerror = (e) => fallback(e);
    worker.postMessage(task);
  });
}

// ---------------------------------------------------------------------------
// Dog assembly
// ---------------------------------------------------------------------------
/**
 * Build the dog. `fur` is the marching-cubes bake, normally started early with startDogFurBake()
 * so it runs in a worker while the rest of the scene is built.
 */
export async function createDog(
  fur: Promise<DogFurBake> | DogFurBake = bakeDogFur() as DogFurBake,
  butterflies?: readonly Flyer[],
  bird?: Bird
): Promise<DogController> {
  const root = new THREE.Group();
  root.name = 'CorgiTerrierPup';

  const skeleton = createDogSkeleton();
  const gait = createDogGaitEngine();
  let offerProvider: ((dogPos: THREE.Vector3) => XZ | null) | null = null;
  let napProvider: ((dogPos: THREE.Vector3) => XZ | null) | null = null;
  let preferFenceFn: (() => boolean) | null = null;
  const behavior = createDogBehavior(Math.random, {
    selfFetchAfter: SELF_FETCH_AFTER,
    offerSpot: (p) => offerProvider?.(p) ?? null,
    idleAfter: IDLE_AFTER,
    butterflies,
    bird,
    napSpot: (p) => napProvider?.(p) ?? null,
    preferFence: () => preferFenceFn?.() ?? false,
    expressive: true,
  });
  root.position.copy(behavior.position);
  root.rotation.y = behavior.yaw;

  const bodySkin: SkinBinding = { uniform: { value: skeleton.boneMatrices }, count: BODY_BONE_COUNT, key: 'body27' };
  const headSkin: SkinBinding = { uniform: { value: skeleton.headBoneMatrices }, count: HEAD_BONE_COUNT, key: 'head2' };

  const furTime = { value: 0 };
  const furShellCount = { value: FUR_SHELL_COUNT };
  const mouthShut = { value: 1 };
  const furredParts: FurredPart[] = [];
  const tuftTexture = createFurTuftTexture();
  const bodyDepth = createSkinnedDepthMaterial(bodySkin);
  const headDepth = createSkinnedDepthMaterial(headSkin);
  const bodyAo = createSkinnedNormalMaterial(bodySkin);
  const headAo = createSkinnedNormalMaterial(headSkin);

  // Model frame of the rig (skinned meshes live here; bone matrices are in this frame)
  const bodyRig = new THREE.Group();
  bodyRig.name = 'DogBodyRig';
  root.add(bodyRig);

  const harnessLayout = computeHarnessLayout();
  const { neckPoints, girthPoints, sternumPoints, neckFront, chestFwd } = harnessLayout;
  const strapPoints = [...neckPoints, ...girthPoints, ...sternumPoints];
  // Bake closures for the scruff cards (cheap); the meshes themselves come from the fur bake
  const specs = furPartSpecs(harnessLayout);
  const furBake = await fur;

  // --- BODY (torso, legs and tail in one GPU-skinned mesh) ---
  const bodyWeights: WeightFn = computeBodySkinWeights;
  const bodyBake = specs.body.bake;
  const bodyLods = furBake.body.map(furMeshGeometry);
  const bodyGeometry = bodyLods[0];
  furredParts.push(
    createFurredPart('DogBody', bodyLods, specs.body.cell, createFurSkinMaterial(bodySkin), createFurShellMaterial(furTime, furShellCount, bodySkin, BODY_FUR_FLOW, 180), createGuardHairMaterial(furTime, bodySkin, BODY_FUR_FLOW, 180), bodyRig, {
      weightFn: bodyWeights,
      depth: bodyDepth,
      ao: bodyAo,
    })
  );

  const bodyTuftMaterial = createTuftCardMaterial(tuftTexture, furTime, bodySkin);
  addTuftMesh(
    'DogBodyTufts',
    [
      ...buildBodyTuftCards().filter((c) => !cardNearPoints(c, strapPoints, STRAP_CLEARANCE)),
      ...buildTailTuftCards(),
      ...scatterScruffCards(bodyGeometry, bodyBake, 260, 811, { lenScale: [1.3, 2.1], width: 0.013, minFur: 0.012, lift: 0.15, avoid: strapPoints, lowDamp: true }),
    ],
    bodyTuftMaterial,
    bodyRig,
    bodyWeights
  );

  // Harness: the three straps merged into one skinned draw riding the thorax / neck and the shoulders under it
  const harnessMaterial = new THREE.MeshStandardMaterial({ map: createHarnessTexture(), roughness: 0.78, metalness: 0.0 });
  harnessMaterial.onBeforeCompile = (shader) => injectSkinning(shader, bodySkin, { position: true, normal: true });
  harnessMaterial.customProgramCacheKey = () => 'tj-dog-harness-skinned';
  const strapGeos = (
    [
      [neckPoints, true],
      [girthPoints, true],
      [sternumPoints, false],
    ] as Array<[THREE.Vector3[], boolean]>
  ).map(([points, closed]) => strapRibbon(bodySdf, points, closed, 0.018, 0.0038, 0.0028));
  const harnessGeo = mergeGeometries(strapGeos) ?? strapGeos[0];
  attachSkinAttributes(harnessGeo, (x, y, z) => computeBodySkinWeights(x, y, z, 'harness'));
  const harness = new THREE.Mesh(harnessGeo, harnessMaterial);
  harness.name = 'DogHarnessStrap';
  harness.customDepthMaterial = bodyDepth;
  harness.frustumCulled = false;
  harness.userData.aoMaterial = bodyAo;
  bodyRig.add(harness);

  // Copper-rose ID tag hanging from a D-ring at the front of the neck strap (IMG_3781); the
  // anchor rides the harness skinning, the pivot swings as a 2-DOF pendulum
  const tagAnchor = new THREE.Group();
  tagAnchor.matrixAutoUpdate = false;
  bodyRig.add(tagAnchor);
  const tagPivot = new THREE.Group();
  tagPivot.position.copy(neckFront).addScaledVector(chestFwd, 0.01).add(new THREE.Vector3(0.004, -0.004, 0));
  tagAnchor.add(tagPivot);
  const tagWeights = computeBodySkinWeights(tagPivot.position.x, tagPivot.position.y, tagPivot.position.z, 'harness');
  const chestUnderTag = castToSurface(bodySdf, [0.004, tagPivot.position.y - 0.022, 0], [0, 0, 1]);
  const tagRestZ = Math.max(0.004, chestUnderTag.z + 0.016 - tagPivot.position.z);
  const ringMaterial = new THREE.MeshStandardMaterial({ color: 0xb8b8bc, roughness: 0.3, metalness: 1.0 });
  const dRing = new THREE.Mesh(new THREE.TorusGeometry(0.0052, 0.0011, 8, 20), ringMaterial);
  dRing.position.set(0, -0.004, 0);
  tagPivot.add(dRing);
  const tagMaterial = new THREE.MeshStandardMaterial({ color: 0xc98f7c, roughness: 0.32, metalness: 0.85 });
  const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.002, 28), tagMaterial);
  tag.rotation.x = Math.PI / 2 - Math.atan2(tagRestZ, 0.019);
  tag.position.set(0, -0.019, tagRestZ);
  tagPivot.add(tag);

  // --- HEAD (skull + articulated lower jaw) ---
  const headPivot = new THREE.Group();
  headPivot.name = 'DogHeadPivot';
  headPivot.matrixAutoUpdate = false;
  bodyRig.add(headPivot);
  const headModel = new THREE.Group();
  headPivot.add(headModel);

  const headWeights: WeightFn = computeHeadSkinWeights;
  // The front of the lip line: no hair card may hang across it (white cards there read as fangs)
  const lipPoints: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const x = (i / 12 - 0.5) * 0.034;
    lipPoints.push(castToSurface(headSdfSolid, [x, MOUTH_SLIT_Y, 0.05], [0, 0, 1]));
  }
  const headBake = specs.head.bake;
  const headLods = furBake.head.map(furMeshGeometry);
  const headGeometry = headLods[0];
  furredParts.push(
    createFurredPart('DogHead', headLods, specs.head.cell, createFurSkinMaterial(headSkin, mouthShut), createFurShellMaterial(furTime, furShellCount, headSkin, HEAD_FUR_FLOW, 250), createGuardHairMaterial(furTime, headSkin, HEAD_FUR_FLOW, 250), headModel, {
      weightFn: headWeights,
      depth: headDepth,
      ao: headAo,
    })
  );
  addTuftMesh(
    'DogHeadTufts',
    [
      ...buildHeadTuftCards(),
      ...scatterScruffCards(headGeometry, headBake, 70, 1201, { lenScale: [1.3, 1.9], width: 0.011, minFur: 0.013, lift: 0.2 }),
    ].filter((c) => !cardNearPoints(c, lipPoints, 0.003)),
    createTuftCardMaterial(tuftTexture, furTime, headSkin),
    headModel,
    headWeights
  );

  // Small, dark, deep-set eyes half hidden under the brow fringe (IMG_2428)
  const eyeGeometry = new THREE.SphereGeometry(EYE_RADIUS, 28, 20);
  {
    const pos = eyeGeometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const fz = pos.getZ(i) / EYE_RADIUS;
      const angle = Math.acos(THREE.MathUtils.clamp(fz, -1, 1));
      // Warm brown iris with a darker limbal ring around a smaller pupil (IMG_2428)
      const pupil = smoothstep(0.42, 0.34, angle);
      const iris = smoothstep(0.95, 0.82, angle);
      const limbus = smoothstep(0.62, 0.9, angle) * iris;
      // (dark: in IMG_2428 the irises read almost black-brown, the pupil barely separate)
      const r = mix(mix(mix(0.025, 0.12, iris), 0.07, limbus), 0.012, pupil);
      const g = mix(mix(mix(0.022, 0.078, iris), 0.04, limbus), 0.01, pupil);
      const b = mix(mix(mix(0.02, 0.05, iris), 0.024, limbus), 0.01, pupil);
      colors[i * 3] = srgbToLinear(r);
      colors[i * 3 + 1] = srgbToLinear(g);
      colors[i * 3 + 2] = srgbToLinear(b);
    }
    eyeGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  const eyeMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0,
    // (a softer coat than a mirror: the full-strength one gave glassy doll eyes in 3/4 views)
    clearcoat: 0.18,
    clearcoatRoughness: 0.12,
  });
  const catchlightGeo = new THREE.SphereGeometry(EYE_RADIUS * 0.065, 10, 8);
  const catchlightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x6c7078, roughness: 0.2 });
  const eyes: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eyes.push(eye);
    eye.name = 'DogEye';
    eye.position.set(side * EYE_CENTER[0], EYE_CENTER[1], EYE_CENTER[2]);
    eye.rotation.y = side * 0.3;
    eye.position.z -= 0.0012;
    headModel.add(eye);
    const cl = new THREE.Mesh(catchlightGeo, catchlightMat);
    cl.position.set(0.0028, 0.0034, 0.0085).normalize().multiplyScalar(EYE_RADIUS * 0.99);
    eye.add(cl);
  }

  // Big glossy black pebbled nose
  const c = NOSE_CENTER;
  const noseGeometry = polygonizePlain(noseSdf, [-0.024, c[1] - 0.016, c[2] - 0.02], [0.024, c[1] + 0.016, c[2] + 0.016], 0.0009);
  const noseMaterial = new THREE.MeshStandardMaterial({ color: 0x141213, roughness: 0.4, metalness: 0, side: THREE.DoubleSide });
  noseMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNoseLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNoseLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNoseLocal;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec3 q = vNoseLocal * 3400.0;
  vec3 bump = vec3(sin(q.x + 2.3 * sin(q.y * 1.3)), sin(q.y + 1.7 * sin(q.z * 1.1)), sin(q.z + 2.1 * sin(q.x * 0.9)));
  normal = normalize(normal + bump * 0.045);
}`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Recesses in the leather get little reflected sky or direct light.
vec3 nose = vNoseLocal - vec3(${NOSE_CENTER.join(', ')});
vec2 nostril = vec2(abs(nose.x) - 0.0062, nose.y + 0.0021);
float cavity = (1.0 - smoothstep(0.0018, 0.0032, length(nostril))) * smoothstep(0.006, 0.008, nose.z);
outgoingLight *= 1.0 - 0.94 * cavity;
#include <opaque_fragment>`
      );
  };
  noseMaterial.customProgramCacheKey = () => 'tj-dog-nose';
  const nose = new THREE.Mesh(noseGeometry, noseMaterial);
  nose.name = 'DogNose';
  headModel.add(nose);

  // Lower-jaw pivot (follows the skinned jaw) carrying the tongue
  const jawPivot = new THREE.Group();
  jawPivot.position.set(JAW_HINGE[0], JAW_HINGE[1], JAW_HINGE[2]);
  headModel.add(jawPivot);
  const tongueMaterial = new THREE.MeshStandardMaterial({ color: 0xd9767f, roughness: 0.38 });
  const tongue = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.018, 6, 12), tongueMaterial);
  tongue.name = 'DogTongue';
  tongue.scale.set(1, 1, 0.38);
  tongue.position.set(0, MOUTH_SLIT_Y - JAW_HINGE[1] - 0.006, 0.062);
  tongue.rotation.x = 1.15;
  tongue.visible = false;
  jawPivot.add(tongue);

  // Ball socket between the jaws (the fetched ball locks to this transform)
  const ballSocket = new THREE.Object3D();
  ballSocket.name = 'DogBallSocket';
  ballSocket.position.set(BALL_SOCKET[0], BALL_SOCKET[1], BALL_SOCKET[2]);
  headModel.add(ballSocket);

  // --- EARS: long shaggy drop ears turned slightly forward to frame the face ---
  const earSkinMaterial = createFurSkinMaterial();
  const earShellMaterial = createFurShellMaterial(furTime, furShellCount, undefined, EAR_FUR_FLOW, 230);
  const earGuardMaterial = createGuardHairMaterial(furTime, undefined, EAR_FUR_FLOW, 230);
  const earTuftMaterial = createTuftCardMaterial(tuftTexture, furTime);
  const earPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2]);
    earPivot.rotation.y = -side * EAR_YAW;
    headModel.add(earPivot);
    const earId: DogFurPartId = side > 0 ? 'earL' : 'earR';
    const earBake = specs[earId].bake;
    const earLods = furBake[earId].map(furMeshGeometry);
    const earGeometry = earLods[0];
    furredParts.push(createFurredPart(side > 0 ? 'DogEarLeft' : 'DogEarRight', earLods, specs[earId].cell, earSkinMaterial, earShellMaterial, earGuardMaterial, earPivot));
    addTuftMesh(
      side > 0 ? 'DogEarLeftTufts' : 'DogEarRightTufts',
      [
        ...buildEarTuftCards(side),
        ...scatterScruffCards(earGeometry, earBake, 30, side > 0 ? 1301 : 1303, { lenScale: [1.3, 1.9], width: 0.012, minFur: 0.012, lift: 0.12 }),
      ],
      earTuftMaterial,
      earPivot
    );
    earPivots.push(earPivot);
  }
  const [rightEarPivot, leftEarPivot] = earPivots;

  // Lightweight invisible proxy for pointer raycasting / LOD distance; rides the loin bone
  const hitProxy = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.36, 0.62), new THREE.MeshBasicMaterial({ visible: false }));
  hitProxy.name = 'DogHitProxy';
  hitProxy.matrixAutoUpdate = false;
  hitProxy.userData.interactive = 'dog';
  const hitRest = new THREE.Matrix4().makeTranslation(0, 0.18, -0.03);
  bodyRig.add(hitProxy);

  root.traverse((obj) => {
    if (obj === hitProxy) return;
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
      if (!obj.userData.noAO) obj.castShadow = true;
      obj.receiveShadow = true;
    }
    obj.userData.interactive = 'dog';
  });

  // Fur shell LOD
  let maxShells = FUR_SHELL_COUNT;
  let minShells = 8;
  // Thin the groom below portrait size; draw a prefix of the same sample as the camera moves.
  let guardDensity = 1;
  const syncGuards = (): void => {
    for (const p of furredParts) {
      const count = Math.round(p.guardCount * guardDensity * Math.min(1, maxShells / 24));
      p.guards.visible = maxShells >= GUARD_MIN_SHELLS && count > 0;
      p.guards.geometry.instanceCount = count;
    }
  };
  const setShellCount = (n: number): void => {
    const count = Math.max(1, Math.min(FUR_SHELL_COUNT, Math.round(n)));
    if (count === furShellCount.value) return;
    furShellCount.value = count;
    for (const p of furredParts) p.shells.count = count;
  };
  const lodCenter = new THREE.Vector3();

  // --- Runtime wiring: behavior (where/what) -> gait (how) -> skeleton (bone matrices) ---
  let debugPose: DebugPoseName | null = null;
  const idleBall: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-1.35, 0.068, 4.33), vel: new THREE.Vector3() };
  const defaultCam = new THREE.Vector3(-0.3, 1.55, 11.8);
  const debugBase: GaitCommand = {
    speed: 0,
    yawRate: 0,
    sitWeight: 0,
    playBowWeight: 0,
    tippyTapWeight: 0,
    excitement: 0.6,
    headLookWorld: null,
    jawOpenRad: 0,
    pantAmount: 0,
  };
  let debugCmd: GaitCommand = { ...debugBase };
  const mouthPos = new THREE.Vector3();
  let fetchCb: DogFetchCallbacks | undefined;
  const behaviorCb = {
    onCatchBall: () => fetchCb?.onCatchBall(),
    onDropBall: (_p: THREE.Vector3, fwd: { x: number; z: number }) => {
      ballSocket.getWorldPosition(mouthPos);
      fetchCb?.onDropBall(mouthPos.clone(), fwd);
    },
    onStartJump: (spec: Parameters<typeof gait.startJump>[0]) => gait.startJump(spec),
    onStartTug: () => fetchCb?.onStartTug?.(),
    onEndTug: (won: boolean) => fetchCb?.onEndTug?.(won),
    onPounceLeaf: (id: number) => fetchCb?.onPounceLeaf?.(id),
    onSnap: (caught: boolean) => {
      if (!controller.onSnap) return;
      ballSocket.getWorldPosition(mouthPos);
      controller.onSnap(mouthPos, caught);
    },
    onBark: (intensity: number, pitch: number, muffled: boolean) => {
      if (!controller.onBark) return;
      ballSocket.getWorldPosition(mouthPos);
      controller.onBark(mouthPos, intensity, pitch, muffled);
    },
    onYawn: () => {
      if (!controller.onYawn) return;
      ballSocket.getWorldPosition(mouthPos);
      controller.onYawn(mouthPos);
    },
    onGrowl: (dur: number) => {
      if (!controller.onGrowl) return;
      ballSocket.getWorldPosition(mouthPos);
      controller.onGrowl(mouthPos, dur);
    },
    onScratch: (dur: number) => controller.onScratch?.(controller.getHeadPosition(mouthPos), dur),
    onRoll: (dur: number) => controller.onRoll?.(hitProxy.getWorldPosition(mouthPos), dur),
  };

  // Body pill for ball collisions (pelvis → neck, legs down to the ground) and door clearance
  const bodyPelvis = new THREE.Vector3();
  const bodyNeck = new THREE.Vector3();
  const bodyHead = new THREE.Vector3();
  const blockerPrevMid = new THREE.Vector3();
  let blockerHasPrev = false;
  const shadowPoint = new THREE.Vector3();
  const ballBlocker: BallBlocker = { ax: 0, az: 0, bx: 0, bz: 0, radius: 0.085, minY: 0, maxY: 0, vx: 0, vz: 0 };
  const updateBallBlocker = (dt: number): void => {
    skeleton.getBoneWorldPos(BONE.PELVIS, bodyPelvis).applyMatrix4(bodyRig.matrixWorld);
    skeleton.getBoneWorldPos(BONE.NECK, bodyNeck).applyMatrix4(bodyRig.matrixWorld);
    skeleton.getBoneWorldPos(BONE.HEAD_ANCHOR, bodyHead).applyMatrix4(bodyRig.matrixWorld);
    ballBlocker.ax = bodyPelvis.x;
    ballBlocker.az = bodyPelvis.z;
    ballBlocker.bx = bodyNeck.x;
    ballBlocker.bz = bodyNeck.z;
    ballBlocker.minY = Math.min(bodyPelvis.y, bodyNeck.y) - 0.2;
    ballBlocker.maxY = Math.max(bodyPelvis.y, bodyNeck.y) + 0.09;
    const mx = (bodyPelvis.x + bodyNeck.x) / 2;
    const mz = (bodyPelvis.z + bodyNeck.z) / 2;
    if (blockerHasPrev && dt > 1e-4) {
      let vx = (mx - blockerPrevMid.x) / dt;
      let vz = (mz - blockerPrevMid.z) / dt;
      const sp = Math.hypot(vx, vz);
      if (!Number.isFinite(sp)) {
        vx = 0;
        vz = 0;
      } else if (sp > 6) {
        vx *= 6 / sp;
        vz *= 6 / sp;
      }
      ballBlocker.vx = vx;
      ballBlocker.vz = vz;
    }
    blockerPrevMid.set(mx, 0, mz);
    blockerHasPrev = true;
  };

  // Blinks (every few seconds, sometimes a double) and the contented squint while being stroked.
  // The eyes sit deep in their sockets, so flattening them reads as the lids closing.
  let blinkIn = 2 + Math.random() * 3;
  let blinkT = -1;
  let doubleBlink = false;
  /** Eyelids drooping shut as the pup dozes off (eased like the head going down). */
  let eyesShut = 0;
  let squeezeS = 0;
  const updateEyes = (dt: number, petW: number, sleepW: number, squeeze = 0): void => {
    eyesShut += (sleepW - eyesShut) * (1 - Math.exp(-(sleepW > eyesShut ? 0.9 : 6) * dt));
    // (screwed shut in a yawn, half shut in bliss while scratching)
    squeezeS += (squeeze - squeezeS) * (1 - Math.exp(-8 * dt));
    let lid = 1;
    if (blinkT >= 0) {
      blinkT += dt;
      const u = blinkT / 0.14;
      lid = u < 1 ? Math.abs(1 - 2 * u) : 1;
      if (u >= 1) {
        blinkT = doubleBlink ? 0 : -1;
        doubleBlink = false;
      }
    } else if ((blinkIn -= dt) <= 0) {
      blinkIn = 2.2 + Math.random() * 4.5;
      blinkT = 0;
      doubleBlink = Math.random() < 0.2;
    }
    const open = Math.max(0.08, Math.min(lid, 1 - 0.62 * petW, 1 - eyesShut, 1 - squeezeS));
    for (const e of eyes) e.scale.set(1, open, 1);
  };

  const prevGrounded = [true, true, true, true];
  let wasJumping = false;
  let wasSniffing = false;
  let wasLying = false;
  let wasShaking = false;
  let wasLapping = false;
  let lastDiag: ReturnType<typeof gait.update> | null = null;
  const rootVel = new THREE.Vector3();
  const contactA = new THREE.Vector3();
  const contactB = new THREE.Vector3();
  const footScratch = new THREE.Vector3();
  let lastCmd: GaitCommand | null = null;
  let coatWet = 0;
  let coatSnow = 0;

  const syncRig = (cmd: GaitCommand, dt: number, elapsed: number): void => {
    lastCmd = cmd;
    const diag = gait.update(dt, elapsed, behavior.position, behavior.yaw, cmd, skeleton);
    if (!debugPose) {
      for (let c = 0; c < 4; c++) {
        const down = diag.groundedFeet[c];
        if (down && !prevGrounded[c] && !diag.jumping && controller.onFootfall) {
          controller.onFootfall(footScratch.copy(diag.footWorldPos[c]), c === 0 || c === 2, cmd.speed);
        }
        prevGrounded[c] = down;
      }
      if (wasJumping && !gait.isJumping) controller.onLand?.(footScratch.copy(behavior.position));
    }
    wasJumping = gait.isJumping;
    if (!debugPose) {
      const sniffing = cmd.sniffing === true;
      if (sniffing && !wasSniffing && controller.onSniff) {
        controller.onSniff(footScratch.set(NOSE_CENTER[0], NOSE_CENTER[1], NOSE_CENTER[2]).applyMatrix4(headModel.matrixWorld));
      }
      wasSniffing = sniffing;
      const lying = (cmd.lieWeight ?? 0) > 0.5;
      if (lying && !wasLying && controller.onLieDown) controller.onLieDown(controller.getHeadPosition(footScratch));
      wasLying = lying;
      const shaking = (cmd.shakeWeight ?? 0) > 0.05;
      if (shaking && !wasShaking && controller.onShake) controller.onShake(hitProxy.getWorldPosition(footScratch));
      wasShaking = shaking;
      const lapping = (cmd.drinkWeight ?? 0) > 0.9 && (cmd.lap ?? 0) > 0.7;
      if (lapping && !wasLapping && controller.onLap) controller.onLap(ballSocket.getWorldPosition(footScratch));
      wasLapping = lapping;
    }
    updateEyes(dt, cmd.petWeight ?? 0, debugPose === 'sleep' ? 1 : cmd.sleepWeight ?? 0, Math.max(0.9 * (cmd.yawnWeight ?? 0), 0.55 * (cmd.scratchWeight ?? 0)));
    lastDiag = diag;
    if (dt > 1e-5) {
      const a = 1 - Math.exp(-10 * dt);
      rootVel.x += ((behavior.position.x - root.position.x) / dt - rootVel.x) * a;
      rootVel.z += ((behavior.position.z - root.position.z) / dt - rootVel.z) * a;
    }
    root.position.copy(behavior.position);
    root.rotation.y = behavior.yaw;
    headPivot.matrix.copy(skeleton.worldMat[BONE.HEAD_ANCHOR]);
    const jm = skeleton.headBoneMatrices[1].elements;
    jawPivot.rotation.x = Math.atan2(jm[6], jm[5]);
    mouthShut.value = 1 - smoothstep(0.03, 0.16, jawPivot.rotation.x);
    leftEarPivot.rotation.set(diag.earRotL.x, -EAR_YAW, diag.earRotL.z + EAR_FLARE);
    rightEarPivot.rotation.set(diag.earRotR.x, EAR_YAW, diag.earRotR.z - EAR_FLARE);
    blendBoneMatrices(skeleton.boneMatrices, tagWeights, tagAnchor.matrix);
    tagPivot.rotation.set(diag.tagRot.x, 0, diag.tagRot.z);
    // (curled up at the tip in a yawn)
    const yawn = cmd.yawnWeight ?? 0;
    const lap = cmd.lap ?? 0;
    tongue.visible = (cmd.pantAmount > 0.12 || yawn > 0.25 || lap > 0.08) && !behavior.carryingBall && !behavior.tuggingBall;
    tongue.rotation.x = 1.15 - 0.55 * yawn + 0.35 * lap;
    tongue.position.z = 0.062 + 0.004 * yawn + 0.016 * lap;
    hitProxy.matrix.multiplyMatrices(skeleton.boneMatrices[BONE.LUMBAR], hitRest);
    root.updateMatrixWorld(true);
    updateBallBlocker(dt);
  };

  const controller: DogController = {
    group: root,
    hitTarget: hitProxy,
    call(spot) {
      return !debugPose && behavior.call(spot);
    },
    triggerHappy() {
      behavior.triggerHappy();
    },
    setSteppedAside(aside: boolean) {
      behavior.setDoorsOpen(aside);
    },
    setDoorSwing(amount: number) {
      behavior.setDoorSwing(amount);
    },
    get holdsDoors() {
      return behavior.holdsDoors;
    },
    inDoorSweep() {
      const m = 0.16;
      return pointInDoorSweep(bodyPelvis.x, bodyPelvis.z, m) || pointInDoorSweep(bodyNeck.x, bodyNeck.z, m) || pointInDoorSweep(bodyHead.x, bodyHead.z, m);
    },
    ballBlocker,
    setMaxFurShells(count: number) {
      maxShells = THREE.MathUtils.clamp(Math.round(count), 4, FUR_SHELL_COUNT);
      minShells = THREE.MathUtils.clamp(Math.round(maxShells * FUR_SHELL_MIN_FRACTION), 4, 8);
      setShellCount(Math.min(furShellCount.value, maxShells));
      syncGuards();
    },
    updateLod(camera: THREE.PerspectiveCamera, viewportHeightPx: number) {
      hitProxy.getWorldPosition(lodCenter);
      const dist = Math.max(0.05, lodCenter.distanceTo(camera.position) - 0.2);
      const pxPerMeter = viewportHeightPx / (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) / camera.zoom);
      const wanted = Math.ceil((FUR_LOD_LENGTH * pxPerMeter) / FUR_LOD_PX_PER_SHELL);
      setShellCount(THREE.MathUtils.clamp(wanted, minShells, maxShells));
      // Coarse meshes once their lattice spacing is well under 2 px on screen (with hysteresis)
      for (const p of furredParts) {
        const px = p.coarseCell * pxPerMeter;
        const coarse = p.usingCoarse ? px < FUR_COARSE_PX * 1.2 : px < FUR_COARSE_PX;
        if (coarse !== p.usingCoarse) {
          p.usingCoarse = coarse;
          const g = coarse ? p.coarse : p.fine;
          p.skin.geometry = g;
          p.shells.geometry = g;
        }
      }
      guardDensity = smoothstep(220, 1000, pxPerMeter);
      syncGuards();
    },
    get furShellCount() {
      return furShellCount.value;
    },
    get behaviorState() {
      return behavior.state;
    },
    get carryingBall() {
      return behavior.carryingBall;
    },
    get tuggingBall() {
      return behavior.tuggingBall;
    },
    onBallDragStart(ballPos: THREE.Vector3) {
      behavior.onBallDragStart(ballPos);
    },
    onBallReleased(ballPos: THREE.Vector3) {
      behavior.onBallReleased(ballPos);
    },
    onBallDragCancelled() {
      behavior.onBallDragCancelled();
    },
    getMouthBallTransform(outPos: THREE.Vector3, outQuat: THREE.Quaternion) {
      ballSocket.getWorldPosition(outPos);
      ballSocket.getWorldQuaternion(outQuat);
    },
    setDebugPose(pose: DebugPoseName | null, speed?: number, phase?: number) {
      debugPose = pose;
      if (pose) gait.forceDebugPose(pose, speed, phase);
      else gait.clearDebugPose();
    },
    get canPet() {
      return !debugPose && behavior.canPet;
    },
    setPetting(pet: PetInput | null) {
      behavior.setPetting(pet);
    },
    setAttention(point: THREE.Vector3 | null) {
      behavior.setAttention(point);
    },
    setOfferSpotProvider(fn) {
      offerProvider = fn;
    },
    setNapSpotProvider(fn) {
      napProvider = fn;
    },
    setPreferFence(fn) {
      preferFenceFn = fn;
    },
    setIdleActivities(on: boolean) {
      behavior.setIdleActivities(on);
    },
    get activity() {
      return behavior.activity;
    },
    setLeaf(leaf: LeafSnapshot | null) {
      behavior.setLeaf(leaf);
    },
    startActivity(kind: IdleActivityKind) {
      return !debugPose && behavior.startActivity(kind);
    },
    setSnowing(on: boolean) {
      behavior.setSnowing(on);
    },
    get snowFlake() {
      return behavior.snowFlake;
    },
    setRaining(on: boolean) {
      behavior.setRaining(on);
    },
    setCoatWet(wet: number) {
      coatWet = wet;
      behavior.setCoatWet(Math.max(coatWet, snowAsWet(coatSnow)));
    },
    setCoatSnow(snow: number) {
      coatSnow = snow;
      behavior.setCoatWet(Math.max(coatWet, snowAsWet(coatSnow)));
    },
    get shakeAmount() {
      return lastCmd?.shakeWeight ?? 0;
    },
    headAttachment: headModel,
    forEachGroundContact(fn: GroundContactFn, snow = false) {
      const diag = lastDiag;
      if (!diag || debugPose) return;
      const sp = Math.hypot(rootVel.x, rootVel.z);
      const dx = sp > 0.15 ? rootVel.x / sp : 0;
      const dz = sp > 0.15 ? rootVel.z / sp : 0;
      // Paws: a planted paw presses its patch flat; running paws push the blades along. In snow,
      // each paw leaves its own print (a little longer than wide, along the body), on any surface.
      for (let c = 0; c < 4; c++) {
        if (!diag.groundedFeet[c]) continue;
        const p = diag.footWorldPos[c];
        const g = getYardSurface(p.x, p.z);
        if (p.y > g.y + 0.03) continue;
        if (snow) {
          fn(p.x, p.z, 0.022, 0.03, behavior.yaw, 30, dx, dz);
          continue;
        }
        // (only the lawn has grass to press)
        if (g.surface !== 'lawn') continue;
        fn(p.x, p.z, 0.065, 0.065, 0, 9, dx, dz);
      }
      const cmd = lastCmd;
      if (!cmd) return;
      // Lying: the body flattens an oval nest; sitting: the rump presses a smaller patch
      const lie = gait.poseWeight > 0.3 ? cmd.lieWeight ?? 0 : 0;
      const sit = gait.poseWeight > 0.6 ? cmd.sitWeight : 0;
      if (lie > 0.5 || sit > 0.5) {
        skeleton.getBoneWorldPos(BONE.PELVIS, contactA).applyMatrix4(bodyRig.matrixWorld);
        skeleton.getBoneWorldPos(BONE.THORAX, contactB).applyMatrix4(bodyRig.matrixWorld);
        const g = getYardSurface(contactA.x, contactA.z);
        if ((!snow && g.surface !== 'lawn') || contactA.y > g.y + 0.25) return;
        const yaw = behavior.yaw;
        if (lie > 0.5) fn((contactA.x + contactB.x) / 2, (contactA.z + contactB.z) / 2, 0.17, 0.3, yaw, 3, 0, 0);
        else fn(contactA.x, contactA.z, 0.08, 0.09, yaw, 3, 0, 0);
      }
    },
    getHeadPosition(out: THREE.Vector3) {
      return out.set(0, EYE_CENTER[1], EYE_CENTER[2]).applyMatrix4(headModel.matrixWorld);
    },
    getNose(out: THREE.Vector3, dir: THREE.Vector3) {
      out.set(NOSE_CENTER[0], NOSE_CENTER[1], NOSE_CENTER[2]).applyMatrix4(headModel.matrixWorld);
      dir.set(0, 0, 1).transformDirection(headModel.matrixWorld);
    },
    castRoomShadow() {
      // Radii are the coat's, not the bones'
      const cone = (i: number, end: 0 | 1, bone: number, radius: number): void => {
        skeleton.getBoneWorldPos(bone, shadowPoint).applyMatrix4(bodyRig.matrixWorld);
        setRoomBlocker(i, end, shadowPoint.x, shadowPoint.y, shadowPoint.z, radius);
      };
      cone(0, 0, BONE.PELVIS, 0.085);
      cone(0, 1, BONE.NECK, 0.08);
      cone(1, 0, BONE.NECK, 0.07);
      controller.getHeadPosition(shadowPoint);
      setRoomBlocker(1, 1, shadowPoint.x, shadowPoint.y, shadowPoint.z, 0.07);
      cone(2, 0, BONE.TAIL0, 0.03);
      cone(2, 1, BONE.TAIL3, 0.035);
      LEG_CHAINS.forEach((leg, i) => {
        cone(3 + i, 0, leg.bones[1], leg.hind ? 0.04 : 0.034);
        cone(3 + i, 1, leg.bones[3], 0.024);
      });
      boundPupBlockers();
    },
    get pantAmount() {
      return lastCmd && !behavior.carryingBall && !behavior.tuggingBall ? lastCmd.pantAmount : 0;
    },
    get speed() {
      return lastCmd?.speed ?? 0;
    },
    onFootfall: null,
    onLand: null,
    onSniff: null,
    onLieDown: null,
    onSnap: null,
    onShake: null,
    onBark: null,
    onYawn: null,
    onGrowl: null,
    onScratch: null,
    onLap: null,
    onRoll: null,
    get expression() {
      return debugPose ? '' : behavior.expression;
    },
    express(kind: ExpressionKind) {
      return !debugPose && behavior.express(kind);
    },
    setDebugCommand(fields: Partial<GaitCommand> | null) {
      debugCmd = { ...debugBase, ...(fields ?? {}) };
    },
    get lastCommand() {
      return lastCmd;
    },
    update(dt: number, elapsed: number, ball?: BallSnapshot, cameraPos?: THREE.Vector3, cb?: DogFetchCallbacks) {
      furTime.value = elapsed;
      fetchCb = cb;
      let cmd: GaitCommand;
      if (debugPose) {
        cmd = debugCmd;
      } else {
        cmd = behavior.update(dt, elapsed, ball ?? idleBall, gait.isJumping, cameraPos ?? defaultCam, behaviorCb, gait.poseWeight);
      }
      gait.setShedFooting(!debugPose && behavior.shedFooting);
      syncRig(cmd, dt, elapsed);
    },
  };

  // Settle the springs / sit blend so the very first frame shows the familiar seated pup
  gait.resetFeetToWorld(behavior.position, behavior.yaw);
  for (let i = 0; i < 40; i++) {
    const cmd = behavior.update(0.05, i * 0.05, idleBall, gait.isJumping, defaultCam, behaviorCb, gait.poseWeight);
    syncRig(cmd, 0.05, i * 0.05);
  }
  return controller;
}
