// Camellia japonica blooms: the crimson-rose flowers that drop whole onto the lawn in a South
// Louisiana December (IMG_3781). Semi-double: overlapping whorls of broad notched petals around a
// brush of golden stamens, 8-10 cm across.
//
// A japonica lets go of the whole flower, so the ones on the grass are tired: petals sagging or
// folded in, edges bruised brown, some on their side or face down, with a few loose petals around
// them. Every fallen bloom is modelled on its own and all of them are merged into one mesh.
//
// Pure geometry (vertex coloured, no textures) so `node --test` can load it.
import * as THREE from 'three';
import { mulberry32 } from './noise.ts';
import { clamp01, lerp, smoothstep } from './mathUtil.ts';

const ROSE = new THREE.Color(0xc92a48);
const DEEP = new THREE.Color(0x8a1230);
const LIGHT = new THREE.Color(0xe2697f);
const BRUISE = new THREE.Color(0x6e3a22);
const FILAMENT = new THREE.Color(0xe9cf8a);
const ANTHER = new THREE.Color(0xd99a1c);
const SEPAL = new THREE.Color(0x6d7440);

/** Height (m) the fallen flowers rest at: down among the blades, not on their tips. */
export const TURF_REST_Y = 0.012;

type Rng = () => number;

class Builder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  vertex(p: THREE.Vector3, c: THREE.Color): void {
    this.pos.push(p.x, p.y, p.z);
    this.col.push(c.r, c.g, c.b);
  }

  /** Append `other` moved by `m`. */
  append(other: Builder, m: THREE.Matrix4): void {
    const base = this.count;
    const p = new THREE.Vector3();
    for (let i = 0; i < other.pos.length; i += 3) {
      p.fromArray(other.pos, i).applyMatrix4(m);
      this.pos.push(p.x, p.y, p.z);
    }
    for (const c of other.col) this.col.push(c);
    for (const i of other.idx) this.idx.push(i + base);
  }

  /** Lowest point once rotated by `q`. */
  minY(q: THREE.Quaternion): number {
    const p = new THREE.Vector3();
    let y = Infinity;
    for (let i = 0; i < this.pos.length; i += 3) y = Math.min(y, p.fromArray(this.pos, i).applyQuaternion(q).y);
    return y;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

interface PetalShape {
  length: number;
  halfWidth: number;
  /** Angle (rad) above the flower's plane at the base and at the tip. */
  rise: number;
  tipRise: number;
  /** How far the sides curl up, as a fraction of the half width. */
  cup: number;
  /** Amplitude (m) of the wavy margin and the crumpling. */
  ruffle: number;
  /** 0 fresh .. 1 browned at the edges. */
  bruise: number;
  /** Angle around the flower, twist about the petal's own axis (shingles it over its neighbour). */
  around: number;
  twist: number;
  baseRadius: number;
  baseY: number;
}

/** Broad obovate petal: a narrow claw, widest two thirds of the way out, a rounded notched tip. */
function addPetal(b: Builder, s: PetalShape, rng: Rng, nu: number, nv: number): void {
  const base = b.count;
  const ph1 = rng() * 6.28;
  const ph2 = rng() * 6.28;
  const ph3 = rng() * 6.28;
  const notch = 0.05 + rng() * 0.09;
  const tone = 0.86 + rng() * 0.24;
  const p = new THREE.Vector3();
  const c = new THREE.Color();
  const ca = Math.cos(s.around);
  const sa = Math.sin(s.around);
  // the spine: integrate the rise along the petal
  let sy = 0;
  let sz = 0;
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    const ang = lerp(s.rise, s.tipRise, smoothstep(0, 1, v));
    if (j > 0) {
      sy += (Math.cos(ang) * s.length) / nv;
      sz += (Math.sin(ang) * s.length) / nv;
    }
    const w = s.halfWidth * lerp(0.26, 1, smoothstep(0, 0.62, v)) * Math.sqrt(1 - 0.72 * Math.pow(clamp01((v - 0.62) / 0.38), 2.2));
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1;
      // round the tip off toward the sides, and nick it in the middle
      const pull = v * v * (0.16 * u * u + notch * Math.exp(-u * u * 14)) * s.length;
      const edge = Math.max(Math.abs(u), smoothstep(0.6, 1, v));
      const wave =
        s.ruffle * (edge * edge * Math.sin(u * 4.6 + v * 5 + ph1) + 0.55 * v * Math.sin(u * 2.3 - v * 7 + ph2));
      const lift = s.cup * u * u * w + wave + s.twist * u * w;
      const along = sy - pull * Math.cos(ang) - lift * Math.sin(ang);
      const up = sz - pull * Math.sin(ang) + lift * Math.cos(ang);
      const across = u * w * (1 - 0.18 * s.cup);
      const r = s.baseRadius + along;
      p.set(across * ca + r * sa, s.baseY + up, -across * sa + r * ca);

      // deep at the claw, paler toward the margin, faint veins, bruised edges
      const vein = 1 - 0.07 * (i % 2) * (1 - Math.abs(u)) * smoothstep(0.1, 0.5, v);
      c.copy(DEEP).lerp(ROSE, smoothstep(0, 0.55, v)).lerp(LIGHT, 0.34 * edge * smoothstep(0.35, 1, v));
      c.multiplyScalar(tone * vein);
      const spot = 0.5 + 0.5 * Math.sin(u * 3.1 + v * 4.3 + ph3);
      c.lerp(BRUISE, clamp01(s.bruise * (edge * edge * 0.75 + 0.3) * (0.35 + spot)));
      b.vertex(p, c);
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const k = base + j * row + i;
      b.idx.push(k, k + 1, k + row + 1, k, k + row + 1, k + row);
    }
  }
}

/** The brush of stamens: thin tapered filaments with a golden anther on each. */
function addStamens(b: Builder, n: number, wilt: number, rng: Rng): void {
  const p = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const root = new THREE.Vector3();
  const fil = FILAMENT.clone().lerp(BRUISE, wilt * 0.45);
  const ant = ANTHER.clone().lerp(BRUISE, wilt * 0.6);
  const c = new THREE.Color();
  for (let k = 0; k < n; k++) {
    const a = k * 2.39996; // golden angle: an even brush
    const q = Math.sqrt((k + 0.5) / n);
    const len = 0.021 + rng() * 0.005 - q * 0.003;
    const lean = 0.08 + q * (0.42 + wilt * 0.35) + (rng() - 0.5) * 0.14;
    dir.set(Math.sin(a) * Math.sin(lean), Math.cos(lean), Math.cos(a) * Math.sin(lean));
    root.set(Math.sin(a) * q * 0.0045, 0.003, Math.cos(a) * q * 0.0045);
    tip.copy(root).addScaledVector(dir, len);
    side.set(Math.cos(a), 0, -Math.sin(a));
    let i0 = b.count;
    c.copy(fil).multiplyScalar(0.75);
    b.vertex(p.copy(root).addScaledVector(side, -0.0006), c);
    b.vertex(p.copy(root).addScaledVector(side, 0.0006), c);
    b.vertex(tip, fil);
    b.idx.push(i0, i0 + 1, i0 + 2);
    // anther: a small stretched octahedron
    i0 = b.count;
    const r = 0.0013 + rng() * 0.0005;
    c.copy(ant).multiplyScalar(0.85 + rng() * 0.3);
    b.vertex(p.copy(tip).addScaledVector(dir, r * 1.5), c);
    for (let e = 0; e < 4; e++) {
      const t = (e / 4) * Math.PI * 2;
      b.vertex(p.set(tip.x + Math.cos(t) * r, tip.y, tip.z + Math.sin(t) * r), c);
    }
    b.vertex(p.copy(tip).addScaledVector(dir, -r * 1.5), c);
    for (let e = 0; e < 4; e++) {
      const e1 = 1 + e;
      const e2 = 1 + ((e + 1) % 4);
      b.idx.push(i0, i0 + e2, i0 + e1, i0 + 5, i0 + e1, i0 + e2);
    }
  }
}

export interface BloomOptions {
  seed: number;
  /** 0 a fresh flower on the shrub .. 1 days on the ground. */
  wilt: number;
  /** How far the petals close in (rad); by default a tired flower sags open or folds at random. */
  fold?: number;
  /** Petal grid (quads across / along) and stamen count. */
  nu?: number;
  nv?: number;
  stamens?: number;
}

/** One flower opening along +Y, its base near the origin. */
function buildBloom(o: BloomOptions): Builder {
  const b = new Builder();
  const rng = mulberry32(o.seed);
  const { wilt } = o;
  const nu = o.nu ?? 4;
  const nv = o.nv ?? 5;
  // A tired flower either sags open or folds in on itself; petals wander more either way
  const fold = o.fold ?? wilt * (rng() * 1.2 - 0.3);
  const messy = 0.1 + wilt * 0.3;
  const whorls = [
    { n: 7, len: 0.046, wid: 0.027, rise: 0.5, tip: 0.1, cup: 0.3, r: 0.004, y: 0, off: 0 },
    { n: 6, len: 0.042, wid: 0.024, rise: 0.86, tip: 0.42, cup: 0.42, r: 0.003, y: 0.0025, off: 0.52 },
    { n: 5, len: 0.032, wid: 0.017, rise: 1.2, tip: 0.85, cup: 0.6, r: 0.0025, y: 0.004, off: 0.2 },
  ];
  whorls.forEach((w, ring) => {
    for (let k = 0; k < w.n; k++) {
      if (ring > 0 && rng() < wilt * 0.14) continue; // the odd petal already gone
      const size = 0.9 + rng() * 0.2;
      addPetal(
        b,
        {
          length: w.len * size,
          halfWidth: w.wid * size * (1 - wilt * 0.12),
          rise: w.rise + fold * 0.5 + (rng() - 0.5) * messy,
          tipRise: w.tip + fold + (rng() - 0.5) * messy * 2.4,
          cup: w.cup + wilt * (rng() * 0.5 - 0.1),
          ruffle: 0.0014 + wilt * (0.002 + rng() * 0.003),
          bruise: wilt * (0.25 + rng() * 0.6),
          around: w.off + ((k + (rng() - 0.5) * (0.25 + wilt * 0.35)) / w.n) * Math.PI * 2,
          twist: 0.12 + (rng() - 0.5) * wilt * 0.4,
          baseRadius: w.r,
          baseY: w.y + k * 0.0003,
        },
        rng,
        nu,
        nv
      );
    }
  });
  addStamens(b, o.stamens ?? 34, wilt, rng);
  // the calyx: a little cup of sepals, seen on the flowers lying on their side or face
  const sep = SEPAL.clone().lerp(BRUISE, wilt * 0.6);
  const i0 = b.count;
  const p = new THREE.Vector3();
  b.vertex(p.set(0, -0.007, 0), sep);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    b.vertex(p.set(Math.sin(a) * 0.0095, 0.001, Math.cos(a) * 0.0095), sep);
  }
  for (let k = 0; k < 7; k++) b.idx.push(i0, i0 + 1 + ((k + 1) % 7), i0 + 1 + k);
  return b;
}

/** A flower for the shrub (instanced there, so a lighter grid does). */
export function buildCamelliaBloom(o: BloomOptions): THREE.BufferGeometry {
  return buildBloom(o).geometry();
}

/** A loose outer petal, centred so it can rock and spin on the way down. */
export function buildDriftingPetal(): THREE.BufferGeometry {
  const petal = new Builder();
  addPetal(
    petal,
    {
      length: 0.05,
      halfWidth: 0.028,
      rise: -0.22,
      tipRise: 0.32,
      cup: 0.32,
      ruffle: 0.0016,
      bruise: 0,
      around: 0,
      twist: 0.08,
      baseRadius: 0,
      baseY: 0,
    },
    mulberry32(1217),
    8,
    8
  );
  return petal.geometry().center();
}

export interface FallenSpot {
  x: number;
  z: number;
}

/** Every fallen flower and loose petal at `spots` as one mesh, resting on the turf at y = 0. */
export function buildFallenCamellias(spots: readonly FallenSpot[], seed: number): THREE.BufferGeometry {
  const out = new Builder();
  const rng = mulberry32(seed);
  const q = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  const place = (b: Builder, x: number, z: number, tilt: number): void => {
    const heading = rng() * Math.PI * 2;
    axis.set(Math.cos(heading), 0, Math.sin(heading));
    q.setFromAxisAngle(axis, tilt).multiply(spin.setFromAxisAngle(up, rng() * Math.PI * 2));
    // a tipped flower stands on a petal edge, which goes down between the blades
    const bed = Math.min(0.014, Math.sin(tilt) * 0.016);
    m.compose(new THREE.Vector3(x, TURF_REST_Y - bed - b.minY(q), z), q, one);
    out.append(b, m);
  };
  for (const { x, z } of spots) {
    const wilt = 0.25 + Math.pow(rng(), 0.8) * 0.75;
    // Mostly face up (they land base first), some tipped over, the odd one face down and half closed
    const roll = rng();
    const tilt = roll < 0.66 ? rng() * 0.4 : roll < 0.92 ? 0.5 + rng() * 0.45 : 2.5 + rng() * 0.4;
    const fold = tilt > 1.5 ? 0.6 + rng() * 0.3 : undefined;
    place(buildBloom({ seed: Math.floor(rng() * 1e9), wilt, fold }), x, z, tilt);
    const loose = Math.floor(rng() * rng() * 6);
    for (let k = 0; k < loose; k++) {
      const a = rng() * Math.PI * 2;
      const r = 0.07 + rng() * 0.17;
      const petal = new Builder();
      const rise = 0.1 + rng() * 0.5;
      addPetal(
        petal,
        {
          length: 0.034 + rng() * 0.012,
          halfWidth: 0.016 + rng() * 0.007,
          rise: -rise,
          tipRise: rise,
          cup: 0.25 + rng() * 0.4,
          ruffle: 0.002 + rng() * 0.002,
          bruise: 0.2 + rng() * 0.8,
          around: 0,
          twist: 0,
          baseRadius: 0,
          baseY: 0,
        },
        rng,
        4,
        5
      );
      place(petal, x + Math.cos(a) * r, z + Math.sin(a) * r, rng() < 0.3 ? Math.PI - rng() * 0.3 : rng() * 0.35);
    }
  }
  return out.geometry();
}
