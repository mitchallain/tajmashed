import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PORTRAIT_FOV, clearFlight, clearShedView, clearView, planPortrait, shotOrder } from '../src/pupPortrait.ts';
import type { PortraitShot, PortraitSubject, PortraitView } from '../src/pupPortrait.ts';
import { ASIDE_POS, STEP_POS, canWalkInShed } from '../src/scene/yard.ts';
import { BENCH, DOG_BED, DOOR_MAT, FLOOR_Y, SILL } from '../src/scene/interiorLayout.ts';
import { SHED } from '../src/scene/dimensions.ts';

const SHOTS: PortraitShot[] = ['threeQuarter', 'face', 'profile'];
const FRONT = { x: -0.3, z: 11.8 };

/** A standing pup at (x, y, z) facing `yaw`. */
function pupAt(x: number, y: number, z: number, yaw: number, headYaw = yaw): PortraitSubject {
  return { feet: { x, y, z }, head: { x: x + Math.sin(yaw) * 0.18, y: y + 0.33, z: z + Math.cos(yaw) * 0.18 }, bodyYaw: yaw, headYaw };
}

/** Largest angle (rad) between the view axis and the pup's head / feet / rump (optionally tail). */
function spread(v: PortraitView, p: PortraitSubject, includeTail = false): number {
  const ax = [v.target.x - v.pos.x, v.target.y - v.pos.y, v.target.z - v.pos.z];
  const al = Math.hypot(...ax);
  const rump = { x: p.feet.x - Math.sin(p.bodyYaw) * 0.2, y: p.feet.y + 0.18, z: p.feet.z - Math.cos(p.bodyYaw) * 0.2 };
  const points = [p.head, p.feet, rump];
  if (includeTail) points.push({ x: p.feet.x - Math.sin(p.bodyYaw) * 0.43, y: p.feet.y + 0.16, z: p.feet.z - Math.cos(p.bodyYaw) * 0.43 });
  return Math.max(
    ...points.map((q) => {
      const b = [q.x - v.pos.x, q.y - v.pos.y, q.z - v.pos.z];
      return Math.acos((ax[0] * b[0] + ax[1] * b[1] + ax[2] * b[2]) / (al * Math.hypot(...b)));
    })
  );
}

const offFace = (v: PortraitView, p: PortraitSubject, yaw: number): number => {
  const a = Math.atan2(v.pos.x - p.head.x, v.pos.z - p.head.z) - yaw;
  return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
};

describe('pup portrait', () => {
  it('stands in front of the face, at the angle of the shot, on the open lawn', () => {
    for (const yaw of [0, 1.2, 2.8, -2]) {
      const p = pupAt(1, 0.045, 6, yaw);
      assert.ok(offFace(planPortrait('face', p, FRONT, null, 1.8, false)!, p, yaw) < 0.45);
      const q = offFace(planPortrait('threeQuarter', p, FRONT, null, 1.8, false)!, p, yaw);
      assert.ok(q > 0.35 && q < 1.1, `three-quarter at ${q.toFixed(2)} rad`);
      const s = offFace(planPortrait('profile', p, FRONT, null, 1.8, false)!, p, yaw);
      assert.ok(s > 1.1 && s < 1.9, `profile at ${s.toFixed(2)} rad`);
    }
  });

  it('fits the whole pup in the frame, in wide and tall windows', () => {
    const p = pupAt(1, 0.045, 6, 0.6);
    for (const aspect of [1.9, 1, 0.5]) {
      const halfV = (PORTRAIT_FOV * Math.PI) / 360;
      const half = Math.min(halfV, Math.atan(Math.tan(halfV) * aspect));
      for (const shot of ['threeQuarter', 'profile'] as const) {
        const v = planPortrait(shot, p, FRONT, null, aspect, false)!;
        assert.equal(v.fov, PORTRAIT_FOV);
        assert.ok(spread(v, p) < half, `${shot} at ${aspect}: ${spread(v, p).toFixed(3)} of ${half.toFixed(3)} rad`);
      }
    }
  });

  it('follows a turned head, except in profile', () => {
    const p = pupAt(1, 0.045, 6, 0, 1.2);
    assert.ok(offFace(planPortrait('face', p, FRONT, null, 1.8, false)!, p, 1.2) < 0.45);
    const s = offFace(planPortrait('profile', p, FRONT, null, 1.8, false)!, p, 0);
    assert.ok(s > 1.1 && s < 1.9);
  });

  it('keeps to the side the camera is on, and to the sunny side from straight ahead', () => {
    const p = pupAt(1, 0.045, 6, 0);
    assert.ok(planPortrait('threeQuarter', p, { x: 6, z: 7 }, null, 1.8, false)!.pos.x > 1);
    assert.ok(planPortrait('threeQuarter', p, { x: -4, z: 7 }, null, 1.8, false)!.pos.x < 1);
    assert.ok(planPortrait('threeQuarter', p, { x: 1, z: 9 }, 1.5, 1.8, false)!.pos.x > 1);
    assert.ok(planPortrait('threeQuarter', p, { x: 1, z: 9 }, -1.5, 1.8, false)!.pos.x < 1);
  });

  it('finds a clear view at the shed, whichever way the pup faces', () => {
    const spots: [string, PortraitSubject, boolean][] = [];
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      spots.push(['step', pupAt(STEP_POS.x, STEP_POS.y, STEP_POS.z, yaw), false]);
      spots.push(['aside', pupAt(ASIDE_POS.x, ASIDE_POS.y, ASIDE_POS.z, yaw), true]);
      spots.push(['behind', pupAt(0, 0.045, -SHED.halfD - 0.8, yaw), false]);
      spots.push(['corner', pupAt(7.2, 0.045, -4.2, yaw), false]);
    }
    for (const [name, p, doors] of spots) {
      for (const shot of SHOTS) {
        const v = planPortrait(shot, p, FRONT, null, 1.8, doors);
        assert.ok(v, `${shot}: no view (${name}, yaw ${p.bodyYaw.toFixed(1)})`);
        assert.ok(clearView(v.pos, p.head, doors));
        assert.ok(Math.abs(v.pos.x) > SHED.halfW || Math.abs(v.pos.z) > SHED.halfD, 'camera inside the shed');
        assert.ok(v.pos.y >= 0.28);
        assert.ok(Math.hypot(v.pos.x - v.target.x, v.pos.y - v.target.y, v.pos.z - v.target.z) > 0.7);
      }
    }
  });

  it('frames the face and three-quarter through the open doors, then cuts inside for a profile', () => {
    const p = pupAt(DOOR_MAT.x, FLOOR_Y + DOOR_MAT.thickness, DOOR_MAT.z, 0);
    for (const aspect of [1.8, 1, 0.43]) {
      const face = planPortrait('face', p, FRONT, null, aspect, 1)!;
      const q = planPortrait('threeQuarter', p, FRONT, null, aspect, 1)!;
      const side = planPortrait('profile', p, FRONT, null, aspect, 1)!;
      assert.ok(face.pos.z > SILL.frontZ && q.pos.z > SILL.frontZ);
      assert.ok(offFace(face, p, 0) < 0.3);
      assert.ok(offFace(q, p, 0) > 0.4 && offFace(q, p, 0) < 0.9);
      assert.ok(offFace(side, p, 0) > 1.3 && offFace(side, p, 0) < 1.9);
      assert.ok(canWalkInShed(side.pos, side.pos, 0.2, false));
      assert.ok(!clearFlight(q.pos, face.pos, p.feet, true));
      assert.ok(!clearFlight(face.pos, side.pos, p.feet, true));
      // In a tall window the lens needs to widen to get the whole tail in.
      const halfH = Math.atan(Math.tan(side.fov * Math.PI / 360) * aspect);
      assert.ok(spread(side, p, true) < halfH);
    }
  });

  it('checks the jambs, flared leaves and furniture, not the swing circles or tread', () => {
    const mat = { ...DOOR_MAT, y: FLOOR_Y + 0.3 };
    const outside = { ...mat, z: 3.2 };
    assert.ok(clearShedView(outside, mat, true));
    assert.ok(!clearShedView(outside, mat, 0.99));
    assert.ok(!clearShedView({ ...outside, x: 0.6 }, mat, 1)); // crosses the right leaf
    assert.ok(!clearShedView(outside, { ...mat, x: 0.3 }, 1)); // crosses the front wall
    assert.ok(!clearShedView({ ...mat, x: BENCH.x, z: BENCH.z }, mat, 1));
    // Both ends clear, bed across the middle.
    assert.ok(!clearShedView({ ...mat, x: 1.7, z: 1.2 }, { ...mat, x: 0.9, z: DOG_BED.z - 0.4 }, 1));
  });

  it('keeps the lens above the sill even with his chin on the mat', () => {
    const p = pupAt(DOOR_MAT.x, FLOOR_Y + DOOR_MAT.thickness, DOOR_MAT.z, 0);
    p.head.y = p.feet.y + 0.06;
    for (const shot of SHOTS) {
      const v = planPortrait(shot, p, FRONT, null, 1.8, true)!;
      assert.ok(v.pos.y > SILL.topY + 0.15);
      assert.ok(clearShedView(v.pos, p.head, true));
    }
  });

  it('finds a clear view on the crossing and floor, even looking back into the room', () => {
    const spots: [PortraitSubject, number][] = [];
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      spots.push([pupAt(STEP_POS.x, STEP_POS.y, STEP_POS.z, yaw), 1], [pupAt(-0.86, SILL.topY, 1.73, yaw), 1]);
      for (const swing of [0, 1]) {
        spots.push([pupAt(DOOR_MAT.x, FLOOR_Y + DOOR_MAT.thickness, DOOR_MAT.z, yaw), swing]);
        spots.push([pupAt(-0.2, FLOOR_Y, 0.62, yaw), swing]);
      }
    }
    for (const [p, doors] of spots) {
      for (const aspect of [1.8, 0.43]) {
        for (const shot of SHOTS) {
          const v = planPortrait(shot, p, FRONT, null, aspect, doors);
          assert.ok(v, `${shot}: no view at z=${p.feet.z}, yaw=${p.bodyYaw}, doors=${doors}, aspect=${aspect}`);
          assert.ok(clearShedView(v.pos, p.head, doors));
          assert.ok(clearShedView(v.pos, p.feet, doors));
          if (!doors) assert.ok(canWalkInShed(v.pos, v.pos, 0.2, false));
          if (shot === 'face') continue;
          const halfV = v.fov * Math.PI / 360;
          assert.ok(spread(v, p) < Math.min(halfV, Math.atan(Math.tan(halfV) * aspect)));
        }
      }
    }
  });

  it('flies only where the shed and the pup are not in the way', () => {
    const cam = { x: -0.3, y: 1.55, z: 11.8 };
    assert.ok(clearFlight(cam, { x: 1, y: 0.4, z: 7.5 }, { x: 1, z: 6 }, false));
    assert.ok(!clearFlight(cam, { x: 1, y: 0.4, z: 4.5 }, { x: 0.8, z: 6 }, false));
    assert.ok(!clearFlight(cam, { x: 0, y: 0.4, z: -4 }, { x: 1.4, z: -4 }, false));
    assert.ok(!clearFlight({ x: -1, y: 1.5, z: 1.6 }, { x: 1, y: 0.4, z: 7.5 }, { x: 1, z: 6 }, true));
  });

  it('starts a running pup in profile', () => {
    assert.equal(shotOrder(3)[0], 'profile');
    assert.equal(shotOrder(0)[0], 'threeQuarter');
    assert.equal(new Set(shotOrder(3)).size, 3);
  });
});
