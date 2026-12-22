import * as THREE from 'three';
import { SHED } from './dimensions';
import type { TextureBundle } from './textures';
import { createBall, type BallBlocker, type BallController } from './ball';
import { FALLEN_BLOOMS, type DoorState } from './yard';
import { ENV_UNIFORMS, mulberry32 } from './noise';
import { createLawn, type GroundRect } from './grass';
import { createFence } from './fence';
import { createFoliageMaterial, createFoliageTexture, sortInstancesToward } from './foliage';
import { createBarkMaterial, createHeroPecan, createLeafyTree, createPine, type Terminal } from './trees';
import { createTrampleField, type TrampleField } from './trample';
import { createBlowingLeaves, type BlowingLeaves } from './blowingLeaves';

export interface EnvironmentController {
  group: THREE.Group;
  /** Draggable fetch ball. */
  ball: BallController;
  /** Feed the current sun so foliage translucency follows time of day. */
  syncSun: (sun: THREE.DirectionalLight) => void;
  /** Fraction of grass blades drawn (quality setting). */
  setGrassDensity: (density: number) => void;
  /** Camera-dependent level of detail (grass chunks); call once per frame. */
  updateLod: (camera: THREE.Camera) => void;
  /** Where the grass is pressed flat (paws, naps, the rolling ball); render it each frame. */
  trample: TrampleField;
  /** A dead leaf blowing across the yard now and then. */
  leaves: BlowingLeaves;
  /** `doors`: open/closed or the eased door swing; `ballBlockers`: moving bodies the ball bounces off. */
  update: (dt: number, elapsed: number, doors?: DoorState, ballBlockers?: readonly BallBlocker[]) => void;
  /** Materials that show footprints in the snow (the ground). */
  snowPrintMaterials: THREE.Material[];
  /** Christmas mode's snow cover 0..1: the grass sinks into it, the distant tree line whitens. */
  setSnowCover: (amount: number) => void;
}

// ---------------------------------------------------------------------------
// Ground exclusions: no grass under the shed, on the bricks or in the rock bed
// ---------------------------------------------------------------------------
const EXCLUSIONS: GroundRect[] = [
  // shed footprint + skirt + crawlspace gravel
  { minX: -SHED.halfW - 0.08, minZ: -SHED.halfD - 0.08, maxX: SHED.halfW + 0.08, maxZ: SHED.halfD + 0.02 },
  // brick apron
  { minX: SHED.brickMinX - 0.03, minZ: SHED.halfD - 0.02, maxX: SHED.brickMaxX + 0.03, maxZ: SHED.halfD + SHED.brickDepth + 0.03 },
  // white river-rock bed at the front-left corner
  { minX: -SHED.halfW - 0.97, minZ: SHED.halfD - 0.57, maxX: SHED.brickMinX + 0.02, maxZ: SHED.halfD + 0.66 },
  // pebble drip strip along the left wall
  { minX: -SHED.halfW - 0.38, minZ: -SHED.halfD - 0.05, maxX: -SHED.halfW, maxZ: SHED.halfD },
];

/** Camellia japonica bloom: three cupped rings of petals + a stamen boss (vertex coloured). */
function createCamelliaBloomGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const pink = new THREE.Color(0xe0577f);
  const pale = new THREE.Color(0xf6b7c8);
  const deep = new THREE.Color(0xb32f5a);
  const rings = [
    { n: 7, len: 0.05, wid: 0.034, tilt: 0.25, off: 0.0 },
    { n: 6, len: 0.04, wid: 0.028, tilt: 0.7, off: 0.4 },
    { n: 5, len: 0.028, wid: 0.022, tilt: 1.1, off: 0.9 },
  ];
  const tmp = new THREE.Vector3();
  for (const [ri, r] of rings.entries()) {
    for (let p = 0; p < r.n; p++) {
      const a = (p / r.n) * Math.PI * 2 + r.off;
      const base = pos.length / 3;
      // 3x3 grid petal, cupped
      for (let j = 0; j <= 2; j++) {
        for (let i = 0; i <= 2; i++) {
          const u = i / 2 - 0.5;
          const v = j / 2;
          const w = r.wid * (1 - Math.pow(v - 0.55, 2) * 1.6) * 1.1;
          // local: x across, y along petal (outward), z up
          let x = u * w;
          let y = v * r.len;
          let z = Math.abs(u) * w * 0.35 + v * v * r.len * 0.15;
          // tilt up around x
          const ty = y * Math.cos(r.tilt) - z * Math.sin(r.tilt);
          const tz = y * Math.sin(r.tilt) + z * Math.cos(r.tilt);
          y = ty;
          z = tz;
          tmp.set(x * Math.cos(a) - y * Math.sin(a), z + ri * 0.004, x * Math.sin(a) + y * Math.cos(a));
          pos.push(tmp.x, tmp.y, tmp.z);
          const c = deep.clone().lerp(pink, Math.min(1, v * 1.6)).lerp(pale, Math.max(0, v - 0.6) * 1.2 * (1 - ri * 0.25));
          col.push(c.r, c.g, c.b);
        }
      }
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const k = base + j * 3 + i;
          idx.push(k, k + 1, k + 4, k, k + 4, k + 3);
        }
      }
    }
  }
  // stamen boss
  const boss = new THREE.CylinderGeometry(0.008, 0.011, 0.018, 10, 1);
  boss.translate(0, 0.018, 0);
  const bp = boss.attributes.position;
  const base = pos.length / 3;
  for (let i = 0; i < bp.count; i++) {
    pos.push(bp.getX(i), bp.getY(i), bp.getZ(i));
    col.push(0.95, 0.78, 0.25);
  }
  const bi = boss.index!;
  for (let i = 0; i < bi.count; i++) idx.push(bi.getX(i) + base);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Slightly curled leaf quad lying flat (XZ), for leaf litter. */
function createLitterGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 3, 3);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    p.setY(i, x * x * 0.35 + Math.max(0, -z - 0.2) * 0.25);
  }
  g.computeVertexNormals();
  return g;
}

/** Awaited between build stages so the loading screen can paint. */
export type YieldFn = (label?: string) => Promise<void>;

export async function createEnvironment(
  textures: TextureBundle,
  yieldTo: YieldFn = () => Promise.resolve()
): Promise<EnvironmentController> {
  const group = new THREE.Group();
  group.name = 'BackyardEnvironment';
  const rng = mulberry32(4242);
  const backdropSnow = { value: 0 };

  // =========================================================================
  // 1. LAWN: shared dormant olive/straw albedo on the ground + ~200k blades
  // =========================================================================
  const trample = createTrampleField();
  const lawn = createLawn({
    exclusions: EXCLUSIONS,
    inner: { minX: -7, minZ: -2.5, maxX: 7, maxZ: 10 },
    outer: { minX: -13, minZ: -6, maxX: 13, maxZ: 15 },
    groundRadius: 60,
    trample: trample.uniforms,
  });
  group.add(lawn.group);

  // =========================================================================
  // 2. LIRIOPE: arching strap-leaf clumps at the front-left corner (IMG_3781)
  // =========================================================================
  {
    const SEG = 8;
    const strap = new THREE.PlaneGeometry(1, 1, 1, SEG);
    const p = strap.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) + 0.5; // 0..1 along the leaf
      const x = p.getX(i);
      const w = 0.016 * (1 - t * 0.7);
      // arch: rise then droop outward
      p.setXYZ(i, x * w * 2, t * (1 - 0.62 * t) * 1.0, t * (0.25 + t * 0.55));
    }
    strap.computeVertexNormals();
    const lirMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, side: THREE.DoubleSide });
    const clumps: [number, number, number][] = [
      [-2.62, SHED.halfD + 0.38, 1.0],
      [-2.98, SHED.halfD + 0.12, 0.9],
      [-2.4, SHED.halfD + 0.05, 0.75],
      [-3.3, SHED.halfD + 0.42, 0.7],
    ];
    const perClump = 200;
    const lir = new THREE.InstancedMesh(strap, lirMat, clumps.length * perClump);
    const m = new THREE.Object3D();
    const c = new THREE.Color();
    let k = 0;
    for (const [cx, cz, sc] of clumps) {
      for (let i = 0; i < perClump; i++) {
        const r = Math.sqrt(rng()) * 0.07 * sc;
        const a = rng() * Math.PI * 2;
        m.position.set(cx + Math.cos(a) * r, 0.0, cz + Math.sin(a) * r);
        m.rotation.set(0, rng() * Math.PI * 2, 0);
        m.rotateX(0.05 - rng() * 0.45);
        const L = (0.38 + rng() * 0.32) * sc;
        m.scale.set(1, L, L * (0.6 + rng() * 0.8));
        m.updateMatrix();
        lir.setMatrixAt(k, m.matrix);
        const y = rng();
        if (y < 0.1) c.setRGB(0.36, 0.33, 0.14);
        else c.setRGB(0.09 + rng() * 0.05, 0.17 + rng() * 0.07, 0.05 + rng() * 0.03);
        lir.setColorAt(k, c);
        k++;
      }
    }
    lir.instanceMatrix.needsUpdate = true;
    if (lir.instanceColor) lir.instanceColor.needsUpdate = true;
    lir.castShadow = true;
    lir.receiveShadow = true;
    lir.userData.noAO = true;
    lir.name = 'Liriope';
    group.add(lir);
  }

  // =========================================================================
  // 3. WEATHERED GRAY DOG-EARED CEDAR FENCE (back + right runs only)
  // =========================================================================
  group.add(
    createFence([
      [-11, -6.4, 11.5, -6.4],
      [11.5, -6.4, 11.5, 3.5],
    ])
  );

  await yieldTo('Growing the pecan');

  // =========================================================================
  // 4. TREES
  // =========================================================================
  const treesGroup = new THREE.Group();
  treesGroup.name = 'Trees';
  const pecanBark = createBarkMaterial(textures.barkColor, 0xf2ece4);
  const oakBark = createBarkMaterial(textures.barkColor, 0x9a9288);
  const camelliaBark = createBarkMaterial(textures.barkColor, 0x9c968a);

  // A. Hero bare pecan behind the shed (with resurrection fern + moss)
  treesGroup.add(createHeroPecan(pecanBark));

  await yieldTo('Leafing out the oaks');

  // B. Dense dark southern live oak (left, behind the fence line)
  const liveOak = createLeafyTree({
    name: 'LiveOak',
    seed: 11,
    base: new THREE.Vector3(-8.6, 0, -5.4),
    trunkDir: new THREE.Vector3(0.18, 1, 0.1),
    trunkLen: 3.6,
    trunkRadius: 0.5,
    limbs: 9,
    limbLen: 5.2,
    limbSpread: 1.05,
    params: { children: [6, 5, 5], lengthRatio: [0.55, 0.5, 0.45], tropism: [0.06, 0.0, -0.05] },
    crownCenter: new THREE.Vector3(-7.4, 7.2, -3.8),
    leafKind: 'oak',
    cardSize: 1.0,
    cardsPerTerminal: 1,
    maxCards: 4200,
    hsl: [0.25, 0.52, 0.21],
    hslJitter: [0.03, 0.08, 0.06],
    translucency: 0.45,
    barkMat: oakBark,
    // long low limb reaching toward the yard: its leaves throw the dappled
    // shade across the shed's left wall (IMG_3781)
    extraLimbs: [
      { pts: [[-8.4, 2.8, -5.2], [-7.9, 4.2, -3.0], [-7.2, 5.0, -0.4], [-6.6, 5.3, 1.6], [-6.3, 5.6, 2.6]], r0: 0.2, r1: 0.04 },
    ],
  });
  treesGroup.add(liveOak.group);

  // C. Camellia at the front-left whose glossy leaves frame the top-left corner
  //    and whose shade falls on the foreground lawn (not on the facade).
  const camellia = createLeafyTree({
    name: 'Camellia',
    seed: 23,
    base: new THREE.Vector3(-7.6, 0, 12.6),
    trunkDir: new THREE.Vector3(0.25, 1, -0.1),
    trunkLen: 1.6,
    trunkRadius: 0.16,
    limbs: 6,
    limbLen: 2.6,
    limbSpread: 0.75,
    params: {
      children: [5, 4, 3],
      lengthRatio: [0.55, 0.5, 0.45],
      segLen: [0.4, 0.25, 0.15, 0.1],
      tropism: [0.06, 0.02, -0.04],
    },
    crownCenter: new THREE.Vector3(-6.8, 3.4, 12.0),
    leafKind: 'camellia',
    cardSize: 0.75,
    cardsPerTerminal: 1,
    maxCards: 2200,
    hsl: [0.3, 0.38, 0.2],
    hslJitter: [0.02, 0.06, 0.05],
    translucency: 0.35,
    barkMat: camelliaBark,
    extraLimbs: [
      { pts: [[-7.3, 1.4, 12.4], [-6.0, 3.0, 11.9], [-4.6, 4.4, 11.4], [-3.4, 5.4, 11.0]], r0: 0.09, r1: 0.025 },
      { pts: [[-7.2, 1.6, 12.5], [-6.3, 2.8, 12.9], [-5.4, 4.0, 13.4]], r0: 0.07, r1: 0.02 },
    ],
  });
  treesGroup.add(camellia.group);

  // Camellia blooms on the shrub + fallen on the lawn (the fallen ones sink under the snow)
  let bloomMesh: THREE.InstancedMesh | null = null;
  let fallenBloomsFrom = 0;
  const fallenBloomY: number[] = [];
  let bloomSink = 0;
  const bloomGeo = createCamelliaBloomGeometry();
  const bloomMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.5,
    side: THREE.DoubleSide,
  });
  {
    const spots: { pos: THREE.Vector3; dir: THREE.Vector3; s: number }[] = [];
    const camTerms = camellia.terminals.filter((t: Terminal) => t.depth >= 2);
    for (let i = 0; i < 70 && camTerms.length; i++) {
      const t = camTerms[Math.floor(rng() * camTerms.length)];
      spots.push({ pos: t.pos.clone(), dir: t.dir.clone().add(new THREE.Vector3(0, 0.4, 0.4)).normalize(), s: 1.1 + rng() * 0.5 });
    }
    // fallen blooms scattered on the lawn in front of the shed (IMG_3781)
    fallenBloomsFrom = spots.length;
    for (const { x, z } of FALLEN_BLOOMS) {
      spots.push({
        pos: new THREE.Vector3(x, 0.03, z),
        dir: new THREE.Vector3((rng() - 0.5) * 0.6, 1, (rng() - 0.5) * 0.6).normalize(),
        s: 0.95 + rng() * 0.3,
      });
    }
    const blooms = new THREE.InstancedMesh(bloomGeo, bloomMat, spots.length);
    const q = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    const m = new THREE.Matrix4();
    spots.forEach((s, i) => {
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), s.dir);
      q2.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28);
      q.multiply(q2);
      m.compose(s.pos, q, new THREE.Vector3(s.s, s.s, s.s));
      blooms.setMatrixAt(i, m);
    });
    blooms.instanceMatrix.needsUpdate = true;
    blooms.computeBoundingSphere();
    blooms.castShadow = true;
    blooms.receiveShadow = true;
    blooms.name = 'CamelliaBlooms';
    treesGroup.add(blooms);
    bloomMesh = blooms;
    for (let i = fallenBloomsFrom; i < spots.length; i++) fallenBloomY.push(blooms.instanceMatrix.array[i * 16 + 13]);
  }

  // D. Sunlit broadleaf evergreen mass on the right (IMG_3781 right edge)
  const rightTree = createLeafyTree({
    name: 'RightTree',
    seed: 37,
    base: new THREE.Vector3(8.4, 0, -4.2),
    trunkDir: new THREE.Vector3(-0.1, 1, 0.05),
    trunkLen: 3.4,
    trunkRadius: 0.36,
    limbs: 8,
    limbLen: 4.6,
    limbSpread: 0.85,
    params: { children: [6, 5, 4], tropism: [0.08, 0.03, -0.02] },
    crownCenter: new THREE.Vector3(7.8, 6.8, -3.6),
    leafKind: 'broad',
    cardSize: 1.05,
    cardsPerTerminal: 1,
    maxCards: 3400,
    hsl: [0.22, 0.4, 0.27],
    hslJitter: [0.03, 0.08, 0.06],
    translucency: 0.7,
    barkMat: oakBark,
  });
  treesGroup.add(rightTree.group);

  await yieldTo('Planting the tree line');

  // E. Background: distant broadleaf masses + tall loblolly pines
  const bgSpecs: [number, number, number, number, 'oak' | 'broad'][] = [
    [-21, -16, 1.0, 51, 'oak'],
    [-14, -26, 0.9, 52, 'broad'],
    [15, -26, 0.85, 53, 'oak'],
    [22, -15, 1.0, 54, 'broad'],
    [26, -3, 1.1, 55, 'oak'],
    [-26, -4, 1.1, 56, 'broad'],
    [24, 12, 1.0, 57, 'oak'],
    [-23, 14, 1.05, 58, 'oak'],
  ];
  const bgOakMats = createFoliageMaterial(createFoliageTexture('oak', 51), {
    translucency: 0.4,
    sway: 0.035,
    roughness: 0.6,
  });
  const bgBroadMats = createFoliageMaterial(createFoliageTexture('broad', 52), {
    translucency: 0.4,
    sway: 0.035,
    roughness: 0.6,
  });
  for (const [x, z, s, seed, kind] of bgSpecs) {
    const t = createLeafyTree({
      name: 'BackgroundTree',
      seed,
      base: new THREE.Vector3(x, 0, z),
      trunkDir: new THREE.Vector3(0, 1, 0),
      trunkLen: 2.8 * s,
      trunkRadius: 0.4 * s,
      limbs: 7,
      limbLen: 4.2 * s,
      limbSpread: 0.9,
      params: { maxDepth: 2, children: [6, 5], leafDepth: 1, tropism: [0.08, 0.02] },
      crownCenter: new THREE.Vector3(x, 6.2 * s, z),
      leafKind: kind,
      cardSize: 2.0 * s,
      cardsPerTerminal: 1,
      maxCards: 700,
      hsl: kind === 'oak' ? [0.25, 0.38, 0.17] : [0.23, 0.38, 0.22],
      translucency: 0.4,
      barkMat: oakBark,
      foliageMats: kind === 'oak' ? bgOakMats : bgBroadMats,
      castShadow: false,
    });
    treesGroup.add(t.group);
  }
  const needleMats = createFoliageMaterial(createFoliageTexture('pine', 2), { sway: 0.05, translucency: 0.3 });
  const pines: [number, number, number][] = [
    [-6.5, -44, 11],
    [4.5, -48, 12],
    [-15, -46, 12],
  ];
  pines.forEach(([x, z, h], i) => treesGroup.add(createPine(new THREE.Vector3(x, 0, z), h, 300 + i, oakBark, needleMats)));

  group.add(treesGroup);

  // Leaf cards that cast sun shadows: kept sorted front-to-back toward the light (see syncSun)
  const leafCasters: THREE.InstancedMesh[] = [];
  treesGroup.traverse((o) => {
    if (o instanceof THREE.InstancedMesh && o.castShadow && o.customDepthMaterial && o.renderOrder >= 0) leafCasters.push(o);
  });
  const leafSortDir = new THREE.Vector3();
  let leafSortValid = false;

  // F. Distant tree-line backdrop ring so the horizon beyond the fence isn't empty
  const backdropMat = (() => {
    const W = 2048;
    const H = 256;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    const r2 = mulberry32(909);
    // Rows of individual rounded tree crowns (clusters of blobs) + a few pine tops
    const row = (baseH: number, amp: number, rgb: [number, number, number], step: number) => {
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fillRect(0, H - baseH * 0.6, W, baseH);
      for (let x = -20; x < W + 20; x += step * (0.6 + r2() * 0.8)) {
        const h = baseH + r2() * amp;
        const rad = 14 + r2() * 22;
        const blobs = 5 + Math.floor(r2() * 5);
        for (let k = 0; k < blobs; k++) {
          const bx = x + (r2() - 0.5) * rad * 1.6;
          const by = H - h + r2() * rad * 1.2;
          const br = rad * (0.45 + r2() * 0.5);
          const v = 0.85 + r2() * 0.3;
          ctx.fillStyle = `rgb(${rgb[0] * v},${rgb[1] * v},${rgb[2] * v})`;
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillRect(bx - br, by, br * 2, H - by);
        }
        if (r2() < 0.08) {
          // loblolly pine poking above the canopy
          const ph = h + 30 + r2() * 40;
          ctx.fillRect(x, H - ph, 2.5, ph - h + 10);
          for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            ctx.ellipse(x + (r2() - 0.5) * 18, H - ph + (r2() - 0.3) * 12, 9 + r2() * 8, 6 + r2() * 4, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    };
    row(105, 45, [92, 110, 92], 34);
    row(75, 40, [62, 80, 56], 30);
    row(45, 30, [44, 58, 38], 26);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.BackSide, fog: true });
    // Christmas mode: snow on the distant crowns
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowTint = backdropSnow;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSnowTint;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          #ifdef TJ_XMAS
          if (uSnowTint > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.58, 0.62) * (0.7 + 0.6 * diffuseColor.g), uSnowTint * 0.55);
          #endif`
        );
    };
    mat.customProgramCacheKey = () => 'tj-backdrop';
    mat.userData.tjXmasAware = true;
    return mat;
  })();
  const backdropBase = new THREE.Color(0.9, 0.95, 0.9);
  const backdrop = new THREE.Mesh(new THREE.CylinderGeometry(52, 52, 9, 96, 1, true), backdropMat);
  backdrop.position.y = 4.0;
  backdrop.userData.noAO = true;
  backdrop.name = 'Backdrop';
  group.add(backdrop);

  await yieldTo('Raking the leaves');

  // =========================================================================
  // 5. LEAF LITTER (pecan / oak leaves on the lawn & bricks)
  // =========================================================================
  let leaves!: BlowingLeaves;
  {
    const litterTex = createFoliageTexture('deadleaf', 1);
    const litterMat = new THREE.MeshStandardMaterial({
      map: litterTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });
    litterMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aAtlas;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vMapUv * 0.5 + aAtlas;');
    };
    litterMat.customProgramCacheKey = () => 'tj-litter';
    const geo = createLitterGeometry();
    const N = 2600;
    const atlas = new Float32Array(N * 2);
    const mesh = new THREE.InstancedMesh(geo, litterMat, N);
    const m = new THREE.Object3D();
    const c = new THREE.Color();
    let k = 0;
    const onBrick = (x: number, z: number) =>
      x > SHED.brickMinX && x < SHED.brickMaxX && z > SHED.halfD && z < SHED.halfD + SHED.brickDepth;
    const onSteps = (x: number, z: number) =>
      x > SHED.steps.centerX - SHED.steps.width * 0.56 &&
      x < SHED.steps.centerX + SHED.steps.width * 0.62 &&
      z > SHED.halfD &&
      z < SHED.halfD + SHED.steps.treadDepth * 2.1;
    while (k < N) {
      // more leaves near the hero pecan & oaks, a light scatter everywhere else
      let x: number;
      let z: number;
      const roll = rng();
      if (roll < 0.35) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * 9;
        x = 0.3 + Math.cos(a) * r;
        z = -5.2 + Math.sin(a) * r;
      } else {
        x = -12 + rng() * 24;
        z = -6 + rng() * 20;
      }
      const inExcl = EXCLUSIONS.some((e) => x > e.minX && x < e.maxX && z > e.minZ && z < e.maxZ);
      const brick = onBrick(x, z) && !onSteps(x, z);
      if (inExcl && !(brick && rng() < 0.4)) continue;
      const y = brick ? SHED.brickTopY + 0.004 : 0.006 + rng() * 0.012;
      m.position.set(x, y, z);
      m.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
      const s = 0.05 + rng() * 0.05;
      m.scale.set(s, s, s);
      m.updateMatrix();
      mesh.setMatrixAt(k, m.matrix);
      const t = Math.floor(rng() * 4);
      atlas[k * 2] = (t % 2) * 0.5;
      atlas[k * 2 + 1] = (1 - Math.floor(t / 2)) * 0.5;
      const v = 0.75 + rng() * 0.35;
      c.setRGB(v, v * (0.92 + rng() * 0.1), v * (0.85 + rng() * 0.1));
      mesh.setColorAt(k, c);
      k++;
    }
    geo.setAttribute('aAtlas', new THREE.InstancedBufferAttribute(atlas, 2));
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.userData.noAO = true;
    mesh.name = 'LeafLitter';
    group.add(mesh);

    // The odd leaf still coming down off the live oak (same look as the litter)
    leaves = createBlowingLeaves(createLitterGeometry(), litterMat);
    group.add(leaves.mesh);
  }

  // =========================================================================
  // 6. BRIGHT YELLOW-GREEN TEXTURED DOG BALL ON THE FOREGROUND LAWN (IMG_3781!)
  //    Draggable fetch ball with its own physics + ground projection guide (ball.ts)
  // =========================================================================
  const ball = createBall(textures);
  group.add(ball.group);

  return {
    group,
    ball,
    setGrassDensity(density: number) {
      lawn.setDensity(density);
    },
    updateLod(camera: THREE.Camera) {
      lawn.updateLod(camera);
    },
    syncSun(sun: THREE.DirectionalLight) {
      ENV_UNIFORMS.uSunDir.value.copy(sun.position).sub(sun.target.position).normalize();
      // Re-sort the leaf casters once the light has swung more than ~6° (time-of-day changes)
      if (!leafSortValid || leafSortDir.dot(ENV_UNIFORMS.uSunDir.value) < 0.995) {
        leafSortDir.copy(ENV_UNIFORMS.uSunDir.value);
        leafSortValid = true;
        for (const mesh of leafCasters) sortInstancesToward(mesh, leafSortDir);
      }
      ENV_UNIFORMS.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity * 0.33);
      const day = THREE.MathUtils.clamp(sun.intensity / 3.0, 0.08, 1);
      backdropMat.color.copy(backdropBase).multiplyScalar(day);
    },
    trample,
    leaves,
    snowPrintMaterials: [lawn.groundMaterial],
    setSnowCover(amount: number) {
      const a = THREE.MathUtils.clamp(amount, 0, 1);
      ENV_UNIFORMS.uSnow.value = a;
      backdropSnow.value = a;
      // The fallen blooms are buried as the blanket builds (and come back as it melts)
      const sink = THREE.MathUtils.smoothstep(a, 0.3, 0.85) * 0.12;
      if (bloomMesh && (Math.abs(sink - bloomSink) > 2e-4 || (sink === 0 && bloomSink !== 0))) {
        bloomSink = sink;
        const arr = bloomMesh.instanceMatrix.array;
        fallenBloomY.forEach((y, k) => {
          arr[(fallenBloomsFrom + k) * 16 + 13] = y - sink;
        });
        bloomMesh.instanceMatrix.needsUpdate = true;
      }
    },
    update(dt: number, elapsed: number, doors: DoorState = false, ballBlockers?: readonly BallBlocker[]) {
      ENV_UNIFORMS.uTime.value = elapsed;
      ball.update(dt, doors, ballBlockers);
      leaves.update(dt, elapsed, doors);
      // A ball rolling through the lawn leaves a faint track
      if (ball.state === 'free' && dt > 0) {
        const p = ball.position;
        const v = ball.velocity;
        const sp = Math.hypot(v.x, v.z);
        if (sp > 0.25 && p.y < 0.1) trample.stamp(p.x, p.z, 0.035, 0.035, 0, Math.min(6, sp * 3), v.x / sp, v.z / sp, dt);
      }
    },
  };
}
