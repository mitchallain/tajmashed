import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BALL_RADIUS,
  BALL_DRAG_Y,
  createBall,
  projectRayToYard,
  stepBallPhysics,
  type BallBlocker,
  type BallPhysics,
} from '../src/scene/ball.ts';
import { YARD_BOUNDS, getYardSurface, resolveYardCollision } from '../src/scene/yard.ts';
import { SHED } from '../src/scene/dimensions.ts';
import type { TextureBundle } from '../src/scene/textures.ts';

// createBall paints its contact-shadow disc on a canvas; under node a context-less canvas stub is enough
(globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
const fakeTextures = { ballColor: new THREE.Texture(), ballBump: new THREE.Texture() } as unknown as TextureBundle;

function makePhys(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): BallPhysics {
  return {
    state: 'free',
    pos: new THREE.Vector3(x, y, z),
    vel: new THREE.Vector3(vx, vy, vz),
    quat: new THREE.Quaternion(),
    dragSmoothVel: { x: 0, z: 0 },
    lastDragMoveAt: 0,
  };
}

describe('ball drag projection and kinematics', () => {
  it('bounces with surface restitution, rolls, and comes to rest on lawn and brick', () => {
    const lawnBall = makePhys(-1.35, BALL_DRAG_Y, 4.3, 1.5, 0, 0.5);
    for (let i = 0; i < 240; i++) stepBallPhysics(lawnBall, 1 / 60, false);
    assert.ok(Math.abs(lawnBall.pos.y - BALL_RADIUS) < 1e-3);
    assert.ok(lawnBall.vel.length() < 0.05);

    const brickBall = makePhys(1.2, BALL_DRAG_Y, 2.15, 0, 0, 0);
    for (let i = 0; i < 240; i++) stepBallPhysics(brickBall, 1 / 60, false);
    const brickY = getYardSurface(1.2, 2.15).y;
    assert.ok(Math.abs(brickBall.pos.y - (brickY + BALL_RADIUS)) < 1e-3);
  });

  it('reflects elastically off the shed wall instead of entering it', () => {
    const ball = makePhys(0, BALL_RADIUS + 0.02, 2.05, 0, 0, -4.0);
    for (let i = 0; i < 30; i++) stepBallPhysics(ball, 1 / 60, false);
    assert.ok(ball.pos.z >= 1.78 + BALL_RADIUS - 0.01);
    assert.ok(ball.vel.z >= 0);
  });

  it('clamps shallow and above-horizon drag rays safely into finite yard bounds (Review Focus #2)', () => {
    const upwardRay = new THREE.Ray(new THREE.Vector3(0, 1.5, 10), new THREE.Vector3(0, 0.2, -1).normalize());
    const p1 = projectRayToYard(upwardRay, { x: -1, z: 4 }, false);
    assert.ok(Number.isFinite(p1.x) && Number.isFinite(p1.z));
    assert.ok(p1.x >= YARD_BOUNDS.minX && p1.x <= YARD_BOUNDS.maxX);
    assert.ok(p1.z >= YARD_BOUNDS.minZ && p1.z <= YARD_BOUNDS.maxZ);

    const grazingRay = new THREE.Ray(new THREE.Vector3(0, 0.069, 10), new THREE.Vector3(0, -1e-6, -1).normalize());
    const p2 = projectRayToYard(grazingRay, { x: -1, z: 4 }, false);
    assert.ok(Number.isFinite(p2.x) && Number.isFinite(p2.z));
    assert.ok(p2.z >= YARD_BOUNDS.minZ && p2.z <= YARD_BOUNDS.maxZ);
  });

  it('a quick tap pops the ball up where it lies instead of pulling it toward the camera', () => {
    // The hop adds a small random sideways nudge: check both extremes of Math.random
    const realRandom = Math.random;
    try {
      for (const r of [0, 0.9999]) {
        Math.random = () => r;
        tapOnce();
      }
    } finally {
      Math.random = realRandom;
    }
  });

  function tapOnce(): void {
    const ball = createBall(fakeTextures);
    const start = ball.position.clone();
    // Default front camera looking at the resting ball: the drag plane hit is ~5.5 m closer to the camera
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const ray = new THREE.Ray(cam, start.clone().sub(cam).normalize());
    let t = 10;
    assert.ok(ball.beginDrag(start.x, start.z, t));
    ball.updateDragFromRay(ray, t, false, 0);
    for (let i = 0; i < 6; i++) {
      ball.update(1 / 60, false);
      t += 1 / 60;
      ball.updateDragFromRay(ray, t, false, 2);
    }
    ball.endDrag(t, true, false);
    let peak = 0;
    for (let i = 0; i < 300; i++) {
      ball.update(1 / 60, false);
      peak = Math.max(peak, ball.position.y);
    }
    const moved = Math.hypot(ball.position.x - start.x, ball.position.z - start.z);
    assert.ok(moved < 1.2, `tap moved the ball ${moved.toFixed(2)} m`);
    assert.ok(peak > start.y + 0.15, 'tap still pops the ball up');
  }

  it('follows the pointer once the press becomes a drag (moved or held)', () => {
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    const aimAt = (x: number, z: number) => new THREE.Ray(cam, new THREE.Vector3(x, BALL_RADIUS, z).sub(cam).normalize());
    for (const [px, dtHold] of [[24, 0.05], [0, 0.3]] as const) {
      const ball = createBall(fakeTextures);
      const t0 = 10;
      ball.beginDrag(ball.position.x, ball.position.z, t0);
      // pointerdown on the ball, then the move / hold
      ball.updateDragFromRay(aimAt(ball.position.x, ball.position.z), t0, false, 0);
      ball.updateDragFromRay(aimAt(1.5, 6.0), t0 + dtHold, false, px);
      for (let i = 0; i < 60; i++) ball.update(1 / 60, false);
      assert.ok(Math.hypot(ball.position.x - 1.5, ball.position.z - 6.0) < 0.05, `px=${px} hold=${dtHold}: ball at ${ball.position.x.toFixed(2)},${ball.position.z.toFixed(2)}`);
    }
  });

  it('picking the ball up from the low front camera lifts it in place instead of lurching toward the camera', () => {
    const ball = createBall(fakeTextures);
    const start = ball.position.clone();
    const cam = new THREE.Vector3(-0.3, 1.55, 11.8);
    // Grab a little above the ball's centre (the press lands on its upper half)
    const ray = new THREE.Ray(cam, start.clone().add(new THREE.Vector3(0, 0.04, 0)).sub(cam).normalize());
    let t = 10;
    ball.beginDrag(start.x, start.z, t);
    ball.updateDragFromRay(ray, t, false, 0);
    for (let i = 0; i < 60; i++) {
      t += 1 / 60;
      ball.updateDragFromRay(ray, t, false, 0);
      ball.update(1 / 60, false);
    }
    assert.equal(ball.state, 'dragging');
    assert.ok(Math.hypot(ball.position.x - start.x, ball.position.z - start.z) < 0.02, 'ball stays over its spot');
    assert.ok(ball.position.y > 0.5 && ball.position.y < BALL_DRAG_Y, `lift ${ball.position.y.toFixed(2)} m suits the eye-level camera`);
  });

  it('puts the drop spot on the terrace under the pointer (top step vs lawn behind it)', () => {
    const cam = new THREE.Vector3(-0.6, 1.6, 6);
    const onStep = new THREE.Vector3(-0.6, SHED.steps.topY + BALL_RADIUS, 1.95);
    const p = projectRayToYard(new THREE.Ray(cam, onStep.clone().sub(cam).normalize()), { x: 0, z: 5 }, false);
    assert.ok(Math.hypot(p.x - onStep.x, p.z - onStep.z) < 1e-3, `step spot ${p.x.toFixed(3)},${p.z.toFixed(3)}`);
    const onLawn = new THREE.Vector3(2.5, BALL_RADIUS, 4);
    const q = projectRayToYard(new THREE.Ray(cam, onLawn.clone().sub(cam).normalize()), { x: 0, z: 5 }, false);
    assert.ok(Math.hypot(q.x - onLawn.x, q.z - onLawn.z) < 1e-3);
  });

  it('opening doors shove a ball in their way aside smoothly (it rolls clear instead of jumping)', () => {
    for (const [x, z] of [[SHED.door.rightX - 0.08, SHED.halfD + 0.22], [SHED.door.leftX + 0.3, SHED.halfD + 0.5], [SHED.door.rightX + 0.25, SHED.halfD + 0.6]]) {
      const ball = makePhys(x, getYardSurface(x, z).y + BALL_RADIUS, z);
      let progress = 0;
      let maxStep = 0;
      stepBallPhysics(ball, 1 / 60, 0);
      for (let i = 0; i < 180; i++) {
        progress += (1 - progress) * (1 - Math.exp(-5.72 / 60));
        const swing = progress * progress * (3 - 2 * progress);
        const before = ball.pos.clone();
        stepBallPhysics(ball, 1 / 60, swing);
        maxStep = Math.max(maxStep, Math.hypot(ball.pos.x - before.x, ball.pos.z - before.z));
      }
      // The leaves swing fast (most of the way in ~0.3 s); the old static keep-outs moved it up to 0.4 m at once
      assert.ok(maxStep < 0.13, `ball at ${x},${z} moved ${maxStep.toFixed(3)} m in one frame`);
      assert.ok(!resolveYardCollision(ball.pos.x, ball.pos.z, BALL_RADIUS, true).hit, 'ends clear of the open doors');
    }
  });

  it('bounces off the dog: a trotting dog nudges a resting ball ahead and never overlaps it', () => {
    const ball = makePhys(1.0, BALL_RADIUS, 5.0);
    const dog: BallBlocker = { ax: 0, az: 5.02, bx: 0, bz: 5.02, radius: 0.085, minY: -0.01, maxY: 0.33, vx: 2.5, vz: 0 };
    let x0 = 0.2;
    let minGap = Infinity;
    let maxVx = 0;
    for (let i = 0; i < 60; i++) {
      x0 += 2.5 / 60;
      dog.ax = x0 - 0.2;
      dog.bx = x0 + 0.1;
      stepBallPhysics(ball, 1 / 60, false, [dog]);
      const cx = Math.min(dog.bx, Math.max(dog.ax, ball.pos.x));
      minGap = Math.min(minGap, Math.hypot(ball.pos.x - cx, ball.pos.z - dog.az) - dog.radius - BALL_RADIUS);
      maxVx = Math.max(maxVx, ball.vel.x);
    }
    assert.ok(minGap > -1e-3, `overlap ${minGap.toFixed(4)}`);
    assert.ok(maxVx > 2.5, `kicked ahead at ${maxVx.toFixed(2)} m/s`);

    // A dog in mid-air (body well above the ball) passes over it
    const under = makePhys(1.0, BALL_RADIUS, 5.0);
    stepBallPhysics(under, 1 / 60, false, [{ ...dog, ax: 0.9, bx: 1.2, minY: 0.2, maxY: 0.6 }]);
    assert.ok(Math.abs(under.pos.x - 1.0) < 1e-6 && Math.abs(under.pos.z - 5.0) < 1e-6);
  });

  it('reports bounces with their speed and surface (for sound), and nothing once at rest', () => {
    const hits: [number, string][] = [];
    const lawn = makePhys(-1.35, BALL_DRAG_Y, 4.3, 0, 0, 0);
    lawn.onImpact = (speed, surface) => hits.push([speed, surface]);
    for (let i = 0; i < 240; i++) stepBallPhysics(lawn, 1 / 60, false);
    assert.ok(hits.length >= 2, `${hits.length} bounces`);
    assert.ok(hits.every(([, s]) => s === 'lawn'));
    // First impact: dropped from the drag height
    const expect = Math.sqrt(2 * 9.81 * (BALL_DRAG_Y - BALL_RADIUS));
    assert.ok(Math.abs(hits[0][0] - expect) < 0.15, `first impact ${hits[0][0]} vs ${expect}`);
    for (let i = 1; i < hits.length; i++) assert.ok(hits[i][0] < hits[i - 1][0], 'bounces die down');
    const n = hits.length;
    for (let i = 0; i < 120; i++) stepBallPhysics(lawn, 1 / 60, false);
    assert.equal(hits.length, n);

    const wallHits: string[] = [];
    const wall = makePhys(0, BALL_RADIUS, SHED.halfD + 0.6, 0, 0, -3);
    wall.onImpact = (_speed, surface) => wallHits.push(surface);
    for (let i = 0; i < 60; i++) stepBallPhysics(wall, 1 / 60, false);
    assert.ok(wallHits.includes('wall'), wallHits.join(','));
  });
});
