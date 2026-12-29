import * as THREE from 'three';
import type { DogController } from './scene/dog';
import type { LightingController } from './scene/lighting';
import type { DripSite } from './scene/canopyDrips';
import { createRainfall, type Rainfall } from './scene/rainfall';
import { POOL_LEVEL, poolDepth, rainOpenness, setRainShaders, setRainState } from './scene/rainShader';

// Rain mode: the sky clouds over, rain sets in, the yard soaks it up (dark, glossy brick, wood and
// soil, a shining metal roof), puddles spread across the brick apron and the bare lawn with
// raindrop rings in them, and water drips off the eaves. The pup gets wet whenever it's out in it
// (a darker, glossier coat that dries slowly under the roof), stays under the roof when left to
// itself, and shakes the water off when it gets back from a fetch.
//
// Switching on: the clouds gather over a few seconds and the rain starts once they're in; the
// surfaces soak through in about 15 s and the puddles take a minute. Switching off: the rain stops
// at once, the sky clears, the eaves and the trees drip on, and the yard dries over the next minute
// or so.
//
// Like Christmas mode, the wet look lives in a variant of every lit shader (rainShader.ts), so the
// mode costs nothing while it's off; switching compiles the variant in the background and holds
// the picture still until it's ready.

export interface RainModeDeps {
  scene: THREE.Scene;
  lighting: LightingController;
  dog: DogController;
  /** Where the trees drip. */
  canopy: readonly DripSite[];
  /** Compile the scene's programs in the background (see compileForComposer in main.ts). */
  compile: () => Promise<unknown>;
}

export interface RainMode {
  readonly on: boolean;
  /** `instant`: jump straight to the end state (page load with the mode remembered as on). */
  set(on: boolean, instant?: boolean): void;
  /** Rain is falling on this point now (out from under the roof). */
  rainingAt(x: number, y: number, z: number): boolean;
  /** This point is out in the open and wet (raining, or not dried off yet). */
  wetAt(x: number, y: number, z: number): boolean;
  /** There's a puddle in the lawn here (one of the hollows has filled). */
  puddleAt(x: number, z: number): boolean;
  /** Surfaces out in the open are wet 0..1. */
  readonly wet: number;
  /** How hard it's raining 0..1. */
  readonly fall: number;
  /** How fast the eaves and the trees drip 0..1 (they go on for a minute after the rain). */
  readonly drip: number;
  /** The rainy sky 0..1. */
  readonly weather: number;
  /** How wet the pup is 0..1. */
  readonly coat: number;
  /** The pup shook itself: most of the water flies off (spray at `center`). */
  shookOff(center: THREE.Vector3): void;
  /** Fraction of the streaks and splashes drawn (quality: the grass density knob). */
  setDetail(fraction: number): void;
  /** Make everything visible for a moment so its shaders compile with the rest; returns a restore. */
  prewarm(): () => void;
  /** Shaders are compiling for a switch of the mode: don't render (the last frame stays up). */
  readonly holding: boolean;
  /**
   * Per frame (simulation time; paused with photo mode's pause). `soffit` 0..1: how bright the
   * soffit downlights are (the rain shows in their beams).
   */
  update(dt: number, elapsed: number, camera: THREE.Camera, soffit: number): void;
  readonly rainfall: Rainfall;
  /** Debug: the eased amounts. */
  readonly state: Readonly<Record<'weather' | 'fall' | 'wet' | 'puddles' | 'coat', number>>;
}

/** Seconds for each piece to come in / go out. */
const RATES = {
  weather: [5, 7],
  fall: [3, 2.5],
  wet: [16, 80],
  puddles: [60, 45],
} as const;
/** Seconds out in the rain to soak the pup, and to dry off under the roof. */
const COAT_SOAK = 9;
const COAT_DRY = 180;
/** Fraction of the water a shake gets rid of (a real dog's is ~70 %). */
const SHAKE_SHEDS = 0.7;

export function createRainMode(deps: RainModeDeps): RainMode {
  const { scene, lighting, dog } = deps;
  const rainfall = createRainfall(deps.canopy);
  scene.add(rainfall.streaks, rainfall.drips, rainfall.splashes, rainfall.spray);

  let on = false;
  const amt = { weather: 0, fall: 0, wet: 0, puddles: 0, coat: 0 };
  let variant = false;
  let compiling = false;
  let booted = false;
  const ambient = new THREE.Color();
  const dogProbe = new THREE.Vector3();

  const switchVariant = (want: boolean, background: boolean): void => {
    variant = want;
    if (setRainShaders(scene, want) === 0 || !background) return;
    compiling = true;
    const restore = mode.prewarm();
    const done = (): void => {
      compiling = false;
    };
    const p = deps.compile();
    restore();
    p.then(done, done);
  };

  const ease = (v: number, target: number, rates: readonly [number, number], dt: number): number => {
    if (v === target) return v;
    const sec = target > v ? rates[0] : rates[1];
    const step = dt / sec;
    return target > v ? Math.min(target, v + step) : Math.max(target, v - step);
  };
  const smooth = (x: number): number => x * x * (3 - 2 * x);

  const mode: RainMode = {
    get on() {
      return on;
    },
    set(next: boolean, instant = false) {
      on = next;
      if (instant) {
        const v = on ? 1 : 0;
        amt.weather = amt.fall = amt.wet = amt.puddles = v;
        if (!on) amt.coat = 0;
        if (on !== variant) switchVariant(on, booted);
      }
    },
    rainingAt(x: number, y: number, z: number) {
      return amt.fall > 0.2 && rainOpenness(x, y, z) > 0.5;
    },
    wetAt(x: number, y: number, z: number) {
      return amt.wet > 0.3 && rainOpenness(x, y, z) > 0.5;
    },
    puddleAt(x: number, z: number) {
      return amt.wet > 0.3 && amt.puddles > 0.05 && poolDepth(x, z) > POOL_LEVEL(smooth(amt.puddles)) + 0.03;
    },
    get wet() {
      return amt.wet;
    },
    get fall() {
      return amt.fall;
    },
    get drip() {
      // (squared: brisk at first, then a drop here and there)
      return Math.max(smooth(amt.fall), amt.wet * amt.wet);
    },
    get weather() {
      return amt.weather;
    },
    get coat() {
      return amt.coat;
    },
    shookOff(center: THREE.Vector3) {
      if (amt.coat < 0.05) return;
      rainfall.shakeOff(center, amt.coat);
      amt.coat *= 1 - SHAKE_SHEDS;
    },
    setDetail(fraction: number) {
      rainfall.setDetail(fraction);
    },
    get holding() {
      return compiling;
    },
    prewarm() {
      const objs = [rainfall.streaks, rainfall.drips, rainfall.splashes, rainfall.spray];
      const was = objs.map((o) => o.visible);
      for (const o of objs) o.visible = true;
      return () => objs.forEach((o, i) => (o.visible = was[i]));
    },
    update(dt: number, elapsed: number, camera: THREE.Camera, soffit: number) {
      booted = true;
      const active = amt.weather + amt.fall + amt.wet + amt.puddles + amt.coat > 0;
      if (!compiling && (on || active) !== variant) switchVariant(on || active, true);
      if (compiling) dt = 0;

      amt.weather = ease(amt.weather, on ? 1 : 0, RATES.weather, dt);
      // (the rain waits for the clouds)
      amt.fall = ease(amt.fall, on && amt.weather > 0.45 ? 1 : 0, RATES.fall, dt);
      amt.wet = ease(amt.wet, amt.fall > 0.3 ? 1 : 0, RATES.wet, dt);
      amt.puddles = ease(amt.puddles, amt.fall > 0.3 ? 1 : 0, RATES.puddles, dt);

      // The pup's coat: soaks while it's out in the rain, dries slowly otherwise
      const p = dog.group.position;
      dogProbe.set(p.x, p.y + 0.35, p.z);
      if (amt.fall > 0.2 && rainOpenness(dogProbe.x, dogProbe.y, dogProbe.z) > 0.5) {
        amt.coat = Math.min(1, amt.coat + (dt * amt.fall) / COAT_SOAK);
      } else if (amt.coat > 0) {
        amt.coat = Math.max(0, amt.coat - dt / COAT_DRY);
      }
      dog.setCoatWet(amt.coat);
      dog.setRaining(on && amt.fall > 0.5);

      const weather = smooth(amt.weather);
      if (weather !== lighting.rain) {
        lighting.setRain(weather);
        scene.environmentIntensity = lighting.getEnvironmentIntensity();
      }
      setRainState(smooth(amt.wet), smooth(amt.puddles), elapsed % 600, amt.fall, amt.coat);

      rainfall.setAmount(smooth(amt.fall));
      rainfall.setDrip(mode.drip);
      if (active || on) {
        lighting.getAmbientEstimate(ambient);
        rainfall.setLight(ambient.multiplyScalar(0.8), soffit);
        rainfall.update(dt, elapsed, camera);
      }
    },
    rainfall,
    get state() {
      return amt;
    },
  };
  return mode;
}
