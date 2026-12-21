import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot } from '../src/scene/dogBehavior.ts';
import { ASIDE_POS, STEP_POS, getYardSurface } from '../src/scene/yard.ts';
import type { JumpSpec } from '../src/scene/dogGait.ts';

function makeRng(seed = 777): () => number {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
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
});
