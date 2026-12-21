import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BALL_RADIUS,
  BALL_DRAG_Y,
  projectRayToDragPlane,
  stepBallPhysics,
  type BallPhysics,
} from '../src/scene/ball.ts';
import { YARD_BOUNDS, getYardSurface } from '../src/scene/yard.ts';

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
});
