import * as THREE from 'three';
import { roomInView, shaftStrength } from '../lightShafts.ts';
import { SHED } from './dimensions.ts';
import { mulberry32 } from './noise.ts';

// Dust motes in the shed's sunbeams: one Points draw, animated in the vertex shader. They fill the
// whole room and drift through it on a slow, shared air current, but each one is only drawn while
// the sun's shadow map says it is lit, so they sparkle inside the beams of lightShafts.ts and
// vanish at the edges. A mote is smaller than a pixel from most places: its sprite never gets
// smaller than MIN_PX and dims instead, so they don't flicker and the far ones melt into the beam.

export interface DustMotesController {
  points: THREE.Points;
  /** `on`: the Sunbeams knob. Hidden with the beams: dim sun, no shadows, room out of view. */
  update(elapsed: number, on: boolean, camera: THREE.Camera): void;
}

const COUNT = 3200;
const MIN_PX = 3;

const INSET = 0.02;
/** The box the motes wrap round in (the shader drops those above the roof slopes). */
export const DUST_BOX = {
  min: [-(SHED.halfW - SHED.wallThickness - INSET), SHED.floorTopY + INSET, -(SHED.halfD - SHED.wallThickness - INSET)],
  size: [2 * (SHED.halfW - SHED.wallThickness - INSET), SHED.gablePeakY - SHED.floorTopY - 0.2, 2 * (SHED.halfD - SHED.wallThickness - INSET)],
} as const;

const f = (v: number): string => v.toFixed(4);
const v3 = (v: readonly number[]): string => `vec3(${v.map(f).join(', ')})`;

const VERT = /* glsl */ `
  uniform float uTime;
  uniform float uScale;
  uniform sampler2DShadow tShadow;
  uniform mat4 uShadowMatrix;
  uniform vec3 uSunDir;
  attribute vec4 aDrift; // own velocity (m/s), phase
  attribute vec3 aMote;  // diameter (m), tumble rate, brightness
  varying float vLight;

  void main() {
    const vec3 size = ${v3(DUST_BOX.size)};
    // position is 0..1 across the box
    vec3 u = fract(position + (vec3(0.011, -0.004, 0.008) + aDrift.xyz) * uTime / size);
    vec3 p = ${v3(DUST_BOX.min)} + u * size;
    // Fade in and out where it wraps round, and under the roof
    vec3 edge = smoothstep(vec3(0.0), vec3(0.04), min(u, 1.0 - u));
    float light = edge.x * edge.y * edge.z;
    // A lazy eddy, shared by neighbours
    p += 0.05 * sin(p.yzx * 2.3 + vec3(0.21, 0.17, 0.13) * uTime + vec3(0.0, 2.1, 4.2));
    light *= smoothstep(0.0, 0.1, ${f(SHED.gablePeakY - 0.06)} - abs(p.x) * ${f(SHED.roofPitch)} - p.y);

    vec4 mv = viewMatrix * vec4(p, 1.0);
    // (one drifting right past the lens would be a big blob)
    light *= smoothstep(0.2, 0.6, -mv.z);
    if (light > 0.0) {
      vec3 s = (uShadowMatrix * vec4(p, 1.0)).xyz;
      light *= texture(tShadow, vec3(s.xy, s.z - 0.0003));
    }
    // Forward scattering, as in the beams, and a glint as the flake tumbles
    float g = 0.45;
    float phase = pow((1.0 + g * g) / (1.0 + g * g - 2.0 * g * dot(normalize(p - cameraPosition), uSunDir)), 1.5);
    float glint = pow(abs(sin(uTime * aMote.y + aDrift.w)), 6.0);
    float px = aMote.x * uScale / max(-mv.z, 0.01);
    float shown = clamp(px, ${f(MIN_PX)}, 12.0);
    vLight = light * phase * aMote.z * (0.45 + 1.4 * glint) * min(1.0, px * px / (shown * shown));

    gl_PointSize = shown;
    gl_Position = vLight > 0.002 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vLight;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float a = exp(-dot(d, d) * 16.0) - 0.0183;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColor * a * vLight, 0.0);
  }
`;

/** Brightness of a full-size mote as a share of the sun's intensity. */
const LEVEL = 3.2;

export function createDustMotes(sun: THREE.DirectionalLight): DustMotesController {
  const rng = mulberry32(5023);
  const pos = new Float32Array(COUNT * 3);
  const drift = new Float32Array(COUNT * 4);
  const mote = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    pos.set([rng(), rng(), rng()], i * 3);
    drift.set([(rng() - 0.5) * 0.02, (rng() - 0.5) * 0.012, (rng() - 0.5) * 0.02, rng() * Math.PI], i * 4);
    // Mostly specks, a few bits of fluff
    mote.set([0.0024 + 0.004 * Math.pow(rng(), 3), 0.25 + rng() * 0.9, 0.4 + rng() * 0.6], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aDrift', new THREE.BufferAttribute(drift, 4));
  geo.setAttribute('aMote', new THREE.BufferAttribute(mote, 3));
  const centre = new THREE.Vector3().fromArray(DUST_BOX.min.map((m, i) => m + DUST_BOX.size[i] / 2));
  // (the object stands at the room's middle, so it sorts behind the window glass from outside)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.hypot(...DUST_BOX.size) / 2 + 0.1);

  const uniforms = {
    uTime: { value: 0 },
    // Drawing-buffer height / (2 tan(fov/2)): world size -> pixels at unit depth (set per frame)
    uScale: { value: 1000 },
    tShadow: { value: null as THREE.Texture | null },
    uShadowMatrix: { value: sun.shadow.matrix },
    uSunDir: { value: new THREE.Vector3() },
    uColor: { value: new THREE.Color() },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    // Added to the colour only: the scene's alpha says how much ambient occlusion a pixel takes
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'DustMotes';
  points.position.copy(centre);
  points.userData.noAO = true;
  points.raycast = () => {};
  points.visible = false;
  const size = new THREE.Vector2();

  points.onBeforeRender = (renderer, _scene, camera) => {
    // By now this frame's shadow map has been drawn
    uniforms.tShadow.value = sun.shadow.map?.depthTexture ?? null;
    if (!uniforms.tShadow.value) uniforms.uColor.value.setScalar(0);
    const target = renderer.getRenderTarget();
    const h = target ? target.height : renderer.getDrawingBufferSize(size).y;
    uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov ?? 42) / 2));
  };

  return {
    points,
    update(elapsed, on, camera) {
      points.visible = false;
      if (!on || !sun.castShadow || roomInView(camera.position) === 'no') return;
      const dir = uniforms.uSunDir.value.copy(sun.position).sub(sun.target.position).normalize();
      const strength = shaftStrength(sun.intensity, dir.y);
      if (strength <= 0.002) return;
      points.visible = true;
      uniforms.uTime.value = elapsed;
      uniforms.uColor.value.copy(sun.color).multiplyScalar(sun.intensity * strength * LEVEL);
    },
  };
}
