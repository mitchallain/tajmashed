import * as THREE from 'three';
import { ENV_UNIFORMS, mulberry32 } from './noise';

// ---------------------------------------------------------------------------
// Procedural foliage textures (canvas -> DataTexture with dilated colour so
// alpha-tested mips don't get dark halos) and the shared wind/translucency
// foliage material.
// ---------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D;

function finishFoliageTexture(canvas: HTMLCanvasElement): THREE.DataTexture {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 200) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      n++;
    }
  }
  r /= Math.max(n, 1);
  g /= Math.max(n, 1);
  b /= Math.max(n, 1);
  // Flip vertically (canvas row 0 = top, texture v = 0 = bottom) and dilate rgb
  const out = new Uint8Array(d.length);
  for (let y = 0; y < h; y++) {
    const src = y * w * 4;
    const dst = (h - 1 - y) * w * 4;
    for (let x = 0; x < w * 4; x += 4) {
      const a = d[src + x + 3];
      if (a < 8) {
        out[dst + x] = r;
        out[dst + x + 1] = g;
        out[dst + x + 2] = b;
        out[dst + x + 3] = 0;
      } else {
        out[dst + x] = d[src + x];
        out[dst + x + 1] = d[src + x + 1];
        out[dst + x + 2] = d[src + x + 2];
        out[dst + x + 3] = a;
      }
    }
  }
  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function canvas(size: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return [c, c.getContext('2d')!];
}

/** Shaded leaf, base at (x, y), tip toward local −y (up on the canvas), rotated by `angle`. */
function drawLeaf(
  ctx: Ctx,
  x: number,
  y: number,
  angle: number,
  len: number,
  wid: number,
  rgb: [number, number, number],
  gloss: number,
  tipSharp = 0.5
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  // leaf outline (pointing toward -y in local space)
  const path = new Path2D();
  path.moveTo(0, 0);
  path.bezierCurveTo(wid * 1.1, -len * 0.22, wid * (1.0 - tipSharp * 0.3), -len * 0.78, 0, -len);
  path.bezierCurveTo(-wid * (1.0 - tipSharp * 0.3), -len * 0.78, -wid * 1.1, -len * 0.22, 0, 0);
  const [r, g, b] = rgb;
  const grad = ctx.createLinearGradient(-wid, 0, wid, 0);
  grad.addColorStop(0, `rgb(${r * 0.78},${g * 0.78},${b * 0.78})`);
  grad.addColorStop(0.48, `rgb(${r},${g},${b})`);
  grad.addColorStop(0.52, `rgb(${Math.min(255, r * (1 + gloss))},${Math.min(255, g * (1 + gloss))},${Math.min(255, b * (1 + gloss))})`);
  grad.addColorStop(1, `rgb(${r * 0.92},${g * 0.92},${b * 0.92})`);
  ctx.fillStyle = grad;
  ctx.fill(path);
  // midrib
  ctx.strokeStyle = `rgba(${Math.min(255, r * 1.5)},${Math.min(255, g * 1.45)},${Math.min(255, b * 1.3)},0.55)`;
  ctx.lineWidth = Math.max(0.8, wid * 0.08);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -len * 0.92);
  ctx.stroke();
  ctx.restore();
}

function drawTwig(ctx: Ctx, pts: [number, number][], w: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

export type FoliageKind = 'oak' | 'camellia' | 'broad' | 'pine' | 'fern' | 'deadleaf' | 'pecan';

/**
 * Leaf-cluster card: a twig rising from bottom-centre with leaves around it.
 */
export function createFoliageTexture(kind: FoliageKind, seed = 1): THREE.DataTexture {
  const S = 512;
  const [c, ctx] = canvas(S);
  const rng = mulberry32(seed * 7919 + kind.length * 31);
  ctx.clearRect(0, 0, S, S);

  if (kind === 'oak' || kind === 'broad') {
    // Southern live oak: many small leathery elliptic leaves on a forked twig
    const small = kind === 'oak';
    const twigs: [number, number][][] = [];
    for (let t = 0; t < 7; t++) {
      const a = -Math.PI / 2 + (rng() - 0.5) * 2.2;
      const l = S * (0.3 + rng() * 0.25);
      const sx = S / 2 + (rng() - 0.5) * 30;
      const sy = S - 10 - rng() * S * 0.25;
      twigs.push([
        [sx, sy],
        [sx + Math.cos(a) * l * 0.5 + (rng() - 0.5) * 20, sy + Math.sin(a) * l * 0.5],
        [sx + Math.cos(a) * l, sy + Math.sin(a) * l],
      ]);
    }
    drawTwig(ctx, [[S / 2, S], [S / 2, S * 0.72]], 6, 'rgb(70,58,44)');
    for (const tw of twigs) drawTwig(ctx, tw, 3, 'rgb(78,64,48)');
    const leafCount = small ? 150 : 70;
    for (let i = 0; i < leafCount; i++) {
      const tw = twigs[Math.floor(rng() * twigs.length)];
      const k = 0.25 + rng() * 0.75;
      const seg = k < 0.5 ? 0 : 1;
      const kk = seg === 0 ? k * 2 : (k - 0.5) * 2;
      const x = tw[seg][0] + (tw[seg + 1][0] - tw[seg][0]) * kk;
      const y = tw[seg][1] + (tw[seg + 1][1] - tw[seg][1]) * kk;
      const ang = (rng() - 0.5) * Math.PI * 2.2;
      const len = small ? 34 + rng() * 22 : 58 + rng() * 34;
      const wid = len * (small ? 0.24 : 0.3);
      const v = rng();
      const rgb: [number, number, number] = small
        ? v < 0.12
          ? [105, 108, 52]
          : [38 + rng() * 22, 62 + rng() * 26, 26 + rng() * 14]
        : v < 0.15
          ? [150, 150, 62]
          : [70 + rng() * 30, 104 + rng() * 34, 38 + rng() * 18];
      drawLeaf(ctx, x, y, ang, len, wid, rgb, 0.35, 0.6);
    }
  } else if (kind === 'camellia') {
    // Big glossy dark camellia leaves, alternate along a woody shoot
    drawTwig(ctx, [[S * 0.5, S], [S * 0.47, S * 0.55], [S * 0.53, S * 0.08]], 7, 'rgb(84,72,52)');
    drawTwig(ctx, [[S * 0.48, S * 0.62], [S * 0.2, S * 0.3]], 4, 'rgb(84,72,52)');
    drawTwig(ctx, [[S * 0.5, S * 0.42], [S * 0.82, S * 0.18]], 4, 'rgb(84,72,52)');
    const anchors: [number, number, number][] = [];
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      anchors.push([S * (0.5 + (rng() - 0.5) * 0.04), S * (0.95 - t * 0.85), i % 2 ? 1 : -1]);
    }
    for (let i = 0; i < 4; i++) anchors.push([S * (0.2 + i * 0.07), S * (0.3 + i * 0.08), -1]);
    for (let i = 0; i < 4; i++) anchors.push([S * (0.82 - i * 0.08), S * (0.18 + i * 0.06), 1]);
    for (const [x, y, side] of anchors) {
      const ang = side * (0.6 + rng() * 0.7) + (rng() - 0.5) * 0.3;
      const len = 120 + rng() * 60;
      drawLeaf(ctx, x, y, ang, len, len * 0.3, [30 + rng() * 18, 58 + rng() * 22, 30 + rng() * 10], 0.55, 0.7);
    }
  } else if (kind === 'pine') {
    // Loblolly needle bursts
    drawTwig(ctx, [[S / 2, S], [S / 2, S * 0.55]], 8, 'rgb(76,60,46)');
    for (let tuft = 0; tuft < 7; tuft++) {
      const cx = S / 2 + (rng() - 0.5) * S * 0.6;
      const cy = S * (0.25 + rng() * 0.45);
      drawTwig(ctx, [[S / 2, S * 0.6], [cx, cy]], 3, 'rgb(80,64,48)');
      for (let n = 0; n < 70; n++) {
        const a = rng() * Math.PI * 2;
        const l = 50 + rng() * 70;
        const g = 70 + rng() * 40;
        ctx.strokeStyle = `rgb(${g * 0.55},${g},${g * 0.45})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l * 0.8 - 10);
        ctx.stroke();
      }
    }
  } else if (kind === 'pecan') {
    // Pecan: long compound leaves, each a drooping stalk with pairs of narrow curved leaflets
    for (let k = 0; k < 6; k++) {
      const a = (k - 2.5) * 0.42 + (rng() - 0.5) * 0.2;
      const len = S * (0.62 + rng() * 0.22);
      const at = (t: number): [number, number] => [S / 2 + Math.sin(a) * len * t, S - 8 - Math.cos(a) * len * t * (1 - 0.16 * t)];
      drawTwig(ctx, [at(0), at(0.5), at(1)], 3, 'rgb(98,104,52)');
      for (let p = 0; p <= 6; p++) {
        const [x, y] = at(0.28 + (p / 6) * 0.72);
        for (const sd of p === 6 ? [0] : [-1, 1]) {
          const l = 62 + rng() * 26;
          drawLeaf(ctx, x, y, a + sd * (0.85 + rng() * 0.3), l, l * 0.17, [84 + rng() * 26, 116 + rng() * 30, 44 + rng() * 14], 0.25, 0.9);
        }
      }
    }
  } else if (kind === 'fern') {
    // Resurrection fern mat (green fronds lying along a limb)
    for (let f = 0; f < 22; f++) {
      const x0 = S * (0.05 + rng() * 0.9);
      const y0 = S * (0.95 - rng() * 0.15);
      const a = -Math.PI / 2 + (rng() - 0.5) * 1.6;
      const len = S * (0.25 + rng() * 0.35);
      const g = 80 + rng() * 50;
      const col = `rgb(${g * 0.6},${g},${g * 0.4})`;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      const ex = x0 + Math.cos(a) * len;
      const ey = y0 + Math.sin(a) * len;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      for (let p = 1; p < 12; p++) {
        const t = p / 12;
        const px = x0 + (ex - x0) * t;
        const py = y0 + (ey - y0) * t;
        const pl = 22 * (1 - t * 0.7);
        for (const sd of [-1, 1]) {
          drawLeaf(ctx, px, py, a + Math.PI / 2 + sd * 1.1, pl, pl * 0.32, [g * 0.55, g, g * 0.38], 0.2, 0.2);
        }
      }
    }
  } else if (kind === 'deadleaf') {
    // 2x2 atlas of fallen leaves: oak, pecan leaflet, curled brown, yellow
    const cells: [number, number][] = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    const cols: [number, number, number][] = [
      [122, 84, 48],
      [150, 112, 62],
      [96, 66, 40],
      [176, 140, 70],
    ];
    cells.forEach(([cx, cy], i) => {
      const ox = cx * (S / 2) + S / 4;
      const oy = cy * (S / 2) + S / 2 - 20;
      const len = i === 1 ? 190 : 170;
      const wid = i === 1 ? 38 : 62;
      drawLeaf(ctx, ox, oy, 0, len, wid, cols[i], 0.15, i === 1 ? 0.9 : 0.4);
      // spotting
      for (let s = 0; s < 30; s++) {
        ctx.fillStyle = `rgba(60,40,22,${0.2 + rng() * 0.3})`;
        ctx.beginPath();
        ctx.arc(ox + (rng() - 0.5) * wid, oy - rng() * len * 0.9, 1 + rng() * 4, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  return finishFoliageTexture(c);
}

export interface FoliageMaterialOptions {
  sway?: number;
  translucency?: number;
  roughness?: number;
  alphaTest?: number;
  /** blend of geometric card normal toward the per-instance canopy normal (0..1) */
  canopyNormal?: number;
}

const foliageVertexPars = /* glsl */ `
  attribute vec3 aCanopyN;
  attribute vec4 aFall;
  attribute float aLeaf;
  uniform vec2 uSeason;
  varying vec4 vFall;
  varying float vFlush;
  uniform float uTime;
  uniform float uWind;
  uniform float uSway;
  varying vec3 vFolWorld;
`;
const foliageSway = /* glsl */ `
  vec3 transformed = vec3(position);
  vec3 fInst = vec3(0.0);
  #ifdef USE_INSTANCING
    fInst = instanceMatrix[3].xyz;
  #endif
  float fPhase = dot(fInst, vec3(0.37, 0.11, 0.29));
  float fGust = 0.55 + 0.45 * sin(uTime * 0.6 + fInst.x * 0.12 + fInst.z * 0.07);
  vec3 fSway = vec3(
    sin(uTime * 1.7 + fPhase),
    sin(uTime * 2.6 + fPhase * 1.7) * 0.5,
    cos(uTime * 1.35 + fPhase * 1.3)
  ) * uSway * uWind * fGust;
  transformed += fSway * (0.35 + uv.y);
  // Deciduous cards (aLeaf > 0) grow out in spring, are part shed in fall and gone in winter
  if (aLeaf > 0.0) transformed *= smoothstep(aLeaf - 0.15, aLeaf, (uSeason.x + uSeason.y * 0.65) * 1.15);
`;

export interface FoliageMaterials {
  material: THREE.MeshStandardMaterial;
  /** Shadow-map depth material (same sway + alpha test). */
  depthMaterial: THREE.MeshDepthMaterial;
  /** Depth-only pre-pass material (see buildCardMesh). */
  prepassMaterial: THREE.MeshBasicMaterial;
}

/**
 * Shared wind-swayed, translucent, alpha-tested foliage material + matching shadow depth and
 * depth pre-pass materials.
 */
export function createFoliageMaterial(map: THREE.Texture, opts: FoliageMaterialOptions = {}): FoliageMaterials {
  const sway = { value: opts.sway ?? 0.03 };
  const transl = { value: opts.translucency ?? 0.6 };
  const canopyMix = opts.canopyNormal ?? 0.7;
  const alphaTest = opts.alphaTest ?? 0.4;
  const material = new THREE.MeshStandardMaterial({
    map,
    alphaTest,
    side: THREE.DoubleSide,
    roughness: opts.roughness ?? 0.62,
    metalness: 0,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.uniforms.uWind = ENV_UNIFORMS.uWind;
    shader.uniforms.uSunDir = ENV_UNIFORMS.uSunDir;
    shader.uniforms.uSunColor = ENV_UNIFORMS.uSunColor;
    shader.uniforms.uSeason = ENV_UNIFORMS.uSeason;
    shader.uniforms.uSway = sway;
    shader.uniforms.uTransl = transl;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + foliageVertexPars)
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
        transformedNormal = normalize(mix(normalize(transformedNormal), normalize(normalMatrix * aCanopyN), ${canopyMix.toFixed(2)}));`
      )
      .replace('#include <begin_vertex>', foliageSway)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 fwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fwp = instanceMatrix * fwp;
        #endif
        vFolWorld = (modelMatrix * fwp).xyz;
        vFall = aFall;
        // which cards carry the spring's new leaves (about half of them, unevenly)
        vFlush = smoothstep(0.35, 0.8, fract(sin(dot(fInst, vec3(12.99, 78.23, 37.72))) * 437.58));`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uTransl;
        uniform vec2 uSeason;
        varying vec4 vFall;
        varying float vFlush;
        varying vec3 vFolWorld;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Spring: bright new leaves among the old. Fall: the trees that turn take their colour,
        // keeping only the light and dark of the green leaf
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.75, 1.5, 0.9), uSeason.x * vFlush);
        if (uSeason.y * vFall.a > 0.0) {
          float fLum = dot(sampledDiffuseColor.rgb, vec3(0.3, 0.6, 0.1));
          diffuseColor.rgb = mix(diffuseColor.rgb, vFall.rgb * min(fLum * 4.0, 1.0), uSeason.y * vFall.a);
        }`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
        vec3 normal = normalize(vNormal);
        vec3 nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Back-lit leaf translucency: glow when looking toward the sun through the canopy
        vec3 fView = normalize(vFolWorld - cameraPosition);
        float fBack = pow(max(dot(fView, normalize(uSunDir)), 0.0), 4.0);
        totalEmissiveRadiance += diffuseColor.rgb * uSunColor * uTransl * (fBack * 0.9 + 0.08);`
      );
  };
  material.customProgramCacheKey = () => 'tj-foliage-' + canopyMix.toFixed(2);

  /** Sway-only vertex injection shared by the shadow-depth and pre-pass materials. */
  const injectSway = (shader: THREE.WebGLProgramParametersWithUniforms): void => {
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.uniforms.uWind = ENV_UNIFORMS.uWind;
    shader.uniforms.uSeason = ENV_UNIFORMS.uSeason;
    shader.uniforms.uSway = sway;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aLeaf;
        uniform vec2 uSeason;
        uniform float uTime;
        uniform float uWind;
        uniform float uSway;`
      )
      .replace('#include <begin_vertex>', foliageSway);
  };

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest,
    side: THREE.DoubleSide,
  });
  depthMaterial.onBeforeCompile = injectSway;
  depthMaterial.customProgramCacheKey = () => 'tj-foliage-depth';

  // Depth pre-pass: alpha-tested leaf cards use `discard`, which defeats early-Z, so overlapping
  // cards in a dense crown would each run the full PBR + shadow + translucency shader. Laying
  // down depth first with this trivial shader means the shading pass only runs for the
  // front-most leaf per pixel. The pre-pass is pushed back a hair (polygon offset) so the main
  // pass, which computes the same swayed positions, always passes the LessEqual depth test.
  const prepassMaterial = new THREE.MeshBasicMaterial({
    map,
    alphaTest,
    side: THREE.DoubleSide,
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    fog: false,
    toneMapped: false,
  });
  prepassMaterial.onBeforeCompile = injectSway;
  prepassMaterial.customProgramCacheKey = () => 'tj-foliage-prepass';

  return { material, depthMaterial, prepassMaterial };
}

type UV = [number, number];

const hullCache = new WeakMap<THREE.Texture, UV[] | null>();

/**
 * Convex polygon (CCW, in UV space) enclosing every texel of `map` with alpha above the
 * dilation cut-off, grown by `marginPx` texels and simplified to at most `maxVerts` vertices by
 * extending neighbouring edges (the polygon only ever grows, and stays inside the unit square).
 * Cards cut to this outline skip the fully transparent part of the quad, which every pass
 * (depth pre-pass, colour, shadow map) would otherwise rasterize only to discard. Returns null
 * when the texture has no CPU-side data.
 */
export function alphaHullUV(map: THREE.Texture, maxVerts = 8, marginPx = 4): UV[] | null {
  if (hullCache.has(map)) return hullCache.get(map)!;
  const img = map.image as { data?: ArrayLike<number>; width?: number; height?: number } | undefined;
  let result: UV[] | null = null;
  if (img?.data && img.width && img.height) {
    const { data, width: w, height: h } = img as { data: ArrayLike<number>; width: number; height: number };
    result = computeAlphaHull(data, w, h, maxVerts, marginPx);
  }
  hullCache.set(map, result);
  return result;
}

/** RGBA8 rows bottom-up (row 0 = v 0); see alphaHullUV. */
function computeAlphaHull(data: ArrayLike<number>, w: number, h: number, maxVerts: number, marginPx: number): UV[] | null {
  const m = marginPx;
  const pts: UV[] = [];
  const cx = (x: number): number => Math.min(w, Math.max(0, x));
  const cy = (y: number): number => Math.min(h, Math.max(0, y));
  for (let y = 0; y < h; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (lo < 0) lo = x;
        hi = x;
      }
    }
    if (lo < 0) continue;
    pts.push([cx(lo - m), cy(y - m)], [cx(lo - m), cy(y + 1 + m)], [cx(hi + 1 + m), cy(y - m)], [cx(hi + 1 + m), cy(y + 1 + m)]);
  }
  if (pts.length < 3) return null;

  // Andrew's monotone chain (CCW)
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: UV, a: UV, b: UV): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: UV[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: UV[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const poly = lower.concat(upper);

  // Greedy simplification: remove the edge whose neighbours' extension adds the least area
  const eps = 1e-6;
  while (poly.length > maxVerts) {
    const n = poly.length;
    let best = -1;
    let bestArea = Infinity;
    let bestP: UV | null = null;
    for (let i = 0; i < n; i++) {
      const a0 = poly[(i - 1 + n) % n];
      const a1 = poly[i];
      const b0 = poly[(i + 1) % n];
      const b1 = poly[(i + 2) % n];
      // Intersect line a0→a1 (extended past a1) with line b1→b0 (extended past b0)
      const d1x = a1[0] - a0[0];
      const d1y = a1[1] - a0[1];
      const d2x = b0[0] - b1[0];
      const d2y = b0[1] - b1[1];
      const den = d1x * d2y - d1y * d2x;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((b1[0] - a0[0]) * d2y - (b1[1] - a0[1]) * d2x) / den;
      const s = ((b1[0] - a0[0]) * d1y - (b1[1] - a0[1]) * d1x) / den;
      if (t < 1 - eps || s < 1 - eps) continue;
      const p: UV = [a0[0] + d1x * t, a0[1] + d1y * t];
      if (p[0] < -eps || p[0] > w + eps || p[1] < -eps || p[1] > h + eps) continue;
      const area = Math.abs(cross(a1, p, b0)) / 2;
      if (area < bestArea) {
        bestArea = area;
        best = i;
        bestP = p;
      }
    }
    if (best < 0 || !bestP) break;
    const j = (best + 1) % n;
    poly[best] = [Math.min(w, Math.max(0, bestP[0])), Math.min(h, Math.max(0, bestP[1]))];
    poly.splice(j, 1);
  }
  return poly.map(([x, y]) => [x / w, y / h] as UV);
}

/**
 * Card geometry cut to a UV outline (see alphaHullUV), lying on the same plane as the bent
 * PlaneGeometry quad it replaces (that quad only has vertices at x = ±width/2, so its surface is
 * the plane z = -width/10 + 0.06·y).
 */
function createOutlineCard(width: number, height: number, outline: UV[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  for (const [u, v] of outline) {
    const y = v * height;
    pos.push((u - 0.5) * width, y, -width / 10 + 0.06 * y);
    uv.push(u, v);
    nor.push(0, 0, 1);
  }
  const idx: number[] = [];
  for (let i = 1; i < outline.length - 1; i++) idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Two crossed quads with the pivot at the bottom-centre of the card. With `outline` (UV polygon,
 * see alphaHullUV) each quad is trimmed to it.
 */
export function createCardGeometry(width: number, height: number, outline: UV[] | null = null): THREE.BufferGeometry {
  if (outline && outline.length >= 3) {
    const a = createOutlineCard(width, height, outline);
    return mergeGeos([a, a.clone().rotateY(Math.PI / 2)]);
  }
  const a = new THREE.PlaneGeometry(width, height, 1, 2);
  a.translate(0, height / 2, 0);
  // gentle cup so cards are not perfectly flat
  const bend = (g: THREE.BufferGeometry) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      p.setZ(i, p.getZ(i) - (x * x) / (width * 2.5) + (y / height) * 0.06 * height);
    }
  };
  bend(a);
  const b = a.clone().rotateY(Math.PI / 2);
  const merged = mergeGeos([a, b]);
  return merged;
}

function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let off = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off);
    else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

export interface CardInstance {
  pos: THREE.Vector3;
  /** direction the card's "up" (stem->tip) points */
  dir: THREE.Vector3;
  scale: number;
  color: THREE.Color;
  canopyN: THREE.Vector3;
  /** Colour in fall (linear); evergreen without it. */
  fall?: THREE.Color;
  /** Deciduous: when it comes out (0.15 first .. 1.15 last, falling in reverse); always there without it. */
  leafOut?: number;
}

/**
 * Reorder a card mesh's instances front-to-back as seen from a light shining along -`towardLight`
 * (instances nearest the light first). Alpha-tested cards drawn in that order let the GPU's
 * coarse depth test reject most of the hidden crown when rendering the shadow map; the result is
 * identical in any order. Permutes the matrices, colours and every per-instance attribute together.
 */
export function sortInstancesToward(mesh: THREE.InstancedMesh, towardLight: THREE.Vector3): void {
  const n = mesh.count;
  if (n < 2) return;
  const m = mesh.instanceMatrix.array as Float32Array;
  const keys = new Float32Array(n);
  for (let i = 0; i < n; i++) keys[i] = m[i * 16 + 12] * towardLight.x + m[i * 16 + 13] * towardLight.y + m[i * 16 + 14] * towardLight.z;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => keys[b] - keys[a]);
  const permute = (attr: THREE.BufferAttribute | THREE.InstancedBufferAttribute): void => {
    const size = attr.itemSize;
    const src = attr.array as Float32Array;
    const copy = src.slice(0, n * size);
    for (let k = 0; k < n; k++) {
      const from = order[k] * size;
      for (let c = 0; c < size; c++) src[k * size + c] = copy[from + c];
    }
    attr.needsUpdate = true;
  };
  permute(mesh.instanceMatrix);
  if (mesh.instanceColor) permute(mesh.instanceColor);
  for (const attr of Object.values(mesh.geometry.attributes)) {
    if ((attr as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) permute(attr as THREE.InstancedBufferAttribute);
  }
}

/** Build an InstancedMesh of foliage cards. */
export function buildCardMesh(
  geometry: THREE.BufferGeometry,
  mats: { material: THREE.Material; depthMaterial: THREE.Material; prepassMaterial?: THREE.Material },
  cards: CardInstance[],
  rng: () => number,
  castShadow = true
): THREE.InstancedMesh {
  const geo = geometry.clone();
  const cn = new Float32Array(cards.length * 3);
  cards.forEach((c, i) => cn.set([c.canopyN.x, c.canopyN.y, c.canopyN.z], i * 3));
  geo.setAttribute('aCanopyN', new THREE.InstancedBufferAttribute(cn, 3));
  const fall = new Float32Array(cards.length * 4);
  cards.forEach((c, i) => c.fall && fall.set([c.fall.r, c.fall.g, c.fall.b, 1], i * 4));
  geo.setAttribute('aLeaf', new THREE.InstancedBufferAttribute(Float32Array.from(cards, (c) => c.leafOut ?? 0), 1));
  geo.setAttribute('aFall', new THREE.InstancedBufferAttribute(fall, 4));
  const mesh = new THREE.InstancedMesh(geo, mats.material, cards.length);
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const s = new THREE.Vector3();
  cards.forEach((c, i) => {
    q.setFromUnitVectors(up, c.dir.clone().normalize());
    q2.setFromAxisAngle(up, rng() * Math.PI * 2);
    q.multiply(q2);
    s.setScalar(c.scale);
    m.compose(c.pos, q, s);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = mats.depthMaterial;
  mesh.userData.noAO = true;

  if (mats.prepassMaterial) {
    // Depth-only twin sharing the geometry and instance transforms, drawn before all opaque
    // geometry (renderOrder). As a child it inherits the transform and visibility.
    const pre = new THREE.InstancedMesh(geo, mats.prepassMaterial, cards.length);
    pre.instanceMatrix = mesh.instanceMatrix;
    pre.boundingSphere = mesh.boundingSphere;
    pre.renderOrder = -1;
    pre.castShadow = false;
    pre.receiveShadow = false;
    pre.userData.noAO = true;
    pre.raycast = () => {};
    pre.name = 'FoliageDepthPrepass';
    mesh.add(pre);
  }
  return mesh;
}
