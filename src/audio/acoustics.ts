import { SHED } from '../scene/dimensions.ts';
import { clamp01, lerp } from '../scene/mathUtil.ts';

// How the shed's shell shapes what you hear: how much of the yard gets in through the open doorway
// (or out of it), and the room's own sound (a short reverb, made from its real dimensions).
//
// Pure (no Web Audio) so it can be tested; soundscape.ts builds the filters and the convolver.

/** Inner faces of the room (x, y, z). */
const ROOM = {
  x0: -SHED.halfW + SHED.wallThickness,
  x1: SHED.halfW - SHED.wallThickness,
  y0: SHED.floorTopY,
  // (a flat ceiling at the mean height of the open rafters)
  y1: (SHED.wallTopY + SHED.gablePeakY) / 2,
  z0: -SHED.halfD + SHED.wallThickness,
  z1: SHED.halfD - SHED.wallThickness,
};

/** Is this point inside the shed's walls and under its roof? */
export function insideShed(x: number, y: number, z: number): boolean {
  const roofY = SHED.gablePeakY - Math.abs(x) * SHED.roofPitch;
  return Math.abs(x) < SHED.halfW - 0.05 && Math.abs(z) < SHED.halfD - 0.05 && y < roofY && y > 0;
}

/** Distance (m) from a point to the nearest part of the doorway. */
function doorwayDistance(x: number, y: number, z: number): number {
  const d = SHED.door;
  const dx = Math.max(d.leftX - x, 0, x - d.rightX);
  const dy = Math.max(d.bottomY - y, 0, y - d.topY);
  return Math.hypot(dx, dy, SHED.halfD - z);
}

/**
 * How openly sound passes between the yard and a point in the room, 0 (shut in) .. 1 (as if there
 * were no wall): all of it standing in the open doorway, less further in, very little once shut.
 */
export function openness(x: number, y: number, z: number, doorSwing: number): number {
  const swing = clamp01(Number.isFinite(doorSwing) ? doorSwing : 0);
  const d = doorwayDistance(x, y, z) / 1.6;
  // (doors a hand's width ajar already let a good deal through)
  return Math.sqrt(swing) * (0.3 + 0.7 / (1 + d * d));
}

/** What the shell does to sound crossing it at a given openness. */
export interface ShellFilter {
  /** Low-pass cutoff (Hz): walls stop the top end first. */
  cutoff: number;
  gain: number;
  /** Lift (dB) around `WARM_HZ`: the low end gets through the walls and builds up in the room. */
  warmth: number;
}

export const WARM_HZ = 170;

export function shellFilter(open: number): ShellFilter {
  const shut = 1 - clamp01(open);
  return { cutoff: 20000 * Math.pow(650 / 20000, shut), gain: 1 - 0.5 * shut, warmth: 4 * shut };
}

/** Reverb send level for sounds in the room; open doors let some of it out. */
export function roomWet(doorSwing: number): number {
  return lerp(0.5, 0.32, clamp01(Number.isFinite(doorSwing) ? doorSwing : 0));
}

/** Small seeded generator (mulberry32), so the room sounds the same every visit. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Length (s) of the room's impulse response, and the time its tail takes to fall by 60 dB. */
const IR_SECONDS = 0.4;
const RT60 = 0.36;

/**
 * The shed's impulse response, left and right: the first echoes off its walls, floor and ceiling
 * (image sources for a sound at the doorway heard mid-room), then a short tail that loses its top
 * end first (drywall, bare wood, a workbench full of things). No direct sound; each channel has
 * unit energy, so the convolver must not normalise it.
 */
export function roomImpulse(rate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const len = Math.max(1, Math.floor(rate * IR_SECONDS));
  const src = [SHED.door.centerX, 1.0, ROOM.z1 - 0.3];
  const ear = [0.35, 1.55, -0.2];
  const lo = [ROOM.x0, ROOM.y0, ROOM.z0];
  const hi = [ROOM.x1, ROOM.y1, ROOM.z1];
  const direct = Math.hypot(src[0] - ear[0], src[1] - ear[1], src[2] - ear[2]);
  const channel = (side: number): Float32Array<ArrayBuffer> => {
    const out = new Float32Array(len);
    const rand = seeded(side < 0 ? 0x7a11 : 0x5ed5);

    // Tail: noise fading in behind the first echoes, darker as it dies away
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const cut = 700 + 6300 * Math.exp(-t / 0.06);
      const k = 1 - Math.exp((-2 * Math.PI * cut) / rate);
      lp += k * (rand() * 2 - 1 - lp);
      const onset = 1 - Math.exp(-t / 0.012);
      // (a fade over the last 20 %, so the cut end can't click)
      const end = Math.min(1, (len - i) / (len * 0.2));
      out[i] = lp * onset * Math.pow(10, (-3 * t) / RT60) * end;
    }
    let tail = 0;
    for (const v of out) tail += v * v;
    const norm = Math.sqrt(0.45 / Math.max(tail, 1e-12));
    for (let i = 0; i < len; i++) out[i] *= norm;

    // First echoes: images of the source up to two bounces away
    const echoes = new Float32Array(len);
    for (let ix = -2; ix <= 2; ix++) {
      for (let iy = -2; iy <= 2; iy++) {
        for (let iz = -2; iz <= 2; iz++) {
          const bounces = Math.abs(ix) + Math.abs(iy) + Math.abs(iz);
          if (bounces === 0 || bounces > 2) continue;
          const n = [ix, iy, iz];
          let r2 = 0;
          let dx = 0;
          for (let a = 0; a < 3; a++) {
            const size = hi[a] - lo[a];
            const rel = src[a] - lo[a];
            const image = lo[a] + n[a] * size + (n[a] % 2 === 0 ? rel : size - rel);
            const d = image - (ear[a] + (a === 0 ? side * 0.09 : 0));
            if (a === 0) dx = d;
            r2 += d * d;
          }
          const r = Math.sqrt(r2);
          const at = ((r - direct) / 343) * rate;
          const i = Math.floor(at);
          if (i < 0 || i + 2 >= len) continue;
          // (the ear turned away from it hears it a little less)
          const amp = (Math.pow(0.8, bounces) / r) * (1 + 0.35 * side * (dx / r));
          // Spread over three samples: rough surfaces, and no comb of single-sample clicks
          const f = at - i;
          echoes[i] += amp * 0.5 * (1 - f);
          echoes[i + 1] += amp * 0.5;
          echoes[i + 2] += amp * 0.5 * f;
        }
      }
    }
    let early = 0;
    for (const v of echoes) early += v * v;
    const en = Math.sqrt(0.55 / Math.max(early, 1e-12));
    let sum = 0;
    for (let i = 0; i < len; i++) {
      out[i] += echoes[i] * en;
      sum += out[i] * out[i];
    }
    const unit = 1 / Math.sqrt(sum);
    for (let i = 0; i < len; i++) out[i] *= unit;
    return out;
  };
  return [channel(-1), channel(1)];
}
