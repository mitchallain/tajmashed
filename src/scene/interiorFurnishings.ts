// The workshop side of the shed's interior: hand tools on the pegboard, the toolbox, storage bins,
// shelf brackets, the step ladder and the peg rail by the door. Pure geometry in world space, like
// interiorProps.ts. The bench, pegboard and shelf boards themselves are wood-textured and stay in
// shed.ts, which takes their positions from here.

import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { bar, finishGeometry, loft, plate, type PropFinish, type PropPart, type Ring } from './propGeometry.ts';

const FLOOR_Y = SHED.floorTopY + 0.002;
const INNER_HALF_W = SHED.halfW - SHED.wallThickness;
const INNER_HALF_D = SHED.halfD - SHED.wallThickness;

/** Workbench against the back wall (its centre; `topY` is the working surface). */
export const BENCH = {
  x: -0.35,
  z: -INNER_HALF_D + 0.36,
  width: 2.05,
  depth: 0.64,
  topY: SHED.floorTopY + 0.9075,
  shelfTopY: SHED.floorTopY + 0.254,
} as const;

/** Pegboard above the bench; the tools hang just off its `frontZ` face. */
export const PEGBOARD = {
  x: BENCH.x,
  y: SHED.floorTopY + 1.46,
  width: 1.72,
  height: 0.72,
  frontZ: BENCH.z - BENCH.depth * 0.5 + 0.029,
  /** Hole spacing (1 inch). */
  pitch: 0.0254,
} as const;

/** The two boards on the right wall: centres, `depth` out from the wall. */
export const WALL_SHELVES = {
  x: INNER_HALF_W - 0.15,
  z: -0.15,
  depth: 0.28,
  length: 1.35,
  thickness: 0.032,
  ys: [SHED.floorTopY + 1.25, SHED.floorTopY + 1.67],
} as const;

const STEEL = 0xb9bdc1;
const STEEL_DARK = 0x33373b;
const HICKORY = 0xb98a55;
const RUBBER = 0x25272a;

function paint(name: string, finish: PropFinish, geometry: THREE.BufferGeometry, color: number): PropPart {
  const c = new THREE.Color(color);
  return { name, finish, geometry: finishGeometry(geometry, () => c) };
}

/** A smooth closed outline through the points, or straight-edged if `smooth` is false. */
function shapeOf(points: [number, number][], smooth = false): THREE.Shape {
  const v = points.map(([x, y]) => new THREE.Vector2(x, y));
  if (!smooth) return new THREE.Shape(v);
  return new THREE.Shape(
    new THREE.CatmullRomCurve3(v.map((p) => new THREE.Vector3(p.x, p.y, 0)), true, 'centripetal')
      .getSpacedPoints(points.length * 5)
      .slice(0, -1)
      .map((p) => new THREE.Vector2(p.x, p.y))
  );
}

const tube = (points: [number, number, number][], r: number, steps = 20): THREE.BufferGeometry =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, r, 8);

/** A steel peg hook sticking out of the board, its tip turned up. */
function pegHook(x: number, y: number, reach: number): PropPart {
  const z = PEGBOARD.frontZ;
  return paint('pegHook', 'metal', tube([[x, y, z - 0.004], [x, y, z + reach * 0.8], [x, y + 0.012, z + reach]], 0.0024, 10), STEEL);
}

// --- Pegboard ---------------------------------------------------------------------------------

/** Claw hammer hung by its head: hickory handle, forged head seen from the side. */
function hammer(x: number, y: number): PropPart[] {
  const z = PEGBOARD.frontZ + 0.012;
  const head = plate(
    shapeOf([
      // striking face, neck, cheek, then the claw sweeping out and down to its tip
      [-0.062, 0.015], [-0.048, 0.015], [-0.046, 0.01], [-0.03, 0.009], [-0.017, 0.016], [0.015, 0.016],
      [0.032, 0.013], [0.05, 0.004], [0.064, -0.013], [0.07, -0.027], [0.066, -0.028], [0.052, -0.012],
      [0.036, -0.005], [0.016, -0.013], [-0.017, -0.014], [-0.03, -0.009], [-0.046, -0.01], [-0.048, -0.015],
      [-0.062, -0.015],
    ]),
    0.026, 0.004
  ).translate(x, y, z - 0.001);
  const handle = plate(
    shapeOf(
      [
        [-0.011, 0.02], [0.011, 0.02], [0.011, -0.03], [0.0095, -0.12], [0.013, -0.2], [0.016, -0.27], [0.014, -0.305],
        [0, -0.311], [-0.014, -0.305], [-0.016, -0.27], [-0.013, -0.2], [-0.0095, -0.12], [-0.011, -0.03],
      ],
      true
    ),
    0.02, 0.007
  ).translate(x, y, z + 0.002);
  return [
    paint('hammerHead', 'metal', head, STEEL_DARK),
    paint('hammerHandle', 'satin', handle, HICKORY),
    pegHook(x - 0.024, y - 0.02, 0.05),
    pegHook(x + 0.024, y - 0.02, 0.05),
  ];
}

/** Combination wrench hung by its ring end; `len` overall. */
function wrench(x: number, y: number, len: number): PropPart[] {
  const k = len / 0.24;
  const ring = 0.0165 * k;
  const jaw = 0.02 * k;
  const w = 0.0058 * k;
  const bottom = -len + jaw;
  const s = new THREE.Shape();
  const a = Math.asin(w / ring);
  s.absarc(0, 0, ring, -Math.PI / 2 + a, Math.PI * 1.5 - a, false);
  // The open jaw is a disc with a slot, set 15 degrees off the shank
  const b = Math.asin(w / jaw);
  const tilt = 0.26;
  const at = (angle: number, r: number): [number, number] => [Math.cos(angle) * r, bottom + Math.sin(angle) * r];
  s.absarc(0, bottom, jaw, Math.PI / 2 + b, Math.PI * 1.5 - 0.6 + tilt, false);
  const slot = jaw * Math.sin(0.6);
  const down = Math.PI * 1.5 + tilt;
  const inner = (side: number): [number, number] => {
    const [cx, cy] = at(down + Math.PI, jaw * 0.12);
    return [cx + Math.cos(tilt) * slot * side, cy + Math.sin(tilt) * slot * side];
  };
  s.lineTo(...inner(-1));
  s.lineTo(...inner(1));
  s.absarc(0, bottom, jaw, Math.PI * 1.5 + 0.6 + tilt, Math.PI * 2.5 - b, false);
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, ring * 0.62, 0, Math.PI * 2, true);
  s.holes.push(hole);
  const g = plate(s, 0.007, 0.0015, 12).translate(x, y, PEGBOARD.frontZ + 0.006);
  return [paint('wrench', 'metal', g, STEEL), pegHook(x, y + ring * 0.62 - 0.003, 0.03)];
}

function screwdriver(x: number, y: number, len: number, color: number): PropPart[] {
  const z = PEGBOARD.frontZ + 0.02;
  const lathe = (pts: [number, number][], segs: number): THREE.BufferGeometry =>
    new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), segs).translate(x, y, z);
  const handle = lathe(
    [[0, -0.004], [0.008, -0.003], [0.0085, 0.008], [0.0115, 0.018], [0.014, 0.034], [0.0145, 0.07], [0.0125, 0.084], [0.006, 0.09], [0, 0.0905]],
    16
  );
  // Six flutes to grip
  const p = handle.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [dx, dz] = [p.getX(i) - x, p.getZ(i) - z];
    const grip = THREE.MathUtils.smoothstep(p.getY(i) - y, 0.012, 0.034);
    const f = 1 - 0.09 * grip * (0.5 + 0.5 * Math.cos(Math.atan2(dz, dx) * 8));
    p.setX(i, x + dx * f);
    p.setZ(i, z + dz * f);
  }
  handle.computeVertexNormals();
  const shaft = lathe([[0, -len], [0.0034, -len + 0.001], [0.0044, -len + 0.012], [0.0032, -len + 0.02], [0.0032, 0]], 10);
  return [
    paint('screwdriverHandle', 'satin', handle, color),
    paint('screwdriverShaft', 'metal', shaft, STEEL),
    paint('screwdriverClip', 'metal', new THREE.TorusGeometry(0.0125, 0.0018, 6, 20).rotateX(Math.PI / 2).translate(x, y + 0.012, z), STEEL_DARK),
    paint('screwdriverClip', 'metal', tube([[x, y + 0.012, PEGBOARD.frontZ - 0.004], [x, y + 0.012, z - 0.0125]], 0.0018, 2), STEEL_DARK),
  ];
}

/** Panel saw hung by its handle: tapered blade, teeth along the lower edge, closed wooden grip. */
function handSaw(x: number, y: number): PropPart[] {
  const teeth: [number, number][] = [];
  const n = 64;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [px, py] = [-0.44 + 0.44 * t, -0.052 - 0.028 * t];
    teeth.push([px, py]);
    if (i < n) teeth.push([px + (0.44 / n) * 0.85, py - 0.0045]);
  }
  const blade = plate(shapeOf([...teeth, [0.02, -0.07], [0.02, 0.04], [0, 0.05], [-0.42, 0.005], [-0.44, -0.012]]), 0.0016);
  const grip = shapeOf(
    [
      [-0.03, 0.058], [0.02, 0.064], [0.06, 0.072], [0.098, 0.076], [0.1, 0.06], [0.084, 0.046], [0.086, 0.01],
      [0.096, -0.03], [0.112, -0.06], [0.104, -0.076], [0.07, -0.078], [0.03, -0.082], [-0.002, -0.084], [-0.012, -0.05],
      [-0.034, -0.02], [-0.03, 0.02],
    ],
    true
  );
  const hole = new THREE.Path();
  hole.setFromPoints(
    shapeOf([[0.03, 0.035], [0.056, 0.032], [0.06, 0], [0.07, -0.04], [0.054, -0.05], [0.026, -0.046], [0.018, -0.01]], true)
      .getPoints()
      .reverse()
  );
  grip.holes.push(hole);
  const handle = plate(grip, 0.022, 0.006, 6);
  const z = PEGBOARD.frontZ + 0.012;
  const tilt = 0.05;
  const place = (g: THREE.BufferGeometry, dz: number): THREE.BufferGeometry => g.rotateZ(tilt).translate(x, y, z + dz);
  const parts = [paint('sawBlade', 'metal', place(blade, 0.0102), STEEL), paint('sawHandle', 'satin', place(handle, 0), 0x8f5f38)];
  // Brass bolts through the grip
  for (const [bx, by] of [[0.004, 0.036], [0.0, -0.05], [-0.012, 0.004]]) {
    const bolt = new THREE.CylinderGeometry(0.0062, 0.0062, 0.003, 14).rotateX(Math.PI / 2).translate(bx, by, 0);
    parts.push(paint('sawBolt', 'metal', place(bolt, 0.0232), 0xc9a45c));
  }
  parts.push(pegHook(x + 0.042, y + 0.029, 0.05), pegHook(x - 0.36, y + 0.006 - 0.36 * tilt - 0.016, 0.03));
  return parts;
}

/** Try-square-and-rule: a steel framing square hung in its corner. */
function framingSquare(x: number, y: number): PropPart[] {
  const g = plate(shapeOf([[0, 0], [0.3, 0], [0.3, -0.036], [0.044, -0.036], [0.044, -0.23], [0, -0.23]]), 0.003);
  return [
    paint('framingSquare', 'metal', g.translate(x, y, PEGBOARD.frontZ + 0.006), STEEL),
    pegHook(x + 0.07, y - 0.039, 0.022),
    pegHook(x + 0.26, y - 0.039, 0.022),
  ];
}

// --- Bench ------------------------------------------------------------------------------------

/** Red steel toolbox: folded body, gabled lid with a lip, two draw latches and a bail handle. */
function toolbox(): PropPart[] {
  const [hx, hz] = [0.215, 0.105];
  const seamY = 0.125;
  const at = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateY(0.1).translate(BENCH.x - 0.62, BENCH.topY, BENCH.z - 0.04);
  const red = 0x9c3b32;
  const body = loft([
    { hx: 0, hz: 0, r: 0, y: 0.004 },
    { hx: hx - 0.012, hz: hz - 0.012, r: 0.01, y: 0.004 },
    { hx: hx - 0.004, hz: hz - 0.004, r: 0.012, y: 0.012 },
    { hx: hx - 0.004, hz: hz - 0.004, r: 0.012, y: seamY },
    { hx: 0, hz: 0, r: 0, y: seamY },
  ]);
  // The lid's end profile (z, y), folded flat on top, extruded along x
  const lidShape = shapeOf([
    [-hz, seamY - 0.012], [hz, seamY - 0.012], [hz, seamY + 0.022], [hz * 0.5, seamY + 0.072], [-hz * 0.5, seamY + 0.072], [-hz, seamY + 0.022],
  ]);
  const lid = plate(lidShape, hx * 2, 0.004).translate(0, 0, -hx).rotateY(Math.PI / 2);
  const parts = [paint('toolboxBody', 'satin', at(body), red), paint('toolboxLid', 'satin', at(lid), red)];
  const top = seamY + 0.072;
  for (const s of [-1, 1]) {
    const latch = plate(shapeOf([[-0.014, -0.03], [0.014, -0.03], [0.016, 0.012], [0.008, 0.022], [-0.008, 0.022], [-0.016, 0.012]]), 0.007, 0.002);
    parts.push(paint('toolboxLatch', 'metal', at(latch.translate(s * 0.125, seamY - 0.004, hz)), STEEL));
    const lug = new THREE.BoxGeometry(0.022, 0.012, 0.03).translate(s * 0.075, top + 0.005, 0);
    parts.push(paint('toolboxLug', 'metal', at(lug), STEEL));
  }
  const handle = tube([[-0.075, top + 0.004, 0], [-0.071, top + 0.026, 0], [-0.05, top + 0.034, 0], [0.05, top + 0.034, 0], [0.071, top + 0.026, 0], [0.075, top + 0.004, 0]], 0.0045, 40);
  const grip = new THREE.CapsuleGeometry(0.0095, 0.075, 4, 12).rotateZ(Math.PI / 2).translate(0, top + 0.034, 0);
  parts.push(paint('toolboxHandle', 'metal', at(handle), STEEL), paint('toolboxGrip', 'satin', at(grip), RUBBER));
  return parts;
}

/** Lidded plastic tote on the bench's lower shelf: tapered, ribbed sides, snap handles. */
function tote(): PropPart[] {
  const [hx, hz, h] = [0.26, 0.185, 0.27];
  const at = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.translate(BENCH.x + 0.42, BENCH.shelfTopY, BENCH.z);
  const ring = (inset: number, y: number, r = 0.03): Ring => ({ hx: hx - inset, hz: hz - inset, r, y });
  const none: Ring = { hx: 0, hz: 0, r: 0, y: 0 };
  const blue = 0x55656e;
  const body = loft([
    { ...none, y: 0.003 }, ring(0.04, 0.003), ring(0.034, 0.01), ring(0.02, h - 0.075),
    ring(0.012, h - 0.073), ring(0.011, h - 0.055), ring(0.019, h - 0.053), ring(0.016, h), { ...none, y: h },
  ]);
  const lid = loft([
    { ...none, y: h - 0.004 }, ring(0.006, h - 0.004, 0.034), ring(0.002, h, 0.036), ring(0.002, h + 0.012, 0.036), ring(0.008, h + 0.018, 0.034),
    ring(0.028, h + 0.018), ring(0.034, h + 0.011), ring(0.055, h + 0.011), ring(0.061, h + 0.017), { ...none, y: h + 0.017 },
  ]);
  const parts = [paint('toteBody', 'satin', at(body), blue), paint('toteLid', 'satin', at(lid), 0x2f3a41)];
  for (const s of [-1, 1]) {
    const snap = new THREE.BoxGeometry(0.016, 0.055, 0.12).translate(s * (hx + 0.002), h - 0.008, 0);
    parts.push(paint('toteSnap', 'satin', at(snap), 0x2f3a41));
  }
  const label = new THREE.BoxGeometry(0.13, 0.07, 0.002).rotateX(0.075).translate(0, h * 0.42, hz - 0.0245);
  parts.push(paint('toteLabel', 'matte', at(label), 0xe9e4d6));
  return parts;
}

// --- Right wall -------------------------------------------------------------------------------

/** Canvas shelf bins with a folded rim, a leather pull and something in them. */
function shelfBins(): PropPart[] {
  const canvas = [0x6d7d86, 0xc2b6a1, 0x7c8370, 0x6d7d86];
  const [hx, hz, h] = [0.108, 0.145, 0.185];
  const parts: PropPart[] = [];
  let i = 0;
  WALL_SHELVES.ys.forEach((shelfY, s) => {
    for (let b = 0; b < 2; b++) {
      const color = new THREE.Color(canvas[i]);
      const shade = new THREE.Color();
      const [x, y, z] = [WALL_SHELVES.x, shelfY + WALL_SHELVES.thickness * 0.5, -0.55 + b * 0.46 + s * 0.18];
      const ring = (inset: number, ry: number, r = 0.022): Ring => ({ hx: hx - inset, hz: hz - inset, r, y: ry });
      const g = loft([
        { hx: 0, hz: 0, r: 0, y: 0.002 }, ring(0.014, 0.002), ring(0.01, 0.01), ring(0.004, h * 0.45), ring(0.004, h - 0.045),
        ring(0, h - 0.044), ring(0, h - 0.002), ring(0.003, h), ring(0.006, h - 0.002), ring(0.012, 0.012), { hx: 0, hz: 0, r: 0, y: 0.012 },
      ]);
      const bin = finishGeometry(g.translate(x, y, z), (_x, py) => shade.copy(color).multiplyScalar(py > y + h - 0.0445 ? 1.12 : 1));
      parts.push({ name: 'shelfBin', finish: 'matte', geometry: bin });
      // Leather pull on the side facing the room
      const front = x - hx;
      parts.push(
        paint('binPull', 'matte', tube([[front, y + 0.115, z - 0.03], [front - 0.014, y + 0.095, z - 0.018], [front - 0.016, y + 0.09, z], [front - 0.014, y + 0.095, z + 0.018], [front, y + 0.115, z + 0.03]], 0.0045, 16), 0x7b5133)
      );
      if (i === 0) {
        // Tuck's tennis balls
        for (const [bx, by, bz] of [[-0.045, 0.172, -0.085], [0.04, 0.168, -0.05], [-0.05, 0.18, -0.012], [0.03, 0.172, 0.035], [-0.045, 0.17, 0.062], [0.02, 0.17, 0.105], [-0.012, 0.222, 0.028]]) {
          parts.push(paint('spareBall', 'matte', new THREE.SphereGeometry(0.0335, 20, 14).translate(x + bx, y + by, z + bz), 0xb9cc3a));
        }
      } else {
        // Folded rags and drop cloths
        const cloth = [0x9c4a3c, 0xd8d0bf, 0x46525c][i - 1];
        for (let f = 0; f < 3; f++) {
          const roll = new THREE.CapsuleGeometry(0.036, 0.13, 6, 14).rotateX(Math.PI / 2).translate(x - 0.052 + f * 0.05, y + 0.166 + (f % 2) * 0.014, z);
          parts.push(paint('ragRoll', 'matte', roll, f === 1 ? 0xb8ad98 : cloth));
        }
      }
      i++;
    }
  });
  return parts;
}

/** Folded steel brackets under the shelf boards. */
function shelfBrackets(): PropPart[] {
  const parts: PropPart[] = [];
  const reach = WALL_SHELVES.depth - 0.06;
  for (const shelfY of WALL_SHELVES.ys) {
    for (const end of [-1, 1]) {
      const z = WALL_SHELVES.z + end * (WALL_SHELVES.length * 0.5 - 0.17);
      // Side view (distance from the wall, height below the board): two flanges and a curved brace
      const s = shapeOf([[0, 0], [reach, 0], [reach, -0.005], [reach - 0.02, -0.012], [0.05, -0.09], [0.012, -0.165], [0, -0.17]]);
      const cut = new THREE.Path();
      cut.setFromPoints([[0.012, -0.011], [0.012, -0.12], [0.045, -0.078], [reach - 0.06, -0.011]].map(([a, b]) => new THREE.Vector2(a, b)));
      s.holes.push(cut);
      const web = plate(s, 0.005).translate(0, 0, -0.0025).rotateY(Math.PI);
      const y = shelfY - WALL_SHELVES.thickness * 0.5;
      const flangeTop = new THREE.BoxGeometry(reach, 0.004, 0.026).translate(-reach * 0.5, -0.002, 0);
      const flangeWall = new THREE.BoxGeometry(0.004, 0.18, 0.026).translate(-0.002, -0.09, 0);
      for (const g of [web, flangeTop, flangeWall]) {
        parts.push(paint('shelfBracket', 'satin', g.translate(INNER_HALF_W - 0.0005, y, z), STEEL_DARK));
      }
    }
  }
  return parts;
}

/** Five-foot fibreglass step ladder standing open in the back-right corner (nod to IMG_3781). */
function stepLadder(): PropPart[] {
  const yellow = 0xd9a62c;
  const grey = 0x3a3e42;
  const topY = 1.4;
  const X = new THREE.Vector3(1, 0, 0);
  const place = new THREE.Matrix4()
    .makeRotationY(-0.45)
    .setPosition(INNER_HALF_W - 0.52, FLOOR_Y, -INNER_HALF_D + 0.55);
  const parts: PropPart[] = [];
  const add = (name: string, finish: PropFinish, g: THREE.BufferGeometry, color: number): void => {
    parts.push(paint(name, finish, g.applyMatrix4(place), color));
  };
  // Rails lean in towards the cap both ways; `front` / `rear` give a rail's centre line at height y
  const front = (side: number, y: number): THREE.Vector3 =>
    new THREE.Vector3(side * (0.235 - 0.06 * (y / topY)), y, 0.27 - 0.235 * (y / topY));
  const rear = (side: number, y: number): THREE.Vector3 =>
    new THREE.Vector3(side * (0.2 - 0.055 * (y / topY)), y, -0.27 + 0.235 * (y / topY));
  for (const s of [-1, 1]) {
    // C-channel front rails: a web with two flanges facing in
    const [a, b] = [front(s, 0.03), front(s, topY)];
    add('ladderRail', 'satin', bar(a, b, 0.005, 0.07, X), yellow);
    for (const f of [-1, 1]) {
      const off = new THREE.Vector3(-s * 0.012, 0, f * 0.0325);
      add('ladderRail', 'satin', bar(a.clone().add(off), b.clone().add(off), 0.026, 0.005, X), yellow);
    }
    add('ladderRail', 'satin', bar(rear(s, 0.03), rear(s, topY), 0.02, 0.036, X), yellow);
    // Rubber feet
    add('ladderFoot', 'matte', new THREE.BoxGeometry(0.036, 0.045, 0.084).translate(s * 0.23, 0.0235, 0.267), RUBBER);
    add('ladderFoot', 'matte', new THREE.BoxGeometry(0.03, 0.045, 0.048).translate(s * 0.198, 0.0235, -0.267), RUBBER);
    // Folding spreaders, locked just below straight
    const [p, q] = [front(s, 0.74), rear(s, 0.74)];
    const mid = p.clone().add(q).multiplyScalar(0.5).add(new THREE.Vector3(0, -0.012, 0));
    add('ladderSpreader', 'metal', bar(p, mid, 0.003, 0.016, X), STEEL);
    add('ladderSpreader', 'metal', bar(mid, q, 0.003, 0.016, X), STEEL);
  }
  // Treads: a flat step with a turned-down lip front and back
  for (let i = 0; i < 4; i++) {
    const y = 0.28 + i * 0.285;
    const [l, r] = [front(-1, y), front(1, y)];
    const w = r.x - l.x - 0.004;
    add('ladderTread', 'metal', new THREE.BoxGeometry(w, 0.004, 0.084).translate(0, y, l.z), STEEL);
    for (const f of [-1, 1]) add('ladderTread', 'metal', new THREE.BoxGeometry(w, 0.026, 0.004).translate(0, y - 0.013, l.z + f * 0.042), STEEL);
    // Raised grip ribs
    for (let k = -3; k <= 3; k++) add('ladderTread', 'metal', new THREE.BoxGeometry(w - 0.01, 0.002, 0.004).translate(0, y + 0.003, l.z + k * 0.011), STEEL);
  }
  for (const y of [0.32, 0.86]) {
    const [l, r] = [rear(-1, y), rear(1, y)];
    add('ladderBrace', 'metal', bar(l, r, 0.026, 0.006, new THREE.Vector3(0, 1, 0)), STEEL);
  }
  const cap = loft([
    { hx: 0, hz: 0, r: 0, y: 0 }, { hx: 0.208, hz: 0.082, r: 0.02, y: 0 }, { hx: 0.205, hz: 0.08, r: 0.022, y: 0.05 },
    { hx: 0.198, hz: 0.073, r: 0.018, y: 0.056 }, { hx: 0.165, hz: 0.05, r: 0.012, y: 0.056 }, { hx: 0.162, hz: 0.047, r: 0.01, y: 0.05 },
    { hx: 0, hz: 0, r: 0, y: 0.05 },
  ]);
  add('ladderCap', 'satin', cap.translate(0, topY - 0.022, 0), grey);
  return parts;
}

// --- Left wall --------------------------------------------------------------------------------

/** Peg rail on the wall by the door: a corn broom, a dustpan and Tuck's leash. */
function pegRail(): PropPart[] {
  const wall = -INNER_HALF_W;
  const [y, z0, len] = [1.82, 0.42, 0.86];
  const parts: PropPart[] = [];
  const rail = plate(shapeOf([[-len / 2, -0.04], [len / 2, -0.04], [len / 2, 0.04], [-len / 2, 0.04]]), 0.02, 0.005);
  parts.push(paint('pegRail', 'satin', rail.rotateY(Math.PI / 2).translate(wall + 0.0005, y, z0), 0xe3e1da));
  const pegZ = [-0.33, -0.11, 0.11, 0.33].map((dz) => z0 + dz);
  for (const z of pegZ) {
    const peg = new THREE.LatheGeometry(
      [[0, 0], [0.011, 0], [0.0075, 0.02], [0.007, 0.04], [0.0115, 0.056], [0.0115, 0.064], [0.006, 0.07], [0, 0.0705]].map(([r, h]) => new THREE.Vector2(r, h)),
      16
    );
    parts.push(paint('peg', 'satin', peg.rotateZ(-Math.PI / 2 + 0.12).translate(wall + 0.019, y, z), HICKORY));
  }

  // Broom, bristles down, hung from the first peg by a cord through its handle
  {
    const [x, z] = [wall + 0.062, pegZ[0]];
    const handleTop = y - 0.05;
    const neckY = handleTop - 0.98;
    parts.push(paint('broomHandle', 'satin', new THREE.CapsuleGeometry(0.0115, 1.0, 4, 14).translate(x, handleTop - 0.5, z), HICKORY));
    parts.push(paint('broomCord', 'matte', tube([[x, handleTop - 0.02, z - 0.012], [x, y - 0.01, z - 0.012], [x, y + 0.013, z], [x, y - 0.01, z + 0.012], [x, handleTop - 0.02, z + 0.012]], 0.0018, 24), 0x8c2f28));
    const straw = new THREE.Color();
    const head = loft([
      { hx: 0, hz: 0, r: 0, y: -0.32 }, { hx: 0.026, hz: 0.15, r: 0.02, y: -0.32 }, { hx: 0.029, hz: 0.14, r: 0.024, y: -0.2 }, { hx: 0.03, hz: 0.115, r: 0.028, y: -0.1 },
      { hx: 0.03, hz: 0.07, r: 0.03, y: -0.025 }, { hx: 0.021, hz: 0.028, r: 0.02, y: 0.02 }, { hx: 0.014, hz: 0.014, r: 0.014, y: 0.05 }, { hx: 0, hz: 0, r: 0, y: 0.05 },
    ]).translate(x, neckY, z);
    parts.push({
      name: 'broomHead',
      finish: 'matte',
      geometry: finishGeometry(head, (_px, py, pz) => straw.set(0xbfa36c).multiplyScalar(0.88 + 0.12 * Math.sin(pz * 420) + (py < neckY - 0.25 ? -0.1 : 0))),
    });
    // Red stitching rows
    for (const [dy, hw] of [[-0.06, 0.098], [-0.085, 0.112], [-0.11, 0.121]]) {
      const band = loft([{ hx: 0.0302, hz: hw - 0.0015, r: 0.028, y: dy - 0.003 }, { hx: 0.0322, hz: hw + 0.001, r: 0.029, y: dy - 0.0015 }, { hx: 0.0322, hz: hw + 0.001, r: 0.029, y: dy + 0.0015 }, { hx: 0.0302, hz: hw - 0.0015, r: 0.028, y: dy + 0.003 }]);
      parts.push(paint('broomStitch', 'matte', band.translate(x, neckY, z), 0x8c2f28));
    }
  }

  // Dustpan on the second peg, its open side down
  {
    const [x, z] = [wall + 0.03, pegZ[1]];
    const pan = shapeOf([[-0.13, -0.33], [0.13, -0.33], [0.115, -0.13], [0.03, -0.1], [0.018, -0.05], [0.018, 0.005], [0.008, 0.02], [-0.008, 0.02], [-0.018, 0.005], [-0.018, -0.05], [-0.03, -0.1], [-0.115, -0.13]]);
    const hang = new THREE.Path();
    hang.absarc(0, 0, 0.0095, 0, Math.PI * 2, true);
    pan.holes.push(hang);
    const red = 0x3f5a4c;
    parts.push(paint('dustpan', 'satin', plate(pan, 0.004).rotateY(Math.PI / 2).translate(x, y - 0.004, z), red));
    for (const s of [-1, 1]) {
      const side = bar(new THREE.Vector3(x + 0.02, y - 0.33, z + s * 0.129), new THREE.Vector3(x + 0.02, y - 0.136, z + s * 0.114), 0.042, 0.004, new THREE.Vector3(1, 0, 0));
      parts.push(paint('dustpan', 'satin', side, red));
    }
    parts.push(paint('dustpan', 'satin', new THREE.BoxGeometry(0.042, 0.004, 0.232).translate(x + 0.02, y - 0.136, z), red));
  }

  // Tuck's leash: webbing doubled over the last peg, hand loop at the top, clip at the end
  {
    const z = pegZ[3];
    const x = wall + 0.052;
    const strap = (points: [number, number][], dx: number): void => {
      const curve = new THREE.CatmullRomCurve3(points.map(([dz, dy]) => new THREE.Vector3(x + dx, y + dy, z + dz)));
      const ribbon = new THREE.TubeGeometry(curve, points.length * 10, 1, 8);
      // Flatten the tube into webbing, 18 mm wide and 2.4 mm thick: it lies across the peg, then
      // twists round to face the room as it hangs
      const p = ribbon.attributes.position;
      const c = new THREE.Vector3();
      const rows = points.length * 10;
      for (let i = 0; i < p.count; i++) {
        curve.getPointAt(Math.floor(i / 9) / rows, c);
        const o = new THREE.Vector3().fromBufferAttribute(p, i).sub(c);
        const turn = THREE.MathUtils.smoothstep(y - c.y, 0.03, 0.2) * 1.25;
        const [wide, thin] = [o.x * 0.009, Math.hypot(o.y, o.z) * Math.sign(o.z || o.y) * 0.0012];
        p.setXYZ(i, c.x + wide * Math.cos(turn) - thin * Math.sin(turn), c.y + (turn > 0 ? 0 : o.y * 0.0012), c.z + wide * Math.sin(turn) + thin * Math.cos(turn));
      }
      ribbon.computeVertexNormals();
      parts.push(paint('leash', 'matte', ribbon, 0x2f5c86));
    };
    strap([[-0.03, -0.52], [-0.026, -0.3], [-0.013, -0.04], [0, 0.0125], [0.013, -0.04], [0.03, -0.3], [0.036, -0.6]], 0);
    strap([[-0.045, -0.44], [-0.034, -0.25], [-0.012, -0.03], [0, 0.016], [0.012, -0.03], [0.022, -0.22], [0.02, -0.4]], 0.004);
    const clip = new THREE.TorusGeometry(0.011, 0.0028, 8, 20).rotateY(Math.PI / 2);
    parts.push(paint('leashClip', 'metal', clip.translate(x, y - 0.613, z + 0.036), STEEL));
    parts.push(paint('leashClip', 'metal', new THREE.CapsuleGeometry(0.005, 0.03, 4, 10).translate(x, y - 0.645, z + 0.036), STEEL));
    parts.push(paint('leashClip', 'metal', clip.clone().translate(0, -0.066, 0), STEEL));
  }
  return parts;
}

/** Tools, storage, ladder and peg rail, in world space. */
export function buildFurnishings(): PropPart[] {
  const { x, y } = PEGBOARD;
  return [
    ...hammer(x - 0.66, y + 0.25),
    ...[0.24, 0.212, 0.186, 0.162].flatMap((len, i) => wrench(x - 0.46 + i * 0.062, y + 0.262, len)),
    ...[0xb83a2c, 0x2f69a6, 0xd19a2b].flatMap((c, i) => screwdriver(x - 0.17 + i * 0.066, y + 0.175, 0.13 - i * 0.012, c)),
    ...framingSquare(x + 0.1, y + 0.3),
    ...handSaw(x + 0.62, y + 0.02),
    ...toolbox(),
    ...tote(),
    ...shelfBins(),
    ...shelfBrackets(),
    ...stepLadder(),
    ...pegRail(),
  ];
}
