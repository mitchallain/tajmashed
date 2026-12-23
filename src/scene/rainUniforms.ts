/**
 * Rain mode's state shared by every lit material (see rainShader.ts) and the rain particles:
 * - `rainState`: x = how wet the surfaces out under the sky are 0..1, y = how far the puddles have
 *   spread 0..1, z = time (s, for the ripples), w = how hard it's raining 0..1 (ripple rate).
 * - `coatState`: x = how wet the pup's coat is 0..1.
 * All 0 = dry: the patched shaders then skip their rain code entirely.
 */
export const rainState = new Float32Array(4);
export const coatState = new Float32Array(4);
