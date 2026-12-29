import * as THREE from 'three';
import { SHED } from './dimensions';
import type { TextureBundle } from './textures';
import { createBall, type BallBlocker, type BallController } from './ball';
import { FALLEN_BLOOMS, YARD_BOUNDS, setBloomsOnLawn, underRoof, type DoorState } from './yard';
import { pickDripSites, type DripSite } from './canopyDrips';
import { ENV_UNIFORMS, GLSL_NOISE, mulberry32 } from './noise';
import { createSeasonState, type Season } from './season';
import { createSeasonGround } from './seasonGround';
import { createLawn, type GroundRect } from './grass';
import { buildCamelliaBloom, buildFallenCamellias } from './camellia';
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
  /** Where the trees over the yard drip in the rain. */
  canopyDrips: DripSite[];
  /** Materials that show footprints in the snow (the ground). */
  snowPrintMaterials: THREE.Material[];
  /** Christmas mode's snow cover 0..1: the grass sinks into it, the distant tree line whitens. */
  setSnowCover: (amount: number) => void;
  /** Time of year (eases over a few seconds unless `instant`). */
  setSeason: (season: Season, instant?: boolean) => void;
  readonly season: Season;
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

/** `n` spots scattered in a disc, denser toward the middle (what a shrub drops around itself). */
function scatterUnder(cx: number, cz: number, radius: number, n: number, seed = 77): { x: number; z: number }[] {
  const rng = mulberry32(seed);
  return Array.from({ length: n }, () => {
    const a = rng() * Math.PI * 2;
    const r = radius * Math.pow(rng(), 0.7);
    return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
  });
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
  const season = createSeasonState();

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
  const pecan = createHeroPecan(pecanBark);
  const pecanLeaves = pecan.getObjectByName('PecanLeaves')!;
  treesGroup.add(pecan);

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

  // Camellia blooms: on the outside of the shrub, and dropped whole on the lawn (IMG_3781) and
  // under the shrub (those sink under the snow, see setSnowCover)
  const bloomMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide });
  const fallenBlooms = new THREE.Mesh(
    buildFallenCamellias([...FALLEN_BLOOMS, ...scatterUnder(-6.9, 12.0, 1.9, 16)], 3781),
    bloomMat
  );
  fallenBlooms.castShadow = true;
  fallenBlooms.receiveShadow = true;
  fallenBlooms.name = 'FallenCamellias';
  treesGroup.add(fallenBlooms);
  // Spring is the end of the camellia season: a deeper drift under the shrub, sunk out of sight
  // (like the snowed-in ones) the rest of the year
  const springBlooms = new THREE.Mesh(buildFallenCamellias(scatterUnder(-6.6, 11.8, 2.6, 22, 78), 412), bloomMat);
  springBlooms.castShadow = true;
  springBlooms.receiveShadow = true;
  springBlooms.name = 'SpringFallenCamellias';
  treesGroup.add(springBlooms);
  const shrubBlooms = new THREE.Group();
  const petalSources: THREE.Vector3[] = [];
  let setSpringBlooms: (spring: number) => void;
  treesGroup.add(shrubBlooms);
  {
    const rngB = mulberry32(1217);
    const center = new THREE.Vector3(-6.8, 3.4, 12.0);
    const out = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    // The outermost shoots: flowers open at the tips, out in the light
    const shoots = camellia.terminals
      .filter((t: Terminal) => t.depth >= 2)
      .map((t) => ({ t, r: t.pos.distanceTo(center) }))
      .sort((a, b) => b.r - a.r);
    const pool = shoots.slice(0, Math.ceil(shoots.length * 0.4));
    const N = Math.min(46, pool.length);
    const EXTRA = 44; // more of them open in spring
    const blooms = new THREE.InstancedMesh(buildCamelliaBloom({ seed: 5, wilt: 0.05, nu: 3, nv: 4, stamens: 16 }), bloomMat, N + EXTRA);
    const q = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    const m = new THREE.Matrix4();
    for (let i = 0; i < N + EXTRA; i++) {
      const at = i < N ? (i + rngB() * 0.9) / N : (i - N + rngB() * 0.9) / EXTRA;
      const { t } = pool[Math.floor(at * pool.length)];
      out.copy(t.pos).sub(center).normalize().addScaledVector(t.dir, 0.5);
      out.y += 0.15;
      out.normalize();
      q.setFromUnitVectors(up, out).multiply(q2.setFromAxisAngle(up, rngB() * 6.28));
      const s = 0.85 + rngB() * 0.3;
      const centerOfBloom = out.multiplyScalar(0.56).add(t.pos);
      m.compose(centerOfBloom, q, new THREE.Vector3(s, s, s));
      blooms.setMatrixAt(i, m);
      // Only yard-facing flowers present in both winter and spring can shed a petal.
      if (i < N && centerOfBloom.z <= YARD_BOUNDS.maxZ) petalSources.push(centerOfBloom.clone());
    }
    blooms.instanceMatrix.needsUpdate = true;
    blooms.computeBoundingSphere();
    blooms.castShadow = true;
    blooms.receiveShadow = true;
    blooms.name = 'CamelliaBlooms';
    setSpringBlooms = (spring) => {
      blooms.count = N + Math.round(EXTRA * spring);
    };
    shrubBlooms.add(blooms);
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

  const canopyDrips = pickDripSites(
    [liveOak, camellia, rightTree].flatMap((t) => t.terminals.map((e) => e.pos)),
    220,
    { minX: -10, maxX: 10, minZ: -6, maxZ: 14 },
    mulberry32(6120),
    (x, z) => !underRoof(x, z)
  );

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
  // What turns in fall (by seed): sweetgum, bald cypress, tallow, hickory; the oaks stay green
  const bgFall: Record<number, number[]> = {
    52: [0xa8481f, 0x7a1f24, 0xc98a2b],
    53: [0x9a5226, 0xb06a30],
    54: [0xc23a1e, 0xd9a02c, 0x8c2420],
    56: [0xc99a2e, 0xa87a28],
  };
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
      fallColors: bgFall[seed],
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
      shader.uniforms.uSeason = ENV_UNIFORMS.uSeason;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSnowTint;\n' + GLSL_NOISE)
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          // Spring: a flush of new green. Fall: a crown here and there turns, among the evergreens
          if (uSeason.x + uSeason.y > 0.0) {
            vec2 cp = vMapUv * vec2(70.0, 9.0);
            float turn = smoothstep(0.52, 0.72, tjNoise(cp));
            float hue = tjNoise(cp * 0.6 + 31.0);
            vec3 leaf = mix(vec3(1.9, 0.62, 0.35), vec3(2.1, 1.25, 0.4), smoothstep(0.35, 0.65, hue));
            float lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
            diffuseColor.rgb *= mix(vec3(1.0), vec3(1.25, 1.3, 0.85), uSeason.x * turn);
            diffuseColor.rgb = mix(diffuseColor.rgb, leaf * lum, uSeason.y * turn * 0.8);
          }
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

    leaves = createBlowingLeaves(createLitterGeometry(), litterMat, bloomMat, petalSources);
    group.add(leaves.mesh, leaves.petalMesh);
  }
  // What lies there in spring and fall only
  const seasonGround = createSeasonGround(EXCLUSIONS);
  group.add(seasonGround.group);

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
      seasonGround.setDensity(density);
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
    canopyDrips,
    snowPrintMaterials: [lawn.groundMaterial],
    setSnowCover(amount: number) {
      const a = THREE.MathUtils.clamp(amount, 0, 1);
      ENV_UNIFORMS.uSnow.value = a;
      backdropSnow.value = a;
      // The fallen blooms are buried as the blanket builds (and come back as it melts)
      fallenBlooms.position.y = -THREE.MathUtils.smoothstep(a, 0.3, 0.85) * 0.12;
    },
    setSeason(next: Season, instant = false) {
      season.set(next, instant);
      setBloomsOnLawn(next !== 'fall');
    },
    get season() {
      return season.season;
    },
    update(dt: number, elapsed: number, doors: DoorState = false, ballBlockers?: readonly BallBlocker[]) {
      ENV_UNIFORMS.uTime.value = elapsed;
      season.update(dt);
      ENV_UNIFORMS.uSeason.value.set(season.spring, season.fall);
      // Camellia japonica flowers from winter into spring: none in fall
      pecanLeaves.visible = season.spring + season.fall > 0;
      fallenBlooms.visible = shrubBlooms.visible = season.fall < 0.5;
      springBlooms.visible = season.spring > 0;
      setSpringBlooms(season.spring);
      springBlooms.position.y = (season.spring - 1) * 0.12;
      seasonGround.update(season.spring, season.fall);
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
