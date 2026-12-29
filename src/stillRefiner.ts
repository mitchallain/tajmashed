import type { QualityManager, StillView } from './quality';
import { STILL_FIRST_SHOWN, STILL_SAMPLES, viewShift } from './stillSampler.ts';

// Photo mode, paused: once the view has come to rest, the picture on screen is refined into a still
// (quality.ts averages many frames, one per animation frame), and then nothing is drawn any more
// until something changes.

/** How long the view has to rest first (s). */
const REST = 0.25;
/** Less than this per frame (pixels) counts as resting: a flick of the camera dies away slowly. */
const REST_SHIFT = 0.02;
/** The still starts over once the view is this far (pixels) from where it was taken. */
const MAX_SHIFT = 0.5;

export interface StillRefiner {
  /** 0..1 while a still is being refined, 1 when it's done, null when the picture is live. */
  readonly progress: number | null;
  /**
   * Draw this frame as part of a still, if the view is at rest; false: draw it live. `scene` stands
   * for whatever else shows in the picture and can still change (the time of day, ...).
   */
  update(wallDt: number, scene: string): boolean;
  /** Back to live frames. */
  stop(): void;
}

export function createStillRefiner(quality: QualityManager): StillRefiner {
  let last: StillView | null = null;
  let lastScene = '';
  let rested = 0;
  let still: StillView | null = null;
  let count = 0;
  let redraw = false;

  // Browsers may drop the canvas of a hidden tab
  document.addEventListener('visibilitychange', () => {
    redraw = true;
  });

  const differ = (a: StillView, b: StillView, limit: number): boolean =>
    a.version !== b.version ||
    a.aperture !== b.aperture ||
    Math.abs(a.focus - b.focus) > 2e-3 * b.focus ||
    viewShift(a, b, Math.min(b.focus, 2), quality.stats.height) > limit;

  return {
    get progress() {
      return still ? count / STILL_SAMPLES : null;
    },
    update(wallDt, scene) {
      const view = quality.stillView();
      const resting = last !== null && scene === lastScene && !differ(view, last, REST_SHIFT);
      rested = resting ? rested + wallDt : 0;
      if (still && (scene !== lastScene || differ(view, still, MAX_SHIFT))) still = null;
      last = view;
      lastScene = scene;
      if (!still) {
        if (rested < REST) return false;
        still = view;
        count = 0;
        redraw = false;
      }
      if (count < STILL_SAMPLES) {
        // Until there are enough frames the last live one stays up
        quality.addStillFrame(still, count, STILL_SAMPLES, count + 1 >= STILL_FIRST_SHOWN);
        count++;
      } else if (redraw) {
        quality.showStill();
        redraw = false;
      }
      return true;
    },
    stop() {
      if (still) quality.releaseStill();
      still = null;
      last = null;
      rested = 0;
    },
  };
}
