import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { Pass } from 'three/addons/postprocessing/Pass.js';
import type { QualitySettings, ShadowMode } from './settings';
import { AccumulatePass } from './accumulatePass';
import { DofPass, LIVE_MAX_BLUR } from './dofPass';
import { LightShaftsPass } from './lightShafts';
import { BLUR_AT_INFINITY, STILL_SAMPLES, SUN_ANGULAR_RADIUS, lensFill, lensRadius, shearProjection, stillSample, type View } from './stillSampler.ts';

const SHADOW_MAP_SIZE: Record<Exclude<ShadowMode, 'off'>, number> = {
  low: 1024,
  medium: 2048,
  high: 4096,
};
// PCF kernel radius is in shadow texels: keep penumbrae the same width in world units.
const SHADOW_RADIUS_AT_4K = 2.5;
// Below this the sun/moon contributes nothing visible (dusk band around t = 0.72): skip its shadow map.
const SHADOW_MIN_SUN_INTENSITY = 0.01;

// Adaptive resolution: hold the frame time between these bounds (ms).
const SLOW_FRAME_MS = 1000 / 42;
const FAST_FRAME_MS = 1000 / 56;
const MIN_PIXEL_RATIO = 0.6;
const MIN_SCALE = 0.5;

/**
 * Joint-bilateral upsample of the half-resolution GTAO result: each full-resolution pixel blends
 * the 4 nearest half-res AO texels weighted by bilinear distance, plane distance to the full-res
 * surface, and agreement between the half-res pre-pass normal and a full-res normal reconstructed
 * from `tFullDepth`. Depth-only upsampling blurs across continuous seams (baseboard/floor, mat
 * edge, thin ledges) and leaves sawtooth teeth along grazing bevels; adding the reconstructed
 * normal rejects mismatched faces cleanly. Where no texel matches (e.g. `noAO` fur or grass) it
 * falls back to depth-only bilateral and then bilinear. Blending state is copied from GTAO's own
 * blend material (multiplies the AO into the frame).
 */
function createBilateralBlendMaterial(base: THREE.ShaderMaterial): THREE.ShaderMaterial {
  const m = base.clone();
  m.uniforms = {
    tDiffuse: { value: null },
    intensity: { value: 1 },
    tHalfDepth: { value: null },
    tHalfNormal: { value: null },
    tFullDepth: { value: null },
    halfSize: { value: new THREE.Vector2(1, 1) },
    fullSize: { value: new THREE.Vector2(1, 1) },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 100 },
    cameraProjectionMatrixInverse: { value: new THREE.Matrix4() },
  };
  m.fragmentShader = /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tHalfDepth;
    uniform sampler2D tHalfNormal;
    uniform sampler2D tFullDepth;
    uniform vec2 halfSize;
    uniform vec2 fullSize;
    uniform float intensity;
    uniform float cameraNear;
    uniform float cameraFar;
    uniform mat4 cameraProjectionMatrixInverse;
    varying vec2 vUv;

    float linearDepth(float d) {
      return -perspectiveDepthToViewZ(d, cameraNear, cameraFar);
    }

    vec3 viewPosFromDepth(vec2 uv, float d) {
      vec4 clip = vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
      vec4 vp = cameraProjectionMatrixInverse * clip;
      return vp.xyz / vp.w;
    }

    vec3 fullNormalFromDepth(ivec2 p, ivec2 maxP, vec3 ce) {
      float l1 = texelFetch(tFullDepth, clamp(p - ivec2(1, 0), ivec2(0), maxP), 0).x;
      float r1 = texelFetch(tFullDepth, clamp(p + ivec2(1, 0), ivec2(0), maxP), 0).x;
      float b1 = texelFetch(tFullDepth, clamp(p - ivec2(0, 1), ivec2(0), maxP), 0).x;
      float t1 = texelFetch(tFullDepth, clamp(p + ivec2(0, 1), ivec2(0), maxP), 0).x;
      vec2 inv = 1.0 / fullSize;
      vec3 dL = ce - viewPosFromDepth(vUv - vec2(inv.x, 0.0), l1);
      vec3 dR = viewPosFromDepth(vUv + vec2(inv.x, 0.0), r1) - ce;
      vec3 dB = ce - viewPosFromDepth(vUv - vec2(0.0, inv.y), b1);
      vec3 dT = viewPosFromDepth(vUv + vec2(0.0, inv.y), t1) - ce;
      vec3 dpdx = abs(dL.z) < abs(dR.z) ? dL : dR;
      vec3 dpdy = abs(dB.z) < abs(dT.z) ? dB : dT;
      vec3 n = cross(dpdx, dpdy);
      float len = length(n);
      return len > 1e-6 ? n / len : vec3(0.0, 0.0, 1.0);
    }

    void main() {
      ivec2 maxFull = ivec2(fullSize) - 1;
      ivec2 pf = clamp(ivec2(vUv * fullSize), ivec2(0), maxFull);
      float dFull = texelFetch(tFullDepth, pf, 0).x;
      float zFull = linearDepth(dFull);
      vec3 vpFull = viewPosFromDepth(vUv, dFull);
      vec3 nFull = fullNormalFromDepth(pf, maxFull, vpFull);
      // Scale tolerances by the world-space height of one half-res texel at zFull so telephoto
      // lenses (small projection inverse) stay just as crisp around casings and props as wide views.
      float halfPxWorld = 2.0 * zFull * abs(cameraProjectionMatrixInverse[1][1]) / max(halfSize.y, 1.0);
      float planePhi = max(0.012, 3.0 * halfPxWorld);
      float depthPhi = max(0.02, 5.0 * halfPxWorld);

      vec2 p = vUv * halfSize - 0.5;
      vec2 b = floor(p);
      vec2 f = p - b;
      ivec2 maxCoord = ivec2(halfSize) - 1;

      vec4 bilinear = vec4(0.0);
      vec4 depthOnly = vec4(0.0);
      float wDepthSum = 0.0;
      vec4 sum = vec4(0.0);
      float wSum = 0.0;
      for (int i = 0; i < 4; i++) {
        ivec2 o = ivec2(i & 1, i >> 1);
        ivec2 c = clamp(ivec2(b) + o, ivec2(0), maxCoord);
        vec4 ao = texelFetch(tDiffuse, c, 0);
        float dH = texelFetch(tHalfDepth, c, 0).x;
        float z = linearDepth(dH);
        vec2 uvH = (vec2(c) + 0.5) / halfSize;
        vec3 vpH = viewPosFromDepth(uvH, dH);
        vec3 nH = unpackRGBToNormal(texelFetch(tHalfNormal, c, 0).rgb);

        float wb = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
        float wd = wb * exp(-abs(z - zFull) / depthPhi);
        vec3 dv = vpFull - vpH;
        float planeDist = max(abs(dot(dv, nFull)), abs(dot(dv, nH)));
        float wp = exp(-planeDist / planePhi);
        float wn = pow(max(dot(nFull, nH), 0.0), 4.0);
        float w = wb * wp * wn;

        bilinear += ao * wb;
        depthOnly += ao * wd;
        wDepthSum += wd;
        sum += ao * w;
        wSum += w;
      }
      vec4 fallback = wDepthSum > 1e-4 ? depthOnly / wDepthSum : bilinear;
      vec4 texel = wSum > 1e-3 ? sum / wSum : fallback;
      gl_FragColor = vec4(mix(vec3(1.0), texel.rgb, intensity), texel.a);
    }`;
  m.needsUpdate = true;
  return m;
}

export interface FrameStats {
  fps: number;
  frameMs: number;
  /** GPU time per frame from timer queries (ms), or null when the browser doesn't expose it. */
  gpuMs: number | null;
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
  width: number;
  height: number;
}

/** What a refined still is taken of: the camera, the depth of field and the size of the frame. */
export interface StillView extends View {
  /** Focus distance (m). */
  focus: number;
  /** Background blur, 0..1. */
  aperture: number;
  /** Changes with the frame size and the quality settings: a still doesn't survive either. */
  version: number;
}

export interface CaptureOptions {
  /** Largest long side (pixels); at least the current resolution is used. */
  maxLongSide?: number;
  /** Stop adding frames after this long (ms). */
  budgetMs?: number;
  /** Called with the capture's drawing-buffer height before it renders (e.g. to pick LODs for it). */
  beforeRender?: (heightPx: number) => void;
  onProgress?: (share: number) => void;
}

export interface QualityManagerOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  /** Called after a sustained period of very low FPS at the lowest adaptive resolution. */
  onStruggling?: () => void;
}

export class QualityManager {
  readonly composer: EffectComposer;
  settings!: QualitySettings;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sun: THREE.DirectionalLight;
  private readonly onStruggling?: () => void;

  private gtaoPass: GTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private dofPass: DofPass | null = null;
  private dofOn = false;
  private shaftsPass: LightShaftsPass | null = null;
  /** Half-resolution AO upsamples against the full-resolution scene depth. */
  private aoWantsDepth = false;
  /** The composer target the RenderPass drew the scene (and its depth) into this frame. */
  private sceneTarget: THREE.WebGLRenderTarget | null = null;
  /** Pixel ratio forced for a high-resolution capture. */
  private capturePr: number | null = null;
  private stillPass: AccumulatePass | null = null;
  /** Shifts the AO noise from frame to frame of a still, so that it averages out too. */
  private readonly aoNoiseShift = { value: new THREE.Vector2() };
  private version = 0;
  private bloomStrength = 0.08;
  private aoScale = 1;

  // shadow map scheduling
  private shadowFrame = 0;
  private shadowStale = true;

  // adaptive resolution state
  private scale = 1;
  private frameEma = 16.7;
  private sinceChange = 0;
  private raiseBlockedFor = 0;
  private lastChangeWasRaise = false;
  private slowAtMinFor = 0;

  // stats
  private statFrames = 0;
  private statTime = 0;

  // GPU timer queries (EXT_disjoint_timer_query_webgl2), only while stats are shown
  private gl: WebGL2RenderingContext;
  private timerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private pendingQueries: WebGLQuery[] = [];
  private gpuSamples: number[] = [];
  readonly stats: FrameStats = { fps: 0, frameMs: 0, gpuMs: null, drawCalls: 0, triangles: 0, pixelRatio: 1, width: 0, height: 0 };

  constructor(opts: QualityManagerOptions) {
    this.renderer = opts.renderer;
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.sun = opts.sun;
    this.onStruggling = opts.onStruggling;

    this.renderer.info.autoReset = false;
    // Shadow map updates are scheduled per frame in scheduleShadowUpdate()
    this.renderer.shadowMap.autoUpdate = false;
    this.gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.timerExt = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');

    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(this.renderer, target);
    const renderPass = new RenderPass(this.scene, this.camera);
    const baseRenderPass = renderPass.render.bind(renderPass);
    renderPass.render = (renderer, writeBuffer, readBuffer, ...rest: unknown[]) => {
      this.sceneTarget = readBuffer;
      (baseRenderPass as (...a: unknown[]) => void)(renderer, writeBuffer, readBuffer, ...rest);
    };
    this.composer.addPass(renderPass);
    // Scene alpha carries GTAO participation, never page transparency (also when AO is off).
    const output = new OutputPass();
    output.material.fragmentShader = output.material.fragmentShader.replace(
      'gl_FragColor = texture2D( tDiffuse, vUv );',
      'gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb, 1.0);'
    );
    this.composer.addPass(output);
  }

  /** Apply all knobs live. Safe to call repeatedly; only changed parts are rebuilt. */
  apply(next: QualitySettings): void {
    const prev = this.settings;
    this.settings = { ...next };
    this.version++;

    if (!prev || prev.maxPixelRatio !== next.maxPixelRatio || prev.adaptiveResolution !== next.adaptiveResolution) {
      this.scale = 1;
      this.slowAtMinFor = 0;
      this.resize();
    }
    if (!prev || prev.antialias !== next.antialias) this.setMsaa(next.antialias);
    if (!prev || prev.ambientOcclusion !== next.ambientOcclusion) this.setAo(next.ambientOcclusion);
    if (!prev || prev.lightShafts !== next.lightShafts) this.setLightShafts(next.lightShafts);
    if (!prev || prev.bloom !== next.bloom) this.setBloom(next.bloom);
    if (!prev || prev.shadows !== next.shadows) this.setShadows(next.shadows);
    if (!next.showStats) {
      this.gpuSamples.length = 0;
      this.stats.gpuMs = null;
    }
  }

  setBloomStrength(strength: number): void {
    this.bloomStrength = strength;
    if (this.bloomPass) this.bloomPass.strength = strength;
  }

  /**
   * Photo-mode depth of field. `focus` is the distance along the view axis (m), `aperture` the
   * blur amount 0..1. Only built and run while on.
   */
  setDof(on: boolean, focus = 4, aperture = 0.5): void {
    if (on && !this.dofPass) {
      this.dofPass = new DofPass(this.camera, () => this.sceneTarget?.depthTexture ?? null);
      const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      this.dofPass.setSize(size.x, size.y);
      this.insertBeforeAny(this.dofPass, [this.stillPass, this.bloomPass]);
    }
    if (this.dofPass) {
      this.dofPass.enabled = on;
      this.dofPass.focus = focus;
      this.dofPass.aperture = aperture;
    }
    if (on !== this.dofOn) {
      this.dofOn = on;
      this.syncSceneDepth();
    }
  }

  /** The view as it is now, for a still. */
  stillView(): StillView {
    const { camera, dofPass, dofOn } = this;
    return {
      position: camera.position.clone(),
      quaternion: camera.quaternion.clone(),
      projection: camera.projectionMatrix.clone(),
      focus: dofPass && dofOn ? dofPass.focus : 4,
      aperture: dofPass && dofOn ? dofPass.aperture : 0,
      version: this.version,
    };
  }

  /**
   * Add frame `i` (of about `count`; 0 starts over) to a refined still of `view`. Each frame is taken
   * from another spot on the lens, with the sun at another spot of its disc and a shift within the
   * pixel; their average has real lens blur, shadows that soften with distance and clean edges.
   * `show` puts the average so far on the canvas; otherwise that keeps its picture.
   */
  addStillFrame(view: StillView, i: number, count: number, show: boolean): void {
    const { camera, sun, dofPass, composer } = this;
    if (!this.stillPass) {
      this.stillPass = new AccumulatePass(this.renderer);
      this.stillPass.enabled = false;
      this.insertBeforeAny(this.stillPass, [this.bloomPass]);
    }
    const pass = this.stillPass;
    if (i === 0) pass.reset();
    const at = stillSample(i);

    const position = camera.position.clone();
    const quaternion = camera.quaternion.clone();
    const projection = camera.projectionMatrix.clone();
    const sunPosition = sun.position.clone();
    const shadowRadius = sun.shadow.radius;
    const dof = dofPass && { focus: dofPass.focus, aperture: dofPass.aperture };

    camera.position.copy(view.position);
    camera.quaternion.copy(view.quaternion);
    camera.projectionMatrix.copy(view.projection);
    const lens = lensRadius(view.aperture, view.focus, view.projection.elements[5]);
    const [dx, dy] = [at.lens[0] * lens, at.lens[1] * lens];
    camera.translateX(dx).translateY(dy);
    const { width, height } = composer.renderTarget1;
    shearProjection(camera.projectionMatrix, dx, dy, view.focus, (2 * at.pixel[0]) / width, (2 * at.pixel[1]) / height);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    if (dofPass) {
      const share = view.aperture * lensFill(count);
      dofPass.focus = view.focus;
      dofPass.aperture = share;
      dofPass.maxBlur = 1.5 * share * BLUR_AT_INFINITY;
    }

    if (this.renderer.shadowMap.enabled && sun.intensity > SHADOW_MIN_SUN_INTENSITY) {
      const toSun = sunPosition.clone().sub(sun.target.position);
      const reach = toSun.length() * SUN_ANGULAR_RADIUS;
      const side = new THREE.Vector3(toSun.z, 0, -toSun.x).normalize();
      const up = new THREE.Vector3().crossVectors(toSun, side).normalize();
      sun.position.addScaledVector(side, at.sun[0] * reach).addScaledVector(up, at.sun[1] * reach);
      // The sun's disc does the softening now (under cloud the wide blur stays)
      sun.shadow.radius = Math.max(1, shadowRadius - 1.5);
      this.renderer.shadowMap.needsUpdate = true;
    }
    // (GTAO's noise tile is 5 x 5: 25 frames see all of it)
    this.aoNoiseShift.value.set(i % 5, Math.floor(i / 5) % 5);

    pass.add = true;
    pass.show = show;
    try {
      this.renderer.info.reset();
      this.renderStillPasses(composer.passes.filter((p) => p.enabled && (show || !this.isFinishing(p))));
    } finally {
      this.aoNoiseShift.value.set(0, 0);
      sun.position.copy(sunPosition);
      sun.shadow.radius = shadowRadius;
      if (dofPass && dof) {
        dofPass.focus = dof.focus;
        dofPass.aperture = dof.aperture;
        dofPass.maxBlur = LIVE_MAX_BLUR;
      }
      camera.position.copy(position);
      camera.quaternion.copy(quaternion);
      camera.projectionMatrix.copy(projection);
      camera.projectionMatrixInverse.copy(projection).invert();
      camera.updateMatrixWorld();
      // The shadow map is the last sample's: a live frame needs its own, and adaptive resolution
      // must not take these frames for normal ones
      this.shadowStale = true;
      this.frameEma = (SLOW_FRAME_MS + FAST_FRAME_MS) * 0.5;
      this.sinceChange = 0;
    }
  }

  /** Put the still's average on the canvas (again). */
  showStill(): void {
    if (!this.stillPass) return;
    this.stillPass.add = false;
    this.stillPass.show = true;
    this.renderStillPasses(this.composer.passes.filter((p) => p.enabled && this.isFinishing(p)));
  }

  /** Free the still's memory. */
  releaseStill(): void {
    this.stillPass?.release();
  }

  private isFinishing(pass: Pass): boolean {
    return pass === this.bloomPass || pass === this.composer.passes[this.composer.passes.length - 1];
  }

  /** Run the still pass and only these others. */
  private renderStillPasses(others: Pass[]): void {
    const { passes } = this.composer;
    const enabled = passes.map((p) => p.enabled);
    for (const p of passes) p.enabled = p === this.stillPass || others.includes(p);
    try {
      this.composer.render(0);
    } finally {
      passes.forEach((p, i) => (p.enabled = enabled[i]));
    }
  }

  private insertBeforeAny(pass: Pass, others: (Pass | null)[]): void {
    const { passes } = this.composer;
    const at = others.map((p) => (p ? passes.indexOf(p) : -1)).filter((i) => i >= 0);
    this.composer.insertPass(pass, Math.min(passes.length - 1, ...at));
  }

  /**
   * Take a photo of the current view: a refined still at up to `maxLongSide` pixels, one frame of it
   * per animation frame, for as long as the time budget allows. The caller must not render or change
   * the scene until this resolves; a copy of the canvas stays up meanwhile. The PNG is encoded after
   * that (`blob`). MSAA is dropped for very large frames: the shifted frames antialias anyway, and
   * the multisampled HDR targets would need hundreds of MB.
   */
  async capture(opts: CaptureOptions = {}): Promise<{ blob: Promise<Blob | null>; width: number; height: number; samples: number }> {
    const { maxLongSide = 3840, budgetMs = 10000, beforeRender, onProgress } = opts;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const gl = this.gl;
    const limit = Math.min(maxLongSide, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, this.renderer.capabilities.maxTextureSize);
    const current = this.pixelRatio;
    const pr = Math.max(current, Math.min(limit / Math.max(w, h), current * 3));
    const canvas = this.renderer.domElement;

    const view = this.stillView();
    this.renderLive();
    const cover = document.createElement('canvas');
    cover.className = 'capture-cover';
    cover.width = canvas.width;
    cover.height = canvas.height;
    cover.getContext('2d')?.drawImage(canvas, 0, 0);
    canvas.after(cover);

    this.capturePr = pr;
    try {
      if (this.settings.antialias > 0 && w * h * pr * pr > 6e6) this.setMsaa(0);
      this.applySize(w, h);
      beforeRender?.(canvas.height);
      const start = performance.now();
      let count = STILL_SAMPLES;
      let samples = 0;
      while (samples < count) {
        this.addStillFrame(view, samples, count, false);
        samples++;
        onProgress?.(samples / count);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const spent = performance.now() - start;
        if (spent > budgetMs) break;
        // The first frames tell how many there is time for
        if (samples === 4) count = THREE.MathUtils.clamp(Math.floor((budgetMs / spent) * samples), samples, STILL_SAMPLES);
      }
      this.showStill();
      const { width, height } = canvas;
      // toBlob snapshots the drawing buffer synchronously; only the PNG encoding is async
      const blob = new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      return { blob, width, height, samples };
    } finally {
      this.capturePr = null;
      this.releaseStill();
      this.setMsaa(this.settings.antialias);
      this.resize();
      // (resizing wiped the canvas)
      this.renderLive();
      cover.remove();
    }
  }

  /** One plain frame, outside the frame loop. */
  private renderLive(): void {
    this.renderer.info.reset();
    if (this.renderer.shadowMap.enabled && this.sun.intensity > SHADOW_MIN_SUN_INTENSITY) this.renderer.shadowMap.needsUpdate = true;
    this.composer.render(0);
  }

  get pixelRatio(): number {
    if (this.capturePr !== null) return this.capturePr;
    const base = Math.min(window.devicePixelRatio || 1, this.settings.maxPixelRatio);
    const pr = base * (this.settings.adaptiveResolution ? this.scale : 1);
    return Math.max(Math.min(base, MIN_PIXEL_RATIO), pr);
  }

  resize(): void {
    // (a capture catches up with the window when it's done)
    if (this.capturePr === null) this.applySize(window.innerWidth, window.innerHeight);
  }

  private applySize(w: number, h: number): void {
    const pr = this.pixelRatio;
    this.version++;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.stats.pixelRatio = pr;
    this.stats.width = Math.round(w * pr);
    this.stats.height = Math.round(h * pr);
  }

  /** Render one frame through the post chain; `frameMs` is the wall time since the last frame. */
  render(dt: number, frameMs: number): void {
    // Before drawing: an adaptive-resolution step (or the automatic preset step-down) resizes the
    // canvas, and resizing wipes its drawing buffer. Done after the draw, the browser would show
    // that empty buffer for a frame (the page's dark background flashed through).
    this.trackFrame(frameMs);
    this.renderer.info.reset();
    const timing = this.settings.showStats && this.timerExt !== null && this.pendingQueries.length < 4;
    let query: WebGLQuery | null = null;
    if (timing) {
      query = this.gl.createQuery();
      if (query) this.gl.beginQuery(this.timerExt!.TIME_ELAPSED_EXT, query);
    }
    this.scheduleShadowUpdate();
    this.composer.render(dt);
    if (query) {
      this.gl.endQuery(this.timerExt!.TIME_ELAPSED_EXT);
      this.pendingQueries.push(query);
    }
    this.pollGpuTimers();
    this.stats.drawCalls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
  }

  // -------------------------------------------------------------------------
  /**
   * Request a sun shadow-map update for this frame: every frame, or every other frame with
   * shadowHalfRate, and never while the light is dark. The RenderPass consumes needsUpdate, so the
   * GTAO normal pre-pass (which renders the scene again) doesn't re-render the shadow map.
   */
  private scheduleShadowUpdate(): void {
    const sm = this.renderer.shadowMap;
    if (!sm.enabled) return;
    const lit = this.sun.intensity > SHADOW_MIN_SUN_INTENSITY;
    this.shadowFrame = (this.shadowFrame + 1) & 1;
    const due = !this.settings.shadowHalfRate || this.shadowFrame === 0 || this.shadowStale;
    if (lit && due) sm.needsUpdate = true;
    // A map skipped while dark (the light may have moved since) is refreshed on the first lit frame
    this.shadowStale = !lit;
  }

  private pollGpuTimers(): void {
    const gl = this.gl;
    while (this.pendingQueries.length > 0) {
      const q = this.pendingQueries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(this.timerExt!.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      this.pendingQueries.shift();
      if (!disjoint) {
        this.gpuSamples.push(ns / 1e6);
        if (this.gpuSamples.length >= 20) {
          this.stats.gpuMs = this.gpuSamples.reduce((a, b) => a + b, 0) / this.gpuSamples.length;
          this.gpuSamples.length = 0;
        }
      }
    }
  }

  private trackFrame(ms: number): void {
    // Ignore hitches from tab switches, shader compiles, settings changes
    if (!(ms > 0) || ms > 250) return;

    this.statFrames++;
    this.statTime += ms;
    if (this.statTime >= 500) {
      this.stats.fps = (this.statFrames * 1000) / this.statTime;
      this.stats.frameMs = this.statTime / this.statFrames;
      this.statFrames = 0;
      this.statTime = 0;
    }

    this.frameEma += (ms - this.frameEma) * 0.06;
    this.sinceChange += ms / 1000;
    this.raiseBlockedFor = Math.max(0, this.raiseBlockedFor - ms / 1000);
    if (!this.settings.adaptiveResolution) return;

    if (this.frameEma > SLOW_FRAME_MS && this.sinceChange > 0.9) {
      if (this.scale > MIN_SCALE + 1e-3) {
        // A drop shortly after raising means the higher step doesn't fit: stop probing for a while
        if (this.lastChangeWasRaise && this.sinceChange < 3.5) this.raiseBlockedFor = 25;
        this.lastChangeWasRaise = false;
        this.setScale(this.scale * 0.85);
      } else {
        this.slowAtMinFor += this.sinceChange;
        this.sinceChange = 0;
        // ~18 fps or worse even at the lowest resolution for several seconds
        if (this.frameEma > 1000 / 22 && this.slowAtMinFor > 5) {
          this.slowAtMinFor = 0;
          this.onStruggling?.();
        }
      }
    } else if (this.frameEma < FAST_FRAME_MS && this.sinceChange > 2.5 && this.scale < 1 && this.raiseBlockedFor <= 0) {
      this.lastChangeWasRaise = true;
      this.setScale(Math.min(1, this.scale * 1.1));
    }
  }

  private setScale(s: number): void {
    const clamped = THREE.MathUtils.clamp(s, MIN_SCALE, 1);
    this.sinceChange = 0;
    if (Math.abs(clamped - this.scale) < 1e-3) return;
    this.scale = clamped;
    this.frameEma = (SLOW_FRAME_MS + FAST_FRAME_MS) * 0.5; // fresh measurement window
    this.resize();
  }

  private setMsaa(samples: number): void {
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples !== samples) {
        rt.samples = samples;
        rt.dispose(); // GL storage is recreated with the new sample count on next use
      }
    }
  }

  private setAo(mode: QualitySettings['ambientOcclusion']): void {
    if (mode === 'off') {
      if (this.gtaoPass) this.gtaoPass.enabled = false;
      this.aoWantsDepth = false;
      this.syncSceneDepth();
      return;
    }
    this.aoScale = mode === 'half' ? 0.5 : 1;
    this.aoWantsDepth = this.aoScale < 1;
    this.syncSceneDepth();
    if (!this.gtaoPass) this.gtaoPass = this.createGtao();
    this.gtaoPass.enabled = true;
    // The denoise radius is in AO-target texels: keep half-res narrower to hold a matching
    // on-screen blur without smearing across edges (depthPhi 0.05 m stops cross-object bleed).
    // (More GTAO samples were tried too: 24/32 darken the far lawn.)
    this.gtaoPass.updatePdMaterial({ radius: this.aoScale < 1 ? 4 : 6 });
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.gtaoPass.setSize(size.x, size.y);
  }

  private createGtao(): GTAOPass {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const pass = new GTAOPass(this.scene, this.camera, size.x, size.y);
    pass.blendIntensity = 0.85;
    pass.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: 16 });
    // Smooth vertex normals on thin 3-sided tree twigs can face slightly away from the camera on
    // grazing front-facing triangles, making GTAO's hemisphere integral negative (clamped to 0 =
    // pure black) and stamping 2–4 px dark specks onto the noAO leaf cards in front of them. Keep
    // viewNormal in the camera-facing hemisphere; surfaces already facing the camera are untouched.
    pass.gtaoMaterial.fragmentShader = pass.gtaoMaterial.fragmentShader.replace(
      'vec3 viewNormal = getViewNormal(vUv);',
      `vec3 viewNormal = getViewNormal(vUv);
      #if PERSPECTIVE_CAMERA == 1
        vec3 tjViewDir = normalize(-viewPos.xyz);
      #else
        vec3 tjViewDir = vec3(0.0, 0.0, 1.0);
      #endif
      float tjNdV = dot(viewNormal, tjViewDir);
      if (tjNdV < 0.05) {
        viewNormal = normalize(viewNormal + tjViewDir * (0.25 - tjNdV));
      }`
    );
    pass.gtaoMaterial.needsUpdate = true;
    // three's denoiser turns its sample disc per pixel by a matrix that isn't a rotation (r187:
    // mat2(x, -y, x, y)), which squashes the disc towards a line and leaves the AO noise as grain
    // along wall corners and around props. Same samples, proper rotation.
    pass.pdMaterial.fragmentShader = pass.pdMaterial.fragmentShader.replace(
      'mat2(noiseVec.x, -noiseVec.y, noiseVec.x, noiseVec.y)',
      'mat2(noiseVec.x, -noiseVec.y, noiseVec.y, noiseVec.x)'
    );
    for (const m of [pass.gtaoMaterial, pass.pdMaterial]) {
      m.uniforms.uNoiseShift = this.aoNoiseShift;
      m.fragmentShader = m.fragmentShader
        .replace('uniform sampler2D tNoise;', 'uniform sampler2D tNoise;\nuniform vec2 uNoiseShift;')
        .replace('vUv * resolution / noiseResolution', '(vUv * resolution + uNoiseShift) / noiseResolution');
    }
    pass.pdMaterial.needsUpdate = true;
    // (the denoise radius depends on the AO resolution: see setAo; depthPhi is plane distance in m,
    // kept tight so half-res denoising doesn't bleed across 3–4 cm casings or ladder rails)
    pass.updatePdMaterial({ lumaPhi: 10, depthPhi: 0.028, normalPhi: 3, rings: 2, samples: 16 });

    // Half-resolution AO: the normal/depth pre-pass, AO and denoise run at aoScale and the blend
    // pass upsamples into the full-resolution frame (depth-aware, see the `pass.render` wrapper below).
    const baseSetSize = pass.setSize.bind(pass);
    pass.setSize = (w: number, h: number) =>
      baseSetSize(Math.max(1, Math.round(w * this.aoScale)), Math.max(1, Math.round(h * this.aoScale)));

    // Animated alpha-tested geometry (wind-blown grass, fur shells, leaf cards) would not match
    // GTAO's static normal pre-pass, so those meshes opt out via userData.noAO. Meshes the single
    // override material can't draw correctly (GPU-skinned ones) bring their own pre-pass material
    // as userData.aoMaterial (with allowOverride = false), swapped in for the pre-pass only. The
    // lists are collected lazily (after the whole scene is built) and cached.
    let noAOObjects: THREE.Object3D[] | null = null;
    let aoMaterialMeshes: THREE.Mesh[] = [];
    const swappedMaterials: THREE.Material[] = [];
    const internals = pass as unknown as {
      _overrideVisibility: () => void;
      _restoreVisibility: () => void;
      _visibilityCache: THREE.Object3D[];
    };
    const baseOverride = internals._overrideVisibility.bind(pass);
    const baseRestore = internals._restoreVisibility.bind(pass);
    internals._overrideVisibility = () => {
      baseOverride();
      if (!noAOObjects) {
        noAOObjects = [];
        aoMaterialMeshes = [];
        this.scene.traverse((o) => {
          if (o.userData.noAO) noAOObjects!.push(o);
          else if (o.userData.aoMaterial && (o as THREE.Mesh).isMesh) aoMaterialMeshes.push(o as THREE.Mesh);
        });
      }
      for (const o of noAOObjects) {
        if (o.visible) {
          o.visible = false;
          internals._visibilityCache.push(o);
        }
      }
      for (const m of aoMaterialMeshes) {
        swappedMaterials.push(m.material as THREE.Material);
        m.material = m.userData.aoMaterial as THREE.Material;
      }
    };
    internals._restoreVisibility = () => {
      baseRestore();
      for (let i = 0; i < swappedMaterials.length; i++) aoMaterialMeshes[i].material = swappedMaterials[i];
      swappedMaterials.length = 0;
    };

    // Half resolution: depth-aware upsample against the full-resolution scene depth, which the
    // RenderPass leaves in readBuffer.depthTexture (see setSceneDepthTexture).
    const plainBlend = pass.blendMaterial;
    const bilateralBlend = createBilateralBlendMaterial(plainBlend);
    // Fur writes depth in the scene but is absent from the normal pre-pass. Even a perfect
    // upsample would stamp the bare skin, door panels, etc. onto the coat. The resolved scene
    // alpha is the fraction of samples NOT covered by fur. Apply AO only to that fraction.
    // GTAO copies readBuffer to writeBuffer before blending, so readBuffer is safe to sample.
    for (const blend of [plainBlend, bilateralBlend]) {
      blend.uniforms.tScene = { value: null };
      blend.fragmentShader = 'uniform sampler2D tScene;\n' + blend.fragmentShader.replace(
        'texel.rgb, intensity)',
        'texel.rgb, intensity * clamp(texture2D(tScene, vUv).a, 0.0, 1.0))'
      );
    }
    const baseRender = pass.render.bind(pass);
    pass.render = (
      renderer: THREE.WebGLRenderer,
      writeBuffer: THREE.WebGLRenderTarget,
      readBuffer: THREE.WebGLRenderTarget,
      ...rest: unknown[]
    ) => {
      const fullDepth = readBuffer.depthTexture;
      if (this.aoScale < 1 && fullDepth) {
        const u = bilateralBlend.uniforms;
        u.tFullDepth.value = fullDepth;
        u.tHalfDepth.value = pass.depthTexture;
        u.tHalfNormal.value = pass.normalTexture;
        u.halfSize.value.set(pass.pdRenderTarget.width, pass.pdRenderTarget.height);
        u.fullSize.value.set(readBuffer.width, readBuffer.height);
        u.cameraNear.value = this.camera.near;
        u.cameraFar.value = this.camera.far;
        u.cameraProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse);
        pass.blendMaterial = bilateralBlend;
      } else {
        pass.blendMaterial = plainBlend;
      }
      pass.blendMaterial.uniforms.tScene.value = readBuffer.texture;
      (baseRender as (...a: unknown[]) => void)(renderer, writeBuffer, readBuffer, ...rest);
    };

    // Keep pass order: Render -> GTAO -> light shafts -> DOF -> still -> Bloom -> Output
    this.composer.insertPass(pass, 1);
    return pass;
  }

  private syncSceneDepth(): void {
    this.setSceneDepthTexture(this.aoWantsDepth || this.dofOn || this.shaftsPass?.enabled === true);
  }

  /** Attach (or drop) a depth texture on the composer targets so passes can read scene depth. */
  private setSceneDepthTexture(on: boolean): void {
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (!!rt.depthTexture === on) continue;
      rt.depthTexture?.dispose();
      rt.depthTexture = on ? new THREE.DepthTexture(rt.width, rt.height) : null;
      rt.dispose(); // GL framebuffer is rebuilt with the new depth attachment on next use
    }
  }

  private setLightShafts(on: boolean): void {
    if (on && !this.shaftsPass) {
      this.shaftsPass = new LightShaftsPass(this.camera, this.sun, () => this.sceneTarget);
      // Right after GTAO (which goes in at 1, also when it is switched on later)
      this.composer.insertPass(this.shaftsPass, this.gtaoPass ? this.composer.passes.indexOf(this.gtaoPass) + 1 : 1);
    }
    if (this.shaftsPass) this.shaftsPass.enabled = on;
    this.syncSceneDepth();
  }

  private setBloom(on: boolean): void {
    if (!on) {
      if (this.bloomPass) this.bloomPass.enabled = false;
      return;
    }
    if (!this.bloomPass) {
      const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), this.bloomStrength, 0.5, 0.92);
      const outputIndex = this.composer.passes.length - 1;
      this.composer.insertPass(this.bloomPass, outputIndex);
    }
    this.bloomPass.enabled = true;
    this.bloomPass.strength = this.bloomStrength;
  }

  private setShadows(mode: ShadowMode): void {
    const enabled = mode !== 'off';
    const castChanged = this.sun.castShadow !== enabled;
    this.renderer.shadowMap.enabled = enabled;
    this.sun.castShadow = enabled;
    if (enabled) {
      const size = SHADOW_MAP_SIZE[mode];
      if (this.sun.shadow.mapSize.x !== size) {
        this.sun.shadow.mapSize.set(size, size);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
      this.sun.shadow.radius = Math.max(1, (SHADOW_RADIUS_AT_4K * size) / 4096);
    }
    this.renderer.shadowMap.needsUpdate = true;
    if (castChanged) {
      // Shadow sampling is compiled into every lit program
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (!m) return;
        for (const mat of Array.isArray(m) ? m : [m]) mat.needsUpdate = true;
      });
    }
  }
}
