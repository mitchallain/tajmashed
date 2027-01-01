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
// Outside, the light also carries on past the cutoff that keeps it tidy in the room: through the open
// doorway and the window panes it lies on the ground as a crisp patch, less the shadows of the open
// door leaves, the pup, the ball and the snowman (roomShadows.ts). On top of that, the lit room itself shines out of the doorway and the window as two
// soft area lights (tjRoomGlow). Falling snow uses the same light (roomSpillGlsl).
//
// Assumes the interior light is the scene's only PointLight (spot lights are untouched).
//
// The same idea dims daylight indoors: the sky IBL, the hemisphere light and the shadowless
// directional fill stand in for skylight, which only reaches the room through its openings.
// Inside the room, replace them with the baked light (roomBounce.ts), or scale them by the
// openings and door swing if the bake is unavailable. The shadowed sun is left alone:
// its shadow map already lets it in only through the openings. (Per-material envMapIntensity
// can't do this: three overrides it with scene.environmentIntensity for every material that
// takes its env map from scene.environment.)

import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { roomBlockers, roomBlockersGlsl } from './roomShadows.ts';
import { DOOR_MAX_ANGLE } from './yard.ts';
import { roomBounceGlsl } from './roomBounce.ts';

/** The hanging bulb: its colour, where it is, and how it falls off (three's `decay`). */
export const INTERIOR_LIGHT = {
  color: 0xffd291,
  position: [0, SHED.gablePeakY - 0.85, -0.15],
  decay: 1.6,
} as const;

/** Radiance of the lit room as seen through the doorway, per unit of the bulb's intensity. */
const ROOM_RADIANCE = 0.045;

/**
 * Shared by every lit material's uniforms (see install): x = door opening 0..1, y = how much
 * indoor skylight is cut (0 = none), z = radiance of the lit room. All default to 0, so a material
 * that misses the uniform sees closed doors, undimmed skylight and a dark room.
 */
export const maskState = new Float32Array(4);

/** Share of the outdoor skylight that still reaches the room with the doors shut. */
const INDOOR_SKY_DOORS_CLOSED = 0.16;

/** Indoor skylight: the even, bounced part and the part that falls off from the openings. */
const INDOOR_BOUNCE = 0.78;
const INDOOR_DIRECT = 2.6;
/** Warm room-bounce reaching -Z faces while the doors are shut (stronger in the recessed door opening). */
const CLOSED_FRONT_BOUNCE = 0.16;
const CLOSED_DOOR_BOUNCE = 0.44;
/** Warm daylight bounced upward off the yard into the exposed pine framing behind the gable transom. */
const TRANSOM_GABLE_BOUNCE = 6.2;

const f = (v: number): string => v.toFixed(4);

/**
 * GLSL (world space): the room's light out in the front yard. Needs `uniform vec4 tjInteriorLight`.
 * - `tjBulbThrough(p, d, e, s)`: what the bulb's ray p -> p + d gets through the front wall at e, a
 *   share s of the way along, in the open.
 * - `tjRoomGlow(p, n, useNormal)`: irradiance from the lit room seen through doorway and window.
 */
function spillGlsl(): string {
  const d = SHED.door;
  const w = SHED.window;
  const leafW = d.width * 0.5 - d.leafGapX;
  const leafY0 = d.bottomY + d.leafGapY;
  const leafY1 = leafY0 + d.height - d.leafGapY * 2;
  const hingeZ = SHED.halfD - d.hingeInsetZ;
  // Window panes: either side of the mullion, two sashes high (sizes from SHED.window)
  const inset = w.sashFrameT * 0.9;
  const paneX0 = w.mullionW * 0.5 + inset;
  const paneX1 = w.width * 0.5 - inset;
  const paneY1 = w.height * 0.5 - inset;
  const c = new THREE.Color(INTERIOR_LIGHT.color);
  return /* glsl */ `
const vec3 TJ_ROOM_COLOR = vec3( ${f(c.r)}, ${f(c.g)}, ${f(c.b)} );

// Rectangle r = ( x0, y0, x1, y1 ) with edges w soft
float tjSoftRect( vec2 e, vec4 r, float w ) {
  vec2 a = smoothstep( r.xy - w, r.xy + w, e );
  vec2 b = 1.0 - smoothstep( r.zw - w, r.zw + w, e );
  return a.x * a.y * b.x * b.y;
}

// Shadow (0) of a door leaf standing in plan from hinge h along dir, on the ray p + t * d, t in 0..1
float tjLeafClear( vec3 p, vec3 d, vec2 h, vec2 dir, float w ) {
  vec2 n = vec2( - dir.y, dir.x );
  float den = dot( n, d.xz );
  if ( abs( den ) < 1e-5 ) return 1.0;
  float t = dot( n, h - p.xz ) / den;
  if ( t <= 0.0 || t >= 1.0 ) return 1.0;
  vec3 q = p + d * t;
  return 1.0 - tjSoftRect( vec2( dot( q.xz - h, dir ), q.y ), vec4( -0.1, ${f(leafY0)}, ${f(leafW)}, ${f(leafY1)} ), w );
}

float tjBulbThrough( vec3 p, vec3 d, vec2 e, float s ) {
  // (the bulb is a few centimetres wide: the further on, the softer the edges)
  float w = 0.012 + 0.03 * s;
  vec2 q = vec2( abs( e.x - ${f(w.centerX)} ), abs( e.y - ${f((w.bottomY + w.topY) * 0.5)} ) );
  float panes = tjSoftRect( q, vec4( ${f(paneX0)}, ${f(inset)}, ${f(paneX1)}, ${f(paneY1)} ), w );
  float through = 0.85 * panes;
  if ( tjInteriorLight.x > 0.0 ) {
    float door = tjSoftRect( e, vec4( ${f(d.leftX)}, ${f(d.bottomY)}, ${f(d.rightX)}, ${f(d.topY)} ), w );
    if ( door > 0.0 ) {
      float a = tjInteriorLight.x * ${f(DOOR_MAX_ANGLE)};
      vec2 dir = vec2( cos( a ), sin( a ) );
      door *= tjLeafClear( p, d, vec2( ${f(d.leftX + d.leafGapX)}, ${f(hingeZ)} ), dir, w );
      door *= tjLeafClear( p, d, vec2( ${f(d.rightX - d.leafGapX)}, ${f(hingeZ)} ), vec2( - dir.x, dir.y ), w );
      through += door * smoothstep( 0.0, 0.12, tjInteriorLight.x );
    }
  }
  return through;
}

// Share of a hemisphere (cosine-weighted) filled by the part of an opening between span.x and span.y
float tjGlowFrom( vec3 p, vec3 n, float useNormal, vec2 span, float y, float height ) {
  float area = max( span.y - span.x, 0.0 ) * height;
  vec3 v = vec3( ( span.x + span.y ) * 0.5, y, ${f(SHED.halfD)} ) - p;
  float r2 = dot( v, v );
  vec3 l = v / sqrt( r2 );
  float receive = mix( 0.5, max( dot( n, l ), 0.0 ), useNormal );
  return area * max( - l.z, 0.0 ) * receive / ( 3.1416 * r2 + area );
}

vec3 tjRoomGlow( vec3 p, vec3 n, float useNormal ) {
  float level = tjInteriorLight.z - 0.03;
  float out1 = p.z - ${f(SHED.halfD)};
  if ( level <= 0.0 || out1 <= 0.0 ) return vec3( 0.0 );
  // What the open leaves leave in view: the sight line past each leaf's edge, carried on to the wall
  float a = tjInteriorLight.x * ${f(DOOR_MAX_ANGLE)};
  float reach = ${f(leafW)} * cos( a );
  float tipZ = max( ${f(leafW)} * sin( a ) - ${f(d.hingeInsetZ)}, 0.0 );
  float k = tipZ / max( out1 - tipZ, 0.001 );
  float tipL = ${f(d.leftX + d.leafGapX)} + reach;
  float tipR = ${f(d.rightX - d.leafGapX)} - reach;
  float pastL = tipL + ( tipL - p.x ) * k;
  float pastR = tipR + ( tipR - p.x ) * k;
  vec2 door = vec2( max( ${f(d.leftX)}, pastL ), min( ${f(d.rightX)}, pastR ) );
  vec2 window = vec2( max( ${f(w.leftX)}, pastR ), ${f(w.rightX)} );
  float share = smoothstep( 0.0, 0.5, tjInteriorLight.x ) * tjGlowFrom( p, n, useNormal, door, ${f((d.bottomY + d.topY) * 0.5)}, ${f(d.height)} );
  // (a fifth of the window is sash)
  share += 0.68 * tjGlowFrom( p, n, useNormal, window, ${f((w.bottomY + w.topY) * 0.5)}, ${f(w.height)} );
  return TJ_ROOM_COLOR * ( 3.1416 * level * share );
}
`;
}

/** GLSL for particles: `vec3 tjRoomSpill(vec3 worldPos)`, the room's light on a speck out front. */
export function roomSpillGlsl(): string {
  const [x, y, z] = INTERIOR_LIGHT.position;
  return `
uniform vec4 tjInteriorLight;
${spillGlsl()}
vec3 tjRoomSpill( vec3 p ) {
  if ( tjInteriorLight.z <= 0.03 || p.z <= ${f(SHED.halfD + 0.012)} ) return vec3( 0.0 );
  vec3 d = vec3( ${f(x)}, ${f(y)}, ${f(z)} ) - p;
  float s = ( p.z - ${f(SHED.halfD + 0.012)} ) / - d.z;
  float far = length( d );
  float bulb = tjBulbThrough( p, d, ( p + d * s ).xy, s ) * pow( far, ${f(-INTERIOR_LIGHT.decay)} ) * ( 1.0 - smoothstep( 9.0, 14.0, far ) );
  return tjRoomGlow( p, vec3( 0.0 ), 0.0 ) + TJ_ROOM_COLOR * ( tjInteriorLight.z * ${f(1 / ROOM_RADIANCE)} * bulb );
}
`;
}

function maskGlsl(baked: boolean): string {
  const d = SHED.door;
  const w = SHED.window;
  const gw = SHED.gableWindow;
  // Door lites (shared measurements from SHED.door)
  const leafW = d.width * 0.5 - d.leafGapX;
  const leafH = d.height - d.leafGapY * 2;
  const liteW = leafW * d.liteWidthRatio;
  const liteX0 = (leafW - liteW) * 0.5;
  const liteX1 = liteX0 + liteW;
  const liteTop = d.bottomY + d.leafGapY + leafH - d.liteTopInset;
  const liteBot = liteTop - d.liteHeight;
  const hinge = d.leafGapX;
  const wt = SHED.wallThickness;
  const innerHalfW = SHED.halfW - wt;
  const innerHalfD = SHED.halfD - wt;
  // The front wall's inner face (the sheetrock sits 2 mm inside it)
  const innerZ = innerHalfD + 0.002;
  // Room side of each opening's closure (from SHED.door, SHED.window, SHED.gableWindow)
  const leafBackZ = SHED.halfD - d.hingeInsetZ - d.leafThickness * 0.5;
  const sashBackZ = SHED.halfD - w.lowerSashInsetZ - w.sashDepth * 0.5;
  const transomGlassZ = SHED.halfD - gw.glassInsetZ;
  return /* glsl */ `
uniform vec4 tjInteriorLight;
${spillGlsl()}
${roomBlockersGlsl()}
${baked ? roomBounceGlsl : 'const vec3 tjDiffuse = vec3( 0.0 ), tjSpecular = vec3( 0.0 );'}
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

// How much of the bulb a fragment gets: 'inRoom' is its falloff as three has it (with the cutoff),
// which holds in the room and close to the facade; further out it is the plain power law.
float tjInteriorLightReach( vec3 posView, vec3 lightView, float far, float decay, float inRoom ) {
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
      return inRoom * clamp( open, 0.0, 1.0 );
    }
    // Within the side or back walls' thickness (corner boards, trims): solid. Above the wall tops
    // the rafter ends and top plates belong to the room.
    if ( p.y < ${f(SHED.wallTopY)} && ( abs( p.x ) > ${f(innerHalfW + 0.002)} || p.z < ${f(-innerZ)} ) ) return 0.0;
    return inRoom; // inside the room
  }
  if ( face != 0 ) return 0.0; // through a solid wall, the roof or the floor
  vec2 e = ( p + d * tIn ).xy;
  float glass = tjRect( e, vec4( ${f(w.leftX)}, ${f(w.bottomY)}, ${f(w.rightX)}, ${f(w.topY)} ), 0.0 );
  float lites = tjRect( e, vec4( ${f(d.leftX + hinge + liteX0)}, ${f(liteBot)}, ${f(d.leftX + hinge + liteX1)}, ${f(liteTop)} ), 0.0 );
  lites += tjRect( e, vec4( ${f(d.rightX - hinge - liteX1)}, ${f(liteBot)}, ${f(d.rightX - hinge - liteX0)}, ${f(liteTop)} ), 0.0 );
  // (the lites swing away with the leaves)
  lites *= 1.0 - smoothstep( 0.0, 0.12, tjInteriorLight.x );
  float transom = tjTransom( e, 0.0 );
  // Right at the wall the window is one opening (its own casing and sill); further out the light
  // falls in panes
  float away = smoothstep( 0.1, 0.4, p.z - ${f(SHED.halfD)} );
  float through = tjBulbThrough( p, d, e, tIn ) + 0.85 * ( glass * ( 1.0 - away ) + lites + transom );
  if ( through > 0.001 && tjInteriorLight.z > 0.03 ) through *= tjBlockersClear( p, d );
  float open = pow( far, - decay ) * ( 1.0 - smoothstep( 9.0, 14.0, far ) );
  return min( through, 1.0 ) * mix( inRoom, open, away );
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

vec3 tjRoomGlowView( vec3 posView, vec3 normalView ) {
  if ( tjInteriorLight.z <= 0.03 ) return vec3( 0.0 );
  mat3 toWorld = transpose( mat3( viewMatrix ) );
  return tjRoomGlow( toWorld * ( posView - viewMatrix[ 3 ].xyz ), toWorld * normalView, 1.0 );
}

// How far this fragment faces the room's floor (0 outdoors), set by tjIndoorSky
float tjFromFloor = 0.0;

// The sky's lower half is the lawn: indoors, what a rafter or the roof deck sees below it is the wood
// floor and white walls. Same brightness, without the green.
vec3 tjFloorBounce( vec3 irradiance ) {
  return mix( irradiance, dot( irradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) * vec3( 1.08, 0.99, 0.88 ), tjFromFloor );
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
  // Ease the change of skylight over the open sill: a hard cut at the back of the
  // door leaf draws a line across Tuck's coat as he walks through it.
  float outside = tjInteriorLight.x * smoothstep( ${f(leafBackZ - 0.35)}, ${f(leafBackZ)}, p.z ) *
    tjRect( p.xy, vec4( ${f(d.leftX)}, ${f(d.bottomY)}, ${f(d.rightX)}, ${f(d.topY)} ), 0.005 );
  // The grid underestimates daylight coming up through the narrow transom (IMG_3781).
  // Favour the sheathing over the king-post; leave the plaster facing into the room alone.
  float gableZone = smoothstep( ${f(SHED.wallTopY)}, ${f(gw.baseY + 0.08)}, p.y ) *
    smoothstep( -0.4, ${f(innerHalfD)}, p.z ) *
    ( 1.0 - smoothstep( ${f(gw.innerHalfW * 0.85)}, ${f(gw.innerHalfW * 1.45)}, abs( p.x ) ) );
  float gableFacing = smoothstep( -0.8, 0.0, n.z ) * mix( 0.75, 1.65, clamp( - n.y, 0.0, 1.0 ) );
  vec3 transomWarm = ${f(TRANSOM_GABLE_BOUNCE)} * gableZone * gableFacing * vec3( 1.22, 1.02, 0.78 );
#ifdef TJ_ROOM_BOUNCE
  tjRoomBounce( p, n );
  tjDiffuse *= 1.0 - outside;
  tjSpecular *= 1.0 - outside;
  return vec3( outside ) + transomWarm;
#else
  tjFromFloor = ( 1.0 - outside ) * clamp( - n.y, 0.0, 1.0 );
  float level = 1.0 - tjInteriorLight.y;
  float direct = level * tjOpening( p, n, vec3( ${f(d.centerX)}, ${f((d.bottomY + d.topY) * 0.5)}, ${f(SHED.halfD)} ), ${f(d.width * d.height)} );
  direct += 0.8 * tjOpening( p, n, vec3( ${f(w.centerX)}, ${f((w.bottomY + w.topY) * 0.5)}, ${f(SHED.halfD)} ), ${f(w.width * w.height)} );
  direct += 0.8 * tjOpening( p, n, vec3( 0.0, ${f(gw.baseY + 0.12)}, ${f(SHED.halfD)} ), ${f(gw.innerHalfW * gw.innerHalfW * SHED.roofPitch)} );
  // With the doors shut, the front interior wall and closed door inner faces look away from the
  // front openings (zero direct term) yet face the sunlit floor & room walls; add a warm return
  // bounce on -Z faces only (invisible from outside through the front glass, zero when doors open).
  // The recessed closed door leaves (p.z > innerHalfD + 0.01) need a touch more to match the wall.
  float inDoorRecess = step( ${f(innerHalfD + 0.01)}, p.z );
  float frontReturn = mix( ${f(CLOSED_FRONT_BOUNCE)}, ${f(CLOSED_DOOR_BOUNCE)}, inDoorRecess ) * tjInteriorLight.y * max( - n.z, 0.0 );
  // Bounced light picks up the warm floor and lumber
  vec3 indoor = ( ${f(INDOOR_BOUNCE)} * level + frontReturn ) * vec3( 1.06, 1.0, 0.9 ) + ${f(INDOOR_DIRECT)} * direct + transomWarm;
  return mix( indoor, vec3( 1.0 ), outside );
#endif
}
`;
}

let installed = false;

/**
 * Patch three's point-light chunk and the lit ShaderLib entries. Must run before the first lit
 * material compiles. Without the bake, estimate indoor skylight from the openings instead.
 */
export function installInteriorLightMask(bounce?: THREE.Data3DTexture): void {
  if (installed) return;
  installed = true;
  const pars = THREE.ShaderChunk.lights_pars_begin;
  // A re-evaluated module (fresh flag) may meet an already patched chunk
  if (pars.includes('tjInteriorLightReach')) return;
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
  const ambientCall = 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );';
  const maps = THREE.ShaderChunk.lights_fragment_maps;
  if (
    [normalHook, dirShadowEnd, ambientCall, hemiCall].some((s) => frag.split(s).length !== 2) ||
    !frag.includes('vec3 iblIrradiance') ||
    !frag.includes('vec3 radiance') ||
    !maps.includes('iblIrradiance +=') ||
    !maps.includes('radiance += iblRadiance;')
  ) {
    console.error('[tajmashed] interior light mask: three.js light chunks changed; not installed');
    return;
  }
  THREE.ShaderChunk.lights_pars_begin =
    maskGlsl(!!bounce) +
    pars.slice(0, hookAt) +
    'light.color = pointLight.color * tjInteriorLightReach( geometryPosition, pointLight.position, lightDistance, pointLight.decay,\n\t\t\t' +
    'getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay ) );\n\t\t' +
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
    .replace(ambientCall, `${ambientCall}\n\tirradiance += tjRoomGlowView( geometryPosition, geometryNormal ) + tjDiffuse;`)
    .replace(hemiCall, 'irradiance += tjSky * tjFloorBounce( getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal ) );');
  // The sky IBL (diffuse and specular); lights_fragment_maps only ever adds the env map's share
  THREE.ShaderChunk.lights_fragment_maps =
    maps +
    '\n#if defined( RE_IndirectDiffuse )\n\tiblIrradiance = tjSky * tjFloorBounce( iblIrradiance );\n#endif\n' +
    '#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )\n\tradiance = radiance * tjSky + tjSpecular;\n#endif\n';
  // Built-in materials take their uniforms from a clone of these; the typed array is shared by
  // reference (cloneUniforms copies non-three objects as is), so one write reaches every material
  for (const id of ['standard', 'physical', 'lambert', 'phong', 'toon'] as const) {
    if (bounce) THREE.ShaderLib[id].uniforms.tjBounce = { value: bounce };
    THREE.ShaderLib[id].uniforms.tjInteriorLight = { value: maskState };
    THREE.ShaderLib[id].uniforms.tjRoomBlockers = { value: roomBlockers };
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

/** The bulb's intensity: how brightly the lit room shines out into the yard. */
export function setInteriorLightGlow(intensity: number): void {
  maskState[2] = Number.isFinite(intensity) ? Math.max(0, intensity) * ROOM_RADIANCE : 0;
}
