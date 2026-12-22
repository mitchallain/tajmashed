import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogSkeleton, BONE } from '../src/scene/dogSkeleton.ts';
import {
  computeGaitParameters,
  solveTwoBoneIK,
  createDogGaitEngine,
  type GaitCommand,
} from '../src/scene/dogGait.ts';

function baseCmd(overrides: Partial<GaitCommand> = {}): GaitCommand {
  return {
    speed: 0,
    yawRate: 0,
    sitWeight: 0,
    playBowWeight: 0,
    tippyTapWeight: 0,
    excitement: 0.5,
    headLookWorld: null,
    jawOpenRad: 0,
    pantAmount: 0,
    ...overrides,
  };
}

describe('canine gait biomechanics and analytical IK', () => {
  it('matches canine walk, diagonal trot, canter, and rotary gallop parameters', () => {
    const walk = computeGaitParameters(0.5, 1);
    assert.equal(walk.gait, 'walk');
    assert.ok(walk.dutyFactor > 0.55 && walk.dutyFactor < 0.72);
    assert.deepEqual(walk.offsets, [0.0, 0.25, 0.5, 0.75]);

    const trot = computeGaitParameters(1.5, 1);
    assert.equal(trot.gait, 'trot');
    assert.ok(Math.abs(trot.offsets[0] - trot.offsets[3]) < 0.04); // LH + RF diagonal pair

    const gallop = computeGaitParameters(4.0, 1);
    assert.equal(gallop.gait, 'gallop');
    assert.ok(gallop.dutyFactor < 0.30);
    assert.ok(gallop.spineFlexAmp > 0.3); // strong lumbar flexion/extension
    // Rotary sequence: LH (0) -> RH (~0.14) -> RF (~0.48) -> LF (~0.62)
    assert.ok(gallop.offsets[0] < gallop.offsets[2] && gallop.offsets[2] < gallop.offsets[3] && gallop.offsets[3] < gallop.offsets[1]);
  });

  it('solves 2-bone IK to exact segment lengths and bend direction', () => {
    const root = new THREE.Vector3(0, 0.19, 0);
    const target = new THREE.Vector3(0, 0.04, 0.04);
    const mid = new THREE.Vector3();
    const end = new THREE.Vector3();
    solveTwoBoneIK(root, target, 0.09, 0.09, new THREE.Vector3(0, 0, -1), mid, end);
    assert.ok(Math.abs(mid.distanceTo(root) - 0.09) < 1e-4);
    assert.ok(Math.abs(end.distanceTo(mid) - 0.09) < 1e-4);
    assert.ok(end.distanceTo(target) < 1e-4);
    assert.ok(mid.z < (root.z + end.z) * 0.5); // elbow bends backward
  });

  it('locks planted paws during walk stance (minimal foot sliding) and lands jumps accurately', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const root = new THREE.Vector3(0, 0, 4.0);
    gait.resetFeetToWorld(root, 0);

    let prevFoot0: THREE.Vector3 | null = null;
    let maxStanceSlip = 0;
    for (let i = 0; i < 90; i++) {
      const dt = 1 / 60;
      root.z += 0.6 * dt;
      const d = gait.update(dt, i * dt, root, 0, baseCmd({ speed: 0.6 }), skel);
      if (d.groundedFeet[0] && prevFoot0) {
        maxStanceSlip = Math.max(maxStanceSlip, d.footWorldPos[0].distanceTo(prevFoot0));
      }
      prevFoot0 = d.groundedFeet[0] ? d.footWorldPos[0].clone() : null;
    }
    assert.ok(maxStanceSlip < 0.015, `expected minimal stance slip, got ${maxStanceSlip}`);

    // Ballistic jump from top step to brick apron
    const jumpFrom = new THREE.Vector3(-0.6, 0.3, 1.99);
    const jumpTo = new THREE.Vector3(-0.6, 0.045, 2.55);
    gait.startJump({ from: jumpFrom, to: jumpTo, apexHeight: 0.45, duration: 0.45 });
    const pos = jumpFrom.clone();
    for (let i = 0; i < 60; i++) {
      gait.update(1 / 60, i / 60, pos, 0, baseCmd({ speed: 1.0 }), skel);
    }
    assert.equal(gait.isJumping, false);
    assert.ok(pos.distanceTo(jumpTo) < 0.03);
  });

  it('finishes mid-swing steps when stopping instead of snapping paws to the ground', () => {
    // Stop at 12 different points in the stride; no paw may drop faster than a swing does while moving
    for (const speed of [0.6, 1.5]) {
      let stopDrop = 0;
      let runDrop = 0;
      for (let k = 0; k < 12; k++) {
        const skel = createDogSkeleton();
        const gait = createDogGaitEngine();
        const root = new THREE.Vector3(0, 0, 3.0);
        gait.resetFeetToWorld(root, 0);
        let v = 0;
        let prev: THREE.Vector3[] | null = null;
        const stopAt = 60 + k * 3;
        for (let i = 0; i < stopAt + 40; i++) {
          const dt = 1 / 60;
          const cmd = i < stopAt ? speed : 0;
          v += (cmd - v) * (1 - Math.exp(-8 * dt));
          root.z += v * dt;
          const d = gait.update(dt, i * dt, root, 0, baseCmd({ speed: cmd }), skel);
          const cur = d.footWorldPos.map((p) => p.clone());
          if (prev && i > 30) {
            for (let c = 0; c < 4; c++) {
              const drop = prev[c].y - cur[c].y;
              if (i >= stopAt) stopDrop = Math.max(stopDrop, drop);
              else runDrop = Math.max(runDrop, drop);
            }
          }
          prev = cur;
        }
      }
      // The old one-frame plant dropped ~3 cm; a regular swing descends < 1 cm per frame here
      assert.ok(stopDrop < Math.max(0.015, runDrop * 1.5), `speed ${speed}: paw dropped ${stopDrop} m in one frame (moving: ${runDrop})`);
    }
  });

  it('remains strictly finite at dt=0.05 with extreme yaw reversal and gallop speed (Review Focus #5)', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const pos = new THREE.Vector3(0, 0, 4);
    gait.resetFeetToWorld(pos, 0);
    for (let i = 0; i < 80; i++) {
      const yawRate = i % 2 === 0 ? 12 : -12;
      const diag = gait.update(0.05, i * 0.05, pos, i * 0.4, baseCmd({ speed: 4.5, yawRate, excitement: 1 }), skel);
      for (const m of skel.boneMatrices) {
        assert.ok(m.elements.every(Number.isFinite));
      }
      assert.ok(Number.isFinite(diag.earRotL.x) && Number.isFinite(diag.earRotL.z) && Number.isFinite(diag.tagRot.x));
      const paw = skel.getBoneWorldPos(BONE.FL_PAW, new THREE.Vector3());
      assert.ok(Number.isFinite(paw.x) && Number.isFinite(paw.y) && Number.isFinite(paw.z));
    }
  });
});
