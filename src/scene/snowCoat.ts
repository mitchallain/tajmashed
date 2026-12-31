// How much snow lies on the pup's back (Christmas mode): it gathers while he is out under the
// falling snow, melts slowly once he is under the roof, and flies off when he shakes. Pure state,
// no three.js; the look is in snowShader.ts (TJ_SNOW_COAT).

export interface SnowCoatInput {
  /** How hard it's snowing 0..1. */
  fall: number;
  /** Open sky above his back 0..1 (0 under the roof). */
  open: number;
  /** Ground speed (m/s): on the run, less of it stays on. */
  speed: number;
  /** Inside the shed: the snow melts off faster. */
  indoors?: boolean;
  /** How hard he is shaking himself 0..1. */
  shake: number;
  /** Christmas mode is on (off: the thaw takes the coat's snow along with the yard's). */
  on: boolean;
}

/** Seconds out in full snowfall to a full dusting. */
export const COAT_FILL = 20;
/** Seconds to melt off under the eaves, inside the shed, and once the mode is off. */
export const COAT_MELT = 150;
export const COAT_MELT_INDOORS = 50;
export const COAT_THAW = 8;
/** How fast a full-strength shake throws it off (1/s, exponential). */
const SHAKE_RATE = 2.3;

/** The coat's snow 0..1 after `dt` seconds. */
export function stepSnowCoat(coat: number, dt: number, s: SnowCoatInput): number {
  if (!(dt > 0)) return coat;
  let c = coat;
  const falling = s.on ? s.fall * s.open : 0;
  if (falling > 0.05) {
    const run = Math.min(1, Math.max(0, (s.speed - 1) / 2));
    c += (dt * falling * (1 - 0.5 * run)) / COAT_FILL;
  } else {
    c -= dt / (!s.on ? COAT_THAW : s.indoors ? COAT_MELT_INDOORS : COAT_MELT);
  }
  if (s.shake > 0) c *= Math.exp(-SHAKE_RATE * dt * s.shake);
  return Math.min(1, Math.max(0, c));
}

/** A coat this full makes him shake when he gets home: the snow's share of "how wet he is" (see dogBehavior.ts). */
export const snowAsWet = (coat: number): number => 0.5 * coat;
