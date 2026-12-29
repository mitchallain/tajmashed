import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { BLUR_AT_INFINITY } from './stillSampler.ts';

// Photo-mode depth of field: a single-pass gather bokeh (after Dennis Gustafsson's "Bokeh depth
// of field in a single pass"): samples on a golden-angle spiral out to the largest circle of
// confusion, each one counted where its own blur circle covers the pixel, and background samples
// clamped so they don't bleed over in-focus foreground. It runs on the HDR frame before bloom, so
// bright highlights turn into soft discs.
//
// The scene depth lives on the target the RenderPass drew into, which may also be this pass's
// write buffer (after GTAO swapped): the blur renders into a target of its own and is then copied
// out, so the depth texture is never sampled while it is attached to the bound framebuffer.

const BLUR_FRAG = /* glsl */ `
  #include <packing>
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float cameraNear;
  uniform float cameraFar;
  uniform float uFocus;
  uniform float uBlurScale;
  uniform float uMaxBlur;
  varying vec2 vUv;

  const float GOLDEN_ANGLE = 2.39996323;
  const float RAD_SCALE = 1.0;

  float viewDepth(vec2 uv) {
    return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cameraNear, cameraFar);
  }
  float blurSize(float z) {
    return min(uMaxBlur, uBlurScale * abs(z - uFocus) / max(z, 1e-3));
  }

  void main() {
    float centerDepth = viewDepth(vUv);
    float centerSize = blurSize(centerDepth);
    vec3 color = texture2D(tColor, vUv).rgb;
    float tot = 1.0;
    float radius = RAD_SCALE;
    for (int i = 0; i < 480; i++) {
      if (radius >= uMaxBlur) break;
      float ang = float(i) * GOLDEN_ANGLE;
      vec2 tc = vUv + vec2(cos(ang), sin(ang)) * uTexel * radius;
      vec3 sampleColor = texture2D(tColor, tc).rgb;
      float sampleDepth = viewDepth(tc);
      float sampleSize = blurSize(sampleDepth);
      if (sampleDepth > centerDepth) sampleSize = clamp(sampleSize, 0.0, centerSize * 2.0);
      float m = smoothstep(radius - 0.5, radius + 0.5, sampleSize);
      color += mix(color / tot, sampleColor, m);
      tot += 1.0;
      radius += RAD_SCALE / radius;
    }
    gl_FragColor = vec4(color / tot, 1.0);
  }
`;

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const COPY_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2D(tDiffuse, vUv);
  }
`;

/** Blur limit for frames drawn live. */
export const LIVE_MAX_BLUR = 0.012;

export class DofPass extends Pass {
  /** Focus distance along the view axis (m). */
  focus = 4;
  /** Blur amount 0..1 (0 = everything sharp). */
  aperture = 0.5;
  /** Largest blur radius, as a share of the frame height (the cost grows with its square). */
  maxBlur = LIVE_MAX_BLUR;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly getDepth: () => THREE.DepthTexture | null;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly copyMaterial: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly target: THREE.WebGLRenderTarget;

  constructor(camera: THREE.PerspectiveCamera, getDepth: () => THREE.DepthTexture | null) {
    super();
    this.camera = camera;
    this.getDepth = getDepth;
    this.blurMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uTexel: { value: new THREE.Vector2() },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 100 },
        uFocus: { value: 4 },
        uBlurScale: { value: 0 },
        uMaxBlur: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.copyMaterial = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: VERT,
      fragmentShader: COPY_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  }

  setSize(width: number, height: number): void {
    this.target.setSize(width, height);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const depth = this.getDepth();
    const out = this.renderToScreen ? null : writeBuffer;
    if (!depth || this.aperture <= 0.005) {
      this.copyMaterial.uniforms.tDiffuse.value = readBuffer.texture;
      this.quad.material = this.copyMaterial;
      renderer.setRenderTarget(out);
      this.quad.render(renderer);
      return;
    }
    const u = this.blurMaterial.uniforms;
    const h = readBuffer.height;
    // Blur sizes scale with the frame, so a high-resolution capture looks like the preview
    const maxBlur = Math.max(2, this.maxBlur * h);
    u.tColor.value = readBuffer.texture;
    u.tDepth.value = depth;
    u.uTexel.value.set(1 / readBuffer.width, 1 / h);
    u.cameraNear.value = this.camera.near;
    u.cameraFar.value = this.camera.far;
    u.uFocus.value = Math.max(0.1, this.focus);
    u.uMaxBlur.value = maxBlur;
    u.uBlurScale.value = this.aperture * BLUR_AT_INFINITY * h;
    this.quad.material = this.blurMaterial;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    this.copyMaterial.uniforms.tDiffuse.value = this.target.texture;
    this.quad.material = this.copyMaterial;
    renderer.setRenderTarget(out);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.target.dispose();
    this.blurMaterial.dispose();
    this.copyMaterial.dispose();
    this.quad.dispose();
  }
}
