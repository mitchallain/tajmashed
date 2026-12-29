import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COAT_FILL, COAT_MELT, COAT_MELT_INDOORS, COAT_THAW, stepSnowCoat, type SnowCoatInput } from '../src/scene/snowCoat.ts';

const run = (coat: number, seconds: number, over: Partial<SnowCoatInput> = {}, hz = 60): number => {
  const s: SnowCoatInput = { fall: 1, open: 1, speed: 0, shake: 0, on: true, ...over };
  for (let i = 0; i < Math.round(seconds * hz); i++) coat = stepSnowCoat(coat, 1 / hz, s);
  return coat;
};

describe("snow on the pup's coat", () => {
  it('gathers out in the snow, slower on the run, and never past full', () => {
    assert.ok(Math.abs(run(0, COAT_FILL / 2) - 0.5) < 0.02);
    assert.ok(run(0, 20, { speed: 4 }) < 0.6 * run(0, 20));
    assert.equal(run(0, COAT_FILL * 2), 1);
  });

  it('melts slowly under the roof and quickly once the mode is off, to exactly zero', () => {
    assert.ok(run(1, 30, { open: 0 }) > 0.75);
    assert.equal(run(1, COAT_MELT + 1, { open: 0 }), 0);
    assert.equal(run(1, COAT_THAW + 0.5, { on: false }), 0);
    assert.equal(run(1, COAT_MELT_INDOORS + 1, { open: 0, indoors: true }), 0);
  });

  it('flies off in a shake, the same at any frame rate', () => {
    const at60 = run(1, 1.3, { open: 0, shake: 0.75 });
    const at20 = run(1, 1.3, { open: 0, shake: 0.75 }, 20);
    assert.ok(at60 < 0.15, `left ${at60}`);
    assert.ok(Math.abs(at60 - at20) < 0.01);
  });

  it('holds still while paused', () => {
    assert.equal(stepSnowCoat(0.4, 0, { fall: 1, open: 1, speed: 0, shake: 1, on: true }), 0.4);
  });
});
