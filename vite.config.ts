import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// Content hash of every source module that affects the marching-cubes dog fur bake.
// Used to key the browser's IndexedDB bake cache so repeat visits skip worker baking
// without ever serving stale geometry after a dog edit.
function computeDogFurHash(): string {
  const h = createHash('sha256');
  for (const file of [
    'src/scene/dog.ts',
    'src/scene/dogFurMesh.ts',
    'src/scene/dogSkeleton.ts',
    'src/scene/noise.ts',
    'src/scene/mathUtil.ts',
  ]) {
    h.update(file);
    h.update('\0');
    h.update(readFileSync(file));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 12);
}

export default defineConfig({
  define: {
    __DOG_FUR_HASH__: JSON.stringify(computeDogFurHash()),
  },
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
  },
});
