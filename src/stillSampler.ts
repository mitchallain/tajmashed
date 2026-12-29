import type { Matrix4, Quaternion, Vector3 } from 'three';

// Where the frames that make up a refined still are taken from (quality.ts averages them): each one
// has its own spot on the lens, on the sun's disc and within the pixel. Pure maths, no rendering.

/** Frames in a finished still. */
export const STILL_SAMPLES = 64;
/** Frames before the average is worth showing: earlier, a blurred background is separate copies. */
export const STILL_FIRST_SHOWN = 16;

/** Half the angle the sun covers in the sky (radians). */
export const SUN_ANGULAR_RADIUS = 0.0047;

/** The live depth of field's blur radius at infinity, fully open, as a share of the frame height. */
export const BLUR_AT_INFINITY = 0.03;

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
// Both discs are visited in a scrambled order (steps coprime to the count), so that a still cut
// short covers them evenly too. These two steps do so best, and hardly correlate with each other.
const LENS_STEP = 61;
const SUN_STEP = 9;

export interface StillSample {
  /** On the unit disc. */
  lens: [number, number];
  /** On the unit disc. */
  sun: [number, number];
  /** Offset within the pixel, -0.5..0.5. */
  pixel: [number, number];
}

function onDisc(j: number): [number, number] {
  const r = Math.sqrt((j + 0.5) / STILL_SAMPLES);
  return [r * Math.cos(j * GOLDEN_ANGLE), r * Math.sin(j * GOLDEN_ANGLE)];
}

/** Frame `i` of a still. */
export function stillSample(i: number): StillSample {
  // R2, the plane-filling sequence built on the plastic number
  const r2 = (a: number): number => ((0.5 + a * (i + 1)) % 1) - 0.5;
  return {
    lens: onDisc((i * LENS_STEP) % STILL_SAMPLES),
    sun: onDisc((i * SUN_STEP) % STILL_SAMPLES),
    pixel: [r2(0.7548776662466927), r2(0.5698402909980532)],
  };
}

/**
 * Lens radius (m) that blurs like the live depth of field (dofPass.ts) at this `aperture` (0..1) and
 * focus distance. `projY` is the projection matrix's vertical scale, 1 / tan(fov / 2).
 */
export function lensRadius(aperture: number, focus: number, projY: number): number {
  return (2 * BLUR_AT_INFINITY * aperture * focus) / projY;
}

/** Share of the blur each of `count` frames gets by itself, to close the gaps between lens spots. */
export function lensFill(count: number): number {
  return Math.min(1, 1.5 / Math.sqrt(Math.max(1, count)));
}

/**
 * Shift a projection for a camera moved by (dx, dy) along its right and up axes, so that everything
 * at the `focus` distance stays where it was in the frame; (px, py) nudges the frame as well, in
 * clip space.
 */
export function shearProjection(projection: Matrix4, dx: number, dy: number, focus: number, px: number, py: number): void {
  const e = projection.elements;
  e[8] += px - (dx / focus) * e[0];
  e[9] += py - (dy / focus) * e[5];
}

export interface View {
  position: Vector3;
  quaternion: Quaternion;
  projection: Matrix4;
}

/**
 * Roughly how far (pixels) the picture shifts between two views, for something `distance` away in
 * a frame `height` pixels high.
 */
export function viewShift(a: View, b: View, distance: number, height: number): number {
  const scale = b.projection.elements[5];
  const turn = a.quaternion.angleTo(b.quaternion);
  const move = a.position.distanceTo(b.position) / Math.max(distance, 0.1);
  const zoom = Math.abs(a.projection.elements[5] / scale - 1);
  const stretch = Math.abs(a.projection.elements[0] / b.projection.elements[0] - 1);
  return ((turn + move) * scale + zoom + stretch) * height * 0.5;
}
