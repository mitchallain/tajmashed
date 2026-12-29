import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

// Averages frames for a refined still: every HDR frame is added into one float target (the alpha
// channel counts them), and the average is handed on to bloom and tone mapping.

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ADD_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  varying vec2 vUv;
  void main() {
    // (the limit keeps 64 frames within a half float)
    gl_FragColor = vec4(clamp(texture2D(tDiffuse, vUv).rgb, 0.0, 1000.0), 1.0);
  }
`;

const AVERAGE_FRAG = /* glsl */ `
  uniform sampler2D tSum;
  void main() {
    vec4 sum = texelFetch(tSum, ivec2(gl_FragCoord.xy), 0);
    gl_FragColor = vec4(sum.rgb / max(sum.a, 1.0), 1.0);
  }
`;

export class AccumulatePass extends Pass {
  /** Add the incoming frame (off: only hand on the average so far). */
  add = true;
  /** Hand on the average (off: the frame ends here and the canvas keeps its picture). */
  show = true;

  private readonly sum: THREE.WebGLRenderTarget;
  private readonly adder: THREE.ShaderMaterial;
  private readonly averager: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly clearColor = new THREE.Color();
  private restart = true;

  constructor(renderer: THREE.WebGLRenderer) {
    super();
    const gl = renderer.getContext();
    const float = gl.getExtension('EXT_color_buffer_float') !== null && gl.getExtension('EXT_float_blend') !== null;
    this.sum = new THREE.WebGLRenderTarget(1, 1, {
      type: float ? THREE.FloatType : THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    this.adder = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: VERT,
      fragmentShader: ADD_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    this.averager = new THREE.ShaderMaterial({
      uniforms: { tSum: { value: this.sum.texture } },
      vertexShader: VERT,
      fragmentShader: AVERAGE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
  }

  /** Forget the frames so far. */
  reset(): void {
    this.restart = true;
  }

  /** Free the (large) sum; it comes back with the next frame. */
  release(): void {
    this.sum.dispose();
    this.restart = true;
  }

  setSize(width: number, height: number): void {
    this.sum.setSize(width, height);
    this.restart = true;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    if (this.add) {
      renderer.setRenderTarget(this.sum);
      if (this.restart) {
        renderer.getClearColor(this.clearColor);
        const alpha = renderer.getClearAlpha();
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        renderer.setClearColor(this.clearColor, alpha);
        this.restart = false;
      }
      this.adder.uniforms.tDiffuse.value = readBuffer.texture;
      this.quad.material = this.adder;
      this.quad.render(renderer);
    }
    this.needsSwap = this.show;
    if (this.show) {
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.quad.material = this.averager;
      this.quad.render(renderer);
    }
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.sum.dispose();
    this.adder.dispose();
    this.averager.dispose();
    this.quad.dispose();
  }
}
