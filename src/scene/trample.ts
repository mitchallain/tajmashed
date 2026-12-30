import * as THREE from 'three';

// Interactive grass: a small top-down "trample" texture over the yard. Each frame it fades a little
// toward zero (the blades spring back over ~10–20 s) and whatever presses on the lawn (the pup's
// paws, its body lying in a nap, the rolling ball) is stamped into it. The grass vertex shader
// reads it next to the wind and lays the blades over.
//
// Texel: R = how flat (0..1), GB = the way the blades are pushed (x, z), weighted by R. Stamps are
// alpha-blended over the old value, so a fresh press replaces the old direction, and the fade
// scales all three channels alike (the direction survives it).

/** The square of ground the field covers (world XZ, metres): the yard out to both fence runs. */
const MIN_X = -7.6;
const MIN_Z = -6.8;
const SIZE = 19.6;
const RES = 512;
/** Spring-back time constant (s). */
const RECOVER_TAU = 7;
/** Christmas mode: finer texels for crisp paw prints in the snow. */
export const SNOW_RES = 1024;
/** The fade runs at most this often (s): a half-float texel can't hold tinier per-frame steps. */
const FADE_STEP = 1 / 30;
const MAX_STAMPS = 48;

export interface TrampleField {
  /** Uniforms for the grass shader (shared objects: assign them, don't copy). */
  readonly uniforms: {
    uTrample: { value: THREE.Texture };
    uTrampleXform: { value: THREE.Vector4 };
    /** One texel in uv units. */
    uTrampleTexel: { value: number };
  };
  /**
   * Press an ellipse of grass down this frame: radii along the yaw's x / forward axes, `strength`
   * per second (how fast it flattens), `dir` the way the blades go (unit, or 0 to splay them out).
   */
  stamp(x: number, z: number, radiusX: number, radiusZ: number, yaw: number, strength: number, dirX: number, dirZ: number, dt: number): void;
  /** Fade the field and draw this frame's stamps into it (before the scene renders). */
  update(renderer: THREE.WebGLRenderer, dt: number): void;
  /** Texels per side (clears the field). */
  setResolution(res: number): void;
  /** How long (time constant, s) a press takes to recover: the grass springs back, snow fills in. */
  setRecoverTime(tau: number): void;
  /** Wipe every press (on the next update). */
  clear(): void;
  dispose(): void;
}

export function createTrampleField(): TrampleField {
  const target = new THREE.WebGLRenderTarget(RES, RES, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
  });
  target.texture.name = 'GrassTrample';

  const scene = new THREE.Scene();
  const camera = new THREE.Camera();

  // Fade: multiply the whole field by k (dst * src colour)
  const fadeMat = new THREE.ShaderMaterial({
    uniforms: { uK: { value: 1 } },
    vertexShader: /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uK; void main() { gl_FragColor = vec4(uK, uK, uK, 1.0); }`,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
  });
  const fade = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fadeMat);
  fade.frustumCulled = false;
  fade.renderOrder = 0;
  scene.add(fade);

  // Stamps: one instanced quad per press, written straight in field space
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  const aCenter = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAMPS * 2), 2);
  const aRadius = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAMPS * 2), 2);
  const aYawAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAMPS * 2), 2);
  const aDir = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAMPS * 2), 2);
  for (const a of [aCenter, aRadius, aYawAlpha, aDir]) a.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aCenter', aCenter);
  geo.setAttribute('aRadius', aRadius);
  geo.setAttribute('aYawAlpha', aYawAlpha);
  geo.setAttribute('aDir', aDir);
  geo.instanceCount = 0;
  const stampMat = new THREE.ShaderMaterial({
    uniforms: { uXform: { value: new THREE.Vector4(MIN_X, MIN_Z, 1 / SIZE, 1 / SIZE) } },
    vertexShader: /* glsl */ `
      attribute vec2 aCenter;
      attribute vec2 aRadius;
      attribute vec2 aYawAlpha;
      attribute vec2 aDir;
      uniform vec4 uXform;
      varying vec2 vQ;
      varying vec2 vRadial;
      varying vec2 vDir;
      varying float vAlpha;
      void main() {
        // Quad corners at 1.3x the radii leave room for the soft edge
        vec2 q = position.xy * 1.3;
        vec2 local = q * aRadius;
        float c = cos(aYawAlpha.x);
        float s = sin(aYawAlpha.x);
        // Yaw about +Y: local x -> (c, -s), local forward (z) -> (s, c) in world XZ
        vec2 w = vec2(local.x * c + local.y * s, -local.x * s + local.y * c);
        vQ = q;
        vRadial = w;
        vDir = aDir;
        vAlpha = aYawAlpha.y;
        vec2 uv = (aCenter + w - uXform.xy) * uXform.zw;
        gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vQ;
      varying vec2 vRadial;
      varying vec2 vDir;
      varying float vAlpha;
      void main() {
        float d = length(vQ);
        float a = vAlpha * (1.0 - smoothstep(0.55, 1.0, d));
        if (a <= 0.0) discard;
        // Pushed along the motion; a still press splays the blades outward from its middle
        vec2 dir = dot(vDir, vDir) > 0.01 ? vDir : (length(vRadial) > 1e-4 ? normalize(vRadial) : vec2(0.0));
        gl_FragColor = vec4(1.0, dir, a);
      }`,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
  });
  const stamps = new THREE.Mesh(geo, stampMat);
  stamps.frustumCulled = false;
  stamps.renderOrder = 1;
  scene.add(stamps);

  let count = 0;
  let fadeAcc = 0;
  let recoverTau = RECOVER_TAU;
  let pendingClear = false;
  const clearColor = new THREE.Color();
  /** Nothing to fade or stamp (a fully recovered field): skip the passes. */
  let idleFor = Infinity;

  const uniforms = {
    uTrample: { value: target.texture as THREE.Texture },
    uTrampleXform: { value: new THREE.Vector4(MIN_X, MIN_Z, 1 / SIZE, 1 / SIZE) },
    uTrampleTexel: { value: 1 / RES },
  };

  return {
    uniforms,
    stamp(x, z, rx, rz, yaw, strength, dirX, dirZ, dt) {
      if (count >= MAX_STAMPS || dt <= 0) return;
      if (![x, z, rx, rz, yaw, strength, dirX, dirZ].every(Number.isFinite)) return;
      if (x < MIN_X || x > MIN_X + SIZE || z < MIN_Z || z > MIN_Z + SIZE) return;
      const i = count++;
      aCenter.setXY(i, x, z);
      aRadius.setXY(i, Math.max(rx, 0.01), Math.max(rz, 0.01));
      // strength is per second: the press builds up over the frames it lasts
      aYawAlpha.setXY(i, yaw, 1 - Math.exp(-strength * dt));
      aDir.setXY(i, dirX, dirZ);
    },
    update(renderer, dt) {
      if (pendingClear) {
        pendingClear = false;
        const prevTarget = renderer.getRenderTarget();
        const prevAlpha = renderer.getClearAlpha();
        renderer.getClearColor(clearColor);
        renderer.setRenderTarget(target);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(prevTarget);
        renderer.setClearColor(clearColor, prevAlpha);
      }
      if (dt > 0) fadeAcc += dt;
      // (slow recovery fades in coarser steps, each still big enough for a half-float texel)
      const doFade = fadeAcc >= Math.max(FADE_STEP, recoverTau * 0.003) && idleFor < recoverTau * 8;
      if (count === 0 && !doFade) {
        if (dt > 0) idleFor += dt;
        return;
      }
      if (count > 0) idleFor = 0;
      else idleFor += dt;
      fadeMat.uniforms.uK.value = doFade ? Math.exp(-fadeAcc / recoverTau) : 1;
      fade.visible = doFade;
      if (doFade) fadeAcc = 0;
      geo.instanceCount = count;
      stamps.visible = count > 0;
      for (const a of [aCenter, aRadius, aYawAlpha, aDir]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, count * 2);
        a.needsUpdate = true;
      }
      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      count = 0;
    },
    setResolution(res: number) {
      const r = Math.max(64, Math.round(res));
      if (r === target.width) return;
      target.setSize(r, r);
      uniforms.uTrampleTexel.value = 1 / r;
      pendingClear = true;
      idleFor = Infinity;
    },
    setRecoverTime(tau: number) {
      if (Number.isFinite(tau) && tau > 0) recoverTau = tau;
    },
    clear() {
      pendingClear = true;
      count = 0;
      idleFor = Infinity;
    },
    dispose() {
      target.dispose();
      geo.dispose();
      quad.dispose();
      fade.geometry.dispose();
      fadeMat.dispose();
      stampMat.dispose();
    },
  };
}

/** GLSL for the grass vertex shader: how flat the lawn is at `p` (x) and which way (yz). */
export const TRAMPLE_GLSL = /* glsl */ `
uniform sampler2D uTrample;
uniform vec4 uTrampleXform;
vec3 tjTrample(vec2 p) {
  vec2 uv = (p - uTrampleXform.xy) * uTrampleXform.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
  vec3 t = textureLod(uTrample, uv, 0.0).rgb;
  float f = clamp(t.r, 0.0, 1.0);
  vec2 dir = t.gb / max(t.r, 1e-3);
  float l = length(dir);
  return vec3(f, l > 1.0 ? dir / l : dir);
}
`;
