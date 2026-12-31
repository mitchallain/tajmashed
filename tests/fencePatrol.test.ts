import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot, type BehaviorCallbacks } from '../src/scene/dogBehavior.ts';
import { createDogGaitEngine, type GaitCommand } from '../src/scene/dogGait.ts';
import { createDogSkeleton } from '../src/scene/dogSkeleton.ts';
import { createPupFollowCam, PUP_CAM_LIFT, segmentInBox } from '../src/pupFollowCam.ts';
import { SHED } from '../src/scene/dimensions.ts';
import {
  DOG_YARD_BOUNDS,
  FENCE_STRETCHES,
  STEP_POS,
  YARD_BOUNDS,
  nextWaypointAroundShed,
  resolveYardCollision,
} from '../src/scene/yard.ts';

const CAM = new THREE.Vector3(-0.3, 1.55, 11.8);
const SHED_BOX = { minX: -SHED.halfW, maxX: SHED.halfW, minZ: -SHED.halfD, maxZ: SHED.halfD };

function rig(seed = 1, dt = 1 / 60, opts?: { idleAfter?: [number, number]; preferFence?: () => boolean }) {
  let s = seed;
  const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const beh = createDogBehavior(rng, {
    expressive: true,
    idleAfter: opts?.idleAfter ?? [1e6, 1e6],
    napSpot: () => ({ x: 1.6, z: 5.2 }),
    preferFence: opts?.preferFence,
  });
  const gait = createDogGaitEngine();
  const skel = createDogSkeleton();
  const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-1.35, 0.068, 4.33), vel: new THREE.Vector3() };
  const cb: BehaviorCallbacks = {
    onCatchBall() { ball.state = 'carried'; },
    onDropBall(p) { ball.state = 'free'; ball.pos.copy(p).setY(0.068); },
    onStartJump(spec) { gait.startJump(spec); },
  };
  gait.resetFeetToWorld(beh.position, beh.yaw);
  const prev = beh.position.clone();
  let t = 0;
  let last: GaitCommand | null = null;
  const run = (seconds: number, until: (cmd: GaitCommand) => boolean = () => false): boolean => {
    for (let i = 0; i < seconds / dt; i++) {
      const cmd = beh.update(dt, t, ball, gait.isJumping, CAM, cb, gait.poseWeight);
      gait.update(dt, t, beh.position, beh.yaw, cmd, skel);
      t += dt;
      const p = beh.position;
      assert.ok(Number.isFinite(p.x + p.y + p.z + beh.yaw), 'NaN in pose');
      if (!gait.isJumping) assert.ok(Math.hypot(p.x - prev.x, p.z - prev.z) < 0.35, `teleported in ${beh.activity}`);
      prev.copy(p);
      // Never inside the shed, pecan trunks, right tree or outside the fences
      assert.ok(!(Math.abs(p.x) < SHED.halfW && Math.abs(p.z) < SHED.halfD), `inside shed at ${p.x},${p.z}`);
      assert.ok(p.x >= DOG_YARD_BOUNDS.minX && p.x <= DOG_YARD_BOUNDS.maxX, `x out of bounds: ${p.x}`);
      assert.ok(p.z >= DOG_YARD_BOUNDS.minZ && p.z <= DOG_YARD_BOUNDS.maxZ, `z out of bounds: ${p.z}`);
      assert.ok(Math.hypot(p.x - -0.25, p.z - -5.25) > 0.58, 'clipped pecan trunk A');
      assert.ok(Math.hypot(p.x - 0.85, p.z - -5.4) > 0.54, 'clipped pecan trunk B');
      assert.ok(Math.hypot(p.x - 8.4, p.z - -4.2) > 0.6, 'clipped right tree');
      last = cmd;
      if (until(cmd)) return true;
    }
    return false;
  };
  return { beh, ball, run, cmd: () => last! };
}

describe('Sniffing along the fence', () => {
  it('widens dog bounds to both fences while blocking the pecan trunks and right tree, leaving YARD_BOUNDS untouched', () => {
    // Ball / default YARD_BOUNDS unchanged
    const clampedDefault = resolveYardCollision(12, -7, 0.22, false);
    assert.ok(clampedDefault.x <= YARD_BOUNDS.maxX - 0.22 + 1e-6);
    assert.ok(clampedDefault.z >= YARD_BOUNDS.minZ + 0.22 - 1e-6);

    // Dog bounds reach ~0.35 m off back (z = -6.4) and right (x = 11.5) pickets
    const atBack = resolveYardCollision(4, -7, 0.22, false, false, DOG_YARD_BOUNDS);
    assert.ok(Math.abs(atBack.z - -6.04) < 0.03, `back z=${atBack.z}`);
    const atRight = resolveYardCollision(12, 1, 0.22, false, false, DOG_YARD_BOUNDS);
    assert.ok(Math.abs(atRight.x - 11.14) < 0.03, `right x=${atRight.x}`);

    // Both pecan trunks, the narrow gap between them, and the right tree block the dog
    for (const p of [{ x: -0.25, z: -5.25 }, { x: 0.3, z: -5.33 }, { x: 0.85, z: -5.4 }, { x: 8.4, z: -4.2 }]) {
      assert.equal(resolveYardCollision(p.x, p.z, 0.22, false, false, DOG_YARD_BOUNDS).hit, true);
    }
    // Router detours cleanly around the pecan when crossing behind the shed
    const wp = nextWaypointAroundShed({ x: -3, z: -5.5 }, { x: 4, z: -5.5 }, 0.22, false, DOG_YARD_BOUNDS);
    assert.ok(wp.z > -4.8, `expected detour on yard side of pecan, got (${wp.x}, ${wp.z})`);
    // Every fence stretch point clears obstacles
    for (const st of FENCE_STRETCHES) {
      for (const u of [st.min, (st.min + st.max) / 2, st.max]) {
        const x = st.axis === 'x' ? u : st.line + st.nx * 0.38;
        const z = st.axis === 'x' ? st.line + st.nz * 0.38 : u;
        assert.equal(resolveYardCollision(x, z, 0.22, false, false, DOG_YARD_BOUNDS).hit, false);
      }
    }
  });

  it('walks out to the fence, tracks along it with nose down, sniffs multiple stops, and returns home', () => {
    const stretchesSeen = new Set<string>();
    for (const [seed, dt] of [[1, 1 / 60], [2, 1 / 60], [5, 1 / 60], [9, 1 / 60], [14, 1 / 20], [21, 1 / 60]]) {
      const { beh, run } = rig(seed, dt);
      assert.ok(beh.startActivity('fence'));
      let reachedFence = false;
      let sawPatrolNoseDown = false;
      let sawSniffBurst = false;
      let maxSniffStops = 0;
      let prevAct = '';
      assert.ok(
        run(75, (cmd) => {
          const act = beh.activity;
          if (act !== prevAct) {
            if (act === 'fence:sniff') maxSniffStops++;
            prevAct = act;
          }
          if (beh.position.x > 10.9) {
            reachedFence = true;
            stretchesSeen.add('right');
          } else if (beh.position.z < -5.85) {
            reachedFence = true;
            stretchesSeen.add(beh.position.x > 0 ? 'back-right' : 'back-left');
          }
          if (act === 'fence:patrol' && (cmd.sniffWeight ?? 0) > 0.7 && cmd.speed > 0.1) sawPatrolNoseDown = true;
          if (act === 'fence:sniff' && (cmd.sniffWeight ?? 0) > 0.9 && cmd.sniffing) sawSniffBurst = true;
          return beh.state === 'IDLE_STOOP';
        }),
        `seed ${seed} did not finish fence patrol (stuck in ${beh.state} / ${beh.activity})`
      );
      assert.ok(reachedFence, `seed ${seed} never reached the fence`);
      assert.ok(sawPatrolNoseDown, `seed ${seed} never walked nose-down along the fence`);
      assert.ok(sawSniffBurst, `seed ${seed} never sniffed at a fence stop`);
      assert.ok(maxSniffStops >= 2, `seed ${seed} only sniffed ${maxSniffStops} stop(s)`);
      assert.ok(Math.hypot(beh.position.x - STEP_POS.x, beh.position.z - STEP_POS.z) < 0.15);
    }
    assert.ok(stretchesSeen.has('right') && stretchesSeen.has('back-right'), `only saw ${[...stretchesSeen].join(', ')}`);
  });

  it('breaks off a fence patrol cleanly for a ball grab, whistle, or disabling idle activities', () => {
    // 1. Ball drag
    {
      const { beh, ball, run } = rig(2);
      assert.ok(beh.startActivity('fence'));
      assert.ok(run(30, () => beh.activity === 'fence:sniff'));
      ball.state = 'dragging';
      ball.pos.set(2, 0.85, 5);
      beh.onBallDragStart(ball.pos);
      assert.equal(beh.state, 'ANTICIPATING');
    }
    // 2. Whistle
    {
      const { beh, run } = rig(2);
      assert.ok(beh.startActivity('fence'));
      assert.ok(run(30, () => beh.activity === 'fence:sniff'));
      assert.ok(beh.call({ x: 1, z: 4 }));
      assert.ok(run(25, () => beh.activity === 'call:here'));
    }
    // 3. Disabling idle activities brings him home
    {
      const { beh, run } = rig(5);
      assert.ok(beh.startActivity('fence'));
      assert.ok(run(30, () => beh.activity === 'fence:sniff'));
      beh.setIdleActivities(false);
      assert.ok(run(30, () => beh.state === 'IDLE_STOOP'));
    }
  });

  it('skips fence patrols in the rain and favours them when the Pup camera is active', () => {
    // Never picks fence in rain
    {
      const { beh, run } = rig(3, 1 / 60, { idleAfter: [2, 4], preferFence: () => true });
      beh.setRaining(true);
      let sawFence = false;
      run(180, () => {
        if (beh.activity.startsWith('fence:')) sawFence = true;
        return false;
      });
      assert.equal(sawFence, false);
    }
    // Picks fence more often when preferFence is on
    const countFences = (prefer: boolean): number => {
      let n = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const { beh, run } = rig(seed, 1 / 60, { idleAfter: [2, 4], preferFence: () => prefer });
        let inFence = false;
        run(180, () => {
          const f = beh.activity.startsWith('fence:');
          if (f && !inFence) n++;
          inFence = f;
          return false;
        });
      }
      return n;
    };
    const normal = countFences(false);
    const pupCam = countFences(true);
    assert.ok(pupCam > normal && pupCam >= 4, `expected pupCam (${pupCam}) > normal (${normal})`);
  });

  it('Pup camera follows Tuck along both fences on the yard side without clipping pickets or the shed', () => {
    const camera = new THREE.PerspectiveCamera();
    const target = new THREE.Vector3();
    const pup = new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z);
    const follow = createPupFollowCam({ camera, target, getPupPosition: (out) => out.copy(pup), doorSwing: () => 0 });
    target.set(pup.x, pup.y + PUP_CAM_LIFT, pup.z);
    camera.position.set(-0.26, 0.7, 3.2);
    follow.start();
    follow.update(1 / 60, null, false);

    const stepTo = (x: number, z: number) => {
      for (let i = 0; i < 600; i++) {
        const dx = x - pup.x;
        const dz = z - pup.z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-3) {
          const s = Math.min(d, 1.0 / 60);
          pup.x += (dx / d) * s;
          pup.z += (dz / d) * s;
          pup.y = 0;
        }
        follow.update(1 / 60, null, false);
        assert.ok(camera.position.x <= 11.12, `cam past right fence: ${camera.position.x}`);
        assert.ok(camera.position.z >= -6.02, `cam past back fence: ${camera.position.z}`);
      }
    };

    // Right fence
    stepTo(11.12, 2.0);
    stepTo(11.12, -1.5);
    assert.ok(Math.hypot(camera.position.x - pup.x, camera.position.z - pup.z) < 2.2, 'cam left behind at right fence');
    assert.ok(Math.hypot(camera.position.x - pup.x, camera.position.z - pup.z) >= 0.8, 'cam too close at right fence');
    assert.equal(segmentInBox(camera.position.x, camera.position.z, target.x, target.z, SHED_BOX), 0);

    // Back fence (past the right tree)
    stepTo(6.0, -6.02);
    stepTo(3.0, -6.02);
    assert.ok(Math.hypot(camera.position.x - pup.x, camera.position.z - pup.z) < 2.2, 'cam left behind at back fence');
    assert.ok(Math.hypot(camera.position.x - pup.x, camera.position.z - pup.z) >= 0.8, 'cam too close at back fence');
    assert.equal(segmentInBox(camera.position.x, camera.position.z, target.x, target.z, SHED_BOX), 0);

    // Even if the user orbits directly behind the back fence, camera stays on the yard side and >= MIN_DIST away
    camera.position.set(pup.x, 0.7, -6.8);
    follow.update(1 / 60, null, true);
    assert.ok(camera.position.z >= -6.02, `orbit crossed back fence: ${camera.position.z}`);
    assert.ok(Math.hypot(camera.position.x - target.x, camera.position.z - target.z) >= 0.83);
  });
});
