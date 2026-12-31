// Biomechanical canine gait engine for the corgi/terrier rig.
//
// - Continuous gait oscillator (walk / trot / canter / rotary gallop) after Hildebrand-style
//   footfall diagrams, with Froude-scaled stride frequencies for a 0.245 m dog, duty factors,
//   inside-lead switching, lumbar flexion/extension and suspension bounce.
// - World-space stance foot locking (no foot sliding) + cycloid swing arcs to predicted landings.
// - Analytic leg IK (forelimb with scapula slide + carpal fold, digitigrade hindlimb with the
//   metatarsus following leg extension) from dogSkeleton.solveLeg.
// - 4-phase ballistic jumps, sit / play-bow / tippy-tap pose blending, head look-at, jaw/pant,
//   and spring-damped tail / ear / ID-tag secondary motion.
//
// Leg arrays are always ordered like the footfall offsets: [LH, LF, RH, RF].

import * as THREE from 'three';
import {
  BONE,
  BODY_BONES,
  FORELIMB_LENGTHS,
  HINDLIMB_LENGTHS,
  LEG_CHAINS,
  createLiePose,
  createPlayBowPose,
  createSitPose,
  createStandPose,
  createDogSkeleton,
  applyPoseToSkeleton,
  aimScapula,
  hindDistalDir,
  solveLeg,
  restLocalOffset,
  type DogPose,
  type DogSkeletonRuntime,
  type LegSolveSpec,
} from './dogSkeleton.ts';
import { SHED } from './dimensions.ts';
import { getShedSurface, getYardSurface, LOW_STEP, placePawInShed, STEP_POS, TOP_STEP } from './yard.ts';
import { clamp, clamp01, lerp, smoothstep, wrapAngle } from './mathUtil.ts';

export { solveTwoBoneIK } from './dogSkeleton.ts';

export type GaitName = 'idle' | 'walk' | 'trot' | 'canter' | 'gallop';

export interface GaitCommand {
  speed: number;
  yawRate: number;
  sitWeight: number;
  playBowWeight: number;
  tippyTapWeight: number;
  excitement: number;
  headLookWorld: THREE.Vector3 | null;
  jawOpenRad: number;
  pantAmount: number;
  /** Being stroked 0..1: the ears relax back and the head leans into the hand. */
  petWeight?: number;
  /** Scratch-reflex kick 0..1 of one hind leg while standing still or sitting. */
  kickWeight?: number;
  /** Which hind leg kicks: +1 the dog's left, -1 its right. */
  kickSide?: number;
  /** Extra head roll (rad), e.g. leaning into a hand. */
  headTilt?: number;
  /** Lying down (sphinx) 0..1: a third pose next to the sit and the play bow. */
  lieWeight?: number;
  /** Asleep 0..1 (while lying): head down on the forepaws, slow deep breaths, tail still. */
  sleepWeight?: number;
  /** Nose to the ground 0..1 (standing or walking slowly). */
  sniffWeight?: number;
  /** A burst of sniffs right now (quick little nose bobs). */
  sniffing?: boolean;
  /** Shaking the snow off 0..1 (standing still): a roll that runs from the head back to the tail. */
  shakeWeight?: number;
  /**
   * Lunging at the ball 0..1 (standing or on the run): the front end dives, the neck stretches
   * forward and down and the head reaches for the ground ahead of the fore paws. Fast to dive,
   * slower to come back up.
   */
  lungeWeight?: number;
  /**
   * A bark 0..1 (a ~0.2 s pulse shaped by the behaviour): the jaw pops open, the neck jerks up and
   * forward, the chest pushes and the front end bounces, the ears flare.
   */
  barkWeight?: number;
  /** How hard the current bark is 0..1 (default 0.7). */
  barkIntensity?: number;
  /** Ears pricked forward and up (alert, curious) 0..1. */
  earPerk?: number;
  /** Ears swept back (happy, excited) 0..1. */
  earBack?: number;
  /** Ears relaxed, hanging wide (drowsy, calm) 0..1. */
  earRelax?: number;
  /** Left / right ear difference -1..1: + perks the dog's left ear and lets its right one fall back. */
  earAsym?: number;
  /** Quick twitch of one ear 0..1 (a short pulse). */
  earFlickL?: number;
  earFlickR?: number;
  /** Seated ear-scratch 0..1: one hind paw paddles up at the ear, the head tips toward it. */
  scratchWeight?: number;
  /** Which hind paw scratches: +1 the dog's left, -1 its right. */
  scratchSide?: number;
  /** Nose lifted into the breeze 0..1 (air-scenting); `sniffing` adds little nose bobs. */
  airScentWeight?: number;
  /** A yawn 0..1: the jaw opens wide and slow, the head tips back. */
  yawnWeight?: number;
  /** Dream twitch 0..1 (a short pulse) of `twitchPart`: 0–3 that paw ([LH, LF, RH, RF]), 4 the left ear, 5 the right ear, 6 the tail, 7 the paws paddling. */
  twitchWeight?: number;
  twitchPart?: number;
  /** Terrier prey-shake of the head 0..1 (shaking the caught ball from side to side). */
  headShakeWeight?: number;
  /** Stalking crouch 0..1: body low, chest down, neck out, tail low and still. */
  stalkWeight?: number;
  /** Tail held still 0..1 (listening). */
  tailStill?: number;
  /** Drinking 0..1: standing, the chest dipped and the muzzle just over a bowl on the floor. */
  drinkWeight?: number;
  /** The current lap 0..1 (tongue out and down, back in), while drinking. */
  lap?: number;
  /** Long stretch, front half 0..1 (on top of the play bow): fore legs out, chest down, rump back. */
  stretchFore?: number;
  /** Long stretch, back half 0..1 (standing): the body slides forward over the paws, the loin hollows and the hind legs trail out one after the other. */
  stretchHind?: number;
  /** Rolled over 0..1 (from lying): 0.5 on his side, 1 flat on his back with the legs in the air. */
  rollWeight?: number;
  /** Which way: +1 over his right shoulder, -1 over his left. */
  rollSide?: number;
  /** Wriggling on his back 0..1: the spine snakes, the legs paddle. */
  wriggleWeight?: number;
}

export interface JumpSpec {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Absolute world height of the arc's apex (m). */
  apexHeight: number;
  duration: number;
  /** Return climb only: heading at contact on the next tread (radians). */
  stairYaw?: number;
}

type Quad<T> = [T, T, T, T];

export interface GaitDiagnostics {
  gait: GaitName;
  phase: number;
  dutyFactor: number;
  strideFreq: number;
  footOffsets: Quad<number>;
  leadSide: -1 | 1;
  jumping: boolean;
  groundedFeet: Quad<boolean>;
  footWorldPos: Quad<THREE.Vector3>;
  earRotL: { x: number; z: number };
  earRotR: { x: number; z: number };
  tagRot: { x: number; z: number };
}

export type DebugPoseName = 'sit' | 'stand' | 'playBow' | 'lie' | 'sleep' | 'sniff' | 'walk' | 'trot' | 'canter' | 'gallop' | 'jump';

export interface DogGaitEngine {
  startJump(spec: JumpSpec): void;
  readonly isJumping: boolean;
  /** Current (smoothed) sit / play-bow / lying weight, 0..1: the body is folded into a pose. */
  readonly poseWeight: number;
  resetFeetToWorld(rootPos: THREE.Vector3, rootYaw: number): void;
  /**
   * Footing for the walk between the top step and the room (off by default; nothing uses it yet):
   * paws land on the tread, sill, planks and mat instead of the yard's solid shed. Only while on
   * that walk with the doors fully open, with every leg of it cleared by `canWalkInShed`. Cross at
   * ~0.3 m/s: any faster, the short legs run out of reach over the 44 mm sill.
   */
  setShedFooting(on: boolean): void;
  forceDebugPose(pose: DebugPoseName, speed?: number, phase?: number): void;
  clearDebugPose(): void;
  update(dt: number, elapsed: number, rootPos: THREE.Vector3, rootYaw: number, cmd: GaitCommand, skel: DogSkeletonRuntime): GaitDiagnostics;
}

// ---------------------------------------------------------------------------
// Gait table (speeds tuned for a 0.245 m chondrodystrophic dog)
// ---------------------------------------------------------------------------
const WALK_OFFSETS: Quad<number> = [0.0, 0.25, 0.5, 0.75];
const TROT_OFFSETS: Quad<number> = [0.0, 0.52, 0.5, 0.02];
const CANTER_RIGHT: Quad<number> = [0.0, 0.28, 0.28, 0.58];
const GALLOP_RIGHT: Quad<number> = [0.0, 0.62, 0.14, 0.48];

function mirrorLead(o: Quad<number>): Quad<number> {
  // Swap left/right legs: [LH, LF, RH, RF] -> [RH, RF, LH, LF]
  return [o[2], o[3], o[0], o[1]];
}

const CANTER_LEFT = mirrorLead(CANTER_RIGHT);
const GALLOP_LEFT = mirrorLead(GALLOP_RIGHT);

function fin(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function finite3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function frac(v: number): number {
  return v - Math.floor(v);
}

interface Regime {
  v0: number;
  v1: number;
  f0: number;
  f1: number;
  d0: number;
  d1: number;
  spine0: number;
  spine1: number;
  bounce0: number;
  bounce1: number;
  lift0: number;
  lift1: number;
}

const REGIMES: Record<Exclude<GaitName, 'idle'>, Regime> = {
  walk: { v0: 0.15, v1: 0.85, f0: 1.7, f1: 2.5, d0: 0.68, d1: 0.57, spine0: 0.02, spine1: 0.035, bounce0: 0.003, bounce1: 0.005, lift0: 0.026, lift1: 0.034 },
  trot: { v0: 0.85, v1: 2.15, f0: 2.5, f1: 3.6, d0: 0.55, d1: 0.4, spine0: 0.04, spine1: 0.06, bounce0: 0.008, bounce1: 0.014, lift0: 0.038, lift1: 0.05 },
  canter: { v0: 2.15, v1: 3.05, f0: 3.6, f1: 4.0, d0: 0.4, d1: 0.31, spine0: 0.16, spine1: 0.26, bounce0: 0.016, bounce1: 0.022, lift0: 0.05, lift1: 0.056 },
  gallop: { v0: 3.05, v1: 4.7, f0: 4.0, f1: 4.8, d0: 0.31, d1: 0.22, spine0: 0.32, spine1: 0.42, bounce0: 0.022, bounce1: 0.03, lift0: 0.056, lift1: 0.064 },
};

function regimeValues(r: Regime, speed: number): { f: number; d: number; spine: number; bounce: number; lift: number } {
  const t = clamp01((speed - r.v0) / (r.v1 - r.v0));
  return { f: lerp(r.f0, r.f1, t), d: lerp(r.d0, r.d1, t), spine: lerp(r.spine0, r.spine1, t), bounce: lerp(r.bounce0, r.bounce1, t), lift: lerp(r.lift0, r.lift1, t) };
}

/**
 * Gait parameters for a ground speed. Continuous scalars (frequency, duty factor, spine flex,
 * bounce, paw lift) are piecewise-linear across the regime table; footfall offsets are the
 * regime's diagram (the engine smooths offset changes over time).
 */
export function computeGaitParameters(
  speed: number,
  leadSide: -1 | 1
): { gait: GaitName; strideFreq: number; dutyFactor: number; offsets: Readonly<Quad<number>>; spineFlexAmp: number; bounceAmp: number; pawLift: number } {
  const v = Math.max(0, fin(speed));
  let gait: GaitName;
  let offsets: Readonly<Quad<number>>;
  let r: Regime;
  if (v < REGIMES.walk.v0) {
    gait = 'idle';
    r = REGIMES.walk;
    offsets = WALK_OFFSETS;
  } else if (v < REGIMES.walk.v1) {
    gait = 'walk';
    r = REGIMES.walk;
    offsets = WALK_OFFSETS;
  } else if (v < REGIMES.trot.v1) {
    gait = 'trot';
    r = REGIMES.trot;
    offsets = TROT_OFFSETS;
  } else if (v < REGIMES.canter.v1) {
    gait = 'canter';
    r = REGIMES.canter;
    offsets = leadSide === 1 ? CANTER_RIGHT : CANTER_LEFT;
  } else {
    gait = 'gallop';
    r = REGIMES.gallop;
    offsets = leadSide === 1 ? GALLOP_RIGHT : GALLOP_LEFT;
  }
  const p = regimeValues(r, v);
  return { gait, strideFreq: p.f, dutyFactor: gait === 'idle' ? 1 : p.d, offsets, spineFlexAmp: p.spine, bounceAmp: p.bounce, pawLift: p.lift };
}

// ---------------------------------------------------------------------------
// Second-order spring helper (sub-stepped so dt = 0.05 is unconditionally stable)
// ---------------------------------------------------------------------------
interface Spring {
  x: number;
  v: number;
}

function stepSpring(s: Spring, target: number, freqHz: number, damping: number, dt: number, force = 0, lo = -2, hi = 2): void {
  const w = Math.PI * 2 * freqHz;
  const k = w * w;
  const c = 2 * damping * w;
  let remaining = dt;
  while (remaining > 1e-6) {
    const h = Math.min(0.016, remaining);
    remaining -= h;
    const a = k * (target - s.x) - c * s.v + force;
    s.v += a * h;
    s.x += s.v * h;
    if (!Number.isFinite(s.x) || !Number.isFinite(s.v)) {
      s.x = target;
      s.v = 0;
    }
    if (s.x < lo) {
      s.x = lo;
      if (s.v < 0) s.v = 0;
    } else if (s.x > hi) {
      s.x = hi;
      if (s.v > 0) s.v = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
const PAW_Y = 0.012;
/** On the shed walk: how far into a swing a paw commits to its landing spot (tread, sill or floor). */
const SHED_COMMIT = 0.35;
/** Paw lift of each end relative to the regime's: hind paws skim, fore paws clear them. */
const LIFT_HIND = 0.66;
const LIFT_FORE = 0.9;
/** Longest stance sweep (m) the short legs can hold without over-reaching. */
const MAX_STANCE_SWEEP_FORE = 0.195;
const MAX_STANCE_SWEEP_HIND = 0.195;
const FORE_REACH = FORELIMB_LENGTHS[0] + FORELIMB_LENGTHS[1] + FORELIMB_LENGTHS[2];
const HIND_REACH = HINDLIMB_LENGTHS[0] + HINDLIMB_LENGTHS[1] + HINDLIMB_LENGTHS[2];
const TORSO_BONES = [BONE.PELVIS, BONE.LUMBAR, BONE.THORAX, BONE.NECK, BONE.HEAD_ANCHOR, BONE.TAIL0, BONE.TAIL1, BONE.TAIL2, BONE.TAIL3] as const;
const DEFAULT_DEBUG_SPEED: Record<string, number> = { walk: 0.6, trot: 1.5, canter: 2.6, gallop: 4.0 };
/**
 * Turning on the spot counts as moving at |yaw rate| × this radius (m) for the stride cycle, so the
 * paws step around with the body instead of staying planted while it pivots over them. Set a bit
 * larger than the paws' real radius (~0.17 m) so stepping starts at ~0.4 rad/s.
 */
const TURN_STEP_RADIUS = 0.3;
// Sniffing / sleeping head carriage (rad, m), on top of the stand / lying pose: nose ~4 cm off the
// ground just ahead of the fore paws, or the chin resting on the paws
const SNIFF_THORAX = 0.28;
const SNIFF_NECK_DROP = 0.07;
const SNIFF_NECK = 1.15;
const SNIFF_HEAD = -0.2;
// Lunge: the chest dives and the base of the neck reaches forward, the whole body dips, and the
// head tips back against the neck so the open mouth, not the nose, meets the ball (~5 cm off the
// ground, ~0.3 m ahead of the root: clear of the chest's ball-blocker capsule)
const LUNGE_THORAX = 0.55;
const LUNGE_NECK_DROP = 0.04;
const LUNGE_NECK_FWD = 0.08;
const LUNGE_NECK = 0.2;
const LUNGE_HEAD = -0.25;
const LUNGE_DIP = 0.022;
const SLEEP_THORAX = 0.12;
const SLEEP_NECK = 0.95;
const SLEEP_HEAD = 0.38;
/** Shake-off: roll frequency (Hz) and, head to tail, each bone's roll amplitude (rad) and lag (rad). */
const SHAKE_HZ = 4.6;
const SHAKE_ROLL: ReadonlyArray<readonly [number, number, number]> = [
  [BONE.HEAD_ANCHOR, 0.5, 0],
  [BONE.NECK, 0.26, 0.45],
  [BONE.THORAX, 0.3, 0.95],
  [BONE.LUMBAR, 0.2, 1.5],
  [BONE.PELVIS, 0.1, 2.1],
];
/** Fastest a planted paw shuffles over to its sit / play-bow spot (m/s). */
const POSE_GLIDE_SPEED = 0.3;
/**
 * Tail wag rate (Hz) from calm to excited. A happy dog wags ~3–4 times a second; faster reads as a
 * buzz. (It was 1.6 → 7.5 Hz.)
 */
export const WAG_HZ_CALM = 1.25;
export const WAG_HZ_EXCITED = 3.8;
/** Pelvis yaw / roll (rad) of the excited whole-rump wiggle that rides on a fast wag. */
const WIGGLE_YAW = 0.075;
const WIGGLE_ROLL = 0.04;
/** Lean (rad of body pitch) per m/s² of forward acceleration, and its limits. */
const LEAN_PER_ACCEL = 0.014;
const LEAN_MAX_LAUNCH = 0.09;
const LEAN_MAX_BRAKE = 0.1;
/** Pelvis to withers (m, along the body): braking pitches the body about the withers. */
const SHOULDER_ARM = 0.22;
/** Pelvis (and shoulder-girdle) yaw toward the reaching leg (rad) at a walk and at a trot. */
const GIRDLE_YAW_WALK = 0.085;
const GIRDLE_YAW_TROT = 0.05;
/** Hip / shoulder roll (rad): the side bearing the weight rides high, the swinging side drops. */
const GIRDLE_ROLL_WALK = 0.045;
const GIRDLE_ROLL_TROT = 0.03;
/** Walk: each end of the trunk vaults over its supporting leg (m), the two ends in turn. */
const VAULT = 0.003;
/** Walking he carries himself a touch lower than he stands (m), so the legs have reach to spare. */
const WALK_DIP = 0.006;
/** Spine curve into a turn (rad per rad/s of yaw rate, and its limit), spread from the loin to the neck. */
const TURN_CURVE = 0.075;
const TURN_CURVE_MAX = 0.26;
/** Neck reach (rad): how far the head comes forward and down off its standing carriage at a walk / trot. */
const NECK_WALK = 0.26;
const NECK_TROT = 0.3;
/** Walk / trot lateral weight shift toward the supporting paws (m). */
const WEIGHT_SHIFT_X = 0.009;
/** Gallop whole-body pitch oscillation (rad): nose up off the hind push-off, down over the fore stance. */
const GALLOP_BODY_PITCH = 0.055;
/** Fore paw swing: forward reach (m) ahead of the landing spot in late swing, then retraction onto it. */
const FORE_REACH_OVERSHOOT = 0.022;
// Bark: neck jerk up (rad), neck base thrust forward (m), chest lift (rad) and push back (m), jaw pop (rad)
const BARK_NECK = 0.13;
const BARK_NECK_FWD = 0.012;
const BARK_THORAX = 0.045;
const BARK_CHEST_BACK = 0.006;
const BARK_JAW_MIN = 0.4;
const BARK_JAW_MAX = 0.56;
/** Seated ear-scratch: paddle rate (Hz) and the hind paw's reach up / forward / out (m) from its posed spot. */
const SCRATCH_HZ = 5.5;
const SCRATCH_UP = 0.19;
const SCRATCH_FWD = 0.07;
const SCRATCH_OUT = 0.045;
/** Terrier prey-shake of the head: rate (Hz) and head yaw (rad). */
const PREY_SHAKE_HZ = 7.2;
const PREY_SHAKE_YAW = 0.42;
/** Stalking crouch: how far the body sinks (m) and the chest tips down (rad). */
const STALK_DIP = 0.03;
const STALK_THORAX = 0.16;

/** Drinking carriage: the nose ~5 cm off the floor, ~0.24 m ahead of the root. */
const DRINK_THORAX = 0.26;
const DRINK_NECK_DROP = 0.078;
const DRINK_NECK_FWD = 0.05;
const DRINK_NECK = 1.0;
const DRINK_HEAD = -0.32;
/** Height of the trunk's axis (m) lying on the belly, and how far it sinks lying on the back. */
const ROLL_AXIS = 0.094;
const ROLL_SINK = 0.004;
/** How far over to the side a roll carries him (m). */
const ROLL_TRAVEL = 0.11;
const WRIGGLE_HZ = 1.15;

interface PoseData {
  quats: THREE.Quaternion[];
  rootOffset: THREE.Vector3;
  paw: Quad<THREE.Vector3>;
  distal: Quad<THREE.Vector3>;
  toe: Quad<THREE.Vector3>;
}

function capturePose(pose: DogPose): PoseData {
  const s = createDogSkeleton();
  applyPoseToSkeleton(s, pose);
  const v = (): THREE.Vector3 => new THREE.Vector3();
  const data: PoseData = {
    quats: s.localQuat.map((q) => q.clone()),
    rootOffset: pose.rootOffset.clone(),
    paw: [v(), v(), v(), v()],
    distal: [v(), v(), v(), v()],
    toe: [v(), v(), v(), v()],
  };
  for (let c = 0; c < 4; c++) {
    const [, , distalBone, pawBone] = LEG_CHAINS[c].bones;
    s.getBoneWorldPos(pawBone, data.paw[c]);
    s.getBoneWorldPos(distalBone, data.distal[c]).sub(data.paw[c]).normalize();
    const e = BODY_BONES[pawBone].capsuleEnd;
    data.toe[c].set(e[0], e[1], e[2]).applyMatrix4(s.boneMatrices[pawBone]).sub(data.paw[c]).normalize();
  }
  return data;
}

interface LegState {
  planted: boolean;
  plant: THREE.Vector3; // world
  lift: THREE.Vector3; // world, where the current swing started
  foot: THREE.Vector3; // world, current paw target
  idleSwingT: number; // time-based swing progress: idle re-centering step or a stride finished after stopping (-1 = none)
  idleTarget: THREE.Vector3; // world, recomputed each frame from idleTargetM
  idleTargetM: THREE.Vector3; // model frame (follows the body)
  idleLift: number; // swing clearance
  idleQuick: number; // swingPos `quick`
  idleRate: number; // progress per second
  prevP: number; // leg phase last frame (wrap = touchdown)
  jumpLiftU: number; // jump progress at which this paw left the ground (-1 = still down / no jump)
  poseStep: number; // length (m) of the current shuffle onto a sit / play-bow spot (0 = none)
  jumpFromAir: boolean; // the paw was mid-step when the jump began (it doesn't push off)
  swingFrom: number; // leg phase at which the current swing began
}

export function createDogGaitEngine(): DogGaitEngine {
  const stand = capturePose(createStandPose());
  const sit = capturePose(createSitPose());
  const bow = capturePose(createPlayBowPose());
  const lie = capturePose(createLiePose());

  // Neutral (standing) paw spots in the model frame
  const neutral: Quad<THREE.Vector3> = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let c = 0; c < 4; c++) {
    neutral[c].copy(stand.paw[c]);
    neutral[c].y = 0;
  }
  // Stance window centres while moving: hind paws land near the hip and push off well behind it; the
  // fore stance is centred a little behind the standing spot, so the leg trails straight at push-off
  const strideNeutral: Quad<THREE.Vector3> = [0, 1, 2, 3].map((c) => neutral[c].clone().setZ(neutral[c].z + (LEG_CHAINS[c].hind ? -0.02 : -0.008))) as Quad<THREE.Vector3>;
  const restScapulaLocal = [restLocalOffset(BONE.FL_SCAPULA), restLocalOffset(BONE.FR_SCAPULA)];
  const restNeckLocal = restLocalOffset(BONE.NECK);
  const restLumbarLocal = restLocalOffset(BONE.LUMBAR);
  const restThoraxLocal = restLocalOffset(BONE.THORAX);

  const legs: LegState[] = [0, 1, 2, 3].map(() => ({
    planted: true,
    plant: new THREE.Vector3(),
    lift: new THREE.Vector3(),
    foot: new THREE.Vector3(),
    idleSwingT: -1,
    idleTarget: new THREE.Vector3(),
    idleTargetM: new THREE.Vector3(),
    idleLift: 0.025,
    idleQuick: 0,
    idleRate: 1 / 0.24,
    prevP: 0,
    swingFrom: 1,
    jumpLiftU: -1,
    poseStep: 0,
    jumpFromAir: false,
  }));

  // Oscillator state
  let phase = 0;
  let speedS = 0;
  let freqS = REGIMES.walk.f0;
  let dutyS = 1;
  let spineS = 0;
  let bounceS = 0;
  let liftS = REGIMES.walk.lift0;
  const offsetsS: Quad<number> = [...WALK_OFFSETS];
  let lead: -1 | 1 = 1;
  let pendingLead: -1 | 1 = 1;
  let gaitName: GaitName = 'idle';
  let locoWeight = 0;
  let initialized = false;

  // Root motion measurement
  const prevRoot = new THREE.Vector3();
  let prevYaw = 0;
  const vel = new THREE.Vector3();
  let yawRateS = 0;
  /** Eased spine curve into the current turn (rad). */
  let turnS = 0;

  // Pose weights (smoothed)
  let sitW = 0;
  let bowW = 0;
  let tapW = 0;
  let lieW = 0;
  let sleepS = 0;
  let sniffS = 0;
  let sniffBobS = 0;
  let lungeS = 0;
  // Expressions (see GaitCommand): smoothed weights and their clocks
  let scratchS = 0;
  let scratchClock = 0;
  let airS = 0;
  let yawnS = 0;
  let stalkS = 0;
  let preyS = 0;
  let preyClock = 0;
  let tailStillS = 0;
  let prevBarkW = 0;
  let drinkS = 0;
  let stretchF = 0;
  let stretchH = 0;
  /** Progress through the back half of a stretch (s): one hind leg, then the other. */
  let stretchClock = 0;
  let rollS = 0;
  let rollSideS = 1;
  let wriggleS = 0;
  let wrigglePhase = 0;
  let twitchS = 0;
  let twitchPartS = -1;
  let shakeS = 0;
  /** Time into the current shake (the roll wave starts at the head). */
  let shakeClock = 0;
  /** Head roll rate from the shake (rad/s), flings the ears about. */
  let shakeRollRate = 0;
  /** Breathing phase offset gathered while asleep (slower breaths); 0 if never asleep. */
  let breathOff = 0;
  let jawS = 0;
  /** Tail wag phase (cycles), accumulated so a changing wag rate never jumps the phase. */
  let wagPhase = 0;
  /** Smoothed wag rate (Hz). */
  let wagFS = WAG_HZ_CALM;
  // Momentum lean: smoothed forward acceleration along the heading (m/s²)
  let accelS = 0;
  let prevFwdV = 0;
  /** Seconds left ignoring the acceleration (after a jump the measured speed ramps back up). */
  let accelHold = 0;

  // Jump
  let stairLoad = 0;
  let jump: { from: THREE.Vector3; to: THREE.Vector3; apex: number; duration: number; t: number; stairYaw?: number; initialLoad: number } | null = null;

  // Secondary dynamics
  const tailYaw: Spring[] = [0, 1, 2, 3].map(() => ({ x: 0, v: 0 }));
  const tailPitch: Spring[] = [0, 1, 2, 3].map(() => ({ x: 0, v: 0 }));
  const earX: [Spring, Spring] = [{ x: 0, v: 0 }, { x: 0, v: 0 }];
  const earZ: [Spring, Spring] = [{ x: 0, v: 0 }, { x: 0, v: 0 }];
  const tagX: Spring = { x: 0, v: 0 };
  const tagZ: Spring = { x: 0, v: 0 };
  const scapY: [Spring, Spring] = [{ x: 0, v: 0 }, { x: 0, v: 0 }];
  const headYawS: Spring = { x: 0, v: 0 };
  const headPitchS: Spring = { x: 0, v: 0 };
  const prevHeadW = new THREE.Vector3();
  const headVel = new THREE.Vector3();
  const chestVel = new THREE.Vector3();
  const prevChestW = new THREE.Vector3();
  let prevHeadYawW = 0;
  let secondaryInit = false;
  let jitter = 1;
  let jitterLift = 1;

  // Debug override
  let debug: { pose: DebugPoseName; speed: number; phase: number | undefined } | null = null;

  // Scratch
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const pawM: Quad<THREE.Vector3> = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const distalM: Quad<THREE.Vector3> = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const toeM: Quad<THREE.Vector3> = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const achieved = new THREE.Vector3();
  const rootJoint = new THREE.Vector3();
  const chestW = new THREE.Vector3();
  const FWD = new THREE.Vector3(0, 0, 1);
  const LAT = new THREE.Vector3(1, 0, 0);
  const legSpec: LegSolveSpec = { paw: pawM[0], distalDir: distalM[0], toeDir: toeM[0], forward: FWD, lateral: LAT };
  const diag: GaitDiagnostics = {
    gait: 'idle',
    phase: 0,
    dutyFactor: 1,
    strideFreq: 0,
    footOffsets: [0, 0, 0, 0],
    leadSide: 1,
    jumping: false,
    groundedFeet: [true, true, true, true],
    footWorldPos: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
    earRotL: { x: 0, z: 0 },
    earRotR: { x: 0, z: 0 },
    tagRot: { x: 0, z: 0 },
  };

  // Model <-> world for the root (position + yaw about +Y)
  let rootX = 0;
  let rootY = 0;
  let rootZ = 0;
  let cosY = 1;
  let sinY = 0;
  const setRoot = (p: THREE.Vector3, yaw: number): void => {
    rootX = p.x;
    rootY = p.y;
    rootZ = p.z;
    cosY = Math.cos(yaw);
    sinY = Math.sin(yaw);
  };
  const toWorld = (m: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 =>
    out.set(rootX + m.x * cosY + m.z * sinY, rootY + m.y, rootZ - m.x * sinY + m.z * cosY);
  const _land = new THREE.Vector3();
  const toModel = (w: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    const dx = w.x - rootX;
    const dz = w.z - rootZ;
    return out.set(dx * cosY - dz * sinY, w.y - rootY, dx * sinY + dz * cosY);
  };
  let shedFooting = false;
  /** Eased ground heights under the fore / hind paws on the shed walk (NaN = start afresh). */
  let shedFore = NaN;
  let shedHind = NaN;
  const groundAt = (x: number, z: number): number => (shedFooting ? placePawInShed(x, z) : getYardSurface(x, z)).y;
  /**
   * Keep the turn into the sit on the upper tread. Leading the turn too far can put a
   * hind target behind the tread, dropping it all the way to the bricks for a frame.
   */
  const groundStep = (out: THREE.Vector3): void => {
    if (shedFooting) {
      const p = placePawInShed(out.x, out.z);
      // A pad coming down on the very edge of the mat would clip its lip: set it clear
      if (getShedSurface(p.x, p.z)?.surface === 'floor' && getShedSurface(p.x, p.z - 0.008)?.surface === 'mat') p.z += 0.01;
      out.set(p.x, p.y + PAW_Y, p.z);
      return;
    }
    if (rootY === STEP_POS.y && getYardSurface(rootX, rootZ).surface === 'stepHigh') {
      out.z = clamp(out.z, TOP_STEP.minZ + 0.025, TOP_STEP.maxZ - 0.032);
    } else if (rootY === SHED.steps.midY && getYardSurface(rootX, rootZ).surface === 'stepLow') {
      out.z = Math.min(out.z, LOW_STEP.maxZ - 0.014);
    } else if (out.x > SHED.brickMinX && out.x < SHED.brickMaxX) {
      // A pad planted on the lawn right at the apron leaves its toes inside the bricks.
      const edge = SHED.halfD + SHED.brickDepth;
      if (out.z > edge) out.z = Math.max(out.z, edge + 0.028);
    }
    out.y = groundAt(out.x, out.z) + PAW_Y;
  };
  /** Model-frame position of a leg chain's root joint (shoulder / hip); its parent's world matrix must be current. */
  const limbRootM = (skel: DogSkeletonRuntime, rootBone: number, out: THREE.Vector3): THREE.Vector3 =>
    out.copy(skel.localPos[rootBone]).applyMatrix4(skel.worldMat[BODY_BONES[rootBone].parent]);

  const plantAllAtNeutral = (): void => {
    for (let c = 0; c < 4; c++) {
      toWorld(neutral[c], legs[c].plant);
      if (shedFooting) groundStep(legs[c].plant);
      else legs[c].plant.y = groundAt(legs[c].plant.x, legs[c].plant.z) + PAW_Y;
      legs[c].foot.copy(legs[c].plant);
      legs[c].lift.copy(legs[c].plant);
      legs[c].planted = true;
      legs[c].idleSwingT = -1;
      legs[c].poseStep = 0;
    }
  };

  const resetFeetToWorld = (rootPos: THREE.Vector3, rootYaw: number): void => {
    const yaw = fin(rootYaw);
    setRoot(rootPos, yaw);
    plantAllAtNeutral();
    prevRoot.copy(rootPos);
    prevYaw = yaw;
    vel.set(0, 0, 0);
    yawRateS = 0;
    turnS = 0;
    accelS = 0;
    prevFwdV = 0;
    shedFore = shedHind = NaN;
    initialized = true;
  };

  /** (the sill needs the full lift) */
  const liftShare = (hind: boolean): number => (shedFooting ? 1 : hind ? LIFT_HIND : LIFT_FORE);

  /** Swing arc: cycloid horizontal progress, early-peaking lift. */
  const swingPos = (from: THREE.Vector3, to: THREE.Vector3, s: number, lift: number, out: THREE.Vector3, quick = 0): THREE.Vector3 => {
    const u = clamp01(s);
    // Cycloid (slow-fast-slow); hind legs (`quick`) recover forward sooner after push-off
    const hz = lerp(u - Math.sin(2 * Math.PI * u) / (2 * Math.PI), 1 - (1 - u) * (1 - u), quick);
    out.lerpVectors(from, to, hz);
    const clearance = lift + Math.max(0, to.y - from.y) * 0.8;
    // Over the sill: up before the riser, and down only once past its lip
    const drop = to.y - from.y;
    const rise = !shedFooting || Math.abs(drop) < 0.005 ? smoothstep(0.1, 0.9, u) : drop > 0 ? smoothstep(0, 0.45, u) : smoothstep(0.6, 1, u);
    out.y = lerp(from.y, to.y, rise) + clearance * Math.sin(Math.PI * Math.pow(u, 0.8));
    return out;
  };

  /**
   * Fore paw swing reach (m, along the body): at a trot and faster the paw swings out ahead of its
   * landing spot in late swing and is drawn back onto it as it comes down (swing-leg retraction),
   * so it meets the ground moving backward like the ground does.
   */
  const foreReach = (s: number, speed: number): number =>
    FORE_REACH_OVERSHOOT * smoothstep(0.9, 2.0, speed) * smoothstep(0.42, 0.78, s) * (1 - smoothstep(0.78, 1, s));

  /** Start a single unhurried re-centring step from the current paw position. */
  const beginIdleStep = (leg: LegState, c: number): void => {
    leg.idleSwingT = 0;
    leg.lift.copy(leg.foot);
    leg.idleTargetM.copy(neutral[c]);
    leg.idleLift = 0.025;
    leg.idleQuick = 0;
    leg.idleRate = 1 / 0.24;
    leg.planted = false;
  };

  /** Advance a time-based swing; returns its progress, or -1 on the frame it lands. */
  const stepIdleSwing = (leg: LegState, dt: number): number => {
    leg.idleSwingT += dt * leg.idleRate;
    const s = Math.min(1, leg.idleSwingT);
    // (on the shed walk the paw commits to its landing spot early, see the stride below)
    if (!shedFooting || s <= SHED_COMMIT) {
      toWorld(leg.idleTargetM, leg.idleTarget);
      groundStep(leg.idleTarget);
    }
    swingPos(leg.lift, leg.idleTarget, s, leg.idleLift, leg.foot, leg.idleQuick);
    leg.planted = false;
    if (leg.idleSwingT >= 1) {
      leg.idleSwingT = -1;
      leg.planted = true;
      leg.plant.copy(leg.idleTarget);
      leg.foot.copy(leg.plant);
      return -1;
    }
    return s;
  };

  /** Predicted world landing spot for leg c, `tAhead` seconds from now. */
  const predictLanding = (c: number, tAhead: number, stanceTime: number, out: THREE.Vector3): THREE.Vector3 => {
    // Turning: land half a stance ahead of the turn too, so the planted paw sweeps evenly either
    // side of its neutral spot while the body keeps rotating over it
    const yawAhead = Math.atan2(sinY, cosY) + clamp(yawRateS * (tAhead + 0.5 * stanceTime), -0.9, 0.9);
    const cy = Math.cos(yawAhead);
    const sy = Math.sin(yawAhead);
    const n = strideNeutral[c];
    const px = rootX + vel.x * tAhead;
    const pz = rootZ + vel.z * tAhead;
    const leadT = 0.5 * stanceTime;
    out.set(px + n.x * cy + n.z * sy + vel.x * leadT, 0, pz - n.x * sy + n.z * cy + vel.z * leadT);
    // Never reach beyond what the leg can hold through stance (relative to the body now)
    toModel(out, _land);
    const hind = LEG_CHAINS[c].hind;
    // (indoors the spot is settled early in the swing: judge it from where the body will be by then)
    const adv = shedFooting ? (vel.x * sinY + vel.z * cosY) * tAhead : 0;
    _land.z = clamp(_land.z, n.z - 0.1 + adv, n.z + (hind ? 0.092 : 0.095) + adv);
    _land.x = clamp(_land.x, n.x - 0.06, n.x + 0.06);
    _land.y = 0;
    toWorld(_land, out);
    groundStep(out);
    return out;
  };

  const engine: DogGaitEngine = {
    startJump(spec: JumpSpec) {
      const from = spec.from.clone();
      const to = spec.to.clone();
      if (![from.x, from.y, from.z, to.x, to.y, to.z].every(Number.isFinite)) return;
      const stairYaw = Number.isFinite(spec.stairYaw) ? spec.stairYaw : undefined;
      for (let c = 0; c < 4; c++) {
        const leg = legs[c];
        leg.jumpLiftU = -1;
        // In an ordinary jump, a paw caught mid-stride stays up instead of snapping back.
        leg.jumpFromAir = !leg.planted || leg.idleSwingT >= 0;
        if (stairYaw !== undefined) {
          // A swinging forepaw can reach straight for the tread. Bring a trailing
          // hind paw underneath the hips during compression so it can push off.
          leg.lift.copy(diag.footWorldPos[c]);
          // IK can have lifted a nominally planted paw over the apron edge.
          if (leg.lift.y > leg.plant.y + 0.002) leg.jumpFromAir = true;
          if (LEG_CHAINS[c].hind) {
            toModel(leg.lift, tmp);
            if (leg.jumpFromAir || tmp.z < neutral[c].z - 0.02) {
              leg.jumpFromAir = true;
              tmp.copy(neutral[c]);
              tmp.z += 0.043;
              toWorld(tmp, leg.plant);
              groundStep(leg.plant);
            }
          }
          leg.idleSwingT = -1;
        }
      }
      jump = {
        from,
        to,
        apex: Math.max(fin(spec.apexHeight, Math.max(from.y, to.y) + 0.2), Math.max(from.y, to.y) + 0.02),
        duration: clamp(fin(spec.duration, 0.45), 0.15, 2),
        stairYaw,
        initialLoad: stairLoad,
        t: 0,
      };
    },
    get isJumping() {
      return jump !== null;
    },
    get poseWeight() {
      return Math.max(sitW, bowW, lieW, rollS);
    },
    resetFeetToWorld,
    setShedFooting(on: boolean) {
      if (on !== shedFooting) shedFore = shedHind = NaN;
      shedFooting = on;
    },
    forceDebugPose(pose: DebugPoseName, speed?: number, ph?: number) {
      debug = { pose, speed: fin(speed ?? DEFAULT_DEBUG_SPEED[pose] ?? 0), phase: ph === undefined ? undefined : frac(fin(ph)) };
      if (pose === 'jump') jump = null;
    },
    clearDebugPose() {
      debug = null;
    },
    update(dtIn: number, elapsed: number, rootPos: THREE.Vector3, rootYawIn: number, cmd: GaitCommand, skel: DogSkeletonRuntime) {
      const dt = clamp(fin(dtIn), 0, 0.05);
      const time = fin(elapsed);
      const rootYaw = fin(rootYawIn);
      if (!finite3(rootPos)) rootPos.set(prevRoot.x, prevRoot.y, prevRoot.z);
      if (!initialized) resetFeetToWorld(rootPos, rootYaw);

      // ---------------- Jump trajectory drives the root ----------------
      let jumpU = -1;
      if (jump) {
        jump.t += dt;
        const u = clamp01(jump.t / jump.duration);
        jumpU = u;
        const climbing = jump.stairYaw !== undefined;
        // Carry a little forward motion through the load instead of freezing mid-stride.
        const s = climbing
          ? 0.06 * (1 - (1 - clamp01(u / 0.24)) ** 2) + 0.94 * smoothstep(0.22, 0.83, u)
          : clamp01((u - 0.18) / 0.66);
        const y0 = jump.from.y;
        const y1 = jump.to.y;
        const H = Math.max(jump.apex - y0, Math.max(0, y1 - y0) + 0.01);
        const D = y1 - y0;
        const b = 2 * H + 2 * Math.sqrt(Math.max(0, H * H - H * D));
        const a = D - b;
        rootPos.x = lerp(jump.from.x, jump.to.x, s);
        rootPos.z = lerp(jump.from.z, jump.to.z, s);
        rootPos.y = climbing
          ? y0 + H * smoothstep(0.23, 0.59, u) - (H - D) * smoothstep(0.59, 0.83, u)
          : y0 + b * s + a * s * s;
        if (u >= 0.84) rootPos.copy(jump.to);
        if (u >= 1) {
          if (climbing) {
            // Airborne rotation isn't a request to take another step at touchdown.
            yawRateS = 0;
            prevYaw = rootYaw;
          }
          jump = null;
          jumpU = -1;
          // Keep the touchdown spots (idle re-centring steps tidy up any stretched paw)
          for (const leg of legs) {
            leg.plant.y = groundAt(leg.plant.x, leg.plant.z) + PAW_Y;
            leg.foot.copy(leg.plant);
            leg.planted = true;
            leg.idleSwingT = -1;
          }
          prevRoot.copy(rootPos);
          vel.set(0, 0, 0);
          accelHold = 0.35;
        }
      } else if (debug?.pose === 'jump') {
        jumpU = debug.phase ?? frac(time * 0.8);
      }
      setRoot(rootPos, rootYaw);

      // ---------------- Root motion measurement ----------------
      if (dt > 1e-5) {
        const mvx = (rootPos.x - prevRoot.x) / dt;
        const mvz = (rootPos.z - prevRoot.z) / dt;
        const ms = Math.hypot(mvx, mvz);
        const k = ms > 7 ? 7 / ms : 1;
        const a = 1 - Math.exp(-14 * dt);
        vel.x += (mvx * k - vel.x) * a;
        vel.z += (mvz * k - vel.z) * a;
        const yr = clamp(wrapAngle(rootYaw - prevYaw) / dt, -14, 14);
        yawRateS += (yr - yawRateS) * (1 - Math.exp(-10 * dt));
      }
      prevRoot.copy(rootPos);
      prevYaw = rootYaw;
      if (jumpU >= 0) vel.set(0, 0, 0);

      // ---------------- Gait parameters ----------------
      const debugGait = debug && (debug.pose === 'walk' || debug.pose === 'trot' || debug.pose === 'canter' || debug.pose === 'gallop');
      const cmdSpeed = debugGait ? debug!.speed : clamp(fin(cmd.speed), 0, 6);
      speedS += (cmdSpeed - speedS) * (1 - Math.exp(-(debugGait ? 60 : 8) * dt));
      const yawCmd = fin(cmd.yawRate);
      if (yawCmd > 0.35) pendingLead = -1;
      else if (yawCmd < -0.35) pendingLead = 1;
      // Stride speed: ground speed, or the paws' speed around a turn on the spot
      const stepSpeed = debugGait ? speedS : Math.max(speedS, Math.abs(yawRateS) * TURN_STEP_RADIUS);
      const params = computeGaitParameters(stepSpeed, lead);
      gaitName = params.gait;
      const pa = 1 - Math.exp(-(debugGait ? 60 : 6) * dt);
      freqS += (params.strideFreq * jitter - freqS) * pa;
      dutyS += (params.dutyFactor - dutyS) * pa;
      spineS += (params.spineFlexAmp - spineS) * pa;
      bounceS += (params.bounceAmp - bounceS) * pa;
      liftS += (params.pawLift * jitterLift - liftS) * pa;
      const oa = 1 - Math.exp(-(debugGait ? 60 : 5) * dt);
      for (let c = 0; c < 4; c++) {
        const d = frac(params.offsets[c] - offsetsS[c] + 0.5) - 0.5;
        offsetsS[c] = frac(offsetsS[c] + d * oa);
      }
      const moving = stepSpeed > 0.12 && jumpU < 0;
      locoWeight += ((moving ? 1 : 0) - locoWeight) * (1 - Math.exp(-6 * dt));

      if (debugGait && debug!.phase !== undefined) {
        phase = debug!.phase;
      } else if (moving || debugGait) {
        const prev = phase;
        phase = frac(phase + freqS * dt);
        if (phase < prev) {
          // New stride: lead change (during the gathered suspension) + organic micro-jitter
          lead = pendingLead;
          const r = Math.sin(time * 12.9898 + prev * 78.233) * 43758.5453;
          jitter = 1 + (frac(r) - 0.5) * 0.08;
          jitterLift = 1 + (frac(r * 1.7) - 0.5) * 0.08;
        }
      }
      const gallopness = smoothstep(2.4, 3.6, speedS);
      const trotness = smoothstep(0.75, 1.0, speedS) * (1 - smoothstep(2.1, 2.3, speedS));
      const runW = debugGait ? 1 : locoWeight;

      // ---------------- Momentum (forward acceleration along the heading) ----------------
      const fwdV = vel.x * sinY + vel.z * cosY;
      if (dt > 1e-5) {
        accelHold = Math.max(0, accelHold - dt);
        if (jumpU >= 0 || debugGait || accelHold > 0) {
          accelS *= Math.exp(-8 * dt);
        } else {
          const a = clamp((fwdV - prevFwdV) / dt, -14, 14);
          accelS += (a - accelS) * (1 - Math.exp(-7 * dt));
        }
        prevFwdV = fwdV;
      }
      accelS = fin(accelS);

      // ---------------- Pose weights ----------------
      let wantSit = clamp01(fin(cmd.sitWeight));
      let wantBow = clamp01(fin(cmd.playBowWeight));
      let wantTap = clamp01(fin(cmd.tippyTapWeight));
      let wantLie = clamp01(fin(cmd.lieWeight ?? 0));
      let wantSleep = clamp01(fin(cmd.sleepWeight ?? 0));
      let wantSniff = clamp01(fin(cmd.sniffWeight ?? 0));
      let sniffing = cmd.sniffing === true;
      if (debug) {
        wantSit = debug.pose === 'sit' ? 1 : 0;
        wantBow = debug.pose === 'playBow' ? 1 : 0;
        wantLie = debug.pose === 'lie' || debug.pose === 'sleep' ? 1 : 0;
        wantSleep = debug.pose === 'sleep' ? 1 : 0;
        wantSniff = debug.pose === 'sniff' ? 1 : 0;
        sniffing = false;
        wantTap = 0;
      }
      const wa = 1 - Math.exp(-(debug ? 60 : 5) * dt);
      sitW += (wantSit - sitW) * wa;
      bowW += (wantBow - bowW) * wa;
      // Lying down is unhurried (getting up for a ball is quick)
      lieW += (wantLie - lieW) * (debug ? wa : 1 - Math.exp(-(wantLie > lieW ? 2.4 : 4.5) * dt));
      // Only asleep while lying; nodding off is slow, waking quick
      wantSleep = Math.min(wantSleep, lieW);
      sleepS += (wantSleep - sleepS) * (debug ? wa : 1 - Math.exp(-(wantSleep > sleepS ? 0.9 : 5) * dt));
      sniffS += (wantSniff - sniffS) * (debug ? wa : 1 - Math.exp(-(wantSniff > sniffS ? 5 : 3.5) * dt));
      sniffBobS += ((sniffing ? 1 : 0) - sniffBobS) * (1 - Math.exp(-14 * dt));
      const wantLunge = debug ? 0 : clamp01(fin(cmd.lungeWeight ?? 0));
      lungeS += (wantLunge - lungeS) * (1 - Math.exp(-(wantLunge > lungeS ? 16 : 9) * dt));
      if (lungeS < 1e-4) lungeS = 0;
      tapW += (wantTap - tapW) * (1 - Math.exp(-8 * dt));
      const wantShake = debug ? 0 : clamp01(fin(cmd.shakeWeight ?? 0));
      shakeS += (wantShake - shakeS) * (1 - Math.exp(-(wantShake > shakeS ? 18 : 10) * dt));
      if (shakeS > 1e-3) shakeClock += dt;
      else {
        shakeS = 0;
        shakeClock = 0;
      }
      const shakeW = Math.PI * 2 * SHAKE_HZ;
      const excitement = clamp01(fin(cmd.excitement, 0.5));
      const petW = clamp01(fin(cmd.petWeight ?? 0));
      const kickW = clamp01(fin(cmd.kickWeight ?? 0));
      const kickLeg = fin(cmd.kickSide ?? 1) >= 0 ? 0 : 2;
      // Expressions from the behaviour (all optional: absent, the output is unchanged)
      const barkW = clamp01(fin(cmd.barkWeight ?? 0));
      const barkI = clamp01(fin(cmd.barkIntensity ?? 0.7));
      const barkA = barkW * lerp(0.6, 1, barkI);
      const wantScratch = clamp01(fin(cmd.scratchWeight ?? 0));
      scratchS += (wantScratch - scratchS) * (1 - Math.exp(-(wantScratch > scratchS ? 7 : 5) * dt));
      if (scratchS < 1e-4) scratchS = 0;
      scratchClock = scratchS > 0 ? scratchClock + dt : 0;
      const scratchSide = fin(cmd.scratchSide ?? 1) >= 0 ? 1 : -1;
      const scratchLeg = scratchSide > 0 ? 0 : 2;
      airS += (clamp01(fin(cmd.airScentWeight ?? 0)) - airS) * (1 - Math.exp(-3.5 * dt));
      if (airS < 1e-4) airS = 0;
      yawnS += (clamp01(fin(cmd.yawnWeight ?? 0)) - yawnS) * (1 - Math.exp(-10 * dt));
      if (yawnS < 1e-4) yawnS = 0;
      const wantStalk = clamp01(fin(cmd.stalkWeight ?? 0));
      stalkS += (wantStalk - stalkS) * (1 - Math.exp(-(wantStalk > stalkS ? 3.5 : 4.5) * dt));
      if (stalkS < 1e-4) stalkS = 0;
      const wantPrey = clamp01(fin(cmd.headShakeWeight ?? 0));
      preyS += (wantPrey - preyS) * (1 - Math.exp(-(wantPrey > preyS ? 22 : 12) * dt));
      if (preyS > 1e-3) preyClock += dt;
      else {
        preyS = 0;
        preyClock = 0;
      }
      tailStillS += (clamp01(fin(cmd.tailStill ?? 0)) - tailStillS) * (1 - Math.exp(-5 * dt));
      if (tailStillS < 1e-4) tailStillS = 0;
      // (eased a little, so a twitch cut short relaxes instead of snapping back)
      const wantTwitch = clamp01(fin(cmd.twitchWeight ?? 0));
      if (wantTwitch > 0) twitchPartS = Math.round(fin(cmd.twitchPart ?? -1));
      twitchS += (wantTwitch - twitchS) * (1 - Math.exp(-30 * dt));
      if (twitchS < 1e-3) twitchS = 0;
      const twitchW = twitchS;
      const twitchPart = twitchS > 0 ? twitchPartS : -1;
      drinkS += (clamp01(fin(cmd.drinkWeight ?? 0)) - drinkS) * (1 - Math.exp(-4 * dt));
      if (drinkS < 1e-4) drinkS = 0;
      stretchF += (clamp01(fin(cmd.stretchFore ?? 0)) - stretchF) * (1 - Math.exp(-4 * dt));
      if (stretchF < 1e-4) stretchF = 0;
      stretchH += (clamp01(fin(cmd.stretchHind ?? 0)) - stretchH) * (1 - Math.exp(-4 * dt));
      if (stretchH < 1e-4) stretchH = 0;
      stretchClock = stretchH > 0 ? stretchClock + dt : 0;
      // (never further over than the lie carries him; getting up in a hurry, he flips straight back)
      const wantRoll = Math.min(clamp01(fin(cmd.rollWeight ?? 0)), smoothstep(0.5, 0.85, lieW));
      if (rollS < 0.02 && wantRoll > 0) rollSideS = fin(cmd.rollSide ?? 1) >= 0 ? 1 : -1;
      rollS += (wantRoll - rollS) * (1 - Math.exp(-(wantRoll > rollS ? 9 : 11) * dt));
      if (rollS < 1e-3) rollS = 0;
      wriggleS += (clamp01(fin(cmd.wriggleWeight ?? 0)) * smoothstep(0.6, 0.95, rollS) - wriggleS) * (1 - Math.exp(-5 * dt));
      if (wriggleS < 1e-3) wriggleS = 0;
      wrigglePhase = rollS > 0 ? wrigglePhase + WRIGGLE_HZ * dt : 0;
      // A bark's onset bounces the shoulders up a touch (the chest's push)
      if (barkW > 0.05 && prevBarkW <= 0.05) for (const s of scapY) s.v += 0.22 * barkA;
      prevBarkW = barkW;

      // ---------------- Torso / spine ----------------
      const TAU = Math.PI * 2;
      // Lumbar flexion (+) / extension (-): arched in the gathered suspension, extended in the
      // extended suspension of the rotary gallop; mild at symmetric gaits.
      const flex = Math.cos(TAU * (phase - 0.94));
      const spineAmp = spineS * runW;
      // Vertical bounce: lowest at mid-stance of each footfall pair, highest in the suspensions
      const dutyFore = Math.max(0.12, Math.min(dutyS, (MAX_STANCE_SWEEP_FORE * freqS) / Math.max(stepSpeed, 1e-3)));
      const bounceWave = lerp(-Math.cos(TAU * 2 * (phase - dutyFore * 0.5)), Math.cos(TAU * 2 * (phase - 0.43)), gallopness + smoothstep(2.1, 2.4, speedS) * (1 - gallopness));
      const strideWalk = runW * (1 - smoothstep(0.75, 1.0, speedS));
      let bodyY = bounceS * runW * bounceWave * (1 - 0.7 * strideWalk) - (0.022 * gallopness + 0.008 * trotness) * runW;
      // Terrain: average ground under the four feet relative to the root
      let gFore = 0;
      let gHind = 0;
      for (let c = 0; c < 4; c++) {
        const g = legs[c].planted ? legs[c].plant.y - PAW_Y : groundAt(legs[c].foot.x, legs[c].foot.z);
        if (LEG_CHAINS[c].hind) gHind += g * 0.5;
        else gFore += g * 0.5;
      }
      if (jump?.stairYaw !== undefined) {
        // Often the chest is already over the brick apron while the hind paws are
        // still on the lawn. Release that terrain pitch as the haunches drive up.
        const support = 1 - smoothstep(0.1, 0.3, jumpU);
        gFore = lerp(rootY, Math.min(rootY, gFore), support);
        gHind = lerp(rootY, Math.min(rootY, gHind), support);
      } else if (jumpU >= 0 || debugGait) {
        // (the treadmill runs on flat ground wherever the pup happens to stand)
        gFore = rootY;
        gHind = rootY;
      }
      if (shedFooting) {
        // Don't lift the pelvis/chest above a planted paw just because its partner is swinging over a higher sill
        const pairG = (a: number, b: number, fallback: number): number => {
          const ga = legs[a].planted ? legs[a].plant.y - PAW_Y : groundAt(legs[a].foot.x, legs[a].foot.z);
          const gb = legs[b].planted ? legs[b].plant.y - PAW_Y : groundAt(legs[b].foot.x, legs[b].foot.z);
          if (legs[a].planted && !legs[b].planted) return Math.min(ga, gb);
          if (legs[b].planted && !legs[a].planted) return Math.min(ga, gb);
          return fallback;
        };
        gHind = pairG(0, 2, gHind);
        gFore = pairG(1, 3, gFore);
        // The ground under a swinging paw steps 44 mm at the sill: carry the body over it smoothly
        const a = Number.isFinite(shedFore) ? 1 - Math.exp(-12 * dt) : 1;
        gFore = shedFore = a === 1 ? gFore : lerp(shedFore, gFore, a);
        gHind = shedHind = a === 1 ? gHind : lerp(shedHind, gHind, a);
      }
      const terrainPitch = clamp(Math.atan2(gFore - gHind, 0.24), -0.45, 0.45);
      bodyY += clamp((gFore + gHind) * 0.5 - rootY, -0.2, 0.2);
      const walkness = strideWalk;
      // Banking into turns at speed
      const bank = clamp(-yawRateS * speedS * 0.09, -0.38, 0.38) * runW;

      // Jump body shaping
      let jumpCrouch = 0;
      let jumpPitch = 0;
      let jumpStretch = 0;
      // Carry the landing compression into the next bound rather than bouncing back to full height.
      if (stairLoad > 0) stairLoad = stairLoad < 1e-5 ? 0 : stairLoad * Math.exp(-12 * dt);
      if (jump?.stairYaw !== undefined) {
        // Load the haunches, lift the chest ahead of the pelvis, then dip into the fore catch.
        const push = smoothstep(0.12, 0.36, jumpU) * (1 - smoothstep(0.4, 0.66, jumpU));
        const catchFore = smoothstep(0.53, 0.74, jumpU) * (1 - smoothstep(0.77, 0.95, jumpU));
        const load = smoothstep(0, 0.2, jumpU);
        jumpCrouch = -lerp(jump.initialLoad, 0.043, load) * (1 - smoothstep(0.24, 0.39, jumpU));
        stairLoad = 0.033 * smoothstep(0.73, 0.89, jumpU);
        jumpPitch = 0.42 * push - 0.26 * catchFore;
      } else if (jumpU >= 0) {
        const anticip = smoothstep(0, 0.18, jumpU) * (1 - smoothstep(0.18, 0.26, jumpU));
        const launch = smoothstep(0.16, 0.26, jumpU) * (1 - smoothstep(0.4, 0.55, jumpU));
        const land = smoothstep(0.82, 0.88, jumpU) * (1 - smoothstep(0.9, 1.0, jumpU));
        jumpCrouch = -0.05 * anticip - 0.045 * land + 0.01 * launch;
        jumpPitch = 0.18 * anticip - 0.25 * launch + 0.12 * smoothstep(0.6, 0.84, jumpU) * (1 - land) + 0.1 * land;
        jumpStretch = launch - 0.6 * smoothstep(0.55, 0.8, jumpU) * (1 - smoothstep(0.84, 0.9, jumpU));
      }
      bodyY += jumpCrouch - stairLoad - LUNGE_DIP * lungeS - STALK_DIP * stalkS;

      // Tippy taps: bouncy shoulders
      const tapPhase = time * TAU * 6.2;
      bodyY += tapW * 0.004 * Math.abs(Math.sin(tapPhase));
      // Breathing (slower and deeper asleep)
      breathOff -= 1.25 * sleepS * dt;
      const breath = Math.sin(time * 2.6 + breathOff) * (1 - runW);

      // Flexion is stronger than extension (the back rounds more than it hollows). In the canter
      // and gallop the pelvis tucks under and the loin rounds up when gathered, and the croup
      // lifts and the trunk stretches out in the extended suspension.
      const flexA = flex > 0 ? flex : flex * 0.75;
      const gallopW = gallopness * runW;
      const canterW = smoothstep(2.1, 2.7, speedS) * runW;
      // Whole-body pitch: nose up off the hind push-off (phase ~0.25), down over the fore stance (~0.75)
      const bodyPitchOsc = -GALLOP_BODY_PITCH * gallopW * Math.sin(TAU * phase);
      // Momentum lean: launching, the nose drops and the haunches drive; braking, the haunches
      // sink back behind bracing fore legs and the head comes up. Not while folded into a pose.
      const poseFree = 1 - Math.max(sitW, bowW, lieW);
      const launch = clamp01(accelS / 6) * poseFree;
      const brake = clamp01(-accelS / 6) * poseFree;
      const lean = clamp(accelS * LEAN_PER_ACCEL, -LEAN_MAX_BRAKE, LEAN_MAX_LAUNCH) * poseFree;
      // Braking pivots about the withers (the haunches drop, the chest stays where the bracing fore
      // legs hold it); pitching about the pelvis lifted the shoulders out of the fore legs' reach
      bodyY -= 0.008 * launch + SHOULDER_ARM * Math.max(0, -lean);
      // Lateral weight shift toward the supporting paws (walk; nearly nil at the trot, whose
      // diagonal pairs straddle the body): each paw pulls the body toward its side around the
      // middle of its stance.
      let supC = 0;
      let supS = 0;
      for (let c = 0; c < 4; c++) {
        const a = TAU * (offsetsS[c] + dutyS * 0.5);
        supC += LEG_CHAINS[c].side * Math.cos(a);
        supS += LEG_CHAINS[c].side * Math.sin(a);
      }
      const shiftW = runW * (1 - smoothstep(1.6, 2.3, speedS)) * poseFree;
      const weightShift = (WEIGHT_SHIFT_X * shiftW * (supC * Math.cos(TAU * phase) + supS * Math.sin(TAU * phase))) / 2.8;
      // Hips and shoulder girdle follow their own pair of legs: each yaws toward the leg that's
      // reaching (furthest at its touchdown) and rides high on the side in stance, the swinging side
      // dropping. The loin takes up the difference: a walk ripples along the back, and a trot, whose
      // girdles work against each other, bends it from side to side.
      const trotW = trotness * runW;
      const girdleYaw = GIRDLE_YAW_WALK * walkness + GIRDLE_YAW_TROT * trotW;
      const girdleRoll = GIRDLE_ROLL_WALK * walkness + GIRDLE_ROLL_TROT * trotW;
      const hindYaw = -girdleYaw * Math.cos(TAU * (phase - offsetsS[0]));
      const foreYaw = -0.75 * girdleYaw * Math.cos(TAU * (phase - offsetsS[1]));
      const hindWave = Math.cos(TAU * (phase - offsetsS[0] - dutyS * 0.5));
      const foreWave = Math.cos(TAU * (phase - offsetsS[1] - dutyS * 0.5));
      const hindRoll = girdleRoll * hindWave;
      const foreRoll = 0.8 * girdleRoll * foreWave;
      // Walk: each end vaults over its supporting leg, twice a stride and in turn, so the trunk rocks
      const vault = shedFooting ? 0 : VAULT * walkness;
      const hindVault = vault * Math.cos(2 * TAU * (phase - offsetsS[0] - dutyS * 0.5));
      const foreVault = vault * Math.cos(2 * TAU * (phase - offsetsS[1] - dutyS * 0.5));
      // (crossing the sill he crouches a touch, so a short leg can reach down off it)
      bodyY += hindVault - WALK_DIP * walkness - (shedFooting ? 0.003 * runW : 0);
      const vaultPitch = (hindVault - foreVault) / SHOULDER_ARM;
      // Turning: the whole spine curves along the arc, the rump trailing and the head leading
      turnS += (clamp(yawRateS * TURN_CURVE, -TURN_CURVE_MAX, TURN_CURVE_MAX) - turnS) * (1 - Math.exp(-7 * dt));
      const turn = turnS * poseFree * (jumpU >= 0 ? 0 : 1) * (1 - 0.4 * gallopness);
      // Standing about: the weight drifts from one hip to the other
      const idleShift = Math.sin(time * 0.43 + 0.8 * Math.sin(time * 0.17)) * (1 - runW) * poseFree * (1 - tapW) * (1 - shakeS);
      const pelvisPitch = -terrainPitch - spineAmp * 0.65 * flexA + bodyPitchOsc + lean - jumpPitch * 0.6 + jumpStretch * -0.12 + vaultPitch;
      const lumbarPitch = spineAmp * 0.95 * flexA + (0.006 + 0.016 * sleepS) * breath + jumpStretch * 0.1;
      const thoraxPitch = -spineAmp * 0.15 * flexA + jumpPitch * 0.3;
      const pelvisYaw = hindYaw - 0.5 * turn;
      const chestYaw = foreYaw + 0.5 * turn;
      const pelvisRoll = bank + hindRoll + 0.022 * idleShift;
      const chestRoll = 0.75 * bank + foreRoll + 0.004 * idleShift;
      // (the trunk turns about its middle: yawing the pelvis alone would swing the chest sideways)
      const yawShift = -0.105 * Math.sin((pelvisYaw + chestYaw) * 0.5);
      skel.localPos[BONE.PELVIS].set(BODY_BONES[0].restPos[0] + weightShift + yawShift + 0.005 * idleShift, BODY_BONES[0].restPos[1] + bodyY, BODY_BONES[0].restPos[2]);
      skel.localQuat[BONE.PELVIS].setFromEuler(eul.set(pelvisPitch, pelvisYaw, pelvisRoll));
      skel.localQuat[BONE.LUMBAR].setFromEuler(eul.set(lumbarPitch, (chestYaw - pelvisYaw) * 0.55, (chestRoll - pelvisRoll) * 0.5));
      skel.localQuat[BONE.THORAX].setFromEuler(eul.set(thoraxPitch, (chestYaw - pelvisYaw) * 0.45, (chestRoll - pelvisRoll) * 0.5));
      // The loin rises as it rounds and the trunk shortens gathered / lengthens extended
      skel.localPos[BONE.LUMBAR].copy(restLumbarLocal);
      skel.localPos[BONE.LUMBAR].y += 0.04 * spineAmp * Math.max(0, flexA);
      skel.localPos[BONE.LUMBAR].z -= 0.022 * spineAmp * flexA;
      skel.localPos[BONE.THORAX].copy(restThoraxLocal);
      skel.localPos[BONE.THORAX].z -= 0.012 * spineAmp * flexA;

      // At a walk the neck dips with each fore stance. At a trot the whole trunk bounces
      // higher: reach down in suspension instead, absorbing some of that bounce at the neck.
      const foreMid = offsetsS[3] + dutyFore * 0.5;
      const headBob = (walkness * 0.045 - trotness * 0.06 * runW) * Math.cos(TAU * 2 * (phase - foreMid));
      // Canter / gallop: the neck reaches out and down with the extended suspension and lifts
      // gathered; the head counter-nods against it and the body's pitch to keep the eyes steady.
      const neckNod = -0.11 * canterW * flex;
      // Reach gradually from a level walk into the gallop. A separate nose-up trot made
      // the head hitch back, then tip abruptly forward at the change of gait.
      const reach = 0.32 * smoothstep(1.55, 3.8, speedS) * runW;
      // Walking and trotting the neck comes forward off its upright standing carriage
      const amble = (NECK_WALK * walkness + NECK_TROT * smoothstep(0.75, 1.0, speedS) * (1 - 0.6 * canterW) * runW) * (1 - sniffS) * (1 - airS);
      const neckCarriage = (reach + jumpStretch * 0.2 + 0.1 * launch - 0.1 * brake) * (1 - lungeS);
      const neckReach = amble * (1 - lungeS);
      const headSteady = -neckReach - (0.85 * headBob + 0.6 * neckNod + 0.8 * bodyPitchOsc + 0.6 * lean);
      let lookYaw = 0;
      // Follow the next tread through the push and catch instead of staring up at the door.
      let lookPitch = jump?.stairYaw !== undefined ? -0.3 : 0;
      if (cmd.headLookWorld && finite3(cmd.headLookWorld)) {
        toModel(cmd.headLookWorld, tmp);
        skel.getBoneWorldPos(BONE.HEAD_ANCHOR, tmp2);
        tmp.sub(tmp2);
        tmp.z += 0.06;
        const hz = Math.hypot(tmp.x, tmp.z);
        lookYaw = clamp(Math.atan2(tmp.x, Math.max(tmp.z, -hz)), -1.15, 1.15);
        lookPitch = clamp(Math.atan2(tmp.y, Math.max(hz, 1e-3)), -0.55, 0.75);
      }
      stepSpring(headYawS, lookYaw, 2.2, 0.85, dt, 0, -1.3, 1.3);
      stepSpring(headPitchS, lookPitch, 2.2, 0.85, dt, 0, -0.7, 0.9);
      const lookAmt = 1 - 0.6 * gallopness * runW;
      const yawL = headYawS.x * lookAmt;
      // The lunge carriage aims the head down at the ball itself
      const pitchL = headPitchS.x * lookAmt * (1 - lungeS);
      skel.localQuat[BONE.NECK].setFromEuler(eul.set(neckCarriage * 0.6 + neckReach + headBob + neckNod - vaultPitch * 0.6 - pitchL * 0.4, yawL * 0.45 + 0.45 * turn - 0.6 * foreYaw, -0.6 * chestRoll, 'YXZ'));
      const tilt =
        Math.sin(time * 0.55) * 0.06 * (1 - runW) * (1 - sleepS) +
        Math.sin(time * 3.1) * 0.12 * excitement * tapW +
        clamp(fin(cmd.headTilt ?? 0), -0.5, 0.5) +
        0.16 * sleepS;
      skel.localQuat[BONE.HEAD_ANCHOR].setFromEuler(eul.set(neckCarriage * 0.4 + headSteady - pitchL * 0.6 + terrainPitch * 0.5, yawL * 0.55 + 0.25 * turn - 0.4 * foreYaw, tilt - 0.4 * chestRoll, 'YXZ'));

      // Tail: traveling wave; arousal raises it, speed streams it, turns swing it outward. The wag
      // phase is accumulated: `sin(time × rate)` with a rate that follows the excitement jumped the
      // phase by time × Δrate whenever the excitement changed (a buzz a few minutes in).
      const wagTarget = lerp(WAG_HZ_CALM, WAG_HZ_EXCITED, excitement) * (1 - 0.35 * gallopness * runW);
      wagFS += (wagTarget - wagFS) * (1 - Math.exp(-3 * dt));
      wagPhase = frac(wagPhase + wagFS * dt);
      const wagA = lerp(0.14, 0.5, excitement) * (1 - 0.7 * gallopness * runW) * (1 - sleepS) * (1 - 0.85 * tailStillS) * (1 - 0.6 * stalkS);
      // Lying, the tail stays near the ground (a happy one sweeps it from side to side). In the play
      // bow the raised rump already lifts it, so arousal lifts it less.
      const elev =
        (lerp(-0.1, 0.75, excitement) * (1 - runW * 0.4) * (1 - 0.5 * bowW) + runW * lerp(0.15, 0.25, gallopness) - 0.3 * flex * spineAmp) * (1 - 0.8 * lieW) +
        0.04 * lieW -
        0.35 * stalkS;
      // Sickle carriage: the tail arcs up along its length (more when happy, streaming out at speed)
      const curl = lerp(0.05, 0.2, excitement) * (1 - 0.65 * runW) * (1 - lieW);
      for (let i = 0; i < 4; i++) {
        let ty = wagA * (0.55 + i * 0.2) * Math.sin(TAU * wagPhase - i * 0.75) + clamp(yawRateS * 0.06, -0.3, 0.3) * (i + 1) * 0.5;
        // the shake's wave ends in the tail
        if (shakeS > 0) ty += shakeS * 0.5 * (0.6 + i * 0.25) * Math.sin(shakeW * shakeClock - 2.6 - i * 0.5);
        // (a dream twitch of the tail)
        if (twitchPart === 6) ty += twitchW * (0.18 + 0.08 * i);
        const tp = i === 0 ? elev : curl * (1.15 - 0.15 * i) - runW * 0.04 * Math.sin(TAU * phase - i);
        stepSpring(tailYaw[i], ty, 5 + 0.8 * i, 0.5, dt, 0, -1.2, 1.2);
        stepSpring(tailPitch[i], tp, 5 + 0.8 * i, 0.6, dt, 0, -1.2, 1.4);
        skel.localQuat[BONE.TAIL0 + i].setFromEuler(eul.set(tailPitch[i].x, tailYaw[i].x, 0));
      }

      // Blend torso with sit / play-bow / lying poses (look-at & wag ride on top)
      const poseW = Math.max(sitW, bowW, lieW);
      const lieShare = lieW / Math.max(1e-3, sitW + bowW + lieW);
      if (poseW > 1e-3) {
        for (const id of TORSO_BONES) {
          qA.copy(skel.localQuat[id]);
          if (id === BONE.NECK || id === BONE.HEAD_ANCHOR || id >= BONE.TAIL0) {
            // Additive: pose base * live offset
            qB.copy(stand.quats[id]).slerp(sit.quats[id], sitW).slerp(bow.quats[id], bowW / Math.max(1e-3, sitW + bowW) * bowW);
            if (lieW > 1e-3) qB.slerp(lie.quats[id], lieShare * lieW);
            skel.localQuat[id].copy(qB).multiply(qA);
          } else {
            qB.copy(sit.quats[id]);
            if (bowW > 1e-3) qB.slerp(bow.quats[id], bowW / (sitW + bowW));
            if (lieW > 1e-3) qB.slerp(lie.quats[id], lieShare);
            skel.localQuat[id].copy(qA).slerp(qB, poseW);
          }
        }
        tmp.copy(sit.rootOffset).multiplyScalar(sitW).addScaledVector(bow.rootOffset, bowW).addScaledVector(lie.rootOffset, lieW);
        skel.localPos[BONE.PELVIS].add(tmp);
      }
      // Happy rump wiggle: a fast wag swings the whole back end, the pelvis yawing against the tail
      // (a beat behind its base) and rolling with it; the loin takes most of it back so the chest
      // stays put. On top of any pose (a wiggling play bow), softer sitting.
      const wiggle = smoothstep(0.55, 0.95, excitement) * (1 - runW) * (1 - stretchF) * (1 - stretchH) * (1 - lieW) * (1 - sleepS) * (1 - 0.55 * sitW) * (1 - shakeS);
      if (wiggle > 1e-3) {
        const w = Math.sin(TAU * wagPhase - 1.0) * wiggle;
        qA.setFromEuler(eul.set(0, -WIGGLE_YAW * w, WIGGLE_ROLL * w));
        skel.localQuat[BONE.PELVIS].multiply(qA);
        qA.setFromEuler(eul.set(0, 0.8 * WIGGLE_YAW * w, -0.6 * WIGGLE_ROLL * w));
        skel.localQuat[BONE.LUMBAR].multiply(qA);
      }

      // Nose to the ground (sniffing, with quick little bobs) / head down on the paws (asleep). The
      // rig's neck is short, so the chest dips and the base of the neck reaches forward and down
      // (the cervical spine stretching) for the nose to get there.
      skel.localPos[BONE.NECK].copy(restNeckLocal);
      // (the base of the neck comes forward with the reach)
      skel.localPos[BONE.NECK].z += 0.05 * neckReach;
      skel.localPos[BONE.NECK].y -= 0.03 * neckReach;
      if (sniffS > 1e-3 || sleepS > 1e-3 || lungeS > 0) {
        const bob = sniffBobS * sniffS * 0.06 * Math.sin(time * TAU * 5.5);
        // (the lunge and the sniff never overlap for long: the lunge takes over the carriage)
        const sn = sniffS * (1 - lungeS);
        qA.setFromEuler(eul.set(sn * SNIFF_THORAX + sleepS * SLEEP_THORAX + lungeS * LUNGE_THORAX, 0, 0));
        skel.localQuat[BONE.THORAX].multiply(qA);
        skel.localPos[BONE.NECK].y -= sn * SNIFF_NECK_DROP + lungeS * LUNGE_NECK_DROP;
        skel.localPos[BONE.NECK].z += sn * SNIFF_NECK_DROP * 0.6 + lungeS * LUNGE_NECK_FWD;
        qA.setFromEuler(eul.set(sn * SNIFF_NECK + sleepS * SLEEP_NECK + lungeS * LUNGE_NECK + bob, 0, 0));
        skel.localQuat[BONE.NECK].multiply(qA);
        qA.setFromEuler(eul.set(sn * SNIFF_HEAD + sleepS * SLEEP_HEAD + lungeS * LUNGE_HEAD + bob * 0.6, 0, 0));
        skel.localQuat[BONE.HEAD_ANCHOR].multiply(qA);
      }

      // Expressions: the stalking crouch, a bark's jerk, air-scenting, a yawn, the ear-scratch's head
      // turn and the prey-shake, each on top of the carriage above
      let extraHeadYaw = 0;
      if (stalkS > 0 || barkW > 0 || airS > 0 || yawnS > 0 || scratchS > 0 || preyS > 0) {
        const airBob = airS * sniffBobS * 0.045 * Math.sin(time * TAU * 5.5);
        // Stalking: chest down, the base of the neck forward and low, the head kept level on the target
        qA.setFromEuler(eul.set(STALK_THORAX * stalkS - BARK_THORAX * barkA, 0, 0));
        skel.localQuat[BONE.THORAX].multiply(qA);
        skel.localPos[BONE.THORAX].z -= BARK_CHEST_BACK * barkA;
        skel.localPos[BONE.NECK].y += -0.012 * stalkS + 0.008 * airS;
        skel.localPos[BONE.NECK].z += 0.018 * stalkS + BARK_NECK_FWD * barkA;
        // Scratching: the neck turns and the head tips toward the scratching hind paw, the scratched
        // ear lowered; each stroke of the paw bumps the head
        const scr = scratchS * Math.sin(TAU * SCRATCH_HZ * scratchClock);
        qA.setFromEuler(eul.set(-0.08 * stalkS - BARK_NECK * barkA - 0.22 * airS - 0.12 * yawnS + 0.45 * scratchS, scratchSide * 0.42 * scratchS, -scratchSide * 0.45 * scratchS, 'YXZ'));
        skel.localQuat[BONE.NECK].multiply(qA);
        // Prey-shake: the head whips side to side (the neck a beat behind it), rolling with it
        const pw = TAU * PREY_SHAKE_HZ * preyClock;
        const preyYaw = PREY_SHAKE_YAW * preyS * Math.sin(pw);
        if (preyS > 0) {
          qA.setFromEuler(eul.set(0, 0.22 * preyS * Math.sin(pw - 0.7), 0.05 * preyS * Math.sin(pw - 1.2), 'YXZ'));
          skel.localQuat[BONE.NECK].multiply(qA);
          qA.setFromEuler(eul.set(0, 0, 0.05 * preyS * Math.sin(pw - 1.6)));
          skel.localQuat[BONE.THORAX].multiply(qA);
        }
        qA.setFromEuler(
          eul.set(
            -0.06 * stalkS + 0.03 * barkA - 0.3 * airS + airBob - 0.3 * yawnS + 0.12 * scratchS + 0.035 * scr,
            scratchSide * 0.3 * scratchS + preyYaw,
            -scratchSide * 0.42 * scratchS + 0.16 * preyS * Math.sin(pw + 0.4),
            'YXZ'
          )
        );
        skel.localQuat[BONE.HEAD_ANCHOR].multiply(qA);
        extraHeadYaw = scratchSide * 0.72 * scratchS + preyYaw + 0.22 * preyS * Math.sin(pw - 0.7);
        // (weight off the scratching haunch)
        if (scratchS > 0) {
          qA.setFromEuler(eul.set(0, 0, scratchSide * 0.05 * scratchS));
          skel.localQuat[BONE.PELVIS].multiply(qA);
          // (the chest curls round toward the paw too)
          qA.setFromEuler(eul.set(0, scratchSide * 0.12 * scratchS, -scratchSide * 0.1 * scratchS));
          skel.localQuat[BONE.THORAX].multiply(qA);
        }
      }

      // Drinking, with a small dip of the head to each lap
      if (drinkS > 0) {
        const lap = clamp01(fin(cmd.lap ?? 0)) * drinkS;
        qA.setFromEuler(eul.set(drinkS * DRINK_THORAX, 0, 0));
        skel.localQuat[BONE.THORAX].multiply(qA);
        skel.localPos[BONE.NECK].y -= drinkS * DRINK_NECK_DROP + 0.003 * lap;
        skel.localPos[BONE.NECK].z += drinkS * DRINK_NECK_FWD;
        qA.setFromEuler(eul.set(drinkS * DRINK_NECK, 0, 0));
        skel.localQuat[BONE.NECK].multiply(qA);
        qA.setFromEuler(eul.set(drinkS * DRINK_HEAD + 0.035 * lap, 0, 0));
        skel.localQuat[BONE.HEAD_ANCHOR].multiply(qA);
      }
      // The long stretch: rump back and up over straight fore legs, the head sinking between them...
      if (stretchF > 0) {
        skel.localPos[BONE.PELVIS].z -= 0.02 * stretchF;
        skel.localPos[BONE.PELVIS].y += 0.004 * stretchF;
        qA.setFromEuler(eul.set(0.16 * stretchF, 0, 0));
        skel.localQuat[BONE.LUMBAR].multiply(qA);
        qA.setFromEuler(eul.set(-0.06 * stretchF, 0, 0));
        skel.localQuat[BONE.THORAX].multiply(qA);
        qA.setFromEuler(eul.set(0.5 * stretchF, 0, 0));
        skel.localQuat[BONE.NECK].multiply(qA);
        qA.setFromEuler(eul.set(0.12 * stretchF, 0, 0));
        skel.localQuat[BONE.HEAD_ANCHOR].multiply(qA);
      }
      // ...then forward over the paws, the back hollow and the chin up
      if (stretchH > 0) {
        skel.localPos[BONE.PELVIS].z += 0.036 * stretchH;
        skel.localPos[BONE.PELVIS].y -= 0.02 * stretchH;
        qA.setFromEuler(eul.set(0.1 * stretchH, 0, 0));
        skel.localQuat[BONE.PELVIS].multiply(qA);
        qA.setFromEuler(eul.set(-0.24 * stretchH, 0, 0));
        skel.localQuat[BONE.LUMBAR].multiply(qA);
        qA.setFromEuler(eul.set(0.12 * stretchH, 0, 0));
        skel.localQuat[BONE.THORAX].multiply(qA);
        qA.setFromEuler(eul.set(0.12 * stretchH, 0, 0));
        skel.localQuat[BONE.NECK].multiply(qA);
        qA.setFromEuler(eul.set(-0.34 * stretchH, 0, 0));
        skel.localQuat[BONE.HEAD_ANCHOR].multiply(qA);
      }
      // On his back: the neck stretches out along the ground, the nose to the sky, and the spine
      // snakes from hips to head. (The turning over itself comes last, with the legs already posed.)
      if (rollS > 0) {
        const w = smoothstep(0.2, 0.9, rollS);
        const wp = TAU * wrigglePhase;
        const wr = wriggleS;
        qA.setFromEuler(eul.set(0, 0.2 * wr * Math.sin(wp), 0));
        skel.localQuat[BONE.PELVIS].multiply(qA);
        qA.setFromEuler(eul.set(-0.08 * w, -0.3 * wr * Math.sin(wp - 0.5), 0.12 * wr * Math.sin(wp - 0.8)));
        skel.localQuat[BONE.LUMBAR].multiply(qA);
        qA.setFromEuler(eul.set(-0.04 * w, -0.22 * wr * Math.sin(wp - 1.1), 0.12 * wr * Math.sin(wp - 1.4)));
        skel.localQuat[BONE.THORAX].multiply(qA);
        qA.setFromEuler(eul.set(1.25 * w, 0, 0.3 * wr * Math.sin(wp - 1.8)));
        skel.localQuat[BONE.NECK].multiply(qA);
        qA.setFromEuler(eul.set(0.28 * w, 0.16 * wr * Math.sin(wp - 2.2), 0.2 * wr * Math.sin(wp - 2.2)));
        skel.localQuat[BONE.HEAD_ANCHOR].multiply(qA);
      }

      // Shake-off: each spine bone rolls about the body's long axis, the wave travelling from the
      // head back; the body crouches a touch over its planted paws
      shakeRollRate = 0;
      if (shakeS > 0) {
        for (const [id, amp, lag] of SHAKE_ROLL) {
          qA.setFromEuler(eul.set(0, 0, Math.sin(shakeW * shakeClock - lag) * amp * shakeS));
          skel.localQuat[id].multiply(qA);
        }
        skel.localPos[BONE.PELVIS].y -= 0.01 * shakeS;
        shakeRollRate = Math.cos(shakeW * shakeClock) * 0.5 * shakeS * shakeW;
      }

      // Shoulder blades: their swing with the paw is in the leg solver (aimScapula). Here, the blade
      // slides on the ribs: up over the back while its leg bears weight, down as it swings, with a
      // springy drop at touchdown.
      for (let f = 0; f < 2; f++) {
        const c = f === 0 ? 1 : 3;
        const id = f === 0 ? BONE.FL_SCAPULA : BONE.FR_SCAPULA;
        const load = Math.cos(TAU * (phase - offsetsS[c] - dutyS * 0.5));
        stepSpring(scapY[f], 0, 5, 0.45, dt, 0, -0.03, 0.02);
        skel.localPos[id].copy(restScapulaLocal[f]);
        skel.localPos[id].y += (0.0025 * walkness + 0.002 * trotW) * load + scapY[f].x;
      }

      skel.updateBodyMatrices();

      // ---------------- Feet ----------------
      // Short corgi legs can't hold a stance longer than their reach: the duty factor gives
      // way (stance ends sooner) instead of letting planted paws slide.
      const grounded = diag.groundedFeet;
      grounded.fill(true);
      for (let c = 0; c < 4; c++) {
        const leg = legs[c];
        const chain = LEG_CHAINS[c];
        const hind = chain.hind;
        const sweep = hind ? MAX_STANCE_SWEEP_HIND : MAX_STANCE_SWEEP_FORE;
        const duty = Math.max(0.12, Math.min(dutyS, (sweep * freqS) / Math.max(stepSpeed, 1e-3)));
        const stanceTime = duty / Math.max(freqS, 0.5);
        let fold = 0;
        let swingS = -1;
        if (jump?.stairYaw !== undefined) {
          // Short-legged stair bound. Lift the forepaws before reaching across the riser;
          // the hind paws drive off together, trail, then gather under the pelvis.
          const n = neutral[c];
          const cy = Math.cos(jump.stairYaw);
          const sy = Math.sin(jump.stairYaw);
          // A neutral hind stance would leave the trailing pad over the tread edge.
          const z = n.z + (hind ? 0.044 : 0.021);
          const reaching = !hind && leg.jumpFromAir;
          const off = hind ? 0.28 : reaching ? 0 : 0.13;
          // Leave at least one 50 ms frame for the fore catch and another for
          // all four plants, even on the shortest (0.4 s) upper bound.
          const down = (hind ? 0.86 : 0.72) + (chain.side > 0 ? 0.015 : 0);
          const peak = hind ? 0.64 : 0.49;
          const high = jump.apex + PAW_Y + (hind ? 0.045 : 0.065);
          // On the short second bound lift the toes clear of the riser before reaching.
          const reachStart = jump.initialLoad > 0 ? 0.34 : reaching ? 0.1 : 0.24;
          const travel = smoothstep(hind ? 0.33 : reachStart, down, jumpU);
          tmp.set(jump.to.x + n.x * cy + z * sy, jump.to.y + PAW_Y, jump.to.z - n.x * sy + z * cy);
          // (a tread is barely longer than he is: the trailing pads stay on it)
          tmp.z = Math.min(tmp.z, jump.to.y === STEP_POS.y ? TOP_STEP.maxZ - 0.032 : LOW_STEP.maxZ - 0.014);
          const gather = 0.16;
          leg.foot.copy(leg.lift);
          if (hind && leg.jumpFromAir) leg.foot.lerp(leg.plant, smoothstep(0, gather, jumpU));
          const y = leg.foot.y;
          leg.foot.lerp(tmp, travel);
          const rise = smoothstep(off, peak, jumpU);
          leg.foot.y = y + (high - y) * rise - (high - tmp.y) * smoothstep(peak, down, jumpU);
          fold = rise * (1 - smoothstep(peak, down - 0.05, jumpU));
          grounded[c] = (jumpU <= off && (!leg.jumpFromAir || jumpU >= gather)) || jumpU >= down;
          leg.planted = grounded[c];
          if (leg.planted) leg.plant.copy(leg.foot);
          toModel(leg.foot, pawM[c]);
        } else if (jumpU >= 0) {
          // Airborne leg shaping in the model frame
          const n = neutral[c];
          const tuck = smoothstep(0.2, 0.4, jumpU) * (1 - smoothstep(0.62, 0.82, jumpU));
          // Reach / tuck settle back over the standing spots by touchdown (u = 0.84): the paws are
          // then pinned where they land, so landing reached-out left them out of the legs' reach
          const reachF = smoothstep(0.58, 0.72, jumpU) * (1 - smoothstep(0.74, 0.84, jumpU));
          const trail = smoothstep(0.22, 0.36, jumpU) * (1 - smoothstep(0.5, 0.7, jumpU));
          const htuck = smoothstep(0.55, 0.7, jumpU) * (1 - smoothstep(0.74, 0.84, jumpU));
          // Hind paws push off as the body starts to travel (u = 0.18); holding them down until 0.3
          // stretched the legs past their reach and dragged the paws
          const hindPlanted = jumpU < 0.25 || jumpU > 0.84;
          const forePlanted = jumpU < 0.2 || jumpU > 0.84;
          if (hind) {
            pawM[c].set(n.x, PAW_Y + 0.05 * htuck + 0.02 * trail, n.z - 0.09 * trail + 0.04 * htuck);
            grounded[c] = hindPlanted;
            fold = 0.5 * htuck;
          } else {
            pawM[c].set(n.x, PAW_Y + 0.085 * tuck + 0.03 * reachF, n.z - 0.03 * tuck + 0.075 * reachF);
            grounded[c] = forePlanted;
            fold = tuck;
          }
          if (jump && jumpU < 0.5 && leg.jumpFromAir) grounded[c] = false;
          if (grounded[c]) {
            // Planted feet stay on the take-off / landing surface
            pawM[c].y = (jumpU < 0.5 ? jump?.from.y ?? rootY : rootY) - rootY + PAW_Y;
            if (jumpU < 0.5 && jump) {
              // Push-off: hind feet stay where they were
              toModel(leg.plant, pawM[c]);
            }
          } else if (jump) {
            // Airborne: ease from where the paw left the ground into the flight shaping (it used
            // to jump straight to it at lift-off)
            if (leg.jumpLiftU < 0) {
              leg.lift.copy(leg.foot);
              leg.jumpLiftU = jumpU;
            }
            toModel(leg.lift, tmp);
            pawM[c].lerpVectors(tmp, pawM[c], smoothstep(leg.jumpLiftU, leg.jumpLiftU + 0.14, jumpU));
          }
          toWorld(pawM[c], leg.foot);
          const wasPlanted = leg.planted;
          leg.planted = grounded[c];
          if (grounded[c] && jump && (jumpU < 0.5 || wasPlanted)) {
            // Push-off: the paws stay where they were. Landing: each paw stays where it touched
            // down while the body settles (they used to ride the model frame and skid back ~7 cm
            // as the reach faded, then snap to the standing spots when the jump ended).
            leg.foot.copy(leg.plant);
          } else {
            leg.plant.copy(leg.foot);
            if (grounded[c]) leg.plant.y = groundAt(leg.plant.x, leg.plant.z) + PAW_Y;
          }
        } else if (debugGait) {
          // Treadmill: analytic foot cycle in the model frame (deterministic for screenshots)
          const p = frac(phase - offsetsS[c]);
          const L = (speedS / Math.max(freqS, 0.5)) * duty;
          const n = strideNeutral[c];
          if (p < duty) {
            pawM[c].set(n.x, PAW_Y, n.z + L * 0.5 - (p / duty) * L);
            grounded[c] = true;
          } else {
            const s = (p - duty) / (1 - duty);
            swingS = s;
            tmp.set(n.x, PAW_Y, n.z - L * 0.5);
            tmp2.set(n.x, PAW_Y, n.z + L * 0.5);
            swingPos(tmp, tmp2, s, liftS * liftShare(hind), pawM[c], hind ? 0.6 * gallopness + 0.3 : 0);
            if (!hind) pawM[c].z += foreReach(s, speedS);
            grounded[c] = false;
          }
          toWorld(pawM[c], leg.foot);
          leg.foot.y = rootY + pawM[c].y;
          leg.plant.copy(leg.foot);
          leg.planted = grounded[c];
        } else if (moving || locoWeight > 0.5) {
          const p = frac(phase - offsetsS[c]);
          const wrapped = p < leg.prevP - 0.5;
          leg.prevP = p;
          if (!moving) {
            // Stopping: planted paws stay put. The stride phase no longer advances, so a paw caught
            // mid-swing finishes its step in time, along the same arc toward where it was headed,
            // instead of snapping to the ground.
            if (!leg.planted && leg.idleSwingT < 0) {
              const from = Math.min(leg.swingFrom, 0.98);
              const s = clamp01((p - from) / Math.max(1 - from, 1e-3));
              const swingTime = (1 - from) / Math.max(freqS, 0.5);
              if (shedFooting && s > SHED_COMMIT) tmp.copy(leg.idleTarget);
              else predictLanding(c, (1 - s) * swingTime, stanceTime, tmp);
              toModel(tmp, leg.idleTargetM);
              leg.idleSwingT = s;
              leg.idleLift = liftS * liftShare(hind);
              leg.idleQuick = hind && !shedFooting ? 0.6 * gallopness + 0.3 : 0;
              leg.idleRate = 1 / clamp(swingTime, 0.12, 0.3);
            }
            if (leg.idleSwingT >= 0) swingS = stepIdleSwing(leg, dt);
            grounded[c] = leg.planted;
          } else {
            if (leg.idleSwingT >= 0) {
              // Started moving during a time-based step: carry on as a stride swing from here
              leg.idleSwingT = -1;
              leg.planted = false;
              leg.lift.copy(leg.foot);
              leg.swingFrom = Math.min(p, 0.98);
            }
            // Stance runs from touchdown (p = 0) to lift-off at the duty factor, or earlier if the
            // planted paw is about to leave the leg's reach (short legs shorten their stance
            // rather than letting the paw slide)
            let stance = leg.planted ? p < duty : wrapped || (p < duty && leg.swingFrom >= duty && p < 0.05);
            if (leg.planted && stance && moving && p > duty * 0.3) {
              toModel(leg.plant, tmp);
              limbRootM(skel, chain.bones[0], rootJoint);
              if (tmp.distanceTo(rootJoint) > (hind ? HIND_REACH : FORE_REACH) * (shedFooting ? 0.95 : 0.98) && tmp.z < rootJoint.z) stance = false;
              // Likewise once a trailing paw reaches the slip clamp's radius (below): a lowered
              // shoulder (sprint lean, gallop pitch) keeps it within reach longer, and when it's the
              // only paw down the clamp would drag it
              const n = strideNeutral[c];
              if (tmp.z < n.z && Math.hypot(tmp.x - n.x, tmp.z - n.z) > (hind ? 0.13 : 0.12) * 0.97) stance = false;
            }
            if (leg.planted && stance) {
              // A paw left far off its stride spot (e.g. tucked under a sit the pup is getting up
              // from, or behind a sharp turn) steps out of it instead of being dragged by the slip
              // clamp below, as long as another paw holds the ground
              toModel(leg.plant, tmp);
              const n = locoWeight > 0.5 ? strideNeutral[c] : neutral[c];
              // (likewise one the leg can't reach any more: setting off out of a turn it would hang in the air)
              limbRootM(skel, chain.bones[0], rootJoint);
              const taut = tmp.z < rootJoint.z && tmp.distanceTo(rootJoint) > (hind ? HIND_REACH : FORE_REACH) * 0.985;
              if (taut || Math.hypot(tmp.x - n.x, tmp.z - n.z) > (hind ? 0.13 : 0.12) * 0.85) {
                let others = 0;
                for (let k = 0; k < 4; k++) if (k !== c && legs[k].planted) others++;
                if (others >= 1) stance = false;
              }
            }
            if (stance) {
              if (!leg.planted) {
                leg.planted = true;
                // (a few mm short of the sill is still the tread: finish on the chosen spot)
                leg.plant.copy(shedFooting ? leg.idleTarget : leg.foot);
                if (!shedFooting) leg.plant.y = groundAt(leg.plant.x, leg.plant.z) + PAW_Y;
                if (!hind) scapY[c === 1 ? 0 : 1].v -= 0.25 + 0.35 * gallopness;
              }
              leg.idleSwingT = -1;
            } else {
              if (leg.planted) {
                leg.planted = false;
                leg.lift.copy(leg.plant);
                leg.swingFrom = Math.min(p, duty);
              }
              const from = Math.min(leg.swingFrom, 0.98);
              const s = clamp01((p - from) / Math.max(1 - from, 1e-3));
              swingS = s;
              const tRem = (1 - s) * (1 - from) / Math.max(freqS, 0.5);
              if (shedFooting) {
                // Settle on tread, sill or floor early in the swing: a late change of mind across the riser
                // would snap the paw 44 mm up or down
                if (s <= SHED_COMMIT || leg.lift.equals(leg.foot)) predictLanding(c, tRem, stanceTime, leg.idleTarget);
                tmp.copy(leg.idleTarget);
              } else predictLanding(c, tRem, stanceTime, tmp);
              swingPos(leg.lift, tmp, s, liftS * liftShare(hind), leg.foot, hind && !shedFooting ? 0.6 * gallopness + 0.3 : 0);
              if (!hind) {
                const r = foreReach(s, stepSpeed);
                leg.foot.x += sinY * r;
                leg.foot.z += cosY * r;
              }
            }
            grounded[c] = leg.planted;
          }
        } else {
          // Idle: keep feet planted; re-centre with single unhurried steps when stretched out
          if (leg.idleSwingT < 0 && !leg.planted) beginIdleStep(leg, c);
          if (leg.idleSwingT >= 0) {
            swingS = stepIdleSwing(leg, dt);
          } else if (poseW < 0.05) {
            toWorld(neutral[c], tmp);
            groundStep(tmp); // (where the step would land: don't keep stepping toward a spot off the tread)
            const stretched = Math.hypot(tmp.x - leg.plant.x, tmp.z - leg.plant.z) > 0.045;
            // One leg at a time, or a diagonal pair ([LH, LF, RH, RF]: 0+3, 1+2)
            let blocked = false;
            for (let k = 0; k < 4; k++) if (k !== c && k !== 3 - c && legs[k].idleSwingT >= 0) blocked = true;
            if (stretched && !blocked) {
              leg.foot.copy(leg.plant);
              beginIdleStep(leg, c);
            }
          }
          grounded[c] = leg.planted;
        }

        // Safety slip clamp: a planted paw may never be left beyond the leg's reach. Not while
        // standing in (or getting up from) a sit / play bow: the posed paws are meant to be away
        // from the standing spots, and the clamp would drag them back over the ground as the pose
        // fades; the idle re-centring steps bring them back instead.
        if (leg.planted && jumpU < 0 && !debugGait && (moving || poseW < 0.05)) {
          toModel(leg.plant, tmp);
          const n = locoWeight > 0.5 ? strideNeutral[c] : neutral[c];
          const dx = tmp.x - n.x;
          const dz = tmp.z - n.z;
          const dh = Math.hypot(dx, dz);
          const maxR = hind ? 0.13 : 0.12;
          if (dh > maxR) {
            tmp.x = n.x + (dx / dh) * maxR;
            tmp.z = n.z + (dz / dh) * maxR;
            toWorld(tmp, leg.plant);
          }
          leg.foot.copy(leg.plant);
        }
        // Carpal fold: flexes quickly after lift-off, holds through mid-swing, then opens out
        // smoothly so the paw is extended ahead before touchdown
        if (swingS >= 0) {
          // Short, low walking steps don't have room for a running wrist fold: the toe
          // would point straight down and scrape the ground halfway through the swing.
          const amount = lerp(0.56, 1, smoothstep(0.45, 1.5, stepSpeed));
          fold = Math.max(fold, amount * smoothstep(0, 0.26, swingS) * (1 - smoothstep(0.4, 0.82, swingS)));
        }
        if (jumpU < 0 && !debugGait) toModel(leg.foot, pawM[c]);

        // Distal segment direction (pastern / metatarsus) and toes
        distalM[c].set(0, 0.942, -0.334);
        if (hind) {
          // Stifle and hock fold and straighten together
          limbRootM(skel, chain.bones[0], rootJoint);
          hindDistalDir(rootJoint, pawM[c], distalM[c]);
        } else {
          aimScapula(skel, c, pawM[c]);
          limbRootM(skel, chain.bones[0], rootJoint);
          tmp2.subVectors(rootJoint, pawM[c]);
          // Pendulum: as the paw reaches forward of the hip/shoulder the whole limb swings with it,
          // so the carpus trails behind the paw
          const swingAng = Math.atan2(tmp2.z, tmp2.y) - 0.115;
          if (swingAng < 0) {
            const a = Math.atan2(distalM[c].z, distalM[c].y) + swingAng * 0.6;
            distalM[c].set(0, Math.cos(a), Math.sin(a));
          }
          // Near full extension (push-off) the distal segment lines up with the leg
          const ext = smoothstep(0.158, 0.176, tmp2.length());
          distalM[c].lerp(tmp2.normalize(), ext * 0.75).normalize();
        }
        if (hind) {
          // Hock flexes mid-swing (the paw trails straight back right after push-off)
          const hfold = swingS >= 0 ? Math.sin(Math.PI * clamp01((swingS - 0.15) / 0.75)) * (jumpU >= 0 ? 0 : 1) : 0;
          const hf = Math.max(hfold, jumpU >= 0 ? fold : 0);
          distalM[c].lerp(tmp2.set(0, 0.75, 0.66), hf * 0.25).normalize();
          toeM[c].set(0, -0.08, 1).lerp(tmp2.set(0, -0.9, 0.45), hf).normalize();
        } else {
          // Carpal fold: the paw folds back under the forearm in early swing (pads turned back and
          // up), not quite flipped flat, so the wrist bends in a curve rather than a Z
          distalM[c].lerp(tmp2.set(0, 0.62, 0.785), fold * 0.72).normalize();
          toeM[c].set(0, -0.08, 1).lerp(tmp2.set(0, -0.92, -0.38), fold * 0.9).normalize();
        }

        // Pose blending (sit / play bow) in the model frame
        let poseLift = 0;
        // A shuffle onto the pose spot only lasts while standing still in the pose; an interrupted
        // one must not carry its length into the next (its first frame would pop the paw up)
        if (poseW <= 1e-3 || moving || jumpU >= 0 || leg.idleSwingT >= 0) leg.poseStep = 0;
        if (poseW > 1e-3) {
          const tw = bowW / Math.max(1e-3, sitW + bowW);
          tmp.copy(sit.paw[c]).lerp(bow.paw[c], tw);
          if (lieW > 1e-3) tmp.lerp(lie.paw[c], lieShare);
          if (!moving && jumpU < 0 && leg.idleSwingT >= 0) {
            // A paw still finishing a step lands on its posed spot (lerping the swing itself
            // toward the pose, then pinning the paw on landing, made it skid the rest of the way)
            leg.idleTargetM.x += (tmp.x - leg.idleTargetM.x) * poseW;
            leg.idleTargetM.z += (tmp.z - leg.idleTargetM.z) * poseW;
          } else if (moving || jumpU >= 0) {
            // While walking the stride owns the paws: a fading pose barely pulls them
            pawM[c].lerp(tmp, poseW * (moving ? 1 - locoWeight : 1));
          } else {
            // Standing: the planted paw shuffles over to its posed spot at a bounded speed (a pose
            // that began blending in while the last steps finished used to snap the paws ~6 cm)
            const px = pawM[c].x;
            const pz = pawM[c].z;
            pawM[c].lerp(tmp, poseW);
            const dx = pawM[c].x - px;
            const dz = pawM[c].z - pz;
            const d = Math.hypot(dx, dz);
            const maxD = POSE_GLIDE_SPEED * dt;
            if (d > maxD) {
              pawM[c].x = px + (dx * maxD) / d;
              pawM[c].z = pz + (dz * maxD) / d;
            }
            // Shuffling over a few cm (sit: hind paws tuck ~7 cm forward; bow: fore paws reach
            // ~10 cm) is a small step: track its length so the paw can lift along the way
            const left = Math.hypot(tmp.x - pawM[c].x, tmp.z - pawM[c].z);
            if (left < 0.004) leg.poseStep = 0;
            else if (d > 1e-4) leg.poseStep = Math.max(leg.poseStep, left + Math.min(d, maxD));
            poseLift = leg.poseStep > 0.02 ? 0.022 * Math.sin(Math.PI * clamp01(1 - left / leg.poseStep)) : 0;
          }
          tmp.copy(sit.distal[c]).lerp(bow.distal[c], tw);
          if (lieW > 1e-3) tmp.lerp(lie.distal[c], lieShare);
          distalM[c].lerp(tmp, poseW).normalize();
          tmp.copy(sit.toe[c]).lerp(bow.toe[c], tw);
          if (lieW > 1e-3) tmp.lerp(lie.toe[c], lieShare);
          toeM[c].lerp(tmp, poseW).normalize();
          if (!moving && jumpU < 0 && leg.idleSwingT < 0) {
            toWorld(pawM[c], leg.plant);
            leg.foot.copy(leg.plant);
            leg.planted = true;
            grounded[c] = true;
          }
        }

        // The shuffle's lift rides on top of the planted spot (never written back into it)
        if (poseLift > 0) {
          pawM[c].y += poseLift;
          grounded[c] = false;
        }

        // Tippy taps: alternate quick front paw lifts on the spot. Applied after the pose blend so
        // the lift is never written back into the planted paw (it used to ratchet the paws, and
        // with them the whole body, upward each frame: the pup levitated).
        if (!hind && tapW > 1e-3 && !moving) {
          const ph = c === 1 ? tapPhase : tapPhase + Math.PI;
          const up = Math.max(0, Math.sin(ph));
          pawM[c].y += tapW * 0.032 * up;
          toeM[c].lerp(tmp2.set(0, -0.8, 0.6), tapW * up * 0.7).normalize();
        }

        // Scratch reflex: one hind paw lifts and paddles forward toward the scratched flank. Like
        // the taps, it rides on top of the planted spot and is never written back into it.
        if (c === kickLeg && kickW > 1e-3 && !moving && jumpU < 0) {
          const ph = time * TAU * 7;
          pawM[c].y += kickW * (0.048 + 0.02 * Math.sin(ph));
          pawM[c].z += kickW * (0.03 + 0.032 * Math.sin(ph + 0.7));
          pawM[c].x += kickW * 0.022 * (c === 0 ? 1 : -1);
          toeM[c].lerp(tmp2.set(0, -0.45, 0.89), kickW * 0.6).normalize();
        }

        // Seated ear-scratch: the hind paw reaches up and forward toward the ear and paddles there
        // (on top of the planted / posed spot, never written back, like the kick)
        if (c === scratchLeg && scratchS > 1e-3 && !moving && jumpU < 0) {
          const ph = time * TAU * SCRATCH_HZ;
          pawM[c].y += scratchS * (SCRATCH_UP + 0.016 * Math.sin(ph));
          pawM[c].z += scratchS * (SCRATCH_FWD + 0.022 * Math.sin(ph + 0.9));
          pawM[c].x += scratchS * SCRATCH_OUT * (c === 0 ? 1 : -1);
          toeM[c].lerp(tmp2.set(0, 0.2, 0.98), scratchS * 0.7).normalize();
          grounded[c] = false;
        }

        // Dream twitches: one paw jerks, or all four paddle as if running in the dream
        if (twitchPart >= 0 && jumpU < 0 && !moving) {
          if (twitchPart === c) {
            pawM[c].y += twitchW * 0.012;
            pawM[c].z += twitchW * 0.016;
          } else if (twitchPart === 7) {
            const ph = time * TAU * 3.2 + c * 1.6;
            pawM[c].z += twitchW * 0.014 * Math.sin(ph);
            pawM[c].y += twitchW * 0.008 * Math.max(0, Math.sin(ph + 0.8));
          }
        }

        // Stretching: the fore paws reach out; each hind leg in turn lifts and trails out behind.
        // On his back: the legs come up off the ground, folded, and paddle. All of it rides on top of
        // the planted spots, like the taps.
        if (stretchF > 0 && !hind && !moving) pawM[c].z += 0.012 * stretchF;
        if (stretchH > 0 && hind && !moving) {
          const u = (stretchClock - (c === 0 ? 0.35 : 1.15)) / 0.85;
          const out = stretchH * Math.sin(Math.PI * clamp01(u));
          pawM[c].z -= 0.075 * out;
          pawM[c].y += 0.034 * out;
          distalM[c].lerp(tmp2.set(0, 0.5, 0.87), 0.8 * out).normalize();
          toeM[c].lerp(tmp2.set(0, -0.62, -0.78), 0.85 * out).normalize();
          if (out > 0.05) grounded[c] = false;
        }
        if (rollS > 0) {
          const w = smoothstep(0.04, 0.36, rollS);
          const wp = TAU * wrigglePhase * (hind ? 1 : 1.35) + c * 1.7;
          const wr = wriggleS;
          if (hind) {
            tmp.set(chain.side * 0.082, 0.012 + 0.016 * wr * Math.sin(wp), -0.115 + 0.034 * wr * Math.cos(wp));
            tmp2.set(0, 0.35, -0.94);
          } else {
            tmp.set(chain.side * 0.056, 0.024 + 0.014 * wr * Math.sin(wp), 0.118 + 0.022 * wr * Math.cos(wp));
            tmp2.set(0, 0.72, 0.69);
          }
          // (tucked in under him while he's going over the shoulder)
          tmp.x *= 1 - 0.7 * Math.sin(Math.PI * smoothstep(0, 1, rollS));
          pawM[c].lerp(tmp, w);
          distalM[c].lerp(tmp2.normalize(), w).normalize();
          toeM[c].lerp(tmp2.set(0, -0.75, hind ? 0.66 : -0.4).normalize(), w).normalize();
          grounded[c] = false;
        }

        legSpec.paw = pawM[c];
        legSpec.distalDir = distalM[c];
        legSpec.toeDir = toeM[c];
        solveLeg(skel, c, legSpec, achieved);
        toWorld(achieved, diag.footWorldPos[c]);
      }
      if (rollS > 0) {
        // Turn the whole posed body about its long axis: down on one shoulder, over the spine
        const a = rollSideS * Math.PI * (smoothstep(0, 1, rollS) + 0.09 * wriggleS * Math.sin(Math.PI * wrigglePhase));
        const u = Math.min(1, Math.abs(a) / Math.PI);
        const cr = Math.cos(a);
        const sr = Math.sin(a);
        const root = skel.localPos[BONE.PELVIS];
        const px = root.x;
        const py = root.y - ROLL_AXIS;
        root.x = px * cr - py * sr - rollSideS * ROLL_TRAVEL * smoothstep(0, 1, u);
        root.y = px * sr + py * cr + ROLL_AXIS + 0.03 * Math.sin(Math.PI * u) - ROLL_SINK * smoothstep(0.5, 1, u);
        skel.localQuat[BONE.PELVIS].premultiply(qA.set(0, 0, Math.sin(a / 2), Math.cos(a / 2)));
      }
      skel.updateBodyMatrices();
      if (rollS > 0) {
        for (let c = 0; c < 4; c++) {
          skel.getBoneWorldPos(LEG_CHAINS[c].bones[3], tmp);
          toWorld(tmp, diag.footWorldPos[c]);
        }
      }

      // ---------------- Jaw / pant ----------------
      const pant = clamp01(fin(cmd.pantAmount));
      const jawTarget = clamp(fin(cmd.jawOpenRad), 0, 0.7) + 0.2 * drinkS * clamp01(fin(cmd.lap ?? 0)) + 0.14 * wriggleS + pant * (0.2 + 0.05 * Math.sin(time * TAU * 3.2));
      jawS += (jawTarget - jawS) * (1 - Math.exp(-14 * dt));
      // A bark pops the jaw open and shut faster than the smoothing above (crisp, in time with the sound)
      skel.updateHeadMatrices(barkW > 0 || yawnS > 0 ? Math.max(jawS, barkW * lerp(BARK_JAW_MIN, BARK_JAW_MAX, barkI), yawnS * 0.66) : jawS);

      // ---------------- Secondary: ears & tag ----------------
      skel.getBoneWorldPos(BONE.HEAD_ANCHOR, tmp);
      toWorld(tmp, tmp2);
      skel.getBoneWorldPos(BONE.THORAX, tmp);
      toWorld(tmp, chestW);
      const headYawW = rootYaw + yawL + extraHeadYaw;
      if (!secondaryInit || dt <= 1e-5) {
        prevHeadW.copy(tmp2);
        prevChestW.copy(chestW);
        prevHeadYawW = headYawW;
        headVel.set(0, 0, 0);
        chestVel.set(0, 0, 0);
        secondaryInit = true;
      }
      let accY = 0;
      let accFwd = 0;
      let accLat = 0;
      let headYawRate = 0;
      if (dt > 1e-5) {
        tmp.subVectors(tmp2, prevHeadW).divideScalar(dt);
        if (tmp.length() > 12) tmp.setLength(12);
        accY = clamp((tmp.y - headVel.y) / dt, -60, 60);
        headVel.copy(tmp);
        tmp.subVectors(chestW, prevChestW).divideScalar(dt);
        if (tmp.length() > 12) tmp.setLength(12);
        const ax = (tmp.x - chestVel.x) / dt;
        const az = (tmp.z - chestVel.z) / dt;
        accFwd = clamp(ax * sinY + az * cosY, -40, 40);
        accLat = clamp(ax * cosY - az * sinY, -40, 40);
        chestVel.copy(tmp);
        headYawRate = clamp(wrapAngle(headYawW - prevHeadYawW) / dt, -12, 12);
      }
      prevHeadW.copy(tmp2);
      prevChestW.copy(chestW);
      prevHeadYawW = headYawW;
      const airspeed = Math.hypot(headVel.x, headVel.z);
      const sweep = clamp(airspeed * 0.12, 0, 0.55);
      const perk = excitement * 0.12 * (1 - runW) * (cmd.headLookWorld ? 1 : 0);
      // Mood: pricked forward (alert), swept back (happy), hanging wide (drowsy), one up one down
      const perkW = clamp01(fin(cmd.earPerk ?? 0));
      const backW = clamp01(fin(cmd.earBack ?? 0));
      const relaxW = clamp01(fin(cmd.earRelax ?? 0));
      const asym = clamp(fin(cmd.earAsym ?? 0), -1, 1);
      // The ears hang: as the head tips down they fall forward over the cheeks, tipped back they trail
      // (a little of the way: the ear leather is stiff at its root and rests against the skull)
      tmp.set(0, 0, 1).applyQuaternion(skel.worldQuat[BONE.HEAD_ANCHOR]);
      const headDown = Math.asin(clamp(-tmp.y, -1, 1));
      const earHang = -0.55 * (headDown - clamp(headDown, -0.25, 0.25));
      for (let e = 0; e < 2; e++) {
        const side = e === 0 ? 1 : -1;
        const flick = Math.max(clamp01(fin((e === 0 ? cmd.earFlickL : cmd.earFlickR) ?? 0)), twitchPart === 4 + e ? twitchW * 0.6 : 0);
        const moodX = -0.2 * perkW + 0.38 * backW + 0.1 * relaxW - side * asym * 0.16 - 0.1 * barkA + 0.06 * yawnS;
        const moodZ = 0.05 * perkW + 0.14 * relaxW + 0.12 * barkA + side * asym * 0.04;
        stepSpring(earX[e], sweep - perk + Math.max(petW * 0.5, sleepS * 0.1) + moodX + earHang, 3.2, 0.32, dt, clamp(-accFwd * 0.6, -25, 25) - 45 * flick, -1.25, 1.0);
        stepSpring(earZ[e], 0.04 * excitement + moodZ, 3.0, 0.28, dt, clamp(-accY * 1.1 + side * headYawRate * 2.5 + side * shakeRollRate * 2.2, -40, 40) + 30 * flick, -0.25, 0.9);
      }
      diag.earRotL.x = earX[0].x;
      diag.earRotL.z = 0.05 + earZ[0].x;
      diag.earRotR.x = earX[1].x;
      diag.earRotR.z = -(0.05 + earZ[1].x);
      stepSpring(tagX, 0, 2.6, 0.18, dt, clamp(-accFwd * 3 - accY * 1.2, -80, 80), -1.1, 0.9);
      stepSpring(tagZ, 0, 2.6, 0.18, dt, clamp(accLat * 3, -80, 80), -0.9, 0.9);
      diag.tagRot.x = Math.min(0, tagX.x);
      diag.tagRot.z = tagZ.x;

      diag.gait = jumpU >= 0 ? diag.gait : debugGait ? (debug!.pose as GaitName) : moving ? gaitName : 'idle';
      diag.phase = phase;
      diag.dutyFactor = dutyFore;
      diag.strideFreq = freqS;
      for (let c = 0; c < 4; c++) diag.footOffsets[c] = offsetsS[c];
      diag.leadSide = lead;
      diag.jumping = jump !== null || debug?.pose === 'jump';
      return diag;
    },
  };
  return engine;
}
