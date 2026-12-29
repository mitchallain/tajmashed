import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DRIP_CELL, pickDripSites } from '../src/scene/canopyDrips.ts';
import { thunderRoll } from '../src/audio/thunder.ts';
import { mulberry32 } from '../src/scene/noise.ts';

const area = { minX: -5, maxX: 5, minZ: -5, maxZ: 5 };

describe('drips from the trees', () => {
  it('takes the lowest twig over each patch of ground, inside the area and clear of the shed', () => {
    const rng = mulberry32(1);
    const twigs = Array.from({ length: 6000 }, () => ({ x: rng() * 14 - 7, y: rng() * 9, z: rng() * 14 - 7 }));
    const clear = (x: number): boolean => Math.abs(x) > 1;
    const sites = pickDripSites(twigs, 120, area, rng, clear);
    assert.equal(sites.length, 120);
    const cell = (v: number): number => Math.floor(v / DRIP_CELL);
    assert.equal(new Set(sites.map((s) => `${cell(s.x)},${cell(s.z)}`)).size, sites.length);
    for (const s of sites) {
      assert.ok(Math.abs(s.x) <= 5 && Math.abs(s.z) <= 5 && clear(s.x));
      const under = twigs.filter((t) => Math.abs(t.x) <= 5 && Math.abs(t.z) <= 5 && clear(t.x) && cell(t.x) === cell(s.x) && cell(t.z) === cell(s.z));
      assert.ok(under.every((t) => t.y > s.top), 'no twig below the drop');
      // the drop lands before its next one swells (the shader needs a bead phase)
      assert.ok(s.period > Math.sqrt((2 * s.top) / 9.81) + 0.1);
    }
  });

  it('copes with no trees', () => assert.deepEqual(pickDripSites([], 10, area, mulberry32(2)), []));
});

describe('distant thunder', () => {
  it('swells softly from silence, peaks at 1 and dies away', () => {
    for (let seed = 0; seed < 200; seed++) {
      const r = thunderRoll(mulberry32(seed));
      assert.equal(r.env[0], 0);
      assert.equal(r.env[r.env.length - 1], 0);
      assert.ok(Math.abs(Math.max(...r.env) - 1) < 1e-6);
      assert.ok(r.env.every((v) => v >= 0));
      // (a crack would be at full level within a few hundredths of a second)
      const peakAt = (r.env.indexOf(Math.max(...r.env)) / (r.env.length - 1)) * r.dur;
      assert.ok(peakAt > 0.3, `peaks after ${peakAt.toFixed(2)} s`);
      assert.ok(r.cutoff[0] <= 300 && r.level <= 1);
    }
  });
});
