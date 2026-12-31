// Shared types, z-slab partitioning/merging, and IndexedDB cache for the dog's marching-cubes
// fur bake. Pure TypeScript (no DOM or three.js imports) so tests can run under `node --test`.

/** Baked plain mesh (positions, normals, indices) extracted from an SDF. */
export interface PlainMeshData {
  position: Float32Array;
  normal: Float32Array;
  index: Uint16Array | Uint32Array;
}

/** Baked fur mesh as plain typed arrays (transferable from the bake worker). */
export interface FurMeshData extends PlainMeshData {
  color: Float32Array;
  furLength: Float32Array;
  furComb: Float32Array;
  furGrizzle: Float32Array;
}

export type DogFurPartId = 'body' | 'head' | 'earL' | 'earR';
export type DogFurBake = Record<DogFurPartId, FurMeshData[]>;

/** Work unit posted to dogFur.worker.ts: either whole parts or one z-slab of the body mesh. */
export type DogFurTask =
  | { kind: 'parts'; parts: readonly DogFurPartId[] }
  | { kind: 'bodySlab'; kRange: readonly [number, number] };

/**
 * Split a lattice of `nz` Z-planes (`0 .. nz - 1`) into `count` contiguous slabs whose interior
 * boundaries are aligned to `align` (a multiple of the coarsest LOD stride, 2) so both fine and
 * coarse marching-cubes passes partition every cell cleanly with zero overlap or gaps.
 *
 * Weights bias the splits toward the front/middle torso of the body where the SDF surface is
 * densest (the rear `-Z` end is mostly the thin tail).
 */
export function bodySlabRanges(nz: number, count: number, align = 2): [number, number][] {
  const last = nz - 1;
  if (count <= 1 || last < align * 2) return [[0, last]];
  // Cumulative Z fractions chosen to balance triangle/SDF work across the body grid (tail -> chest)
  const cuts: readonly number[] =
    count === 2 ? [0.58] : count === 3 ? [0.43, 0.7] : Array.from({ length: count - 1 }, (_, i) => (i + 1) / count);
  const ranges: [number, number][] = [];
  let prev = 0;
  for (const frac of cuts) {
    const raw = Math.round((last * frac) / align) * align;
    const next = Math.min(last - align, Math.max(prev + align, raw));
    if (next <= prev || next >= last) continue;
    ranges.push([prev, next]);
    prev = next;
  }
  ranges.push([prev, last]);
  return ranges;
}

/** Merge several z-slabs of a fur mesh into one indexed buffer (preserving all vertex attributes). */
export function mergeFurMeshData(slabs: readonly FurMeshData[]): FurMeshData {
  if (slabs.length === 1) return slabs[0];
  let totalVerts = 0;
  let totalIndices = 0;
  for (const s of slabs) {
    totalVerts += s.position.length / 3;
    totalIndices += s.index.length;
  }
  const position = new Float32Array(totalVerts * 3);
  const normal = new Float32Array(totalVerts * 3);
  const color = new Float32Array(totalVerts * 3);
  const furLength = new Float32Array(totalVerts);
  const furComb = new Float32Array(totalVerts * 3);
  const furGrizzle = new Float32Array(totalVerts);
  const index = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const s of slabs) {
    const vCount = s.position.length / 3;
    position.set(s.position, vOff * 3);
    normal.set(s.normal, vOff * 3);
    color.set(s.color, vOff * 3);
    furLength.set(s.furLength, vOff);
    furComb.set(s.furComb, vOff * 3);
    furGrizzle.set(s.furGrizzle, vOff);
    const srcIdx = s.index;
    for (let i = 0; i < srcIdx.length; i++) index[iOff + i] = srcIdx[i] + vOff;
    vOff += vCount;
    iOff += srcIdx.length;
  }
  return { position, normal, color, furLength, furComb, furGrizzle, index };
}

const PART_IDS: readonly DogFurPartId[] = ['body', 'head', 'earL', 'earR'];

function isValidMeshData(v: unknown): v is FurMeshData {
  if (!v || typeof v !== 'object') return false;
  const d = v as Record<string, unknown>;
  if (
    !(d.position instanceof Float32Array) ||
    !(d.normal instanceof Float32Array) ||
    !(d.color instanceof Float32Array) ||
    !(d.furLength instanceof Float32Array) ||
    !(d.furComb instanceof Float32Array) ||
    !(d.furGrizzle instanceof Float32Array) ||
    !(d.index instanceof Uint16Array || d.index instanceof Uint32Array)
  ) {
    return false;
  }
  const n = d.furLength.length;
  return (
    n > 0 &&
    d.position.length === n * 3 &&
    d.normal.length === n * 3 &&
    d.color.length === n * 3 &&
    d.furComb.length === n * 3 &&
    d.furGrizzle.length === n &&
    d.index.length > 0
  );
}

/** Validate a cached DogFurBake loaded from IndexedDB before passing it to createDog(). */
export function isValidDogFurBake(v: unknown): v is DogFurBake {
  if (!v || typeof v !== 'object') return false;
  const rec = v as Record<string, unknown>;
  return PART_IDS.every((id) => {
    const lods = rec[id];
    return Array.isArray(lods) && lods.length === 2 && lods.every(isValidMeshData);
  });
}

const DB_NAME = 'tajmashed.dogFur.v1';
const STORE_NAME = 'bakes';

function openFurCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Load a previously baked fur mesh bundle keyed by source content hash, or null on miss/error. */
export async function loadCachedDogFur(hash: string): Promise<DogFurBake | null> {
  const db = await openFurCacheDb();
  if (!db) return null;
  try {
    return await new Promise<DogFurBake | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(hash);
      req.onsuccess = () => resolve(isValidDogFurBake(req.result) ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** Persist the baked fur meshes under `hash` and clear any older hashes so storage stays bounded. */
export async function saveCachedDogFur(hash: string, bake: DogFurBake): Promise<void> {
  const db = await openFurCacheDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      store.put(bake, hash);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Ignore storage quota or private-mode failures
  } finally {
    db.close();
  }
}
