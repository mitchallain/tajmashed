import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sampleWind } from '../src/audio/wind.ts';

describe('backyard wind modulation', () => {
  it('stays gentle, bounded, and smooth over time (no ocean-wave surges)', () => {
    let minWg = Infinity;
    let maxWg = 0;
    let minLg = Infinity;
    let maxLg = 0;
    let maxWc = 0;
    let prevWg = -1;
    let maxStepRatio = 1;

    for (let t = 0; t < 300; t += 0.5) {
      const w = sampleWind(t, 0, 9, 0);
      assert.ok(w.breeze >= 0 && w.breeze <= 1);
      assert.ok(w.canopy >= 0 && w.canopy <= 1);
      assert.ok(w.windGain > 0 && w.leafGain > 0);
      assert.ok(w.windCutoff > 100 && w.windCutoff < 400);
      assert.ok(w.leafCutoff > 2000 && w.leafCutoff < 4500);
      minWg = Math.min(minWg, w.windGain);
      maxWg = Math.max(maxWg, w.windGain);
      minLg = Math.min(minLg, w.leafGain);
      maxLg = Math.max(maxLg, w.leafGain);
      maxWc = Math.max(maxWc, w.windCutoff);
      if (prevWg > 0) {
        const r = Math.max(w.windGain / prevWg, prevWg / w.windGain);
        maxStepRatio = Math.max(maxStepRatio, r);
      }
      prevWg = w.windGain;
    }

    // Gentle total dynamic range (~3–5 dB max, never 10–30 dB wave crests)
    assert.ok(maxWg / minWg <= 1.65 && maxWg / minWg > 1.15, `windGain ratio ${(maxWg / minWg).toFixed(2)}`);
    assert.ok(maxLg / minLg <= 1.85 && maxLg / minLg > 1.2, `leafGain ratio ${(maxLg / minLg).toFixed(2)}`);
    assert.ok(maxWc <= 320, `windCutoff ${maxWc}`);
    assert.ok(maxStepRatio < 1.12, `abrupt 0.5 s gain jump: ${maxStepRatio.toFixed(3)}`);
  });

  it('decorrelates the low air bed from the canopy leaf rustle', () => {
    const b: number[] = [];
    const c: number[] = [];
    for (let t = 0; t < 200; t += 1) {
      const w = sampleWind(t, 1.5, 8.2, 0);
      b.push(w.breeze);
      c.push(w.canopy);
    }
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    const mb = mean(b);
    const mc = mean(c);
    let num = 0;
    let db = 0;
    let dc = 0;
    for (let i = 0; i < b.length; i++) {
      num += (b[i] - mb) * (c[i] - mc);
      db += (b[i] - mb) ** 2;
      dc += (c[i] - mc) ** 2;
    }
    const corr = num / Math.sqrt(db * dc);
    assert.ok(Math.abs(corr) < 0.4, `breeze/canopy correlation too high: ${corr.toFixed(3)}`);
  });

  it('hushes and dulls in snow, and handles non-finite inputs cleanly', () => {
    const dry = sampleWind(42, 0, 9, 0);
    const snowy = sampleWind(42, 0, 9, 1);
    assert.ok(snowy.windGain < dry.windGain * 0.7);
    assert.ok(snowy.leafGain < dry.leafGain * 0.5);
    assert.ok(snowy.windCutoff < dry.windCutoff * 0.75);
    assert.ok(snowy.leafCutoff < dry.leafCutoff * 0.8);

    const bad = sampleWind(NaN, Infinity, -Infinity, NaN);
    for (const v of Object.values(bad)) assert.ok(Number.isFinite(v));
  });
});
