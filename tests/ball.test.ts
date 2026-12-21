import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BALL_RADIUS,
  BALL_DRAG_Y,
  createBall,
  projectRayToDragPlane,
  stepBallPhysics,
  type BallPhysics,
} from '../src/scene/ball.ts';
import { YARD_BOUNDS, getYardSurface } from '../src/scene/yard.ts';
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
    const p1 = projectRayToDragPlane(upwardRay, BALL_DRAG_Y, { x: -1, z: 4 }, false);
    assert.ok(Number.isFinite(p1.x) && Number.isFinite(p1.z));
    assert.ok(p1.x >= YARD_BOUNDS.minX && p1.x <= YARD_BOUNDS.maxX);
    assert.ok(p1.z >= YARD_BOUNDS.minZ && p1.z <= YARD_BOUNDS.maxZ);

    const grazingRay = new THREE.Ray(new THREE.Vector3(0, 1.151, 10), new THREE.Vector3(0, -1e-6, -1).normalize());
    const p2 = projectRayToDragPlane(grazingRay, BALL_DRAG_Y, { x: -1, z: 4 }, false);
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
    const aimAt = (x: number, z: number) => new THREE.Ray(cam, new THREE.Vector3(x, BALL_DRAG_Y, z).sub(cam).normalize());
    for (const [px, dtHold] of [[24, 0.05], [0, 0.3]] as const) {
      const ball = createBall(fakeTextures);
      const t0 = 10;
      ball.beginDrag(ball.position.x, ball.position.z, t0);
      ball.updateDragFromRay(aimAt(1.5, 6.0), t0 + dtHold, false, px);
      for (let i = 0; i < 60; i++) ball.update(1 / 60, false);
      assert.ok(Math.hypot(ball.position.x - 1.5, ball.position.z - 6.0) < 0.05, `px=${px} hold=${dtHold}: ball at ${ball.position.x.toFixed(2)},${ball.position.z.toFixed(2)}`);
    }
  });
});

