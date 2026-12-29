/**
 * Christmas-mode state shared by every lit material (see snowShader.ts) and the bulb shader:
 * x = snow cover 0..1, y = the lights' switch-on progress 0..1, z = time (s, for the bulbs'
 * twinkle), w = strength of the bulbs' light on surfaces (0 by day). All 0 = Christmas mode off:
 * the patched shaders then skip their snow and glow code entirely.
 */
export const snowState = new Float32Array(4);

/** x = how much snow lies on the pup's back 0..1 (materials marked with markSnowCoat). */
export const snowCoatState = new Float32Array(4);
