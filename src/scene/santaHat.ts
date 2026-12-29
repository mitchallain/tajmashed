import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { valueNoise2 } from './noise';

// Christmas mode: a little Santa hat for the pup, worn a bit jauntily between the drop ears.
//
// It rides the head (dog.headAttachment, skull frame: +Y up, +Z the nose). The lower part of the
// cone is rigid; the floppy top with its pom-pom is a damped pendulum, so it swings about with the
// pup's head (and wildly in the shake-off) and droops under its own weight.

export interface SantaHat {
  group: THREE.Group;
  /** 0..1 pop-in (0 hides it). */
  setShown(amount: number): void;
  update(dt: number): void;
}

/** Fluffy white trim: a torus or sphere roughened with noise. */
function fluffy(g: THREE.BufferGeometry, amp: number, freq: number): THREE.BufferGeometry {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const d = (valueNoise2(x * freq + 3.1, z * freq + y * freq * 0.6) - 0.5) * 2 * amp;
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
  }
  g.computeVertexNormals();
  return g;
}

/** Joint between the rigid cone and the floppy tip, and the tip's length (hat frame). */
const LOWER_H = 0.062;
const TIP_LEN = 0.075;

export function createSantaHat(): SantaHat {
  const group = new THREE.Group();
  group.name = 'SantaHat';
  // On the crown between the ears, tipped back and a little to the pup's right
  group.position.set(0.003, 0.094, -0.014);
  group.rotation.set(-0.32, 0, -0.2);

  const felt = new THREE.MeshStandardMaterial({ color: 0xa30f19, roughness: 0.88 });
  const fur = new THREE.MeshStandardMaterial({ color: 0xf2f0ec, roughness: 1 });

  const lowerGeo = new THREE.CylinderGeometry(0.019, 0.04, LOWER_H, 18, 3, true);
  lowerGeo.translate(0, LOWER_H / 2, 0);
  // (with a felt cap over the top of the head inside the brim)
  const crown = new THREE.SphereGeometry(0.04, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  crown.scale(1, 0.35, 1);
  const lower = new THREE.Mesh(mergeGeometries([lowerGeo, crown])!, felt);
  group.add(lower);

  const brimGeo = fluffy(new THREE.TorusGeometry(0.043, 0.0135, 10, 28), 0.0028, 260);
  brimGeo.rotateX(Math.PI / 2);
  brimGeo.translate(0, 0.004, 0);
  const brim = new THREE.Mesh(brimGeo, fur);
  group.add(brim);

  // Floppy top: a cone from the joint along +y, the pom-pom at its tip
  const tipPivot = new THREE.Group();
  tipPivot.position.set(0, LOWER_H - 0.004, 0);
  group.add(tipPivot);
  const tipGeo = new THREE.CylinderGeometry(0.004, 0.0195, TIP_LEN, 14, 4, true);
  tipGeo.translate(0, TIP_LEN / 2, 0);
  // (both cones are open at the joint: a felt ball closes the gap on the outside of the fold, however
  // far the tip leans)
  const fold = new THREE.SphereGeometry(0.0195, 14, 10);
  const tip = new THREE.Mesh(mergeGeometries([tipGeo, fold])!, felt);
  tipPivot.add(tip);
  const pomGeo = fluffy(new THREE.IcosahedronGeometry(0.014, 3), 0.0025, 300);
  pomGeo.translate(0, TIP_LEN + 0.004, 0);
  const pom = new THREE.Mesh(pomGeo, fur);
  tipPivot.add(pom);

  for (const m of [lower, brim, tip, pom]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.interactive = 'dog';
  }

  // Tip pendulum (world space): a point mass on a rod from the joint
  const tipPos = new THREE.Vector3();
  const tipVel = new THREE.Vector3();
  const joint = new THREE.Vector3();
  const rest = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const qW = new THREE.Quaternion();
  const qInv = new THREE.Quaternion();
  const Y = new THREE.Vector3(0, 1, 0);
  /**
   * Where the tip leans with nothing moving (hat frame): over to the pup's right and a little
   * back, so it flops sideways where the front and pup cameras see it (straight back, the hat
   * read as a fez from the front).
   */
  const REST_DIR = new THREE.Vector3(-0.82, 0.38, -0.42).normalize();
  let init = false;
  let shown = 0;

  return {
    group,
    setShown(amount: number) {
      shown = THREE.MathUtils.clamp(amount, 0, 1);
      group.visible = shown > 0.001;
      const c = 1.7;
      const t = shown - 1;
      group.scale.setScalar(Math.max(1e-3, 1 + (c + 1) * t * t * t + c * t * t));
      if (!group.visible) init = false;
    },
    update(dt: number) {
      if (!group.visible) return;
      group.updateWorldMatrix(true, false);
      group.getWorldQuaternion(qW);
      tipPivot.getWorldPosition(joint);
      const L = TIP_LEN * group.scale.x * (group.parent ? group.parent.getWorldScale(tmp).x : 1);
      rest.copy(REST_DIR).applyQuaternion(qW);
      if (!init || !(dt > 0)) {
        tipPos.copy(joint).addScaledVector(rest, L);
        tipVel.set(0, 0, 0);
        init = true;
      }
      const steps = Math.max(1, Math.ceil(Math.min(dt, 0.05) / (1 / 240)));
      const h = Math.min(dt, 0.05) / steps;
      qInv.copy(qW).invert();
      for (let s = 0; s < steps; s++) {
        // Spring toward the rest lean, gravity, damping
        tmp.copy(joint).addScaledVector(rest, L).sub(tipPos).multiplyScalar(260);
        tmp.y -= 3.5;
        tmp.addScaledVector(tipVel, -9);
        tipVel.addScaledVector(tmp, h);
        tipPos.addScaledVector(tipVel, h);
        // Keep the rod's length and stop the tip flopping forward over the face (e.g. sniffing)
        // or folding down into the lower cone
        tmp.subVectors(tipPos, joint);
        const l = tmp.length() || 1;
        tmp.multiplyScalar(1 / l).applyQuaternion(qInv);
        let clamped = false;
        if (tmp.z > -0.15) {
          tmp.z = -0.15;
          clamped = true;
        }
        if (tmp.y < 0.08) {
          tmp.y = 0.08;
          clamped = true;
        }
        if (clamped) {
          tmp.normalize();
          tipVel.multiplyScalar(0.8);
        }
        tmp.applyQuaternion(qW);
        tipPos.copy(joint).addScaledVector(tmp, L);
      }
      if (!Number.isFinite(tipPos.x + tipPos.y + tipPos.z)) {
        init = false;
        return;
      }
      tmp.subVectors(tipPos, joint).normalize().applyQuaternion(qInv);
      tipPivot.quaternion.setFromUnitVectors(Y, tmp);
    },
  };
}
