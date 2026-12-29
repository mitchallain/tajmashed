// Shadows in the light that shines out of the shed at night (see interiorLightMask.ts).
//
// The bulb has no shadow map, so the few things that move about in its beam (the pup, the ball, the
// Christmas snowman) are described to the shaders as round cones, and a fragment outside the shed
// tests its ray to the bulb against them. It only does so where the beam reaches, and only against
// the pup's parts once the ray comes near it.

/** The pup's parts: trunk, neck and head, tail, four legs. */
export const PUP_BLOCKERS = 7;
/** The pup, then the ball, then the snowman. */
const COUNT = PUP_BLOCKERS + 2;
const BALL = PUP_BLOCKERS;
const SNOWMAN = PUP_BLOCKERS + 1;
/** A sphere round the whole pup, then two vec4 per cone: each end's centre and radius. */
const VEC4S = 1 + COUNT * 2;

/** Shared by every lit material's uniforms. Cones with radius 0 block nothing. */
export const roomBlockers = new Float32Array(VEC4S * 4);

/** The bulb's radius: the further a shadow falls from what casts it, the softer its edge. */
const BULB_RADIUS = 0.035;

/** Set one end (0 or 1) of cone `i`. */
export function setRoomBlocker(i: number, end: 0 | 1, x: number, y: number, z: number, radius: number): void {
  const at = (1 + i * 2 + end) * 4;
  // (three looks at the first number of a uniform array to tell its type: a NaN would break it)
  const ok = Number.isFinite(x + y + z + radius);
  roomBlockers[at] = ok ? x : 0;
  roomBlockers[at + 1] = ok ? y : 0;
  roomBlockers[at + 2] = ok ? z : 0;
  roomBlockers[at + 3] = ok ? Math.max(0, radius) : 0;
}

/** After the pup's cones are set: the sphere round them all. */
export function boundPupBlockers(): void {
  const b = roomBlockers;
  const ends = PUP_BLOCKERS * 2;
  let x = 0;
  let y = 0;
  let z = 0;
  for (let e = 1; e <= ends; e++) {
    x += b[e * 4] / ends;
    y += b[e * 4 + 1] / ends;
    z += b[e * 4 + 2] / ends;
  }
  let r = 0;
  for (let e = 1; e <= ends; e++) {
    r = Math.max(r, Math.hypot(b[e * 4] - x, b[e * 4 + 1] - y, b[e * 4 + 2] - z) + b[e * 4 + 3]);
  }
  b[0] = x;
  b[1] = y;
  b[2] = z;
  b[3] = r;
}

export function setBallBlocker(pos: { x: number; y: number; z: number }, radius: number): void {
  setRoomBlocker(BALL, 0, pos.x, pos.y, pos.z, radius);
  setRoomBlocker(BALL, 1, pos.x, pos.y, pos.z, radius);
}

/** The snowman (see xmasDecor.ts) tapers from his bottom ball to his head; `shown` 0..1. */
export function setSnowmanBlocker(at: { x: number; z: number }, shown: number): void {
  const s = shown > 0.02 ? Math.min(1, shown) : 0;
  setRoomBlocker(SNOWMAN, 0, at.x, 0.24 * s, at.z, 0.28 * s);
  setRoomBlocker(SNOWMAN, 1, at.x, 0.94 * s, at.z, 0.155 * s);
}

/** GLSL (world space): `tjBlockersClear(p, d)`, how much of the bulb the ray p -> p + d still sees. */
export function roomBlockersGlsl(): string {
  return /* glsl */ `
uniform vec4 tjRoomBlockers[ ${VEC4S} ];

// Shadow (0) of the round cone between spheres a and b on the ray p + t * d, t in 0..1
float tjConeClear( vec3 p, vec3 d, vec4 a, vec4 b ) {
  if ( a.w <= 0.0 ) return 1.0;
  vec3 v = b.xyz - a.xyz;
  vec3 w = p - a.xyz;
  float dd = dot( d, d );
  float dv = dot( d, v );
  float vv = dot( v, v );
  float dw = dot( d, w );
  float vw = dot( v, w );
  // Nearest points of the ray (t) and the axis (s)
  float t = clamp( ( dv * vw - vv * dw ) / max( dd * vv - dv * dv, 1e-6 ), 0.0, 1.0 );
  float s = clamp( ( dv * t + vw ) / max( vv, 1e-6 ), 0.0, 1.0 );
  t = clamp( ( dv * s - dw ) / dd, 0.0, 1.0 );
  float r = mix( a.w, b.w, s );
  float gap = length( w + d * t - v * s );
  float soft = 0.006 + ${BULB_RADIUS.toFixed(4)} * t;
  // (nothing shades its own lit side: there the ray only moves away from the axis)
  float ahead = smoothstep( 0.0, 0.5 * r, t * sqrt( dd ) );
  return 1.0 - ahead * ( 1.0 - smoothstep( r - soft, r + soft, gap ) );
}

float tjBlockersClear( vec3 p, vec3 d ) {
  float clear = tjConeClear( p, d, tjRoomBlockers[ ${1 + BALL * 2} ], tjRoomBlockers[ ${2 + BALL * 2} ] );
  clear *= tjConeClear( p, d, tjRoomBlockers[ ${1 + SNOWMAN * 2} ], tjRoomBlockers[ ${2 + SNOWMAN * 2} ] );
  vec3 c = tjRoomBlockers[ 0 ].xyz - p;
  vec3 off = c - d * clamp( dot( c, d ) / dot( d, d ), 0.0, 1.0 );
  float near = tjRoomBlockers[ 0 ].w + ${(BULB_RADIUS + 0.01).toFixed(4)};
  if ( dot( off, off ) < near * near ) {
    for ( int i = 1; i < ${1 + PUP_BLOCKERS * 2}; i += 2 ) {
      clear *= tjConeClear( p, d, tjRoomBlockers[ i ], tjRoomBlockers[ i + 1 ] );
    }
  }
  return clear;
}
`;
}
