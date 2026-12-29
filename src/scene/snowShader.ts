// Christmas mode's snow cover and the Christmas lights' glow, for every lit material at once.
//
// Like interiorLightMask.ts this patches three's shader chunks (before anything compiles):
//
// - Snow (lights_physical_fragment): an upward-facing surface out under the open sky turns to snow:
//   albedo, roughness and metalness move to snow's, and the snow hides the surface's bump detail.
//   Out under the sky means not under the shed's roof: its footprint and overhangs keep the step,
//   the strip of bricks along the facade, the sills and the whole interior dry, with a ragged,
//   windblown edge at the drip line. While the cover builds up (or melts) it is patchy.
// - Footprints (materials opted in with enableSnowPrints: the lawn, the bricks, the step treads):
//   the interactive-grass trample field doubles as the depth of the prints pressed into the snow.
//   Its gradient tilts the normal (the walls of a print catch the light or shade) and the floor of
//   a print is a little darker and bluer.
// - The pup's back (materials opted in with markSnowCoat): snow gathers in clumps on what faces up in
//   his REST pose, so it stays put on the coat however he moves. How much there is comes from
//   snowCoatState (snowCoat.ts), not from the yard's cover.
// - The bulbs' light (lights_fragment_end): tjXmasGlow from xmasLights.ts, added as direct diffuse.
//
// All of it is compiled only into the Christmas variant of each program (the define TJ_XMAS, set on
// every lit material by setXmasShaders while the mode is on), so with the mode off the shaders are
// exactly what they were and cost nothing. Within the variant everything is gated on the shared
// uniform (snowUniforms.ts) too, so the mode can ease in and out without recompiling.
//
// Opt-outs: the pup, the ball, the grass (it shows its own snow), the snow meshes themselves and the
// decorations set the define TJ_NO_SNOW (see excludeFromSnow). The glow reaches everything lit.

import * as THREE from 'three';
import { ROOF_COVER, SHED } from './dimensions';
import { snowCoatState, snowState } from './snowUniforms';
import { markDefine, setLitDefine } from './shaderDefines';
import { bulbGlsl, glowGlsl } from './xmasLights';

export { snowCoatState, snowState };

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : v.toFixed(5));

/** Snow albedo (linear). Fresh snow is ~0.9; a touch lower keeps the tone mapping out of the shoulder. */
export const SNOW_ALBEDO: [number, number, number] = [0.8, 0.82, 0.86];
/** Depth (m) of a fully pressed print, for its shading. */
const PRINT_DEPTH = 0.035;

export { ROOF_COVER };

/** JS twin of tjSnowOpen (without the noise on the edge): 0 sheltered by the roof .. 1 open sky. */
export function snowOpenness(x: number, y: number, z: number): number {
  const roofUnder = SHED.gablePeakY - Math.abs(x) * SHED.roofPitch - 0.06;
  if (y > roofUnder) return 1;
  const cz = (ROOF_COVER.minZ + ROOF_COVER.maxZ) * 0.5;
  const hz = (ROOF_COVER.maxZ - ROOF_COVER.minZ) * 0.5;
  const qx = Math.abs(x) - ROOF_COVER.halfX;
  const qz = Math.abs(z - cz) - hz;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
  const t = Math.min(1, Math.max(0, (out + 0.1) / 0.3));
  return t * t * (3 - 2 * t);
}

function parsGlsl(): string {
  const cz = (ROOF_COVER.minZ + ROOF_COVER.maxZ) * 0.5;
  const hz = (ROOF_COVER.maxZ - ROOF_COVER.minZ) * 0.5;
  return /* glsl */ `
#ifdef TJ_XMAS
uniform vec4 tjSnow;
#ifdef TJ_SNOW_COAT
uniform vec4 tjSnowCoat;
varying vec4 vTjCoat;
#endif
#ifdef TJ_SNOW_PRINTS
uniform sampler2D tjPrints;
uniform vec4 tjPrintsXform;
uniform float tjPrintsTexel;
#endif
float tjSnowHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float tjSnowNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 u = fract( p );
  u = u * u * ( 3.0 - 2.0 * u );
  return mix( mix( tjSnowHash( i ), tjSnowHash( i + vec2( 1.0, 0.0 ) ), u.x ),
              mix( tjSnowHash( i + vec2( 0.0, 1.0 ) ), tjSnowHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
// 0 under the roof (footprint and overhangs, below the roof planes) .. 1 under the open sky
float tjSnowOpen( vec3 p, float nz ) {
  if ( p.y > ${f(SHED.gablePeakY - 0.06)} - abs( p.x ) * ${f(SHED.roofPitch)} ) return 1.0;
  vec2 q = abs( vec2( p.x, p.z - ${f(cz)} ) ) - vec2( ${f(ROOF_COVER.halfX)}, ${f(hz)} );
  float outside = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 );
  // windblown: the snow reaches a little way in under the eaves, raggedly
  return smoothstep( -0.1, 0.2, outside + ( nz - 0.5 ) * 0.16 );
}
float tjSnowCover( vec3 p, vec3 n, float nz ) {
  float up = smoothstep( 0.42, 0.8, n.y );
  if ( up <= 0.0 ) return 0.0;
  // patchy while it builds up (or melts): the noise decides what goes first
  float k = tjSnow.x * 1.35 - ( 1.0 - nz ) * 0.35;
  return smoothstep( 0.04, 0.22, k ) * up * tjSnowOpen( p, nz );
}
#ifdef TJ_SNOW_PRINTS
// xyz: world normal of the pressed snow, w: how deep the print is (0..1)
vec4 tjSnowPrint( vec2 xz ) {
  vec2 uv = ( xz - tjPrintsXform.xy ) * tjPrintsXform.zw;
  if ( any( lessThan( uv, vec2( 0.0 ) ) ) || any( greaterThan( uv, vec2( 1.0 ) ) ) ) return vec4( 0.0, 1.0, 0.0, 0.0 );
  float e = tjPrintsTexel;
  float c = textureLod( tjPrints, uv, 0.0 ).r;
  float l = textureLod( tjPrints, uv - vec2( e, 0.0 ), 0.0 ).r;
  float r = textureLod( tjPrints, uv + vec2( e, 0.0 ), 0.0 ).r;
  float b = textureLod( tjPrints, uv - vec2( 0.0, e ), 0.0 ).r;
  float t = textureLod( tjPrints, uv + vec2( 0.0, e ), 0.0 ).r;
  // d(depth)/d(world): the taps are 2e apart in uv, 2e / xform.z in metres
  vec2 g = vec2( r - l, t - b ) * ( tjPrintsXform.z / ( 2.0 * e ) );
  return vec4( normalize( vec3( g.x * ${f(PRINT_DEPTH)}, 1.0, g.y * ${f(PRINT_DEPTH)} ) ), clamp( c, 0.0, 1.0 ) );
}
#endif
${bulbGlsl()}
${glowGlsl()}
#endif
`;
}

// A material says where a point sits on the coat with these defines (the defaults suit a plain skinned
// mesh): TJ_COAT_REST its rest position (vec3), TJ_COAT_TIP how far out along the hair it is (0..1),
// TJ_COAT_AMOUNT how much of the snow it holds.
const COAT_VERTEX_PARS = /* glsl */ `
#if defined( TJ_XMAS ) && defined( TJ_SNOW_COAT )
varying vec4 vTjCoat;
#endif
`;
const COAT_VERTEX = /* glsl */ `
#if defined( TJ_XMAS ) && defined( TJ_SNOW_COAT )
  #ifndef TJ_COAT_REST
    #define TJ_COAT_REST position
  #endif
  #ifndef TJ_COAT_AMOUNT
    #define TJ_COAT_AMOUNT 1.0
  #endif
  vTjCoat = vec4( TJ_COAT_REST, smoothstep( 0.2, 0.9, normal.y ) * TJ_COAT_AMOUNT );
#endif
`;
const COAT_APPLY = /* glsl */ `
#if defined( TJ_XMAS ) && defined( TJ_SNOW_COAT )
#ifndef TJ_COAT_TIP
  #define TJ_COAT_TIP 1.0
#endif
if ( tjSnowCoat.x * vTjCoat.w > 0.002 ) {
  // a dusting: loose clumps, broken up at the scale of the locks and again at the strands
  vec2 tjCq = vTjCoat.xz + vTjCoat.y * vec2( 0.31, 0.17 );
  float tjCn = tjSnowNoise( tjCq * 48.0 ) * 0.3 + tjSnowNoise( tjCq * 170.0 + 5.0 ) * 0.35 + tjSnowNoise( tjCq * 560.0 + 11.0 ) * 0.35;
  float tjCk = tjSnowCoat.x * vTjCoat.w;
  // it lies on the ends of the hair; the roots show dark between the clumps
  float tjCc = smoothstep( 0.0, 0.42, tjCk * 0.46 - ( 1.0 - tjCn ) * 0.8 + 0.2 ) * smoothstep( 0.0, 0.15, tjCk ) * mix( 0.15, 0.9, TJ_COAT_TIP );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( ${SNOW_ALBEDO.map(f).join(', ')} ), tjCc );
  roughnessFactor = mix( roughnessFactor, 0.8, tjCc );
}
#endif
`;

const SNOW_APPLY = /* glsl */ `
#if defined( TJ_XMAS ) && ! defined( TJ_NO_SNOW )
if ( tjSnow.x > 0.0 ) {
  vec3 tjWP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
  vec3 tjWN = normalize( ( vec4( nonPerturbedNormal, 0.0 ) * viewMatrix ).xyz );
  float tjNz = tjSnowNoise( tjWP.xz * 2.3 ) * 0.65 + tjSnowNoise( tjWP.xz * 9.1 + 7.0 ) * 0.35;
  float tjC = tjSnowCover( tjWP, tjWN, tjNz );
  if ( tjC > 0.0 ) {
    vec3 tjAlb = vec3( ${SNOW_ALBEDO.map(f).join(', ')} ) * ( 0.95 + 0.05 * tjNz );
    vec3 tjN = tjWN;
    #ifdef TJ_SNOW_PRINTS
      vec4 tjPr = tjSnowPrint( tjWP.xz );
      tjN = normalize( tjWN + ( tjPr.xyz - vec3( 0.0, 1.0, 0.0 ) ) * tjC );
      tjAlb *= mix( vec3( 1.0 ), vec3( 0.78, 0.83, 0.93 ), tjPr.w * 0.8 );
    #endif
    diffuseColor.rgb = mix( diffuseColor.rgb, tjAlb, tjC );
    roughnessFactor = mix( roughnessFactor, 0.7, tjC );
    metalnessFactor = mix( metalnessFactor, 0.0, tjC );
    // the snow buries the surface's bump detail
    normal = normalize( mix( normal, normalize( ( viewMatrix * vec4( tjN, 0.0 ) ).xyz ), tjC ) );
  }
}
#endif
${COAT_APPLY}`;

const GLOW_APPLY = /* glsl */ `
#if defined( TJ_XMAS ) && defined( STANDARD )
if ( tjSnow.w > 0.0 ) {
  vec3 tjGP = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
  vec3 tjGN = ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz;
  reflectedLight.directDiffuse += tjSnow.w * tjXmasGlowAt( tjGP, tjGN, 1.0 ) * BRDF_Lambert( material.diffuseContribution );
}
#endif
`;

let installed = false;

/** Patch three's lit shader chunks (call before any material compiles). */
export function installSnowShader(): void {
  if (installed) return;
  installed = true;
  const pars = THREE.ShaderChunk.lights_pars_begin;
  const phys = THREE.ShaderChunk.lights_physical_fragment;
  const end = THREE.ShaderChunk.lights_fragment_end;
  const project = THREE.ShaderChunk.project_vertex;
  if (pars.includes('tjSnowCover')) return;
  if (!phys.includes('material.diffuseColor = diffuseColor.rgb;') || !phys.includes('roughnessFactor') || !end.includes('RE_IndirectDiffuse')) {
    console.error('[tajmashed] snow shader: three.js light chunks changed; not installed');
    return;
  }
  THREE.ShaderChunk.lights_pars_begin = parsGlsl() + pars;
  THREE.ShaderChunk.lights_physical_fragment = SNOW_APPLY + phys;
  THREE.ShaderChunk.lights_fragment_end = GLOW_APPLY + end;
  // (skinning_pars_vertex: a chunk every lit vertex shader has at global scope)
  THREE.ShaderChunk.skinning_pars_vertex = COAT_VERTEX_PARS + THREE.ShaderChunk.skinning_pars_vertex;
  THREE.ShaderChunk.project_vertex = COAT_VERTEX + project;
  // Built-in materials take their uniforms from a clone of these; the typed array is shared by
  // reference, so one write reaches every material
  for (const id of ['standard', 'physical', 'lambert', 'phong', 'toon'] as const) {
    THREE.ShaderLib[id].uniforms.tjSnow = { value: snowState };
    THREE.ShaderLib[id].uniforms.tjSnowCoat = { value: snowCoatState };
  }
}

/**
 * Christmas-mode programs on / off for every lit material under `root` (and any material flagged
 * `userData.tjXmasAware`, which brings its own snow code). Returns how many materials changed: they
 * recompile on their next use (see compileAsync).
 */
export function setXmasShaders(root: THREE.Object3D, on: boolean): number {
  return setLitDefine(root, 'TJ_XMAS', on, 'tjXmasAware');
}

/** Keep the snow off these materials (the glow still reaches them). */
export function excludeFromSnow(root: THREE.Object3D | THREE.Material): void {
  markDefine(root, 'TJ_NO_SNOW');
}

/** These materials are the pup's coat: snow settles on his back (snowCoatState). */
export function markSnowCoat(root: THREE.Object3D | THREE.Material): void {
  markDefine(root, 'TJ_SNOW_COAT');
}

export interface SnowPrintUniforms {
  uTrample: { value: THREE.Texture };
  uTrampleXform: { value: THREE.Vector4 };
  uTrampleTexel: { value: number };
}

/** Footprints in the snow on this material (from the trample field). */
export function enableSnowPrints(material: THREE.Material, u: SnowPrintUniforms): void {
  if (material.defines?.TJ_SNOW_PRINTS !== undefined) return;
  material.defines = { ...(material.defines ?? {}), TJ_SNOW_PRINTS: '' };
  const prev = material.onBeforeCompile;
  // (the default cache key is onBeforeCompile's source: take it before the wrapper replaces it)
  const baseKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    prev.call(this, shader, renderer);
    shader.uniforms.tjPrints = u.uTrample;
    shader.uniforms.tjPrintsXform = u.uTrampleXform;
    shader.uniforms.tjPrintsTexel = u.uTrampleTexel;
  };
  // The wrapper's source is the same for every material: keep the original key in the new one so
  // differently patched materials never share a program
  material.customProgramCacheKey = () => baseKey + '|tj-snow-prints';
  material.needsUpdate = true;
}

/** Christmas mode's per-frame state (see snowUniforms.ts). */
export function setSnowState(cover: number, lightsOn: number, time: number, glow: number): void {
  snowState[0] = Math.min(1, Math.max(0, cover));
  snowState[1] = Math.min(1, Math.max(0, lightsOn));
  snowState[2] = time;
  snowState[3] = Math.max(0, glow);
}

/** How much snow lies on the pup's back 0..1. */
export function setSnowCoat(coat: number): void {
  snowCoatState[0] = Math.min(1, Math.max(0, coat));
}
