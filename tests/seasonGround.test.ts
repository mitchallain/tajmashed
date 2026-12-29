import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Color } from 'three';
import {
  buildCloverHead,
  buildCloverLeaf,
  buildLeafGeometry,
  createSeasonGround,
  fallPoint,
  placeClover,
  placeFalls,
  placeLitter,
  roofTopY,
} from '../src/scene/seasonGround.ts';
import { ROOF_COVER, SHED } from '../src/scene/dimensions.ts';
import { getYardSurface, underRoof } from '../src/scene/yard.ts';

const SHED_RECT = { minX: -SHED.halfW, minZ: -SHED.halfD, maxX: SHED.halfW, maxZ: SHED.halfD };

describe('season ground', () => {
  it('lays leaves on the lawn, the bricks and the roof, never in the shed or on the steps', () => {
    const spec = { count: 1500, treeX: 0, treeZ: -5, radius: 10, near: 0.5, size: [0.05, 0.1] as [number, number], colors: [new Color(1, 1, 1)], seed: 3, onRoof: 40 };
    const items = placeLitter(spec, [SHED_RECT]);
    assert.equal(items.length, 1500);
    let roof = 0;
    let brick = 0;
    for (const p of items) {
      if (p.y > 1) {
        roof++;
        assert.ok(underRoof(p.x, p.z));
        assert.ok(p.y > roofTopY(p.x) && p.y < roofTopY(p.x) + 0.02);
        continue;
      }
      assert.ok(!(Math.abs(p.x) < SHED.halfW && Math.abs(p.z) < SHED.halfD));
      const s = getYardSurface(p.x, p.z);
      assert.ok(s.surface === 'lawn' || s.surface === 'brick');
      assert.ok(p.y > s.y && p.y < s.y + 0.06);
      if (s.surface === 'brick') brick++;
    }
    assert.equal(roof, 40);
    assert.ok(brick > 0);
  });

  it('keeps falling leaves out of the shed and its roof', () => {
    const falls = placeFalls(80, 9, [SHED_RECT]);
    assert.equal(falls.length, 80);
    for (const p of falls) {
      assert.deepEqual(fallPoint(p, 1), { x: p.x, y: p.y, z: p.z });
      for (let k = 0; k <= 1; k += 0.01) {
        const q = fallPoint(p, k);
        const over = Math.abs(q.x) < ROOF_COVER.halfX && q.z > ROOF_COVER.minZ && q.z < ROOF_COVER.maxZ;
        assert.ok(!over || q.y > SHED.gablePeakY);
      }
    }
  });

  it('keeps clover patches clear of the shed', () => {
    for (const p of placeClover(12, 20, 5, [SHED_RECT])) {
      assert.ok(!(Math.abs(p.x) < SHED.halfW && Math.abs(p.z) < SHED.halfD));
    }
  });

  it('builds finite geometry, leaves facing up', () => {
    for (const g of [buildLeafGeometry([0.02, 0.1, 0.1, 0.01], 0.4, 0.1), buildCloverHead(), buildCloverLeaf()]) {
      for (const v of g.attributes.position.array) assert.ok(Number.isFinite(v));
      for (const v of g.attributes.normal.array) assert.ok(Number.isFinite(v));
    }
    const n = buildLeafGeometry([0.02, 0.1, 0.1, 0.01], 0.4, 0.1).attributes.normal;
    for (let i = 0; i < n.count; i++) assert.ok(n.getY(i) > 0);
  });

  it('draws nothing in winter, and only its own season otherwise', () => {
    const g = createSeasonGround([SHED_RECT]);
    const shown = () => g.group.children.filter((c) => c.visible).map((c) => c.name);
    g.update(0, 0);
    assert.deepEqual(shown(), []);
    g.update(0, 1);
    assert.deepEqual(shown(), ['PecanLitter', 'FallingPecanLeaves']);
    g.update(1, 0);
    assert.deepEqual(shown(), ['OakLitter', 'CloverHeads', 'CloverLeaves']);
  });
});
