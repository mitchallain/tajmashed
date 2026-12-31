import * as THREE from 'three';
import type { FlightConditions } from './butterflyFlight.ts';
import { createCardinal } from './cardinal.ts';
import { clamp, smoothstep, wrapAngle } from './mathUtil.ts';
import { mulberry32 } from './noise.ts';

/** Live position for the pup's gaze. On a post `at` is the point of contact under the feet. */
export interface Bird {
  state: 'away' | 'fly' | 'perch' | 'leave';
  readonly at: THREE.Vector3;
  scale: number;
}

// fence.ts: the 89 mm posts stand 53 mm in from the pickets, 1.9 m high. Nine bays
// across the 22.5 m back run and four down the 9.9 m right run (environment.ts).
const POSTS = [
  new THREE.Vector3(6.5, 1.9, -6.347),
  new THREE.Vector3(-6, 1.9, -6.347),
  new THREE.Vector3(11.447, 1.9, 1.025),
];

/** Over the front lawn, then round the eaves and up onto the cedar. The return
 * pass is higher and farther out, with a steep push off the post. */
function crossing(post: THREE.Vector3, outbound: boolean, lane: number): THREE.CatmullRomCurve3 {
  const side = Math.sign(post.x);
  const lawn = (x: number, y: number, z: number) => new THREE.Vector3(x * side, y, z + lane);
  const points = [
    lawn(-12, 3.6, 7),
    lawn(-4.5, 2.2, 5.9),
    lawn(-1.2, outbound ? 2.3 : 1.35, 5.6),
    lawn(2.6, 1.75, 5.1),
  ];
  if (post.z < 0) {
    points.push(lawn(5.3, 2.2, 2), new THREE.Vector3(post.x, outbound ? 2.6 : 1.55, -3.7));
  } else {
    points.push(lawn(7, 2.1, 3.6));
  }
  points.push(new THREE.Vector3(post.x * 0.97, outbound ? 2.55 : 2.04, post.z + 0.75), post);
  return new THREE.CatmullRomCurve3(outbound ? points.reverse() : points);
}

export function createBirds() {
  const rng = mulberry32(2319);
  // The pair take turns. Only one rig animates and draws at a time.
  const group = new THREE.Group();
  group.name = 'Northern cardinals';
  const pair = [createCardinal(false), createCardinal(true)];
  group.add(pair[0].group, pair[1].group);
  let visitor = pair[0];
  const bird: Bird = { state: 'away', at: new THREE.Vector3(), scale: 0 };
  group.visible = false;
  let visit = 0;
  let post = POSTS[0];
  let path: THREE.CatmullRomCurve3;
  let wait = 2.7;
  let age = 0;
  let clock = 0;
  let duration = 0;
  let yaw = 0;
  let pitch = 0;
  let bank = 0;
  let startled = false;
  const ahead = new THREE.Vector3();
  const flare = 0.56; // seconds spent braking just before touchdown

  function arrive(): void {
    visitor = pair[visit % pair.length];
    for (const member of pair) member.group.visible = member === visitor;
    post = POSTS[visit % POSTS.length];
    path = crossing(post, false, visit === 0 ? 0 : rng() * 1.7 - 0.4);
    visit++;
    duration = path.getLength() / 5.7 + flare / 2;
    bird.state = 'fly';
    age = 0;
    startled = false;
  }

  function leave(): void {
    startled = bird.state === 'fly';
    if (startled) {
      // Flush straight up and out of reach, keeping forward momentum. Don't turn
      // back through the shed if surprised on the far side of the yard.
      const from = bird.at.clone();
      path = new THREE.CatmullRomCurve3([
        from,
        from.clone().add(new THREE.Vector3(Math.sin(yaw), 0.65, Math.cos(yaw))),
        from.clone().add(new THREE.Vector3(3 * Math.sin(yaw), 5, 3 * Math.cos(yaw))),
      ]);
    } else {
      path = crossing(post, true, 1 + rng());
    }
    duration = path.getLength() / 6.8;
    bird.state = 'leave';
    age = 0;
  }

  function update(dt: number, sky: FlightConditions): void {
    if (dt <= 0) return;
    const clear = sky.sunny > 0.5;
    if (bird.state === 'away') {
      if (!clear || (wait -= dt) > 0) return;
      arrive();
    } else if (bird.state !== 'leave') {
      const { x, z } = bird.at;
      const alarm = sky.threats.some(t => Math.hypot(x - t.x, z - t.z) < t.r + 0.6);
      if (!clear || alarm || (bird.state === 'perch' && age >= wait)) leave();
    }

    age += dt;
    clock += dt;
    if (bird.state === 'leave' && age >= duration) {
      bird.state = 'away';
      bird.scale = 0;
      group.visible = false;
      wait = 18 + rng() * 24;
      return;
    }
    if (bird.state === 'fly' && age >= duration) {
      bird.state = 'perch';
      bird.at.copy(post);
      age = 0;
      wait = 9 + rng() * 12;
    }

    const left = duration - age;
    const landing = bird.state === 'fly' ? 1 - smoothstep(0, flare, left) : 0;
    const seated = bird.state === 'perch';
    let air = 0;
    if (!seated) {
      const inbound = bird.state === 'fly';
      // Travel at constant speed along the spline, braking linearly to a stop.
      const u = !inbound ? age / duration :
        (age - Math.max(0, flare - left) ** 2 / (2 * flare)) / (duration - flare / 2);
      path.getPointAt(Math.min(1, u), bird.at);
      path.getPointAt(Math.min(1, u + 0.015), ahead).sub(bird.at);
      const heading = Math.atan2(ahead.x, ahead.z);
      const turn = wrapAngle(heading - yaw);
      const settle = inbound && age <= dt ? 1 : 1 - Math.exp(-13 * dt);
      yaw += turn * settle;
      pitch += (Math.atan2(ahead.y, Math.hypot(ahead.x, ahead.z)) - pitch) * settle;
      bank += (clamp(-turn * 2, -0.52, 0.52) - bank) * settle;
      air = inbound ? smoothstep(0, 0.23, left) : startled ? 1 : smoothstep(0, 0.17, age);
      bird.scale = inbound ? smoothstep(0, 0.45, age) : Math.min(bird.scale, smoothstep(0, 0.45, left));
    }
    // Turn into the yard as the feet come down. Keep them planted through the head turns.
    const rest = -Math.sign(post.x) * 1.08;
    if (seated || landing > 0) yaw += wrapAngle(rest - yaw) * (seated ? 1 : landing * landing);
    group.visible = true;
    group.position.copy(bird.at);
    group.rotation.set(-pitch * air, yaw, bank * air, 'YXZ');
    group.scale.setScalar(0.00125 * bird.scale); // mm, a little over life size like the butterflies
    visitor.pose(clock, air, landing);
  }

  return {
    group, bird, update,
    /** Debug: bring the next visit forward, still waiting for dry daylight. */
    summon() { if (bird.state === 'away') wait = 0; },
  };
}
