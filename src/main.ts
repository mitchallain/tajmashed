import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SHED } from './scene/dimensions';
import { createTextures } from './scene/textures';
import { loadBrickScan } from './scene/scannedBrick';
import { loadWoodScan } from './scene/scannedWood';
import { createShed } from './scene/shed';
import { scanOrNull } from './scene/scans';
import { installInteriorLightMask } from './scene/interiorLightMask';
import { RoomBounce } from './scene/roomBounce';
import roomLightUrl from './scene/room-light.bin?url';
import { FUR_TUNING, createDog, startDogFurBake } from './scene/dog';
import { BALL_RADIUS, TAP_MAX_PX, TAP_MAX_SEC } from './scene/ball';
import { setBallBlocker, setSnowmanBlocker } from './scene/roomShadows';
import { createEnvironment } from './scene/environment';
import { createLighting } from './scene/lighting';
import { shaftStrength } from './lightShafts';
import { createDustMotes } from './scene/dustMotes';
import { createFireflies } from './scene/fireflies';
import { createButterflies } from './scene/butterflies';
import { createBirds } from './scene/birds';
import { enableSnowPrints, excludeFromSnow, installSnowShader, markSnowCoat, snowState } from './scene/snowShader';
import { createChristmasMode } from './christmas';
import { createRainMode } from './rain';
import { ENV_UNIFORMS } from './scene/noise';
import { createRoomProbe } from './scene/roomProbe';
import { createYardProbe } from './scene/yardProbe';
import { createPuddleReflection } from './scene/puddleReflection';
import { isSeason, nextSeason, type Season } from './scene/season';
import { coatState, enablePools, enablePuddles, excludeFromRain, installRainShader, markSoftWet, markWetCoat, rainState } from './scene/rainShader';
import { VISIBLE_YARD_BOUNDS, getPawSurface, getYardSurface, resolveYardCollision, sampleVisibleYardPoint, type XZ } from './scene/yard';
import { createSoundscape } from './audio/soundscape';
import { insideShed } from './audio/acoustics';
import { createAttractMode } from './attract';
import { createPupFollowCam, throughDoorway } from './pupFollowCam';
import { stepBack, walkFov, type Fit } from './cameraFraming';
import { createHud } from './ui/hud';
import { createLoader, nextPaint } from './ui/loader';
import { createSettingsPanel } from './ui/settingsPanel';
import { createPhotoMode } from './ui/photoMode';
import { roomExposure, type RoomLight } from './roomExposure';
import { createStillRefiner } from './stillRefiner';
import { clearFlight, planPortrait, shotOrder } from './pupPortrait';
import type { PortraitShot } from './pupPortrait';
import { QualityManager } from './quality';
import {
  PRESET_ORDER,
  detectGpu,
  loadSettings,
  presetFromUrl,
  saveSettings,
  settingsFromPreset,
  type QualitySettings,
} from './settings';

const loader = createLoader();

boot().catch((err: unknown) => {
  console.error(err);
  loader.fail(
    `Something went wrong while building the scene (${err instanceof Error ? err.message : String(err)}). Reload the page to try again.`
  );
});

function showFatalError(message: string): never {
  document.getElementById('loader')?.remove();
  const el = document.createElement('div');
  el.className = 'fatal-error';
  const heading = document.createElement('h2');
  heading.textContent = 'WebGL is unavailable';
  const msg = document.createElement('p');
  msg.textContent = message;
  const hint = document.createElement('p');
  hint.textContent =
    'Try enabling hardware acceleration in your browser settings, updating your GPU driver, or opening this page in a recent Chrome, Edge, Firefox or Safari.';
  el.append(heading, msg, hint);
  document.body.appendChild(el);
  throw new Error(message);
}

/**
 * Compile every material in the scene with the shader variants the composer actually uses: the
 * scene is drawn into an HDR render target, so three picks programs without tone mapping / sRGB
 * output (OutputPass applies those). Compiling against the canvas would build unused variants.
 */
function compileForComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<unknown> {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  // compileAsync builds the programs synchronously; the promise only waits for the driver
  const ready = renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(previous);
  return ready.finally(() => target.dispose());
}

/** Compile what's in the scene so far and upload its material textures (overlaps the fur bake). */
async function warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
  const ready = compileForComposer(renderer, scene, camera);
  const seen = new Set<THREE.Texture>();
  scene.traverse((obj) => {
    const material = (obj as THREE.Mesh).material;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const v of Object.values(m)) {
        if (v instanceof THREE.Texture && !seen.has(v)) {
          seen.add(v);
          renderer.initTexture(v);
        }
      }
    }
  });
  await ready;
}

/** Toggle-button state: the `.active` style plus `aria-pressed` for assistive tech. */
function setPressed(btn: HTMLElement, on: boolean): void {
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

async function boot(): Promise<void> {
  // The dog's marching-cubes fur bake is the biggest CPU stage: it runs in a worker while the
  // renderer, shed and yard are built here, and createDog() picks it up below
  const dogFur = startDogFurBake();
  const brickScan = loadBrickScan();
  const woodScan = loadWoodScan();

  // ===========================================================================
  // 1. RENDERER, SETTINGS, SCENE, CAMERA & CONTROLS
  // ===========================================================================
  await loader.step(0.03, 'Starting the renderer');
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
  const urlParams = new URLSearchParams(window.location.search);
  // Choose the shader once at boot. A late or missing bake (or ?bounce=off) uses analytic skylight.
  const roomBake = urlParams.get('bounce') === 'off' ? null : scanOrNull(fetch(roomLightUrl).then(async response => {
    if (!response.ok) throw Error(`Room light: ${response.status}`);
    return new RoomBounce(new Uint8Array(await response.arrayBuffer()));
  }));

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      // MSAA happens on the HDR scene target (see QualityManager), not the default framebuffer
      antialias: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    showFatalError(
      `Your browser could not create a WebGL context (${err instanceof Error ? err.message : String(err)}).`
    );
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Neutral, not AgX: compared on the same frames, AgX greys the winter sky and the Christmas bulbs, and
  // there are next to no clipped highlights for it to save. Materials and lights are tuned for this.
  renderer.toneMapping = THREE.NeutralToneMapping;
  // (the exposure follows the view: see roomExposure.ts)
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const gpu = detectGpu(renderer.getContext());
  const stored = loadSettings(gpu.tier);
  let settings: QualitySettings = stored.settings;
  let userChosen = stored.userChosen;
  // ?quality=low|medium|high|ultra overrides for this visit only (never saved)
  const urlPreset = presetFromUrl(urlParams);
  if (urlPreset) settings = settingsFromPreset(urlPreset, settings.showStats);

  const scene = new THREE.Scene();
  scene.environmentIntensity = 0.9;

  const camera = new THREE.PerspectiveCamera(walkFov(window.innerWidth / window.innerHeight), window.innerWidth / window.innerHeight, 0.06, 160);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  // Allow looking slightly upward from eye level (ground clipping is prevented by the y >= 0.25 clamp below)
  controls.maxPolarAngle = Math.PI * 0.56;
  controls.minDistance = 0.7;
  controls.maxDistance = 22;

  // ===========================================================================
  // 2. BUILD SCENE MODULES (yielding between stages so the loader can paint)
  // ===========================================================================
  await loader.step(0.08, 'Painting the siding');
  const textures = createTextures();

  await loader.step(0.13, 'Mixing the sky');
  // Christmas mode's snow and lights live in every lit shader (before anything compiles)
  installSnowShader();
  // ...and rain mode's wet look
  installRainShader();
  const lighting = createLighting(scene, renderer);
  // Added before the warm-up compile below (they're hidden by day)
  const fireflies = createFireflies();
  scene.add(fireflies.points);
  // Butterflies on sunny afternoons (no snow settling on their wings, no wet look)
  const butterflies = createButterflies();
  excludeFromSnow(butterflies.group);
  excludeFromRain(butterflies.group);
  scene.add(butterflies.group);
  const birds = createBirds();
  excludeFromSnow(birds.group);
  excludeFromRain(birds.group);
  scene.add(birds.group);
  const dustMotes = createDustMotes(lighting.sunLight);
  scene.add(dustMotes.points);

  await loader.step(0.18, 'Framing the shed');
  const bounce = await roomBake;
  installInteriorLightMask(bounce?.texture);
  const shed = createShed(textures, await brickScan, await woodScan);

  const yardSteps = ['Growing the pecan', 'Leafing out the oaks', 'Planting the tree line', 'Raking the leaves'];
  await loader.step(0.27, 'Mowing the lawn');
  const environment = await createEnvironment(textures, async (label) => {
    const i = label ? yardSteps.indexOf(label) : -1;
    await loader.step(0.27 + (0.33 * (i + 1)) / (yardSteps.length + 1), label ?? 'Planting the yard');
  });

  scene.add(environment.group);
  scene.add(shed.group);
  // Christmas mode: footprints in the snow on the lawn, the bricks and the steps; no snow on the ball
  for (const m of [...environment.snowPrintMaterials, ...shed.snowPrintMaterials]) enableSnowPrints(m, environment.trample.uniforms);
  excludeFromSnow(environment.ball.group);
  // Rain mode: puddles on the bricks (and the steps, though they're under the roof); the lawn's soil
  // only darkens (a glossy film between the blades read as frost) except in the hollows that fill
  // with water; the ball stays its colour
  for (const m of shed.snowPrintMaterials) enablePuddles(m);
  excludeFromRain(environment.ball.group);
  markSoftWet(environment.group);
  for (const m of environment.snowPrintMaterials) {
    markSoftWet(m);
    enablePools(m);
  }

  const puddleReflection = createPuddleReflection(scene, shed.group, [...shed.snowPrintMaterials, ...environment.snowPrintMaterials]);

  const yardProbe = createYardProbe(
    scene,
    [environment.group, ...lighting.sky],
    [environment.ball.group, environment.leaves.mesh],
    shed.mirrorMaterials,
  );
  const roomProbe = createRoomProbe(scene, shed.group, [shed.bulb], shed.roomMirrorMaterials);
  yardProbe.setEnabled(settings.reflections);
  roomProbe.setEnabled(settings.reflections);

  // While the fur worker finishes: compile the shed/yard shaders and upload their textures
  await loader.step(0.62, 'Grooming the pup');
  const [fur] = await Promise.all([dogFur, warmUp(renderer, scene, camera)]);
  const dog = await createDog(fur, butterflies.flight.flyers, birds.bird);
  scene.add(dog.group);
  excludeFromSnow(dog.group);
  // Rain mode: the pup has a coat that gets wet instead (the fur, the tufts and the harness)
  excludeFromRain(dog.group);
  dog.group.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial && (m as THREE.MeshStandardMaterial).roughness >= 0.7) {
        markWetCoat(m);
        // (and in Christmas mode the snow settles on it)
        markSnowCoat(m);
      }
    }
  });
  const xmas = createChristmasMode({ scene, lighting, environment, shed, dog, compile: () => compileForComposer(renderer, scene, camera) });
  const rain = createRainMode({ scene, lighting, dog, canopy: environment.canopyDrips, compile: () => compileForComposer(renderer, scene, camera) });

  // ===========================================================================
  // 2b. QUALITY: post-processing chain, resolution, shadows, LOD knobs
  // ===========================================================================
  await loader.step(0.72, 'Setting up the camera');
  const toastEl = document.getElementById('toast') as HTMLDivElement;
  let toastTimer = 0;
  function showToast(message: string): void {
    toastEl.textContent = message;
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 6000);
  }

  const quality = new QualityManager({
    renderer,
    scene,
    camera,
    sun: lighting.sunLight,
    onStruggling() {
      // Only step down automatically while the user hasn't picked settings themselves
      if (userChosen || urlPreset) return;
      const idx = PRESET_ORDER.indexOf(settings.preset as (typeof PRESET_ORDER)[number]);
      if (idx <= 0) return;
      const lower = PRESET_ORDER[idx - 1];
      applySettings(settingsFromPreset(lower, settings.showStats), false);
      panel.update(settings);
      showToast(`Switched to ${lower[0].toUpperCase()}${lower.slice(1)} quality to keep things smooth. Change it under Quality.`);
    },
  });

  const statsEl = document.getElementById('stats-overlay') as HTMLDivElement;
  function applySettings(next: QualitySettings, chosenByUser: boolean): void {
    settings = next;
    if (chosenByUser) userChosen = true;
    quality.apply(settings);
    yardProbe.setEnabled(settings.reflections);
    roomProbe.setEnabled(settings.reflections);
    environment.setGrassDensity(settings.grassDensity);
    dog.setMaxFurShells(settings.furShells);
    xmas.setDetail(settings.grassDensity);
    rain.setDetail(settings.grassDensity);
    statsEl.hidden = !settings.showStats;
    if (!urlPreset || chosenByUser) saveSettings(settings, userChosen);
  }
  applySettings(settings, false);

  const panel = createSettingsPanel({
    panel: document.getElementById('quality-panel') as HTMLElement,
    button: document.getElementById('btn-quality') as HTMLButtonElement,
    initial: settings,
    recommended: gpu.tier,
    gpuName: gpu.renderer,
    onChange: (next) => applySettings(next, true),
    onReset: () => {
      userChosen = false;
      applySettings(settingsFromPreset(gpu.tier, settings.showStats), false);
      saveSettings(settings, false);
      panel.update(settings);
    },
  });

  // ===========================================================================
  // 3. CAMERA PRESETS & SMOOTH TRANSITIONS
  // ===========================================================================
  type CameraPresetId = 'front' | 'quarter' | 'interior' | 'pup';

  interface CameraPreset {
    pos: THREE.Vector3;
    target: THREE.Vector3;
    /** Kept in frame on narrow screens (cameraFraming.ts). */
    fit?: Fit;
  }

  const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
    // Matches the eye-level framing of IMG_3781.heic with the ball & lawn visible above the HUD bar
    front: {
      pos: new THREE.Vector3(-0.3, 1.55, 11.8),
      target: new THREE.Vector3(0.0, 2.55, 0.0),
      fit: { halfWidth: SHED.halfW + SHED.sideOverhang + 0.12, depth: SHED.halfD + SHED.frontOverhang },
    },
    // Architectural 3/4 showcase highlighting depth, standing-seam roof & yard
    quarter: {
      pos: new THREE.Vector3(-5.4, 2.55, 6.8),
      target: new THREE.Vector3(0.15, 1.45, 0.2),
      fit: { halfWidth: 2.9, depth: 0 },
    },
    // Glides inside the doorway to showcase sheetrock, click-vinyl floor, workbench & exposed rafters
    interior: {
      // Just inside the doorway: clear of the leaves (they swing outward) and of the jambs, which
      // showed at the edge of wide windows from outside the wall
      pos: new THREE.Vector3(-1.03, 1.54, 1.6),
      target: new THREE.Vector3(0.42, 1.24, -1.25),
    },
    // Close-up portrait of the scruffy corgi/terrier mix sitting along the top step
    pup: {
      pos: new THREE.Vector3(-0.26, 0.7, 3.2),
      target: new THREE.Vector3(SHED.steps.centerX - 0.02, SHED.steps.topY + 0.2, SHED.halfD + 0.2),
    },
  };

  /** Where a preset puts the camera in this window: narrow ones step back to hold the subject. */
  function presetPos(id: CameraPresetId): THREE.Vector3 {
    const { pos, target, fit } = CAMERA_PRESETS[id];
    if (!fit) return pos.clone();
    const back = stepBack(pos.distanceTo(target), fit, camera.aspect);
    return pos.clone().sub(target).multiplyScalar(back).add(target).setY(pos.y);
  }
  /** The last preset asked for and where it put the camera (to tell whether the user has moved since). */
  let framed: { id: CameraPresetId; pos: THREE.Vector3 } = { id: 'front', pos: presetPos('front') };

  camera.position.copy(presetPos('front'));
  controls.target.copy(CAMERA_PRESETS.front.target);
  controls.update();

  let camTween: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    progress: number;
    duration: number;
  } | null = null;

  // The pup camera rides along with the pup (orbit / zoom stay relative to it)
  const pupCam = createPupFollowCam({
    camera,
    target: controls.target,
    getPupPosition: (out) => out.copy(dog.group.position),
    doorSwing: () => shed.doorSwing,
  });
  let userOrbiting = false;

  /** Move the camera to a view: fly there, or jump (`cut`, and always with reduced motion). */
  function moveCamera(endPos: THREE.Vector3, endTarget: THREE.Vector3, duration = 1.05, cut = false): void {
    if (cut || reducedMotion.matches) {
      camTween = null;
      camera.position.copy(endPos);
      controls.target.copy(endTarget);
      controls.update();
      return;
    }
    camTween = {
      startPos: camera.position.clone(),
      endPos,
      startTarget: controls.target.clone(),
      endTarget,
      progress: 0,
      duration,
    };
  }

  // The lens changes on its own clock, so grabbing the view mid-flight doesn't leave it half-way
  let fovTween: { from: number; to: number; t: number; duration: number } | null = null;
  function setFov(fov: number): void {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  function moveFov(to: number, duration: number, cut: boolean): void {
    fovTween = null;
    if (cut || reducedMotion.matches) setFov(to);
    else if (camera.fov !== to) fovTween = { from: camera.fov, to, t: 0, duration };
  }

  function goToPreset(id: CameraPresetId): void {
    const preset = CAMERA_PRESETS[id];
    const endTarget = preset.target.clone();
    const endPos = presetPos(id);
    if (id === 'pup') {
      // Framed on wherever the pup is now (the preset is its portrait on the top step)
      pupCam.anchor(endTarget);
      endPos.subVectors(preset.pos, preset.target).add(endTarget);
      pupCam.start();
    } else {
      pupCam.stop();
    }
    moveCamera(endPos, endTarget);
    framed = { id, pos: endPos.clone() };

    if (id === 'interior' && !doorsWanted) {
      setDoorsState(true);
    }
    // Don't close the doors on the subject of the shot.
    if (id === 'pup' && doorsWanted && !throughDoorway(dog.group.position, shed.doorSwing)) {
      setDoorsState(false);
    }

    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      setPressed(btn, btn.dataset.cam === id);
    });
  }

  // Cancel camera tween if user manually interacts
  controls.addEventListener('start', () => {
    camTween = null;
    userOrbiting = true;
  });
  controls.addEventListener('end', () => {
    userOrbiting = false;
  });

  // ===========================================================================
  // 4. LIGHTING, DOORS & HUD STATE
  // ===========================================================================
  const TIME_PRESETS = {
    afternoon: 0.18,
    golden: 0.55,
    night: 0.92,
  } as const;

  let soffitManualOverride: boolean | null = null;
  /** Requested door state; the shed follows, possibly after waiting for the pup (doorOpenWait). */
  let doorsWanted = false;
  /** Seconds spent waiting for the pup to clear the door swing, or -1 when not waiting. */
  let doorOpenWait = -1;
  const DOOR_WAIT_MAX = 1.2;
  /** Waiting for the pup to come out of the shed before closing. */
  let doorCloseWait = false;
  let interiorManualOverride: boolean | null = null;
  let currentTimeVal: number = TIME_PRESETS.afternoon;

  const timeSlider = document.getElementById('time-slider') as HTMLInputElement;
  const btnDoors = document.getElementById('btn-doors') as HTMLButtonElement;
  const btnSoffit = document.getElementById('btn-soffit') as HTMLButtonElement;
  const btnInteriorLight = document.getElementById('btn-interior-light') as HTMLButtonElement;
  const btnToggleHud = document.getElementById('btn-toggle-hud') as HTMLButtonElement;
  const btnCycle = document.getElementById('btn-cycle') as HTMLButtonElement;
  const btnSound = document.getElementById('btn-sound') as HTMLButtonElement;
  const btnXmas = document.getElementById('btn-xmas') as HTMLButtonElement;
  const btnRain = document.getElementById('btn-rain') as HTMLButtonElement;
  const btnSeason = document.getElementById('btn-season') as HTMLButtonElement;
  const btnFireflies = document.getElementById('btn-fireflies') as HTMLButtonElement;
  const appEl = document.getElementById('app') as HTMLDivElement;
  const hudPanelEl = document.getElementById('hud-panel') as HTMLElement;
  const hudCornerEl = document.getElementById('hud-corner') as HTMLElement;
  const qualityPanelEl = document.getElementById('quality-panel') as HTMLElement;

  createHud(appEl);

  // --- Day cycle: the time slider sweeps afternoon -> night -> afternoon on its own ---
  /** Seconds for a full afternoon -> night -> afternoon round trip. */
  const CYCLE_SECONDS = 150;
  let cycling = false;
  let cycleDir = 1;
  /** Eases the time of day back after attract mode. */
  let timeTween: { from: number; to: number; t: number } | null = null;
  function setCycling(on: boolean): void {
    cycling = on;
    if (on) {
      timeTween = null;
      if (currentTimeVal >= 0.999) cycleDir = -1;
      else if (currentTimeVal <= 0.001) cycleDir = 1;
    }
    setPressed(btnCycle, on);
    const label = on ? 'Pause the day cycle' : 'Play the day cycle';
    btnCycle.setAttribute('aria-label', label);
    btnCycle.title = label;
  }
  btnCycle.addEventListener('click', () => setCycling(!cycling));

  // --- Sound (off by default; the choice is remembered) ---
  const SOUND_KEY = 'tajmashed.sound.v1';
  const sound = createSoundscape();
  let soundWanted = false;
  try {
    soundWanted = localStorage.getItem(SOUND_KEY) === 'on';
  } catch {
    // storage unavailable: start muted
  }
  function setSound(on: boolean): void {
    soundWanted = on;
    if (!sound.setEnabled(on) && on) {
      soundWanted = false;
      showToast('Sound is not available in this browser.');
    }
    setPressed(btnSound, soundWanted);
    try {
      localStorage.setItem(SOUND_KEY, soundWanted ? 'on' : 'off');
    } catch {
      // not persisted
    }
  }
  setPressed(btnSound, soundWanted);
  btnSound.addEventListener('click', () => setSound(!soundWanted));
  // Browsers only start audio from a user gesture: a remembered "on" waits for the first one
  const resumeSound = (): void => {
    if (soundWanted && !sound.enabled) sound.setEnabled(true);
  };
  window.addEventListener('pointerdown', resumeSound, { capture: true });
  window.addEventListener('keydown', resumeSound, { capture: true });

  // --- Christmas mode (C): snow, lights and decorations (off by default; the choice is remembered) ---
  const XMAS_KEY = 'tajmashed.xmas.v1';
  /** Idle activities are on (blowing leaves too, but not in the snow). */
  let idleOn = false;
  function setChristmas(on: boolean, instant = false, save = true): void {
    // (snow or rain, not both)
    if (on && rain.on) setRain(false, instant, save);
    if (on && environment.season !== 'winter') setSeason('winter', instant, save);
    xmas.set(on, instant);
    setPressed(btnXmas, on);
    environment.leaves.enabled = idleOn && !on && !rain.on;
    if (!save) return;
    try {
      localStorage.setItem(XMAS_KEY, on ? 'on' : 'off');
    } catch {
      // not persisted
    }
  }
  btnXmas.addEventListener('click', () => setChristmas(!xmas.on));

  // --- Rain (R): off by default; the choice is remembered ---
  const RAIN_KEY = 'tajmashed.rain.v1';
  function setRain(on: boolean, instant = false, save = true): void {
    if (on && xmas.on) setChristmas(false, instant, save);
    rain.set(on, instant);
    setPressed(btnRain, on);
    // (wet leaves don't blow about)
    environment.leaves.enabled = idleOn && !on && !xmas.on;
    if (!save) return;
    try {
      localStorage.setItem(RAIN_KEY, on ? 'on' : 'off');
    } catch {
      // not persisted
    }
  }
  btnRain.addEventListener('click', () => setRain(!rain.on));

  // --- Season (S): winter (the photo), spring, fall; the choice is remembered ---
  const SEASON_KEY = 'tajmashed.season.v1';
  function setSeason(season: Season, instant = false, save = true): void {
    // (Christmas is in winter; it can rain in any season)
    if (season !== 'winter' && xmas.on) setChristmas(false, instant, save);
    environment.setSeason(season, instant);
    const name = season[0].toUpperCase() + season.slice(1);
    document.getElementById('season-name')!.textContent = name;
    btnSeason.setAttribute('aria-label', `Season: ${name}`);
    btnSeason.classList.toggle('active', season !== 'winter');
    if (!save) return;
    try {
      localStorage.setItem(SEASON_KEY, season);
    } catch {
      // not persisted
    }
  }
  btnSeason.addEventListener('click', () => setSeason(nextSeason(environment.season)));

  // --- Fireflies (F): after dusk, off by default; the choice is remembered ---
  const FIREFLIES_KEY = 'tajmashed.fireflies.v1';
  let firefliesOn = false;
  /** Eases toward firefliesOn so switching them on at night fades them in. */
  let firefliesFade = 0;
  function setFireflies(on: boolean, instant = false, save = true): void {
    firefliesOn = on;
    if (instant) firefliesFade = on ? 1 : 0;
    setPressed(btnFireflies, on);
    if (!save) return;
    try {
      localStorage.setItem(FIREFLIES_KEY, on ? 'on' : 'off');
    } catch {
      // not persisted
    }
  }
  btnFireflies.addEventListener('click', () => setFireflies(!firefliesOn));
  {
    // ?fireflies=on|off for this visit, else the remembered choice
    const param = urlParams.get('fireflies');
    let stored = false;
    try {
      stored = localStorage.getItem(FIREFLIES_KEY) === 'on';
    } catch {
      // storage unavailable: off
    }
    setFireflies(param === 'on' || (param !== 'off' && stored), true, false);
  }

  // --- Portraits (G, or the photo toolbar): the pup framed as it is now, frozen by photo mode ---
  /** The running portrait session: which shot is up, and the view to go back to afterwards. */
  let portrait: { order: readonly PortraitShot[]; index: number; pos: THREE.Vector3; target: THREE.Vector3; pup: THREE.Vector3; followed: boolean } | null = null;
  const PORTRAIT_FLIGHT = 0.8;
  /** Frame the pup: the first shot for what it is doing, or with `next` the following angle. */
  function framePortrait(next: boolean): boolean {
    dog.group.updateMatrixWorld(true);
    const head = dog.getHeadPosition(new THREE.Vector3());
    const nose = dog.headAttachment.getWorldDirection(new THREE.Vector3());
    const bodyYaw = dog.group.rotation.y;
    const feet = dog.group.position;
    // (a head hanging straight down has no heading of its own)
    const headYaw = Math.hypot(nose.x, nose.z) > 0.3 ? Math.atan2(nose.x, nose.z) : bodyYaw;
    const sun = lighting.sunLight;
    const sunYaw = sun.intensity > 0.5 ? Math.atan2(sun.position.x - sun.target.position.x, sun.position.z - sun.target.position.z) : null;

    const order = portrait && next ? portrait.order : shotOrder(dog.speed);
    const index = portrait && next ? (portrait.index + 1) % order.length : 0;
    const view = planPortrait(order[index], { head, feet, headYaw, bodyYaw }, camera.position, sunYaw, camera.aspect, shed.doorSwing);
    if (!view) return false;
    if (portrait) {
      portrait.order = order;
      portrait.index = index;
    } else {
      // (a flight in progress counts as already there)
      const pos = (camTween?.endPos ?? camera.position).clone();
      const target = (camTween?.endTarget ?? controls.target).clone();
      portrait = { order, index, pos, target, pup: pupCam.anchor(new THREE.Vector3()), followed: pupCam.active };
      pupCam.stop();
    }
    const cut = !clearFlight(camera.position, view.pos, feet, shed.doorSwing);
    moveCamera(new THREE.Vector3().copy(view.pos), new THREE.Vector3().copy(view.target), PORTRAIT_FLIGHT, cut);
    moveFov(view.fov, PORTRAIT_FLIGHT, cut);
    return true;
  }
  /** Back to the view from before the portraits (of the pup where it is now, if it was followed). */
  function leavePortrait(): void {
    if (!portrait) return;
    const { pos, target, pup, followed } = portrait;
    portrait = null;
    if (followed) {
      const moved = pupCam.anchor(new THREE.Vector3()).sub(pup);
      pos.add(moved);
      target.add(moved);
      pupCam.start();
    }
    const cut = !clearFlight(camera.position, pos, dog.group.position, shed.doorSwing);
    moveCamera(pos, target, PORTRAIT_FLIGHT, cut);
    moveFov(walkFov(camera.aspect), PORTRAIT_FLIGHT, cut);
  }

  // --- Photo mode (P): depth of field, pause, refined stills, high-resolution save ---
  const refiner = createStillRefiner(quality);
  /** Photo mode's pause: the simulation (pup, ball, wind, fireflies) stops; the camera still moves. */
  let frozen = false;
  /** Set once attract mode exists (photo mode can be entered from the keyboard during boot). */
  let attractRef: { poke(): boolean } | null = null;
  const photo = createPhotoMode({
    quality,
    camera,
    getPupPoint: (out) => dog.getHeadPosition(out),
    prepareCapture: (h) => {
      dog.updateLod(camera, h);
      environment.updateLod(camera);
    },
    pick: (x, y) => pickWorld(x, y),
    setFrozen: (f) => {
      frozen = f;
    },
    framePup: framePortrait,
    showToast,
    onEnter: () => {
      attractRef?.poke();
      panel.toggle(false);
      appEl.classList.add('photo-mode');
      hudPanelEl.inert = true;
      hudCornerEl.inert = true;
    },
    onExit: () => {
      leavePortrait();
      appEl.classList.remove('photo-mode');
      hudCornerEl.inert = false;
      hudPanelEl.inert = appEl.classList.contains('hud-hidden');
    },
  });

  /** How bright the soffit downlights are (the rain shows in their beams). */
  let soffitLevel = 0;
  const roomLight: RoomLight = { doorSwing: 0, daylight: 1, bulb: 0, snow: 0 };
  const viewDir = new THREE.Vector3();
  function syncFixtureLights(): void {
    const autoFactor = lighting.getRecommendedNightFactor();
    const soffitFactor = soffitManualOverride !== null ? (soffitManualOverride ? 1 : 0) : autoFactor;
    soffitLevel = soffitFactor;
    const interiorFactor = interiorManualOverride !== null ? (interiorManualOverride ? 1 : 0) : autoFactor;

    shed.setSoffitLightsIntensity(soffitFactor);
    shed.setInteriorLightIntensity(interiorFactor);
    roomLight.daylight = 1 - autoFactor;
    roomLight.bulb = interiorFactor;

    setPressed(btnSoffit, soffitFactor > 0.35);
    setPressed(btnInteriorLight, interiorFactor > 0.35);
  }

  function setTimeOfDay(val: number, resetManualLights = false): void {
    currentTimeVal = THREE.MathUtils.clamp(val, 0, 1);
    timeSlider.value = currentTimeVal.toFixed(3);
    lighting.setTimeOfDay(currentTimeVal);
    scene.environmentIntensity = lighting.getEnvironmentIntensity();
    quality.setBloomStrength(lighting.getBloomStrength());

    if (resetManualLights) {
      soffitManualOverride = null;
      interiorManualOverride = null;
    }
    syncFixtureLights();

    // Highlight nearest time preset button
    document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((btn) => {
      const key = btn.dataset.time as keyof typeof TIME_PRESETS;
      const presetVal = TIME_PRESETS[key];
      setPressed(btn, Math.abs(currentTimeVal - presetVal) < 0.14);
    });
    const activePreset = document.querySelector<HTMLButtonElement>('[data-time][aria-pressed="true"]');
    timeSlider.setAttribute(
      'aria-valuetext',
      activePreset?.title || `${Math.round(currentTimeVal * 100)}% through the day`
    );
  }

  function setDoorsState(open: boolean): void {
    doorsWanted = open;
    dog.setSteppedAside(open);
    // Opening: if the pup is in a leaf's way (e.g. sitting on the top step) the doors wait until
    // it has hopped aside (see renderFrame)
    doorOpenWait = open && !shed.doorsOpen && dog.inDoorSweep() ? 0 : -1;
    // Closing: never on the pup in the doorway or inside; he's called out first (see renderFrame)
    doorCloseWait = !open && dog.holdsDoors;
    if (doorOpenWait < 0 && !doorCloseWait) shed.setDoorsOpen(open);
    btnDoors.textContent = open ? 'Close doors' : 'Open doors';
    btnDoors.classList.toggle('active', open);
  }

  // Wire HUD controls
  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.cam as CameraPresetId;
      goToPreset(id);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.time as keyof typeof TIME_PRESETS;
      setCycling(false);
      timeTween = null;
      setTimeOfDay(TIME_PRESETS[key], true);
    });
  });

  timeSlider.addEventListener('input', () => {
    setCycling(false);
    timeTween = null;
    setTimeOfDay(parseFloat(timeSlider.value), true);
  });

  btnDoors.addEventListener('click', () => {
    setDoorsState(!doorsWanted);
  });

  btnSoffit.addEventListener('click', () => {
    const currentlyOn = btnSoffit.classList.contains('active');
    soffitManualOverride = !currentlyOn;
    syncFixtureLights();
  });

  btnInteriorLight.addEventListener('click', () => {
    const currentlyOn = btnInteriorLight.classList.contains('active');
    interiorManualOverride = !currentlyOn;
    syncFixtureLights();
  });

  function toggleHud(): void {
    const hidden = appEl.classList.toggle('hud-hidden');
    const label = hidden ? 'Show the controls' : 'Hide the controls';
    btnToggleHud.setAttribute('aria-label', label);
    btnToggleHud.title = `${label} (H)`;
    hudPanelEl.inert = hidden || photo.active;
    if (hidden) panel.toggle(false);
  }

  btnToggleHud.addEventListener('click', toggleHud);
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    // (sliders only use the arrow keys and the like, so the letters still work after moving one)
    if ((tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = e.key.toLowerCase();
    if (photo.active) {
      if (key === 'escape' || key === 'p') photo.toggle(false);
      else if (key === 'g') photo.portrait();
      return;
    }
    if (key === 'h') {
      toggleHud();
    } else if (key === 'q') {
      if (!appEl.classList.contains('hud-hidden')) panel.toggle();
    } else if (key === 'w') {
      callTuck();
    } else if (key === 'm') {
      setSound(!soundWanted);
    } else if (key === 'c') {
      setChristmas(!xmas.on);
    } else if (key === 'r') {
      setRain(!rain.on);
    } else if (key === 's') {
      setSeason(nextSeason(environment.season));
    } else if (key === 'f') {
      setFireflies(!firefliesOn);
    } else if (key === 'p') {
      photo.toggle(true);
    } else if (key === 'g') {
      photo.portrait();
    }
  });

  // Initialize starting time, lights & optional URL query params (?cam=&time=&doors=&hud=)
  const initTime = urlParams.get('time') as keyof typeof TIME_PRESETS | null;
  setTimeOfDay(initTime && initTime in TIME_PRESETS ? TIME_PRESETS[initTime] : TIME_PRESETS.afternoon, true);

  const initCam = urlParams.get('cam') as CameraPresetId | null;
  if (initCam && initCam in CAMERA_PRESETS) {
    camera.position.copy(presetPos(initCam));
    controls.target.copy(CAMERA_PRESETS[initCam].target);
    framed = { id: initCam, pos: camera.position.clone() };
    controls.update();
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      setPressed(btn, btn.dataset.cam === initCam);
    });
    if (initCam === 'interior') {
      setDoorsState(true);
    }
    if (initCam === 'pup') pupCam.start();
  }

  // Arbitrary debug/screenshot camera: ?pos=x,y,z&tgt=x,y,z
  const posParam = urlParams.get('pos');
  const tgtParam = urlParams.get('tgt');
  if (posParam && tgtParam) {
    const p = posParam.split(',').map(Number);
    const t = tgtParam.split(',').map(Number);
    if (p.length === 3 && t.length === 3 && [...p, ...t].every(Number.isFinite)) {
      camera.position.set(p[0], p[1], p[2]);
      controls.target.set(t[0], t[1], t[2]);
      controls.update();
      pupCam.stop();
    }
  }

  if (urlParams.get('doors') === 'open') {
    setDoorsState(true);
  }
  if (urlParams.get('hud') === 'hidden') {
    toggleHud();
  }
  if (urlParams.get('cycle') === '1') setCycling(true);

  // ===========================================================================
  // 5. RAYCAST INTERACTION (CLICK DOORS, PUP, OR DOG BALL)
  // ===========================================================================
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const interactiveRoots: THREE.Object3D[] = [...shed.doorHitTargets, dog.hitTarget, environment.ball.hitTarget];

  /** A ball hit this far (m) behind the dog's hit box still counts as clicking the ball. */
  const BALL_OVER_DOG_PICK = 0.3;

  function hitInteractive(clientX: number, clientY: number): string | null {
    rayAt(clientX, clientY);
    const hits = raycaster.intersectObjects(interactiveRoots, true);
    let first: { tag: string; distance: number } | null = null;
    for (const h of hits) {
      const tag = h.object.userData.interactive as string | undefined;
      if (!tag) continue;
      if (!first) {
        first = { tag, distance: h.distance };
        if (tag !== 'dog') return tag;
      } else if (tag === 'ball' && h.distance - first.distance < BALL_OVER_DOG_PICK) {
        // The dog's hit box is roomier than the dog: a ball lying right beside it wins
        return 'ball';
      }
    }
    return first?.tag ?? null;
  }

  let pointerDownPos = { x: 0, y: 0 };
  const ball = environment.ball;

  function rayAt(clientX: number, clientY: number): THREE.Ray {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray;
  }

  // --- Ball dragging: click-and-hold lifts the ball to a fixed height; release = fetch! ---
  const drag = { active: false, pointerId: -1, downAt: 0, downX: 0, downY: 0 };

  function setCursor(mode: 'grab' | 'grabbing' | 'pointer' | null): void {
    canvas.classList.toggle('grab', mode === 'grab');
    canvas.classList.toggle('grabbing', mode === 'grabbing');
    canvas.classList.toggle('pointer', mode === 'pointer');
  }

  function endBallDrag(e: PointerEvent): void {
    const now = performance.now() / 1000;
    const dist = Math.hypot(e.clientX - drag.downX, e.clientY - drag.downY);
    const wasQuickTap = dist < TAP_MAX_PX && now - drag.downAt < TAP_MAX_SEC;
    drag.active = false;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (dog.tuggingBall) {
      ball.attachToMouth();
      controls.enabled = true;
      setCursor(null);
      dog.onBallReleased(ball.position);
      return;
    }
    ball.updateDragFromRay(rayAt(e.clientX, e.clientY), now, doorsWanted, dist);
    ball.endDrag(now, wasQuickTap, doorsWanted);
    controls.enabled = true;
    setCursor(null);
    dog.onBallReleased(ball.position);
  }

  /** Pointer cancel / window blur mid-drag: never leave orbit controls deadlocked. */
  function finishCancelledDrag(): void {
    if (!drag.active) return;
    drag.active = false;
    if (drag.pointerId >= 0 && canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
    ball.setTugging(false);
    ball.cancelDrag(doorsWanted);
    dog.onBallDragCancelled();
    controls.enabled = true;
    setCursor(null);
  }

  // --- Petting: press on the resting pup and stroke it (a quick tap is still a click) ---
  const pet = {
    active: false,
    /** Held long enough / moved far enough to count as stroking rather than a click. */
    stroking: false,
    pointerId: -1,
    downAt: 0,
    downX: 0,
    downY: 0,
    x: 0,
    y: 0,
    /** Pointer travel (px) since the last frame. */
    travel: 0,
    rub: 0,
  };
  const petHand = new THREE.Vector3();
  const headPos = new THREE.Vector3();
  const PET_HEAD_RADIUS = 0.11;

  /** Hand point on the pup under the pointer; returns whether it is on the head. */
  function petHandAt(clientX: number, clientY: number): boolean {
    const ray = rayAt(clientX, clientY);
    dog.getHeadPosition(headPos);
    if (ray.distanceSqToPoint(headPos) < PET_HEAD_RADIUS * PET_HEAD_RADIUS) {
      ray.closestPointToPoint(headPos, petHand);
      return true;
    }
    const hit = raycaster.intersectObject(dog.hitTarget, false)[0];
    if (hit) petHand.copy(hit.point);
    else ray.closestPointToPoint(dog.group.position, petHand);
    return false;
  }

  function endPet(): void {
    if (!pet.active) return;
    pet.active = false;
    pet.stroking = false;
    pet.rub = 0;
    if (pet.pointerId >= 0 && canvas.hasPointerCapture(pet.pointerId)) canvas.releasePointerCapture(pet.pointerId);
    dog.setPetting(null);
    controls.enabled = true;
    setCursor(null);
  }

  // --- Attract mode: cinematic idle loop after 45 s without input (?attract=off|<seconds>) ---
  const attractParam = urlParams.get('attract');
  const attractIdle =
    attractParam === 'off'
      ? Infinity
      : attractParam && Number(attractParam) > 0
        ? Number(attractParam)
        : urlParams.has('debug')
          ? Infinity // keep automated / profiling runs deterministic
          : 45;
  let attractSaved: { pos: THREE.Vector3; target: THREE.Vector3; time: number; cycling: boolean; pup: THREE.Vector3 } | null = null;
  const attract = createAttractMode(
    {
      camera,
      controlsTarget: controls.target,
      dog,
      ball,
      doorsOpen: () => doorsWanted,
      sunbeams: () => {
        const { intensity, position, target } = lighting.sunLight;
        const height = (position.y - target.position.y) / position.distanceTo(target.position);
        return settings.lightShafts && lighting.sunLight.castShadow && shaftStrength(intensity, height) > 0.3;
      },
      blocked: () => photo.active || drag.active || pet.active || reducedMotion.matches || !qualityPanelEl.hidden || document.hidden,
      onStart() {
        attractSaved = { pos: camera.position.clone(), target: controls.target.clone(), time: currentTimeVal, cycling, pup: pupCam.anchor(new THREE.Vector3()) };
        camTween = null;
        timeTween = null;
        appEl.classList.add('attract');
        if (!cycling) setCycling(true);
      },
      onStop() {
        appEl.classList.remove('attract');
        const saved = attractSaved;
        attractSaved = null;
        if (!saved) return;
        if (pupCam.active) {
          // Following the pup: back to the same view of the pup, wherever it is now
          const moved = pupCam.anchor(new THREE.Vector3()).sub(saved.pup);
          saved.pos.add(moved);
          saved.target.add(moved);
          pupCam.reset();
        }
        // Fly back to the view the user left, and ease the time of day back
        camTween = {
          startPos: camera.position.clone(),
          endPos: saved.pos,
          startTarget: controls.target.clone(),
          endTarget: saved.target,
          progress: 0,
          duration: 1.3,
        };
        setCycling(saved.cycling);
        if (!saved.cycling && Math.abs(currentTimeVal - saved.time) > 1e-3) timeTween = { from: currentTimeVal, to: saved.time, t: 0 };
      },
    },
    attractIdle,
    document.getElementById('fade-black') as HTMLElement
  );
  attractRef = attract;

  // --- Attract mode wakes on any input; that first press / key does nothing else ---
  let swallowPointerUp = false;
  let lastMoveX = -1;
  let lastMoveY = -1;
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (attract.poke()) {
        swallowPointerUp = true;
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    { capture: true }
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      if (swallowPointerUp) {
        swallowPointerUp = false;
        e.stopImmediatePropagation();
      }
    },
    { capture: true }
  );
  window.addEventListener(
    'pointermove',
    (e) => {
      if (Math.abs(e.clientX - lastMoveX) + Math.abs(e.clientY - lastMoveY) > 3) attract.poke();
      lastMoveX = e.clientX;
      lastMoveY = e.clientY;
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (attract.poke()) e.stopImmediatePropagation();
    },
    { capture: true }
  );
  window.addEventListener('wheel', () => attract.poke(), { capture: true, passive: true });

  // Capture phase on the window so the grab is decided before OrbitControls sees the event
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target !== canvas || e.button !== 0 || drag.active || pet.active) return;
      const tag = hitInteractive(e.clientX, e.clientY);
      if (tag === 'dog' && dog.canPet) {
        pet.active = true;
        pet.stroking = false;
        pet.pointerId = e.pointerId;
        pet.downAt = performance.now() / 1000;
        pet.downX = pet.x = e.clientX;
        pet.downY = pet.y = e.clientY;
        pet.travel = 0;
        pet.rub = 0;
        controls.enabled = false;
        camTween = null;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (ball.state !== 'free' || tag !== 'ball') return;
      const now = performance.now() / 1000;
      if (!ball.beginDrag(ball.position.x, ball.position.z, now)) return;
      drag.active = true;
      drag.pointerId = e.pointerId;
      drag.downAt = now;
      drag.downX = e.clientX;
      drag.downY = e.clientY;
      controls.enabled = false;
      camTween = null;
      canvas.setPointerCapture(e.pointerId);
      setCursor('grabbing');
      ball.updateDragFromRay(rayAt(e.clientX, e.clientY), now, doorsWanted, 0);
      dog.onBallDragStart(ball.position);
    },
    { capture: true }
  );

  canvas.addEventListener('pointerdown', (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  canvas.addEventListener('pointerup', (e) => {
    if (drag.active) {
      if (e.pointerId === drag.pointerId) endBallDrag(e);
      return;
    }
    if (pet.active) {
      if (e.pointerId !== pet.pointerId) return;
      const stroked = pet.stroking;
      endPet();
      if (!stroked) {
        if (photo.active) photo.focusAt(e.clientX, e.clientY);
        else dog.triggerHappy();
      }
      return;
    }
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 6) return; // Was an orbit drag, not a click

    if (photo.active) {
      // In photo mode a tap on the scene sets the focus
      photo.focusAt(e.clientX, e.clientY);
      return;
    }
    const tag = hitInteractive(e.clientX, e.clientY);
    if (tag === 'door') {
      setDoorsState(!doorsWanted);
    } else if (tag === 'dog' || tag === 'ball') {
      // Clicking the pup (or the ball in its mouth) gets an excited wiggle / hop / burst
      dog.triggerHappy();
    }
  });

  canvas.addEventListener('pointercancel', () => {
    finishCancelledDrag();
    endPet();
  });
  canvas.addEventListener('lostpointercapture', (e) => {
    if (drag.active && e.pointerId === drag.pointerId) finishCancelledDrag();
    if (pet.active && e.pointerId === pet.pointerId) endPet();
  });
  window.addEventListener('blur', () => {
    finishCancelledDrag();
    endPet();
  });

  // Hover raycasts are throttled to one per animation frame
  let hoverPending: { x: number; y: number } | null = null;
  canvas.addEventListener('pointermove', (e) => {
    if (pet.active) {
      if (e.pointerId === pet.pointerId) {
        pet.travel += Math.hypot(e.clientX - pet.x, e.clientY - pet.y);
        pet.x = e.clientX;
        pet.y = e.clientY;
      }
      return;
    }
    if (drag.active) {
      if (e.pointerId === drag.pointerId) {
        const moved = Math.hypot(e.clientX - drag.downX, e.clientY - drag.downY);
        ball.updateDragFromRay(rayAt(e.clientX, e.clientY), performance.now() / 1000, doorsWanted, moved);
      }
      return;
    }
    if (e.buttons !== 0) {
      setCursor(null);
      hoverPending = null;
      return;
    }
    hoverPending = { x: e.clientX, y: e.clientY };
  });

  // Dog <-> ball frame sync
  // Butterflies and the cardinal steer clear of these.
  const pupThreat = { x: 0, z: 0, r: 0.75 };
  const ballThreat = { x: 0, z: 0, r: 0.3 };
  const flightSky = { sunny: 0, season: environment.season, threats: [pupThreat, ballThreat] };
  const ballSnapshot = {
    state: ball.state,
    pos: ball.position,
    vel: ball.velocity,
    dragTarget: ball.dragTarget,
    tugAllowed: true,
  };
  const fetchCallbacks = {
    onCatchBall: () => ball.attachToMouth(),
    onDropBall: (p: THREE.Vector3, fwd: { x: number; z: number }) => ball.dropFromMouth(p, fwd),
    onStartTug: () => ball.setTugging(true),
    onEndTug: (won: boolean) => {
      if (won) ball.attachToMouth();
      else ball.setTugging(false);
    },
    onPounceLeaf: (id: number) => environment.leaves.pin(id, 2.5),
  };
  const stampGrass = (x: number, z: number, rx: number, rz: number, yaw: number, strength: number, dx: number, dz: number): void =>
    environment.trample.stamp(x, z, rx, rz, yaw, strength, dx, dz, grassDt);
  let grassDt = 0;
  let roomProbeFirst = false;
  const mouthPos = new THREE.Vector3();
  const mouthQuat = new THREE.Quaternion();
  const ballBlockers = [dog.ballBlocker];

  // Sound hooks (and in the snow, the snow kicked up)
  ball.onImpact = (speed, surface, pos) => {
    const inSnow = xmas.snowAt(pos.x, pos.y, pos.z) && surface !== 'wall' && surface !== 'dog';
    const wet = rain.wetAt(pos.x, pos.y + 0.05, pos.z);
    sound.ballImpact(pos, speed, surface, inSnow, wet);
    if (wet && speed > 1 && surface !== 'wall' && surface !== 'dog') rain.rainfall.kick(pos, 4 + speed * 3, 1 + speed * 0.4);
    if (inSnow && speed > 0.8) xmas.snowfall.puff(pos, 4 + speed * 3, 0.25 + speed * 0.12, 0.7);
  };
  dog.onFootfall = (pos, hind, speed) => {
    const inSnow = xmas.snowAt(pos.x, pos.y, pos.z);
    const wet = rain.wetAt(pos.x, pos.y + 0.05, pos.z);
    sound.footfall(pos, getPawSurface(pos.x, pos.z, shed.doorSwing), hind, speed, inSnow, wet);
    // (through a puddle: a proper splash, even at a walk)
    if (wet && rain.puddleAt(pos.x, pos.z)) rain.rainfall.kick(pos, 6 + speed * 4, 0.9 + speed * 0.35);
    else if (wet && speed > 1.2) rain.rainfall.kick(pos, 1 + speed * 1.5, 0.6 + speed * 0.25);
    if (inSnow && speed > 0.9) xmas.snowfall.puff(pos, 1 + speed * 1.6, 0.25 + speed * 0.22, 0.5);
  };
  dog.onLand = (pos) => {
    const inSnow = xmas.snowAt(pos.x, pos.y, pos.z);
    const wet = rain.wetAt(pos.x, pos.y + 0.05, pos.z);
    sound.land(pos, getPawSurface(pos.x, pos.z, shed.doorSwing), inSnow, wet);
    if (wet) rain.rainfall.kick(pos, 16, 1.6);
    if (inSnow) xmas.snowfall.puff(pos, 22, 0.9, 1);
  };
  dog.onSniff = (nose) => sound.sniff(nose);
  dog.onLieDown = (head) => sound.sigh(head);
  dog.onSnap = (mouth, caught) => sound.snap(mouth, caught);
  dog.onBark = (mouth, intensity, pitch, muffled) => {
    sound.bark(mouth, intensity, pitch, muffled);
    if (!muffled) xmas.breath.puffs.blow(0.14, 0.6 + 0.4 * intensity);
  };
  dog.onYawn = (mouth) => {
    sound.yawn(mouth);
    xmas.breath.puffs.blow(0.8, 0.3);
  };
  dog.onGrowl = (mouth, dur) => sound.growl(mouth, dur);
  dog.onScratch = (head, dur) => sound.scratch(head, dur);
  dog.onLap = (mouth) => sound.lap(mouth);
  dog.onRoll = (body, dur) => sound.roll(body, dur);
  dog.onShake = (body) => {
    sound.shake(body, rain.coat);
    if (xmas.coat > 0.04) xmas.snowfall.spray(body, Math.round(15 + 85 * xmas.coat));
    rain.shookOff(body);
  };

  /** World point under the pointer for photo-mode focus: shed, pup, ball, else the ground. */
  const pickRoots: THREE.Object3D[] = [shed.group, dog.hitTarget, ball.hitTarget];
  function pickWorld(clientX: number, clientY: number): THREE.Vector3 | null {
    const ray = rayAt(clientX, clientY);
    const hit = raycaster.intersectObjects(pickRoots, true)[0];
    if (hit) return hit.point.clone();
    if (ray.direction.y < -1e-3) {
      const s = -ray.origin.y / ray.direction.y;
      return ray.at(Math.min(s, 60), new THREE.Vector3());
    }
    return ray.at(40, new THREE.Vector3());
  }

  // Left alone, the pup fetches the ball and brings it here: a spot on the lawn or the brick apron
  // that shows in the lower middle of the frame (above the HUD bar), clear of obstacles and off the
  // steps. Screen points are tried nearest-first, centre-first.
  const offerProbe = new THREE.Vector3();
  const offerRay = new THREE.Raycaster();
  const offerNdc = new THREE.Vector2();
  const OFFER_NDC: [number, number][] = [];
  for (const y of [-0.66, -0.6, -0.52, -0.44, -0.34, -0.22]) for (const x of [0, -0.2, 0.2, -0.4, 0.4, -0.6, 0.6]) OFFER_NDC.push([x, y]);
  const pickOfferSpot = (): XZ | null => {
    const cp = camera.position;
    // Not from inside / behind the shed, nor from a high overview (nor mid-shot in attract mode,
    // which throws the ball itself)
    if (cp.z < SHED.halfD + 0.8 || cp.y > 7 || photo.active || attract.active) return null;
    const B = VISIBLE_YARD_BOUNDS;
    const minZ = SHED.halfD + 0.55;
    for (const [nx, ny] of OFFER_NDC) {
      offerRay.setFromCamera(offerNdc.set(nx, ny), camera);
      const r = offerRay.ray;
      // Where the pup's body (~0.15 m up) would show at this screen point
      if (r.direction.y > -0.02) continue;
      const s = (0.15 - r.origin.y) / r.direction.y;
      let x = r.origin.x + r.direction.x * s;
      let z = r.origin.z + r.direction.z * s;
      if (x < B.minX + 0.4 || x > B.maxX - 0.4 || z < minZ || z > B.maxZ - 0.4) continue;
      const res = resolveYardCollision(x, z, 0.35, doorsWanted, false);
      x = res.x;
      z = res.z;
      const surf = getYardSurface(x, z).surface;
      if (surf === 'stepHigh' || surf === 'stepLow') continue;
      const d = Math.hypot(x - cp.x, z - cp.z);
      if (d < 1.4 || d > 10) continue;
      offerProbe.set(x, 0.15, z).project(camera);
      if (offerProbe.z < 1 && offerProbe.y > -0.72 && offerProbe.y < 0.5 && Math.abs(offerProbe.x) < 0.75) return { x, z };
    }
    return null;
  };
  dog.setOfferSpotProvider(pickOfferSpot);

  const btnCall = document.getElementById('btn-call') as HTMLButtonElement;
  function callTuck(): void {
    if (photo.active || appEl.classList.contains('booting')) return;
    const cp = camera.position;
    const spot = pickOfferSpot();
    // If there's no ground in the shot, meet just outside the doorway or
    // a couple of metres in front of the viewer. Freeze even a following view.
    const from = dog.group.position;
    const dx = cp.x - from.x, dz = cp.z - from.z;
    const distance = Math.hypot(dx, dz) || 1;
    const travel = pupCam.active ? 2 : Math.max(0, distance - 2);
    const target = spot ?? (insideShed(cp.x, cp.y, cp.z)
      ? { x: SHED.door.centerX, z: SHED.halfD + 1.32 }
      : { x: from.x + dx * travel / distance, z: from.z + dz * travel / distance });
    if (!dog.call(target)) return;
    sound.callWhistle();
    btnCall.classList.add('active');
    window.setTimeout(() => btnCall.classList.remove('active'), 550);
  }
  btnCall.addEventListener('click', callTuck);

  // Nap spots: a patch of lawn in the sun, preferably in view and not too far off. The shade test
  // is a rough model of what casts it (the shed, the tree crowns as spheres): good enough to pick
  // a sunny patch, and cheap (it runs once per nap).
  const SHADE_CROWNS: [number, number, number, number][] = [
    [-7.4, 7.2, -3.8, 4.2], // live oak
    [-6.6, 5.3, 1.6, 1.6], // its long low limb
    [-6.4, 5.6, 2.6, 1.3],
    [-6.8, 3.4, 12.0, 2.4], // camellia
    [-4.6, 4.4, 11.4, 1.3],
    [-3.4, 5.4, 11.0, 1.0],
    [7.8, 6.8, -3.6, 3.8], // right-hand tree
  ];
  const sunDir = new THREE.Vector3();
  const napRay = new THREE.Ray();
  const napBox = new THREE.Box3(
    new THREE.Vector3(-SHED.halfW - SHED.sideOverhang, 0, -SHED.halfD - SHED.backOverhang),
    new THREE.Vector3(SHED.halfW + SHED.sideOverhang, SHED.gablePeakY, SHED.halfD + SHED.frontOverhang)
  );
  const napSphere = new THREE.Sphere();
  const inSun = (x: number, z: number): boolean => {
    napRay.origin.set(x, 0.2, z);
    napRay.direction.copy(sunDir);
    if (napRay.intersectsBox(napBox)) return false;
    for (const [cx, cy, cz, r] of SHADE_CROWNS) {
      napSphere.center.set(cx, cy, cz);
      napSphere.radius = r;
      if (napRay.intersectsSphere(napSphere)) return false;
    }
    return true;
  };
  const pickNapSpot = (dogPos: THREE.Vector3): XZ | null => {
    // In the snow: the dry bricks under the eaves (the behaviour's fallback)
    if (xmas.cover > 0.3) return null;
    // In the rain (or on the wet lawn after it): the same dry bricks
    if (rain.fall > 0.1 || rain.wet > 0.3) return null;
    const sun = lighting.sunLight;
    if (sun.intensity < 0.6) return null;
    sunDir.copy(sun.position).sub(sun.target.position).normalize();
    if (sunDir.y < 0.08) return null;
    const cp = camera.position;
    const viewOk = !(cp.z < SHED.halfD + 0.8 || cp.y > 7 || photo.active);
    let best: XZ | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < 48; i++) {
      const p = sampleVisibleYardPoint(Math.random, 1.4, doorsWanted);
      if (!inSun(p.x, p.z)) continue;
      let score = Math.hypot(p.x - dogPos.x, p.z - dogPos.z) + Math.random() * 2;
      if (viewOk) {
        offerProbe.set(p.x, 0.15, p.z).project(camera);
        const visible = offerProbe.z < 1 && offerProbe.y > -0.7 && offerProbe.y < 0.45 && Math.abs(offerProbe.x) < 0.75;
        if (!visible) score += 20;
      }
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  };
  dog.setNapSpotProvider(pickNapSpot);
  dog.setPreferFence(() => pupCam.active);
  // Idle activities (?idle=on|off; off with ?debug so automation stays deterministic)
  const idleParam = urlParams.get('idle');
  idleOn = idleParam === 'on' || (idleParam !== 'off' && !urlParams.has('debug'));
  dog.setIdleActivities(idleOn);
  environment.leaves.enabled = idleOn && !xmas.on && !rain.on;
  // ?season=winter|spring|fall for this visit, else the remembered choice (?xmas=on, below, wins)
  {
    const param = urlParams.get('season');
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(SEASON_KEY);
    } catch {
      // storage unavailable: winter
    }
    const want = isSeason(param) ? param : stored;
    if (isSeason(want)) setSeason(want, true, false);
  }
  // Christmas mode: ?xmas=on|off for this visit, else the remembered choice
  const xmasParam = urlParams.get('xmas');
  let xmasStored = false;
  try {
    xmasStored = localStorage.getItem(XMAS_KEY) === 'on';
  } catch {
    // storage unavailable: off
  }
  // (a season asked for in the URL beats a remembered Christmas)
  const seasonAsked = isSeason(urlParams.get('season')) && environment.season !== 'winter';
  setChristmas(xmasParam === 'on' || (xmasParam !== 'off' && xmasStored && !seasonAsked), true, false);
  // Rain: ?rain=on|off for this visit, else the remembered choice (it wins over a remembered
  // Christmas only when asked for in the URL)
  {
    const param = urlParams.get('rain');
    let stored = false;
    try {
      stored = localStorage.getItem(RAIN_KEY) === 'on';
    } catch {
      // storage unavailable: off
    }
    const want = param === 'on' || (param !== 'off' && stored && !xmas.on);
    if (want) setRain(true, true, false);
  }

  // ===========================================================================
  // 6. SHADER WARM-UP, RESIZE & ANIMATION LOOP
  // ===========================================================================
  // Compile every material up front. With KHR_parallel_shader_compile the driver compiles in the
  // background and the loader keeps animating instead of the first frame freezing the page.
  await loader.step(0.78, 'Switching on the lights');
  const compileStart = performance.now();
  // (Christmas mode's pieces are hidden while it's off, and hidden objects aren't compiled)
  const unprewarm = xmas.prewarm();
  const unprewarmRain = rain.prewarm();
  birds.group.visible = true;
  await compileForComposer(renderer, scene, camera);
  birds.group.visible = false;
  unprewarmRain();
  unprewarm();
  console.debug(`[tajmashed] shaders compiled in ${(performance.now() - compileStart).toFixed(0)} ms`);

  window.addEventListener('resize', () => {
    quality.resize();
    // (a portrait keeps its lens; leaving it picks the one for the window as it is then)
    if (portrait) return;
    moveFov(walkFov(camera.aspect), 0, true);
    // Turning a phone re-frames the shed, unless the user has moved the view
    const { id } = framed;
    if (!CAMERA_PRESETS[id].fit || attract.active) return;
    if ((camTween?.endPos ?? camera.position).distanceTo(framed.pos) > 0.05) return;
    framed = { id, pos: presetPos(id) };
    moveCamera(framed.pos.clone(), CAMERA_PRESETS[id].target.clone(), 0, true);
  });
  // Moving the window to a monitor with a different pixel ratio doesn't always fire 'resize'
  // (and resolution media-query 'change' events aren't reliable either), so compare every frame.
  let lastDevicePixelRatio = window.devicePixelRatio;

  const timer = new THREE.Timer();
  timer.connect(document);
  let lastFrameAt = performance.now();
  let statsAccum = 0;

  function updateStatsOverlay(): void {
    const s = quality.stats;
    const tris = s.triangles >= 1e6 ? `${(s.triangles / 1e6).toFixed(2)}M` : `${Math.round(s.triangles / 1e3)}k`;
    statsEl.textContent =
      `${s.fps.toFixed(0)} fps   ${s.frameMs.toFixed(1)} ms` +
      (s.gpuMs !== null ? `   gpu ${s.gpuMs.toFixed(1)} ms` : '') +
      '\n' +
      `${s.drawCalls} draws   ${tris} tris\n` +
      `${s.width}×${s.height} @ ${s.pixelRatio.toFixed(2)}×   fur ${dog.furShellCount}`;
  }

  const soundFrame = {
    camera,
    elapsed: 0,
    day: 1,
    cardinalPerch: null as THREE.Vector3 | null,
    night: 0,
    doorSwing: 0,
    dogHead: new THREE.Vector3(),
    pant: 0,
    rub: 0,
  };
  const attention = new THREE.Vector3();
  /** Wall time spent paused in photo mode (the simulation clock skips it). */
  let pausedTotal = 0;

  function renderFrame(timestamp?: number): void {
    const now = performance.now();
    const frameMs = now - lastFrameAt;
    lastFrameAt = now;

    timer.update(timestamp);
    const rawDelta = timer.getDelta();
    // Camera moves and the UI run on wall time; the simulation stops while photo mode is paused
    const wallDt = Math.min(rawDelta, 0.05);
    if (frozen || photo.capturing) pausedTotal += rawDelta;
    const dt = frozen ? 0 : wallDt;
    const elapsed = timer.getElapsed() - pausedTotal;

    // A photo is being taken: it draws its own frames, of the scene exactly as it is
    if (photo.capturing) {
      if (sound.enabled) {
        soundFrame.pant = 0;
        soundFrame.rub = 0;
        sound.update(wallDt, soundFrame);
      }
      return;
    }

    if (cycling) {
      let t = currentTimeVal + cycleDir * (2 / CYCLE_SECONDS) * wallDt;
      if (t >= 1) {
        t = 1;
        cycleDir = -1;
      } else if (t <= 0) {
        t = 0;
        cycleDir = 1;
      }
      setTimeOfDay(t);
    } else if (timeTween) {
      timeTween.t = Math.min(1, timeTween.t + wallDt / 1.6);
      const u = timeTween.t;
      setTimeOfDay(timeTween.from + (timeTween.to - timeTween.from) * u * u * (3 - 2 * u));
      if (u >= 1) timeTween = null;
    }
    attract.update(wallDt);

    if (window.devicePixelRatio !== lastDevicePixelRatio) {
      lastDevicePixelRatio = window.devicePixelRatio;
      quality.resize();
    }

    if (camTween) {
      camTween.progress = Math.min(1, camTween.progress + wallDt / camTween.duration);
      const t = camTween.progress;
      // Smooth cubic ease-in-out
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      camera.position.lerpVectors(camTween.startPos, camTween.endPos, eased);
      controls.target.lerpVectors(camTween.startTarget, camTween.endTarget, eased);
      if (camTween.progress >= 1) {
        camTween = null;
      }
    }

    if (fovTween) {
      fovTween.t = Math.min(1, fovTween.t + wallDt / fovTween.duration);
      setFov(fovTween.from + (fovTween.to - fovTween.from) * THREE.MathUtils.smootherstep(fovTween.t, 0, 1));
      if (fovTween.t >= 1) fovTween = null;
    }

    if (hoverPending) {
      const tag = hitInteractive(hoverPending.x, hoverPending.y);
      setCursor(tag === 'ball' && ball.state === 'free' ? 'grab' : tag !== null ? 'pointer' : null);
      hoverPending = null;
      // The pup watches the pointer moving near it
      dog.getHeadPosition(headPos);
      if (raycaster.ray.distanceSqToPoint(headPos) < 0.8 * 0.8) {
        raycaster.ray.closestPointToPoint(headPos, attention);
        dog.setAttention(attention);
      }
    }

    if (pet.active) {
      if (!dog.canPet) {
        endPet();
      } else {
        const held = performance.now() / 1000 - pet.downAt;
        if (!pet.stroking && (held > 0.18 || Math.hypot(pet.x - pet.downX, pet.y - pet.downY) >= TAP_MAX_PX)) {
          pet.stroking = true;
          setCursor('grabbing');
        }
        if (pet.stroking) {
          // Stroke speed from pointer travel: ~700 px/s is brisk rubbing
          const speedPx = pet.travel / Math.max(wallDt, 1 / 240);
          pet.travel = 0;
          pet.rub += (Math.min(1, speedPx / 700) - pet.rub) * (1 - Math.exp(-8 * wallDt));
          const onHead = petHandAt(pet.x, pet.y);
          dog.setPetting({ hand: petHand, onHead, rub: pet.rub });
        }
      }
    }

    if (doorOpenWait >= 0) {
      doorOpenWait += dt;
      if (!dog.inDoorSweep() || doorOpenWait > DOOR_WAIT_MAX) {
        doorOpenWait = -1;
        shed.setDoorsOpen(true);
      }
    }
    if (doorCloseWait && !dog.holdsDoors) {
      doorCloseWait = false;
      shed.setDoorsOpen(false);
    }
    shed.update(dt);
    ballSnapshot.state = ball.state;
    ballSnapshot.dragTarget = ball.dragTarget;
    ballSnapshot.tugAllowed = !attract.active && !photo.paused;
    if (ball.state === 'dragging' && !ball.tugging && ballSnapshot.tugAllowed && !dog.holdsDoors) {
      const ds = getYardSurface(dog.group.position.x, dog.group.position.z).surface;
      const onSteps = ds === 'stepHigh' || ds === 'stepLow';
      const hd = Math.hypot(ball.dragTarget.x - dog.group.position.x, ball.dragTarget.z - dog.group.position.z);
      ball.setTeaseDip(onSteps ? 0 : 1 - THREE.MathUtils.smoothstep(hd, 0.7, 1.35));
    } else {
      ball.setTeaseDip(0);
    }
    dog.setDoorSwing(shed.doorSwing);
    dog.setLeaf(environment.leaves.current());
    dog.update(dt, elapsed, ballSnapshot, camera.position, fetchCallbacks);
    if (dog.carryingBall || dog.tuggingBall) {
      dog.getMouthBallTransform(mouthPos, mouthQuat);
      ball.syncCarriedTransform(mouthPos, mouthQuat, dt);
    }
    if (!attract.active) pupCam.update(wallDt, camTween, userOrbiting);
    environment.update(dt, elapsed, shed.doorSwing, ballBlockers);
    // The sun stands higher in spring and fall
    const { x: spring, y: fall } = ENV_UNIFORMS.uSeason.value;
    lighting.setSeason(spring, fall);
    environment.syncSun(lighting.sunLight);
    // Christmas mode: weather, snow cover, lights and decorations
    xmas.update(dt, elapsed, THREE.MathUtils.smoothstep(currentTimeVal, 0.5, 0.82), camera, soffitLevel);
    // What stands in the light from the shed at night
    dog.castRoomShadow();
    setBallBlocker(ball.position, BALL_RADIUS);
    setSnowmanBlocker(xmas.decor.snowman, xmas.state.decor);
    // Rain mode: the sky, the rain, the wet yard and the wet pup
    rain.update(dt, elapsed, camera, soffitLevel);
    const clearSky = (1 - Math.max(xmas.state.weather, xmas.cover)) * (1 - rain.weather);
    flightSky.season = environment.season;
    pupThreat.x = dog.group.position.x;
    pupThreat.z = dog.group.position.z;
    ballThreat.x = ball.position.x;
    ballThreat.z = ball.position.z;
    flightSky.sunny = clearSky * (1 - THREE.MathUtils.smoothstep(currentTimeVal, 0.34, 0.5));
    butterflies.update(dt, flightSky);
    // The cardinal still visits in the golden hour after the butterflies have gone.
    flightSky.sunny = clearSky * (1 - THREE.MathUtils.smoothstep(currentTimeVal, 0.5, 0.74));
    birds.update(dt, flightSky);
    // Interactive grass: the pup's paws (and naps) press the lawn down (in snow: footprints)
    grassDt = dt;
    dog.forEachGroundContact(stampGrass, xmas.printing);
    environment.trample.update(renderer, dt);
    // While the day cycle runs the sky IBL re-bakes less often (it changes slowly)
    lighting.update(timer.getElapsed(), cycling ? 0.35 : 0.12);
    // (wall-clock rate, so the fade also runs while photo mode is paused)
    firefliesFade = THREE.MathUtils.clamp(firefliesFade + (firefliesOn ? 1 : -1) * wallDt / 1.2, 0, 1);
    fireflies.update(
      elapsed,
      THREE.MathUtils.smoothstep(currentTimeVal, 0.62, 0.86) * (1 - xmas.state.weather) * (1 - rain.weather) * THREE.MathUtils.smoothstep(firefliesFade, 0, 1),
    );

    if (sound.enabled) {
      sound.setSnow(xmas.cover);
      sound.setRain(rain.fall, rain.drip);
      soundFrame.elapsed = elapsed;
      soundFrame.day = 1 - THREE.MathUtils.smoothstep(currentTimeVal, 0.5, 0.74);
      soundFrame.cardinalPerch = birds.bird.state === 'perch' ? birds.bird.at : null;
      soundFrame.night = THREE.MathUtils.smoothstep(currentTimeVal, 0.6, 0.85);
      soundFrame.doorSwing = shed.doorSwing;
      dog.getHeadPosition(soundFrame.dogHead);
      soundFrame.pant = frozen ? 0 : dog.pantAmount;
      soundFrame.rub = pet.stroking ? pet.rub : 0;
      sound.update(wallDt, soundFrame);
    }
    photo.update();

    controls.update();
    if (camera.position.y < 0.25) {
      camera.position.y = 0.25;
    }
    dustMotes.update(elapsed, settings.lightShafts, camera);
    // (only the view, the doors and the lights matter, which restart a refined still already)
    roomLight.doorSwing = shed.doorSwing;
    roomLight.snow = xmas.cover;
    renderer.toneMappingExposure = roomExposure(camera.position, camera.getWorldDirection(viewDir).z, roomLight);

    // Camera-dependent level of detail (fur shells, grass blade density)
    dog.updateLod(camera, quality.stats.height || window.innerHeight);
    environment.updateLod(camera);

    // (while Christmas mode's shaders compile, the last frame stays up)
    if (!xmas.holding && !rain.holding) {
      // Paused and at rest, photo mode refines the picture instead
      if (!photo.paused) refiner.stop();
      // Include every state that can change the picture while paused, or refined stills won't restart.
      let shedView = `${currentTimeVal} ${soffitLevel} ${interiorManualOverride} ${shed.doorSwing} ${scene.environment?.id} ${settings.shadows} ${spring} ${fall}`;
      if (bounce) {
        // Weather also changes the hemisphere and sun between sky-map bakes.
        shedView += ` ${lighting.overcast} ${lighting.rain}`;
        lighting.getRoomSky(bounce.sky, bounce.ground);
        bounce.update(shedView, currentTimeVal, spring, fall, shed.doorSwing, lighting.sunLight, shed.interiorLight);
      }
      puddleReflection.update(renderer, camera.position, shedView, rainState);
      const yardView = `${shedView} ${xmas.cover.toFixed(1)} ${rainState[0].toFixed(1)}`;
      // At most one of the two draws in a frame; they take turns while the light keeps changing
      const probes = roomProbeFirst ? [roomProbe, yardProbe] : [yardProbe, roomProbe];
      if (probes[0].update(renderer, yardView) || probes[1].update(renderer, yardView)) roomProbeFirst = !roomProbeFirst;
      const scenery = `${shedView} ${firefliesFade} ${rainState[0]} ${rainState[1]} ${yardProbe.version} ${roomProbe.version}`;
      if (!photo.paused || !refiner.update(wallDt, scenery)) quality.render(dt, frameMs);
      photo.setRefined(refiner.progress);
    }

    if (settings.showStats) {
      statsAccum += frameMs;
      if (statsAccum > 250) {
        statsAccum = 0;
        updateStatsOverlay();
      }
    }
  }

  // First frame while the loader is still up (uploads textures/geometry, builds shadow maps)
  await loader.step(0.92, 'Opening the doors');
  renderFrame();
  await nextPaint();
  renderFrame();

  function animate(timestamp?: number): void {
    requestAnimationFrame(animate);
    renderFrame(timestamp);
  }
  requestAnimationFrame(animate);

  // ?debug exposes internals for profiling from the console / automation
  if (urlParams.has('debug')) {
    const down = new THREE.Vector3(0, -1, 0);
    const fetchApi = {
      getState: () => ({
        behavior: dog.behaviorState,
        activity: dog.activity,
        expression: dog.expression,
        carrying: dog.carryingBall,
        ball: ball.state,
        ballPos: ball.position.toArray(),
        dogPos: dog.group.position.toArray(),
        dogYaw: dog.group.rotation.y,
      }),
      /** Drop the ball from the drag height at (x, z) and send the pup after it. */
      dropBallAt: (x: number, z: number) => {
        if (ball.state === 'carried') return false;
        ball.dropAt(x, z);
        dog.onBallReleased(ball.position);
        return true;
      },
      /** Lift the ball as if grabbed and hold it over (x, z) (shows the drop guide). */
      startDrag: (x: number, z: number) => {
        const now = performance.now() / 1000;
        if (!ball.beginDrag(x, z, now)) return false;
        ball.updateDragFromRay(new THREE.Ray(new THREE.Vector3(x, 20, z), down), now, doorsWanted);
        dog.onBallDragStart(ball.position);
        return true;
      },
      moveDrag: (x: number, z: number) => ball.updateDragFromRay(new THREE.Ray(new THREE.Vector3(x, 20, z), down), performance.now() / 1000, doorsWanted),
      release: () => {
        if (ball.state !== 'dragging') return;
        if (dog.tuggingBall) {
          ball.attachToMouth();
          dog.onBallReleased(ball.position);
          return;
        }
        ball.endDrag(performance.now() / 1000 + 1, false, doorsWanted);
        dog.onBallReleased(ball.position);
      },
      setDebugPose: (pose: Parameters<typeof dog.setDebugPose>[0], speed?: number, phase?: number) => dog.setDebugPose(pose, speed, phase),
      getDrawCalls: () => quality.stats.drawCalls,
      /** Start an idle activity now (see IdleActivityKind), or drop a leaf to chase. */
      startActivity: (kind: Parameters<typeof dog.startActivity>[0]) => dog.startActivity(kind),
      call: callTuck,
      /** Show an expression now: 'bark' | 'tilt' | 'flick' | 'scratch' | 'scent' | 'yawn' | 'twitch' | 'listen'. */
      express: (kind: Parameters<typeof dog.express>[0]) => dog.express(kind),
      dropLeaf: (x?: number, y?: number, z?: number) => environment.leaves.spawn(x === undefined ? undefined : new THREE.Vector3(x, y ?? 3, z ?? 4)),
      dropPetal: () => environment.leaves.spawnPetal(),
      setIdle: (on: boolean) => {
        idleOn = on;
        dog.setIdleActivities(on);
        environment.leaves.enabled = on && !xmas.on && !rain.on;
      },
    };
    Object.assign(window, {
      __tj: {
        renderer,
        scene,
        camera,
        controls,
        quality,
        dog,
        furTuning: FUR_TUNING,
        environment,
        shed,
        fetch: fetchApi,
        getSettings: () => settings,
        attract,
        photo,
        sound,
        fireflies,
        butterflies,
        birds,
        dustMotes,
        xmas,
        snowState,
        /** Christmas mode on / off (`instant` skips the transitions; not remembered). */
        setChristmas: (on: boolean, instant = false) => setChristmas(on, instant, false),
        rain,
        rainState,
        coatState,
        /** Rain on / off (`instant` skips the transitions; not remembered). */
        setRain: (on: boolean, instant = false) => setRain(on, instant, false),
        setSeason: (season: Season, instant = false) => setSeason(season, instant, false),
        /** Fireflies on / off (`instant` skips the fade; not remembered). */
        setFireflies: (on: boolean, instant = false) => setFireflies(on, instant, false),
        leaves: environment.leaves,
        trample: environment.trample,
        yardProbe,
        roomProbe,
        setCycling,
        pickOfferSpot,
        pickNapSpot,
        setTimeOfDay: (t: number) => setTimeOfDay(t, true),
      },
    });
  }
  await loader.finish();

  // Small windows have no room for the hints under the title: say it once instead
  const HINT_KEY = 'tajmashed.hint.v1';
  if (appEl.classList.contains('compact') && !appEl.classList.contains('hud-hidden') && !photo.active) {
    try {
      if (localStorage.getItem(HINT_KEY)) return;
      localStorage.setItem(HINT_KEY, 'seen');
    } catch {
      // storage unavailable: show it every time
    }
    showToast('Tap the doors to open them, stroke the pup, or drag the ball to play fetch. Drag anywhere else to look around.');
  }
}
