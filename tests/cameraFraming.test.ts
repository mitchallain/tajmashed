import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_FOV, FULL_ASPECT, MAX_FOV, stepBack, walkFov } from '../src/cameraFraming.ts';

const FRONT = { halfWidth: 2.65, depth: 2.2 };
const halfWidthAt = (distance: number, aspect: number): number => Math.tan((walkFov(aspect) * Math.PI) / 360) * aspect * distance;

test('landscape and tablet windows keep the composed view', () => {
  for (const aspect of [FULL_ASPECT, 1, 16 / 9, 844 / 390]) {
    assert.equal(walkFov(aspect), BASE_FOV);
    assert.equal(stepBack(11.8, FRONT, aspect), 1);
  }
});

test('the lens widens steadily for narrow windows, up to its limit', () => {
  let last = BASE_FOV;
  for (let aspect = FULL_ASPECT; aspect > 0.3; aspect -= 0.01) {
    const fov = walkFov(aspect);
    assert.ok(fov >= last - 1e-9 && fov - last < 1.5, `${aspect}: ${last} -> ${fov}`);
    assert.ok(fov <= MAX_FOV);
    last = fov;
  }
  assert.equal(last, MAX_FOV);
});

test('an upright phone holds the whole subject', () => {
  for (const [w, h] of [[390, 844], [320, 568], [360, 800], [430, 932]]) {
    const aspect = w / h;
    const distance = 11.8 * stepBack(11.8, FRONT, aspect);
    assert.ok(halfWidthAt(distance - FRONT.depth, aspect) >= FRONT.halfWidth - 1e-6);
    assert.ok(distance < 15, `${w}x${h}: ${distance}`);
  }
});
