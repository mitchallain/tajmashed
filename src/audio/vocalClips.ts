// The pup's voice: recorded barks, a yawn and a play growl, all CC0 from Freesound (see
// src/audio/CREDITS.md), cut, cleaned (90 Hz high-pass, fades) and level-matched into one sprite,
// `tuck-vocals.mp3` (44.1 kHz mono, 128 kb/s), with 0.3 s of silence between the clips:
// - bark ×4: one small dog, "Small Dog Barking" by Jofae (#361544), loudness-matched;
// - yawn ×1: "Dog Yawning" by qubodup (#826022);
// - growl ×3: phrases from "Dog Growling Snarling Grumbling" by qubodup (#122183).
// Each clip starts ~15 ms before its onset, so the sound lands with the bark's jaw pop.
//
// Pure (no Web Audio) so the choice of clip and its variation can be tested; soundscape.ts plays
// the result.

/** A clip in the sprite: start and length in seconds. */
export interface VocalClip {
  at: number;
  dur: number;
}

export const VOCAL_CLIPS: { bark: readonly VocalClip[]; yawn: readonly VocalClip[]; growl: readonly VocalClip[] } = {
  bark: [
    { at: 0.3, dur: 0.438 },
    { at: 1.038, dur: 0.422 },
    { at: 1.76, dur: 0.422 },
    { at: 2.482, dur: 0.41 },
  ],
  yawn: [{ at: 3.192, dur: 1.36 }],
  growl: [
    { at: 4.852, dur: 0.53 },
    { at: 5.682, dur: 0.75 },
    { at: 6.732, dur: 0.76 },
  ],
};

/** How to play one clip. */
export interface VocalPlay {
  /** Which clip of its kind. */
  index: number;
  clip: VocalClip;
  /** Playback rate (pitch and speed together). */
  rate: number;
  /** Seconds of the clip to play (buffer time; fades out over the last 50 ms). */
  dur: number;
  /** Low-pass cutoff (Hz). */
  lowpass: number;
  /** Gain on the clip (its peak is ~0.9). */
  level: number;
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** A clip of `list`, never `last` again when there's a choice. */
function pick(list: readonly VocalClip[], last: number, rand: () => number): number {
  const n = list.length;
  if (n < 2) return 0;
  if (last < 0 || last >= n) return Math.min(n - 1, Math.floor(rand() * n));
  const i = Math.min(n - 2, Math.floor(rand() * (n - 1)));
  return i >= last ? i + 1 : i;
}

/**
 * A bark: `intensity` 0..1 (louder and brighter), `pitch` ~1 (from the behaviour: a burst steps
 * down), `muffled` a dream "wuff" (lower, short, dull and soft). `level` is the full-intensity
 * peak gain; `last` the clip played last time (-1: none).
 */
export function barkPlay(intensity: number, pitch: number, muffled: boolean, level: number, last = -1, rand: () => number = Math.random): VocalPlay {
  const I = clamp(Number.isFinite(intensity) ? intensity : 0.7, 0, 1);
  const p = clamp(Number.isFinite(pitch) ? pitch : 1, 0.8, 1.2);
  const index = pick(VOCAL_CLIPS.bark, last, rand);
  const clip = VOCAL_CLIPS.bark[index];
  const jitter = 1 + (rand() - 0.5) * 0.04;
  if (muffled) {
    return { index, clip, rate: 0.84 * p * jitter, dur: Math.min(clip.dur, 0.2), lowpass: 520, level: level * 0.3 };
  }
  return { index, clip, rate: p * jitter, dur: clip.dur, lowpass: 3200 + 12800 * I, level: level * (0.55 + 0.45 * I) };
}

/** The yawn (a breath and a squeaky whine), a touch higher or lower each time. */
export function yawnPlay(level: number, rand: () => number = Math.random): VocalPlay {
  const clip = VOCAL_CLIPS.yawn[0];
  return { index: 0, clip, rate: 1 + (rand() - 0.5) * 0.1, dur: clip.dur, lowpass: 16000, level };
}

/** A play growl through a mouthful of ball, cut to ~`dur` s (0.2–clip length). */
export function growlPlay(dur: number, level: number, last = -1, rand: () => number = Math.random): VocalPlay {
  const index = pick(VOCAL_CLIPS.growl, last, rand);
  const clip = VOCAL_CLIPS.growl[index];
  const rate = 1 + (rand() - 0.5) * 0.12;
  const want = clamp(Number.isFinite(dur) ? dur : 0.6, 0.2, 1.2) * rate;
  return { index, clip, rate, dur: Math.min(clip.dur, want), lowpass: 3000, level };
}
