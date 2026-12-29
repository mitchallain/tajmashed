import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { insideShed, openness, roomImpulse, roomWet, shellFilter } from '../src/audio/acoustics.ts';
import { SHED } from '../src/scene/dimensions.ts';

const DOOR: [number, number, number] = [SHED.door.centerX, 1.5, SHED.halfD - 0.1];
const BACK: [number, number, number] = [1.4, 1.5, -1.3];

describe('shed acoustics', () => {
  it('knows the room from the yard, the step, the roof and the eaves', () => {
    assert.ok(insideShed(0, 1.5, 0));
    assert.ok(insideShed(0, 3.4, 0), 'up in the gable');
    assert.ok(!insideShed(1.9, 3.4, 0), 'above the roof at the eaves');
    assert.ok(!insideShed(0, 1.5, 5));
    assert.ok(!insideShed(SHED.steps.centerX, SHED.steps.topY + 0.3, SHED.halfD + 0.2), 'the pup on the step');
    assert.ok(!insideShed(NaN, 1, 0));
  });

  it('lets the yard in through open doors, most at the doorway, and shuts it out behind closed ones', () => {
    assert.equal(openness(...DOOR, 0), 0);
    assert.equal(openness(...BACK, 0), 0);
    assert.ok(openness(...DOOR, 1) > 0.95);
    assert.ok(openness(...BACK, 1) < 0.6 && openness(...BACK, 1) > 0.3);
    let last = 0;
    for (let s = 0.1; s <= 1; s += 0.1) {
      const o = openness(...BACK, s);
      assert.ok(o > last, 'more as the doors swing open');
      last = o;
    }
    assert.equal(openness(...DOOR, NaN), 0);
  });

  it('leaves open air alone; walls dull, quieten and warm the sound', () => {
    const air = shellFilter(1);
    assert.equal(air.cutoff, 20000);
    assert.equal(air.gain, 1);
    assert.equal(air.warmth, 0);
    const wall = shellFilter(0);
    assert.ok(wall.cutoff < 800 && wall.gain <= 0.55 && wall.warmth > 0);
    assert.ok(roomWet(0) > roomWet(1) && roomWet(1) > 0);
  });

  it('rings like a small furnished room: short, dying away, different in each ear', () => {
    for (const rate of [44100, 48000]) {
      const ir = roomImpulse(rate);
      const energy = (x: Float32Array, a: number, b: number): number => {
        let e = 0;
        for (let i = Math.floor(a * rate); i < Math.min(x.length, Math.floor(b * rate)); i++) e += x[i] * x[i];
        return e;
      };
      for (const x of ir) {
        assert.ok(x.every(Number.isFinite));
        assert.ok(Math.abs(energy(x, 0, 1) - 1) < 1e-3, 'unit energy');
        assert.ok(energy(x, 0, 0.05) > 0.7, 'mostly early');
        assert.ok(energy(x, 0.2, 1) < 0.02, 'gone after a fifth of a second');
        assert.ok(Math.abs(x[x.length - 1]) < 1e-3, 'no click at the end');
      }
      let cross = 0;
      for (let i = 0; i < ir[0].length; i++) cross += ir[0][i] * ir[1][i];
      assert.ok(Math.abs(cross) < 0.7, `ears differ (${cross.toFixed(2)})`);
      assert.deepEqual(roomImpulse(rate)[0], ir[0], 'the same room every time');
    }
  });
});
