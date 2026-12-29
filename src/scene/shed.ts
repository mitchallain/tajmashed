import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SHED, roofYAtX } from './dimensions';
import { mulberry32 } from './noise';
import type { TextureBundle } from './textures';
import { mergeStaticMeshes } from './merge';
import { buildInteriorProps, type PropFinish } from './interiorProps';
import { installInteriorLightMask, setInteriorLightDoorOpening } from './interiorLightMask';
import { DOOR_MAX_ANGLE } from './yard';

export interface ShedController {
  group: THREE.Group;
  doorHitTargets: THREE.Object3D[];
  doorsOpen: boolean;
  /** Eased leaf angle as a fraction of fully open (0..1). */
  doorSwing: number;
  setDoorsOpen: (open: boolean) => void;
  setSoffitLightsIntensity: (factor: number) => void;
  setInteriorLightIntensity: (factor: number) => void;
  update: (dt: number) => void;
  /** The two door leaves' swinging pivots, [left, right] (decorations hang on them). */
  doorLeaves: readonly [THREE.Group, THREE.Group];
  /** Materials that show footprints in the snow (bricks, step treads). */
  snowPrintMaterials: THREE.Material[];
}

interface Interval {
  a: number;
  b: number;
}

function subtractInterval(intervals: Interval[], cutA: number, cutB: number): Interval[] {
  const out: Interval[] = [];
  for (const iv of intervals) {
    if (cutB <= iv.a || cutA >= iv.b) {
      out.push(iv);
    } else {
      if (cutA > iv.a + 0.005) out.push({ a: iv.a, b: cutA });
      if (cutB < iv.b - 0.005) out.push({ a: cutB, b: iv.b });
    }
  }
  return out;
}

function setShadow(obj: THREE.Object3D, cast = true, receive = true): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

export function createShed(textures: TextureBundle): ShedController {
  // The unshadowed interior light must not reach the outside through the walls (before any lit
  // material compiles)
  installInteriorLightMask();
  const group = new THREE.Group();
  group.name = 'TajMaShed';

  // --- Shared PBR Materials ---
  const sidingMat = new THREE.MeshStandardMaterial({
    map: textures.sidingColor,
    bumpMap: textures.sidingBump,
    bumpScale: 0.35,
    roughness: 0.78,
    metalness: 0.02,
  });

  const trimWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xeeeeea,
    roughness: 0.5,
    metalness: 0.0,
  });

  // Satin medium-gray painted doors (IMG_3781 reads ~60% of the siding's value)
  const doorMat = new THREE.MeshStandardMaterial({
    map: textures.doorColor,
    bumpMap: textures.doorBump,
    bumpScale: 0.4,
    roughness: 0.5,
    metalness: 0.0,
  });

  const metalRoofMat = new THREE.MeshStandardMaterial({
    map: textures.metalRoofColor,
    roughnessMap: textures.metalRoofRoughness,
    roughness: 0.54,
    metalness: 0.52,
  });

  const beadboardMat = new THREE.MeshStandardMaterial({
    map: textures.beadboardColor,
    bumpMap: textures.beadboardBump,
    bumpScale: 0.45,
    roughness: 0.58,
    metalness: 0.02,
  });

  // Real float glass: ~4% F0 reflectance, so the dark interior reads through it
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x1b252b,
    transparent: true,
    // Hemi/fill lights are unoccluded indoors, so a slightly denser tint keeps the lites
    // reading dark like IMG_3781 while interior props stay visible
    opacity: 0.62,
    roughness: 0.03,
    metalness: 0.0,
    ior: 1.5,
    specularIntensity: 1.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Satin-nickel door hardware (lever, keypad deadbolt, hinges)
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xc9ccd0,
    roughness: 0.3,
    metalness: 0.9,
  });

  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x2c3035,
    roughness: 0.38,
    metalness: 0.75,
  });

  // Light blue-gray painted step boxes (IMG_3781)
  const stepGrayMat = new THREE.MeshStandardMaterial({
    color: 0xa3abb1,
    roughness: 0.72,
    metalness: 0.0,
  });
  const stepTreadMat = new THREE.MeshStandardMaterial({
    color: 0x949ca2,
    roughness: 0.78,
    metalness: 0.0,
    bumpMap: textures.doorBump,
    bumpScale: 0.3,
  });
  const stepRevealMat = new THREE.MeshStandardMaterial({ color: 0x5d6368, roughness: 0.9 });

  const cinderMat = new THREE.MeshStandardMaterial({
    map: textures.cinderblockColor,
    bumpMap: textures.cinderblockBump,
    bumpScale: 0.55,
    roughness: 0.92,
  });

  // Shaded crushed-gravel crawlspace bed (darkened: it lives under the shed)
  const gravelMat = new THREE.MeshStandardMaterial({
    map: textures.gravelColor,
    color: 0x77726b,
    bumpMap: textures.gravelBump,
    bumpScale: 0.8,
    roughness: 0.95,
  });

  const lvpMat = new THREE.MeshStandardMaterial({
    map: textures.lvpColor,
    bumpMap: textures.lvpBump,
    bumpScale: 0.35,
    roughnessMap: textures.lvpRoughness,
    roughness: 0.44,
    metalness: 0.04,
  });

  const sheetrockMat = new THREE.MeshStandardMaterial({
    map: textures.sheetrockColor,
    bumpMap: textures.sheetrockBump,
    bumpScale: 0.2,
    roughness: 0.84,
    metalness: 0.0,
  });

  const rafterMat = new THREE.MeshStandardMaterial({
    map: textures.rafterWoodColor,
    bumpMap: textures.rafterWoodBump,
    bumpScale: 0.45,
    roughness: 0.76,
    metalness: 0.02,
  });

  const sheathingMat = new THREE.MeshStandardMaterial({
    map: textures.sheathingColor,
    roughness: 0.82,
    metalness: 0.02,
  });

  const treatedWoodMat = new THREE.MeshStandardMaterial({
    color: 0x5c5344,
    roughness: 0.88,
  });

  // =========================================================================
  // 1. FOUNDATION, GRAVEL PAD, CINDERBLOCK PIERS, RED BRICK WALKWAY & STEPS
  // =========================================================================
  const foundationGroup = new THREE.Group();
  foundationGroup.name = 'Foundation';

  // Dark crushed-gravel crawlspace bed beneath the shed. It stops exactly at the
  // front wall line and sits LOWER than the brick sand bed, so nothing is coplanar
  // (the old gravel pad & brick apron both topped out at y=0.028 -> z-fighting).
  const crawlBed = new THREE.Mesh(
    new THREE.BoxGeometry(SHED.width + 0.16, 0.02, SHED.depth + 0.1),
    gravelMat
  );
  crawlBed.position.set(0, 0.002, -0.05);
  crawlBed.receiveShadow = true;
  foundationGroup.add(crawlBed);

  // --- Red clay brick paver apron: every paver is its own instance (rounded edges,
  // per-brick tint, slight settle/tilt) sitting on a recessed sand bed. ---
  const brickW = 0.2;
  const brickD = 0.095;
  const brickH = 0.05;
  const jointW = 0.008;
  const apronZ0 = SHED.halfD + 0.005;
  const apronZ1 = SHED.halfD + SHED.brickDepth;
  const sandBed = new THREE.Mesh(
    new THREE.BoxGeometry(SHED.brickMaxX - SHED.brickMinX + 0.02, 0.03, apronZ1 - apronZ0 + 0.02),
    new THREE.MeshStandardMaterial({ color: 0x6f6152, roughness: 1.0 })
  );
  sandBed.position.set(
    (SHED.brickMinX + SHED.brickMaxX) * 0.5,
    0.004,
    (apronZ0 + apronZ1) * 0.5
  );
  sandBed.receiveShadow = true;
  foundationGroup.add(sandBed);

  const brickGeo = new RoundedBoxGeometry(brickW, brickH, brickD, 2, 0.007);
  const brickInstMat = new THREE.MeshStandardMaterial({
    map: textures.brickFaceColor,
    bumpMap: textures.brickFaceBump,
    bumpScale: 0.6,
    roughness: 0.9,
  });
  interface BrickSpec {
    x: number;
    z: number;
    y: number;
    rx: number;
    ry: number;
    rz: number;
    lenScale: number;
  }
  const brickSpecs: BrickSpec[] = [];
  const brng = mulberry32(77031);
  // Running-bond field (bricks laid flat, long side parallel to the facade)
  const fieldRows = Math.floor((apronZ1 - apronZ0 - brickD - jointW) / (brickD + jointW));
  for (let r = 0; r < fieldRows; r++) {
    const z = apronZ0 + brickD * 0.5 + r * (brickD + jointW);
    const offset = (r % 2) * (brickW + jointW) * 0.5;
    for (let x = SHED.brickMinX - offset; x < SHED.brickMaxX; x += brickW + jointW) {
      const x0 = Math.max(x, SHED.brickMinX);
      const x1 = Math.min(x + brickW, SHED.brickMaxX);
      const len = x1 - x0;
      if (len < 0.05) continue;
      brickSpecs.push({
        x: (x0 + x1) * 0.5,
        z,
        y: SHED.brickTopY - brickH * 0.5 - brng() * 0.006,
        rx: (brng() - 0.5) * 0.025,
        ry: (brng() - 0.5) * 0.02,
        rz: (brng() - 0.5) * 0.025,
        lenScale: len / brickW,
      });
    }
  }
  // Raised edge course along the lawn side (visible as a row of brick faces in IMG_3781)
  {
    const z = apronZ1 - brickD * 0.5;
    for (let x = SHED.brickMinX; x < SHED.brickMaxX - 0.04; x += brickW + jointW * 0.6) {
      const x1 = Math.min(x + brickW, SHED.brickMaxX);
      brickSpecs.push({
        x: (x + x1) * 0.5,
        z,
        y: SHED.brickTopY - brickH * 0.5 + 0.012 + brng() * 0.006,
        rx: 0.05 + (brng() - 0.5) * 0.05,
        ry: (brng() - 0.5) * 0.04,
        rz: (brng() - 0.5) * 0.04,
        lenScale: (x1 - x) / brickW,
      });
    }
  }
  const brickMesh = new THREE.InstancedMesh(brickGeo, brickInstMat, brickSpecs.length);
  {
    const m = new THREE.Object3D();
    const c = new THREE.Color();
    brickSpecs.forEach((b, i) => {
      m.position.set(b.x, b.y, b.z);
      m.rotation.set(b.rx, b.ry, b.rz);
      m.scale.set(b.lenScale, 1, 1);
      m.updateMatrix();
      brickMesh.setMatrixAt(i, m.matrix);
      // Weathered salmon-red clay with occasional darker/browner and chalky pavers
      const roll = brng();
      if (roll < 0.12) c.setRGB(0.42, 0.2, 0.15);
      else if (roll < 0.22) c.setRGB(0.66, 0.42, 0.36);
      else c.setRGB(0.52 + brng() * 0.1, 0.26 + brng() * 0.06, 0.2 + brng() * 0.05);
      brickMesh.setColorAt(i, c);
    });
    brickMesh.instanceMatrix.needsUpdate = true;
    if (brickMesh.instanceColor) brickMesh.instanceColor.needsUpdate = true;
  }
  brickMesh.castShadow = true;
  brickMesh.receiveShadow = true;
  foundationGroup.add(brickMesh);

  // --- White river-rock bed at the front-left corner around the liriope (IMG_3781) ---
  const rockBedX0 = -SHED.halfW - 0.95;
  const rockBedX1 = SHED.brickMinX - 0.01;
  const rockBedZ0 = SHED.halfD - 0.55;
  const rockBedZ1 = SHED.halfD + 0.62;
  const rockBase = new THREE.Mesh(
    new THREE.BoxGeometry(rockBedX1 - rockBedX0, 0.02, rockBedZ1 - rockBedZ0),
    new THREE.MeshStandardMaterial({ color: 0x9a948a, roughness: 1 })
  );
  rockBase.position.set((rockBedX0 + rockBedX1) * 0.5, 0.0, (rockBedZ0 + rockBedZ1) * 0.5);
  rockBase.receiveShadow = true;
  foundationGroup.add(rockBase);

  // Brown landscape-timber edging in front of the rock bed
  const edging = new THREE.Mesh(
    new THREE.BoxGeometry(rockBedX1 - rockBedX0 + 0.04, 0.07, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x5a4130, roughness: 0.85 })
  );
  edging.position.set((rockBedX0 + rockBedX1) * 0.5, 0.025, rockBedZ1 + 0.02);
  edging.castShadow = true;
  edging.receiveShadow = true;
  foundationGroup.add(edging);

  const pebbleGeo = new THREE.IcosahedronGeometry(1, 1);
  const pebbleCount = 900;
  const pebbleMesh = new THREE.InstancedMesh(
    pebbleGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62 }),
    pebbleCount
  );
  {
    const m = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < pebbleCount; i++) {
      // Rock bed in front of the corner plus a narrow drip strip along the left wall
      let px: number;
      let pz: number;
      if (i < pebbleCount * 0.72) {
        px = rockBedX0 + brng() * (rockBedX1 - rockBedX0);
        pz = rockBedZ0 + brng() * (rockBedZ1 - rockBedZ0);
      } else {
        px = -SHED.halfW - 0.05 - brng() * 0.3;
        pz = -SHED.halfD + brng() * (SHED.depth - 0.5);
      }
      const s = 0.012 + Math.pow(brng(), 2) * 0.022;
      m.position.set(px, s * 0.45, pz);
      m.rotation.set(brng() * 6.28, brng() * 6.28, brng() * 6.28);
      m.scale.set(s * (1 + brng() * 0.5), s * 0.62, s * (0.8 + brng() * 0.4));
      m.updateMatrix();
      pebbleMesh.setMatrixAt(i, m.matrix);
      const v = 0.72 + brng() * 0.22;
      c.setRGB(v, v * (0.97 + brng() * 0.03), v * (0.92 + brng() * 0.06));
      pebbleMesh.setColorAt(i, c);
    }
    pebbleMesh.instanceMatrix.needsUpdate = true;
    if (pebbleMesh.instanceColor) pebbleMesh.instanceColor.needsUpdate = true;
  }
  pebbleMesh.castShadow = true;
  pebbleMesh.receiveShadow = true;
  foundationGroup.add(pebbleMesh);

  // Cinderblock piers (4 across × 3 deep), visible in the dark gap under the skirt
  const pierXs = [-SHED.halfW + 0.26, -0.72, 0.72, SHED.halfW - 0.26];
  const pierZs = [-SHED.halfD + 0.26, 0, SHED.halfD - 0.22];
  const pierGeo = new THREE.BoxGeometry(0.4, SHED.wallBaseY - 0.005, 0.2);
  for (const px of pierXs) {
    for (const pz of pierZs) {
      const pier = new THREE.Mesh(pierGeo, cinderMat);
      pier.position.set(px, (SHED.wallBaseY - 0.005) * 0.5 + 0.004, pz);
      pier.castShadow = true;
      pier.receiveShadow = true;
      foundationGroup.add(pier);
    }
  }

  // Pressure-treated floor skids / rim beams resting on the piers (set back behind the skirt).
  // Its top and bottom stay 1 cm clear of the floor, the door sill and the walls' bottom faces:
  // coplanar faces z-fought along the threshold while the doors were open.
  const subframeY0 = SHED.wallBaseY + 0.01;
  const subframeY1 = SHED.floorTopY - 0.01;
  const floorSubframe = new THREE.Mesh(
    new THREE.BoxGeometry(SHED.width - 0.1, subframeY1 - subframeY0, SHED.depth - 0.1),
    treatedWoodMat
  );
  floorSubframe.position.set(0, (subframeY0 + subframeY1) * 0.5, 0);
  floorSubframe.castShadow = true;
  floorSubframe.receiveShadow = true;
  foundationGroup.add(floorSubframe);

  // Two painted gray box steps under the right door leaf (IMG_3781.heic): closed
  // risers, tread boards with a small nosing; the lower box is a touch wider and
  // extends further right, exactly like the photo.
  const stepsGroup = new THREE.Group();
  const sW = SHED.steps.width;
  const tD = SHED.steps.treadDepth;
  const stepZBack = SHED.halfD + 0.03;
  const treadT = 0.03;
  const nosing = 0.022;

  function addStepBox(cx: number, w: number, zBack: number, depth: number, topY: number): void {
    const boxH = topY - treadT - SHED.brickTopY;
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, boxH, depth), stepGrayMat);
    box.position.set(cx, SHED.brickTopY + boxH * 0.5, zBack + depth * 0.5);
    stepsGroup.add(box);
    const tread = new THREE.Mesh(
      new RoundedBoxGeometry(w + nosing * 2, treadT, depth + nosing, 2, 0.006),
      stepTreadMat
    );
    tread.position.set(cx, topY - treadT * 0.5, zBack + (depth + nosing) * 0.5);
    stepsGroup.add(tread);
    // Shallow shadow-gap trim line where riser meets tread
    const reveal = new THREE.Mesh(new THREE.BoxGeometry(w - 0.01, 0.012, 0.006), stepRevealMat);
    reveal.position.set(cx, topY - treadT - 0.006, zBack + depth + 0.001);
    stepsGroup.add(reveal);
  }
  // Top step box spans the full depth back to the wall
  addStepBox(SHED.steps.centerX, sW, stepZBack, tD, SHED.steps.topY);
  // Lower step sits in front of it
  addStepBox(SHED.steps.centerX + 0.035, sW + 0.07, stepZBack + tD, tD * 0.92, SHED.steps.midY);

  setShadow(stepsGroup, true, true);
  foundationGroup.add(stepsGroup);
  group.add(foundationGroup);


  // =========================================================================
  // 2. STRUCTURAL WALLS + INTERIOR SHEETROCK + CLICK-LOCK VINYL FLOOR
  // =========================================================================
  const wallsGroup = new THREE.Group();
  wallsGroup.name = 'Walls';

  const wt = SHED.wallThickness;
  const innerHalfW = SHED.halfW - wt;
  const innerHalfD = SHED.halfD - wt;
  const gablePeakY = SHED.gablePeakY;

  // --- Front Wall (extruded shape with exact door, window & gable transom cutouts) ---
  const frontShape = new THREE.Shape();
  frontShape.moveTo(-SHED.halfW, SHED.wallBaseY);
  frontShape.lineTo(SHED.halfW, SHED.wallBaseY);
  frontShape.lineTo(SHED.halfW, SHED.wallTopY);
  frontShape.lineTo(0, gablePeakY);
  frontShape.lineTo(-SHED.halfW, SHED.wallTopY);
  frontShape.closePath();

  // Door hole
  const doorHole = new THREE.Path();
  doorHole.moveTo(SHED.door.leftX, SHED.door.bottomY);
  doorHole.lineTo(SHED.door.rightX, SHED.door.bottomY);
  doorHole.lineTo(SHED.door.rightX, SHED.door.topY);
  doorHole.lineTo(SHED.door.leftX, SHED.door.topY);
  doorHole.closePath();
  frontShape.holes.push(doorHole);

  // Double window hole
  const winHole = new THREE.Path();
  winHole.moveTo(SHED.window.leftX, SHED.window.bottomY);
  winHole.lineTo(SHED.window.rightX, SHED.window.bottomY);
  winHole.lineTo(SHED.window.rightX, SHED.window.topY);
  winHole.lineTo(SHED.window.leftX, SHED.window.topY);
  winHole.closePath();
  frontShape.holes.push(winHole);

  // Triangular gable transom hole
  const gw = SHED.gableWindow;
  const gwPeakY = gw.baseY + gw.innerHalfW * SHED.roofPitch;
  const gableHole = new THREE.Path();
  gableHole.moveTo(-gw.innerHalfW, gw.baseY);
  gableHole.lineTo(gw.innerHalfW, gw.baseY);
  gableHole.lineTo(0, gwPeakY);
  gableHole.closePath();
  frontShape.holes.push(gableHole);

  const frontWallGeo = new THREE.ExtrudeGeometry(frontShape, {
    depth: wt,
    bevelEnabled: false,
  });
  const frontWallMesh = new THREE.Mesh(frontWallGeo, [sidingMat, trimWhiteMat]);
  frontWallMesh.position.z = SHED.halfD - wt;
  frontWallMesh.castShadow = true;
  frontWallMesh.receiveShadow = true;
  wallsGroup.add(frontWallMesh);

  // Interior painted sheetrock overlay on front wall (up to wallTopY + gable framing)
  const frontSheetrockShape = new THREE.Shape();
  frontSheetrockShape.moveTo(-innerHalfW, SHED.floorTopY);
  frontSheetrockShape.lineTo(innerHalfW, SHED.floorTopY);
  frontSheetrockShape.lineTo(innerHalfW, SHED.wallTopY);
  frontSheetrockShape.lineTo(0, gablePeakY - 0.05);
  frontSheetrockShape.lineTo(-innerHalfW, SHED.wallTopY);
  frontSheetrockShape.closePath();
  frontSheetrockShape.holes.push(doorHole, winHole, gableHole);

  const frontSheetrock = new THREE.Mesh(
    new THREE.ShapeGeometry(frontSheetrockShape),
    sheetrockMat
  );
  // Rotate/orient to face -Z (into the room)
  frontSheetrock.position.z = innerHalfD - 0.002;
  frontSheetrock.rotation.y = Math.PI;
  // Flip X back via scale so holes stay aligned on X!
  frontSheetrock.scale.x = -1;
  frontSheetrock.material = sheetrockMat.clone();
  frontSheetrock.material.side = THREE.DoubleSide;
  frontSheetrock.receiveShadow = true;
  wallsGroup.add(frontSheetrock);

  // --- Back Wall (solid + gable triangle) ---
  const backShape = new THREE.Shape();
  backShape.moveTo(-SHED.halfW, SHED.wallBaseY);
  backShape.lineTo(SHED.halfW, SHED.wallBaseY);
  backShape.lineTo(SHED.halfW, SHED.wallTopY);
  backShape.lineTo(0, gablePeakY);
  backShape.lineTo(-SHED.halfW, SHED.wallTopY);
  backShape.closePath();

  const backWall = new THREE.Mesh(
    new THREE.ExtrudeGeometry(backShape, { depth: wt, bevelEnabled: false }),
    sidingMat
  );
  backWall.position.z = -SHED.halfD;
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  wallsGroup.add(backWall);

  // Back interior sheetrock
  const backSheetrockShape = new THREE.Shape();
  backSheetrockShape.moveTo(-innerHalfW, SHED.floorTopY);
  backSheetrockShape.lineTo(innerHalfW, SHED.floorTopY);
  backSheetrockShape.lineTo(innerHalfW, SHED.wallTopY);
  backSheetrockShape.lineTo(0, gablePeakY - 0.05);
  backSheetrockShape.lineTo(-innerHalfW, SHED.wallTopY);
  backSheetrockShape.closePath();
  const backSheetrock = new THREE.Mesh(
    new THREE.ShapeGeometry(backSheetrockShape),
    sheetrockMat
  );
  backSheetrock.position.z = -innerHalfD + 0.002;
  backSheetrock.receiveShadow = true;
  wallsGroup.add(backSheetrock);

  // --- Left & Right Side Walls ---
  const sideWallH = SHED.wallTopY - SHED.wallBaseY;
  const sideWallCoreGeo = new THREE.BoxGeometry(wt, sideWallH, SHED.depth - wt * 2);

  const leftWall = new THREE.Mesh(sideWallCoreGeo, sidingMat);
  leftWall.position.set(-SHED.halfW + wt * 0.5, SHED.wallBaseY + sideWallH * 0.5, 0);
  leftWall.castShadow = true;
  leftWall.receiveShadow = true;
  wallsGroup.add(leftWall);

  const rightWall = new THREE.Mesh(sideWallCoreGeo, sidingMat);
  rightWall.position.set(SHED.halfW - wt * 0.5, SHED.wallBaseY + sideWallH * 0.5, 0);
  rightWall.castShadow = true;
  rightWall.receiveShadow = true;
  wallsGroup.add(rightWall);

  // Interior sheetrock on left & right walls
  const innerWallH = SHED.wallTopY - SHED.floorTopY;
  const sideSheetrockGeo = new THREE.PlaneGeometry(SHED.depth - wt * 2, innerWallH);

  const leftSheetrock = new THREE.Mesh(sideSheetrockGeo, sheetrockMat);
  leftSheetrock.position.set(-innerHalfW + 0.002, SHED.floorTopY + innerWallH * 0.5, 0);
  leftSheetrock.rotation.y = Math.PI / 2;
  leftSheetrock.receiveShadow = true;
  wallsGroup.add(leftSheetrock);

  const rightSheetrock = new THREE.Mesh(sideSheetrockGeo, sheetrockMat);
  rightSheetrock.position.set(innerHalfW - 0.002, SHED.floorTopY + innerWallH * 0.5, 0);
  rightSheetrock.rotation.y = -Math.PI / 2;
  rightSheetrock.receiveShadow = true;
  wallsGroup.add(rightSheetrock);

  // --- Exterior Weatherproof White Electrical Outlet Box on Left Wall (IMG_3781.heic) ---
  const extBoxGroup = new THREE.Group();
  const extBox = new RoundedBoxGeometry(0.05, 0.13, 0.085, 2, 0.008);
  extBoxGroup.add(new THREE.Mesh(extBox, trimWhiteMat));
  // Hinged weatherproof while-in-use cover lip
  const extLid = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.11, 0.07), trimWhiteMat);
  extLid.position.set(-0.03, 0.005, 0);
  extBoxGroup.add(extLid);
  extBoxGroup.position.set(-SHED.halfW - 0.04, 1.2, SHED.halfD - 0.24);
  setShadow(extBoxGroup, true, true);
  wallsGroup.add(extBoxGroup);

  group.add(wallsGroup);

  // =========================================================================
  // 3. REAL 3D BEVELED HORIZONTAL LAP SIDING COURSES ON ALL 4 SIDES
  // =========================================================================
  const sidingGroup = new THREE.Group();
  sidingGroup.name = 'LapSiding';

  const courseH = SHED.sidingCourseH;
  const boardH = courseH + 0.016;
  const boardThick = 0.014;
  const lapTilt = -0.075; // bottom edge kicks outward for crisp shadow lines
  const cornerTrimW = 0.1;
  const sidingStartY = SHED.wallBaseY + SHED.skirtH;
  const soffitDrop = 0.05; // rake soffit underside sits this far below the roof line

  // Helper to create a cleanly mitered horizontal lap-siding trapezoid plank
  function addMiteredLapPlank(
    xBotL: number,
    xBotR: number,
    xTopL: number,
    xTopR: number,
    yCenter: number,
    zCenter: number,
    isBack: boolean
  ): void {
    const halfH = boardH * 0.5;
    if (xBotR - xBotL < 0.015 && xTopR - xTopL < 0.015) return;
    const shape = new THREE.Shape();
    shape.moveTo(xBotL, -halfH);
    shape.lineTo(xBotR, -halfH);
    shape.lineTo(xTopR, halfH);
    shape.lineTo(xTopL, halfH);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: boardThick, bevelEnabled: false });
    geo.translate(0, 0, -boardThick * 0.5);
    // World-meter UVs so the fiber-cement grain tiles consistently across mitered boards
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) * 0.5, (pos.getY(i) + halfH) / boardH);
    }
    uv.needsUpdate = true;

    const mesh = new THREE.Mesh(geo, sidingMat);
    mesh.position.set(0, yCenter, zCenter);
    mesh.rotation.x = isBack ? -lapTilt : lapTilt;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    sidingGroup.add(mesh);
  }

  const maxWallX = SHED.halfW - cornerTrimW * 0.5;
  const maxSpanAtY = (yy: number): number =>
    Math.max(0, Math.min(maxWallX, (gablePeakY - soffitDrop - yy) / SHED.roofPitch));

  const frontZ = SHED.halfD + boardThick * 0.45;
  const backZ = -SHED.halfD - boardThick * 0.45;

  for (let y = sidingStartY + boardH * 0.5 - 0.008; y < gablePeakY - 0.06; y += courseH) {
    const yBot = y - boardH * 0.5;
    const yTop = y + boardH * 0.5;
    const spanBot = maxSpanAtY(yBot);
    const spanTop = maxSpanAtY(yTop);
    if (spanBot <= 0.04) continue;
    const mitered = yTop > SHED.wallTopY - soffitDrop - 0.02;

    // --- Back facade: full gable of lap siding ---
    addMiteredLapPlank(-spanBot, spanBot, -spanTop, spanTop, y, backZ, true);

    // --- Front facade: siding only runs up to the white frieze band; above it
    // is the white pediment with the recessed triangular transom (IMG_3781). ---
    if (yBot > SHED.frieze.bottomY - 0.01) continue;

    let frontSegs: Interval[] = [{ a: -spanBot, b: spanBot }];
    if (yTop > SHED.door.bottomY && yBot < SHED.door.topY + 0.04) {
      frontSegs = subtractInterval(frontSegs, SHED.door.leftX - 0.02, SHED.door.rightX + 0.02);
    }
    if (yTop > SHED.window.bottomY - 0.06 && yBot < SHED.window.topY + 0.04) {
      frontSegs = subtractInterval(frontSegs, SHED.window.leftX - 0.02, SHED.window.rightX + 0.02);
    }

    for (const seg of frontSegs) {
      if (mitered) {
        const l = seg.a <= -spanBot + 0.001;
        const r = seg.b >= spanBot - 0.001;
        addMiteredLapPlank(
          seg.a,
          seg.b,
          l ? -spanTop : seg.a,
          r ? spanTop : seg.b,
          y,
          frontZ,
          false
        );
      } else {
        addMiteredLapPlank(seg.a, seg.b, seg.a, seg.b, y, frontZ, false);
      }
    }
  }

  // Left & Right side wall lap siding courses (up to the eave soffit)
  const sideSpan = SHED.depth - cornerTrimW * 1.2;
  const sideBoardGeo = new THREE.BoxGeometry(boardThick, boardH, sideSpan);
  for (
    let y = sidingStartY + boardH * 0.5 - 0.008;
    y < SHED.wallTopY - soffitDrop - 0.02;
    y += courseH
  ) {
    const leftPlank = new THREE.Mesh(sideBoardGeo, sidingMat);
    leftPlank.position.set(-SHED.halfW - boardThick * 0.45, y, 0);
    leftPlank.rotation.z = lapTilt;
    leftPlank.castShadow = true;
    leftPlank.receiveShadow = true;
    sidingGroup.add(leftPlank);

    const rightPlank = new THREE.Mesh(sideBoardGeo, sidingMat);
    rightPlank.position.set(SHED.halfW + boardThick * 0.45, y, 0);
    rightPlank.rotation.z = -lapTilt;
    rightPlank.castShadow = true;
    rightPlank.receiveShadow = true;
    sidingGroup.add(rightPlank);
  }

  group.add(sidingGroup);


  // =========================================================================
  // 4. CRISP WHITE CORNER BOARDS & WATER-TABLE SKIRT TRIM
  // =========================================================================
  const trimGroup = new THREE.Group();
  trimGroup.name = 'ExteriorTrim';

  const cornerBaseY = SHED.wallBaseY + SHED.skirtH - 0.005;
  const cornerH = SHED.wallTopY - soffitDrop - cornerBaseY;
  const cornerY = cornerBaseY + cornerH * 0.5;
  const cornerThick = 0.026;

  const corners: [number, number][] = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ];
  for (const [sx, sz] of corners) {
    // Front/back face of corner board
    const fbBoard = new THREE.Mesh(
      new THREE.BoxGeometry(cornerTrimW, cornerH, cornerThick),
      trimWhiteMat
    );
    fbBoard.position.set(
      sx * (SHED.halfW - cornerTrimW * 0.5 + 0.026),
      cornerY,
      sz * (SHED.halfD + cornerThick * 0.5 + 0.006)
    );
    trimGroup.add(fbBoard);

    // Side face of corner board
    const sideBoard = new THREE.Mesh(
      new THREE.BoxGeometry(cornerThick, cornerH, cornerTrimW),
      trimWhiteMat
    );
    sideBoard.position.set(
      sx * (SHED.halfW + cornerThick * 0.5 + 0.006),
      cornerY,
      sz * (SHED.halfD - cornerTrimW * 0.5 + 0.006)
    );
    trimGroup.add(sideBoard);
  }

  // Wide white skirt / water-table board wrapping the base (IMG_3781: ~0.11m tall)
  const skirtT = 0.03;
  const skirtY = SHED.wallBaseY + SHED.skirtH * 0.5;
  const skirtFB = new THREE.Mesh(
    new THREE.BoxGeometry(SHED.width + skirtT * 2 + 0.02, SHED.skirtH, skirtT),
    trimWhiteMat
  );
  skirtFB.position.set(0, skirtY, SHED.halfD + skirtT * 0.5 + 0.004);
  trimGroup.add(skirtFB);

  const skirtBack = skirtFB.clone();
  skirtBack.position.z = -SHED.halfD - skirtT * 0.5 - 0.004;
  trimGroup.add(skirtBack);

  const skirtSideGeo = new THREE.BoxGeometry(skirtT, SHED.skirtH, SHED.depth + 0.02);
  const skirtLeft = new THREE.Mesh(skirtSideGeo, trimWhiteMat);
  skirtLeft.position.set(-SHED.halfW - skirtT * 0.5 - 0.004, skirtY, 0);
  trimGroup.add(skirtLeft);
  const skirtRight = new THREE.Mesh(skirtSideGeo, trimWhiteMat);
  skirtRight.position.set(SHED.halfW + skirtT * 0.5 + 0.004, skirtY, 0);
  trimGroup.add(skirtRight);

  // Horizontal white frieze band across the front gable + drip cap (IMG_3781)
  function addMiteredTrimBand(y0: number, y1: number, zFront: number, depth: number): void {
    const span0 = Math.min(SHED.halfW + 0.03, (gablePeakY - soffitDrop - y0) / SHED.roofPitch);
    const span1 = Math.min(SHED.halfW + 0.03, (gablePeakY - soffitDrop - y1) / SHED.roofPitch);
    const shape = new THREE.Shape();
    shape.moveTo(-span0, y0);
    shape.lineTo(span0, y0);
    shape.lineTo(span1, y1);
    shape.lineTo(-span1, y1);
    shape.closePath();
    const band = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }),
      trimWhiteMat
    );
    band.position.z = zFront - depth;
    trimGroup.add(band);
  }
  addMiteredTrimBand(SHED.frieze.bottomY, SHED.frieze.topY, SHED.halfD + 0.034, 0.034);
  addMiteredTrimBand(SHED.frieze.topY - 0.022, SHED.frieze.topY, SHED.halfD + 0.05, 0.05);
  setShadow(trimGroup, true, true);
  group.add(trimGroup);

  // =========================================================================
  // 5. INTERACTIVE DOUBLE CRAFTSMAN DOORS (IMG_3781.heic)
  // =========================================================================
  const doorSystemGroup = new THREE.Group();
  doorSystemGroup.name = 'DoubleDoors';
  const doorHitTargets: THREE.Object3D[] = [];

  const d = SHED.door;
  const casingD = 0.036;

  // Exterior white door casing + projecting head cap (IMG_3781.heic)
  const doorLeftCasing = new THREE.Mesh(
    new THREE.BoxGeometry(d.casingW, d.height + d.casingW, casingD),
    trimWhiteMat
  );
  doorLeftCasing.position.set(
    d.leftX - d.casingW * 0.5,
    d.bottomY + (d.height + d.casingW) * 0.5,
    SHED.halfD + casingD * 0.5
  );
  doorSystemGroup.add(doorLeftCasing);

  const doorRightCasing = doorLeftCasing.clone();
  doorRightCasing.position.x = d.rightX + d.casingW * 0.5;
  doorSystemGroup.add(doorRightCasing);

  const doorTopCasing = new THREE.Mesh(
    new THREE.BoxGeometry(d.width + d.casingW * 2, d.casingW + 0.02, casingD),
    trimWhiteMat
  );
  doorTopCasing.position.set(d.centerX, d.topY + (d.casingW + 0.02) * 0.5, SHED.halfD + casingD * 0.5);
  doorSystemGroup.add(doorTopCasing);

  // Cove fillet + projecting head cap with overhanging ends
  const doorFillet = new THREE.Mesh(
    new THREE.BoxGeometry(d.width + d.casingW * 2 + 0.02, 0.018, casingD + 0.012),
    trimWhiteMat
  );
  doorFillet.position.set(d.centerX, d.topY + d.casingW + 0.029, SHED.halfD + (casingD + 0.012) * 0.5);
  doorSystemGroup.add(doorFillet);
  const doorCrown = new THREE.Mesh(
    new RoundedBoxGeometry(d.width + d.casingW * 2 + 0.06, 0.03, casingD + 0.03, 2, 0.004),
    trimWhiteMat
  );
  doorCrown.position.set(d.centerX, d.topY + d.casingW + 0.052, SHED.halfD + (casingD + 0.03) * 0.5);
  doorSystemGroup.add(doorCrown);

  // White sill board between the skirt and the door threshold. It runs from the wall's inner
  // face (where the plank floor ends) out past the casings, and its top stands 2 mm proud of the
  // floor so it never shares a plane with the floor or the door opening's bottom face.
  const sillY0 = SHED.wallBaseY + SHED.skirtH;
  const sillTopY = d.bottomY + 0.004;
  const sillZ0 = innerHalfD;
  const sillZ1 = SHED.halfD + 0.045;
  const doorSill = new THREE.Mesh(
    new THREE.BoxGeometry(d.width + d.casingW * 2, sillTopY - sillY0, sillZ1 - sillZ0),
    trimWhiteMat
  );
  doorSill.position.set(d.centerX, (sillY0 + sillTopY) * 0.5, (sillZ0 + sillZ1) * 0.5);
  doorSystemGroup.add(doorSill);

  // Interior white door casing
  const intDoorLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.085, d.height + 0.085, 0.02),
    trimWhiteMat
  );
  intDoorLeft.position.set(d.leftX - 0.042, d.bottomY + (d.height + 0.085) * 0.5, innerHalfD - 0.01);
  doorSystemGroup.add(intDoorLeft);
  const intDoorRight = intDoorLeft.clone();
  intDoorRight.position.x = d.rightX + 0.042;
  doorSystemGroup.add(intDoorRight);
  const intDoorTop = new THREE.Mesh(
    new THREE.BoxGeometry(d.width + 0.17, 0.085, 0.02),
    trimWhiteMat
  );
  intDoorTop.position.set(d.centerX, d.topY + 0.042, innerHalfD - 0.01);
  doorSystemGroup.add(intDoorTop);

  function rectPath(x0: number, y0: number, x1: number, y1: number, asShape = false): THREE.Path {
    const p = asShape ? new THREE.Shape() : new THREE.Path();
    const ax = Math.min(x0, x1);
    const bx = Math.max(x0, x1);
    const ay = Math.min(y0, y1);
    const by = Math.max(y0, y1);
    p.moveTo(ax, ay);
    p.lineTo(bx, ay);
    p.lineTo(bx, by);
    p.lineTo(ax, by);
    p.closePath();
    return p;
  }

  // One craftsman door leaf, measured off IMG_3781: a 3-lite top window and TWO
  // tall recessed vertical panels. Built as a core slab plus beveled stile/rail
  // face frames, so the panels are genuinely recessed and catch real AO/shadow.
  function buildDoorLeaf(isRight: boolean): THREE.Group {
    const leafPivot = new THREE.Group();
    const leafW = d.width * 0.5 - 0.004;
    const leafH = d.height - 0.012;
    const leafT = 0.045;
    const faceT = 0.011;
    const dir = isRight ? -1 : 1; // leaf extends along +X for left door, -X for right door
    const X = (x: number): number => dir * x;

    const leafBody = new THREE.Group();

    // Lite (glass) opening
    const winW = leafW * 0.59;
    const winH = 0.35;
    const winTop = leafH - 0.13;
    const winBot = winTop - winH;
    const winX0 = (leafW - winW) * 0.5;
    const winX1 = winX0 + winW;

    // Two vertical panels
    const outerM = 0.14;
    const innerM = 0.125;
    const centerStile = 0.105;
    const panelW = (leafW - outerM - innerM - centerStile) * 0.5;
    const panelTop = leafH - 0.62;
    const panelBot = 0.21;
    const panels: [number, number][] = [
      [outerM, outerM + panelW],
      [outerM + panelW + centerStile, outerM + panelW * 2 + centerStile],
    ];

    // Core slab with the lite cut out
    const coreShape = rectPath(0, 0, X(leafW), leafH, true) as THREE.Shape;
    coreShape.holes.push(rectPath(X(winX0), winBot, X(winX1), winTop));
    const core = new THREE.Mesh(
      new THREE.ExtrudeGeometry(coreShape, { depth: leafT - faceT * 2, bevelEnabled: false }),
      doorMat
    );
    core.position.z = -(leafT - faceT * 2) * 0.5;
    leafBody.add(core);

    // Beveled stile & rail face frames (front & back) around the panels and lite
    const faceShape = rectPath(0, 0, X(leafW), leafH, true) as THREE.Shape;
    faceShape.holes.push(rectPath(X(winX0), winBot, X(winX1), winTop));
    for (const [p0, p1] of panels) {
      faceShape.holes.push(rectPath(X(p0), panelBot, X(p1), panelTop));
    }
    const faceGeo = new THREE.ExtrudeGeometry(faceShape, {
      depth: faceT - 0.004,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    for (const sideZ of [1, -1]) {
      const face = new THREE.Mesh(faceGeo, doorMat);
      // ExtrudeGeometry bevels both front and back caps symmetrically, so translating
      // without negative scaling keeps outward normals and triangle winding intact.
      face.position.z = sideZ > 0 ? leafT * 0.5 - faceT : -leafT * 0.5 + 0.004;
      leafBody.add(face);
    }

    // Thin applied sticking molding framing each panel (crisp highlight edge)
    for (const [p0, p1] of panels) {
      const mShape = rectPath(X(p0), panelBot, X(p1), panelTop, true) as THREE.Shape;
      mShape.holes.push(rectPath(X(p0 + 0.016), panelBot + 0.016, X(p1 - 0.016), panelTop - 0.016));
      const mGeo = new THREE.ExtrudeGeometry(mShape, {
        depth: 0.002,
        bevelEnabled: true,
        bevelThickness: 0.003,
        bevelSize: 0.004,
        bevelSegments: 2,
      });
      for (const sideZ of [1, -1]) {
        const m = new THREE.Mesh(mGeo, doorMat);
        m.position.z = sideZ * (leafT * 0.5 - faceT - 0.001) - (sideZ < 0 ? 0.002 : 0);
        leafBody.add(m);
      }
    }

    // Lite: glass, two muntins (3 lites) and a glazing bead frame on both sides
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), glassMat);
    glass.position.set(X(winX0 + winW * 0.5), winBot + winH * 0.5, 0);
    leafBody.add(glass);
    for (const k of [1, 2]) {
      const muntin = new THREE.Mesh(new THREE.BoxGeometry(0.018, winH, 0.022), doorMat);
      muntin.position.set(X(winX0 + (winW * k) / 3), winBot + winH * 0.5, 0);
      leafBody.add(muntin);
    }
    const beadShape = rectPath(X(winX0), winBot, X(winX1), winTop, true) as THREE.Shape;
    beadShape.holes.push(rectPath(X(winX0 + 0.016), winBot + 0.016, X(winX1 - 0.016), winTop - 0.016));
    const beadGeo = new THREE.ExtrudeGeometry(beadShape, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.003,
      bevelSegments: 1,
    });
    for (const sideZ of [1, -1]) {
      const bead = new THREE.Mesh(beadGeo, doorMat);
      bead.position.z = sideZ > 0 ? 0.002 : -0.014;
      leafBody.add(bead);
    }

    // 3 exterior butt hinges on the outer (hinge) edge (IMG_3781)
    for (const hy of [0.24, leafH * 0.5, leafH - 0.24]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.09, 12), chromeMat);
      barrel.position.set(X(-0.004), hy, leafT * 0.5 + 0.004);
      leafBody.add(barrel);
      for (const cap of [-1, 1]) {
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 6), chromeMat);
        tip.position.set(X(-0.004), hy + cap * 0.045, leafT * 0.5 + 0.004);
        leafBody.add(tip);
      }
    }

    // Center astragal (flat T-strip) on the left/inactive leaf
    if (!isRight) {
      const astragal = new THREE.Mesh(
        new RoundedBoxGeometry(0.036, leafH, 0.012, 2, 0.003),
        doorMat
      );
      astragal.position.set(leafW + 0.006, leafH * 0.5, leafT * 0.5 + 0.006);
      leafBody.add(astragal);
    }

    // Active (right) leaf hardware: satin-nickel lever + keypad deadbolt (IMG_3781)
    if (isRight) {
      const handleX = X(leafW - 0.065);
      const handleY = leafH * 0.45;
      for (const sideZ of [1, -1]) {
        const zs = (v: number): number => sideZ * (leafT * 0.5 + v);
        const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.032, 0.012, 24), chromeMat);
        rose.rotation.x = Math.PI / 2;
        rose.position.set(handleX, handleY, zs(0.006));
        leafBody.add(rose);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.05, 14), chromeMat);
        stem.rotation.x = Math.PI / 2;
        stem.position.set(handleX, handleY, zs(0.03));
        leafBody.add(stem);
        // Lever curves toward the hinge side (outward from the astragal)
        const lever = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.02, 0.016, 2, 0.006), chromeMat);
        lever.position.set(handleX + 0.05, handleY - 0.004, zs(0.052));
        lever.rotation.z = -0.05;
        leafBody.add(lever);
      }

      // Electronic keypad deadbolt
      const kpY = leafH * 0.53;
      const keypadBack = new THREE.Mesh(new RoundedBoxGeometry(0.068, 0.13, 0.022, 3, 0.01), chromeMat);
      keypadBack.position.set(handleX, kpY, leafT * 0.5 + 0.011);
      leafBody.add(keypadBack);
      const keypadFace = new THREE.Mesh(
        new RoundedBoxGeometry(0.046, 0.07, 0.006, 2, 0.004),
        darkMetalMat
      );
      keypadFace.position.set(handleX, kpY + 0.012, leafT * 0.5 + 0.023);
      leafBody.add(keypadFace);
      const keyGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.004, 10);
      keyGeo.rotateX(Math.PI / 2);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 2; c++) {
          const key = new THREE.Mesh(keyGeo, chromeMat);
          key.position.set(handleX + (c - 0.5) * 0.017, kpY + 0.034 - r * 0.02, leafT * 0.5 + 0.027);
          leafBody.add(key);
        }
      }
      const thumbRose = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.014, 18), chromeMat);
      thumbRose.rotation.x = Math.PI / 2;
      thumbRose.position.set(handleX, kpY, -leafT * 0.5 - 0.007);
      leafBody.add(thumbRose);
    }

    setShadow(leafBody, true, true);
    leafBody.traverse((c) => {
      c.userData.interactive = 'door';
    });

    leafPivot.add(leafBody);
    return leafPivot;
  }

  const leftDoorPivot = buildDoorLeaf(false);
  leftDoorPivot.position.set(d.leftX + 0.004, d.bottomY + 0.006, SHED.halfD - 0.03);
  doorSystemGroup.add(leftDoorPivot);

  const rightDoorPivot = buildDoorLeaf(true);
  rightDoorPivot.position.set(d.rightX - 0.004, d.bottomY + 0.006, SHED.halfD - 0.03);
  doorSystemGroup.add(rightDoorPivot);

  setShadow(doorSystemGroup, true, true);
  group.add(doorSystemGroup);


  // =========================================================================
  // 6. DOUBLE 1-OVER-1 FRONT WINDOW (IMG_3781.heic)
  // =========================================================================
  const windowGroup = new THREE.Group();
  windowGroup.name = 'DoubleWindow';
  const w = SHED.window;

  // Exterior white casing + crown cap + projecting bottom sill
  const winLeftCas = new THREE.Mesh(
    new THREE.BoxGeometry(w.casingW, w.height + w.casingW, casingD),
    trimWhiteMat
  );
  winLeftCas.position.set(
    w.leftX - w.casingW * 0.5,
    w.bottomY + (w.height + w.casingW) * 0.5,
    SHED.halfD + casingD * 0.5
  );
  windowGroup.add(winLeftCas);

  const winRightCas = winLeftCas.clone();
  winRightCas.position.x = w.rightX + w.casingW * 0.5;
  windowGroup.add(winRightCas);

  const winTopCas = new THREE.Mesh(
    new THREE.BoxGeometry(w.width + w.casingW * 2, w.casingW, casingD),
    trimWhiteMat
  );
  winTopCas.position.set(w.centerX, w.topY + w.casingW * 0.5, SHED.halfD + casingD * 0.5);
  windowGroup.add(winTopCas);

  const winCrown = new THREE.Mesh(
    new THREE.BoxGeometry(w.width + w.casingW * 2 + 0.05, 0.026, casingD + 0.024),
    trimWhiteMat
  );
  winCrown.position.set(
    w.centerX,
    w.topY + w.casingW + 0.013,
    SHED.halfD + (casingD + 0.024) * 0.5
  );
  windowGroup.add(winCrown);

  // Projecting window sill & apron
  const winSill = new THREE.Mesh(
    new THREE.BoxGeometry(w.width + w.casingW * 2 + 0.04, 0.042, casingD + 0.048),
    trimWhiteMat
  );
  winSill.position.set(w.centerX, w.bottomY - 0.021, SHED.halfD + (casingD + 0.048) * 0.5 - 0.02);
  windowGroup.add(winSill);

  const winApron = new THREE.Mesh(
    new THREE.BoxGeometry(w.width + w.casingW * 2 - 0.02, 0.055, casingD * 0.8),
    trimWhiteMat
  );
  winApron.position.set(w.centerX, w.bottomY - 0.068, SHED.halfD + casingD * 0.4);
  windowGroup.add(winApron);

  // Center mullion dividing the two side-by-side windows
  const mullionW = 0.075;
  const centerMullion = new THREE.Mesh(
    new THREE.BoxGeometry(mullionW, w.height, wt + 0.02),
    trimWhiteMat
  );
  centerMullion.position.set(w.centerX, w.bottomY + w.height * 0.5, SHED.halfD - wt * 0.5 + 0.01);
  windowGroup.add(centerMullion);

  // Build each 1-over-1 double-hung window unit (slightly offset upper & lower sashes!)
  const singleWinW = (w.width - mullionW) * 0.5;
  const sashFrameT = 0.048;
  const sashDepth = 0.032;

  for (const side of [-1, 1]) {
    const ucx = w.centerX + side * (mullionW * 0.5 + singleWinW * 0.5);
    const halfH = w.height * 0.5;

    // Upper sash (slightly further outward in Z)
    const upperZ = SHED.halfD - 0.032;
    const upperY = w.bottomY + halfH * 1.5;
    // Lower sash (slightly inward in Z)
    const lowerZ = SHED.halfD - 0.064;
    const lowerY = w.bottomY + halfH * 0.5;

    for (const [sy, sz] of [
      [upperY, upperZ],
      [lowerY, lowerZ],
    ]) {
      // Top & bottom sash rails
      const topR = new THREE.Mesh(new THREE.BoxGeometry(singleWinW, sashFrameT, sashDepth), trimWhiteMat);
      topR.position.set(ucx, sy + halfH * 0.5 - sashFrameT * 0.5, sz);
      windowGroup.add(topR);

      const botR = new THREE.Mesh(new THREE.BoxGeometry(singleWinW, sashFrameT, sashDepth), trimWhiteMat);
      botR.position.set(ucx, sy - halfH * 0.5 + sashFrameT * 0.5, sz);
      windowGroup.add(botR);

      // Left & right sash stiles
      const leftS = new THREE.Mesh(new THREE.BoxGeometry(sashFrameT, halfH, sashDepth), trimWhiteMat);
      leftS.position.set(ucx - singleWinW * 0.5 + sashFrameT * 0.5, sy, sz);
      windowGroup.add(leftS);

      const rightS = leftS.clone();
      rightS.position.x = ucx + singleWinW * 0.5 - sashFrameT * 0.5;
      windowGroup.add(rightS);

      // Glass pane
      const pane = new THREE.Mesh(
        new THREE.PlaneGeometry(singleWinW - sashFrameT * 1.6, halfH - sashFrameT * 1.6),
        glassMat
      );
      pane.position.set(ucx, sy, sz);
      windowGroup.add(pane);
    }

    // Small white sash lock latch at center meeting rail
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.018, 0.018), trimWhiteMat);
    latch.position.set(ucx, w.bottomY + halfH + 0.012, lowerZ - 0.018);
    windowGroup.add(latch);
  }

  // Interior white window trim casing
  const intWinTrimW = 0.08;
  const intWinTop = new THREE.Mesh(
    new THREE.BoxGeometry(w.width + intWinTrimW * 2, intWinTrimW, 0.02),
    trimWhiteMat
  );
  intWinTop.position.set(w.centerX, w.topY + intWinTrimW * 0.5, innerHalfD - 0.01);
  windowGroup.add(intWinTop);
  const intWinBot = intWinTop.clone();
  intWinBot.position.y = w.bottomY - intWinTrimW * 0.5;
  windowGroup.add(intWinBot);
  const intWinL = new THREE.Mesh(
    new THREE.BoxGeometry(intWinTrimW, w.height, 0.02),
    trimWhiteMat
  );
  intWinL.position.set(w.leftX - intWinTrimW * 0.5, w.bottomY + w.height * 0.5, innerHalfD - 0.01);
  windowGroup.add(intWinL);
  const intWinR = intWinL.clone();
  intWinR.position.x = w.rightX + intWinTrimW * 0.5;
  windowGroup.add(intWinR);

  setShadow(windowGroup, true, true);
  group.add(windowGroup);

  // =========================================================================
  // 7. TRIANGULAR 3-PANE GABLE TRANSOM WINDOW (IMG_3781.heic & IMG_0579)
  // =========================================================================
  const gableWinGroup = new THREE.Group();
  gableWinGroup.name = 'GableTransomWindow';

  // The front gable above the frieze band is a flat white pediment (IMG_3781):
  // a rake-parallel white border, a recessed triangular field, and the raised
  // white triangular window frame with 3 panes sitting right on the band.
  const pitch = SHED.roofPitch;
  const pedBaseY = SHED.frieze.topY;
  const pedApexY = gablePeakY - soffitDrop;
  const pedHalfW = (pedApexY - pedBaseY) / pitch;
  const recessHalf = gw.recessHalfW;

  const triPath = (halfW: number, baseY: number, asShape = false): THREE.Path => {
    const p = asShape ? new THREE.Shape() : new THREE.Path();
    p.moveTo(-halfW, baseY);
    p.lineTo(halfW, baseY);
    p.lineTo(0, baseY + halfW * pitch);
    p.closePath();
    return p;
  };

  // 1. Pediment border board (flush with the frieze face)
  // (chevron polygon: a hole sharing the outer base edge would be degenerate)
  const pedShape = new THREE.Shape();
  pedShape.moveTo(-pedHalfW, pedBaseY);
  pedShape.lineTo(-recessHalf, pedBaseY);
  pedShape.lineTo(0, pedBaseY + recessHalf * pitch);
  pedShape.lineTo(recessHalf, pedBaseY);
  pedShape.lineTo(pedHalfW, pedBaseY);
  pedShape.lineTo(0, pedApexY);
  pedShape.closePath();
  const pedDepth = 0.034;
  const pediment = new THREE.Mesh(
    new THREE.ExtrudeGeometry(pedShape, { depth: pedDepth, bevelEnabled: false }),
    trimWhiteMat
  );
  pediment.position.z = SHED.halfD;
  pediment.name = 'Pediment';
  gableWinGroup.add(pediment);

  // 2. Recessed field panel with the transom opening cut out
  // Uniform-width frame: offset every edge of the opening outward by frameW
  // (the old formula put the outer apex exactly on the hole apex, which made the
  // triangulation degenerate and filled the transom opening solid white).
  const frameOuterBase = gw.baseY - gw.frameW * 0.6;
  const frameOuterApex = gwPeakY + gw.frameW / Math.cos(Math.atan(pitch));
  const frameOuterHalf = (frameOuterApex - frameOuterBase) / pitch;
  const fieldShape = triPath(recessHalf, pedBaseY, true) as THREE.Shape;
  fieldShape.holes.push(triPath(gw.innerHalfW, gw.baseY));
  const field = new THREE.Mesh(
    new THREE.ExtrudeGeometry(fieldShape, { depth: 0.012, bevelEnabled: false }),
    trimWhiteMat
  );
  field.position.z = SHED.halfD;
  field.name = 'PedimentField';
  gableWinGroup.add(field);

  // 3. Raised white triangular window frame
  const frameShape = triPath(frameOuterHalf, frameOuterBase, true) as THREE.Shape;
  frameShape.holes.push(triPath(gw.innerHalfW, gw.baseY));
  const frameMesh = new THREE.Mesh(
    // (no bevel: three's bevel offsetting collapses this thin triangular ring and
    // re-fills the hole, which hid the transom glass entirely)
    new THREE.ExtrudeGeometry(frameShape, { depth: 0.024, bevelEnabled: false }),
    trimWhiteMat
  );
  frameMesh.position.z = SHED.halfD + 0.008;
  frameMesh.name = 'TransomFrame';
  gableWinGroup.add(frameMesh);

  // Glass
  const gableGlass = new THREE.Mesh(
    new THREE.ShapeGeometry(triPath(gw.innerHalfW, gw.baseY, true) as THREE.Shape),
    glassMat
  );
  gableGlass.position.z = SHED.halfD - 0.02;
  gableGlass.name = 'TransomGlass';
  gableWinGroup.add(gableGlass);

  // Two vertical white mullions -> 3 panes
  for (const mx of [-gw.mullionOffsetX, gw.mullionOffsetX]) {
    const mTopY = gwPeakY - Math.abs(mx) * pitch;
    const mH = mTopY - gw.baseY;
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.034, mH, 0.05), trimWhiteMat);
    mullion.position.set(mx, gw.baseY + mH * 0.5, SHED.halfD + 0.0);
    gableWinGroup.add(mullion);
  }

  // Interior exposed natural wood framing behind the triangular transom (visible through glass!)
  const interiorGableSill = new THREE.Mesh(
    new THREE.BoxGeometry(gw.innerHalfW * 2.1, 0.045, 0.085),
    rafterMat
  );
  interiorGableSill.position.set(0, gw.baseY - 0.024, innerHalfD - 0.045);
  gableWinGroup.add(interiorGableSill);

  setShadow(gableWinGroup, true, true);
  group.add(gableWinGroup);

  // =========================================================================
  // 8. STANDING-SEAM METAL ROOF, FASCIA, BEADBOARD SOFFITS & RECESSED LIGHTS
  // =========================================================================
  const roofGroup = new THREE.Group();
  roofGroup.name = 'Roof';

  const roofAngle = Math.atan(SHED.roofPitch); // ~22.5 deg
  const totalRoofZ = SHED.depth + SHED.frontOverhang + SHED.backOverhang;
  const roofCenterZ = (SHED.frontOverhang - SHED.backOverhang) * 0.5;
  const halfSpanX = SHED.halfW + SHED.sideOverhang;
  const slopeLen = halfSpanX / Math.cos(roofAngle);

  for (const side of [-1, 1]) {
    const slopePivot = new THREE.Group();
    slopePivot.position.set(0, gablePeakY + 0.025, roofCenterZ);
    slopePivot.rotation.z = -side * roofAngle;

    // 1. Structural roof deck (wood sheathing underside visible from inside!)
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, SHED.roofDeckThickness, totalRoofZ),
      sheathingMat
    );
    deck.position.set(side * slopeLen * 0.5, -SHED.roofDeckThickness * 0.5, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    slopePivot.add(deck);

    // 2. Standing-seam charcoal metal roof panel sheet on top
    const metalSheet = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.02, 0.018, totalRoofZ + 0.02),
      metalRoofMat
    );
    metalSheet.position.set(side * slopeLen * 0.5, 0.009, 0);
    metalSheet.castShadow = true;
    metalSheet.receiveShadow = true;
    slopePivot.add(metalSheet);

    // 3. Raised 3D standing-seam ribs running from ridge to eave (every ~0.40m along Z)
    const ribCount = Math.floor(totalRoofZ / 0.40);
    const ribGeo = new THREE.BoxGeometry(slopeLen + 0.02, 0.032, 0.018);
    for (let i = 0; i <= ribCount; i++) {
      const rz = -totalRoofZ * 0.5 + (i / ribCount) * totalRoofZ;
      const rib = new THREE.Mesh(ribGeo, metalRoofMat);
      rib.position.set(side * slopeLen * 0.5, 0.026, rz);
      rib.castShadow = true;
      rib.receiveShadow = true;
      slopePivot.add(rib);
    }

    // 4. White beadboard soffit underneath the FRONT gable overhang (IMG_0579.jpeg!)
    const frontSoffit = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.03, 0.022, SHED.frontOverhang + 0.03),
      beadboardMat
    );
    frontSoffit.position.set(
      side * slopeLen * 0.5,
      -SHED.roofDeckThickness - 0.012,
      totalRoofZ * 0.5 - SHED.frontOverhang * 0.5 - 0.005
    );
    frontSoffit.receiveShadow = true;
    slopePivot.add(frontSoffit);

    // Back gable overhang soffit
    const backSoffit = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.03, 0.022, SHED.backOverhang + 0.03),
      beadboardMat
    );
    backSoffit.position.set(
      side * slopeLen * 0.5,
      -SHED.roofDeckThickness - 0.012,
      -totalRoofZ * 0.5 + SHED.backOverhang * 0.5 + 0.005
    );
    slopePivot.add(backSoffit);

    // Side eave soffit along the outside of the side walls
    const eaveSoffitLen = SHED.sideOverhang / Math.cos(roofAngle);
    const sideEaveSoffit = new THREE.Mesh(
      new THREE.BoxGeometry(eaveSoffitLen, 0.018, SHED.depth + 0.04),
      beadboardMat
    );
    sideEaveSoffit.position.set(
      side * (slopeLen - eaveSoffitLen * 0.5),
      -SHED.roofDeckThickness - 0.012,
      -roofCenterZ
    );
    slopePivot.add(sideEaveSoffit);

    // 5. Crisp white rake fascia boards along front & back gable edges
    const frontFascia = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.03, SHED.fasciaHeight, SHED.fasciaThickness),
      trimWhiteMat
    );
    frontFascia.position.set(
      side * slopeLen * 0.5,
      -SHED.fasciaHeight * 0.5 + 0.015,
      totalRoofZ * 0.5 + SHED.fasciaThickness * 0.4
    );
    frontFascia.castShadow = true;
    frontFascia.receiveShadow = true;
    slopePivot.add(frontFascia);

    const backFascia = frontFascia.clone();
    backFascia.position.z = -totalRoofZ * 0.5 - SHED.fasciaThickness * 0.4;
    slopePivot.add(backFascia);

    // Metal rake drip-edge trim capping the white fascia
    const frontDrip = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.04, 0.024, 0.036),
      metalRoofMat
    );
    frontDrip.position.set(
      side * slopeLen * 0.5,
      0.02,
      totalRoofZ * 0.5 + 0.014
    );
    slopePivot.add(frontDrip);

    const backDrip = frontDrip.clone();
    backDrip.position.z = -totalRoofZ * 0.5 - 0.014;
    slopePivot.add(backDrip);

    // 6. Side eave fascia board (vertical plumb cut along outer edge)
    const eaveEdgeX = side * halfSpanX;
    const eaveEdgeY = roofYAtX(halfSpanX) + 0.025;
    const eaveBotY = eaveEdgeY - SHED.fasciaHeight + 0.004;
    const eaveFascia = new THREE.Mesh(
      new THREE.BoxGeometry(SHED.fasciaThickness, SHED.fasciaHeight, totalRoofZ + 0.04),
      trimWhiteMat
    );
    eaveFascia.position.set(
      eaveEdgeX + side * 0.01,
      eaveEdgeY - SHED.fasciaHeight * 0.48,
      roofCenterZ
    );
    eaveFascia.castShadow = true;
    eaveFascia.receiveShadow = true;
    roofGroup.add(eaveFascia);

    // Clean horizontal boxed eave return soffit spanning the full roof depth (no front/back corner gap)
    const eaveReturn = new THREE.Mesh(
      new THREE.BoxGeometry(SHED.sideOverhang, 0.022, totalRoofZ + 0.02),
      trimWhiteMat
    );
    eaveReturn.position.set(
      side * (SHED.halfW + SHED.sideOverhang * 0.5),
      eaveBotY + 0.011,
      roofCenterZ
    );
    eaveReturn.receiveShadow = true;
    roofGroup.add(eaveReturn);

    // Roof-rake-mitered eave return end-caps at both front and back gable corners (IMG_3781)
    const xInner = side * SHED.halfW;
    const xOuter = side * (halfSpanX + 0.012);
    const yInnerTop = roofYAtX(SHED.halfW) - 0.015;
    const yOuterTop = eaveEdgeY - 0.015;
    const capShape = new THREE.Shape();
    capShape.moveTo(Math.min(xInner, xOuter), eaveBotY);
    capShape.lineTo(Math.max(xInner, xOuter), eaveBotY);
    if (side > 0) {
      capShape.lineTo(xOuter, yOuterTop);
      capShape.lineTo(xInner, yInnerTop);
    } else {
      capShape.lineTo(xInner, yInnerTop);
      capShape.lineTo(xOuter, yOuterTop);
    }
    capShape.closePath();
    const capGeo = new THREE.ExtrudeGeometry(capShape, {
      depth: SHED.fasciaThickness,
      bevelEnabled: false,
    });
    const frontCap = new THREE.Mesh(capGeo, trimWhiteMat);
    frontCap.position.z = SHED.halfD + SHED.frontOverhang - 0.006;
    frontCap.castShadow = true;
    frontCap.receiveShadow = true;
    roofGroup.add(frontCap);

    const backCap = new THREE.Mesh(capGeo, trimWhiteMat);
    backCap.position.z = -SHED.halfD - SHED.backOverhang - SHED.fasciaThickness + 0.006;
    backCap.castShadow = true;
    backCap.receiveShadow = true;
    roofGroup.add(backCap);

    roofGroup.add(slopePivot);
  }

  // Raised standing-seam metal ridge cap running down the peak (visible in IMG_0579!)
  const ridgeCapShape = new THREE.Shape();
  ridgeCapShape.moveTo(-0.14, -0.055);
  ridgeCapShape.lineTo(0, 0.045);
  ridgeCapShape.lineTo(0.14, -0.055);
  ridgeCapShape.lineTo(0.13, -0.072);
  ridgeCapShape.lineTo(0, 0.022);
  ridgeCapShape.lineTo(-0.13, -0.072);
  ridgeCapShape.closePath();

  const ridgeCap = new THREE.Mesh(
    new THREE.ExtrudeGeometry(ridgeCapShape, {
      depth: totalRoofZ + 0.08,
      bevelEnabled: false,
    }),
    metalRoofMat
  );
  ridgeCap.position.set(0, gablePeakY + 0.042, roofCenterZ - (totalRoofZ + 0.08) * 0.5);
  ridgeCap.castShadow = true;
  roofGroup.add(ridgeCap);

  // --- TWO RECESSED CIRCULAR LED GABLE SOFFIT LIGHTS (IMG_0579 & IMG_0583) ---
  const soffitSpotLights: THREE.SpotLight[] = [];
  const soffitLensMats: THREE.MeshStandardMaterial[] = [];

  for (const side of [-1, 1]) {
    const lx = side * SHED.soffitLights.offsetX;
    const ly = roofYAtX(lx) - 0.04;
    const lz = SHED.soffitLights.z;

    const fixture = new THREE.Group();
    fixture.position.set(lx, ly, lz);
    fixture.rotation.z = -side * roofAngle;

    const bezel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.072, 0.014, 24),
      trimWhiteMat
    );
    fixture.add(bezel);

    const lensMat = new THREE.MeshStandardMaterial({
      color: 0xfff7e4,
      emissive: 0xffd28a,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });
    soffitLensMats.push(lensMat);

    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.016, 20), lensMat);
    lens.position.y = -0.002;
    fixture.add(lens);
    roofGroup.add(fixture);

    // Warm downward SpotLight casting soft scallops onto the front siding & doors at dusk/night
    const spot = new THREE.SpotLight(0xffd59a, 0, 7.5, Math.PI * 0.32, 0.85, 2);
    spot.position.set(lx, ly - 0.04, lz);
    spot.castShadow = false; // Directional sun/moon handles primary shadows cleanly without perf hit
    const target = new THREE.Object3D();
    target.position.set(lx * 0.9, 0, SHED.halfD + 0.65);
    group.add(target);
    spot.target = target;
    group.add(spot);
    soffitSpotLights.push(spot);
  }

  group.add(roofGroup);

  // =========================================================================
  // 9. INTERIOR: CLICK-LOCK VINYL FLOOR, BASEBOARDS, EXPOSED RAFTERS & STUDIO
  // =========================================================================
  const interiorGroup = new THREE.Group();
  interiorGroup.name = 'Interior';

  // Click-lock LVP warm natural oak plank floor
  const lvpFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(innerHalfW * 2, innerHalfD * 2),
    lvpMat
  );
  lvpFloor.rotation.x = -Math.PI / 2;
  lvpFloor.position.set(0, SHED.floorTopY + 0.002, 0);
  lvpFloor.receiveShadow = true;
  interiorGroup.add(lvpFloor);

  // White interior baseboard trim around all walls (cleanly broken at door opening)
  const bbH = 0.095;
  const bbT = 0.016;
  const bbY = SHED.floorTopY + bbH * 0.5;

  const bbBack = new THREE.Mesh(new THREE.BoxGeometry(innerHalfW * 2, bbH, bbT), trimWhiteMat);
  bbBack.position.set(0, bbY, -innerHalfD + bbT * 0.5);
  interiorGroup.add(bbBack);

  const bbLeft = new THREE.Mesh(new THREE.BoxGeometry(bbT, bbH, innerHalfD * 2), trimWhiteMat);
  bbLeft.position.set(-innerHalfW + bbT * 0.5, bbY, 0);
  interiorGroup.add(bbLeft);

  const bbRight = bbLeft.clone();
  bbRight.position.x = innerHalfW - bbT * 0.5;
  interiorGroup.add(bbRight);

  // Front wall baseboards (left of door and right of door)
  const leftGapW = d.leftX - -innerHalfW;
  if (leftGapW > 0.04) {
    const bbFL = new THREE.Mesh(new THREE.BoxGeometry(leftGapW, bbH, bbT), trimWhiteMat);
    bbFL.position.set(-innerHalfW + leftGapW * 0.5, bbY, innerHalfD - bbT * 0.5);
    interiorGroup.add(bbFL);
  }
  const rightGapW = innerHalfW - d.rightX;
  const bbFR = new THREE.Mesh(new THREE.BoxGeometry(rightGapW, bbH, bbT), trimWhiteMat);
  bbFR.position.set(d.rightX + rightGapW * 0.5, bbY, innerHalfD - bbT * 0.5);
  interiorGroup.add(bbFR);

  // --- EXPOSED WOOD RAFTERS, RIDGE BEAM, TOP PLATES & COLLAR TIES ---
  const raftersGroup = new THREE.Group();
  raftersGroup.name = 'ExposedRafters';

  // Solid 2x8 ridge beam running front-to-back along the interior peak
  const ridgeBeam = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.19, innerHalfD * 2 + 0.02),
    rafterMat
  );
  ridgeBeam.position.set(0, gablePeakY - 0.105, 0);
  raftersGroup.add(ridgeBeam);

  // Exposed double top-plates along left and right interior wall tops
  const topPlateGeo = new THREE.BoxGeometry(0.11, 0.078, innerHalfD * 2);
  for (const side of [-1, 1]) {
    const tp = new THREE.Mesh(topPlateGeo, rafterMat);
    tp.position.set(side * (innerHalfW - 0.02), SHED.wallTopY - 0.035, 0);
    raftersGroup.add(tp);
  }

  // Angled 2x6 rafters spaced ~20" OC + horizontal collar ties / rafter ties
  const rafterCount = 7;
  const innerSlopeSpan = (innerHalfW + 0.02) / Math.cos(roofAngle);
  const rafterGeo = new THREE.BoxGeometry(innerSlopeSpan, 0.135, 0.044);

  for (let i = 0; i < rafterCount; i++) {
    const rz = -innerHalfD + 0.08 + (i / (rafterCount - 1)) * (innerHalfD * 2 - 0.16);

    for (const side of [-1, 1]) {
      const rPivot = new THREE.Group();
      rPivot.position.set(0, gablePeakY - 0.02, rz);
      rPivot.rotation.z = -side * roofAngle;

      const rBeam = new THREE.Mesh(rafterGeo, rafterMat);
      rBeam.position.set(side * innerSlopeSpan * 0.5, -0.068, 0);
      rPivot.add(rBeam);
      raftersGroup.add(rPivot);
    }

    // Horizontal ceiling tie-beam on every other rafter pair (clean studio timber-frame feel)
    if (i > 0 && i < rafterCount - 1 && i % 2 === 1) {
      const tieY = SHED.wallTopY + 0.14;
      const tieSpan = ((gablePeakY - tieY) / SHED.roofPitch) * 2 - 0.04;
      const tieBeam = new THREE.Mesh(
        new THREE.BoxGeometry(tieSpan, 0.115, 0.044),
        rafterMat
      );
      tieBeam.position.set(0, tieY, rz);
      raftersGroup.add(tieBeam);

      // Vertical king-post strut from tie-beam up to ridge beam
      const kingH = gablePeakY - 0.12 - tieY;
      const kingPost = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, kingH, 0.044),
        rafterMat
      );
      kingPost.position.set(0, tieY + kingH * 0.5, rz);
      raftersGroup.add(kingPost);
    }
  }

  // Front gable wood king-post/studs just behind the triangular window (gives authentic depth through transom!)
  const transomKing = new THREE.Mesh(
    new THREE.BoxGeometry(0.044, 0.34, 0.065),
    rafterMat
  );
  transomKing.position.set(0, gw.baseY + 0.17, innerHalfD - 0.08);
  raftersGroup.add(transomKing);

  setShadow(raftersGroup, true, true);
  interiorGroup.add(raftersGroup);

  // --- OVERHEAD SHOP PENDANT / WARM INTERIOR LIGHT ---
  const pendantGroup = new THREE.Group();
  const cord = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.52, 8),
    darkMetalMat
  );
  cord.position.set(0, gablePeakY - 0.42, -0.1);
  pendantGroup.add(cord);

  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.11, 24, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0x2f353b,
      roughness: 0.38,
      metalness: 0.65,
      side: THREE.DoubleSide,
    })
  );
  shade.position.set(0, gablePeakY - 0.68, -0.1);
  pendantGroup.add(shade);

  const interiorBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff5e0,
    emissive: 0xffc978,
    emissiveIntensity: 0.25,
    roughness: 0.2,
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.048, 16, 12), interiorBulbMat);
  bulb.position.set(0, gablePeakY - 0.72, -0.1);
  pendantGroup.add(bulb);
  interiorGroup.add(pendantGroup);

  const interiorLight = new THREE.PointLight(0xffd291, 0.4, 4.4, 1.6);
  interiorLight.position.set(0, gablePeakY - 0.85, -0.15);
  interiorGroup.add(interiorLight);

  // Light switch plate right beside the door inside
  const switchPlate = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.115, 0.012), trimWhiteMat);
  switchPlate.position.set(d.rightX + 0.18, 1.42, innerHalfD - 0.006);
  interiorGroup.add(switchPlate);

  // --- CLEAN TASTEFUL INTERIOR FURNISHINGS (workbench, shelves, step ladder) ---
  // Butcher-block workbench along the back wall
  const benchGroup = new THREE.Group();
  const benchW = 2.05;
  const benchD = 0.64;
  const benchH = 0.88;
  const butcherTopMat = new THREE.MeshStandardMaterial({
    map: textures.rafterWoodColor,
    roughness: 0.42,
    metalness: 0.03,
  });
  const benchTop = new THREE.Mesh(new THREE.BoxGeometry(benchW, 0.055, benchD), butcherTopMat);
  benchTop.position.set(0, benchH, 0);
  benchGroup.add(benchTop);

  // Lower shelf
  const benchShelf = new THREE.Mesh(
    new THREE.BoxGeometry(benchW - 0.12, 0.028, benchD - 0.12),
    butcherTopMat
  );
  benchShelf.position.set(0, 0.24, 0);
  benchGroup.add(benchShelf);

  // Dark steel workbench legs
  const legGeo = new THREE.BoxGeometry(0.055, benchH - 0.02, 0.055);
  for (const lx of [-benchW * 0.5 + 0.06, benchW * 0.5 - 0.06]) {
    for (const lz of [-benchD * 0.5 + 0.06, benchD * 0.5 - 0.06]) {
      const leg = new THREE.Mesh(legGeo, darkMetalMat);
      leg.position.set(lx, (benchH - 0.02) * 0.5, lz);
      benchGroup.add(leg);
    }
  }

  // Neat pegboard above workbench with mounted hand tools
  const pegboard = new THREE.Mesh(
    new THREE.BoxGeometry(1.72, 0.72, 0.018),
    new THREE.MeshStandardMaterial({ color: 0x927559, roughness: 0.72, metalness: 0 })
  );
  pegboard.position.set(0, benchH + 0.58, -benchD * 0.5 + 0.02);
  benchGroup.add(pegboard);

  // Subtle wood frame around pegboard (all four sides)
  const pegFrameTop = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.028, 0.026), butcherTopMat);
  pegFrameTop.position.set(0, benchH + 0.94, -benchD * 0.5 + 0.022);
  benchGroup.add(pegFrameTop);
  const pegFrameBot = pegFrameTop.clone();
  pegFrameBot.position.y = benchH + 0.22;
  benchGroup.add(pegFrameBot);
  const pegFrameSide = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.72, 0.026), butcherTopMat);
  pegFrameSide.position.set(-0.866, benchH + 0.58, -benchD * 0.5 + 0.022);
  benchGroup.add(pegFrameSide);
  const pegFrameRight = pegFrameSide.clone();
  pegFrameRight.position.x = 0.866;
  benchGroup.add(pegFrameRight);

  // Hanging hand tools on pegboard (carpenter's square, wrenches, screwdrivers, hand saw, hammer)
  const toolZ = -benchD * 0.5 + 0.042;
  const hammerHandle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.013, 0.28, 10),
    butcherTopMat
  );
  hammerHandle.position.set(-0.56, benchH + 0.58, toolZ);
  benchGroup.add(hammerHandle);
  const hammerHead = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.032, 0.028), chromeMat);
  hammerHead.position.set(-0.56, benchH + 0.72, toolZ);
  benchGroup.add(hammerHead);

  // Set of 4 graduated silver wrenches
  for (let wi = 0; wi < 4; wi++) {
    const wh = 0.24 - wi * 0.032;
    const wrench = new THREE.Mesh(new THREE.BoxGeometry(0.018, wh, 0.008), chromeMat);
    wrench.position.set(-0.32 + wi * 0.065, benchH + 0.72 - wh * 0.5, toolZ);
    benchGroup.add(wrench);
  }

  // Row of 3 colored-handle screwdrivers
  const sdColors = [0xd14434, 0x2f7ac9, 0xdfa72e];
  for (let si = 0; si < 3; si++) {
    const sx = 0.04 + si * 0.075;
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.011, 0.085, 10),
      new THREE.MeshStandardMaterial({ color: sdColors[si], roughness: 0.4 })
    );
    handle.position.set(sx, benchH + 0.74, toolZ);
    benchGroup.add(handle);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.14, 8), chromeMat);
    shaft.position.set(sx, benchH + 0.63, toolZ);
    benchGroup.add(shaft);
  }

  // Hand saw mounted on right side of pegboard
  const sawBlade = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.095, 0.006), chromeMat);
  sawBlade.position.set(0.48, benchH + 0.58, toolZ);
  sawBlade.rotation.z = -0.06;
  benchGroup.add(sawBlade);
  const sawHandle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.13, 0.024), butcherTopMat);
  sawHandle.position.set(0.68, benchH + 0.56, toolZ + 0.005);
  benchGroup.add(sawHandle);

  // Clean red toolbox on workbench with chrome handle & clasp
  const toolbox = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.22, 0.22),
    new THREE.MeshStandardMaterial({ color: 0xb5372d, roughness: 0.36, metalness: 0.45 })
  );
  toolbox.position.set(-0.62, benchH + 0.135, -0.05);
  benchGroup.add(toolbox);
  const tbHandle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.022, 0.022), chromeMat);
  tbHandle.position.set(-0.62, benchH + 0.26, -0.05);
  benchGroup.add(tbHandle);

  // Neat storage tote on lower shelf
  const tote = new THREE.Mesh(
    new THREE.BoxGeometry(0.52, 0.30, 0.38),
    new THREE.MeshStandardMaterial({ color: 0x3e596e, roughness: 0.58 })
  );
  tote.position.set(0.42, 0.40, 0);
  benchGroup.add(tote);

  benchGroup.position.set(-0.35, SHED.floorTopY, -innerHalfD + benchD * 0.5 + 0.04);
  setShadow(benchGroup, true, true);
  interiorGroup.add(benchGroup);

  // Floating oak wall shelves on right wall + tidy storage bins
  const binMats = [
    new THREE.MeshStandardMaterial({ color: 0x4b6a7c, roughness: 0.65 }),
    new THREE.MeshStandardMaterial({ color: 0xc2b6a1, roughness: 0.72 }),
    new THREE.MeshStandardMaterial({ color: 0x6c7c59, roughness: 0.68 }),
  ];
  for (let s = 0; s < 2; s++) {
    const sy = SHED.floorTopY + 1.25 + s * 0.42;
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.032, 1.35), butcherTopMat);
    shelf.position.set(innerHalfW - 0.15, sy, -0.15);
    shelf.castShadow = true;
    shelf.receiveShadow = true;
    interiorGroup.add(shelf);

    for (let bi = 0; bi < 2; bi++) {
      const bin = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.18, 0.28),
        binMats[(s * 2 + bi) % binMats.length]
      );
      bin.position.set(innerHalfW - 0.15, sy + 0.106, -0.55 + bi * 0.46 + s * 0.18);
      bin.castShadow = true;
      bin.receiveShadow = true;
      interiorGroup.add(bin);
    }
  }

  // Clean yellow-and-aluminum fiberglass step ladder in the back-right corner (nod to IMG_3781!)
  const ladderGroup = new THREE.Group();
  const yellowLadderMat = new THREE.MeshStandardMaterial({ color: 0xdca728, roughness: 0.48 });
  const railH = 1.48;
  for (const lx of [-0.21, 0.21]) {
    const frontRail = new THREE.Mesh(new THREE.BoxGeometry(0.038, railH, 0.06), yellowLadderMat);
    frontRail.position.set(lx, railH * 0.48, 0.14);
    frontRail.rotation.x = -0.17;
    ladderGroup.add(frontRail);

    // (rear rails sit inboard of the front ones, as on a real step ladder: sharing their x made
    // the two cross through each other under the top cap)
    const backRail = new THREE.Mesh(new THREE.BoxGeometry(0.032, railH, 0.045), yellowLadderMat);
    backRail.position.set(lx * 0.8, railH * 0.48, -0.14);
    backRail.rotation.x = 0.17;
    ladderGroup.add(backRail);
  }
  const ladderTop = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.04, 0.18), darkMetalMat);
  ladderTop.position.set(0, railH * 0.95, 0);
  ladderGroup.add(ladderTop);
  for (let st = 0; st < 4; st++) {
    const sy = 0.26 + st * 0.29;
    const stepBar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.024, 0.07), chromeMat);
    stepBar.position.set(0, sy, 0.22 - st * 0.048);
    ladderGroup.add(stepBar);
  }
  ladderGroup.position.set(innerHalfW - 0.52, SHED.floorTopY, -innerHalfD + 0.55);
  ladderGroup.rotation.y = -0.45;
  setShadow(ladderGroup, true, true);
  interiorGroup.add(ladderGroup);

  // The pup's bed and bowl, doormat, coiled cord, work gloves (merged below: one draw per finish)
  const propMats: Record<PropFinish, THREE.Material> = {
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 }),
    satin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34 }),
  };
  for (const part of buildInteriorProps()) {
    const prop = new THREE.Mesh(part.geometry, propMats[part.finish]);
    prop.name = part.name;
    prop.castShadow = true;
    prop.receiveShadow = true;
    interiorGroup.add(prop);
  }

  group.add(interiorGroup);

  // Interior props get interior-only material clones, which identify the merged interior meshes
  // below. (The sky IBL is dimmed indoors by the shader patch in interiorLightMask.ts: a
  // per-material envMapIntensity is overridden by scene.environmentIntensity.)
  const interiorMatCache = new Map<THREE.Material, THREE.Material>();
  interiorGroup.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.material as THREE.Material;
    // The bulb's emissive is animated through interiorBulbMat, so it must stay the same instance
    if (src === interiorBulbMat) return;
    let m = interiorMatCache.get(src);
    if (!m) {
      m = src.clone();
      interiorMatCache.set(src, m);
    }
    o.material = m;
  });

  // =========================================================================
  // 9b. DRAW-CALL REDUCTION: collapse the ~430 static boards/trims/hardware meshes into one
  //     mesh per material. Each door leaf is merged inside its own swinging pivot.
  // =========================================================================
  mergeStaticMeshes(leftDoorPivot);
  mergeStaticMeshes(rightDoorPivot);
  mergeStaticMeshes(group, { skip: [leftDoorPivot, rightDoorPivot] });
  // Merged door meshes keep userData.interactive = 'door'; raycast the pivots recursively.
  doorHitTargets.push(leftDoorPivot, rightDoorPivot);

  // Interior props only receive sun through the doorway (walls, roof and window glass all cast
  // shadows), so they only need to be in the shadow pass while the doors are (partly) open.
  // Interior materials are interior-only clones, so they also identify the merged interior meshes.
  const interiorMats = new Set<THREE.Material>([...interiorMatCache.values(), interiorBulbMat]);
  const interiorCasters: THREE.Mesh[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && o.castShadow && interiorMats.has(o.material as THREE.Material)) {
      interiorCasters.push(o);
    }
  });
  let interiorCastShadow = true;
  const setInteriorCastShadow = (cast: boolean): void => {
    if (cast === interiorCastShadow) return;
    interiorCastShadow = cast;
    for (const mesh of interiorCasters) mesh.castShadow = cast;
  };
  setInteriorCastShadow(false);

  // =========================================================================
  // 10. INTERACTION & ANIMATION CONTROLLER
  // =========================================================================
  let doorsOpen = false;
  let doorOpenProgress = 0;

  const controller: ShedController = {
    group,
    doorHitTargets,
    doorLeaves: [leftDoorPivot, rightDoorPivot],
    snowPrintMaterials: [brickInstMat, stepTreadMat],
    get doorsOpen() {
      return doorsOpen;
    },
    get doorSwing() {
      return THREE.MathUtils.smoothstep(doorOpenProgress, 0, 1);
    },
    setDoorsOpen(open: boolean) {
      doorsOpen = open;
    },
    setSoffitLightsIntensity(factor: number) {
      const clamped = THREE.MathUtils.clamp(factor, 0, 1);
      for (const spot of soffitSpotLights) {
        spot.intensity = clamped * 5.0;
      }
      for (const mat of soffitLensMats) {
        mat.emissiveIntensity = clamped * 2.2;
      }
    },
    setInteriorLightIntensity(factor: number) {
      const clamped = THREE.MathUtils.clamp(factor, 0, 1);
      interiorLight.intensity = 0.35 + clamped * 12.0;
      interiorBulbMat.emissiveIntensity = 0.15 + clamped * 3.4;
    },
    update(dt: number) {
      const target = doorsOpen ? 1 : 0;
      const speed = 2.6;
      if (Math.abs(doorOpenProgress - target) > 0.0005) {
        doorOpenProgress = THREE.MathUtils.damp(doorOpenProgress, target, speed * 2.2, dt);
      } else {
        doorOpenProgress = target;
      }
      const eased = THREE.MathUtils.smoothstep(doorOpenProgress, 0, 1);
      leftDoorPivot.rotation.y = -eased * DOOR_MAX_ANGLE;
      rightDoorPivot.rotation.y = eased * DOOR_MAX_ANGLE;
      setInteriorLightDoorOpening(eased);
      setInteriorCastShadow(doorsOpen || doorOpenProgress > 0);
    },
  };

  return controller;
}
