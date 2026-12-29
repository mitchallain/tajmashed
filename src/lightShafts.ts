import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { SHED } from './scene/dimensions.ts';

// Sunbeams in the shed's dusty air. At half resolution each view ray is clipped to the room and to
// the scene depth, then stepped through the sun's shadow map: what is lit scatters light toward the
// eye. The step offsets follow a 4x4 pattern that the full-resolution, depth-aware 4x4 filter
// averages out again. Runs after GTAO (occlusion must not darken the air) and before the depth of
// field and bloom.
//
// The scene depth hangs on the target the RenderPass drew into. After GTAO that is the write
// buffer, so the beams are added straight onto the read buffer; without GTAO it is the read buffer
// itself, so the frame is copied across first. Either way the depth is never sampled while attached.

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const f = (v: number): string => v.toFixed(4);
const ROOM = {
  x: SHED.halfW - SHED.wallThickness,
  z: SHED.halfD - SHED.wallThickness,
  y0: SHED.floorTopY,
  peak: SHED.gablePeakY,
};

const MARCH_FRAG = /* glsl */ `
  #include <packing>
  uniform sampler2D tDepth;
  uniform sampler2DShadow tShadow;
  uniform mat4 uShadowMatrix;
  uniform mat4 uProjInv;
  uniform mat4 uCamWorld;
  uniform vec3 uSunDir;
  uniform vec2 uFullSize;
  uniform float cameraNear;
  uniform float cameraFar;
  uniform float uTime;
  const int STEPS = 24;

  // Keep the part of the ray p + t * d where dot(n, x) <= c
  void clipPlane(vec3 n, float c, vec3 p, vec3 d, inout vec2 span) {
    float dist = c - dot(n, p);
    float nd = dot(n, d);
    if (abs(nd) < 1e-6) { if (dist < 0.0) span.y = -1.0; return; }
    if (nd > 0.0) span.y = min(span.y, dist / nd);
    else span.x = max(span.x, dist / nd);
  }
  float bayer4(ivec2 p) {
    int x = p.x & 3;
    int y = p.y & 3;
    int a = x ^ y;
    return float(((a & 1) << 3) | ((y & 1) << 2) | (a & 2) | ((y & 2) >> 1)) / 16.0;
  }
  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 u = fract(p);
    u = u * u * (3.0 - 2.0 * u);
    vec2 e = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash(i), hash(i + e.yxx), u.x), mix(hash(i + e.xyx), hash(i + e.yyx), u.x), u.y),
      mix(mix(hash(i + e.xxy), hash(i + e.yxy), u.x), mix(hash(i + e.xyy), hash(i + e.yyy), u.x), u.y),
      u.z);
  }

  void main() {
    ivec2 full = min(ivec2(gl_FragCoord.xy) * 2, ivec2(uFullSize) - 1);
    float depth = -perspectiveDepthToViewZ(texelFetch(tDepth, full, 0).x, cameraNear, cameraFar);
    vec4 v = uProjInv * vec4((vec2(full) + 0.5) / uFullSize * 2.0 - 1.0, 0.0, 1.0);
    vec3 origin = uCamWorld[3].xyz;
    vec3 dir = mat3(uCamWorld) * (v.xyz / -v.z); // one metre of view depth
    vec2 span = vec2(cameraNear, depth);
    clipPlane(vec3(1.0, 0.0, 0.0), ${f(ROOM.x)}, origin, dir, span);
    clipPlane(vec3(-1.0, 0.0, 0.0), ${f(ROOM.x)}, origin, dir, span);
    clipPlane(vec3(0.0, 0.0, 1.0), ${f(ROOM.z)}, origin, dir, span);
    clipPlane(vec3(0.0, 0.0, -1.0), ${f(ROOM.z)}, origin, dir, span);
    clipPlane(vec3(0.0, -1.0, 0.0), ${f(-ROOM.y0)}, origin, dir, span);
    clipPlane(vec3(${f(SHED.roofPitch)}, 1.0, 0.0), ${f(ROOM.peak)}, origin, dir, span);
    clipPlane(vec3(${f(-SHED.roofPitch)}, 1.0, 0.0), ${f(ROOM.peak)}, origin, dir, span);
    float sum = 0.0;
    if (span.y > span.x) {
      float dt = (span.y - span.x) / float(STEPS);
      float t = span.x + dt * (bayer4(ivec2(gl_FragCoord.xy)) + 0.03);
      for (int i = 0; i < STEPS; i++) {
        vec3 p = origin + dir * t;
        vec3 s = (uShadowMatrix * vec4(p, 1.0)).xyz;
        float lit = texture(tShadow, vec3(s.xy, s.z - 0.0003));
        // Dust hangs in slowly drifting wisps
        if (lit > 0.0) sum += lit * (0.55 + 0.9 * noise(p * 2.6 + vec3(uTime * 0.05, -uTime * 0.03, uTime * 0.04)));
        t += dt;
      }
      float len = length(dir);
      // Forward scattering (Henyey-Greenstein, g = 0.45), 1 when seen from the side
      float g = 0.45;
      float phase = pow((1.0 + g * g) / (1.0 + g * g - 2.0 * g * dot(dir / len, uSunDir)), 1.5);
      sum *= dt * len * phase;
    }
    gl_FragColor = vec4(sum, depth, 0.0, 1.0);
  }
`;

const BLEND_FRAG = /* glsl */ `
  #include <packing>
  uniform sampler2D tShafts;
  uniform sampler2D tDepth;
  uniform vec3 uColor;
  uniform float cameraNear;
  uniform float cameraFar;

  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy);
    float z = -perspectiveDepthToViewZ(texelFetch(tDepth, px, 0).x, cameraNear, cameraFar);
    ivec2 last = textureSize(tShafts, 0) - 1;
    // A box four texels wide that slides with the pixel: each phase of the 4x4 pattern weighs the same
    vec2 p = vec2(px) * 0.5 - 0.5;
    ivec2 b = ivec2(floor(p));
    vec2 u = fract(p);
    float sum = 0.0;
    float wSum = 0.0;
    float plain = 0.0;
    for (int j = -1; j <= 3; j++) {
      float wy = j == -1 ? 1.0 - u.y : j == 3 ? u.y : 1.0;
      for (int i = -1; i <= 3; i++) {
        float wb = wy * (i == -1 ? 1.0 - u.x : i == 3 ? u.x : 1.0);
        vec2 s = texelFetch(tShafts, clamp(b + ivec2(i, j), ivec2(0), last), 0).rg;
        float w = wb * exp(-abs(s.g - z) / max(z, 1e-3) * 24.0);
        plain += s.r * wb;
        sum += s.r * w;
        wSum += w;
      }
    }
    gl_FragColor = vec4(uColor * (wSum > 1e-3 ? sum / wSum : plain / 16.0), 0.0);
  }
`;

const COPY_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2D(tDiffuse, vUv);
  }
`;

/** Light scattered per metre of sunlit air, as a share of the sun's intensity. */
const DENSITY = 0.07;

/**
 * How strong the beams are for a sun of this intensity and height (sine of its elevation): full in
 * the low golden sun, gentler in the afternoon, gone at dusk, by moonlight and under rain cloud.
 */
export function shaftStrength(sunIntensity: number, sunHeight: number): number {
  if (!(sunIntensity > 0)) return 0;
  const bright = THREE.MathUtils.smoothstep(sunIntensity, 0.4, 1.3);
  return bright * THREE.MathUtils.lerp(1, 0.5, THREE.MathUtils.smoothstep(sunHeight, 0.25, 0.55));
}

/** The room can only be seen from inside it, or from in front through the openings. */
export function roomInView(p: { x: number; y: number; z: number }): 'inside' | 'front' | 'no' {
  if (Math.abs(p.x) < SHED.halfW && Math.abs(p.z) < SHED.halfD + 0.1 && p.y < SHED.gablePeakY) return 'inside';
  return p.z > SHED.halfD ? 'front' : 'no';
}

export class LightShaftsPass extends Pass {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sun: THREE.DirectionalLight;
  private readonly getSceneTarget: () => THREE.WebGLRenderTarget | null;
  private readonly quad = new FullScreenQuad();
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
  private readonly march: THREE.ShaderMaterial;
  private readonly blend: THREE.ShaderMaterial;
  private readonly copy: THREE.ShaderMaterial;
  private readonly corner = new THREE.Vector3();
  private readonly box = new THREE.Vector4();
  private time = 0;

  constructor(camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, getSceneTarget: () => THREE.WebGLRenderTarget | null) {
    super();
    this.camera = camera;
    this.sun = sun;
    this.getSceneTarget = getSceneTarget;
    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    this.march = make(MARCH_FRAG, {
      tDepth: { value: null },
      tShadow: { value: null },
      uShadowMatrix: { value: sun.shadow.matrix },
      uProjInv: { value: camera.projectionMatrixInverse },
      uCamWorld: { value: camera.matrixWorld },
      uSunDir: { value: new THREE.Vector3() },
      uFullSize: { value: new THREE.Vector2() },
      cameraNear: { value: 0.1 },
      cameraFar: { value: 100 },
      uTime: { value: 0 },
    });
    this.blend = make(BLEND_FRAG, {
      tShafts: { value: this.target.texture },
      tDepth: { value: null },
      uColor: { value: new THREE.Color() },
      cameraNear: { value: 0.1 },
      cameraFar: { value: 100 },
    });
    this.blend.transparent = true;
    this.blend.blending = THREE.CustomBlending;
    this.blend.blendSrc = THREE.OneFactor;
    this.blend.blendDst = THREE.OneFactor;
    this.copy = make(COPY_FRAG, { tDiffuse: { value: null } });
  }

  setSize(width: number, height: number): void {
    this.target.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
  }

  /** Screen box (0..1: x0, y0, x1, y1) the beams can show in, or false when there is none. */
  private screenBox(): boolean {
    const where = roomInView(this.camera.position);
    if (where === 'no') return false;
    this.box.set(0, 0, 1, 1);
    if (where === 'inside') return true;
    this.box.set(1, 1, 0, 0);
    for (const x of [SHED.door.leftX, SHED.window.rightX]) {
      for (const y of [SHED.floorTopY, SHED.gablePeakY]) {
        this.corner.set(x, y, SHED.halfD).applyMatrix4(this.camera.matrixWorldInverse);
        // A corner beside or behind the lens doesn't project: take the whole frame
        if (this.corner.z > -this.camera.near) {
          this.box.set(0, 0, 1, 1);
          return true;
        }
        this.corner.applyMatrix4(this.camera.projectionMatrix);
        const sx = THREE.MathUtils.clamp(this.corner.x * 0.5 + 0.5, 0, 1);
        const sy = THREE.MathUtils.clamp(this.corner.y * 0.5 + 0.5, 0, 1);
        this.box.set(Math.min(this.box.x, sx), Math.min(this.box.y, sy), Math.max(this.box.z, sx), Math.max(this.box.w, sy));
      }
    }
    return this.box.z > this.box.x && this.box.w > this.box.y;
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, out: THREE.WebGLRenderTarget, boxed: boolean): void {
    if (boxed) {
      const { x, y, z, w } = this.box;
      const x0 = Math.max(0, Math.floor(x * out.width) - 4);
      const y0 = Math.max(0, Math.floor(y * out.height) - 4);
      out.scissor.set(x0, y0, Math.min(out.width, Math.ceil(z * out.width) + 4) - x0, Math.min(out.height, Math.ceil(w * out.height) + 4) - y0);
      out.scissorTest = true;
    }
    this.quad.material = material;
    renderer.setRenderTarget(out);
    this.quad.render(renderer);
    out.scissorTest = false;
    out.scissor.set(0, 0, out.width, out.height);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number): void {
    this.needsSwap = false;
    this.time += deltaTime;
    const { sun, camera } = this;
    const scene = this.getSceneTarget();
    const shadow = sun.castShadow ? sun.shadow.map?.depthTexture : null;
    const sunDir = this.march.uniforms.uSunDir.value as THREE.Vector3;
    sunDir.copy(sun.position).sub(sun.target.position).normalize();
    const strength = shaftStrength(sun.intensity, sunDir.y);
    if (!scene?.depthTexture || !shadow || strength <= 0.002 || !this.screenBox()) return;

    for (const m of [this.march, this.blend]) {
      m.uniforms.tDepth.value = scene.depthTexture;
      m.uniforms.cameraNear.value = camera.near;
      m.uniforms.cameraFar.value = camera.far;
    }
    this.march.uniforms.tShadow.value = shadow;
    this.march.uniforms.uFullSize.value.set(scene.width, scene.height);
    this.march.uniforms.uTime.value = this.time;
    (this.blend.uniforms.uColor.value as THREE.Color).copy(sun.color).multiplyScalar(sun.intensity * strength * DENSITY);

    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    this.draw(renderer, this.march, this.target, true);
    let out = readBuffer;
    if (readBuffer === scene) {
      this.copy.uniforms.tDiffuse.value = readBuffer.texture;
      this.draw(renderer, this.copy, writeBuffer, false);
      out = writeBuffer;
      this.needsSwap = true;
    }
    this.draw(renderer, this.blend, out, true);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.target.dispose();
    this.march.dispose();
    this.blend.dispose();
    this.copy.dispose();
    this.quad.dispose();
  }
}
