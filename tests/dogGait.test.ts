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
import { DOOR_MAT, SILL } from '../src/scene/interiorLayout.ts';
import { getShedSurface, STEP_POS } from '../src/scene/yard.ts';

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

  it('stands still on the top step whichever way he faces', () => {
    for (let k = 0; k < 8; k++) {
      const yaw = (k * Math.PI) / 4;
      const skel = createDogSkeleton();
      const engine = createDogGaitEngine();
      const root = new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z);
      engine.resetFeetToWorld(root, 0);
      let lifted = 0;
      for (let i = 0; i < 360; i++) {
        // Turn on the spot for a second, then stand for five
        const turn = Math.min(i / 60, 1);
        const diag = engine.update(1 / 60, i / 60, root, yaw * turn, baseCmd({ yawRate: turn < 1 ? yaw : 0 }), skel);
        if (i >= 180 && diag.groundedFeet.some((g) => !g)) lifted++;
      }
      assert.equal(lifted, 0, `still stepping, facing ${yaw.toFixed(2)}`);
    }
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

  it('keeps the fore leg a near-straight strut through the stance, with no paw slipping, at every pace', () => {
    for (const speed of [0.3, 0.6, 0.8, 1.5, 2.6, 4.0]) {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      const root = new THREE.Vector3(4, 0, 2);
      gait.resetFeetToWorld(root, 0);
      const dt = 1 / 120;
      const p = [0, 1, 2].map(() => new THREE.Vector3());
      let prev: THREE.Vector3[] | null = null;
      let was: boolean[] = [];
      let slip = 0;
      let bent = Math.PI;
      for (let i = 0; i < 600; i++) {
        root.z += speed * dt;
        const d = gait.update(dt, i * dt, root, 0, baseCmd({ speed }), skel);
        if (i > 240) {
          for (let c = 0; c < 4; c++) if (prev && d.groundedFeet[c] && was[c]) slip = Math.max(slip, d.footWorldPos[c].distanceTo(prev[c]));
          if (d.groundedFeet[1] && speed < 0.85) {
            [BONE.FL_SHOULDER, BONE.FL_ELBOW, BONE.FL_WRIST].forEach((b, k) => skel.getBoneWorldPos(b, p[k]));
            bent = Math.min(bent, p[0].sub(p[1]).angleTo(p[2].sub(p[1])));
          }
        }
        prev = d.footWorldPos.map((q) => q.clone());
        was = [...d.groundedFeet];
      }
      assert.ok(slip < 5e-4, `${speed} m/s: a planted paw slid ${(slip * 1000).toFixed(2)} mm in a frame`);
      assert.ok(bent > 1.75, `${speed} m/s: elbow buckled to ${((bent * 180) / Math.PI).toFixed(0)} deg in stance`);
    }
  });

  it('rolls right over onto his back above the ground, and back onto his feet', () => {
    for (const side of [1, -1]) {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      const root = new THREE.Vector3(2, 0, 5);
      gait.resetFeetToWorld(root, 0.4);
      const dt = 1 / 60;
      const up = new THREE.Vector3();
      const at = new THREE.Vector3();
      let t = 0;
      let still: number = 0;
      const step = (secs: number, cmd: Partial<GaitCommand>): ReturnType<typeof gait.update> => {
        let d!: ReturnType<typeof gait.update>;
        for (let i = 0; i < secs * 60; i++) {
          d = gait.update(dt, (t += dt), root, 0.4, baseCmd({ rollSide: side, ...cmd }), skel);
          for (const m of skel.boneMatrices) assert.ok(m.elements.every(Number.isFinite));
          // (bone centres: the trunk, legs and skull stay out of the ground all the way over)
          for (let b = 0; b < BODY_BONES.length; b++) assert.ok(skel.getBoneWorldPos(b, at).y > (b >= BONE.TAIL0 && b <= BONE.TAIL3 ? -0.015 : 0), `bone ${b} at ${at.y.toFixed(3)}`);
          still = d.groundedFeet.filter((g) => g).length;
        }
        return d;
      };
      step(2, { lieWeight: 1 });
      step(1.5, { lieWeight: 1, rollWeight: 1 });
      up.set(0, 1, 0).applyQuaternion(skel.worldQuat[BONE.THORAX]);
      assert.ok(up.y < -0.95, `on his back: ${up.y.toFixed(2)}`);
      assert.equal(still, 0, 'legs in the air');
      assert.ok(gait.poseWeight > 0.9);
      for (const paw of [BONE.FL_PAW, BONE.HR_PAW]) assert.ok(skel.getBoneWorldPos(paw, at).y > 0.1);
      step(3, { lieWeight: 1, rollWeight: 1, wriggleWeight: 1 });
      step(3, {});
      up.set(0, 1, 0).applyQuaternion(skel.worldQuat[BONE.THORAX]);
      assert.ok(up.y > 0.95, 'the right way up');
      assert.equal(Number(still), 4, 'on his feet');
    }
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

describe('shed footing (opt-in)', () => {
  const PAD = 0.012;

  for (const [name, from, to] of [['in', STEP_POS, DOOR_MAT], ['out', DOOR_MAT, STEP_POS]] as const) {
    it(`walks ${name} over the sill: paws on each surface, none through it, no jolt`, () => {
      const yaw = Math.atan2(to.x - from.x, to.z - from.z);
      const len = Math.hypot(to.x - from.x, to.z - from.z);
      for (const fps of [120, 60, 20]) {
        // Different waits put the paws at different spots on the way to the riser
        for (let k = 0; k < 12; k++) {
          const label = `${fps} fps, start ${k}`;
          const dt = 1 / fps;
          const skel = createDogSkeleton();
          const gait = createDogGaitEngine();
          gait.setShedFooting(true);
          const root = new THREE.Vector3(from.x, getShedSurface(from.x, from.z)!.y, from.z);
          gait.resetFeetToWorld(root, yaw);
          const pelvis = new THREE.Vector3();
          const touch: (THREE.Vector3 | null)[] = [null, null, null, null];
          const seen = new Set<string>();
          let bodyY = NaN;
          let d = 0;
          let v = 0;
          for (let i = 0; i < 6 * fps; i++) {
            const speed = i * dt > k * 0.02 && d < len - 0.02 ? 0.3 : 0;
            v += (speed - v) * (1 - Math.exp(-8 * dt));
            d = Math.min(len, d + v * dt);
            root.x = from.x + ((to.x - from.x) * d) / len;
            root.z = from.z + ((to.z - from.z) * d) / len;
            root.y = getShedSurface(root.x, root.z)!.y;
            const diag = gait.update(dt, i * dt, root, yaw, baseCmd({ speed }), skel);
            for (const m of skel.boneMatrices) assert.ok(m.elements.every(Number.isFinite));
            const y = skel.getBoneWorldPos(BONE.PELVIS, pelvis).y + root.y;
            if (i > 0) assert.ok(Math.abs(y - bodyY) < 0.25 * dt + 0.002, `${label}: body jolted ${y - bodyY}`);
            bodyY = y;
            diag.footWorldPos.forEach((p, c) => {
              const s = getShedSurface(p.x, p.z);
              assert.ok(s, `${label}: paw ${c} off the footing at ${p.x}, ${p.z}`);
              const above = p.y - PAD - s.y;
              assert.ok(above > -0.002, `${label}: paw ${c} ${above} into the ${s.surface}`);
              if (!diag.groundedFeet[c]) {
                touch[c] = null;
                return;
              }
              // At full stretch over the riser a trailing pad peels up about a centimetre
              assert.ok(above < 0.013, `${label}: planted paw ${c} floats ${above}`);
              touch[c] ??= p.clone();
              assert.ok(p.distanceTo(touch[c]!) < 0.03, `${label}: planted paw ${c} dragged ${p.distanceTo(touch[c]!)}`);
              seen.add(s.surface);
            });
          }
          assert.ok(d > len - 0.03, `${label}: got there`);
          for (const s of ['stepHigh', 'sill', 'mat']) assert.ok(seen.has(s), `${label}: never stood on the ${s}`);
        }
      }
    });
  }

  it('turns round on the mat and then stands still', () => {
    for (const dt of [1 / 60, 0.05]) {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      gait.setShedFooting(true);
      const root = new THREE.Vector3(DOOR_MAT.x, getShedSurface(DOOR_MAT.x, DOOR_MAT.z)!.y, DOOR_MAT.z);
      gait.resetFeetToWorld(root, 0);
      let yaw = 0;
      let late = 0;
      for (let t = 0; t < 5; t += dt) {
        const yawRate = t < 1.5 ? 2.1 : 0;
        yaw += yawRate * dt;
        const diag = gait.update(dt, t, root, yaw, baseCmd({ yawRate }), skel);
        diag.footWorldPos.forEach((p, c) => {
          const above = p.y - PAD - getShedSurface(p.x, p.z)!.y;
          assert.ok(above > -0.003, `paw ${c} sank ${above}`);
          if (diag.groundedFeet[c]) assert.ok(above < 0.013, `paw ${c} floats ${above}`);
          if (t > 3 && !diag.groundedFeet[c]) late++;
        });
      }
      assert.equal(late, 0, 'kept shuffling');
    }
  });

  it('is off unless asked for: the shed stays solid underfoot', () => {
    const run = (toggle: boolean): number[] => {
      const skel = createDogSkeleton();
      const gait = createDogGaitEngine();
      if (toggle) {
        gait.setShedFooting(true);
        gait.setShedFooting(false);
      }
      const root = new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z);
      gait.resetFeetToWorld(root, 0);
      const out: number[] = [];
      for (let i = 0; i < 180; i++) {
        const yawRate = i < 80 ? 2.3 : 0;
        const diag = gait.update(1 / 60, i / 60, root, Math.min(i, 80) * (2.3 / 60), baseCmd({ yawRate }), skel);
        for (const p of diag.footWorldPos) out.push(p.x, p.y, p.z);
      }
      return out;
    };
    const plain = run(false);
    assert.deepEqual(run(true), plain);
    // Standing facing the doors, every paw keeps to the tread, short of the sill
    for (const z of [2, 5, 8, 11].map((i) => plain[plain.length - 12 + i])) assert.ok(z > SILL.frontZ, `paw at ${z}`);
  });
});
