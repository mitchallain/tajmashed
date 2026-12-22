// Small scalar helpers shared by the dog modules (pure; imported with `.ts` extensions so
// `node --test` can load them directly).
//
// Note: `smoothstep(e0, e1, x)` takes the edges first, GLSL-style. THREE.MathUtils.smoothstep
// takes `(x, min, max)`, so the two are not interchangeable.

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Wraps an angle into [-π, π). */
export function wrapAngle(a: number): number {
  return a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));
}
