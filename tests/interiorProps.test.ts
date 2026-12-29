import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SHED } from '../src/scene/dimensions.ts';
import { DOG_BED, DOOR_MAT, buildInteriorProps } from '../src/scene/interiorProps.ts';

const parts = buildInteriorProps();
const box = (name: string): THREE.Box3 => {
  const g = parts.find((p) => p.name === name)!.geometry;
  g.computeBoundingBox();
  return g.boundingBox!;
};

describe('interior props', () => {
  it('stay inside the room, on or above the floor, with clean attributes', () => {
    const hx = SHED.halfW - SHED.wallThickness;
    const hz = SHED.halfD - SHED.wallThickness;
    for (const { name, geometry: g } of parts) {
      const b = box(name);
      assert.ok(b.min.x > -hx && b.max.x < hx && b.min.z > -hz && b.max.z < hz, `${name} leaves the room`);
      assert.ok(b.min.y >= SHED.floorTopY && b.max.y < SHED.wallTopY, `${name} height ${b.min.y}..${b.max.y}`);
      assert.deepEqual(Object.keys(g.attributes).sort(), ['color', 'normal', 'position', 'uv'], name);
      assert.ok(g.index, name);
      for (const a of ['position', 'normal', 'color']) {
        for (const v of g.attributes[a].array) assert.ok(Number.isFinite(v), `${name} ${a}`);
      }
    }
  });

  it('surfaces face outward: the visible tops point up', () => {
    // Geometric (winding) normals, area-weighted over upward-facing extremes
    const up = (name: string, x: number, z: number): number => {
      const mesh = new THREE.Mesh(parts.find((p) => p.name === name)!.geometry, new THREE.MeshBasicMaterial());
      const hits = new THREE.Raycaster(new THREE.Vector3(x, 2.5, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh);
      assert.ok(hits.length > 0, `${name} is culled from above`);
      return hits[0].face!.normal.y;
    };
    assert.ok(up('bedPad', DOG_BED.x + 0.05, DOG_BED.z + 0.03) > 0.5);
    assert.ok(up('bedBolster', DOG_BED.x + DOG_BED.halfX - 0.085, DOG_BED.z) > 0.5);
    assert.ok(up('doorMat', DOOR_MAT.x + 0.011, DOOR_MAT.z + 0.013) > 0.5);
    assert.ok(up('water', 1.62, -0.4) > 0.9);
    for (const g of ['gloveL', 'gloveR']) {
      const c = box(g).getCenter(new THREE.Vector3());
      assert.ok(up(g, c.x, c.z) > 0.3, g);
    }
  });

  it('the bed is big enough to curl up in and leaves the way in from the door clear', () => {
    const bed = box('bedBolster');
    assert.ok(bed.max.x - bed.min.x > 0.6 && bed.max.z - bed.min.z > 0.85);
    assert.ok(bed.min.x > SHED.door.rightX + 0.8);
    // Only the doormat may lie in the doorway, and it is flat
    assert.ok(box('doorMat').max.y - SHED.floorTopY < 0.02);
  });
});
