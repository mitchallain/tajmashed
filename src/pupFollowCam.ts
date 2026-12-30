import * as THREE from 'three';
import { SHED } from './scene/dimensions.ts';
import { SILL } from './scene/interiorLayout.ts';
import { clamp } from './scene/mathUtil.ts';
import { DOG_YARD_BOUNDS, resolveYardCollision, STEP_POS, YARD_BOUNDS, type XZ } from './scene/yard.ts';

// Pup camera follow: while the pup preset is selected, the camera and its look target ride along
// with the pup. The look target eases after it quickly and the camera more lazily toward the
// target plus the preferred offset (the preset's, or whatever the user last orbited / zoomed to),
// so the camera turns to keep the pup framed first and then trails it, and settles back on the
// same view once the pup stops. The camera keeps a little away from the pup, out of the shed and
// the fences, and swings round the pup while the shed would hide it.

/** Height of the look target above the pup's root (matches the pup preset's framing). */
export const PUP_CAM_LIFT = 0.2;
/** Smoothing rates (1/s): the look target, then the camera. */
const TARGET_RATE = 9;
const CAMERA_RATE = 2.6;
/** Closest horizontal distance from the camera to the look target (m). */
const MIN_DIST = 0.85;
/** Camera clearance from obstacles (m). */
const CAMERA_RADIUS = 0.25;
/** How fast the camera swings round the pup when the shed is in the way (rad/s). */
const SWING_RATE = 2.4;
/** The shed's walls, a little grown (the view line may graze a corner). */
const SHED_VIEW_BOX = { minX: -SHED.halfW - 0.05, maxX: SHED.halfW + 0.05, minZ: -SHED.halfD - 0.05, maxZ: SHED.halfD + 0.05 };

// Beyond even the tips of the leaves. At full swing they flare out, so a straight
// tunnel the width of the opening is a conservative view through both leaves.
const DOOR_FRONT = SHED.halfD + SHED.door.width / 2;
const DOOR_LIMITS = [[SILL.backZ, 0.26], [DOOR_FRONT, 0.1]] as const;

/** The open doorway, from the approach to the steps through to the room. */
export function throughDoorway(pup: XZ, swing: number): boolean {
  if (swing !== 1) return false;
  if (pup.z <= SHED.halfD) return pup.z >= -SHED.halfD && Math.abs(pup.x) <= SHED.halfW;
  return pup.z <= DOOR_FRONT && pup.x >= SHED.door.leftX && pup.x <= SHED.door.rightX;
}

/** Constrain even a high, side-on or backwards orbit without changing the preferred offset. */
function frameThroughDoor(cam: THREE.Vector3, tgt: THREE.Vector3, pup: THREE.Vector3): void {
  // Stay outside the leaves, high enough to see over the sill but below the lintel.
  const nearZ = Math.max(DOOR_FRONT + CAMERA_RADIUS, Math.max(tgt.z, pup.z) + MIN_DIST);
  cam.z = clamp(cam.z, nearZ, YARD_BOUNDS.maxZ - CAMERA_RADIUS);
  cam.y = clamp(cam.y, SILL.topY + 0.28, SHED.door.topY - 0.15);

  // Project the edges of both ends of the tunnel from the pup onto the camera's
  // plane. Allow room for the pup at the jambs, less at the flared leaf tips.
  // Deep off to the side not every spot is visible; favour clearing the leaves.
  const span = cam.z - pup.z;
  for (const [z, margin] of DOOR_LIMITS) {
    if (z <= pup.z) continue;
    const scale = span / (z - pup.z);
    const left = pup.x + (SHED.door.leftX + margin - pup.x) * scale;
    const right = pup.x + (SHED.door.rightX - margin - pup.x) * scale;
    cam.x = clamp(cam.x, left, right);
  }
  // The broad swing circles overlap the opening; the lens already clears both
  // leaves by CAMERA_RADIUS. Keep the other yard obstacles and fence limits.
  const c = resolveYardCollision(cam.x, cam.z, CAMERA_RADIUS, 0);
  cam.x = c.x;
  cam.z = c.z;
}

export interface PupFollowHost {
  camera: THREE.Camera;
  target: THREE.Vector3;
  /** The pup's root position (feet), world space. */
  getPupPosition(out: THREE.Vector3): THREE.Vector3;
  doorSwing(): number;
}

/** A camera move in progress whose end points should ride along with the pup too. */
export interface FollowTween {
  endPos: THREE.Vector3;
  endTarget: THREE.Vector3;
}

export interface PupFollowCam {
  readonly active: boolean;
  start(): void;
  stop(): void;
  /** Forget the smoothed anchors (after the camera was moved by something else). */
  reset(): void;
  /** Where the look target sits for the pup now (unsmoothed). */
  anchor(out: THREE.Vector3): THREE.Vector3;
  /**
   * Move the camera with the pup. With `tween` the tween's end points move instead (the tween
   * writes the camera). `userOrbiting`: the user is dragging the view, so don't swing it.
   */
  update(dt: number, tween: FollowTween | null, userOrbiting: boolean): void;
}

/** Length of the part of segment a→b inside the box (plan view), 0 when it misses. */
export function segmentInBox(ax: number, az: number, bx: number, bz: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }): number {
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const slab = (p: number, d: number, lo: number, hi: number): boolean => {
    if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
    let ta = (lo - p) / d;
    let tb = (hi - p) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    return t0 <= t1;
  };
  if (!slab(ax, dx, box.minX, box.maxX) || !slab(az, dz, box.minZ, box.maxZ)) return 0;
  return (t1 - t0) * Math.hypot(dx, dz);
}

export function createPupFollowCam(host: PupFollowHost): PupFollowCam {
  let active = false;
  let valid = false;
  /** Seconds the user's own camera moves keep counting as theirs (OrbitControls coasts). */
  let userHold = 0;
  /** Swing round the pup (rad, plan view) while the shed is in the way. */
  let swingYaw = 0;
  const raw = new THREE.Vector3();
  const smoothTarget = new THREE.Vector3();
  const prevTarget = new THREE.Vector3();
  /** Camera offset from the look target the user picked (or the preset's). */
  const offset = new THREE.Vector3();
  const desired = new THREE.Vector3();

  const anchor = (out: THREE.Vector3): THREE.Vector3 => {
    host.getPupPosition(out);
    out.y += PUP_CAM_LIFT;
    return out;
  };

  const blockedAt = (tgt: THREE.Vector3, yaw: number): boolean => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const x = tgt.x + offset.x * c + offset.z * s;
    const z = tgt.z - offset.x * s + offset.z * c;
    return segmentInBox(x, z, tgt.x, tgt.z, SHED_VIEW_BOX) > 0;
  };

  /** Swing toward the nearest clear side while blocked; ease back once the way is clear. */
  const updateSwing = (tgt: THREE.Vector3, dt: number): void => {
    const step = SWING_RATE * dt;
    if (blockedAt(tgt, swingYaw)) {
      for (let k = 1; k <= 12; k++) {
        for (const dir of [1, -1]) {
          if (!blockedAt(tgt, swingYaw + dir * k * 0.25)) {
            swingYaw += dir * Math.min(step, k * 0.25);
            return;
          }
        }
      }
    } else if (swingYaw !== 0) {
      const back = swingYaw - Math.sign(swingYaw) * Math.min(step, Math.abs(swingYaw));
      if (!blockedAt(tgt, back)) swingYaw = back;
    }
  };

  const keepClear = (cam: THREE.Vector3, tgt: THREE.Vector3, swing: number): void => {
    // Not on top of the pup (nor of the look target, which trails it a little): push back
    for (const p of [raw, tgt]) {
      let dx = cam.x - p.x;
      let dz = cam.z - p.z;
      let d = Math.hypot(dx, dz);
      if (d >= MIN_DIST) continue;
      if (d < 1e-4) {
        // Right above it: back out along the preferred view (or toward the front camera)
        d = Math.hypot(offset.x, offset.z);
        dx = d > 1e-4 ? offset.x : 0;
        dz = d > 1e-4 ? offset.z : 1;
        d = d > 1e-4 ? d : 1;
      }
      cam.x = p.x + (dx / d) * MIN_DIST;
      cam.z = p.z + (dz / d) * MIN_DIST;
    }
    // Out of the shed walls, the fences, the trees and the snowman
    const c = resolveYardCollision(cam.x, cam.z, CAMERA_RADIUS, swing, true, DOG_YARD_BOUNDS);
    cam.x = c.x;
    cam.z = c.z;
    if (c.hit) {
      const dx = cam.x - tgt.x;
      const dz = cam.z - tgt.z;
      if (Math.hypot(dx, dz) < MIN_DIST) {
        // Clamping against a fence pushed the camera onto the pup: slide along the yard side
        const tx = -c.nz;
        const tz = c.nx;
        const side = dx * tx + dz * tz >= 0 ? 1 : -1;
        const ax = c.nx * 0.55 + tx * side * 0.84;
        const az = c.nz * 0.55 + tz * side * 0.84;
        const al = Math.hypot(ax, az) || 1;
        const pushed = resolveYardCollision(
          tgt.x + (ax / al) * MIN_DIST,
          tgt.z + (az / al) * MIN_DIST,
          CAMERA_RADIUS,
          swing,
          true,
          DOG_YARD_BOUNDS
        );
        cam.x = pushed.x;
        cam.z = pushed.z;
      }
    }
  };

  return {
    get active() {
      return active;
    },
    start() {
      active = true;
      valid = false;
    },
    stop() {
      active = false;
    },
    reset() {
      valid = false;
    },
    anchor,
    update(dt, tween, userOrbiting) {
      if (!active) return;
      anchor(raw);
      const cam = host.camera.position;
      const tgt = host.target;
      const swing = host.doorSwing();
      const doorway = throughDoorway(raw, swing);
      if (!valid) {
        smoothTarget.copy(raw);
        offset.subVectors(tween ? tween.endPos : cam, tween ? tween.endTarget : tgt);
        swingYaw = 0;
        userHold = 0;
        valid = true;
        if (doorway) frameThroughDoor(tween?.endPos ?? cam, tween?.endTarget ?? tgt, raw);
        return;
      }
      prevTarget.copy(smoothTarget);
      smoothTarget.lerp(raw, 1 - Math.exp(-TARGET_RATE * dt));
      prevTarget.subVectors(smoothTarget, prevTarget);
      if (tween) {
        // Rebuild from the original offset so constraints at one point in the
        // flight don't become the preferred view for the rest of the walk.
        tween.endTarget.add(prevTarget);
        tween.endPos.addVectors(tween.endTarget, offset);
        if (doorway) frameThroughDoor(tween.endPos, tween.endTarget, raw);
        return;
      }
      tgt.add(prevTarget);
      userHold = userOrbiting ? 1.5 : Math.max(0, userHold - dt);
      if (userHold > 0) {
        // The user is moving the view (or it is still coasting): ride along, remember their view
        cam.add(prevTarget);
        if (doorway) {
          // Don't record the mandatory pull-back for a pup moving indoors as a zoom out.
          if (userOrbiting) offset.subVectors(cam, tgt);
          frameThroughDoor(cam, tgt, raw);
        } else {
          keepClear(cam, tgt, swing);
          offset.subVectors(cam, tgt);
        }
        swingYaw = 0;
        return;
      }
      if (doorway) {
        swingYaw = 0;
        desired.addVectors(tgt, offset);
        frameThroughDoor(desired, tgt, raw);
        // Ease into the shot on the climb, rather than snapping a low lawn
        // camera up to sill height as soon as the pup reaches the steps.
        if (raw.z > STEP_POS.z) {
          cam.lerp(desired, 1 - Math.exp(-CAMERA_RATE * 3 * dt));
          keepClear(cam, tgt, swing);
        } else {
          cam.lerp(desired, 1 - Math.exp(-CAMERA_RATE * dt));
          frameThroughDoor(cam, tgt, raw);
        }
        return;
      }
      updateSwing(tgt, dt);
      const c = Math.cos(swingYaw);
      const s = Math.sin(swingYaw);
      desired.set(tgt.x + offset.x * c + offset.z * s, tgt.y + offset.y, tgt.z - offset.x * s + offset.z * c);
      // Catch up faster while the shed is between the camera (still trailing) and the pup
      const hidden = segmentInBox(cam.x, cam.z, tgt.x, tgt.z, SHED_VIEW_BOX) > 0;
      cam.lerp(desired, 1 - Math.exp(-(hidden ? CAMERA_RATE * 3 : CAMERA_RATE) * dt));
      keepClear(cam, tgt, swing);
    },
  };
}
