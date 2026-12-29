// Camera views on narrow screens. The presets are composed for a landscape window; held upright, a
// phone would show only the middle half of the shed. The lens widens first (up to a limit, so
// straight lines stay calm), and views that must hold a whole subject also step back.
// Pure math (no three.js) so it runs under `node --test`.

/** The walk-around lens (vertical, degrees) in any window at least FULL_ASPECT wide. */
export const BASE_FOV = 42;
/** The widest lens for narrow windows. */
export const MAX_FOV = 56;
/** Narrower than this (width / height), the lens starts to widen. */
export const FULL_ASPECT = 0.75;

const RAD = Math.PI / 180;

/** The walk-around lens for a window: keeps the horizontal view of FULL_ASPECT as far as MAX_FOV allows. */
export function walkFov(aspect: number): number {
  if (aspect >= FULL_ASPECT) return BASE_FOV;
  const half = Math.tan((BASE_FOV / 2) * RAD) * (FULL_ASPECT / aspect);
  return Math.min(MAX_FOV, (2 * Math.atan(half)) / RAD);
}

/** What a view has to hold: `halfWidth` metres to each side, `depth` metres in front of its look target. */
export interface Fit {
  halfWidth: number;
  depth: number;
}

/** How much farther from its look target (≥ 1) a view `distance` metres away must be to hold `fit`. */
export function stepBack(distance: number, fit: Fit, aspect: number): number {
  const need = fit.halfWidth / (Math.tan((walkFov(aspect) / 2) * RAD) * aspect) + fit.depth;
  return Math.max(1, need / distance);
}
