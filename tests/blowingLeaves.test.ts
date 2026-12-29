import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBlowingLeaves } from '../src/scene/blowingLeaves.ts';
import { ENV_UNIFORMS, mulberry32 } from '../src/scene/noise.ts';

const flower = new THREE.Vector3(-3.44, 4.83, 9.9);

function makeLeaves() {
  const material = new THREE.MeshStandardMaterial();
  return createBlowingLeaves(new THREE.BufferGeometry(), material, material, [flower], mulberry32(19));
}

describe('blowing leaves and petals', () => {
  it('releases both in spring, only oak leaves in fall, neither when idle activities or weather disable spawning', () => {
    const { uSeason } = ENV_UNIFORMS;
    const simulate = (enabled: boolean) => {
      const leaves = makeLeaves();
      leaves.enabled = enabled;
      let oak = false;
      let petal = false;
      for (let i = 0; i < 6000; i++) {
        leaves.update(0.05, i * 0.05, false);
        oak ||= leaves.mesh.visible;
        petal ||= leaves.petalMesh.visible;
      }
      return { oak, petal };
    };
    try {
      uSeason.value.set(1, 0);
      assert.deepEqual(simulate(false), { oak: false, petal: false });
      assert.deepEqual(simulate(true), { oak: true, petal: true });
      uSeason.value.set(0, 1);
      assert.deepEqual(simulate(true), { oak: true, petal: false });
    } finally {
      uSeason.value.set(0, 0);
    }
  });

  it('glides from a flower into reach, pauses with the scene and disappears with the blooms, leaving the oak alone', () => {
    const leaves = makeLeaves();
    leaves.enabled = false;
    leaves.spawnPetal();
    leaves.update(1 / 60, 0, false);
    const p = leaves.petalMesh.position;
    assert.ok(leaves.petalMesh.visible && !leaves.mesh.visible);
    assert.ok(p.distanceTo(flower) < 0.05);
    assert.equal(leaves.current(), null, 'too high to notice');
    const start = p.clone();
    leaves.update(0, 10, false);
    assert.deepEqual(p, start);
    for (let i = 1; i < 600 && !leaves.current(); i++) leaves.update(1 / 60, i / 60, false);
    const petal = leaves.current();
    assert.ok(petal?.airborne && petal.pos.equals(p) && p.z < 8);
    const id = petal.id;
    leaves.spawn(new THREE.Vector3(0, 3, 4));
    leaves.update(1 / 60, 7, false);
    const oak = leaves.current()!.id;
    assert.notEqual(oak, id);
    try {
      ENV_UNIFORMS.uSeason.value.set(0, 1);
      leaves.update(0, 7, false);
      leaves.spawnPetal();
      leaves.update(1 / 60, 7, false);
      assert.ok(!leaves.petalMesh.visible && leaves.mesh.visible);
      assert.equal(leaves.current()!.id, oak);
    } finally {
      ENV_UNIFORMS.uSeason.value.set(0, 0);
    }
  });
});
