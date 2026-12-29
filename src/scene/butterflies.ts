import * as THREE from 'three';
import { createButterflyFlight, type ButterflyFlight, type FlightConditions, type Species } from './butterflyFlight.ts';
import { mulberry32, ENV_UNIFORMS } from './noise.ts';

// The butterflies themselves: two wings and a body each, coloured per vertex. A wing is a fan of
// rays from the hinge, like the veins of a real one, with its top and underside as separate faces
// (they are marked differently). How they move is in butterflyFlight.ts.

/** A little over life size: at 7 cm they are lost in the default view. */
const SIZE = 1.25;

type RGB = readonly [number, number, number];
type Paint = (hind: boolean, ray: number, s: number, under: boolean, out: number) => RGB;
/** Wing outline: distance from the hinge (share of the wing length) by angle from straight out, forward positive (deg). */
type Outline = readonly (readonly [number, number])[];

interface Look {
  /** Hinge to the tip of the forewing (m). */
  length: number;
  fore: Outline;
  hind: Outline;
  body: number;
  paint: Paint;
}

const FORE: Outline = [[-20, 0.6], [-5, 0.66], [15, 0.76], [32, 0.9], [44, 1], [50, 0.98], [54, 0.9]];
const HIND: Outline = [[-84, 0.5], [-70, 0.66], [-52, 0.73], [-34, 0.74], [-16, 0.7], [2, 0.6], [30, 0.45]];
const HIND_TAILED: Outline = [[-86, 0.5], [-78, 0.64], [-72, 0.7], [-69.5, 0.96], [-66, 0.98], [-63, 0.72], [-48, 0.76], [-30, 0.76], [-14, 0.7], [2, 0.6], [30, 0.45]];

const rgb = (hex: number): RGB => new THREE.Color(hex).toArray() as [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** 1 inside `half` of `at`, fading out over as much again. */
const spot = (v: number, at: number, half: number): number => THREE.MathUtils.clamp(2 - Math.abs(v - at) / half, 0, 1);

const LEMON = rgb(0xf4e23c);
const LEMON_PALE = rgb(0xe6e08a);
const RUST = rgb(0xa4632f);
const ORANGE = rgb(0xe8631a);
const BROWN = rgb(0x8a5a30);
const SILVER = rgb(0xf0ece0);
const YELLOW = rgb(0xf2cb3a);
const YELLOW_PALE = rgb(0xead98c);
const BLACK = rgb(0x17130f);
const BLUE = rgb(0x4f78b8);

// `ray` runs 0..1 from the wing's rear edge to its front edge, `s` 0..1 from the hinge to the rim,
// `out` is how far out from the body it is (share of the wing length)
const LOOKS: Readonly<Record<Species, Look>> = {
  // Cloudless sulphur: plain lemon, paler and faintly spotted below
  sulphur: {
    length: 0.034,
    fore: FORE,
    hind: HIND,
    body: 0xb9ad55,
    paint: (hind, ray, s, under) => {
      if (!under) return mix(LEMON, LEMON_PALE, THREE.MathUtils.smoothstep(s, 0.85, 1) * 0.7);
      return mix(LEMON_PALE, RUST, spot(ray, 0.6, 0.06) * spot(s, hind ? 0.5 : 0.55, 0.07) * 0.8);
    },
  },
  // Gulf fritillary: orange with black veins and spots, silver spangles below
  fritillary: {
    length: 0.04,
    fore: [[-20, 0.55], [-5, 0.58], [15, 0.68], [32, 0.86], [44, 1], [50, 0.99], [54, 0.9]],
    hind: HIND,
    body: 0x7a4a26,
    paint: (hind, ray, s, under) => {
      const vein = spot((ray * 6) % 1, 0.5, 0.14) * THREE.MathUtils.smoothstep(s, 0.55, 0.95);
      if (under) {
        const spangle = spot((ray * 4) % 1, 0.5, 0.2) * Math.max(spot(s, 0.42, 0.08), spot(s, 0.78, 0.08));
        return mix(hind ? BROWN : mix(ORANGE, BROWN, THREE.MathUtils.smoothstep(s, 0.4, 0.8)), SILVER, spangle);
      }
      const rim = hind ? spot(s, 0.96, 0.05) : 0;
      return mix(ORANGE, BLACK, Math.max(vein * 0.85, rim * 0.9, hind ? 0 : spot(ray, 0.75, 0.08) * spot(s, 0.42, 0.06)));
    },
  },
  // Eastern tiger swallowtail: yellow with black stripes and border, blue along the hind rim
  swallowtail: {
    length: 0.054,
    fore: FORE,
    hind: HIND_TAILED,
    body: 0x2a241a,
    paint: (hind, ray, s, under, out) => {
      const ground = under ? YELLOW_PALE : YELLOW;
      const border = THREE.MathUtils.smoothstep(s, 0.8, 0.86);
      if (hind) {
        // The innermost stripe carries on down the hindwing to the tail
        const c = mix(ground, BLACK, Math.max(border, spot(out, 0.1, 0.02), 1 - THREE.MathUtils.smoothstep(ray, 0.03, 0.1)));
        return mix(c, BLUE, spot(s, 0.89, 0.025) * spot(ray, 0.36, 0.12) * 0.55);
      }
      // Stripes from front to back across the forewing, each reaching less far back than the last
      const stripe = [0.12, 0.27, 0.4, 0.51].reduce((m, x, k) => Math.max(m, spot(out, x, 0.02) * THREE.MathUtils.smoothstep(ray, k * 0.17 - 0.1, k * 0.17 + 0.05)), 0);
      const pale = spot((ray * 7) % 1, 0.5, 0.2) * spot(s, 0.93, 0.025);
      return mix(mix(ground, BLACK, Math.max(stripe, border, THREE.MathUtils.smoothstep(ray, 0.92, 0.98))), ground, pale);
    },
  },
};

function reachAt(outline: Outline, deg: number): number {
  const i = Math.max(1, outline.findIndex(([a]) => a >= deg));
  const [a0, r0] = outline[i - 1];
  const [a1, r1] = outline[i];
  return r0 + ((r1 - r0) * THREE.MathUtils.clamp(deg - a0, 0, a1 - a0)) / (a1 - a0);
}

const RAYS = 36;
const RINGS = 18;

/** Fore and hind wing of one side (+1: its left, +x), lying flat with the hinge at the origin, head towards +z. */
export function buildWing(species: Species, side: 1 | -1): THREE.BufferGeometry {
  const look = LOOKS[species];
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  for (const hind of [false, true]) {
    const outline = hind ? look.hind : look.fore;
    const from = outline[0][0];
    const to = outline[outline.length - 1][0];
    for (const under of [false, true]) {
      const base = pos.length / 3;
      for (let i = 0; i <= RAYS; i++) {
        const deg = from + ((to - from) * i) / RAYS;
        const a = THREE.MathUtils.degToRad(deg);
        const r = reachAt(outline, deg) * look.length;
        for (let j = 0; j <= RINGS; j++) {
          const s = j / RINGS;
          // Slightly cupped, the hindwing just under the forewing where they overlap
          const y = -0.06 * look.length * s * s - (hind ? 0.0006 : 0);
          pos.push(side * Math.cos(a) * r * s, y, Math.sin(a) * r * s - (hind ? 0.07 : 0) * look.length);
          nor.push(0, under ? -1 : 1, 0);
          col.push(...look.paint(hind, i / RAYS, s, under, Math.cos(a) * reachAt(outline, deg) * s));
        }
      }
      for (let i = 0; i < RAYS; i++) {
        for (let j = 0; j < RINGS; j++) {
          const p = base + i * (RINGS + 1) + j;
          const q = p + RINGS + 1;
          // Counter-clockwise seen from the face's own side
          if ((side === 1) === under) index.push(p, p + 1, q + 1, p, q + 1, q);
          else index.push(p, q + 1, p + 1, p, q, q + 1);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  return g;
}

/** Head, thorax and abdomen as one spindle along z, and the antennae. */
function buildBody(species: Species): THREE.BufferGeometry {
  const { length, body } = LOOKS[species];
  // [z, radius] as shares of the wing length, tail to head
  const profile = [[-0.62, 0], [-0.55, 0.035], [-0.3, 0.05], [-0.1, 0.035], [0.02, 0.07], [0.14, 0.06], [0.19, 0.035], [0.25, 0.045], [0.3, 0]];
  const g = new THREE.LatheGeometry(profile.map(([z, r]) => new THREE.Vector2(r * length, z * length)), 7);
  g.rotateX(Math.PI / 2);
  const at = g.attributes.position;
  const c = new THREE.Color(body);
  const col = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) c.toArray(col, i * 3);
  const pos = [...(at.array as Float32Array)];
  const nor = [...(g.attributes.normal.array as Float32Array)];
  const colors = [...col];
  const index = [...g.index!.array];
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    const w = 0.012 * length;
    const tip = [side * 0.24 * length, 0.12 * length, 0.62 * length];
    pos.push(side * 0.02 * length - w, 0, 0.27 * length, side * 0.02 * length + w, 0, 0.27 * length, tip[0] - w, tip[1], tip[2], tip[0] + w, tip[1], tip[2]);
    for (let k = 0; k < 4; k++) {
      nor.push(0, 1, 0);
      colors.push(...BLACK);
    }
    // (both faces: the material is one-sided)
    index.push(base, base + 1, base + 3, base, base + 3, base + 2, base, base + 3, base + 1, base, base + 2, base + 3);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  out.setIndex(index);
  return out;
}

export interface Butterflies {
  group: THREE.Group;
  flight: ButterflyFlight;
  update(dt: number, now: FlightConditions): void;
}

export function createButterflies(): Butterflies {
  // First arrival from the left, across the resting pup's line of sight.
  const flight = createButterflyFlight(mulberry32(5317));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  // Sunlight through the wings: without it the side away from the sun is nearly black
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWingSun = ENV_UNIFORMS.uSunColor;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uWingSun;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uWingSun * 0.16;');
  };

  const models = {} as Record<Species, { left: THREE.BufferGeometry; right: THREE.BufferGeometry; body: THREE.BufferGeometry }>;
  for (const s of Object.keys(LOOKS) as Species[]) models[s] = { left: buildWing(s, 1), right: buildWing(s, -1), body: buildBody(s) };

  const group = new THREE.Group();
  group.name = 'Butterflies';
  const drawn = flight.flyers.map((f) => {
    const model = models[f.species];
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.visible = false;
    const [left, right, body] = [model.left, model.right, model.body].map((g) => {
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.noAO = true;
      mesh.raycast = () => {};
      root.add(mesh);
      return mesh;
    });
    group.add(root);
    return { root, left, right, body, species: f.species };
  });

  return {
    group,
    flight,
    update(dt, now) {
      flight.update(dt, now);
      flight.flyers.forEach((f, i) => {
        const d = drawn[i];
        d.root.visible = f.scale > 0.01;
        if (!d.root.visible) return;
        if (d.species !== f.species) {
          d.species = f.species;
          const model = models[f.species];
          d.left.geometry = model.left;
          d.right.geometry = model.right;
          d.body.geometry = model.body;
        }
        d.root.position.set(f.at.x, f.at.y, f.at.z);
        d.root.rotation.set(-f.pitch, f.yaw, f.roll);
        d.root.scale.setScalar(f.scale * SIZE);
        d.left.rotation.z = f.wing;
        d.right.rotation.z = -f.wing;
      });
    },
  };
}
