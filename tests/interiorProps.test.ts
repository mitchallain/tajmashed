import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SHED } from '../src/scene/dimensions.ts';
import { BENCH, DOG_BED, DOOR_MAT, FLOOR_Y } from '../src/scene/interiorLayout.ts';
import { canWalkInShed } from '../src/scene/yard.ts';
import { PEGBOARD, WALL_SHELVES } from '../src/scene/interiorFurnishings.ts';
import { buildInteriorProps } from '../src/scene/interiorProps.ts';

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

  it('keeps the indoor walk clear of rendered props at dog height, except the mat', () => {
    for (const { name, geometry } of parts) {
      if (name === 'doorMat') continue;
      const vertices = geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) {
        if (vertices.getY(i) > FLOOR_Y + 0.6) continue;
        const p = { x: vertices.getX(i), z: vertices.getZ(i) };
        // 1 mm for float32 rounding and vertices right on the boundary.
        assert.ok(!canWalkInShed(p, p, 0.001, true), `${name} vertex ${i} in walkable space`);
      }
    }
  });

  it('solid parts are wound outward (nothing shows its inside)', () => {
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    // Open sheets and curves with bare ends: no enclosed volume to speak of
    const open = new Set(['water', 'bedPad', 'broomStitch', 'waterBowl']);
    for (const { name, geometry: g } of parts) {
      if (open.has(name)) continue;
      const p = g.attributes.position;
      const idx = g.index!;
      const o = box(name).getCenter(new THREE.Vector3());
      g.computeBoundingBox();
      g.boundingBox!.getCenter(o);
      let volume = 0;
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(p, idx.getX(i)).sub(o);
        b.fromBufferAttribute(p, idx.getX(i + 1)).sub(o);
        c.fromBufferAttribute(p, idx.getX(i + 2)).sub(o);
        volume += a.dot(b.cross(c)) / 6;
      }
      assert.ok(volume > 0, `${name}: signed volume ${volume}`);
    }
  });

  it('furnishings rest on what holds them', () => {
    const near = (v: number, want: number, what: string): void =>
      assert.ok(Math.abs(v - want) < 0.006, `${what}: ${v} vs ${want}`);
    near(box('toolboxBody').min.y, BENCH.topY, 'toolbox on the bench');
    near(box('toteBody').min.y, BENCH.shelfTopY, 'tote on the lower shelf');
    near(box('ladderFoot').min.y, SHED.floorTopY, 'ladder on the floor');
    const boards = WALL_SHELVES.ys.map((y) => y + WALL_SHELVES.thickness / 2);
    for (const part of parts.filter((q) => q.name === 'shelfBin')) {
      part.geometry.computeBoundingBox();
      const { min, max } = part.geometry.boundingBox!;
      assert.ok(boards.some((y) => Math.abs(min.y - y) < 0.006), `bin at ${min.y}`);
      assert.ok(min.z > WALL_SHELVES.z - WALL_SHELVES.length / 2 && max.z < WALL_SHELVES.z + WALL_SHELVES.length / 2);
    }
    // Tools hang in front of the board, within its frame
    for (const name of ['hammerHead', 'hammerHandle', 'wrench', 'screwdriverHandle', 'sawBlade', 'sawHandle', 'framingSquare']) {
      for (const part of parts.filter((q) => q.name === name)) {
        part.geometry.computeBoundingBox();
        const { min, max } = part.geometry.boundingBox!;
        assert.ok(min.z >= PEGBOARD.frontZ, `${name} sinks into the pegboard`);
        assert.ok(Math.abs(min.x - PEGBOARD.x) < PEGBOARD.width / 2 && Math.abs(max.x - PEGBOARD.x) < PEGBOARD.width / 2, name);
        assert.ok(Math.abs(min.y - PEGBOARD.y) < PEGBOARD.height / 2 && Math.abs(max.y - PEGBOARD.y) < PEGBOARD.height / 2, name);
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
