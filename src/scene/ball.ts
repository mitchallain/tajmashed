// Yard tennis ball: click-and-hold dragging at a fixed height with a ground projection guide,
// analytical gravity / bounce / roll physics against the yard model, and carry-in-mouth
// support for the dog's fetch loop.

import * as THREE from 'three';
import type { TextureBundle } from './textures.ts';
import { SHED } from './dimensions.ts';
import { clampToYard, getYardSurface, pushOutOfDoorSwings, resolveYardCollision, YARD_BOUNDS, type DoorState, type SurfaceKind } from './yard.ts';

export type BallState = 'free' | 'dragging' | 'carried';

export const BALL_RADIUS = 0.068;
/** Highest drag lift (m above the surface under the ball), used for high / top-down views. */
export const BALL_DRAG_Y = 1.15;
/** Lowest drag lift, for cameras close to the ground. */
export const BALL_DRAG_MIN_LIFT = 0.45;
/** A press that moves less than this (px) and lasts less than TAP_MAX_SEC is a tap, not a drag. */
export const TAP_MAX_PX = 6;
export const TAP_MAX_SEC = 0.18;

const GRAVITY = 9.81;
const WALL_RESTITUTION = 0.6;
const MAX_FLICK_SPEED = 4.2;
const FLICK_WINDOW = 0.08;
const MIN_BOUNCE_SPEED = 0.35;
const MIN_ROLL_SPEED = 0.02;
const MAX_SUBSTEP = 1 / 120;
/** Drag targets keep this far from obstacles / fences. */
const DRAG_MARGIN = BALL_RADIUS + 0.08;
/** Largest grab offset kept between the pointer's yard spot and the ball (m). */
const MAX_GRAB_OFFSET = 0.5;
/** Restitution of the ball against the dog's body. */
const BLOCKER_RESTITUTION = 0.35;
const MAX_KICK_SPEED = 4.5;
/** Fastest the opening doors shove a ball aside (m/s). */
const MAX_DOOR_PUSH_SPEED = 1.5;
/** Walkable surface heights, highest first (top step, low step, bricks, lawn). */
const SURFACE_LEVELS = [SHED.steps.topY, SHED.steps.midY, SHED.brickTopY, 0] as const;

/**
 * A moving body the free ball bounces off (the dog): a vertical "pill" whose footprint is the
 * segment a→b (xz) grown by `radius`, between heights minY and maxY, moving at (vx, vz).
 */
export interface BallBlocker {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  radius: number;
  minY: number;
  maxY: number;
  vx: number;
  vz: number;
}

export interface BallPhysics {
  state: BallState;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  dragSmoothVel: { x: number; z: number };
  lastDragMoveAt: number;
  /** Door swing amount seen by the previous physics step (opening doors shove the ball). */
  doorSwing?: number;
  /** Called on each bounce with the impact speed (m/s) and what was hit. */
  onImpact?: ((speed: number, surface: BallImpactSurface) => void) | null;
}

/** What the ball bounced on: a walkable surface, a step riser / wall / fence, or the dog. */
export type BallImpactSurface = SurfaceKind | 'wall' | 'dog';

export interface BallController {
  group: THREE.Group;
  hitTarget: THREE.Object3D;
  readonly state: BallState;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  /** True while Tuck is gripping the dragged ball in a tug-of-war. */
  readonly tugging: boolean;
  /** Where the pointer is currently pulling the dragged ball on the yard plane. */
  readonly dragTarget: Readonly<{ x: number; z: number }>;
  setTugging(on: boolean): void;
  /** 0..1 blend dipping the dragged ball lower when held right beside Tuck on the ground. */
  setTeaseDip(amount: number): void;
  beginDrag(worldX: number, worldZ: number, nowSec: number): boolean;
  /**
   * Steer the drag toward the yard spot under the pointer ray (see projectRayToYard), keeping the
   * offset between that spot and the ball at the first call after beginDrag. The first call also
   * picks the lift height from the camera (ray origin) height. `pointerMovedPx` is the pointer's
   * distance from where it went down; until the press is a drag (moved >= TAP_MAX_PX or held
   * >= TAP_MAX_SEC) the ball lifts in place so a quick tap pops it up where it lies.
   */
  updateDragFromRay(ray: THREE.Ray, nowSec: number, doors: DoorState, pointerMovedPx?: number): void;
  endDrag(nowSec: number, wasQuickTap: boolean, doors: DoorState): void;
  cancelDrag(doors: DoorState): void;
  attachToMouth(): void;
  /**
   * Follow the mouth socket while carried. With `dt` the ball eases into the socket from where it
   * was caught (~80 ms) instead of jumping there; without it, it snaps.
   */
  syncCarriedTransform(worldPos: THREE.Vector3, worldQuat: THREE.Quaternion, dt?: number): void;
  dropFromMouth(worldPos: THREE.Vector3, forwardXZ: { x: number; z: number }): void;
  dropAt(x: number, z: number, height?: number): void;
  update(dt: number, doors: DoorState, blockers?: readonly BallBlocker[]): void;
  /** Bounce events of the free ball (for sound). */
  onImpact: ((speed: number, surface: BallImpactSurface, pos: THREE.Vector3) => void) | null;
}

/**
 * Where the pointer ray would leave a ball resting in the yard: the first walkable terrace (top
 * step, low step, bricks, lawn) whose ball-centre plane (surface + radius) the ray crosses above
 * that terrace. Dragging by this point (instead of by a plane at the lift height) keeps the drop
 * spot under the cursor and the drag gain moderate from low cameras. Always finite and inside the
 * yard; shallow / upward rays fall back to a long horizontal projection clamped at the boundary.
 */
export function projectRayToYard(ray: THREE.Ray, fallbackPos: { x: number; z: number }, doors: DoorState): { x: number; z: number } {
  const o = ray.origin;
  const d = ray.direction;
  const maxT = 40;
  let x = fallbackPos.x;
  let z = fallbackPos.z;
  let found = false;
  if (d.y < -0.02) {
    for (const level of SURFACE_LEVELS) {
      const planeY = level + BALL_RADIUS;
      if (o.y <= planeY + 1e-3) continue;
      const t = (o.y - planeY) / -d.y;
      if (t > maxT) break;
      const hx = o.x + d.x * t;
      const hz = o.z + d.z * t;
      if (getYardSurface(hx, hz).y >= level - 1e-6) {
        x = hx;
        z = hz;
        found = true;
        break;
      }
    }
  }
  if (!found) {
    const h = Math.hypot(d.x, d.z);
    if (h > 1e-6) {
      x = o.x + (d.x / h) * maxT;
      z = o.z + (d.z / h) * maxT;
    }
  }
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    x = Number.isFinite(fallbackPos.x) ? fallbackPos.x : 0;
    z = Number.isFinite(fallbackPos.z) ? fallbackPos.z : YARD_BOUNDS.maxZ * 0.5;
  }
  return clampToYard(x, z, DRAG_MARGIN, doors);
}

/** Drag lift above the surface for a camera at `cameraY`: lower for low eye-level cameras. */
export function dragLiftFor(cameraY: number, surfaceY: number): number {
  const lift = 0.55 * (cameraY - surfaceY);
  return Number.isFinite(lift) ? Math.min(BALL_DRAG_Y, Math.max(BALL_DRAG_MIN_LIFT, lift)) : BALL_DRAG_Y;
}

/** Push the ball out of a moving blocker (the dog) and bounce it off, picking up its velocity. */
/** Returns the closing speed of the hit (m/s), 0 when there was none. */
function collideBlocker(p: THREE.Vector3, v: THREE.Vector3, b: BallBlocker): number {
  if (p.y + BALL_RADIUS <= b.minY || p.y - BALL_RADIUS >= b.maxY) return 0;
  const sx = b.bx - b.ax;
  const sz = b.bz - b.az;
  const l2 = sx * sx + sz * sz;
  const t = l2 > 1e-9 ? Math.min(1, Math.max(0, ((p.x - b.ax) * sx + (p.z - b.az) * sz) / l2)) : 0;
  const cx = b.ax + sx * t;
  const cz = b.az + sz * t;
  const dx = p.x - cx;
  const dz = p.z - cz;
  const d = Math.hypot(dx, dz);
  const min = b.radius + BALL_RADIUS;
  if (!(d < min)) return 0;
  let nx = 0;
  let nz = 1;
  if (d > 1e-6) {
    nx = dx / d;
    nz = dz / d;
  } else {
    const bs = Math.hypot(b.vx, b.vz);
    if (bs > 1e-6) {
      nx = b.vx / bs;
      nz = b.vz / bs;
    }
  }
  p.x = cx + nx * min;
  p.z = cz + nz * min;
  const rvn = (v.x - b.vx) * nx + (v.z - b.vz) * nz;
  if (rvn < 0) {
    v.x -= (1 + BLOCKER_RESTITUTION) * rvn * nx;
    v.z -= (1 + BLOCKER_RESTITUTION) * rvn * nz;
    const sp = Math.hypot(v.x, v.z);
    if (sp > MAX_KICK_SPEED) {
      v.x *= MAX_KICK_SPEED / sp;
      v.z *= MAX_KICK_SPEED / sp;
    }
    return -rvn;
  }
  return 0;
}

const _axis = new THREE.Vector3();
const _dq = new THREE.Quaternion();

/**
 * Advance a free ball: gravity, wall/riser reflection, surface bounce, rolling friction & spin.
 * `doors` may be the eased swing amount: opening doors shove a ball in their way aside as
 * velocity, so it rolls clear. `blockers` are moving bodies (the dog) it bounces off.
 */
export function stepBallPhysics(phys: BallPhysics, dt: number, doors: DoorState, blockers?: readonly BallBlocker[]): void {
  if (phys.state !== 'free' || !(dt > 0)) return;
  const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
  const h = dt / steps;
  const p = phys.pos;
  const v = phys.vel;
  const swing = typeof doors === 'number' ? doors : doors ? 1 : 0;
  if (phys.doorSwing !== undefined && swing > phys.doorSwing + 1e-6) {
    const push = pushOutOfDoorSwings(p.x, p.z, BALL_RADIUS, swing);
    if (push) {
      p.x = push.x;
      p.z = push.z;
      const want = Math.min(MAX_DOOR_PUSH_SPEED, push.depth / dt);
      const vn = v.x * push.nx + v.z * push.nz;
      if (vn < want) {
        v.x += (want - vn) * push.nx;
        v.z += (want - vn) * push.nz;
      }
    }
  }
  phys.doorSwing = swing;
  for (let s = 0; s < steps; s++) {
    const oldX = p.x;
    const oldZ = p.z;
    const oldSurf = getYardSurface(oldX, oldZ).y;
    v.y -= GRAVITY * h;
    p.x += v.x * h;
    p.y += v.y * h;
    p.z += v.z * h;

    // Step risers: entering a higher tread below its top edge reflects like a wall
    const newSurf = getYardSurface(p.x, p.z).y;
    if (newSurf > oldSurf + 0.01 && p.y - BALL_RADIUS < newSurf - 0.004) {
      const xRaises = getYardSurface(p.x, oldZ).y > oldSurf + 0.01;
      const zRaises = getYardSurface(oldX, p.z).y > oldSurf + 0.01;
      phys.onImpact?.(Math.hypot(v.x, v.z), 'wall');
      if (xRaises || !zRaises) {
        p.x = oldX;
        v.x = -v.x * WALL_RESTITUTION;
      }
      if (zRaises || !xRaises) {
        p.z = oldZ;
        v.z = -v.z * WALL_RESTITUTION;
      }
    }

    // Shed walls, liriope, open doors and yard bounds
    const res = resolveYardCollision(p.x, p.z, BALL_RADIUS, swing, true);
    if (res.hit) {
      p.x = res.x;
      p.z = res.z;
      const vn = v.x * res.nx + v.z * res.nz;
      if (vn < 0) {
        if (vn < -0.2) phys.onImpact?.(-vn, 'wall');
        v.x -= (1 + WALL_RESTITUTION) * vn * res.nx;
        v.z -= (1 + WALL_RESTITUTION) * vn * res.nz;
      }
    }
    if (blockers) {
      for (const b of blockers) {
        const hit = collideBlocker(p, v, b);
        if (hit > 0.3) phys.onImpact?.(hit, 'dog');
      }
    }

    // Ground contact
    const surf = getYardSurface(p.x, p.z);
    const lawn = surf.surface === 'lawn';
    const groundY = surf.y + BALL_RADIUS;
    let grounded = false;
    if (p.y <= groundY) {
      p.y = groundY;
      if (v.y < 0) {
        if (-v.y > MIN_BOUNCE_SPEED) {
          phys.onImpact?.(-v.y, surf.surface);
          v.y = -v.y * (lawn ? 0.48 : 0.64);
          // Impact scrubs a little horizontal speed (more on grass)
          const scrub = lawn ? 0.9 : 0.96;
          v.x *= scrub;
          v.z *= scrub;
        } else {
          v.y = 0;
          grounded = true;
        }
      } else if (v.y === 0) {
        grounded = true;
      }
    }
    if (grounded) {
      const k = Math.exp(-(lawn ? 3.2 : 1.1) * h);
      v.x *= k;
      v.z *= k;
      if (Math.hypot(v.x, v.z) < MIN_ROLL_SPEED) {
        v.x = 0;
        v.z = 0;
      }
    }

    // Rolling spin: ω = (UP × v) / r
    const speed = Math.hypot(v.x, v.z);
    if (speed > 1e-5) {
      _axis.set(v.z, 0, -v.x).divideScalar(speed);
      _dq.setFromAxisAngle(_axis, (speed / BALL_RADIUS) * h);
      phys.quat.premultiply(_dq).normalize();
    }
  }
}

function createShadowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.85)');
    g.addColorStop(0.45, 'rgba(0,0,0,0.5)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function decorate(obj: THREE.Object3D): void {
  obj.userData.noAO = true;
  obj.castShadow = false;
  obj.receiveShadow = false;
  obj.raycast = () => {};
}

export function createBall(textures: TextureBundle): BallController {
  const group = new THREE.Group();
  group.name = 'YardBall';

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_RADIUS, 32, 24),
    new THREE.MeshStandardMaterial({
      map: textures.ballColor,
      bumpMap: textures.ballBump,
      bumpScale: 0.8,
      roughness: 0.6,
      metalness: 0.0,
    })
  );
  mesh.name = 'YardBallMesh';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.interactive = 'ball';
  group.add(mesh);

  // --- Ground projection guide (visible while dragging) ---
  const guide = new THREE.Group();
  guide.name = 'BallDropGuide';
  guide.visible = false;
  group.add(guide);

  const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]);
  // Written in place each frame (Line.computeLineDistances would allocate a new attribute/GPU buffer)
  lineGeo.setAttribute('lineDistance', new THREE.Float32BufferAttribute([0, 0], 1));
  const lineMat = new THREE.LineDashedMaterial({
    color: 0xfaf6ee,
    dashSize: 0.055,
    gapSize: 0.045,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const line = new THREE.Line(lineGeo, lineMat);
  line.frustumCulled = false;
  decorate(line);
  guide.add(line);

  const shadowMat = new THREE.MeshBasicMaterial({
    map: createShadowTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  decorate(shadow);
  guide.add(shadow);

  const ringGeo = new THREE.RingGeometry(0.11, 0.135, 36);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfaf6ee,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2;
  decorate(ring);
  guide.add(ring);
  // Faint always-on-top copy so the landing spot still reads through tall grass blades
  const ringGhostMat = ringMat.clone();
  ringGhostMat.depthTest = false;
  const ringGhost = new THREE.Mesh(ringGeo, ringGhostMat);
  ringGhost.rotation.x = -Math.PI / 2;
  ringGhost.renderOrder = 10;
  decorate(ringGhost);
  guide.add(ringGhost);

  const phys: BallPhysics = {
    state: 'free',
    pos: new THREE.Vector3(-1.35, BALL_RADIUS, 1.78 + 2.55),
    vel: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    dragSmoothVel: { x: 0, z: 0 },
    lastDragMoveAt: 0,
  };
  const dragTarget = { x: phys.pos.x, z: phys.pos.z };
  /** Ball minus pointer yard spot at the grab (so picking it up doesn't jump it). */
  const grabOffset = { x: 0, z: 0 };
  let grabPending = false;
  let dragLift = BALL_DRAG_Y;
  let lastSampleAt = 0;
  let grabAt = 0;
  let following = false;
  let guideFade = 0;
  const carriedRel = new THREE.Quaternion();
  let needCarriedRel = false;
  let tugging = false;
  let teaseDip = 0;
  /** Where the ball was relative to the socket when it was caught, easing to zero. */
  const catchOffset = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();

  const syncMesh = (): void => {
    mesh.position.copy(phys.pos);
    mesh.quaternion.copy(phys.quat);
  };
  syncMesh();

  const toFree = (): void => {
    phys.state = 'free';
    tugging = false;
    teaseDip = 0;
  };

  const controller: BallController = {
    group,
    hitTarget: mesh,
    onImpact: null,
    get state() {
      return phys.state;
    },
    get position() {
      return phys.pos;
    },
    get velocity() {
      return phys.vel;
    },
    get tugging() {
      return tugging;
    },
    get dragTarget() {
      return dragTarget;
    },
    setTugging(on: boolean) {
      const want = on && phys.state === 'dragging';
      if (want === tugging) return;
      tugging = want;
      if (want) needCarriedRel = true;
    },
    setTeaseDip(amount: number) {
      teaseDip = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 0;
    },
    beginDrag(worldX: number, worldZ: number, nowSec: number): boolean {
      if (phys.state !== 'free') return false;
      phys.state = 'dragging';
      tugging = false;
      teaseDip = 0;
      phys.vel.set(0, 0, 0);
      phys.dragSmoothVel.x = 0;
      phys.dragSmoothVel.z = 0;
      phys.lastDragMoveAt = nowSec;
      lastSampleAt = nowSec;
      grabAt = nowSec;
      following = false;
      dragTarget.x = Number.isFinite(worldX) ? worldX : phys.pos.x;
      dragTarget.z = Number.isFinite(worldZ) ? worldZ : phys.pos.z;
      grabOffset.x = 0;
      grabOffset.z = 0;
      grabPending = true;
      dragLift = BALL_DRAG_Y;
      return true;
    },
    updateDragFromRay(ray: THREE.Ray, nowSec: number, doors: DoorState, pointerMovedPx = Infinity) {
      if (phys.state !== 'dragging') return;
      const target = (): { x: number; z: number } => {
        const hit = projectRayToYard(ray, dragTarget, doors);
        return clampToYard(hit.x + grabOffset.x, hit.z + grabOffset.z, DRAG_MARGIN, doors);
      };
      if (grabPending) {
        grabPending = false;
        const hit = projectRayToYard(ray, dragTarget, doors);
        let ox = dragTarget.x - hit.x;
        let oz = dragTarget.z - hit.z;
        const ol = Math.hypot(ox, oz);
        if (ol > MAX_GRAB_OFFSET) {
          ox *= MAX_GRAB_OFFSET / ol;
          oz *= MAX_GRAB_OFFSET / ol;
        }
        grabOffset.x = ox;
        grabOffset.z = oz;
        dragLift = dragLiftFor(ray.origin.y, getYardSurface(dragTarget.x, dragTarget.z).y);
      }
      if (!following) {
        lastSampleAt = nowSec;
        if (!(pointerMovedPx >= TAP_MAX_PX) && nowSec - grabAt < TAP_MAX_SEC) return;
        // The press became a drag: jump the target to the pointer without counting it as a flick
        following = true;
        const p0 = target();
        dragTarget.x = p0.x;
        dragTarget.z = p0.z;
        phys.lastDragMoveAt = nowSec;
        return;
      }
      const p = target();
      const dtS = nowSec - lastSampleAt;
      const dx = p.x - dragTarget.x;
      const dz = p.z - dragTarget.z;
      if (dtS > 1e-4) {
        // ~80 ms exponential smoothing of the pointer's horizontal velocity
        const a = 1 - Math.exp(-dtS / FLICK_WINDOW);
        phys.dragSmoothVel.x += (dx / dtS - phys.dragSmoothVel.x) * a;
        phys.dragSmoothVel.z += (dz / dtS - phys.dragSmoothVel.z) * a;
        lastSampleAt = nowSec;
      }
      if (dx * dx + dz * dz > 1e-8) phys.lastDragMoveAt = nowSec;
      dragTarget.x = p.x;
      dragTarget.z = p.z;
    },
    endDrag(nowSec: number, wasQuickTap: boolean, doors: DoorState) {
      if (phys.state !== 'dragging') return;
      toFree();
      if (wasQuickTap) {
        phys.vel.set((Math.random() - 0.5) * 0.9, 2.2, (Math.random() - 0.5) * 0.9);
      } else if (nowSec - phys.lastDragMoveAt <= FLICK_WINDOW) {
        let vx = phys.dragSmoothVel.x;
        let vz = phys.dragSmoothVel.z;
        const s = Math.hypot(vx, vz);
        if (!Number.isFinite(s)) {
          vx = 0;
          vz = 0;
        } else if (s > MAX_FLICK_SPEED) {
          vx *= MAX_FLICK_SPEED / s;
          vz *= MAX_FLICK_SPEED / s;
        }
        phys.vel.set(vx, 0, vz);
      } else {
        phys.vel.set(0, 0, 0);
      }
      const c = clampToYard(phys.pos.x, phys.pos.z, BALL_RADIUS, doors);
      phys.pos.x = c.x;
      phys.pos.z = c.z;
    },
    cancelDrag(doors: DoorState) {
      if (phys.state === 'dragging') {
        toFree();
        phys.vel.set(0, 0, 0);
        const c = clampToYard(phys.pos.x, phys.pos.z, BALL_RADIUS, doors);
        phys.pos.x = c.x;
        phys.pos.z = c.z;
      }
      guideFade = 0;
      guide.visible = false;
    },
    attachToMouth() {
      const wasTug = tugging;
      phys.state = 'carried';
      tugging = false;
      teaseDip = 0;
      phys.vel.set(0, 0, 0);
      needCarriedRel = !wasTug;
      guideFade = 0;
      guide.visible = false;
    },
    syncCarriedTransform(worldPos: THREE.Vector3, worldQuat: THREE.Quaternion, dt?: number) {
      if (phys.state !== 'carried' && !tugging) return;
      if (needCarriedRel) {
        carriedRel.copy(worldQuat).invert().multiply(phys.quat);
        catchOffset.subVectors(phys.pos, worldPos);
        if (!(catchOffset.lengthSq() < 0.5 * 0.5)) catchOffset.set(0, 0, 0);
        needCarriedRel = false;
      }
      catchOffset.multiplyScalar(Math.exp(-(dt ?? 1) / 0.035));
      phys.pos.copy(worldPos).add(catchOffset);
      phys.quat.copy(tmpQ.copy(worldQuat).multiply(carriedRel)).normalize();
      syncMesh();
    },
    dropFromMouth(worldPos: THREE.Vector3, forwardXZ: { x: number; z: number }) {
      if (phys.state !== 'carried') return;
      toFree();
      phys.pos.copy(worldPos);
      const fl = Math.hypot(forwardXZ.x, forwardXZ.z) || 1;
      const roll = 0.45 + Math.random() * 0.3;
      phys.vel.set((forwardXZ.x / fl) * roll, 0.25, (forwardXZ.z / fl) * roll);
      syncMesh();
    },
    dropAt(x: number, z: number, height = BALL_DRAG_Y) {
      const c = clampToYard(x, z, DRAG_MARGIN, false);
      toFree();
      phys.pos.set(c.x, Math.max(height, getYardSurface(c.x, c.z).y + BALL_RADIUS), c.z);
      phys.vel.set(0, 0, 0);
      guideFade = 0;
      guide.visible = false;
      syncMesh();
    },
    update(dt: number, doors: DoorState, blockers?: readonly BallBlocker[]) {
      if (phys.state === 'dragging' && !tugging) {
        const effLift = THREE.MathUtils.lerp(dragLift, Math.min(dragLift, 0.36), teaseDip);
        phys.pos.y = THREE.MathUtils.damp(phys.pos.y, getYardSurface(phys.pos.x, phys.pos.z).y + effLift, 18, dt);
        phys.pos.x = THREE.MathUtils.damp(phys.pos.x, dragTarget.x, 30, dt);
        phys.pos.z = THREE.MathUtils.damp(phys.pos.z, dragTarget.z, 30, dt);
        // Visible spin while being carried around by the pointer
        const sp = Math.hypot(phys.dragSmoothVel.x, phys.dragSmoothVel.z);
        if (sp > 1e-3 && Number.isFinite(sp)) {
          _axis.set(phys.dragSmoothVel.z, 0, -phys.dragSmoothVel.x).divideScalar(sp);
          _dq.setFromAxisAngle(_axis, Math.min(sp, 4) * 0.4 * dt / BALL_RADIUS);
          phys.quat.premultiply(_dq).normalize();
        }
        if (phys.lastDragMoveAt < lastSampleAt - FLICK_WINDOW) {
          phys.dragSmoothVel.x *= Math.exp(-12 * dt);
          phys.dragSmoothVel.z *= Math.exp(-12 * dt);
        }
        guideFade = Math.min(1, guideFade + dt / 0.1);
      } else {
        if (phys.state === 'free') stepBallPhysics(phys, dt, doors, blockers);
        guideFade = Math.max(0, guideFade - dt / 0.1);
      }
      if (phys.state !== 'carried' && !tugging) syncMesh();

      guide.visible = guideFade > 0.001;
      if (guide.visible) {
        const surfY = getYardSurface(phys.pos.x, phys.pos.z).y;
        const top = phys.pos.y - BALL_RADIUS;
        const bottom = surfY + 0.01;
        const pos = lineGeo.getAttribute('position') as THREE.BufferAttribute;
        pos.setXYZ(0, phys.pos.x, Math.max(top, bottom), phys.pos.z);
        pos.setXYZ(1, phys.pos.x, bottom, phys.pos.z);
        pos.needsUpdate = true;
        const lineDist = lineGeo.getAttribute('lineDistance') as THREE.BufferAttribute;
        lineDist.setX(1, Math.max(top, bottom) - bottom);
        lineDist.needsUpdate = true;
        lineMat.opacity = 0.8 * guideFade;
        const height = Math.max(0, top - surfY);
        shadow.position.set(phys.pos.x, surfY + 0.008, phys.pos.z);
        const spread = 1 + height * 0.35;
        shadow.scale.set(spread, spread, 1);
        shadowMat.opacity = guideFade * THREE.MathUtils.clamp(0.75 - height * 0.28, 0.3, 0.75);
        ring.position.set(phys.pos.x, surfY + 0.008, phys.pos.z);
        ringGhost.position.copy(ring.position);
        ringMat.opacity = 0.65 * guideFade;
        ringGhostMat.opacity = 0.22 * guideFade;
      }
    },
  };
  phys.onImpact = (speed, surface) => controller.onImpact?.(speed, surface, phys.pos);
  return controller;
}
