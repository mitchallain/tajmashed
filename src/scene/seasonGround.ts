// What the seasons leave on the ground (nothing in winter, which is the photo):
//
// - Fall: pecan leaflets, gold going brown, on the lawn, the bricks and the shed's roof, and a few
//   dozen more always on their way down. Those are for looks only and move in the vertex shader; the
//   leaves the pup chases are blowingLeaves.ts.
// - Spring: live oak leaves (the oak swaps its old leaves for new ones February to April), and
//   patches of white clover in flower.
//
// Leaves are small vertex-coloured meshes, not cut-out cards: a leaflet is 2-3 px wide from the
// default camera, where an alpha-tested texture's mips eat it. Every instance has its own threshold
// on the season's eased amount, so they come and go unevenly instead of all at once.
//
// Pure geometry and placement (no DOM), so `node --test` can load it.
import * as THREE from 'three';
import { ENV_UNIFORMS, mulberry32 } from './noise.ts';
import { ROOF_COVER, SHED } from './dimensions.ts';
import { getYardSurface } from './yard.ts';

type Rng = () => number;

export interface GroundItem {
  x: number;
  y: number;
  z: number;
  /** Heading, and tilt about x / z (rad). */
  yaw: number;
  tiltX: number;
  tiltZ: number;
  scale: number;
  color: THREE.Color;
}

export interface FallPath {
  /** Where it lands. */
  x: number;
  y: number;
  z: number;
  /** Height (m) it lets go at, above where it lands. */
  height: number;
  /** How far the wind carries it on the way down. */
  driftX: number;
  driftZ: number;
  /** Seconds for one round (fall, lie, fade) and where in the round it starts, 0..1. */
  period: number;
  phase: number;
}

type Rect = { minX: number; minZ: number; maxX: number; maxZ: number };

const AREA: Rect = { minX: -12, minZ: -6, maxX: 12, maxZ: 14 };
const inRect = (r: Rect, x: number, z: number): boolean => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ;

const PECAN_COLORS = [0xd2a63a, 0xc08f30, 0xa9803a, 0x8a6234, 0xb3a848].map((c) => new THREE.Color(c));
const OAK_COLORS = [0xb8924a, 0x9c743a, 0x80603a, 0xc4a85c, 0x93904a].map((c) => new THREE.Color(c));

const pickColor = (from: THREE.Color[], rng: Rng): THREE.Color =>
  from[Math.floor(rng() * from.length)].clone().multiplyScalar(0.8 + rng() * 0.35);

/** Height of the metal roof's top face above (x, z), ribs not counted. */
export const roofTopY = (x: number): number => SHED.gablePeakY + 0.045 - Math.abs(x) * SHED.roofPitch;

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------

export interface LitterSpec {
  count: number;
  /** The tree they come off: `near` of them land within `radius` of it, the rest anywhere. */
  treeX: number;
  treeZ: number;
  radius: number;
  near: number;
  size: [number, number];
  colors: THREE.Color[];
  seed: number;
  /** This many of them on the roof. */
  onRoof: number;
}

/** Leaves caught in the top of the turf (lower down the blades hide them), on the bricks and roof. */
export function placeLitter(s: LitterSpec, exclusions: readonly Rect[]): GroundItem[] {
  const rng = mulberry32(s.seed);
  const out: GroundItem[] = [];
  const leaf = (x: number, y: number, z: number, tilt: number, roofTilt = 0): void => {
    out.push({
      x,
      y,
      z,
      yaw: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * tilt,
      tiltZ: roofTilt + (rng() - 0.5) * tilt,
      scale: s.size[0] + rng() * (s.size[1] - s.size[0]),
      color: pickColor(s.colors, rng),
    });
  };
  while (out.length < s.count - s.onRoof) {
    let x = AREA.minX + rng() * (AREA.maxX - AREA.minX);
    let z = AREA.minZ + rng() * (AREA.maxZ - AREA.minZ);
    if (rng() < s.near) {
      const a = rng() * Math.PI * 2;
      const r = Math.pow(rng(), 0.65) * s.radius;
      x = s.treeX + Math.cos(a) * r;
      z = s.treeZ + Math.sin(a) * r;
      if (!inRect(AREA, x, z)) continue;
    }
    const { surface } = getYardSurface(x, z);
    if (surface === 'brick') {
      // (swept now and then)
      if (rng() < 0.6) leaf(x, SHED.brickTopY + 0.004, z, 0.15);
    } else if (surface === 'lawn' && !exclusions.some((e) => inRect(e, x, z))) {
      leaf(x, 0.022 + rng() * 0.026, z, 0.9);
    }
  }
  const angle = Math.atan(SHED.roofPitch);
  while (out.length < s.count) {
    const x = (rng() * 2 - 1) * (ROOF_COVER.halfX - 0.12);
    const z = ROOF_COVER.minZ + 0.12 + rng() * (ROOF_COVER.maxZ - ROOF_COVER.minZ - 0.24);
    leaf(x, roofTopY(x) + 0.006, z, 0.12, -Math.sign(x) * angle);
  }
  // Mixed, so that drawing only the first part (quality setting) thins it evenly
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Clover grows in patches: `perPatch` spots around each centre, thinning outward. */
export function placeClover(patches: number, perPatch: number, seed: number, exclusions: readonly Rect[]): GroundItem[] {
  const rng = mulberry32(seed);
  const out: GroundItem[] = [];
  const centers: { x: number; z: number; r: number }[] = [];
  while (centers.length < patches) {
    const c = { x: -8 + rng() * 17, z: -3 + rng() * 14, r: 0.35 + rng() * 0.6 };
    if (exclusions.some((e) => inRect({ minX: e.minX - c.r, minZ: e.minZ - c.r, maxX: e.maxX + c.r, maxZ: e.maxZ + c.r }, c.x, c.z))) continue;
    centers.push(c);
  }
  // Round and round the patches, so the first part of the list is all of them, thinner
  for (let k = 0; k < patches * perPatch; k++) {
    const c = centers[k % patches];
    const a = rng() * Math.PI * 2;
    const r = Math.pow(rng(), 0.7) * c.r;
    const v = 0.85 + rng() * 0.25;
    out.push({
      x: c.x + Math.cos(a) * r * 1.3,
      y: 0,
      z: c.z + Math.sin(a) * r,
      yaw: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.5,
      tiltZ: (rng() - 0.5) * 0.5,
      scale: 0.75 + rng() * 0.45,
      color: new THREE.Color(v, v, v),
    });
  }
  return out;
}

/** Share of a round spent falling; then it lies there, and shrinks away at the end. */
const FALLING = 0.72;
/** How far (m) a falling leaf swings either side of its line. */
const SWING = 0.32;

/** Centre line of a falling leaf at `k` (0 let go .. 1 landed); the shader does the same. */
export function fallPoint(p: FallPath, k: number): { x: number; y: number; z: number } {
  return { x: p.x - p.driftX * (1 - k), y: p.y + p.height * (1 - k), z: p.z - p.driftZ * (1 - k) };
}

/** Falls that come down on the lawn or bricks without passing through the shed. */
export function placeFalls(count: number, seed: number, exclusions: readonly Rect[]): FallPath[] {
  const rng = mulberry32(seed);
  const out: FallPath[] = [];
  const m = SWING + 0.12;
  const hitsShed = (p: FallPath): boolean => {
    for (let k = 0; k <= 1; k += 0.02) {
      const q = fallPoint(p, k);
      if (Math.abs(q.x) < ROOF_COVER.halfX + m && q.z > ROOF_COVER.minZ - m && q.z < ROOF_COVER.maxZ + m && q.y < SHED.gablePeakY + 0.4) return true;
    }
    return false;
  };
  while (out.length < count) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 9.5;
    const x = 1 + Math.cos(a) * r;
    const z = 0.5 + Math.sin(a) * r;
    const lands = getYardSurface(x, z);
    const drift = 1.2 + rng() * 3.2;
    const height = 5.5 + rng() * 3.5;
    const p: FallPath = {
      x,
      y: lands.surface === 'brick' ? SHED.brickTopY + 0.004 : 0.035,
      z,
      height,
      driftX: drift,
      driftZ: drift * 0.35,
      // 0.75-1.1 m/s on the way down
      period: height / (0.75 + rng() * 0.35) / FALLING,
      phase: rng(),
    };
    if (lands.surface === 'lawn' ? exclusions.some((e) => inRect(e, x, z)) : lands.surface !== 'brick') continue;
    if (!hitsShed(p)) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

function geometryOf(pos: number[], col: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * A dry leaf 1 long lying along z, face up: `halfWidth` at each station from the stalk to the tip,
 * the sides curling up by `curl`, the whole leaf bent sideways by `sickle`.
 */
export function buildLeafGeometry(halfWidth: readonly number[], curl: number, sickle: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const n = halfWidth.length;
  for (let j = 0; j < n; j++) {
    const t = j / (n - 1);
    const bend = sickle * (t * t - t * 0.35);
    const arch = 0.1 * Math.sin(t * Math.PI) + 0.08 * t * t;
    for (let i = -1; i <= 1; i++) {
      const w = halfWidth[j];
      pos.push(bend + i * w, arch + Math.abs(i) * w * curl, t - 0.5);
      // pale midrib, the margin and the tip dried darker
      const v = (i === 0 ? 1.12 : 0.84) * (1 - 0.22 * t * t);
      col.push(v, v * (1 - 0.05 * t), v * (1 - 0.12 * t));
    }
  }
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < 2; i++) {
      const k = j * 3 + i;
      idx.push(k, k + 3, k + 1, k + 1, k + 3, k + 4);
    }
  }
  return geometryOf(pos, col, idx);
}

/** White clover: a stalk and a round head of florets, the oldest (lowest) ones browned. */
export function buildCloverHead(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const H = 0.074;
  const R = 0.0115;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    pos.push(Math.cos(a) * 0.0011, 0, Math.sin(a) * 0.0011, Math.cos(a) * 0.0009, H, Math.sin(a) * 0.0009);
    col.push(0.09, 0.16, 0.04, 0.2, 0.3, 0.09);
    const p = i * 2;
    const q = ((i + 1) % 3) * 2;
    idx.push(p, p + 1, q, q, p + 1, q + 1);
  }
  const RINGS = 5;
  const SIDES = 7;
  const base = pos.length / 3;
  for (let j = 0; j <= RINGS; j++) {
    const v = j / RINGS;
    const el = (v - 0.5) * Math.PI;
    for (let i = 0; i < SIDES; i++) {
      const a = ((i + (j % 2) * 0.5) / SIDES) * Math.PI * 2;
      // bumpy: florets stick out by turns
      const r = R * (1 + ((i + j) % 2 ? 0.13 : -0.07));
      pos.push(Math.cos(a) * Math.cos(el) * r, H + 0.004 + Math.sin(el) * r * 0.88, Math.sin(a) * Math.cos(el) * r);
      const tone = (i + j) % 2 ? 1 : 0.8;
      const white = Math.min(1, v * 2.6);
      col.push((0.3 + 0.5 * white) * tone, (0.2 + 0.59 * white) * tone, (0.12 + 0.6 * white) * tone);
    }
  }
  for (let j = 0; j < RINGS; j++) {
    for (let i = 0; i < SIDES; i++) {
      const a = base + j * SIDES + i;
      const b = base + j * SIDES + ((i + 1) % SIDES);
      idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  }
  return geometryOf(pos, col, idx);
}

/** Clover leaf: three round leaflets with the pale chevron, up among the blades. */
export function buildCloverLeaf(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const Y = 0.05;
  const L = 0.017;
  // leaflet outline (along, across) in leaflet lengths, then its middle
  const rim: [number, number][] = [[0, 0], [0.45, 0.4], [0.88, 0.42], [0.95, 0], [0.88, -0.42], [0.45, -0.4]];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    const put = (u: number, v: number, y: number, c: [number, number, number]): void => {
      pos.push((Math.cos(a) * u - Math.sin(a) * v) * L, Y + y * L, (Math.sin(a) * u + Math.cos(a) * v) * L);
      col.push(...c);
    };
    const base = pos.length / 3;
    put(0.55, 0, 0.02, [0.2, 0.27, 0.12]);
    for (const [u, v] of rim) put(u, v, 0.12 * u + Math.abs(v) * 0.3, [0.065, 0.13, 0.035]);
    for (let i = 0; i < 6; i++) idx.push(base, base + 1 + i, base + 1 + ((i + 1) % 6));
  }
  return geometryOf(pos, col, idx);
}

// ---------------------------------------------------------------------------
// Scene objects
// ---------------------------------------------------------------------------

/** Lit, vertex coloured; each instance scaled in by `amount` passing its `aWhen`. */
function createMaterial(amount: { value: number }, falling: boolean, roughness: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAmount = amount;
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute float aWhen;
        uniform float uAmount;
        #ifdef TJ_FALLING
        attribute vec4 aLand; // where it lands, size
        attribute vec4 aFall; // height, drift xz, turns
        attribute vec2 aRound; // seconds, phase
        uniform float uTime;
        mat3 tjTurn(float yaw, float tip) {
          float cy = cos(yaw), sy = sin(yaw), ct = cos(tip), st = sin(tip);
          return mat3(cy, 0.0, -sy, sy * st, ct, cy * st, sy * ct, -st, cy * ct);
        }
        #endif`
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
        #ifdef TJ_FALLING
        float tjT = fract(uTime / aRound.x + aRound.y);
        // 1 let go .. 0 landed (see fallPoint)
        float tjUp = 1.0 - min(tjT / ${FALLING.toFixed(2)}, 1.0);
        float tjSecs = tjUp * aRound.x;
        mat3 tjR = tjTurn(aRound.y * 40.0 + tjSecs * aFall.w, sin(tjSecs * 2.3) * min(tjUp * 12.0, 1.0) * 1.1);
        objectNormal = tjR * objectNormal;
        #endif`
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        transformed *= smoothstep(aWhen - 0.15, aWhen, uAmount * 1.15);
        #ifdef TJ_FALLING
        transformed = tjR * transformed * aLand.w * smoothstep(0.0, 0.02, tjT) * smoothstep(1.0, 0.95, tjT);
        float tjSwing = sin(tjSecs * 1.7 + aRound.y * 9.0) * min(tjUp * 6.0, 1.0) * ${SWING.toFixed(2)};
        transformed += aLand.xyz + vec3(-aFall.y * tjUp - tjSwing * 0.33, aFall.x * tjUp, -aFall.z * tjUp + tjSwing * 0.94);
        #endif`
      );
  };
  if (falling) mat.defines = { ...mat.defines, TJ_FALLING: '' };
  mat.customProgramCacheKey = () => 'tj-season-ground';
  return mat;
}

function finish(mesh: THREE.InstancedMesh, name: string, rng: Rng): THREE.InstancedMesh {
  const when = new Float32Array(mesh.count);
  for (let i = 0; i < when.length; i++) when[i] = 0.15 + rng() * 0.85;
  mesh.geometry.setAttribute('aWhen', new THREE.InstancedBufferAttribute(when, 1));
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.userData.noAO = true;
  mesh.visible = false;
  return mesh;
}

function scatter(name: string, geo: THREE.BufferGeometry, mat: THREE.Material, items: GroundItem[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  const yaw = new THREE.Quaternion();
  const e = new THREE.Euler();
  const up = new THREE.Vector3(0, 1, 0);
  items.forEach((it, i) => {
    // (turned first, then tilted, so the tilt follows the roof whichever way the leaf points)
    tilt.setFromEuler(e.set(it.tiltX, 0, it.tiltZ)).multiply(yaw.setFromAxisAngle(up, it.yaw));
    mesh.setMatrixAt(i, m.compose(p.set(it.x, it.y, it.z), tilt, s.setScalar(it.scale)));
    mesh.setColorAt(i, it.color);
  });
  mesh.computeBoundingSphere();
  return finish(mesh, name, mulberry32(items.length));
}

export interface SeasonGround {
  group: THREE.Group;
  /** Eased amounts 0..1 (season.ts). */
  update(spring: number, fall: number): void;
  /** Fraction drawn, from the grass density setting. */
  setDensity(density: number): void;
}

export function createSeasonGround(exclusions: readonly Rect[]): SeasonGround {
  const group = new THREE.Group();
  group.name = 'SeasonGround';
  const spring = { value: 0 };
  const fall = { value: 0 };
  const springMat = createMaterial(spring, false, 0.8);
  const fallMat = createMaterial(fall, false, 0.8);
  const airMat = createMaterial(fall, true, 0.8);

  const pecanLeaf = (): THREE.BufferGeometry => buildLeafGeometry([0.02, 0.11, 0.13, 0.08, 0.004], 0.5, 0.16);
  const pecan = scatter(
    'PecanLitter',
    pecanLeaf(),
    fallMat,
    placeLitter(
      { count: 3400, treeX: 0.3, treeZ: -5.2, radius: 11, near: 0.45, size: [0.075, 0.135], colors: PECAN_COLORS, seed: 910, onRoof: 110 },
      exclusions
    )
  );
  const oak = scatter(
    'OakLitter',
    buildLeafGeometry([0.03, 0.17, 0.2, 0.15, 0.03], 0.35, 0.03),
    springMat,
    placeLitter(
      { count: 2600, treeX: -7.2, treeZ: -2.2, radius: 8, near: 0.75, size: [0.045, 0.085], colors: OAK_COLORS, seed: 311, onRoof: 25 },
      exclusions
    )
  );
  const PATCHES = 15;
  const heads = scatter('CloverHeads', buildCloverHead(), springMat, placeClover(PATCHES, 22, 77, exclusions));
  const leaves = scatter('CloverLeaves', buildCloverLeaf(), springMat, placeClover(PATCHES, 110, 77, exclusions));

  // Leaves in the air: placed by the shader, so the instance matrices stay identity
  const paths = placeFalls(56, 1031, exclusions);
  const airGeo = pecanLeaf();
  const air = new THREE.InstancedMesh(airGeo, airMat, paths.length);
  {
    const rng = mulberry32(56);
    const land = new Float32Array(paths.length * 4);
    const drop = new Float32Array(paths.length * 4);
    const round = new Float32Array(paths.length * 2);
    const id = new THREE.Matrix4();
    paths.forEach((p, i) => {
      land.set([p.x, p.y, p.z, 0.085 + rng() * 0.05], i * 4);
      drop.set([p.height, p.driftX, p.driftZ, (rng() < 0.5 ? -1 : 1) * (0.8 + rng() * 1.8)], i * 4);
      round.set([p.period, p.phase], i * 2);
      air.setMatrixAt(i, id);
      air.setColorAt(i, pickColor(PECAN_COLORS, rng));
    });
    airGeo.setAttribute('aLand', new THREE.InstancedBufferAttribute(land, 4));
    airGeo.setAttribute('aFall', new THREE.InstancedBufferAttribute(drop, 4));
    airGeo.setAttribute('aRound', new THREE.InstancedBufferAttribute(round, 2));
    air.frustumCulled = false;
    finish(air, 'FallingPecanLeaves', rng);
  }

  const springMeshes = [oak, heads, leaves];
  const fallMeshes = [pecan, air];
  const all = [...springMeshes, ...fallMeshes].map((mesh) => ({ mesh, full: mesh.count }));
  group.add(...springMeshes, ...fallMeshes);

  return {
    group,
    update(s, f) {
      spring.value = s;
      fall.value = f;
      for (const m of springMeshes) m.visible = s > 0;
      for (const m of fallMeshes) m.visible = f > 0;
    },
    setDensity(density) {
      const k = 0.3 + 0.7 * THREE.MathUtils.clamp(density, 0, 1);
      for (const { mesh, full } of all) mesh.count = Math.round(full * k);
    },
  };
}
