import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { layOutPine, layOutPlywood, PLANKS } from '../src/scene/scannedWood.ts';
import { mulberry32 } from '../src/scene/noise.ts';

/** u and v ranges of a box face (4 vertices each), v in planks. */
function face(g: THREE.BufferGeometry, f: number) {
  const uv = g.attributes.uv;
  const us = [0, 1, 2, 3].map((i) => uv.getX(f * 4 + i));
  const vs = [0, 1, 2, 3].map((i) => uv.getY(f * 4 + i) * PLANKS);
  return { du: Math.max(...us) - Math.min(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}

test('narrow boards are cut from inside one plank, whichever way they lie', () => {
  const rng = mulberry32(5);
  for (const size of [[2, 0.135, 0.044], [0.044, 2, 0.135], [0.11, 0.078, 2]] as const) {
    for (let k = 0; k < 40; k++) {
      const g = new THREE.BoxGeometry(...size);
      layOutPine(g, rng);
      for (let f = 0; f < 6; f++) {
        const { du, v0, v1 } = face(g, f);
        const plank = Math.floor(v0);
        assert.ok(v0 - plank > 0.06 && v1 - plank < 0.94, `${v0} ${v1}`);
        assert.ok(v1 - v0 > 0.2);
        // The grain follows the length: real size, or a short piece on the ends
        assert.ok(Math.abs(du - 2 / 1.89) < 1e-5 || du < 0.08, `${du}`);
      }
    }
  }
});

test('a bench top shows whole planks side by side', () => {
  const g = new THREE.BoxGeometry(2.05, 0.055, 0.64);
  layOutPine(g, mulberry32(9));
  const top = face(g, 2);
  assert.ok(Math.abs(top.v1 - top.v0 - 4) < 1e-4);
  assert.ok(Math.abs(top.v0 - Math.round(top.v0)) < 1e-4);
});

test('the plywood courses start at the ridge on both slopes', () => {
  for (const side of [-1, 1]) {
    const g = new THREE.BoxGeometry(2.44, 0.02, 4.88);
    const ridge = -side * 1.22;
    layOutPlywood(g, ridge);
    for (let i = 0; i < g.attributes.position.count; i++) {
      const fromRidge = Math.abs(g.attributes.position.getX(i) - ridge);
      assert.ok(Math.abs(g.attributes.uv.getY(i) - fromRidge / 2.44) < 1e-6);
    }
  }
});
