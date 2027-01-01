import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, detectGpu, loadSettings, settingsFromPreset, type GpuEnv, type QualitySettings } from '../src/settings.ts';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

/** A settings blob as stored before the shadowHalfRate knob existed. */
function storeLegacy(settings: QualitySettings, userChosen = true): void {
  const legacy: Partial<QualitySettings> = { ...settings };
  delete legacy.shadowHalfRate;
  delete legacy.lightShafts;
  delete legacy.reflections;
  store.set('tajmashed.quality.v1', JSON.stringify({ settings: legacy, userChosen }));
}

describe('quality settings', () => {
  beforeEach(() => store.clear());

  it('half-rate shadows on Low/Medium only', () => {
    assert.equal(PRESETS.low.shadowHalfRate, true);
    assert.equal(PRESETS.medium.shadowHalfRate, true);
    assert.equal(PRESETS.high.shadowHalfRate, false);
    assert.equal(PRESETS.ultra.shadowHalfRate, false);
  });

  it('a stored preset without the new knob still matches its own preset', () => {
    for (const id of ['low', 'medium', 'high', 'ultra'] as const) {
      // detected tier deliberately differs from the stored preset
      storeLegacy(settingsFromPreset(id));
      const loaded = loadSettings(id === 'low' ? 'ultra' : 'low');
      assert.equal(loaded.settings.preset, id);
      assert.equal(loaded.settings.shadowHalfRate, PRESETS[id].shadowHalfRate);
      assert.equal(loaded.settings.lightShafts, id === 'high' || id === 'ultra');
      assert.equal(loaded.settings.reflections, id === 'high' || id === 'ultra');
      assert.equal(loaded.userChosen, true);
    }
  });

  it('a stored custom blob without the knob takes it from the detected tier', () => {
    storeLegacy({ ...settingsFromPreset('high'), grassDensity: 0.5, preset: 'custom' });
    const loaded = loadSettings('medium');
    assert.equal(loaded.settings.preset, 'custom');
    assert.equal(loaded.settings.shadowHalfRate, true);
  });

  it('an explicit stored value wins and turns a preset into custom', () => {
    store.set(
      'tajmashed.quality.v1',
      JSON.stringify({ settings: { ...settingsFromPreset('high'), shadowHalfRate: true }, userChosen: true })
    );
    const loaded = loadSettings('high');
    assert.equal(loaded.settings.shadowHalfRate, true);
    assert.equal(loaded.settings.preset, 'custom');
  });
});

/** Minimal WebGL stand-in: a renderer string (exposed via WEBGL_debug_renderer_info) plus extension names. */
function fakeGl(renderer: string, extensions: string[] = []): WebGL2RenderingContext {
  const UNMASKED_RENDERER_WEBGL = 0x9246;
  const all = ['WEBGL_debug_renderer_info', ...extensions];
  return {
    RENDERER: 0x1f01,
    getExtension: (name: string) => (name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL } : all.includes(name) ? {} : null),
    getSupportedExtensions: () => all,
    getParameter: (p: number) => (p === UNMASKED_RENDERER_WEBGL ? renderer : 'WebKit WebGL'),
  } as unknown as WebGL2RenderingContext;
}

const desktop: GpuEnv = { touch: false, smallScreen: false };
const tablet: GpuEnv = { touch: true, smallScreen: false };
const ASTC = 'WEBGL_compressed_texture_astc';

describe('GPU detection', () => {
  it('Safari "Apple GPU" is Apple Silicon only with ASTC', () => {
    assert.equal(detectGpu(fakeGl('Apple GPU', [ASTC]), desktop).tier, 'high');
    // Intel-era Mac in Safari (Iris or Radeon Pro, both masked as "Apple GPU")
    assert.equal(detectGpu(fakeGl('Apple GPU'), desktop).tier, 'low');
    // iPad (desktop UA, touch) stays low either way
    assert.equal(detectGpu(fakeGl('Apple GPU', [ASTC]), tablet).tier, 'low');
  });

  it('Chrome on Macs reports the real GPU', () => {
    assert.equal(detectGpu(fakeGl('ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)'), desktop).tier, 'high');
    assert.equal(detectGpu(fakeGl('ANGLE (Intel Inc., Intel(R) Iris(TM) Graphics 550, OpenGL 4.1)'), desktop).tier, 'low');
    assert.equal(detectGpu(fakeGl('ANGLE (ATI Technologies Inc., AMD Radeon Pro 460 OpenGL Engine, OpenGL 4.1)'), desktop).tier, 'medium');
  });

  it('other tiers', () => {
    assert.equal(detectGpu(fakeGl('ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Ti (0x00002482) Direct3D11 vs_5_0 ps_5_0, D3D11)'), desktop).tier, 'high');
    assert.equal(detectGpu(fakeGl('Google SwiftShader'), desktop).tier, 'low');
    assert.equal(detectGpu(fakeGl('Some Future GPU'), desktop).tier, 'medium');
  });
});
