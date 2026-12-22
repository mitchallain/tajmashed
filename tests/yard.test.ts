import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SHED } from '../src/scene/dimensions.ts';
import {
  YARD_BOUNDS,
  VISIBLE_YARD_BOUNDS,
  getYardSurface,
  getStepFrontApproach,
  clampToYard,
  resolveYardCollision,
  nextWaypointAroundShed,
  sampleVisibleYardPoint,
  inDoorSweep,
  pushOutOfDoorSwings,
  STEP_POS,
  ASIDE_POS,
} from '../src/scene/yard.ts';

describe('yard spatial model', () => {
  it('returns exact surface heights for top step, lower step, brick apron, and lawn', () => {
    assert.deepEqual(getYardSurface(SHED.steps.centerX, SHED.halfD + 0.18), { y: SHED.steps.topY, surface: 'stepHigh' });
    assert.deepEqual(getYardSurface(SHED.steps.centerX, SHED.halfD + 0.45), { y: SHED.steps.midY, surface: 'stepLow' });
    assert.deepEqual(getYardSurface(1.2, SHED.halfD + 0.4), { y: SHED.brickTopY, surface: 'brick' });
    assert.deepEqual(getYardSurface(-1.35, SHED.halfD + 2.55), { y: 0, surface: 'lawn' });
  });

  it('clamps points inside yard bounds and pushes them out of the shed and open doors', () => {
    const out = clampToYard(50, -50, 0.2, false);
    assert.ok(out.x <= YARD_BOUNDS.maxX - 0.2 && out.z >= YARD_BOUNDS.minZ + 0.2);

    const insideShed = resolveYardCollision(0, 0, 0.2, false);
    assert.equal(insideShed.hit, true);
    assert.ok(Math.abs(insideShed.x) >= SHED.halfW + 0.19 || Math.abs(insideShed.z) >= SHED.halfD + 0.19);

    const inDoorSwing = resolveYardCollision(-1.6, SHED.halfD + 0.45, 0.2, true);
    assert.equal(inDoorSwing.hit, true);
  });

  it('routes around the shed (and open doors) without crossing the shed footprint', () => {
    const from = getStepFrontApproach();
    const behindShed = { x: 0.0, z: -3.2 };
    const wp = nextWaypointAroundShed(from, behindShed, 0.25, true);
    assert.ok(Math.abs(wp.x) > SHED.halfW + 0.35, `expected corner detour x, got ${wp.x}`);
    const clearPath = nextWaypointAroundShed({ x: -2.0, z: 4.0 }, { x: 2.0, z: 5.0 }, 0.25, false);
    assert.deepEqual(clearPath, { x: 2.0, z: 5.0 });
  });

  it('samples valid visible yard points clear of obstacles and steps', () => {
    let seed = 12345;
    const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const stepFront = getStepFrontApproach();
    for (let i = 0; i < 40; i++) {
      const p = sampleVisibleYardPoint(rng, 1.5, true);
      assert.ok(p.x >= VISIBLE_YARD_BOUNDS.minX && p.x <= VISIBLE_YARD_BOUNDS.maxX);
      assert.ok(p.z >= VISIBLE_YARD_BOUNDS.minZ && p.z <= VISIBLE_YARD_BOUNDS.maxZ);
      assert.ok(Math.hypot(p.x - stepFront.x, p.z - stepFront.z) >= 1.49);
      assert.equal(resolveYardCollision(p.x, p.z, 0.25, true).hit, false);
    }
  });

  it('knows where the door leaves sweep (the seat on the step is in the way, the aside spot is not)', () => {
    assert.ok(inDoorSweep(STEP_POS.x, STEP_POS.z, 0.16));
    assert.ok(inDoorSweep(SHED.door.centerX - 0.3, SHED.halfD + 0.3, 0));
    assert.ok(!inDoorSweep(ASIDE_POS.x, ASIDE_POS.z, 0.16));
    assert.ok(!inDoorSweep(2.5, 3.0, 0.16));
    assert.ok(!inDoorSweep(SHED.door.centerX, SHED.halfD + 1.2, 0.16));
  });

  it('grows the door keep-outs with the swing (nothing near the hinges is pushed while closed)', () => {
    const x = SHED.door.rightX - 0.1;
    const z = SHED.halfD + 0.25;
    assert.equal(pushOutOfDoorSwings(x, z, 0.068, 0), null);
    const half = pushOutOfDoorSwings(x, z, 0.068, 0.5);
    const full = pushOutOfDoorSwings(x, z, 0.068, 1);
    assert.ok(half && full);
    assert.ok(half.depth < full.depth);
    assert.ok(!resolveYardCollision(full.x, full.z, 0.068, true).hit || Math.hypot(full.x - x, full.z - z) > 0.3);
  });
});
