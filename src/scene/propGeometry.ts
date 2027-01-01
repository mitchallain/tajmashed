// Building blocks for the things inside the shed. Every part carries the same attributes (position,
// normal, uv, colour, plus an index), so parts of the same finish merge into one draw.

import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** matte: cloth, coir, leather, rubber. satin: painted or plastic. gloss: glazed, or water. metal: bare steel. */
export type PropFinish = 'matte' | 'satin' | 'gloss' | 'metal';

export interface PropPart {
  name: string;
  finish: PropFinish;
  geometry: THREE.BufferGeometry;
}

export type Shade = (x: number, y: number, z: number) => THREE.Color;

/** Paint vertex colours from positions and make the attributes uniform (indexed, no groups). */
export function finishGeometry(g: THREE.BufferGeometry, shade: Shade): THREE.BufferGeometry {
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) shade(p.getX(i), p.getY(i), p.getZ(i)).toArray(col, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!g.index) g.setIndex([...Array(p.count).keys()]);
  g.clearGroups();
  return g;
}

/** A closed grid surface: `at(u, v)` for u around (wrapping) and v along. */
export function gridSurface(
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
export function outline(turn: number, a: number, b: number): [number, number] {
  const c = Math.cos(turn * Math.PI * 2);
  const s = Math.sin(turn * Math.PI * 2);
  const e = 2 / 3.4;
  return [Math.sign(c) * Math.abs(c) ** e * a, Math.sign(s) * Math.abs(s) ** e * b];
}

/** One horizontal ring of a lofted box: a rounded rectangle of half-size hx × hz at height y. */
export interface Ring {
  hx: number;
  hz: number;
  r: number;
  y: number;
}

/**
 * A rounded box lofted through `rings` (bottom to top for an outside; keep going in and down for
 * an inside). The first and last ring should be tiny if that end is closed. Edges sharper than
 * `crease` stay crisp.
 */
export function loft(rings: Ring[], crease = 0.6): THREE.BufferGeometry {
  const seg = 5;
  const nu = 4 * (seg + 1);
  const g = gridSurface(nu, rings.length - 1, (u, v, out) => {
    const { hx, hz, r, y } = rings[Math.round(v * (rings.length - 1))];
    const i = Math.round(u * nu);
    const corner = Math.floor(i / (seg + 1));
    const a = (corner + (i % (seg + 1)) / seg) * Math.PI * 0.5;
    const rr = Math.min(r, hx, hz);
    const sx = corner === 0 || corner === 3 ? 1 : -1;
    const sz = corner < 2 ? 1 : -1;
    out.set(sx * (hx - rr) + Math.cos(a) * rr, y, sz * (hz - rr) + Math.sin(a) * rr);
  });
  return toCreasedNormals(g, crease);
}

/** A flat outline cut from sheet or bar stock: spans z = 0..depth, edges eased by `bevel`. */
export function plate(shape: THREE.Shape, depth: number, bevel = 0, curveSegments = 10): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: depth - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2,
    curveSegments,
    steps: 1,
  });
  if (bevel > 0) g.translate(0, 0, bevel);
  return toCreasedNormals(g, 0.7);
}

/** A straight bar between two points, `w` wide across `side` and `t` thick. */
export function bar(a: THREE.Vector3, b: THREE.Vector3, w: number, t: number, side: THREE.Vector3): THREE.BufferGeometry {
  const y = b.clone().sub(a);
  const g = new THREE.BoxGeometry(w, y.length(), t);
  y.normalize();
  const x = side.clone().addScaledVector(y, -side.dot(y)).normalize();
  const m = new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
  return g.applyMatrix4(m.setPosition(a.clone().add(b).multiplyScalar(0.5)));
}
