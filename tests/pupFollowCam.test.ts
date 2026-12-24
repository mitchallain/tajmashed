import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPupFollowCam, segmentInBox, PUP_CAM_LIFT } from '../src/pupFollowCam.ts';
import { STEP_POS } from '../src/scene/yard.ts';
import { SHED } from '../src/scene/dimensions.ts';

const SHED_BOX = { minX: -SHED.halfW, maxX: SHED.halfW, minZ: -SHED.halfD, maxZ: SHED.halfD };

function rig() {
  const camera = new THREE.PerspectiveCamera();
  const target = new THREE.Vector3();
  const pup = new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z);
  const follow = createPupFollowCam({ camera, target, getPupPosition: (out) => out.copy(pup), doorsOpen: () => false });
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
