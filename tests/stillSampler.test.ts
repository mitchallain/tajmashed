import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { STILL_FIRST_SHOWN, STILL_SAMPLES, lensFill, lensRadius, shearProjection, stillSample, viewShift, type View } from '../src/stillSampler.ts';

const samples = Array.from({ length: STILL_SAMPLES }, (_, i) => stillSample(i));

describe('refined stills: where the frames are taken from', () => {
  it('stays on the lens, on the sun and within the pixel', () => {
    for (const s of samples) {
      assert.ok(Math.hypot(...s.lens) < 1);
      assert.ok(Math.hypot(...s.sun) < 1);
      assert.ok(s.pixel.every((p) => Math.abs(p) <= 0.5));
    }
  });

  it('never repeats a spot', () => {
    for (const key of ['lens', 'sun', 'pixel'] as const) {
      assert.equal(new Set(samples.map((s) => s[key].map((v) => v.toFixed(6)).join())).size, STILL_SAMPLES);
    }
  });

  it('is balanced, also when it is cut short', () => {
    for (const n of [STILL_FIRST_SHOWN, 32, STILL_SAMPLES]) {
      for (const key of ['lens', 'sun', 'pixel'] as const) {
        const mean = [0, 1].map((a) => samples.slice(0, n).reduce((sum, s) => sum + s[key][a], 0) / n);
        assert.ok(Math.hypot(...mean) < 0.09, `${key} after ${n}: ${mean}`);
      }
      // Every quarter of the lens has its share
      const quarters = [0, 0, 0, 0];
      for (const s of samples.slice(0, n)) quarters[(s.lens[0] > 0 ? 1 : 0) + (s.lens[1] > 0 ? 2 : 0)]++;
      assert.ok(Math.min(...quarters) >= n / 4 - 3, `quarters after ${n}: ${quarters}`);
    }
  });
});

describe('refined stills: the lens', () => {
  const camera = new THREE.PerspectiveCamera(36, 1.6, 0.06, 160);
  camera.position.set(1, 2, 8);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const HEIGHT = 1000;
  const FOCUS = 5;
  const APERTURE = 0.6;
  const px = (cam: THREE.PerspectiveCamera, p: THREE.Vector3): THREE.Vector2 => {
    const v = p.clone().project(cam);
    return new THREE.Vector2(v.x * 0.5 * HEIGHT * cam.aspect, v.y * 0.5 * HEIGHT);
  };
  const at = (x: number, y: number, depth: number): THREE.Vector3 => camera.localToWorld(new THREE.Vector3(x, y, -depth));
  const radius = lensRadius(APERTURE, FOCUS, camera.projectionMatrix.elements[5]);
  const moved = (dx: number, dy: number, nx = 0, ny = 0): THREE.PerspectiveCamera => {
    const c = camera.clone();
    c.translateX(dx).translateY(dy);
    shearProjection(c.projectionMatrix, dx, dy, FOCUS, nx, ny);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
    return c;
  };

  it('keeps what is in focus still', () => {
    for (const p of [at(0, 0, FOCUS), at(1.2, -0.7, FOCUS), at(-0.4, 0.9, FOCUS)]) {
      assert.ok(px(camera, p).distanceTo(px(moved(radius, -radius), p)) < 1e-6);
    }
  });

  it('blurs like the live depth of field elsewhere', () => {
    for (const depth of [3.5, 8, 40]) {
      const shift = px(camera, at(0.3, 0.2, depth)).distanceTo(px(moved(radius, 0), at(0.3, 0.2, depth)));
      // dofPass.ts: aperture * 0.03 h * |z - focus| / z
      const live = (APERTURE * 0.03 * HEIGHT * Math.abs(depth - FOCUS)) / depth;
      assert.ok(Math.abs(shift - live) < 1e-6 * HEIGHT, `${depth} m: ${shift} against ${live}`);
    }
  });

  it('nudges everything alike for antialiasing', () => {
    for (const depth of [2, 30]) {
      const d = px(moved(0, 0, 0.002, -0.001), at(0.1, 0.1, depth)).sub(px(camera, at(0.1, 0.1, depth)));
      assert.ok(Math.abs(Math.abs(d.y) - 0.5) < 1e-6 && Math.abs(Math.abs(d.x) - 0.001 * HEIGHT * 1.6) < 1e-6);
    }
  });

  it('leaves each frame less blur of its own the more there are', () => {
    assert.equal(lensFill(1), 1);
    assert.ok(lensFill(64) < lensFill(16) && lensFill(64) > 1 / 8);
  });
});

describe('refined stills: has the view moved', () => {
  const view = (yaw = 0, x = 0, fov = 40): View => {
    const c = new THREE.PerspectiveCamera(fov, 1.5);
    c.position.x = x;
    c.rotation.y = yaw;
    return { position: c.position, quaternion: c.quaternion, projection: c.projectionMatrix };
  };
  it('measures turns, moves and zooms in pixels', () => {
    assert.equal(viewShift(view(), view(), 2, 1000), 0);
    const f = 500 / Math.tan((20 * Math.PI) / 180);
    assert.ok(Math.abs(viewShift(view(0.001), view(), 2, 1000) - 0.001 * f) < 1e-3);
    assert.ok(Math.abs(viewShift(view(0, 0.002), view(), 2, 1000) - 0.001 * f) < 1e-3);
    assert.ok(viewShift(view(0, 0, 40.1), view(), 2, 1000) > 0.5);
  });
});
