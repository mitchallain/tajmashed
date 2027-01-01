import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sunArc } from '../src/scene/sunArc.ts';

const DEG = Math.PI / 180;
const LAT = 30 * DEG;
const elevAt = (k: number, spring = 0, fall = 0) => sunArc(k, spring, fall, { elev: 0, azim: 0 }).elev;

/** Hour angle of sunset for a solar declination. */
const sunset = (decl: number) => Math.acos(-Math.tan(LAT) * Math.tan(decl));
const solarElevation = (decl: number, hour: number) =>
  Math.asin(Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(hour));
/** How far from noon (0) to sunset (1) the sun is at this elevation. */
const dayPart = (decl: number, elev: number) =>
  Math.acos((Math.sin(elev) - Math.sin(LAT) * Math.sin(decl)) / (Math.cos(LAT) * Math.cos(decl))) / sunset(decl);

describe('sun arc', () => {
  it('leaves the winter light of the photo alone', () => {
    for (const k of [0, 0.25, 0.764, 1]) {
      const a = sunArc(k, 0, 0, { elev: 0, azim: 0 });
      assert.ok(Math.abs(a.elev - (0.62 + (0.08 - 0.62) * k)) < 1e-12);
      assert.ok(Math.abs(a.azim - (-0.92 + (-1.25 + 0.92) * k)) < 1e-12);
    }
  });

  it('follows the real elevations in South Louisiana in spring and fall', () => {
    const winter = -23.1 * DEG;
    for (const [name, decl, spring, fall] of [['April 1', 4.4 * DEG, 1, 0], ['November 5', -15.8 * DEG, 0, 1]] as const) {
      for (let k = 0; k <= 1; k += 0.1) {
        const part = dayPart(winter, elevAt(k));
        const real = solarElevation(decl, part * sunset(decl));
        const error = Math.abs(elevAt(k, spring, fall) - real) / DEG;
        assert.ok(error < 3.5, `${name}, k ${k.toFixed(1)}: ${error.toFixed(1)}° off`);
      }
    }
  });

  it('keeps the sun on the front of the shed, above the horizon, and sinking', () => {
    for (const [spring, fall] of [[0, 0], [1, 0], [0, 1], [0.5, 0], [0.5, 0.5]]) {
      let last = Infinity;
      for (let k = 0; k <= 1; k += 0.05) {
        const a = sunArc(k, spring, fall, { elev: 0, azim: 0 });
        assert.ok(Math.cos(a.azim) * Math.cos(a.elev) > 0.15);
        assert.ok(a.elev > 0.05 && a.elev < last);
        last = a.elev;
      }
    }
  });
});
