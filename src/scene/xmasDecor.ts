import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHED } from './dimensions';
import { mulberry32, valueNoise2 } from './noise';
import { SNOW_ALBEDO } from './snowShader';
import { GARLAND_LIGHTS } from './xmasLights';

// Christmas mode's decorations, all procedural:
// - a balsam wreath with red berries and a satin bow on each door leaf (they swing with the doors),
// - a garland swagged over the window head with mini lights in it (their bulbs are drawn by
//   xmasLights.ts; this only says where they go),
// - a snowman on the lawn (coal eyes and buttons, a carrot nose, stick arms, a knitted scarf and a
//   top hat),
// - a cap of snow on both roof planes, rounded at the edges, that thickens as the snow builds up.
//
// Each piece merges into one mesh per material (a handful of draws in all), and the whole lot is
// hidden while Christmas mode is off. They pop in and out with a little scale ease.

export interface XmasDecor {
  /** In the yard (snowman, roof snow, garland). */
  group: THREE.Group;
  /** One per door leaf: add to that leaf's pivot. */
  wreaths: [THREE.Group, THREE.Group];
  /** Where the snowman stands (a round obstacle for the pup and the ball). */
  snowman: { x: number; z: number; r: number };
  /** Mini light transforms along the garland (for the bulbs). */
  garlandLights: THREE.Matrix4[];
  /** 0..1: how far in the decorations have popped (0 hides them). */
  setShown(amount: number): void;
  /** Snow cover 0..1: the roof's cap of snow builds up with it. */
  setSnowCover(amount: number): void;
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function colorize(g: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo;
}

function placed(g: THREE.BufferGeometry, pos: THREE.Vector3, quat: THREE.Quaternion, scale = 1): THREE.BufferGeometry {
  return g.clone().applyMatrix4(tmpM.compose(pos, quat, tmpV.set(scale, scale, scale)));
}

/** Lumpy, hand-packed snow: push the vertices in and out along their normals with noise. */
function lumpy(g: THREE.BufferGeometry, amp: number, freq: number, seed: number): THREE.BufferGeometry {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const d = (valueNoise2(x * freq + seed, z * freq + y * 0.7 * freq) - 0.5) * 2 * amp + (valueNoise2(y * freq * 2.1 + seed, x * freq * 2.3) - 0.5) * amp * 0.5;
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
  }
  g.computeVertexNormals();
  return g;
}

/** Evergreen sprigs: small cones of needles, varied dark greens (one merged, vertex-coloured mesh). */
function sprig(rng: () => number): THREE.BufferGeometry {
  const len = 0.05 + rng() * 0.035;
  const g = new THREE.ConeGeometry(0.011 + rng() * 0.005, len, 5, 1, true);
  g.translate(0, len / 2, 0);
  const c = new THREE.Color().setHSL(0.33 + (rng() - 0.5) * 0.06, 0.45 + rng() * 0.2, 0.09 + rng() * 0.07);
  return colorize(g, c);
}

function berryCluster(rng: () => number, at: THREE.Vector3, out: THREE.BufferGeometry[]): void {
  for (let k = 0; k < 3; k++) {
    const b = new THREE.SphereGeometry(0.0085 + rng() * 0.003, 8, 6);
    b.translate(at.x + (rng() - 0.5) * 0.022, at.y + (rng() - 0.5) * 0.022, at.z + 0.006 + rng() * 0.008);
    out.push(colorize(b, new THREE.Color(0.55 + rng() * 0.15, 0.02, 0.03)));
  }
}

/** A satin bow: two loops, two tails, a knot (in the XY plane, facing +Z), centred at the origin. */
function bowGeometry(size: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const loop = new THREE.TorusGeometry(size * 0.42, size * 0.12, 6, 14);
    loop.scale(1, 0.62, 0.35);
    loop.translate(side * size * 0.42, size * 0.06, 0);
    parts.push(loop);
    const tail = new THREE.BoxGeometry(size * 0.22, size * 1.05, size * 0.05);
    tail.translate(0, -size * 0.5, 0);
    tail.rotateZ(side * 0.35);
    tail.translate(side * size * 0.08, -size * 0.06, 0.004);
    parts.push(tail);
  }
  const knot = new THREE.SphereGeometry(size * 0.17, 10, 8);
  knot.scale(1.15, 1, 0.7);
  knot.translate(0, size * 0.04, size * 0.04);
  parts.push(knot);
  const out = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)).map((p) => {
    p.deleteAttribute('uv');
    return p;
  }));
  return out ?? parts[0];
}

function buildWreath(seed: number): THREE.Group {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'XmasWreath';
  const R = 0.15;
  const greens: THREE.BufferGeometry[] = [];
  const ring = new THREE.TorusGeometry(R, 0.03, 8, 40);
  greens.push(colorize(ring, new THREE.Color(0.03, 0.07, 0.03)));
  const N = 170;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + rng() * 0.05;
    const ring2 = (rng() - 0.5) * 0.05;
    const c = new THREE.Vector3(Math.cos(a) * (R + ring2), Math.sin(a) * (R + ring2), (rng() - 0.3) * 0.03);
    // pointing outward and around the ring, a bit forward
    const dir = new THREE.Vector3(Math.cos(a) * (rng() - 0.3), Math.sin(a) * (rng() - 0.3), 0.25 + rng() * 0.5)
      .addScaledVector(new THREE.Vector3(-Math.sin(a), Math.cos(a), 0), (rng() - 0.5) * 1.6)
      .normalize();
    tmpQ.setFromUnitVectors(UP, dir);
    greens.push(placed(sprig(rng), c, tmpQ));
  }
  const greenMesh = new THREE.Mesh(mergeGeometries(greens)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
  const berries: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI / 2 + 0.6 + (i / 9) * Math.PI * 1.7 + rng() * 0.2;
    berryCluster(rng, new THREE.Vector3(Math.cos(a) * R, Math.sin(a) * R, 0.035), berries);
  }
  const berryMesh = new THREE.Mesh(mergeGeometries(berries)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28 }));
  const bow = bowGeometry(0.11);
  bow.translate(0, -R - 0.005, 0.05);
  // the ribbon it hangs from, up over the top of the leaf
  const hanger = new THREE.BoxGeometry(0.03, 0.34, 0.004);
  hanger.translate(0, R + 0.17, 0.012);
  hanger.deleteAttribute('uv');
  const ribbonMesh = new THREE.Mesh(mergeGeometries([bow, hanger.toNonIndexed()])!, new THREE.MeshStandardMaterial({ color: 0x9e0f18, roughness: 0.38, metalness: 0.05 }));
  for (const m of [greenMesh, berryMesh, ribbonMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.interactive = 'door';
    group.add(m);
  }
  return group;
}

/** Catenary-ish swag from a to b sagging `sag` at the middle. */
function swag(a: THREE.Vector3, b: THREE.Vector3, sag: number, n: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(a.clone().lerp(b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0)));
  }
  return pts;
}

export function createXmasDecor(): XmasDecor {
  const group = new THREE.Group();
  group.name = 'XmasDecor';
  const rng = mulberry32(2512);

  // ---------- Wreaths on the door leaves ----------
  const d = SHED.door;
  const leafW = d.width * 0.5 - 0.004;
  const leafH = d.height - 0.012;
  const leafT = 0.045;
  const wreaths: [THREE.Group, THREE.Group] = [buildWreath(101), buildWreath(202)];
  // Over the leaf's glass lite (leaf-local: the left leaf runs along +x from its hinge, the right along -x)
  wreaths[0].position.set(leafW * 0.5, leafH - 0.33, leafT * 0.5 + 0.03);
  wreaths[1].position.set(-leafW * 0.5, leafH - 0.33, leafT * 0.5 + 0.03);
  wreaths[1].rotation.z = 0.04;

  // ---------- Garland over the window ----------
  const w = SHED.window;
  const gz = SHED.halfD + 0.06;
  const gy = w.topY + w.casingW + 0.03;
  const left = new THREE.Vector3(w.leftX - w.casingW * 0.6, gy, gz);
  const mid = new THREE.Vector3(w.centerX, gy + 0.01, gz);
  const right = new THREE.Vector3(w.rightX + w.casingW * 0.6, gy, gz);
  const path: THREE.Vector3[] = [
    ...swag(new THREE.Vector3(left.x - 0.01, gy - 0.36, gz), left, 0, 6),
    ...swag(left, mid, 0.13, 14).slice(1),
    ...swag(mid, right, 0.13, 14).slice(1),
    ...swag(right, new THREE.Vector3(right.x + 0.01, gy - 0.36, gz), 0, 6).slice(1),
  ];
  const curve = new THREE.CatmullRomCurve3(path);
  const garlandParts: THREE.BufferGeometry[] = [];
  const len = curve.getLength();
  const nSprigs = Math.round(len * 95);
  for (let i = 0; i < nSprigs; i++) {
    const t = (i + rng() * 0.5) / nSprigs;
    const c = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const a = rng() * Math.PI * 2;
    const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 0, 1)).normalize();
    const dir = tan.clone().multiplyScalar(rng() < 0.5 ? 0.6 : -0.6).addScaledVector(side, Math.cos(a)).add(new THREE.Vector3(0, 0, Math.max(0, Math.sin(a)))).normalize();
    tmpQ.setFromUnitVectors(UP, dir);
    garlandParts.push(placed(sprig(rng), c.add(new THREE.Vector3(0, 0, (rng() - 0.2) * 0.02)), tmpQ, 0.85));
  }
  const garlandMesh = new THREE.Mesh(mergeGeometries(garlandParts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
  garlandMesh.name = 'XmasGarland';
  const bows: THREE.BufferGeometry[] = [];
  for (const p of [left, mid, right]) {
    const b = bowGeometry(0.075);
    b.translate(p.x, p.y + 0.01, p.z + 0.04);
    bows.push(b);
  }
  const bowMesh = new THREE.Mesh(mergeGeometries(bows)!, new THREE.MeshStandardMaterial({ color: 0x9e0f18, roughness: 0.38, metalness: 0.05 }));
  for (const m of [garlandMesh, bowMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  const garlandLights: THREE.Matrix4[] = [];
  for (let i = 0; i < GARLAND_LIGHTS; i++) {
    const t = (i + 0.5) / GARLAND_LIGHTS;
    const c = curve.getPointAt(t);
    const dir = new THREE.Vector3((rng() - 0.5) * 0.8, (rng() - 0.5) * 0.8, 1).normalize();
    c.addScaledVector(dir, 0.025);
    tmpQ.setFromUnitVectors(UP, dir);
    garlandLights.push(new THREE.Matrix4().compose(c, tmpQ, new THREE.Vector3(1, 1, 1)));
  }

  // ---------- Snowman on the lawn (right of the shed, facing the front camera) ----------
  const snowman = { x: 3.05, z: 4.45, r: 0.34 };
  const sm = new THREE.Group();
  sm.name = 'Snowman';
  sm.position.set(snowman.x, 0, snowman.z);
  sm.rotation.y = Math.atan2(-0.3 - snowman.x, 11.8 - snowman.z);
  const balls: [number, number, number][] = [
    [0.3, 0.255, 0.86],
    [0.215, 0.63, 0.94],
    [0.152, 0.92, 1],
  ];
  const snowParts = balls.map(([r, y, sq], i) => {
    const g = lumpy(new THREE.SphereGeometry(r, 40, 28), r * 0.045, 9 / r, i * 7.1);
    g.scale(1, sq, 1);
    g.translate(0, y, 0);
    g.deleteAttribute('uv');
    return g;
  });
  const snowMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(...SNOW_ALBEDO), roughness: 0.82 });
  const snowBody = new THREE.Mesh(mergeGeometries(snowParts)!, snowMat);
  const trim: THREE.BufferGeometry[] = [];
  const coal = new THREE.Color(0.025, 0.024, 0.026);
  const onBall = (bi: number, az: number, el: number, lift = 0): THREE.Vector3 => {
    const [r, y, sq] = balls[bi];
    return new THREE.Vector3(Math.sin(az) * Math.cos(el) * (r + lift), y + Math.sin(el) * r * sq, Math.cos(az) * Math.cos(el) * (r + lift));
  };
  // Coal eyes, a smile of pebbles, buttons
  for (const s of [-1, 1]) trim.push(colorize(new THREE.SphereGeometry(0.016, 8, 6).translate(...onBall(2, s * 0.36, 0.28, -0.004).toArray()), coal));
  for (let i = 0; i < 5; i++) {
    const az = (i - 2) * 0.2;
    trim.push(colorize(new THREE.SphereGeometry(0.0095, 6, 5).translate(...onBall(2, az, -0.3 - 0.07 * Math.cos(az * 2.2), -0.003).toArray()), coal));
  }
  for (let i = 0; i < 3; i++) trim.push(colorize(new THREE.SphereGeometry(0.017, 8, 6).translate(...onBall(1, 0, 0.42 - i * 0.36, -0.004).toArray()), coal));
  // Carrot nose
  {
    const g = new THREE.ConeGeometry(0.02, 0.12, 10);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.06);
    const tip = onBall(2, 0, 0.05, -0.01);
    g.translate(tip.x, tip.y, tip.z);
    trim.push(colorize(g, new THREE.Color(0.85, 0.27, 0.03)));
  }
  // Knitted scarf: a red band round the neck with green stripes, one end hanging down the front
  {
    const band = new THREE.TorusGeometry(0.165, 0.032, 8, 28);
    band.rotateX(Math.PI / 2);
    band.scale(1, 0.75, 1);
    band.translate(0, 0.79, 0);
    const pos = band.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const a = Math.atan2(pos.getZ(i), pos.getX(i));
      const stripe = Math.sin(a * 9) > 0.55;
      col.set(stripe ? [0.03, 0.22, 0.06] : [0.62, 0.03, 0.04], i * 3);
    }
    band.setAttribute('color', new THREE.BufferAttribute(col, 3));
    band.deleteAttribute('uv');
    trim.push(band.toNonIndexed());
    const tail = new THREE.BoxGeometry(0.075, 0.3, 0.022, 1, 6, 1);
    const tp = tail.attributes.position;
    const tc = new Float32Array(tp.count * 3);
    for (let i = 0; i < tp.count; i++) {
      // curve the tail over the belly
      const y = tp.getY(i);
      tp.setZ(i, tp.getZ(i) + 0.05 * Math.pow((0.15 - y) / 0.3, 2));
      tc.set(Math.sin((y + 0.15) * 40) > 0.6 ? [0.03, 0.22, 0.06] : [0.62, 0.03, 0.04], i * 3);
    }
    tail.setAttribute('color', new THREE.BufferAttribute(tc, 3));
    tail.computeVertexNormals();
    tail.deleteAttribute('uv');
    tail.rotateZ(0.18);
    tail.translate(0.06, 0.66, 0.19);
    trim.push(tail.toNonIndexed());
  }
  // Top hat with a red band
  {
    const crown = new THREE.CylinderGeometry(0.088, 0.092, 0.15, 20);
    crown.translate(0, 0.075, 0);
    const brim = new THREE.CylinderGeometry(0.14, 0.14, 0.012, 24);
    const band = new THREE.CylinderGeometry(0.0935, 0.0935, 0.028, 20, 1, true);
    band.translate(0, 0.022, 0);
    const hat = [colorize(crown, new THREE.Color(0.03, 0.03, 0.035)), colorize(brim, new THREE.Color(0.03, 0.03, 0.035)), colorize(band, new THREE.Color(0.6, 0.03, 0.04))];
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, 0, 0.14));
    for (const h of hat) trim.push(h.applyMatrix4(tmpM.compose(new THREE.Vector3(0.012, 1.045, -0.01), q, tmpV.set(1, 1, 1))));
  }
  const trimMesh = new THREE.Mesh(mergeGeometries(trim)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }));
  // Stick arms, forked at the ends
  const sticks: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const base = new THREE.Vector3(s * 0.18, 0.68, 0.0);
    const elbow = new THREE.Vector3(s * 0.42, 0.8 + (s > 0 ? 0.08 : -0.02), 0.04);
    const hand = new THREE.Vector3(s * 0.6, s > 0 ? 1.0 : 0.84, 0.06);
    sticks.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([base, elbow, hand]), 10, 0.011, 5));
    for (const tw of [0.5, -0.45]) {
      const from = hand.clone().lerp(elbow, 0.15);
      const to = from.clone().add(new THREE.Vector3(s * 0.08, 0.06 + tw * 0.1, tw * 0.05));
      sticks.push(new THREE.TubeGeometry(new THREE.LineCurve3(from, to), 2, 0.005, 4));
    }
  }
  const stickMesh = new THREE.Mesh(mergeGeometries(sticks.map((g) => {
    g.deleteAttribute('uv');
    return g;
  }))!, new THREE.MeshStandardMaterial({ color: 0x3d2c1e, roughness: 0.9 }));
  stickMesh.name = 'SnowmanArms';
  for (const m of [snowBody, trimMesh, stickMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
    sm.add(m);
  }
  group.add(sm);

  // ---------- Snow on the roof ----------
  const roofAngle = Math.atan(SHED.roofPitch);
  const totalRoofZ = SHED.depth + SHED.frontOverhang + SHED.backOverhang;
  const roofCenterZ = (SHED.frontOverhang - SHED.backOverhang) * 0.5;
  const slopeLen = (SHED.halfW + SHED.sideOverhang) / Math.cos(roofAngle);
  const roofSnowMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(...SNOW_ALBEDO), roughness: 0.8 });
  const capThickness = 0.075;
  const roofCaps: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const W = slopeLen + 0.02;
    const D = totalRoofZ + 0.02;
    const g = new THREE.PlaneGeometry(W, D, 36, 54);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      // A rounded cornice at every edge (the ridge end is buried in the other plane's cap)
      const toEave = W / 2 - x * side;
      const toRidge = W / 2 + x * side;
      const edge = Math.min(toEave, D / 2 - Math.abs(z), toRidge + 0.04);
      const prof = Math.sqrt(Math.min(1, Math.max(0, edge / 0.07)));
      const n = valueNoise2((x + side * 3) * 3.1, z * 3.1) * 0.6 + valueNoise2(x * 9, z * 9) * 0.4;
      p.setY(i, prof * (0.75 + 0.5 * n));
    }
    g.translate(side * slopeLen * 0.5, 0, 0);
    g.computeVertexNormals();
    const cap = new THREE.Mesh(g, roofSnowMat);
    cap.name = 'RoofSnow';
    const pivot = new THREE.Group();
    // (a few mm clear of the metal so the thin edges never z-fight with it)
    pivot.position.set(0, SHED.gablePeakY + 0.025 + 0.018 + 0.004, roofCenterZ);
    pivot.rotation.z = -side * roofAngle;
    cap.castShadow = true;
    cap.receiveShadow = true;
    cap.scale.y = 1e-3;
    pivot.add(cap);
    group.add(pivot);
    roofCaps.push(cap);
  }

  // ---------- Showing / hiding ----------
  const popScale = (u: number): number => {
    // ease-out-back
    const c = 1.7;
    const t = u - 1;
    return u <= 0 ? 0 : 1 + (c + 1) * t * t * t + c * t * t;
  };
  let shown = -1;
  const decor: XmasDecor = {
    group,
    wreaths,
    snowman,
    garlandLights,
    setShown(amount: number) {
      const a = THREE.MathUtils.clamp(amount, 0, 1);
      if (a === shown) return;
      shown = a;
      const vis = a > 0.001;
      group.visible = vis;
      for (const wr of wreaths) wr.visible = vis;
      const s = Math.max(1e-3, popScale(a));
      sm.scale.setScalar(s);
      for (const wr of wreaths) wr.scale.setScalar(s);
      garlandMesh.visible = bowMesh.visible = vis;
    },
    setSnowCover(amount: number) {
      const a = THREE.MathUtils.clamp(amount, 0, 1);
      for (const c of roofCaps) {
        c.scale.y = Math.max(1e-3, capThickness * a);
        c.visible = a > 0.01;
      }
    },
  };
  decor.setShown(0);
  decor.setSnowCover(0);
  return decor;
}
