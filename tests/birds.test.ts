import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBirds } from '../src/scene/birds.ts';
import type { FlightConditions } from '../src/scene/butterflyFlight.ts';
import { SHED } from '../src/scene/dimensions.ts';
import { STEP_POS } from '../src/scene/yard.ts';

const day: FlightConditions = {
  sunny: 1, season: 'winter',
  threats: [{ ...STEP_POS, r: 0.75 }, { x: -1.35, z: 4.33, r: 0.3 }],
};
const dark = { ...day, sunny: 0.2 };

function advance(birds: ReturnType<typeof createBirds>, seconds: number, sky = day) {
  for (let i = 0; i < seconds * 60; i++) birds.update(1 / 60, sky);
}

function pose(group: THREE.Group) {
  group.updateMatrixWorld();
  const matrices: number[][] = [];
  group.traverse(o => matrices.push(o.matrixWorld.toArray()));
  return matrices;
}

describe('Northern cardinal', () => {
  for (const hz of [20, 60]) {
    it(`crosses the lawn early, perches on real post tops and revisits without clipping the shed (${hz} fps)`, () => {
      const { bird, group, update } = createBirds();
      const prev = new THREE.Vector3();
      const posts = new Set<string>();
      const visitors = new Set<THREE.Object3D>();
      let crossing = false;
      for (let i = 0; i < 150 * hz; i++) {
        prev.copy(bird.at);
        const before = bird.state;
        update(1 / hz, day);
        assert.equal(group.visible, bird.state !== 'away');
        if (!group.visible) continue;
        const { x, y, z } = bird.at;
        assert.ok(group.position.equals(bird.at));
        if (before !== 'away') assert.ok(bird.at.distanceTo(prev) < 9 / hz, 'jump in flight');
        if (i < 6 * hz && Math.abs(x) < 0.4 && z > 4 && z < 7 && y < 2) crossing = true;
        assert.ok(Math.abs(x) > SHED.halfW + SHED.sideOverhang + 0.2 || z > SHED.halfD + 1.2);
        if (bird.state !== 'perch' || before === 'perch') continue;
        const back = Math.abs(z - (-6.4 + 0.053)) < 1e-6 && Number.isInteger((x + 11) / 2.5);
        const right = Math.abs(x - (11.5 - 0.053)) < 1e-6 && Number.isInteger((z + 6.4) / 2.475);
        assert.ok(back || right, `not on a post at ${x}, ${z}`);
        assert.equal(y, 1.9);
        const visible = group.children.filter(child => child.visible);
        assert.equal(visible.length, 1);
        visitors.add(visible[0]);
        group.updateMatrixWorld();
        const bounds = new THREE.Box3().setFromObject(visible[0], true);
        assert.ok(Math.abs(bounds.min.y - y) < 0.001, 'feet touch the post');
        posts.add(`${x},${z}`);
      }
      assert.ok(crossing);
      assert.equal(posts.size, 3);
      assert.equal(visitors.size, 2);
    });
  }

  it('waits for dry daylight, flushes at dusk and holds the entire pose when paused', () => {
    const birds = createBirds();
    birds.summon();
    advance(birds, 20, dark);
    assert.equal(birds.bird.state, 'away');
    advance(birds, 1);
    assert.equal(birds.bird.state, 'fly');
    const before = pose(birds.group);
    birds.update(0, dark);
    assert.deepEqual(pose(birds.group), before);
    assert.equal(birds.bird.state, 'fly');
    advance(birds, 0.05);
    assert.notDeepEqual(pose(birds.group), before);
    advance(birds, 0.1, dark);
    assert.equal(birds.bird.state, 'leave');
    advance(birds, 60, dark);
    assert.equal(birds.bird.state, 'away');
    assert.equal(birds.group.visible, false);
  });

  it('looks around without sliding, then pushes off when Tuck patrols the fence', () => {
    const birds = createBirds();
    advance(birds, 9);
    assert.equal(birds.bird.state, 'perch');
    const post = birds.bird.at.clone();
    const before = pose(birds.group);
    advance(birds, 1);
    assert.notDeepEqual(pose(birds.group), before);
    assert.ok(birds.bird.at.equals(post));
    advance(birds, 0.2, { ...day, threats: [{ x: post.x, z: post.z + 0.5, r: 0.75 }] });
    assert.equal(birds.bird.state, 'leave');
    assert.ok(birds.bird.at.y > post.y + 0.3);
  });

  it('breaks off a low pass and climbs when the ball flies underneath', () => {
    const birds = createBirds();
    advance(birds, 4.8);
    const { x, y, z } = birds.bird.at;
    advance(birds, 0.2, { ...day, threats: [{ x, z, r: 0.3 }] });
    assert.equal(birds.bird.state, 'leave');
    assert.ok(birds.bird.at.y > y + 0.4);
  });
});
