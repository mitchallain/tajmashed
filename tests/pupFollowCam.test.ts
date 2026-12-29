import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPupFollowCam, segmentInBox, PUP_CAM_LIFT, throughDoorway } from '../src/pupFollowCam.ts';
import { ASIDE_POS, DOOR_MAX_ANGLE, getShedSurface, resolveYardCollision, STEP_POS } from '../src/scene/yard.ts';
import { DOOR_MAT, FLOOR_Y, SILL } from '../src/scene/interiorLayout.ts';
import { SHED } from '../src/scene/dimensions.ts';

const SHED_BOX = { minX: -SHED.halfW, maxX: SHED.halfW, minZ: -SHED.halfD, maxZ: SHED.halfD };

function rig(swing = 0) {
  const camera = new THREE.PerspectiveCamera();
  const target = new THREE.Vector3();
  const pup = new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z);
  const follow = createPupFollowCam({ camera, target, getPupPosition: (out) => out.copy(pup), doorSwing: () => swing });
  // The pup preset's portrait offset
  target.set(pup.x, pup.y + PUP_CAM_LIFT, pup.z);
  camera.position.set(-0.26, 0.7, 3.2);
  follow.start();
  follow.update(1 / 60, null, false);
  return { camera, target, pup, follow };
}

/** Walk the pup to (x, z) at `speed` m/s, stepping the follow camera at 60 Hz. */
function walk(r: ReturnType<typeof rig>, x: number, z: number, speed: number, check?: () => void): void {
  const dt = 1 / 60;
  for (let i = 0; i < 2000; i++) {
    const dx = x - r.pup.x;
    const dz = z - r.pup.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) break;
    const s = Math.min(d, speed * dt);
    r.pup.x += (dx / d) * s;
    r.pup.z += (dz / d) * s;
    r.pup.y = 0.045;
    r.follow.update(dt, null, false);
    check?.();
  }
}

function settle(r: ReturnType<typeof rig>, secs: number): void {
  for (let i = 0; i < secs * 60; i++) r.follow.update(1 / 60, null, false);
}

// Trace a bundle of rays through both jambs and the tips of the flared leaves,
// independently of how the follow camera picks a position.
function checkDoorway(cam: THREE.Vector3, pup: THREE.Vector3): void {
  const tipZ = SHED.halfD + SHED.door.width / 2 * Math.sin(DOOR_MAX_ANGLE);
  assert.ok(cam.z > tipZ + 0.2 && cam.z >= pup.z + 0.8);
  for (const z of [SILL.backZ, SHED.halfD, tipZ]) {
    if (z < pup.z) continue;
    const t = (z - pup.z) / (cam.z - pup.z);
    const flare = z === tipZ ? -SHED.door.width / 2 * Math.cos(DOOR_MAX_ANGLE) : 0;
    for (const side of [-1, 1]) {
      const x = THREE.MathUtils.lerp(pup.x + 0.2 * side, cam.x, t);
      const y = THREE.MathUtils.lerp(pup.y + 0.24 + 0.21 * side, cam.y, t);
      assert.ok(Math.abs(x - SHED.door.centerX) < SHED.door.width / 2 + flare - 0.04, `blocked at x=${x}, z=${z}`);
      assert.ok(y > SILL.topY && y < SHED.door.topY);
    }
  }
}

describe('pup follow camera', () => {
  it('segmentInBox measures the part of a segment inside a box', () => {
    assert.equal(segmentInBox(-5, 5, 5, 5, SHED_BOX), 0);
    assert.ok(Math.abs(segmentInBox(-5, 0, 5, 0, SHED_BOX) - 2 * SHED.halfW) < 1e-9);
    assert.ok(segmentInBox(0, 4, 0, -4, SHED_BOX) > 3);
  });

  it('follows the pup across the lawn, keeps its distance and comes back to the same view', () => {
    const r = rig();
    const offset0 = r.camera.position.clone().sub(r.target);
    const tooClose = () => {
      const d = Math.hypot(r.camera.position.x - r.pup.x, r.camera.position.z - r.pup.z);
      assert.ok(d > 0.8, `camera ${d.toFixed(2)} m from the pup`);
    };
    // Out to the lawn past the camera, round, and home again
    walk(r, 1.5, 6.5, 4.5, tooClose);
    walk(r, -3, 5, 4.5, tooClose);
    settle(r, 4);
    const lookErr = Math.hypot(r.target.x - r.pup.x, r.target.z - r.pup.z);
    assert.ok(lookErr < 0.01, `look target ${lookErr.toFixed(3)} m off the pup`);
    walk(r, STEP_POS.x, STEP_POS.z, 2);
    r.pup.y = STEP_POS.y;
    settle(r, 5);
    const offset = r.camera.position.clone().sub(r.target);
    assert.ok(offset.distanceTo(offset0) < 0.02, `offset drifted ${offset.distanceTo(offset0).toFixed(3)} m`);
  });

  it('uses the doorway only in the opening or room and only at full swing', () => {
    assert.equal(throughDoorway(STEP_POS, 0.99999), false);
    assert.equal(throughDoorway(STEP_POS, 1), true);
    assert.equal(throughDoorway(DOOR_MAT, 1), true);
    for (const pos of [ASIDE_POS, { x: -1, z: 3 }, { x: -1, z: -2.2 }, { x: 2.5, z: 0 }]) {
      assert.equal(throughDoorway(pos, 1), false);
    }
  });

  it('uses the actual partial swing to keep an outdoor orbit clear', () => {
    const r = rig(0.5);
    r.pup.copy(ASIDE_POS);
    settle(r, 2);
    const cam = r.camera.position.set(-0.2, 0.8, 2.45);
    const expected = resolveYardCollision(cam.x, cam.z, 0.25, 0.5);
    assert.ok(expected.hit);
    r.follow.update(1 / 60, null, true);
    assert.ok(Math.hypot(cam.x - expected.x, cam.z - expected.z) < 1e-6);
  });

  it('eases up from a low lawn shot on the approach to the top tread', () => {
    const r = rig(1);
    walk(r, STEP_POS.x, 5, 2);
    settle(r, 3);
    const cam = r.camera.position;
    while (r.pup.z > STEP_POS.z) {
      const last = cam.clone();
      r.pup.z = Math.max(STEP_POS.z, r.pup.z - 0.02);
      r.pup.y = THREE.MathUtils.lerp(STEP_POS.y, SHED.brickTopY, THREE.MathUtils.smoothstep(r.pup.z, STEP_POS.z, 2.5));
      r.follow.update(1 / 60, null, false);
      assert.ok(last.distanceTo(cam) < 0.07);
    }
    checkDoorway(cam, r.pup);
  });

  it('keeps him in sight in both directions across the sill, then holds a steady shot on the mat', () => {
    const r = rig(1);
    const cam = r.camera.position;
    for (const dest of [DOOR_MAT, { x: -0.2, z: 0.62 }, DOOR_MAT, STEP_POS, DOOR_MAT]) {
      const start = r.pup.clone();
      for (let i = 1; i <= 45; i++) {
        const last = cam.clone();
        r.pup.x = THREE.MathUtils.lerp(start.x, dest.x, i / 45);
        r.pup.z = THREE.MathUtils.lerp(start.z, dest.z, i / 45);
        r.pup.y = getShedSurface(r.pup.x, r.pup.z)!.y;
        r.follow.update(1 / 60, null, false);
        checkDoorway(cam, r.pup);
        assert.ok(last.distanceTo(cam) < 0.07, `camera jumped ${last.distanceTo(cam)} m`);
      }
    }
    settle(r, 4);
    assert.ok(r.target.distanceTo(r.follow.anchor(new THREE.Vector3())) < 0.001);
    const atRest = cam.clone();
    settle(r, 2);
    assert.ok(atRest.distanceTo(cam) < 0.001);
    checkDoorway(cam, r.pup);
  });

  it('constrains an orbit to the opening and restores the preferred view out on the lawn', () => {
    const r = rig(1);
    walk(r, -1, 4, 2);
    const preference = new THREE.Vector3(1.9, 3.6, -0.8);
    r.camera.position.addVectors(r.target, preference);
    r.follow.update(1 / 60, null, true);
    settle(r, 2);
    r.pup.set(DOOR_MAT.x, FLOOR_Y + DOOR_MAT.thickness, DOOR_MAT.z);
    for (let i = 0; i < 160; i++) {
      r.follow.update(1 / 60, null, false);
      checkDoorway(r.camera.position, r.pup);
    }
    walk(r, -1, 5, 2);
    settle(r, 5);
    assert.ok(r.camera.position.clone().sub(r.target).distanceTo(preference) < 0.01);
  });

  it('keeps a manual orbit clear of both jambs and the lintel', () => {
    const r = rig(1);
    r.pup.set(DOOR_MAT.x, FLOOR_Y + DOOR_MAT.thickness, DOOR_MAT.z);
    settle(r, 2);
    for (const x of [-3, 3]) {
      for (const y of [0.25, 5]) {
        r.camera.position.set(x, y, 1);
        r.follow.update(1 / 60, null, true);
        checkDoorway(r.camera.position, r.pup);
      }
    }
  });

  it('redirects a preset flight, not the live camera, and does not bake in the doorway limits', () => {
    const r = rig(1);
    r.pup.set(DOOR_MAT.x, FLOOR_Y + DOOR_MAT.thickness, DOOR_MAT.z);
    const endTarget = r.follow.anchor(new THREE.Vector3());
    const offset = new THREE.Vector3(0.36, 0.2, 1.22);
    const endPos = endTarget.clone().add(offset);
    const initial = r.camera.position.clone();
    r.follow.start();
    for (let i = 0; i < 60; i++) {
      r.pup.z -= 0.005;
      r.follow.update(1 / 60, { endPos, endTarget }, false);
      checkDoorway(endPos, r.pup);
    }
    assert.ok(initial.equals(r.camera.position));
    r.camera.position.copy(endPos);
    r.target.copy(endTarget);
    settle(r, 1);
    checkDoorway(r.camera.position, r.pup);
    walk(r, -1, 5, 2);
    settle(r, 4);
    assert.ok(r.camera.position.clone().sub(r.target).distanceTo(offset) < 0.01);
  });

  it('swings round so the shed does not hide the pup behind it', () => {
    const r = rig();
    walk(r, 3.0, 3.0, 4);
    walk(r, 3.1, -1.0, 4);
    walk(r, 0.5, -3.2, 4);
    settle(r, 3);
    const p = r.camera.position;
    assert.equal(segmentInBox(p.x, p.z, r.target.x, r.target.z, SHED_BOX), 0, `view blocked from (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
    assert.ok(Math.abs(p.x) > SHED.halfW || Math.abs(p.z) > SHED.halfD, 'camera inside the shed');
  });

  it('rides along with the user\'s orbit instead of fighting it', () => {
    const r = rig();
    // The user orbits to the pup's side
    r.camera.position.set(r.target.x + 1.2, r.target.y + 0.3, r.target.z + 0.2);
    for (let i = 0; i < 30; i++) r.follow.update(1 / 60, null, true);
    settle(r, 2);
    const offset = r.camera.position.clone().sub(r.target);
    assert.ok(offset.distanceTo(new THREE.Vector3(1.2, 0.3, 0.2)) < 0.02);
    // Stopped (another preset): the camera stays put
    r.follow.stop();
    const cam = r.camera.position.clone();
    const tgt = r.target.clone();
    walk(r, 2, 6, 4);
    assert.ok(r.camera.position.equals(cam) && r.target.equals(tgt));
  });
});
