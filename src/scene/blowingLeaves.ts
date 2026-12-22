import * as THREE from 'three';
import { ENV_UNIFORMS, valueNoise2 } from './noise';
import { YARD_BOUNDS, getYardSurface, resolveYardCollision, type DoorState } from './yard';
import { SHED } from './dimensions';
import type { LeafSnapshot } from './dogBehavior';

// Now and then a dead leaf lets go of the live oak's long limb on the left, flutters down on the
// wind and skitters across the lawn in the gusts until it settles. The pup may chase it (see
// dogBehavior's LEAF_CHASE) and pin it with a pounce. The wind is the grass shader's gust field,
// so leaves race along with the waves running through the lawn.

const SLOTS = 3;
const WIND_DIR = new THREE.Vector2(1, 0.35).normalize();
/** Skitters along the ground once the gusts are stronger than this (grass shader units). */
const SKITTER_WIND = 0.4;

interface Leaf {
  id: number;
  state: 'off' | 'air' | 'ground';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  phase: number;
  fall: number;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  scale: number;
  /** Seconds lying still. */
  rest: number;
  /** Pinned under a paw. */
  pin: number;
  /** Sinking out of sight (slot about to be reused). */
  sink: number;
  born: number;
}

export interface BlowingLeaves {
  mesh: THREE.InstancedMesh;
  /** The leaf worth chasing right now (falling or blowing about), or null. */
  current(): LeafSnapshot | null;
  /** Hold the leaf still for a moment (a paw on it). */
  pin(id: number, seconds: number): void;
  /** Debug: drop a leaf now, optionally from a given spot. */
  spawn(at?: THREE.Vector3): void;
  /** Leaves falling by themselves on / off (spawn still works). */
  enabled: boolean;
  update(dt: number, elapsed: number, doors: DoorState): void;
}

/** Grass shader wind strength at a point (0.12 calm … 0.87 strong gust). */
export function windAt(x: number, z: number, elapsed: number): number {
  const t = elapsed * 0.9;
  const g = valueNoise2(x * 0.22 - WIND_DIR.x * t, z * 0.22 - WIND_DIR.y * t);
  return ENV_UNIFORMS.uWind.value * (0.12 + g * g * 0.75);
}

export function createBlowingLeaves(geometry: THREE.BufferGeometry, material: THREE.Material): BlowingLeaves {
  // Each slot gets its own look from the litter atlas
  const atlas = new Float32Array(SLOTS * 2);
  for (let i = 0; i < SLOTS; i++) {
    atlas[i * 2] = (i % 2) * 0.5;
    atlas[i * 2 + 1] = (1 - Math.floor(((i + 1) % 4) / 2)) * 0.5;
  }
  geometry.setAttribute('aAtlas', new THREE.InstancedBufferAttribute(atlas, 2));
  const mesh = new THREE.InstancedMesh(geometry, material, SLOTS);
  mesh.name = 'BlowingLeaves';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.userData.noAO = true;
  mesh.frustumCulled = false;
  mesh.visible = false;
  const c = new THREE.Color();
  for (let i = 0; i < SLOTS; i++) mesh.setColorAt(i, c.setRGB(0.85 + i * 0.06, 0.82 + i * 0.05, 0.74));
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const leaves: Leaf[] = [];
  for (let i = 0; i < SLOTS; i++) {
    leaves.push({
      id: 0,
      state: 'off',
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      phase: 0,
      fall: 0.7,
      rot: new THREE.Euler(),
      spin: new THREE.Vector3(),
      scale: 0.08,
      rest: 0,
      pin: 0,
      sink: 0,
      born: 0,
    });
  }
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < SLOTS; i++) mesh.setMatrixAt(i, zero);
  mesh.instanceMatrix.needsUpdate = true;

  let nextId = 1;
  let clock = 0;
  let nextSpawn = 12 + Math.random() * 18;
  const snap: LeafSnapshot = { id: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), airborne: false };
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();

  const spawn = (at?: THREE.Vector3): void => {
    // A free slot, or the one that has lain still the longest
    let slot = leaves.find((l) => l.state === 'off');
    if (!slot) {
      slot = leaves.reduce((a, b) => (a.state === 'ground' && (b.state !== 'ground' || a.born < b.born) ? a : b));
      if (slot.state !== 'ground') return;
    }
    slot.id = nextId++;
    slot.state = 'air';
    if (at) slot.pos.copy(at);
    else slot.pos.set(-7.4 + Math.random() * 1.8, 4.2 + Math.random() * 1.8, 0.2 + Math.random() * 5.5);
    slot.vel.set(0.3, 0, 0.1);
    slot.phase = Math.random() * 6.28;
    slot.fall = 0.55 + Math.random() * 0.3;
    slot.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    slot.spin.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6);
    slot.scale = 0.1 + Math.random() * 0.035;
    slot.rest = 0;
    slot.pin = 0;
    slot.sink = 0;
    slot.born = clock;
  };

  return {
    mesh,
    current() {
      let best: Leaf | null = null;
      for (const l of leaves) {
        if (l.state === 'off' || l.sink > 0) continue;
        const lively = l.state === 'air' || l.rest < 2.5 || l.pin > 0;
        if (lively && (!best || l.born > best.born)) best = l;
      }
      if (!best) return null;
      snap.id = best.id;
      snap.pos.copy(best.pos);
      snap.vel.copy(best.vel);
      snap.airborne = best.state === 'air';
      return snap;
    },
    pin(id: number, seconds: number) {
      const l = leaves.find((v) => v.id === id && v.state !== 'off');
      if (!l) return;
      l.pin = seconds;
      if (l.state === 'air') {
        l.state = 'ground';
        l.pos.y = getYardSurface(l.pos.x, l.pos.z).y + 0.004;
      }
      l.vel.set(0, 0, 0);
      l.rest = 0;
    },
    spawn,
    enabled: true,
    update(dt: number, elapsed: number, doors: DoorState) {
      if (dt <= 0) return;
      clock += dt;
      if (this.enabled) nextSpawn -= dt;
      if (nextSpawn <= 0) {
        // Wait for a gust to tear one loose
        if (windAt(-6.5, 3, elapsed) > 0.3) {
          spawn();
          nextSpawn = 20 + Math.random() * 40;
        } else {
          nextSpawn = 1.5;
        }
      }
      let any = false;
      for (let i = 0; i < SLOTS; i++) {
        const l = leaves[i];
        if (l.state === 'off') continue;
        any = true;
        const wind = windAt(l.pos.x, l.pos.z, elapsed);
        l.phase += dt * 2.6;
        if (l.state === 'air') {
          // Drift on the wind, swinging side to side as it falls (falling-leaf flutter)
          const sway = Math.sin(l.phase) * 0.55;
          const tx = WIND_DIR.x * (0.35 + 2.6 * wind) - WIND_DIR.y * sway;
          const tz = WIND_DIR.y * (0.35 + 2.6 * wind) + WIND_DIR.x * sway;
          const a = 1 - Math.exp(-1.6 * dt);
          l.vel.x += (tx - l.vel.x) * a;
          l.vel.z += (tz - l.vel.z) * a;
          l.vel.y = -l.fall * (0.6 + 0.8 * Math.pow(Math.sin(l.phase * 0.5), 2));
          l.pos.addScaledVector(l.vel, dt);
          l.rot.x += l.spin.x * dt;
          l.rot.y += l.spin.y * dt;
          l.rot.z += l.spin.z * dt;
          // Over the shed it lands on the roof: let it slide off the eaves instead (just keep it
          // falling outside the footprint)
          if (Math.abs(l.pos.x) < SHED.halfW + 0.4 && Math.abs(l.pos.z) < SHED.halfD + 0.4 && l.pos.y < SHED.gablePeakY + 0.2) {
            const r = resolveYardCollision(l.pos.x, l.pos.z, 0.42, doors, true);
            l.pos.x = r.x;
            l.pos.z = r.z;
          }
          const g = getYardSurface(l.pos.x, l.pos.z).y;
          if (l.pos.y <= g + 0.005) {
            l.state = 'ground';
            l.pos.y = g + 0.004;
            l.vel.set(l.vel.x * 0.4, 0, l.vel.z * 0.4);
            l.rot.set((Math.random() - 0.5) * 0.3, l.rot.y, (Math.random() - 0.5) * 0.3);
          }
        } else {
          const g = getYardSurface(l.pos.x, l.pos.z).y;
          if (l.pin > 0) {
            l.pin -= dt;
            l.vel.set(0, 0, 0);
          } else {
            // Skitter along in the gusts, rolling to a stop when they ease
            const push = Math.max(0, wind - SKITTER_WIND) * 6;
            const a = 1 - Math.exp(-(push > 0 ? 2.5 : 3.5) * dt);
            l.vel.x += (WIND_DIR.x * push - l.vel.x) * a;
            l.vel.z += (WIND_DIR.y * push - l.vel.z) * a;
          }
          const sp = Math.hypot(l.vel.x, l.vel.z);
          l.pos.x += l.vel.x * dt;
          l.pos.z += l.vel.z * dt;
          const r = resolveYardCollision(l.pos.x, l.pos.z, 0.03, doors, true);
          if (r.hit) {
            const vn = l.vel.x * r.nx + l.vel.z * r.nz;
            if (vn < 0) {
              l.vel.x -= vn * r.nx;
              l.vel.z -= vn * r.nz;
            }
          }
          l.pos.x = THREE.MathUtils.clamp(r.x, YARD_BOUNDS.minX - 3, YARD_BOUNDS.maxX + 3);
          l.pos.z = THREE.MathUtils.clamp(r.z, YARD_BOUNDS.minZ - 3, YARD_BOUNDS.maxZ + 3);
          // Tumbling end over end a little as it skips along
          l.rot.y += sp * dt * 3;
          l.rot.x = Math.sin(l.phase * 3.1) * 0.5 * Math.min(1, sp);
          l.pos.y = g + 0.004 + 0.018 * Math.abs(Math.sin(l.phase * 2.7)) * Math.min(1, sp) - l.sink * 0.03;
          l.rest = sp < 0.05 ? l.rest + dt : 0;
          // Long settled: sink out of sight into the grass (the slot can then be reused)
          if (l.rest > 45 || l.sink > 0) {
            l.sink = Math.min(1, l.sink + dt / 1.5);
            if (l.sink >= 1) l.state = 'off';
          }
        }
        if (l.state === 'off') {
          mesh.setMatrixAt(i, zero);
          continue;
        }
        q.setFromEuler(l.rot);
        s.setScalar(l.scale);
        m.compose(l.pos, q, s);
        mesh.setMatrixAt(i, m);
      }
      // No leaves about: no draw call
      mesh.visible = any;
      if (any) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
