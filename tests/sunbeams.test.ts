import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { roomInView, shaftStrength } from '../src/lightShafts.ts';
import { SHED } from '../src/scene/dimensions.ts';
import { DUST_BOX, createDustMotes } from '../src/scene/dustMotes.ts';

describe('sunbeams', () => {
  it('are full in the low sun, gentler in a high one, gone when it is dim', () => {
    assert.equal(shaftStrength(2, 0.2), 1);
    assert.equal(shaftStrength(2, 0.8), 0.5);
    for (const i of [0, 0.3, -1, NaN]) assert.equal(shaftStrength(i, 0.2), 0);
    let last = 0;
    for (let i = 0.4; i < 1.4; i += 0.05) {
      const s = shaftStrength(i, 0.2);
      assert.ok(s >= last);
      last = s;
    }
  });

  it('can be seen from inside or in front of the shed only', () => {
    assert.equal(roomInView({ x: 0, y: 1.5, z: 0 }), 'inside');
    assert.equal(roomInView({ x: 0, y: 1.6, z: 9 }), 'front');
    assert.equal(roomInView({ x: 4, y: 1.6, z: 0 }), 'no');
    assert.equal(roomInView({ x: 0, y: 1.6, z: -5 }), 'no');
    assert.equal(roomInView({ x: 0, y: 8, z: 0 }), 'no');
  });
});

describe('dust motes', () => {
  const camera = new THREE.PerspectiveCamera();
  const lit = (): THREE.DirectionalLight => {
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(-10, 3, 4);
    sun.castShadow = true;
    return sun;
  };

  it('stay between the walls', () => {
    const [w, h, d] = [SHED.halfW, SHED.gablePeakY, SHED.halfD].map((v, i) => v - (i === 1 ? 0 : SHED.wallThickness));
    const max = DUST_BOX.min.map((m, i) => m + DUST_BOX.size[i]);
    assert.ok(max[0] < w && max[1] < h && max[2] < d);
    assert.ok(DUST_BOX.min[0] > -w && DUST_BOX.min[1] > SHED.floorTopY && DUST_BOX.min[2] > -d);
  });

  it('are hidden with the beams', () => {
    const sun = lit();
    const dust = createDustMotes(sun);
    const shown = (on = true): boolean => {
      dust.update(1, on, camera);
      return dust.points.visible;
    };
    camera.position.set(0, 1.5, 0);
    assert.ok(shown());
    assert.ok(!shown(false));
    camera.position.set(6, 1.5, 0);
    assert.ok(!shown());
    camera.position.set(0, 1.5, 0);
    sun.intensity = 0.2;
    assert.ok(!shown());
    sun.intensity = 2;
    sun.castShadow = false;
    assert.ok(!shown());
  });
});
