// World-space measurements shared by the shed meshes and Tuck's indoor walk (no Three.js).
import { SHED } from './dimensions.ts';

export const INNER_HALF_W = SHED.halfW - SHED.wallThickness;
export const INNER_HALF_D = SHED.halfD - SHED.wallThickness;
export const FLOOR_Y = SHED.floorTopY + 0.002; // top of the vinyl planks
export const SILL = { backZ: INNER_HALF_D, frontZ: SHED.halfD + 0.045, topY: SHED.door.bottomY + 0.004 } as const;

/** Doormat, centred just inside the doorway. */
export const DOOR_MAT = { x: SHED.door.centerX, z: 1.24, halfX: 0.5, halfZ: 0.29, thickness: 0.012 } as const;
/** The pup's bed: against the right wall, where the afternoon sun comes in through the doorway. */
export const DOG_BED = { x: 1.45, z: 0.3, halfX: 0.36, halfZ: 0.48, padY: FLOOR_Y + 0.075 } as const;
export const WATER_BOWL = { x: 1.62, z: -0.4, radius: 0.104 } as const;

/** Workbench against the back wall (its centre; `topY` is the working surface). */
export const BENCH = {
  x: -0.35,
  z: -INNER_HALF_D + 0.36,
  width: 2.05,
  depth: 0.64,
  topY: SHED.floorTopY + 0.9075,
  shelfTopY: SHED.floorTopY + 0.254,
} as const;

export const LADDER = { x: INNER_HALF_W - 0.52, z: -INNER_HALF_D + 0.55, yaw: -0.45 } as const;
