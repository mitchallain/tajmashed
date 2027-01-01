import * as THREE from 'three';

// Scanned textures (CC0: see scans/CREDITS.md). Start loading early in the boot: it only costs the wait
// that's left when the shed is built. Files that fail or are late give null, and the painted texture
// (textures.ts) is used instead.

const TIMEOUT_MS = 5000;

export async function loadScanTexture(url: string, colorSpace: THREE.ColorSpace): Promise<THREE.Texture> {
  const t = await new THREE.TextureLoader().loadAsync(url);
  t.colorSpace = colorSpace;
  t.anisotropy = 8;
  return t;
}

/** `files`, or null if they fail or take too long. */
export function scanOrNull<T>(files: Promise<T>): Promise<T | null> {
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS));
  return Promise.race([files, late]).catch(() => null);
}
