import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { mulberry32 } from './noise.ts';

// Loose stones round and under the shed (IMG_3781, IMG_0576): pale crushed rock in the bed at the front-left
// corner and along the left wall, tan gravel heaped in the dark between the piers. Only the edges
// of the crawlspace get stones: nothing further in can be seen.

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** The piers: 4 across, 3 deep, each two courses of solid 8x16 in block. */
export const PIER = { width: 0.4, depth: 0.2 } as const;
export const PIER_XS: readonly number[] = [-SHED.halfW + 0.26, -0.72, 0.72, SHED.halfW - 0.26];
export const PIER_ZS: readonly number[] = [-SHED.halfD + 0.26, 0, SHED.halfD - 0.22];

/** The pale bed in front of the corner, round the liriope. */
export const ROCK_BED: Readonly<Rect> = {
  x0: -SHED.halfW - 0.95,
  x1: SHED.brickMinX - 0.01,
  z0: SHED.halfD - 0.55,
  z1: SHED.halfD + 0.62,
};

/** Top of the ground the stones lie on. */
const GROUND_Y = 0.011;
/** How far the pale strip reaches out from the left wall, and the gravel from the other walls. */
const STRIP = 0.33;
const SPILL = 0.16;
/** How far in from the shed's edge the gravel goes, thinning out. */
const REACH = 0.42;

export interface Stone {
  x: number;
  y: number;
  z: number;
  /** Half its width, height and depth. */
  size: [number, number, number];
  turn: number;
  /** Linear colour. */
  color: [number, number, number];
}

function inPier(x: number, z: number): boolean {
  return PIER_XS.some((px) => Math.abs(x - px) < PIER.width / 2) && PIER_ZS.some((pz) => Math.abs(z - pz) < PIER.depth / 2);
}

function stoneColor(rng: () => number, pale: boolean): [number, number, number] {
  const roll = rng();
  const drift = 0.85 + rng() * 0.3;
  let c: [number, number, number];
  if (pale) {
    if (roll < 0.58) c = [0.66, 0.65, 0.62]; // off-white
    else if (roll < 0.86) c = [0.36, 0.36, 0.355]; // grey
    else if (roll < 0.94) c = [0.19, 0.19, 0.195]; // slate
    else c = [0.4, 0.33, 0.25]; // tan
  } else if (roll < 0.5) c = [0.42, 0.36, 0.28];
  else if (roll < 0.8) c = [0.34, 0.32, 0.29];
  else if (roll < 0.9) c = [0.58, 0.55, 0.5];
  else c = [0.22, 0.17, 0.13];
  return [c[0] * drift, c[1] * drift, c[2] * drift];
}

/** One stone per cell of a jittered grid, so the ground is covered evenly. `keep` is the chance (0..1) at a spot. */
function scatter(rect: Rect, cell: number, rng: () => number, pale: boolean, keep: (x: number, z: number) => number, out: Stone[]): void {
  for (let gz = rect.z0; gz < rect.z1; gz += cell) {
    for (let gx = rect.x0; gx < rect.x1; gx += cell) {
      const x = gx + rng() * cell;
      const z = gz + rng() * cell;
      const k = keep(x, z);
      if (rng() >= k || x > rect.x1 || z > rect.z1 || inPier(x, z)) continue;
      const r = cell * (0.42 + Math.pow(rng(), 2) * 0.45);
      const h = r * (0.6 + rng() * 0.3);
      // Full cover piles up a little: some stones ride on the others
      const lift = k > 0.8 && rng() < 0.35 ? r * 0.7 : 0;
      out.push({
        x,
        y: GROUND_Y + h * 0.45 + lift,
        z,
        size: [r * (1 + rng() * 0.4), h, r * (0.8 + rng() * 0.3)],
        turn: rng() * Math.PI * 2,
        color: stoneColor(rng, pale),
      });
    }
  }
}

/** `pale`: the bed and the strip along the left wall, out in the light. `crawl`: under the shed's edges. */
export function layGravel(): { pale: Stone[]; crawl: Stone[] } {
  const rng = mulberry32(60611);
  const pale: Stone[] = [];
  const crawl: Stone[] = [];
  const { halfW, halfD } = SHED;

  // (spilling over the bed's open side, which hides its edge)
  scatter({ ...ROCK_BED, x0: ROCK_BED.x0 - 0.07 }, 0.032, rng, true, (x) => Math.min(1, 0.4 + (x - ROCK_BED.x0 + 0.07) / 0.12), pale);
  // Ragged along the lawn
  scatter({ x0: -halfW - STRIP, x1: -halfW + 0.12, z0: -halfD - 0.05, z1: ROCK_BED.z0 }, 0.034, rng, true, (x) => Math.min(1, (x + halfW + STRIP) / 0.1 + 0.35), pale);

  const inside = (x: number, z: number): number => {
    // (the left and front-left are the pale stones')
    if (x < -halfW + 0.12 || (x < ROCK_BED.x1 && z > ROCK_BED.z0)) return 0;
    const fromEdge = Math.min(x + halfW, halfW - x, halfD - z, z + halfD);
    if (fromEdge < 0) return 1 + fromEdge / SPILL;
    return 1.25 * (1 - fromEdge / REACH);
  };
  scatter({ x0: -halfW, x1: halfW + SPILL, z0: -halfD - SPILL, z1: halfD - 0.03 }, 0.046, rng, false, inside, crawl);
  return { pale, crawl };
}

/**
 * A worn, broken stone about 1 in radius: a sphere with flats knocked off it. The underside is left out (never seen), and
 * the lower part is darkened, for the shade between stones: they cast no shadows (see shed.ts).
 */
export function createStoneGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const flats = Array.from({ length: 9 }, () => {
    const n = new THREE.Vector3(rng() * 2 - 1, rng() * 1.3 - 0.3, rng() * 2 - 1).normalize();
    return { n, d: 0.56 + rng() * 0.26 };
  });
  const source = new THREE.IcosahedronGeometry(1, detail);
  const from = source.attributes.position;
  const uvs = source.attributes.uv;
  // Same place, same vertex: smooth normals need shared corners
  const index = new Map<string, number>();
  const position: number[] = [];
  const uv: number[] = [];
  const faces: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < from.count; i += 3) {
    const face: number[] = [];
    let top = -1;
    for (let j = i; j < i + 3; j++) {
      v.fromBufferAttribute(from, j);
      top = Math.max(top, v.y);
      const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
      let at = index.get(key);
      if (at === undefined) {
        at = position.length / 3;
        index.set(key, at);
        v.multiplyScalar(0.94 + rng() * 0.16);
        for (const { n, d } of flats) v.addScaledVector(n, -Math.max(0, v.dot(n) - d));
        position.push(v.x, v.y, v.z);
        uv.push(uvs.getX(j), uvs.getY(j));
      }
      face.push(at);
    }
    if (top > -0.45) faces.push(...face);
  }
  source.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(faces);
  g.computeVertexNormals();
  const color: number[] = [];
  for (let i = 1; i < position.length; i += 3) {
    const shade = 0.3 + 0.7 * THREE.MathUtils.clamp((position[i] + 0.6) / 0.95, 0, 1);
    color.push(shade, shade, shade);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return g;
}

/** `stones` shared out over a few shapes, one instanced mesh each. */
export function createGravelMeshes(stones: readonly Stone[], material: THREE.Material, detail: number, shapes: number): THREE.InstancedMesh[] {
  const at = new THREE.Object3D();
  const color = new THREE.Color();
  return Array.from({ length: shapes }, (_, s) => {
    const mine = stones.filter((_, i) => i % shapes === s);
    const mesh = new THREE.InstancedMesh(createStoneGeometry(911 + s * 37, detail), material, mine.length);
    mine.forEach((stone, i) => {
      at.position.set(stone.x, stone.y, stone.z);
      // (a slight tip, or the flats all face the same few ways)
      at.rotation.set(Math.sin(i * 2.4) * 0.35, stone.turn, Math.cos(i * 1.7) * 0.35);
      at.scale.set(...stone.size);
      at.updateMatrix();
      mesh.setMatrixAt(i, at.matrix);
      mesh.setColorAt(i, color.setRGB(...stone.color));
    });
    mesh.receiveShadow = true;
    return mesh;
  });
}
