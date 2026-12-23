import * as THREE from 'three';

/**
 * Switch a shader variant (a `#define`) on / off for every MeshStandard / MeshPhysical material
 * under `root`, plus any material flagged `userData[awareFlag]` (which brings its own code for the
 * variant). Returns how many materials changed: they recompile on their next use (see compileAsync).
 * Christmas mode (TJ_XMAS) and rain (TJ_RAIN) use it so that while off they cost nothing.
 */
export function setLitDefine(root: THREE.Object3D, define: string, on: boolean, awareFlag?: string): number {
  const seen = new Set<THREE.Material>();
  let changed = 0;
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      if (seen.has(m)) continue;
      seen.add(m);
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial && !(awareFlag && m.userData[awareFlag])) continue;
      const has = m.defines?.[define] !== undefined;
      if (has === on) continue;
      if (on) m.defines = { ...(m.defines ?? {}), [define]: '' };
      else if (m.defines) {
        const rest = { ...m.defines };
        delete rest[define];
        m.defines = rest;
      }
      m.needsUpdate = true;
      changed++;
    }
  });
  return changed;
}

/** Set a define on every material under `root` (or on one material), e.g. an opt-out. */
export function markDefine(root: THREE.Object3D | THREE.Material, define: string): void {
  const mark = (m: THREE.Material): void => {
    if (m.defines?.[define] !== undefined) return;
    m.defines = { ...(m.defines ?? {}), [define]: '' };
    m.needsUpdate = true;
  };
  if (root instanceof THREE.Material) {
    mark(root);
    return;
  }
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) mark(m);
  });
}
