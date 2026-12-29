// The lived-in things inside the shed: the pup's bed, a doormat, a water bowl, a coiled extension
// cord and a pair of work gloves. Pure geometry in world space (no DOM), one part per prop, all
// with the same attributes and vertex colours so parts of the same finish merge into one draw.

import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { mulberry32 } from './noise.ts';

/** matte: cloth, coir, leather, rubber. satin: glazed or plastic. */
export type PropFinish = 'matte' | 'satin';

export interface PropPart {
  name: string;
  finish: PropFinish;
  geometry: THREE.BufferGeometry;
}

const FLOOR_Y = SHED.floorTopY + 0.002;
const INNER_HALF_D = SHED.halfD - SHED.wallThickness;

/** The pup's bed: against the right wall, where the afternoon sun comes in through the doorway. */
export const DOG_BED = { x: 1.45, z: 0.3, halfX: 0.36, halfZ: 0.48, padY: FLOOR_Y + 0.075 } as const;
/** Doormat, centred just inside the doorway. */
export const DOOR_MAT = { x: SHED.door.centerX, z: 1.24, halfX: 0.5, halfZ: 0.29 } as const;
/** Workbench top, as built in shed.ts. */
const BENCH_TOP_Y = SHED.floorTopY + 0.88 + 0.0275;

type Shade = (x: number, y: number, z: number) => THREE.Color;

/** Paint vertex colours from positions and make the attributes uniform (indexed, no groups). */
function finishGeometry(g: THREE.BufferGeometry, shade: Shade): THREE.BufferGeometry {
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) shade(p.getX(i), p.getY(i), p.getZ(i)).toArray(col, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!g.index) g.setIndex([...Array(p.count).keys()]);
  g.clearGroups();
  return g;
}

/** A closed grid surface: `at(u, v)` for u around (wrapping) and v along. */
function gridSurface(
  nu: number,
  nv: number,
  at: (u: number, v: number, out: THREE.Vector3) => void
): THREE.BufferGeometry {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const uv = new Float32Array((nu + 1) * (nv + 1) * 2);
  const idx: number[] = [];
  const v3 = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const k = j * (nu + 1) + i;
      at((i % nu) / nu, j / nv, v3);
      v3.toArray(pos, k * 3);
      uv[k * 2] = i / nu;
      uv[k * 2 + 1] = j / nv;
      if (i < nu && j < nv) idx.push(k, k + nu + 1, k + 1, k + 1, k + nu + 1, k + nu + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // The first and last columns are the same points: share their normals so no seam shows
  const n = g.attributes.normal;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    const k0 = j * (nu + 1);
    const k1 = k0 + nu;
    a.fromBufferAttribute(n, k0).add(b.fromBufferAttribute(n, k1)).normalize();
    n.setXYZ(k0, a.x, a.y, a.z);
    n.setXYZ(k1, a.x, a.y, a.z);
  }
  return g;
}

/** Rounded-rectangle outline (superellipse), angle in turns. */
function outline(turn: number, a: number, b: number): [number, number] {
  const c = Math.cos(turn * Math.PI * 2);
  const s = Math.sin(turn * Math.PI * 2);
  const e = 2 / 3.4;
  return [Math.sign(c) * Math.abs(c) ** e * a, Math.sign(s) * Math.abs(s) ** e * b];
}

/** Cheap smooth lumps, about -1..1. */
const lumps = (x: number, z: number): number =>
  Math.sin(x * 23 + Math.sin(z * 17) * 1.7) * 0.5 + Math.sin(z * 29 + Math.sin(x * 19 + 2) * 1.9) * 0.5;

function dogBed(rng: () => number): PropPart[] {
  const { x: cx, z: cz, halfX, halfZ } = DOG_BED;
  const R = 0.085;
  // The side facing the room dips so the pup can step in
  const dip = (turn: number): number => {
    const d = Math.abs(((turn - 0.5 + 1.5) % 1) - 0.5);
    return 1 - 0.42 * (1 - THREE.MathUtils.smoothstep(d, 0.05, 0.13));
  };
  const bolster = gridSurface(120, 18, (u, v, out) => {
    const [ox, oz] = outline(u, halfX - R, halfZ - R);
    const len = Math.hypot(ox / halfX ** 2, oz / halfZ ** 2) || 1;
    const nx = ox / halfX ** 2 / len;
    const nz = oz / halfZ ** 2 / len;
    const t = v * Math.PI * 2;
    // Plump, with soft puckers where the cover is stitched
    const r = R * (1 + 0.035 * lumps(ox * 1.3, oz * 1.3) - 0.05 * Math.max(0, Math.cos(u * Math.PI * 28)) ** 12);
    const h = dip(u);
    out.set(cx + ox + nx * Math.cos(t) * r, FLOOR_Y + (R + Math.sin(t) * r) * h, cz + oz + nz * Math.cos(t) * r);
    out.y = Math.max(FLOOR_Y + 0.001, out.y);
  });
  const denim = new THREE.Color(0x68727c);
  const denimPale = new THREE.Color(0x8a939b);
  const c = new THREE.Color();
  finishGeometry(bolster, (_x, y) => {
    c.lerpColors(denim, denimPale, THREE.MathUtils.smoothstep(y, FLOOR_Y + 0.05, FLOOR_Y + 0.17));
    return c.multiplyScalar(0.92 + rng() * 0.16);
  });
  // Sherpa pad: domed, nubbly, with a hollow where he curls up
  const pad = gridSurface(110, 34, (u, v, out) => {
    const [ox, oz] = outline(u, halfX - R * 1.1, halfZ - R * 1.1);
    const s = 1 - v;
    const px = ox * s;
    const pz = oz * s;
    const nub = Math.sin(px * 210 + Math.sin(pz * 95) * 2) * Math.sin(pz * 190 + Math.sin(px * 120) * 2);
    const hollow = Math.exp(-((px * px) / 0.03 + (pz * pz) / 0.055));
    const y = 0.082 - 0.03 * s ** 6 - 0.02 * hollow + 0.004 * lumps(px, pz) + 0.0028 * nub;
    out.set(cx + px, FLOOR_Y + y, cz + pz);
  });
  const cream = new THREE.Color(0xe6dac4);
  finishGeometry(pad, () => c.copy(cream).multiplyScalar(0.86 + rng() * 0.16));
  return [
    { name: 'bedBolster', finish: 'matte', geometry: bolster },
    { name: 'bedPad', finish: 'matte', geometry: pad },
  ];
}

function doorMat(rng: () => number): PropPart {
  const { x: cx, z: cz, halfX, halfZ } = DOOR_MAT;
  const nx = 200;
  const nz = 58;
  const g = new THREE.BoxGeometry(halfX * 2, 0.012, halfZ * 2, nx, 1, nz);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    // Braided rows running across the doorway
    const row = Math.floor(((p.getZ(i) + halfZ) / (halfZ * 2)) * 14.5);
    if (p.getY(i) > 0) p.setY(i, 0.006 + 0.0018 * Math.sin(p.getX(i) * 150 + (row % 2) * Math.PI));
  }
  g.translate(cx, FLOOR_Y + 0.006, cz);
  g.computeVertexNormals();
  const jute = new THREE.Color(0xb39a72);
  const stripe = new THREE.Color(0x555a5c);
  const c = new THREE.Color();
  finishGeometry(g, (x, _y, z) => {
    const edge = Math.min(halfZ - Math.abs(z - cz), halfX - Math.abs(x - cx));
    c.copy(edge > 0.055 && edge < 0.095 ? stripe : jute);
    return c.multiplyScalar(0.8 + rng() * 0.3);
  });
  return { name: 'doorMat', finish: 'matte', geometry: g };
}

function waterBowl(): PropPart[] {
  const profile = [
    [0, 0.002], [0.098, 0.002], [0.104, 0.01], [0.092, 0.056], [0.088, 0.061], [0.083, 0.058], [0.076, 0.02], [0, 0.016],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const x = 1.62;
  const z = -0.4;
  const c = new THREE.Color();
  const bowl = new THREE.LatheGeometry(profile, 40).translate(x, FLOOR_Y, z);
  finishGeometry(bowl, (_x, y) => c.set(y > FLOOR_Y + 0.05 ? 0x35506b : 0xe4dfd2));
  const water = new THREE.CircleGeometry(0.0825, 32).rotateX(-Math.PI / 2).translate(x, FLOOR_Y + 0.046, z);
  finishGeometry(water, () => c.set(0x3f4d52));
  return [
    { name: 'waterBowl', finish: 'satin', geometry: bowl },
    { name: 'water', finish: 'satin', geometry: water },
  ];
}

/** An orange extension cord coiled on a hook, on the back wall between the pegboard and ladder. */
function coiledCord(rng: () => number): PropPart[] {
  const cx = 0.84;
  const top = 1.95;
  const wallZ = -INNER_HALF_D + 0.004;
  const loops = 8;
  const pts: THREE.Vector3[] = [];
  let [w, h, off] = [0.12, 0.2, 0];
  for (let i = 0; i <= loops * 20; i++) {
    if (i % 20 === 0) [w, h, off] = [0.105 + rng() * 0.03, 0.185 + rng() * 0.035, (rng() - 0.5) * 0.02];
    const k = 0.12; // ease between loops so the cord never kinks
    const prev = pts.length ? pts[pts.length - 1] : null;
    const a = (i / 20) * Math.PI * 2;
    const x = cx + off + Math.sin(a) * w;
    const y = top - h + Math.cos(a) * h;
    const z = wallZ + 0.014 + (i / (loops * 20)) * 0.045;
    pts.push(prev && i % 20 < 3 ? new THREE.Vector3(x, y, z).lerp(prev, k) : new THREE.Vector3(x, y, z));
  }
  // The loose end hangs down to its plug
  pts.push(new THREE.Vector3(cx + 0.05, top - 0.09, wallZ + 0.066));
  pts.push(new THREE.Vector3(cx + 0.075, top - 0.3, wallZ + 0.066));
  pts.push(new THREE.Vector3(cx + 0.07, top - 0.52, wallZ + 0.03));
  const c = new THREE.Color();
  const cord = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), loops * 40, 0.0046, 6);
  finishGeometry(cord, () => c.set(0xd8641c));
  const plug = new THREE.CylinderGeometry(0.013, 0.009, 0.045, 14).translate(cx + 0.07, top - 0.54, wallZ + 0.03);
  finishGeometry(plug, () => c.set(0x26282a));
  const hook = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(
      [[0, 0], [-0.008, 0.045], [-0.008, 0.078], [0.022, 0.09]].map(([y, z]) => new THREE.Vector3(cx, top - 0.008 + y, wallZ + z))
    ),
    16, 0.005, 8
  );
  finishGeometry(hook, () => c.set(0x26282a));
  return [
    { name: 'cord', finish: 'satin', geometry: cord },
    { name: 'cordPlug', finish: 'satin', geometry: plug },
    { name: 'cordHook', finish: 'satin', geometry: hook },
  ];
}

/** A pair of leather work gloves dropped on the workbench, one half over the other. */
function gloves(): PropPart[] {
  const outlineShape = (): THREE.Shape => {
    const s = new THREE.Shape();
    s.moveTo(-0.045, -0.1);
    s.lineTo(-0.042, 0);
    // Four fingers, then the thumb
    const tips = [0.062, 0.082, 0.086, 0.07];
    tips.forEach((tip, i) => {
      const x0 = -0.045 + i * 0.0235;
      s.lineTo(x0, 0.03);
      s.lineTo(x0 + 0.001, 0.02 + tip - 0.01);
      s.quadraticCurveTo(x0 + 0.0105, 0.02 + tip + 0.006, x0 + 0.02, 0.02 + tip - 0.01);
      s.lineTo(x0 + 0.021, 0.03);
    });
    s.lineTo(0.048, -0.005);
    s.lineTo(0.082, 0.03);
    s.quadraticCurveTo(0.097, 0.034, 0.094, 0.018);
    s.lineTo(0.055, -0.045);
    s.lineTo(0.05, -0.1);
    s.closePath();
    return s;
  };
  const c = new THREE.Color();
  const make = (name: string, x: number, z: number, yaw: number, lift: number, mirror: boolean): PropPart => {
    const g = new THREE.ExtrudeGeometry(outlineShape(), {
      depth: 0.008, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.0035, bevelSegments: 3, curveSegments: 6, steps: 1,
    });
    const p = g.attributes.position;
    const cuff: boolean[] = [];
    for (let i = 0; i < p.count; i++) {
      const [px, py] = [p.getX(i), p.getY(i)];
      cuff.push(py < -0.055);
      // Fingers curl up a little; the empty palm sags
      p.setZ(i, p.getZ(i) + 0.007 + Math.max(0, py - 0.03) ** 2 * 3.2 + lift * THREE.MathUtils.smoothstep(px, -0.06, 0.05));
    }
    if (mirror) {
      g.scale(-1, 1, 1);
      for (const a of Object.values(g.attributes)) {
        // Mirroring flips the winding: swap two corners of every triangle
        const t = [0, 0, 0];
        for (let i = 0; i < a.count; i += 3) {
          for (let k = 0; k < a.itemSize; k++) t[k] = a.getComponent(i + 1, k);
          for (let k = 0; k < a.itemSize; k++) a.setComponent(i + 1, k, a.getComponent(i + 2, k));
          for (let k = 0; k < a.itemSize; k++) a.setComponent(i + 2, k, t[k]);
        }
      }
      for (let i = 0; i < cuff.length; i += 3) [cuff[i + 1], cuff[i + 2]] = [cuff[i + 2], cuff[i + 1]];
    }
    g.computeVertexNormals();
    g.rotateX(-Math.PI / 2).rotateY(yaw).translate(x, BENCH_TOP_Y, z);
    let i = 0;
    finishGeometry(g, () => c.set(cuff[i++] ? 0x66695a : 0xb8976f));
    return { name, finish: 'matte', geometry: g };
  };
  return [
    make('gloveL', 0.0, -1.13, 0.5, 0, false),
    make('gloveR', 0.1, -1.11, -0.35, 0.02, true),
  ];
}

/** Every prop, in world space, the same way every time. */
export function buildInteriorProps(seed = 22): PropPart[] {
  const rng = mulberry32(seed);
  return [...dogBed(rng), doorMat(rng), ...waterBowl(), ...coiledCord(rng), ...gloves()];
}
