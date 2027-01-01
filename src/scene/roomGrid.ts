// Shared by scripts/room-light/bake.mjs and the renderer. The two grids cover the same box,
// including both endpoints, with x moving fastest. Unreachable cells above the roof are padded.
export const FINE = { nx: 17, ny: 14, nz: 14 };
export const COARSE = { nx: 9, ny: 8, nz: 7 };
export const MIN = [-1.90, 0.40, -1.56];
export const MAX = [1.90, 3.50, 1.60];
export const SUN_K = [0, 0.25, 0.5, 0.764, 1];
export const SUN_S = [[0, 0], [0, 1], [1, 0]]; // spring, fall
export const SUNS = SUN_S.length * SUN_K.length;
export const FINE_SIZE = FINE.nx * FINE.ny * FINE.nz;
export const COARSE_SIZE = COARSE.nx * COARSE.ny * COARSE.nz;

// Each light contributes 12 coefficients per point: constant RGB, then x, y and z RGB.
// Both door positions, for sky / ground / bulb first, then both positions for the suns.
export const SUN_OFFSET = 2 * FINE_SIZE * 3 * 12;
export const BAKE_SIZE = SUN_OFFSET + 2 * COARSE_SIZE * SUNS * 12;

export function centre(g: typeof FINE, x: number, y: number, z: number): number[] {
  return [
    MIN[0] + (MAX[0] - MIN[0]) * x / (g.nx - 1),
    MIN[1] + (MAX[1] - MIN[1]) * y / (g.ny - 1),
    MIN[2] + (MAX[2] - MIN[2]) * z / (g.nz - 1),
  ];
}

// Store the constant in sqrt space and the three signed moments relative to it. Each moment
// is at most twice the constant (twice the mean direction, weighted by incident radiance).
export function packBake(data: Float32Array): Uint8Array {
  if (data.length !== BAKE_SIZE) throw Error('Wrong room bake size');
  const packed = new Uint8Array(BAKE_SIZE);
  for (let i = 0; i < data.length; i += 12) {
    for (let c = i; c < i + 3; c++) {
      const a = data[c];
      const scale = i < SUN_OFFSET ? 1 : 0.25;
      if (!(a >= 0 && a <= scale)) throw Error(`Room light out of range: ${a} at ${c}`);
      packed[c] = Math.round(255 * Math.sqrt(a / scale));
      for (let j = c + 3; j < i + 12; j += 3) packed[j] = 128 + (a ? Math.round(63.5 * data[j] / a) : 0);
    }
  }
  return packed;
}

export function unpackBake(packed: Uint8Array): Float32Array {
  if (packed.length !== BAKE_SIZE) throw Error('Wrong room bake size');
  const data = new Float32Array(BAKE_SIZE);
  for (let i = 0; i < data.length; i += 12) {
    for (let c = i; c < i + 3; c++) {
      const a = (packed[c] / 255) ** 2 * (i < SUN_OFFSET ? 1 : 0.25);
      data[c] = a;
      for (let j = c + 3; j < i + 12; j += 3) data[j] = a * (packed[j] - 128) / 63.5;
    }
  }
  return data;
}
