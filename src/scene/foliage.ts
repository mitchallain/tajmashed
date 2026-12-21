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

/** Draw a single shaded leaf with its base at (0,0) pointing along +y (canvas space, y down => we pass negative). */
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

export type FoliageKind = 'oak' | 'camellia' | 'broad' | 'pine' | 'moss' | 'fern' | 'deadleaf';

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
  } else if (kind === 'moss') {
    // Spanish moss: fine tangled gray-green strands hanging from the top
    for (let i = 0; i < 220; i++) {
      let x = S * (0.3 + (rng() + rng() - 1) * 0.28);
      let y = rng() * S * 0.06;
      const len = S * (0.25 + Math.pow(rng(), 0.7) * 0.7);
      const g = 135 + rng() * 55;
      ctx.strokeStyle = `rgba(${g * 0.93},${g},${g * 0.86},${0.75 + rng() * 0.25})`;
      ctx.lineWidth = 0.8 + rng() * 1.1;
      ctx.beginPath();
      ctx.moveTo(x + S * 0.2, y);
      const steps = 30;
      for (let s = 0; s < steps; s++) {
        x += (rng() - 0.5) * 9;
        y += len / steps;
        ctx.lineTo(x + S * 0.2, y);
      }
      ctx.stroke();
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
  const material = new THREE.MeshStandardMaterial({
    map,
    alphaTest: opts.alphaTest ?? 0.4,
    side: THREE.DoubleSide,
    roughness: opts.roughness ?? 0.62,
    metalness: 0,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.uniforms.uWind = ENV_UNIFORMS.uWind;
    shader.uniforms.uSunDir = ENV_UNIFORMS.uSunDir;
    shader.uniforms.uSunColor = ENV_UNIFORMS.uSunColor;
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
        vFolWorld = (modelMatrix * fwp).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uTransl;
        varying vec3 vFolWorld;`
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

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest: opts.alphaTest ?? 0.4,
    side: THREE.DoubleSide,
  });
  depthMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.uniforms.uWind = ENV_UNIFORMS.uWind;
    shader.uniforms.uSway = sway;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform float uSway;`
      )
      .replace('#include <begin_vertex>', foliageSway);
  };
  depthMaterial.customProgramCacheKey = () => 'tj-foliage-depth';

  // Depth pre-pass: alpha-tested leaf cards use `discard`, which defeats early-Z, so overlapping
  // cards in a dense crown would each run the full PBR + shadow + translucency shader. Laying
  // down depth first with this trivial shader means the shading pass only runs for the
  // front-most leaf per pixel. The pre-pass is pushed back a hair (polygon offset) so the main
  // pass, which computes the same swayed positions, always passes the LessEqual depth test.
  const prepassMaterial = new THREE.MeshBasicMaterial({
    map,
    alphaTest: opts.alphaTest ?? 0.4,
    side: THREE.DoubleSide,
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    fog: false,
    toneMapped: false,
  });
  prepassMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ENV_UNIFORMS.uTime;
    shader.uniforms.uWind = ENV_UNIFORMS.uWind;
    shader.uniforms.uSway = sway;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform float uSway;`
      )
      .replace('#include <begin_vertex>', foliageSway);
  };
  prepassMaterial.customProgramCacheKey = () => 'tj-foliage-prepass';

  return { material, depthMaterial, prepassMaterial };
}

/** Two crossed quads with the pivot at the bottom-centre of the card. */
export function createCardGeometry(width: number, height: number, crossed = true): THREE.BufferGeometry {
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
  if (!crossed) {
    a.computeVertexNormals();
    return a;
  }
  const b = a.clone().rotateY(Math.PI / 2);
  const merged = mergeGeos([a, b]);
  return merged;
}

export function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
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
  spin?: number;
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
  const mesh = new THREE.InstancedMesh(geo, mats.material, cards.length);
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const s = new THREE.Vector3();
  cards.forEach((c, i) => {
    q.setFromUnitVectors(up, c.dir.clone().normalize());
    q2.setFromAxisAngle(up, c.spin ?? rng() * Math.PI * 2);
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
