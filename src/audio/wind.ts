import { fbm2 } from '../scene/noise.ts';

// Calm backyard breeze modulation for the wind bed and canopy leaf rustle.
//
// The grass shader uses a fast single-octave ripple (~0.9 cells/s, wide 0.12..0.87 swing) so
// individual blades visibly wave. Driving audio with that curve creates a ~3 s ocean-surf swell
// (10–28 dB surges). Here the air bed and canopy drift slowly on 3-octave fbm, decorrelated in
// space and speed so the low air and high leaves breathe asynchronously over a narrow, peaceful
// dynamic range.

const DIR_LEN = Math.hypot(1, 0.35);
const WIND_DIR_X = 1 / DIR_LEN;
const WIND_DIR_Z = 0.35 / DIR_LEN;

const SPATIAL = 0.06;
const BREEZE_SPEED = 0.08;
const CANOPY_SPEED = 0.11;

export interface WindSample {
  /** Slow air-bed drift in [0, 1]. */
  breeze: number;
  /** Decorrelated tree-canopy drift in [0, 1]. */
  canopy: number;
  /** Target gain for the low-passed pink-noise wind bed. */
  windGain: number;
  /** Target low-pass cutoff (Hz) for the wind bed. */
  windCutoff: number;
  /** Target gain for the band-passed pink-noise leaf rustle (before flutter). */
  leafGain: number;
  /** Target band-pass center frequency (Hz) for the leaf rustle. */
  leafCutoff: number;
}

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** Map 3-octave fbm2's natural range (~0.15..0.75) smoothly onto [0, 1]. */
const normFbm = (raw: number): number => clamp01((raw - 0.15) / 0.6);

/**
 * Sample the calm backyard breeze at listener position `(x, z)` and time `elapsed` (s).
 * `snow` in [0, 1] hushes and dulls the breeze when snow blankets the yard.
 */
export function sampleWind(elapsed: number, x: number, z: number, snow = 0): WindSample {
  const t = Number.isFinite(elapsed) ? elapsed : 0;
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : 0;
  const s = clamp01(Number.isFinite(snow) ? snow : 0);

  const tb = t * BREEZE_SPEED;
  const tc = t * CANOPY_SPEED;
  const breeze = normFbm(fbm2(px * SPATIAL - WIND_DIR_X * tb, pz * SPATIAL - WIND_DIR_Z * tb, 3));
  const canopy = normFbm(fbm2(px * SPATIAL + 17.3 - WIND_DIR_X * tc, pz * SPATIAL - 9.1 - WIND_DIR_Z * tc, 3));

  return {
    breeze,
    canopy,
    windGain: (0.022 + breeze * 0.012) * (1 - 0.35 * s),
    windCutoff: (200 + breeze * 110) * (1 - 0.3 * s),
    leafGain: (0.016 + canopy * 0.012) * (1 - 0.6 * s),
    leafCutoff: (3100 + canopy * 500) * (1 - 0.25 * s),
  };
}
