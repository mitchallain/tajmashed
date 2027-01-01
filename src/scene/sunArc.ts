import { lerp } from './mathUtil.ts';

// The sun's path through the afternoon. Winter is the light of IMG_3781; spring and fall use the
// real elevations for South Louisiana (30° N) around April 1 and November 5, when the yard looks as
// it does in those seasons, at the same point between noon and sunset.
//
// Only the height changes with the season. The real spring sun also sets some 30° further round to
// the north, which would leave the shed's front in the shade all evening with no sunlight through the
// doorway or the window (they all face front), so the bearing stays as in the photo.

/** Elevation (radians) at the start of the slider. */
const HIGH_WINTER = 0.62;
const HIGH_SPRING = 1.03;
const HIGH_FALL = 0.73;
/** ... and as the last of the sunlight fades, in any season. */
const LOW = 0.08;

export interface SunAngles {
  /** Radians above the horizon. */
  elev: number;
  /** Radians round from straight in front of the shed (+z) toward +x. */
  azim: number;
}

/** `k`: 0 = early afternoon .. 1 = dusk; `spring` and `fall`: eased season amounts, both 0 = winter. */
export function sunArc(k: number, spring: number, fall: number, out: SunAngles): SunAngles {
  const high = HIGH_WINTER + (HIGH_SPRING - HIGH_WINTER) * spring + (HIGH_FALL - HIGH_WINTER) * fall;
  out.elev = lerp(high, LOW, k);
  out.azim = lerp(-0.92, -1.25, k);
  return out;
}
