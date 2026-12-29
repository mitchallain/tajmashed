import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBreathPuffs, MAX_PUFFS, type BreathInput } from '../src/scene/breathPuffs.ts';
import { mulberry32 } from '../src/scene/noise.ts';

const at = (over: Partial<BreathInput> = {}): BreathInput => ({ cold: 1, nose: { x: 0, y: 0.4, z: 3 }, dir: { x: 0, y: 0, z: 1 }, speed: 0, pant: 0, ...over });

/** Exhales in `seconds` (bursts of puffs), after `warm` seconds of the same. */
function breaths(hz: number, now: BreathInput, seconds = 60, warm = 20): number {
  const b = createBreathPuffs(mulberry32(3));
  let n = 0;
  let quiet = 1;
  let before = b.sizeAlpha.slice();
  for (let i = 0; i < (warm + seconds) * hz; i++) {
    b.update(1 / hz, now);
    // (a new puff: a slot that is small again)
    let born = false;
    for (let k = 0; k < MAX_PUFFS; k++) if (b.sizeAlpha[k * 2] < before[k * 2] || (before[k * 2] === 0 && b.sizeAlpha[k * 2] > 0)) born = true;
    before = b.sizeAlpha.slice();
    if (born && quiet > 0.12 && i > warm * hz) n++;
    quiet = born ? 0 : quiet + 1 / hz;
    assert.ok(b.alive <= MAX_PUFFS && b.xyz.every(Number.isFinite) && b.sizeAlpha.every((v) => v >= 0 && v < 0.25));
  }
  return n;
}

describe('breath in the cold', () => {
  it('is slow at rest and quick after a run', () => {
    const rest = breaths(60, at());
    const run = breaths(60, at({ speed: 3.5, pant: 1 }));
    assert.ok(rest >= 16 && rest <= 25, `rest ${rest}/min`);
    assert.ok(run >= 70, `run ${run}/min`);
  });

  it('shows only in the cold, and clears when it warms up', () => {
    const b = createBreathPuffs(mulberry32(1));
    for (let i = 0; i < 600; i++) b.update(1 / 60, at({ cold: 0 }));
    assert.equal(b.alive, 0);
    b.blow(0.15, 1);
    b.update(1 / 60, at());
    assert.ok(b.alive > 0);
    for (let i = 0; i < 180; i++) b.update(1 / 60, at({ cold: 0 }));
    assert.equal(b.alive, 0);
  });

  it('holds still while paused, and goes the way he faces', () => {
    const b = createBreathPuffs(mulberry32(2));
    b.blow(0.15, 1);
    for (let i = 0; i < 12; i++) b.update(1 / 60, at());
    const was = b.xyz.slice();
    b.update(0, at());
    assert.deepEqual(b.xyz, was);
    assert.ok(was[2] > 3.08, `z ${was[2]}`);
  });
});
