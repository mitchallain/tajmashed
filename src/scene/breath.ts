import * as THREE from 'three';
import { createBreathPuffs, type BreathInput, type BreathPuffs } from './breathPuffs.ts';
import { maskState, roomSpillGlsl } from './interiorLightMask';
import { snowState } from './snowUniforms';
import { bulbGlsl, glowGlsl } from './xmasLights';

// Draws the pup's breath (breathPuffs.ts): one Points draw of soft, faint sprites, hidden while
// there is none. Like the snowflakes (snowfall.ts) it is lit by the sky, the Christmas lights and the
// shed's room, so at night it shows by the shed and is lost in the dark of the lawn.

export interface Breath {
  points: THREE.Points;
  puffs: BreathPuffs;
  /** `light`: the sky's light on the vapour (linear RGB); `glow`: the Christmas lights' strength. */
  update(dt: number, now: BreathInput, light: THREE.Color, glow: number): void;
}

const VERT = /* glsl */ `
  uniform vec4 tjSnow;
  uniform float uScale;
  uniform vec3 uLight;
  uniform float uGlow;
  attribute vec2 aSizeAlpha;
  varying float vAlpha;
  varying vec3 vColor;
  ${bulbGlsl()}
  ${glowGlsl()}
  ${roomSpillGlsl()}
  void main() {
    vec4 mv = viewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = aSizeAlpha.x * uScale / max(-mv.z, 0.05);
    vAlpha = aSizeAlpha.y * smoothstep(0.15, 0.5, -mv.z);
    vColor = uLight + uGlow * 0.6 * tjXmasGlowAt(position, vec3(0.0, 1.0, 0.0), 0.0) + 0.3 * tjRoomSpill(position);
    gl_PointSize = vAlpha > 0.001 ? clamp(px, 2.0, 400.0) : 0.0;
  }
`;

const FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float a = vAlpha * max(0.0, exp(-dot(d, d) * 14.0) - 0.0302);
    if (a < 0.001) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

export function createBreath(): Breath {
  const puffs = createBreathPuffs();
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(puffs.xyz, 3).setUsage(THREE.DynamicDrawUsage);
  const sizeAlpha = new THREE.BufferAttribute(puffs.sizeAlpha, 2).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pos);
  geo.setAttribute('aSizeAlpha', sizeAlpha);
  const uniforms = { tjSnow: { value: snowState }, tjInteriorLight: { value: maskState }, uGlow: { value: 0 }, uScale: { value: 1000 }, uLight: { value: new THREE.Color() } };
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    // The scene's alpha says how much ambient occlusion a pixel takes: leave it alone
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'Breath';
  points.frustumCulled = false;
  points.userData.noAO = true;
  points.renderOrder = 7;
  points.raycast = () => {};
  points.visible = false;
  const size = new THREE.Vector2();
  points.onBeforeRender = (renderer, _scene, camera) => {
    const target = renderer.getRenderTarget();
    const h = target ? target.height : renderer.getDrawingBufferSize(size).y;
    uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov ?? 42) / 2));
  };
  return {
    points,
    puffs,
    update(dt, now, light, glow) {
      puffs.update(dt, now);
      points.visible = puffs.alive > 0;
      if (!points.visible) return;
      uniforms.uLight.value.copy(light);
      uniforms.uGlow.value = glow;
      pos.needsUpdate = true;
      sizeAlpha.needsUpdate = true;
    },
  };
}
