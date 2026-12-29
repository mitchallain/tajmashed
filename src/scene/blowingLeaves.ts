import * as THREE from 'three';
import { ENV_UNIFORMS, valueNoise2 } from './noise.ts';
import { FALLEN_BLOOMS, YARD_BOUNDS, getYardSurface, resolveYardCollision, type DoorState } from './yard.ts';
import { SHED } from './dimensions.ts';
import { buildDriftingPetal, TURF_REST_Y } from './camellia.ts';
import type { LeafSnapshot } from './dogBehavior.ts';

// Now and then a leaf lets go of the live oak, or a petal from the camellia flutters down
// and skitters across the lawn in the gusts until it settles. The pup may chase it (see
// dogBehavior's LEAF_CHASE) and pin it with a pounce. The wind is the grass shader's gust field,
// so leaves race along with the waves running through the lawn.

const SLOTS = 3;
/** The far edge of the drift: aim into the front view rather than under the camera. */
const PETAL_DRIFT = FALLEN_BLOOMS.filter((b) => b.z < 5.3);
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
  petalMesh: THREE.Mesh;
  /** The leaf worth chasing right now (falling or blowing about), or null. */
  current(): LeafSnapshot | null;
  /** Hold the leaf still for a moment (a paw on it). */
  pin(id: number, seconds: number): void;
  /** Debug: drop a leaf now, optionally from a given spot. */
  spawn(at?: THREE.Vector3): void;
  /** Debug: release a petal from a yard-facing flower, if in bloom. */
  spawnPetal(): void;
  /** Leaves and petals falling by themselves on / off (debug spawns still work). */
  enabled: boolean;
  update(dt: number, elapsed: number, doors: DoorState): void;
}

/** Grass shader wind strength at a point (0.12 calm … 0.87 strong gust). */
export function windAt(x: number, z: number, elapsed: number): number {
  const t = elapsed * 0.9;
  const g = valueNoise2(x * 0.22 - WIND_DIR.x * t, z * 0.22 - WIND_DIR.y * t);
  return ENV_UNIFORMS.uWind.value * (0.12 + g * g * 0.75);
}

export function createBlowingLeaves(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  bloomMaterial: THREE.Material,
  flowers: readonly THREE.Vector3[],
  random = Math.random
): BlowingLeaves {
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

  // One loose petal shares the flowers' material and the leaves' clock, target IDs and physics.
  const petalMesh = new THREE.Mesh(buildDriftingPetal(), bloomMaterial);
  petalMesh.name = 'DriftingCamelliaPetal';
  petalMesh.receiveShadow = true;
  petalMesh.userData.noAO = true;
  petalMesh.visible = false;
  const glide = new THREE.Vector2();
  const leaves: Leaf[] = [];
  for (let i = 0; i <= SLOTS; i++) {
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
  const petal = leaves[SLOTS];
  const oak = leaves.slice(0, SLOTS);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < SLOTS; i++) mesh.setMatrixAt(i, zero);
  mesh.instanceMatrix.needsUpdate = true;

  let nextId = 1;
  let clock = 0;
  let nextSpawn = 12 + random() * 18;
  const snap: LeafSnapshot = { id: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), airborne: false };
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();

  const release = (slot: Leaf, at?: THREE.Vector3): void => {
    slot.id = nextId++;
    slot.state = 'air';
    if (at) slot.pos.copy(at);
    else slot.pos.set(-7.4 + random() * 1.8, 4.2 + random() * 1.8, 0.2 + random() * 5.5);
    slot.vel.set(0.3, 0, 0.1);
    slot.phase = random() * 6.28;
    slot.fall = slot === petal ? 0.5 + random() * 0.14 : 0.55 + random() * 0.3;
    slot.rot.set(random() * 6.28, random() * 6.28, random() * 6.28);
    slot.spin.set((random() - 0.5) * 7, (random() - 0.5) * 3, (random() - 0.5) * 6);
    slot.scale = slot === petal ? 1 + random() * 0.18 : 0.1 + random() * 0.035;
    slot.rest = 0;
    slot.pin = 0;
    slot.sink = 0;
    slot.born = clock;
  };

  const spawn = (at?: THREE.Vector3): void => {
    // A free slot, or the oldest grounded leaf
    const slot =
      oak.find((l) => l.state === 'off') ??
      oak.reduce((a, b) => (a.state === 'ground' && (b.state !== 'ground' || a.born < b.born) ? a : b));
    if (slot.state !== 'air') release(slot, at);
  };

  const flowering = () => flowers.length > 0 && ENV_UNIFORMS.uSeason.value.y < 0.5;
  const spawnPetal = (): void => {
    if (!flowering() || petal.state === 'air' || petal.pin > 0) return;
    const flower = flowers[Math.floor(random() * flowers.length)];
    release(petal, flower);
    // The shrub is behind the camera. Let the cupped petal glide in over its drift of
    // fallen flowers; the gusts and flutter will carry it off that line as it descends.
    const spot = PETAL_DRIFT[Math.floor(random() * PETAL_DRIFT.length)];
    glide.set(spot.x - flower.x, spot.z - flower.z).multiplyScalar(petal.fall / flower.y);
    petal.vel.set(glide.x, 0, glide.y);
  };

  return {
    mesh,
    petalMesh,
    current() {
      let best: Leaf | null = null;
      for (const l of leaves) {
        if (l.state === 'off' || l.sink > 0) continue;
        // Too small to catch his eye until it's clear of the shrub and down near the lawn.
        if (l === petal && l.pos.y > 2.1) continue;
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
        l.pos.y = getYardSurface(l.pos.x, l.pos.z).y + (l === petal ? TURF_REST_Y : 0.004);
      }
      l.vel.set(0, 0, 0);
      l.rest = 0;
    },
    spawn,
    spawnPetal,
    enabled: true,
    update(dt: number, elapsed: number, doors: DoorState) {
      if (!flowering()) {
        petal.state = 'off';
        petal.pin = 0;
        petalMesh.visible = false;
      }
      if (dt <= 0) return;
      clock += dt;
      if (this.enabled) nextSpawn -= dt;
      if (nextSpawn <= 0) {
        // One release per gust, more often a petal at the end of the flowering season.
        const fromShrub = flowering() && windAt(-4, 10, elapsed) > 0.3 && random() < 0.45 + 0.3 * ENV_UNIFORMS.uSeason.value.x;
        if (fromShrub || windAt(-6.5, 3, elapsed) > 0.3) {
          if (fromShrub) spawnPetal();
          else spawn();
          nextSpawn = 20 + random() * 40;
        } else {
          nextSpawn = 1.5;
        }
      }
      let any = false;
      for (let i = 0; i < leaves.length; i++) {
        const l = leaves[i];
        if (l.state === 'off') continue;
        const isPetal = l === petal;
        const bed = isPetal ? TURF_REST_Y : 0.004;
        const wind = windAt(l.pos.x, l.pos.z, elapsed);
        l.phase += dt * (isPetal ? 4.1 : 2.6);
        if (l.state === 'air') {
          // Drift on the wind, swinging side to side as it falls (falling-leaf flutter)
          const sway = Math.sin(l.phase) * 0.55;
          const drift = isPetal ? wind * 0.5 : 0.35 + 2.6 * wind;
          const tx = WIND_DIR.x * drift - WIND_DIR.y * sway + (isPetal ? glide.x : 0);
          const tz = WIND_DIR.y * drift + WIND_DIR.x * sway + (isPetal ? glide.y : 0);
          const a = 1 - Math.exp(-1.6 * dt);
          l.vel.x += (tx - l.vel.x) * a;
          l.vel.z += (tz - l.vel.z) * a;
          l.vel.y = -l.fall * (0.6 + 0.8 * Math.pow(Math.sin(l.phase * 0.5), 2));
          l.pos.addScaledVector(l.vel, dt);
          l.rot.y += l.spin.y * dt;
          if (isPetal) {
            l.rot.x = 0.7 * Math.cos(l.phase);
            l.rot.z = 0.4 * Math.sin(l.phase * 1.6);
          } else {
            l.rot.x += l.spin.x * dt;
            l.rot.z += l.spin.z * dt;
          }
          // Over the shed it lands on the roof: let it slide off the eaves instead (just keep it
          // falling outside the footprint)
          if (Math.abs(l.pos.x) < SHED.halfW + 0.4 && Math.abs(l.pos.z) < SHED.halfD + 0.4 && l.pos.y < SHED.gablePeakY + 0.2) {
            const r = resolveYardCollision(l.pos.x, l.pos.z, 0.42, doors, true);
            l.pos.x = r.x;
            l.pos.z = r.z;
          }
          const g = getYardSurface(l.pos.x, l.pos.z).y;
          if (l.pos.y <= g + bed + 0.001) {
            l.state = 'ground';
            l.pos.y = g + bed;
            l.vel.set(l.vel.x * 0.4, 0, l.vel.z * 0.4);
            l.rot.set((random() - 0.5) * 0.3, l.rot.y, (random() - 0.5) * 0.3);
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
          l.pos.y = g + bed + 0.018 * Math.abs(Math.sin(l.phase * 2.7)) * Math.min(1, sp) - l.sink * 0.03;
          l.rest = sp < 0.05 ? l.rest + dt : 0;
          // The smaller petal slips between the blades sooner than the oak litter.
          if (l.rest > (isPetal ? 6 : 45) || l.sink > 0) {
            l.sink = Math.min(1, l.sink + dt / 1.5);
            if (l.sink >= 1) l.state = 'off';
          }
        }
        if (isPetal) {
          petalMesh.visible = l.state !== 'off';
          petalMesh.position.copy(l.pos);
          petalMesh.rotation.copy(l.rot);
          petalMesh.scale.setScalar(l.scale);
          continue;
        }
        if (l.state === 'off') {
          mesh.setMatrixAt(i, zero);
          continue;
        }
        any = true;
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
