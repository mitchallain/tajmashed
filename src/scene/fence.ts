import * as THREE from 'three';
import { mergeStaticMeshes } from './merge';
import { mulberry32 } from './noise';

// Weathered gray dog-eared cedar privacy fence (IMG_3781: ≈ rgb(72,64,60) in shade).

function makeWeatheredWoodTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const W = 128;
  const H = 1024;
  const rng = mulberry32(8080);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const b = document.createElement('canvas');
  b.width = W;
  b.height = H;
  const ctx = c.getContext('2d')!;
  const bctx = b.getContext('2d')!;
  ctx.fillStyle = 'rgb(150,142,134)';
  ctx.fillRect(0, 0, W, H);
  bctx.fillStyle = 'rgb(128,128,128)';
  bctx.fillRect(0, 0, W, H);

  // Long wavy vertical grain lines (silvered cedar)
  for (let i = 0; i < 140; i++) {
    const x = rng() * W;
    const v = Math.round(95 + rng() * 90);
    const warm = rng() * 14;
    ctx.strokeStyle = `rgba(${v + warm},${v + warm * 0.5},${v - 4},${0.18 + rng() * 0.3})`;
    const bv = Math.round(60 + rng() * 140);
    bctx.strokeStyle = `rgba(${bv},${bv},${bv},0.45)`;
    const lw = 0.5 + rng() * 2.2;
    ctx.lineWidth = lw;
    bctx.lineWidth = lw;
    ctx.beginPath();
    bctx.beginPath();
    ctx.moveTo(x, 0);
    bctx.moveTo(x, 0);
    const amp = rng() * 3;
    const freq = 0.004 + rng() * 0.01;
    for (let y = 0; y <= H; y += 16) {
      const xx = x + Math.sin(y * freq + i) * amp;
      ctx.lineTo(xx, y);
      bctx.lineTo(xx, y);
    }
    ctx.stroke();
    bctx.stroke();
  }
  // Knots with streaky stains below them
  for (let k = 0; k < 3; k++) {
    const kx = 20 + rng() * (W - 40);
    const ky = 80 + rng() * (H - 160);
    const r = 3 + rng() * 5;
    const g = ctx.createRadialGradient(kx, ky, 0, kx, ky, r * 2.2);
    g.addColorStop(0, 'rgba(45,38,34,0.95)');
    g.addColorStop(0.5, 'rgba(80,70,62,0.6)');
    g.addColorStop(1, 'rgba(120,110,100,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(kx, ky, r * 2.2, r * 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
    bctx.fillStyle = 'rgba(40,40,40,0.8)';
    bctx.beginPath();
    bctx.ellipse(kx, ky, r, r * 1.5, 0, 0, Math.PI * 2);
    bctx.fill();
  }
  // Dark weathering near the bottom (splash-back) and gray-green mildew
  const grad = ctx.createLinearGradient(0, H, 0, H * 0.78);
  grad.addColorStop(0, 'rgba(48,44,36,0.75)');
  grad.addColorStop(1, 'rgba(60,60,50,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, H * 0.78, W, H * 0.22);
  // Board edges slightly darker
  const eg = ctx.createLinearGradient(0, 0, W, 0);
  eg.addColorStop(0, 'rgba(40,36,32,0.45)');
  eg.addColorStop(0.07, 'rgba(40,36,32,0)');
  eg.addColorStop(0.93, 'rgba(40,36,32,0)');
  eg.addColorStop(1, 'rgba(40,36,32,0.45)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, W, H);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  const bump = new THREE.CanvasTexture(b);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = 8;
  return { map, bump };
}

/** Dog-eared picket outline (local: x across width, y up), extruded in z. */
function makePicketGeometry(w: number, h: number, t: number, ear: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, h - ear);
  s.lineTo(w / 2 - ear, h);
  s.lineTo(-w / 2 + ear, h);
  s.lineTo(-w / 2, h - ear);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  geo.translate(0, 0, -t / 2);
  // UVs: u across the board, v up the board (grain runs vertically)
  const p = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, (p.getX(i) + w / 2) / w + (Math.abs(p.getZ(i)) > t * 0.49 ? 0 : 0.5), p.getY(i) / h);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createFence(runs: [number, number, number, number][]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Fence';
  const rng = mulberry32(2024);
  const { map, bump } = makeWeatheredWoodTextures();

  const picketMat = new THREE.MeshStandardMaterial({
    map,
    bumpMap: bump,
    bumpScale: 0.9,
    roughness: 0.92,
    color: 0xffffff,
  });
  const lumberMat = new THREE.MeshStandardMaterial({
    map,
    bumpMap: bump,
    bumpScale: 0.6,
    roughness: 0.9,
    color: 0xb4aca4,
  });

  const PW = 0.14;
  const GAP = 0.006;
  const PH = 1.83;
  const PT = 0.016;
  const picketGeo = makePicketGeometry(PW, PH, PT, 0.028);

  // count pickets
  const placements: THREE.Matrix4[] = [];
  const colors: THREE.Color[] = [];
  const rails: { pos: THREE.Vector3; len: number; angle: number }[] = [];
  const posts: THREE.Vector3[] = [];

  for (const [x1, z1, x2, z2] of runs) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const ux = dx / len;
    const uz = dz / len;
    // normal pointing toward the yard (+z for the back run, -x for the right run)
    const angle = Math.atan2(-dz, dx); // rotation about Y so local +x follows the run
    const n = Math.floor(len / (PW + GAP));
    for (let i = 0; i < n; i++) {
      const d = (i + 0.5) * (PW + GAP);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(
        new THREE.Euler((rng() - 0.5) * 0.012, angle + (rng() - 0.5) * 0.01, (rng() - 0.5) * 0.008, 'YXZ')
      );
      const hJit = 1 + (rng() - 0.5) * 0.012;
      m.compose(
        new THREE.Vector3(x1 + ux * d, -0.02 + rng() * 0.02, z1 + uz * d),
        q,
        new THREE.Vector3(1, hJit, 1)
      );
      placements.push(m);
      // silver-gray with occasional browner / darker replaced boards
      const roll = rng();
      const c = new THREE.Color();
      if (roll < 0.1) c.setRGB(0.78, 0.66, 0.55);
      else if (roll < 0.22) c.setRGB(0.62, 0.6, 0.58);
      else c.setRGB(0.72 + rng() * 0.1, 0.69 + rng() * 0.08, 0.66 + rng() * 0.07);
      colors.push(c);
    }
    // rails on the yard side, posts every ~2.4 m
    const yardOffset = PT / 2 + 0.019;
    const nx = -uz;
    const nz = ux;
    // pick the side facing the shed (origin)
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    const sgn = nx * -mx + nz * -mz > 0 ? 1 : -1;
    for (const ry of [0.28, 1.0, 1.62]) {
      rails.push({
        pos: new THREE.Vector3(mx + nx * sgn * yardOffset, ry, mz + nz * sgn * yardOffset),
        len,
        angle,
      });
    }
    const postN = Math.max(2, Math.round(len / 2.4) + 1);
    for (let i = 0; i < postN; i++) {
      const d = (i / (postN - 1)) * len;
      posts.push(
        new THREE.Vector3(
          x1 + ux * d + nx * sgn * (PT / 2 + 0.045),
          0,
          z1 + uz * d + nz * sgn * (PT / 2 + 0.045)
        )
      );
    }
  }

  const pickets = new THREE.InstancedMesh(picketGeo, picketMat, placements.length);
  placements.forEach((m, i) => {
    pickets.setMatrixAt(i, m);
    pickets.setColorAt(i, colors[i]);
  });
  pickets.instanceMatrix.needsUpdate = true;
  if (pickets.instanceColor) pickets.instanceColor.needsUpdate = true;
  pickets.castShadow = true;
  pickets.receiveShadow = true;
  group.add(pickets);

  for (const r of rails) {
    const geo = new THREE.BoxGeometry(r.len, 0.089, 0.038);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * 0.6, uv.getX(i) * 2.5);
    const rail = new THREE.Mesh(geo, lumberMat);
    rail.position.copy(r.pos);
    rail.rotation.y = r.angle;
    rail.castShadow = true;
    rail.receiveShadow = true;
    group.add(rail);
  }
  const postGeo = new THREE.BoxGeometry(0.089, 1.9, 0.089);
  postGeo.translate(0, 0.95, 0);
  for (const p of posts) {
    const post = new THREE.Mesh(postGeo, lumberMat);
    post.position.copy(p);
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);
  }
  mergeStaticMeshes(group);
  return group;
}
