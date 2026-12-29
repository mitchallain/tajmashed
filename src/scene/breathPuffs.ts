import { clamp, lerp } from './mathUtil.ts';

// The pup's breath in the cold (no three.js; breath.ts draws it): a rhythm of exhales that follows
// how hard he has been working, each a short stream of soft puffs that slow down, spread, drift
// off on the wind and fade.

export interface Vec {
  x: number;
  y: number;
  z: number;
}

export interface BreathInput {
  /** How cold it is 0..1 (0: the breath doesn't show). */
  cold: number;
  /** The nose, and the way it points (unit), world space. */
  nose: Vec;
  dir: Vec;
  /** Ground speed (m/s) and panting 0..1. */
  speed: number;
  pant: number;
}

/** Puffs alive at once; `xyz` and `sizeAlpha` (diameter in m, opacity) are laid out for the GPU. */
export const MAX_PUFFS = 96;
/** Seconds between exhales at rest and flat out. (Real panting is 4 Hz: it would be one blur.) */
export const REST_PERIOD = 3;
export const PANT_PERIOD = 0.55;
/** The snow's wind (snowfall.ts), m/s: the direction (1, 0.35). */
const WIND_X = 0.24;
const WIND_Z = 0.08;
const PUFF_EVERY = 0.045;

export interface BreathPuffs {
  readonly xyz: Float32Array;
  readonly sizeAlpha: Float32Array;
  readonly alive: number;
  /** How hard he is breathing 0..1. */
  readonly effort: number;
  /** A breath out right now: a bark (short, hard) or a yawn (long, soft). */
  blow(seconds: number, strength: number): void;
  update(dt: number, now: BreathInput): void;
}

export function createBreathPuffs(rand: () => number = Math.random): BreathPuffs {
  const xyz = new Float32Array(MAX_PUFFS * 3);
  const sizeAlpha = new Float32Array(MAX_PUFFS * 2);
  const vel = new Float32Array(MAX_PUFFS * 3);
  const age = new Float32Array(MAX_PUFFS);
  const life = new Float32Array(MAX_PUFFS);
  const opacity = new Float32Array(MAX_PUFFS);
  let next = 0;
  let alive = 0;
  let effort = 0;
  let wait = 1;
  let left = 0;
  let strength = 0;
  let emitIn = 0;

  const emit = (now: BreathInput): void => {
    const i = next;
    next = (next + 1) % MAX_PUFFS;
    if (life[i] <= 0) alive++;
    const jit = (): number => (rand() - 0.5) * 2;
    const out = lerp(0.35, 1.1, strength) * (0.8 + 0.4 * rand());
    const { nose, dir } = now;
    xyz.set([nose.x + dir.x * 0.02, nose.y + dir.y * 0.02 - 0.008, nose.z + dir.z * 0.02], i * 3);
    // Down and out of the nostrils
    vel.set([dir.x * out + jit() * 0.07, dir.y * out - 0.08 + jit() * 0.05, dir.z * out + jit() * 0.07], i * 3);
    age[i] = 0;
    life[i] = lerp(0.8, 1.5, strength) * (0.8 + 0.4 * rand());
    opacity[i] = now.cold * lerp(0.1, 0.2, strength);
    sizeAlpha[i * 2] = 0.02;
    sizeAlpha[i * 2 + 1] = 0;
  };

  return {
    xyz,
    sizeAlpha,
    get alive() {
      return alive;
    },
    get effort() {
      return effort;
    },
    blow(seconds, s) {
      left = seconds;
      strength = clamp(s, 0, 1);
      emitIn = 0;
    },
    update(dt, now) {
      if (!(dt > 0)) return;
      // Out of breath within seconds, then half a minute to calm down
      const want = clamp(Math.max(now.pant, now.speed / 3.5), 0, 1);
      effort += (want - effort) * (1 - Math.exp(-dt / (want > effort ? 2.5 : 12)));
      if (left <= 0 && (wait -= dt) <= 0) {
        const period = lerp(REST_PERIOD, PANT_PERIOD, Math.sqrt(effort)) * (0.88 + 0.24 * rand());
        left = period * 0.36;
        wait = period - left;
        strength = lerp(0.25, 0.75, effort);
        emitIn = 0;
      }
      if (left > 0) {
        left -= dt;
        emitIn -= dt;
        // (at most three a frame, however slow the frame)
        for (let k = 0; emitIn <= 0 && k < 3; k++) {
          emitIn += PUFF_EVERY;
          if (now.cold > 0.02) emit(now);
        }
        emitIn = Math.max(emitIn, 0);
      }
      if (alive === 0) return;
      const keep = Math.exp(-4.5 * dt);
      for (let i = 0; i < MAX_PUFFS; i++) {
        if (life[i] <= 0) continue;
        age[i] += dt;
        const u = age[i] / life[i];
        if (u >= 1) {
          life[i] = 0;
          sizeAlpha[i * 2 + 1] = 0;
          alive--;
          continue;
        }
        const j = i * 3;
        vel[j] = WIND_X + (vel[j] - WIND_X) * keep;
        vel[j + 1] = 0.07 + (vel[j + 1] - 0.07) * keep;
        vel[j + 2] = WIND_Z + (vel[j + 2] - WIND_Z) * keep;
        xyz[j] += vel[j] * dt;
        xyz[j + 1] = Math.max(0.02, xyz[j + 1] + vel[j + 1] * dt);
        xyz[j + 2] += vel[j + 2] * dt;
        sizeAlpha[i * 2] = 0.02 + 0.13 * Math.sqrt(u);
        sizeAlpha[i * 2 + 1] = opacity[i] * Math.min(1, u * 9) * (1 - u) * (1 - u);
      }
    },
  };
}
