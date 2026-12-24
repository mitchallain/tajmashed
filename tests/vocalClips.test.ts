import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { barkPlay, growlPlay, yawnPlay, VOCAL_CLIPS } from '../src/audio/vocalClips.ts';

function makeRng(seed = 777): () => number {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

describe('the pup\'s recorded voice', () => {
  it('lays the clips out in order, apart, inside the sprite', () => {
    const all = [...VOCAL_CLIPS.bark, ...VOCAL_CLIPS.yawn, ...VOCAL_CLIPS.growl];
    for (let i = 1; i < all.length; i++) assert.ok(all[i].at >= all[i - 1].at + all[i - 1].dur + 0.2, `clip ${i} overlaps`);
    // (the sprite is ~7.8 s; at 128 kb/s that's ~125 KB)
    const bytes = readFileSync(new URL('../src/audio/tuck-vocals.mp3', import.meta.url)).length;
    const end = all[all.length - 1].at + all[all.length - 1].dur;
    assert.ok(bytes > end * 14000 && bytes < 200_000, `sprite ${bytes} B for ${end.toFixed(2)} s`);
  });

  it('never plays the same bark twice running, and uses all of them', () => {
    const rand = makeRng(5);
    let last = -1;
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const v = barkPlay(0.7, 1, false, 0.4, last, rand);
      assert.notEqual(v.index, last);
      assert.equal(v.clip, VOCAL_CLIPS.bark[v.index]);
      seen.add(v.index);
      last = v.index;
    }
    assert.equal(seen.size, VOCAL_CLIPS.bark.length);
  });

  it('makes harder barks louder and brighter, follows the pitch, and muffles dream wuffs', () => {
    const soft = barkPlay(0.2, 1, false, 0.4, -1, makeRng(1));
    const hard = barkPlay(1, 1, false, 0.4, -1, makeRng(1));
    assert.ok(hard.level > soft.level && hard.level <= 0.4 + 1e-9);
    assert.ok(hard.lowpass > soft.lowpass);
    const low = barkPlay(0.7, 0.9, false, 0.4, -1, makeRng(2));
    const high = barkPlay(0.7, 1.1, false, 0.4, -1, makeRng(2));
    assert.ok(high.rate > low.rate && low.rate > 0.85 && high.rate < 1.15);
    const wuff = barkPlay(0.7, 1, true, 0.4, -1, makeRng(3));
    assert.ok(wuff.lowpass < 800 && wuff.level < soft.level && wuff.rate < 0.9 && wuff.dur <= 0.2);
    // (bad input falls back instead of breaking the sound)
    const bad = barkPlay(NaN, NaN, false, 0.4);
    assert.ok(Number.isFinite(bad.rate) && Number.isFinite(bad.level));
  });

  it('cuts the growl to the prey-shake and keeps the yawn whole', () => {
    for (const d of [0.1, 0.56, 0.72, 3]) {
      const v = growlPlay(d, 0.12, -1, makeRng(9));
      assert.ok(v.dur <= v.clip.dur && v.dur >= 0.2 * 0.94, `growl ${d} -> ${v.dur}`);
      assert.ok(v.dur / v.rate <= Math.max(d, 0.2) + 1e-6 || v.dur === v.clip.dur);
    }
    const y = yawnPlay(0.12, makeRng(4));
    assert.equal(y.dur, VOCAL_CLIPS.yawn[0].dur);
    assert.ok(Math.abs(y.rate - 1) <= 0.05);
  });
});
