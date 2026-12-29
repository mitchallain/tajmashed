// Keeps the shed's interior light inside the shed.
//
// The interior PointLight doesn't cast shadows (a cube shadow map would cost six extra scene
// passes), so on its own it lights every surface in range that faces it, walls or not: at night
// the standing-seam ribs, rake trim, eave returns and soffits glowed warm, and the step and the pup
// were lit straight through the closed doors. Instead, every built-in lit material multiplies its
// point-light term by an analytic visibility: a fragment outside the shed's shell (the wall box
// capped by the two roof planes) only sees the light if the straight line to it enters the shell
// through an opening in the front wall: the window, the gable transom, the door lites, or the
// doorway in proportion to how far the doors are open. Inside the shell, only the room itself
// sees the light freely: faces within the front wall's thickness (reveals, sashes, the recessed
// pediment around the transom) see it through the openings in the wall's inner face, and trims
// within the other walls' thickness don't see it at all.
//
// Assumes the interior light is the scene's only PointLight (spot lights are untouched).
//
// The same idea dims daylight indoors: the sky IBL, the hemisphere light and the shadowless
// directional fill stand in for skylight, which only reaches the room through its openings.
// Fragments inside the room (and room-facing faces within the front wall) get them scaled down
// while the doors are shut, and in full once the doors are open. The shadowed sun is left alone:
// its shadow map already lets it in only through the openings. (Per-material envMapIntensity
// can't do this: three overrides it with scene.environmentIntensity for every material that
// takes its env map from scene.environment.)

import * as THREE from 'three';
import { SHED } from './dimensions';

/**
 * Shared by every lit material's uniforms (see install): x = door opening 0..1, y = how much
 * indoor skylight is cut (0 = none). Both default to 0, so a material that misses the uniform
 * sees closed doors and undimmed skylight.
 */
const maskState = new Float32Array(4);

/** Share of the outdoor skylight that still reaches the room with the doors shut. */
const INDOOR_SKY_DOORS_CLOSED = 0.2;

/** Indoor skylight: the even, bounced part and the part that falls off from the openings. */
const INDOOR_BOUNCE = 0.78;
const INDOOR_DIRECT = 2.6;

const f = (v: number): string => v.toFixed(4);

function maskGlsl(): string {
  const d = SHED.door;
  const w = SHED.window;
  const gw = SHED.gableWindow;
  // Door lites, measured like buildDoorLeaf in shed.ts (leaf = half the opening, 3-lite top window)
  const leafW = d.width * 0.5 - 0.004;
  const leafH = d.height - 0.012;
  const liteW = leafW * 0.59;
  const liteX0 = (leafW - liteW) * 0.5;
  const liteX1 = liteX0 + liteW;
  const liteTop = d.bottomY + 0.006 + leafH - 0.13;
  const liteBot = liteTop - 0.35;
  const hinge = 0.004;
  const wt = SHED.wallThickness;
  const innerHalfW = SHED.halfW - wt;
  const innerHalfD = SHED.halfD - wt;
  // The front wall's inner face (the sheetrock sits 2 mm inside it)
  const innerZ = innerHalfD + 0.002;
  // Room side of each opening's closure, as built in shed.ts: the closed door leaves (pivots
  // 3 cm inside the facade, 4.5 cm thick), the lower window sash (3.2 cm deep, 6.4 cm in) and the
  // transom glass (2 cm in)
  const leafBackZ = SHED.halfD - 0.03 - 0.045 * 0.5;
  const sashBackZ = SHED.halfD - 0.064 - 0.016;
  const transomGlassZ = SHED.halfD - 0.02;
  return /* glsl */ `
uniform vec4 tjInteriorLight;

// Soft-edged rectangle r = ( x0, y0, x1, y1 ) grown by g
float tjRect( vec2 e, vec4 r, float g ) {
  vec2 a = smoothstep( r.xy - g - 0.012, r.xy - g + 0.012, e );
  vec2 b = 1.0 - smoothstep( r.zw + g - 0.012, r.zw + g + 0.012, e );
  return a.x * a.y * b.x * b.y;
}

// The triangular gable transom, grown by g
float tjTransom( vec2 e, float g ) {
  float top = ${f(gw.baseY)} + ( ${f(gw.innerHalfW)} - abs( e.x ) ) * ${f(SHED.roofPitch)} + g;
  return smoothstep( ${f(gw.baseY)} - g - 0.012, ${f(gw.baseY)} - g + 0.012, e.y ) * ( 1.0 - smoothstep( top - 0.012, top + 0.012, e.y ) );
}

// Entering a half-space n.x <= c along p + t * d (d points from the fragment to the light, which is
// inside): keep the latest entry
void tjEnter( vec3 n, float c, vec3 p, vec3 d, int id, inout float tIn, inout int face ) {
  float s = dot( n, p ) - c;
  if ( s > 0.0 ) {
    float t = s / max( - dot( n, d ), 1e-6 );
    if ( t > tIn ) { tIn = t; face = id; }
  }
}

float tjInteriorLightVisibility( vec3 posView, vec3 lightView ) {
  mat3 toWorld = transpose( mat3( viewMatrix ) );
  vec3 p = toWorld * ( posView - viewMatrix[ 3 ].xyz );
  vec3 l = toWorld * ( lightView - viewMatrix[ 3 ].xyz );
  vec3 d = l - p;
  float tIn = 0.0;
  int face = -1;
  tjEnter( vec3( 0.0, 0.0, 1.0 ), ${f(SHED.halfD + 0.012)}, p, d, 0, tIn, face );
  tjEnter( vec3( 0.0, 0.0, -1.0 ), ${f(SHED.halfD + 0.012)}, p, d, 1, tIn, face );
  tjEnter( vec3( 1.0, 0.0, 0.0 ), ${f(SHED.halfW + 0.012)}, p, d, 1, tIn, face );
  tjEnter( vec3( -1.0, 0.0, 0.0 ), ${f(SHED.halfW + 0.012)}, p, d, 1, tIn, face );
  tjEnter( vec3( 0.0, -1.0, 0.0 ), ${f(-(SHED.floorTopY - 0.06))}, p, d, 1, tIn, face );
  tjEnter( vec3( ${f(SHED.roofPitch)}, 1.0, 0.0 ), ${f(SHED.gablePeakY + 0.01)}, p, d, 1, tIn, face );
  tjEnter( vec3( ${f(-SHED.roofPitch)}, 1.0, 0.0 ), ${f(SHED.gablePeakY + 0.01)}, p, d, 1, tIn, face );
  if ( face < 0 ) {
    // Within the front wall's thickness: the light gets in through the openings of the wall's
    // inner face. The openings are grown a little so that their own reveals, which the ray leaves
    // right at the edge, stay fully lit; closed door leaves are part of the opening here because
    // the fragments behind them face the room.
    if ( p.z > ${f(innerZ)} ) {
      vec2 e = ( p + d * ( ( p.z - ${f(innerZ)} ) / max( - d.z, 1e-6 ) ) ).xy;
      float open = tjRect( e, vec4( ${f(w.leftX)}, ${f(w.bottomY)}, ${f(w.rightX)}, ${f(w.topY)} ), 0.012 );
      open += tjRect( e, vec4( ${f(d.leftX)}, ${f(d.bottomY)}, ${f(d.rightX)}, ${f(d.topY)} ), 0.012 );
      open += tjTransom( e, 0.012 );
      return clamp( open, 0.0, 1.0 );
    }
    // Within the side or back walls' thickness (corner boards, trims): solid. Above the wall tops
    // the rafter ends and top plates belong to the room.
    if ( p.y < ${f(SHED.wallTopY)} && ( abs( p.x ) > ${f(innerHalfW + 0.002)} || p.z < ${f(-innerZ)} ) ) return 0.0;
    return 1.0; // inside the room
  }
  if ( face != 0 ) return 0.0; // through a solid wall, the roof or the floor
  vec2 e = ( p + d * tIn ).xy;
  float glass = tjRect( e, vec4( ${f(w.leftX)}, ${f(w.bottomY)}, ${f(w.rightX)}, ${f(w.topY)} ), 0.0 );
  glass += tjRect( e, vec4( ${f(d.leftX + hinge + liteX0)}, ${f(liteBot)}, ${f(d.leftX + hinge + liteX1)}, ${f(liteTop)} ), 0.0 );
  glass += tjRect( e, vec4( ${f(d.rightX - hinge - liteX1)}, ${f(liteBot)}, ${f(d.rightX - hinge - liteX0)}, ${f(liteTop)} ), 0.0 );
  glass += tjTransom( e, 0.0 );
  float doorway = tjRect( e, vec4( ${f(d.leftX)}, ${f(d.bottomY)}, ${f(d.rightX)}, ${f(d.topY)} ), 0.0 ) * tjInteriorLight.x;
  // The tinted glass passes most of it
  return clamp( max( doorway, 0.85 * glass ), 0.0, 1.0 );
}

// Skylight scale for a fragment: 1 outdoors; 1 - tjInteriorLight.y inside the room. Within the
// front wall, faces that face the room (door leaves, the backs of the sashes) and anything inside
// an opening on the room side of its closure (the sill and reveals behind the closed doors) count
// as indoors too.
//
// In the room it isn't even: each opening acts as a small area light (its share is the form factor
// of a rectangle at its centre), over a level part for light that has already bounced off the walls.
float tjOpening( vec3 p, vec3 n, vec3 c, float area ) {
  vec3 d = c - p;
  float r2 = dot( d, d );
  vec3 l = d / sqrt( r2 );
  // (wrapped receiving cosine: an opening is wide, and its light spreads round corners)
  return area * max( l.z, 0.0 ) * max( 0.0, 0.7 * dot( n, l ) + 0.3 ) / ( 3.1416 * r2 + area );
}

vec3 tjIndoorSky( vec3 posView, vec3 normalView ) {
  mat3 toWorld = transpose( mat3( viewMatrix ) );
  vec3 p = toWorld * ( posView - viewMatrix[ 3 ].xyz );
  if ( p.y < ${f(SHED.floorTopY - 0.06)} || p.y > ${f(SHED.gablePeakY)} - ${f(SHED.roofPitch)} * abs( p.x ) ) return vec3( 1.0 );
  if ( abs( p.x ) > ${f(innerHalfW + 0.01)} || p.z < ${f(-(innerHalfD + 0.01))} || p.z > ${f(SHED.halfD)} ) return vec3( 1.0 );
  vec3 n = toWorld * normalView;
  if ( p.z > ${f(innerHalfD + 0.01)} && n.z > -0.5 ) {
    vec2 e = p.xy;
    bool behind =
      ( p.z < ${f(leafBackZ)} && tjRect( e, vec4( ${f(d.leftX)}, ${f(d.bottomY)}, ${f(d.rightX)}, ${f(d.topY)} ), 0.005 ) > 0.5 ) ||
      ( p.z < ${f(sashBackZ)} && tjRect( e, vec4( ${f(w.leftX)}, ${f(w.bottomY)}, ${f(w.rightX)}, ${f(w.topY)} ), 0.005 ) > 0.5 ) ||
      ( p.z < ${f(transomGlassZ)} && tjTransom( e, 0.005 ) > 0.5 );
    if ( ! behind ) return vec3( 1.0 );
  }
  float level = 1.0 - tjInteriorLight.y;
  float direct = level * tjOpening( p, n, vec3( ${f(d.centerX)}, ${f((d.bottomY + d.topY) * 0.5)}, ${f(SHED.halfD)} ), ${f(d.width * d.height)} );
  direct += 0.8 * tjOpening( p, n, vec3( ${f(w.centerX)}, ${f((w.bottomY + w.topY) * 0.5)}, ${f(SHED.halfD)} ), ${f(w.width * w.height)} );
  direct += 0.8 * tjOpening( p, n, vec3( 0.0, ${f(gw.baseY + 0.12)}, ${f(SHED.halfD)} ), ${f(gw.innerHalfW * gw.innerHalfW * SHED.roofPitch)} );
  // Bounced light picks up the warm floor and lumber
  return ${f(INDOOR_BOUNCE)} * level * vec3( 1.06, 1.0, 0.9 ) + ${f(INDOOR_DIRECT)} * direct;
}
`;
}

let installed = false;

/**
 * Patch three's point-light chunk and the lit ShaderLib entries. Must run before the first lit
 * material compiles (createShed calls it first thing).
 */
export function installInteriorLightMask(): void {
  if (installed) return;
  installed = true;
  const pars = THREE.ShaderChunk.lights_pars_begin;
  // A re-evaluated module (fresh flag) may meet an already patched chunk
  if (pars.includes('tjInteriorLightVisibility')) return;
  const hook = 'light.visible = ( light.color != vec3( 0.0 ) );';
  const pointStart = pars.indexOf('void getPointLightInfo');
  const hookAt = pars.indexOf(hook, pointStart);
  const spotStart = pars.indexOf('void getSpotLightInfo', pointStart);
  if (
    pointStart < 0 ||
    hookAt < 0 ||
    (spotStart >= 0 && hookAt > spotStart) ||
    !pars.slice(pointStart, hookAt).includes('geometryPosition')
  ) {
    console.error('[tajmashed] interior light mask: three.js point-light chunk changed; not installed');
    return;
  }
  // Skylight indoors: the shadowless directional lights (the sun's shadow map already handles
  // it) and the hemisphere light
  const frag = THREE.ShaderChunk.lights_fragment_begin;
  const normalHook = 'vec3 geometryNormal = normal;';
  const dirShadowEnd =
    'vDirectionalShadowCoord[ i ] ) : 1.0;\n\t\t#endif\n';
  const hemiCall = 'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );';
  const maps = THREE.ShaderChunk.lights_fragment_maps;
  if (
    [normalHook, dirShadowEnd, hemiCall].some((s) => frag.split(s).length !== 2) ||
    !frag.includes('vec3 iblIrradiance') ||
    !frag.includes('vec3 radiance') ||
    !maps.includes('iblIrradiance +=') ||
    !maps.includes('radiance += iblRadiance;')
  ) {
    console.error('[tajmashed] interior light mask: three.js light chunks changed; not installed');
    return;
  }
  THREE.ShaderChunk.lights_pars_begin =
    maskGlsl() +
    pars.slice(0, hookAt) +
    'light.color *= tjInteriorLightVisibility( geometryPosition, pointLight.position );\n\t\t' +
    pars.slice(hookAt);
  THREE.ShaderChunk.lights_fragment_begin = frag
    .replace(
      normalHook,
      `${normalHook}\nvec3 tjSky = tjIndoorSky( geometryPosition, geometryNormal );`
    )
    .replace(
      dirShadowEnd,
      `${dirShadowEnd}\t\t#if ! ( defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS ) )\n` +
        '\t\tdirectLight.color *= tjSky;\n\t\t#endif\n'
    )
    .replace(hemiCall, 'irradiance += tjSky * getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );');
  // The sky IBL (diffuse and specular); lights_fragment_maps only ever adds the env map's share
  THREE.ShaderChunk.lights_fragment_maps =
    maps +
    '\n#if defined( RE_IndirectDiffuse )\n\tiblIrradiance *= tjSky;\n#endif\n' +
    '#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )\n\tradiance *= tjSky;\n#endif\n';
  // Built-in materials take their uniforms from a clone of these; the typed array is shared by
  // reference (cloneUniforms copies non-three objects as is), so one write reaches every material
  for (const id of ['standard', 'physical', 'lambert', 'phong', 'toon'] as const) {
    THREE.ShaderLib[id].uniforms.tjInteriorLight = { value: maskState };
  }
}

/**
 * How far the doors are open (0..1): the doorway lets the interior light out, and the daylight in,
 * as they swing.
 */
export function setInteriorLightDoorOpening(amount: number): void {
  const open = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 0;
  maskState[0] = open;
  maskState[1] = (1 - open) * (1 - INDOOR_SKY_DOORS_CLOSED);
}
