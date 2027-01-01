import * as THREE from 'three';

// The apron's pavers wear pieces of a scanned brick floor (Poly Haven, CC0: see scans/CREDITS.md): 16
// bricks in a 4x4 atlas, each paver showing one of them, turned or mirrored, so few look alike.
// If the files don't arrive in time the pavers keep their painted texture (textures.ts).

const COLS = 4;
const ROWS = 4;
/** Kept clear round each piece, as a fraction of it: mipmaps blend neighbouring pieces. */
const INSET = 0.03;
const TIMEOUT_MS = 5000;

export interface BrickScan {
  color: THREE.Texture;
  normal: THREE.Texture;
  /** Occlusion in red, roughness in green. */
  arm: THREE.Texture;
}

/** Start early in the boot: it only costs the wait that's left when the shed is built. */
export async function loadBrickScan(): Promise<BrickScan | null> {
  const loader = new THREE.TextureLoader();
  const load = async (url: string, colorSpace: THREE.ColorSpace): Promise<THREE.Texture> => {
    const t = await loader.loadAsync(url);
    t.colorSpace = colorSpace;
    t.anisotropy = 8;
    return t;
  };
  const files = Promise.all([
    load(new URL('./scans/brick-color.webp', import.meta.url).href, THREE.SRGBColorSpace),
    load(new URL('./scans/brick-normal.webp', import.meta.url).href, THREE.NoColorSpace),
    load(new URL('./scans/brick-arm.webp', import.meta.url).href, THREE.NoColorSpace),
  ]).then(([color, normal, arm]) => ({ color, normal, arm }));
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS));
  return Promise.race([files, late]).catch(() => null);
}

/** Each paver picks its piece with the `aPiece` attribute (see `brickPieces`). */
export function createScannedBrickMaterial(scan: BrickScan): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: scan.color,
    normalMap: scan.normal,
    roughnessMap: scan.arm,
    aoMap: scan.arm,
    roughness: 1.1,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aPiece;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vMapUv = aPiece.xy + uv * aPiece.zw;
        vNormalMapUv = vMapUv;
        vRoughnessMapUv = vMapUv;
        vAoMapUv = vMapUv;`
      );
  };
  material.customProgramCacheKey = () => 'tj-scanned-brick';
  return material;
}

/**
 * Lay the texture out in the brick's own proportions: the long thin sides of a box otherwise squeeze
 * a whole brick top into their height. `w`, `h`, `d` are the box's size.
 */
export function layOutBrick(geometry: THREE.BufferGeometry, w: number, h: number, d: number): void {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i));
    const ny = Math.abs(n.getY(i));
    const nz = Math.abs(n.getZ(i));
    const x = p.getX(i) / w + 0.5;
    const y = p.getY(i) / d + (0.5 * h) / d;
    const z = p.getZ(i) / d + 0.5;
    if (ny >= nx && ny >= nz) uv.setXY(i, x, 1 - z);
    else if (nz >= nx) uv.setXY(i, x, y);
    else uv.setXY(i, (z * d) / w, y);
  }
  uv.needsUpdate = true;
}

/**
 * One atlas piece per brick, as uv offset (xy) and scale (zw); negative scales mirror it.
 * `lengths` are the bricks' lengths as a fraction of a whole one: cut bricks show part of a piece.
 */
export function brickPieces(lengths: readonly number[], rng: () => number): Float32Array {
  const out = new Float32Array(lengths.length * 4);
  const count = COLS * ROWS;
  // Never the same piece as either of the two bricks before
  let last = -1;
  let before = -1;
  lengths.forEach((length, i) => {
    let piece = Math.floor(rng() * count);
    while (piece === last || piece === before) piece = (piece + 1) % count;
    before = last;
    last = piece;
    const u0 = ((piece % COLS) + INSET) / COLS;
    const v0 = (Math.floor(piece / COLS) + INSET) / ROWS;
    const du = ((1 - 2 * INSET) / COLS) * Math.min(1, length);
    const dv = (1 - 2 * INSET) / ROWS;
    const flipU = rng() < 0.5;
    const flipV = rng() < 0.5;
    out.set([flipU ? u0 + du : u0, flipV ? v0 + dv : v0, flipU ? -du : du, flipV ? -dv : dv], i * 4);
  });
  return out;
}
