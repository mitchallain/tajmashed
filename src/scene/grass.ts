import * as THREE from 'three';
import { ENV_UNIFORMS, GLSL_NOISE, fbm2, mulberry32 } from './noise';
import { TRAMPLE_GLSL, type TrampleField } from './trample';
import { ROOF_COVER } from './snowShader';
import { puddleGlsl, rainState } from './rainShader';

/** Axis-aligned ground rectangle (world XZ) where no grass may grow. */
export interface GroundRect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface LawnOptions {
  exclusions: GroundRect[];
  /** Dense near-field area (blades per m² high). */
  inner: GroundRect;
  /** Sparse outer area. */
  outer: GroundRect;
  groundRadius: number;
  /** Where the grass is pressed flat (interactive grass). */
  trample: TrampleField['uniforms'];
}

const EXCLUSION_GLSL = (count: number) => /* glsl */ `
#define TJ_EXCL_COUNT ${count}
uniform vec4 uExcl[TJ_EXCL_COUNT];
// Signed distance (m) from p to the nearest exclusion rect (negative inside).
float tjExclDist(vec2 p) {
  float d = 1e3;
  for (int i = 0; i < TJ_EXCL_COUNT; i++) {
    vec4 r = uExcl[i];
    vec2 c = (r.xy + r.zw) * 0.5;
    vec2 h = (r.zw - r.xy) * 0.5;
    vec2 q = abs(p - c) - h;
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    d = min(d, sd);
  }
  return d;
}
`;

/** Segments per blade: two quads per segment below the tip, one tip triangle. */
const SEGS = 3;
const INDICES_PER_BLADE = (SEGS - 1) * 6 + 3;
/** Blades per 1 m patch (dense near field / sparse outer lawn). */
const DENSE_BLADES = 950;
const SPARSE_BLADES = 420;

/** One square patch of blades. All blade shaping happens in the vertex shader. */
function buildPatchGeometry(blades: number, size: number, seed: number, widthMul: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const vertsPerBlade = SEGS * 2 + 1;
  const pos = new Float32Array(blades * vertsPerBlade * 3);
  const aRoot = new Float32Array(blades * vertsPerBlade * 4);
  const aShape = new Float32Array(blades * vertsPerBlade * 4);
  const aAngle = new Float32Array(blades * vertsPerBlade * 2);
  const index: number[] = [];

  let v = 0;
  for (let b = 0; b < blades; b++) {
    const rx = rng() * size;
    const rz = rng() * size;
    const r1 = rng();
    const r2 = rng();
    // Mostly short mowed dormant blades, with a few taller seed stalks / weeds
    const tall = rng() < 0.05;
    const h = tall ? 0.09 + rng() * 0.05 : 0.028 + Math.pow(rng(), 1.6) * 0.052;
    const w = (0.0028 + rng() * 0.0026) * widthMul * (tall ? 0.7 : 1);
    const ang = rng() * Math.PI * 2;
    const lean = 0.15 + Math.pow(rng(), 1.5) * 0.85;
    const base = v;
    for (let s = 0; s <= SEGS; s++) {
      const t = s / SEGS;
      const sides = s === SEGS ? [0] : [-1, 1];
      for (const side of sides) {
        pos[v * 3] = rx;
        pos[v * 3 + 1] = h * t;
        pos[v * 3 + 2] = rz;
        aRoot.set([rx, rz, r1, r2], v * 4);
        aShape.set([t, side, h, w], v * 4);
        aAngle.set([ang, lean], v * 2);
        v++;
      }
    }
    for (let s = 0; s < SEGS - 1; s++) {
      const a = base + s * 2;
      index.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    const last = base + (SEGS - 1) * 2;
    index.push(last, last + 1, base + SEGS * 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  // (a normal attribute must exist or three compiles the material FLAT_SHADED)
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('aRoot', new THREE.BufferAttribute(aRoot, 4));
  geo.setAttribute('aShape', new THREE.BufferAttribute(aShape, 4));
  geo.setAttribute('aAngle', new THREE.BufferAttribute(aAngle, 2));
  geo.setIndex(index);
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(-0.3, 0, -0.3), new THREE.Vector3(size + 0.3, 0.3, size + 0.3));
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
  return geo;
}

// Distance LOD: full blade density within LOD_START metres of the camera, then thinning ~1/d
// down to LOD_MIN. Thinned blades are widened (1/sqrt(fraction)) so lawn coverage is preserved.
const LOD_START = 6.5;
const LOD_MIN = 0.3;
/** Distance beyond the grass rectangle (m) over which the bare ground fades into tree-line shade. */
const FAR_START = 2;
const FAR_END = 20;
const glslFloat = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

interface GrassUniforms {
  uGrassDensity: { value: number };
  uGrassLodStart: { value: number };
}

function makeGrassMaterial(exclusions: GroundRect[], lodUniforms: GrassUniforms, trample: TrampleField['uniforms']): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  // The blades show the snow their own way (buried, frosted tips), not as a white surface
  mat.defines = { TJ_NO_SNOW: '' };
  const excl = exclusions.map((r) => new THREE.Vector4(r.minX, r.minZ, r.maxX, r.maxZ));
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.uniforms.uWind = ENV_UNIFORMS.uWind;
    shader.uniforms.uSnow = ENV_UNIFORMS.uSnow;
    shader.uniforms.uSeason = ENV_UNIFORMS.uSeason;
    shader.uniforms.tjRain = { value: rainState };
    shader.uniforms.uExcl = { value: excl };
    shader.uniforms.uGrassDensity = lodUniforms.uGrassDensity;
    shader.uniforms.uGrassLodStart = lodUniforms.uGrassLodStart;
    shader.uniforms.uTrample = trample.uTrample;
    shader.uniforms.uTrampleXform = trample.uTrampleXform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec4 aRoot;
        attribute vec4 aShape;
        attribute vec2 aAngle;
        uniform float uTime;
        uniform float uWind;
        uniform float uSnow;
        uniform float uGrassDensity;
        uniform float uGrassLodStart;
        varying vec3 vGrassCol;
        varying float vGrassT;
        ${GLSL_NOISE}
        ${TRAMPLE_GLSL}
        ${EXCLUSION_GLSL(excl.length)}
        #ifdef TJ_RAIN
        uniform vec4 tjRain;
        ${puddleGlsl()}
        #endif`
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec2 gRoot = aRoot.xy;
        mat4 gInst = mat4(1.0);
        #ifdef USE_INSTANCING
          gInst = instanceMatrix;
        #endif
        vec2 rootW = (modelMatrix * gInst * vec4(gRoot.x, 0.0, gRoot.y, 1.0)).xz;
        float gT = aShape.x;
        float gSide = aShape.y;

        // World-space height variation + no blades on bricks/rocks/under the shed
        float hN = tjFbm(rootW * 0.55 + vec2(4.0, 1.3));
        float gH = aShape.z * mix(0.6, 1.35, hN);
        float exclD = tjExclDist(rootW);
        gH *= smoothstep(0.0, 0.12, exclD);
        // thin out the lawn in patchy dormant areas
        float thin = tjFbm(rootW * 1.7 + 20.0);
        gH *= step(aRoot.w * 0.55, thin + 0.18);
        // Christmas mode: a few cm of snow bury the short blades; the tall ones poke through
        // (none under the shed's roof and overhangs, which stay dry)
        #ifdef TJ_XMAS
        if (uSnow > 0.0) {
          vec2 rq = abs(vec2(rootW.x, rootW.y - ${glslFloat((ROOF_COVER.minZ + ROOF_COVER.maxZ) / 2)})) - vec2(${glslFloat(ROOF_COVER.halfX)}, ${glslFloat((ROOF_COVER.maxZ - ROOF_COVER.minZ) / 2)});
          float rOut = length(max(rq, 0.0)) + min(max(rq.x, rq.y), 0.0);
          gH = max(gH - uSnow * 0.092 * (0.78 + 0.44 * tjNoise(rootW * 1.3 + 3.0)) * smoothstep(-0.1, 0.2, rOut), 0.0);
        }
        #endif
        // Rain mode: the hollows fill with water and the grass in them goes under (a few stalks poke out)
        #ifdef TJ_RAIN
        if (tjRain.y > 0.0) gH *= 1.0 - 0.9 * tjPoolCover(rootW, tjRain.y) * tjRain.x;
        #endif

        // match the per-chunk blade thinning (see LOD_START / LOD_MIN) with wider blades
        float lodFrac = clamp(uGrassLodStart / max(distance(rootW, cameraPosition.xz), 0.01), ${LOD_MIN.toFixed(2)}, 1.0) * uGrassDensity;
        float gW = aShape.w * (1.0 - 0.82 * gT) * step(0.004, gH) * inversesqrt(max(lodFrac, 0.05));
        vec2 fdir = vec2(cos(aAngle.x), sin(aAngle.x));
        vec2 pdir = vec2(-fdir.y, fdir.x);

        // Trampled (the pup's paws and naps, the rolling ball): pressed over the way it was pushed
        vec3 tr = tjTrample(rootW);
        float tFlat = tr.x;

        // Wind: slow travelling gusts + per-blade flutter (a flattened blade barely stirs)
        vec2 windW = normalize(vec2(1.0, 0.35));
        float gust = tjNoise(rootW * 0.22 - windW * uTime * 0.9);
        float flutter = sin(uTime * 3.1 + aRoot.z * 6.283 + dot(rootW, vec2(2.3, 1.1)));
        float windAmt = uWind * (0.12 + gust * gust * 0.75 + flutter * 0.06) * (1.0 - 0.75 * tFlat);
        mat3 gInstT = transpose(mat3(gInst));
        vec2 windL = (gInstT * vec3(windW.x, 0.0, windW.y)).xz;
        vec2 bend = fdir * aAngle.y * 0.7 + windL * windAmt;
        // Rain mode: wet blades hang over under the weight of the water, and stir less
        #ifdef TJ_RAIN
        float gWet = tjRain.x * (0.55 + 0.45 * aRoot.w);
        bend += fdir * 0.55 * gWet - windL * windAmt * 0.4 * gWet;
        gH *= 1.0 - 0.14 * gWet;
        #endif
        float bt = gT * gT;

        vec3 gPos = vec3(gRoot.x, 0.0, gRoot.y);
        gPos.xz += pdir * gSide * gW;
        gPos.xz += bend * gH * bt;
        gPos.y = gH * gT * (1.0 - 0.3 * min(dot(bend, bend), 1.0) * bt);
        // Pressed blades lying away from the viewer show their sheen (paler), toward it their
        // shaded side (darker): how a trail through a lawn reads, like mowing stripes
        float tShade = 1.0;
        if (tFlat > 0.003) {
          // Lie the blade down along the push (splayed presses push each blade out its own way,
          // with a little per-blade scatter so a trail doesn't comb the lawn into stripes)
          vec2 trL = (gInstT * vec3(tr.y, 0.0, tr.z)).xz;
          vec2 trD = dot(trL, trL) > 0.04 ? normalize(trL + fdir * 0.35) : fdir;
          gPos.xz += trD * gH * gT * 0.85 * tFlat;
          gPos.y *= 1.0 - 0.78 * tFlat;
          vec2 trW = (mat3(gInst) * vec3(trD.x, 0.0, trD.y)).xz;
          vec2 toBlade = rootW - cameraPosition.xz;
          float away = dot(trW, toBlade) * inversesqrt(max(dot(toBlade, toBlade), 1e-4));
          tShade = 1.0 + tFlat * (0.2 + 0.3 * away);
        }

        vec3 objectNormal = normalize(mix(vec3(fdir.x, 0.0, fdir.y) + vec3(bend.x, 0.0, bend.y) * 0.3, vec3(0.0, 1.0, 0.0), 0.62));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif

        // Colour: lawn albedo at the root, per-blade straw/green jitter, root-to-tip gradient
        vec3 lawn = tjLawnAlbedo(rootW);
        vec3 strawBlade = tjSeasonGrass(vec3(0.47, 0.37, 0.2));
        vec3 greenBlade = tjSeasonGrass(vec3(0.16, 0.21, 0.07));
        float pick = aRoot.z;
        vec3 jitter = pick < 0.18 ? strawBlade : (pick > 0.86 ? greenBlade : lawn);
        vGrassCol = mix(lawn, jitter, 0.55) * (0.8 + aRoot.w * 0.4) * tShade;
        vGrassT = gT;
        `
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform float uSnow;
        varying vec3 vGrassCol;
        varying float vGrassT;`
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // dark thatch at the root, sun-bleached tips
        diffuseColor.rgb *= vGrassCol * mix(0.42, 1.15, smoothstep(0.0, 1.0, vGrassT));
        // a rime of snow on the stalks poking out of it
        #ifdef TJ_XMAS
        if (uSnow > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.75, 0.8), uSnow * 0.3 * vGrassT);
        #endif`
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `
        float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
        vec3 normal = normalize(vNormal);
        vec3 nonPerturbedNormal = normal;`
      );
  };
  mat.customProgramCacheKey = () => 'tj-grass-' + excl.length;
  return mat;
}

function makeGroundDetailTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(5150);
  ctx.fillStyle = 'rgb(118,118,118)';
  ctx.fillRect(0, 0, size, size);
  // thatch: thousands of short random strokes, light and dark
  for (let i = 0; i < 14000; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const a = rng() * Math.PI * 2;
    const len = 3 + rng() * 9;
    const v = Math.round(70 + rng() * 130);
    ctx.strokeStyle = `rgba(${v},${v},${v},${0.25 + rng() * 0.35})`;
    ctx.lineWidth = 0.6 + rng() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  // soil specks
  for (let i = 0; i < 1600; i++) {
    const v = Math.round(30 + rng() * 40);
    ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
    ctx.fillRect(rng() * size, rng() * size, 1 + rng() * 2, 1 + rng() * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export interface LawnController {
  group: THREE.Group;
  /** The ground under the blades (footprints in the snow go on it). */
  groundMaterial: THREE.MeshStandardMaterial;
  /** Fraction of blades drawn everywhere (quality setting, 0.25 – 1). */
  setDensity: (density: number) => void;
  /** Per-chunk distance LOD; call once per frame. */
  updateLod: (camera: THREE.Camera) => void;
}

interface GrassChunk {
  geometry: THREE.BufferGeometry;
  blades: number;
  box: THREE.Box3;
}

export function createLawn(opts: LawnOptions): LawnController {
  const group = new THREE.Group();
  group.name = 'Lawn';

  // ---------- Ground: soil/thatch detail modulated by the shared lawn albedo ----------
  const yardCx = (opts.outer.minX + opts.outer.maxX) / 2;
  const yardCz = (opts.outer.minZ + opts.outer.maxZ) / 2;
  const yardHx = (opts.outer.maxX - opts.outer.minX) / 2;
  const yardHz = (opts.outer.maxZ - opts.outer.minZ) / 2;
  const detail = makeGroundDetailTexture();
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    bumpMap: detail,
    bumpScale: 0.8,
  });
  groundMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSeason = ENV_UNIFORMS.uSeason;
    shader.uniforms.uDetail = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGroundXZ;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vGroundXZ = (modelMatrix * vec4(transformed, 1.0)).xz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vGroundXZ;
        uniform sampler2D uDetail;
        ${GLSL_NOISE}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float d1 = texture2D(uDetail, vGroundXZ * 0.9).r;
        float d2 = texture2D(uDetail, vGroundXZ * 0.23 + 0.37).r;
        vec3 lawnG = tjLawnAlbedo(vGroundXZ);
        diffuseColor.rgb *= lawnG * (0.42 + d1 * 0.62) * (0.75 + d2 * 0.45);
        // Beyond the yard the ground darkens into the shaded foot of the distant tree line, so no
        // bare band of lawn shows between the fence and the backdrop ring
        vec2 yardQ = abs(vGroundXZ - vec2(${glslFloat(yardCx)}, ${glslFloat(yardCz)})) - vec2(${glslFloat(yardHx)}, ${glslFloat(yardHz)});
        float yardFar = smoothstep(${glslFloat(FAR_START)}, ${glslFloat(FAR_END)}, length(max(yardQ, 0.0)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.045, 0.022) * (0.7 + d2 * 0.6), yardFar);`
      );
  };
  groundMat.customProgramCacheKey = () => 'tj-ground';
  // bump UVs: plane UVs scaled so the detail map tiles ~1m
  const groundGeo = new THREE.CircleGeometry(opts.groundRadius, 96);
  {
    const uv = groundGeo.attributes.uv;
    const p = groundGeo.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) * 0.9, p.getY(i) * 0.9);
  }
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.name = 'Ground';
  group.add(ground);

  // ---------- Instanced grass patches ----------
  const lodUniforms: GrassUniforms = { uGrassDensity: { value: 1 }, uGrassLodStart: { value: LOD_START } };
  const grassMat = makeGrassMaterial(opts.exclusions, lodUniforms, opts.trample);
  const PATCH = 1.0;
  const denseGeo = buildPatchGeometry(DENSE_BLADES, PATCH, 77, 1.05);
  const sparseGeo = buildPatchGeometry(SPARSE_BLADES, PATCH, 91, 1.5);

  const fullyExcluded = (x0: number, z0: number): boolean =>
    opts.exclusions.some(
      (r) => x0 >= r.minX + 0.12 && z0 >= r.minZ + 0.12 && x0 + PATCH <= r.maxX - 0.12 && z0 + PATCH <= r.maxZ - 0.12
    );
  const inRect = (r: GroundRect, x: number, z: number) => x >= r.minX && x < r.maxX && z >= r.minZ && z < r.maxZ;

  const dense: THREE.Matrix4[] = [];
  const sparse: THREE.Matrix4[] = [];
  const rot = new THREE.Matrix4();
  const rng = mulberry32(31337);
  for (let z = opts.outer.minZ; z < opts.outer.maxZ; z += PATCH) {
    for (let x = opts.outer.minX; x < opts.outer.maxX; x += PATCH) {
      if (fullyExcluded(x, z)) continue;
      // random quarter-turn (about the patch centre) breaks up tiling
      const q = Math.floor(rng() * 4);
      const m = new THREE.Matrix4().makeTranslation(x + PATCH / 2, 0, z + PATCH / 2);
      rot.makeRotationY((q * Math.PI) / 2);
      m.multiply(rot).multiply(new THREE.Matrix4().makeTranslation(-PATCH / 2, 0, -PATCH / 2));
      const cx = x + PATCH / 2;
      const cz = z + PATCH / 2;
      if (inRect(opts.inner, cx, cz)) dense.push(m);
      else if (fbm2(cx * 0.3, cz * 0.3) > 0.2) sparse.push(m);
    }
  }

  // Spatial chunks: lets the renderer frustum-cull grass behind / beside the camera and lets each
  // chunk draw its own blade count. Every chunk gets a lightweight geometry view sharing the
  // patch's GPU buffers, so only the draw range differs.
  const CHUNK = 4;
  const chunks: GrassChunk[] = [];
  const tmpPos = new THREE.Vector3();
  for (const [geo, list, name, blades] of [
    [denseGeo, dense, 'GrassDense', DENSE_BLADES],
    [sparseGeo, sparse, 'GrassSparse', SPARSE_BLADES],
  ] as const) {
    const byChunk = new Map<string, THREE.Matrix4[]>();
    for (const m of list) {
      tmpPos.setFromMatrixPosition(m);
      const key = `${Math.floor(tmpPos.x / CHUNK)},${Math.floor(tmpPos.z / CHUNK)}`;
      let arr = byChunk.get(key);
      if (!arr) byChunk.set(key, (arr = []));
      arr.push(m);
    }
    for (const mats of byChunk.values()) {
      const view = new THREE.BufferGeometry();
      for (const [k, attr] of Object.entries(geo.attributes)) view.setAttribute(k, attr);
      view.setIndex(geo.index);
      view.boundingBox = geo.boundingBox!.clone();
      view.boundingSphere = geo.boundingSphere!.clone();
      const mesh = new THREE.InstancedMesh(view, grassMat, mats.length);
      mats.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.userData.noAO = true;
      mesh.name = name;
      group.add(mesh);
      chunks.push({ geometry: view, blades, box: mesh.boundingBox!.clone() });
    }
  }

  let density = 1;
  const camPos = new THREE.Vector3();
  return {
    group,
    groundMaterial: groundMat,
    setDensity(d: number) {
      density = THREE.MathUtils.clamp(d, 0.1, 1);
      lodUniforms.uGrassDensity.value = density;
    },
    updateLod(camera: THREE.Camera) {
      camera.getWorldPosition(camPos);
      for (const c of chunks) {
        // horizontal distance to the nearest point of the chunk (conservative => never too sparse)
        const dx = Math.max(c.box.min.x - camPos.x, 0, camPos.x - c.box.max.x);
        const dz = Math.max(c.box.min.z - camPos.z, 0, camPos.z - c.box.max.z);
        const d = Math.hypot(dx, dz);
        const frac = THREE.MathUtils.clamp(lodUniforms.uGrassLodStart.value / Math.max(d, 0.01), LOD_MIN, 1) * density;
        c.geometry.setDrawRange(0, Math.max(1, Math.ceil(c.blades * frac)) * INDICES_PER_BLADE);
      }
    },
  };
}
