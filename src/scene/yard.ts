// Shared yard spatial model: walkable surface heights, playable bounds, static/dynamic
// obstacles and a tiny visibility router around the shed. Used by the ball physics and the
// dog's locomotion/fetch AI. Pure math (no three.js) so it runs under `node --test`.
//
// World frame: Y up, meters. The shed footprint is centred on the origin with its front
// (doors, brick apron and steps) facing +Z.

import { ROOF_COVER, SHED } from './dimensions.ts';
import { BENCH, DOG_BED, DOOR_MAT, FLOOR_Y, INNER_HALF_D, INNER_HALF_W, LADDER, SILL, WATER_BOWL } from './interiorLayout.ts';

export type SurfaceKind = 'lawn' | 'brick' | 'stepLow' | 'stepHigh';

export interface SurfaceSample {
  y: number;
  surface: SurfaceKind;
}

export interface XZ {
  x: number;
  z: number;
}

interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface Circle {
  x: number;
  z: number;
  r: number;
}

export interface YardBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Where the user may drag the ball and where it can roll (inside the fences / trees). */
export const YARD_BOUNDS: YardBounds = { minX: -6.8, maxX: 7.6, minZ: -4.6, maxZ: 10.5 } as const;
/** Where Tuck may walk: reaches ~0.35 m off the back and right fence pickets (no left run). */
export const DOG_YARD_BOUNDS: YardBounds = { minX: -6.8, maxX: 11.36, minZ: -6.26, maxZ: 10.5 } as const;
/** Front/side lawn that stays in view of the default cameras (zoomies and ball drops). */
export const VISIBLE_YARD_BOUNDS = { minX: -5.0, maxX: 5.2, minZ: 2.7, maxZ: 8.6 } as const;

export interface FenceStretch {
  /** Which run this stretch lies along. */
  readonly axis: 'x' | 'z';
  /** Fixed coordinate of the picket line (z for back run, x for right run). */
  readonly line: number;
  /** Walkable interval along the run (clear of tree trunks and fence ends). */
  readonly min: number;
  readonly max: number;
  /** Unit normal pointing from the pickets into the yard. */
  readonly nx: number;
  readonly nz: number;
  /** Relative selection weight (favours the right run whose front end is in direct sight). */
  readonly weight: number;
}

/** Clear patrol stretches along the back (z = -6.4) and right (x = 11.5) cedar fence runs. */
export const FENCE_STRETCHES: readonly FenceStretch[] = [
  { axis: 'z', line: 11.5, min: -4.8, max: 2.8, nx: -1, nz: 0, weight: 0.45 },
  { axis: 'x', line: -6.4, min: 2.4, max: 9.6, nx: 0, nz: 1, weight: 0.35 },
  { axis: 'x', line: -6.4, min: -5.6, max: -1.8, nx: 0, nz: 1, weight: 0.2 },
];
/** Random ball drop window (subset of the visible yard). */
const DROP_BOUNDS = { minX: -4.5, maxX: 4.8, minZ: 2.7, maxZ: 7.6 } as const;

/** Dog's resting spot on the top step (doors closed). */
export const STEP_POS: Readonly<{ x: number; y: number; z: number }> = Object.freeze({
  x: SHED.steps.centerX - 0.05,
  y: SHED.steps.topY,
  z: SHED.halfD + 0.21,
});

/** Dog's resting spot on the bricks beside the steps (doors open). */
export const ASIDE_POS: Readonly<{ x: number; y: number; z: number }> = Object.freeze({
  x: 0.68,
  y: SHED.brickTopY,
  z: SHED.halfD + 0.44,
});

// Step boxes (tread footprints including the nosing), matching addStepBox in shed.ts
const STEP_NOSING = 0.022;
const STEP_Z_BACK = SHED.halfD + 0.03;
export const TOP_STEP: Readonly<Box> = {
  minX: SHED.steps.centerX - SHED.steps.width / 2 - STEP_NOSING,
  maxX: SHED.steps.centerX + SHED.steps.width / 2 + STEP_NOSING,
  minZ: STEP_Z_BACK,
  maxZ: STEP_Z_BACK + SHED.steps.treadDepth + STEP_NOSING,
};
const LOW_STEP_W = SHED.steps.width + 0.07;
const LOW_STEP_CX = SHED.steps.centerX + 0.035;
export const LOW_STEP: Readonly<Box> = {
  minX: LOW_STEP_CX - LOW_STEP_W / 2 - STEP_NOSING,
  maxX: LOW_STEP_CX + LOW_STEP_W / 2 + STEP_NOSING,
  minZ: STEP_Z_BACK + SHED.steps.treadDepth,
  maxZ: STEP_Z_BACK + SHED.steps.treadDepth + SHED.steps.treadDepth * 0.92 + STEP_NOSING,
};
const STEPS_BOX: Box = {
  minX: Math.min(TOP_STEP.minX, LOW_STEP.minX),
  maxX: Math.max(TOP_STEP.maxX, LOW_STEP.maxX),
  minZ: TOP_STEP.minZ,
  maxZ: LOW_STEP.maxZ,
};
const BRICK: Box = {
  minX: SHED.brickMinX,
  maxX: SHED.brickMaxX,
  minZ: SHED.halfD,
  maxZ: SHED.halfD + SHED.brickDepth,
};
const SHED_BOX: Box = { minX: -SHED.halfW, maxX: SHED.halfW, minZ: -SHED.halfD, maxZ: SHED.halfD };

const LIRIOPE: readonly Circle[] = [
  { x: -2.62, z: 2.16, r: 0.32 },
  { x: -2.98, z: 1.9, r: 0.32 },
  { x: -2.4, z: 1.83, r: 0.32 },
  { x: -3.3, z: 2.2, r: 0.32 },
];
/**
 * Tree trunks in the outer fence strip (hero pecan's twin trunks + the ~0.45 m gap between them
 * bridged as one obstacle, and the broadleaf evergreen on the right). All lie outside YARD_BOUNDS
 * so ball physics and inner-yard routes are unchanged.
 */
const YARD_TREES: readonly Circle[] = [
  { x: -0.25, z: -5.25, r: 0.4 },
  { x: 0.3, z: -5.33, r: 0.36 },
  { x: 0.85, z: -5.4, r: 0.36 },
  { x: 8.4, z: -4.2, r: 0.42 },
];
const PECAN_BOX: Box = { minX: -0.65, maxX: 1.21, minZ: -5.76, maxZ: -4.85 };
const RIGHT_TREE_BOX: Box = { minX: 7.98, maxX: 8.82, minZ: -4.62, maxZ: -3.78 };
/**
 * Obstacles that come and go (Christmas mode's snowman): round keep-outs for the pup and the ball,
 * boxes for the router, and something to sniff at.
 */
let extraObstacles: Circle[] = [];
let extraSniffSpots: XZ[] = [];

export function setYardExtraObstacles(circles: readonly Readonly<Circle>[]): void {
  extraObstacles = circles.filter((c) => [c.x, c.z, c.r].every(Number.isFinite) && c.r > 0).map((c) => ({ x: c.x, z: c.z, r: c.r }));
  // Sniff spots on the side facing the yard
  extraSniffSpots = extraObstacles.map((c) => ({ x: c.x, z: c.z + c.r + 0.04 }));
}

/** The obstacles set by setYardExtraObstacles. */
export function getYardExtraObstacles(): readonly Readonly<Circle>[] {
  return extraObstacles;
}

// Open door leaves swing outward over the apron: circular keep-outs around each swing
const DOOR_SWING_R = 0.62;
const DOOR_SWING_OUT = 0.42;
const DOOR_HINGES_X = [SHED.door.leftX, SHED.door.rightX] as const;
/** Door leaf length (hinge to free edge). */
const DOOR_LEAF_LEN = SHED.door.width / 2;
/** Fully open leaf angle from the closed position (matches shed.ts). */
export const DOOR_MAX_ANGLE = Math.PI * 0.62;

/**
 * Doors either as open/closed, or as the eased swing amount 0..1 while they move. The keep-out
 * circles grow from the hinges with the swing, so whatever stands in the way is pushed aside over
 * the swing instead of in a single step.
 */
export type DoorState = boolean | number;

function doorAmount(doors: DoorState): number {
  if (typeof doors === 'number') return Number.isFinite(doors) ? Math.min(1, Math.max(0, doors)) : 0;
  return doors ? 1 : 0;
}

function doorSwingCircle(hingeX: number, amount: number): Circle {
  return { x: hingeX, z: SHED.halfD + DOOR_SWING_OUT * amount, r: DOOR_SWING_R * amount };
}

/**
 * Push a disc out of the (partly) open doors' keep-outs only. Returns the push (outward normal
 * and depth) of the deepest overlap, or null when clear.
 */
export function pushOutOfDoorSwings(
  x: number,
  z: number,
  radius: number,
  doors: DoorState
): { x: number; z: number; nx: number; nz: number; depth: number } | null {
  const a = doorAmount(doors);
  if (a <= 0) return null;
  let px = x;
  let pz = z;
  let out: { x: number; z: number; nx: number; nz: number; depth: number } | null = null;
  for (const hx of DOOR_HINGES_X) {
    const c = doorSwingCircle(hx, a);
    const dx = px - c.x;
    const dz = pz - c.z;
    const min = c.r + radius;
    const d = Math.hypot(dx, dz);
    if (d >= min) continue;
    const ux = d > 1e-6 ? dx / d : 0;
    const uz = d > 1e-6 ? dz / d : 1;
    px = c.x + ux * min;
    pz = c.z + uz * min;
    if (!out || min - d > out.depth) out = { x: px, z: pz, nx: ux, nz: uz, depth: min - d };
  }
  if (out) {
    out.x = px;
    out.z = pz;
  }
  return out;
}

/**
 * Is the point (with `margin`) inside the area a door leaf sweeps between closed and fully open?
 * Used to hold the doors until the pup has moved out of their way.
 */
export function inDoorSweep(x: number, z: number, margin: number): boolean {
  const dz = z - SHED.halfD;
  if (dz < -margin) return false;
  for (let i = 0; i < DOOR_HINGES_X.length; i++) {
    // Left leaf closes toward +x, right leaf toward -x; angle measured from the closed leaf
    const dx = (x - DOOR_HINGES_X[i]) * (i === 0 ? 1 : -1);
    const r = Math.hypot(dx, dz);
    if (r > DOOR_LEAF_LEN + margin) continue;
    if (r < margin) return true;
    const ang = Math.atan2(dz, dx);
    if (ang <= DOOR_MAX_ANGLE + margin / r && ang >= -margin / r) return true;
  }
  return false;
}
const DOOR_ZONE: Box = {
  minX: SHED.door.leftX - DOOR_SWING_R,
  maxX: SHED.door.rightX + DOOR_SWING_R,
  minZ: SHED.halfD,
  maxZ: SHED.halfD + DOOR_SWING_OUT + DOOR_SWING_R,
};

function inBox(b: Box, x: number, z: number): boolean {
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

export function getYardSurface(x: number, z: number): SurfaceSample {
  if (inBox(TOP_STEP, x, z)) return { y: SHED.steps.topY, surface: 'stepHigh' };
  if (inBox(LOW_STEP, x, z)) return { y: SHED.steps.midY, surface: 'stepLow' };
  if (inBox(BRICK, x, z)) return { y: SHED.brickTopY, surface: 'brick' };
  return { y: 0, surface: 'lawn' };
}

/** Under the shed's roof or overhangs (dry when it snows). */
export function underRoof(x: number, z: number): boolean {
  return Math.abs(x) < ROOF_COVER.halfX && z > ROOF_COVER.minZ && z < ROOF_COVER.maxZ;
}

/** Clear spot just in front of the lower step, used to climb/descend the steps head-on. */
export function getStepFrontApproach(): XZ {
  return { x: SHED.steps.centerX, z: SHED.halfD + 0.84 };
}

export function clampToYard(x: number, z: number, radius: number, doors: DoorState): XZ {
  const r = resolveYardCollision(x, z, radius, doors, true);
  return { x: r.x, z: r.z };
}

/**
 * Push a disc of `radius` out of every obstacle and back inside the yard bounds.
 * `allowSteps` (default true) lets the disc stand on the step boxes; pass false for movers
 * below tread height so the risers block them. Returns the outward normal of the strongest push.
 */
export function resolveYardCollision(
  x: number,
  z: number,
  radius: number,
  doors: DoorState,
  allowSteps = true,
  bounds: YardBounds = YARD_BOUNDS
): { x: number; z: number; nx: number; nz: number; hit: boolean } {
  const swing = doorAmount(doors);
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(z)) z = VISIBLE_YARD_BOUNDS.minZ + 1;
  let px = x;
  let pz = z;
  let best = 0;
  let nx = 0;
  let nz = 0;
  let hit = false;
  const record = (depth: number, dx: number, dz: number): void => {
    hit = true;
    if (depth > best) {
      best = depth;
      nx = dx;
      nz = dz;
    }
  };

  const pushCircle = (c: Circle): void => {
    const dx = px - c.x;
    const dz = pz - c.z;
    const min = c.r + radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2);
    // Degenerate centre hit: push toward the front of the yard
    const ux = d > 1e-6 ? dx / d : 0;
    const uz = d > 1e-6 ? dz / d : 1;
    px = c.x + ux * min;
    pz = c.z + uz * min;
    record(min - d, ux, uz);
  };

  const pushBox = (b: Box): void => {
    const minX = b.minX - radius;
    const maxX = b.maxX + radius;
    const minZ = b.minZ - radius;
    const maxZ = b.maxZ + radius;
    if (px <= minX || px >= maxX || pz <= minZ || pz >= maxZ) return;
    const pens: Array<[number, number, number]> = [
      [px - minX, -1, 0],
      [maxX - px, 1, 0],
      [pz - minZ, 0, -1],
      [maxZ - pz, 0, 1],
    ];
    let m = pens[0];
    for (const p of pens) if (p[0] < m[0] - 1e-9) m = p;
    // Ties (e.g. dead centre) prefer the front of the shed (+Z)
    if (Math.abs(pens[3][0] - m[0]) < 1e-9) m = pens[3];
    px += m[1] * m[0];
    pz += m[2] * m[0];
    record(m[0], m[1], m[2]);
  };

  for (let pass = 0; pass < 3; pass++) {
    pushBox(SHED_BOX);
    if (!allowSteps) pushBox(STEPS_BOX);
    for (const c of LIRIOPE) pushCircle(c);
    for (const c of YARD_TREES) pushCircle(c);
    for (const c of extraObstacles) pushCircle(c);
    if (swing > 0) for (const hx of DOOR_HINGES_X) pushCircle(doorSwingCircle(hx, swing));

    // Outer bounds (fences / tree line)
    const loX = bounds.minX + radius;
    const hiX = bounds.maxX - radius;
    const loZ = bounds.minZ + radius;
    const hiZ = bounds.maxZ - radius;
    if (px < loX) {
      record(loX - px, 1, 0);
      px = loX;
    } else if (px > hiX) {
      record(px - hiX, -1, 0);
      px = hiX;
    }
    if (pz < loZ) {
      record(loZ - pz, 0, 1);
      pz = loZ;
    } else if (pz > hiZ) {
      record(pz - hiZ, 0, -1);
      pz = hiZ;
    }
  }
  return { x: px, z: pz, nx, nz, hit };
}

// ---------------------------------------------------------------------------
// Box geometry for both walks
// ---------------------------------------------------------------------------
function expand(b: Box, m: number): Box {
  return { minX: b.minX - m, maxX: b.maxX + m, minZ: b.minZ - m, maxZ: b.maxZ + m };
}

/** Slab test: does the open segment a→b pass through the interior of box `b`? */
function segmentHitsBox(ax: number, az: number, bx: number, bz: number, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const slabs: Array<[number, number, number, number]> = [
    [ax, dx, box.minX, box.maxX],
    [az, dz, box.minZ, box.maxZ],
  ];
  for (const [p, d, lo, hi] of slabs) {
    if (Math.abs(d) < 1e-12) {
      if (p <= lo || p >= hi) return false;
      continue;
    }
    let ta = (lo - p) / d;
    let tb = (hi - p) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 >= t1) return false;
  }
  return t1 - t0 > 1e-9;
}

// ---------------------------------------------------------------------------
// Tuck's indoor walk. Separate from the yard: no opening in SHED_BOX for ball
// physics, ordinary outdoor steering or the router below.
// ---------------------------------------------------------------------------
function footprint(center: XZ, halfX: number, halfZ: number): Box {
  return { minX: center.x - halfX, maxX: center.x + halfX, minZ: center.z - halfZ, maxZ: center.z + halfZ };
}

const ROOM = footprint({ x: 0, z: 0 }, INNER_HALF_W, INNER_HALF_D);
const MAT = footprint(DOOR_MAT, DOOR_MAT.halfX, DOOR_MAT.halfZ);
// The open ladder's feet span ±25 × ±31 cm before rotation. Bound all four together.
const cos = Math.abs(Math.cos(LADDER.yaw));
const sin = Math.abs(Math.sin(LADDER.yaw));
const FURNITURE = [
  footprint(BENCH, BENCH.width / 2, BENCH.depth / 2),
  footprint(LADDER, 0.25 * cos + 0.31 * sin, 0.25 * sin + 0.31 * cos),
  footprint(DOG_BED, DOG_BED.halfX + 0.004, DOG_BED.halfZ + 0.004), // plump bolster
  footprint(WATER_BOWL, WATER_BOWL.radius, WATER_BOWL.radius),
  { minX: ROOM.minX, maxX: ROOM.minX + 0.1, minZ: -0.07, maxZ: 0.25 }, // hanging broom
];

export type IndoorSurface = 'sill' | 'floor' | 'mat';
export type PawSurface = SurfaceKind | IndoorSurface;

/** Physical footing from the top tread inward, independent of obstructions and door state. */
export function getShedSurface(x: number, z: number): { y: number; surface: 'stepHigh' | IndoorSurface } | null {
  // The sill projects 15 mm over the back of the tread.
  if (z >= SILL.backZ && z <= SILL.frontZ && x >= SHED.door.leftX && x <= SHED.door.rightX) {
    return { y: SILL.topY, surface: 'sill' };
  }
  if (inBox(TOP_STEP, x, z)) return { y: SHED.steps.topY, surface: 'stepHigh' };
  if (!inBox(ROOM, x, z)) return null;
  if (inBox(MAT, x, z)) return { y: FLOOR_Y + DOOR_MAT.thickness, surface: 'mat' };
  return { y: FLOOR_Y, surface: 'floor' };
}

/** Within the shed's four walls. */
export function insideShed(x: number, z: number): boolean {
  return inBox(ROOM, x, z);
}

/**
 * Where a paw aimed at (x, z) should come down on the indoor walk: on the tread, the sill or the
 * room's floor, never in a wall or off the edge of the step. Toes point up to 24 mm ahead of the
 * pad, so a paw on the tread also keeps that far off the front of the sill. Furniture is left to
 * `canWalkInShed`, which must have cleared the walk first.
 */
export function placePawInShed(x: number, z: number): { x: number; y: number; z: number } {
  const jambL = SHED.door.leftX + 0.04;
  const jambR = SHED.door.rightX - 0.04;
  if (z > SILL.frontZ) {
    x = Math.min(TOP_STEP.maxX - 0.02, Math.max(TOP_STEP.minX + 0.02, x));
    z = Math.min(TOP_STEP.maxZ - 0.032, Math.max(SILL.frontZ + 0.028, z));
  } else {
    // In the wall: whichever is nearer, the opening or the room
    const aside = Math.max(jambL - x, x - jambR, 0);
    if (z > ROOM.maxZ && aside <= z - ROOM.maxZ) x = Math.min(jambR, Math.max(jambL, x));
    else if (z > ROOM.maxZ - 0.02 && aside > 0) z = ROOM.maxZ - 0.02;
    if (z <= ROOM.maxZ) {
      x = Math.min(ROOM.maxX - 0.02, Math.max(ROOM.minX + 0.02, x));
      z = Math.max(ROOM.minZ + 0.02, z);
    }
  }
  return { x, y: getShedSurface(x, z)?.y ?? FLOOR_Y, z };
}

/** Material for a paw sound, not a change to the yard's collision or ground heights. */
export function getPawSurface(x: number, z: number, doors: DoorState): PawSurface {
  // A paw can overhang the back of the step during a turn. Only count the
  // projecting sill on a fully open crossing, never through a closed leaf.
  const shed = getShedSurface(x, z);
  if (shed && (shed.surface !== 'sill' || doorAmount(doors) === 1)) return shed.surface;
  return getYardSurface(x, z).surface;
}

/**
 * Can a straight leg of an indoor walk clear the whole way? Pass the actual door swing.
 * STEP_POS ↔ DOOR_MAT is the crossing; turn on the mat for destinations off to the side.
 * Unlike the outdoor router, never waive clearance at either endpoint (including a
 * stationary check with from === to). No push through a wall if a leg is blocked.
 */
export function canWalkInShed(from: XZ, to: XZ, radius: number, doors: DoorState): boolean {
  if (!Number.isFinite(radius) || radius < 0) return false;
  const room = expand(ROOM, -0.02 - radius); // baseboards and inside casing
  const front = room.maxZ;
  if (doorAmount(doors) === 1) room.maxZ = TOP_STEP.maxZ;
  if (!inBox(room, from.x, from.z) || !inBox(room, to.x, to.z)) return false;

  // Clip the segment to the part beyond each narrowing. Checking both ends of
  // that part also catches diagonals cutting across the corner of a jamb.
  const inner = from.z < to.z ? from : to;
  const outer = from.z < to.z ? to : from;
  function fitsBeyond(z: number, left: number, right: number): boolean {
    if (outer.z <= z) return true;
    const x = inner.z >= z ? inner.x : inner.x + (outer.x - inner.x) * (z - inner.z) / (outer.z - inner.z);
    return Math.min(x, outer.x) >= left + radius && Math.max(x, outer.x) <= right - radius;
  }
  // At full swing the leaves flare outward. Allow 4 cm at each jamb for the pivot
  // and leaf thickness instead of using the yard's overlapping swing circles.
  if (!fitsBeyond(front, SHED.door.leftX + 0.04, SHED.door.rightX - 0.04)) return false;
  // Only the right half has a step. Allow fore/aft overhang on the shallow tread.
  if (!fitsBeyond(SILL.frontZ, TOP_STEP.minX, TOP_STEP.maxX)) return false;
  return !FURNITURE.some((box) => segmentHitsBox(from.x, from.z, to.x, to.z, expand(box, radius)));
}

// ---------------------------------------------------------------------------
// Outdoor visibility router
// ---------------------------------------------------------------------------
// Liriope bed as one solid box for routing (a dog can't thread between the clumps)
const LIRIOPE_BED: Box = {
  minX: Math.min(...LIRIOPE.map((c) => c.x - c.r)),
  maxX: Math.max(...LIRIOPE.map((c) => c.x + c.r)),
  minZ: Math.min(...LIRIOPE.map((c) => c.z - c.r)),
  maxZ: Math.max(...LIRIOPE.map((c) => c.z + c.r)),
};

interface RouterObstacle {
  core: Box;
  padded: Box;
}

function routerObstacles(radius: number, doorsOpen: boolean): RouterObstacle[] {
  const pad = radius + 0.12;
  const raw = [SHED_BOX, STEPS_BOX, LIRIOPE_BED, PECAN_BOX, RIGHT_TREE_BOX];
  if (doorsOpen) raw.push(DOOR_ZONE);
  for (const c of extraObstacles) raw.push({ minX: c.x - c.r, maxX: c.x + c.r, minZ: c.z - c.r, maxZ: c.z + c.r });
  return raw.map((core) => ({ core, padded: expand(core, pad) }));
}

/**
 * Segment visibility. Endpoints inside an obstacle's padded margin (a dog hugging a wall, a ball
 * resting against it) are tested against the bare obstacle instead; endpoints inside the bare
 * obstacle (the dog up on the steps) may leave it freely.
 */
function segmentClear(a: XZ, b: XZ, obstacles: RouterObstacle[]): boolean {
  for (const o of obstacles) {
    if (inBox(o.core, a.x, a.z) || inBox(o.core, b.x, b.z)) continue;
    const box = inBox(o.padded, a.x, a.z) || inBox(o.padded, b.x, b.z) ? o.core : o.padded;
    if (segmentHitsBox(a.x, a.z, b.x, b.z, box)) return false;
  }
  return true;
}

/**
 * Next point to steer toward when travelling from → to without crossing the shed, the steps,
 * the liriope bed or (when open) the door swings. Returns `to` itself when the straight path
 * is clear; otherwise the first corner of the shortest detour over a small visibility graph
 * whose nodes sit just outside each padded obstacle's corners (the 4 shed corners land at
 * ±(halfW + radius + 0.3), ±(halfD + radius + 0.3)).
 */
export function nextWaypointAroundShed(
  from: XZ,
  to: XZ,
  radius: number,
  doorsOpen: boolean,
  bounds: YardBounds = YARD_BOUNDS
): XZ {
  const obstacles = routerObstacles(radius, doorsOpen);
  if (segmentClear(from, to, obstacles)) return { x: to.x, z: to.z };

  const nodes: XZ[] = [from, to];
  const off = 0.18;
  for (const { padded: b } of obstacles) {
    for (const x of [b.minX - off, b.maxX + off]) {
      for (const z of [b.minZ - off, b.maxZ + off]) {
        if (obstacles.some((o) => inBox(o.padded, x, z))) continue;
        if (x < bounds.minX + radius || x > bounds.maxX - radius || z < bounds.minZ + radius || z > bounds.maxZ - radius) continue;
        nodes.push({ x, z });
      }
    }
  }
  // Dijkstra over the visibility graph
  const n = nodes.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  dist[0] = 0;
  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || dist[u] === Infinity) break;
    done[u] = true;
    if (u === 1) break;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      if (!segmentClear(nodes[u], nodes[v], obstacles)) continue;
      const alt = dist[u] + Math.hypot(nodes[v].x - nodes[u].x, nodes[v].z - nodes[u].z);
      if (alt < dist[v]) {
        dist[v] = alt;
        prev[v] = u;
      }
    }
  }
  if (prev[1] < 0) {
    // No route (target sealed in): head for the nearest corner node
    let bestI = -1;
    let bestD = Infinity;
    for (let i = 2; i < n; i++) {
      const d = Math.hypot(nodes[i].x - from.x, nodes[i].z - from.z);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    return bestI >= 0 ? { x: nodes[bestI].x, z: nodes[bestI].z } : { x: to.x, z: to.z };
  }
  let step = 1;
  while (prev[step] !== 0 && prev[step] >= 0) step = prev[step];
  return { x: nodes[step].x, z: nodes[step].z };
}

/** Fallen camellia blooms on the lawn in front of the shed (IMG_3781; drawn in environment.ts). */
export const FALLEN_BLOOMS: readonly XZ[] = [
  { x: -0.95, z: SHED.halfD + 2.6 },
  { x: -0.2, z: SHED.halfD + 3.3 },
  { x: 0.55, z: SHED.halfD + 2.9 },
  { x: -1.75, z: SHED.halfD + 1.95 },
  { x: -2.6, z: SHED.halfD + 2.3 },
  { x: 1.6, z: SHED.halfD + 3.6 },
  { x: -3.4, z: SHED.halfD + 3.4 },
  { x: -1.2, z: SHED.halfD + 4.2 },
  { x: 2.4, z: SHED.halfD + 2.2 },
  { x: -4.4, z: SHED.halfD + 4.6 },
  { x: -5.6, z: SHED.halfD + 5.5 },
  { x: -6.3, z: SHED.halfD + 4.8 },
  { x: -4.9, z: SHED.halfD + 6.2 },
];

/**
 * Things worth a sniff when the pup potters about on its own: the liriope bed, the corners and
 * the base of the shed, the ends of the brick apron and the fallen blooms. `x, z` is the spot the
 * nose goes to; the pup stands back from it (see sniffStance).
 */
export const SNIFF_SPOTS: readonly XZ[] = [
  { x: -2.75, z: 2.5 },
  { x: -3.45, z: 2.45 },
  { x: -2.25, z: 2.12 },
  { x: -SHED.halfW - 0.04, z: SHED.halfD - 0.25 },
  { x: SHED.halfW + 0.04, z: SHED.halfD - 0.3 },
  { x: SHED.halfW + 0.04, z: 0.4 },
  { x: SHED.brickMaxX + 0.04, z: SHED.halfD + 0.3 },
  { x: SHED.window.centerX, z: SHED.halfD + SHED.brickDepth + 0.04 },
  ...FALLEN_BLOOMS.filter((b) => b.x > -5),
];

let baseSniffSpots = SNIFF_SPOTS;
/** Are the camellia blooms lying on the lawn? (Not in fall: nothing there to sniff.) */
export function setBloomsOnLawn(there: boolean): void {
  baseSniffSpots = there ? SNIFF_SPOTS : SNIFF_SPOTS.filter((s) => !FALLEN_BLOOMS.includes(s));
}

/** The sniff spots there now, plus any the extra obstacles bring. */
export function getSniffSpots(): readonly XZ[] {
  return extraSniffSpots.length ? [...baseSniffSpots, ...extraSniffSpots] : baseSniffSpots;
}

/**
 * Where to stand to sniff `spot`: `reach` metres back from it, on the side facing `from`, pushed
 * clear of obstacles (the nose can then reach the spot over the edge of a bed or wall).
 */
export function sniffStance(
  spot: XZ,
  from: XZ,
  reach: number,
  radius: number,
  doors: DoorState,
  bounds: YardBounds = YARD_BOUNDS
): XZ {
  let dx = from.x - spot.x;
  let dz = from.z - spot.z;
  const l = Math.hypot(dx, dz);
  if (l < 1e-3) {
    dx = 0;
    dz = 1;
  } else {
    dx /= l;
    dz /= l;
  }
  const r = resolveYardCollision(spot.x + dx * reach, spot.z + dz * reach, radius, doors, false, bounds);
  return { x: r.x, z: r.z };
}

/** Random clear point in the visible front yard at least `minDistFromSteps` from the steps. */
export function sampleVisibleYardPoint(rng: () => number, minDistFromSteps: number, doorsOpen: boolean): XZ {
  const front = getStepFrontApproach();
  const margin = 0.3;
  for (let attempt = 0; attempt < 96; attempt++) {
    const x = DROP_BOUNDS.minX + margin + rng() * (DROP_BOUNDS.maxX - DROP_BOUNDS.minX - margin * 2);
    const z = DROP_BOUNDS.minZ + margin + rng() * (DROP_BOUNDS.maxZ - DROP_BOUNDS.minZ - margin * 2);
    if (Math.hypot(x - front.x, z - front.z) < minDistFromSteps) continue;
    if (resolveYardCollision(x, z, 0.3, doorsOpen, false).hit) continue;
    return { x, z };
  }
  return { x: 2.0, z: 5.5 };
}
