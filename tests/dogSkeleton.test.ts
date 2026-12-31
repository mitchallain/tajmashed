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
  hindDistalDir,
  LEG_CHAINS,
  BALL_SOCKET,
  EYE_CENTER,
  NOSE_CENTER,
  MOUTH_SLIT_Y,
} from '../src/scene/dogSkeleton.ts';
import { BALL_RADIUS } from '../src/scene/ball.ts';
import { JAW_CARRY } from '../src/scene/dogBehavior.ts';

describe('dog quadruped skeleton and analytic skinning', () => {
  it('produces identity skinning matrices in bind pose for all 27 body bones', () => {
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

    // Straps move with the trunk and the shoulder under them, exactly like the coat there; never with the free leg
    const riders: number[] = [BONE.PELVIS, BONE.LUMBAR, BONE.THORAX, BONE.NECK, BONE.HEAD_ANCHOR, BONE.FL_SCAPULA, BONE.FL_SHOULDER];
    for (const [x, y, z] of [[0.05, 0.2, 0.06], [0.06, 0.19, 0.09], [0.055, 0.17, -0.01], [0.03, 0.13, 0.01]]) {
      const harnessW = computeBodySkinWeights(x, y, z, 'harness');
      assert.ok(harnessW.indices.every((idx, k) => harnessW.weights[k] === 0 || riders.includes(idx)), `strap at ${x}, ${y}, ${z} rides ${harnessW.indices}`);
    }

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

  it('swings the point of the shoulder with the paw, and folds stifle and hock together', () => {
    const skel = createDogSkeleton();
    const at = (bone: number): THREE.Vector3 => skel.getBoneWorldPos(bone, new THREE.Vector3());
    const pose = (c: number, dz: number, y: number): void => {
      const chain = LEG_CHAINS[c];
      const rest = BODY_BONES[chain.bones[3]].restPos;
      const paw = new THREE.Vector3(rest[0], rest[1] + y, rest[2] + dz);
      const distalDir = new THREE.Vector3(0, 0.942, -0.334);
      if (chain.hind) hindDistalDir(at(chain.bones[0]), paw, distalDir);
      solveLeg(skel, c, { paw, distalDir, toeDir: new THREE.Vector3(0, 0, 1), forward: new THREE.Vector3(0, 0, 1), lateral: new THREE.Vector3(1, 0, 0) });
      skel.updateBodyMatrices();
    };
    pose(1, 0.07, 0);
    const reach = at(BONE.FL_SHOULDER);
    pose(1, -0.07, 0);
    const push = at(BONE.FL_SHOULDER);
    assert.ok(reach.z - push.z > 0.015 && reach.y > push.y, `shoulder travelled ${(reach.z - push.z).toFixed(3)}`);
    const angle = (a: number, b: number, c: number): number => at(a).sub(at(b)).angleTo(at(c).sub(at(b)));
    const joints = (): [number, number] => [angle(BONE.HL_HIP, BONE.HL_STIFLE, BONE.HL_HOCK), angle(BONE.HL_STIFLE, BONE.HL_HOCK, BONE.HL_PAW)];
    pose(0, 0, 0);
    const [stifle, hock] = joints();
    pose(0, 0, 0.05);
    const [stifleUp, hockUp] = joints();
    assert.ok(stifleUp < stifle - 0.2 && hockUp < hock - 0.2, `folded ${(stifle - stifleUp).toFixed(2)} / ${(hock - hockUp).toFixed(2)}`);
  });

  it('holds the carried ball between the open jaws without burying the muzzle in it', () => {
    const skel = createDogSkeleton();
    skel.updateHeadMatrices(JAW_CARRY);
    const socket = new THREE.Vector3(...BALL_SOCKET);
    // Nose leather rests on the ball surface rather than sinking into it
    const noseDist = socket.distanceTo(new THREE.Vector3(...NOSE_CENTER));
    assert.ok(noseDist > BALL_RADIUS - 0.012 && noseDist < BALL_RADIUS + 0.004, `nose ${noseDist.toFixed(4)} from ball centre`);
    // The ball sits below the eyes, not over the face
    assert.ok(socket.y + BALL_RADIUS < EYE_CENTER[1], `ball top ${(socket.y + BALL_RADIUS).toFixed(4)} vs eyes ${EYE_CENTER[1]}`);
    // Both jaws grip the ball's rear: incisors just inside its surface (lower jaw tip carried by the jaw bone)
    const lowerTip = new THREE.Vector3(0, 0.008, 0.088).applyMatrix4(skel.headBoneMatrices[1]);
    const lowerDepth = BALL_RADIUS - socket.distanceTo(lowerTip);
    const upperDepth = BALL_RADIUS - socket.distanceTo(new THREE.Vector3(0, MOUTH_SLIT_Y, 0.09));
    for (const [name, depth] of [['lower', lowerDepth], ['upper', upperDepth]] as const) {
      assert.ok(depth > 0.002 && depth < 0.015, `${name} jaw grip depth ${depth.toFixed(4)}`);
    }
  });
});
