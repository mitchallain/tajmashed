import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { createCubeProbe, showInProbe, type CubeProbe } from './cubeProbe.ts';

// The yard reflected in the window glass and the door hardware (High / Ultra): a cube map of the
// yard and sky taken from in front of the facade, in linear HDR. It holds still things only (no pup,
// ball, birds or falling leaves, which would leave stale images behind) and not the shed itself,
// whose materials sample it. The shader corrects each ray for where on the facade it starts.
//
// It replaces only the specular sky light of these materials, out in the yard. Their diffuse light
// keeps the sky map; indoors roomProbe.ts takes over.

export const YARD_LAYER = 2;
const SIZE = 512;
const ORIGIN = new THREE.Vector3(0.2, 1.7, SHED.halfD + 0.3);
const DEFINE = 'TJ_YARD_PROBE';

/**
 * Distance (m) at which a ray that misses the lawn is taken to hit something: the fence and the
 * camellia are 8-12 m off; further away the error is too small to see.
 */
const REACH = 12;
/**
 * Reflectance of the glass seen straight on. A bare double pane is nearer 0.13, but the real yard is
 * darker than this one (trees all round, no open sky in the panes), and the room has to stay visible.
 */
const GLASS_F0 = 0.05;

const f = (v: number): string => v.toFixed(4);

const PARS = /* glsl */ `
#ifdef ${DEFINE}
uniform samplerCube tjYardMap;
// What a ray from p along r meets in the yard, blurred for the roughness
vec3 tjYard( vec3 p, vec3 r, float roughness ) {
  float t = r.y < 0.0 ? min( ${f(REACH)}, p.y / max( - r.y, 1e-4 ) ) : ${f(REACH)};
  vec3 d = normalize( p + r * t - vec3( ${f(ORIGIN.x)}, ${f(ORIGIN.y)}, ${f(ORIGIN.z)} ) );
  // texels covered by the pixel, or by the lobe (about 2 * roughness^2 rad wide)
  float texels = ${f(SIZE * 0.64)} * max( length( fwidth( d ) ), 2.0 * roughness * roughness );
  // (the sun's disc is already there as the direct light's highlight)
  return min( textureLod( tjYardMap, d, log2( max( texels, 1.0 ) ) ).rgb, vec3( 2.0 ) );
}
#endif
`;

const APPLY = /* glsl */ `
#ifdef ${DEFINE}
vec3 tjYardP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
vec3 tjYardN = geometryNormal;
#ifdef TJ_RAIN_GLASS
// Panes are never quite flat: the sealed ones bow, and the image swims a little as you walk past
tjYardN = normalize( tjYardN + viewMatrix[ 0 ].xyz * 0.004 * sin( vUv.x * 9.0 + 2.0 * sin( vUv.y * 5.0 ) )
  + viewMatrix[ 1 ].xyz * 0.005 * sin( vUv.y * 11.0 + 1.5 * sin( vUv.x * 7.0 ) ) );
#endif
vec3 tjYardR = ( vec4( reflect( - geometryViewDir, tjYardN ), 0.0 ) * viewMatrix ).xyz;
vec3 tjYardLight = tjYard( tjYardP, tjYardR, material.roughness );
// Out in the yard: anything in front of the wall, and panes set into it that face out
bool tjYardSide = tjYardP.z > ${f(SHED.halfD)} || ( vec4( geometryNormal, 0.0 ) * viewMatrix ).z > 0.5;
#ifndef TJ_RAIN_GLASS
if ( tjYardSide ) radiance = tjYardLight;
#endif
#endif
`;

// Glass reflects on top of what shows through it, rather than as part of the tint (whose opacity
// would dim it), and lets less through the more it reflects.
const APPLY_GLASS = /* glsl */ `
#if defined( ${DEFINE} ) && defined( TJ_RAIN_GLASS )
if ( tjYardSide ) {
  float tjYardF = ${f(GLASS_F0)} + ${f(1 - GLASS_F0)} * pow( 1.0 - saturate( dot( tjYardN, geometryViewDir ) ), 5.0 );
  float tjYardA = 1.0 - ( 1.0 - diffuseColor.a ) * ( 1.0 - tjYardF );
  reflectedLight.indirectSpecular = tjYardLight * tjYardF / tjYardA;
  diffuseColor.a = tjYardA;
}
#endif
`;

/**
 * `still`: what the glass reflects, without the subtrees in `moving`. `receivers`: the materials
 * that reflect it (window glass among them, see markRainGlass), all on things not in `still`.
 */
export function createYardProbe(
  scene: THREE.Scene,
  still: readonly THREE.Object3D[],
  moving: readonly THREE.Object3D[],
  receivers: readonly THREE.Material[],
): CubeProbe {
  showInProbe(YARD_LAYER, still, moving);
  return createCubeProbe(
    scene,
    { name: 'Yard in the windows', layer: YARD_LAYER, size: SIZE, origin: ORIGIN, define: DEFINE, receivers },
    'tjYardMap',
    (shader) =>
      shader
        .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${PARS}`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${APPLY}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${APPLY_GLASS}`),
  );
}
