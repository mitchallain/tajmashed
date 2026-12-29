import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogSkeleton, BONE, BODY_BONES, NOSE_CENTER } from '../src/scene/dogSkeleton.ts';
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

  it('keeps the fore toes clear during low walking swings', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const root = new THREE.Vector3(-2, 0, 3);
    gait.resetFeetToWorld(root, 0);
    const cmd = baseCmd({ speed: 0.45 });
    const toe = new THREE.Vector3();
    const dt = 1 / 120;
    for (let i = 0; i < 360; i++) {
      root.z += cmd.speed * dt;
      gait.update(dt, i * dt, root, 0, cmd, skel);
      for (const paw of [BONE.FL_PAW, BONE.FR_PAW]) {
        toe.fromArray(BODY_BONES[paw].capsuleEnd).applyMatrix4(skel.boneMatrices[paw]);
        // Toe centre rests 10 mm above the lawn; allow 1 mm for the IK solve.
        assert.ok(toe.y >= 0.009, `toe scraped the lawn at frame ${i}: ${toe.y}`);
      }
    }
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

  it('steps round with a turn on the spot instead of pivoting over planted paws', () => {
    for (const rate of [0.6, 2.8, 4.5]) {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      const root = new THREE.Vector3(0, 0, 4);
      let yaw = 0;
      gait.resetFeetToWorld(root, yaw);
      const dt = 1 / 60;
      for (let i = 0; i < 30; i++) gait.update(dt, i * dt, root, yaw, baseCmd(), skel);
      let prev: THREE.Vector3[] | null = null;
      let prevGrounded: boolean[] = [];
      let slip = 0;
      let lifted = 0;
      for (let i = 0; i < 150; i++) {
        // Spin up and down at 30 rad/s² like the behaviour does
        const r = i < 100 ? Math.min(rate, (i + 1) * dt * 30) : Math.max(0, rate - (i - 99) * dt * 30);
        yaw += r * dt;
        const d = gait.update(dt, (30 + i) * dt, root, yaw, baseCmd({ yawRate: r }), skel);
        for (let c = 0; c < 4; c++) {
          if (prev && d.groundedFeet[c] && prevGrounded[c]) slip += Math.hypot(d.footWorldPos[c].x - prev[c].x, d.footWorldPos[c].z - prev[c].z);
          if (!d.groundedFeet[c]) lifted++;
        }
        prev = d.footWorldPos.map((p) => p.clone());
        prevGrounded = [...d.groundedFeet];
      }
      assert.ok(lifted > 0, `rate ${rate}: the paws never stepped`);
      assert.ok(slip < 0.01, `rate ${rate}: planted paws slid ${slip.toFixed(3)} m over the turn`);
    }
  });

  it('keeps tippy taps on the ground: the lift never ratchets the paws or the body upward', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const root = new THREE.Vector3(-0.65, 0.3, 1.99);
    gait.resetFeetToWorld(root, -0.82);
    const dt = 1 / 60;
    // Seated first, so the sit pose is still fading out while the taps start (the old bug)
    for (let i = 0; i < 120; i++) gait.update(dt, i * dt, root, -0.82, baseCmd({ sitWeight: 1 }), skel);
    let maxPaw = 0;
    let maxPelvis = 0;
    const pelvis = new THREE.Vector3();
    for (let i = 0; i < 240; i++) {
      const d = gait.update(dt, (120 + i) * dt, root, -0.82, baseCmd({ tippyTapWeight: 1, excitement: 1 }), skel);
      for (const p of d.footWorldPos) maxPaw = Math.max(maxPaw, p.y - root.y);
      maxPelvis = Math.max(maxPelvis, skel.getBoneWorldPos(BONE.PELVIS, pelvis).y);
    }
    // A tap lifts a fore paw ~3 cm; the old ratchet floated the pup ~20 cm off the step
    assert.ok(maxPaw < 0.06, `paw rose ${maxPaw.toFixed(3)} m above the step`);
    assert.ok(maxPelvis < 0.22, `pelvis rose to ${maxPelvis.toFixed(3)} m above the root`);
  });

  it('reports the eased sit pose weight through poseWeight', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const root = new THREE.Vector3(0, 0, 4);
    gait.resetFeetToWorld(root, 0);
    const dt = 1 / 60;
    assert.equal(gait.poseWeight, 0);
    for (let i = 0; i < 60; i++) gait.update(dt, i * dt, root, 0, baseCmd({ sitWeight: 1 }), skel);
    assert.ok(gait.poseWeight > 0.9, `sat: poseWeight ${gait.poseWeight}`);
    for (let i = 0; i < 90; i++) gait.update(dt, (60 + i) * dt, root, 0, baseCmd({ sitWeight: 0 }), skel);
    assert.ok(gait.poseWeight < 0.05, `stood: poseWeight ${gait.poseWeight}`);
  });

  it('lands a hop with the paws where they touch down (no skid or snap when it ends)', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const from = new THREE.Vector3(0.18, 0.045, 2.5);
    const to = new THREE.Vector3(-0.3, 0.16, 2.24);
    const yaw = Math.atan2(to.x - from.x, to.z - from.z);
    const pos = from.clone();
    gait.resetFeetToWorld(pos, yaw);
    const dt = 1 / 60;
    for (let i = 0; i < 20; i++) gait.update(dt, i * dt, pos, yaw, baseCmd(), skel);
    gait.startJump({ from, to, apexHeight: to.y + 0.1, duration: 0.36 });
    let prev: THREE.Vector3[] | null = null;
    let prevGrounded: boolean[] = [];
    let landingSlip = 0;
    for (let i = 0; i < 50; i++) {
      const d = gait.update(dt, (20 + i) * dt, pos, yaw, baseCmd(), skel);
      // From touchdown on (the body is over the landing spot), grounded paws must stay put
      if (prev && pos.distanceTo(to) < 1e-6) {
        for (let c = 0; c < 4; c++) {
          if (d.groundedFeet[c] && prevGrounded[c]) landingSlip = Math.max(landingSlip, Math.hypot(d.footWorldPos[c].x - prev[c].x, d.footWorldPos[c].z - prev[c].z));
        }
      }
      prev = d.footWorldPos.map((p) => p.clone());
      prevGrounded = [...d.groundedFeet];
    }
    assert.equal(gait.isJumping, false);
    assert.ok(landingSlip < 0.004, `a landed paw moved ${landingSlip.toFixed(3)} m in one frame`);
  });

  it('lies down with the belly near the ground, sleeps with the chin on the paws, sniffs with the nose down', () => {
    const settle = (cmd: GaitCommand, seconds = 4): { nose: THREE.Vector3; thoraxY: number; paws: THREE.Vector3[]; pose: number } => {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      const root = new THREE.Vector3(1, 0, 5);
      gait.resetFeetToWorld(root, 0.4);
      let d = gait.update(1 / 60, 0, root, 0.4, cmd, skel);
      for (let i = 1; i < seconds * 60; i++) d = gait.update(1 / 60, i / 60, root, 0.4, cmd, skel);
      const nose = new THREE.Vector3(...NOSE_CENTER).applyMatrix4(skel.worldMat[BONE.HEAD_ANCHOR]);
      const th = new THREE.Vector3();
      skel.getBoneWorldPos(BONE.THORAX, th);
      return { nose, thoraxY: th.y, paws: d.footWorldPos.map((p) => p.clone()), pose: gait.poseWeight };
    };
    const stand = settle(baseCmd());
    const lie = settle(baseCmd({ lieWeight: 1 }));
    const sleep = settle(baseCmd({ lieWeight: 1, sleepWeight: 1 }), 8);
    const sniff = settle(baseCmd({ sniffWeight: 1 }));
    assert.ok(lie.pose > 0.95, `poseWeight ${lie.pose}`);
    assert.ok(lie.thoraxY < stand.thoraxY - 0.08, `chest lowered (${lie.thoraxY.toFixed(3)} vs ${stand.thoraxY.toFixed(3)})`);
    assert.ok(sleep.nose.y < 0.08, `chin down on the paws (nose ${sleep.nose.y.toFixed(3)})`);
    assert.ok(lie.nose.y > sleep.nose.y + 0.1, 'head up while lying awake');
    assert.ok(sniff.nose.y < 0.08, `nose to the ground (${sniff.nose.y.toFixed(3)})`);
    for (const r of [lie, sleep, sniff]) for (const p of r.paws) assert.ok(Number.isFinite(p.x + p.y + p.z) && p.y < 0.03 && p.y > -0.01, `paw on the ground ${p.y}`);
  });

  it('wags at a dog-like rate (calm ~1.3 Hz, excited ~3.8 Hz) with no buzz when the excitement changes', () => {
    const tailYaw = (skel: ReturnType<typeof createDogSkeleton>): number => new THREE.Euler().setFromQuaternion(skel.localQuat[BONE.TAIL1]).y;
    /** Wag rate from sign changes of the tail's swing (about its mean) over `secs`, after a settle. */
    const wagHz = (excitementAt: (t: number) => number, t0: number, secs: number): { hz: number; maxHz: number } => {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      const root = new THREE.Vector3(0, 0, 4);
      gait.resetFeetToWorld(root, 0);
      const dt = 1 / 60;
      const ys: number[] = [];
      for (let i = 0; i < (2 + secs) * 60; i++) {
        const t = t0 + i * dt;
        gait.update(dt, t, root, 0, baseCmd({ excitement: excitementAt(t - t0) }), skel);
        if (i >= 120) ys.push(tailYaw(skel));
      }
      const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
      const flips: number[] = [];
      for (let i = 1; i < ys.length; i++) if (Math.sign(ys[i] - mean) !== Math.sign(ys[i - 1] - mean)) flips.push(i * dt);
      let minGap = Infinity;
      for (let i = 1; i < flips.length; i++) minGap = Math.min(minGap, flips[i] - flips[i - 1]);
      return { hz: flips.length / 2 / secs, maxHz: 1 / (2 * minGap) };
    };
    const calm = wagHz(() => 0.2, 0, 6);
    const excited = wagHz(() => 1, 0, 6);
    assert.ok(calm.hz > 1.0 && calm.hz < 2.0, `calm wag ${calm.hz.toFixed(2)} Hz`);
    assert.ok(excited.hz > 3.0 && excited.hz < 4.3, `excited wag ${excited.hz.toFixed(2)} Hz`);
    // Excitement rising and falling five minutes into a session: the wag speeds up and slows down
    // smoothly (a rate multiplied by the clock jumped the phase into a buzz)
    const swing = wagHz((t) => 0.6 + 0.4 * Math.sin(t * 1.7), 300, 6);
    assert.ok(swing.maxHz < 5, `wag half-cycles as fast as ${swing.maxHz.toFixed(1)} Hz`);
  });

  it('leans into a sprint launch and sits back braking, finite throughout', () => {
    const skel = createDogSkeleton();
    const gait = createDogGaitEngine();
    const root = new THREE.Vector3(0, 0, 0);
    gait.resetFeetToWorld(root, 0);
    const dt = 1 / 60;
    const pe = new THREE.Vector3();
    const ne = new THREE.Vector3();
    const trunkPitch = (): number => {
      skel.getBoneWorldPos(BONE.PELVIS, pe);
      skel.getBoneWorldPos(BONE.NECK, ne);
      return Math.atan2(ne.y - pe.y, ne.z - pe.z);
    };
    let v = 0;
    const phases: Record<string, number[]> = { launch: [], cruise: [], brake: [] };
    for (let i = 0; i < 300; i++) {
      // 0.5 s still, speed up at 6 m/s² to a trot of 1.8 m/s, cruise, then brake at 7 m/s²
      const t = i * dt;
      const a = t < 0.5 ? 0 : t < 0.8 ? 6 : t < 3 ? 0 : 7 * -1;
      v = Math.max(0, Math.min(1.8, v + a * dt));
      root.z += v * dt;
      gait.update(dt, t, root, 0, baseCmd({ speed: v }), skel);
      for (const m of skel.boneMatrices) assert.ok(m.elements.every(Number.isFinite));
      if (t > 0.6 && t < 0.85) phases.launch.push(trunkPitch());
      else if (t > 2.2 && t < 3) phases.cruise.push(trunkPitch());
      else if (t > 3.08 && t < 3.3) phases.brake.push(trunkPitch());
    }
    const avg = (a: number[]): number => a.reduce((s, x) => s + x, 0) / a.length;
    // + = nose up
    assert.ok(avg(phases.launch) < avg(phases.cruise) - 0.02, `launch ${avg(phases.launch).toFixed(3)} vs cruise ${avg(phases.cruise).toFixed(3)}`);
    assert.ok(avg(phases.brake) > avg(phases.cruise) + 0.02, `brake ${avg(phases.brake).toFixed(3)} vs cruise ${avg(phases.cruise).toFixed(3)}`);
  });

  it('remains strictly finite at dt=0.05 with extreme yaw reversal and gallop speed', () => {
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
