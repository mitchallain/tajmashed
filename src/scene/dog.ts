import * as THREE from 'three';
import { edgeTable, triTable } from 'three/addons/objects/MarchingCubes.js';
import { SHED } from './dimensions';

export interface DogController {
  group: THREE.Group;
  hitTarget: THREE.Object3D;
  triggerHappy: () => void;
  setSteppedAside: (aside: boolean) => void;
  update: (dt: number, elapsed: number) => void;
}

// Scruffy wire-coated corgi + beagle mix from IMG_3781.heic: black head with a narrow white
// blaze, white muzzle/chest/legs with grey ticking, black floppy ears, black saddle on the
// back-left haunch and a navy patterned harness with a copper-pink tag.
//
// Every furred part (body, head, ears, tail) is a smooth signed-distance field polygonized
// with marching cubes. Markings, fur length, comb direction and ticking are baked into
// vertex attributes; the coat itself is rendered as alpha-tested shells (one InstancedMesh
// per part, gl_InstanceID = shell layer) over an opaque, shadow-casting skin mesh.
//
// Part-local frames: +Z is the dog's nose direction, +Y up, +X the dog's own left side.

type Vec3 = [number, number, number];
type Sdf = (x: number, y: number, z: number) => number;

interface FurSample {
  r: number;
  g: number;
  b: number;
  length: number;
  combX: number;
  combY: number;
  combZ: number;
  tick: number;
}

type FurBake = (x: number, y: number, z: number, nx: number, ny: number, nz: number, out: FurSample) => void;

const FUR_SHELL_COUNT = 16;

// ---------------------------------------------------------------------------
// Math / noise helpers
// ---------------------------------------------------------------------------
function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function latticeHash(i: number, j: number, k: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c000 = latticeHash(ix, iy, iz);
  const c100 = latticeHash(ix + 1, iy, iz);
  const c010 = latticeHash(ix, iy + 1, iz);
  const c110 = latticeHash(ix + 1, iy + 1, iz);
  const c001 = latticeHash(ix, iy, iz + 1);
  const c101 = latticeHash(ix + 1, iy, iz + 1);
  const c011 = latticeHash(ix, iy + 1, iz + 1);
  const c111 = latticeHash(ix + 1, iy + 1, iz + 1);
  const x00 = mix(c000, c100, ux);
  const x10 = mix(c010, c110, ux);
  const x01 = mix(c001, c101, ux);
  const x11 = mix(c011, c111, ux);
  return mix(mix(x00, x10, uy), mix(x01, x11, uy), uz);
}

/** Signed fractal noise in roughly [-1, 1]. */
function fbmSigned(x: number, y: number, z: number): number {
  const n =
    valueNoise3(x, y, z) * 0.5 +
    valueNoise3(x * 2.03 + 17.1, y * 2.03 + 3.7, z * 2.03 + 9.2) * 0.25 +
    valueNoise3(x * 4.11 + 31.4, y * 4.11 + 11.9, z * 4.11 + 5.3) * 0.125;
  return (n / 0.875 - 0.5) * 2;
}

/** Scattered round speckles (the grey/black ticking of the white coat); 0..1 intensity. */
function ticking(x: number, y: number, z: number, cellSize: number, probability: number, rMin: number, rMax: number): number {
  const qx = x / cellSize;
  const qy = y / cellSize;
  const qz = z / cellSize;
  const cx = Math.floor(qx);
  const cy = Math.floor(qy);
  const cz = Math.floor(qz);
  let best = 0;
  for (let k = -1; k <= 1; k++) {
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const a = cx + i;
        const b = cy + j;
        const c = cz + k;
        if (latticeHash(a, b, c) > probability) continue;
        const px = a + latticeHash(a + 71, b, c);
        const py = b + latticeHash(a, b + 53, c);
        const pz = c + latticeHash(a, b, c + 37);
        const r = mix(rMin, rMax, latticeHash(a + 11, b + 13, c + 17)) / cellSize;
        const d = Math.sqrt((qx - px) ** 2 + (qy - py) ** 2 + (qz - pz) ** 2);
        best = Math.max(best, smoothstep(r, r * 0.55, d));
      }
    }
  }
  return best;
}

/** Normalised ellipsoid radius: < 1 inside, 1 on the surface. */
function ellipsoidRadius(x: number, y: number, z: number, c: Vec3, r: Vec3): number {
  const dx = (x - c[0]) / r[0];
  const dy = (y - c[1]) / r[1];
  const dz = (z - c[2]) / r[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function gaussian(x: number, y: number, z: number, c: Vec3, sigma: number): number {
  const d2 = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2;
  return Math.exp(-d2 / (2 * sigma * sigma));
}

function srgbToLinear(c: number): number {
  return Math.pow(c, 2.2);
}

// ---------------------------------------------------------------------------
// Signed-distance primitives
// ---------------------------------------------------------------------------
function sdSphere(x: number, y: number, z: number, c: Vec3, r: number): number {
  return Math.sqrt((x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2) - r;
}

function sdEllipsoid(x: number, y: number, z: number, c: Vec3, r: Vec3): number {
  const px = x - c[0];
  const py = y - c[1];
  const pz = z - c[2];
  const k0 = Math.sqrt((px / r[0]) ** 2 + (py / r[1]) ** 2 + (pz / r[2]) ** 2);
  const k1 = Math.sqrt((px / (r[0] * r[0])) ** 2 + (py / (r[1] * r[1])) ** 2 + (pz / (r[2] * r[2])) ** 2);
  if (k1 < 1e-9) return -Math.min(r[0], r[1], r[2]);
  return (k0 * (k0 - 1)) / k1;
}

/** Exact distance to a capsule whose radius tapers from r1 at a to r2 at b (iq's round cone). */
function sdRoundCone(x: number, y: number, z: number, a: Vec3, b: Vec3, r1: number, r2: number): number {
  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const pax = x - a[0];
  const pay = y - a[1];
  const paz = z - a[2];
  const yy = pax * bax + pay * bay + paz * baz;
  const zz = yy - l2;
  const qx = pax * l2 - bax * yy;
  const qy = pay * l2 - bay * yy;
  const qz = paz * l2 - baz * yy;
  const x2 = qx * qx + qy * qy + qz * qz;
  const y2 = yy * yy * l2;
  const z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
}

function sdfGradient(sdf: Sdf, x: number, y: number, z: number, eps: number, out: Vec3): Vec3 {
  const gx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
  const gy = sdf(x, y + eps, z) - sdf(x, y - eps, z);
  const gz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
  const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
  out[0] = gx / len;
  out[1] = gy / len;
  out[2] = gz / len;
  return out;
}

// ---------------------------------------------------------------------------
// Marching cubes polygonizer (Bourke corner/edge order, shared edge vertices)
// ---------------------------------------------------------------------------
// Bourke edge e -> [grid offset i, j, k, axis] of the lattice edge it lies on.
const MC_EDGE_LATTICE: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 0],
  [1, 0, 0, 1],
  [0, 1, 0, 0],
  [0, 0, 0, 1],
  [0, 0, 1, 0],
  [1, 0, 1, 1],
  [0, 1, 1, 0],
  [0, 0, 1, 1],
  [0, 0, 0, 2],
  [1, 0, 0, 2],
  [1, 1, 0, 2],
  [0, 1, 0, 2],
];
const MC_CORNERS: ReadonlyArray<Vec3> = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];

function polygonizeFur(sdf: Sdf, min: Vec3, max: Vec3, cell: number, bake: FurBake): THREE.BufferGeometry {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const sliceXY = nx * ny;
  const field = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const z = min[2] + k * cell;
    for (let j = 0; j < ny; j++) {
      const y = min[1] + j * cell;
      for (let i = 0; i < nx; i++) {
        field[i + nx * j + sliceXY * k] = sdf(min[0] + i * cell, y, z);
      }
    }
  }

  const edgeVertex = new Int32Array(nx * ny * nz * 3).fill(-1);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const grad: Vec3 = [0, 0, 0];
  const gradEps = cell * 0.35;
  const axisStep = [1, nx, sliceXY];

  const vertexOnEdge = (i: number, j: number, k: number, axis: number): number => {
    const gi = i + nx * j + sliceXY * k;
    const key = gi * 3 + axis;
    const existing = edgeVertex[key];
    if (existing >= 0) return existing;
    const va = field[gi];
    const vb = field[gi + axisStep[axis]];
    const t = Math.abs(va - vb) < 1e-12 ? 0.5 : va / (va - vb);
    let x = min[0] + i * cell;
    let y = min[1] + j * cell;
    let z = min[2] + k * cell;
    if (axis === 0) x += t * cell;
    else if (axis === 1) y += t * cell;
    else z += t * cell;
    // One Newton step onto the true iso-surface for smoother silhouettes.
    const d = sdf(x, y, z);
    sdfGradient(sdf, x, y, z, gradEps, grad);
    if (Math.abs(d) < cell) {
      x -= d * grad[0];
      y -= d * grad[1];
      z -= d * grad[2];
      sdfGradient(sdf, x, y, z, gradEps, grad);
    }
    const index = positions.length / 3;
    positions.push(x, y, z);
    normals.push(grad[0], grad[1], grad[2]);
    edgeVertex[key] = index;
    return index;
  };

  const cornerValues = new Float32Array(8);
  const cellVerts = new Int32Array(12);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let cubeIndex = 0;
        for (let c = 0; c < 8; c++) {
          const o = MC_CORNERS[c];
          const v = field[i + o[0] + nx * (j + o[1]) + sliceXY * (k + o[2])];
          cornerValues[c] = v;
          if (v < 0) cubeIndex |= 1 << c;
        }
        const bits = edgeTable[cubeIndex];
        if (bits === 0) continue;
        for (let e = 0; e < 12; e++) {
          if (bits & (1 << e)) {
            const l = MC_EDGE_LATTICE[e];
            cellVerts[e] = vertexOnEdge(i + l[0], j + l[1], k + l[2], l[3]);
          }
        }
        const base = cubeIndex << 4;
        for (let t = 0; triTable[base + t] !== -1; t += 3) {
          const a = cellVerts[triTable[base + t]];
          const b = cellVerts[triTable[base + t + 1]];
          const c = cellVerts[triTable[base + t + 2]];
          if (a === b || b === c || a === c) continue;
          // Orient each triangle so its geometric normal agrees with the SDF gradient.
          const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
          const e1x = positions[b * 3] - ax, e1y = positions[b * 3 + 1] - ay, e1z = positions[b * 3 + 2] - az;
          const e2x = positions[c * 3] - ax, e2y = positions[c * 3 + 1] - ay, e2z = positions[c * 3 + 2] - az;
          const cx = e1y * e2z - e1z * e2y;
          const cy = e1z * e2x - e1x * e2z;
          const cz = e1x * e2y - e1y * e2x;
          const sx = normals[a * 3] + normals[b * 3] + normals[c * 3];
          const sy = normals[a * 3 + 1] + normals[b * 3 + 1] + normals[c * 3 + 1];
          const sz = normals[a * 3 + 2] + normals[b * 3 + 2] + normals[c * 3 + 2];
          if (cx * sx + cy * sy + cz * sz >= 0) indices.push(a, b, c);
          else indices.push(a, c, b);
        }
      }
    }
  }

  const vertexCount = positions.length / 3;
  const colors = new Float32Array(vertexCount * 3);
  const furLength = new Float32Array(vertexCount);
  const furComb = new Float32Array(vertexCount * 3);
  const furTick = new Float32Array(vertexCount);
  const sample: FurSample = { r: 1, g: 1, b: 1, length: 0, combX: 0, combY: -1, combZ: 0, tick: 0 };
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const nxv = normals[v * 3], nyv = normals[v * 3 + 1], nzv = normals[v * 3 + 2];
    bake(x, y, z, nxv, nyv, nzv, sample);
    colors[v * 3] = srgbToLinear(sample.r);
    colors[v * 3 + 1] = srgbToLinear(sample.g);
    colors[v * 3 + 2] = srgbToLinear(sample.b);
    furLength[v] = sample.length;
    // Keep the comb tangent to the skin so strands lie along the body rather than poke out.
    const dn = sample.combX * nxv + sample.combY * nyv + sample.combZ * nzv;
    furComb[v * 3] = sample.combX - dn * nxv;
    furComb[v * 3 + 1] = sample.combY - dn * nyv;
    furComb[v * 3 + 2] = sample.combZ - dn * nzv;
    furTick[v] = sample.tick;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('furLength', new THREE.BufferAttribute(furLength, 1));
  geometry.setAttribute('furComb', new THREE.BufferAttribute(furComb, 3));
  geometry.setAttribute('furTick', new THREE.BufferAttribute(furTick, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Plain (unfurred) SDF mesh used for the leathery nose. */
function polygonizePlain(sdf: Sdf, min: Vec3, max: Vec3, cell: number): THREE.BufferGeometry {
  const geometry = polygonizeFur(sdf, min, max, cell, (_x, _y, _z, _nx, _ny, _nz, out) => {
    out.r = out.g = out.b = 1;
    out.length = 0;
    out.tick = 0;
  });
  geometry.deleteAttribute('color');
  geometry.deleteAttribute('furLength');
  geometry.deleteAttribute('furComb');
  geometry.deleteAttribute('furTick');
  return geometry;
}

// ---------------------------------------------------------------------------
// Fur materials
// ---------------------------------------------------------------------------
const FUR_COMMON_GLSL = /* glsl */ `
varying vec3 vFurRest;
varying float vFurH;
varying float vFurLength;
varying float vFurTick;
`;

function createFurSkinMaterial(): THREE.MeshStandardMaterial {
  // Opaque skin under the shells: darker where the coat is long (self-shadowed roots).
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float furLength;\nvarying float vFurLength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvFurLength = furLength;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFurLength;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>\ndiffuseColor.rgb *= mix(1.0, 0.66, smoothstep(0.002, 0.008, vFurLength));`
      );
  };
  material.customProgramCacheKey = () => 'tj-dog-fur-skin';
  return material;
}

function createFurShellMaterial(timeUniform: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFurTime = timeUniform;
    shader.uniforms.uFurShellCount = { value: FUR_SHELL_COUNT };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uFurTime;
uniform float uFurShellCount;
attribute float furLength;
attribute vec3 furComb;
attribute float furTick;
${FUR_COMMON_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        `float furH = (float(gl_InstanceID) + 1.0) / uFurShellCount;
// Part matrices are rigid (rotation/translation), so the transpose maps world "down" into part space.
vec3 furGravity = transpose(mat3(modelMatrix)) * vec3(0.0, -1.0, 0.0);
vec3 furSway = vec3(
  sin(uFurTime * 1.9 + position.y * 55.0 + position.x * 31.0),
  0.0,
  cos(uFurTime * 1.4 + position.z * 47.0 + position.y * 23.0)) * 0.06;
vec3 transformed = position + furLength * (normal * furH + (furComb * 0.9 + furGravity * 0.4 + furSway) * furH * furH);
vFurRest = position;
vFurH = furH;
vFurLength = furLength;
vFurTick = furTick;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${FUR_COMMON_GLSL}
vec3 furHash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (vFurLength * vFurH < 0.0004) discard;
// Strands: jittered points on a ~1.1 mm lattice in rest space; each shell keeps the
// fragments close to a strand centre, with radius tapering toward the strand tip.
vec3 furQ = vFurRest * 880.0;
vec3 furCell = floor(furQ);
vec3 furDir = sign(furQ - furCell - 0.5);
float furBest = 1e9;
vec3 furBestCell = furCell;
for (int i = 0; i < 8; i++) {
  vec3 c = furCell + vec3(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1)) * furDir;
  vec3 dv = furQ - (c + 0.2 + 0.6 * furHash3(c));
  float d = dot(dv, dv);
  if (d < furBest) { furBest = d; furBestCell = c; }
}
furBest = sqrt(furBest);
vec3 furRnd = furHash3(furBestCell + 19.19);
float furStrandLen = mix(0.35, 1.0, sqrt(furRnd.x));
float furT = vFurH / furStrandLen;
if (furT > 1.0) discard;
float furPx = length(fwidth(furQ));
float furRadius = mix(0.6, 0.15, furT) + furPx * 0.45;
if (furBest > furRadius) discard;
float furLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
vec3 furContrast = furLum > 0.08 ? vec3(0.09, 0.085, 0.082) : vec3(0.2, 0.19, 0.18);
diffuseColor.rgb = mix(diffuseColor.rgb, furContrast, step(furRnd.y, vFurTick));
diffuseColor.rgb *= mix(0.78, 1.12, furRnd.z);
diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 0.85, vFurH));
diffuseColor.rgb += vec3(0.006, 0.005, 0.004) * furT * furT;`
      );
  };
  material.customProgramCacheKey = () => 'tj-dog-fur-shell';
  return material;
}

function createFurredPart(
  name: string,
  geometry: THREE.BufferGeometry,
  skinMaterial: THREE.Material,
  shellMaterial: THREE.Material,
  parent: THREE.Object3D
): void {
  const skin = new THREE.Mesh(geometry, skinMaterial);
  skin.name = `${name}Skin`;
  skin.castShadow = true;
  skin.receiveShadow = true;
  parent.add(skin);

  const shells = new THREE.InstancedMesh(geometry, shellMaterial, FUR_SHELL_COUNT);
  shells.name = `${name}FurShells`;
  const identity = new THREE.Matrix4();
  for (let i = 0; i < FUR_SHELL_COUNT; i++) shells.setMatrixAt(i, identity);
  shells.instanceMatrix.needsUpdate = true;
  shells.computeBoundingSphere();
  if (shells.boundingSphere) shells.boundingSphere.radius += 0.04; // fur displacement margin
  shells.castShadow = false;
  shells.receiveShadow = true;
  shells.userData.noAO = true;
  // The skin mesh is the click target; ray-testing every shell layer would be wasted work.
  shells.raycast = () => {};
  parent.add(shells);
}

// ---------------------------------------------------------------------------
// Coat palette (sRGB)
// ---------------------------------------------------------------------------
const COAT_WHITE: Vec3 = [0.93, 0.915, 0.88];
const COAT_CREAM: Vec3 = [0.87, 0.84, 0.78];
const COAT_BLACK: Vec3 = [0.06, 0.055, 0.056];
const COAT_TICK: Vec3 = [0.36, 0.35, 0.345];

function writeCoatColor(out: FurSample, whiteness: number, speckle: number, warmth: number): void {
  const w = clamp01(whiteness);
  const s = clamp01(speckle) * w;
  for (let c = 0; c < 3; c++) {
    const white = mix(COAT_WHITE[c], COAT_CREAM[c], warmth);
    const base = mix(COAT_BLACK[c], white, w);
    const value = mix(base, COAT_TICK[c], s);
    if (c === 0) out.r = value;
    else if (c === 1) out.g = value;
    else out.b = value;
  }
}

function writeComb(out: FurSample, x: number, y: number, z: number, cx: number, cy: number, cz: number, wildness: number): void {
  const f = 70;
  out.combX = cx + fbmSigned(x * f + 5.1, y * f, z * f) * wildness;
  out.combY = cy + fbmSigned(x * f, y * f + 9.7, z * f) * wildness;
  out.combZ = cz + fbmSigned(x * f, y * f, z * f + 2.3) * wildness;
}

/** 0 = no change, 1 = fully black; soft, noise-ragged ellipsoid patch. */
function patch(x: number, y: number, z: number, c: Vec3, r: Vec3, raggedness: number): number {
  const jitter = fbmSigned(x * 60 + 3.3, y * 60, z * 60) * raggedness;
  return smoothstep(1.1, 0.9, ellipsoidRadius(x, y, z, c, r) + jitter);
}

// ---------------------------------------------------------------------------
// Harness strap (flat webbing ribbon hugging the body surface)
// ---------------------------------------------------------------------------
interface StrapSample {
  origin: Vec3;
  direction: Vec3;
}

function castToSurface(sdf: Sdf, origin: Vec3, direction: Vec3): THREE.Vector3 {
  const len = Math.hypot(direction[0], direction[1], direction[2]);
  const dx = direction[0] / len, dy = direction[1] / len, dz = direction[2] / len;
  let lo = 0;
  let hi = 0.25;
  for (let t = 0; t < 0.25; t += 0.002) {
    if (sdf(origin[0] + dx * t, origin[1] + dy * t, origin[2] + dz * t) > 0) {
      hi = t;
      break;
    }
    lo = t;
  }
  for (let it = 0; it < 14; it++) {
    const mid = (lo + hi) * 0.5;
    if (sdf(origin[0] + dx * mid, origin[1] + dy * mid, origin[2] + dz * mid) > 0) hi = mid;
    else lo = mid;
  }
  const t = (lo + hi) * 0.5;
  return new THREE.Vector3(origin[0] + dx * t, origin[1] + dy * t, origin[2] + dz * t);
}

function strapPath(sdf: Sdf, samples: StrapSample[], closed: boolean): THREE.Vector3[] {
  let points = samples.map((s) => castToSurface(sdf, s.origin, s.direction));
  // Webbing bridges concave dips instead of following them: smooth, then push back outside.
  const grad: Vec3 = [0, 0, 0];
  for (let pass = 0; pass < 4; pass++) {
    points = points.map((p, i) => {
      if (!closed && (i === 0 || i === points.length - 1)) return p.clone();
      const prev = points[(i - 1 + points.length) % points.length];
      const next = points[(i + 1) % points.length];
      return p.clone().multiplyScalar(0.5).addScaledVector(prev, 0.25).addScaledVector(next, 0.25);
    });
    for (const p of points) {
      const d = sdf(p.x, p.y, p.z);
      if (d < 0) {
        sdfGradient(sdf, p.x, p.y, p.z, 0.001, grad);
        p.x -= d * grad[0];
        p.y -= d * grad[1];
        p.z -= d * grad[2];
      }
    }
  }
  return points;
}

function strapRibbon(sdf: Sdf, points: THREE.Vector3[], closed: boolean, width: number, lift: number, thickness: number): THREE.BufferGeometry {
  const count = points.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const grad: Vec3 = [0, 0, 0];
  const n = new THREE.Vector3();
  const t = new THREE.Vector3();
  const b = new THREE.Vector3();
  let arc = 0;
  const ringCount = closed ? count + 1 : count;
  for (let r = 0; r < ringCount; r++) {
    const i = r % count;
    const p = points[i];
    const prev = closed ? points[(i - 1 + count) % count] : points[Math.max(i - 1, 0)];
    const next = closed ? points[(i + 1) % count] : points[Math.min(i + 1, count - 1)];
    if (r > 0) arc += p.distanceTo(points[(r - 1) % count]);
    t.subVectors(next, prev).normalize();
    sdfGradient(sdf, p.x, p.y, p.z, 0.001, grad);
    n.set(grad[0], grad[1], grad[2]);
    b.crossVectors(n, t).normalize();
    n.crossVectors(t, b).normalize();
    const u = arc / 0.05;
    // Profile: inner-left, outer-left, outer-right, inner-right
    const profile: Array<[number, number, number]> = [
      [-0.5, lift, 0],
      [-0.5, lift + thickness, 0.15],
      [0.5, lift + thickness, 0.85],
      [0.5, lift, 1],
    ];
    for (const [side, up, v] of profile) {
      positions.push(p.x + b.x * side * width + n.x * up, p.y + b.y * side * width + n.y * up, p.z + b.z * side * width + n.z * up);
      uvs.push(u, v);
    }
  }
  for (let r = 0; r < ringCount - 1; r++) {
    for (let f = 0; f < 3; f++) {
      const a = r * 4 + f;
      const c = (r + 1) * 4 + f;
      indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createHarnessTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1a2645';
    ctx.fillRect(0, 0, 128, 32);
    // Small muted light-blue print like the harness in IMG_3781
    for (let i = 0; i < 16; i++) {
      const x = i * 8 + 4;
      const y = i % 2 === 0 ? 11 : 21;
      ctx.fillStyle = i % 4 === 0 ? '#8ea2c9' : '#4c6497';
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2f4372';
      ctx.fillRect(x - 1, 31 - y - 1, 2, 2);
    }
    // Stitched edges
    ctx.fillStyle = '#2c3d66';
    ctx.fillRect(0, 2, 128, 2);
    ctx.fillRect(0, 28, 128, 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// ---------------------------------------------------------------------------
// Dog anatomy (meters)
// ---------------------------------------------------------------------------
// Body frame: origin on the step under the dog, sitting upright.
const NECK_TOP: Vec3 = [0, 0.283, 0.036]; // head pivot in body space
const HEAD_SCALE = 1.16;
const TAIL_ROOT: Vec3 = [0, 0.07, -0.152]; // tail pivot in body space
// Head frame: origin at NECK_TOP.
const EYE_CENTER: Vec3 = [0.0248, 0.0415, 0.0376];
const EYE_RADIUS = 0.009;
const NOSE_CENTER: Vec3 = [0, 0.0245, 0.104];
const EAR_ROOT: Vec3 = [0.043, 0.066, -0.012];

function bodySdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = sdEllipsoid(x, y, z, [0, 0.185, 0.03], [0.058, 0.076, 0.058]); // chest
  d = smin(d, sdRoundCone(x, y, z, [0, 0.2, 0.0], [0, 0.088, -0.092], 0.058, 0.062), 0.03); // trunk
  d = smin(d, sdEllipsoid(x, y, z, [0, 0.068, -0.098], [0.068, 0.064, 0.066]), 0.03); // rump
  d = smin(d, sdRoundCone(x, y, z, [0, 0.215, 0.018], [0, 0.315, 0.04], 0.049, 0.037), 0.03); // neck
  // Front legs
  let leg = sdRoundCone(ax, y, z, [0.036, 0.175, 0.03], [0.04, 0.112, 0.044], 0.027, 0.019);
  leg = smin(leg, sdRoundCone(ax, y, z, [0.04, 0.112, 0.046], [0.041, 0.03, 0.06], 0.018, 0.0135), 0.012);
  let paw = sdEllipsoid(ax, y, z, [0.041, 0.014, 0.07], [0.019, 0.014, 0.024]);
  for (let t = 0; t < 4; t++) {
    const tx = 0.041 + (t - 1.5) * 0.0082;
    const tz = 0.086 - Math.abs(t - 1.5) * 0.004;
    paw = smin(paw, sdSphere(ax, y, z, [tx, 0.008, tz], 0.0072), 0.004);
  }
  leg = smin(leg, paw, 0.012);
  d = smin(d, leg, 0.02);
  // Folded hind legs: thigh, shin, flat metatarsus and paw tucked forward beside the front paws
  let hind = sdRoundCone(ax, y, z, [0.048, 0.096, -0.1], [0.062, 0.046, -0.022], 0.05, 0.033);
  hind = smin(hind, sdRoundCone(ax, y, z, [0.064, 0.046, -0.024], [0.062, 0.022, -0.112], 0.02, 0.015), 0.015);
  hind = smin(hind, sdRoundCone(ax, y, z, [0.062, 0.016, -0.112], [0.071, 0.014, 0.004], 0.014, 0.013), 0.012);
  let hindPaw = sdEllipsoid(ax, y, z, [0.072, 0.013, 0.012], [0.018, 0.013, 0.024]);
  for (let t = 0; t < 4; t++) {
    const tx = 0.072 + (t - 1.5) * 0.0078;
    const tz = 0.027 - Math.abs(t - 1.5) * 0.004;
    hindPaw = smin(hindPaw, sdSphere(ax, y, z, [tx, 0.0075, tz], 0.0068), 0.004);
  }
  hind = smin(hind, hindPaw, 0.012);
  d = smin(d, hind, 0.025);
  // Sitting on the step: flatten the underside
  return smax(d, -y + 0.002, 0.006);
}

function headSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = sdEllipsoid(x, y, z, [0, 0.04, -0.005], [0.047, 0.042, 0.052]); // cranium
  d = smin(d, sdEllipsoid(x, y, z, [0, 0.004, -0.022], [0.036, 0.036, 0.036]), 0.02); // upper neck
  d = smin(d, sdRoundCone(x, y, z, [0, 0.027, 0.034], [0, 0.02, 0.088], 0.026, 0.018), 0.02); // muzzle
  d = smin(d, sdSphere(ax, y, z, [0.014, 0.008, 0.076], 0.018), 0.012); // whisker pads
  d = smin(d, sdRoundCone(x, y, z, [0, -0.008, 0.02], [0, -0.002, 0.08], 0.02, 0.011), 0.015); // lower jaw
  d = smin(d, sdEllipsoid(ax, y, z, [0.032, 0.012, 0.016], [0.022, 0.025, 0.028]), 0.02); // cheeks
  d = smin(d, sdEllipsoid(ax, y, z, [0.022, 0.056, 0.038], [0.016, 0.01, 0.014]), 0.012); // brow ridges
  // Eye sockets
  d = smax(d, -sdSphere(ax, y, z, [EYE_CENTER[0] + 0.0012, EYE_CENTER[1], EYE_CENTER[2] + 0.0022], 0.0104), 0.004);
  // Upper and lower lids hug the eyeball so it reads as an almond, not a marble
  d = smin(d, sdEllipsoid(ax, y, z, [EYE_CENTER[0] + 0.0012, EYE_CENTER[1] + 0.0078, EYE_CENTER[2] + 0.0045], [0.0105, 0.0038, 0.0068]), 0.003);
  d = smin(d, sdEllipsoid(ax, y, z, [EYE_CENTER[0] + 0.0012, EYE_CENTER[1] - 0.0084, EYE_CENTER[2] + 0.0035], [0.0098, 0.003, 0.0062]), 0.003);
  return d;
}

function earSdf(side: number): Sdf {
  return (x, y, z) => {
    const sx = x * side;
    let d = sdEllipsoid(sx, y, z, [0.007, -0.015, 0.0], [0.008, 0.02, 0.015]);
    d = smin(d, sdEllipsoid(sx, y, z, [0.01, -0.041, 0.005], [0.0072, 0.027, 0.021]), 0.014);
    return d;
  };
}

// Tail drops off the rump and curls forward along the step beside the left hind leg
const TAIL_POINTS: Vec3[] = [
  [0, 0, 0],
  [0.03, -0.03, -0.028],
  [0.07, -0.057, -0.023],
  [0.105, -0.059, 0.012],
  [0.118, -0.059, 0.062],
  [0.122, -0.059, 0.104],
];
const TAIL_RADII = [0.016, 0.014, 0.012, 0.011, 0.0095, 0.008];

function tailSdf(x: number, y: number, z: number): number {
  let d = 1;
  for (let i = 0; i < TAIL_POINTS.length - 1; i++) {
    d = smin(d, sdRoundCone(x, y, z, TAIL_POINTS[i], TAIL_POINTS[i + 1], TAIL_RADII[i], TAIL_RADII[i + 1]), 0.01);
  }
  return d;
}

function noseSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const c = NOSE_CENTER;
  let d = sdEllipsoid(x, y, z, c, [0.0122, 0.0088, 0.0092]);
  d = smin(d, sdEllipsoid(x, y, z, [c[0], c[1] + 0.0028, c[2] - 0.004], [0.0112, 0.0072, 0.0098]), 0.004);
  // Nostrils and the philtrum groove
  d = smax(d, -sdEllipsoid(ax, y, z, [0.0062, c[1] - 0.0025, c[2] + 0.0105], [0.0034, 0.0024, 0.004]), 0.0015);
  d = smax(d, -sdRoundCone(x, y, z, [0, c[1] - 0.004, c[2] + 0.011], [0, c[1] - 0.012, c[2] + 0.006], 0.0011, 0.0011), 0.001);
  return d;
}

// ---------------------------------------------------------------------------
// Coat bakes
// ---------------------------------------------------------------------------
function createBodyBake(strapPoints: THREE.Vector3[]): FurBake {
  return (x, y, z, _nx, _ny, nz, out) => {
    // Black saddle over the back-left haunch (dog's left = +X) and the back of the neck
    let dark = patch(x, y, z, [0.03, 0.165, -0.085], [0.068, 0.068, 0.072], 0.22);
    dark = Math.max(dark, patch(x, y, z, [0.04, 0.215, -0.03], [0.045, 0.045, 0.05], 0.25));
    dark = Math.max(dark, patch(x, y, z, [0.088, 0.09, -0.085], [0.035, 0.05, 0.055], 0.25));
    dark = Math.max(dark, patch(x, y, z, [0, 0.3, -0.018], [0.05, 0.05, 0.036], 0.2));
    // Ticking: heavier on legs and flanks, light on the chest bib
    const chestBib = gaussian(x, y, z, [0, 0.19, 0.08], 0.05);
    const tickDensity = clamp01(0.85 - chestBib * 0.6 + smoothstep(0.14, 0.05, y) * 0.3);
    const speckle = ticking(x, y, z, 0.0075, 0.3 * tickDensity, 0.0012, 0.0026) * 0.8;
    const warmth = clamp01(0.35 + fbmSigned(x * 30, y * 30, z * 30) * 0.35 + smoothstep(0.06, 0.0, y) * 0.3);
    writeCoatColor(out, 1 - dark, speckle, warmth);
    const edge = dark * (1 - dark) * 4;
    out.tick = 0.04 * dark + 0.01 + 0.015 * tickDensity * (1 - dark) + 0.3 * edge;

    // Wire coat length: long chest bib and neck ruff, short legs and paws
    let len = 0.0108;
    len += chestBib * 0.007;
    len += gaussian(x, y, z, [0, 0.27, 0.02], 0.04) * 0.004;
    len *= mix(1, 0.62, smoothstep(0.15, 0.07, y) * smoothstep(-0.03, 0.03, z + Math.abs(x) * 0.2));
    len *= mix(1, 0.35, smoothstep(0.03, 0.012, y));
    len *= 0.75 + 0.5 * valueNoise3(x * 120, y * 120, z * 120);
    // Fur pressed flat under the harness webbing
    let strapDist = 1;
    for (const p of strapPoints) {
      const d2 = (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2;
      if (d2 < strapDist) strapDist = d2;
    }
    len *= mix(0.15, 1, smoothstep(0.009, 0.016, Math.sqrt(strapDist)));
    out.length = len;

    // Comb: down the legs and chest, back toward the tail along the top line
    const back = smoothstep(0.0, -0.06, z) * smoothstep(0.08, 0.16, y);
    writeComb(out, x, y, z, 0, -1, -0.5 * back + 0.15 * Math.max(nz, 0), 0.75);
  };
}

function createHeadBake(): FurBake {
  return (x, y, z, _nx, _ny, _nz, out) => {
    const ax = Math.abs(x);
    // White muzzle, chin, throat and a narrow blaze up the forehead; black elsewhere
    let white = patch(x, y, z, [0, 0.004, 0.08], [0.042, 0.034, 0.062], 0.18);
    white = Math.max(white, patch(x, y, z, [0, -0.02, 0.03], [0.036, 0.024, 0.062], 0.18));
    white = Math.max(white, smoothstep(-0.006, -0.02, y) * smoothstep(-0.04, -0.01, z));
    const blazeHalfWidth = 0.0024 + Math.max(0, 0.042 - y) * 0.3 + fbmSigned(x * 90, y * 90, z * 90) * 0.0012;
    const blaze =
      smoothstep(blazeHalfWidth + 0.0015, blazeHalfWidth - 0.0015, ax) *
      smoothstep(0.084, 0.07, y) *
      smoothstep(-0.004, 0.012, z);
    white = Math.max(white, blaze);
    const muzzleSpeckle = ticking(x, y, z, 0.005, 0.16, 0.0008, 0.0015) * smoothstep(0.0, 0.02, y);
    writeCoatColor(out, white, muzzleSpeckle * 0.7, 0.25 + 0.2 * smoothstep(0.0, -0.02, y));
    const edge = white * (1 - white) * 4;
    out.tick = 0.035 + 0.3 * edge + 0.02 * white;

    // Length: scruffy brows, cheeks and beard; short on the muzzle top; bare around eyes/nose
    let len = 0.0115;
    len += gaussian(ax, y, z, [0.022, 0.06, 0.043], 0.012) * 0.012; // eyebrow tufts
    len += gaussian(ax, y, z, [0.042, 0.0, 0.03], 0.018) * 0.009; // cheeks
    len += gaussian(x, y, z, [0, -0.02, 0.064], 0.02) * 0.011; // beard
    len += gaussian(ax, y, z, [0.016, 0.0, 0.082], 0.012) * 0.006; // whisker pads
    len += gaussian(x, y, z, [0, 0.085, -0.005], 0.03) * 0.006; // scruffy crown
    len *= mix(1, 0.55, smoothstep(0.016, 0.028, y) * smoothstep(0.055, 0.075, z)); // muzzle bridge
    const eyeDist = Math.hypot(ax - EYE_CENTER[0], y - EYE_CENTER[1], z - EYE_CENTER[2]);
    len *= smoothstep(0.0118, 0.021, eyeDist);
    const noseDist = Math.hypot(x - NOSE_CENTER[0], y - NOSE_CENTER[1], z - NOSE_CENTER[2]);
    len *= smoothstep(0.014, 0.03, noseDist);
    len *= 0.75 + 0.5 * valueNoise3(x * 140, y * 140, z * 140);
    out.length = len;

    // Comb: back over the skull from the nose, brows up-and-forward, beard and cheeks down
    const brow = gaussian(ax, y, z, [0.022, 0.06, 0.045], 0.012);
    const lower = smoothstep(0.022, 0.0, y);
    const side = Math.sign(x);
    let cx = side * 0.3 * lower;
    let cy = mix(0.15, -1.0, lower);
    let cz = mix(-1.0, 0.25, lower);
    cx = mix(cx, side * 0.35, brow);
    cy = mix(cy, 0.9, brow);
    cz = mix(cz, 0.7, brow);
    writeComb(out, x, y, z, cx, cy, cz, 0.6);
  };
}

function createEarBake(side: number): FurBake {
  return (x, y, z, _nx, _ny, _nz, out) => {
    const tipBrown = smoothstep(-0.05, -0.08, y) * 0.12;
    out.r = mix(COAT_BLACK[0], 0.24, tipBrown);
    out.g = mix(COAT_BLACK[1], 0.2, tipBrown);
    out.b = mix(COAT_BLACK[2], 0.17, tipBrown);
    out.tick = 0.04;
    let len = mix(0.012, 0.02, smoothstep(-0.01, -0.065, y));
    len *= 0.75 + 0.5 * valueNoise3(x * 120 + side * 7, y * 120, z * 120);
    out.length = len;
    writeComb(out, x, y, z, side * 0.15, -1, 0.1, 0.55);
  };
}

function createTailBake(): FurBake {
  return (x, y, z, _nx, _ny, _nz, out) => {
    const root = Math.hypot(x, y, z);
    const dark = smoothstep(0.05, 0.03, root + fbmSigned(x * 60, y * 60, z * 60) * 0.008);
    const speckle = ticking(x, y, z, 0.007, 0.4, 0.0011, 0.0026) * 0.8;
    writeCoatColor(out, 1 - dark, speckle, 0.3);
    out.tick = 0.08 + 0.25 * dark * (1 - dark) * 4;
    out.length = 0.016 * (0.75 + 0.5 * valueNoise3(x * 120, y * 120, z * 120));
    // Comb toward the tip: direction of the nearest tail segment
    let best = Infinity;
    let dir: Vec3 = [0, -1, 0];
    for (let i = 0; i < TAIL_POINTS.length - 1; i++) {
      const a = TAIL_POINTS[i];
      const b = TAIL_POINTS[i + 1];
      const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const d = Math.hypot(x - mid[0], y - mid[1], z - mid[2]);
      if (d < best) {
        best = d;
        dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      }
    }
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    writeComb(out, x, y, z, dir[0] / l, dir[1] / l, dir[2] / l, 0.5);
  };
}

// ---------------------------------------------------------------------------
// Dog assembly
// ---------------------------------------------------------------------------
export function createDog(): DogController {
  const root = new THREE.Group();
  root.name = 'CorgiBeaglePup';

  // Position presets: on the top gray step (IMG_3781.heic) vs stepped politely onto the brick walkway
  const stepPos = new THREE.Vector3(SHED.steps.centerX - 0.04, SHED.steps.topY, SHED.halfD + 0.16);
  const asidePos = new THREE.Vector3(0.68, SHED.brickTopY, SHED.halfD + 0.44);
  root.position.copy(stepPos);

  const furTime = { value: 0 };
  const skinMaterial = createFurSkinMaterial();
  const shellMaterial = createFurShellMaterial(furTime);

  // Body turned a little to its right (our left) like the photo; the head turns back to camera
  const BODY_YAW = -0.3;
  const HEAD_YAW = 0.45;

  const bodyRig = new THREE.Group();
  bodyRig.rotation.y = BODY_YAW;
  bodyRig.position.z = 0.045; // keeps the rump clear of the door trim; front paws reach the nosing
  root.add(bodyRig);

  // --- TORSO + LEGS (breathes) ---
  const torso = new THREE.Group();
  bodyRig.add(torso);

  // Harness straps: neck loop and girth loop behind the front legs
  const neckLoop: StrapSample[] = [];
  const girthLoop: StrapSample[] = [];
  const neckAxis = new THREE.Vector3(0, 1, 0.5).normalize();
  const girthAxis = new THREE.Vector3(0, 0.5, 0.87).normalize();
  const sideways = new THREE.Vector3(1, 0, 0);
  const neckV = new THREE.Vector3().crossVectors(neckAxis, sideways).normalize();
  const girthV = new THREE.Vector3().crossVectors(girthAxis, sideways).normalize();
  const loopSamples = 72;
  for (let i = 0; i < loopSamples; i++) {
    const a = (i / loopSamples) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    neckLoop.push({
      origin: [0, 0.258, 0.022],
      direction: [c * sideways.x + s * neckV.x, c * sideways.y + s * neckV.y, c * sideways.z + s * neckV.z],
    });
    girthLoop.push({
      origin: [0, 0.18, -0.05],
      direction: [c * sideways.x + s * girthV.x, c * sideways.y + s * girthV.y, c * sideways.z + s * girthV.z],
    });
  }
  const neckPoints = strapPath(bodySdf, neckLoop, true);
  const girthPoints = strapPath(bodySdf, girthLoop, true);

  const bodyGeometry = polygonizeFur(
    bodySdf,
    [-0.12, -0.004, -0.185],
    [0.12, 0.335, 0.115],
    0.004,
    createBodyBake([...neckPoints, ...girthPoints])
  );
  createFurredPart('DogBody', bodyGeometry, skinMaterial, shellMaterial, torso);

  const harnessMaterial = new THREE.MeshStandardMaterial({
    map: createHarnessTexture(),
    roughness: 0.78,
    metalness: 0.0,
  });
  for (const [points, closed] of [
    [neckPoints, true],
    [girthPoints, true],
  ] as Array<[THREE.Vector3[], boolean]>) {
    const strap = new THREE.Mesh(strapRibbon(bodySdf, points, closed, 0.017, 0.0035, 0.0028), harnessMaterial);
    strap.name = 'DogHarnessStrap';
    torso.add(strap);
  }

  // Copper-pink ID tag hanging from a D-ring at the front of the neck strap
  let tagAnchor = neckPoints[0];
  for (const p of neckPoints) if (p.z + p.y * -0.3 > tagAnchor.z + tagAnchor.y * -0.3) tagAnchor = p;
  const tagPivot = new THREE.Group();
  tagPivot.position.copy(tagAnchor).add(new THREE.Vector3(0.004, -0.004, 0.008));
  torso.add(tagPivot);
  // The tag rests on top of the chest bib fur just below the ring
  const chestUnderTag = castToSurface(bodySdf, [0.004, tagPivot.position.y - 0.022, 0], [0, 0, 1]);
  const tagRestZ = chestUnderTag.z + 0.013 - tagPivot.position.z;
  const ringMaterial = new THREE.MeshStandardMaterial({ color: 0xb8b8bc, roughness: 0.3, metalness: 1.0 });
  const dRing = new THREE.Mesh(new THREE.TorusGeometry(0.0052, 0.0011, 8, 20), ringMaterial);
  dRing.position.set(0, -0.004, 0);
  tagPivot.add(dRing);
  const tagMaterial = new THREE.MeshStandardMaterial({ color: 0xdc9c86, roughness: 0.26, metalness: 0.9 });
  const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.002, 28), tagMaterial);
  tag.rotation.x = Math.PI / 2 - Math.atan2(tagRestZ, 0.019);
  tag.position.set(0, -0.019, tagRestZ);
  tagPivot.add(tag);

  // --- TAIL ---
  const tailPivot = new THREE.Group();
  tailPivot.position.set(TAIL_ROOT[0], TAIL_ROOT[1], TAIL_ROOT[2]);
  bodyRig.add(tailPivot);
  const tailGeometry = polygonizeFur(tailSdf, [-0.03, -0.08, -0.06], [0.15, 0.025, 0.13], 0.003, createTailBake());
  createFurredPart('DogTail', tailGeometry, skinMaterial, shellMaterial, tailPivot);

  // --- HEAD ---
  const headPivot = new THREE.Group();
  headPivot.position.set(NECK_TOP[0], NECK_TOP[1], NECK_TOP[2]);
  bodyRig.add(headPivot);
  // Head modelled in its own unit frame, scaled up to the photo's big-headed proportions
  const headModel = new THREE.Group();
  headModel.scale.setScalar(HEAD_SCALE);
  headPivot.add(headModel);
  const headGeometry = polygonizeFur(headSdf, [-0.075, -0.045, -0.065], [0.075, 0.09, 0.12], 0.0025, createHeadBake());
  createFurredPart('DogHead', headGeometry, skinMaterial, shellMaterial, headModel);

  // Glossy dark-brown eyes: vertex-coloured pupil/iris, clearcoat for the wet catchlight
  const eyeGeometry = new THREE.SphereGeometry(EYE_RADIUS, 28, 20);
  {
    const pos = eyeGeometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      // SphereGeometry poles are on Y; the eye looks down +Z, so measure angle from +Z.
      const fz = pos.getZ(i) / EYE_RADIUS;
      const angle = Math.acos(THREE.MathUtils.clamp(fz, -1, 1));
      const pupil = smoothstep(0.42, 0.36, angle);
      const iris = smoothstep(0.78, 0.7, angle);
      const r = mix(mix(0.03, 0.2, iris), 0.015, pupil);
      const g = mix(mix(0.025, 0.11, iris), 0.012, pupil);
      const b = mix(mix(0.022, 0.055, iris), 0.012, pupil);
      colors[i * 3] = srgbToLinear(r);
      colors[i * 3 + 1] = srgbToLinear(g);
      colors[i * 3 + 2] = srgbToLinear(b);
    }
    eyeGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  const eyeMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
  });
  const catchlightGeometry = new THREE.SphereGeometry(EYE_RADIUS * 0.16, 10, 8);
  const catchlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x8a8f96,
    roughness: 0.2,
  });
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eye.name = 'DogEye';
    eye.position.set(side * EYE_CENTER[0], EYE_CENTER[1], EYE_CENTER[2]);
    eye.rotation.y = side * 0.32;
    eye.rotation.x = -0.05;
    headModel.add(eye);
    // Tiny soft catchlight on the upper outer cornea (the sky IBL alone is too diffuse)
    const catchlight = new THREE.Mesh(catchlightGeometry, catchlightMaterial);
    catchlight.position.set(0.004, 0.0042, 0.0076).normalize().multiplyScalar(EYE_RADIUS * 1.0);
    eye.add(catchlight);
  }

  // Leathery black nose
  const noseGeometry = polygonizePlain(noseSdf, [-0.02, 0.008, 0.088], [0.02, 0.04, 0.12], 0.0012);
  const noseMaterial = new THREE.MeshStandardMaterial({ color: 0x141213, roughness: 0.45, metalness: 0 });
  noseMaterial.onBeforeCompile = (shader) => {
    // Pebbled leather: perturb the shading normal with a fine cellular-ish bump
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNoseLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNoseLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNoseLocal;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec3 q = vNoseLocal * 2600.0;
  vec3 bump = vec3(sin(q.x + 1.7 * sin(q.y)), sin(q.y + 1.3 * sin(q.z)), sin(q.z + 1.9 * sin(q.x)));
  normal = normalize(normal + bump * 0.12);
}`
      );
  };
  noseMaterial.customProgramCacheKey = () => 'tj-dog-nose';
  const nose = new THREE.Mesh(noseGeometry, noseMaterial);
  nose.name = 'DogNose';
  headModel.add(nose);

  const tongueMaterial = new THREE.MeshStandardMaterial({ color: 0xd9767f, roughness: 0.38 });
  const tongue = new THREE.Mesh(new THREE.CapsuleGeometry(0.0098, 0.024, 6, 12), tongueMaterial);
  tongue.name = 'DogTongue';
  tongue.scale.set(1, 1, 0.4);
  tongue.position.set(0, -0.021, 0.09);
  tongue.rotation.x = 0.35;
  tongue.visible = false;
  headModel.add(tongue);

  // --- EARS (floppy, hang to jaw level) ---
  const earPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2]);
    headModel.add(earPivot);
    const earGeometry = polygonizeFur(
      earSdf(side),
      [-0.03, -0.085, -0.03],
      [0.03, 0.012, 0.04],
      0.002,
      createEarBake(side)
    );
    createFurredPart(side > 0 ? 'DogEarLeft' : 'DogEarRight', earGeometry, skinMaterial, shellMaterial, earPivot);
    earPivots.push(earPivot);
  }
  const [rightEarPivot, leftEarPivot] = earPivots;

  // Lightweight invisible proxy mesh for pointer raycasting (avoids testing 50k+ MC triangles on mousemove)
  const hitProxy = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.45, 0.36),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitProxy.name = 'DogHitProxy';
  hitProxy.position.set(0, 0.225, -0.01);
  hitProxy.userData.noAO = true;
  hitProxy.userData.interactive = 'dog';
  bodyRig.add(hitProxy);

  // Shadows + click tag
  root.traverse((obj) => {
    if (obj === hitProxy) return;
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
    obj.userData.interactive = 'dog';
  });


  // Animation state
  let happyTimer = 0;
  let steppedAside = false;
  let moveProgress = 0; // 0 = on top step, 1 = on brick walkway

  return {
    group: root,
    hitTarget: hitProxy,
    triggerHappy() {
      happyTimer = 3.2;
    },
    setSteppedAside(aside: boolean) {
      steppedAside = aside;
    },
    update(dt: number, elapsed: number) {
      furTime.value = elapsed;

      // Smoothly move between top step and brick walkway when doors open/close
      const targetMove = steppedAside ? 1 : 0;
      const prevMove = moveProgress;
      if (Math.abs(moveProgress - targetMove) > 0.001) {
        moveProgress = THREE.MathUtils.damp(moveProgress, targetMove, 4.5, dt);
      } else {
        moveProgress = targetMove;
      }

      const isMoving = Math.abs(moveProgress - prevMove) > 0.0004;
      const smooth = moveProgress * moveProgress * (3 - 2 * moveProgress);
      root.position.lerpVectors(stepPos, asidePos, smooth);
      // Cute little hop arc while stepping down / hopping back up!
      root.position.y += Math.sin(smooth * Math.PI) * 0.14;
      // Turn slightly back toward the doorway when waiting on the brick walkway
      root.rotation.y = THREE.MathUtils.lerp(0.05, -0.45, smooth);

      // Excited state decay
      if (happyTimer > 0) happyTimer = Math.max(0, happyTimer - dt);
      const excited = happyTimer > 0 ? Math.min(1, happyTimer * 1.2) : 0;
      tongue.visible = excited > 0.15;

      // Gentle breathing (chest widens slightly)
      const breath = Math.sin(elapsed * 2.6) * 0.012;
      torso.scale.set(1 + breath, 1, 1 + breath * 0.8);

      // Happy bounce when clicked
      const bounce = excited > 0 ? Math.abs(Math.sin(elapsed * 12)) * 0.03 * excited : 0;
      bodyRig.position.y = bounce;

      // Tail wag: sweeps along the step (gentle idle wag, fast when excited or moving)
      const wagSpeed = excited > 0 || isMoving ? 15.0 : 5.0;
      const wagAmp = excited > 0 ? 0.5 * excited : isMoving ? 0.35 : Math.max(0, Math.sin(elapsed * 0.65)) * 0.25;
      // One-sided swish: the curled tail sweeps out away from the hind leg and back
      tailPivot.rotation.y = (0.5 + 0.5 * Math.sin(elapsed * wagSpeed)) * wagAmp - 0.03;
      tailPivot.rotation.x = -0.12 * excited;

      // Curious head tilt & subtle look-around
      const idleTilt = Math.sin(elapsed * 0.55) * 0.09;
      const idleYaw = Math.sin(elapsed * 0.38) * 0.14;
      headPivot.rotation.z = excited > 0 ? 0.22 * excited : idleTilt;
      headPivot.rotation.y = HEAD_YAW + (excited > 0 ? Math.sin(elapsed * 5) * 0.12 * excited : idleYaw);
      headPivot.rotation.x = excited > 0 ? -0.14 * excited : Math.sin(elapsed * 0.9) * 0.04;

      // Ear bob (ears swing outward a touch with each bounce)
      const earBob = bounce * 3.5 + Math.sin(elapsed * 2.6) * 0.025;
      leftEarPivot.rotation.z = 0.1 + earBob;
      rightEarPivot.rotation.z = -0.1 - earBob;

      // ID tag swings out from the chest with the bounce
      tagPivot.rotation.x = -Math.abs(Math.sin(elapsed * 7.0)) * 0.3 * excited;
    },
  };
}
