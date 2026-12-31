import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot, type LeafSnapshot } from '../src/scene/dogBehavior.ts';
import { ASIDE_POS, DOG_YARD_BOUNDS, STEP_POS, getYardSurface, inDoorSweep, underRoof } from '../src/scene/yard.ts';
import { createDogGaitEngine, type JumpSpec } from '../src/scene/dogGait.ts';
import { createDogSkeleton, BONE, BALL_SOCKET, LEG_CHAINS, BODY_BONES } from '../src/scene/dogSkeleton.ts';
import { SHED } from '../src/scene/dimensions.ts';
import { createBlowingLeaves } from '../src/scene/blowingLeaves.ts';

function makeRng(seed = 777): () => number {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// Open door leaves (plan view): hinged at the jambs, swung out 0.62 pi (see shed.ts maxDoorAngle)
const OPEN_LEAVES: [{ x: number; z: number }, { x: number; z: number }][] = [-1, 1].map((side) => {
  const hingeX = side < 0 ? SHED.door.leftX : SHED.door.rightX;
  const a = Math.PI * 0.62;
  const leaf = SHED.door.width * 0.5;
  return [
    { x: hingeX, z: SHED.halfD - 0.03 },
    { x: hingeX - side * Math.cos(a) * leaf, z: SHED.halfD - 0.03 + Math.sin(a) * leaf },
  ];
});

function segmentsCross(a: { x: number; z: number }, b: { x: number; z: number }, c: { x: number; z: number }, d: { x: number; z: number }): boolean {
  const orient = (p: { x: number; z: number }, q: { x: number; z: number }, r: { x: number; z: number }) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
}

describe('stochastic fetch AI state machine', () => {
  it('completes a full fetch cycle: IDLE -> ANTICIPATING -> LEAP -> CHASING -> ZOOMIES -> DROP_BALL -> RETURNING -> IDLE', () => {
    const beh = createDogBehavior(makeRng(42));
    const seen = new Set<string>([beh.state]);
    const ball: BallSnapshot = {
      state: 'dragging',
      pos: new THREE.Vector3(2.2, 1.15, 5.4),
      vel: new THREE.Vector3(),
    };
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    let jumpRemain = 0;
    const jumpTarget = new THREE.Vector3();
    let dropped = false;

    const cb = {
      onCatchBall() { ball.state = 'carried'; },
      onDropBall(p: THREE.Vector3) { ball.state = 'free'; ball.pos.copy(p); dropped = true; },
      onStartJump(spec: JumpSpec) { jumpRemain = spec.duration; jumpTarget.copy(spec.to); },
    };

    beh.onBallDragStart(ball.pos);
    for (let i = 0; i < 40; i++) {
      beh.update(1 / 60, i / 60, ball, false, cam, cb);
      seen.add(beh.state);
    }
    ball.state = 'free';
    ball.pos.set(2.2, 0.068, 5.4);
    beh.onBallReleased(ball.pos);

    for (let step = 0; step < 1800; step++) {
      const dt = 1 / 60;
      if (jumpRemain > 0) {
        jumpRemain = Math.max(0, jumpRemain - dt);
        if (jumpRemain === 0) beh.position.copy(jumpTarget);
      }
      beh.update(dt, 1 + step * dt, ball, jumpRemain > 0, cam, cb);
      seen.add(beh.state);
      if (dropped && beh.state === 'IDLE_STOOP') break;
    }

    for (const st of ['IDLE_STOOP', 'ANTICIPATING', 'LEAP_OFF_STOOP', 'CHASING', 'ZOOMIES', 'DROP_BALL', 'RETURNING']) {
      assert.ok(seen.has(st), `missing state ${st}, saw ${[...seen].join(',')}`);
    }
    assert.equal(beh.state, 'IDLE_STOOP');
    assert.ok(Math.hypot(beh.position.x - STEP_POS.x, beh.position.z - STEP_POS.z) < 0.15);
  });

  it('lunges at a ball on the ground: head down and jaws wide, the ball barely moves into the mouth', () => {
    // Behaviour, gait and skeleton together: where the ball socket really is at the catch
    const BALL_R = 0.035;
    const spots: [number, number, number][] = [[2.0, 7.0, 0], [-3.5, 5.5, 0], [4.5, 4.0, 0], [-4.2, 8.0, 0], [1.0, 5.0, 2.0]];
    const beh = createDogBehavior(makeRng(5));
    const gait = createDogGaitEngine();
    const skel = createDogSkeleton();
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(), vel: new THREE.Vector3() };
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const cb = {
      onCatchBall() { ball.state = 'carried'; },
      onDropBall(p: THREE.Vector3) { ball.state = 'free'; ball.pos.copy(p).setY(BALL_R); ball.vel.set(0, 0, 0); },
      onStartJump(spec: JumpSpec) { gait.startJump(spec); },
    };
    gait.resetFeetToWorld(beh.position, beh.yaw);
    const sock = new THREE.Vector3();
    let t = 0;
    const dt = 1 / 60;
    for (const [x, z, roll] of spots) {
      ball.state = 'free';
      ball.pos.set(x, BALL_R, z);
      // (the last one rolls away from the pup)
      ball.vel.set(0, 0, roll);
      beh.onBallReleased(ball.pos);
      let lunged = false;
      let snap = -1;
      for (let i = 0; i < 60 * 25 && !(snap >= 0 && beh.state === 'IDLE_STOOP'); i++) {
        if (ball.state === 'free') {
          ball.pos.addScaledVector(ball.vel, dt);
          ball.vel.multiplyScalar(Math.exp(-1.2 * dt));
        }
        const free = ball.state === 'free';
        const cmd = beh.update(dt, t, ball, gait.isJumping, cam, cb, gait.poseWeight);
        if ((cmd.lungeWeight ?? 0) > 0 && snap < 0) {
          lunged = true;
          assert.ok(cmd.jawOpenRad > 0.15, 'jaws open in the lunge');
        }
        gait.update(dt, t, beh.position, beh.yaw, cmd, skel);
        t += dt;
        if (free && (ball.state as BallSnapshot['state']) === 'carried' && snap < 0) {
          // ball socket (model frame) vs the ball (world -> model frame)
          sock.set(...BALL_SOCKET).applyMatrix4(skel.worldMat[BONE.HEAD_ANCHOR]);
          const dx = ball.pos.x - beh.position.x;
          const dz = ball.pos.z - beh.position.z;
          const c = Math.cos(beh.yaw);
          const s = Math.sin(beh.yaw);
          snap = Math.hypot(dx * c - dz * s - sock.x, ball.pos.y - beh.position.y - sock.y, dx * s + dz * c - sock.z);
        }
      }
      assert.ok(snap >= 0, `caught the ball at (${x}, ${z})`);
      assert.ok(lunged, `lunged at the ball at (${x}, ${z})`);
      // (the plain reach left it ~0.3 m below and ahead of the mouth)
      assert.ok(snap < 0.1, `ball ${snap.toFixed(3)} m from the mouth at the catch (${x}, ${z})`);
      assert.equal(beh.state, 'IDLE_STOOP', `home after the ball at (${x}, ${z})`);
    }
  });

  it('routes behind the shed with doors open and returns to asidePos', () => {
    const beh = createDogBehavior(makeRng(99));
    beh.setDoorsOpen(true);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(0.0, 0.068, -3.4), vel: new THREE.Vector3() };
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    let jumpRemain = 0;
    const jumpTarget = new THREE.Vector3();
    let dropped = false;
    const cb = {
      onCatchBall() { ball.state = 'carried'; },
      onDropBall(p: THREE.Vector3) { ball.state = 'free'; ball.pos.copy(p); dropped = true; },
      onStartJump(spec: JumpSpec) { jumpRemain = spec.duration; jumpTarget.copy(spec.to); },
    };

    beh.onBallReleased(ball.pos);
    for (let step = 0; step < 2400; step++) {
      const dt = 1 / 60;
      if (jumpRemain > 0) {
        jumpRemain = Math.max(0, jumpRemain - dt);
        if (jumpRemain === 0) beh.position.copy(jumpTarget);
      }
      beh.update(dt, step * dt, ball, jumpRemain > 0, cam, cb);
      if (dropped && beh.state === 'IDLE_STOOP') break;
    }

    assert.equal(dropped, true, 'dog should catch and drop behind-shed ball');
    assert.equal(beh.state, 'IDLE_STOOP');
    assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.2);
  });

  it('handles rapid re-grab spam mid-chase and mid-leap without getting stuck', () => {
    const beh = createDogBehavior(makeRng(314));
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-2.5, 0.068, 6.0), vel: new THREE.Vector3() };
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    let jumpRemain = 0;
    const jumpTarget = new THREE.Vector3();
    const cb = {
      onCatchBall() { ball.state = 'carried'; },
      onDropBall(p: THREE.Vector3) { ball.state = 'free'; ball.pos.copy(p); },
      onStartJump(spec: JumpSpec) { jumpRemain = spec.duration; jumpTarget.copy(spec.to); },
    };

    beh.onBallReleased(ball.pos);
    for (let i = 0; i < 6; i++) {
      beh.update(1 / 60, i / 60, ball, jumpRemain > 0, cam, cb);
    }
    // Spam re-grab while mid-leap
    ball.state = 'dragging';
    ball.pos.set(1.5, 1.15, 4.0);
    beh.onBallDragStart(ball.pos);
    // Finish jump landing cleanly
    while (jumpRemain > 0) {
      jumpRemain = Math.max(0, jumpRemain - 1 / 60);
      if (jumpRemain === 0) beh.position.copy(jumpTarget);
      beh.update(1 / 60, 0.5, ball, jumpRemain > 0, cam, cb);
    }
    beh.update(1 / 60, 0.6, ball, false, cam, cb);
    assert.equal(beh.state, 'ANTICIPATING');
    assert.equal(beh.carryingBall, false);
    const groundY = getYardSurface(beh.position.x, beh.position.z).y;
    assert.ok(Math.abs(beh.position.y - groundY) < 0.05);
  });

  it('fetches a ball resting on the steps (even the pup\'s own seat) without stalling at the riser', () => {
    const spots = [
      { x: STEP_POS.x, z: STEP_POS.z }, // top step, where the pup sits
      { x: -0.4, z: 1.95 }, // top step, right side
      { x: -0.85, z: 2.24 }, // lower step
      { x: -0.88, z: 1.86 }, // back of the top step, left (perch lands deep on the treads)
    ];
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    for (const doors of [false, true]) for (const spot of spots) {
      for (const seed of [3, 11, 29]) {
        const beh = createDogBehavior(makeRng(seed));
        beh.setDoorsOpen(doors);
        if (doors) beh.position.set(ASIDE_POS.x, ASIDE_POS.y, ASIDE_POS.z); // where the pup rests with the doors open
        const ball: BallSnapshot = { state: 'dragging', pos: new THREE.Vector3(spot.x, 1.15, spot.z), vel: new THREE.Vector3() };
        let jumpRemain = 0;
        const jumpTarget = new THREE.Vector3();
        const cb = {
          onCatchBall() { ball.state = 'carried'; },
          onDropBall() {},
          onStartJump(spec: JumpSpec) {
            jumpRemain = spec.duration;
            jumpTarget.copy(spec.to);
            if (doors) {
              for (const leaf of OPEN_LEAVES) {
                assert.ok(!segmentsCross(spec.from, spec.to, leaf[0], leaf[1]), `seed ${seed}: hop ${spec.from.toArray().map((v) => v.toFixed(2))} -> ${spec.to.toArray().map((v) => v.toFixed(2))} passes through an open door leaf`);
              }
            }
          },
        };
        const step = (t: number) => {
          const dt = 1 / 60;
          if (jumpRemain > 0) {
            jumpRemain = Math.max(0, jumpRemain - dt);
            if (jumpRemain === 0) beh.position.copy(jumpTarget);
          }
          beh.update(dt, t, ball, jumpRemain > 0, cam, cb);
        };
        beh.onBallDragStart(ball.pos);
        for (let i = 0; i < 60; i++) step(i / 60);
        ball.state = 'free';
        ball.pos.set(spot.x, getYardSurface(spot.x, spot.z).y + 0.068, spot.z);
        beh.onBallReleased(ball.pos);
        let caughtAt = -1;
        for (let i = 0; i < 60 * 6 && caughtAt < 0; i++) {
          step(1 + i / 60);
          if ((ball.state as BallSnapshot['state']) === 'carried') caughtAt = i / 60;
        }
        assert.ok(caughtAt >= 0 && caughtAt < 4, `ball on step (${spot.x}, ${spot.z}) doors=${doors} seed ${seed}: caught at ${caughtAt.toFixed(2)} s (state ${beh.state})`);
        // ...and tears off into the yard from there, never through the shed wall
        for (let i = 0; i < 60 * 3; i++) {
          step(10 + i / 60);
          const p = beh.position;
          assert.ok(!(Math.abs(p.x) < SHED.halfW && Math.abs(p.z) < SHED.halfD), `dog inside the shed at ${p.toArray().map((v) => v.toFixed(2))} (${beh.state}) seed ${seed}`);
        }
      }
    }
  });

  it('gives up on an unreachable ball and goes home instead of chasing forever', () => {
    // Doors open: a ball resting in the nook between the steps and the open left door is out of reach
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const beh = createDogBehavior(makeRng(5));
    beh.setDoorsOpen(true);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-1.1, getYardSurface(-1.1, 2.05).y + 0.068, 2.05), vel: new THREE.Vector3() };
    let jumpRemain = 0;
    const jumpTarget = new THREE.Vector3();
    const cb = {
      onCatchBall() { ball.state = 'carried'; },
      onDropBall(p: THREE.Vector3) { ball.state = 'free'; ball.pos.copy(p); },
      onStartJump(spec: JumpSpec) { jumpRemain = spec.duration; jumpTarget.copy(spec.to); },
    };
    beh.onBallReleased(ball.pos);
    let longestChase = 0;
    let chase = 0;
    for (let i = 0; i < 60 * 40; i++) {
      const dt = 1 / 60;
      if (jumpRemain > 0) {
        jumpRemain = Math.max(0, jumpRemain - dt);
        if (jumpRemain === 0) beh.position.copy(jumpTarget);
      }
      beh.update(dt, i * dt, ball, jumpRemain > 0, cam, cb);
      chase = beh.state === 'CHASING' ? chase + dt : 0;
      longestChase = Math.max(longestChase, chase);
    }
    assert.ok(longestChase < 13, `chased for ${longestChase.toFixed(1)} s`);
    assert.equal(beh.state, 'IDLE_STOOP');
  });

  it('with the doors open, hops onto the steps between the open leaves, never through one', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    // The pup starts on the bricks just right of the open right leaf (beside the wall)
    for (const start of [{ x: 0.25, z: 2.3 }, { x: 0.1, z: 2.5 }]) {
      for (const spot of [{ x: STEP_POS.x, z: STEP_POS.z }, { x: -0.4, z: 1.95 }]) {
        const beh = createDogBehavior(makeRng(3));
        beh.setDoorsOpen(true);
        const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(spot.x, getYardSurface(spot.x, spot.z).y + 0.068, spot.z), vel: new THREE.Vector3() };
        let jumpRemain = 0;
        const jumpTarget = new THREE.Vector3();
        const cb = {
          onCatchBall() { ball.state = 'carried'; },
          onDropBall() {},
          onStartJump(spec: JumpSpec) {
            jumpRemain = spec.duration;
            jumpTarget.copy(spec.to);
            for (const leaf of OPEN_LEAVES) {
              assert.ok(!segmentsCross(spec.from, spec.to, leaf[0], leaf[1]), `hop ${spec.from.toArray().map((v) => v.toFixed(2))} -> ${spec.to.toArray().map((v) => v.toFixed(2))} passes through an open door leaf`);
            }
          },
        };
        beh.update(1 / 60, 0, ball, false, cam, cb);
        beh.position.set(start.x, getYardSurface(start.x, start.z).y, start.z);
        beh.onBallReleased(ball.pos);
        for (let i = 0; i < 60 * 8 && ball.state !== 'carried'; i++) {
          if (jumpRemain > 0) {
            jumpRemain = Math.max(0, jumpRemain - 1 / 60);
            if (jumpRemain === 0) beh.position.copy(jumpTarget);
          }
          beh.update(1 / 60, i / 60, ball, jumpRemain > 0, cam, cb);
        }
        assert.equal(ball.state, 'carried', `start ${start.x},${start.z} ball ${spot.x},${spot.z}`);
      }
    }
  });

  it('steps aside briskly when the doors open while sitting, landing clear of the door swing', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const beh = createDogBehavior(makeRng(5));
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-1.35, 0.068, 4.33), vel: new THREE.Vector3() };
    let jumpRemain = 0;
    let landed = -1;
    const jumpTarget = new THREE.Vector3();
    const cb = {
      onCatchBall() {},
      onDropBall() {},
      onStartJump(spec: JumpSpec) {
        jumpRemain = spec.duration;
        jumpTarget.copy(spec.to);
      },
    };
    for (let i = 0; i < 30; i++) beh.update(1 / 60, i / 60, ball, false, cam, cb);
    assert.equal(beh.state, 'IDLE_STOOP');
    // The doors are held closed (swing 0) until the pup is out of their way
    beh.setDoorsOpen(true);
    beh.setDoorSwing(0);
    for (let i = 0; i < 120 && landed < 0; i++) {
      if (jumpRemain > 0) {
        jumpRemain = Math.max(0, jumpRemain - 1 / 60);
        if (jumpRemain === 0) {
          beh.position.copy(jumpTarget);
          landed = (i + 1) / 60;
        }
      }
      beh.update(1 / 60, 1 + i / 60, ball, jumpRemain > 0, cam, cb);
    }
    assert.ok(landed > 0 && landed < 1.0, `landed after ${landed.toFixed(2)} s`);
    assert.ok(!inDoorSweep(beh.position.x, beh.position.z, 0.16));
    assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.1);
  });

  it('gets up out of the sit before turning to a grabbed ball, and only poses once facing it', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    // Ball held up off to the right of the seated pup (too far for the hop down a step): a big turn
    const ball: BallSnapshot = { state: 'dragging', pos: new THREE.Vector3(2.9, 0.9, 1.1), vel: new THREE.Vector3() };
    const cb = { onCatchBall() {}, onDropBall() {}, onStartJump() {} };
    for (const seed of [3, 9, 21, 40]) {
      const beh = createDogBehavior(makeRng(seed));
      for (let i = 0; i < 30; i++) beh.update(1 / 60, i / 60, { ...ball, state: 'free' }, false, cam, cb, 1);
      const yaw0 = beh.yaw;
      beh.onBallDragStart(ball.pos);
      // Still folded into the sit (the gait reports its pose weight): no turning yet
      for (let i = 0; i < 20; i++) beh.update(1 / 60, 1 + i / 60, ball, false, cam, cb, 1);
      assert.ok(Math.abs(beh.yaw - yaw0) < 1e-6, `seed ${seed}: turned ${beh.yaw - yaw0} rad while sitting`);
      // Up: it turns, and never bows / tippy-taps while it does
      let prevYaw = beh.yaw;
      let turned = 0;
      for (let i = 0; i < 180; i++) {
        const cmd = beh.update(1 / 60, 2 + i / 60, ball, false, cam, cb, 0);
        const rate = Math.abs(beh.yaw - prevYaw) * 60;
        prevYaw = beh.yaw;
        turned += rate / 60;
        if (rate > 0.5) assert.ok(cmd.playBowWeight === 0 && cmd.tippyTapWeight === 0, `seed ${seed}: posing while turning at ${rate.toFixed(2)} rad/s`);
      }
      assert.ok(turned > 1, `seed ${seed}: only turned ${turned.toFixed(2)} rad`);
    }
  });

  it('keeps zoomies on the ground and caps sprints even when clicked', () => {
    const cam = new THREE.Vector3(0, 1.5, 7);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(3, 0.068, 6), vel: new THREE.Vector3() };
    let fastest = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const beh = createDogBehavior(makeRng(seed));
      assert.ok(beh.startActivity('zoomies'));
      let frame = 0;
      let jumps = 0;
      const result = run(beh, ball, cam, 20, 0, {
        onJump(spec) {
          // One jump off the stoop and one onto each tread. No mid-run hops.
          assert.notEqual(spec.from.y, spec.to.y);
          jumps++;
        },
        onFrame(cmd) {
          if (seed % 2 === 0 && ++frame % 30 === 0 && beh.state === 'ZOOMIES') beh.triggerHappy();
          fastest = Math.max(fastest, cmd.speed);
        },
        until: () => beh.state === 'IDLE_STOOP',
      });
      assert.ok(result.states.includes('RETURNING'));
      assert.equal(jumps, 3, `seed ${seed}`);
    }
    assert.ok(fastest > 3.5 && fastest <= 4.1, `peak speed ${fastest}`);
  });

  it('climbs from the approach side without stopping to line up, then sits facing out', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    for (const start of [
      { x: 1.5, z: 4.5 },
      { x: -3, z: 5 },
      { x: -0.6, z: 6 },
      { x: -3, z: 2.4 },
      { x: 3, z: 2.4 },
    ]) {
      const beh = createDogBehavior(makeRng(5));
      const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(3, 0.068, 6), vel: new THREE.Vector3() };
      const jumps: JumpSpec[] = [];
      let jumpRemain = 0;
      const jumpTarget = new THREE.Vector3();
      const cb = {
        onCatchBall() {},
        onDropBall() {},
        onStartJump(spec: JumpSpec) {
          jumps.push(spec);
          jumpRemain = spec.duration;
          jumpTarget.copy(spec.to);
        },
      };
      beh.position.set(start.x, 0, start.z);
      beh.onBallDragCancelled();
      assert.equal(beh.state, 'RETURNING');
      let lastSpeed = 0;
      for (let i = 0; i < 60 * 15 && String(beh.state) !== 'IDLE_STOOP'; i++) {
        if (jumpRemain > 0) {
          jumpRemain = Math.max(0, jumpRemain - 1 / 60);
          if (jumpRemain === 0) beh.position.copy(jumpTarget);
        }
        const cmd = beh.update(1 / 60, i / 60, ball, jumpRemain > 0, cam, cb);
        if (!jumps.length) lastSpeed = cmd.speed;
      }
      assert.equal(beh.state, 'IDLE_STOOP', `from ${start.x},${start.z}`);
      assert.equal(jumps.length, 2, `from ${start.x},${start.z}: ${jumps.length} hops`);
      assert.ok(lastSpeed > 0.3, 'stopped before the first bound');
      const launch = jumps[0].from.x - STEP_POS.x;
      if (start.x < -1) assert.ok(launch < -0.4, 'should climb from the left');
      else if (start.x > 0) assert.ok(launch > 0.4, 'should climb from the right');
      else assert.ok(Math.abs(launch) < 0.2, 'should climb from the front');
      assert.equal(getYardSurface(jumps[0].to.x, jumps[0].to.z).surface, 'stepLow');
      assert.ok(Math.abs(jumps[0].to.y - SHED.steps.midY) < 1e-6);
      assert.ok(jumps[1].to.distanceTo(new THREE.Vector3(STEP_POS.x, STEP_POS.y, STEP_POS.z)) < 1e-6);
      // Steps round on the spot (no sit until facing the resting heading), then sits
      let cmd = beh.update(1 / 60, 20, ball, false, cam, cb);
      for (let i = 0; i < 180; i++) cmd = beh.update(1 / 60, 20 + i / 60, ball, false, cam, cb, cmd.sitWeight);
      assert.equal(cmd.sitWeight, 1);
      assert.ok(Math.abs(beh.yaw - -0.82) < 0.05, `rest yaw ${beh.yaw}`);
    }
  });

  it('pushes off the hinds, catches each tread on the forepaws and keeps the turn on top', () => {
    for (const [hz, x, z] of [[20, -3, 5], [60, 0.48, 4.08], [120, 1.5, 4.5]]) {
      const dt = 1 / hz;
      const beh = createDogBehavior(makeRng(5));
      const gait = createDogGaitEngine();
      const skel = createDogSkeleton();
      const cam = new THREE.Vector3(0, 1.5, 7);
      const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(3, 0.068, 6), vel: new THREE.Vector3() };
      const cb = { onCatchBall() {}, onDropBall() {}, onStartJump: gait.startJump };
      beh.position.set(x, 0, z);
      beh.onBallDragCancelled();
      gait.resetFeetToWorld(beh.position, beh.yaw);
      const up = new THREE.Vector3(0, 1, 0);
      const toe = new THREE.Vector3();
      const prev = LEG_CHAINS.map(() => new THREE.Vector3());
      let push = false, flight = false, caught = false;
      let landed = 0;
      let turned = false;
      for (let i = 0; i < 12 * hz; i++) {
        const cmd = beh.update(dt, i * dt, ball, gait.isJumping, cam, cb, gait.poseWeight);
        const climbing = gait.isJumping;
        const d = gait.update(dt, i * dt, beh.position, beh.yaw, cmd, skel);
        if (climbing) {
          const [lh, lf, rh, rf] = d.groundedFeet;
          if (lh && rh && !lf && !rf) push = true;
          if (push && !lh && !rh && !lf && !rf) flight = true;
          if (flight && lf && rf && !lh && !rh) caught = true;
          for (const [c, chain] of LEG_CHAINS.entries()) {
            const pad = d.footWorldPos[c]; // achieved by IK, not just the target
            const clearance = pad.y - getYardSurface(pad.x, pad.z).y - 0.012;
            assert.ok(clearance > -0.002 && (!d.groundedFeet[c] || clearance < 0.008), `${hz} Hz ${chain.name}: pad gap ${clearance}`);
            assert.ok(pad.distanceTo(prev[c]) < 5 * dt, `${hz} Hz ${chain.name}: paw snapped`);
            const paw = chain.bones[3];
            toe.fromArray(BODY_BONES[paw].capsuleEnd).applyMatrix4(skel.boneMatrices[paw]).applyAxisAngle(up, beh.yaw).add(beh.position);
            assert.ok(toe.y >= getYardSurface(toe.x, toe.z).y + 0.007, `${hz} Hz ${chain.name}: toe clipped riser`);
          }
          if (!gait.isJumping) {
            assert.ok(caught && lh && rh && lf && rf, `${hz} Hz: missing push / fore catch / landing`);
            const tread = landed++ === 0 ? 'stepLow' : 'stepHigh';
            for (const pad of d.footWorldPos) assert.equal(getYardSurface(pad.x, pad.z).surface, tread);
            push = flight = caught = false;
          }
        } else if (landed === 2) {
          for (const pad of d.footWorldPos) assert.ok(pad.y >= SHED.steps.topY, `${hz} Hz: stepped through top during turn`);
          if (cmd.sitWeight > 0) {
            turned = true;
            break;
          }
        }
        d.footWorldPos.forEach((pad, c) => prev[c].copy(pad));
      }
      assert.ok(turned, `${hz} Hz: did not complete both bounds and turn into the sit`);
    }
  });

  /** Step a behaviour for `seconds`, playing out hops and feeding the pose weight back. */
  function run(
    beh: ReturnType<typeof createDogBehavior>,
    ball: BallSnapshot,
    cam: THREE.Vector3,
    seconds: number,
    t0: number,
    hooks: {
      onCatch?: () => void;
      onDrop?: (p: THREE.Vector3) => void;
      until?: () => boolean;
      onJump?: (spec: JumpSpec) => void;
      onPounce?: (id: number) => void;
      onSnap?: (caught: boolean) => void;
      onFrame?: (cmd: ReturnType<typeof beh.update>) => void;
    } = {}
  ): { t: number; states: string[]; sitWeight: number } {
    let jumpRemain = 0;
    const jumpTarget = new THREE.Vector3();
    const states: string[] = [beh.state];
    const cb = {
      onCatchBall() {
        ball.state = 'carried';
        hooks.onCatch?.();
      },
      onDropBall(p: THREE.Vector3) {
        ball.state = 'free';
        ball.pos.set(p.x, 0.068, p.z);
        hooks.onDrop?.(p);
      },
      onStartJump(spec: JumpSpec) {
        hooks.onJump?.(spec);
        jumpRemain = spec.duration;
        jumpTarget.copy(spec.to);
      },
      onPounceLeaf(id: number) {
        hooks.onPounce?.(id);
      },
      onSnap(caught: boolean) {
        hooks.onSnap?.(caught);
      },
    };
    let pose = 0;
    let t = t0;
    for (let i = 0; i < seconds * 60; i++) {
      if (jumpRemain > 0) {
        jumpRemain = Math.max(0, jumpRemain - 1 / 60);
        if (jumpRemain === 0) beh.position.copy(jumpTarget);
      }
      if (ball.state === 'carried') ball.pos.set(beh.position.x, 0.3, beh.position.z);
      t += 1 / 60;
      const cmd = beh.update(1 / 60, t, ball, jumpRemain > 0, cam, cb, pose);
      pose = Math.max(cmd.sitWeight, cmd.playBowWeight, cmd.lieWeight ?? 0);
      hooks.onFrame?.(cmd);
      if (states[states.length - 1] !== beh.state) states.push(beh.state);
      if (hooks.until?.()) break;
    }
    return { t, states, sitWeight: pose };
  }

  it('left alone, fetches the ball by itself, brings it to the offer spot and sits facing the camera', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const offer = { x: 0.4, z: 6.2 };
    const beh = createDogBehavior(makeRng(11), { selfFetchAfter: 3, offerSpot: () => offer });
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3.2, 0.068, 4.6), vel: new THREE.Vector3() };
    const drop = { pos: null as THREE.Vector3 | null };
    const r = run(beh, ball, cam, 40, 0, { onDrop: (p) => (drop.pos = p.clone()), until: () => beh.state === 'BEGGING' });
    assert.deepEqual(
      r.states.filter((s) => s !== 'LEAP_OFF_STOOP'),
      ['IDLE_STOOP', 'CHASING', 'DROP_BALL', 'BEGGING'],
      r.states.join(' > ')
    );
    assert.ok(drop.pos, 'ball dropped');
    assert.ok(Math.hypot(drop.pos.x - offer.x, drop.pos.z - offer.z) < 0.7, `dropped ${drop.pos.x},${drop.pos.z}`);
    // Settles into a sit facing the camera
    const r2 = run(beh, ball, cam, 3, r.t);
    assert.equal(beh.state, 'BEGGING');
    const faceCam = Math.atan2(cam.x - beh.position.x, cam.z - beh.position.z);
    assert.ok(Math.abs(Math.atan2(Math.sin(beh.yaw - faceCam), Math.cos(beh.yaw - faceCam))) < 0.55, `yaw ${beh.yaw} vs ${faceCam}`);
    assert.ok(beh.canPet, 'can be petted while begging');
    // Ignored, it gives up and goes home (two hops onto the step)
    const r3 = run(beh, ball, cam, 60, r2.t, { until: () => beh.state === 'IDLE_STOOP' });
    assert.ok(r3.states.includes('RETURNING'), r3.states.join(' > '));
    assert.equal(beh.state, 'IDLE_STOOP');
    assert.ok(Math.hypot(beh.position.x - STEP_POS.x, beh.position.z - STEP_POS.z) < 0.15);
  });

  it('never fetches by itself unless asked to, nor when there is nowhere to bring the ball', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    for (const opts of [{}, { selfFetchAfter: 2, offerSpot: () => null }]) {
      const beh = createDogBehavior(makeRng(11), opts);
      const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3.2, 0.068, 4.6), vel: new THREE.Vector3() };
      const r = run(beh, ball, cam, 30, 0);
      assert.deepEqual(r.states, ['IDLE_STOOP']);
    }
  });

  it('a grab mid self-fetch starts a normal round of fetch', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const beh = createDogBehavior(makeRng(4), { selfFetchAfter: 1, offerSpot: () => ({ x: 0, z: 6 }) });
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(3.5, 0.068, 6.5), vel: new THREE.Vector3() };
    run(beh, ball, cam, 6, 0, { until: () => beh.state === 'CHASING' });
    assert.equal(beh.state, 'CHASING');
    ball.state = 'dragging';
    beh.onBallDragStart(ball.pos);
    assert.equal(beh.state, 'ANTICIPATING');
    ball.state = 'free';
    beh.onBallReleased(ball.pos);
    const r = run(beh, ball, cam, 30, 10, { until: () => beh.state === 'DROP_BALL' });
    assert.ok(r.states.includes('ZOOMIES'), `regular round: ${r.states.join(' > ')}`);
  });

  // ---------------------------------------------------------------- Idle activities
  const insideShed = (p: THREE.Vector3): boolean => Math.abs(p.x) < SHED.halfW && Math.abs(p.z) < SHED.halfD;

  it('idle activities are opt-in: left alone, the pup finds things to do and always comes home', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(2, 0.068, 6), vel: new THREE.Vector3() };
    // Without idleAfter: sits on the step the whole time (as before)
    const still = createDogBehavior(makeRng(21));
    assert.deepEqual(run(still, ball, cam, 60, 0).states, ['IDLE_STOOP']);
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const beh = createDogBehavior(makeRng(seed), { idleAfter: [2, 4], napSpot: () => ({ x: 1.6, z: 5.2 }) });
      const seen = new Set<string>();
      let bad = '';
      const r = run(beh, ball, cam, 240, 0, {
        onFrame: () => {
          if (beh.activity) seen.add(beh.activity.split(':')[0]);
          const p = beh.position;
          if (![p.x, p.y, p.z, beh.yaw].every(Number.isFinite)) bad = 'NaN';
          else if (insideShed(p)) bad = `inside the shed at ${p.x.toFixed(2)},${p.z.toFixed(2)}`;
          else if (p.x < DOG_YARD_BOUNDS.minX || p.x > DOG_YARD_BOUNDS.maxX || p.z < DOG_YARD_BOUNDS.minZ || p.z > DOG_YARD_BOUNDS.maxZ) bad = 'out of the yard';
        },
      });
      assert.equal(bad, '', `seed ${seed}: ${bad}`);
      assert.ok(seen.size >= 1, `seed ${seed}: did nothing (${r.states.join(' > ')})`);
      // Every outing ends back at rest on the step (the last may still be going on)
      const outings = r.states.filter((_st, i) => i > 0 && r.states[i - 1] === 'IDLE_STOOP').length;
      const homecomings = r.states.filter((st, i) => st === 'IDLE_STOOP' && i > 0).length;
      assert.ok(outings >= 2 && homecomings >= outings - 1, `seed ${seed}: ${r.states.join(' > ')}`);
      // and turning them off brings it home
      beh.setIdleActivities(false);
      run(beh, ball, cam, 40, r.t, { until: () => beh.state === 'IDLE_STOOP' });
      assert.equal(beh.state, 'IDLE_STOOP', `seed ${seed}`);
      assert.ok(Math.hypot(beh.position.x - STEP_POS.x, beh.position.z - STEP_POS.z) < 0.15);
    }
  });

  it('naps: walks to the spot, turns round, lies down, dozes off, can be stroked, wakes and stretches', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const nap = { x: 1.6, z: 5.2 };
    const beh = createDogBehavior(makeRng(3), { idleAfter: [1000, 1000], napSpot: () => nap });
    run(beh, ball, cam, 1, 0);
    assert.ok(beh.startActivity('nap'));
    const phases: string[] = [];
    let maxSleep = 0;
    let r = run(beh, ball, cam, 30, 1, {
      onFrame: (cmd) => {
        if (phases[phases.length - 1] !== beh.activity) phases.push(beh.activity);
        maxSleep = Math.max(maxSleep, cmd.sleepWeight ?? 0);
      },
      until: () => beh.activity === 'nap:sleep',
    });
    assert.deepEqual(phases, ['nap:go', 'nap:circle', 'nap:down', 'nap:sleep']);
    assert.ok(Math.hypot(beh.position.x - nap.x, beh.position.z - nap.z) < 0.3, 'naps at the spot');
    assert.ok(beh.canPet, 'a napping pup can be stroked');
    // Stroked while asleep: half wakes (drowsy), keeps lying
    let cmd = beh.update(1 / 60, r.t, ball, false, cam, { onCatchBall() {}, onDropBall() {}, onStartJump() {} }, 1);
    for (let i = 0; i < 60; i++) {
      beh.setPetting({ hand: beh.position.clone().setY(0.15), onHead: false, rub: 0.2 });
      cmd = beh.update(1 / 60, r.t + i / 60, ball, false, cam, { onCatchBall() {}, onDropBall() {}, onStartJump() {} }, 1);
    }
    assert.equal(cmd.lieWeight, 1);
    assert.ok((cmd.sleepWeight ?? 0) < 0.5 && (cmd.sleepWeight ?? 0) > 0, `drowsy ${cmd.sleepWeight}`);
    beh.setPetting(null);
    // Woken by a click: up, a stretch (play bow), then home
    beh.triggerHappy();
    let bowed = false;
    r = run(beh, ball, cam, 40, r.t + 1, {
      onFrame: (c) => (bowed ||= c.playBowWeight > 0.5),
      until: () => beh.state === 'IDLE_STOOP',
    });
    assert.ok(bowed, 'stretches after waking');
    assert.equal(beh.state, 'IDLE_STOOP');
  });

  it('rolls in the grass: goes to the lawn, sniffs, over on his back for a wriggle, up, a shake, and home', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    for (const seed of [2, 3, 9]) {
      const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
      const beh = createDogBehavior(makeRng(seed), { idleAfter: [1000, 1000], expressive: true });
      run(beh, ball, cam, 1, 0);
      assert.ok(beh.startActivity('roll'));
      const phases: string[] = [];
      let over = 0;
      let wriggle = 0;
      let rubbed = 0;
      const r = run(beh, ball, cam, 30, 1, {
        onFrame: (cmd) => {
          if (beh.state === 'ROLLING' && phases[phases.length - 1] !== beh.activity) phases.push(beh.activity);
          if (beh.activity === 'roll:roll') {
            assert.equal(getYardSurface(beh.position.x, beh.position.z).surface, 'lawn');
            assert.ok(beh.canPet, 'belly up: rub it');
            // Rub his belly for three seconds: he stays over for it
            if (rubbed < 180) beh.setPetting({ hand: beh.position.clone().setY(0.15), onHead: false, rub: 0.8 });
            else if (rubbed === 180) beh.setPetting(null);
            rubbed++;
          }
          over = Math.max(over, cmd.rollWeight ?? 0);
          wriggle = Math.max(wriggle, cmd.wriggleWeight ?? 0);
        },
        until: () => beh.state === 'RETURNING',
      });
      assert.deepEqual(phases, ['roll:go', 'roll:sniff', 'roll:down', 'roll:roll', 'roll:up', 'roll:shake'], `${beh.state} at ${r.t}`);
      assert.ok(over === 1 && wriggle > 0.5 && rubbed > 180, `${over} ${wriggle} ${rubbed}`);
    }
  });

  it('stretches front, then back', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(3), { idleAfter: [1000, 1000], napSpot: () => ({ x: 1.6, z: 5.2 }) });
    beh.startActivity('nap');
    const r = run(beh, ball, cam, 90, 0, { until: () => beh.activity === 'nap:stretch' });
    let fore = -1;
    let hind = -1;
    let frame = 0;
    run(beh, ball, cam, 8, r.t, {
      onFrame: (c) => {
        frame++;
        assert.ok(!((c.stretchFore ?? 0) > 0.3 && (c.stretchHind ?? 0) > 0.3));
        if ((c.stretchFore ?? 0) > 0.95 && fore < 0) fore = frame;
        if ((c.stretchHind ?? 0) > 0.95 && hind < 0) hind = frame;
      },
      until: () => beh.state !== 'NAPPING',
    });
    assert.ok(fore > 0 && hind > fore, `fore at ${fore}, hind at ${hind}`);
  });

  it('a grab wakes a napping pup straight into a round of fetch', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(5), { idleAfter: [1000, 1000], napSpot: () => ({ x: 1.6, z: 5.2 }) });
    beh.startActivity('nap');
    const r = run(beh, ball, cam, 40, 0, { until: () => beh.activity === 'nap:sleep' });
    ball.state = 'dragging';
    beh.onBallDragStart(ball.pos);
    assert.equal(beh.state, 'ANTICIPATING');
    const cmd = beh.update(1 / 60, r.t, ball, false, cam, { onCatchBall() {}, onDropBall() {}, onStartJump() {} }, 1);
    assert.equal(cmd.lieWeight, 0);
    assert.equal(cmd.sleepWeight, 0);
  });

  it('strolls about sniffing things, then goes home', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(2, 0.068, 6), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(9), { idleAfter: [1000, 1000] });
    beh.startActivity('wander');
    let maxSniff = 0;
    let sniffBursts = 0;
    let wasSniffing = false;
    let maxSpeed = 0;
    const r = run(beh, ball, cam, 90, 0, {
      onFrame: (cmd) => {
        maxSniff = Math.max(maxSniff, cmd.sniffWeight ?? 0);
        if (cmd.sniffing && !wasSniffing) sniffBursts++;
        wasSniffing = cmd.sniffing === true;
        if (beh.state === 'WANDERING') maxSpeed = Math.max(maxSpeed, cmd.speed);
      },
      until: () => beh.state === 'IDLE_STOOP',
    });
    assert.ok(r.states.includes('WANDERING'), r.states.join(' > '));
    assert.equal(beh.state, 'IDLE_STOOP', r.states.join(' > '));
    assert.ok(maxSniff === 1, 'nose to the ground');
    assert.ok(sniffBursts >= 2, `sniff bursts ${sniffBursts}`);
    assert.ok(maxSpeed < 0.9, `an amble, not a run (${maxSpeed.toFixed(2)} m/s)`);
  });

  it('notices a drifting camellia petal, pins it under a paw, then goes home', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(12), { idleAfter: [1000, 1000] });
    const material = new THREE.MeshStandardMaterial();
    const leaves = createBlowingLeaves(new THREE.BufferGeometry(), material, material, [new THREE.Vector3(-3.44, 4.83, 9.9)], makeRng(5));
    leaves.enabled = false;
    leaves.spawnPetal();
    let t = 0;
    let pinnedAt = -Infinity;
    const paw = new THREE.Vector3();
    const r = run(beh, ball, cam, 30, 0, {
      onFrame: () => {
        t += 1 / 60;
        leaves.update(1 / 60, t, false);
        const petal = leaves.current();
        if (t - pinnedAt < 2.5) {
          assert.ok(petal && !petal.airborne && petal.vel.lengthSq() === 0);
          assert.equal(petal.pos.x, paw.x);
          assert.equal(petal.pos.z, paw.z);
        }
        beh.setLeaf(petal);
      },
      onPounce: (id) => {
        const petal = leaves.current()!;
        assert.equal(petal.id, id);
        paw.copy(petal.pos);
        pinnedAt = t;
        leaves.pin(id, 2.5);
      },
    });
    assert.ok(r.states.includes('LEAF_CHASE') && pinnedAt > 0, r.states.join(' > '));
    assert.equal(beh.state, 'IDLE_STOOP', r.states.join(' > '));
  });

  it('chases a leaf blowing past, pounces on it, then goes home', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(12), { idleAfter: [1000, 1000] });
    const leaf: LeafSnapshot = { id: 7, pos: new THREE.Vector3(-1.5, 2.5, 4.2), vel: new THREE.Vector3(0.9, -0.6, 0.3), airborne: true };
    let pinned = 0;
    let pounces = 0;
    const r = run(beh, ball, cam, 30, 0, {
      onFrame: () => {
        // A falling leaf drifting on the wind, then skittering to a stop
        if (pinned > 0) {
          pinned -= 1 / 60;
          leaf.vel.set(0, 0, 0);
        } else if (leaf.airborne) {
          leaf.pos.addScaledVector(leaf.vel, 1 / 60);
          if (leaf.pos.y <= 0.01) {
            leaf.airborne = false;
            leaf.pos.y = 0.01;
            leaf.vel.set(0.4, 0, 0.1);
          }
        } else {
          leaf.pos.addScaledVector(leaf.vel, 1 / 60);
          leaf.vel.multiplyScalar(Math.exp(-1 / 60));
        }
        beh.setLeaf(leaf);
      },
      onPounce: (id) => {
        assert.equal(id, 7);
        pinned = 2.5;
        pounces++;
      },
      until: () => beh.state === 'IDLE_STOOP' && pounces > 0,
    });
    // (the chase is a coin toss per leaf: this seed chases)
    assert.ok(r.states.includes('LEAF_CHASE'), r.states.join(' > '));
    assert.ok(pounces >= 1, 'pounced on it');
    assert.equal(beh.state, 'IDLE_STOOP', r.states.join(' > '));
    // Decided once per leaf: the same leaf blowing about again isn't chased again
    leaf.vel.set(0.8, 0, 0);
    const r2 = run(beh, ball, cam, 5, r.t, { onFrame: () => beh.setLeaf(leaf) });
    assert.deepEqual(r2.states, ['IDLE_STOOP']);
  });

  it('responds to petting at rest: relaxes, and brisk body rubbing sets off the scratch reflex', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const beh = createDogBehavior(makeRng(8));
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(2, 0.068, 6), vel: new THREE.Vector3() };
    const cb = { onCatchBall() {}, onDropBall() {}, onStartJump() {} };
    let cmd = beh.update(1 / 60, 0, ball, false, cam, cb, 1);
    assert.ok(beh.canPet);
    // The dog's left flank (+X in its own frame)
    const flank = new THREE.Vector3(beh.position.x + Math.cos(beh.yaw) * 0.12, beh.position.y + 0.2, beh.position.z - Math.sin(beh.yaw) * 0.12);
    for (let i = 0; i < 60; i++) {
      beh.setPetting({ hand: flank, onHead: false, rub: 0.1 });
      cmd = beh.update(1 / 60, i / 60, ball, false, cam, cb, 1);
    }
    assert.ok((cmd.petWeight ?? 0) > 0.9, `petWeight ${cmd.petWeight}`);
    assert.ok((cmd.kickWeight ?? 0) < 0.01, 'a slow stroke does not kick');
    assert.equal(cmd.sitWeight, 1, 'stays sitting');
    for (let i = 0; i < 90; i++) {
      beh.setPetting({ hand: flank, onHead: false, rub: 0.9 });
      cmd = beh.update(1 / 60, 1 + i / 60, ball, false, cam, cb, 1);
    }
    assert.ok((cmd.kickWeight ?? 0) > 0.9, `kickWeight ${cmd.kickWeight}`);
    assert.equal(cmd.kickSide, 1, 'the scratched side kicks');
    // Head scratches don't kick
    for (let i = 0; i < 120; i++) {
      beh.setPetting({ hand: flank, onHead: true, rub: 0.9 });
      cmd = beh.update(1 / 60, 3 + i / 60, ball, false, cam, cb, 1);
    }
    assert.ok((cmd.kickWeight ?? 0) < 0.05);
    beh.setPetting(null);
    for (let i = 0; i < 120; i++) cmd = beh.update(1 / 60, 5 + i / 60, ball, false, cam, cb, 1);
    assert.ok((cmd.petWeight ?? 0) < 0.02);
    // Not while it's busy fetching
    beh.onBallReleased(ball.pos);
    assert.equal(beh.canPet, false);
    beh.setPetting({ hand: flank, onHead: false, rub: 1 });
    for (let i = 0; i < 30; i++) cmd = beh.update(1 / 60, 8 + i / 60, ball, false, cam, cb, 0);
    assert.ok((cmd.petWeight ?? 0) < 0.02);
  });

  it('in the snow: goes out, watches flakes drift down, snaps at them, shakes off and goes home', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(4), { idleAfter: [1000, 1000] });
    beh.setSnowing(true);
    assert.equal(beh.snowFlake, null);
    assert.ok(beh.startActivity('snow'));
    const phases = new Set<string>();
    let snaps = 0;
    let caught = 0;
    let maxShake = 0;
    let maxJaw = 0;
    let flakeSeen = 0;
    let closest = Infinity;
    let bad = '';
    run(beh, ball, cam, 60, 0, {
      onFrame: (cmd) => {
        phases.add(beh.activity);
        maxShake = Math.max(maxShake, cmd.shakeWeight ?? 0);
        if (beh.activity === 'snow:snap') maxJaw = Math.max(maxJaw, cmd.jawOpenRad);
        const f = beh.snowFlake;
        if (f) {
          flakeSeen++;
          // The flake comes down in front of the nose
          const mx = beh.position.x + Math.sin(beh.yaw) * 0.24;
          const mz = beh.position.z + Math.cos(beh.yaw) * 0.24;
          closest = Math.min(closest, Math.hypot(f.pos.x - mx, f.pos.y - (beh.position.y + 0.26), f.pos.z - mz));
          if (![f.pos.x, f.pos.y, f.pos.z].every(Number.isFinite)) bad = 'NaN flake';
        }
        if (![beh.position.x, beh.position.z, beh.yaw].every(Number.isFinite)) bad = 'NaN';
        if (beh.state === 'SNOW_PLAY' && beh.activity === 'snow:shake' && (cmd.sitWeight > 0 || cmd.speed > 0.2)) bad = 'shook while sitting or moving';
      },
      onSnap: (c) => {
        snaps++;
        if (c) caught++;
      },
      until: () => beh.state === 'IDLE_STOOP',
    });
    assert.equal(bad, '');
    for (const ph of ['snow:go', 'snow:watch', 'snow:snap', 'snow:shake']) assert.ok(phases.has(ph), `${ph} in ${[...phases].join(', ')}`);
    assert.ok(flakeSeen > 60, 'a flake to watch');
    assert.ok(closest < 0.2, `flakes come past the nose (${closest.toFixed(2)} m)`);
    assert.ok(snaps >= 2 && caught >= 1, `snaps ${snaps}, caught ${caught}`);
    assert.ok(maxJaw > 0.5, 'jaws open to snap');
    assert.ok(maxShake > 0.95, 'shakes the snow off');
    assert.equal(beh.state, 'IDLE_STOOP', 'home again');
    assert.equal(beh.snowFlake, null);
  });

  it('snow play is only an option while it snows, and stops when it stops', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(2, 0.068, 6), vel: new THREE.Vector3() };
    for (const seed of [1, 2, 3]) {
      const beh = createDogBehavior(makeRng(seed), { idleAfter: [1, 2] });
      const r = run(beh, ball, cam, 200, 0);
      assert.ok(!r.states.includes('SNOW_PLAY'), `seed ${seed}: ${r.states.join(' > ')}`);
    }
    const beh = createDogBehavior(makeRng(6), { idleAfter: [1000, 1000] });
    beh.setSnowing(true);
    beh.startActivity('snow');
    const r = run(beh, ball, cam, 20, 0, { until: () => beh.activity === 'snow:watch' });
    beh.setSnowing(false);
    run(beh, ball, cam, 1, r.t);
    assert.equal(beh.state, 'RETURNING');
  });

  it('naps somewhere dry while it snows without a shake; lying out in the snow ends in one', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    for (const [spot, wantShake] of [
      [null, false],
      [{ x: 1.6, z: 5.2 }, true],
    ] as const) {
      const beh = createDogBehavior(makeRng(3), { idleAfter: [1000, 1000], napSpot: () => spot });
      beh.setSnowing(true);
      beh.startActivity('nap');
      let r = run(beh, ball, cam, 60, 0, { until: () => beh.activity === 'nap:sleep' });
      if (!spot) assert.ok(underRoof(beh.position.x, beh.position.z), 'no sunny spot: the dry bricks under the eaves');
      beh.triggerHappy();
      let shook = false;
      r = run(beh, ball, cam, 40, r.t, { onFrame: (c) => (shook ||= (c.shakeWeight ?? 0) > 0.5), until: () => beh.state === 'IDLE_STOOP' });
      assert.equal(shook, wantShake, `nap at ${JSON.stringify(spot)}`);
      assert.equal(beh.state, 'IDLE_STOOP');
    }
  });

  it('in the rain: a soaked pup shakes off when it gets home, a dry one just sits', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    for (const [wet, doors] of [
      [1, false],
      [0, false],
      [1, true],
    ] as const) {
      const beh = createDogBehavior(makeRng(11));
      beh.setDoorsOpen(doors);
      beh.setRaining(true);
      const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(1.8, 0.068, 6.2), vel: new THREE.Vector3() };
      // (settled at home first; doors open + rain moves it under the eaves)
      let r = run(beh, ball, cam, 15, 0, { until: () => beh.state === 'IDLE_STOOP' });
      beh.onBallReleased(ball.pos);
      let dropped = false;
      r = run(beh, ball, cam, 40, r.t, { onDrop: () => (dropped = true), until: () => dropped && beh.state === 'RETURNING' });
      beh.setCoatWet(wet);
      let shookAt: THREE.Vector3 | null = null;
      r = run(beh, ball, cam, 30, r.t, {
        onFrame: (c) => {
          if ((c.shakeWeight ?? 0) > 0.5 && !shookAt) {
            shookAt = beh.position.clone();
            // (the shake sheds most of the water: rain mode lowers the coat)
            beh.setCoatWet(0.25);
          }
        },
        until: () => beh.state === 'IDLE_STOOP' && (wet === 0 || shookAt !== null),
      });
      run(beh, ball, cam, 2, r.t);
      assert.equal(beh.state, 'IDLE_STOOP', `wet ${wet} doors ${doors}`);
      assert.equal(shookAt !== null, wet > 0, `wet ${wet} doors ${doors}: shook`);
      if (shookAt) assert.ok(underRoof((shookAt as THREE.Vector3).x, (shookAt as THREE.Vector3).z), 'shakes at home, out of the rain');
      // home is under the roof either way
      assert.ok(underRoof(beh.position.x, beh.position.z), `wet ${wet} doors ${doors}: rests under the roof`);
    }
  });

  it('with the doors open, resting beside the steps tucks in under the eaves while it rains', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-3, 0.068, 7), vel: new THREE.Vector3() };
    const beh = createDogBehavior(makeRng(5));
    beh.setDoorsOpen(true);
    let r = run(beh, ball, cam, 20, 0, { until: () => beh.state === 'IDLE_STOOP' });
    run(beh, ball, cam, 1, r.t);
    assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.1);
    beh.setRaining(true);
    r = run(beh, ball, cam, 1, r.t + 1);
    r = run(beh, ball, cam, 20, r.t, { until: () => beh.state === 'IDLE_STOOP' });
    assert.ok(beh.position.z < ASIDE_POS.z - 0.1 && underRoof(beh.position.x, beh.position.z + 0.15), `z ${beh.position.z}`);
    beh.setRaining(false);
    r = run(beh, ball, cam, 1, r.t);
    run(beh, ball, cam, 20, r.t, { until: () => beh.state === 'IDLE_STOOP' });
    assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.1);
  });
});
