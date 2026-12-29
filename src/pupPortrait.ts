import { STEP_POS, resolveYardCollision } from './scene/yard.ts';
import type { DoorState, XZ } from './scene/yard.ts';

// Photo mode's portrait shortcut: where to put the camera for a flattering shot of the pup, in
// whatever pose and place it was frozen. Pure math (no three.js) so it runs under `node --test`.
//
// Angles are plan-view headings (radians, 0 = +Z, like the pup's yaw). A shot is an angle off the
// way the pup faces; if the shed, an open door or the yard's edge is in the way, the camera moves
// round the pup to the nearest clear angle.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Longer than the walk-around lens (42°): kinder to the muzzle, and less of the yard behind. */
export const PORTRAIT_FOV = 28;

export type PortraitShot = 'threeQuarter' | 'face' | 'profile';

interface ShotSpec {
  /** Angle off the way the pup faces (rad), to either side. */
  off: number;
  /** Radius of what must fit in the frame (m). */
  radius: number;
  /** Camera height angle above the look target (rad). */
  rise: number;
  /** How far the look target moves from the body to the head, 0..1. */
  onHead: number;
}

const DEG = Math.PI / 180;
const SHOTS: Record<PortraitShot, ShotSpec> = {
  threeQuarter: { off: 36 * DEG, radius: 0.36, rise: 7 * DEG, onHead: 0.5 },
  face: { off: 12 * DEG, radius: 0.2, rise: 5 * DEG, onHead: 0.9 },
  profile: { off: 80 * DEG, radius: 0.38, rise: 5 * DEG, onHead: 0.4 },
};

/** The order the button steps through: a running pup starts with its stride seen from the side. */
export function shotOrder(speed: number): readonly PortraitShot[] {
  return speed > 0.8 ? ['profile', 'threeQuarter', 'face'] : ['threeQuarter', 'face', 'profile'];
}

export interface PortraitSubject {
  /** Between the eyes. */
  head: Vec3;
  /** The root, on the ground under the body. */
  feet: Vec3;
  headYaw: number;
  bodyYaw: number;
}

export interface PortraitView {
  pos: Vec3;
  target: Vec3;
}

/** The camera isn't placed below this (the render loop keeps it above 0.25 m). */
const MIN_CAMERA_Y = 0.28;
/** OrbitControls' closest distance is 0.7 m. */
const MIN_DISTANCE = 0.74;
/** Camera clearance from obstacles (m). */
const CAMERA_RADIUS = 0.2;
/** The view line is checked up to this far from the pup, which may lean on a wall or a step. */
const PUP_RADIUS = 0.3;

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const blockedAt = (x: number, z: number, y: number, r: number, doors: DoorState): boolean =>
  resolveYardCollision(x, z, r, doors, y > STEP_POS.y + 0.06).hit;

/** Can the camera stand at `pos` and see `to` (the shed, doors, plants and snowman in the way)? */
export function clearView(pos: Vec3, to: Vec3, doors: DoorState): boolean {
  if (blockedAt(pos.x, pos.z, pos.y, CAMERA_RADIUS, doors)) return false;
  const d = Math.hypot(to.x - pos.x, to.z - pos.z);
  for (let s = 0.1; s < d - PUP_RADIUS; s += 0.1) {
    const k = s / d;
    const y = pos.y + (to.y - pos.y) * k;
    if (blockedAt(pos.x + (to.x - pos.x) * k, pos.z + (to.z - pos.z) * k, y, 0.03, doors)) return false;
  }
  return true;
}

/**
 * The view for a shot, or null when the pup is hemmed in all round. `camera` is where the camera
 * is now (it stays on that side of the pup when it can), `sunYaw` the heading toward the sun, or
 * null when there is none to speak of; `aspect` the frame's width / height.
 */
export function planPortrait(shot: PortraitShot, pup: PortraitSubject, camera: XZ, sunYaw: number | null, aspect: number, doors: DoorState): PortraitView | null {
  const spec = SHOTS[shot];
  const { head, feet } = pup;
  // A turned head leads the portrait; from the side it's the body that shows
  const facing = shot === 'profile' ? pup.bodyYaw : pup.headYaw;
  const body: Vec3 = { x: feet.x, y: Math.min(head.y, feet.y + 0.17), z: feet.z };
  const mid: Vec3 = {
    x: body.x + (head.x - body.x) * spec.onHead,
    y: body.y + (head.y - body.y) * spec.onHead,
    z: body.z + (head.z - body.z) * spec.onHead,
  };
  const halfV = (PORTRAIT_FOV / 2) * DEG;
  const half = Math.min(halfV, Math.atan(Math.tan(halfV) * aspect));
  const dist = Math.max(MIN_DISTANCE, spec.radius / Math.sin(half));
  const cameraYaw = Math.atan2(camera.x - mid.x, camera.z - mid.z);

  let best: PortraitView | null = null;
  let bestCost = Infinity;
  for (const side of [1, -1]) {
    for (let k = -7; k <= 14; k++) {
      const off = spec.off + k * 10 * DEG;
      if (off < 0 || off > Math.PI) continue;
      const yaw = facing + side * off;
      let cost = Math.abs(off - spec.off) * 2 + Math.abs(wrap(yaw - cameraYaw)) * 0.25;
      if (sunYaw !== null) cost += (1 - Math.cos(yaw - sunYaw)) * 0.2;
      if (cost >= bestCost) continue;
      const ux = Math.sin(yaw);
      const uz = Math.cos(yaw);
      // Room to look into: shift the frame a little the way the pup faces (the camera's right is
      // (uz, -ux)), and sit it a little high, clear of the toolbar
      const lead = (Math.sin(facing) * uz - Math.cos(facing) * ux) * spec.radius * 0.22;
      const target: Vec3 = { x: mid.x + uz * lead, y: mid.y - spec.radius * 0.12, z: mid.z - ux * lead };
      const flat = dist * Math.cos(spec.rise);
      const pos: Vec3 = {
        x: target.x + ux * flat,
        y: Math.max(MIN_CAMERA_Y, target.y + dist * Math.sin(spec.rise)),
        z: target.z + uz * flat,
      };
      if (!clearView(pos, head, doors) || !clearView(pos, body, doors)) continue;
      best = { pos, target };
      bestCost = cost;
    }
  }
  return best;
}

/** Can the camera fly straight from `a` to `b` without going through the shed or the pup? */
export function clearFlight(a: Vec3, b: Vec3, pup: XZ, doors: DoorState): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.1));
  for (let i = 0; i <= n; i++) {
    const x = a.x + (dx * i) / n;
    const z = a.z + (dz * i) / n;
    if (Math.hypot(x - pup.x, z - pup.z) < 0.5) return false;
    // (the yard's edge is no obstacle: the wide views stand outside it)
    const r = resolveYardCollision(x, z, 0.1, doors);
    if (r.hit && Math.abs(x) < 3 && Math.abs(z) < 3) return false;
  }
  return true;
}
