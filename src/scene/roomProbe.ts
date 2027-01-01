import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { createCubeProbe, showInProbe, type CubeProbe } from './cubeProbe.ts';
import { FLOOR_Y, INNER_HALF_D, INNER_HALF_W } from './interiorLayout.ts';
import { YARD_LAYER } from './yardProbe.ts';

// The room reflected in its own vinyl floor, hardware, painted tools, water bowl and window panes
// (High / Ultra): a cube map taken from the middle of the shed, in linear HDR, yard included through
// the openings. Each reflected ray is followed to the walls, floor or roof slopes it meets, so the
// doorway and windows sit where they should; things standing in the room are smeared onto the wall
// behind them, which the rough floor hides.
//
// Like the yard's, it replaces only the specular sky light, which indoors was the open sky, dimmed.

const ROOM_LAYER = 3;
const SIZE = 512;
/** Far enough back for the doorway, window and transom to fit in the +z face: only it draws the yard. */
export const ROOM_ORIGIN = new THREE.Vector3(0, 1.55, -0.3);
const PLUS_Z = 4;
const DEFINE = 'TJ_ROOM_PROBE';
/** Reflectance of the panes seen straight on (a bare double pane). */
const GLASS_F0 = 0.08;
/** Samples of the roughness lobe. */
const TAPS = 8;
/** Underside of the roof deck at the ridge. */
const CEILING_Y = SHED.gablePeakY - 0.05;
/** Room side of the closed door leaves' middle: the rest of a leaf's hardware is the yard's. */
const LEAF_Z = SHED.halfD - SHED.door.hingeInsetZ;

const f = (v: number): string => v.toFixed(4);

const PARS = /* glsl */ `
#ifdef ${DEFINE}
uniform samplerCube tjRoomMap;
// Direction (from where the cube was taken) of what a ray from p along r meets
vec3 tjRoomHit( vec3 p, vec3 r ) {
  vec3 s = vec3( r.x < 0.0 ? - 1.0 : 1.0, 1.0, r.z < 0.0 ? - 1.0 : 1.0 );
  vec2 wall = ( vec2( ${f(INNER_HALF_W)}, ${f(INNER_HALF_D)} ) - s.xz * p.xz ) / max( abs( r.xz ), 1e-4 );
  float t = min( wall.x, wall.y );
  if ( r.y < 0.0 ) t = min( t, ( p.y - ${f(FLOOR_Y)} ) / max( - r.y, 1e-4 ) );
  // Both roof slopes: y + pitch * |x| = ridge
  vec2 rise = r.y + vec2( 1.0, - 1.0 ) * ${f(SHED.roofPitch)} * r.x;
  vec2 gap = ${f(CEILING_Y)} - p.y - vec2( 1.0, - 1.0 ) * ${f(SHED.roofPitch)} * p.x;
  if ( rise.x > 1e-4 ) t = min( t, gap.x / rise.x );
  if ( rise.y > 1e-4 ) t = min( t, gap.y / rise.y );
  return p + r * max( t, 0.0 ) - vec3( ${f(ROOM_ORIGIN.x)}, ${f(ROOM_ORIGIN.y)}, ${f(ROOM_ORIGIN.z)} );
}

// What the surface at p (normal n, seen along v) reflects of the room; "pixel" is how much the
// direction turns from one pixel to the next. Averages over tilted
// microfacets rather than blurring the cube alone: the doorway streaks towards you on the floor.
vec3 tjRoom( vec3 p, vec3 n, vec3 v, float roughness, float pixel ) {
  float a = roughness * roughness;
  // texels covered by the pixel, or by one sample's share of the lobe
  float texels = ${f(SIZE * 0.64)} * max( pixel, 1.2 * a );
  float lod = log2( max( texels, 1.0 ) );
  vec3 tx = normalize( cross( n, abs( n.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
  vec3 ty = cross( n, tx );
  vec3 sum = vec3( 0.0 );
  float total = 0.0;
  for ( int i = 0; i < ${TAPS}; i ++ ) {
    float u = ( float( i ) + 0.5 ) / ${f(TAPS)};
    float tilt = a * sqrt( u / ( 1.0 - u ) );
    float turn = 2.39996 * float( i );
    vec3 h = normalize( n + tilt * ( cos( turn ) * tx + sin( turn ) * ty ) );
    vec3 r = reflect( - v, h );
    float w = max( dot( n, r ), 0.0 );
    // (the sun and the bulb are already there as the direct lights' highlights)
    sum += w * min( textureLod( tjRoomMap, tjRoomHit( p, r ), lod ).rgb, vec3( 2.0 ) );
    total += w;
  }
  return sum / max( total, 1e-3 );
}
#endif
`;

const APPLY = /* glsl */ `
#ifdef ${DEFINE}
vec3 tjRoomP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
vec3 tjRoomN = ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz;
vec3 tjRoomV = ( vec4( geometryViewDir, 0.0 ) * viewMatrix ).xyz;
bool tjRoomSide = abs( tjRoomP.x ) < ${f(SHED.halfW)} && tjRoomP.z > ${f(-SHED.halfD)} && tjRoomP.y > ${f(SHED.floorTopY - 0.01)} &&
#ifdef TJ_RAIN_GLASS
  tjRoomP.z < ${f(SHED.halfD)} && tjRoomN.z < 0.0 &&
#else
  tjRoomP.z < ${f(LEAF_Z)} &&
#endif
  // (1x1 while the cube itself is drawn)
  textureSize( tjRoomMap, 0 ).x > 1;
// (out here: derivatives are undefined inside a branch)
float tjRoomPixel = length( fwidth( normalize( tjRoomHit( tjRoomP, reflect( - tjRoomV, tjRoomN ) ) ) ) );
vec3 tjRoomLight = tjRoomSide ? tjRoom( tjRoomP, tjRoomN, tjRoomV, material.roughness, tjRoomPixel ) : vec3( 0.0 );
#ifndef TJ_RAIN_GLASS
if ( tjRoomSide ) radiance = tjRoomLight;
#endif
#endif
`;

// As for the yard (yardProbe.ts): on top of what shows through the glass
const APPLY_GLASS = /* glsl */ `
#if defined( ${DEFINE} ) && defined( TJ_RAIN_GLASS )
if ( tjRoomSide ) {
  float tjRoomF = ${f(GLASS_F0)} + ${f(1 - GLASS_F0)} * pow( 1.0 - saturate( dot( tjRoomN, tjRoomV ) ), 5.0 );
  float tjRoomA = 1.0 - ( 1.0 - diffuseColor.a ) * ( 1.0 - tjRoomF );
  reflectedLight.indirectSpecular = tjRoomLight * tjRoomF / tjRoomA;
  diffuseColor.a = tjRoomA;
}
#endif
`;

/**
 * `except`: parts of the shed to leave out (the bulb: its light has its own highlight). Call after
 * createYardProbe, which says what of the yard shows through the openings.
 */
export function createRoomProbe(
  scene: THREE.Scene,
  shed: THREE.Object3D,
  except: readonly THREE.Object3D[],
  receivers: readonly THREE.Material[],
): CubeProbe {
  showInProbe(ROOM_LAYER, [shed], except);
  const probe = createCubeProbe(
    scene,
    { name: 'Room in the floor', layer: ROOM_LAYER, size: SIZE, origin: ROOM_ORIGIN, define: DEFINE, receivers },
    'tjRoomMap',
    (shader) =>
      shader
        .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${PARS}`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${APPLY}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${APPLY_GLASS}`),
  );
  probe.faces[PLUS_Z].layers.enable(YARD_LAYER);
  return probe;
}
