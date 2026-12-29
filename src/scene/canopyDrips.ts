// Where rain drips out of the trees (rain mode): the lowest twigs over the yard, one per patch of
// ground, so drops fall clear of the crown instead of through it. Pure; see tests/canopyDrips.test.ts.

export interface DripSite {
  x: number;
  z: number;
  /** Height the drop falls from (m). */
  top: number;
  /** Seconds between drops. */
  period: number;
}

interface Point {
  x: number;
  y: number;
  z: number;
}

export interface DripArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Size (m) of the patches of ground that get at most one dripping twig each. */
export const DRIP_CELL = 0.4;
/** The leaf hangs this far below its twig (m). */
const LEAF_DROP = 0.12;
const MIN_TOP = 0.9;
/** A drop falling 7 m needs 1.2 s, so no period may be shorter than that. */
const PERIOD: readonly [number, number] = [1.6, 5.2];

/** Up to `max` sites under `twigs`, inside `area` and where `clear(x, z)` holds. */
export function pickDripSites(
  twigs: readonly Point[],
  max: number,
  area: DripArea,
  rng: () => number,
  clear: (x: number, z: number) => boolean = () => true
): DripSite[] {
  const lowest = new Map<string, Point>();
  for (const p of twigs) {
    if (p.x < area.minX || p.x > area.maxX || p.z < area.minZ || p.z > area.maxZ || !clear(p.x, p.z)) continue;
    const key = `${Math.floor(p.x / DRIP_CELL)},${Math.floor(p.z / DRIP_CELL)}`;
    const q = lowest.get(key);
    if (!q || p.y < q.y) lowest.set(key, p);
  }
  // (a twig too near the ground, or too high for its drop to land within the cycle, doesn't drip)
  const pool = [...lowest.values()].filter((p) => p.y - LEAF_DROP > MIN_TOP && p.y < 7);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, max).map((p) => ({
    x: p.x,
    z: p.z,
    top: p.y - LEAF_DROP,
    period: PERIOD[0] + (PERIOD[1] - PERIOD[0]) * rng(),
  }));
}
