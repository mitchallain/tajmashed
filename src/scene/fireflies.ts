import * as THREE from 'three';
import { mulberry32 } from './noise';
import { SHED } from './dimensions';

// Fireflies over the lawn after dusk: one Points draw, animated entirely in the vertex shader.
// Each one drifts on its own slow Lissajous loop around a home spot and flashes on its own
// period (a quick swell and fade, some species with a double flash). The flash is an HDR colour,
// so with bloom on (Medium and up) it glows; the soft sprite halo carries it on Low.

export interface FirefliesController {
  points: THREE.Points;
  /** `amount` 0..1: how dark it is (0 hides them). */
  update(elapsed: number, amount: number): void;
}

const COUNT = 90;

const VERT = /* glsl */ `
  uniform float uTime;
  uniform float uScale;
  attribute vec4 aMotion; // x/z drift radius, bob height, speed
  attribute vec4 aFlash;  // period, phase, double-flash, brightness
  varying float vFlash;

  void main() {
    float t = uTime * aMotion.w;
    vec3 p = position + vec3(
      sin(t * 0.71 + aFlash.y * 6.283) * aMotion.x + sin(t * 0.23 + 1.7) * aMotion.x * 0.5,
      sin(t * 0.53 + aFlash.y * 11.0) * aMotion.z,
      cos(t * 0.61 + aFlash.y * 4.1) * aMotion.y + cos(t * 0.19 + 0.4) * aMotion.y * 0.5
    );
    float f = fract(uTime / aFlash.x + aFlash.y);
    float flash = exp(-pow((f - 0.08) / 0.05, 2.0));
    flash += aFlash.z * 0.8 * exp(-pow((f - 0.24) / 0.04, 2.0));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    // Fade out right in front of the lens (a flash there would fill the frame with bloom)
    vFlash = flash * aFlash.w * smoothstep(0.8, 2.2, -mv.z);
    gl_Position = projectionMatrix * mv;
    // Sprite ~16 cm across (glow halo included), at least 3 px so distant flashes still register
    gl_PointSize = clamp(0.16 * uScale / -mv.z, 3.0, 64.0) * step(0.003, vFlash);
  }
`;

const FRAG = /* glsl */ `
  uniform float uAmount;
  uniform vec3 uColor;
  varying float vFlash;

  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d) * 4.0;
    float core = exp(-r2 * 60.0);
    float halo = exp(-r2 * 7.0) * 0.4;
    float a = (core * 7.0 + halo) * vFlash * uAmount;
    if (a < 0.002) discard;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

export function createFireflies(): FirefliesController {
  const rng = mulberry32(7719);
  const pos = new Float32Array(COUNT * 3);
  const motion = new Float32Array(COUNT * 4);
  const flash = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    let x: number;
    let z: number;
    const r = rng();
    if (r < 0.2) {
      // Around the liriope at the shed's front-left corner and along the left side
      x = -3.6 + rng() * 2.0;
      z = SHED.halfD - 0.8 + rng() * 2.2;
    } else if (r < 0.32) {
      // Along the back fence line behind the shed (seen from the 3/4 views)
      x = -5 + rng() * 11;
      z = -4.2 + rng() * 1.6;
    } else {
      // Over the front lawn, thinning toward the camera
      x = -5.2 + rng() * 10.6;
      z = 2.9 + Math.pow(rng(), 1.4) * 6.2;
    }
    // Most hover low over the grass, a few drift up toward the eaves
    const y = 0.25 + Math.pow(rng(), 2.2) * 1.8;
    pos.set([x, y, z], i * 3);
    motion.set([0.3 + rng() * 0.6, 0.3 + rng() * 0.6, 0.08 + rng() * 0.18, 0.35 + rng() * 0.5], i * 4);
    flash.set([2.6 + rng() * 4.2, rng(), rng() < 0.3 ? 1 : 0, 0.55 + rng() * 0.45], i * 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aMotion', new THREE.BufferAttribute(motion, 4));
  geo.setAttribute('aFlash', new THREE.BufferAttribute(flash, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 3), 12);

  const uniforms = {
    uTime: { value: 0 },
    uAmount: { value: 1 },
    // Drawing-buffer height / (2 tan(fov/2)): world size -> pixels at unit depth (set per frame)
    uScale: { value: 1000 },
    uColor: { value: new THREE.Color(0xd4ff63).multiplyScalar(1.6) },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'Fireflies';
  points.userData.noAO = true;
  points.renderOrder = 5;
  points.raycast = () => {};
  const size = new THREE.Vector2();

  points.onBeforeRender = (renderer, _scene, camera) => {
    const cam = camera as THREE.PerspectiveCamera;
    renderer.getDrawingBufferSize(size);
    const target = renderer.getRenderTarget();
    const h = target ? target.height : size.y;
    uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov ?? 42) / 2));
  };

  return {
    points,
    update(elapsed: number, amount: number) {
      uniforms.uTime.value = elapsed;
      uniforms.uAmount.value = amount;
      points.visible = amount > 0.005;
    },
  };
}
