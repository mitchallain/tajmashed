import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TURF_REST_Y, buildCamelliaBloom, buildFallenCamellias } from '../src/scene/camellia.ts';

const spots = [
  { x: 0, z: 0 },
  { x: 2, z: 1 },
  { x: -3, z: 4 },
  { x: 5, z: -2 },
];

describe('camellia blooms', () => {
  it('a fresh flower is 7-12 cm across, opens upward and has finite normals', () => {
    for (let seed = 1; seed < 12; seed++) {
      const g = buildCamelliaBloom({ seed, wilt: 0 });
      g.computeBoundingBox();
      const b = g.boundingBox!;
      for (const d of [b.max.x - b.min.x, b.max.z - b.min.z]) assert.ok(d > 0.07 && d < 0.12, `diameter ${d}`);
      assert.ok(b.max.y > 0.02 && b.max.y < 0.06, `height ${b.max.y}`);
      for (const v of g.attributes.normal.array) assert.ok(Number.isFinite(v));
      for (const v of g.attributes.color.array) assert.ok(v >= 0 && v <= 1);
    }
  });

  it('fallen flowers bed into the turf near their spots, the same way every time', () => {
    const g = buildFallenCamellias(spots, 9);
    assert.deepEqual(g.attributes.position.array, buildFallenCamellias(spots, 9).attributes.position.array);
    const p = g.attributes.position;
    const low = spots.map(() => Infinity);
    for (let i = 0; i < p.count; i++) {
      const d = spots.map((s) => Math.hypot(p.getX(i) - s.x, p.getZ(i) - s.z));
      const k = d.indexOf(Math.min(...d));
      assert.ok(d[k] < 0.35, `stray vertex ${d[k]} m away`);
      assert.ok(p.getY(i) > -0.005 && p.getY(i) < 0.13, `height ${p.getY(i)}`);
      low[k] = Math.min(low[k], p.getY(i));
    }
    for (const y of low) assert.ok(y <= TURF_REST_Y + 1e-6, `floating at ${y}`);
  });
});
