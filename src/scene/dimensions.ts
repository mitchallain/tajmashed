// Architectural constants derived from IMG_3781.heic, IMG_0576.jpeg,
// IMG_0579.jpeg, IMG_0583.jpeg, and View #7.5.JPEG.
// Units: meters (1 Three.js unit = 1 meter).
//
// Facade proportions were re-measured directly off IMG_3781.heic (front face
// = 4.24 m wide => ~472 px/m at full resolution): door & window casings,
// frieze band height, siding exposure, step heights and the brick apron.

export const SHED = {
  width: 4.24,
  depth: 3.56,
  halfW: 2.12,
  halfD: 1.78,

  wallThickness: 0.14,
  wallBaseY: 0.18, // bottom of the white skirt board
  floorTopY: 0.34, // interior finished floor / door threshold
  wallTopY: 2.74, // top plate (side eaves)

  roofPitch: 0.415, // ~5/12 pitch
  get gablePeakY() {
    return this.wallTopY + this.halfW * this.roofPitch; // ~3.62m
  },

  frontOverhang: 0.44,
  backOverhang: 0.3,
  sideOverhang: 0.38,
  roofDeckThickness: 0.045,
  fasciaHeight: 0.17,
  fasciaThickness: 0.028,

  // Lap siding exposure measured off IMG_3781 (~4")
  sidingCourseH: 0.1,
  skirtH: 0.11, // wide white skirt / water-table board at the base

  // Horizontal white frieze band crossing the front gable (IMG_3781)
  frieze: {
    bottomY: 2.86,
    topY: 2.965,
  },

  // Brick apron (individual instanced pavers)
  brickTopY: 0.045,
  brickDepth: 0.74,
  brickMinX: -1.98,
  brickMaxX: 2.75,

  // Double craftsman door opening (left side of front facade)
  door: {
    leftX: -1.82,
    rightX: -0.24,
    centerX: -1.03,
    width: 1.58,
    bottomY: 0.34,
    topY: 2.18,
    height: 1.84,
    casingW: 0.11,
    // Leaf & 3-lite top window geometry (shared by shed.ts and interiorLightMask.ts)
    leafGapX: 0.004,
    leafGapY: 0.006,
    leafThickness: 0.045,
    hingeInsetZ: 0.03,
    liteWidthRatio: 0.59,
    liteHeight: 0.35,
    liteTopInset: 0.13,
  },

  // Pair of 1-over-1 single-hung windows (right side of front facade)
  window: {
    leftX: 0.27,
    rightX: 1.63,
    centerX: 0.95,
    width: 1.36,
    bottomY: 1.38,
    topY: 2.18,
    height: 0.8,
    casingW: 0.11,
    // Mullion & sash geometry (shared by shed.ts and interiorLightMask.ts)
    mullionW: 0.075,
    sashFrameT: 0.048,
    sashDepth: 0.032,
    upperSashInsetZ: 0.032,
    lowerSashInsetZ: 0.064,
  },

  // Triangular 3-pane gable transom window (sits right on the frieze band)
  gableWindow: {
    baseY: 3.0,
    innerHalfW: 0.76,
    frameW: 0.06,
    mullionOffsetX: 0.27,
    recessHalfW: 1.16, // recessed triangular pediment panel around the glass
    glassInsetZ: 0.02, // glass plane inset inside front facade
  },

  // Two-step painted gray box stairs (under the right door leaf)
  steps: {
    centerX: -0.6,
    width: 0.9,
    topY: 0.3,
    midY: 0.16,
    treadDepth: 0.28,
    nosing: 0.022,
    zBackOffset: 0.03, // back of top step sits at SHED.halfD + zBackOffset
    lowOffsetX: 0.035, // lower box shifted +X relative to centerX
    lowExtraWidth: 0.07, // lower box is wider than top box
    lowDepthScale: 0.92, // lower box depth as a multiple of treadDepth
  },

  // Recessed soffit lights in front gable overhang
  soffitLights: {
    offsetX: 1.12,
    z: 1.78 + 0.23,
  },
} as const;

export function roofYAtX(x: number): number {
  return SHED.gablePeakY - Math.abs(x) * SHED.roofPitch;
}

/** The roof's footprint with its overhangs (world XZ): what it keeps the snow off. */
export const ROOF_COVER = {
  halfX: SHED.halfW + SHED.sideOverhang + 0.02,
  minZ: -SHED.halfD - SHED.backOverhang - 0.02,
  maxZ: SHED.halfD + SHED.frontOverhang + 0.02,
} as const;

/** Front-left liriope strap-leaf clumps (shared by environment.ts visuals and yard.ts collisions). */
export const LIRIOPE_CLUMPS: readonly Readonly<{ x: number; z: number; scale: number; r: number }>[] = [
  { x: -2.62, z: SHED.halfD + 0.38, scale: 1.0, r: 0.32 },
  { x: -2.98, z: SHED.halfD + 0.12, scale: 0.9, r: 0.32 },
  { x: -2.4, z: SHED.halfD + 0.05, scale: 0.75, r: 0.32 },
  { x: -3.3, z: SHED.halfD + 0.42, scale: 0.7, r: 0.32 },
];
