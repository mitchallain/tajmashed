// Bakes the dog's marching-cubes fur meshes off the main thread (see startDogFurBake in ./dog).
// Receives the part ids to bake; replies with their typed arrays (transferred) or { error }.
import { bakeDogFur, dogFurTransferables, type DogFurPartId } from './dog';

self.onmessage = (e: MessageEvent<DogFurPartId[]>) => {
  try {
    const bake = bakeDogFur(e.data);
    self.postMessage(bake, { transfer: dogFurTransferables(bake) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
};
