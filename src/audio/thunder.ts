// The shape of one roll of soft, distant thunder (rain mode): a few overlapping rumbles, each
// swelling and dying away, with no crack. The soundscape plays low-passed pink noise through it.

export interface ThunderRoll {
  /** Length (s). */
  dur: number;
  /** Gain curve over `dur`: starts and ends at 0, peaks at 1. */
  env: Float32Array;
  /** Peak loudness 0.55..1 (some are farther off). */
  level: number;
  /** Low-pass cutoff (Hz) at the start and the end: distance and time take the top off. */
  cutoff: readonly [number, number];
  /** Direction it comes from (rad, world XZ). */
  azimuth: number;
}

/** Seconds into the rain before the first roll, and between rolls. */
export const FIRST_ROLL: readonly [number, number] = [14, 35];
export const ROLL_GAP: readonly [number, number] = [45, 130];

const POINTS = 96;

export function thunderRoll(rng: () => number = Math.random): ThunderRoll {
  const dur = 5 + rng() * 4;
  const env = new Float32Array(POINTS);
  const n = 3 + Math.floor(rng() * 4);
  for (let k = 0; k < n; k++) {
    // (the first swell comes soon, the rest wander off and weaken)
    const at = k === 0 ? 0.1 : rng() * dur * 0.65;
    const amp = k === 0 ? 0.8 : (0.35 + 0.65 * rng()) * (1 - (0.5 * at) / dur);
    const rise = 0.35 + rng() * 0.5;
    const fall = 0.7 + rng() * 1.1;
    for (let i = 0; i < POINTS; i++) {
      const t = (i / (POINTS - 1)) * dur - at;
      if (t > 0) env[i] += amp * (1 - Math.exp(-t / rise)) * Math.exp(-t / fall);
    }
  }
  let peak = 1e-6;
  for (let i = 0; i < POINTS; i++) {
    // the tail reaches silence
    env[i] *= Math.min(1, ((1 - i / (POINTS - 1)) * dur) / 1.5);
    peak = Math.max(peak, env[i]);
  }
  for (let i = 0; i < POINTS; i++) env[i] /= peak;
  const far = rng();
  return { dur, env, level: 1 - 0.45 * far, cutoff: [300 - 110 * far, 110], azimuth: rng() * Math.PI * 2 };
}
