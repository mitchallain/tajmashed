import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHED, roofYAtX } from './dimensions';
import { snowState } from './snowUniforms';

// Christmas mode: a string of old-fashioned multicoloured C9 bulbs along the shed's eaves and rakes
// (plus mini lights on the window garland, see xmasDecor.ts).
//
// The bulbs are emissive only: the interior light mask assumes the interior bulb is the scene's
// only PointLight, and ~80 real lights would be far too slow anyway. Instead every lit material
// adds a little coloured light from the bulbs near it (tjXmasGlow, patched into the lit shaders by
// snowShader.ts): each run of bulbs is a straight line of evenly spaced points, so a fragment only
// has to look at the few bulbs of a run nearest to it. The GLSL here and the bulb meshes are built
// from the same run data, so the pools of light sit under the bulbs that make them.
//
// The bulbs' colours and their gentle breathing / twinkling come from the bulb index and the time
// alone (tjBulbColor / tjBulbLevel), in the bulb shader and in the glow alike.

export interface LightRun {
  /** First and last bulb centres (world). */
  a: THREE.Vector3;
  b: THREE.Vector3;
  count: number;
  /** Index of the run's first bulb in the whole string (colour sequence, switch-on order). */
  start: number;
  /** The way the bulbs point (from the socket). */
  dir: THREE.Vector3;
}

const SPACING = 0.25;
/** Bulbs hang this far below the fascia's bottom edge, and stand this far proud of its face. */
const DROP = 0.035;
const PROUD = 0.03;

/** Bulb colours (linear): red, amber, green, blue, yellow. */
export const BULB_COLORS: readonly [number, number, number][] = [
  [1.0, 0.045, 0.025],
  [1.0, 0.36, 0.03],
  [0.04, 0.78, 0.1],
  [0.05, 0.16, 1.0],
  [1.0, 0.72, 0.08],
];

function buildRuns(): LightRun[] {
  const runs: LightRun[] = [];
  const roofAngle = Math.atan(SHED.roofPitch);
  const cosA = Math.cos(roofAngle);
  const totalRoofZ = SHED.depth + SHED.frontOverhang + SHED.backOverhang;
  const roofCenterZ = (SHED.frontOverhang - SHED.backOverhang) * 0.5;
  const halfSpanX = SHED.halfW + SHED.sideOverhang;
  const slopeLen = halfSpanX / cosA;
  const peakY = SHED.gablePeakY + 0.025;
  // Rake fascia bottom edge in a slope's frame (see shed.ts: fascia centred fH/2 - 0.015 below)
  const bottomLocal = -SHED.fasciaHeight + 0.015;
  const rakePoint = (side: number, s: number, z: number): THREE.Vector3 => {
    // slope frame (side*s, bottomLocal) rotated by -side*angle about z, pivot at the peak
    const x = side * s * cosA - bottomLocal * Math.sin(-side * roofAngle);
    const y = side * s * Math.sin(-side * roofAngle) + bottomLocal * cosA;
    return new THREE.Vector3(x, peakY + y - DROP, z);
  };
  let start = 0;
  const add = (a: THREE.Vector3, b: THREE.Vector3, dir: THREE.Vector3): void => {
    const count = Math.max(2, Math.round(a.distanceTo(b) / SPACING) + 1);
    // The run's line holds the bulb centres at (k + 0.5) / count: stretch it half a spacing out
    const ab = b.clone().sub(a);
    const ea = a.clone().addScaledVector(ab, -0.5 / (count - 1));
    const eb = b.clone().addScaledVector(ab, 0.5 / (count - 1));
    runs.push({ a: ea, b: eb, count, start, dir: dir.clone().normalize() });
    start += count;
  };
  const frontZ = roofCenterZ + totalRoofZ * 0.5 + SHED.fasciaThickness * 0.9 + PROUD;
  const backZ = roofCenterZ - totalRoofZ * 0.5 - SHED.fasciaThickness * 0.9 - PROUD;
  // Front rakes: eave corner up to near the peak, left then right (one continuous string)
  add(rakePoint(-1, slopeLen - 0.06, frontZ), rakePoint(-1, 0.1, frontZ), new THREE.Vector3(0, -1, 0.35));
  add(rakePoint(1, 0.1, frontZ), rakePoint(1, slopeLen - 0.06, frontZ), new THREE.Vector3(0, -1, 0.35));
  // Side eaves, front to back
  const eaveEdgeY = roofYAtX(halfSpanX) + 0.025;
  const eaveBotY = eaveEdgeY - SHED.fasciaHeight + 0.004;
  const sideX = halfSpanX + 0.01 + SHED.fasciaThickness * 0.5 + PROUD;
  const zFront = roofCenterZ + totalRoofZ * 0.5 - 0.08;
  const zBack = roofCenterZ - totalRoofZ * 0.5 + 0.08;
  add(new THREE.Vector3(sideX, eaveBotY - DROP, zFront), new THREE.Vector3(sideX, eaveBotY - DROP, zBack), new THREE.Vector3(0.35, -1, 0));
  // Back rakes (seen from the 3/4 views and from behind)
  add(rakePoint(1, slopeLen - 0.06, backZ), rakePoint(1, 0.1, backZ), new THREE.Vector3(0, -1, -0.35));
  add(rakePoint(-1, 0.1, backZ), rakePoint(-1, slopeLen - 0.06, backZ), new THREE.Vector3(0, -1, -0.35));
  add(new THREE.Vector3(-sideX, eaveBotY - DROP, zBack), new THREE.Vector3(-sideX, eaveBotY - DROP, zFront), new THREE.Vector3(-0.35, -1, 0));
  return runs;
}

export const LIGHT_RUNS: readonly LightRun[] = buildRuns();
export const RUN_BULBS = LIGHT_RUNS.reduce((n, r) => n + r.count, 0);
/** Mini lights on the window garland (after the run bulbs in the string's order). */
export const GARLAND_LIGHTS = 22;
export const TOTAL_BULBS = RUN_BULBS + GARLAND_LIGHTS;

/** World position of bulb `k` of a run. */
export function bulbPosition(run: LightRun, k: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(run.a).lerp(run.b, (k + 0.5) / run.count);
}

/** How far a bulb's light reaches (m) in the glow: beyond it, it adds nothing. */
const GLOW_RADIUS = 0.95;

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : v.toFixed(5));
const v3 = (v: THREE.Vector3): string => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;

/** Bulb colour and level, shared by the bulb shader, the glow and the snowflakes. */
export function bulbGlsl(): string {
  const cols = BULB_COLORS.map((c) => `vec3(${f(c[0])}, ${f(c[1])}, ${f(c[2])})`).join(', ');
  return /* glsl */ `
#define TJ_BULB_TOTAL ${f(TOTAL_BULBS)}
const vec3 tjBulbPalette[${BULB_COLORS.length}] = vec3[](${cols});
vec3 tjBulbColor( float k ) { return tjBulbPalette[ int( mod( k + 0.5, ${f(BULB_COLORS.length)} ) ) ]; }
float tjBulbHash( float k ) { return fract( sin( k * 78.233 + 1.7 ) * 43758.5453 ); }
// on: switch-on progress 0..1 (the bulbs light up one after another along the string)
float tjBulbLevel( float k, float t, float on ) {
  float rank = k / TJ_BULB_TOTAL * 0.9;
  float lit = smoothstep( rank, rank + 0.08, on );
  float h = tjBulbHash( k );
  float breathe = 0.9 + 0.1 * sin( t * ( 0.55 + h * 0.5 ) + h * 6.2832 );
  // one bulb in seven twinkles: a brief dip now and then
  float tw = h < 0.14 ? 1.0 - 0.7 * smoothstep( 0.86, 1.0, sin( t * ( 1.1 + h * 3.0 ) + h * 40.0 ) ) : 1.0;
  return lit * breathe * tw;
}
`;
}

/**
 * GLSL: `vec3 tjXmasGlow(vec3 worldPos, vec3 worldNormal)`, the bulbs' light at a surface (times
 * the material's diffuse colour). `scatter` true gives the normal-free variant for snowflakes.
 */
export function glowGlsl(): string {
  const runs = LIGHT_RUNS;
  const R2 = GLOW_RADIUS * GLOW_RADIUS;
  const reach = Math.ceil(GLOW_RADIUS / SPACING);
  return /* glsl */ `
#define TJ_XMAS_RUNS ${runs.length}
const vec3 tjRunA[TJ_XMAS_RUNS] = vec3[](${runs.map((r) => v3(r.a)).join(', ')});
const vec3 tjRunB[TJ_XMAS_RUNS] = vec3[](${runs.map((r) => v3(r.b)).join(', ')});
const float tjRunN[TJ_XMAS_RUNS] = float[](${runs.map((r) => f(r.count)).join(', ')});
const float tjRunStart[TJ_XMAS_RUNS] = float[](${runs.map((r) => f(r.start)).join(', ')});
// ndl < 0: no facing term (light scattered by a snowflake)
vec3 tjXmasGlowAt( vec3 p, vec3 n, float useNormal ) {
  // The walls keep the bulbs' light out of the room
  if ( abs( p.x ) < ${f(SHED.halfW - 0.02)} && abs( p.z ) < ${f(SHED.halfD - 0.02)} && p.y < ${f(SHED.wallTopY)} && p.y > 0.2 ) return vec3( 0.0 );
  vec3 sum = vec3( 0.0 );
  for ( int r = 0; r < TJ_XMAS_RUNS; r ++ ) {
    vec3 a = tjRunA[ r ];
    vec3 ab = tjRunB[ r ] - a;
    float u = clamp( dot( p - a, ab ) / dot( ab, ab ), 0.0, 1.0 );
    vec3 q = a + ab * u - p;
    if ( dot( q, q ) > ${f(R2)} ) continue;
    float cnt = tjRunN[ r ];
    float k0 = floor( u * cnt );
    for ( int j = -${reach}; j <= ${reach}; j ++ ) {
      float k = k0 + float( j );
      if ( k < 0.0 || k > cnt - 1.0 ) continue;
      vec3 l = a + ab * ( ( k + 0.5 ) / cnt ) - p;
      float d2 = dot( l, l );
      if ( d2 > ${f(R2)} ) continue;
      float idx = tjRunStart[ r ] + k;
      float ndl = mix( 1.0, max( dot( n, l ) * inversesqrt( d2 ), 0.0 ), useNormal );
      float att = ( 1.0 - smoothstep( ${f(R2 * 0.3)}, ${f(R2)}, d2 ) ) / ( d2 + 0.006 );
      sum += tjBulbColor( idx ) * ( tjBulbLevel( idx, tjSnow.z, tjSnow.y ) * ndl * att );
    }
  }
  return sum;
}
`;
}

/** Bulb glass: emissive in the bulb's colour (HDR, so bloom makes it glow). */
const BULB_EMIT = 7;

export interface XmasLights {
  group: THREE.Group;
  /** Instance transforms for the garland's mini lights (set by the decor before the first render). */
  setGarlandLights(matrices: THREE.Matrix4[]): void;
  dispose(): void;
}

/** C9 bulb: a slim teardrop of glass, base at y = 0, pointing along +y. */
function bulbGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const H = 0.034;
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    // widest a third of the way up, rounded tip
    const r = 0.0085 * Math.sin(Math.PI * Math.pow(t, 0.75)) + 0.0035 * (1 - t);
    pts.push(new THREE.Vector2(Math.max(r, 1e-4), t * H));
  }
  const g = new THREE.LatheGeometry(pts, 12);
  g.translate(0, 0.009, 0);
  return g;
}

export function createXmasLights(): XmasLights {
  const group = new THREE.Group();
  group.name = 'XmasLights';

  const runBulbs = RUN_BULBS;
  const bulbGeo = bulbGeometry();
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: true });
  bulbMat.onBeforeCompile = (shader) => {
    shader.uniforms.tjSnow = { value: snowState };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBulbOffset;\nvarying float vBulb;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBulb = float( gl_InstanceID ) + aBulbOffset;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 tjSnow;
        varying float vBulb;
        ${bulbGlsl()}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 c = tjBulbColor( vBulb );
          float lv = tjBulbLevel( vBulb, tjSnow.z, tjSnow.y );
          // unlit glass is a dull tint; lit, a hot core in the bulb's colour
          diffuseColor.rgb = c * ( 0.05 + lv * ${f(BULB_EMIT)} ) + vec3( lv * 0.6 );
        }`
      );
  };
  bulbMat.customProgramCacheKey = () => 'tj-xmas-bulb';

  const socketGeo = new THREE.CylinderGeometry(0.0052, 0.0062, 0.014, 8);
  socketGeo.translate(0, 0.004, 0);
  const socketMat = new THREE.MeshStandardMaterial({ color: 0x173a1c, roughness: 0.5 });

  const makeInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, offset: number): THREE.InstancedMesh => {
    const g = geo.clone();
    g.setAttribute('aBulbOffset', new THREE.InstancedBufferAttribute(new Float32Array(n).fill(offset), 1));
    const m = new THREE.InstancedMesh(g, mat, n);
    m.frustumCulled = false;
    m.userData.noAO = true;
    return m;
  };
  const bulbs = makeInstanced(bulbGeo, bulbMat, runBulbs, 0);
  bulbs.name = 'XmasBulbs';
  const sockets = new THREE.InstancedMesh(socketGeo, socketMat, runBulbs);
  sockets.name = 'XmasSockets';
  sockets.frustumCulled = false;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const wirePts: THREE.Vector3[][] = [];
  for (const run of LIGHT_RUNS) {
    q.setFromUnitVectors(up, run.dir);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < run.count; k++) {
      bulbPosition(run, k, p);
      // The socket sits a little back from the bulb's centre, toward the wire
      const base = p.clone().addScaledVector(run.dir, -0.022);
      m.compose(base, q, one);
      bulbs.setMatrixAt(run.start + k, m);
      sockets.setMatrixAt(run.start + k, m);
      pts.push(base.clone().addScaledVector(run.dir, -0.006));
    }
    wirePts.push(pts);
  }
  bulbs.instanceMatrix.needsUpdate = true;
  sockets.instanceMatrix.needsUpdate = true;
  group.add(bulbs, sockets);

  // The wire: a thin dark-green cord through the sockets, sagging a little between the clips
  const wireGeos: THREE.BufferGeometry[] = [];
  for (const pts of wirePts) {
    const path: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      for (let s = 0; s < 4; s++) {
        const t = s / 4;
        path.push(a.clone().lerp(b, t).add(new THREE.Vector3(0, -0.012 * Math.sin(Math.PI * t), 0)));
      }
    }
    path.push(pts[pts.length - 1].clone());
    const curve = new THREE.CatmullRomCurve3(path);
    wireGeos.push(new THREE.TubeGeometry(curve, path.length * 2, 0.0028, 5, false));
  }
  const wireMat = new THREE.MeshStandardMaterial({ color: 0x14301a, roughness: 0.55 });
  const wire = new THREE.Mesh(mergeGeometries(wireGeos) ?? wireGeos[0], wireMat);
  wire.name = 'XmasWire';
  wire.userData.noAO = true;
  group.add(wire);
  for (const g of wireGeos) g.dispose();

  // Garland mini lights (positions come from the decor)
  const miniGeo = bulbGeometry();
  miniGeo.scale(0.45, 0.4, 0.45);
  const minis = makeInstanced(miniGeo, bulbMat, GARLAND_LIGHTS, RUN_BULBS);
  minis.name = 'XmasMiniLights';
  minis.count = 0;
  group.add(minis);

  return {
    group,
    setGarlandLights(matrices: THREE.Matrix4[]) {
      const n = Math.min(GARLAND_LIGHTS, matrices.length);
      for (let i = 0; i < n; i++) minis.setMatrixAt(i, matrices[i]);
      minis.count = n;
      minis.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      bulbs.geometry.dispose();
      minis.geometry.dispose();
      bulbGeo.dispose();
      miniGeo.dispose();
      socketGeo.dispose();
      bulbMat.dispose();
      socketMat.dispose();
      wireMat.dispose();
      wire.geometry.dispose();
    },
  };
}
