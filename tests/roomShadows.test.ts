import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PUP_BLOCKERS, boundPupBlockers, roomBlockers, roomBlockersGlsl, setBallBlocker, setRoomBlocker, setSnowmanBlocker } from '../src/scene/roomShadows.ts';

describe('shadows in the light from the shed', () => {
  it('sizes the shader array like the shared one', () => {
    assert.match(roomBlockersGlsl(), new RegExp(`tjRoomBlockers\\[ ${roomBlockers.length / 4} \\];`));
    assert.doesNotMatch(roomBlockersGlsl(), /NaN|undefined/);
  });

  it('bounds the whole pup', () => {
    for (let i = 0; i < PUP_BLOCKERS; i++) {
      setRoomBlocker(i, 0, i * 0.1, 0.2, 3, 0.05);
      setRoomBlocker(i, 1, i * 0.1, 0.4, 3.1, 0.02);
    }
    boundPupBlockers();
    const [x, y, z, r] = roomBlockers;
    for (let e = 1; e <= PUP_BLOCKERS * 2; e++) {
      const [ex, ey, ez, er] = roomBlockers.subarray(e * 4, e * 4 + 4);
      assert.ok(Math.hypot(ex - x, ey - y, ez - z) + er <= r + 1e-6);
    }
    assert.ok(r < 0.7);
  });

  it('never hands three a NaN, and hides the snowman when Christmas is over', () => {
    setBallBlocker({ x: NaN, y: 0, z: 0 }, 0.07);
    assert.ok(roomBlockers.every(Number.isFinite));
    setSnowmanBlocker({ x: 3, z: 4 }, 1);
    assert.ok(roomBlockers[roomBlockers.length - 1] > 0.1);
    setSnowmanBlocker({ x: 3, z: 4 }, 0);
    assert.equal(roomBlockers[roomBlockers.length - 1], 0);
  });
});
