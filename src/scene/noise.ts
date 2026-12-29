import * as THREE from 'three';

// Shared deterministic randomness + noise (JS for placement, GLSL for shading).
// The GLSL and JS value-noise share the same lattice hash so CPU placement
// (e.g. grass density) lines up with GPU colouring.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniforms shared by every wind-animated / sun-aware vegetation shader. */
export const ENV_UNIFORMS = {
  uTime: { value: 0 },
  /** Global wind-strength scale for grass and foliage sway; nothing in the app changes it (constant 1), kept as a hook for tuning/profiling. */
  uWind: { value: 1 },
  uSunDir: { value: new THREE.Vector3(-0.6, 0.6, 0.5).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
  /** Christmas mode's snow cover 0..1 (the grass sinks into it); 0 = no snow. */
  uSnow: { value: 0 },
  /** Time of year: x = spring, y = fall, 0..1 each; both 0 = winter (see season.ts). */
  uSeason: { value: new THREE.Vector2() },
};

const fract = (x: number): number => x - Math.floor(x);

/** Dave Hoskins' hash12, mirrored in GLSL below. */
function hash12(x: number, y: number): number {
  let p3x = fract(x * 0.1031);
  let p3y = fract(y * 0.1031);
  let p3z = fract(x * 0.1031);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d;
  p3y += d;
  p3z += d;
  return fract((p3x + p3y) * p3z);
}

/** Value noise in [0, 1], the JS twin of GLSL `tjNoise` (same lattice hash). */
export function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash12(ix, iy);
  const b = hash12(ix + 1, iy);
  const c = hash12(ix, iy + 1);
  const d = hash12(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2(x: number, y: number, octaves = 4): number {
  let a = 0.5;
  let s = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * valueNoise2(x, y);
    const nx = x * 2.03 + 1.7;
    const ny = y * 2.03 + 9.2;
    x = nx;
    y = ny;
    a *= 0.5;
  }
  return s;
}

export const GLSL_NOISE = /* glsl */ `
float tjHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float tjNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = tjHash12(i);
  float b = tjHash12(i + vec2(1.0, 0.0));
  float c = tjHash12(i + vec2(0.0, 1.0));
  float d = tjHash12(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float tjFbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * tjNoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

// Time of year (x = spring, y = fall): the same lawn greened up, its patches kept as light and dark
uniform vec2 uSeason;
vec3 tjSeasonGrass(vec3 c) {
  if (uSeason.x + uSeason.y <= 0.0) return c;
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  c = mix(c, vec3(0.78, 1.19, 0.4) * (0.08 + 0.38 * l), uSeason.x * 0.85);
  return mix(c, vec3(0.86, 1.14, 0.32) * (0.08 + 0.42 * l), uSeason.y * 0.72);
}

// Dormant winter lawn (IMG_3781): patchy olive green and straw, slightly
// darker/greener in the low spots, warmer straw where it's thin.
vec3 tjLawnAlbedo(vec2 xz) {
  float big = tjFbm(xz * 0.21 + vec2(3.1, 7.7));
  float mid = tjFbm(xz * 0.9 + vec2(11.0, 2.0));
  float fine = tjNoise(xz * 6.5);
  vec3 straw = vec3(0.40, 0.31, 0.16);
  vec3 paleStraw = vec3(0.50, 0.41, 0.24);
  vec3 olive = vec3(0.20, 0.22, 0.085);
  vec3 deepGreen = vec3(0.12, 0.16, 0.06);
  float greenMask = smoothstep(0.44, 0.7, big * 0.65 + mid * 0.35);
  vec3 c = mix(mix(straw, paleStraw, fine * 0.6), mix(olive, deepGreen, mid), greenMask);
  return tjSeasonGrass(c);
}
`;
