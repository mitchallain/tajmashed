import * as THREE from 'three';
import { mulberry32 } from './noise';
import { ROOF_COVER, SHED, roofYAtX } from './dimensions';
import { getYardSurface } from './yard';
import type { DripSite } from './canopyDrips';

// Rain mode's falling rain, the drips off the eaves, the splashes and the water the pup flings off.
//
// - Streaks: one instanced draw of thin quads, each a raindrop smeared along its fall (a camera
//   sees rain as streaks). Every drop has a home in a box of space that repeats across the world,
//   so the box can sit in front of the camera without the drops moving with it; all the motion is
//   in the vertex shader. Drops under the shed's roof are hidden (they've landed on it). Sub-pixel
//   streaks are drawn a pixel wide and faded instead, so they never shimmer.
// - Drips: a bead of water swells at the edge of each side eave (the roof sheds its water to the
//   sides), falls and splashes on the ground below, and out of the trees over the yard bigger,
//   slower drops do the same (canopyDrips.ts). Same draw call style, timed in the shader. They
//   have their own amount (setDrip): the roof and the leaves keep dripping after the rain stops.
// - Splashes: one Points draw: a little crown of water wherever a drop lands near the camera (the
//   lawn, the bricks, the roof), and under every drip in step with it.
// - Spray: a small CPU pool of droplets (the pup's shake-off, paws at speed), one Points draw,
//   only uploaded while any is alive.
//
// All of it is lit by one ambient colour from the scene's lights (setLight); at night the drops
// falling through the soffit lights' beams catch their warm light.

export interface Rainfall {
  streaks: THREE.Mesh;
  drips: THREE.Mesh;
  splashes: THREE.Points;
  spray: THREE.Points;
  /** 0..1: how hard it's raining (0 hides it all but the spray). */
  setAmount(amount: number): void;
  /** 0..1: how fast the eaves and the trees drip (they go on for a while after the rain). */
  setDrip(amount: number): void;
  /** Fraction of the streaks and splashes drawn (quality). */
  setDetail(fraction: number): void;
  /** Ambient light on the water (linear RGB) and how bright the soffit lights are 0..1. */
  setLight(color: THREE.Color, soffit: number): void;
  /** Water flung off the coat in a ring around `center` (the shake-off); `amount` 0..1. */
  shakeOff(center: THREE.Vector3, amount: number): void;
  /** Droplets kicked up by a paw at `pos`. */
  kick(pos: THREE.Vector3, count: number, speed: number): void;
  update(dt: number, elapsed: number, camera: THREE.Camera): void;
  dispose(): void;
}

export const MAX_STREAKS = 16000;
const MAX_SPLASHES = 2600;
const BOX = new THREE.Vector3(26, 12, 26);
/** How far in front of the camera the box of rain is centred (m). */
const BOX_AHEAD = 7;
const SPRAY = 600;
/** Raindrops' fall: ~7.5 m/s, a little wind from the grass shader's direction. */
const FALL_VEL = new THREE.Vector3(1, 0, 0.35).normalize().multiplyScalar(0.9).setY(-7.6);
/** Seconds before the shader clock wraps (keeps float precision; nobody can tell in the rain). */
const TIME_WRAP = 600;

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : v.toFixed(5));

const HALF_SPAN_X = SHED.halfW + SHED.sideOverhang;
/** Where the drips leave the roof: just outside the side eaves' metal edge. */
const DRIP_X = HALF_SPAN_X + 0.03;
const DRIP_Y = roofYAtX(HALF_SPAN_X) + 0.02;
const DRIP_SPACING = 0.12;
const ROOF_MIN_Z = -SHED.halfD - SHED.backOverhang;
const ROOF_MAX_Z = SHED.halfD + SHED.frontOverhang;
/** The soffit downlights (see shed.ts): [x, y, z]. */
const SOFFIT = [-1, 1].map((s) => [s * SHED.soffitLights.offsetX, roofYAtX(SHED.soffitLights.offsetX) - 0.08, SHED.soffitLights.z]);

const COMMON = /* glsl */ `
uniform float uTime;
uniform float uScale;
uniform float uAmount;
uniform float uDrip;
uniform vec3 uLight;
uniform float uSoffit;
float tjHash( float n ) { return fract( sin( n ) * 43758.5453123 ); }
// Under the shed's roof (and inside the shed): rain doesn't get there
bool tjSheltered( vec3 p ) {
  return abs( p.x ) < ${f(HALF_SPAN_X)} && p.z > ${f(ROOF_MIN_Z)} && p.z < ${f(ROOF_MAX_Z)} && p.y < ${f(SHED.gablePeakY + 0.03)} - abs( p.x ) * ${f(SHED.roofPitch)};
}
// The surface a drop lands on: the roof, the bricks or (in among the blades) the lawn
float tjGroundY( vec2 xz ) {
  float ax = abs( xz.x );
  if ( ax < ${f(HALF_SPAN_X)} && xz.y > ${f(ROOF_MIN_Z)} && xz.y < ${f(ROOF_MAX_Z)} ) return ${f(SHED.gablePeakY + 0.04)} - ax * ${f(SHED.roofPitch)};
  if ( xz.x > ${f(SHED.brickMinX)} && xz.x < ${f(SHED.brickMaxX)} && xz.y > ${f(SHED.halfD)} && xz.y < ${f(SHED.halfD + SHED.brickDepth)} ) return ${f(SHED.brickTopY + 0.004)};
  return 0.03;
}
// Water lit by the sky, and by the soffit lights' beams at night (warm, strongest right under them)
vec3 tjWaterLight( vec3 p, out float glow ) {
  glow = 0.0;
  if ( uSoffit > 0.0 ) {
    ${SOFFIT.map(
      (s) => /* glsl */ `{
      vec3 d = p - vec3( ${s.map(f).join(', ')} );
      float dd = dot( d, d );
      float down = clamp( - d.y * inversesqrt( max( dd, 1e-4 ) ), 0.0, 1.0 );
      glow += smoothstep( 0.35, 0.9, down ) / ( 1.0 + dd * 0.4 );
    }`
    ).join('\n    ')}
    glow *= uSoffit;
  }
  return uLight + vec3( 1.0, 0.78, 0.52 ) * glow * 2.4;
}
`;

/**
 * A thin quad from `head` back along `dir` by `len`, facing the camera; at least `minPx` wide.
 * Returns the clip position; `cover` gets the fraction of that width the streak really covers.
 */
const STREAK_GLSL = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
varying vec3 vColor;
vec4 tjStreak( vec3 head, vec3 dir, float len, float width, out float cover, out vec3 q ) {
  q = head - dir * len * position.y;
  vec3 toCam = cameraPosition - q;
  float dist = max( length( toCam ), 0.05 );
  vec3 side = cross( dir, toCam / dist );
  float sl = length( side );
  side = sl > 1e-4 ? side / sl : vec3( 1.0, 0.0, 0.0 );
  float minW = 1.3 * dist / uScale;
  float w = max( width, minW );
  cover = width / w;
  q += side * position.x * w;
  vUv = vec2( position.x * 2.0, position.y );
  return projectionMatrix * viewMatrix * vec4( q, 1.0 );
}
`;

const STREAK_VERT = /* glsl */ `
${COMMON}
${STREAK_GLSL}
uniform vec3 uBoxMin;
uniform vec3 uBox;
uniform vec3 uBoxCentre;
uniform vec3 uVel;
attribute vec4 aHome; // xyz: home in the box 0..1, w: order in which drops appear as the rain thickens
attribute vec2 aVar;  // fall speed factor, streak length factor
void main() {
  vec3 vel = uVel * aVar.x;
  vec3 p = aHome.xyz * uBox + vel * uTime;
  p = uBoxMin + mod( p - uBoxMin, uBox );
  // (hidden drops collapse to nothing: no fill)
  float inst = step( aHome.w, uAmount ) * ( tjSheltered( p ) ? 0.0 : 1.0 ) * ( 1.0 - smoothstep( 9.5, 12.8, length( p.xz - uBoxCentre.xz ) ) );
  if ( inst < 0.001 ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  float len = ( 0.2 + 0.26 * aVar.y ) * aVar.x;
  float cover;
  vec3 q;
  gl_Position = tjStreak( p, normalize( vel ), len, 0.0015, cover, q );
  float dist = distance( q, cameraPosition );
  // (the ones right in front of the lens are out of focus: fainter)
  float a = inst * cover * smoothstep( 0.4, 2.6, dist );
  float glow;
  // (a drop refracts the bright sky above it: lighter than what's behind it)
  vColor = tjWaterLight( q, glow ) * 1.5;
  vAlpha = min( 1.0, a * 0.75 * ( 1.0 + glow * 2.5 ) );
}
`;

const DRIP_VERT = /* glsl */ `
${COMMON}
${STREAK_GLSL}
attribute vec4 aDrip; // x, z, ground y, seed
attribute vec3 aFrom; // the height it falls from, seconds between drops, width
void main() {
  float seed = aDrip.w;
  float P = aFrom.y;
  float cyc = uTime / P + seed;
  float k = floor( cyc );
  float u = ( cyc - k ) * P;
  float H = aFrom.x - aDrip.z;
  float tf = sqrt( 2.0 * H / 9.81 );
  float t0 = P - tf - 0.06;
  float on = step( tjHash( k * 1.37 + seed * 3.1 ), uDrip ) * step( 0.02, uDrip );
  vec3 head;
  float len;
  float a;
  if ( u < t0 ) {
    // A bead swelling on the edge
    float s = u / t0;
    head = vec3( aDrip.x, aFrom.x - 0.004 - 0.008 * s, aDrip.y );
    len = 0.004 + 0.008 * s;
    a = 0.4 + 0.5 * s;
  } else {
    float t = u - t0;
    head = vec3( aDrip.x, aFrom.x - 4.905 * t * t, aDrip.y );
    len = clamp( 9.81 * t * 0.03, 0.012, 0.2 );
    a = head.y > aDrip.z ? 0.95 : 0.0;
  }
  float cover;
  vec3 q;
  gl_Position = tjStreak( head, vec3( 0.0, -1.0, 0.0 ), len, aFrom.z, cover, q );
  a *= on * min( 1.0, cover * 1.6 ) * smoothstep( 0.3, 1.0, distance( q, cameraPosition ) );
  float glow;
  vColor = tjWaterLight( q, glow ) * 1.15;
  vAlpha = min( 1.0, a * 0.8 * ( 1.0 + glow * 2.0 ) );
}
`;

const STREAK_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
varying vec3 vColor;
void main() {
  float across = 1.0 - smoothstep( 0.35, 1.0, abs( vUv.x ) );
  // brightest at the drop (the head), fading back along the smear
  float along = smoothstep( 0.0, 0.08, vUv.y ) * ( 1.0 - smoothstep( 0.45, 1.0, vUv.y ) );
  float a = vAlpha * across * along;
  if ( a < 0.003 ) discard;
  gl_FragColor = vec4( vColor, a );
}
`;

const SPLASH_VERT = /* glsl */ `
${COMMON}
uniform vec2 uCentre;
uniform float uRadius;
attribute vec4 aSite; // random sites: (seed, 0, 0, 0); drip sites: (x, z, ground y, seed)
attribute float aKind; // 0: random, else under a drip: the seconds between its drops
varying float vAlpha;
varying float vAge;
varying vec3 vColor;
void main() {
  vec3 p;
  float u;
  float life;
  float size;
  float on;
  if ( aKind < 0.1 ) {
    float seed = aSite.x;
    float P = 0.3 + 0.5 * tjHash( seed * 3.7 );
    float cyc = uTime / P + seed * 13.0;
    float k = floor( cyc );
    u = ( cyc - k ) * P;
    life = 0.16;
    vec2 off = vec2( tjHash( k * 1.31 + seed ), tjHash( k * 2.71 - seed * 1.9 ) ) * 2.0 - 1.0;
    p.xz = uCentre + off * uRadius;
    p.y = tjGroundY( p.xz );
    size = 0.022 + 0.03 * tjHash( k * 0.7 + seed * 5.1 );
    on = step( tjHash( k * 0.913 + seed * 0.37 ), uAmount );
    // (a drop under the eaves would have landed on the roof)
    if ( tjSheltered( p + vec3( 0.0, 0.01, 0.0 ) ) && p.y < 1.0 ) on = 0.0;
  } else {
    float seed = aSite.w;
    float P = aKind;
    float cyc = uTime / P + seed;
    float k = floor( cyc );
    // time since this drip's drop landed (at P - 0.06 into its cycle, see DRIP_VERT)
    u = ( cyc - k ) * P - ( P - 0.06 );
    if ( u < 0.0 ) {
      u += P;
      k -= 1.0;
    }
    life = 0.2;
    p = vec3( aSite.x, aSite.z + 0.005, aSite.y );
    size = 0.06;
    on = step( tjHash( k * 1.37 + seed * 3.1 ), uDrip ) * step( 0.02, uDrip );
  }
  float age = u / life;
  vec4 mv = viewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float s = size * ( 0.45 + 0.75 * age );
  float px = s * uScale / max( dist, 0.05 );
  float a = on * step( age, 1.0 ) * pow( 1.0 - min( age, 1.0 ), 1.4 ) * smoothstep( 0.3, 1.0, dist ) * min( 1.0, px / 2.0 );
  float glow;
  vColor = tjWaterLight( p, glow ) * 1.1;
  vAlpha = min( 1.0, a * 0.6 * ( 1.0 + glow ) );
  vAge = age;
  gl_PointSize = vAlpha > 0.003 ? clamp( px, 1.5, 48.0 ) : 0.0;
}
`;

const SPLASH_FRAG = /* glsl */ `
varying float vAlpha;
varying float vAge;
varying vec3 vColor;
void main() {
  // A crown seen from the side: a bright fleck of water thrown up, flattening and spreading as it
  // falls back (gl_PointCoord's y runs down: the spray is the upper half)
  vec2 d = gl_PointCoord - vec2( 0.5, 0.62 );
  d.y *= mix( 1.2, 2.6, vAge );
  float r = length( d ) * 2.0;
  float body = 1.0 - smoothstep( 0.15, 0.7, r );
  // the rim of the crown, brighter at the edges as it opens
  float rim = smoothstep( 0.25, 0.0, abs( abs( d.x ) * 2.0 - mix( 0.1, 0.7, vAge ) ) ) * ( 1.0 - smoothstep( 0.0, 0.3, abs( d.y ) ) );
  float a = vAlpha * max( body * ( 1.0 - 0.6 * vAge ), rim * 0.8 );
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( vColor, a );
}
`;

const SPRAY_VERT = /* glsl */ `
${COMMON}
attribute vec2 aSizeAlpha;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = viewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float px = aSizeAlpha.x * uScale / max( dist, 0.05 );
  float a = aSizeAlpha.y * smoothstep( 0.1, 0.5, dist ) * min( 1.0, px / 1.6 );
  float glow;
  vColor = tjWaterLight( position, glow ) * 1.2;
  vAlpha = min( 1.0, a * ( 1.0 + glow ) );
  gl_PointSize = vAlpha > 0.003 ? clamp( px, 1.4, 32.0 ) : 0.0;
}
`;

const DOT_FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length( d ) * 2.0;
  float a = vAlpha * ( 1.0 - smoothstep( 0.4, 1.0, r ) );
  if ( a < 0.004 ) discard;
  // a glint: water catches the light at its edge
  gl_FragColor = vec4( vColor * ( 0.8 + 0.5 * smoothstep( 0.2, 0.7, r ) ), a );
}
`;

function quadGeometry(count: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  g.instanceCount = count;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

function hideFromEverythingElse(o: THREE.Object3D, name: string): void {
  o.name = name;
  o.frustumCulled = false;
  o.userData.noAO = true;
  o.renderOrder = 6;
  o.raycast = () => {};
  o.visible = false;
}

/** `canopy`: where the trees drip (see canopyDrips.ts). */
export function createRainfall(canopy: readonly DripSite[] = []): Rainfall {
  const rng = mulberry32(4207);
  const time = { value: 0 };
  const scale = { value: 1000 };
  const amountU = { value: 0 };
  const dripU = { value: 0 };
  const light = { value: new THREE.Color(0.5, 0.52, 0.55) };
  const soffit = { value: 0 };
  const common = { uTime: time, uScale: scale, uAmount: amountU, uDrip: dripU, uLight: light, uSoffit: soffit };

  // ---------- Streaks ----------
  const streakGeo = quadGeometry(MAX_STREAKS);
  const home = new Float32Array(MAX_STREAKS * 4);
  const vary = new Float32Array(MAX_STREAKS * 2);
  for (let i = 0; i < MAX_STREAKS; i++) {
    home.set([rng(), rng(), rng(), rng()], i * 4);
    vary.set([0.82 + rng() * 0.32, rng()], i * 2);
  }
  streakGeo.setAttribute('aHome', new THREE.InstancedBufferAttribute(home, 4));
  streakGeo.setAttribute('aVar', new THREE.InstancedBufferAttribute(vary, 2));
  const streakUniforms = {
    ...common,
    uBoxMin: { value: new THREE.Vector3() },
    uBox: { value: BOX.clone() },
    uBoxCentre: { value: new THREE.Vector3() },
    uVel: { value: FALL_VEL.clone() },
  };
  const streakMat = new THREE.ShaderMaterial({
    vertexShader: STREAK_VERT,
    fragmentShader: STREAK_FRAG,
    uniforms: streakUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const streaks = new THREE.Mesh(streakGeo, streakMat);
  hideFromEverythingElse(streaks, 'Rain');

  // ---------- Drips off the side eaves and out of the trees ----------
  const dripSites: number[] = [];
  const dripFrom: number[] = [];
  for (const side of [-1, 1]) {
    for (let z = ROOF_COVER.minZ + 0.06; z < ROOF_COVER.maxZ - 0.04; z += DRIP_SPACING) {
      const x = side * DRIP_X;
      const jz = z + (rng() - 0.5) * 0.05;
      dripSites.push(x, jz, getYardSurface(x, jz).y + 0.004, rng() * 100);
      dripFrom.push(DRIP_Y, 0.9 + 1.2 * rng(), 0.0035);
    }
  }
  for (const s of canopy) {
    dripSites.push(s.x, s.z, getYardSurface(s.x, s.z).y + 0.004, rng() * 100);
    // (leaves gather fatter drops than the metal edge)
    dripFrom.push(s.top, s.period, 0.0045);
  }
  const dripCount = dripSites.length / 4;
  const dripGeo = quadGeometry(dripCount);
  dripGeo.setAttribute('aDrip', new THREE.InstancedBufferAttribute(new Float32Array(dripSites), 4));
  dripGeo.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(dripFrom), 3));
  const dripMat = new THREE.ShaderMaterial({
    vertexShader: DRIP_VERT,
    fragmentShader: STREAK_FRAG,
    uniforms: common,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const drips = new THREE.Mesh(dripGeo, dripMat);
  hideFromEverythingElse(drips, 'RainDrips');

  // ---------- Splashes (the drip sites first, then the random ones) ----------
  const nSplash = dripCount + MAX_SPLASHES;
  const sSite = new Float32Array(nSplash * 4);
  const sKind = new Float32Array(nSplash);
  for (let i = 0; i < dripCount; i++) {
    sSite.set(dripSites.slice(i * 4, i * 4 + 4), i * 4);
    sKind[i] = dripFrom[i * 3 + 1];
  }
  for (let i = dripCount; i < nSplash; i++) sSite[i * 4] = rng() * 100;
  const splashGeo = new THREE.BufferGeometry();
  // (positions come from the shader; three wants the attribute for the draw count)
  splashGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nSplash * 3), 3));
  splashGeo.setAttribute('aSite', new THREE.BufferAttribute(sSite, 4));
  splashGeo.setAttribute('aKind', new THREE.BufferAttribute(sKind, 1));
  splashGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const splashUniforms = { ...common, uCentre: { value: new THREE.Vector2() }, uRadius: { value: 7.5 } };
  const splashMat = new THREE.ShaderMaterial({
    vertexShader: SPLASH_VERT,
    fragmentShader: SPLASH_FRAG,
    uniforms: splashUniforms,
    transparent: true,
    depthWrite: false,
  });
  const splashes = new THREE.Points(splashGeo, splashMat);
  hideFromEverythingElse(splashes, 'RainSplashes');

  // ---------- Spray (CPU pool) ----------
  const pPos = new Float32Array(SPRAY * 3);
  const pSA = new Float32Array(SPRAY * 2);
  const vel = new Float32Array(SPRAY * 3);
  const life = new Float32Array(SPRAY);
  const age = new Float32Array(SPRAY);
  const size0 = new Float32Array(SPRAY);
  let next = 0;
  let alive = 0;
  const sprayGeo = new THREE.BufferGeometry();
  const pPosAttr = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage);
  const pSAAttr = new THREE.BufferAttribute(pSA, 2).setUsage(THREE.DynamicDrawUsage);
  sprayGeo.setAttribute('position', pPosAttr);
  sprayGeo.setAttribute('aSizeAlpha', pSAAttr);
  sprayGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const sprayMat = new THREE.ShaderMaterial({
    vertexShader: SPRAY_VERT,
    fragmentShader: DOT_FRAG,
    uniforms: common,
    transparent: true,
    depthWrite: false,
  });
  const spray = new THREE.Points(sprayGeo, sprayMat);
  hideFromEverythingElse(spray, 'RainSpray');

  const emit = (x: number, y: number, z: number, vx: number, vy: number, vz: number, lifeS: number, size: number): void => {
    const i = next;
    next = (next + 1) % SPRAY;
    if (life[i] <= 0) alive++;
    pPos[i * 3] = x;
    pPos[i * 3 + 1] = y;
    pPos[i * 3 + 2] = z;
    vel[i * 3] = vx;
    vel[i * 3 + 1] = vy;
    vel[i * 3 + 2] = vz;
    life[i] = lifeS;
    age[i] = 0;
    size0[i] = size;
  };

  const sizeOf = new THREE.Vector2();
  const updateScale = (renderer: THREE.WebGLRenderer, camera: THREE.Camera): void => {
    const cam = camera as THREE.PerspectiveCamera;
    const target = renderer.getRenderTarget();
    const h = target ? target.height : renderer.getDrawingBufferSize(sizeOf).y;
    scale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov ?? 42) / 2));
  };
  for (const o of [streaks, drips, splashes, spray]) o.onBeforeRender = (renderer, _scene, camera) => updateScale(renderer, camera);

  const camPos = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  let amount = 0;
  let detail = 1;
  const applyCounts = (): void => {
    streakGeo.instanceCount = Math.round(MAX_STREAKS * detail);
    splashGeo.setDrawRange(0, dripCount + Math.round(MAX_SPLASHES * detail));
  };

  return {
    streaks,
    drips,
    splashes,
    spray,
    setAmount(a: number) {
      amount = THREE.MathUtils.clamp(Number.isFinite(a) ? a : 0, 0, 1);
      amountU.value = amount;
      streaks.visible = amount > 0.002;
      splashes.visible = streaks.visible || drips.visible;
    },
    setDrip(a: number) {
      dripU.value = THREE.MathUtils.clamp(Number.isFinite(a) ? a : 0, 0, 1);
      drips.visible = dripU.value > 0.02;
      splashes.visible = streaks.visible || drips.visible;
    },
    setDetail(fraction: number) {
      detail = THREE.MathUtils.clamp(fraction, 0.1, 1);
      applyCounts();
    },
    setLight(color: THREE.Color, s: number) {
      light.value.copy(color);
      soffit.value = Math.max(0, s);
    },
    shakeOff(c: THREE.Vector3, amt: number) {
      const n = Math.min(Math.round(40 + 160 * amt), 220);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.08 + Math.random() * 0.08;
        const sp = 1.6 + Math.random() * 2.2;
        emit(
          c.x + Math.cos(a) * r,
          c.y + (Math.random() - 0.3) * 0.14,
          c.z + Math.sin(a) * r,
          Math.cos(a) * sp,
          0.3 + Math.random() * 1.6,
          Math.sin(a) * sp,
          0.5 + Math.random() * 0.5,
          0.003 + Math.random() * 0.005
        );
      }
    },
    kick(p: THREE.Vector3, count: number, speed: number) {
      const n = Math.min(Math.round(count), 40);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2;
        const h = speed * (0.25 + Math.random() * 0.5);
        emit(p.x, p.y + 0.01, p.z, Math.cos(a) * h * 0.4, 0.6 + h * Math.random(), Math.sin(a) * h * 0.4, 0.35 + Math.random() * 0.3, 0.0025 + Math.random() * 0.003);
      }
    },
    update(dt: number, elapsed: number, camera: THREE.Camera) {
      time.value = elapsed % TIME_WRAP;
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camDir);
      camDir.y = 0;
      if (camDir.lengthSq() < 1e-6) camDir.set(0, 0, -1);
      camDir.normalize();
      const cx = camPos.x + camDir.x * BOX_AHEAD;
      const cz = camPos.z + camDir.z * BOX_AHEAD;
      streakUniforms.uBoxCentre.value.set(cx, 0, cz);
      // (the box's floor sits a little below the ground, its top well above the camera)
      streakUniforms.uBoxMin.value.set(cx - BOX.x / 2, Math.min(-0.2, camPos.y - 3), cz - BOX.z / 2);
      splashUniforms.uCentre.value.set(camPos.x + camDir.x * 5.5, camPos.z + camDir.z * 5.5);

      if (alive > 0 && dt > 0) {
        const drag = Math.exp(-0.8 * dt);
        for (let i = 0; i < SPRAY; i++) {
          if (life[i] <= 0) continue;
          age[i] += dt;
          const x = pPos[i * 3];
          const z = pPos[i * 3 + 2];
          if (age[i] >= life[i] || pPos[i * 3 + 1] < getYardSurface(x, z).y) {
            life[i] = 0;
            pSA[i * 2 + 1] = 0;
            alive--;
            continue;
          }
          vel[i * 3] *= drag;
          vel[i * 3 + 2] *= drag;
          vel[i * 3 + 1] = vel[i * 3 + 1] * drag - 9.81 * dt;
          pPos[i * 3] += vel[i * 3] * dt;
          pPos[i * 3 + 1] += vel[i * 3 + 1] * dt;
          pPos[i * 3 + 2] += vel[i * 3 + 2] * dt;
          const u = age[i] / life[i];
          pSA[i * 2] = size0[i];
          pSA[i * 2 + 1] = 0.85 * (1 - u * u);
        }
      }
      if (alive > 0 || spray.visible) {
        pPosAttr.needsUpdate = true;
        pSAAttr.needsUpdate = true;
      }
      spray.visible = alive > 0;
    },
    dispose() {
      for (const o of [streaks, drips, splashes, spray]) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    },
  };
}
