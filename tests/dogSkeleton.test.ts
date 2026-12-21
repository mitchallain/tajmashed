import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BODY_BONE_COUNT,
  BONE,
  BODY_BONES,
  createDogSkeleton,
  computeBodySkinWeights,
  computeHeadSkinWeights,
  createStandPose,
  createSitPose,
  createPlayBowPose,
  applyPoseToSkeleton,
  solveLeg,
  LEG_CHAINS,
} from '../src/scene/dogSkeleton.ts';

describe('dog quadruped skeleton and analytic skinning', () => {
  it('produces identity skinning matrices in bind pose for all 25 body bones', () => {
    assert.equal(BODY_BONES.length, BODY_BONE_COUNT);
    const skel = createDogSkeleton();
    skel.updateBodyMatrices();
    const id = new THREE.Matrix4();
    for (let i = 0; i < BODY_BONE_COUNT; i++) {
      for (let e = 0; e < 16; e++) {
        assert.ok(Math.abs(skel.boneMatrices[i].elements[e] - id.elements[e]) < 1e-5, `bone ${i} el ${e}`);
      }
    }
  });

  it('normalizes skin weights and isolates left/right legs and harness straps', () => {
    const flPaw = BODY_BONES[BONE.FL_PAW].restPos;
    const flW = computeBodySkinWeights(flPaw[0], flPaw[1], flPaw[2]);
    const sum = flW.weights.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-5);
    assert.ok(flW.indices.every((idx, k) => flW.weights[k] === 0 || (idx >= BONE.FL_SHOULDER && idx <= BONE.FL_PAW)));

    const harnessW = computeBodySkinWeights(0.05, 0.2, 0.06, 'harness');
    assert.ok(harnessW.indices.every((idx, k) => harnessW.weights[k] === 0 || idx === BONE.THORAX || idx === BONE.NECK));

    const jawW = computeHeadSkinWeights(0, 0.008, 0.072);
    assert.ok(jawW.weights[0] + jawW.weights[1] > 0.999);
    assert.ok(jawW.indices.includes(1));
  });

  it('places all 4 paws near y = 0 in stand pose and drops rump low in sit pose, forequarters low in play bow', () => {
    const skel = createDogSkeleton();
    const tmp = new THREE.Vector3();

    applyPoseToSkeleton(skel, createStandPose());
    for (const paw of [BONE.FL_PAW, BONE.FR_PAW, BONE.HL_PAW, BONE.HR_PAW]) {
      skel.getBoneWorldPos(paw, tmp);
      assert.ok(Math.abs(tmp.y - 0.012) < 0.015, `stand paw ${paw} y=${tmp.y}`);
    }

    applyPoseToSkeleton(skel, createSitPose());
    const sitPelvis = skel.getBoneWorldPos(BONE.PELVIS, new THREE.Vector3());
    const sitThorax = skel.getBoneWorldPos(BONE.THORAX, new THREE.Vector3());
    assert.ok(sitPelvis.y < 0.11 && sitThorax.y > sitPelvis.y + 0.06);

    applyPoseToSkeleton(skel, createPlayBowPose());
    const bowPelvis = skel.getBoneWorldPos(BONE.PELVIS, new THREE.Vector3());
    const bowThorax = skel.getBoneWorldPos(BONE.THORAX, new THREE.Vector3());
    assert.ok(bowPelvis.y > bowThorax.y + 0.04);
  });

  it('leg IK aimed at the rest paw targets reproduces the bind pose exactly', () => {
    const skel = createDogSkeleton();
    for (let c = 0; c < 4; c++) {
      const [, , distal, paw] = LEG_CHAINS[c].bones;
      const pawPos = new THREE.Vector3(...BODY_BONES[paw].restPos);
      const distalDir = new THREE.Vector3(...BODY_BONES[distal].restPos).sub(pawPos).normalize();
      const toeDir = new THREE.Vector3(...BODY_BONES[paw].capsuleEnd).sub(pawPos).normalize();
      solveLeg(skel, c, { paw: pawPos, distalDir, toeDir, forward: new THREE.Vector3(0, 0, 1), lateral: new THREE.Vector3(1, 0, 0) });
    }
    for (const q of skel.localQuat) assert.ok(1 - Math.abs(q.w) < 1e-6);
  });
});
