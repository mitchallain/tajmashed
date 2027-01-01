import { SHED } from './scene/dimensions.ts';
import { clamp01, smoothstep } from './scene/mathUtil.ts';

// The camera's exposure: set for the yard outdoors, and opened up when the daylit room fills the
// view, as a camera (or an eye) would. Unadjusted, the white walls come out mid grey with the doors
// open and nearly black with them shut.
//
// It depends only on where the camera is, where it looks and the light, never on time, so a cut needs
// no settling, and a paused frame can't drift while it is being refined. The yard has the headroom:
// seen from the room it hardly clips (0.02% of pixels at 2x), so it needs no tone mapping of its own.
//
// Pure so it can be tested; main.ts sets renderer.toneMappingExposure.

/** Exposure for a view filled by the room by day: doors open, and shut. */
const DOORS_OPEN = 1.75;
const DOORS_SHUT = 3;
/** Stops less over a snowy yard: the snow throws that much more light into the room. */
const SNOW_STOPS = 0.68;

/** How far (m) from an opening the view through it stops mattering: in the room, and from the yard. */
const REACH_IN = 2;
const REACH_OUT = 1.2;

type Point = { x: number; y: number; z: number };
type Opening = { leftX: number; rightX: number; bottomY: number; topY: number };

export interface RoomLight {
  /** Doors, 0 shut .. 1 open. */
  doorSwing: number;
  /** 1 by day .. 0 at night: a dark night stays dark. */
  daylight: number;
  /** The hanging bulb, 0 off .. 1 on: it lights the room well enough by itself. */
  bulb: number;
  /** Snow on the yard, 0..1. */
  snow: number;
}

/** 1 at the opening, falling to 0 at `reach` metres from it. */
function nearness(p: Point, o: Opening, reach: number): number {
  const dx = Math.max(o.leftX - p.x, 0, p.x - o.rightX);
  const dy = Math.max(o.bottomY - p.y, 0, p.y - o.topY);
  return 1 - smoothstep(0, reach, Math.hypot(dx, dy, SHED.halfD - p.z));
}

/** Roughly how much of the view the room fills, 0..1; `dirZ` is the view direction's part toward the yard. */
export function roomShare(p: Point, dirZ: number, doorSwing: number): number {
  const open = smoothstep(0, 1, doorSwing);
  const out = smoothstep(-0.35, 0.65, dirZ);
  // From the yard: only close up, through the open doorway
  const fromYard = p.z > 0 ? open * (1 - out) * nearness(p, SHED.door, REACH_OUT) : 0;
  // (fades across the walls' thickness, in case the camera goes through one)
  const depth = Math.min(SHED.halfW - Math.abs(p.x), SHED.halfD - Math.abs(p.z), SHED.gablePeakY - Math.abs(p.x) * SHED.roofPitch - p.y);
  const inside = smoothstep(0, SHED.wallThickness, depth);
  const yard = out * Math.max(open * nearness(p, SHED.door, REACH_IN), nearness(p, SHED.window, REACH_IN));
  return fromYard + (1 - yard - fromYard) * inside;
}

export function roomExposure(p: Point, dirZ: number, light: RoomLight): number {
  const open = smoothstep(0, 1, light.doorSwing);
  const stops = Math.log2(DOORS_SHUT) + (Math.log2(DOORS_OPEN) - Math.log2(DOORS_SHUT)) * open - SNOW_STOPS * clamp01(light.snow);
  return 2 ** (stops * clamp01(light.daylight) * (1 - clamp01(light.bulb)) * roomShare(p, dirZ, light.doorSwing));
}
