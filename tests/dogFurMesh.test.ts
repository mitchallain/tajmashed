import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bodySlabRanges, isValidDogFurBake, mergeFurMeshData, type DogFurBake, type FurMeshData } from '../src/scene/dogFurMesh.ts';

function makeSlab(verts: number, offset: number): FurMeshData {
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const color = new Float32Array(verts * 3);
  const furLength = new Float32Array(verts);
  const furComb = new Float32Array(verts * 3);
  const furGrizzle = new Float32Array(verts);
  for (let i = 0; i < verts; i++) {
    position[i * 3] = offset + i;
    normal[i * 3 + 1] = 1;
    color[i * 3] = 0.5;
    furLength[i] = 0.02 + i * 0.001;
    furComb[i * 3 + 2] = -1;
    furGrizzle[i] = 0.25;
  }
  const triCount = Math.max(1, Math.floor(verts / 3));
  const index = new Uint16Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    index[t * 3] = (t * 3) % verts;
    index[t * 3 + 1] = (t * 3 + 1) % verts;
    index[t * 3 + 2] = (t * 3 + 2) % verts;
  }
  return { position, normal, color, furLength, furComb, furGrizzle, index };
}

describe('dogFurMesh', () => {
  it('bodySlabRanges partitions [0, nz - 1] with even interior boundaries and no gaps', () => {
    for (const nz of [150, 151, 20, 9]) {
      for (const count of [1, 2, 3, 4]) {
        const ranges = bodySlabRanges(nz, count);
        assert.equal(ranges[0][0], 0);
        assert.equal(ranges[ranges.length - 1][1], nz - 1);
        for (let i = 0; i < ranges.length; i++) {
          const [k0, k1] = ranges[i];
          assert.ok(k1 > k0, `non-empty slab [${k0}, ${k1}]`);
          assert.equal(k0 % 2, 0, `slab start ${k0} aligned to stride 2`);
          if (i > 0) assert.equal(k0, ranges[i - 1][1], 'contiguous slabs');
          if (i < ranges.length - 1) assert.equal(k1 % 2, 0, `interior boundary ${k1} aligned to stride 2`);
        }
        // Coarse stride-2 cell count sum equals full stride-2 cell count
        const fullCoarse = Math.floor((nz - 1) / 2);
        const sumCoarse = ranges.reduce((s, [a, b]) => s + Math.floor((b - a) / 2), 0);
        assert.equal(sumCoarse, fullCoarse);
      }
    }
  });

  it('mergeFurMeshData concatenates attributes, offsets indices, and promotes to Uint32 when needed', () => {
    const a = makeSlab(6, 0);
    const b = makeSlab(9, 100);
    const merged = mergeFurMeshData([a, b]);
    assert.equal(merged.furLength.length, 15);
    assert.equal(merged.position[0], 0);
    assert.equal(merged.position[6 * 3], 100);
    assert.ok(merged.index instanceof Uint16Array);
    assert.deepEqual([...merged.index.slice(0, 6)], [...a.index]);
    assert.deepEqual([...merged.index.slice(6)], [...b.index].map((v) => v + 6));

    // > 65535 vertices triggers Uint32Array index buffer
    const bigA = makeSlab(40000, 0);
    const bigB = makeSlab(30000, 40000);
    const big = mergeFurMeshData([bigA, bigB]);
    assert.ok(big.index instanceof Uint32Array);
    assert.equal(big.index[bigA.index.length], 40000);
  });

  it('isValidDogFurBake accepts complete bakes and rejects corrupted payloads', () => {
    const mesh = makeSlab(3, 0);
    const good: DogFurBake = {
      body: [mesh, mesh],
      head: [mesh, mesh],
      earL: [mesh, mesh],
      earR: [mesh, mesh],
    };
    assert.equal(isValidDogFurBake(good), true);
    assert.equal(isValidDogFurBake(null), false);
    assert.equal(isValidDogFurBake({ ...good, body: [mesh] }), false);
    assert.equal(
      isValidDogFurBake({ ...good, head: [{ ...mesh, position: new Float32Array(2) }, mesh] }),
      false
    );
  });
});
