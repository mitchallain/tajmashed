// Keeps the shed's interior light inside the shed.
//
// The interior PointLight doesn't cast shadows (a cube shadow map would cost six extra scene
// passes), so on its own it lights every surface in range that faces it, walls or not: at night
// the standing-seam ribs, rake trim, eave returns and soffits glowed warm, and the step and the pup
// were lit straight through the closed doors. Instead, every built-in lit material multiplies its
// point-light term by an analytic visibility: a fragment outside the shed's shell (the wall box
// capped by the two roof planes) only sees the light if the straight line to it enters the shell
// through an opening in the front wall: the window, the gable transom, the door lites, or the
// doorway in proportion to how far the doors are open.
//
// Assumes the interior light is the scene's only PointLight (spot and directional lights are
// untouched).

import * as THREE from 'three';
import { SHED } from './dimensions';

/** Shared by every lit material's uniforms (see install): x = door opening 0..1. */
const maskState = new Float32Array(4);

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
  return /* glsl */ `
uniform vec4 tjInteriorLight;

float tjRect( vec2 e, vec4 r ) {
  vec2 a = smoothstep( r.xy - 0.012, r.xy + 0.012, e );
  vec2 b = 1.0 - smoothstep( r.zw - 0.012, r.zw + 0.012, e );
  return a.x * a.y * b.x * b.y;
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
  if ( face < 0 ) return 1.0; // inside the shed
  if ( face != 0 ) return 0.0; // through a solid wall, the roof or the floor
  vec2 e = ( p + d * tIn ).xy;
  float glass = tjRect( e, vec4( ${f(w.leftX)}, ${f(w.bottomY)}, ${f(w.rightX)}, ${f(w.topY)} ) );
  glass += tjRect( e, vec4( ${f(d.leftX + hinge + liteX0)}, ${f(liteBot)}, ${f(d.leftX + hinge + liteX1)}, ${f(liteTop)} ) );
  glass += tjRect( e, vec4( ${f(d.rightX - hinge - liteX1)}, ${f(liteBot)}, ${f(d.rightX - hinge - liteX0)}, ${f(liteTop)} ) );
  float transomTop = ${f(gw.baseY)} + ( ${f(gw.innerHalfW)} - abs( e.x - ${f(gw.centerX)} ) ) * ${f(SHED.roofPitch)};
  glass += smoothstep( ${f(gw.baseY - 0.012)}, ${f(gw.baseY + 0.012)}, e.y ) * ( 1.0 - smoothstep( transomTop - 0.012, transomTop + 0.012, e.y ) );
  float doorway = tjRect( e, vec4( ${f(d.leftX)}, ${f(d.bottomY)}, ${f(d.rightX)}, ${f(d.topY)} ) ) * tjInteriorLight.x;
  // The tinted glass passes most of it
  return clamp( max( doorway, 0.85 * glass ), 0.0, 1.0 );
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
  THREE.ShaderChunk.lights_pars_begin =
    maskGlsl() +
    pars.slice(0, hookAt) +
    'light.color *= tjInteriorLightVisibility( geometryPosition, pointLight.position );\n\t\t' +
    pars.slice(hookAt);
  // Built-in materials take their uniforms from a clone of these; the typed array is shared by
  // reference (cloneUniforms copies non-three objects as is), so one write reaches every material
  for (const id of ['standard', 'physical', 'lambert', 'phong', 'toon'] as const) {
    THREE.ShaderLib[id].uniforms.tjInteriorLight = { value: maskState };
  }
}

/** How far the doors are open (0..1): the doorway lets the interior light out as they swing. */
export function setInteriorLightDoorOpening(amount: number): void {
  maskState[0] = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 0;
}
