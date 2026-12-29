import * as THREE from 'three';
import type { BallController } from './scene/ball';
import type { DogController } from './scene/dog';
import { getYardSurface, resolveYardCollision } from './scene/yard';

// Attract mode: after a while with no input the HUD fades out, letterbox bars slide in and the
// camera runs a loop of slow cinematic shots (push-in, orbit, a portrait of the pup, a low dolly
// through the grass, a crane up the facade, a wide shot following a game of fetch). An invisible
// hand throws the ball now and then, and the day cycle runs. Any input ends it: the camera flies
// back to where it was and the time of day eases back.

export interface AttractHost {
  camera: THREE.PerspectiveCamera;
  controlsTarget: THREE.Vector3;
  dog: DogController;
  ball: BallController;
  doorsOpen(): boolean;
  /** Sunbeams are showing inside the shed (the knob is on and the sun is bright). */
  sunbeams(): boolean;
  /** Not now (photo mode, a drag or petting in progress, the settings panel open...). */
  blocked(): boolean;
  /** Called when attract mode starts / ends (HUD, day cycle, camera fly-back). */
  onStart(): void;
  onStop(): void;
}

interface Shot {
  name: string;
  duration: number;
  /** Write the camera position and look target for progress u (0..1). */
  frame(u: number, pos: THREE.Vector3, target: THREE.Vector3, dt: number): void;
  /** Called once when the shot starts. */
  begin?(): void;
  /** Skip the shot while this is false (checked when its turn comes). */
  when?(): boolean;
}

const FADE = 0.55;

export interface AttractMode {
  readonly active: boolean;
  /** User input: resets the idle timer; ends attract mode. Returns true if it was active. */
  poke(): boolean;
  start(): void;
  stop(): void;
  update(dt: number): void;
}

const ease = (u: number): number => u * u * (3 - 2 * u);
const lerpV = (out: THREE.Vector3, a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, u: number): THREE.Vector3 =>
  out.set(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);

export function createAttractMode(host: AttractHost, idleSeconds: number, fadeEl: HTMLElement): AttractMode {
  let active = false;
  let idle = 0;
  let shotIndex = 0;
  let shotTime = 0;
  const dogPos = new THREE.Vector3();
  const head = new THREE.Vector3();
  const smoothDog = new THREE.Vector3();
  let smoothValid = false;

  // --- The invisible hand: lift the ball, tease the pup for a moment, then flick it ---
  let throwPhase: 'none' | 'hold' | 'flick' = 'none';
  let throwT = 0;
  const holdFrom = new THREE.Vector2();
  const holdTo = new THREE.Vector2();
  const flickDir = new THREE.Vector2();
  const down = new THREE.Vector3(0, -1, 0);
  const ray = new THREE.Ray();
  const dragTo = (x: number, z: number): void => {
    ray.origin.set(x, 20, z);
    ray.direction.copy(down);
    host.ball.updateDragFromRay(ray, performance.now() / 1000, host.doorsOpen());
  };
  const tryThrow = (): void => {
    const b = host.ball;
    if (throwPhase !== 'none' || b.state !== 'free' || b.velocity.lengthSq() > 0.01) return;
    const st = host.dog.behaviorState;
    if (st !== 'IDLE_STOOP' && st !== 'BEGGING' && st !== 'WANDERING') return;
    const s = getYardSurface(b.position.x, b.position.z).surface;
    if (s === 'stepHigh' || s === 'stepLow') return;
    if (!b.beginDrag(b.position.x, b.position.z, performance.now() / 1000)) return;
    throwPhase = 'hold';
    throwT = 0;
    holdFrom.set(b.position.x, b.position.z);
    holdTo.set(THREE.MathUtils.clamp(holdFrom.x * 0.5, -2, 2), THREE.MathUtils.clamp(holdFrom.y, 3.6, 4.6));
    const aim = new THREE.Vector2(-3 + Math.random() * 6.5, 5.2 + Math.random() * 2.4).sub(holdTo);
    flickDir.copy(aim).normalize();
    dragTo(holdFrom.x, holdFrom.y);
    host.dog.onBallDragStart(b.position);
  };
  const updateThrow = (dt: number): void => {
    if (throwPhase === 'none') return;
    const b = host.ball;
    if (b.state !== 'dragging') {
      throwPhase = 'none';
      return;
    }
    throwT += dt;
    if (throwPhase === 'hold') {
      // Carry it out over the bricks and wave it about a little while the pup gets excited
      const u = Math.min(1, throwT / 1.0);
      const sway = Math.sin(throwT * 2.6) * 0.25;
      dragTo(holdFrom.x + (holdTo.x - holdFrom.x) * ease(u) + sway, holdFrom.y + (holdTo.y - holdFrom.y) * ease(u));
      if (throwT > 2.2) {
        throwPhase = 'flick';
        throwT = 0;
      }
    } else {
      const p = b.position;
      dragTo(p.x + flickDir.x * 3.6 * dt * 4, p.z + flickDir.y * 3.6 * dt * 4);
      if (throwT > 0.12) {
        b.endDrag(performance.now() / 1000, false, host.doorsOpen());
        host.dog.onBallReleased(b.position);
        throwPhase = 'none';
      }
    }
  };
  const cancelThrow = (): void => {
    if (throwPhase !== 'none' && host.ball.state === 'dragging') {
      host.ball.cancelDrag(host.doorsOpen());
      host.dog.onBallDragCancelled();
    }
    throwPhase = 'none';
  };

  const trackDog = (dt: number): THREE.Vector3 => {
    dogPos.copy(host.dog.group.position);
    if (!smoothValid) {
      smoothDog.copy(dogPos);
      smoothValid = true;
    }
    smoothDog.lerp(dogPos, 1 - Math.exp(-2.2 * dt));
    return smoothDog;
  };

  // --- Pup portrait: an arc around the pup, turned so the camera stays out of the shed, the
  // fences and the snowman (picked when the shot starts; the camera is also pushed clear each
  // frame as the pup moves) ---
  const PORTRAIT_R = 1.45;
  const PORTRAIT_SWING = 0.55;
  /** Centre of the arc (radians about +y from +z: 0 = between the pup and the front camera). */
  let portraitYaw = 0;
  const cameraBlocked = (x: number, z: number): boolean => resolveYardCollision(x, z, 0.3, host.doorsOpen()).hit;
  const arcClear = (cx: number, cz: number, yaw: number): boolean => {
    for (let k = 0; k <= 6; k++) {
      const a = yaw + PORTRAIT_SWING - (2 * PORTRAIT_SWING * k) / 6;
      if (cameraBlocked(cx + Math.sin(a) * PORTRAIT_R, cz + Math.cos(a) * PORTRAIT_R)) return false;
    }
    return true;
  };
  const pickPortraitYaw = (): void => {
    const d = host.dog.group.position;
    portraitYaw = 0;
    for (const yaw of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2.1, -2.1, 2.7, -2.7, Math.PI]) {
      if (arcClear(d.x, d.z, yaw)) {
        portraitYaw = yaw;
        return;
      }
    }
  };

  const shots: Shot[] = [
    {
      name: 'push-in',
      duration: 11,
      frame(u, pos, target) {
        const e = ease(u);
        lerpV(pos, [-0.7, 1.95, 15.2], [-0.25, 1.6, 10.4], e);
        lerpV(target, [0, 2.35, 0], [0, 2.5, 0], e);
      },
    },
    {
      // Inside, along the front wall, with the sun slanting in through the doorway
      name: 'sunbeams',
      duration: 11,
      when: () => host.doorsOpen() && host.sunbeams(),
      frame(u, pos, target) {
        const e = ease(u);
        lerpV(pos, [1.75, 1.5, -0.35], [1.45, 1.35, 0.1], e);
        lerpV(target, [-1.0, 1.3, 1.15], [-1.2, 1.2, 1.2], e);
      },
    },
    {
      name: 'pup',
      duration: 10,
      begin: pickPortraitYaw,
      frame(u, pos, target, dt) {
        const d = trackDog(dt);
        host.dog.getHeadPosition(head);
        const a = portraitYaw + PORTRAIT_SWING - 2 * PORTRAIT_SWING * ease(u);
        pos.set(d.x + Math.sin(a) * PORTRAIT_R, d.y + 0.42, d.z + Math.cos(a) * PORTRAIT_R);
        const c = resolveYardCollision(pos.x, pos.z, 0.3, host.doorsOpen());
        pos.x = c.x;
        pos.z = c.z;
        target.set(d.x, Math.max(d.y + 0.2, head.y - 0.05), d.z);
      },
    },
    {
      name: 'orbit',
      duration: 13,
      frame(u, pos, target) {
        const e = ease(u);
        const a = -1.05 + 0.75 * e;
        const r = 8.9 - 0.6 * e;
        pos.set(Math.sin(a) * r, 2.8 - 0.5 * e, Math.cos(a) * r);
        target.set(0.1, 1.5, 0.2);
      },
    },
    {
      name: 'lawn',
      duration: 10,
      frame(u, pos, target) {
        const e = ease(u);
        lerpV(pos, [-3.7, 0.33, 7.3], [-0.9, 0.33, 6.3], e);
        lerpV(target, [-0.4, 0.95, 1.7], [-0.8, 1.05, 1.9], e);
      },
    },
    {
      name: 'fetch',
      duration: 14,
      begin: tryThrow,
      frame(u, pos, target, dt) {
        const d = trackDog(dt);
        const e = ease(u);
        lerpV(pos, [3.1, 1.35, 9.6], [1.6, 1.2, 9.3], e);
        // Keep the yard framed and lean toward wherever the pup is
        target.set(0.6 * d.x - 0.2, 0.75 + 0.5 * d.y, 0.6 * d.z + 1.6);
      },
    },
    {
      name: 'crane',
      duration: 11,
      frame(u, pos, target) {
        const e = ease(u);
        lerpV(pos, [3.5, 0.75, 6.4], [2.9, 3.4, 7.5], e);
        lerpV(target, [-0.2, 1.55, 0.6], [-0.2, 2.05, 0], e);
      },
    },
  ];

  const beginShot = (i: number): void => {
    shotIndex = i % shots.length;
    while (shots[shotIndex].when?.() === false) shotIndex = (shotIndex + 1) % shots.length;
    shotTime = 0;
    smoothValid = false;
    shots[shotIndex].begin?.();
  };

  const api: AttractMode = {
    get active() {
      return active;
    },
    poke() {
      idle = 0;
      if (!active) return false;
      api.stop();
      return true;
    },
    start() {
      if (active) return;
      active = true;
      host.onStart();
      beginShot(0);
      fadeEl.style.opacity = '1';
    },
    stop() {
      if (!active) return;
      active = false;
      idle = 0;
      cancelThrow();
      fadeEl.style.opacity = '0';
      host.onStop();
    },
    update(dt: number) {
      if (!active) {
        if (host.blocked()) idle = 0;
        else if ((idle += dt) > idleSeconds) api.start();
        return;
      }
      shotTime += dt;
      const shot = shots[shotIndex];
      if (shotTime >= shot.duration) {
        beginShot(shotIndex + 1);
        return api.update(0);
      }
      // Dip to black between shots (the cuts would otherwise jump)
      const fade = Math.max(0, 1 - shotTime / FADE, 1 - (shot.duration - shotTime) / FADE);
      fadeEl.style.opacity = fade.toFixed(3);
      shot.frame(Math.min(1, shotTime / shot.duration), host.camera.position, host.controlsTarget, dt);
      host.camera.lookAt(host.controlsTarget);
      updateThrow(dt);
      // Another throw mid-way through the wide fetch shot if the pup is back already
      if (shot.name === 'fetch' && shotTime > 9) tryThrow();
    },
  };
  return api;
}
