// Rain mode's wet look, for every lit material at once (like snowShader.ts, a patch of three's
// shader chunks installed before anything compiles):
//
// - Wet surfaces (lights_physical_fragment): out under the open sky (not under the shed's roof and
//   overhangs) a surface darkens and turns glossy as it soaks up the rain. Porous, rough things
//   (brick, wood, soil, bark, leaves) darken most; smooth or metal ones (the standing-seam roof,
//   glass) only lose their roughness. Up-facing surfaces get the water film, vertical ones less.
// - Puddles: on the brick apron (enablePuddles) low spots here and there fill with water that
//   reflects the shed and sky, with the rings of raindrops landing in it; on the lawn (enablePools) a few
//   hollows in front of the shed (POOLS) fill up as the rain goes on, and the grass in them goes
//   under (grass.ts shares the shape, puddleGlsl).
// - Window glass (rainGlass.ts): beads and running drops.
// - The pup's coat (materials opted in with markWetCoat): darker and a little glossy while wet;
//   the rain controller soaks and dries it (coatState).
//
// All of it is compiled only into the rain variant of each program (the define TJ_RAIN, set by
// setRainShaders while the mode is on), so with the mode off the shaders are exactly what they were
// and cost nothing. Within the variant everything is gated on the shared uniforms
// (rainUniforms.ts), so the rain can come and go without recompiling.
//
// Opt-out: TJ_NO_RAIN (excludeFromRain): the pup (it has its coat instead) and the ball. Thin
// foliage (TJ_RAIN_SOFT, markSoftWet) darkens without the mirror-like water film.

import * as THREE from 'three';
import { ROOF_COVER, SHED } from './dimensions';
import { coatState, rainState } from './rainUniforms';
import { RAIN_GLASS_APPLY, RAIN_GLASS_PARS } from './rainGlass';
import { markDefine, setLitDefine } from './shaderDefines';

export { coatState, rainState };

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : v.toFixed(5));

/** Hollows in the lawn that fill with rain: centre x, z, radii along / across, rotation (rad). */
export const POOLS: readonly (readonly [number, number, number, number, number])[] = [
  [1.85, 3.3, 0.82, 0.42, 0.25],
  [-2.3, 5.1, 0.62, 0.4, -0.4],
  [3.3, 6.4, 0.56, 0.36, 0.6],
  [-0.45, 7.35, 0.48, 0.3, 0.1],
];

/** 0 outside the hollows .. 1 at their deepest (JS twin of tjPoolDepth, without the ragged edge). */
export function poolDepth(x: number, z: number): number {
  let d = -1;
  for (const [cx, cz, rx, rz, rot] of POOLS) {
    const dx = x - cx;
    const dz = z - cz;
    const c = Math.cos(rot);
    const sn = Math.sin(rot);
    const u = (dx * c + dz * sn) / rx;
    const v = (-dx * sn + dz * c) / rz;
    d = Math.max(d, 1 - (u * u + v * v));
  }
  return d;
}

/** How much of a hollow is under water at `fill` 0..1 (the deepest part fills first). */
export const POOL_LEVEL = (fill: number): number => 1.05 - 0.85 * fill;

/**
 * GLSL for the lawn's hollows: tjPoolDepth(xz) 0..1 and tjPoolCover(xz, fill) 0..1 (needs the
 * hash / noise below; self-contained names so the grass's vertex shader can include it too).
 */
export function puddleGlsl(): string {
  return /* glsl */ `
float tjPoolHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float tjPoolNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 u = fract( p );
  u = u * u * ( 3.0 - 2.0 * u );
  return mix( mix( tjPoolHash( i ), tjPoolHash( i + vec2( 1.0, 0.0 ) ), u.x ),
              mix( tjPoolHash( i + vec2( 0.0, 1.0 ) ), tjPoolHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
float tjPoolDepth( vec2 xz ) {
  // (well below the waterline away from the hollows, whatever the noise does)
  float d = -1.0;
  ${POOLS.map(
    ([cx, cz, rx, rz, rot]) => /* glsl */ `{
    vec2 q = xz - vec2( ${f(cx)}, ${f(cz)} );
    q = vec2( q.x * ${f(Math.cos(rot))} + q.y * ${f(Math.sin(rot))}, - q.x * ${f(Math.sin(rot))} + q.y * ${f(Math.cos(rot))} ) / vec2( ${f(rx)}, ${f(rz)} );
    d = max( d, 1.0 - dot( q, q ) );
  }`
  ).join('\n  ')}
  // (the noise moves the shore by at most 0.2: far from every hollow, skip it)
  if ( d < -0.25 ) return -1.0;
  // (a ragged shoreline)
  return d + ( tjPoolNoise( xz * 3.1 ) - 0.5 ) * 0.3 + ( tjPoolNoise( xz * 9.7 + 5.0 ) - 0.5 ) * 0.1;
}
float tjPoolCover( vec2 xz, float fill ) {
  float th = ${f(1.05)} - ${f(0.85)} * fill;
  // The ragged edge can put a few texels above 1.0; fade those too as the hollow dries.
  return smoothstep( 0.0, 0.06, fill ) * smoothstep( th, th + 0.07, tjPoolDepth( xz ) );
}
`;
}

/** JS twin of tjRainOpen (without the ragged edge): 0 sheltered by the roof .. 1 open sky. */
export function rainOpenness(x: number, y: number, z: number): number {
  const roofUnder = SHED.gablePeakY - Math.abs(x) * SHED.roofPitch - 0.06;
  if (y > roofUnder) return 1;
  const cz = (ROOF_COVER.minZ + ROOF_COVER.maxZ) * 0.5;
  const hz = (ROOF_COVER.maxZ - ROOF_COVER.minZ) * 0.5;
  const qx = Math.abs(x) - ROOF_COVER.halfX;
  const qz = Math.abs(z - cz) - hz;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
  const t = Math.min(1, Math.max(0, (out + 0.04) / 0.1));
  return t * t * (3 - 2 * t);
}

const WATER = 'defined( TJ_RAIN ) && ! defined( TJ_NO_RAIN ) && ( defined( TJ_RAIN_PUDDLES ) || defined( TJ_RAIN_POOLS ) )';

function parsGlsl(): string {
  const cz = (ROOF_COVER.minZ + ROOF_COVER.maxZ) * 0.5;
  const hz = (ROOF_COVER.maxZ - ROOF_COVER.minZ) * 0.5;
  return /* glsl */ `
#ifdef TJ_RAIN
uniform vec4 tjRain;
uniform vec4 tjCoat;
float tjRainHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float tjRainNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 u = fract( p );
  u = u * u * ( 3.0 - 2.0 * u );
  return mix( mix( tjRainHash( i ), tjRainHash( i + vec2( 1.0, 0.0 ) ), u.x ),
              mix( tjRainHash( i + vec2( 0.0, 1.0 ) ), tjRainHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
// 0 under the roof (footprint and overhangs, below the roof planes) .. 1 under the open sky
float tjRainOpen( vec3 p, float nz ) {
  if ( p.y > ${f(SHED.gablePeakY - 0.06)} - abs( p.x ) * ${f(SHED.roofPitch)} ) return 1.0;
  vec2 q = abs( vec2( p.x, p.z - ${f(cz)} ) ) - vec2( ${f(ROOF_COVER.halfX)}, ${f(hz)} );
  float outside = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 );
  // the rain blows a little way in under the eaves, raggedly
  return smoothstep( -0.04, 0.06, outside + ( nz - 0.5 ) * 0.08 );
}
// One layer of raindrop rings: the slope (d height / d xz, per cell) of the rings in cell units.
// Each cell gets a drop now and then at a random spot; its ring spreads and dies away.
vec2 tjRippleLayer( vec2 p, float t, float seed ) {
  vec2 cell = floor( p );
  float h0 = tjRainHash( cell + seed );
  float cyc = t * ( 1.3 + 0.7 * h0 ) + h0 * 7.0;
  float k = floor( cyc );
  float ph = cyc - k;
  // (lighter rain: fewer drops)
  if ( tjRainHash( cell * 1.7 + k * 0.731 + seed + 9.1 ) > 0.25 + 0.7 * tjRain.w ) return vec2( 0.0 );
  vec2 c = cell + 0.28 + 0.44 * vec2( tjRainHash( cell + k * 0.37 + seed + 1.7 ), tjRainHash( cell - k * 0.53 + seed + 5.3 ) );
  vec2 d = p - c;
  float dist = length( d ) + 1e-4;
  float x = ( dist - ph * 0.26 ) * 30.0;
  float fade = ( 1.0 - ph ) * ( 1.0 - ph );
  return d / dist * cos( x * 2.4 ) * exp( - x * x * 0.35 ) * fade;
}
${puddleGlsl()}
${RAIN_GLASS_PARS}
#if ${WATER}
uniform sampler2D tjMirror;
uniform mat4 tjMirrorVP;
// Project a point on the reflected ray near the facade. On the flat lawn every point on
// the ray projects identically; using the facade depth also accounts for the raised pavers
// and makes a ring bend distant reflections more than those right at the water's edge.
vec4 tjShedReflection( vec3 p, vec3 waterNormal ) {
  vec3 ray = reflect( normalize( p - cameraPosition ), normalize( mix( vec3( 0., 1., 0. ), waterNormal, 0.27 ) ) );
  if ( ray.z >= 0.0 ) return vec4( 0.0 );
  float reach = ( p.z - ${f(SHED.halfD)} ) / max( -ray.z, 0.1 );
  vec4 clip = tjMirrorVP * vec4( p + ray * reach, 1.0 );
  if ( clip.w <= 0.0 ) return vec4( 0.0 );
  vec2 uv = clip.xy / clip.w;
  float edge = 1.0 - smoothstep( 0.94, 1.0, max( abs( uv.x ), abs( uv.y ) ) );
  return texture2D( tjMirror, 0.5 + 0.5 * uv ) * edge;
}
// World-space normal of a puddle's surface with the rings on it
vec3 tjPuddleNormal( vec2 xz ) {
  float t = tjRain.z;
  vec2 g = tjRippleLayer( xz * 4.0, t, 0.0 ) + tjRippleLayer( xz * 4.0 + vec2( 0.5, 0.31 ), t + 0.43, 17.3 );
  return normalize( vec3( - g.x * 0.35, 1.0, - g.y * 0.35 ) );
}
#endif
#endif
`;
}

const RAIN_APPLY = /* glsl */ `
#if ${WATER}
// How much of the sky a puddle really reflects (read in lights_fragment_maps, see installRainShader)
float tjReflOcc = 1.0;
vec4 tjMirrorLight = vec4( 0.0 );
#endif
#if defined( TJ_RAIN ) && ! defined( TJ_NO_RAIN )
if ( tjRain.x > 0.0 ) {
  vec3 tjRP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
  vec3 tjRN = normalize( ( vec4( nonPerturbedNormal, 0.0 ) * viewMatrix ).xyz );
  float tjRz = tjRainNoise( tjRP.xz * 2.1 + tjRP.y * 1.3 ) * 0.6 + tjRainNoise( tjRP.xz * 7.3 - tjRP.y * 3.1 + 3.0 ) * 0.4;
  float tjOpen = tjRainOpen( tjRP, tjRz );
  if ( tjOpen > 0.0 ) {
    float tjUp = smoothstep( -0.2, 0.7, tjRN.y );
    // Up-facing surfaces hold a film of water; vertical ones streak (and the wetting is a bit patchy)
    float tjWet = tjRain.x * tjOpen * mix( 0.45, 1.0, tjUp ) * ( 0.82 + 0.18 * tjRz );
    float tjPorous = smoothstep( 0.3, 0.8, roughnessFactor ) * ( 1.0 - metalnessFactor );
    diffuseColor.rgb *= mix( 1.0, 0.56, tjWet * tjPorous );
    roughnessFactor = mix( roughnessFactor, min( roughnessFactor, mix( 0.46, 0.16, tjUp ) ), tjWet );
    #ifdef TJ_RAIN_SOFT
      // thin foliage (grass blades, leaves) beads the water: darker, only a soft sheen
      roughnessFactor = max( roughnessFactor, 0.52 );
    #endif
    #if defined( TJ_RAIN_PUDDLES ) || defined( TJ_RAIN_POOLS )
      #ifdef TJ_RAIN_PUDDLES
        float tjPn = tjRainNoise( tjRP.xz * 0.85 + 11.0 ) * 0.62 + tjRainNoise( tjRP.xz * 3.3 + 4.0 ) * 0.38;
        float tjTh = mix( 1.02, 0.6, tjRain.y );
        float tjPud = smoothstep( tjTh, tjTh + 0.045, tjPn );
      #else
        float tjPud = tjPoolCover( tjRP.xz, tjRain.y );
      #endif
      tjPud *= smoothstep( 0.9, 0.97, tjRN.y ) * tjOpen * tjRain.x;
      if ( tjPud > 0.0 ) {
        diffuseColor.rgb *= mix( 1.0, 0.54, tjPud );
        roughnessFactor = mix( roughnessFactor, 0.035, tjPud );
        metalnessFactor = mix( metalnessFactor, 0.0, tjPud );
        // still water is flat: the surface's bump detail drowns, the rings show
        vec3 tjWaterN = tjPuddleNormal( tjRP.xz );
        normal = normalize( mix( normal, ( viewMatrix * vec4( tjWaterN, 0.0 ) ).xyz, tjPud ) );
        tjMirrorLight = tjShedReflection( tjRP, tjWaterN ) * tjPud;
        // Seen from low down, a puddle mirrors what stands round it (the fence, the trees, the
        // shed) more than the bright sky: the sky light only reflects in full from high above
        float tjEl = normalize( cameraPosition - tjRP ).y;
        tjReflOcc = mix( 1.0, mix( 0.3, 1.0, smoothstep( 0.12, 0.6, tjEl ) ), tjPud );
        // Keep the trim legible against the muddy bottom at steeper angles, but leave
        // grazing reflections and the already-bright lamps alone.
        vec3 lift = 1.5 * smoothstep( 0.18, 0.54, tjEl ) * ( 1.0 - smoothstep( vec3( 0.15 ), vec3( 0.75 ), tjMirrorLight.rgb ) );
        tjMirrorLight.rgb *= 1.0 + lift;
      }
    #endif
  }
}
#endif
#if defined( TJ_RAIN ) && defined( TJ_WET_COAT )
if ( tjCoat.x > 0.0 ) {
  // A soaked coat: darker (the white goes grey), the hairs clump and shine a little
  diffuseColor.rgb *= mix( 1.0, 0.6, tjCoat.x );
  roughnessFactor = mix( roughnessFactor, 0.44, tjCoat.x * 0.8 );
}
#endif
${RAIN_GLASS_APPLY}`;

let installed = false;

/** Patch three's lit shader chunks (call before any material compiles). */
export function installRainShader(): void {
  if (installed) return;
  installed = true;
  const pars = THREE.ShaderChunk.lights_pars_begin;
  const phys = THREE.ShaderChunk.lights_physical_fragment;
  if (pars.includes('tjRainOpen')) return;
  if (!phys.includes('material.diffuseColor = diffuseColor.rgb;') || !phys.includes('roughnessFactor')) {
    console.error('[tajmashed] rain shader: three.js light chunks changed; not installed');
    return;
  }
  THREE.ShaderChunk.lights_pars_begin = parsGlsl() + pars;
  THREE.ShaderChunk.lights_physical_fragment = RAIN_APPLY + phys;
  // Composite premultiplied HDR over the sky *before* Three applies the surface's Fresnel term.
  THREE.ShaderChunk.lights_fragment_maps += /* glsl */ `
#if ${WATER} && defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance = radiance * tjReflOcc * ( 1.0 - tjMirrorLight.a ) + tjMirrorLight.rgb;
#endif
`;
  // The typed arrays are shared by reference (see snowShader.ts): one write reaches every material
  for (const id of ['standard', 'physical'] as const) {
    THREE.ShaderLib[id].uniforms.tjRain = { value: rainState };
    THREE.ShaderLib[id].uniforms.tjCoat = { value: coatState };
  }
}

/** Rain programs on / off for every lit material under `root`. Returns how many changed. */
export function setRainShaders(root: THREE.Object3D, on: boolean): number {
  return setLitDefine(root, 'TJ_RAIN', on);
}

/** Keep the wet look off these materials. */
export function excludeFromRain(root: THREE.Object3D | THREE.Material): void {
  markDefine(root, 'TJ_NO_RAIN');
}

/** Puddles collect on this material (flat, up-facing parts out in the open). */
export function enablePuddles(material: THREE.Material): void {
  markDefine(material, 'TJ_RAIN_PUDDLES');
}

/**
 * Thin foliage under `root` (double-sided materials: grass, leaf cards), or one material (the soil
 * under the lawn): wet without turning glossy.
 */
export function markSoftWet(root: THREE.Object3D | THREE.Material): void {
  if (root instanceof THREE.Material) {
    markDefine(root, 'TJ_RAIN_SOFT');
    return;
  }
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial && m.side === THREE.DoubleSide) markDefine(m, 'TJ_RAIN_SOFT');
    }
  });
}

/** The lawn's hollows (POOLS) fill with rain on this material (the soil under the grass). */
export function enablePools(material: THREE.Material): void {
  markDefine(material, 'TJ_RAIN_POOLS');
}

/** These materials are the pup's coat (wet by coatState). */
export function markWetCoat(root: THREE.Object3D | THREE.Material): void {
  markDefine(root, 'TJ_WET_COAT');
}

/** Rain mode's per-frame state (see rainUniforms.ts). */
export function setRainState(wet: number, puddles: number, time: number, intensity: number, coat: number): void {
  const c = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  rainState[0] = c(wet);
  rainState[1] = c(puddles);
  rainState[2] = time;
  rainState[3] = c(intensity);
  coatState[0] = c(coat);
}
