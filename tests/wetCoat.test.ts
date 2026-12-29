import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COAT_DRY, COAT_DRY_INDOORS, COAT_SOAK, stepWetCoat, type WetCoatInput } from '../src/scene/wetCoat.ts';
import { DOOR_MAT } from '../src/scene/interiorLayout.ts';
import { ASIDE_POS, STEP_POS, insideShed } from '../src/scene/yard.ts';

const run = (coat: number, seconds: number, over: Partial<WetCoatInput> = {}): number => {
  const s: WetCoatInput = { fall: 1, open: 1, indoors: false, ...over };
  for (let i = 0; i < Math.round(seconds * 60); i++) coat = stepWetCoat(coat, 1 / 60, s);
  return coat;
};

describe("rain on the pup's coat", () => {
  it('soaks out in the rain, and dries faster inside than under the eaves', () => {
    assert.equal(run(0, COAT_SOAK + 0.1), 1);
    assert.ok(run(1, 30, { open: 0 }) > 0.8);
    assert.ok(run(1, 30, { open: 0, indoors: true }) < 0.55);
    assert.equal(run(1, COAT_DRY_INDOORS + 0.1, { open: 0, indoors: true }), 0);
    assert.equal(run(1, COAT_DRY + 0.1, { fall: 0 }), 0);
  });

  it('knows the mat is inside, and the step and his spot beside it are not', () => {
    assert.ok(insideShed(DOOR_MAT.x, DOOR_MAT.z));
    assert.ok(!insideShed(STEP_POS.x, STEP_POS.z));
    assert.ok(!insideShed(ASIDE_POS.x, ASIDE_POS.z));
  });
});
