// How wet the pup's coat is (rain mode): it soaks while he is out in the rain, dries slowly under the
// eaves and faster inside the shed. Pure state, no three.js; a shake's share is in rain.ts (shookOff).

export interface WetCoatInput {
  /** How hard it's raining 0..1. */
  fall: number;
  /** Open sky above his back 0..1 (0 under the roof). */
  open: number;
  /** Inside the shed, out of the wind and the damp. */
  indoors: boolean;
}

/** Seconds out in the rain to soak him through. */
export const COAT_SOAK = 9;
/** Seconds from soaked to dry: under the eaves or once the rain's over, and inside the shed. */
export const COAT_DRY = 180;
export const COAT_DRY_INDOORS = 60;

/** The coat's wetness 0..1 after `dt` seconds. */
export function stepWetCoat(coat: number, dt: number, s: WetCoatInput): number {
  if (!(dt > 0)) return coat;
  if (s.fall > 0.2 && s.open > 0.5) return Math.min(1, coat + (dt * s.fall) / COAT_SOAK);
  return Math.max(0, coat - dt / (s.indoors ? COAT_DRY_INDOORS : COAT_DRY));
}
