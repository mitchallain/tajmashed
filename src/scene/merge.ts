import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface MergeOptions {
  /** Subtrees left untouched (animated parts, interactive pivots, ...). */
  skip?: THREE.Object3D[];
}

const defaultOnBeforeCompile = THREE.Material.prototype.onBeforeCompile;

function isMergeable(o: THREE.Object3D): o is THREE.Mesh {
  if (!(o instanceof THREE.Mesh)) return false;
  if (o instanceof THREE.InstancedMesh || o instanceof THREE.SkinnedMesh || (o as THREE.Object3D & { isBatchedMesh?: boolean }).isBatchedMesh) return false;
  if (Array.isArray(o.material)) return false;
  const m = o.material as THREE.Material;
  // Transparent surfaces keep per-object depth sorting; custom shaders may depend on object-space positions.
  if (m.transparent || m.onBeforeCompile !== defaultOnBeforeCompile) return false;
  const g = o.geometry;
  // (geometry groups are ignored when a mesh has a single material, e.g. BoxGeometry's 6 faces)
  if (Object.keys(g.morphAttributes).length > 0) return false;
  if (o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
  return true;
}

/** Give a non-indexed geometry the sequential index 0..n-1 (same triangles). */
function ensureIndexed(g: THREE.BufferGeometry): void {
  if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
}

function signature(mesh: THREE.Mesh): string {
  const g = mesh.geometry;
  const attrs = Object.keys(g.attributes)
    .sort()
    .map((k) => `${k}:${g.attributes[k].itemSize}:${g.attributes[k].normalized ? 1 : 0}`)
    .join(',');
  return [
    (mesh.material as THREE.Material).uuid,
    mesh.castShadow ? 1 : 0,
    mesh.receiveShadow ? 1 : 0,
    mesh.renderOrder,
    mesh.userData.noAO ? 1 : 0,
    mesh.userData.interactive ?? '',
    mesh.frustumCulled ? 1 : 0,
    mesh.layers.mask,
    g.index ? 'i' : 'n',
    attrs,
  ].join('|');
}

/**
 * Merge every static, opaque mesh under `root` that shares a material (and shadow / AO flags)
 * into a single mesh expressed in `root`'s local space. Hundreds of tiny boards, trims and
 * hardware pieces collapse into a few dozen draw calls per pass (main, shadow, AO normals)
 * with identical shading.
 *
 * Returns the number of meshes removed.
 */
export function mergeStaticMeshes(root: THREE.Object3D, opts: MergeOptions = {}): number {
  const skip = new Set(opts.skip ?? []);
  root.updateMatrixWorld(true);
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert();

  const buckets = new Map<string, THREE.Mesh[]>();
  const visit = (o: THREE.Object3D): void => {
    if (skip.has(o) || !o.visible) return;
    if (o !== root && isMergeable(o)) {
      const key = signature(o);
      let list = buckets.get(key);
      if (!list) buckets.set(key, (list = []));
      list.push(o);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);

  let removed = 0;
  const rel = new THREE.Matrix4();
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos: THREE.BufferGeometry[] = [];
    for (const mesh of list) {
      rel.multiplyMatrices(rootInverse, mesh.matrixWorld);
      const g = mesh.geometry.clone();
      g.applyMatrix4(rel);
      // Mirrored transforms flip the triangle winding: three.js compensates per object via
      // gl.frontFace, which a merged mesh can't, so restore the winding in the index buffer.
      if (rel.determinant() < 0) {
        ensureIndexed(g);
        const idx = g.index!;
        for (let i = 0; i < idx.count; i += 3) {
          const b = idx.getX(i + 1);
          idx.setX(i + 1, idx.getX(i + 2));
          idx.setX(i + 2, b);
        }
      }
      geos.push(g);
    }
    // Index presence must match across the bucket for mergeGeometries
    const anyIndexed = geos.some((g) => g.index);
    if (anyIndexed) {
      for (const g of geos) ensureIndexed(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();

    const first = list[0];
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.name = `Merged:${first.name || (first.material as THREE.Material).type}`;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    mesh.frustumCulled = first.frustumCulled;
    mesh.layers.mask = first.layers.mask;
    mesh.userData = { ...first.userData, merged: list.length };
    root.add(mesh);

    for (const src of list) {
      detachPreservingChildren(src);
      removed++;
    }
  }
  root.updateMatrixWorld(true);
  return removed;
}

/** Remove a mesh from the graph; any children (lights, unmerged parts) move to a placeholder. */
function detachPreservingChildren(mesh: THREE.Mesh): void {
  const parent = mesh.parent;
  if (!parent) return;
  if (mesh.children.length > 0) {
    const holder = new THREE.Object3D();
    holder.name = mesh.name;
    holder.position.copy(mesh.position);
    holder.quaternion.copy(mesh.quaternion);
    holder.scale.copy(mesh.scale);
    holder.userData = mesh.userData;
    for (const c of [...mesh.children]) holder.add(c);
    parent.add(holder);
  }
  parent.remove(mesh);
}
