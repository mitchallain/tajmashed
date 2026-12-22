import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SHED } from './scene/dimensions';
import { createTextures } from './scene/textures';
import { createShed } from './scene/shed';
import { createDog, startDogFurBake } from './scene/dog';
import { TAP_MAX_PX, TAP_MAX_SEC } from './scene/ball';
import { createEnvironment } from './scene/environment';
import { createLighting } from './scene/lighting';
import { createLoader, nextPaint } from './ui/loader';
import { createSettingsPanel } from './ui/settingsPanel';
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

  // ===========================================================================
  // 1. RENDERER, SETTINGS, SCENE, CAMERA & CONTROLS
  // ===========================================================================
  await loader.step(0.03, 'Starting the renderer');
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
  const urlParams = new URLSearchParams(window.location.search);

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
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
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

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.06, 160);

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
  const lighting = createLighting(scene, renderer);

  await loader.step(0.18, 'Framing the shed');
  const shed = createShed(textures);

  const yardSteps = ['Growing the pecan', 'Leafing out the oaks', 'Planting the tree line', 'Raking the leaves'];
  await loader.step(0.27, 'Mowing the lawn');
  const environment = await createEnvironment(textures, async (label) => {
    const i = label ? yardSteps.indexOf(label) : -1;
    await loader.step(0.27 + (0.33 * (i + 1)) / (yardSteps.length + 1), label ?? 'Planting the yard');
  });

  scene.add(environment.group);
  scene.add(shed.group);

  // While the fur worker finishes: compile the shed/yard shaders and upload their textures
  await loader.step(0.62, 'Grooming the pup');
  const [fur] = await Promise.all([dogFur, warmUp(renderer, scene, camera)]);
  const dog = await createDog(fur);
  scene.add(dog.group);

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
    environment.setGrassDensity(settings.grassDensity);
    dog.setMaxFurShells(settings.furShells);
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
  }

  const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
    // Matches the eye-level framing of IMG_3781.heic with the ball & lawn visible above the HUD bar
    front: {
      pos: new THREE.Vector3(-0.3, 1.55, 11.8),
      target: new THREE.Vector3(0.0, 2.55, 0.0),
    },
    // Architectural 3/4 showcase highlighting depth, standing-seam roof & yard
    quarter: {
      pos: new THREE.Vector3(-5.4, 2.55, 6.8),
      target: new THREE.Vector3(0.15, 1.45, 0.2),
    },
    // Glides inside the doorway to showcase sheetrock, click-vinyl floor, workbench & exposed rafters
    interior: {
      // Centered on the doorway so the camera stays clear of both swinging leaves (radius 0.79 m)
      pos: new THREE.Vector3(-1.03, 1.54, 2.12),
      target: new THREE.Vector3(0.22, 1.78, -1.25),
    },
    // Close-up portrait of the scruffy corgi/terrier mix sitting along the top step
    pup: {
      pos: new THREE.Vector3(-0.26, 0.7, 3.2),
      target: new THREE.Vector3(SHED.steps.centerX - 0.02, SHED.steps.topY + 0.2, SHED.halfD + 0.2),
    },
  };

  camera.position.copy(CAMERA_PRESETS.front.pos);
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

  function goToPreset(id: CameraPresetId): void {
    const preset = CAMERA_PRESETS[id];
    if (reducedMotion.matches) {
      // Jump straight to the preset instead of flying there
      camTween = null;
      camera.position.copy(preset.pos);
      controls.target.copy(preset.target);
      controls.update();
    } else {
      camTween = {
        startPos: camera.position.clone(),
        endPos: preset.pos.clone(),
        startTarget: controls.target.clone(),
        endTarget: preset.target.clone(),
        progress: 0,
        duration: 1.05,
      };
    }

    if (id === 'interior' && !doorsWanted) {
      setDoorsState(true);
    }
    if (id === 'pup' && doorsWanted) {
      setDoorsState(false);
    }

    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      setPressed(btn, btn.dataset.cam === id);
    });
  }

  // Cancel camera tween if user manually interacts
  controls.addEventListener('start', () => {
    camTween = null;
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
  let interiorManualOverride: boolean | null = null;
  let currentTimeVal: number = TIME_PRESETS.afternoon;

  const timeSlider = document.getElementById('time-slider') as HTMLInputElement;
  const btnDoors = document.getElementById('btn-doors') as HTMLButtonElement;
  const btnSoffit = document.getElementById('btn-soffit') as HTMLButtonElement;
  const btnInteriorLight = document.getElementById('btn-interior-light') as HTMLButtonElement;
  const btnToggleHud = document.getElementById('btn-toggle-hud') as HTMLButtonElement;
  const appEl = document.getElementById('app') as HTMLDivElement;

  function syncFixtureLights(): void {
    const autoFactor = lighting.getRecommendedNightFactor();
    const soffitFactor = soffitManualOverride !== null ? (soffitManualOverride ? 1 : 0) : autoFactor;
    const interiorFactor = interiorManualOverride !== null ? (interiorManualOverride ? 1 : 0) : autoFactor;

    shed.setSoffitLightsIntensity(soffitFactor);
    shed.setInteriorLightIntensity(interiorFactor);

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
      activePreset?.textContent?.trim() || `${Math.round(currentTimeVal * 100)}% through the day`
    );
  }

  function setDoorsState(open: boolean): void {
    doorsWanted = open;
    dog.setSteppedAside(open);
    // Opening: if the pup is in a leaf's way (e.g. sitting on the top step) the doors wait until
    // it has hopped aside (see renderFrame)
    doorOpenWait = open && !shed.doorsOpen && dog.inDoorSweep() ? 0 : -1;
    if (doorOpenWait < 0) shed.setDoorsOpen(open);
    btnDoors.textContent = open ? 'Close Doors' : 'Open Doors';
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
      setTimeOfDay(TIME_PRESETS[key], true);
    });
  });

  timeSlider.addEventListener('input', () => {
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
    btnToggleHud.textContent = hidden ? 'Show UI' : 'Hide UI';
    (document.getElementById('hud-panel') as HTMLElement).inert = hidden;
    if (hidden) panel.toggle(false);
  }

  btnToggleHud.addEventListener('click', toggleHud);
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'h' || e.key === 'H') {
      toggleHud();
    } else if (e.key === 'q' || e.key === 'Q') {
      if (!appEl.classList.contains('hud-hidden')) panel.toggle();
    }
  });

  // Initialize starting time, lights & optional URL query params (?cam=&time=&doors=&hud=)
  const initTime = urlParams.get('time') as keyof typeof TIME_PRESETS | null;
  setTimeOfDay(initTime && initTime in TIME_PRESETS ? TIME_PRESETS[initTime] : TIME_PRESETS.afternoon, true);

  const initCam = urlParams.get('cam') as CameraPresetId | null;
  if (initCam && initCam in CAMERA_PRESETS) {
    const p = CAMERA_PRESETS[initCam];
    camera.position.copy(p.pos);
    controls.target.copy(p.target);
    controls.update();
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      setPressed(btn, btn.dataset.cam === initCam);
    });
    if (initCam === 'interior') {
      setDoorsState(true);
    }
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
    }
  }

  if (urlParams.get('doors') === 'open') {
    setDoorsState(true);
  }
  if (urlParams.get('hud') === 'hidden') {
    toggleHud();
  }

  // ===========================================================================
  // 5. RAYCAST INTERACTION (CLICK DOORS, PUP, OR DOG BALL)
  // ===========================================================================
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const interactiveRoots: THREE.Object3D[] = [...shed.doorHitTargets, dog.hitTarget, environment.ballHitTarget];

  /** A ball hit this far (m) behind the dog's hit box still counts as clicking the ball. */
  const BALL_OVER_DOG_PICK = 0.3;

  function hitInteractive(clientX: number, clientY: number): string | null {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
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
    ball.cancelDrag(doorsWanted);
    dog.onBallDragCancelled();
    controls.enabled = true;
    setCursor(null);
  }

  // Capture phase on the window so the grab is decided before OrbitControls sees the event
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target !== canvas || e.button !== 0 || drag.active) return;
      if (ball.state !== 'free' || hitInteractive(e.clientX, e.clientY) !== 'ball') return;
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
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 6) return; // Was an orbit drag, not a click

    const tag = hitInteractive(e.clientX, e.clientY);
    if (tag === 'door') {
      setDoorsState(!doorsWanted);
    } else if (tag === 'dog' || tag === 'ball') {
      // Clicking the pup (or the ball in its mouth) gets an excited wiggle / hop / burst
      dog.triggerHappy();
    }
  });

  canvas.addEventListener('pointercancel', finishCancelledDrag);
  canvas.addEventListener('lostpointercapture', (e) => {
    if (drag.active && e.pointerId === drag.pointerId) finishCancelledDrag();
  });
  window.addEventListener('blur', finishCancelledDrag);

  // Hover raycasts are throttled to one per animation frame
  let hoverPending: { x: number; y: number } | null = null;
  canvas.addEventListener('pointermove', (e) => {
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
  const ballSnapshot = { state: ball.state, pos: ball.position, vel: ball.velocity };
  const fetchCallbacks = {
    onCatchBall: () => ball.attachToMouth(),
    onDropBall: (p: THREE.Vector3, fwd: { x: number; z: number }) => ball.dropFromMouth(p, fwd),
  };
  const mouthPos = new THREE.Vector3();
  const mouthQuat = new THREE.Quaternion();
  const ballBlockers = [dog.ballBlocker];

  // ===========================================================================
  // 6. SHADER WARM-UP, RESIZE & ANIMATION LOOP
  // ===========================================================================
  // Compile every material up front. With KHR_parallel_shader_compile the driver compiles in the
  // background and the loader keeps animating instead of the first frame freezing the page.
  await loader.step(0.78, 'Switching on the lights');
  const compileStart = performance.now();
  await compileForComposer(renderer, scene, camera);
  console.debug(`[tajmashed] shaders compiled in ${(performance.now() - compileStart).toFixed(0)} ms`);

  window.addEventListener('resize', () => quality.resize());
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

  function renderFrame(timestamp?: number): void {
    const now = performance.now();
    const frameMs = now - lastFrameAt;
    lastFrameAt = now;

    timer.update(timestamp);
    const dt = Math.min(timer.getDelta(), 0.05);
    const elapsed = timer.getElapsed();

    if (window.devicePixelRatio !== lastDevicePixelRatio) {
      lastDevicePixelRatio = window.devicePixelRatio;
      quality.resize();
    }

    if (camTween) {
      camTween.progress = Math.min(1, camTween.progress + dt / camTween.duration);
      const t = camTween.progress;
      // Smooth cubic ease-in-out
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      camera.position.lerpVectors(camTween.startPos, camTween.endPos, eased);
      controls.target.lerpVectors(camTween.startTarget, camTween.endTarget, eased);
      if (camTween.progress >= 1) {
        camTween = null;
      }
    }

    if (hoverPending) {
      const tag = hitInteractive(hoverPending.x, hoverPending.y);
      setCursor(tag === 'ball' && ball.state === 'free' ? 'grab' : tag !== null ? 'pointer' : null);
      hoverPending = null;
    }

    if (doorOpenWait >= 0) {
      doorOpenWait += dt;
      if (!dog.inDoorSweep() || doorOpenWait > DOOR_WAIT_MAX) {
        doorOpenWait = -1;
        shed.setDoorsOpen(true);
      }
    }
    shed.update(dt);
    ballSnapshot.state = ball.state;
    dog.setDoorSwing(shed.doorSwing);
    dog.update(dt, elapsed, ballSnapshot, camera.position, fetchCallbacks);
    if (dog.carryingBall) {
      dog.getMouthBallTransform(mouthPos, mouthQuat);
      ball.syncCarriedTransform(mouthPos, mouthQuat);
    }
    environment.syncSun(lighting.sunLight);
    environment.update(dt, elapsed, shed.doorSwing, ballBlockers);
    lighting.update(elapsed);

    controls.update();
    if (camera.position.y < 0.25) {
      camera.position.y = 0.25;
    }

    // Camera-dependent level of detail (fur shells, grass blade density)
    dog.updateLod(camera, quality.stats.height || window.innerHeight);
    environment.updateLod(camera);

    quality.render(dt, frameMs);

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
    const fetch = {
      getState: () => ({
        behavior: dog.behaviorState,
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
        ball.endDrag(performance.now() / 1000 + 1, false, doorsWanted);
        dog.onBallReleased(ball.position);
      },
      setDebugPose: (pose: Parameters<typeof dog.setDebugPose>[0], speed?: number, phase?: number) => dog.setDebugPose(pose, speed, phase),
      getDrawCalls: () => quality.stats.drawCalls,
    };
    Object.assign(window, { __tj: { renderer, scene, camera, controls, quality, dog, environment, shed, fetch, getSettings: () => settings } });
  }
  await loader.finish();
}
