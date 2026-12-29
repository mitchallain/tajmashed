import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SHED } from '../src/scene/dimensions.ts';
import { BENCH, DOG_BED, DOOR_MAT, LADDER, WATER_BOWL } from '../src/scene/interiorLayout.ts';
import {
  YARD_BOUNDS,
  VISIBLE_YARD_BOUNDS,
  getYardSurface,
  getShedSurface,
  getPawSurface,
  placePawInShed,
  canWalkInShed,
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

describe('indoor walk (opt-in, from the top tread)', () => {
  const radius = 0.22;
  const sill = { x: STEP_POS.x, z: SHED.halfD };
  const floor = { x: 0, z: 0 };

  it('finds continuous footing over the projecting sill, planks and mat in both directions', () => {
    const route = [STEP_POS, DOOR_MAT, floor];
    for (const path of [route, [...route].reverse()]) {
      const surfaces = new Map<string, number>();
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        assert.ok(canWalkInShed(a, b, radius, 1));
        for (let j = 0; j <= 200; j++) {
          const p = { x: a.x + (b.x - a.x) * j / 200, z: a.z + (b.z - a.z) * j / 200 };
          assert.ok(canWalkInShed(p, p, radius, true));
          const s = getShedSurface(p.x, p.z);
          assert.ok(s);
          surfaces.set(s.surface, s.y);
        }
      }
      assert.deepEqual(surfaces, new Map([
        ['stepHigh', SHED.steps.topY], ['sill', SHED.door.bottomY + 0.004],
        ['floor', SHED.floorTopY + 0.002], ['mat', SHED.floorTopY + 0.002 + 0.012],
      ]));
    }
    // The overlap belongs to the higher sill, not the tread.
    assert.equal(getShedSurface(sill.x, SHED.halfD + 0.04)?.surface, 'sill');
    assert.equal(getShedSurface(sill.x, SHED.halfD + 0.05)?.surface, 'stepHigh');
    assert.equal(getShedSurface(sill.x, SHED.halfD + 0.45), null);
    assert.equal(getShedSurface(0, SHED.halfD - 0.05), null);
  });

  it('sounds the sill only on an open crossing, not for paws hanging over the tread', () => {
    const z = SHED.halfD + 0.04; // 5 mm in from the lip, still over the tread
    for (const swing of [0, 0.5, 0.99999, NaN]) {
      assert.equal(getPawSurface(sill.x, z, swing), 'stepHigh');
    }
    assert.equal(getPawSurface(sill.x, z, 1), 'sill');
    assert.equal(getPawSurface(sill.x, z + 0.01, 1), 'stepHigh');
    assert.equal(getPawSurface(sill.x, sill.z, 1), 'sill');
  });

  it('uses the actual contact material on either side of the doorway regardless of swing', () => {
    for (const swing of [0, 0.5, 1]) {
      assert.equal(getPawSurface(DOOR_MAT.x, DOOR_MAT.z, swing), 'mat');
      assert.equal(getPawSurface(DOOR_MAT.x + DOOR_MAT.halfX + 0.01, DOOR_MAT.z, swing), 'floor');
      assert.equal(getPawSurface(floor.x, floor.z, swing), 'floor');
      assert.equal(getPawSurface(STEP_POS.x, STEP_POS.z, swing), 'stepHigh');
      assert.equal(getPawSurface(STEP_POS.x, SHED.halfD + 0.45, swing), 'stepLow');
      assert.equal(getPawSurface(ASIDE_POS.x, ASIDE_POS.z, swing), 'brick');
      assert.equal(getPawSurface(0, -SHED.halfD - 1, swing), 'lawn');
    }
  });

  it('brings every paw down on real footing, off the walls, the step edge and the sill riser', () => {
    for (let x = -2.4; x <= 2.4; x += 0.03) {
      for (let z = -2; z <= 2.6; z += 0.03) {
        const p = placePawInShed(x, z);
        const s = getShedSurface(p.x, p.z);
        assert.ok(s, `${x},${z} -> ${p.x},${p.z}`);
        assert.equal(p.y, s.y);
        if (s.surface === 'stepHigh') assert.ok(getShedSurface(p.x, p.z - 0.024)?.surface === 'stepHigh');
      }
    }
    // A spot already clear of the edges is left alone
    for (const p of [STEP_POS, DOOR_MAT, floor, sill]) {
      const q = placePawInShed(p.x, p.z);
      assert.deepEqual([q.x, q.z], [p.x, p.z]);
    }
  });

  it('requires full swing for the crossing, not for walking around the room', () => {
    for (const swing of [false, 0, 0.5, 0.99999, NaN]) {
      assert.ok(!canWalkInShed(STEP_POS, DOOR_MAT, radius, swing));
      assert.ok(!canWalkInShed(DOOR_MAT, STEP_POS, radius, swing));
      assert.ok(!canWalkInShed(sill, sill, radius, swing));
      assert.ok(canWalkInShed(floor, DOOR_MAT, radius, swing));
    }
  });

  it('blocks walls, both jambs, diagonal corner cuts and the drop beside the step', () => {
    for (const p of [
      { x: -1.8, z: 0.7 }, { x: 1.8, z: 1.2 }, { x: -1.65, z: -1.48 }, { x: 0, z: 1.5 },
      { x: SHED.door.leftX + 0.2, z: sill.z }, { x: SHED.door.rightX - 0.2, z: sill.z },
      { x: -1.4, z: STEP_POS.z }, { x: -0.95, z: STEP_POS.z }, getStepFrontApproach(),
    ]) assert.ok(!canWalkInShed(p, p, radius, true), JSON.stringify(p));
    // Both endpoints are fine. A straight shortcut to the right clips the door;
    // one from far left leaves the tread before reaching the sill.
    for (const p of [{ x: 0.55, z: 1.2 }, { x: -1.5, z: 1.38 }]) {
      assert.ok(canWalkInShed(p, DOOR_MAT, radius, true));
      assert.ok(!canWalkInShed(p, STEP_POS, radius, true));
      assert.ok(!canWalkInShed(STEP_POS, p, radius, true));
    }
  });

  it('checks furniture clearance over the entire segment, not just at the destination', () => {
    for (const p of [BENCH, LADDER, DOG_BED, WATER_BOWL]) assert.ok(!canWalkInShed(p, p, 0, true));
    const a = { x: 0.8, z: 0.4 }, b = { x: 1.65, z: 1.2 };
    assert.ok(canWalkInShed(a, a, radius, true));
    assert.ok(canWalkInShed(b, b, radius, true));
    assert.ok(!canWalkInShed(a, b, radius, true));
    const nearBench = { x: 0, z: BENCH.z + BENCH.depth / 2 + 0.2 };
    assert.ok(canWalkInShed(floor, nearBench, 0.15, true));
    assert.ok(!canWalkInShed(floor, nearBench, radius, true));
  });

  it('leaves the yard and ball on their original surfaces and outside the open doorway', () => {
    assert.ok(pushOutOfDoorSwings(STEP_POS.x, STEP_POS.z, radius, true));
    assert.ok(canWalkInShed(STEP_POS, sill, radius, true));
    assert.deepEqual(getYardSurface(sill.x, SHED.halfD + 0.04), { surface: 'stepHigh', y: STEP_POS.y });
    assert.deepEqual(getYardSurface(0, 0), { surface: 'lawn', y: 0 });
    for (const r of [radius, 0.068]) {
      assert.ok(resolveYardCollision(DOOR_MAT.x, DOOR_MAT.z, r, true).hit);
      // The old swing circles can push the disc a little back into the wall margin,
      // but its centre must stay outside the shed, even with both leaves open.
      assert.ok(clampToYard(sill.x, sill.z, r, true).z > SHED.halfD);
    }
  });
});
