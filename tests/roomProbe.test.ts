import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { SHED } from '../src/scene/dimensions.ts';
import { createRoomProbe, ROOM_ORIGIN } from '../src/scene/roomProbe.ts';
import { YARD_LAYER } from '../src/scene/yardProbe.ts';

test('every opening fits in the one face of the room probe that draws the yard', () => {
  const { door, window: win, gableWindow: gable } = SHED;
  const top = gable.baseY + gable.innerHalfW * SHED.roofPitch;
  const reach = SHED.halfD - SHED.wallThickness - ROOM_ORIGIN.z;
  for (const x of [door.leftX, door.rightX, win.leftX, win.rightX, gable.innerHalfW]) assert.ok(Math.abs(x - ROOM_ORIGIN.x) < reach);
  for (const y of [door.bottomY, door.topY, top]) assert.ok(Math.abs(y - ROOM_ORIGIN.y) < reach);
});

test('only the face towards the yard draws it, and excluded parts stay out of the probe', () => {
  const shed = new THREE.Group();
  const [wall, bulb] = [new THREE.Mesh(), new THREE.Mesh()];
  shed.add(wall, bulb);
  const scene = new THREE.Scene().add(shed);
  const probe = createRoomProbe(scene, shed, [bulb], []);
  const yard = new THREE.Layers();
  yard.set(YARD_LAYER);
  const dir = new THREE.Vector3();
  for (const face of probe.faces) {
    assert.equal(face.layers.test(yard), face.getWorldDirection(dir).z > 0.9);
    assert.ok(wall.layers.test(face.layers));
    assert.ok(!bulb.layers.test(face.layers));
  }
});
