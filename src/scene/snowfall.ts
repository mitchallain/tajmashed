import * as THREE from 'three';
import { mulberry32 } from './noise';
import { SHED } from './dimensions';
import { snowState } from './snowUniforms';
import { bulbGlsl, glowGlsl } from './xmasLights';
import { maskState, roomSpillGlsl } from './interiorLightMask';

// Christmas mode's falling snow and the snow the pup kicks up.
//
// - Falling snow: one Points draw. Each flake has a home in a 28 × 14 × 28 m box of space that
//   repeats across the world, so the box can follow the camera without the flakes moving with it;
//   all the motion (falling, the wind drift, a slow sway) is in the vertex shader. Flakes inside
//   the shed (and under its roof) are hidden. The snow's density follows `amount` (flakes switch
//   on in a fixed order), and the flake count follows the quality setting.
// - Puffs: a small CPU pool of snow dust (paws at speed, landings, the ball, the shake-off spray),
//   also one Points draw, only uploaded while any is alive.
// - The flake the pup is watching (dog.snowFlake) rides in the puff buffer's last slot, a little
//   bigger than the rest so it reads on screen.
//
// Both are lit by a single ambient colour from the scene's lights (setLight) plus the Christmas
// lights' glow near the shed (the same tjXmasGlow the lit materials use, without the normal term) and
// the light from the shed's room, so flakes light up as they fall past the open doorway.

export interface Snowfall {
  falling: THREE.Points;
  puffs: THREE.Points;
  /** 0..1: how hard it's snowing (0 hides the falling snow). */
  setAmount(amount: number): void;
  /** Flakes drawn at full amount (quality setting). */
  setMaxFlakes(n: number): void;
  /** Ambient light on the flakes (linear RGB) and the lights' glow strength. */
  setLight(color: THREE.Color, glow: number): void;
  /** Snow dust kicked up at `pos`: `count` grains, `speed` m/s, `spread` 0..1 sideways. */
  puff(pos: THREE.Vector3, count: number, speed: number, spread?: number): void;
  /** Snow flung off the coat in a ring around `center` (the shake-off). */
  spray(center: THREE.Vector3, count: number): void;
  /** The flake being watched (null: none). */
  setHeroFlake(pos: THREE.Vector3 | null): void;
  update(dt: number, elapsed: number, camera: THREE.Camera): void;
  dispose(): void;
}

export const MAX_FLAKES = 9000;
const BOX = new THREE.Vector3(28, 14, 28);
const PUFFS = 720;

const SHARED_GLSL = /* glsl */ `
uniform vec4 tjSnow;
uniform vec3 uLight;
uniform float uGlow;
${bulbGlsl()}
${glowGlsl()}
${roomSpillGlsl()}
`;

const FALL_VERT = /* glsl */ `
${SHARED_GLSL}
uniform float uTime;
uniform float uScale;
uniform float uAmount;
uniform vec3 uBoxMin;
uniform vec3 uBox;
uniform vec2 uDrift;
attribute vec4 aFlake; // fall speed, sway radius, sway rate, size (m)
attribute float aRank;  // 0..1: order in which flakes appear as the snow thickens
varying float vAlpha;
varying vec3 vColor;
void main() {
  float t = uTime;
  vec3 p = position * uBox;
  p.y -= aFlake.x * t;
  p.xz += uDrift * t + aFlake.y * vec2( sin( t * aFlake.z + aRank * 40.0 ), cos( t * aFlake.z * 0.8 + aRank * 23.0 ) );
  p = uBoxMin + mod( p - uBoxMin, uBox );
  // Not inside the shed, nor under its roof
  bool sheltered = abs( p.x ) < ${(SHED.halfW + SHED.sideOverhang).toFixed(3)} && p.z > ${(-SHED.halfD - SHED.backOverhang).toFixed(3)} && p.z < ${(SHED.halfD + SHED.frontOverhang).toFixed(3)} && p.y < ${SHED.gablePeakY.toFixed(3)} - abs( p.x ) * ${SHED.roofPitch.toFixed(3)};
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float px = aFlake.w * uScale / max( dist, 0.05 );
  // Fade in front of the lens and toward the edge of the box (so the wrap never shows)
  float a = smoothstep( 0.12, 0.7, dist ) * ( 1.0 - smoothstep( 9.0, 13.5, length( p.xz - cameraPosition.xz ) ) );
  a *= step( aRank, uAmount ) * ( sheltered ? 0.0 : 1.0 );
  // Sub-pixel flakes: keep their brightness by fading instead of shrinking
  a *= min( 1.0, px / 1.6 );
  vAlpha = a * 0.94;
  gl_PointSize = a > 0.003 ? clamp( px, 1.8, 42.0 ) : 0.0;
  vColor = uLight * 1.25 + uGlow * 0.42 * tjXmasGlowAt( p, vec3( 0.0, 1.0, 0.0 ), 0.0 ) + 0.3 * tjRoomSpill( p );
}
`;

const PUFF_VERT = /* glsl */ `
${SHARED_GLSL}
uniform float uScale;
attribute vec2 aSizeAlpha;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float px = aSizeAlpha.x * uScale / max( dist, 0.05 );
  float a = aSizeAlpha.y * smoothstep( 0.1, 0.5, dist ) * min( 1.0, px / 1.6 );
  vAlpha = a;
  gl_PointSize = a > 0.003 ? clamp( px, 1.6, 48.0 ) : 0.0;
  vColor = uLight + uGlow * 0.35 * tjXmasGlowAt( position, vec3( 0.0, 1.0, 0.0 ), 0.0 ) + 0.3 * tjRoomSpill( position );
}
`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length( d ) * 2.0;
  float a = vAlpha * ( 1.0 - smoothstep( 0.45, 1.0, r ) );
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( vColor, a );
}
`;

export function createSnowfall(): Snowfall {
  const rng = mulberry32(1225);
  // ---------- Falling snow ----------
  const pos = new Float32Array(MAX_FLAKES * 3);
  const flakes = new Float32Array(MAX_FLAKES * 4);
  const rank = new Float32Array(MAX_FLAKES);
  for (let i = 0; i < MAX_FLAKES; i++) {
    pos.set([rng(), rng(), rng()], i * 3);
    // Big soft flakes fall slower than the small ones
    const size = 0.007 + Math.pow(rng(), 1.8) * 0.011;
    flakes.set([1.28 - size * 36 + rng() * 0.25, 0.04 + rng() * 0.16, 0.6 + rng() * 1.1, size], i * 4);
    rank[i] = rng();
  }
  const fallGeo = new THREE.BufferGeometry();
  fallGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  fallGeo.setAttribute('aFlake', new THREE.BufferAttribute(flakes, 4));
  fallGeo.setAttribute('aRank', new THREE.BufferAttribute(rank, 1));
  fallGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

  const light = { value: new THREE.Color(0.7, 0.72, 0.76) };
  const glow = { value: 0 };
  const scale = { value: 1000 };
  const fallUniforms = {
    tjSnow: { value: snowState }, tjInteriorLight: { value: maskState },
    uLight: light,
    uGlow: glow,
    uScale: scale,
    uTime: { value: 0 },
    uAmount: { value: 0 },
    uBoxMin: { value: new THREE.Vector3() },
    uBox: { value: BOX.clone() },
    // The grass shader's wind direction, a gentle drift
    uDrift: { value: new THREE.Vector2(1, 0.35).normalize().multiplyScalar(0.35) },
  };
  const fallMat = new THREE.ShaderMaterial({
    vertexShader: FALL_VERT,
    fragmentShader: FRAG,
    uniforms: fallUniforms,
    transparent: true,
    depthWrite: false,
  });
  const falling = new THREE.Points(fallGeo, fallMat);
  falling.name = 'Snowfall';
  falling.frustumCulled = false;
  falling.userData.noAO = true;
  falling.renderOrder = 6;
  falling.raycast = () => {};
  falling.visible = false;

  // ---------- Puffs (+ the watched flake in the last slot) ----------
  const pPos = new Float32Array(PUFFS * 3);
  const pSA = new Float32Array(PUFFS * 2);
  const vel = new Float32Array(PUFFS * 3);
  const life = new Float32Array(PUFFS);
  const age = new Float32Array(PUFFS);
  const size0 = new Float32Array(PUFFS);
  const HERO = PUFFS - 1;
  let next = 0;
  let alive = 0;
  const puffGeo = new THREE.BufferGeometry();
  const pPosAttr = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage);
  const pSAAttr = new THREE.BufferAttribute(pSA, 2).setUsage(THREE.DynamicDrawUsage);
  puffGeo.setAttribute('position', pPosAttr);
  puffGeo.setAttribute('aSizeAlpha', pSAAttr);
  puffGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const puffMat = new THREE.ShaderMaterial({
    vertexShader: PUFF_VERT,
    fragmentShader: FRAG,
    uniforms: { tjSnow: { value: snowState }, tjInteriorLight: { value: maskState }, uLight: light, uGlow: glow, uScale: scale },
    transparent: true,
    depthWrite: false,
  });
  const puffs = new THREE.Points(puffGeo, puffMat);
  puffs.name = 'SnowPuffs';
  puffs.frustumCulled = false;
  puffs.userData.noAO = true;
  puffs.renderOrder = 6;
  puffs.raycast = () => {};
  puffs.visible = false;
  let hero: THREE.Vector3 | null = null;
  let heroGlint = 0;

  const emit = (x: number, y: number, z: number, vx: number, vy: number, vz: number, lifeS: number, size: number): void => {
    // (the last slot belongs to the watched flake)
    const i = next;
    next = (next + 1) % HERO;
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
  const camPos = new THREE.Vector3();
  const updateScale = (renderer: THREE.WebGLRenderer, camera: THREE.Camera): void => {
    const cam = camera as THREE.PerspectiveCamera;
    const target = renderer.getRenderTarget();
    const h = target ? target.height : renderer.getDrawingBufferSize(sizeOf).y;
    scale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov ?? 42) / 2));
  };
  falling.onBeforeRender = (renderer, _scene, camera) => updateScale(renderer, camera);
  puffs.onBeforeRender = (renderer, _scene, camera) => updateScale(renderer, camera);

  let amount = 0;
  let maxFlakes = MAX_FLAKES;
  return {
    falling,
    puffs,
    setAmount(a: number) {
      amount = THREE.MathUtils.clamp(a, 0, 1);
      fallUniforms.uAmount.value = amount;
      falling.visible = amount > 0.002;
    },
    setMaxFlakes(n: number) {
      maxFlakes = THREE.MathUtils.clamp(Math.round(n), 0, MAX_FLAKES);
      fallGeo.setDrawRange(0, maxFlakes);
    },
    setLight(color: THREE.Color, g: number) {
      light.value.copy(color);
      glow.value = g;
    },
    puff(p: THREE.Vector3, count: number, speed: number, spread = 0.6) {
      const n = Math.min(Math.round(count), 120);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2;
        const h = speed * (0.3 + Math.random() * 0.7);
        emit(
          p.x + (Math.random() - 0.5) * 0.05,
          p.y + 0.01,
          p.z + (Math.random() - 0.5) * 0.05,
          Math.cos(a) * h * spread,
          h * (0.6 + Math.random() * 0.6),
          Math.sin(a) * h * spread,
          0.5 + Math.random() * 0.7,
          0.006 + Math.random() * 0.012
        );
      }
    },
    spray(c: THREE.Vector3, count: number) {
      const n = Math.min(Math.round(count), 160);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.08 + Math.random() * 0.06;
        const sp = 1.2 + Math.random() * 1.6;
        emit(
          c.x + Math.cos(a) * r,
          c.y + (Math.random() - 0.3) * 0.12,
          c.z + Math.sin(a) * r,
          Math.cos(a) * sp,
          0.4 + Math.random() * 1.2,
          Math.sin(a) * sp,
          0.6 + Math.random() * 0.8,
          0.004 + Math.random() * 0.01
        );
      }
    },
    setHeroFlake(p: THREE.Vector3 | null) {
      hero = p;
    },
    update(dt: number, elapsed: number, camera: THREE.Camera) {
      fallUniforms.uTime.value = elapsed;
      camera.getWorldPosition(camPos);
      fallUniforms.uBoxMin.value.set(camPos.x - BOX.x / 2, 0, camPos.z - BOX.z / 2);

      // Puffs: snow dust settles slowly (light grains, lots of drag)
      if (alive > 0 && dt > 0) {
        const drag = Math.exp(-3 * dt);
        for (let i = 0; i < HERO; i++) {
          if (life[i] <= 0) continue;
          age[i] += dt;
          if (age[i] >= life[i]) {
            life[i] = 0;
            pSA[i * 2 + 1] = 0;
            alive--;
            continue;
          }
          vel[i * 3] *= drag;
          vel[i * 3 + 2] *= drag;
          vel[i * 3 + 1] = vel[i * 3 + 1] * drag - 2.2 * dt;
          pPos[i * 3] += vel[i * 3] * dt;
          pPos[i * 3 + 1] = Math.max(0.004, pPos[i * 3 + 1] + vel[i * 3 + 1] * dt);
          pPos[i * 3 + 2] += vel[i * 3 + 2] * dt;
          const u = age[i] / life[i];
          pSA[i * 2] = size0[i] * (1 + u * 0.8);
          pSA[i * 2 + 1] = 0.85 * Math.pow(1 - u, 1.4);
        }
      }
      if (hero) {
        heroGlint += dt;
        pPos.set([hero.x, hero.y, hero.z], HERO * 3);
        pSA[HERO * 2] = 0.016;
        pSA[HERO * 2 + 1] = 0.95 + 0.05 * Math.sin(heroGlint * 9);
      } else {
        pSA[HERO * 2 + 1] = 0;
      }
      const any = alive > 0 || hero !== null;
      if (any || puffs.visible) {
        pPosAttr.needsUpdate = true;
        pSAAttr.needsUpdate = true;
      }
      puffs.visible = any;
    },
    dispose() {
      fallGeo.dispose();
      fallMat.dispose();
      puffGeo.dispose();
      puffMat.dispose();
    },
  };
}
