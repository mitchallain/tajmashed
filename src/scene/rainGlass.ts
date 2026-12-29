// Raindrops on the window glass (rain mode), drawn in the glass's own shader: part of the rain
// variant of the lit shaders (rainShader.ts), for the material marked with markRainGlass.
//
// - Beads: three sizes of still drops. Each arrives and dries off on its own as the glass gets wet
//   and dries (tjRain.x).
// - Runners: while it rains (tjRain.w), a drop now and then slides down the glass in fits and
//   starts, leaving a thin trail that breaks up, and wiping the beads off its path.
//
// The drops are laid out in each pane's own metres (uv = position + an offset per pane), so they
// stay put on the swinging doors. They fade to a faint even haze once smaller than a pixel.

import * as THREE from 'three';
import { markDefine } from './shaderDefines.ts';

/** This material is window glass that catches the rain (its meshes need layOutGlass). */
export function markRainGlass(material: THREE.Material): void {
  markDefine(material, 'USE_UV');
  markDefine(material, 'TJ_RAIN_GLASS');
}

/** Rewrite a flat pane's uv in metres, shifted so that no two panes show the same drops. */
export function layOutGlass<T extends THREE.BufferGeometry>(pane: T, index: number): T {
  const pos = pane.attributes.position;
  const uv = pane.attributes.uv;
  const du = 1.37 + index * 2.713;
  const dv = 1.91 + index * 1.379;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) + du, pos.getY(i) + dv);
  uv.needsUpdate = true;
  return pane;
}

/** Functions (needs tjRainHash). */
export const RAIN_GLASS_PARS = /* glsl */ `
#ifdef TJ_RAIN_GLASS
// A drop: xy = where we are on it (-1..1 across, y up), z = coverage 0..1
// One drop at most per cell (m), up to rMax (m) in radius. px = a pixel's size on the glass (m).
// The grid of cells is turned by turn = (cos, sin) so that its rows don't show.
vec3 tjGlassBeads( vec2 p, float cell, float rMax, vec2 turn, float amt, float seed, float px ) {
  float seen = smoothstep( 0.7, 2.2, 2.0 * rMax / px );
  if ( seen <= 0.0 ) return vec3( 0.0 );
  vec2 g = vec2( p.x * turn.x + p.y * turn.y, p.y * turn.x - p.x * turn.y ) / cell;
  vec2 id = floor( g );
  float h = tjRainHash( id + seed );
  float h2 = tjRainHash( id + seed + 31.7 );
  float h3 = tjRainHash( id * 1.31 + seed + 57.1 );
  float born = tjRainHash( id * 1.73 + seed + 11.9 ) * 1.5;
  // (some cells stay empty: born past what amt reaches)
  float r = rMax * mix( 0.3, 1.0, h * h * h ) * smoothstep( born, born + 0.1, amt * 1.1 );
  if ( r <= 0.0 ) return vec3( 0.0 );
  // (small drops have more room to wander in their cell)
  g = ( g - id - 0.5 - ( vec2( h2, h3 ) - 0.5 ) * ( 1.0 - 2.4 * r / cell ) ) * cell;
  vec2 d = vec2( g.x * turn.x - g.y * turn.y, g.y * turn.x + g.x * turn.y );
  // not quite round: narrower or wider, and hanging a little
  d.x *= 0.92 + 0.3 * h3 + 0.18 * d.y / r;
  vec2 c = d / r;
  return vec3( c, smoothstep( r + px * 0.5, r - px * 0.5, length( d ) ) * seen );
}
// The runners: xyz as above, w = how much of the beads they've wiped away here
vec4 tjGlassRunners( vec2 p, float t, float rain, float px ) {
  const float COL = 0.052;
  const float LOOP = 0.85;
  const float R = 0.0031;
  float seen = smoothstep( 0.7, 2.2, 2.0 * R / px );
  if ( seen <= 0.0 || rain <= 0.0 ) return vec4( 0.0 );
  float col = floor( p.x / COL );
  float h = tjRainHash( vec2( col, 3.7 ) );
  // stick, slip, stick
  float u = t * mix( 0.45, 0.9, h ) + h * 40.0;
  float slid = 0.055 * ( floor( u ) + smoothstep( 0.5, 1.0, fract( u ) ) );
  float q = p.y + slid + h * LOOP + 0.05;
  float k = floor( q / LOOP );
  float above = q - k * LOOP - 0.05;
  float h2 = tjRainHash( vec2( col + 0.5, k * 1.7 + 8.1 ) );
  float h3 = tjRainHash( vec2( col * 1.9 + 4.3, k + 2.9 ) );
  float there = smoothstep( h3, h3 + 0.08, rain * 0.85 );
  if ( there <= 0.0 ) return vec4( 0.0 );
  float x = p.x - ( col + 0.5 + ( h2 - 0.5 ) * 0.55 ) * COL;
  x -= 0.0032 * sin( p.y * 31.0 + h2 * 40.0 ) + 0.0018 * sin( p.y * 83.0 + h3 * 40.0 );
  // the head: a drop, drawn out upwards
  vec2 d = vec2( x, above * ( above > 0.0 ? 0.6 : 1.0 ) );
  vec3 drop = vec3( d / R, smoothstep( R + px * 0.5, R - px * 0.5, length( d ) ) );
  if ( above > 0.0 ) {
    // the trail: a thread of water at first, then a string of small beads
    float w = 0.0015 * ( 1.0 - smoothstep( 0.0, 0.15, above ) );
    float thread = w > 0.0 ? smoothstep( w + px * 0.5, w - px * 0.5, abs( x ) ) * min( 1.0, 2.0 * w / px ) : 0.0;
    float id = floor( p.y / 0.0085 );
    float rb = 0.0015 * tjRainHash( vec2( id, col + k * 3.1 ) ) * ( 1.0 - smoothstep( 0.1, 0.36, above ) );
    vec2 b = vec2( x, p.y - ( id + 0.5 ) * 0.0085 );
    float bead = rb > 0.0003 ? smoothstep( rb + px * 0.5, rb - px * 0.5, length( b ) ) * min( 1.0, 2.0 * rb / px ) : 0.0;
    if ( thread > drop.z ) drop = vec3( x / max( w, 1e-4 ), - 0.15, thread * 0.7 );
    if ( bead > drop.z ) drop = vec3( b / max( rb, 1e-4 ), bead );
  }
  float wiped = smoothstep( 0.0048, 0.0028, abs( x ) ) * step( 0.0, above ) * ( 1.0 - smoothstep( 0.25, 0.5, above ) );
  return vec4( drop.xy, drop.z * seen * there, wiped * there );
}
#endif
`;

/**
 * Colours the glass, before lights_physical_fragment. A drop is a tiny wide-angle lens showing the
 * view upside down: bright below (the sky), dark along the top. The glass must be drawn in a single
 * pass (forceSinglePass): only then does faceDirection tell the outside (+1) from the inside.
 */
export const RAIN_GLASS_APPLY = /* glsl */ `
#if defined( TJ_RAIN ) && defined( TJ_RAIN_GLASS )
if ( tjRain.x > 0.0 ) {
  float tjGPx = max( length( dFdx( vUv ) ), length( dFdy( vUv ) ) );
  // the transom sits up under the roof: less rain blows in there
  float tjGy = cameraPosition.y + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).y;
  float tjGAmt = tjRain.x * mix( 1.0, 0.5, smoothstep( 2.4, 3.1, tjGy ) );
  vec4 tjRun = tjGlassRunners( vUv, tjRain.z, tjRain.w * tjGAmt, tjGPx );
  vec3 tjDrop = tjRun.xyz;
  vec3 tjBead = tjGlassBeads( vUv, 0.0135, 0.0045, vec2( 0.848, 0.53 ), tjGAmt, 0.0, tjGPx );
  vec3 tjFine = tjGlassBeads( vUv + 0.37, 0.0071, 0.0021, vec2( 0.454, 0.891 ), tjGAmt, 71.0, tjGPx );
  if ( tjFine.z > tjBead.z ) tjBead = tjFine;
  tjFine = tjGlassBeads( vUv + 0.81, 0.0043, 0.0011, vec2( 0.955, - 0.296 ), tjGAmt, 23.0, tjGPx );
  if ( tjFine.z > tjBead.z ) tjBead = tjFine;
  tjBead.z *= 1.0 - tjRun.w;
  if ( tjBead.z > tjDrop.z ) tjDrop = tjBead;
  // too far off to make out the drops: the haze they add up to
  float tjHaze = 0.1 * tjGAmt * ( 1.0 - smoothstep( 0.7, 2.2, 0.0084 / tjGPx ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.39, 0.42 ), tjHaze );
  if ( tjDrop.z > 0.0 ) {
    float tjR2 = min( 1.0, dot( tjDrop.xy, tjDrop.xy ) );
    float tjLow = smoothstep( 0.35, - 0.75, tjDrop.y );
    float tjRim = smoothstep( 0.45, 1.0, tjR2 ) * ( 1.0 - tjLow );
    vec4 tjDropCol;
    if ( faceDirection > 0.0 ) {
      // from outside: the light gathered in the lower half, over the dark room
      tjDropCol = vec4( mix( vec3( 0.03 ), vec3( 0.5, 0.54, 0.58 ), tjLow ), mix( 0.6, 0.72, max( tjLow, tjRim ) ) );
    } else {
      // from indoors: the daylight comes through it, brighter than through the tinted pane
      tjDropCol = vec4( vec3( 0.02 ), mix( mix( 0.8, 0.95, tjRim ), 0.04, tjLow ) );
    }
    diffuseColor = mix( diffuseColor, tjDropCol, tjDrop.z );
    // (a lamp's image in a drop is far smaller than a pixel: spread it out, or it flickers)
    // (indoors the lamp behind us only shows faintly in the back of a drop)
    roughnessFactor = mix( roughnessFactor, faceDirection > 0.0 ? min( 0.16 + 320.0 * tjGPx, 0.5 ) : 0.6, tjDrop.z );
    // the drop's bulge (seen from behind when indoors), for the sky's and the lamps' glints
    vec3 tjGUp = viewMatrix[ 1 ].xyz;
    vec3 tjGOut = nonPerturbedNormal * faceDirection;
    vec2 tjGs = tjDrop.xy * ( faceDirection > 0.0 ? 0.85 : 0.35 ) * tjDrop.z;
    normal = faceDirection * normalize( tjGOut + cross( tjGUp, tjGOut ) * tjGs.x + tjGUp * tjGs.y );
  }
}
#endif
`;
