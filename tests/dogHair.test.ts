import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildGuardHairs } from '../src/scene/dogHair.ts';

function coat() {
  const src = new THREE.BufferGeometry();
  src.setIndex([0, 1, 2, 1, 3, 2]);
  src.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 3));
  src.computeVertexNormals();
  src.setAttribute('color', src.getAttribute('position').clone());
  src.setAttribute('furComb', src.getAttribute('normal').clone());
  src.setAttribute('furGrizzle', new THREE.Float32BufferAttribute([0, 1, 0, 1], 1));
  src.setAttribute('furLength', new THREE.Float32BufferAttribute([0.01, 0.02, 0.01, -1], 1));
  return src;
}

describe('guard hair roots', () => {
  it('keeps the same roots at lower density, interpolating the coat but not crossing into the mouth', () => {
    const src = coat();
    const hairs = buildGuardHairs(src, 128, 77);
    const roots = hairs.getAttribute('hairRoot');
    assert.equal(hairs.instanceCount, 128);
    assert.deepEqual(roots.array.slice(0, 48), buildGuardHairs(src, 16, 77).getAttribute('hairRoot').array);
    for (let i = 0; i < roots.count; i++) {
      const x = roots.getX(i), y = roots.getY(i);
      assert.ok(x >= 0 && y >= 0 && x + y <= 1);
      assert.equal(hairs.getAttribute('furGrizzle').getX(i), x);
      assert.ok(Math.abs(hairs.getAttribute('furLength').getX(i) - 0.01 * (1 + x)) < 1e-7);
    }
    src.getAttribute('furLength').setX(0, 0);
    assert.equal(buildGuardHairs(src, 128, 77).instanceCount, 0);
  });

  it('keeps bone IDs and weights together from the dominant corner', () => {
    const src = coat();
    const ids = [1, 3, 6, 8];
    src.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(ids.flatMap(id => [id, 0, 0, 0]), 4));
    src.setAttribute('skinWeight', new THREE.Float32BufferAttribute(ids.flatMap(id => [id / 10, 1 - id / 10, 0, 0]), 4));
    const hairs = buildGuardHairs(src, 64, 42);
    const roots = hairs.getAttribute('hairRoot');
    for (let i = 0; i < hairs.instanceCount; i++) {
      const x = roots.getX(i), y = roots.getY(i);
      const weights = [1 - x - y, x, y];
      const id = ids[weights.indexOf(Math.max(...weights))];
      assert.equal(hairs.getAttribute('skinIndex').getX(i), id);
      const skin = hairs.getAttribute('skinWeight');
      assert.ok(Math.abs(skin.getX(i) - id / 10) < 1e-6);
      assert.ok(Math.abs(skin.getX(i) + skin.getY(i) - 1) < 1e-6);
    }
  });
});
