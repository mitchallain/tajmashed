import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

// Deterministic pseudo-random helper for consistent procedural textures
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

export interface TextureBundle {
  sidingColor: THREE.CanvasTexture;
  sidingBump: THREE.CanvasTexture;
  doorColor: THREE.CanvasTexture;
  doorBump: THREE.CanvasTexture;
  metalRoofColor: THREE.CanvasTexture;
  metalRoofRoughness: THREE.CanvasTexture;
  beadboardColor: THREE.CanvasTexture;
  beadboardBump: THREE.CanvasTexture;
  brickColor: THREE.CanvasTexture;
  brickBump: THREE.CanvasTexture;
  brickFaceColor: THREE.CanvasTexture;
  brickFaceBump: THREE.CanvasTexture;
  gravelColor: THREE.CanvasTexture;
  gravelBump: THREE.CanvasTexture;
  lvpColor: THREE.CanvasTexture;
  lvpBump: THREE.CanvasTexture;
  lvpRoughness: THREE.CanvasTexture;
  sheetrockColor: THREE.CanvasTexture;
  sheetrockBump: THREE.CanvasTexture;
  rafterWoodColor: THREE.CanvasTexture;
  rafterWoodBump: THREE.CanvasTexture;
  sheathingColor: THREE.CanvasTexture;
  cedarFenceColor: THREE.CanvasTexture;
  cedarFenceBump: THREE.CanvasTexture;
  lawnColor: THREE.CanvasTexture;
  lawnBump: THREE.CanvasTexture;
  barkColor: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
  cinderblockColor: THREE.CanvasTexture;
  cinderblockBump: THREE.CanvasTexture;
  ballColor: THREE.CanvasTexture;
  ballBump: THREE.CanvasTexture;
}

export function createTextures(): TextureBundle {
  // 1. Fiber-cement horizontal lap siding (warm taupe/greige from IMG_3781.heic)
  const [sidC, sidCtx] = makeCanvas(512, 256);
  const [sidB, sidBCtx] = makeCanvas(512, 256);
  {
    const rng = mulberry32(101);
    sidCtx.fillStyle = '#b4aea5';
    sidCtx.fillRect(0, 0, 512, 256);
    sidBCtx.fillStyle = '#808080';
    sidBCtx.fillRect(0, 0, 512, 256);

    // Subtle horizontal fiber-cement woodgrain streaks
    for (let i = 0; i < 420; i++) {
      const y = rng() * 256;
      const h = 1 + rng() * 2.5;
      const delta = (rng() - 0.5) * 14;
      const r = Math.round(180 + delta);
      const g = Math.round(174 + delta);
      const b = Math.round(165 + delta);
      sidCtx.fillStyle = `rgba(${r},${g},${b},0.35)`;
      sidCtx.fillRect(0, y, 512, h);

      const bv = Math.round(128 + delta * 2.4);
      sidBCtx.fillStyle = `rgba(${bv},${bv},${bv},0.4)`;
      sidBCtx.fillRect(0, y, 512, h);
    }
    // Slight shadow gradient near bottom of each board
    const grad = sidCtx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, 'rgba(255,255,255,0.06)');
    grad.addColorStop(0.85, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.12)');
    sidCtx.fillStyle = grad;
    sidCtx.fillRect(0, 0, 512, 256);
  }

  // 2. Painted charcoal craftsman door texture
  const [doorC, doorCtx] = makeCanvas(256, 512);
  const [doorB, doorBCtx] = makeCanvas(256, 512);
  {
    const rng = mulberry32(202);
    doorCtx.fillStyle = '#6e7073';
    doorCtx.fillRect(0, 0, 256, 512);
    doorBCtx.fillStyle = '#808080';
    doorBCtx.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 300; i++) {
      const x = rng() * 256;
      const w = 1 + rng() * 2;
      const d = (rng() - 0.5) * 9;
      doorCtx.fillStyle = `rgba(${110 + d},${112 + d},${115 + d},0.22)`;
      doorCtx.fillRect(x, 0, w, 512);
      const bv = 128 + d * 2;
      doorBCtx.fillStyle = `rgba(${bv},${bv},${bv},0.28)`;
      doorBCtx.fillRect(x, 0, w, 512);
    }
  }

  // 3. Standing-seam metal roof
  const [roofC, roofCtx] = makeCanvas(512, 512);
  const [roofR, roofRCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(303);
    roofCtx.fillStyle = '#3c4041';
    roofCtx.fillRect(0, 0, 512, 512);
    roofRCtx.fillStyle = '#7c7c7c';
    roofRCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 500; i++) {
      const x = rng() * 512;
      const d = (rng() - 0.5) * 10;
      roofCtx.fillStyle = `rgba(${60 + d},${64 + d},${65 + d},0.22)`;
      roofCtx.fillRect(x, 0, 2, 512);
      const rv = 118 + d * 2;
      roofRCtx.fillStyle = `rgba(${rv},${rv},${rv},0.25)`;
      roofRCtx.fillRect(x, 0, 2, 512);
    }
  }

  // 4. White beadboard/tongue-and-groove gable soffit (IMG_0579.jpeg)
  const [beadC, beadCtx] = makeCanvas(512, 512);
  const [beadB, beadBCtx] = makeCanvas(512, 512);
  {
    beadCtx.fillStyle = '#f2f2ef';
    beadCtx.fillRect(0, 0, 512, 512);
    beadBCtx.fillStyle = '#d0d0d0';
    beadBCtx.fillRect(0, 0, 512, 512);
    const slats = 16;
    const step = 512 / slats;
    for (let i = 0; i < slats; i++) {
      const x = i * step;
      beadCtx.fillStyle = 'rgba(130,130,126,0.45)';
      beadCtx.fillRect(x, 0, 3, 512);
      beadCtx.fillStyle = 'rgba(255,255,255,0.6)';
      beadCtx.fillRect(x + 3, 0, 2, 512);

      beadBCtx.fillStyle = '#383838';
      beadBCtx.fillRect(x, 0, 3.5, 512);
      beadBCtx.fillStyle = '#f5f5f5';
      beadBCtx.fillRect(x + 3.5, 0, 3, 512);
    }
  }

  // 5. Red clay brick paver walkway (IMG_3781.heic)
  const [brkC, brkCtx] = makeCanvas(512, 512);
  const [brkB, brkBCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(505);
    // Sandy mortar bed
    brkCtx.fillStyle = '#9a8c7e';
    brkCtx.fillRect(0, 0, 512, 512);
    brkBCtx.fillStyle = '#383838';
    brkBCtx.fillRect(0, 0, 512, 512);

    const rows = 8;
    const cols = 4;
    const rowH = 512 / rows;
    const colW = 512 / cols;
    const gap = 5;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset + gap * 0.5;
        const y = r * rowH + gap * 0.5;
        const w = colW - gap;
        const h = rowH - gap;

        // Warm clay red / terracotta variations
        const shade = (rng() - 0.5) * 34;
        const red = Math.min(255, Math.max(95, Math.round(158 + shade)));
        const grn = Math.min(255, Math.max(52, Math.round(78 + shade * 0.55)));
        const blu = Math.min(255, Math.max(45, Math.round(66 + shade * 0.45)));
        brkCtx.fillStyle = `rgb(${red},${grn},${blu})`;
        brkCtx.fillRect(x, y, w, h);

        // Subtle speckle on each brick
        for (let s = 0; s < 35; s++) {
          const sx = x + rng() * w;
          const sy = y + rng() * h;
          const sd = rng() > 0.5 ? 20 : -22;
          brkCtx.fillStyle = `rgba(${red + sd},${grn + sd * 0.5},${blu + sd * 0.5},0.3)`;
          brkCtx.fillRect(sx, sy, 3 + rng() * 5, 2 + rng() * 4);
        }

        // Raised brick face in bump map
        const bHeight = Math.round(188 + (rng() - 0.5) * 28);
        brkBCtx.fillStyle = `rgb(${bHeight},${bHeight},${bHeight})`;
        brkBCtx.fillRect(x + 2, y + 2, w - 4, h - 4);
      }
    }
  }

  // 5b. Single clay brick face (used on every instanced paver; tinted per instance)
  const [bfC, bfCtx] = makeCanvas(256, 128);
  const [bfB, bfBCtx] = makeCanvas(256, 128);
  {
    const rng = mulberry32(515);
    bfCtx.fillStyle = '#ffffff';
    bfCtx.fillRect(0, 0, 256, 128);
    bfBCtx.fillStyle = '#909090';
    bfBCtx.fillRect(0, 0, 256, 128);
    // Mottled clay body
    for (let i = 0; i < 900; i++) {
      const x = rng() * 256;
      const y = rng() * 128;
      const r = 1 + rng() * 6;
      const v = Math.round(200 + (rng() - 0.5) * 90);
      bfCtx.fillStyle = `rgba(${v},${Math.round(v * 0.96)},${Math.round(v * 0.94)},0.35)`;
      bfCtx.beginPath();
      bfCtx.arc(x, y, r, 0, Math.PI * 2);
      bfCtx.fill();
      const b = Math.round(144 + (rng() - 0.5) * 70);
      bfBCtx.fillStyle = `rgba(${b},${b},${b},0.5)`;
      bfBCtx.fillRect(x, y, r, r);
    }
    // Dark iron spots / pits
    for (let i = 0; i < 160; i++) {
      const x = rng() * 256;
      const y = rng() * 128;
      bfCtx.fillStyle = 'rgba(70,40,30,0.55)';
      bfCtx.fillRect(x, y, 1.5 + rng() * 2, 1.5 + rng() * 2);
      bfBCtx.fillStyle = '#404040';
      bfBCtx.fillRect(x, y, 2, 2);
    }
    // Chalky efflorescence / dried mud patches (very visible in IMG_3781)
    for (let i = 0; i < 9; i++) {
      const x = rng() * 256;
      const y = rng() * 128;
      const g = bfCtx.createRadialGradient(x, y, 0, x, y, 14 + rng() * 30);
      g.addColorStop(0, 'rgba(255,250,245,0.45)');
      g.addColorStop(1, 'rgba(255,250,245,0)');
      bfCtx.fillStyle = g;
      bfCtx.fillRect(0, 0, 256, 128);
    }
    // Worn, darker edges
    const eg = bfCtx.createLinearGradient(0, 0, 0, 128);
    eg.addColorStop(0, 'rgba(60,30,20,0.18)');
    eg.addColorStop(0.15, 'rgba(0,0,0,0)');
    eg.addColorStop(0.85, 'rgba(0,0,0,0)');
    eg.addColorStop(1, 'rgba(60,30,20,0.18)');
    bfCtx.fillStyle = eg;
    bfCtx.fillRect(0, 0, 256, 128);
  }

  // 6. Crushed river/limestone gravel pad
  const [grvC, grvCtx] = makeCanvas(512, 512);
  const [grvB, grvBCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(606);
    grvCtx.fillStyle = '#928c83';
    grvCtx.fillRect(0, 0, 512, 512);
    grvBCtx.fillStyle = '#505050';
    grvBCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2400; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const rx = 2 + rng() * 5.5;
      const ry = 2 + rng() * 4.5;
      const tone = Math.round(120 + rng() * 95);
      const warm = Math.round((rng() - 0.4) * 18);
      grvCtx.fillStyle = `rgb(${tone + warm},${tone + Math.round(warm * 0.6)},${tone - Math.round(warm * 0.5)})`;
      grvCtx.beginPath();
      grvCtx.ellipse(x, y, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
      grvCtx.fill();

      const b = Math.round(115 + rng() * 125);
      grvBCtx.fillStyle = `rgb(${b},${b},${b})`;
      grvBCtx.beginPath();
      grvBCtx.ellipse(x, y, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
      grvBCtx.fill();
    }
  }

  // 7. Interior Click-Lock Luxury Vinyl Plank (LVP) warm natural oak flooring
  const [lvpC, lvpCtx] = makeCanvas(1024, 1024);
  const [lvpB, lvpBCtx] = makeCanvas(1024, 1024);
  const [lvpR, lvpRCtx] = makeCanvas(1024, 1024);
  {
    const rng = mulberry32(707);
    lvpCtx.fillStyle = '#b48d63';
    lvpCtx.fillRect(0, 0, 1024, 1024);
    lvpBCtx.fillStyle = '#c8c8c8';
    lvpBCtx.fillRect(0, 0, 1024, 1024);
    lvpRCtx.fillStyle = '#7a7a7a';
    lvpRCtx.fillRect(0, 0, 1024, 1024);

    const plankRows = 8;
    const rowH = 1024 / plankRows;
    for (let r = 0; r < plankRows; r++) {
      const y = r * rowH;
      const jointX = Math.floor(((r * 373 + 190) % 780) + 120);
      const segments = [
        { x: 0, w: jointX },
        { x: jointX, w: 1024 - jointX },
      ];

      for (const seg of segments) {
        const delta = (rng() - 0.5) * 26;
        const baseR = Math.round(186 + delta);
        const baseG = Math.round(147 + delta * 0.8);
        const baseB = Math.round(104 + delta * 0.6);
        lvpCtx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
        lvpCtx.fillRect(seg.x, y, seg.w, rowH);

        const roughVal = Math.round(105 + (rng() - 0.5) * 26);
        lvpRCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
        lvpRCtx.fillRect(seg.x, y, seg.w, rowH);

        // Oak wood grain fibers along plank length
        for (let g = 0; g < 65; g++) {
          const gy = y + 3 + rng() * (rowH - 6);
          const gh = 1 + rng() * 3.2;
          const gd = (rng() - 0.5) * 28;
          lvpCtx.fillStyle = `rgba(${baseR + gd},${baseG + gd * 0.8},${baseB + gd * 0.6},0.34)`;
          lvpCtx.fillRect(seg.x, gy, seg.w, gh);

          const gb = Math.round(195 + gd * 1.4);
          lvpBCtx.fillStyle = `rgba(${gb},${gb},${gb},0.35)`;
          lvpBCtx.fillRect(seg.x, gy, seg.w, gh);
        }

        // Occasional subtle oak knot
        if (rng() > 0.58) {
          const kx = seg.x + 40 + rng() * Math.max(20, seg.w - 80);
          const ky = y + 25 + rng() * (rowH - 50);
          lvpCtx.fillStyle = 'rgba(95,67,42,0.42)';
          lvpCtx.beginPath();
          lvpCtx.ellipse(kx, ky, 14 + rng() * 12, 4 + rng() * 4, 0, 0, Math.PI * 2);
          lvpCtx.fill();
        }
      }

      // Click-lock micro-bevel seams (horizontal + vertical)
      lvpCtx.fillStyle = 'rgba(65,46,28,0.55)';
      lvpCtx.fillRect(0, y, 1024, 3);
      lvpCtx.fillRect(jointX - 1.5, y, 3, rowH);

      lvpBCtx.fillStyle = '#282828';
      lvpBCtx.fillRect(0, y, 1024, 3.5);
      lvpBCtx.fillRect(jointX - 1.5, y, 3.5, rowH);

      lvpRCtx.fillStyle = '#dcdcdc';
      lvpRCtx.fillRect(0, y, 1024, 3.5);
      lvpRCtx.fillRect(jointX - 1.5, y, 3.5, rowH);
    }
  }

  // 8. Painted sheetrock (subtle eggshell orange-peel interior drywall)
  const [dryC, dryCtx] = makeCanvas(512, 512);
  const [dryB, dryBCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(808);
    dryCtx.fillStyle = '#f1eee7';
    dryCtx.fillRect(0, 0, 512, 512);
    dryBCtx.fillStyle = '#808080';
    dryBCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4000; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const r = 1 + rng() * 2.2;
      const d = (rng() - 0.5) * 6;
      dryCtx.fillStyle = `rgba(${241 + d},${238 + d},${231 + d},0.35)`;
      dryCtx.fillRect(x, y, r, r);
      const b = Math.round(128 + d * 4);
      dryBCtx.fillStyle = `rgba(${b},${b},${b},0.35)`;
      dryBCtx.fillRect(x, y, r, r);
    }
  }

  // 9. Douglas fir / southern yellow pine framing lumber (exposed rafters!)
  const [rafC, rafCtx] = makeCanvas(512, 256);
  const [rafB, rafBCtx] = makeCanvas(512, 256);
  {
    const rng = mulberry32(909);
    rafCtx.fillStyle = '#d3a872';
    rafCtx.fillRect(0, 0, 512, 256);
    rafBCtx.fillStyle = '#808080';
    rafBCtx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 240; i++) {
      const y = rng() * 256;
      const h = 1.5 + rng() * 4;
      const d = (rng() - 0.5) * 32;
      rafCtx.fillStyle = `rgba(${211 + d},${168 + d * 0.8},${114 + d * 0.6},0.4)`;
      rafCtx.fillRect(0, y, 512, h);
      const b = Math.round(128 + d * 1.5);
      rafBCtx.fillStyle = `rgba(${b},${b},${b},0.38)`;
      rafBCtx.fillRect(0, y, 512, h);
    }
    // Occasional pine knot
    for (let k = 0; k < 3; k++) {
      const kx = 60 + rng() * 390;
      const ky = 40 + rng() * 176;
      rafCtx.fillStyle = 'rgba(130,86,44,0.5)';
      rafCtx.beginPath();
      rafCtx.ellipse(kx, ky, 18, 7, 0.08, 0, Math.PI * 2);
      rafCtx.fill();
    }
  }

  // 10. Interior plywood roof deck sheathing
  const [shC, shCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(1010);
    shCtx.fillStyle = '#cfa775';
    shCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 400; i++) {
      const y = rng() * 512;
      const d = (rng() - 0.5) * 24;
      shCtx.fillStyle = `rgba(${207 + d},${167 + d * 0.8},${117 + d * 0.6},0.32)`;
      shCtx.fillRect(0, y, 512, 2 + rng() * 5);
    }
    shCtx.strokeStyle = 'rgba(120,88,52,0.35)';
    shCtx.lineWidth = 3;
    shCtx.strokeRect(1.5, 1.5, 509, 253);
    shCtx.strokeRect(1.5, 256.5, 509, 253);
  }

  // 11. Clean warm cedar privacy fence boards
  const [fenC, fenCtx] = makeCanvas(512, 512);
  const [fenB, fenBCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(1111);
    fenCtx.fillStyle = '#9c7c5c';
    fenCtx.fillRect(0, 0, 512, 512);
    fenBCtx.fillStyle = '#909090';
    fenBCtx.fillRect(0, 0, 512, 512);
    const boards = 8;
    const bw = 512 / boards;
    for (let i = 0; i < boards; i++) {
      const x = i * bw;
      const d = (rng() - 0.5) * 24;
      const r = Math.round(160 + d);
      const g = Math.round(126 + d * 0.8);
      const b = Math.round(94 + d * 0.65);
      fenCtx.fillStyle = `rgb(${r},${g},${b})`;
      fenCtx.fillRect(x + 2, 0, bw - 4, 512);

      for (let s = 0; s < 50; s++) {
        const sx = x + 3 + rng() * (bw - 6);
        const sd = (rng() - 0.5) * 22;
        fenCtx.fillStyle = `rgba(${r + sd},${g + sd * 0.8},${b + sd * 0.7},0.34)`;
        fenCtx.fillRect(sx, 0, 1.5 + rng() * 2, 512);
      }

      // Clean dark seam between boards
      fenCtx.fillStyle = '#473728';
      fenCtx.fillRect(x, 0, 3, 512);
      fenBCtx.fillStyle = '#202020';
      fenBCtx.fillRect(x, 0, 3.5, 512);
      fenBCtx.fillStyle = '#d4d4d4';
      fenBCtx.fillRect(x + 3.5, 0, bw - 3.5, 512);
    }
  }

  // 12. Lush backyard lawn texture
  const [lawC, lawCtx] = makeCanvas(512, 512);
  const [lawB, lawBCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(1212);
    lawCtx.fillStyle = '#5c7c3e';
    lawCtx.fillRect(0, 0, 512, 512);
    lawBCtx.fillStyle = '#808080';
    lawBCtx.fillRect(0, 0, 512, 512);

    // Organic color patches (rich green + subtle sun-warmed grass variation)
    for (let i = 0; i < 160; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const rad = 18 + rng() * 48;
      const warm = rng();
      const col =
        warm > 0.65
          ? 'rgba(116,138,68,0.18)'
          : warm > 0.3
            ? 'rgba(72,110,48,0.22)'
            : 'rgba(94,132,58,0.2)';
      lawCtx.fillStyle = col;
      lawCtx.beginPath();
      lawCtx.arc(x, y, rad, 0, Math.PI * 2);
      lawCtx.fill();
    }

    // Fine grass blade stippling
    for (let i = 0; i < 5500; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const len = 3 + rng() * 6;
      const d = (rng() - 0.5) * 38;
      lawCtx.fillStyle = `rgba(${96 + d},${128 + d},${62 + d * 0.6},0.45)`;
      lawCtx.fillRect(x, y, 1.5, len);

      const bv = Math.round(128 + d * 2);
      lawBCtx.fillStyle = `rgba(${bv},${bv},${bv},0.45)`;
      lawBCtx.fillRect(x, y, 1.5, len);
    }
  }

  // 13. Oak tree bark
  const [brkTC, brkTCtx] = makeCanvas(512, 512);
  const [brkTB, brkTBCtx] = makeCanvas(512, 512);
  {
    const rng = mulberry32(1313);
    brkTCtx.fillStyle = '#5c5349';
    brkTCtx.fillRect(0, 0, 512, 512);
    brkTBCtx.fillStyle = '#707070';
    brkTBCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 420; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const w = 3 + rng() * 9;
      const h = 24 + rng() * 90;
      const d = (rng() - 0.5) * 34;
      brkTCtx.fillStyle = `rgba(${92 + d},${83 + d},${73 + d},0.55)`;
      brkTCtx.fillRect(x, y, w, h);
      const b = Math.round(128 + d * 2.5);
      brkTBCtx.fillStyle = `rgba(${b},${b},${b},0.6)`;
      brkTBCtx.fillRect(x, y, w, h);
    }
  }

  // 14. Concrete cinderblock
  const [cinC, cinCtx] = makeCanvas(256, 256);
  const [cinB, cinBCtx] = makeCanvas(256, 256);
  {
    const rng = mulberry32(1414);
    cinCtx.fillStyle = '#9a9a96';
    cinCtx.fillRect(0, 0, 256, 256);
    cinBCtx.fillStyle = '#808080';
    cinBCtx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1800; i++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const d = (rng() - 0.5) * 32;
      cinCtx.fillStyle = `rgba(${154 + d},${154 + d},${150 + d},0.5)`;
      cinCtx.fillRect(x, y, 2 + rng() * 3, 2 + rng() * 3);
      const b = Math.round(128 + d * 2.5);
      cinBCtx.fillStyle = `rgba(${b},${b},${b},0.5)`;
      cinBCtx.fillRect(x, y, 2 + rng() * 3, 2 + rng() * 3);
    }
  }

  // 15. Bright yellow-green textured dog ball (IMG_3781.heic foreground!)
  const [balC, balCtx] = makeCanvas(256, 256);
  const [balB, balBCtx] = makeCanvas(256, 256);
  {
    balCtx.fillStyle = '#d4e83a';
    balCtx.fillRect(0, 0, 256, 256);
    balBCtx.fillStyle = '#c8c8c8';
    balBCtx.fillRect(0, 0, 256, 256);
    balCtx.strokeStyle = '#6f8722';
    balCtx.lineWidth = 4;
    balBCtx.strokeStyle = '#383838';
    balBCtx.lineWidth = 6;
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        const cx = col * 64 + (row % 2 ? 32 : 0) + 16;
        const cy = row * 64 + 32;
        balCtx.beginPath();
        balCtx.arc(cx, cy, 20, 0, Math.PI * 2);
        balCtx.stroke();
        balBCtx.beginPath();
        balBCtx.arc(cx, cy, 20, 0, Math.PI * 2);
        balBCtx.stroke();
      }
    }
  }

  return {
    sidingColor: configureTexture(sidC, 2, 1, true),
    sidingBump: configureTexture(sidB, 2, 1, false),
    doorColor: configureTexture(doorC, 1, 1, true),
    doorBump: configureTexture(doorB, 1, 1, false),
    metalRoofColor: configureTexture(roofC, 2, 2, true),
    metalRoofRoughness: configureTexture(roofR, 2, 2, false),
    beadboardColor: configureTexture(beadC, 4, 1, true),
    beadboardBump: configureTexture(beadB, 4, 1, false),
    brickColor: configureTexture(brkC, 5.5, 1.35, true),
    brickBump: configureTexture(brkB, 5.5, 1.35, false),
    brickFaceColor: configureTexture(bfC, 1, 1, true),
    brickFaceBump: configureTexture(bfB, 1, 1, false),
    gravelColor: configureTexture(grvC, 5, 4, true),
    gravelBump: configureTexture(grvB, 5, 4, false),
    lvpColor: configureTexture(lvpC, 2.4, 2.4, true),
    lvpBump: configureTexture(lvpB, 2.4, 2.4, false),
    lvpRoughness: configureTexture(lvpR, 2.4, 2.4, false),
    sheetrockColor: configureTexture(dryC, 3, 2, true),
    sheetrockBump: configureTexture(dryB, 3, 2, false),
    rafterWoodColor: configureTexture(rafC, 2, 1, true),
    rafterWoodBump: configureTexture(rafB, 2, 1, false),
    sheathingColor: configureTexture(shC, 3, 2, true),
    cedarFenceColor: configureTexture(fenC, 5, 1, true),
    cedarFenceBump: configureTexture(fenB, 5, 1, false),
    lawnColor: configureTexture(lawC, 14, 14, true),
    lawnBump: configureTexture(lawB, 14, 14, false),
    barkColor: configureTexture(brkTC, 2, 4, true),
    barkBump: configureTexture(brkTB, 2, 4, false),
    cinderblockColor: configureTexture(cinC, 1, 1, true),
    cinderblockBump: configureTexture(cinB, 1, 1, false),
    ballColor: configureTexture(balC, 1, 1, true),
    ballBump: configureTexture(balB, 1, 1, false),
  };
}
