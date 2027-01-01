import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { installInteriorLightMask } from '../src/scene/interiorLightMask.ts';
import { RoomBounce, sunWeights } from '../src/scene/roomBounce.ts';
import { BAKE_SIZE, FINE, SUN_OFFSET, packBake, unpackBake } from '../src/scene/roomGrid.ts';

const file = readFileSync(new URL('../src/scene/room-light.bin', import.meta.url));
const bounce = new RoomBounce(file);
const sun = new THREE.DirectionalLight(0xffffff, 0);
const bulb = new THREE.PointLight(0xffd291, 0);

function sample(x: number, y: number, z: number, channel: number): number[] {
  const row = (z * FINE.ny + y) * 3 + channel;
  const offset = (row * FINE.nx + x) * 4;
  const pixels = bounce.texture.image.data as Uint16Array;
  return Array.from(pixels.subarray(offset, offset + 4), THREE.DataUtils.fromHalfFloat);
}

describe('baked room light', () => {
  it('packs the two grids with signed moments and a separate range for the sun', () => {
    const grid = new Float32Array(BAKE_SIZE);
    const light = [0.21, 0.04, 0.02, -0.42, 0.08, 0.04, 0, 0, 0, 0, 0, 0];
    grid.set(light);
    grid.set(light, SUN_OFFSET);
    const packed = packBake(grid);
    assert.ok(packed[SUN_OFFSET] > packed[0]);
    const data = unpackBake(packed);
    for (const i of [0, SUN_OFFSET]) light.forEach((v, j) => assert.ok(Math.abs(data[i + j] - v) < 0.004));
    assert.throws(() => unpackBake(file.subarray(1)));
  });

  it('mixes the two nearest sun angles within each season but not into moonlight', () => {
    const w = sunWeights(0.72 * 0.375, 0.5, 0.25);
    assert.deepEqual(w.map(Math.fround), [0, 0.125, 0.125, 0, 0, 0, 0.125, 0.125, 0, 0, 0, 0.25, 0.25, 0, 0]);
    assert.equal(sunWeights(0.72, 0, 0)[4], 1);
    assert.ok(sunWeights(0.73, 0, 0).every(v => v === 0));
  });

  it('shares one live sampler even through ShaderLib cloning', () => {
    installInteriorLightMask(bounce.texture);
    for (const id of ['standard', 'physical', 'lambert', 'phong', 'toon'] as const) {
      const uniforms = THREE.UniformsUtils.clone(THREE.ShaderLib[id].uniforms);
      assert.equal(uniforms.tjBounce.value, bounce.texture);
    }
    assert.match(THREE.ShaderChunk.lights_pars_begin, /tjRoomBounce\( p, n \)/);
    assert.match(THREE.ShaderChunk.lights_fragment_maps, /radiance \* tjSky \+ tjSpecular/);
  });

  it('admits more sky with the doors open and skips uploads at rest', () => {
    bounce.sky.setScalar(0.25);
    bounce.ground.setScalar(0);
    const atDoor = () => sample(4, 4, 12, 1);
    bounce.update('closed', 0.18, 0, 0, 0, sun, bulb);
    const shut = atDoor();
    bounce.update('open', 0.18, 0, 0, 1, sun, bulb);
    const open = atDoor();
    assert.ok(open[0] > shut[0] * 2 && open[3] > 0, `sky from +z: ${open} vs ${shut}`);
    const version = bounce.texture.version;
    bounce.update('open', 0.18, 0, 0, 1, sun, bulb);
    assert.equal(bounce.texture.version, version);
  });

  it('lights the back of the room from the bulb or sun alone, with no negative lobes', () => {
    bounce.sky.setScalar(0);
    for (const source of [bulb, sun]) {
      source.intensity = 3;
      bounce.update(source.uuid, 0.18, 0, 0, 1, sun, bulb);
      for (let c = 0; c < 3; c++) {
        const [a, x, y, z] = sample(8, 4, 0, c);
        assert.ok(a > 0 && a >= Math.hypot(x, y, z));
      }
      source.intensity = 0;
    }
  });
});
