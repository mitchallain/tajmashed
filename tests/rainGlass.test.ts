import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { layOutGlass, markRainGlass } from '../src/scene/rainGlass.ts';

test('panes are laid out in metres, each with its own stretch of drops', () => {
  const boxes: THREE.Box2[] = [];
  for (let k = 0; k < 7; k++) {
    // (the transom is the widest, a triangle; the rest are sashes and door lites)
    const tri = new THREE.Shape([new THREE.Vector2(-0.76, 3), new THREE.Vector2(0.76, 3), new THREE.Vector2(0, 3.32)]);
    const g = layOutGlass(k === 6 ? new THREE.ShapeGeometry(tri) : new THREE.PlaneGeometry(0.6, 0.36), k);
    const { position: p, uv } = g.attributes;
    const box = new THREE.Box2();
    for (let i = 0; i < p.count; i++) {
      assert.ok(Math.abs(uv.getX(i) - uv.getX(0) - (p.getX(i) - p.getX(0))) < 1e-5);
      assert.ok(Math.abs(uv.getY(i) - uv.getY(0) - (p.getY(i) - p.getY(0))) < 1e-5);
      box.expandByPoint(new THREE.Vector2(uv.getX(i), uv.getY(i)));
    }
    for (const other of boxes) assert.ok(!box.intersectsBox(other), `pane ${k} shares drops with another`);
    boxes.push(box);
  }
});

test('window glass asks for its uv and the drops', () => {
  const m = new THREE.MeshPhysicalMaterial();
  markRainGlass(m);
  assert.ok(m.defines && 'USE_UV' in m.defines && 'TJ_RAIN_GLASS' in m.defines);
});
