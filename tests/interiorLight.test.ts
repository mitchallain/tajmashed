import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  installInteriorLightMask,
  maskState,
  roomSpillGlsl,
  setInteriorLightDoorOpening,
  setInteriorLightGlow,
} from '../src/scene/interiorLightMask.ts';

describe('interior light', () => {
  it('still finds every hook in three’s light chunks', () => {
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...a) => errors.push(a);
    installInteriorLightMask();
    console.error = log;
    assert.deepEqual(errors, []);
    assert.match(THREE.ShaderChunk.lights_pars_begin, /light\.color = pointLight\.color \* tjInteriorLightReach\(/);
    assert.match(THREE.ShaderChunk.lights_fragment_begin, /irradiance \+= tjRoomGlowView\(/);
    assert.equal(THREE.ShaderLib.standard.uniforms.tjInteriorLight.value, maskState);
  });

  it('writes numbers GLSL accepts', () => {
    for (const src of [THREE.ShaderChunk.lights_pars_begin, roomSpillGlsl()]) {
      assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/);
      assert.doesNotMatch(src, /- -\d/);
    }
  });

  it('lets the room shine out with the bulb and the doors', () => {
    setInteriorLightDoorOpening(1);
    assert.deepEqual([maskState[0], maskState[1]], [1, 0]);
    setInteriorLightDoorOpening(NaN);
    assert.equal(maskState[0], 0);
    setInteriorLightGlow(0.35);
    assert.ok(maskState[2] < 0.03, 'by day the glow is switched off in the shader');
    setInteriorLightGlow(12.35);
    assert.ok(maskState[2] > 0.4);
    setInteriorLightGlow(NaN);
    assert.equal(maskState[2], 0);
  });
});
