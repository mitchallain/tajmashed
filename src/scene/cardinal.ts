import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { finishGeometry } from './propGeometry.ts';
import { lerp, smoothstep } from './mathUtil.ts';

// Northern cardinal, facing +Z. Model in millimetres, one draw per moving part.
function plume(color: number, rx: number, ry: number, rz: number, x: number, y: number, z: number,
               pitch = 0, yaw = 0, segments = 8): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, segments, Math.ceil(segments * 0.65));
  const c = new THREE.Color(color);
  finishGeometry(g, (_x, h) => c.setHex(color).multiplyScalar(0.87 + 0.13 * h));
  return g.scale(rx, ry, rz).rotateX(pitch).rotateY(yaw).translate(x, y, z);
}

/** Taper from a broad base to a swept point (the crest and the two halves of the bill). */
function point(color: number, width: number, depth: number, length: number, pitch: number,
               x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(1, 1, 10).translate(0, 0.5, 0);
  const c = new THREE.Color(color);
  return finishGeometry(g, () => c).scale(width, length, depth).rotateX(pitch).translate(x, y, z);
}

function face(female: boolean): THREE.BufferGeometry {
  const parts = [
    plume(female ? 0xc29a74 : 0xf02418, 24, 25, 26, 0, 6, 1, 0, 0, 16),
    point(female ? 0xb66646 : 0xe61b16, 19, 21, 42, -0.66, 0, 17, 1),
    point(female ? 0xd99062 : 0xff3621, 12, 15, 39, -0.49, 0, 18, 6),
    // Charcoal throat and mask, with a stout orange-red seed-cracking bill.
    plume(female ? 0x53433b : 0x211a20, 16, 22, 12, 0, -6, 17, -0.24, 0, 12),
    point(0xff6325, 11, 9, 23, 1.86, 0, 7, 23),
    point(0xd93d17, 10, 7, 20, 1.48, 0, -1, 23),
  ];
  for (const s of [-1, 1]) {
    parts.push(
      plume(female ? 0x4b3932 : 0x1b1417, 10, 13, 15, s * 15, 4, 12, 0, 0.53 * s, 12),
      plume(0x080609, 4.2, 4.5, 4.5, s * 23, 9, 12),
      plume(0xfff4dc, 1.2, 1.2, 1.2, s * 26.2, 11, 13.5, 0, 0, 6),
    );
  }
  return mergeGeometries(parts);
}

function feet(): THREE.BufferGeometry {
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(plume(0x9f6151, 2.3, 23, 2.3, s * 12, 24, -4, -0.24));
    for (const a of [-0.39, 0, 0.39, Math.PI]) {
      parts.push(plume(0x975744, 1.2, 1.5, 10, s * 12 + 7 * Math.sin(a), 1.5, 7 * Math.cos(a), 0, a, 6));
    }
  }
  return mergeGeometries(parts);
}

export function createCardinal(female: boolean) {
  const group = new THREE.Group();
  group.name = female ? 'Female cardinal' : 'Male cardinal';
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
  function part(parent: THREE.Object3D, geometry: THREE.BufferGeometry) {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.noAO = true;
    mesh.raycast = () => {};
    parent.add(mesh);
    return mesh;
  }

  const body = part(group, mergeGeometries([
    plume(female ? 0x9b775e : 0xc31d22, 30, 32, 62, 0, 3, -4, 0, 0, 16),
    plume(female ? 0xd6af84 : 0xf52c1d, 31, 33, 45, 0, -4, 14, -0.16, 0, 16),
  ]));
  const head = part(body, face(female));
  head.position.set(0, 14, 41);
  const legs = part(group, feet());
  const tail = part(body, mergeGeometries([-2, -1, 0, 1, 2].map(i =>
    plume(i === 0 ? 0xb72326 : Math.abs(i) === 1 ? 0x93212b : 0x6e2931,
      7, 3.6, 56 - 2 * Math.abs(i), i * 6, -Math.abs(i), -47, 0, -i * 0.055))));
  tail.position.set(0, 5, -43);

  // Separate wrists let the long, dark primaries trail on the upstroke. In repose
  // the same feathers sweep back tight to the flanks, reds over the slate tips.
  const inner = mergeGeometries([
    plume(female ? 0x965745 : 0xb92022, 34, 10, 23, 27, 0, -6, 0, 0, 12),
    ...Array.from({ length: 6 }, (_, i) => plume(i % 2 ? 0x93272c : 0xa72a2b, 8, 4, 25, 9 * i + 7, -2, -17, 0, -0.2)),
  ]);
  const outer = mergeGeometries([
    ...Array.from({ length: 8 }, (_, i) => {
      const a = 0.08 + i * 0.18;
      const len = 37 - 1.65 * i;
      return plume(i % 2 ? 0x76262e : 0x592831, 7.5, 2.4, len, len * Math.cos(a), -i * 0.7,
        5 - len * Math.sin(a), 0, a - Math.PI / 2);
    }),
    plume(0xb62826, 24, 6, 13, 12, 1, -1, 0, 0.25),
  ]);
  const wings = [-1, 1].map(side => {
    const mirror = new THREE.Group();
    mirror.scale.x = side;
    body.add(mirror);
    const arm = part(mirror, inner);
    arm.position.set(23, 9, 15);
    const hand = part(arm, outer);
    hand.position.x = 51;
    return { arm, hand };
  });

  function pose(t: number, air: number, landing: number): void {
    const beat = 2 * Math.PI * (6.8 * t + 0.12 * Math.sin(t * 5));
    const glide = smoothstep(0.55, 0.94, Math.sin(t * 5 - 2)) * (1 - landing);
    const stroke = (1 - glide) * Math.sin(beat);
    const sit = 1 - air;
    const glance = Math.tanh(4 * Math.sin(t * 2.3)) * Math.sin(t * 1.36);
    const flick = Math.max(0, Math.sin(t * 3.8)) ** 12;
    body.position.y = 64 + sit * (2 * Math.sin(5 * t) - 5 * flick) - air * 4 * stroke;
    body.rotation.x = -0.51 * sit - air * (0.055 + landing * 0.52);
    head.rotation.set(-body.rotation.x * 0.87 + sit * 0.32 * flick, sit * glance * 0.88, sit * 0.12 * glance, 'XYZ');
    tail.rotation.x = sit * (0.13 + flick * 0.28) - air * (0.05 * stroke + 0.24 * landing);
    tail.scale.x = 1 + air * (0.3 + landing * 0.7);
    legs.scale.y = 1 - air * 0.62;
    legs.position.y = air * 42;
    legs.position.z = -air * 17;
    for (const { arm, hand } of wings) {
      arm.scale.set(1 - 0.13 * sit, 1, 1 - 0.39 * sit);
      arm.rotation.set(lerp(-1.35, -0.15 * Math.cos(beat), air), 1.52 * sit,
        lerp(0.07, 0.21 + stroke * 0.99, air), 'YZX');
      hand.scale.z = 1 - 0.42 * sit;
      hand.rotation.set(0, air * 0.19 * Math.max(0, stroke),
        -air * (0.14 + 0.56 * Math.cos(beat) * (1 - glide)));
    }
  }

  return { group, pose };
}
