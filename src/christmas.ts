import * as THREE from 'three';
import type { DogController } from './scene/dog';
import type { EnvironmentController } from './scene/environment';
import type { LightingController } from './scene/lighting';
import type { ShedController } from './scene/shed';
import { createBreath, type Breath } from './scene/breath';
import { createSnowfall, MAX_FLAKES, type Snowfall } from './scene/snowfall';
import { createXmasDecor, type XmasDecor } from './scene/xmasDecor';
import { createXmasLights, type XmasLights } from './scene/xmasLights';
import { createSantaHat, type SantaHat } from './scene/santaHat';
import { excludeFromSnow, setSnowCoat, setSnowState, setXmasShaders, snowOpenness } from './scene/snowShader';
import { stepSnowCoat } from './scene/snowCoat';
import { SHED } from './scene/dimensions';
import { SNOW_RES } from './scene/trample';
import { insideShed, setYardExtraObstacles } from './scene/yard';

// Christmas mode: snow falling from an overcast sky, a blanket of it on the yard and the roof
// (footprints and all), multicoloured lights along the eaves, wreaths on the doors, a garland over
// the window, a snowman on the lawn and a Santa hat on the pup, who snaps at snowflakes and shakes
// the snow off.
//
// Switching on: the sky clouds over and the snow starts at once; the lights come on bulb by bulb,
// the decorations pop in, and the snow settles over the next minute. Switching off reverses it
// (the snow melts in a few seconds). Every piece follows its own eased amount, so they overlap.
//
// The snow and the lights' glow live in the Christmas variant of every lit shader (snowShader.ts),
// so the mode costs nothing while it's off. Switching it on first compiles that variant in the
// background (`compile`) and holds the picture still until it's ready (a fraction of a second);
// once the mode has fully faded out, the plain variant comes back the same way.

export interface ChristmasModeDeps {
  scene: THREE.Scene;
  lighting: LightingController;
  environment: EnvironmentController;
  shed: ShedController;
  dog: DogController;
  /** Compile the scene's programs in the background (see compileForComposer in main.ts). */
  compile: () => Promise<unknown>;
}

export interface ChristmasMode {
  readonly on: boolean;
  /** `instant`: jump straight to the end state (page load with the mode remembered as on). */
  set(on: boolean, instant?: boolean): void;
  /** Snow lying where this point is (for footprints, puffs, crunchy steps). */
  snowAt(x: number, y: number, z: number): boolean;
  /** Snow cover 0..1. */
  readonly cover: number;
  /** Snow on the pup's back 0..1 (see snowCoat.ts). */
  readonly coat: number;
  /** Snow is lying thick enough for paw prints (rather than flattened grass). */
  readonly printing: boolean;
  /** Fraction of the flakes drawn (quality: the grass density knob). */
  setDetail(fraction: number): void;
  /** Make everything visible for a moment so its shaders compile with the rest; returns a restore. */
  prewarm(): () => void;
  /** Shaders are compiling for a switch of the mode: don't render (the last frame stays up). */
  readonly holding: boolean;
  /**
   * Per frame (simulation time; paused with photo mode's pause). `night` 0..1 is how dark it is;
   * `camera` places the falling snow; `soffit` 0..1 is how bright the soffit downlights are.
   */
  update(dt: number, elapsed: number, night: number, camera: THREE.Camera, soffit: number): void;
  readonly snowfall: Snowfall;
  readonly lights: XmasLights;
  readonly decor: XmasDecor;
  readonly hat: SantaHat;
  /** The pup's breath in the cold. */
  readonly breath: Breath;
  /** Debug: the eased amounts. */
  readonly state: Readonly<Record<'weather' | 'fall' | 'cover' | 'lights' | 'decor' | 'coat', number>>;
}

/** Seconds for each piece to come in / go out. */
const RATES = {
  weather: [4, 4],
  fall: [2.5, 3],
  cover: [55, 9],
  lights: [2.6, 0.9],
  decor: [0.9, 0.6],
} as const;
/** The bulbs' light on nearby surfaces (scales tjXmasGlow). */
const GLOW = 0.12;

export function createChristmasMode(deps: ChristmasModeDeps): ChristmasMode {
  const { scene, lighting, environment, shed, dog } = deps;
  const snowfall = createSnowfall();
  const lights = createXmasLights();
  const decor = createXmasDecor();
  const hat = createSantaHat();
  const breath = createBreath();
  const breathing = { cold: 0, nose: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 0, pant: 0 };
  scene.add(breath.points, snowfall.falling, snowfall.puffs, lights.group, decor.group);
  shed.doorLeaves[0].add(decor.wreaths[0]);
  shed.doorLeaves[1].add(decor.wreaths[1]);
  dog.headAttachment.add(hat.group);
  lights.setGarlandLights(decor.garlandLights);
  // The snowman's snow is snow already; the decorations are under the eaves or shouldn't frost over
  excludeFromSnow(lights.group);
  excludeFromSnow(decor.wreaths[0]);
  excludeFromSnow(decor.wreaths[1]);
  excludeFromSnow(hat.group);
  decor.group.traverse((o) => {
    // (the snowman's stick arms may catch a little snow)
    if (o instanceof THREE.Mesh && o.name !== 'SnowmanArms') excludeFromSnow(o.material as THREE.Material);
  });

  let on = false;
  const amt = { weather: 0, fall: 0, cover: 0, lights: 0, decor: 0, coat: 0 };
  const coatIn = { fall: 0, open: 0, indoors: false, speed: 0, shake: 0, on: false };
  /** The Christmas shader variant is in use. */
  let variant = false;
  let compiling = false;
  let prewarmRestore: (() => void) | null = null;
  const switchVariant = (want: boolean, background: boolean): void => {
    variant = want;
    if (setXmasShaders(scene, want) === 0 || !background) return;
    compiling = true;
    // (hidden pieces wouldn't be compiled: show them for the compile call)
    prewarmRestore = mode.prewarm();
    const done = (): void => {
      compiling = false;
    };
    const p = deps.compile();
    prewarmRestore();
    prewarmRestore = null;
    p.then(done, done);
  };
  let printing = false;
  let booted = false;
  let obstacleSet = false;
  let flakeFraction = 1;
  const ambient = new THREE.Color();

  const ease = (v: number, target: number, rates: readonly [number, number], dt: number): number => {
    if (v === target) return v;
    const sec = target > v ? rates[0] : rates[1];
    const step = dt / sec;
    return target > v ? Math.min(target, v + step) : Math.max(target, v - step);
  };
  const smooth = (x: number): number => x * x * (3 - 2 * x);

  const mode: ChristmasMode = {
    get on() {
      return on;
    },
    set(next: boolean, instant = false) {
      on = next;
      if (instant) {
        const v = on ? 1 : 0;
        amt.weather = amt.fall = amt.cover = amt.lights = amt.decor = v;
        if (!on) amt.coat = 0;
        // (before the first frames: the boot's own compile picks the variant up)
        if (on !== variant) switchVariant(on, booted);
      }
    },
    get holding() {
      return compiling;
    },
    snowAt(x: number, y: number, z: number) {
      return amt.cover > 0.35 && snowOpenness(x, y, z) > 0.5;
    },
    get cover() {
      return amt.cover;
    },
    get coat() {
      return amt.coat;
    },
    get printing() {
      return printing;
    },
    setDetail(fraction: number) {
      flakeFraction = THREE.MathUtils.clamp(fraction, 0.1, 1);
      snowfall.setMaxFlakes(MAX_FLAKES * flakeFraction);
    },
    prewarm() {
      const objs: THREE.Object3D[] = [breath.points, snowfall.falling, snowfall.puffs, lights.group, decor.group, decor.wreaths[0], decor.wreaths[1], hat.group];
      const was = objs.map((o) => o.visible);
      const shown: THREE.Object3D[] = [];
      for (const o of objs) {
        o.traverse((c) => {
          if (!c.visible) {
            c.visible = true;
            shown.push(c);
          }
        });
      }
      return () => {
        for (const c of shown) c.visible = false;
        objs.forEach((o, i) => (o.visible = was[i]));
      };
    },
    update(dt: number, elapsed: number, night: number, camera: THREE.Camera, soffit: number) {
      booted = true;
      const fadedOut = amt.weather + amt.fall + amt.cover + amt.lights + amt.decor + amt.coat === 0;
      // Christmas shaders for as long as anything of the mode shows; nothing moves while they compile
      if (!compiling && (on || !fadedOut) !== variant) switchVariant(on || !fadedOut, true);
      if (compiling) dt = 0;
      const target = on ? 1 : 0;
      amt.weather = ease(amt.weather, target, RATES.weather, dt);
      amt.fall = ease(amt.fall, target, RATES.fall, dt);
      amt.cover = ease(amt.cover, target, RATES.cover, dt);
      amt.lights = ease(amt.lights, target, RATES.lights, dt);
      amt.decor = ease(amt.decor, target, RATES.decor, dt);
      // The snow on the pup's back
      const p = dog.group.position;
      coatIn.fall = amt.fall;
      coatIn.open = snowOpenness(p.x, p.y + 0.35, p.z);
      coatIn.indoors = insideShed(p.x, p.z);
      coatIn.speed = dog.speed;
      coatIn.shake = dog.shakeAmount;
      coatIn.on = on;
      amt.coat = stepSnowCoat(amt.coat, dt, coatIn);
      setSnowCoat(amt.coat);
      dog.setCoatSnow(amt.coat);
      const weather = smooth(amt.weather);
      const cover = amt.cover;
      const active = amt.weather + amt.fall + amt.cover + amt.lights + amt.decor + amt.coat > 0;

      if (weather !== lighting.overcast) {
        lighting.setOvercast(weather);
        scene.environmentIntensity = lighting.getEnvironmentIntensity();
      }
      environment.setSnowCover(cover);
      decor.setSnowCover(smooth(cover));
      decor.setShown(amt.decor);
      hat.setShown(amt.decor);
      if (active) hat.update(dt);
      // The bulbs' light on surfaces: faint by day, the show after dark
      const glow = amt.lights > 0 ? GLOW * (0.12 + 0.88 * night) : 0;
      setSnowState(cover, amt.lights, elapsed, glow);
      lights.group.visible = amt.lights > 0 || amt.decor > 0;

      snowfall.setAmount(smooth(amt.fall));
      if (!active) breath.points.visible = false;
      else {
        lighting.getAmbientEstimate(ambient);
        snowfall.setLight(ambient, glow);
        snowfall.setHeroFlake(dog.snowFlake?.pos ?? null);
        snowfall.update(dt, elapsed, camera);
        // (gone with the clouds, before the mode has quite faded out)
        breathing.cold = weather;
        breathing.speed = dog.speed;
        breathing.pant = dog.pantAmount;
        dog.getNose(breathing.nose, breathing.dir);
        // (the soffit downlights catch it in front of the doors)
        const n = breathing.nose;
        const lit = soffit * (1 - THREE.MathUtils.smoothstep(Math.abs(n.z - SHED.halfD - 0.4), 0.4, 1.6)) * (1 - THREE.MathUtils.smoothstep(Math.abs(n.x), SHED.halfW, SHED.halfW + 1));
        ambient.r += 0.6 * lit;
        ambient.g += 0.42 * lit;
        ambient.b += 0.24 * lit;
        breath.update(dt, breathing, ambient, glow);
      }
      dog.setSnowing(on && amt.fall > 0.5);

      // The snowman is in the way only while it's there
      const wantObstacle = amt.decor > 0.5;
      if (wantObstacle !== obstacleSet) {
        obstacleSet = wantObstacle;
        setYardExtraObstacles(wantObstacle ? [decor.snowman] : []);
      }

      // Footprints: once there's snow to press, the trample field goes finer and slower to recover
      // (falling snow fills the prints in over a minute or two); back to grass presses after a thaw
      const wantPrints = cover > 0.3;
      if (wantPrints !== printing) {
        printing = wantPrints;
        environment.trample.setResolution(wantPrints ? SNOW_RES : 512);
        environment.trample.setRecoverTime(wantPrints ? 75 : 7);
        environment.trample.clear();
      }
    },
    snowfall,
    lights,
    decor,
    hat,
    breath,
    get state() {
      return amt;
    },
  };
  mode.setDetail(1);
  // Start hidden (nothing drawn while the mode is off)
  hat.setShown(0);
  lights.group.visible = false;
  return mode;
}
