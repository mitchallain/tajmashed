import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBall, BALL_DRAG_Y } from '../src/scene/ball.ts';
import type { TextureBundle } from '../src/scene/textures.ts';
import { createDogBehavior, type BallSnapshot, type BehaviorCallbacks } from '../src/scene/dogBehavior.ts';
import { createDogGaitEngine, type GaitCommand } from '../src/scene/dogGait.ts';
import { createDogSkeleton } from '../src/scene/dogSkeleton.ts';
import { ASIDE_POS } from '../src/scene/yard.ts';

(globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
const fakeTextures = { ballColor: new THREE.Texture(), ballBump: new THREE.Texture() } as unknown as TextureBundle;

const CAM = new THREE.Vector3(-0.3, 1.55, 11.8);

/** Behaviour + gait settled on the bricks (doors open, not on steps). */
function rig(seed = 17, dt = 1 / 60, onBricks = true) {
  let s = seed;
  const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const beh = createDogBehavior(rng, { expressive: true });
  const gait = createDogGaitEngine();
  const skel = createDogSkeleton();
  const dragTarget = { x: 0.68, z: 2.95 };
  const ball: BallSnapshot = {
    state: 'free',
    pos: new THREE.Vector3(0.68, 0.068, 2.95),
    vel: new THREE.Vector3(),
    dragTarget,
    tugAllowed: true,
  };
  const log = {
    snaps: [] as boolean[],
    growls: 0,
    tugStarts: 0,
    tugEnds: [] as boolean[],
    catches: 0,
    jumps: 0,
  };
  const cb: BehaviorCallbacks = {
    onCatchBall() {
      log.catches++;
      ball.state = 'carried';
    },
    onDropBall(p) {
      ball.state = 'free';
      ball.pos.copy(p).setY(0.068);
    },
    onStartJump(spec) {
      log.jumps++;
      gait.startJump(spec);
    },
    onSnap(caught) {
      log.snaps.push(caught);
    },
    onGrowl() {
      log.growls++;
    },
    onStartTug() {
      log.tugStarts++;
    },
    onEndTug(won) {
      log.tugEnds.push(won);
    },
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
      assert.ok(Number.isFinite(p.x + p.y + p.z + beh.yaw));
      if (!gait.isJumping) assert.ok(Math.hypot(p.x - prev.x, p.z - prev.z) < 0.35, `jumped in ${beh.state}`);
      prev.copy(p);
      last = cmd;
      if (until(cmd)) return true;
    }
    return false;
  };
  if (onBricks) {
    beh.setDoorsOpen(true);
    assert.ok(run(15, () => beh.state === 'IDLE_STOOP'));
    assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.1);
  }
  return { beh, ball, dragTarget, log, run, cmd: () => last! };
}

describe('Jump-snap and tug play with the held ball', () => {
  it('crouches and jump-snaps at a ball held near him on the ground, with jaw open, clack and rate limit', () => {
    let sawMiss = false;
    let sawHit = false;
    for (const seed of [7, 19, 31, 53, 89, 137, 211, 307]) {
      const { beh, ball, dragTarget, log, run } = rig(seed);
      // Hold at ~0.72 m ahead (outside direct-tug range 0.60 m so it always tries jump-snap first)
      ball.state = 'dragging';
      ball.pos.set(beh.position.x, 0.44, beh.position.z + 0.72);
      dragTarget.x = ball.pos.x;
      dragTarget.z = ball.pos.z;
      beh.onBallDragStart(ball.pos);

      let sawCrouch = false;
      let sawHop = false;
      let maxJaw = 0;
      assert.ok(
        run(4, (cmd) => {
          if (beh.activity === 'snap:crouch') sawCrouch = true;
          if (beh.activity === 'snap:hop') {
            sawHop = true;
            maxJaw = Math.max(maxJaw, cmd.jawOpenRad ?? 0);
          }
          return log.snaps.length > 0 && beh.activity !== 'snap:hop';
        }),
        `seed ${seed} never snapped`
      );
      assert.ok(sawCrouch && sawHop, `seed ${seed} missing crouch/hop`);
      assert.ok(maxJaw > 0.55, `seed ${seed} jaw only opened ${maxJaw}`);
      assert.ok(log.jumps >= 1);
      if (log.snaps[0]) sawHit = true;
      else sawMiss = true;

      // Rate-limited: won't immediately snap again within 1 s after a miss
      if (!log.snaps[0]) {
        const before = log.snaps.length;
        run(1.0);
        assert.equal(log.snaps.length, before, 'snap not rate-limited');
      }
    }
    assert.ok(sawMiss && sawHit, `expected both misses and catches/tugs (miss=${sawMiss}, hit=${sawHit})`);
  });

  it('grips a close low ball for tug-of-war with growls and head shakes, and lets go when pulled hard', () => {
    // Pick a seed that enters tug directly (or via jump-snap latch)
    let tested = false;
    for (const seed of [3, 11, 23, 41, 71, 101]) {
      const { beh, ball, dragTarget, log, run } = rig(seed);
      ball.state = 'dragging';
      ball.pos.set(beh.position.x, 0.36, beh.position.z + 0.48);
      dragTarget.x = ball.pos.x;
      dragTarget.z = ball.pos.z;
      beh.onBallDragStart(ball.pos);
      if (!run(4, () => beh.state === 'TUGGING')) continue;
      tested = true;
      assert.equal(beh.tuggingBall, true);
      assert.equal(beh.activity, 'tug');
      assert.equal(log.tugStarts, 1);

      let maxShake = 0;
      let maxStalk = 0;
      const startZ = beh.position.z;
      run(0.9, (cmd) => {
        maxShake = Math.max(maxShake, cmd.headShakeWeight ?? 0);
        maxStalk = Math.max(maxStalk, cmd.stalkWeight ?? 0);
        return false;
      });
      assert.ok(maxShake > 0.5, `tug headShake ${maxShake}`);
      assert.ok(maxStalk > 0.6, `tug stalk ${maxStalk}`);
      assert.ok(log.growls >= 1, 'no play growl during tug');
      assert.ok(beh.position.z < startZ, 'did not pull back during tug');

      // Pull hard away from Tuck: he lets go and returns to ANTICIPATING with ball still dragging
      dragTarget.x = beh.position.x + 2.2;
      dragTarget.z = beh.position.z + 2.2;
      assert.ok(run(1.5, () => beh.state === 'ANTICIPATING'), `stuck in ${beh.state}`);
      assert.equal(beh.tuggingBall, false);
      assert.equal(ball.state, 'dragging');
      assert.deepEqual(log.tugEnds, [false]);
      break;
    }
    assert.ok(tested, 'none of the seeds entered TUGGING');
  });

  it('wins the ball into celebratory zoomies when the user releases mid-tug', () => {
    let won = false;
    for (const seed of [3, 11, 23, 41, 71, 101]) {
      const { beh, ball, dragTarget, log, run } = rig(seed);
      ball.state = 'dragging';
      ball.pos.set(beh.position.x, 0.36, beh.position.z + 0.48);
      dragTarget.x = ball.pos.x;
      dragTarget.z = ball.pos.z;
      beh.onBallDragStart(ball.pos);
      if (!run(4, () => beh.state === 'TUGGING')) continue;
      // User releases pointer during tug -> Tuck keeps the ball and runs victory zoomies
      beh.onBallReleased(ball.pos);
      assert.equal(beh.carryingBall, true);
      assert.equal(beh.state, 'ZOOMIES');
      assert.ok(run(0.1, () => ball.state === 'carried' && log.catches >= 1));
      // Finishes the round: drops the ball and returns home
      assert.ok(run(30, () => beh.state === 'IDLE_STOOP'), `ended in ${beh.state}`);
      assert.equal(beh.carryingBall, false);
      won = true;
      break;
    }
    assert.ok(won, 'did not reach tug win');
  });

  it('ends tug cleanly if the drag is cancelled or the timer expires', () => {
    // Drag cancel mid-tug
    let testedCancel = false;
    let testedTimeout = false;
    for (const seed of [3, 11, 23, 41, 71, 101]) {
      const r1 = rig(seed);
      r1.ball.state = 'dragging';
      r1.ball.pos.set(r1.beh.position.x, 0.36, r1.beh.position.z + 0.48);
      r1.dragTarget.x = r1.ball.pos.x;
      r1.dragTarget.z = r1.ball.pos.z;
      r1.beh.onBallDragStart(r1.ball.pos);
      if (!r1.run(4, () => r1.beh.state === 'TUGGING')) continue;
      r1.ball.state = 'free';
      r1.beh.onBallDragCancelled();
      assert.equal(r1.beh.tuggingBall, false);
      assert.ok(r1.run(15, () => r1.beh.state === 'IDLE_STOOP'));
      testedCancel = true;

      // Natural timeout (holding steady for 2–4 s)
      const r2 = rig(seed);
      r2.ball.state = 'dragging';
      r2.ball.pos.set(r2.beh.position.x, 0.36, r2.beh.position.z + 0.48);
      r2.dragTarget.x = r2.ball.pos.x;
      r2.dragTarget.z = r2.ball.pos.z;
      r2.beh.onBallDragStart(r2.ball.pos);
      assert.ok(r2.run(4, () => r2.beh.state === 'TUGGING'));
      assert.ok(r2.run(5, () => r2.beh.state === 'ANTICIPATING'));
      assert.ok(r2.log.growls >= 2, `expected multiple growls, got ${r2.log.growls}`);
      assert.deepEqual(r2.log.tugEnds, [false]);
      testedTimeout = true;
      break;
    }
    assert.ok(testedCancel && testedTimeout);
  });

  it('never triggers on the steps, when tugAllowed is false (attract/pause), or on a quick flick', () => {
    // On the steps (doors shut)
    {
      const { beh, ball, dragTarget, log, run } = rig(3, 1 / 60, false);
      ball.state = 'dragging';
      ball.pos.set(beh.position.x, 0.55, beh.position.z + 0.45);
      dragTarget.x = ball.pos.x;
      dragTarget.z = ball.pos.z;
      beh.onBallDragStart(ball.pos);
      run(3);
      assert.equal(beh.state, 'ANTICIPATING');
      assert.equal(log.snaps.length, 0);
      assert.equal(log.tugStarts, 0);
    }
    // tugAllowed = false (attract mode / photo pause)
    {
      const { beh, ball, dragTarget, log, run } = rig(3);
      ball.tugAllowed = false;
      ball.state = 'dragging';
      ball.pos.set(beh.position.x, 0.36, beh.position.z + 0.45);
      dragTarget.x = ball.pos.x;
      dragTarget.z = ball.pos.z;
      beh.onBallDragStart(ball.pos);
      run(3);
      assert.equal(beh.state, 'ANTICIPATING');
      assert.equal(log.snaps.length, 0);
      assert.equal(log.tugStarts, 0);
    }
    // Quick drag and release (< 0.4 s) -> normal fetch, never tug or snap
    {
      const { beh, ball, dragTarget, log, run } = rig(3);
      ball.state = 'dragging';
      ball.pos.set(beh.position.x, 0.36, beh.position.z + 0.45);
      dragTarget.x = ball.pos.x;
      dragTarget.z = ball.pos.z;
      beh.onBallDragStart(ball.pos);
      run(0.3);
      ball.state = 'free';
      ball.pos.set(2.5, 0.068, 5.5);
      beh.onBallReleased(ball.pos);
      assert.equal(beh.state, 'CHASING');
      assert.equal(log.snaps.length, 0);
      assert.equal(log.tugStarts, 0);
    }
  });

  it('ball controller lowers drag height when teasing near Tuck and tracks mouth while pointer updates dragTarget during tug', () => {
    const ball = createBall(fakeTextures);
    ball.dropAt(1.0, 4.0, 0.068);
    assert.ok(ball.beginDrag(1.0, 4.0, 0));
    const down = new THREE.Vector3(0, -1, 0);
    ball.updateDragFromRay(new THREE.Ray(new THREE.Vector3(1.0, 3.0, 4.0), down), 0.25, false, 20);
    for (let i = 0; i < 60; i++) ball.update(1 / 60, false);
    assert.ok(Math.abs(ball.position.y - BALL_DRAG_Y) < 0.03, `normal lift ${ball.position.y}`);

    // Dip lower when held close to Tuck
    ball.setTeaseDip(1);
    for (let i = 0; i < 60; i++) ball.update(1 / 60, false);
    assert.ok(ball.position.y < 0.42 && ball.position.y > 0.32, `dipped lift ${ball.position.y}`);

    // Enter tug: ball follows mouth while updateDragFromRay still moves dragTarget
    ball.setTugging(true);
    assert.equal(ball.tugging, true);
    assert.equal(ball.state, 'dragging');
    const mouth = new THREE.Vector3(0.8, 0.28, 3.6);
    const quat = new THREE.Quaternion();
    ball.updateDragFromRay(new THREE.Ray(new THREE.Vector3(2.4, 3.0, 5.2), down), 0.5, false, 80);
    for (let i = 0; i < 20; i++) {
      ball.syncCarriedTransform(mouth, quat, 1 / 60);
      ball.update(1 / 60, false);
    }
    assert.ok(ball.position.distanceTo(mouth) < 0.02, 'ball did not stay in mouth during tug');
    assert.ok(Math.hypot(ball.dragTarget.x - 2.4, ball.dragTarget.z - 5.2) < 0.1, 'dragTarget did not track pointer during tug');

    // Attach to mouth on tug win keeps state carried without resetting tugging leak
    ball.attachToMouth();
    assert.equal(ball.state, 'carried');
    assert.equal(ball.tugging, false);
  });
});
