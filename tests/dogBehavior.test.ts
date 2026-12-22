import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot } from '../src/scene/dogBehavior.ts';
import { ASIDE_POS, STEP_POS, getYardSurface, inDoorSweep } from '../src/scene/yard.ts';
import type { JumpSpec } from '../src/scene/dogGait.ts';
import { SHED } from '../src/scene/dimensions.ts';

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
    let jumpTarget = new THREE.Vector3();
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

  it('routes behind the shed with doors open and returns to asidePos (Review Focus #3)', () => {
    const beh = createDogBehavior(makeRng(99));
    beh.setDoorsOpen(true);
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(0.0, 0.068, -3.4), vel: new THREE.Vector3() };
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    let jumpRemain = 0;
    let jumpTarget = new THREE.Vector3();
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

  it('handles rapid re-grab spam mid-chase and mid-leap without getting stuck (Review Focus #4)', () => {
    const beh = createDogBehavior(makeRng(314));
    const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-2.5, 0.068, 6.0), vel: new THREE.Vector3() };
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    let jumpRemain = 0;
    let jumpTarget = new THREE.Vector3();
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
          if (ball.state === 'carried') caughtAt = i / 60;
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
});
