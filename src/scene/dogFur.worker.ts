// Bakes the dog's marching-cubes fur meshes off the main thread (see startDogFurBake in ./dog).
// Receives a DogFurTask (whole parts or one body z-slab); replies with transferred typed arrays or { error }.
import { bakeDogFurTask, dogFurTransferables, type DogFurTask } from './dog';

self.onmessage = (e: MessageEvent<DogFurTask>) => {
  try {
    const bake = bakeDogFurTask(e.data);
    self.postMessage(bake, { transfer: dogFurTransferables(bake) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
};
