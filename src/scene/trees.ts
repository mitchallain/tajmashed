import * as THREE from 'three';
import { mulberry32 } from './noise';
import {
  alphaHullUV,
  buildCardMesh,
  createCardGeometry,
  createFoliageMaterial,
  createFoliageTexture,
  type CardInstance,
} from './foliage';

// ---------------------------------------------------------------------------
// Procedural trees: recursive branching merged into a single tapered-tube
// geometry per tree, plus instanced leaf-cluster cards at the twig tips.
// ---------------------------------------------------------------------------

class TubeBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  addBranch(points: THREE.Vector3[], radii: number[], sides: number, uvScale = 1): void {
    const n = points.length;
    if (n < 2) return;
    const base = this.pos.length / 3;
    const T = new THREE.Vector3();
    const N = new THREE.Vector3();
    const B = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    // initial normal
    T.subVectors(points[1], points[0]).normalize();
    tmp.set(Math.abs(T.y) < 0.9 ? 0 : 1, Math.abs(T.y) < 0.9 ? 1 : 0, 0);
    N.crossVectors(T, tmp).normalize();
    let vAcc = 0;
    const circ0 = Math.max(1, Math.round(2 * Math.PI * radii[0] * 3 * uvScale));
    for (let i = 0; i < n; i++) {
      if (i < n - 1) T.subVectors(points[i + 1], points[i]);
      else T.subVectors(points[i], points[i - 1]);
      if (i > 0 && i < n - 1) T.add(tmp.subVectors(points[i], points[i - 1]));
      T.normalize();
      // parallel transport (guard against degenerate kink)
      N.sub(tmp.copy(T).multiplyScalar(N.dot(T)));
      if (N.lengthSq() < 1e-6) {
        tmp.set(Math.abs(T.y) < 0.9 ? 0 : 1, Math.abs(T.y) < 0.9 ? 1 : 0, 0);
        N.crossVectors(T, tmp);
      }
      N.normalize();
      B.crossVectors(T, N);
      if (i > 0) vAcc += points[i].distanceTo(points[i - 1]);
      const r = radii[i];
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = N.x * ca + B.x * sa;
        const ny = N.y * ca + B.y * sa;
        const nz = N.z * ca + B.z * sa;
        this.pos.push(points[i].x + nx * r, points[i].y + ny * r, points[i].z + nz * r);
        this.nor.push(nx, ny, nz);
        this.uv.push((s / sides) * circ0, vAcc * 1.2 * uvScale);
      }
    }
    const ring = sides + 1;
    for (let i = 0; i < n - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = base + i * ring + s;
        const b = a + ring;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export interface Terminal {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  depth: number;
}

export interface GrowParams {
  maxDepth: number;
  /** children spawned per branch, indexed by depth */
  children: number[];
  /** child length relative to parent */
  lengthRatio: number[];
  /** child radius relative to parent radius at the spawn point */
  radiusRatio: number;
  /** branching angle range (radians) */
  angleMin: number;
  angleMax: number;
  /** upward (positive) or droop (negative) tendency per metre */
  tropism: number[];
  wiggle: number;
  segLen: number[];
  /** where along the parent children start (0..1) */
  spawnStart: number;
  /** collect leaf terminals at these depths and deeper */
  leafDepth: number;
  minRadius: number;
}

function sidesFor(r: number): number {
  if (r > 0.18) return 14;
  if (r > 0.08) return 10;
  if (r > 0.035) return 7;
  if (r > 0.012) return 5;
  return 3;
}

const UP = new THREE.Vector3(0, 1, 0);
/** Golden angle (rad) for phyllotactic branch placement. */
const GOLDEN_ANGLE = 2.39996;
/** Branch radius at the tip as a fraction of its base radius. */
const END_RADIUS_FRAC = 0.18;

function anyPerp(dir: THREE.Vector3): THREE.Vector3 {
  const ref = Math.abs(dir.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0);
  return new THREE.Vector3().crossVectors(dir, ref).normalize();
}

function randomPerp(dir: THREE.Vector3, rng: () => number): THREE.Vector3 {
  const a = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5);
  a.sub(dir.clone().multiplyScalar(a.dot(dir)));
  if (a.lengthSq() < 1e-6) a.set(1, 0, 0);
  return a.normalize();
}

/** Recursively grow a branch, adding its tube to `tb` and leaf terminals to `out`. */
function growBranch(
  tb: TubeBuilder,
  start: THREE.Vector3,
  dir0: THREE.Vector3,
  length: number,
  radius: number,
  depth: number,
  p: GrowParams,
  rng: () => number,
  out: Terminal[]
): void {
  const segLen = p.segLen[Math.min(depth, p.segLen.length - 1)];
  const nSeg = Math.max(2, Math.ceil(length / segLen));
  const step = length / nSeg;
  const dir = dir0.clone().normalize();
  const pts: THREE.Vector3[] = [start.clone()];
  const radii: number[] = [radius];
  const dirs: THREE.Vector3[] = [dir.clone()];
  const trop = p.tropism[Math.min(depth, p.tropism.length - 1)];
  const cur = start.clone();
  for (let i = 1; i <= nSeg; i++) {
    const t = i / nSeg;
    dir.addScaledVector(randomPerp(dir, rng), p.wiggle * (rng() - 0.2));
    dir.addScaledVector(UP, trop * step);
    dir.normalize();
    cur.addScaledVector(dir, step);
    pts.push(cur.clone());
    radii.push(Math.max(p.minRadius * 0.5, radius * (1 - t * (1 - END_RADIUS_FRAC))));
    dirs.push(dir.clone());
  }
  tb.addBranch(pts, radii, sidesFor(radius), radius > 0.05 ? 1 : 0.5);

  if (depth >= p.leafDepth) {
    for (let i = Math.floor(nSeg * 0.4); i <= nSeg; i++) {
      out.push({ pos: pts[i].clone(), dir: dirs[i].clone(), depth });
    }
  }
  if (depth >= p.maxDepth) return;

  const nChildren = p.children[Math.min(depth, p.children.length - 1)];
  let phi = rng() * Math.PI * 2;
  for (let c = 0; c < nChildren; c++) {
    const t = p.spawnStart + (1 - p.spawnStart) * ((c + 0.5 + (rng() - 0.5) * 0.6) / nChildren);
    const fi = t * nSeg;
    const i0 = Math.min(nSeg - 1, Math.floor(fi));
    const f = fi - i0;
    const sp = pts[i0].clone().lerp(pts[i0 + 1], f);
    const pd = dirs[i0].clone().lerp(dirs[i0 + 1], f).normalize();
    const pr = radii[i0] + (radii[i0 + 1] - radii[i0]) * f;
    phi += GOLDEN_ANGLE;
    // axis perpendicular to the parent, rotated around it by phi
    const perp = anyPerp(pd);
    perp.applyAxisAngle(pd, phi);
    const ang = p.angleMin + rng() * (p.angleMax - p.angleMin);
    const cd = pd.clone().multiplyScalar(Math.cos(ang)).addScaledVector(perp, Math.sin(ang)).normalize();
    const lr = p.lengthRatio[Math.min(depth, p.lengthRatio.length - 1)];
    const cl = length * lr * (1.05 - 0.55 * t) * (0.75 + rng() * 0.5);
    const cr = Math.max(p.minRadius, pr * p.radiusRatio * (0.8 + rng() * 0.3));
    if (cl < 0.05) continue;
    growBranch(tb, sp, cd, cl, cr, depth + 1, p, rng, out);
  }
}

export function createBarkMaterial(map: THREE.Texture, tint: number): THREE.MeshStandardMaterial {
  const m = map.clone();
  m.repeat.set(1, 1);
  m.needsUpdate = true;
  // Omit bumpMap on procedural tree tubes: sub-pixel 3-sided twigs can produce
  // zero screen-space position derivatives in perturbNormalArb, creating HalfFloat
  // specular fireflies in UnrealBloomPass.
  return new THREE.MeshStandardMaterial({
    map: m,
    roughness: 0.95,
    color: tint,
  });
}

// ---------------------------------------------------------------------------
// HERO: bare pecan behind the shed (IMG_3781): two trunks forking into tall
// leaders, a dense haze of fine twigs, resurrection fern along the big left
// limb and a few dark clumps of ball moss.
// ---------------------------------------------------------------------------
export function createHeroPecan(barkMat: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.name = 'HeroPecan';
  const rng = mulberry32(1847);
  const tb = new TubeBuilder();
  const terminals: Terminal[] = [];
  const limbs: { pts: THREE.Vector3[]; radii: number[] }[] = [];

  const params: GrowParams = {
    maxDepth: 4,
    children: [9, 7, 6, 4],
    lengthRatio: [0.42, 0.55, 0.55, 0.6],
    radiusRatio: 0.55,
    angleMin: 0.45,
    angleMax: 1.05,
    tropism: [0.02, 0.05, 0.03, -0.02, -0.04],
    wiggle: 0.22,
    segLen: [0.8, 0.5, 0.3, 0.18, 0.1],
    spawnStart: 0.25,
    leafDepth: 3,
    minRadius: 0.004,
  };

  // Explicit trunk/leader skeleton, then recursive lateral branching
  const leader = (
    pts: [number, number, number][],
    r0: number,
    r1: number,
    branchDepth = 1,
    branchMinT = 0.12
  ) => {
    const v = pts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    // densify with a smooth curve
    const curve = new THREE.CatmullRomCurve3(v);
    const n = Math.max(6, Math.ceil(curve.getLength() / 0.45));
    const sp = curve.getSpacedPoints(n);
    const radii = sp.map((_, i) => r0 + (r1 - r0) * Math.pow(i / n, 0.85));
    tb.addBranch(sp, radii, sidesFor(r0), 1);
    limbs.push({ pts: sp, radii });
    // laterals
    const len = curve.getLength();
    const activeLen = len * (1 - branchMinT);
    const count = Math.max(2, Math.round(activeLen * 0.9));
    let phi = rng() * 6.28;
    for (let c = 0; c < count; c++) {
      const t = branchMinT + (1 - branchMinT) * ((c + rng() * 0.8) / count);
      const sp0 = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      phi += 2.4;
      const perp = anyPerp(tan).applyAxisAngle(tan, phi);
      const ang = 0.6 + rng() * 0.5;
      const d = tan.clone().multiplyScalar(Math.cos(ang)).addScaledVector(perp, Math.sin(ang));
      d.y += 0.25;
      const rr = (r0 + (r1 - r0) * Math.pow(t, 0.85)) * (0.45 + rng() * 0.2);
      const l = (2.2 + rng() * 2.6) * (1.15 - ((t - branchMinT) / Math.max(0.01, 1 - branchMinT)) * 0.5);
      growBranch(tb, sp0, d, l, Math.max(0.02, rr), branchDepth, params, rng, terminals);
    }
  };

  // Trunk A (left) continuous from ground to crown apex (eliminates any fork radius step)
  leader(
    [
      [-0.25, -0.3, -5.25],
      [-0.3, 2.5, -5.2],
      [-0.42, 5.4, -5.15],
      [-0.5, 6.4, -5.12],
      [-0.45, 9.5, -5.25],
      [-0.6, 13.5, -5.35],
      [-0.9, 18.0, -5.4],
    ],
    0.34,
    0.03,
    1,
    0.38
  );
  // Big mossy limb sweeping up-left from Trunk A's fork (base tucked cleanly inside trunk)
  leader(
    [
      [-0.46, 5.8, -5.13],
      [-0.72, 6.7, -5.06],
      [-1.4, 8.0, -4.9],
      [-2.8, 9.9, -4.6],
      [-4.6, 11.6, -4.2],
      [-6.0, 12.6, -4.0],
    ],
    0.21,
    0.04,
    1,
    0.16
  );
  const mossyLimb = limbs[limbs.length - 1];

  // Trunk B (right) continuous from ground to crown apex
  leader(
    [
      [0.85, -0.3, -5.4],
      [0.95, 2.8, -5.4],
      [1.05, 5.8, -5.45],
      [1.12, 6.8, -5.45],
      [1.15, 10.0, -5.6],
      [1.05, 14.0, -5.7],
      [0.9, 18.5, -5.8],
    ],
    0.31,
    0.03,
    1,
    0.38
  );
  // Secondary right-sweeping forks tucked cleanly into Trunk B
  leader(
    [
      [1.08, 6.1, -5.45],
      [1.36, 7.2, -5.4],
      [2.0, 9.0, -5.3],
      [3.4, 12.0, -5.1],
      [4.6, 15.5, -4.9],
    ],
    0.18,
    0.03,
    1,
    0.16
  );
  leader(
    [
      [1.03, 5.3, -5.44],
      [1.5, 6.0, -5.3],
      [2.4, 7.0, -5.1],
      [4.2, 8.6, -4.7],
      [6.2, 10.2, -4.4],
    ],
    0.13,
    0.025,
    1,
    0.18
  );

  const mesh = new THREE.Mesh(tb.build(), barkMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // --- Resurrection fern coating the top of the big left limb ---
  const fernTex = createFoliageTexture('fern', 3);
  const fernMats = createFoliageMaterial(fernTex, { sway: 0.01, translucency: 0.5, canopyNormal: 0.5 });
  const fernCards: CardInstance[] = [];
  const mp = mossyLimb.pts;
  for (let i = 1; i < mp.length - 4; i++) {
    for (let k = 0; k < 4; k++) {
      const p = mp[i].clone().lerp(mp[i + 1], rng());
      const r = mossyLimb.radii[i];
      const tan = mp[i + 1].clone().sub(mp[i]).normalize();
      const side = randomPerp(tan, rng);
      p.addScaledVector(UP, r * 0.7).addScaledVector(side, r * 0.4);
      fernCards.push({
        pos: p,
        dir: UP.clone().addScaledVector(side, 0.6).normalize(),
        scale: 0.35 + rng() * 0.25,
        color: new THREE.Color().setHSL(0.24 + rng() * 0.04, 0.35, 0.36 + rng() * 0.1),
        canopyN: UP.clone().addScaledVector(side, 0.5).normalize(),
      });
    }
  }
  group.add(buildCardMesh(createCardGeometry(1, 0.6, alphaHullUV(fernTex)), fernMats, fernCards, rng));

  // --- Leaves, out in spring and thinning in fall (environment.ts hides them in winter) ---
  const lr = mulberry32(6021);
  const leafTex = createFoliageTexture('pecan', 4);
  const FALL = [0xc9a02e, 0xb58a2c, 0x8f6a2c, 0xa9a03a];
  const leafCards = Array.from({ length: 4200 }, (): CardInstance => {
    const t = terminals[Math.floor(lr() * terminals.length)];
    const out = new THREE.Vector3(t.pos.x * 0.4, (t.pos.y - 11) * 0.3 + 1, (t.pos.z + 5.2) * 0.4).normalize();
    return {
      pos: t.pos.clone(),
      dir: t.dir.clone().add(new THREE.Vector3((lr() - 0.5) * 0.8, -0.35 * lr(), (lr() - 0.5) * 0.8)).normalize(),
      scale: 0.65 + lr() * 0.4,
      color: new THREE.Color().setHSL(0.23 + lr() * 0.04, 0.4, 0.3 + lr() * 0.1),
      canopyN: out,
      fall: new THREE.Color(FALL[Math.floor(lr() * 4)]).multiplyScalar(0.8 + lr() * 0.4),
      leafOut: 0.15 + lr(),
    };
  });
  const leafMats = createFoliageMaterial(leafTex, { sway: 0.05, translucency: 0.6 });
  const leaves = buildCardMesh(createCardGeometry(1, 1, alphaHullUV(leafTex)), leafMats, leafCards, lr);
  leaves.name = 'PecanLeaves';
  group.add(leaves);

  // --- Ball moss clumps in the twigs (the dark tufts in IMG_3781) ---
  const hangers = terminals.filter((t) => t.depth <= 3 && t.pos.y > 5 && t.pos.y < 12);
  const ballTex = createFoliageTexture('pine', 9);
  const ballMats = createFoliageMaterial(ballTex, { sway: 0.01, translucency: 0.2 });
  const ballCards: CardInstance[] = [];
  for (let i = 0; i < 22 && hangers.length; i++) {
    const t = hangers[Math.floor(rng() * hangers.length)];
    for (let k = 0; k < 3; k++) {
      ballCards.push({
        pos: t.pos.clone(),
        dir: randomPerp(new THREE.Vector3(0, 1, 0), rng).add(new THREE.Vector3(0, rng() - 0.3, 0)).normalize(),
        scale: 0.28 + rng() * 0.15,
        color: new THREE.Color().setRGB(0.3, 0.3, 0.22),
        canopyN: new THREE.Vector3(0, 1, 0),
      });
    }
  }
  group.add(buildCardMesh(createCardGeometry(1, 1, alphaHullUV(ballTex)), ballMats, ballCards, rng));

  return group;
}

// ---------------------------------------------------------------------------
// Leafy trees (live oak, camellia, sunlit evergreen, background masses)
// ---------------------------------------------------------------------------
export interface LeafyTreeOptions {
  name: string;
  seed: number;
  base: THREE.Vector3;
  /** main trunk direction & length */
  trunkDir: THREE.Vector3;
  trunkLen: number;
  trunkRadius: number;
  /** number of scaffold limbs from the trunk top half */
  limbs: number;
  limbLen: number;
  limbSpread: number; // radians from vertical
  params: Partial<GrowParams>;
  crownCenter: THREE.Vector3;
  leafKind: 'oak' | 'camellia' | 'broad' | 'pine';
  cardSize: number;
  cardsPerTerminal: number;
  maxCards: number;
  hsl: [number, number, number];
  hslJitter?: [number, number, number];
  /** Fall colours, mixed over the crown; evergreen without them. */
  fallColors?: number[];
  translucency?: number;
  sway?: number;
  barkMat: THREE.Material;
  castShadow?: boolean;
  /** optional shared foliage materials (avoids regenerating duplicate 512x512 textures) */
  foliageMats?: ReturnType<typeof createFoliageMaterial>;
  /** extra explicit limb skeletons [points] (e.g. the camellia reaching over the lawn) */
  extraLimbs?: { pts: [number, number, number][]; r0: number; r1: number }[];
}

export interface LeafyTree {
  group: THREE.Group;
  terminals: Terminal[];
}

export function createLeafyTree(o: LeafyTreeOptions): LeafyTree {
  const group = new THREE.Group();
  group.name = o.name;
  const rng = mulberry32(o.seed);
  const tb = new TubeBuilder();
  const terminals: Terminal[] = [];
  const params: GrowParams = {
    maxDepth: 3,
    children: [6, 5, 4],
    lengthRatio: [0.6, 0.55, 0.5],
    radiusRatio: 0.6,
    angleMin: 0.5,
    angleMax: 1.1,
    tropism: [0.05, 0.02, -0.03],
    wiggle: 0.25,
    segLen: [0.6, 0.35, 0.2, 0.12],
    spawnStart: 0.3,
    leafDepth: 2,
    minRadius: 0.006,
    ...o.params,
  };

  // trunk
  const trunkEnd = o.base.clone().addScaledVector(o.trunkDir.clone().normalize(), o.trunkLen);
  const trunkPts: THREE.Vector3[] = [];
  const trunkR: number[] = [];
  const nT = Math.max(4, Math.ceil(o.trunkLen / 0.4));
  for (let i = 0; i <= nT; i++) {
    const t = i / nT;
    const p = o.base.clone().lerp(trunkEnd, t);
    p.x += Math.sin(t * 3 + o.seed) * 0.08 * t;
    p.z += Math.cos(t * 2.3 + o.seed) * 0.08 * t;
    trunkPts.push(p);
    // root flare at the base
    trunkR.push(o.trunkRadius * (1 - t * 0.35) * (1 + Math.max(0, 0.15 - t) * 3));
  }
  trunkPts[0].y -= 0.2;
  tb.addBranch(trunkPts, trunkR, sidesFor(o.trunkRadius), 1);

  // scaffold limbs radiating from the upper trunk
  let phi = rng() * 6.28;
  for (let l = 0; l < o.limbs; l++) {
    const t = 0.45 + 0.55 * ((l + rng() * 0.6) / o.limbs);
    const idx = Math.min(nT - 1, Math.floor(t * nT));
    const sp = trunkPts[idx].clone();
    phi += GOLDEN_ANGLE;
    const spread = o.limbSpread * (0.7 + rng() * 0.5) * (1.15 - t * 0.4);
    const d = new THREE.Vector3(Math.cos(phi) * Math.sin(spread), Math.cos(spread), Math.sin(phi) * Math.sin(spread));
    // bias limbs toward the crown centre
    const toCrown = o.crownCenter.clone().sub(sp).normalize();
    d.lerp(toCrown, 0.25).normalize();
    const r = trunkR[idx] * (0.5 + rng() * 0.2);
    growBranch(tb, sp, d, o.limbLen * (0.75 + rng() * 0.5), r, 0, params, rng, terminals);
  }
  for (const e of o.extraLimbs ?? []) {
    const curve = new THREE.CatmullRomCurve3(e.pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const n = Math.max(6, Math.ceil(curve.getLength() / 0.35));
    const sp = curve.getSpacedPoints(n);
    tb.addBranch(sp, sp.map((_, i) => e.r0 + (e.r1 - e.r0) * (i / n)), sidesFor(e.r0), 1);
    for (let c = 0; c < Math.round(curve.getLength() * 2.2); c++) {
      const t = 0.2 + 0.8 * rng();
      const p0 = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const d = tan.clone().addScaledVector(randomPerp(tan, rng), 0.9).normalize();
      growBranch(tb, p0, d, 0.9 + rng() * 1.1, Math.max(0.012, (e.r0 + (e.r1 - e.r0) * t) * 0.5), 1, params, rng, terminals);
    }
  }

  const wood = new THREE.Mesh(tb.build(), o.barkMat);
  wood.castShadow = o.castShadow ?? true;
  wood.receiveShadow = true;
  group.add(wood);

  // leaf cards on terminal twigs
  const mats =
    o.foliageMats ??
    createFoliageMaterial(createFoliageTexture(o.leafKind, o.seed), {
      translucency: o.translucency ?? 0.55,
      sway: o.sway ?? 0.035,
      roughness: o.leafKind === 'camellia' ? 0.42 : 0.6,
    });
  const fallRng = mulberry32(o.seed + 9000);
  const fallColor = (): THREE.Color | undefined => {
    const f = o.fallColors;
    if (!f) return undefined;
    const a = new THREE.Color(f[Math.floor(fallRng() * f.length)]);
    return a.lerp(new THREE.Color(f[0]), fallRng() * 0.6).multiplyScalar(0.8 + fallRng() * 0.4);
  };
  const cards: CardInstance[] = [];
  const shuffled = terminals.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const [h0, s0, l0] = o.hsl;
  const [hj, sj, lj] = o.hslJitter ?? [0.03, 0.08, 0.06];
  // crown extent for "outer leaves are brighter"
  let maxR = 0.001;
  for (const t of terminals) maxR = Math.max(maxR, t.pos.distanceTo(o.crownCenter));
  for (const t of shuffled) {
    for (let k = 0; k < o.cardsPerTerminal && cards.length < o.maxCards; k++) {
      const out = t.pos.clone().sub(o.crownCenter);
      const rel = out.length() / maxR;
      const n = out.normalize().add(new THREE.Vector3(0, 0.35, 0)).normalize();
      const dir = t.dir.clone().lerp(n, 0.4).add(new THREE.Vector3((rng() - 0.5) * 0.8, (rng() - 0.2) * 0.6, (rng() - 0.5) * 0.8)).normalize();
      const pos = t.pos.clone().add(new THREE.Vector3((rng() - 0.5) * 0.15, (rng() - 0.5) * 0.15, (rng() - 0.5) * 0.15));
      const light = l0 + (rng() - 0.5) * lj * 2 + (rel - 0.6) * 0.06 + (pos.y - o.crownCenter.y) * 0.004;
      cards.push({
        pos,
        dir,
        scale: o.cardSize * (0.75 + rng() * 0.5),
        color: new THREE.Color().setHSL(h0 + (rng() - 0.5) * hj * 2, s0 + (rng() - 0.5) * sj * 2, Math.max(0.05, light)),
        canopyN: n,
        fall: fallColor(),
      });
    }
  }
  const geo = createCardGeometry(1, 1, mats.material.map ? alphaHullUV(mats.material.map) : null);
  group.add(buildCardMesh(geo, mats, cards, rng, o.castShadow ?? true));
  return { group, terminals };
}

/** Tall loblolly pine: straight bare trunk, needle tufts in a small high crown. */
export function createPine(base: THREE.Vector3, height: number, seed: number, barkMat: THREE.Material, needles: ReturnType<typeof createFoliageMaterial>): THREE.Group {
  const g = new THREE.Group();
  const rng = mulberry32(seed);
  const tb = new TubeBuilder();
  const terminals: Terminal[] = [];
  const pts: THREE.Vector3[] = [];
  const rr: number[] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(new THREE.Vector3(base.x + Math.sin(t * 2 + seed) * 0.3 * t, base.y + height * t, base.z + Math.cos(t * 1.7 + seed) * 0.3 * t));
    rr.push(0.28 * (1 - t * 0.85));
  }
  tb.addBranch(pts, rr, 8, 1);
  const params: GrowParams = {
    maxDepth: 2,
    children: [4, 3],
    lengthRatio: [0.5, 0.5],
    radiusRatio: 0.5,
    angleMin: 1.0,
    angleMax: 1.5,
    tropism: [0.08, 0.05],
    wiggle: 0.2,
    segLen: [0.6, 0.4, 0.25],
    spawnStart: 0.3,
    leafDepth: 1,
    minRadius: 0.01,
  };
  const crownBase = 0.62;
  for (let i = 0; i < 9; i++) {
    const t = crownBase + (1 - crownBase) * (i / 9);
    const idx = Math.floor(t * n);
    const a = rng() * Math.PI * 2;
    const d = new THREE.Vector3(Math.cos(a), 0.35 + rng() * 0.3, Math.sin(a));
    growBranch(tb, pts[idx], d, (2.4 + rng() * 1.6) * (1.2 - t * 0.5), 0.06, 0, params, rng, terminals);
  }
  const wood = new THREE.Mesh(tb.build(), barkMat);
  wood.castShadow = false;
  g.add(wood);
  const top = pts[n];
  const cards: CardInstance[] = terminals.map((t) => ({
    pos: t.pos,
    dir: t.dir.clone().add(new THREE.Vector3(0, 0.6, 0)).normalize(),
    scale: 1.2 + rng() * 0.8,
    color: new THREE.Color().setHSL(0.24 + rng() * 0.03, 0.32, 0.22 + rng() * 0.06),
    canopyN: t.pos.clone().sub(top).add(new THREE.Vector3(0, 1.5, 0)).normalize(),
  }));
  g.add(buildCardMesh(createCardGeometry(1, 1, needles.material.map ? alphaHullUV(needles.material.map) : null), needles, cards, rng, false));
  return g;
}
