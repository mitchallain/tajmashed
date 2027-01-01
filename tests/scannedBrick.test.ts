import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brickPieces } from '../src/scene/scannedBrick.ts';

function rng(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

test('every paver stays inside one atlas piece, and neighbours in a row differ', () => {
  const lengths = Array.from({ length: 400 }, (_, i) => (i % 9 === 0 ? 0.4 : 1));
  const a = brickPieces(lengths, rng(7));
  const cells: number[] = [];
  for (let i = 0; i < lengths.length; i++) {
    const [u, v, du, dv] = a.subarray(i * 4, i * 4 + 4);
    const cell = (s: number, ds: number) => {
      const lo = Math.min(s, s + ds) * 4;
      const hi = Math.max(s, s + ds) * 4;
      assert.equal(Math.floor(lo), Math.floor(hi));
      assert.ok(lo >= 0 && hi <= 4);
      return Math.floor(lo);
    };
    cells.push(cell(v, dv) * 4 + cell(u, du));
    assert.ok(Math.abs(Math.abs(du) - 0.235 * lengths[i]) < 1e-6);
    if (i > 0) assert.notEqual(cells[i], cells[i - 1]);
    if (i > 1) assert.notEqual(cells[i], cells[i - 2]);
  }
  assert.equal(new Set(cells).size, 16);
});
