// Stochastic excitement & fetch AI for the pup:
//
//   IDLE_STOOP ─(ball grabbed)→ ANTICIPATING ─(released)→ LEAP_OFF_STOOP → CHASING
//      ▲                                                                     │ (caught)
//      └── RETURNING ←─(dropped)── DROP_BALL ←─(2.5–6.5 s)── ZOOMIES ←──────┘
//
// Grabbing a loose ball during IDLE / CHASING / RETURNING (or mid-leap, after landing)
// switches straight to ANTICIPATING wherever the dog is.
//
// Left alone long enough (opt-in via `selfFetchAfter` + `offerSpot`), the pup fetches the ball by
// itself and brings it to the viewer:
//
//   IDLE_STOOP ─(ignored)→ [LEAP_OFF_STOOP →] CHASING ─(caught)→ DROP_BALL (at the offer spot)
//      ▲                                                                    │
//      └──────────── RETURNING ←─(gives up)── BEGGING (sits facing you) ←───┘
//
// With idle activities on (opt-in via `idleAfter`), the pup also finds things to do by itself after
// a while at rest: a stroll sniffing the liriope, the shed's corners and the fallen blooms
// (WANDERING), a nap in a sunny spot (NAPPING: circle, lie down, doze off, wake, stretch),
// zoomies without the ball, or fetching the ball as above. A leaf blowing across the yard
// (setLeaf) may be chased and pounced on (LEAF_CHASE). Each ends by ambling home (RETURNING).
//
// While it snows (setSnowing, Christmas mode) the pup also goes out to snap at snowflakes
// (SNOW_PLAY: it watches a flake drift down and snaps at it as it comes past its nose), and shakes
// the snow off its coat after a nap and after playing in it.
//
// With the doors fully open he also visits the shed (SHED_VISIT: in over the sill, a sit on the mat,
// maybe a lie-down and a sleep). On dry days that's one of the things to do; in the rain he goes in
// soon, straight back in after a fetch, and only pops out for a quick look round between long stays.
// In the snow he goes in after a fetch, and after about half of his outings.
//
// While sitting at rest (IDLE_STOOP / BEGGING, or lying down for a nap) it can be stroked
// (setPetting): the ears relax, the eyes squint, and brisk rubbing of the body sets off a
// scratch-reflex kick. All randomness flows through an injectable RNG so rounds are reproducible
// in tests yet never canned in the browser.
//
// The controller owns the dog's root (world position on the walkable surface + yaw) and emits
// a GaitCommand per frame. While a ballistic jump is in flight the gait engine moves the root;
// the behavior lines up with the hop's heading once airborne and snaps to the landing target when
// its own jump timer elapses.

import * as THREE from 'three';
import type { BallState } from './ball.ts';
import type { Bird } from './birds.ts';
import type { Flyer } from './butterflyFlight.ts';
import type { GaitCommand, JumpSpec } from './dogGait.ts';
import { SHED } from './dimensions.ts';
import { DOOR_MAT, WATER_BOWL } from './interiorLayout.ts';
import { clamp, lerp, smoothstep, wrapAngle } from './mathUtil.ts';
import {
  ASIDE_POS,
  DOG_YARD_BOUNDS,
  FENCE_STRETCHES,
  LOW_STEP,
  STEP_POS,
  TOP_STEP,
  VISIBLE_YARD_BOUNDS,
  YARD_BOUNDS,
  canWalkInShed,
  getShedSurface,
  getSniffSpots,
  getStepFrontApproach,
  getYardSurface,
  nextWaypointAroundShed,
  resolveYardCollision,
  sampleVisibleYardPoint,
  sniffStance,
  underRoof,
  type XZ,
} from './yard.ts';

export type DogBehaviorState =
  | 'IDLE_STOOP'
  | 'ANTICIPATING'
  | 'TUGGING'
  | 'LEAP_OFF_STOOP'
  | 'CHASING'
  | 'ZOOMIES'
  | 'DROP_BALL'
  | 'RETURNING'
  | 'BEGGING'
  | 'CALLED'
  | 'WANDERING'
  | 'NAPPING'
  | 'LEAF_CHASE'
  | 'SNOW_PLAY'
  | 'ROLLING'
  | 'SHED_VISIT';

/** The snowflake the pup is watching (SNOW_PLAY), for drawing it. */
export interface SnowFlakeSnapshot {
  pos: THREE.Vector3;
  /** Gone once eaten or melted into the snow. */
  active: boolean;
}

/** A leaf blowing about the yard (see setLeaf). */
export interface LeafSnapshot {
  /** Changes for every new leaf. */
  id: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  /** Still falling (not yet on the ground). */
  airborne: boolean;
}

/** A stroke of the pointer over the pup (see setPetting). */
export interface PetInput {
  /** World point under the pointer. */
  hand: THREE.Vector3;
  /** On the head (ears / crown / cheeks) rather than the body. */
  onHead: boolean;
  /** Stroke speed: 0 a resting hand, 1 brisk rubbing. */
  rub: number;
}

export interface DogBehaviorOptions {
  /** Seconds left alone at rest before the pup fetches the ball by itself (default: never). */
  selfFetchAfter?: number;
  /** Where to bring the ball (in view of the camera), or null if there's nowhere sensible. */
  offerSpot?: (dogPos: THREE.Vector3) => XZ | null;
  /**
   * Idle activities: seconds at rest, [min, max], before the pup finds something to do by itself
   * (default: never; fetching the ball by itself then also waits for `selfFetchAfter`).
   */
  idleAfter?: readonly [number, number];
  /** Live flight slots to watch when sitting quietly (idle activities + expressions). */
  butterflies?: readonly Flyer[];
  bird?: Bird;
  /** A sunny spot to nap in (in view of the camera), or null to nap by the steps. */
  napSpot?: (dogPos: THREE.Vector3) => XZ | null;
  /**
   * Expressions (default off): barking, curiosity head tilts, ear moods and flicks, the stalking
   * crouch over a ball held still, the prey-shake of a caught ball, a weaving, now and then
   * listening stroll, dream twitches, a waking yawn and, with the idle activities on, an
   * ear-scratch / air-scenting / a yawn while sitting at rest.
   */
  expressive?: boolean;
  /** RNG for the expressions (default: the main one). A separate stream keeps them from shifting it. */
  expressiveRng?: () => number;
  /** Prefer sniffing along the fence when the Pup camera is following him (otherwise it's off-camera). */
  preferFence?: () => boolean;
}

export interface BallSnapshot {
  state: BallState;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  /** Where the pointer is pulling the dragged ball on the yard plane (for tug play). */
  dragTarget?: Readonly<XZ>;
  /** False during attract mode or photo pause so automated / paused drags don't trigger tug or jump-snap. */
  tugAllowed?: boolean;
}

export interface BehaviorCallbacks {
  onCatchBall(): void;
  onDropBall(worldPos: THREE.Vector3, forwardXZ: { x: number; z: number }): void;
  onStartJump(spec: JumpSpec): void;
  /** Gripped the dragged ball for a brief tug-of-war (ball stays 'dragging', follows mouth). */
  onStartTug?(): void;
  /** Ended a tug-of-war: `won` = user let go and Tuck keeps the ball, false = back to normal drag. */
  onEndTug?(won: boolean): void;
  /** Landed on the leaf (pins it to the ground for a moment). */
  onPounceLeaf?(id: number): void;
  /** Snapped at a snowflake (the jaws closing). */
  onSnap?(caught: boolean): void;
  /** A bark starts now (the jaw pops open with it): `intensity` 0..1, `pitch` ~1, `muffled` a dream "wuff". */
  onBark?(intensity: number, pitch: number, muffled: boolean): void;
  /** A yawn starts now (it lasts ~1.5 s). */
  onYawn?(): void;
  /** A playful growl through the ball, `dur` s (the prey-shake). */
  onGrowl?(dur: number): void;
  /** A seated ear-scratch starts now (`dur` s; `side` +1 the dog's left hind paw). */
  onScratch?(dur: number, side: number): void;
  /** Over on his back in the grass, wriggling for about `dur` s. */
  onRoll?(dur: number): void;
}

export interface DogBehaviorController {
  readonly state: DogBehaviorState;
  readonly position: THREE.Vector3;
  readonly yaw: number;
  readonly carryingBall: boolean;
  /** Currently gripping the dragged ball in a tug-of-war. */
  readonly tuggingBall: boolean;
  setDoorsOpen(open: boolean): void;
  /**
   * Eased door swing 0..1 for collisions while the doors move (the keep-outs grow with it, so the
   * pup is nudged aside instead of jumping). setDoorsOpen sets it to 0 / 1; call this afterwards.
   */
  setDoorSwing(amount: number): void;
  /** The pup can be stroked right now (at rest, not mid-hop, not carrying the ball). */
  readonly canPet: boolean;
  /** Smoothed petting response 0..1. */
  readonly petWeight: number;
  /** Call every frame while the pointer strokes the pup; null when the hand lifts. */
  setPetting(pet: PetInput | null): void;
  /** Something to watch for a couple of seconds (the pointer moving near the pup); null clears it. */
  setAttention(point: THREE.Vector3 | null): void;
  /** Turn the idle activities on / off (only if `idleAfter` was given). */
  setIdleActivities(on: boolean): void;
  /** The leaf blowing about the yard right now, or null. Call every frame. */
  setLeaf(leaf: LeafSnapshot | null): void;
  /** What the pup is up to by itself, e.g. 'wander:sniff', 'nap:sleep', 'leaf:chase' ('' if nothing). */
  readonly activity: string;
  /** Debug / tests: start an idle activity now (only from rest). Returns false if it can't. */
  startActivity(kind: IdleActivityKind): boolean;
  /** Snow is falling (Christmas mode): snowflake play and shaking off become part of the routine. */
  setSnowing(on: boolean): void;
  /** The snowflake being watched in SNOW_PLAY, or null. */
  readonly snowFlake: SnowFlakeSnapshot | null;
  /** On the walk between the top step and the room: the gait needs `setShedFooting`. */
  readonly shedFooting: boolean;
  /** Between or behind the door leaves on a shed visit: keep the doors open until he's hopped down. */
  readonly holdsDoors: boolean;
  /** It's raining (rain mode): the pup keeps under the roof when left to itself. */
  setRaining(on: boolean): void;
  /** The expression showing right now, e.g. 'bark', 'scratch', 'tilt', 'stalk' ('' if none). */
  readonly expression: string;
  /** Debug / tests: show an expression now if it can be (see ExpressionKind). Returns false if it can't. */
  express(kind: ExpressionKind): boolean;
  /** How wet the coat is 0..1: a soaked pup shakes it off when it gets home. */
  setCoatWet(wet: number): void;
  /** Whistled over to a fixed spot. A grab cancels it; a catch brings the ball along. */
  call(spot: XZ): boolean;
  triggerHappy(): void;
  onBallDragStart(ballPos: THREE.Vector3): void;
  onBallReleased(ballPos: THREE.Vector3): void;
  onBallDragCancelled(): void;
  /**
   * `poseWeight` is the gait's current sit / play-bow weight: while the body is still folded into
   * a pose the pup doesn't turn or walk (it gets up first), so its paws never skate.
   */
  update(
    dt: number,
    elapsed: number,
    ball: BallSnapshot,
    isJumping: boolean,
    cameraPos: THREE.Vector3,
    cb: BehaviorCallbacks,
    poseWeight?: number
  ): GaitCommand;
}

/**
 * 'fence': patrol along the cedar fence; 'peek': peek round the open doorframe; 'shed': a visit inside
 * (doors fully open), 'drink': one to the water bowl, 'watch': one to stand in the doorway looking out;
 * 'roll': roll on his back in the grass; 'stretch': a long stretch where he is.
 */
export type IdleActivityKind = 'wander' | 'fence' | 'nap' | 'zoomies' | 'snow' | 'shake' | 'shed' | 'peek' | 'drink' | 'watch' | 'roll' | 'stretch';
/**
 * 'bark' (any time but asleep or carrying), 'tilt', 'flick', 'scratch' / 'scent' / 'yawn' (sitting
 * at rest), 'twitch' (asleep), 'listen' (strolling between stops).
 */
export type ExpressionKind = 'bark' | 'tilt' | 'flick' | 'scratch' | 'scent' | 'yawn' | 'twitch' | 'listen';

const DOG_RADIUS = 0.22;
/** Shed visit: walking pace over the sill (faster, the short legs run out of reach) and body clearance. */
const SHED_PACE = 0.3;
const SHED_RADIUS = 0.17;
/** First landing of the climb to the open doorway, on the low step in line with the walk in. */
const SHED_CLIMB_X = -0.6;
/** Sitting on the mat: looking out over the yard, a little toward the clear side of the doorway. */
const SHED_REST_YAW = 0.12;
/** Turned back from the doorway: leave it a while before trying again (s). */
const SHED_RETRY = 20;
/** Before leaving, asleep or not, he's awake for the last few seconds of a stay (s). */
const SHED_WAKE = 3;
/** Pace on the shed's flat floor, clear of the sill (m/s); in a hurry. */
const INDOOR_PACE = 0.5;
const INDOOR_RUSH = 1.0;
/** Round the end of the dog bed to the bowl: a corner in the open floor, then the spot to drink from. */
const BOWL_CORNER = { x: 0.75, z: -0.35 } as const;
const BOWL_SPOT = { x: WATER_BOWL.x - 0.29, z: WATER_BOWL.z } as const;
/** Standing in the doorway to watch the weather: on the line in from the step, fore paws on the sill. */
const WATCH_Z = 1.67;
const WATCH_SPOT = { x: DOOR_MAT.x + ((STEP_POS.x - DOOR_MAT.x) * (WATCH_Z - DOOR_MAT.z)) / (STEP_POS.z - DOOR_MAT.z), z: WATCH_Z } as const;
/** Laps a second. */
const LAP_HZ = 3.4;
/** The long stretch, front half then back half (s). */
const STRETCH_FORE = 2.1;
const STRETCH_DUR = 4.7;
/** A full shake, head to tail (s). */
const SHAKE_DUR = 1.3;
/** Mouth distance ahead of the root (m). */
const MOUTH_AHEAD = 0.24;
const MOUTH_UP = 0.26;
const CATCH_DIST = 0.28;
/**
 * Lunging at a ball on the ground: the mouth reaches it at the bottom of the dive this far ahead of
 * the root (m; dogGait's lunge carriage puts the ball socket ~5 cm up, 0.30 m ahead, just clear of
 * the chest's ball-blocker capsule). The catch takes the ball within LUNGE_WINDOW_* of that point
 * along the heading, so it barely moves into the socket.
 */
const LUNGE_REACH = 0.3;
const LUNGE_WINDOW_FAR = 0.05;
const LUNGE_WINDOW_NEAR = 0.035;
const LUNGE_SURGE = 3.2;
const LUNGE_ACCEL = 9;
const LUNGE_DECEL = 8;
/** Still moving this fast as the jaws close (it flows on into the zoomies). */
const LUNGE_ARRIVE_SPEED = 0.6;
/** Head held down with the ball after the catch (s) before it comes up. */
const LUNGE_SCOOP = 0.12;
/** Into the wind (the grass shader's gusts travel along +x, a little +z): where the pup scents the air. */
const UPWIND = { x: -0.944, z: -0.33 } as const;
const REST_YAW_STEP = -0.82;
const REST_YAW_ASIDE = -1.27;
/** In the rain with the doors open: the resting spot beside the steps, but tucked in under the eaves. */
const ASIDE_DRY_POS: Readonly<{ x: number; y: number; z: number }> = Object.freeze({ x: ASIDE_POS.x, y: ASIDE_POS.y, z: SHED.halfD + 0.24 });
/** A coat wetter than this gets a shake on arriving home. */
const WET_SHAKE = 0.3;
/** Angular acceleration limit for turning (rad/s²). */
const YAW_ACCEL = 30;
export const JAW_CARRY = 0.6;
// Use the exposed part of the low tread (the upper nosing covers its back edge).
const LOW_LANDING_Z = (TOP_STEP.maxZ + LOW_STEP.maxZ) / 2;
const MAX_RUN_SPEED = 4.1;

type Personality = 'tippyTaps' | 'playBow' | 'bouncyShift' | 'stepDownHop';
type Maneuver = 'arcSprint' | 'juke' | 'proudTrot' | 'playBowTease';

function onStep(p: THREE.Vector3): boolean {
  const s = getYardSurface(p.x, p.z).surface;
  return (s === 'stepHigh' || s === 'stepLow') && p.y > SHED.brickTopY + 0.05;
}

export function createDogBehavior(rng: () => number = Math.random, opts: DogBehaviorOptions = {}): DogBehaviorController {
  const position = new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z);
  let yaw = REST_YAW_STEP;
  let state: DogBehaviorState = 'IDLE_STOOP';
  let carrying = false;
  let doorsOpen = false;
  /** Door keep-outs for moving (see setDoorSwing); planning uses doorsOpen. */
  let doorSwing = 0;

  // Locomotion
  let speed = 0;
  let yawRate = 0;
  let stateTime = 0;

  // Jump bookkeeping (own timer, independent of the caller's isJumping flag)
  let jumpLeft = 0;
  let jumpDur = 1;
  const jumpTo = new THREE.Vector3();
  let jumpYaw = 0;
  let afterLand: (() => void) | null = null;

  // Mood
  let excitement = 0.25;
  let happyTimer = 0;
  let happyKind: 'wiggle' | 'bow' = 'wiggle';
  let pantTimer = 0;
  let burstTimer = 0;
  let personality: Personality = 'tippyTaps';
  let personalityTimer = 0;
  let pendingRelease = false;

  // Idle glances
  let glanceTimer = 2;
  const glanceTarget = new THREE.Vector3();
  let glanceAtCamera = true;

  // Zoomies / drop / return
  let zoomieLeft = 0;
  let maneuver: Maneuver = 'arcSprint';
  let maneuverLeft = 0;
  let maneuverSpeed = 4;
  const maneuverTarget = { x: 0, z: 0 };
  let dropTarget: XZ | null = null;
  let dropPhase = 0; // 0 travel, 1 dip, 2 flourish
  let dropTimer = 0;
  let returnSpeed = 3.5;
  let relocating = false;
  let chaseTime = 0;
  /** Time into the lunge at a ball on the ground (-1: not lunging). */
  let lungeT = -1;
  /** The behaviour's copy of the gait's eased lunge carriage (is the head down yet?). */
  let lungeEst = 0;
  /** Missed lunges this chase: after one, the plain reach catches the ball too. */
  let lungeMisses = 0;
  let lungeCool = 0;
  /** Head still down after the catch (s). */
  let lungeHold = 0;
  /** Time spent perched on the steps reaching for a ball resting there. */
  let perchTime = 0;
  let eagerness = 1;
  /** Heading for the second bound, only while following through on a return climb. */
  let upperYaw: number | undefined;
  /** Settled into the sit on the step (hysteresis on the heading error). */
  let sitting = true;
  /** Holding a play bow / tippy taps while waiting for the throw (hysteresis). */
  let posing = false;
  /** 0 while the body is folded into a sit / play bow, 1 once it is up (see update's poseWeight). */
  let mobility = 1;
  /** Turning speed (rad/s) carried between frames for the angular acceleration limit. */
  let turnVel = 0;
  let turnedThisFrame = false;

  // Petting
  let petting = false;
  const petHand = new THREE.Vector3();
  let petOnHead = false;
  let petRub = 0;
  let petTime = 0;
  let petW = 0;
  /** Brisk body rubbing time (the scratch reflex needs a second or so of it). */
  let rubTime = 0;
  let kickW = 0;
  let kickSide = 1;
  /** Smoothed side of the hand (+1 the dog's left) for leaning the head into it. */
  let handSide = 0;

  // Attention (the pointer moving near the pup)
  let attentionLeft = 0;
  const attention = new THREE.Vector3();

  // Fetching by itself and offering the ball to the viewer
  const selfFetchAfter = opts.selfFetchAfter ?? Infinity;
  let ignoredFor = 0;
  let selfFetch = false;
  let offering = false;
  const offerSpot = { x: 0, z: 0 };
  let begLeft = 0;
  let begPoseTimer = 0;
  let begPoseLeft = 0;
  let begPose: 'tap' | 'bow' = 'tap';

  // Whistle: snapshot the destination, even when the camera follows the pup.
  let calledTo: XZ | null = null;
  let callWait = 0;
  let callCool = 0;
  let callPhase: 'hear' | 'come' | 'here' = 'hear';
  let greetLeft = 0;
  let hearSit = false;

  // Idle activities (see the header)
  const idleRange = opts.idleAfter ?? null;
  let idleOn = idleRange !== null;
  const rollIdle = (): number => (idleRange ? idleRange[0] + rng() * Math.max(0, idleRange[1] - idleRange[0]) : Infinity);
  /** Time at rest since the last activity (or interaction). */
  let boredFor = 0;
  let nextIdleAt = rollIdle();
  /** 0..1: builds up with running, makes a nap more likely. */
  let tired = 0;
  /** Hop-off-the-steps timer (see hopOff). */
  let hopWait = 0;
  /** Zoomies for the fun of it (no ball): they end by going home instead of dropping the ball. */
  let freeZoomies = false;
  // Nose to the ground
  let sniffWant = 0;
  let sniffOn = false;
  let sniffT = 0;
  // Wandering: a few stops, each with something to do there
  type StopAct = 'sniff' | 'look' | 'sit';
  interface Stop {
    x: number;
    z: number;
    lookX: number;
    lookZ: number;
    act: StopAct;
    dur: number;
    /** Patrol stop along the cedar fence. */
    fence?: boolean;
    /** Walking directly along the fence from the previous fence stop. */
    fenceFollow?: boolean;
    /** Yard-side normal of the fence at this stop (points away from the pickets). */
    fenceNx?: number;
    fenceNz?: number;
  }
  const stops: Stop[] = [];
  let stopIdx = 0;
  let dwelling = false;
  let dwellLeft = 0;
  let legTime = 0;
  let wanderSpeed = 0.6;
  let fencePatrol = false;
  let fenceSpeed = 0.5;
  /** Mid-sniff pause listening past the fence pickets (expressive). */
  let fenceListen = 0;
  // Napping
  type NapPhase = 'go' | 'circle' | 'down' | 'sleep' | 'wake' | 'stretch' | 'shake';
  let napPhase: NapPhase = 'go';
  let napT = 0;
  let napDur = 0;
  const napAt = { x: 0, z: 0 };
  let circleLeft = 0;
  let circleDir = 1;
  // Leaf chase
  let leaf: LeafSnapshot | null = null;
  let leafDecided = -1;
  let leafTarget = -1;
  let leafPhase: 'notice' | 'chase' | 'inspect' = 'notice';
  let leafT = 0;
  let leafPhaseT = 0;
  let noticeDur = 0.5;
  let pounces = 0;
  let inspectDur = 2;
  // Snow (Christmas mode)
  let snowing = false;
  type SnowPhase = 'go' | 'watch' | 'snap' | 'savour' | 'sniff' | 'shake';
  let snowPhase: SnowPhase = 'go';
  let snowPhaseT = 0;
  let snowT = 0;
  const snowAt = { x: 0, z: 0 };
  let flakesLeft = 0;
  const flake = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), active: false, t: 0, sway: 0, snapped: false };
  const flakeSnap: SnowFlakeSnapshot = { pos: flake.pos, active: false };
  let snapCaught = false;
  // Rolling on his back in the grass
  type RollPhase = 'go' | 'sniff' | 'down' | 'roll' | 'up' | 'shake';
  let rollPhase: RollPhase = 'go';
  let rollT = 0;
  let rollDur = 4;
  let rollSide = 1;
  const rollAt = { x: 0, z: 0 };
  /** How much he fancies a drink 0..1: running about builds it up. */
  let thirst = 0.2;
  /** Shake-off timer (s into the shake), -1 when not shaking. */
  let shakeT = -1;
  // Rain
  let raining = false;
  let coatWet = 0;

  // Expressions (opt-in, see DogBehaviorOptions.expressive). Every random draw for them goes through
  // `xr`, and none of this runs unless `expressive`, so the old paths are untouched without it.
  const expressive = opts.expressive === true;
  const xr = opts.expressiveRng ?? rng;
  /** The gait's pose weight last passed to update (is the sit settled?). */
  let poseW = 0;
  /** The callbacks last passed to update (for express()). */
  let lastCb: BehaviorCallbacks | null = null;
  // Barking: bursts of 1–3 barks with short gaps, then a cooldown
  let barkLeft = 0;
  let barkT = -1;
  let barkDur = 0.19;
  let barkGap = 0;
  let barkCool = 0;
  let barkInt = 0.8;
  let barkPitch = 1;
  let barkMuffled = false;
  // Curiosity head tilt (alternating sides)
  let tiltS = 0;
  let tiltSide = 1;
  let tiltAmt = 0.32;
  let tiltLeft = 0;
  let tiltCool = 0;
  /** How long the pointer has been hovering near the pup. */
  let attnTime = 0;
  // Ear flicks at rest
  let flickIn = 4;
  let flickT = -1;
  let flickEar = 0;
  let flyer: Flyer | Bird | null = null;
  let flyerSince = -Infinity;
  // Sitting at rest: now and then an ear-scratch, a sniff of the breeze, or a yawn
  type RestAct = 'scratch' | 'scent' | 'yawn';
  let restAct: RestAct | null = null;
  let restT = 0;
  let restDur = 0;
  let restIn = 10;
  let scratchSide = 1;
  const scentAt = new THREE.Vector3();
  let scentSniffT = 0;
  let scentSniffOn = false;
  // Waking from a nap with a yawn
  let wakeYawn = false;
  let yawned = false;
  // Dream twitches
  let twitchIn = 2;
  let twitchT = -1;
  let twitchDur = 0.2;
  let twitchPart = 0;
  // The ball held still or shaken over the pup (ANTICIPATING)
  const lastBallPos = new THREE.Vector3();
  let ballSpeedS = 0;
  let ballStill = 0;
  let ballShake = 0;
  let shakeReacted = false;
  let stalkW = 0;
  /** Teasing play (held close & slow on the ground): jump-snap and brief tug-of-war. */
  let teaseNearT = 0;
  let teaseCool = 0;
  let snapPhase: 'none' | 'crouch' | 'hop' = 'none';
  let snapT = 0;
  let snapDone = false;
  let snapOutcome: 'miss' | 'tug' | 'catch' = 'miss';
  let tugT = 0;
  let tugDur = 2.5;
  let tugPull = 0;
  let tugGrowlIn = 0;
  let tugShakeT = 0;
  let tugWonCatchPending = false;
  // Prey-shake of the caught ball
  let preyT = -1;
  let preyDur = 0.45;
  let growled = false;
  // Strolling: a weaving path and nose, now and then a freeze to listen
  let meander = 0;
  let meanderSeed = 0;
  let listenT = -1;
  let listenDur = 1.5;
  let listenIn = 8;
  const listenAt = new THREE.Vector3();

  const cmd: GaitCommand = {
    speed: 0,
    yawRate: 0,
    sitWeight: 1,
    playBowWeight: 0,
    tippyTapWeight: 0,
    excitement: 0.25,
    headLookWorld: null,
    jawOpenRad: 0,
    pantAmount: 0,
    petWeight: 0,
    kickWeight: 0,
    kickSide: 1,
    headTilt: 0,
    lieWeight: 0,
    sleepWeight: 0,
    sniffWeight: 0,
    sniffing: false,
    shakeWeight: 0,
  };
  // Shed visit (SHED_VISIT): up the steps, over the sill, turn on the mat, sit; and back out
  let visitPhase:
    | 'go' | 'climb' | 'up' | 'face' | 'peek' | 'in' | 'rest' | 'shake' | 'stretch' | 'turn' | 'peekOut' | 'out' | 'leap' | 'off'
    | 'toBowl' | 'drink' | 'fromBowl' | 'toDoor' | 'watch' | 'back' = 'go';
  /** Off to the water bowl on this visit; which end of the way there he's making for (0 corner, 1 bowl). */
  let visitDrink = false;
  let bowlLeg = 0;
  let drinkT = 0;
  let drinkDur = 0;
  let lapClock = 0;
  /** Sitting this long, he goes to the doorway to watch the rain or snow (Infinity: not this visit). */
  let visitWatchAfter = Infinity;
  let watchT = 0;
  let watchDur = 0;
  /** Seconds to the next drip on the nose, and into the shake of the head after one (-1: none). */
  let dripIn = 0;
  let dripT = -1;
  let stretchT = 0;
  type VisitPeekMode = 'none' | 'peekOnly' | 'peekIn';
  let visitPeekMode: VisitPeekMode = 'none';
  let visitPeekT = 0;
  let visitPeekDur = 2.8;
  let visitPeekTilted = false;
  let visitPeekedOut = false;
  /** Doors just swung open from shut: head over to peek round the doorframe once settled. */
  let doorPeekDue = false;
  let doorPeekDelay = 0;
  let visitLeft = 0;
  /** Sitting this long at a stretch undisturbed, he lies down (Infinity: not this visit). */
  let visitLieAfter = Infinity;
  let visitCalm = 0;
  /** Seconds since he lay down (-1 = sitting). */
  let visitLieT = -1;
  let visitShaken = false;
  /** Lying this long undisturbed, he falls asleep (Infinity: not this visit). */
  let visitSleepAfter = Infinity;
  /** Seconds lying undisturbed. */
  let visitDoze = 0;
  /** Has slept: he yawns as he wakes. */
  let visitSlept = false;
  let visitYawned = false;
  /** Pace on the way to the steps (m/s). */
  let visitPace = 1.1;
  /** Going in rather than to his spot by the steps, at the end of this walk home. */
  let headIn = false;
  /** Seconds before he'll think of going in again. */
  let shedWait = 0;
  /** Wanted outside: come straight back out. */
  let visitLeave = false;
  /** ...and in a hurry (a ball, a whistle): spring from the mat to the step instead of walking. */
  let visitRush = false;
  /** The ball was let go of meanwhile: chase it once down. */
  let visitThrow = false;
  /** The doors should close once he's clear (doorsOpen stays true until then). */
  let visitClose = false;
  const look = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  /** Scratch landing / perch spot (startJump copies its target). */
  const spot = new THREE.Vector3();
  /** Scratch steering target (steerTo reads it synchronously). */
  const aim = { x: 0, z: 0 };

  const enter = (s: DogBehaviorState): void => {
    if (state === 'CALLED' && s !== 'CALLED') calledTo = null;
    state = s;
    stateTime = 0;
    upperYaw = undefined;
    lungeT = -1;
    lungeMisses = 0;
    lungeCool = 0;
    if (s === 'ANTICIPATING') posing = false;
    if (s !== 'ANTICIPATING') {
      snapPhase = 'none';
      snapT = 0;
      snapDone = false;
      teaseNearT = 0;
    }
    if (s !== 'SNOW_PLAY') flake.active = false;
    if (s !== 'SNOW_PLAY' && s !== 'NAPPING' && s !== 'ROLLING') shakeT = -1;
    if (s !== 'WANDERING') {
      fencePatrol = false;
      fenceListen = 0;
    }
    restAct = null;
    flyer = null;
    flyerSince = -Infinity;
    listenT = -1;
    preyT = -1;
    twitchT = -1;
    stalkW = 0;
  };

  /** Up in the doorway or inside: only the visit itself may move him (the yard's shed is solid). */
  const visiting = (): boolean => state === 'SHED_VISIT' && visitPhase !== 'go';
  const visitAsleep = (): boolean => visiting() && visitPhase === 'rest' && !visitLeave && visitDoze > visitSleepAfter && visitLeft > SHED_WAKE;
  const visitFooting = (): boolean => visiting() && !['climb', 'up', 'leap', 'off'].includes(visitPhase);

  /** One frame of the straight walk to `to`, facing along it. True on arrival. */
  const shedStep = (to: XZ, dt: number, pace = SHED_PACE): boolean => {
    const dx = to.x - position.x;
    const dz = to.z - position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.004) {
      speed = 0;
      return true;
    }
    const want = Math.min(pace, Math.sqrt((pace > SHED_PACE ? 2.4 : 1.2) * d) + 0.02);
    speed += clamp(want - speed, (pace > SHED_PACE ? -3 : -1.5) * dt, (pace > SHED_PACE ? 2.4 : 1.2) * dt);
    const s = Math.min(1, (speed * dt) / d);
    const x = position.x + dx * s;
    const z = position.z + dz * s;
    position.set(x, getShedSurface(x, z)?.y ?? position.y, z);
    return false;
  };

  /** A leg across the shed floor: turn on the spot to face `to`, then walk there. True on arrival. */
  const shedLeg = (to: XZ, dt: number, pace: number): boolean => {
    const dx = to.x - position.x;
    const dz = to.z - position.z;
    if (speed < 0.02 && Math.hypot(dx, dz) > 0.05 && (turnToward(Math.atan2(dx, dz), visitRush ? 4.5 : 2.6, dt) > 0.02 || mobility < 0.95)) {
      speed = 0;
      return false;
    }
    return shedStep(to, dt, pace);
  };

  /**
   * The long stretch after a sleep, `t` s in: a deep bow with the fore legs out and the rump high,
   * then up and forward, trailing one hind leg and the other. True once it's over.
   */
  const applyStretch = (t: number): boolean => {
    const f = clamp(t / STRETCH_FORE, 0, 1);
    const h = clamp((t - STRETCH_FORE - 0.35) / (STRETCH_DUR - STRETCH_FORE - 0.6), 0, 1);
    cmd.playBowWeight = f < 0.86 ? 1 : 0;
    cmd.stretchFore = smoothstep(0.12, 0.45, f) * (1 - smoothstep(0.78, 0.98, f));
    cmd.stretchHind = h > 0 && h < 1 ? smoothstep(0, 0.12, h) * (1 - smoothstep(0.85, 1, h)) : 0;
    cmd.earBack = 0.45;
    cmd.headLookWorld = null;
    return t > STRETCH_DUR;
  };

  const home = (): { x: number; y: number; z: number } => (doorsOpen ? (raining ? ASIDE_DRY_POS : ASIDE_POS) : STEP_POS);
  const restYaw = (): number => (doorsOpen ? REST_YAW_ASIDE : REST_YAW_STEP);
  const fwdX = (): number => Math.sin(yaw);
  const fwdZ = (): number => Math.cos(yaw);

  const startJump = (cb: BehaviorCallbacks, to: THREE.Vector3, apex: number, duration: number, then: (() => void) | null, stairYaw?: number): void => {
    const from = position.clone();
    jumpTo.copy(to);
    jumpLeft = duration;
    jumpDur = duration;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    jumpYaw = stairYaw ?? (Math.hypot(dx, dz) > 0.05 ? Math.atan2(dx, dz) : yaw);
    afterLand = then;
    cb.onStartJump({ from, to: to.clone(), apexHeight: apex, duration, stairYaw });
  };

  /** Safe landing spot on the ground (never inside obstacles / step boxes). */
  const groundSpot = (x: number, z: number, out: THREE.Vector3): THREE.Vector3 => {
    const r = resolveYardCollision(x, z, DOG_RADIUS, doorsOpen, false, DOG_YARD_BOUNDS);
    return out.set(r.x, getYardSurface(r.x, r.z).y, r.z);
  };

  /**
   * Turn toward a heading with a turn-rate limit. The turn spins up and slows into the heading at
   * a finite angular acceleration (the paws step round with it; an instant 4.5 rad/s spin left
   * them behind). Returns |heading error|.
   */
  const turnToward = (targetYaw: number, maxRate: number, dt: number): number => {
    const err = wrapAngle(targetYaw - yaw);
    turnedThisFrame = true;
    if (dt <= 0) return Math.abs(err);
    const vMax = Math.min(maxRate * mobility, Math.sqrt(2 * YAW_ACCEL * Math.abs(err)));
    const want = clamp(err / dt, -vMax, vMax);
    turnVel += clamp(want - turnVel, -YAW_ACCEL * dt, YAW_ACCEL * dt);
    let step = turnVel * dt;
    if (Math.sign(step) === Math.sign(err) && Math.abs(step) > Math.abs(err)) step = err;
    turnVel = step / dt;
    yaw = wrapAngle(yaw + step);
    yawRate = step / dt;
    return Math.abs(err - step);
  };

  /**
   * Steer toward `target` (routing around the shed), accelerate to `topSpeed`, slow for sharp
   * turns and arrival. Returns the remaining straight-line distance.
   */
  const steerTo = (target: XZ, topSpeed: number, dt: number, arrive = 0.0, yawBias = 0): number => {
    const dist = Math.hypot(target.x - position.x, target.z - position.z);
    const wp = nextWaypointAroundShed({ x: position.x, z: position.z }, target, DOG_RADIUS, doorsOpen, DOG_YARD_BOUNDS);
    const wdx = wp.x - position.x;
    const wdz = wp.z - position.z;
    let desiredYaw = Math.hypot(wdx, wdz) > 1e-3 ? Math.atan2(wdx, wdz) : yaw;
    // A meander off the straight line (only on a clear run to the target, fading out on arrival)
    if (yawBias !== 0 && wp.x === target.x && wp.z === target.z) desiredYaw += yawBias * smoothstep(0.5, 1.5, dist);
    const maxRate = lerp(6.5, 3.4, clamp(speed / 4.5, 0, 1)) * (1 + burstTimer * 0.2);
    const err = Math.abs(wrapAngle(desiredYaw - yaw));
    turnToward(desiredYaw, maxRate, dt);
    // Leave walk and trot alone; ease into a 20% reduction at a sprint. Apply the
    // ceiling after eagerness and click bursts, not just to the base chase speed.
    const requested = topSpeed * (1 + Math.min(burstTimer, 1) * 0.15);
    const runScale = 1 - 0.2 * smoothstep(2.15, 4.2, requested);
    let want = Math.min(MAX_RUN_SPEED, requested * runScale) * mobility;
    // Slow into sharp turns, and brake for the arrival point
    want = Math.min(want, lerp(want, 0.35, clamp((err - 0.5) / 1.8, 0, 1)));
    if (arrive >= 0) want = Math.min(want, Math.sqrt(2 * 3.2 * Math.max(0, dist - arrive)) + 0.05);
    const accel = want > speed ? 4.2 : 7.5;
    speed += clamp(want - speed, -accel * dt, accel * dt);
    if (dist <= arrive + 0.02 && want < 0.2) speed = Math.max(0, speed - 7.5 * dt);
    const step = Math.min(speed * dt, dist + 0.05);
    let nx = position.x + fwdX() * step;
    let nz = position.z + fwdZ() * step;
    const res = resolveYardCollision(nx, nz, DOG_RADIUS, doorSwing, false, DOG_YARD_BOUNDS);
    nx = res.x;
    nz = res.z;
    position.set(nx, getYardSurface(nx, nz).y, nz);
    return dist;
  };

  const brake = (dt: number): void => {
    speed = Math.max(0, speed - 7.5 * dt);
    if (onStep(position)) speed = 0;
    if (speed > 0) {
      const res = resolveYardCollision(position.x + fwdX() * speed * dt, position.z + fwdZ() * speed * dt, DOG_RADIUS, doorSwing, false, DOG_YARD_BOUNDS);
      position.set(res.x, getYardSurface(res.x, res.z).y, res.z);
    }
  };

  /**
   * Clear ground to hop onto / off the steps from while chasing. With the doors open their swing
   * keep-outs cover the front approach, so use the gap straight out from the doorway instead
   * (a hop from there passes between the open leaves).
   */
  const stepApproach = (): XZ => (doorsOpen ? { x: SHED.door.centerX, z: SHED.halfD + 1.32 } : getStepFrontApproach());

  /**
   * Where to stand on the steps so the mouth reaches a ball resting on a tread: one mouth-length
   * back from the ball along the line from the front approach, kept on the treads.
   */
  const stepPerch = (ballPos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    const front = stepApproach();
    const dx = ballPos.x - front.x;
    const dz = ballPos.z - front.z;
    const l = Math.hypot(dx, dz) || 1;
    const halfW = SHED.steps.width / 2 - 0.1;
    const x = clamp(ballPos.x - (dx / l) * MOUTH_AHEAD, SHED.steps.centerX - halfW, SHED.steps.centerX + halfW);
    const zBack = SHED.halfD + 0.09;
    const z = clamp(
      ballPos.z - (dz / l) * MOUTH_AHEAD,
      zBack,
      SHED.halfD + SHED.steps.zBackOffset + SHED.steps.treadDepth * (1 + SHED.steps.lowDepthScale) - 0.04
    );
    return out.set(x, getYardSurface(x, z).y, z);
  };

  const mouthPos = (out: THREE.Vector3): THREE.Vector3 =>
    out.set(position.x + fwdX() * MOUTH_AHEAD, position.y + MOUTH_UP, position.z + fwdZ() * MOUTH_AHEAD);

  const pickPersonality = (ballPos: THREE.Vector3, allowHop = true): void => {
    const opts: Personality[] = ['tippyTaps', 'playBow', 'bouncyShift', 'tippyTaps'];
    const s = getYardSurface(position.x, position.z).surface;
    if (allowHop && s === 'stepHigh' && Math.hypot(ballPos.x - position.x, ballPos.z - position.z) < 3.2 && rng() < 0.45) {
      personality = 'stepDownHop';
    } else {
      personality = opts[Math.floor(rng() * opts.length) % opts.length];
    }
    personalityTimer = 1.4 + rng() * 1.8;
  };

  const startZoomies = (): void => {
    enter('ZOOMIES');
    zoomieLeft = 2.5 + rng() * 4.0;
    eagerness = 0.85 + rng() * 0.3;
    nextManeuver(true);
  };

  const visibleTarget = (minFromSteps = 0.8): XZ => sampleVisibleYardPoint(rng, minFromSteps, doorsOpen);

  const nextManeuver = (first = false): void => {
    const r = rng();
    const outside = position.z < VISIBLE_YARD_BOUNDS.minZ - 0.5;
    if (first || outside || r < 0.34) maneuver = 'arcSprint';
    else if (r < 0.6) maneuver = 'juke';
    else if (r < 0.85) maneuver = 'proudTrot';
    else maneuver = 'playBowTease';
    switch (maneuver) {
      case 'arcSprint': {
        const t = visibleTarget();
        maneuverTarget.x = t.x;
        maneuverTarget.z = t.z;
        maneuverSpeed = (3.4 + rng() * 1.2) * eagerness;
        maneuverLeft = 2.6;
        break;
      }
      case 'juke': {
        const turn = (rng() < 0.5 ? -1 : 1) * (1.6 + rng() * 1.0);
        const d = 1.4 + rng() * 1.2;
        const a = yaw + turn;
        maneuverTarget.x = clamp(position.x + Math.sin(a) * d, VISIBLE_YARD_BOUNDS.minX + 0.4, VISIBLE_YARD_BOUNDS.maxX - 0.4);
        maneuverTarget.z = clamp(position.z + Math.cos(a) * d, VISIBLE_YARD_BOUNDS.minZ + 0.3, VISIBLE_YARD_BOUNDS.maxZ - 0.4);
        maneuverSpeed = (3.0 + rng() * 1.0) * eagerness;
        maneuverLeft = 1.2;
        break;
      }
      case 'proudTrot': {
        const t = visibleTarget();
        maneuverTarget.x = t.x;
        maneuverTarget.z = t.z;
        maneuverSpeed = 1.6 + rng() * 0.4;
        maneuverLeft = 0.7 + rng() * 0.5;
        break;
      }
      case 'playBowTease':
        maneuverLeft = 0.6 + rng() * 0.5;
        maneuverSpeed = 0;
        // (zoomies without the ball: "chase me!")
        if (expressive && freeZoomies && xr() < 0.6) requestBark(xr() < 0.4 ? 2 : 1, 0.9);
        break;
    }
  };

  const beginReturn = (reloc: boolean): void => {
    relocating = reloc;
    returnSpeed = reloc ? 1.1 : rng() < 0.55 ? 3.2 + rng() * 1.0 : 1.7 + rng() * 0.4;
    headIn = idleOn && doorsOpen && (raining || (snowing && (!reloc || rng() < 0.5)));
    enter('RETURNING');
  };

  /** Where to bring the ball, from the caller's camera-aware picker (copied into offerSpot). */
  const planOffer = (): boolean => {
    const s = opts.offerSpot?.(position) ?? null;
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) return false;
    offerSpot.x = s.x;
    offerSpot.z = s.z;
    return true;
  };

  const lyingDown = (): boolean => state === 'NAPPING' && (napPhase === 'down' || napPhase === 'sleep');
  const greeting = (): boolean => state === 'CALLED' && callPhase === 'here';
  /** On his back with his belly in the air: rub it. */
  const bellyUp = (): boolean => state === 'ROLLING' && rollPhase === 'roll';
  const atRest = (): boolean => (state === 'IDLE_STOOP' || state === 'BEGGING' || greeting() || lyingDown() || bellyUp() || (visiting() && visitPhase === 'rest')) && jumpLeft <= 0 && !carrying;

  const settle = (): void => {
    if (coatWet > WET_SHAKE) {
      // Home, out of the rain, and soaked: shake it off before sitting down
      startShake();
      return;
    }
    enter('IDLE_STOOP');
    speed = 0;
    sitting = false;
    if (!relocating) pantTimer = 4 + rng() * 4;
    relocating = false;
    glanceTimer = 1 + rng() * 2;
    if (idleRange) {
      boredFor = 0;
      nextIdleAt = rollIdle();
    }
  };

  const canVisit = (): boolean => doorsOpen && canWalkInShed(STEP_POS, DOOR_MAT, SHED_RADIUS, doorSwing);

  /** Off into the shed, at `pace` as far as the steps (optionally peeking round the doorframe first). */
  const startVisit = (pace = 1.1, peekMode: VisitPeekMode = 'none', errand: 'drink' | 'watch' | 'sit' | null = null): void => {
    visitPhase = 'go';
    visitPeekMode = peekMode;
    visitPeekT = 0;
    visitPeekDur = 2.6 + (peekMode === 'none' ? 0 : rng() * 0.7);
    visitPeekTilted = false;
    visitPeekedOut = false;
    doorPeekDue = false;
    visitLeave = visitRush = visitThrow = visitClose = visitShaken = visitSlept = visitYawned = false;
    visitPace = pace;
    visitLieT = -1;
    visitCalm = visitDoze = 0;
    visitLeft = 14 + rng() * 10;
    visitLieAfter = visitSleepAfter = Infinity;
    if (idleOn && (raining || snowing)) {
      // Sheltering: a long stay, lying down and dozing off
      visitLeft = (raining ? 70 : 45) + rng() * 50;
      visitLieAfter = 5 + rng() * 6;
      visitSleepAfter = 14 + rng() * 20;
    } else if (rng() < 0.6) {
      visitLieAfter = 5 + rng() * 3;
      visitLeft += 16;
      // (now and then a proper nap on the mat)
      if (idleOn && rng() < 0.4) {
        visitSleepAfter = 6 + rng() * 6;
        visitLeft += 25;
      }
    }
    // A drink while he's in there if he's thirsty; sheltering, some time at the door watching it come down
    visitDrink = errand === 'drink' || (expressive && errand === null && idleOn && xr() < thirst * 0.9);
    visitWatchAfter = errand === 'watch' ? 0.5 : expressive && errand === null && idleOn && (raining || snowing) && xr() < 0.7 ? 2 + xr() * 3 : Infinity;
    enter('SHED_VISIT');
  };

  /** The things the pup does by itself (they keep the "left alone" clock running). */
  const onItsOwn = (): boolean =>
    state === 'WANDERING' || state === 'NAPPING' || state === 'LEAF_CHASE' || state === 'SNOW_PLAY' || state === 'ROLLING' || (state === 'ZOOMIES' && freeZoomies);

  const resetSniff = (): void => {
    sniffWant = 0;
    sniffOn = false;
    sniffT = 0;
  };

  /** Sniff in bursts (quick little nose bobs) with pauses between them. */
  const sniffBursts = (dt: number): void => {
    sniffT -= dt;
    if (sniffT <= 0) {
      sniffOn = !sniffOn;
      sniffT = sniffOn ? 0.45 + rng() * 0.5 : 0.3 + rng() * 0.9;
    }
  };

  /**
   * Up on the steps at the start of an outing: turn toward the clear ground in front of them
   * (biased toward where it's heading) and hop down. Returns true while that is still going on.
   */
  const hopOff = (dt: number, cb: BehaviorCallbacks, toward: XZ): boolean => {
    if (!onStep(position)) {
      hopWait = 0;
      return false;
    }
    if (jumpLeft > 0) return true;
    brake(dt);
    hopWait += dt;
    const front = stepApproach();
    const bdx = toward.x - front.x;
    const bdz = toward.z - front.z;
    const bl = Math.hypot(bdx, bdz) || 1;
    const to = groundSpot(front.x + (bdx / bl) * 0.35, front.z + Math.max(0.05, (bdz / bl) * 0.35), spot);
    const err = turnToward(Math.atan2(to.x - position.x, to.z - position.z), 6, dt);
    if (mobility > 0.9 && (err < 0.5 || hopWait > 0.9)) {
      hopWait = 0;
      startJump(cb, to, Math.max(position.y, to.y) + 0.18, 0.42, () => {
        speed = Math.min(speed, 1);
      });
    }
    return true;
  };

  const canSelfFetch = (ball: BallSnapshot): boolean => {
    const bs = getYardSurface(ball.pos.x, ball.pos.z).surface;
    const ballOnSteps = bs === 'stepHigh' || bs === 'stepLow';
    const still = ball.state === 'free' && ball.vel.lengthSq() < 0.01;
    return still && !ballOnSteps && planOffer() && Math.hypot(ball.pos.x - offerSpot.x, ball.pos.z - offerSpot.z) > 1.2;
  };

  const startSelfFetch = (): void => {
    ignoredFor = 0;
    selfFetch = true;
    chaseTime = 0;
    perchTime = 0;
    eagerness = 0.42;
    excitement = 0.8;
    enter(onStep(position) ? 'LEAP_OFF_STOOP' : 'CHASING');
  };

  const startWander = (): void => {
    stops.length = 0;
    const pool = getSniffSpots().slice();
    let from: XZ = onStep(position) ? stepApproach() : { x: position.x, z: position.z };
    const n = 3 + Math.floor(rng() * 3);
    for (let k = 0; k < n; k++) {
      if (rng() < 0.22 || pool.length === 0) {
        // Stop somewhere on the lawn to look about (or sit a while)
        const p = sampleVisibleYardPoint(rng, 1.2, doorsOpen);
        stops.push({ x: p.x, z: p.z, lookX: p.x, lookZ: p.z, act: rng() < 0.45 ? 'sit' : 'look', dur: 2.5 + rng() * 3.5 });
        from = p;
        continue;
      }
      // The nearest of a few random candidates: a meander, not a beeline across the yard
      let best = -1;
      let bestD = Infinity;
      for (let c = 0; c < 3; c++) {
        const i = Math.floor(rng() * pool.length) % pool.length;
        const d = Math.hypot(pool[i].x - from.x, pool[i].z - from.z);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const s = pool.splice(best, 1)[0];
      const st = sniffStance(s, from, 0.22, DOG_RADIUS, doorsOpen);
      stops.push({ x: st.x, z: st.z, lookX: s.x, lookZ: s.z, act: 'sniff', dur: 2 + rng() * 3.5 });
      from = st;
    }
    stopIdx = 0;
    dwelling = false;
    legTime = 0;
    wanderSpeed = 0.5 + rng() * 0.3;
    fencePatrol = false;
    fenceListen = 0;
    if (expressive) {
      meander = 0;
      meanderSeed = xr() * Math.PI * 2;
      listenIn = 5 + xr() * 10;
    }
    sitting = false;
    resetSniff();
    enter('WANDERING');
  };

  /** Walk out to a clear stretch of the cedar fence and nose along the pickets for 2–3 stops. */
  const startFencePatrol = (): void => {
    stops.length = 0;
    let totalW = 0;
    for (const s of FENCE_STRETCHES) totalW += s.weight;
    let pick = rng() * totalW;
    let stretch = FENCE_STRETCHES[0];
    for (const s of FENCE_STRETCHES) {
      pick -= s.weight;
      if (pick <= 0) {
        stretch = s;
        break;
      }
    }
    const avail = stretch.max - stretch.min;
    const span = Math.min(avail, 2.4 + rng() * 1.6);
    const startMin = stretch.min + rng() * Math.max(0, avail - span);
    const nStops = rng() < 0.35 ? 2 : 3;
    // Start at the end closer to Tuck so he doesn't walk past the whole stretch first
    const pt = (u: number): XZ => (stretch.axis === 'x' ? { x: u, z: stretch.line + stretch.nz * 0.38 } : { x: stretch.line + stretch.nx * 0.38, z: u });
    const a = pt(startMin);
    const b = pt(startMin + span);
    const rev = Math.hypot(b.x - position.x, b.z - position.z) < Math.hypot(a.x - position.x, a.z - position.z);
    for (let k = 0; k < nStops; k++) {
      const f = nStops > 1 ? k / (nStops - 1) : 0;
      const u = startMin + (rev ? 1 - f : f) * span;
      const raw = pt(u);
      const r = resolveYardCollision(raw.x, raw.z, DOG_RADIUS, doorsOpen, false, DOG_YARD_BOUNDS);
      const lookX = stretch.axis === 'x' ? u : stretch.line;
      const lookZ = stretch.axis === 'x' ? stretch.line : u;
      stops.push({
        x: r.x,
        z: r.z,
        lookX,
        lookZ,
        act: 'sniff',
        dur: 2.2 + rng() * 2.0,
        fence: true,
        fenceFollow: k > 0,
        fenceNx: stretch.nx,
        fenceNz: stretch.nz,
      });
    }
    stopIdx = 0;
    dwelling = false;
    legTime = 0;
    wanderSpeed = 0.95 + rng() * 0.25;
    fenceSpeed = 0.46 + rng() * 0.12;
    fencePatrol = true;
    fenceListen = 0;
    if (expressive) {
      meander = 0;
      meanderSeed = xr() * Math.PI * 2;
      listenIn = 7 + xr() * 10;
    }
    sitting = false;
    resetSniff();
    enter('WANDERING');
  };

  const startNap = (): void => {
    const s = opts.napSpot?.(position) ?? null;
    // Nowhere sunny in view: the warm bricks at the right end of the apron
    const p = s && Number.isFinite(s.x) && Number.isFinite(s.z) ? s : { x: SHED.brickMaxX - 0.55, z: SHED.halfD + SHED.brickDepth * 0.5 };
    const r = resolveYardCollision(p.x, p.z, DOG_RADIUS + 0.1, doorsOpen, false);
    napAt.x = r.x;
    napAt.z = r.z;
    napPhase = 'go';
    napT = 0;
    resetSniff();
    enter('NAPPING');
  };

  const startFreeZoomies = (): void => {
    freeZoomies = true;
    startZoomies();
    zoomieLeft = 4 + rng() * 4;
  };

  /** Off to a clear patch of lawn for a good roll. */
  const startRoll = (): void => {
    let p = sampleVisibleYardPoint(rng, 1.4, doorsOpen);
    for (let k = 0; k < 6 && getYardSurface(p.x, p.z).surface !== 'lawn'; k++) p = sampleVisibleYardPoint(rng, 1.4, doorsOpen);
    rollAt.x = p.x;
    rollAt.z = p.z;
    rollPhase = 'go';
    rollT = 0;
    rollSide = rng() < 0.5 ? 1 : -1;
    rollDur = 3.4 + rng() * 2.8;
    sitting = false;
    resetSniff();
    enter('ROLLING');
  };

  /** Out onto the lawn to snap at snowflakes. */
  const startSnowPlay = (shakeOnly = false): void => {
    const p = sampleVisibleYardPoint(rng, 1.3, doorsOpen);
    snowAt.x = p.x;
    snowAt.z = p.z;
    flakesLeft = 3 + Math.floor(rng() * 4);
    snowPhase = shakeOnly ? 'shake' : 'go';
    snowPhaseT = 0;
    snowT = 0;
    shakeT = shakeOnly ? 0 : -1;
    sitting = false;
    resetSniff();
    enter('SNOW_PLAY');
  };

  /**
   * A flake drifting down to just in front of the nose in a couple of seconds (aimed where the
   * mouth is now, with a little wind drift and sway on the way).
   */
  const spawnFlake = (): void => {
    mouthPos(tmp);
    const T = 2.0 + rng() * 1.4;
    const side = (rng() - 0.5) * 0.24;
    const ahead = 0.04 + rng() * 0.14;
    const tx = tmp.x + fwdX() * ahead + fwdZ() * side;
    const tz = tmp.z + fwdZ() * ahead - fwdX() * side;
    const ty = tmp.y + 0.03;
    flake.vel.set((rng() - 0.5) * 0.24, -(0.42 + rng() * 0.16), (rng() - 0.5) * 0.24);
    flake.pos.set(tx - flake.vel.x * T, ty - flake.vel.y * T, tz - flake.vel.z * T);
    flake.t = 0;
    flake.sway = rng() * 6.283;
    flake.active = true;
    flake.snapped = false;
  };

  /** A shake-off right here (SNOW_PLAY's last phase; no flakes). Then home, which is where it is. */
  function startShake(): void {
    snowPhase = 'shake';
    snowPhaseT = 0;
    snowT = 0;
    flakesLeft = 0;
    shakeT = 0;
    sitting = false;
    resetSniff();
    enter('SNOW_PLAY');
  }

  /** Shake-off envelope 0..1 for the gait (`u` = time into the shake / SHAKE_DUR). */
  const shakeEnvelope = (u: number): number => smoothstep(0, 0.12, u) * (1 - smoothstep(0.78, 1, u));

  // ---------------- Expressions ----------------

  /** Dreaming: a paw, an ear or the tail twitches now and then; once in a while all four paws
   *  paddle (running in the dream), with a muffled "wuff". */
  const dream = (dt: number): void => {
    if (twitchT >= 0) {
      twitchT += dt;
      const u = twitchT / twitchDur;
      if (u >= 1) twitchT = -1;
      else {
        cmd.twitchWeight = twitchPart === 7 ? smoothstep(0, 0.2, u) * (1 - smoothstep(0.75, 1, u)) : Math.sin(Math.PI * u);
        cmd.twitchPart = twitchPart;
      }
    } else if ((twitchIn -= dt) <= 0) {
      twitchIn = 1.5 + xr() * 5;
      twitchT = 0;
      const r = xr();
      if (r < 0.45) {
        twitchPart = Math.floor(xr() * 4) % 4;
        twitchDur = 0.14 + xr() * 0.1;
      } else if (r < 0.7) {
        twitchPart = xr() < 0.5 ? 4 : 5;
        twitchDur = 0.12;
      } else if (r < 0.86) {
        twitchPart = 6;
        twitchDur = 0.25;
      } else {
        twitchPart = 7;
        twitchDur = 1.2 + xr();
        if (xr() < 0.45) dreamBark();
      }
    }
  };

  /** Ask for a burst of `n` barks (1–3). Not with the ball, asleep, mid-burst or cooling down. */
  const requestBark = (n: number, intensity: number): boolean => {
    if (!expressive || carrying || barkT >= 0 || barkLeft > 0 || barkCool > 0) return false;
    if ((state === 'NAPPING' && napPhase === 'sleep') || visitAsleep()) return false;
    barkLeft = clamp(Math.round(n), 1, 3);
    barkGap = 0.03;
    barkInt = clamp(intensity, 0, 1);
    barkMuffled = false;
    return true;
  };

  /** Dreaming: a muffled "wuff" or two with the mouth barely moving. */
  const dreamBark = (): void => {
    if (barkT >= 0 || barkLeft > 0) return;
    barkLeft = xr() < 0.4 ? 2 : 1;
    barkGap = 0.05;
    barkInt = 0.2;
    barkMuffled = true;
  };

  /** Runs the bark burst (every frame, mid-hop too) and shapes the pulse for the gait. */
  const tickBark = (dt: number, cb: BehaviorCallbacks): void => {
    barkCool = Math.max(0, barkCool - dt);
    // Never with the ball in the mouth
    if (carrying && !barkMuffled) {
      barkLeft = 0;
      barkT = -1;
    }
    if (barkT >= 0) {
      barkT += dt;
      if (barkT >= barkDur) {
        barkT = -1;
        if (barkLeft > 0) barkGap = 0.16 + xr() * 0.17;
        else barkCool = barkMuffled ? 3 : 2.8 + xr() * 3.5;
      }
    } else if (barkLeft > 0) {
      barkGap -= dt;
      if (barkGap <= 0) {
        barkLeft--;
        barkT = 0;
        barkDur = barkMuffled ? 0.13 : 0.16 + xr() * 0.06;
        // (each bark of a burst a touch lower; harder barks pitch up)
        barkPitch = (0.95 + xr() * 0.1) * (1 + 0.1 * (barkInt - 0.7)) * (1 - 0.025 * barkLeft);
        cb.onBark?.(barkMuffled ? barkInt : clamp(barkInt * (0.88 + 0.12 * xr()), 0, 1), barkPitch, barkMuffled);
      }
    }
    if (barkT >= 0) {
      // Pop open, a beat held, snap shut
      const u = barkT / barkDur;
      cmd.barkWeight = smoothstep(0, 0.2, u) * (1 - smoothstep(0.55, 0.92, u)) * (barkMuffled ? 0.12 : 1);
      cmd.barkIntensity = barkInt;
    }
  };

  /** A curiosity tilt of the head, to the other side from the last one unless `side` is given. */
  const startTilt = (dur: number, side = -tiltSide): void => {
    tiltSide = side >= 0 ? 1 : -1;
    tiltAmt = 0.26 + xr() * 0.16;
    tiltLeft = dur;
  };

  // Follow one fluttering across the lawn, not whichever happens to be closest each frame.
  // Keep it in sight a little farther and wider than we'd first notice it (head yaw limit 1.15 rad).
  const flyerRange = (f: Flyer | Bird, following: boolean): number => {
    if (f.state !== 'fly' || f.scale < 0.5) return Infinity;
    const dx = f.at.x - position.x;
    const dz = f.at.z - position.z;
    // From the bricks beside the steps, the open right door hides the near side of the apron.
    if (doorsOpen && dz < -0.6 * dx) return Infinity;
    const flat = Math.hypot(dx, dz);
    if (dx * fwdX() + dz * fwdZ() < flat * (following ? 0.45 : 0.6)) return Infinity;
    return Math.hypot(flat, f.at.y - (position.y + 0.4));
  };

  const watchFlyer = (): void => {
    const age = stateTime - flyerSince;
    if (flyer && (age >= 4 || flyerRange(flyer, true) > (flyer === opts.bird ? 6.5 : 3.8))) flyer = null;
    if (!flyer && age >= 9) {
      // The red flash of a cardinal catches his eye from farther across the lawn.
      if (opts.bird && flyerRange(opts.bird, false) < 5.5) flyer = opts.bird;
      else if (opts.butterflies) {
        let nearest = 3;
        for (const f of opts.butterflies) {
          const d = flyerRange(f, false);
          if (d < nearest) {
            flyer = f;
            nearest = d;
          }
        }
      }
      if (flyer) flyerSince = stateTime;
    }
    if (flyer) {
      cmd.headLookWorld = look.copy(flyer.at);
      cmd.earPerk = 0.8;
    }
  };

  /** Sitting at rest: an ear-scratch, a sniff of the breeze or a yawn (`kind` forces one). */
  const startRestAct = (cb: BehaviorCallbacks | null, kind?: RestAct): void => {
    const r = xr();
    restAct = kind ?? (r < 0.42 ? 'scratch' : r < 0.84 ? 'scent' : 'yawn');
    restT = 0;
    if (restAct === 'scratch') {
      restDur = 1.6 + xr() * 0.9;
      scratchSide = xr() < 0.5 ? 1 : -1;
      cb?.onScratch?.(restDur, scratchSide);
    } else if (restAct === 'scent') {
      restDur = 1.8 + xr() * 1.4;
      const a = Math.atan2(UPWIND.x, UPWIND.z) + (xr() - 0.5) * 0.8;
      scentAt.set(position.x + Math.sin(a) * 2.5, position.y + 1.1 + xr() * 0.5, position.z + Math.cos(a) * 2.5);
      scentSniffT = 0.3;
      scentSniffOn = false;
    } else {
      restDur = 1.6;
      cb?.onYawn?.();
    }
  };

  /** The rest action's pose (inside IDLE_STOOP; false once it's over). */
  const applyRestAct = (dt: number): boolean => {
    if (!restAct) return false;
    restT += dt;
    const u = restT / restDur;
    if (u >= 1) {
      restAct = null;
      restIn = 9 + xr() * 16;
      return false;
    }
    if (restAct === 'scratch') {
      cmd.scratchWeight = smoothstep(0, 0.18, u) * (1 - smoothstep(0.84, 1, u));
      cmd.scratchSide = scratchSide;
      // (looking ahead: the gait turns the head toward the paw itself)
      cmd.headLookWorld = look.set(position.x + fwdX() * 1.5, position.y + 0.25, position.z + fwdZ() * 1.5);
      cmd.earRelax = 0.5;
    } else if (restAct === 'scent') {
      const w = smoothstep(0, 0.22, u) * (1 - smoothstep(0.82, 1, u));
      cmd.airScentWeight = w;
      scentSniffT -= dt;
      if (scentSniffT <= 0) {
        scentSniffOn = !scentSniffOn;
        scentSniffT = scentSniffOn ? 0.35 + xr() * 0.4 : 0.25 + xr() * 0.5;
      }
      cmd.sniffing = scentSniffOn && w > 0.5;
      cmd.headLookWorld = look.copy(scentAt);
      cmd.earPerk = 0.5 * w;
    } else {
      cmd.yawnWeight = smoothstep(0, 0.35, u) * (1 - smoothstep(0.65, 1, u));
      cmd.headLookWorld = look.set(position.x + fwdX() * 1.2, position.y + 1.1, position.z + fwdZ() * 1.2);
      cmd.earBack = 0.4;
    }
    return true;
  };

  /** Pick something to do after a while at rest. Returns false if nothing suits right now. */
  const startIdleActivity = (ball: BallSnapshot, leavingShed = false): boolean => {
    const choices: Array<[() => void, number]> = [];
    if (ignoredFor > selfFetchAfter && canSelfFetch(ball)) choices.push([startSelfFetch, 3]);
    // (in the rain: mostly a nap somewhere dry, now and then a quick look round the wet yard)
    choices.push([startWander, raining ? 1 : 3]);
    // (just out of the shed: something on his feet, before he goes back in)
    if (!leavingShed) {
      choices.push([startNap, raining ? 3 + tired * 4 : 1.2 + tired * 4]);
      if (shedWait <= 0 && canVisit()) {
        choices.push([() => startVisit(1.1, !raining && !snowing && rng() < 0.4 ? 'peekIn' : 'none'), raining || snowing ? 4 : 1.2]);
      }
    }
    if (expressive) {
      if (!raining) choices.push([startRoll, snowing ? 2 : 1.1]);
      if (!leavingShed && thirst > 0.3 && shedWait <= 0 && canVisit()) choices.push([() => startVisit(1.1, 'none', 'drink'), 1.8 * thirst]);
    }
    if (tired < 0.5) choices.push([startFreeZoomies, raining ? 0.4 : 1]);
    if (snowing) choices.push([() => startSnowPlay(), 3.5]);
    if (!raining) choices.push([startFencePatrol, opts.preferFence?.() ? 2.5 : 0.9]);
    let total = 0;
    for (const [, w] of choices) total += w;
    let r = rng() * total;
    for (const [start, w] of choices) {
      r -= w;
      if (r <= 0) {
        start();
        if (leavingShed && raining && state === 'WANDERING') stops.length = Math.min(stops.length, 2);
        return true;
      }
    }
    return false;
  };

  /** An outing is over: amble home (or now and then, after a stroll, a nap). */
  const finishOuting = (): void => {
    resetSniff();
    if (!fencePatrol && state === 'WANDERING' && idleOn && !(raining && canVisit()) && rng() < 0.2) {
      startNap();
      return;
    }
    beginReturn(true);
  };

  const startLeafChase = (l: LeafSnapshot): void => {
    leafTarget = l.id;
    leafPhase = 'notice';
    leafT = 0;
    leafPhaseT = 0;
    noticeDur = 0.35 + rng() * 0.5;
    pounces = 0;
    resetSniff();
    freeZoomies = false;
    enter('LEAF_CHASE');
    if (expressive) {
      // "What's that?": a tilt of the head, and now and then an alarm bark
      startTilt(noticeDur + 0.25, xr() < 0.5 ? 1 : -1);
      if (xr() < 0.45) requestBark(1, 0.85);
    }
  };

  /** Only on the ground. Finish a catch or a shake first; don't interrupt a stair climb. */
  const answerCall = (): void => {
    if (visiting()) {
      visitLeave = visitRush = true;
      return;
    }
    if (!calledTo || state === 'CALLED' || state === 'CHASING' || state === 'LEAP_OFF_STOOP' || shakeT >= 0) return;
    if (state === 'RETURNING' && onStep(position)) return;
    if (state === 'DROP_BALL' && dropPhase !== 0) return;
    if (carrying) {
      offering = true;
      dropTarget = calledTo;
      calledTo = null;
      dropPhase = dropTimer = 0;
      enter('DROP_BALL');
      return;
    }
    hearSit = (state === 'IDLE_STOOP' || state === 'BEGGING') && sitting;
    freeZoomies = false;
    happyTimer = burstTimer = hopWait = 0;
    resetSniff();
    enter('CALLED');
    callPhase = callWait < 0.55 ? 'hear' : 'come';
    if (expressive && callPhase === 'hear') startTilt(0.58);
  };

  /** Inside when the weather changes: stay in out of it, or come out before long once it's over. */
  const weatherTurned = (): void => {
    if (!visiting() || !idleOn) return;
    if (raining || snowing) visitLeft = Math.max(visitLeft, 50 + rng() * 40);
    else visitLeft = Math.min(visitLeft, 8 + rng() * 10);
  };

  const controller: DogBehaviorController = {
    get state() {
      return state;
    },
    position,
    get yaw() {
      return yaw;
    },
    get carryingBall() {
      return carrying;
    },
    get tuggingBall() {
      return state === 'TUGGING';
    },
    get activity() {
      switch (state) {
        case 'ANTICIPATING':
          return snapPhase !== 'none' ? 'snap:' + snapPhase : '';
        case 'TUGGING':
          return 'tug';
        case 'CALLED':
          return 'call:' + callPhase;
        case 'WANDERING':
          if (fencePatrol) return 'fence:' + (dwelling ? 'sniff' : stops[stopIdx]?.fenceFollow ? 'patrol' : 'go');
          return 'wander:' + (stops[stopIdx]?.act ?? '') + (dwelling ? '' : '-go');
        case 'NAPPING':
          return 'nap:' + napPhase;
        case 'LEAF_CHASE':
          return 'leaf:' + leafPhase;
        case 'SNOW_PLAY':
          return 'snow:' + snowPhase;
        case 'ZOOMIES':
          return freeZoomies ? 'zoomies' : '';
        case 'ROLLING':
          return 'roll:' + rollPhase;
        case 'SHED_VISIT':
          return 'shed:' + visitPhase;
        default:
          return '';
      }
    },
    setIdleActivities(on: boolean) {
      const want = on && idleRange !== null;
      if (want === idleOn) return;
      idleOn = want;
      boredFor = 0;
      nextIdleAt = want ? rollIdle() : Infinity;
      if (!want) doorPeekDue = false;
      if (!want && visiting()) visitLeave = true;
      else if (!want && state === 'SHED_VISIT') beginReturn(true);
      if (!want && onItsOwn() && jumpLeft <= 0) {
        freeZoomies = false;
        finishOuting();
      }
    },
    startActivity(kind: IdleActivityKind) {
      if (state !== 'IDLE_STOOP' || jumpLeft > 0 || carrying) return false;
      if ((kind === 'shed' || kind === 'peek' || kind === 'drink' || kind === 'watch') && !canVisit()) return false;
      boredFor = 0;
      if (kind === 'shed') startVisit(1.1, 'none', 'sit');
      else if (kind === 'peek') startVisit(1.1, 'peekOnly');
      else if (kind === 'drink' || kind === 'watch') startVisit(1.1, 'none', kind);
      else if (kind === 'roll') startRoll();
      else if (kind === 'stretch') {
        enter('NAPPING');
        napAt.x = position.x;
        napAt.z = position.z;
        napPhase = 'stretch';
        napT = 0;
      } else if (kind === 'wander') startWander();
      else if (kind === 'fence') startFencePatrol();
      else if (kind === 'nap') startNap();
      else if (kind === 'snow') startSnowPlay();
      else if (kind === 'shake') startSnowPlay(true);
      else startFreeZoomies();
      return true;
    },
    setSnowing(on: boolean) {
      if (on === snowing) return;
      snowing = on;
      weatherTurned();
      // Nothing left to snap at: home
      if (!on && state === 'SNOW_PLAY' && snowPhase !== 'shake' && jumpLeft <= 0) finishOuting();
    },
    setRaining(on: boolean) {
      if (on === raining) return;
      raining = on;
      weatherTurned();
      // Resting beside the steps with the doors open: tuck in under the eaves (or back out after)
      if (doorsOpen && state === 'IDLE_STOOP' && jumpLeft <= 0) beginReturn(true);
    },
    setCoatWet(wet: number) {
      coatWet = Number.isFinite(wet) ? clamp(wet, 0, 1) : 0;
    },
    get expression() {
      if (barkT >= 0 && !barkMuffled) return 'bark';
      if (restAct) return restAct;
      if (flyer) return flyer === opts.bird ? 'bird' : 'butterfly';
      if (preyT >= 0) return 'preyShake';
      if (listenT >= 0) return 'listen';
      if (twitchT >= 0) return 'twitch';
      if (state === 'NAPPING' && napPhase === 'wake' && wakeYawn) return 'yawn';
      if (stalkW > 0.3) return 'stalk';
      if (tiltLeft > 0) return 'tilt';
      return '';
    },
    express(kind: ExpressionKind) {
      if (!expressive) return false;
      switch (kind) {
        case 'bark':
          barkCool = 0;
          return requestBark(xr() < 0.5 ? 1 : 2, 0.85);
        case 'tilt':
          startTilt(1.6);
          return true;
        case 'flick':
          flickIn = 0;
          return true;
        case 'scratch':
        case 'scent':
        case 'yawn':
          if (state !== 'IDLE_STOOP' || !sitting || jumpLeft > 0 || petting) return false;
          startRestAct(lastCb, kind);
          return true;
        case 'twitch':
          if ((state !== 'NAPPING' || napPhase !== 'sleep') && !visitAsleep()) return false;
          twitchIn = 0;
          return true;
        case 'listen':
          if (state !== 'WANDERING' || dwelling) return false;
          listenIn = 0;
          return true;
      }
      return false;
    },
    get snowFlake() {
      flakeSnap.active = flake.active;
      return state === 'SNOW_PLAY' && flake.active ? flakeSnap : null;
    },
    get shedFooting() {
      return visitFooting();
    },
    get holdsDoors() {
      return visiting();
    },
    setLeaf(l: LeafSnapshot | null) {
      leaf = l && Number.isFinite(l.pos.x) && Number.isFinite(l.pos.y) && Number.isFinite(l.pos.z) ? l : null;
    },
    setDoorsOpen(open: boolean) {
      if (visiting()) {
        // (the caller holds the leaves for him, see holdsDoors)
        visitClose = !open;
        if (!open) visitLeave = true;
        return;
      }
      if (open === doorsOpen) return;
      doorsOpen = open;
      doorSwing = open ? 1 : 0;
      doorPeekDue = open;
      doorPeekDelay = open ? 1.4 : 0;
      if (state === 'IDLE_STOOP' || state === 'SHED_VISIT') beginReturn(true);
      else if (open && state === 'CALLED' && onStep(position) && jumpLeft <= 0) {
        // Clear the door sweep first; resume the call once down on the bricks.
        const to = calledTo;
        beginReturn(true);
        calledTo = to;
      }
    },
    setDoorSwing(amount: number) {
      doorSwing = Number.isFinite(amount) ? clamp(amount, 0, 1) : doorsOpen ? 1 : 0;
    },
    get canPet() {
      return atRest();
    },
    get petWeight() {
      return petW;
    },
    setPetting(pet: PetInput | null) {
      if (pet && atRest() && [pet.hand.x, pet.hand.y, pet.hand.z, pet.rub].every(Number.isFinite)) {
        if (!petting) {
          petting = true;
          petTime = 0;
          rubTime = 0;
        }
        petHand.copy(pet.hand);
        petOnHead = pet.onHead;
        petRub = clamp(pet.rub, 0, 1);
        ignoredFor = 0;
        boredFor = 0;
        happyTimer = 0;
        return;
      }
      if (!petting) return;
      petting = false;
      // A good long scratch ends in a happy little "more please!" wiggle
      if (petTime > 1.2 && state === 'IDLE_STOOP') {
        happyTimer = 1.5;
        happyKind = 'wiggle';
      }
      petTime = 0;
    },
    setAttention(point: THREE.Vector3 | null) {
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)) {
        attention.copy(point);
        attentionLeft = 2.2;
        ignoredFor = 0;
        boredFor = 0;
      } else {
        attentionLeft = 0;
      }
    },
    call(spot) {
      if (callCool > 0 || state === 'ANTICIPATING' || state === 'TUGGING' || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
      // Keep the greeting clear of the leaves even if the doors open later.
      const p = resolveYardCollision(spot.x, spot.z, 0.35, true, false);
      calledTo = { x: p.x, z: p.z };
      callCool = 1.6;
      ignoredFor = boredFor = callWait = 0;
      doorPeekDue = false;
      if (state === 'CALLED') {
        hearSit = greeting() && sitting;
        callPhase = 'hear';
        stateTime = 0;
        if (expressive) startTilt(0.58);
      }
      return true;
    },
    triggerHappy() {
      ignoredFor = 0;
      boredFor = 0;
      if (state === 'NAPPING') {
        // Woken up (or interrupted on the way): up for a stretch, then home
        if (napPhase === 'down' || napPhase === 'sleep') {
          napPhase = 'wake';
          napT = 0.6;
          excitement = 0.8;
          wakeYawn = false;
          twitchT = -1;
        } else if (napPhase === 'go' || napPhase === 'circle') {
          finishOuting();
          happyTimer = 2;
          happyKind = 'wiggle';
        }
        return;
      }
      if (visiting()) {
        excitement = 1;
        visitDoze = 0;
        if (expressive && xr() < 0.4) requestBark(1, 0.75);
        return;
      }
      if (state === 'WANDERING' || state === 'SNOW_PLAY') {
        // Look round at you, wiggle, and carry on
        happyTimer = 1.8;
        happyKind = 'wiggle';
        excitement = Math.max(excitement, 0.9);
        if (expressive && xr() < 0.3) requestBark(1, 0.75);
        return;
      }
      if (state === 'LEAF_CHASE') {
        burstTimer = 1.0;
        return;
      }
      if (state === 'ROLLING') {
        // "Look at me!": he stays over a little longer
        excitement = 1;
        if (rollPhase === 'roll') rollDur = Math.max(rollDur, rollT + 2.5);
        return;
      }
      if (greeting()) greetLeft = Math.max(greetLeft, 4);
      if (state === 'BEGGING') {
        begPose = 'tap';
        begPoseLeft = 1.6;
        excitement = 1;
        if (expressive && xr() < 0.5) requestBark(1, 0.8);
        return;
      }
      if (state === 'ZOOMIES' || state === 'CHASING' || state === 'RETURNING' || state === 'TUGGING') {
        burstTimer = 1.0;
        return;
      }
      happyTimer = 3.2;
      happyKind = rng() < 0.65 ? 'wiggle' : 'bow';
      excitement = Math.max(excitement, 0.9);
      restAct = null;
      // A happy bark or two
      if (expressive && xr() < 0.5) requestBark(xr() < 0.4 ? 2 : 1, 0.8);
    },
    onBallDragStart(ballPos: THREE.Vector3) {
      calledTo = null;
      ignoredFor = 0;
      boredFor = 0;
      doorPeekDue = false;
      if (visiting()) {
        visitLeave = visitRush = true;
        visitThrow = false;
        return;
      }
      if (carrying || state === 'TUGGING') return;
      selfFetch = false;
      offering = false;
      freeZoomies = false;
      resetSniff();
      pendingRelease = false;
      posing = false;
      lastBallPos.copy(ballPos);
      ballSpeedS = 0;
      ballStill = 0;
      ballShake = 0;
      shakeReacted = false;
      teaseNearT = 0;
      snapPhase = 'none';
      enter('ANTICIPATING');
      pickPersonality(ballPos);
      excitement = 1;
      dropTarget = null;
      if (expressive) {
        // "Throw it!"
        if (xr() < 0.3) requestBark(1, 0.85);
      }
    },
    onBallReleased(ballPos: THREE.Vector3) {
      calledTo = null;
      ignoredFor = 0;
      boredFor = 0;
      doorPeekDue = false;
      if (visiting()) {
        visitLeave = visitRush = visitThrow = true;
        return;
      }
      if (state === 'TUGGING') {
        // User let go mid-tug: Tuck wins the ball and erupts into celebratory zoomies!
        carrying = true;
        tugWonCatchPending = true;
        teaseCool = 2.5;
        excitement = 1;
        startZoomies();
        return;
      }
      if (carrying) return;
      selfFetch = false;
      offering = false;
      freeZoomies = false;
      resetSniff();
      void ballPos;
      excitement = 1;
      if (jumpLeft > 0) {
        // Decide once we touch down
        pendingRelease = true;
        enter('LEAP_OFF_STOOP');
        return;
      }
      chaseTime = 0;
      eagerness = 0.85 + rng() * 0.3;
      if (onStep(position)) enter('LEAP_OFF_STOOP');
      else enter('CHASING');
    },
    onBallDragCancelled() {
      if (carrying || visiting()) return;
      pendingRelease = false;
      if (state === 'TUGGING') {
        teaseCool = 1.5;
        beginReturn(true);
        return;
      }
      if (onStep(position) && Math.hypot(position.x - home().x, position.z - home().z) < 0.1) settle();
      else beginReturn(true);
    },
    update(
      dtIn: number,
      elapsed: number,
      ball: BallSnapshot,
      isJumping: boolean,
      cameraPos: THREE.Vector3,
      cb: BehaviorCallbacks,
      poseWeight = 0
    ): GaitCommand {
      const dt = clamp(Number.isFinite(dtIn) ? dtIn : 0, 0, 0.05);
      // A sitting / bowing pup gets up before it turns or walks off: pivoting the root under a
      // folded pose drags the paws, which are pinned to the pose, across the ground
      mobility = 1 - smoothstep(0.03, 0.3, Number.isFinite(poseWeight) ? poseWeight : 0);
      stateTime += dt;
      callCool = Math.max(0, callCool - dt);
      if (calledTo && state !== 'CALLED') callWait += dt;
      happyTimer = Math.max(0, happyTimer - dt);
      burstTimer = Math.max(0, burstTimer - dt);
      pantTimer = Math.max(0, pantTimer - dt);
      yawRate *= Math.exp(-6 * dt);
      turnedThisFrame = false;
      attentionLeft = Math.max(0, attentionLeft - dt);

      // Petting response: ears back, squint, lean into the hand; brisk rubbing of the body for a
      // second or so sets off the scratch reflex on that side
      if (petting && !atRest()) petting = false;
      if (petting) petTime += dt;
      petW += ((petting ? 1 : 0) - petW) * (1 - Math.exp(-(petting ? 4 : 2.5) * dt));
      const dxh = petHand.x - position.x;
      const dzh = petHand.z - position.z;
      const lateral = dxh * Math.cos(yaw) - dzh * Math.sin(yaw);
      if (petting) handSide += (clamp(lateral / 0.08, -1, 1) - handSide) * (1 - Math.exp(-3 * dt));
      const brisk = petting && !petOnHead && petRub > 0.35;
      if (brisk && rubTime < 0.2) kickSide = lateral >= 0 ? 1 : -1;
      rubTime = brisk ? rubTime + dt : Math.max(0, rubTime - 2 * dt);
      kickW += ((rubTime > 1.1 ? 1 : 0) - kickW) * (1 - Math.exp(-8 * dt));
      cmd.petWeight = petW;
      cmd.kickWeight = kickW;
      cmd.kickSide = kickSide;
      cmd.headTilt = petW * handSide * (petOnHead ? 0.26 : 0.12);

      // Reset command
      cmd.sitWeight = 0;
      cmd.playBowWeight = 0;
      cmd.tippyTapWeight = 0;
      cmd.lieWeight = 0;
      cmd.sleepWeight = 0;
      cmd.sniffWeight = 0;
      cmd.sniffing = false;
      cmd.shakeWeight = 0;
      cmd.headLookWorld = null;
      cmd.barkWeight = 0;
      cmd.earPerk = 0;
      cmd.earBack = 0;
      cmd.earRelax = 0;
      cmd.earAsym = 0;
      cmd.earFlickL = 0;
      cmd.earFlickR = 0;
      cmd.scratchWeight = 0;
      cmd.airScentWeight = 0;
      cmd.yawnWeight = 0;
      cmd.twitchWeight = 0;
      cmd.headShakeWeight = 0;
      cmd.stalkWeight = 0;
      cmd.tailStill = 0;
      cmd.drinkWeight = 0;
      cmd.lap = 0;
      cmd.stretchFore = 0;
      cmd.stretchHind = 0;
      cmd.rollWeight = 0;
      cmd.wriggleWeight = 0;
      // After a lunge the head stays down on the ball a moment, then comes up with it
      lungeHold = Math.max(0, lungeHold - dt);
      lungeCool = Math.max(0, lungeCool - dt);
      teaseCool = Math.max(0, teaseCool - dt);
      if (tugWonCatchPending) {
        tugWonCatchPending = false;
        if (ball.state !== 'carried') cb.onCatchBall();
      }
      cmd.lungeWeight = lungeHold > 0 ? 1 : 0;
      lungeEst += ((lungeHold > 0 || lungeT >= 0 ? 1 : 0) - lungeEst) * (1 - Math.exp(-16 * dt));
      cmd.jawOpenRad = carrying || state === 'TUGGING' ? JAW_CARRY : 0;
      cmd.pantAmount = carrying ? 0 : Math.min(1, pantTimer / 3);
      if (expressive) {
        poseW = Number.isFinite(poseWeight) ? poseWeight : 0;
        lastCb = cb;
        tickBark(dt, cb);
        tiltLeft = Math.max(0, tiltLeft - dt);
        tiltCool = Math.max(0, tiltCool - dt);
        tiltS += ((tiltLeft > 0 ? tiltSide * tiltAmt : 0) - tiltS) * (1 - Math.exp(-6 * dt));
        attnTime = attentionLeft > 0 ? attnTime + dt : 0;
      }

      // ---------------- In flight: wait for touchdown ----------------
      if (jumpLeft > 0 || isJumping) {
        if (jumpLeft > 0) {
          jumpLeft = Math.max(0, jumpLeft - dt);
          mobility = 1;
          // Finish lining up with the hop once the paws have left the ground (turning during the
          // crouch twisted the body over its planted paws)
          if (jumpLeft < jumpDur * 0.76) turnToward(jumpYaw, 7, dt);
          if (jumpLeft === 0) {
            position.copy(jumpTo);
            speed = Math.min(speed, 2.2);
            const then = afterLand;
            afterLand = null;
            if (then) then();
          }
        }
        if (jumpLeft > 0 || isJumping) {
          cmd.speed = 0;
          cmd.yawRate = yawRate;
          cmd.excitement = excitement;
          if (state === 'ANTICIPATING' && ball.state === 'dragging') {
          cmd.headLookWorld = look.copy(ball.pos);
          if (snapPhase === 'hop') {
            const u = 1 - jumpLeft / Math.max(jumpDur, 1e-4);
            cmd.earPerk = 1;
            if (u < 0.55) {
              cmd.jawOpenRad = JAW_CARRY * 1.05;
            } else {
              if (!snapDone) {
                snapDone = true;
                const hd = Math.hypot(ball.pos.x - position.x, ball.pos.z - position.z);
                const yd = Math.abs(ball.pos.y - (position.y + MOUTH_UP + 0.14));
                if (ball.tugAllowed !== false && hd < 0.58 && yd < 0.36 && (hd < 0.32 || rng() < 0.38)) {
                  if (rng() < 0.55) {
                    snapOutcome = 'tug';
                    cb.onSnap?.(true);
                    cb.onStartTug?.();
                  } else {
                    snapOutcome = 'catch';
                    carrying = true;
                    cb.onSnap?.(true);
                    cb.onCatchBall();
                  }
                } else {
                  snapOutcome = 'miss';
                  cb.onSnap?.(false);
                }
              }
              cmd.jawOpenRad = snapOutcome === 'miss' ? 0 : JAW_CARRY;
            }
          }
        }
          if (state === 'LEAF_CHASE' && leaf && leaf.id === leafTarget) cmd.headLookWorld = look.copy(leaf.pos);
          // Not turning this frame (crouch, or waiting on the engine's touchdown): the next turn
          // spins up from rest under YAW_ACCEL, as on the ground
          if (!turnedThisFrame) turnVel = 0;
          return cmd;
        }
      }
      if (pendingRelease && state === 'LEAP_OFF_STOOP') {
        pendingRelease = false;
        if (!onStep(position)) enter('CHASING');
      }

      if (calledTo && state !== 'CALLED') answerCall();

      // Ground keeping when walking about (never sink into or float above the surface)
      if (!visitFooting() && !onStep(position)) position.y = getYardSurface(position.x, position.z).y;

      if (idleRange) {
        // Running about tires the pup out (a nap gets likelier); it slowly wears off
        shedWait = Math.max(0, shedWait - dt);
        tired = clamp(tired + (speed > 2.5 ? 0.045 : -0.004) * dt, 0, 1);
        thirst = clamp(thirst + (speed > 1.5 ? 0.03 : 0.0008) * dt, 0, 1);
        if (idleOn && onItsOwn()) ignoredFor += dt;
      }
      // A leaf blowing past: watch it, and maybe chase it (decided once per leaf, when there's a
      // chance to: at rest, strolling about, or lying awake)
      if (idleOn && leaf && leaf.id !== leafDecided && !carrying && jumpLeft <= 0 && !petting) {
        const free =
          state === 'IDLE_STOOP' || state === 'WANDERING' || (state === 'NAPPING' && (napPhase === 'go' || napPhase === 'circle' || napPhase === 'down'));
        const inYard =
          leaf.pos.x > YARD_BOUNDS.minX + 0.3 && leaf.pos.x < YARD_BOUNDS.maxX - 0.3 && leaf.pos.z > YARD_BOUNDS.minZ + 0.3 && leaf.pos.z < YARD_BOUNDS.maxZ - 0.3;
        if (free && inYard && Math.hypot(leaf.pos.x - position.x, leaf.pos.z - position.z) < 8) {
          leafDecided = leaf.id;
          const p = state === 'NAPPING' ? 0.35 : state === 'WANDERING' ? 0.8 : 0.65;
          if (rng() < p) startLeafChase(leaf);
        }
      }

      switch (state) {
        case 'IDLE_STOOP': {
          brake(dt);
          excitement = lerp(excitement, happyTimer > 0 ? 1 : 0.25, 1 - Math.exp(-2 * dt));
          // Pivot standing up (stepping round), then fold into the sit once facing the resting
          // heading; a sitting pup only gets up again if it's turned well off it
          const restErr = turnToward(restYaw(), 2.8, dt);
          if (sitting ? restErr > 0.35 : restErr < 0.04) sitting = !sitting;
          cmd.sitWeight = sitting ? 1 : 0;
          // Left alone for a long while: go and get the ball, and bring it over (or, with the
          // idle activities on, find something else to do now and then)
          if (!petting && happyTimer <= 0 && jumpLeft <= 0) {
            ignoredFor += dt;
            if (attentionLeft <= 0) boredFor += dt;
          }
          if (idleOn) {
            if (raining && shedWait <= 0 && boredFor > 2.5 && jumpLeft <= 0 && canVisit()) {
              boredFor = 0;
              startVisit();
              break;
            }
            if (doorPeekDue && !raining && !petting && happyTimer <= 0 && jumpLeft <= 0 && canVisit()) {
              doorPeekDelay -= dt;
              if (doorPeekDelay <= 0) {
                doorPeekDue = false;
                boredFor = 0;
                startVisit(1.1, rng() < 0.45 ? 'peekIn' : 'peekOnly');
                break;
              }
            }
            if (boredFor > nextIdleAt && jumpLeft <= 0) {
              boredFor = 0;
              nextIdleAt = rollIdle();
              if (startIdleActivity(ball)) break;
            }
          } else if (ignoredFor > selfFetchAfter) {
            if (canSelfFetch(ball)) {
              startSelfFetch();
              break;
            }
            // Nothing to fetch (or nowhere to bring it): look again in a while
            ignoredFor = selfFetchAfter * 0.6;
          }
          if (petting) {
            excitement = lerp(excitement, 0.65, 1 - Math.exp(-2 * dt));
          }
          if (happyTimer > 0) {
            if (happyKind === 'wiggle') {
              cmd.sitWeight = 0;
              cmd.tippyTapWeight = 1;
            } else if (happyKind === 'bow' && happyTimer > 1.4 && restErr < 0.2) {
              cmd.sitWeight = 0;
              cmd.playBowWeight = 1;
            }
            cmd.pantAmount = Math.max(cmd.pantAmount, 0.8);
          }
          // Idle glances: camera, the ball, around the yard
          glanceTimer -= dt;
          if (glanceTimer <= 0) {
            glanceTimer = 2 + rng() * 3.5;
            const r = rng();
            glanceAtCamera = r < 0.55;
            if (!glanceAtCamera) {
              if (r < 0.8 && ball.state === 'free') glanceTarget.copy(ball.pos);
              else glanceTarget.set(position.x + (rng() - 0.3) * 4, 0.3, position.z + 1 + rng() * 3);
            }
          }
          cmd.headLookWorld = glanceAtCamera ? look.copy(cameraPos) : look.copy(glanceTarget);
          // Blissful gaze up at you while stroked; otherwise watch the pointer moving nearby
          if (petting) {
            cmd.headLookWorld = look.copy(cameraPos);
            cmd.pantAmount = Math.max(cmd.pantAmount, 0.5 * petW);
          } else if (attentionLeft > 0) {
            cmd.headLookWorld = look.copy(attention);
          }
          if (expressive) {
            // Sat quietly with nothing going on: now and then a scratch behind the ear, a sniff of the
            // breeze or a yawn (with the idle activities on); anything else going on cuts it short
            const calm = idleOn && sitting && poseW > 0.85 && !petting && happyTimer <= 0 && attentionLeft <= 0 && jumpLeft <= 0 && stateTime > 2.5;
            if (!calm) restAct = null;
            else if (!applyRestAct(dt)) {
              restIn -= dt;
              if (restIn <= 0 && barkT < 0 && barkLeft <= 0) {
                startRestAct(cb);
                applyRestAct(0);
              }
            }
            if (calm && !restAct && !raining && !snowing && barkT < 0 && barkLeft <= 0) watchFlyer();
            else flyer = null;
          }
          break;
        }

        case 'CALLED': {
          // Stop and listen, answer, then trot over. The destination stays put but
          // once there he follows the viewer with his eyes and turns if they move.
          const to = calledTo!;
          const cy = Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z);
          excitement = lerp(excitement, petting ? 0.65 : 0.95, 1 - Math.exp(-4 * dt));
          if (callPhase === 'hear') {
            brake(dt);
            cmd.earPerk = 1;
            cmd.headLookWorld = look.copy(cameraPos);
            cmd.sitWeight = hearSit ? 1 : 0;
            if (stateTime >= 0.58) {
              requestBark(1, 0.8);
              callPhase = 'come';
            }
            break;
          }
          if (callPhase === 'come') {
            if (hopOff(dt, cb, to)) break;
            if (stateTime > 15) {
              beginReturn(true);
              break;
            }
            if (Math.hypot(to.x - position.x, to.z - position.z) > 0.12) {
              steerTo(to, 2, dt);
              cmd.earPerk = 0.45;
              break;
            }
            callPhase = 'here';
            greetLeft = (raining ? 5 : 10) + xr() * 3;
            happyTimer = 1;
            sitting = false;
          }
          brake(dt);
          const err = turnToward(cy, 3.5, dt);
          if (sitting ? err > 0.5 : err < 0.06 && speed < 0.1) sitting = !sitting;
          if (happyTimer > 0 && !petting && sitting) cmd.tippyTapWeight = 1;
          else cmd.sitWeight = sitting ? 1 : 0;
          cmd.headLookWorld = look.copy(attentionLeft > 0 && !petting ? attention : cameraPos);
          cmd.pantAmount = 0.45;
          cmd.earPerk = 0.35;
          if (!petting && (greetLeft -= dt) <= 0) beginReturn(true);
          break;
        }

        case 'BEGGING': {
          // Sitting in front of the viewer with the ball at its feet, hoping for a throw
          brake(dt);
          begLeft -= dt;
          excitement = lerp(excitement, petting ? 0.65 : 0.85, 1 - Math.exp(-2 * dt));
          const cy = Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z);
          const err = turnToward(cy, 3, dt);
          if (sitting ? err > 0.5 : err < 0.06) sitting = !sitting;
          cmd.sitWeight = sitting ? 1 : 0;
          if (!petting) {
            begPoseTimer -= dt;
            if (begPoseTimer <= 0) {
              begPoseTimer = 4 + rng() * 4;
              begPose = rng() < 0.6 ? 'tap' : 'bow';
              begPoseLeft = 1.3;
              // "Throw it!"
              if (expressive && xr() < 0.45) requestBark(xr() < 0.3 ? 2 : 1, 0.75);
            }
          }
          if (begPoseLeft > 0 && !petting) {
            begPoseLeft -= dt;
            if (begPose === 'tap') {
              cmd.sitWeight = 0;
              cmd.tippyTapWeight = 1;
            } else if (err < 0.2) {
              cmd.sitWeight = 0;
              cmd.playBowWeight = 1;
            }
          }
          // Gaze: mostly you, with glances down at the ball
          glanceTimer -= dt;
          if (glanceTimer <= 0) {
            glanceTimer = 1.4 + rng() * 2;
            glanceAtCamera = rng() < 0.7;
          }
          const ballHere = ball.state === 'free' && Math.hypot(ball.pos.x - position.x, ball.pos.z - position.z) < 2;
          cmd.headLookWorld = glanceAtCamera || !ballHere ? look.copy(cameraPos) : look.copy(ball.pos);
          if (attentionLeft > 0 && !petting) cmd.headLookWorld = look.copy(attention);
          cmd.pantAmount = Math.max(cmd.pantAmount, petting ? 0.5 * petW : 0.45);
          if (begLeft <= 0 || !ballHere) beginReturn(true);
          break;
        }

        case 'ANTICIPATING': {
          excitement = 1;
          personalityTimer -= dt;
          if (personalityTimer <= 0 && personality !== 'stepDownHop') {
            pickPersonality(ball.pos, false);
          }
          const bdx = ball.pos.x - position.x;
          const bdz = ball.pos.z - position.z;
          const bDist = Math.hypot(bdx, bdz);
          const ballYaw = bDist > 1e-3 ? Math.atan2(bdx, bdz) : yaw;
          if (ball.state === 'dragging' && dt > 0) {
            ballSpeedS += (Math.min(8, lastBallPos.distanceTo(ball.pos) / dt) - ballSpeedS) * (1 - Math.exp(-10 * dt));
          }
          lastBallPos.copy(ball.pos);
          const beginTug = (): void => {
            tugT = 0;
            tugDur = 2.0 + rng() * 2.0;
            tugPull = 0;
            tugGrowlIn = 0.12;
            tugShakeT = 0;
            enter('TUGGING');
          };
          if (snapPhase === 'crouch') {
            brake(dt);
            turnToward(ballYaw, 7, dt);
            snapT += dt;
            cmd.stalkWeight = 0.8;
            cmd.earPerk = 1;
            cmd.tailStill = 1;
            cmd.jawOpenRad = 0.12;
            cmd.headLookWorld = look.copy(ball.pos);
            cmd.pantAmount = 0;
            if (ball.state !== 'dragging' || ball.tugAllowed === false || onStep(position) || bDist > 1.35) {
              snapPhase = 'none';
              teaseNearT = 0;
              break;
            }
            if (snapT >= 0.24) {
              snapPhase = 'hop';
              snapDone = false;
              snapOutcome = 'miss';
              const stepFwd = clamp(bDist - 0.26, 0.08, 0.28);
              const inv = bDist > 1e-3 ? 1 / bDist : 0;
              const to = groundSpot(position.x + bdx * inv * stepFwd, position.z + bdz * inv * stepFwd, spot);
              const apex = Math.max(position.y, to.y) + clamp(ball.pos.y - position.y - 0.12, 0.14, 0.28);
              startJump(cb, to, apex, 0.38, () => {
                snapPhase = 'none';
                teaseNearT = 0;
                if (snapOutcome === 'catch') {
                  teaseCool = 2.5;
                  startZoomies();
                } else if (snapOutcome === 'tug' && ball.state === 'dragging' && ball.tugAllowed !== false && !onStep(position)) {
                  beginTug();
                } else {
                  if (snapOutcome === 'tug') cb.onEndTug?.(false);
                  teaseCool = 1.6 + rng() * 1.2;
                  pickPersonality(ball.pos, false);
                  if (expressive && xr() < 0.45) requestBark(1, 0.9);
                }
              });
            }
            break;
          }
          if (personality === 'stepDownHop' && jumpLeft <= 0 && stateTime > 0.15) {
            // Hop down onto the lower step, facing the ball
            const lowZ = SHED.halfD + SHED.steps.zBackOffset + SHED.steps.treadDepth + 0.13;
            const to = new THREE.Vector3(clamp(position.x + Math.sin(ballYaw) * 0.12, -0.95, -0.2), SHED.steps.midY, lowZ);
            startJump(cb, to, SHED.steps.topY + 0.1, 0.34, null);
            personality = 'tippyTaps';
          }
          if (!onStep(position) && bDist > 4.2) {
            // Trot over toward the ball's shadow, but stay a few metres off
            aim.x = ball.pos.x;
            aim.z = ball.pos.z;
            steerTo(aim, 1.2, dt, 2.6);
          } else {
            brake(dt);
            turnToward(ballYaw, 4.5, dt);
          }
          // Bow / tippy-tap only once stopped and facing the ball. Holding the pose while turning
          // or walking would drag the posed paws over the ground; if the ball swings well off to
          // the side the pup gets up, steps round to face it, then poses again.
          const ballErr = Math.abs(wrapAngle(ballYaw - yaw));
          posing = posing ? ballErr < 0.9 && speed < 0.3 : ballErr < 0.12 && speed < 0.1 && Math.abs(turnVel) < 0.15;
          if (posing) {
            if (personality === 'playBow') cmd.playBowWeight = 1;
            else if (personality === 'bouncyShift') cmd.tippyTapWeight = 0.45 + 0.35 * Math.max(0, Math.sin(elapsed * 4.2));
            else cmd.tippyTapWeight = 1;
          }
          // Playful jump-snap or tug-of-war when the ball is held low and still right beside him
          // (never on the steps, in the shed, or in attract mode / photo pause).
          if (ball.state === 'dragging' && ball.tugAllowed !== false && !onStep(position) && jumpLeft <= 0 && teaseCool <= 0) {
            if (bDist <= 0.85 && ballSpeedS < 0.45 && ballErr < 0.65) {
              teaseNearT += dt;
              if (teaseNearT >= 0.75) {
                teaseNearT = 0;
                if (bDist <= 0.6 && ball.pos.y - position.y <= 0.46 && rng() < 0.5) {
                  cb.onSnap?.(true);
                  cb.onStartTug?.();
                  beginTug();
                  break;
                }
                snapPhase = 'crouch';
                snapT = 0;
                break;
              }
            } else if (bDist > 1.05 || ballSpeedS > 0.7) {
              teaseNearT = Math.max(0, teaseNearT - dt * 2);
            }
          }
          if (expressive) {
            // Watching the ball: held still over the pup, a fixed stare in a low stalking crouch (the
            // head tilting now and then, a demanding bark if it goes on); shaken, barks and bounces
            ballStill = ballSpeedS < 0.12 ? ballStill + dt : ballSpeedS > 0.35 ? 0 : ballStill;
            ballShake = clamp(ballShake + (ballSpeedS > 1.1 ? dt : -0.6 * dt), 0, 1);
            if (ballShake > 0.3 && !shakeReacted) {
              shakeReacted = true;
              requestBark(xr() < 0.55 ? 1 : 2, 0.95);
              personality = xr() < 0.65 ? 'tippyTaps' : 'playBow';
              personalityTimer = 1.5 + xr();
            } else if (ballShake <= 0) shakeReacted = false;
            stalkW = posing && ball.state === 'dragging' ? smoothstep(1.2, 1.9, ballStill) : 0;
            if (stalkW > 0) {
              cmd.tippyTapWeight *= 1 - stalkW;
              if (stalkW > 0.3) cmd.playBowWeight = 0;
              cmd.stalkWeight = stalkW;
              cmd.tailStill = stalkW;
            }
            cmd.earPerk = 0.55 + 0.45 * stalkW;
            if (ballStill > 2.2 && tiltLeft <= 0 && tiltCool <= 0) {
              startTilt(1 + xr() * 0.6);
              tiltCool = tiltLeft + 0.7 + xr() * 1.8;
            }
            if (ballStill > 3.2 && xr() < dt * 0.4) requestBark(1, 0.7);
          }
          cmd.headLookWorld = look.copy(ball.pos);
          // (mouth shut, staring, in the stalk)
          cmd.pantAmount = Math.max(cmd.pantAmount, 0.55 * (1 - stalkW));
          break;
        }

        case 'TUGGING': {
          // Brief tug-of-war: ball stays gripped in his jaws while the pointer pulls. He braces
          // low, shakes his head with play growls, and steps back in short pulses; pulling hard
          // (or waiting him out) makes him let go, releasing lets him win it into zoomies.
          if (ball.state !== 'dragging' || ball.tugAllowed === false || onStep(position)) {
            cb.onEndTug?.(false);
            teaseCool = 1.5;
            beginReturn(true);
            break;
          }
          tugT += dt;
          tugShakeT += dt;
          excitement = 1;
          speed = 0;
          const pt = ball.dragTarget ?? ball.pos;
          const mx = position.x + fwdX() * MOUTH_AHEAD;
          const mz = position.z + fwdZ() * MOUTH_AHEAD;
          const px = pt.x - mx;
          const pz = pt.z - mz;
          const pullDist = Math.hypot(px, pz);
          const pullYaw = Math.hypot(pt.x - position.x, pt.z - position.z) > 0.08 ? Math.atan2(pt.x - position.x, pt.z - position.z) : yaw;
          turnToward(pullYaw, 4.2, dt);

          // Gentle root shift while speed = 0 lets the gait's idle re-centring pick up and plant
          // each paw cleanly backward or sideways without skating.
          let nx = position.x;
          let nz = position.z;
          if (pullDist > 0.85) {
            const inv = 1 / pullDist;
            nx += px * inv * 0.26 * dt;
            nz += pz * inv * 0.26 * dt;
            tugPull += (pullDist - 0.75) * dt;
          } else {
            tugPull = Math.max(0, tugPull - 0.35 * dt);
            const pulse = 0.25 + 0.75 * Math.max(0, Math.sin(tugT * 2.8));
            nx -= fwdX() * 0.22 * pulse * dt;
            nz -= fwdZ() * 0.22 * pulse * dt;
          }
          const res = resolveYardCollision(nx, nz, DOG_RADIUS, doorSwing, false, DOG_YARD_BOUNDS);
          const surf = getYardSurface(res.x, res.z);
          if (surf.surface !== 'stepHigh' && surf.surface !== 'stepLow') {
            position.set(res.x, surf.y, res.z);
          }

          cmd.stalkWeight = 0.72;
          cmd.earBack = 0.35;
          cmd.earPerk = 0.55;
          cmd.jawOpenRad = JAW_CARRY;
          cmd.headShakeWeight = 0.5 + 0.5 * Math.max(0, Math.sin(tugShakeT * 3.4));
          cmd.headLookWorld = look.set(pt.x, position.y + 0.32, pt.z);
          cmd.pantAmount = 0;

          tugGrowlIn -= dt;
          if (tugGrowlIn <= 0) {
            cb.onGrowl?.(0.75 + rng() * 0.45);
            tugGrowlIn = 1.1 + rng() * 0.65;
          }

          if (tugPull >= 0.6 || pullDist > 1.85 || tugT >= tugDur) {
            cb.onEndTug?.(false);
            teaseCool = 2.4 + rng() * 1.2;
            enter('ANTICIPATING');
            personality = 'tippyTaps';
            personalityTimer = 1.6;
            if (expressive && xr() < 0.55) requestBark(1, 0.9);
          }
          break;
        }

        case 'LEAP_OFF_STOOP': {
          excitement = 1;
          if (!onStep(position)) {
            enter('CHASING');
            break;
          }
          const front = getStepFrontApproach();
          const bdx = ball.pos.x - front.x;
          const bdz = ball.pos.z - front.z;
          const bl = Math.hypot(bdx, bdz) || 1;
          // Land on the clear apron/lawn in front of the steps, biased toward the ball
          const to = groundSpot(front.x + (bdx / bl) * 0.35, front.z + Math.max(0.05, (bdz / bl) * 0.35), spot);
          const jy = Math.atan2(to.x - position.x, to.z - position.z);
          const err = turnToward(jy, 9, dt);
          if (err < 1.2 || stateTime > 0.3) {
            startJump(cb, to, Math.max(position.y, to.y) + 0.22, 0.42, () => {
              speed = 1.8;
              chaseTime = 0;
              enter('CHASING');
            });
          }
          cmd.headLookWorld = look.copy(ball.pos);
          break;
        }

        case 'CHASING': {
          excitement = 1;
          chaseTime += dt;
          if (ball.state === 'dragging') {
            enter('ANTICIPATING');
            pickPersonality(ball.pos);
            break;
          }
          if (ball.state === 'carried') {
            beginReturn(false);
            break;
          }
          const dist = Math.hypot(ball.pos.x - position.x, ball.pos.z - position.z);
          const lead = clamp(dist / 3.8, 0, 0.45);
          aim.x = ball.pos.x + ball.vel.x * lead;
          aim.z = ball.pos.z + ball.vel.z * lead;
          const top = clamp(lerp(1.6, 4.5, clamp((dist - 0.4) / 3.5, 0, 1)) * eagerness, 1.2, 4.7);
          const ballSurf = getYardSurface(ball.pos.x, ball.pos.z);
          const ballOnStep =
            (ballSurf.surface === 'stepHigh' || ballSurf.surface === 'stepLow') &&
            ball.pos.y < ballSurf.y + 0.12 &&
            ball.vel.lengthSq() < 0.5 * 0.5;
          let reach = CATCH_DIST;
          if (onStep(position)) {
            // Perched on the steps: reach for the ball, or hop back down if it is not up here
            brake(dt);
            turnToward(Math.atan2(ball.pos.x - position.x, ball.pos.z - position.z), 6, dt);
            perchTime += dt;
            reach = CATCH_DIST + 0.12;
            if ((!ballOnStep && perchTime > 0.3) || perchTime > 1.5) {
              const front = stepApproach();
              const to = groundSpot(front.x, front.z, new THREE.Vector3());
              startJump(cb, to, position.y + 0.15, 0.3 + 0.1 * Math.hypot(to.x - position.x, to.z - position.z), null);
              perchTime = 0;
              break;
            }
          } else if (ballOnStep) {
            // Ball resting on a tread: the steps block a ground-level reach, so go round to the
            // front approach (or, doors closed, anywhere within 0.9 m of the perch spot) and hop
            // straight up to it
            perchTime = 0;
            const front = stepApproach();
            const fd = Math.hypot(front.x - position.x, front.z - position.z);
            const perch = stepPerch(ball.pos, spot);
            const pd = Math.hypot(perch.x - position.x, perch.z - position.z);
            if (fd >= 0.14 && (doorsOpen || pd >= 0.9)) steerTo(front, fd > 2.5 ? top : Math.min(top, 1.6), dt, 0.0);
            else {
              brake(dt);
              const err = turnToward(Math.atan2(perch.x - position.x, perch.z - position.z), 6, dt);
              if (err < 0.35 && speed < 0.6) startJump(cb, perch, SHED.steps.topY + 0.15, 0.3 + 0.1 * pd, null);
            }
          }
          const groundY = getYardSurface(position.x, position.z).y;
          // Ball on the ground ahead (rolling or still): lunge at it
          const bdx = ball.pos.x - position.x;
          const bdz = ball.pos.z - position.z;
          const along = bdx * fwdX() + bdz * fwdZ();
          const lat = bdx * fwdZ() - bdz * fwdX();
          const grounded = !ballOnStep && ball.pos.y < ballSurf.y + 0.09 && Math.abs(ball.vel.y) < 0.6;
          let lungeCatch = false;
          if (!onStep(position) && !ballOnStep) {
            perchTime = 0;
            if (lungeT < 0 && lungeCool <= 0 && grounded && Math.hypot(ball.vel.x, ball.vel.z) < 2.2 && chaseTime > 0.25) {
              // Commit about a quarter second out: the head is down by the time the mouth gets there
              const commit = clamp(LUNGE_REACH + 0.22 + speed * 0.22, 0.55, 1.3);
              if (along > LUNGE_REACH + LUNGE_WINDOW_FAR && along < commit && Math.abs(lat) < along * 0.5) lungeT = 0;
            }
            if (lungeT >= 0) {
              lungeT += dt;
              // Surge at the ball, then brake hard so the mouth arrives still moving a little
              turnToward(Math.atan2(aim.x - position.x, aim.z - position.z), 9, dt);
              const gap = Math.max(0, along - LUNGE_REACH);
              const want = Math.min(LUNGE_SURGE, Math.max(speed, 2.2) + 1.2, Math.sqrt(2 * LUNGE_DECEL * gap) + LUNGE_ARRIVE_SPEED) * mobility;
              speed += clamp(want - speed, -LUNGE_DECEL * dt, LUNGE_ACCEL * dt);
              const step = speed * dt;
              const res = resolveYardCollision(position.x + fwdX() * step, position.z + fwdZ() * step, DOG_RADIUS, doorSwing, false, DOG_YARD_BOUNDS);
              position.set(res.x, getYardSurface(res.x, res.z).y, res.z);
              // In the window around the diving mouth (and never once the chest would bump it)
              const ax = ball.pos.x - position.x;
              const az = ball.pos.z - position.z;
              const al = ax * fwdX() + az * fwdZ();
              const la = ax * fwdZ() - az * fwdX();
              const inWindow = al < LUNGE_REACH + LUNGE_WINDOW_FAR && al > LUNGE_REACH - 0.09 && Math.abs(la) < 0.075;
              if (grounded && inWindow && (lungeEst > 0.8 || al < LUNGE_REACH - LUNGE_WINDOW_NEAR)) lungeCatch = true;
              else if (!grounded || al < LUNGE_REACH - 0.09 || Math.abs(la) > 0.2 || lungeT > 1.0) {
                // Missed (rolled on, blocked, or it bounced up): the head comes up, chase on
                lungeT = -1;
                lungeMisses++;
                lungeCool = 0.45;
              }
            } else {
              steerTo(aim, top, dt, 0.05);
            }
          }
          mouthPos(tmp);
          const mouthD = Math.hypot(ball.pos.x - tmp.x, ball.pos.z - tmp.z);
          const low = ball.pos.y < groundY + 0.42;
          // The plain reach (the mouth at standing height): a bouncing ball, the steps, after a
          // missed lunge, or a ball already under the chin
          const plainReach = !grounded || onStep(position) || ballOnStep || lungeMisses > 0 || (lungeT < 0 && Math.hypot(bdx, bdz) < LUNGE_REACH);
          // Eager mini-pounce at a still-bouncing ball
          if (!low && mouthD < 0.7 && jumpLeft <= 0 && rng() < dt * 2) {
            const to = groundSpot(position.x + fwdX() * 0.35, position.z + fwdZ() * 0.35, new THREE.Vector3());
            startJump(cb, to, Math.max(position.y, to.y) + 0.2, 0.36, null);
          }
          if (lungeCatch || (plainReach && lungeT < 0 && mouthD < reach && low) || (chaseTime > 10 && mouthD < 0.6)) {
            if (lungeCatch) {
              lungeHold = LUNGE_SCOOP;
              cmd.lungeWeight = 1;
            }
            carrying = true;
            cb.onCatchBall();
            const bringIt = calledTo !== null || (selfFetch && planOffer());
            selfFetch = false;
            if (onStep(position)) {
              // Caught up on the steps: hop down to the front before tearing off (ground steering
              // never runs on the treads)
              const front = stepApproach();
              const to = groundSpot(front.x, front.z + 0.1, new THREE.Vector3());
              startJump(cb, to, position.y + 0.15, 0.3 + 0.1 * Math.hypot(to.x - position.x, to.z - position.z), null);
            }
            if (bringIt) {
              // Fetched by itself: trot it over to the viewer instead of the victory lap
              offering = true;
              enter('DROP_BALL');
              dropTarget = calledTo ?? { x: offerSpot.x, z: offerSpot.z };
              calledTo = null;
              dropPhase = 0;
              dropTimer = 0;
            } else {
              startZoomies();
              // Got it! A terrier's shake of the "prey" before tearing off with it
              if (expressive && lungeCatch && xr() < 0.6) {
                preyT = 0;
                preyDur = 0.36 + xr() * 0.16;
                growled = false;
              }
            }
          } else if (chaseTime > 12 && !onStep(position)) {
            // Out of reach (e.g. tucked under an open door beside the steps): give up and head
            // home rather than circling forever; grabbing the ball again starts a new round
            selfFetch = false;
            beginReturn(false);
            break;
          }
          cmd.headLookWorld = look.copy(ball.pos);
          cmd.jawOpenRad = mouthD < 0.6 ? JAW_CARRY * 0.9 : 0.1;
          if (lungeT >= 0) {
            // Jaws wide as the head goes down
            cmd.lungeWeight = 1;
            cmd.jawOpenRad = lerp(0.2, 0.58, lungeEst);
          }
          break;
        }

        case 'ZOOMIES': {
          excitement = 1;
          if (freeZoomies && hopOff(dt, cb, maneuverTarget)) break;
          if (preyT >= 0) {
            // The prey-shake (after the scoop), then off on the zoomies
            preyT += dt;
            brake(dt);
            const s = preyT - LUNGE_SCOOP - 0.02;
            if (s > 0) {
              if (!growled) {
                growled = true;
                if (xr() < 0.5) cb.onGrowl?.(preyDur + 0.2);
              }
              const u = s / preyDur;
              cmd.headShakeWeight = smoothstep(0, 0.12, u) * (1 - smoothstep(0.78, 1, u));
            }
            cmd.headLookWorld = look.set(position.x + fwdX() * 1.2, position.y + 0.12, position.z + fwdZ() * 1.2);
            cmd.earBack = 0.35;
            if (s < preyDur) break;
            preyT = -1;
          }
          zoomieLeft -= dt;
          maneuverLeft -= dt;
          switch (maneuver) {
            case 'arcSprint':
            case 'juke':
            case 'proudTrot': {
              const d = steerTo(maneuverTarget, maneuverSpeed, dt, maneuver === 'proudTrot' ? 0.1 : -1);
              if (d < 0.45 || maneuverLeft <= 0) nextManeuver();
              if (maneuver === 'proudTrot') cmd.headLookWorld = look.set(position.x + fwdX() * 2, position.y + 0.9, position.z + fwdZ() * 2);
              break;
            }
            case 'playBowTease': {
              brake(dt);
              const cy = Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z);
              const err = turnToward(cy + 0.35, 5, dt);
              if (speed < 0.3 && err < 0.3) cmd.playBowWeight = 1;
              cmd.headLookWorld = look.copy(cameraPos);
              if (maneuverLeft <= 0) {
                maneuver = 'arcSprint';
                nextManeuver(true);
                maneuverSpeed = 4.4 * eagerness;
              }
              break;
            }
          }
          if (zoomieLeft <= 0 && freeZoomies) {
            // Zoomies for the fun of it: puffed out, trot home
            freeZoomies = false;
            tired = Math.min(1, tired + 0.35);
            pantTimer = 6 + rng() * 4;
            beginReturn(false);
            break;
          }
          if (zoomieLeft <= 0) {
            enter('DROP_BALL');
            dropTarget = sampleVisibleYardPoint(rng, 1.5, doorsOpen);
            dropPhase = 0;
            dropTimer = 0;
          }
          break;
        }

        case 'DROP_BALL': {
          excitement = 0.9;
          if (!dropTarget) dropTarget = sampleVisibleYardPoint(rng, 1.5, doorsOpen);
          if (dropPhase === 0) {
            const d = Math.hypot(dropTarget.x - position.x, dropTarget.z - position.z);
            const top = d > 1.2 ? 1.8 : lerp(0.5, 1.8, d / 1.2);
            steerTo(dropTarget, top, dt, 0.0);
            if (d < 0.3 || stateTime > 8) {
              dropPhase = 1;
              dropTimer = 0;
            }
          } else if (dropPhase === 1) {
            brake(dt);
            dropTimer += dt;
            // Bringing it to the viewer: turn to face them first, so the ball rolls their way
            const facing = offering ? turnToward(Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z), 4, dt) < 0.3 : true;
            // Dip the head toward the ground just ahead
            cmd.headLookWorld = look.set(position.x + fwdX() * 0.45, position.y - 0.1, position.z + fwdZ() * 0.45);
            if (dropTimer >= 0.28 && facing) {
              carrying = false;
              cmd.jawOpenRad = 0.7;
              cb.onDropBall(mouthPos(tmp).clone(), { x: fwdX(), z: fwdZ() });
              dropPhase = 2;
              dropTimer = 0;
            }
          } else {
            brake(dt);
            dropTimer += dt;
            cmd.jawOpenRad = Math.max(0, 0.45 * (1 - dropTimer / 0.22));
            cmd.headLookWorld = look.copy(ball.pos);
            excitement = 1;
            if (dropTimer >= 0.22) {
              if (offering) {
                offering = false;
                enter('BEGGING');
                sitting = false;
                begLeft = 18 + rng() * 10;
                begPoseTimer = 2 + rng() * 2;
                begPoseLeft = 0;
                glanceTimer = 1;
                glanceAtCamera = true;
              } else if (snowing && !underRoof(position.x, position.z) && rng() < 0.45) {
                // Out in the snow: a good shake before heading home
                startSnowPlay(true);
              } else {
                beginReturn(false);
              }
            }
          }
          break;
        }

        case 'RETURNING': {
          excitement = relocating ? 0.4 : 0.85;
          if (ball.state === 'dragging') {
            enter('ANTICIPATING');
            pickPersonality(ball.pos);
            break;
          }
          if (headIn && idleOn && (raining || snowing) && shedWait <= 0 && !calledTo && !onStep(position) && canVisit()) {
            // In out of the weather, instead of home beside the steps
            if (!relocating) pantTimer = 4 + rng() * 4;
            relocating = false;
            startVisit(Math.min(returnSpeed, 2.6));
            break;
          }
          const h = home();
          const toStep = !doorsOpen;
          if (onStep(position)) {
            // Already up on the steps
            if (toStep && Math.hypot(position.x - STEP_POS.x, position.z - STEP_POS.z) < 0.12) {
              settle();
              break;
            }
            // Second hop of the climb (from the low step) or, doors open / a re-grab left us up
            // here, hop off toward home. Stepping aside for the doors is brisk: they wait for the
            // pup to clear their swing.
            brake(dt);
            const target = toStep ? spot.set(STEP_POS.x, STEP_POS.y, STEP_POS.z) : groundSpot(h.x, h.z, spot);
            if (toStep && upperYaw !== undefined) {
              // Carry the first landing into the next push without pivoting on the narrow tread.
              const span = Math.hypot(target.x - position.x, target.z - position.z);
              startJump(cb, target, target.y + 0.035, 0.35 + 0.2 * span, null, upperYaw);
              upperYaw = undefined;
              break;
            }
            const err = turnToward(Math.atan2(target.x - position.x, target.z - position.z), toStep ? 6 : 9, dt);
            if (err < 0.6 || stateTime > (toStep ? 0.5 : 0.3)) {
              const lowStep = position.y < SHED.steps.topY - 0.05;
              startJump(cb, target, Math.max(position.y, target.y) + (toStep ? (lowStep ? 0.07 : 0.1) : 0.16), toStep ? (lowStep ? 0.3 : 0.34) : 0.42, null);
            }
            break;
          }
          if (toStep) {
            // Split the lateral distance between the two bounds, keeping a paw-length
            // clear of either end. Steer at the tread itself; there's no staging waypoint.
            const x = clamp((position.x + STEP_POS.x) / 2, LOW_STEP.minX + 0.16, LOW_STEP.maxX - 0.16);
            const mid = spot.set(x, SHED.steps.midY, LOW_LANDING_Z);
            const dx = x - position.x, dz = mid.z - position.z;
            const span = Math.hypot(dx, dz);
            const heading = Math.atan2(dx, dz);
            if (span < 1.3) cmd.headLookWorld = look.copy(mid);
            // Near a corner the padded step box stops the chest a little farther out.
            const gap = Math.max(LOW_STEP.minX - position.x, position.x - LOW_STEP.maxX, position.z - LOW_STEP.maxZ);
            if ((span < 0.56 || gap < DOG_RADIUS + 0.06) && Math.abs(wrapAngle(heading - yaw)) < 0.38 && mobility > 0.9) {
              // Turn toward the seat in flight. A slight diagonal keeps toes clear of
              // the upper nosing even on a straight approach.
              const side = dx > 0 ? 1 : -1;
              const towardSeat = Math.atan2(STEP_POS.x - x, STEP_POS.z - mid.z);
              const landingYaw = side * clamp((Math.abs(heading) + Math.abs(towardSeat)) / 2, 1.65, 2.65);
              upperYaw = side * clamp(Math.abs(towardSeat) - 0.42, 1.65, 2.25);
              speed = 0;
              startJump(cb, mid, mid.y + 0.04, 0.36 + 0.22 * span, null, landingYaw);
            } else {
              steerTo(mid, returnSpeed, dt, 0.46);
            }
          } else {
            const hd = Math.hypot(h.x - position.x, h.z - position.z);
            if (hd >= 0.08) steerTo(h, hd > 2.5 ? returnSpeed : Math.min(returnSpeed, 1.4), dt, 0.0);
            else {
              position.set(h.x, h.y, h.z);
              settle();
            }
          }
          break;
        }

        case 'WANDERING': {
          // Pottering about: walk from stop to stop, sniffing, looking about or sitting a while
          excitement = lerp(excitement, happyTimer > 0 ? 1 : 0.45, 1 - Math.exp(-2 * dt));
          const st = stops[stopIdx];
          if (!st) {
            finishOuting();
            break;
          }
          if (hopOff(dt, cb, st)) break;
          if (happyTimer > 0) {
            // Clicked: turn round to you and wiggle, then carry on
            brake(dt);
            const err = turnToward(Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z), 4, dt);
            if (err < 0.3 && speed < 0.1) cmd.tippyTapWeight = 1;
            cmd.headLookWorld = look.copy(cameraPos);
            cmd.pantAmount = Math.max(cmd.pantAmount, 0.6);
            resetSniff();
            break;
          }
          legTime += dt;
          if (!dwelling) {
            if (expressive && listenT >= 0) {
              // Frozen mid-stroll, listening: head up, ears pricked, tail still
              listenT += dt;
              brake(dt);
              resetSniff();
              cmd.headLookWorld = look.copy(listenAt);
              cmd.earPerk = 1;
              cmd.tailStill = 1;
              if (listenT > listenDur) {
                listenT = -1;
                listenIn = 7 + xr() * 12;
                if (xr() < 0.18) requestBark(1, 0.75);
              }
              break;
            }
            // (expressive: a meandering line rather than a ruler-straight one; tighter along the fence)
            let bias = 0;
            if (expressive) {
              meander += speed * dt;
              const mScale = st.fenceFollow ? 0.25 : 1;
              bias = mScale * (0.3 * Math.sin(meander * 3.6 + meanderSeed) + 0.12 * Math.sin(meander * 1.3 + 2 * meanderSeed));
            }
            const legSpeed = st.fenceFollow ? fenceSpeed : wanderSpeed;
            const d = steerTo(st, legSpeed, dt, 0.0, bias);
            // The nose goes down over the last stretch to something worth a sniff, and stays down
            // when tracking along the fence between stops.
            if (st.fenceFollow) {
              sniffWant = 0.85;
              sniffBursts(dt);
              const nx = st.fenceNx ?? 0;
              const nz = st.fenceNz ?? 0;
              cmd.headLookWorld = look.set(
                position.x + fwdX() * 0.55 - nx * 0.34,
                position.y + 0.18 + 0.06 * Math.sin(elapsed * 2.2),
                position.z + fwdZ() * 0.55 - nz * 0.34
              );
            } else {
              sniffWant = st.act === 'sniff' ? 0.75 * smoothstep(0.8, 0.25, d) : 0;
              cmd.headLookWorld = look.set(st.lookX, position.y + 0.2, st.lookZ);
            }
            if (expressive && d > 1.1 && !st.fenceFollow) {
              // On the way the nose weaves from side to side, dipping to a scent now and then, and
              // once in a while the pup stops dead to listen
              const a = yaw + 0.45 * Math.sin(meander * 2.6 + meanderSeed);
              const far = smoothstep(1.1, 2.0, d);
              look.set(lerp(st.lookX, position.x + Math.sin(a) * 0.9, far), position.y + lerp(0.2, 0.1, far), lerp(st.lookZ, position.z + Math.cos(a) * 0.9, far));
              sniffWant = Math.max(sniffWant, 0.3 * far * smoothstep(0.3, 0.9, Math.sin(meander * 1.1 + meanderSeed)));
              listenIn -= dt;
              if (listenIn <= 0 && d > 1.4 && legTime > 1.5) {
                listenT = 0;
                listenDur = 1.2 + xr() * 0.7;
                const la = yaw + (xr() - 0.5) * 2.2;
                listenAt.set(position.x + Math.sin(la) * 4, position.y + 0.9 + xr() * 1.2, position.z + Math.cos(la) * 4);
                if (xr() < 0.5) startTilt(listenDur * 0.7, xr() < 0.5 ? 1 : -1);
              }
            }
            const legMax = st.fence && !st.fenceFollow ? 38 : 14;
            if (d < 0.12 || legTime > legMax) {
              dwelling = true;
              dwellLeft = st.dur;
              legTime = 0;
              glanceTimer = 0.5;
              fenceListen = st.fence && expressive && xr() < 0.38 ? 0.9 + xr() * 0.6 : 0;
              if (fenceListen > 0) startTilt(fenceListen * 0.7, xr() < 0.5 ? 1 : -1);
            }
          } else {
            brake(dt);
            dwellLeft -= dt;
            const faceYaw = Math.atan2(st.lookX - position.x, st.lookZ - position.z);
            if (st.act === 'sniff') {
              if (Math.hypot(st.lookX - position.x, st.lookZ - position.z) > 0.08) turnToward(faceYaw, 2.5, dt);
              if (st.fence && fenceListen > 0 && dwellLeft < st.dur * 0.55) {
                // Ears up, listening to something on the other side of the fence
                fenceListen -= dt;
                resetSniff();
                cmd.earPerk = 1;
                cmd.tailStill = 0.7;
                const nx = st.fenceNx ?? 0;
                const nz = st.fenceNz ?? 0;
                look.set(st.lookX - nx * 2.5, position.y + 0.95, st.lookZ - nz * 2.5);
                cmd.headLookWorld = look;
              } else {
                // Nose down, working the spot: bursts of sniffs, the head sweeping a little
                sniffWant = 1;
                sniffBursts(dt);
                const sweep = Math.sin(elapsed * 0.9 + stopIdx) * (st.fence ? 0.45 : 0.35);
                look.set(position.x + Math.sin(yaw + sweep) * 0.6, position.y + 0.2, position.z + Math.cos(yaw + sweep) * 0.6);
                cmd.headLookWorld = look;
              }
            } else {
              resetSniff();
              if (st.act === 'sit') {
                // Sit a while facing the yard (toward the camera), watching things
                const cy = Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z);
                const err = turnToward(cy, 2.5, dt);
                if (sitting ? err > 0.5 : err < 0.08) sitting = !sitting;
                cmd.sitWeight = sitting ? 1 : 0;
              }
              glanceTimer -= dt;
              if (glanceTimer <= 0) {
                glanceTimer = 1.2 + rng() * 2;
                const r = rng();
                glanceAtCamera = r < 0.35;
                if (!glanceAtCamera) {
                  if (r < 0.55 && ball.state === 'free') glanceTarget.copy(ball.pos);
                  else glanceTarget.set(position.x + (rng() - 0.5) * 6, 0.3 + rng() * 1.5, position.z + (rng() - 0.5) * 6);
                }
              }
              cmd.headLookWorld = glanceAtCamera ? look.copy(cameraPos) : look.copy(glanceTarget);
              if (attentionLeft > 0) cmd.headLookWorld = look.copy(attention);
            }
            if (dwellLeft <= 0 && (st.act !== 'sniff' || !sniffOn)) {
              stopIdx++;
              dwelling = false;
              legTime = 0;
              sitting = false;
              resetSniff();
              if (stopIdx >= stops.length) finishOuting();
            }
          }
          cmd.sniffWeight = sniffWant;
          cmd.sniffing = sniffOn && sniffWant > 0.5;
          break;
        }

        case 'NAPPING': {
          if (hopOff(dt, cb, napAt)) break;
          napT += dt;
          switch (napPhase) {
            case 'go': {
              excitement = lerp(excitement, 0.35, 1 - Math.exp(-2 * dt));
              const d = steerTo(napAt, 0.6, dt, 0.0);
              if (d < 0.1 || napT > 16) {
                napPhase = 'circle';
                napT = 0;
                // Turn round once or twice on the spot before lying down
                circleLeft = Math.PI * 2 * (0.9 + rng() * 0.9);
                circleDir = rng() < 0.5 ? -1 : 1;
              }
              break;
            }
            case 'circle': {
              brake(dt);
              const before = yaw;
              turnToward(yaw + circleDir * 1.2, 2.6, dt);
              circleLeft -= Math.abs(wrapAngle(yaw - before));
              cmd.sniffWeight = 0.45;
              cmd.headLookWorld = look.set(position.x + Math.sin(yaw + circleDir * 0.8) * 0.5, position.y + 0.15, position.z + Math.cos(yaw + circleDir * 0.8) * 0.5);
              if (circleLeft <= 0 || napT > 6) {
                napPhase = 'down';
                napT = 0;
                napDur = 2.5 + rng() * 3.5;
                glanceTimer = 1;
              }
              break;
            }
            case 'down':
            case 'sleep': {
              brake(dt);
              cmd.lieWeight = 1;
              cmd.pantAmount = 0;
              const asleep = napPhase === 'sleep';
              excitement = lerp(excitement, petting ? 0.5 : asleep ? 0.05 : 0.3, 1 - Math.exp(-1.5 * dt));
              if (asleep) {
                // Stroking a sleeping pup half-wakes it: drowsy eyes, and it sleeps on afterwards
                cmd.sleepWeight = petting ? 0.35 : 1;
                if (petting) napT = Math.min(napT, napDur - 8);
                if (petting) twitchT = -1;
                if (expressive && !petting) dream(dt);
                if (napT > napDur) {
                  napPhase = 'wake';
                  napT = 0;
                  tired = 0;
                  // Waking by itself: a big yawn first
                  twitchT = -1;
                  wakeYawn = expressive && xr() < 0.85;
                  yawned = false;
                }
              } else {
                if (expressive) cmd.earRelax = petting ? 0.3 : 0.6;
                glanceTimer -= dt;
                if (glanceTimer <= 0) {
                  glanceTimer = 1.5 + rng() * 2.5;
                  glanceAtCamera = rng() < 0.4;
                  glanceTarget.set(position.x + (rng() - 0.5) * 5, 0.2 + rng() * 0.6, position.z + (rng() - 0.3) * 5);
                }
                cmd.headLookWorld = petting || glanceAtCamera ? look.copy(cameraPos) : look.copy(glanceTarget);
                if (attentionLeft > 0 && !petting) cmd.headLookWorld = look.copy(attention);
                if (napT > napDur && !petting && attentionLeft <= 0) {
                  napPhase = 'sleep';
                  napT = 0;
                  napDur = 22 + rng() * 30;
                }
              }
              if (petting) cmd.pantAmount = 0.4 * petW;
              break;
            }
            case 'wake': {
              // Head up, a look round...
              brake(dt);
              cmd.lieWeight = 1;
              excitement = lerp(excitement, 0.5, 1 - Math.exp(-2 * dt));
              cmd.headLookWorld = look.copy(cameraPos);
              // (the waking yawn: jaw wide, head back, eyes screwed shut)
              const yawnU = wakeYawn ? (napT - 0.35) / 1.5 : -1;
              if (yawnU > 0 && yawnU < 1) {
                if (!yawned) {
                  yawned = true;
                  cb.onYawn?.();
                }
                cmd.yawnWeight = smoothstep(0, 0.35, yawnU) * (1 - smoothstep(0.65, 1, yawnU));
                cmd.headLookWorld = look.set(position.x + fwdX() * 1.0, position.y + 1.2, position.z + fwdZ() * 1.0);
                cmd.earBack = 0.4;
              }
              if (napT > (wakeYawn ? 2.15 : 1.6)) {
                napPhase = 'stretch';
                napT = 0;
                wakeYawn = false;
              }
              break;
            }
            case 'stretch': {
              // ...then up, and a long stretch, front and back, and off home
              brake(dt);
              if (applyStretch(napT)) {
                if (snowing && !underRoof(position.x, position.z)) {
                  // Lain in the snow: shake it off first
                  napPhase = 'shake';
                  napT = 0;
                  shakeT = 0;
                } else {
                  finishOuting();
                }
              }
              break;
            }
            case 'shake': {
              brake(dt);
              if (mobility > 0.9) shakeT += dt;
              cmd.shakeWeight = shakeEnvelope(shakeT / SHAKE_DUR);
              cmd.headLookWorld = look.set(position.x + fwdX() * 2, position.y + 0.35, position.z + fwdZ() * 2);
              if (shakeT > SHAKE_DUR + 0.2 || napT > 4) finishOuting();
              break;
            }
          }
          break;
        }

        case 'ROLLING': {
          if (hopOff(dt, cb, rollAt)) break;
          rollT += dt;
          excitement = lerp(excitement, rollPhase === 'go' ? 0.5 : 0.85, 1 - Math.exp(-2 * dt));
          switch (rollPhase) {
            case 'go': {
              const d = steerTo(rollAt, 0.95, dt, 0.0);
              cmd.sniffWeight = 0.7 * smoothstep(0.9, 0.3, d);
              if (d < 0.12 || rollT > 14) {
                rollPhase = 'sniff';
                rollT = 0;
              }
              break;
            }
            case 'sniff':
              // Something smells wonderful just here
              brake(dt);
              cmd.sniffWeight = 1;
              sniffBursts(dt);
              cmd.sniffing = sniffOn;
              if (rollT > 1.5) {
                resetSniff();
                rollPhase = 'down';
                rollT = 0;
              }
              break;
            case 'down':
              // Down on his elbows, already leaning into it
              brake(dt);
              cmd.lieWeight = 1;
              cmd.sniffWeight = 0.5 * (1 - smoothstep(0.2, 0.7, rollT));
              cmd.headTilt = (cmd.headTilt ?? 0) - 0.3 * rollSide * smoothstep(0.2, 0.8, rollT);
              if (rollT > 1.0) {
                rollPhase = 'roll';
                rollT = 0;
                cb.onRoll?.(rollDur);
              }
              break;
            case 'roll': {
              brake(dt);
              cmd.lieWeight = 1;
              cmd.rollSide = rollSide;
              // Over he goes: a heave onto the side, a pause at the shoulder, then right over
              cmd.rollWeight = 0.42 * smoothstep(0, 0.32, rollT) + 0.58 * smoothstep(0.36, 0.8, rollT);
              // (a belly rub: he goes limp and lets you, a hind leg kicking)
              if (petting) rollT = Math.min(rollT, Math.max(1, rollDur - 1.2));
              const settle = 0.75 + 0.25 * Math.sin(rollT * 1.7);
              cmd.wriggleWeight = smoothstep(0.7, 1.2, rollT) * settle * (1 - 0.75 * petW);
              cmd.pantAmount = Math.max(cmd.pantAmount, 0.45);
              cmd.earBack = 0.3;
              if (rollT > rollDur) {
                rollPhase = 'up';
                rollT = 0;
              }
              break;
            }
            case 'up':
              // Back the way he came, up on his elbows, and onto his feet
              brake(dt);
              cmd.lieWeight = rollT < 0.75 ? 1 : 0;
              cmd.rollSide = rollSide;
              if (rollT > 0.95 && mobility > 0.9) {
                rollPhase = 'shake';
                rollT = 0;
                shakeT = 0;
              }
              break;
            case 'shake':
              brake(dt);
              shakeT += dt;
              cmd.shakeWeight = shakeEnvelope(shakeT / SHAKE_DUR);
              cmd.headLookWorld = look.set(position.x + fwdX() * 2, position.y + 0.35, position.z + fwdZ() * 2);
              if (shakeT > SHAKE_DUR + 0.2) {
                shakeT = -1;
                finishOuting();
              }
              break;
          }
          break;
        }

        case 'SNOW_PLAY': {
          snowT += dt;
          snowPhaseT += dt;
          // The flake drifts down on the wind with a little sway, and melts into the snow on landing
          let landed = false;
          if (flake.active) {
            flake.t += dt;
            flake.pos.addScaledVector(flake.vel, dt);
            const sw = Math.cos(flake.t * 2.3 + flake.sway) * 0.1 * dt;
            flake.pos.x += sw * Math.cos(flake.sway);
            flake.pos.z += sw * Math.sin(flake.sway);
            if (flake.pos.y < getYardSurface(flake.pos.x, flake.pos.z).y + 0.01) {
              flake.active = false;
              landed = true;
            }
          }
          const nextFlake = (): void => {
            flakesLeft--;
            snowPhaseT = 0;
            if (flakesLeft > 0 && snowing && snowT < 40) {
              spawnFlake();
              snowPhase = 'watch';
            } else {
              snowPhase = 'shake';
              shakeT = 0;
            }
          };
          if (snowPhase === 'go') {
            excitement = lerp(excitement, 0.7, 1 - Math.exp(-2 * dt));
            if (hopOff(dt, cb, snowAt)) break;
            const d = steerTo(snowAt, 1.2, dt, 0.0);
            if (d < 0.15 || snowPhaseT > 12) {
              snowPhase = 'watch';
              snowPhaseT = 0;
              spawnFlake();
            }
            break;
          }
          if (snowPhase === 'shake') {
            brake(dt);
            excitement = lerp(excitement, 0.6, 1 - Math.exp(-2 * dt));
            if (mobility > 0.9) shakeT += dt;
            cmd.shakeWeight = shakeEnvelope(shakeT / SHAKE_DUR);
            cmd.headLookWorld = look.set(position.x + fwdX() * 2, position.y + 0.35, position.z + fwdZ() * 2);
            if (shakeT > SHAKE_DUR + 0.25 || snowPhaseT > 4) finishOuting();
            break;
          }
          excitement = lerp(excitement, happyTimer > 0 ? 1 : 0.85, 1 - Math.exp(-3 * dt));
          mouthPos(tmp);
          if (snowPhase === 'watch') {
            if (landed || !flake.active) {
              // Missed it: it's down in the snow somewhere here
              snowPhase = 'sniff';
              snowPhaseT = 0;
              break;
            }
            if (happyTimer > 0) {
              // Clicked: a wiggle at you, eyes back on the flake
              brake(dt);
              const err = turnToward(Math.atan2(cameraPos.x - position.x, cameraPos.z - position.z), 4, dt);
              if (err < 0.3 && speed < 0.1) cmd.tippyTapWeight = 1;
              cmd.headLookWorld = look.copy(flake.pos);
              break;
            }
            const hx = flake.pos.x - tmp.x;
            const hz = flake.pos.z - tmp.z;
            const above = flake.pos.y - tmp.y;
            if (Math.hypot(hx, hz) > 0.22 && above > 0.05 && above < 0.9) {
              // Drifting off to one side: shuffle over under it
              aim.x = flake.pos.x - fwdX() * MOUTH_AHEAD;
              aim.z = flake.pos.z - fwdZ() * MOUTH_AHEAD;
              steerTo(aim, 0.7, dt, 0.05);
            } else {
              brake(dt);
              if (Math.hypot(flake.pos.x - position.x, flake.pos.z - position.z) > 0.12) {
                turnToward(Math.atan2(flake.pos.x - position.x, flake.pos.z - position.z), 3, dt);
              }
            }
            cmd.headLookWorld = look.copy(flake.pos);
            // Up on the toes while it's still high above
            if (above > 0.45 && speed < 0.1) cmd.tippyTapWeight = 0.5;
            if (!flake.snapped && tmp.distanceTo(flake.pos) < 0.17 && above > -0.05 && above < 0.14) {
              snowPhase = 'snap';
              snowPhaseT = 0;
              flake.snapped = true;
              snapCaught = rng() < 0.65;
            }
            break;
          }
          if (snowPhase === 'snap') {
            // Jaws open as the head darts at it, and shut
            brake(dt);
            cmd.headLookWorld = look.copy(flake.pos);
            const wasOpen = snowPhaseT - dt < 0.11;
            cmd.jawOpenRad = snowPhaseT < 0.11 ? 0.6 : 0;
            if (wasOpen && snowPhaseT >= 0.11) {
              cb.onSnap?.(snapCaught);
              if (snapCaught) flake.active = false;
            }
            if (snowPhaseT > 0.4) {
              snowPhase = snapCaught ? 'savour' : flake.active ? 'watch' : 'sniff';
              snowPhaseT = 0;
            }
            break;
          }
          if (snowPhase === 'savour') {
            // Got it: a lick of the lips, a look up for the next one
            brake(dt);
            excitement = 1;
            cmd.pantAmount = Math.max(cmd.pantAmount, snowPhaseT < 0.7 ? 0.7 : 0.2);
            cmd.headLookWorld = look.set(position.x + fwdX() * 1.2, position.y + 1.3, position.z + fwdZ() * 1.2);
            if (snowPhaseT > 1.1) nextFlake();
            break;
          }
          // 'sniff': nose down where the flake went
          brake(dt);
          sniffWant = 1;
          sniffBursts(dt);
          cmd.sniffWeight = sniffWant;
          cmd.sniffing = sniffOn;
          cmd.headLookWorld = look.set(tmp.x + fwdX() * 0.1, position.y + 0.1, tmp.z + fwdZ() * 0.1);
          if (snowPhaseT > 1.3) {
            resetSniff();
            nextFlake();
          }
          break;
        }

        case 'SHED_VISIT': {
          excitement = lerp(excitement, visitLeave ? 0.8 : 0.4, 1 - Math.exp(-2 * dt));
          const inYaw = Math.atan2(DOOR_MAT.x - STEP_POS.x, DOOR_MAT.z - STEP_POS.z);
          const outYaw = wrapAngle(inYaw + Math.PI);
          switch (visitPhase) {
            case 'go': {
              // Round to the gap straight out from the doorway, between the open leaves
              const from = stepApproach();
              const mid = spot.set(SHED_CLIMB_X, SHED.steps.midY, LOW_LANDING_Z);
              if (doorSwing < 1 || stateTime > 20) {
                shedWait = SHED_RETRY;
                beginReturn(true);
              } else if (Math.hypot(from.x - position.x, from.z - position.z) > 0.12) steerTo(from, visitPace, dt);
              else {
                brake(dt);
                cmd.headLookWorld = look.set(DOOR_MAT.x, 0.5, DOOR_MAT.z);
                const err = turnToward(Math.atan2(mid.x - position.x, mid.z - position.z), 3.5, dt);
                if (err < 0.15 && speed < 0.05 && mobility > 0.9) {
                  visitPhase = 'climb';
                  startJump(cb, mid, mid.y + 0.06, 0.36 + 0.22 * Math.hypot(mid.x - position.x, mid.z - position.z), null);
                }
              }
              break;
            }
            case 'climb':
              speed = 0;
              visitPhase = 'up';
              startJump(cb, spot.set(STEP_POS.x, STEP_POS.y, STEP_POS.z), STEP_POS.y + 0.04, 0.4, null, inYaw);
              break;
            case 'up':
              visitPhase = 'face';
              break;
            case 'face':
              speed = 0;
              if (visitLeave) visitPhase = 'off';
              else if (turnToward(inYaw, 2, dt) < 0.01) {
                if (visitPeekMode !== 'none') {
                  visitPhase = 'peek';
                  visitPeekT = 0;
                  visitPeekTilted = false;
                  resetSniff();
                } else visitPhase = 'in';
              }
              break;
            case 'peek': {
              // On the top step right at the doorframe: lean in cautiously, ears perked, look left
              // then right round the jamb with a curious tilt, sniff the air, then enter or hop off.
              speed = 0;
              if (visitLeave) {
                resetSniff();
                visitPhase = 'off';
                break;
              }
              visitPeekT += dt;
              const u = clamp(visitPeekT / visitPeekDur, 0, 1);
              cmd.stalkWeight = 0.36 * smoothstep(0, 0.14, u) * (1 - smoothstep(0.84, 1, u));
              cmd.earPerk = 1;
              cmd.tailStill = 0.75;
              if (u < 0.36) {
                cmd.headLookWorld = look.set(-2.3, 0.55, 0.15);
              } else if (u < 0.72) {
                if (expressive && !visitPeekTilted) {
                  visitPeekTilted = true;
                  startTilt(1.0, 1);
                }
                cmd.headLookWorld = look.set(1.4, 0.58, 0.45);
              } else {
                cmd.headLookWorld = look.set(DOOR_MAT.x - 0.08, 0.48, 0.25);
                sniffWant = 0.45;
                sniffBursts(dt);
                cmd.sniffWeight = sniffWant;
                cmd.sniffing = sniffOn;
              }
              if (visitPeekT >= visitPeekDur) {
                resetSniff();
                visitPhase = visitPeekMode === 'peekOnly' ? 'off' : 'in';
              }
              break;
            }
            case 'in':
              cmd.headLookWorld = look.set(DOOR_MAT.x - 0.1, 0.55, 0);
              if (shedStep(DOOR_MAT, dt)) {
                // (straight on to the water bowl if that's what he came for, unless he needs to shake first)
                bowlLeg = 0;
                visitPhase = visitDrink && !visitLeave && coatWet <= WET_SHAKE ? 'toBowl' : 'rest';
                sitting = false;
              }
              break;
            case 'toBowl':
              cmd.headLookWorld = look.set(WATER_BOWL.x, 0.4, WATER_BOWL.z);
              if (visitLeave) {
                bowlLeg = bowlLeg === 1 ? 0 : -1;
                speed = 0;
                visitPhase = 'fromBowl';
              } else if (shedLeg(bowlLeg === 0 ? BOWL_CORNER : BOWL_SPOT, dt, INDOOR_PACE)) {
                if (bowlLeg === 0) bowlLeg = 1;
                else if (turnToward(Math.PI / 2, 2.6, dt) < 0.02) {
                  visitPhase = 'drink';
                  visitDrink = false;
                  drinkT = lapClock = 0;
                  drinkDur = 5 + rng() * 4;
                }
              }
              break;
            case 'drink': {
              // Two or three goes at it, coming up between them to lick his chops and look round
              speed = 0;
              drinkT += dt;
              const u = drinkT / drinkDur;
              const pause = smoothstep(0.46, 0.5, u) * (1 - smoothstep(0.6, 0.64, u));
              const down = smoothstep(0, 0.09, u) * (1 - pause) * (1 - smoothstep(0.93, 1, u));
              cmd.drinkWeight = down;
              cmd.earRelax = 0.4;
              cmd.tailStill = 0.5;
              cmd.pantAmount = 0;
              if (down > 0.95) lapClock += dt * LAP_HZ;
              const lap = lapClock % 1;
              cmd.lap = down > 0.95 ? Math.sin(Math.PI * Math.min(1, lap / 0.7)) : 0;
              // (tongue round the lips while his head is up)
              if (pause > 0.3) {
                cmd.lap = 0.55 * Math.max(0, Math.sin(drinkT * 9));
                cmd.headLookWorld = look.copy(cameraPos);
              }
              if (u >= 1 || visitLeave) {
                thirst = Math.max(0, thirst - 0.9 * Math.min(1, u + 0.2));
                bowlLeg = 0;
                visitPhase = 'fromBowl';
              }
              break;
            }
            case 'fromBowl':
              if (shedLeg(bowlLeg === 0 ? BOWL_CORNER : DOOR_MAT, dt, visitRush ? INDOOR_RUSH : INDOOR_PACE)) {
                if (bowlLeg === 0) bowlLeg = -1;
                else {
                  visitPhase = 'rest';
                  sitting = false;
                }
              }
              break;
            case 'toDoor':
              if (visitLeave) visitPhase = 'turn';
              else if (shedLeg(WATCH_SPOT, dt, SHED_PACE)) {
                visitPhase = 'watch';
                watchT = 0;
                watchDur = 9 + rng() * 8;
                dripIn = 2.5 + rng() * 4;
                dripT = -1;
                glanceTimer = 0;
              }
              break;
            case 'watch': {
              // Head out past the jambs, watching it come down: up at the eaves, out over the yard, a
              // sniff of the wet air, and now and then a drip on the nose
              speed = 0;
              watchT += dt;
              glanceTimer -= dt;
              if (glanceTimer <= 0) {
                glanceTimer = 1.6 + rng() * 2.4;
                const k = rng();
                if (k < 0.35) glanceTarget.set(position.x + (rng() - 0.5) * 1.2, 1.35, SHED.halfD + 1.1);
                else if (k < 0.55) glanceTarget.set(position.x + (rng() - 0.5) * 1.5, 0.05, SHED.halfD + 1.3);
                else glanceTarget.set(position.x + (rng() - 0.5) * 6, 0.3 + rng() * 0.8, position.z + 4 + rng() * 3);
              }
              cmd.headLookWorld = look.copy(petting || attentionLeft > 0 ? (petting ? cameraPos : attention) : glanceTarget);
              cmd.earPerk = 0.55;
              cmd.tailStill = 0.5;
              const nose = Math.sin(watchT * 0.8);
              cmd.airScentWeight = 0.45 * smoothstep(0.35, 0.8, nose);
              cmd.sniffing = nose > 0.75 && watchT % 0.9 < 0.5;
              if (dripT >= 0) {
                // Plip! Ears back, a quick shake of the head
                dripT += dt;
                cmd.headShakeWeight = 0.75 * smoothstep(0.08, 0.2, dripT) * (1 - smoothstep(0.5, 0.72, dripT));
                cmd.earBack = 0.7;
                cmd.earPerk = 0;
                cmd.airScentWeight = 0;
                if (dripT > 0.8) dripT = -1;
              } else if (raining && (dripIn -= dt) <= 0) {
                dripIn = 4 + rng() * 6;
                dripT = 0;
              }
              if (visitRush) {
                visitPhase = 'leap';
                startJump(cb, spot.set(STEP_POS.x, STEP_POS.y, STEP_POS.z), position.y + 0.13, 0.36, null);
              } else if (visitLeave) visitPhase = 'out';
              // (soon bored of it once it stops)
              else if (watchT > (raining || snowing || !idleOn ? watchDur : Math.min(watchDur, 5))) visitPhase = 'back';
              break;
            }
            case 'back':
              // Backs in out of it, still facing the yard
              cmd.headLookWorld = look.set(position.x + fwdX() * 3, 0.4, position.z + fwdZ() * 3);
              if (shedStep(DOOR_MAT, dt, 0.19)) {
                visitPhase = 'rest';
                sitting = false;
              }
              break;
            case 'stretch':
              // Up from a sleep on the mat
              speed = 0;
              stretchT += dt;
              if (visitRush || applyStretch(stretchT)) visitPhase = 'turn';
              break;
            case 'rest': {
              speed = 0;
              const err = visitLeave ? 1 : turnToward(SHED_REST_YAW, 1.7, dt);
              if (err < 0.04 && !sitting) {
                if (coatWet > WET_SHAKE && !visitShaken) {
                  // In out of the wet: shake it off on the mat before sitting down
                  visitPhase = 'shake';
                  visitShaken = true;
                  shakeT = 0;
                  break;
                }
                if (visitDrink) {
                  bowlLeg = 0;
                  visitPhase = 'toBowl';
                  break;
                }
                sitting = true;
              }
              if (sitting && visitCalm > visitWatchAfter && visitLieT < 0 && !petting && attentionLeft <= 0 && !visitLeave) {
                // Up to have a look at the weather
                visitWatchAfter = Infinity;
                visitCalm = 0;
                sitting = false;
                visitPhase = 'toDoor';
                break;
              }
              if (sitting) visitCalm = petting || attentionLeft > 0 ? Math.min(visitCalm, visitLieAfter - 2) : visitCalm + dt;
              if (visitLieT >= 0) visitLieT += dt;
              else if (visitCalm > visitLieAfter) visitLieT = 0;
              // (stroked or watched, he only drowses)
              const disturbed = petting || attentionLeft > 0;
              const asleep = visitAsleep();
              if (visitLieT >= 0) visitDoze = disturbed && !asleep ? 0 : visitDoze + dt;
              if (asleep) {
                visitSlept = true;
                visitYawned = false;
                tired = Math.max(0, tired - 0.02 * dt);
                cmd.sleepWeight = petting ? 0.35 : 1;
                cmd.pantAmount = 0;
                excitement = lerp(excitement, petting ? 0.4 : 0.05, 1 - Math.exp(-3 * dt));
                if (petting) twitchT = -1;
                else if (expressive) dream(dt);
              } else twitchT = -1;
              if (!visitLeave) {
                // The sit gives way as fast as the lie comes in (the gait eases them at 5/s and 2.4/s):
                // straight down from the sit, without rising between the two
                cmd.lieWeight = visitLieT >= 0 ? 1 : 0;
                cmd.sitWeight = visitLieT >= 0 ? 0.52 * Math.exp(-2.4 * visitLieT) : sitting ? 1 : 0;
              }
              glanceTimer -= dt;
              if (glanceTimer <= 0) {
                glanceTimer = 2 + rng() * 3.5;
                glanceAtCamera = rng() < 0.4;
                glanceTarget.set(position.x + (rng() - 0.5) * 3, 0.3, SHED.halfD + 2 + rng() * 3);
              }
              if (sitting && !asleep) cmd.headLookWorld = look.copy(petting || (glanceAtCamera && cameraPos.z > position.z) ? cameraPos : attentionLeft > 0 ? attention : glanceTarget);
              if (expressive && visitSlept && !asleep && !petting && visitLeft < SHED_WAKE) {
                // Awake again: a big yawn before he gets up
                const u = (SHED_WAKE - 0.4 - visitLeft) / 1.5;
                if (u > 0 && u < 1) {
                  if (!visitYawned) cb.onYawn?.();
                  visitYawned = true;
                  cmd.yawnWeight = smoothstep(0, 0.35, u) * (1 - smoothstep(0.65, 1, u));
                  cmd.headLookWorld = look.set(position.x + fwdX(), position.y + 1.2, position.z + fwdZ());
                  cmd.earBack = 0.4;
                }
              }
              if (sitting && !petting) visitLeft -= dt;
              if (visitLeft <= 0) visitLeave = true;
              if (visitLeave) {
                visitPhase = visitSlept && expressive && !visitRush && !visitClose ? 'stretch' : 'turn';
                stretchT = 0;
              }
              break;
            }
            case 'shake':
              speed = 0;
              shakeT += dt;
              cmd.shakeWeight = shakeEnvelope(shakeT / SHAKE_DUR);
              cmd.headLookWorld = look.set(position.x + fwdX() * 2, position.y + 0.35, position.z + fwdZ() * 2);
              if (visitRush || shakeT > SHAKE_DUR + 0.2) {
                shakeT = -1;
                visitPhase = 'rest';
              }
              break;
            case 'turn':
              if (visitRush) {
                if (turnToward(outYaw, 4, dt) < 0.25 && mobility > 0.9) {
                  visitPhase = 'leap';
                  startJump(cb, spot.set(STEP_POS.x, STEP_POS.y, STEP_POS.z), position.y + 0.13, 0.44, null);
                }
              } else if (turnToward(outYaw, 2.4, dt) < 0.01 && mobility > 0.95) visitPhase = 'out';
              break;
            case 'leap':
              visitPhase = 'off';
              break;
            case 'peekOut': {
              // Just inside the doorway before heading out into rain/snow: lean out past the jamb
              // to check the weather left and right.
              speed = 0;
              if (visitRush) {
                visitPhase = 'leap';
                startJump(cb, spot.set(STEP_POS.x, STEP_POS.y, STEP_POS.z), position.y + 0.13, 0.36, null);
                break;
              }
              if (visitClose || visitThrow) {
                visitPhase = 'out';
                break;
              }
              visitPeekT += dt;
              const u = clamp(visitPeekT / visitPeekDur, 0, 1);
              cmd.stalkWeight = 0.3 * smoothstep(0, 0.15, u) * (1 - smoothstep(0.85, 1, u));
              cmd.earPerk = 1;
              cmd.tailStill = 0.65;
              if (u < 0.45) {
                cmd.headLookWorld = look.set(-3.0, 0.5, 4.4);
              } else if (u < 0.85) {
                if (expressive && !visitPeekTilted) {
                  visitPeekTilted = true;
                  startTilt(0.85, -1);
                }
                cmd.headLookWorld = look.set(1.8, 0.5, 4.2);
              } else {
                cmd.headLookWorld = look.set(STEP_POS.x, 0.35, 3.6);
              }
              if (visitPeekT >= visitPeekDur) visitPhase = 'out';
              break;
            }
            case 'out':
              // (hurried up before he's properly under way)
              if (visitRush && position.z < DOOR_MAT.z + 0.1) {
                visitPhase = 'turn';
                break;
              }
              if (!visitRush && !visitClose && !visitThrow && !visitPeekedOut && (raining || snowing) && position.z >= 1.54) {
                visitPeekedOut = true;
                visitPeekT = 0;
                visitPeekDur = 2.0;
                visitPeekTilted = false;
                speed = 0;
                visitPhase = 'peekOut';
                break;
              }
              if (shedStep(STEP_POS, dt)) visitPhase = 'off';
              break;
            case 'off':
              // Down between the leaves, well clear of their swing; then whatever he was wanted for
              if (hopOff(dt, cb, ball.state === 'free' && visitThrow ? ball.pos : { x: SHED.door.centerX, z: SHED.halfD + 3 })) break;
              if (visitClose) {
                doorsOpen = false;
                doorSwing = 1;
              }
              if (visitThrow && ball.state === 'free') {
                excitement = 1;
                chaseTime = 0;
                eagerness = 0.85 + rng() * 0.3;
                enter('CHASING');
              } else if (idleOn && (raining || snowing) && visitLeft <= 0 && !visitClose && !calledTo && ball.state !== 'dragging') {
                // Stretching his legs between two long stays
                startIdleActivity(ball, true);
              } else beginReturn(true);
              break;
          }
          break;
        }

        case 'LEAF_CHASE': {
          leafT += dt;
          leafPhaseT += dt;
          const l = leaf && leaf.id === leafTarget ? leaf : null;
          const outOfYard =
            !l || l.pos.x < YARD_BOUNDS.minX + 0.2 || l.pos.x > YARD_BOUNDS.maxX - 0.2 || l.pos.z < YARD_BOUNDS.minZ + 0.2 || l.pos.z > YARD_BOUNDS.maxZ - 0.2;
          if (!l || outOfYard || leafT > 14) {
            finishOuting();
            break;
          }
          cmd.headLookWorld = look.copy(l.pos);
          if (leafPhase === 'notice') {
            // Ears up, head round to it...
            excitement = lerp(excitement, 0.9, 1 - Math.exp(-4 * dt));
            brake(dt);
            if (!onStep(position)) turnToward(Math.atan2(l.pos.x - position.x, l.pos.z - position.z), 4, dt);
            if (leafPhaseT > noticeDur) {
              leafPhase = 'chase';
              leafPhaseT = 0;
            }
            break;
          }
          if (leafPhase === 'chase') {
            excitement = 1;
            if (hopOff(dt, cb, l.pos)) break;
            const d = Math.hypot(l.pos.x - position.x, l.pos.z - position.z);
            const lead = clamp(d / 3, 0, 0.6);
            aim.x = l.pos.x + l.vel.x * lead;
            aim.z = l.pos.z + l.vel.z * lead;
            steerTo(aim, clamp(d * 1.3, 1.3, 3.4), dt, 0.2);
            mouthPos(tmp);
            const mouthD = Math.hypot(l.pos.x - tmp.x, l.pos.z - tmp.z);
            const groundY = getYardSurface(l.pos.x, l.pos.z).y;
            if (mouthD < 0.5 && l.pos.y < groundY + 0.3 && jumpLeft <= 0) {
              // Pounce: both front paws come down on it
              const id = l.id;
              const to = groundSpot(l.pos.x - fwdX() * 0.13, l.pos.z - fwdZ() * 0.13, new THREE.Vector3());
              startJump(cb, to, Math.max(position.y, to.y) + 0.2, 0.4, () => {
                cb.onPounceLeaf?.(id);
                leafPhase = 'inspect';
                leafPhaseT = 0;
                inspectDur = 1.4 + rng() * 1.4;
                pounces++;
                speed = 0;
              });
            }
            break;
          }
          // Inspect the catch: nose down on it; chase again if the wind takes it (a couple of times)
          brake(dt);
          excitement = lerp(excitement, 0.75, 1 - Math.exp(-2 * dt));
          sniffWant = 1;
          sniffBursts(dt);
          cmd.sniffWeight = sniffWant;
          cmd.sniffing = sniffOn;
          cmd.headLookWorld = look.set(l.pos.x, position.y + 0.2, l.pos.z);
          const away = Math.hypot(l.pos.x - position.x, l.pos.z - position.z);
          if (leafPhaseT > inspectDur) {
            if (away > 0.7 && l.vel.lengthSq() > 0.09 && pounces < 3) {
              leafPhase = 'chase';
              leafPhaseT = 0;
              resetSniff();
            } else {
              finishOuting();
            }
          }
          break;
        }
      }

      if (expressive) {
        // Curiosity tilt at the pointer hovering by the pup (alternating sides while it stays)
        const watching = state === 'IDLE_STOOP' || state === 'BEGGING' || greeting() || (state === 'NAPPING' && napPhase === 'down') || (state === 'WANDERING' && dwelling);
        if (watching && attnTime > 0.6 && !petting && tiltLeft <= 0 && tiltCool <= 0) {
          startTilt(0.9 + xr() * 0.9);
          tiltCool = tiltLeft + 0.5 + xr() * 1.5;
        }
        // An ear flicks now and then at rest (asleep too)
        if (flickT >= 0) {
          flickT += dt;
          const u = flickT / 0.13;
          if (u >= 1) flickT = -1;
          else if (flickEar === 0) cmd.earFlickL = Math.sin(Math.PI * u);
          else cmd.earFlickR = Math.sin(Math.PI * u);
        } else if ((watching || (state === 'NAPPING' && napPhase === 'sleep') || visitAsleep()) && (flickIn -= dt) <= 0) {
          flickIn = 3 + xr() * 8;
          flickT = 0;
          flickEar = xr() < 0.5 ? 0 : 1;
        }
        // Mood: ears up and forward when alert, back when happy or racing about, wide when drowsy;
        // in a tilt the upper ear pricks and the lower one falls back
        let perk = cmd.earPerk ?? 0;
        if (attentionLeft > 0 && !petting) perk = Math.max(perk, 0.6);
        if (state === 'LEAF_CHASE' && leafPhase === 'notice') perk = 1;
        else if (state === 'CHASING' || state === 'LEAP_OFF_STOOP' || state === 'LEAF_CHASE') perk = Math.max(perk, 0.35);
        if (state === 'BEGGING') perk = Math.max(perk, 0.35);
        let back = cmd.earBack ?? 0;
        if (happyTimer > 0) back = Math.max(back, 0.55);
        if (state === 'ZOOMIES' || state === 'RETURNING') back = Math.max(back, 0.45 * smoothstep(2, 4, speed));
        let relax = cmd.earRelax ?? 0;
        if (state === 'IDLE_STOOP' && sitting && excitement < 0.35 && !petting && !flyer) relax = Math.max(relax, 0.3);
        cmd.earPerk = Math.max(perk, Math.min(1, Math.abs(tiltS) * 2.2));
        cmd.earBack = back;
        cmd.earRelax = relax;
        cmd.earAsym = clamp(tiltS * 2.2, -1, 1);
        cmd.headTilt = (cmd.headTilt ?? 0) + tiltS;
      }

      if (!turnedThisFrame) turnVel = 0;
      if (burstTimer > 0) excitement = 1;
      cmd.speed = speed;
      cmd.yawRate = yawRate;
      cmd.sitWeight = state === 'IDLE_STOOP' || state === 'BEGGING' || state === 'CALLED' || state === 'WANDERING' || state === 'SHED_VISIT' ? cmd.sitWeight : 0;
      cmd.excitement = excitement;
      return cmd;
    },
  };
  return controller;
}
