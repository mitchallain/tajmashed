import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHED } from '../src/scene/dimensions.ts';
import { createStoneGeometry, layGravel, PIER, PIER_XS, PIER_ZS, ROCK_BED } from '../src/scene/gravel.ts';

const { pale, crawl } = layGravel();

test('gravel stays clear of the piers, the bricks and the walls above', () => {
  for (const s of [...pale, ...crawl]) {
    assert.ok(!PIER_XS.some((x) => Math.abs(s.x - x) < PIER.width / 2) || !PIER_ZS.some((z) => Math.abs(s.z - z) < PIER.depth / 2));
    assert.ok(s.y + s.size[1] < SHED.wallBaseY - 0.03, `stone top ${s.y + s.size[1]}`);
    // On the apron's side of the front wall there is only the pale bed
    if (s.z > SHED.halfD) assert.ok(s.x <= ROCK_BED.x1);
  }
});

test('the pale bed is covered all over', () => {
  const cell = 0.1;
  for (let x = ROCK_BED.x0; x + cell <= ROCK_BED.x1; x += cell) {
    for (let z = ROCK_BED.z0; z + cell <= ROCK_BED.z1; z += cell) {
      const inPier = PIER_XS.some((px) => Math.abs(x + cell / 2 - px) < 0.3) && PIER_ZS.some((pz) => Math.abs(z + cell / 2 - pz) < 0.2);
      if (inPier) continue;
      const n = pale.filter((s) => s.x >= x && s.x < x + cell && s.z >= z && s.z < z + cell).length;
      assert.ok(n >= 3, `${n} stones at ${x.toFixed(2)}, ${z.toFixed(2)}`);
    }
  }
});

test('stones are few and simple enough to draw everywhere', () => {
  const triangles = createStoneGeometry(911, 1).index!.count / 3;
  assert.ok((pale.length + crawl.length) * triangles < 400_000, `${pale.length} + ${crawl.length} stones of ${triangles}`);
});

test('a stone stays within its size and its normals are sound', () => {
  for (const seed of [911, 948, 985, 1022]) {
    const g = createStoneGeometry(seed, 1);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (const i of new Set(g.index!.array)) {
      assert.ok(Math.hypot(p.getX(i), p.getY(i), p.getZ(i)) < 1.11);
      assert.ok(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) < 1e-3);
    }
  }
});
