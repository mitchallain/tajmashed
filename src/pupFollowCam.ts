import * as THREE from 'three';
import { SHED } from './scene/dimensions.ts';
import { resolveYardCollision } from './scene/yard.ts';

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

export interface PupFollowHost {
  camera: THREE.Camera;
  target: THREE.Vector3;
  /** The pup's root position (feet), world space. */
  getPupPosition(out: THREE.Vector3): THREE.Vector3;
  doorsOpen(): boolean;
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
  /** A tween ran last frame: take its end view as the preferred one when it finishes. */
  let tweening = false;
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

  const keepClear = (cam: THREE.Vector3, tgt: THREE.Vector3): void => {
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
    // Out of the shed walls, the fences and the snowman
    const c = resolveYardCollision(cam.x, cam.z, CAMERA_RADIUS, host.doorsOpen());
    cam.x = c.x;
    cam.z = c.z;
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
      if (!valid) {
        smoothTarget.copy(raw);
        offset.subVectors(tween ? tween.endPos : cam, tween ? tween.endTarget : tgt);
        swingYaw = 0;
        valid = true;
        return;
      }
      prevTarget.copy(smoothTarget);
      smoothTarget.lerp(raw, 1 - Math.exp(-TARGET_RATE * dt));
      prevTarget.subVectors(smoothTarget, prevTarget);
      if (tween) {
        // The tween writes the camera: move where it is heading instead
        tween.endTarget.add(prevTarget);
        tween.endPos.add(prevTarget);
        tweening = true;
        return;
      }
      if (tweening) {
        tweening = false;
        offset.subVectors(cam, tgt);
        swingYaw = 0;
      }
      tgt.add(prevTarget);
      userHold = userOrbiting ? 1.5 : Math.max(0, userHold - dt);
      if (userHold > 0) {
        // The user is moving the view (or it is still coasting): ride along, remember their view
        cam.add(prevTarget);
        keepClear(cam, tgt);
        offset.subVectors(cam, tgt);
        swingYaw = 0;
        return;
      }
      updateSwing(tgt, dt);
      const c = Math.cos(swingYaw);
      const s = Math.sin(swingYaw);
      desired.set(tgt.x + offset.x * c + offset.z * s, tgt.y + offset.y, tgt.z - offset.x * s + offset.z * c);
      // Catch up faster while the shed is between the camera (still trailing) and the pup
      const hidden = segmentInBox(cam.x, cam.z, tgt.x, tgt.z, SHED_VIEW_BOX) > 0;
      cam.lerp(desired, 1 - Math.exp(-(hidden ? CAMERA_RATE * 3 : CAMERA_RATE) * dt));
      keepClear(cam, tgt);
    },
  };
}
