import * as THREE from 'three';
import { loadScanTexture, scanOrNull } from './scans.ts';

// The shed's interior wood wears two scans (Poly Haven, CC0: see scans/CREDITS.md), laid out by
// scripts/bake-wood.py: knotty pine planks for the framing, bench and shelves, and plywood sheets for
// the underside of the roof.

/** The pine scan: 8 planks stacked in v, grain along u (which repeats). */
export const PLANKS = 8;
const PLANK_WIDTH = 0.145;
const PINE_LENGTH = 1.89;
/** Kept clear of the seams by a board cut from one plank, as a fraction of the plank. */
const INSET = 0.07;
/** The plywood scan: two staggered courses of 4x8 ft sheets, long side along u. */
const SHEETS = 2.44;

export interface WoodScan {
  pine: THREE.Texture;
  plywood: THREE.Texture;
}

export function loadWoodScan(): Promise<WoodScan | null> {
  const load = async (url: string): Promise<THREE.Texture> => {
    const t = await loadScanTexture(url, THREE.SRGBColorSpace);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  return scanOrNull(
    Promise.all([
      load(new URL('./scans/pine-color.webp', import.meta.url).href),
      load(new URL('./scans/plywood-color.webp', import.meta.url).href),
    ]).then(([pine, plywood]) => ({ pine, plywood }))
  );
}

/**
 * Lay the pine out on a box at its real size, grain along the longest side. A face up to a plank wide
 * is cut from inside one plank; a wider one shows whole planks side by side, seams included.
 */
export function layOutPine(geometry: THREE.BoxGeometry, rng: () => number): void {
  const { width, height, depth } = geometry.parameters;
  const size = [width, height, depth];
  const grain = size.indexOf(Math.max(...size));
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  // Four vertices a face
  for (let f = 0; f < p.count; f += 4) {
    const facing = [n.getX(f), n.getY(f), n.getZ(f)].findIndex((c) => Math.abs(c) > 0.5);
    // (end grain: a short piece of a plank, its longer side across)
    const sides = [0, 1, 2].filter((a) => a !== facing).sort((a, b) => size[a] - size[b]);
    const along = facing === grain ? sides[0] : grain;
    const across = facing === grain ? sides[1] : sides.find((a) => a !== grain)!;

    const planks = size[across] / PLANK_WIDTH;
    let v0: number;
    let dv: number;
    if (planks <= 1) {
      dv = Math.min(planks, 1 - 2 * INSET);
      v0 = Math.floor(rng() * PLANKS) + INSET + rng() * (1 - 2 * INSET - dv);
    } else {
      dv = Math.round(planks);
      v0 = Math.floor(rng() * PLANKS);
    }
    const u0 = rng();
    const flip = rng() < 0.5 ? -1 : 1;
    for (let i = f; i < f + 4; i++) {
      const at = [p.getX(i), p.getY(i), p.getZ(i)];
      const t = at[across] / size[across] + 0.5;
      uv.setXY(i, u0 + (flip * at[along]) / PINE_LENGTH, (v0 + t * dv) / PLANKS);
    }
  }
  uv.needsUpdate = true;
}

/** Lay the plywood out on a roof slope: sheets along z, the first course starting at the ridge (`ridgeX`). */
export function layOutPlywood(geometry: THREE.BufferGeometry, ridgeX: number): void {
  const p = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getZ(i) / SHEETS, Math.abs(p.getX(i) - ridgeX) / SHEETS);
  uv.needsUpdate = true;
}
