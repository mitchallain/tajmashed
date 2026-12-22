import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, loadSettings, settingsFromPreset, type QualitySettings } from '../src/settings.ts';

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
