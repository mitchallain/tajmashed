import * as THREE from 'three';
import { mulberry32 } from './noise.ts';

/**
 * A single tapered ribbon, instanced at area-weighted points on the rest mesh. Only the roots
 * are stored; the shader grows each hair along the skinned comb and faces it toward the camera.
 * Random (not triangle) order lets us thin the groom with instanceCount without bald patches.
 */
export function buildGuardHairs(src: THREE.BufferGeometry, count: number, seed: number): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  const ribbon: number[] = [];
  const indices: number[] = [];
  const segments = 4;
  for (let i = 0; i <= segments; i++) {
    const h = i / segments;
    ribbon.push(h, -1, 0, h, 1, 0);
    const a = i * 2;
    if (i < segments) indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3));
  geo.setIndex(indices);

  const index = src.getIndex()!;
  const pos = src.getAttribute('position');
  const length = src.getAttribute('furLength');
  const areas = new Float64Array(index.count / 3);
  const p = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  let total = 0;
  for (let t = 0; t < areas.length; t++) {
    const a = index.getX(t * 3), b = index.getX(t * 3 + 1), c = index.getX(t * 3 + 2);
    // Skip bare triangles (including the negative length used to mark the mouth interior).
    if (Math.min(length.getX(a), length.getX(b), length.getX(c)) > 0.002) {
      p.fromBufferAttribute(pos, a);
      ab.fromBufferAttribute(pos, b).sub(p);
      ac.fromBufferAttribute(pos, c).sub(p);
      total += ab.cross(ac).length(); // twice the area; the common factor cancels
    }
    areas[t] = total;
  }
  geo.instanceCount = total > 0 ? count : 0;
  const attributes = ['position', 'normal', 'color', 'furLength', 'furComb', 'furGrizzle'];
  if (src.hasAttribute('skinIndex')) attributes.push('skinIndex', 'skinWeight');
  const fields = attributes.map((name) => {
    const source = src.getAttribute(name);
    const size = source.itemSize;
    const data = new Float32Array(count * size);
    geo.setAttribute(name === 'position' ? 'hairRoot' : name, new THREE.InstancedBufferAttribute(data, size));
    return { source, size, data, skin: name === 'skinIndex' || name === 'skinWeight' };
  });
  const rng = mulberry32(seed);
  for (let i = 0; i < geo.instanceCount; i++) {
    const target = rng() * total;
    let lo = 0, hi = areas.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (areas[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    const a = index.getX(lo * 3), b = index.getX(lo * 3 + 1), c = index.getX(lo * 3 + 2);
    const r = Math.sqrt(rng()), u = 1 - r, v = r * rng(), w = r - v;
    // The three corners can name different bones. Keep a complete index/weight tuple from
    // the dominant corner of the fine triangle rather than interpolating bone IDs.
    const root = u >= v && u >= w ? a : v >= w ? b : c;
    for (const { source, size, data, skin } of fields) {
      for (let j = 0; j < size; j++) {
        data[i * size + j] = skin ? source.getComponent(root, j) :
          source.getComponent(a, j) * u + source.getComponent(b, j) * v + source.getComponent(c, j) * w;
      }
    }
  }
  return geo;
}
