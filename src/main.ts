import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SHED } from './scene/dimensions';
import { createTextures } from './scene/textures';
import { createShed } from './scene/shed';
import { createDog } from './scene/dog';
import { createEnvironment } from './scene/environment';
import { createLighting } from './scene/lighting';

// =========================================================================
// 1. RENDERER, SCENE, CAMERA & CONTROLS
// =========================================================================
const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
const urlParams = new URLSearchParams(window.location.search);
const lowQuality = urlParams.get('quality') === 'low';

function showFatalError(message: string): never {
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

let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: lowQuality,
    powerPreference: 'high-performance',
  });
} catch (err) {
  showFatalError(
    `Your browser could not create a WebGL context (${err instanceof Error ? err.message : String(err)}).`
  );
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, lowQuality ? 1.25 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.environmentIntensity = 0.9;

const camera = new THREE.PerspectiveCamera(
  42,
  window.innerWidth / window.innerHeight,
  0.06,
  160
);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
// Allow looking slightly upward from eye level (ground clipping is prevented by the y >= 0.25 clamp below)
controls.maxPolarAngle = Math.PI * 0.56;
controls.minDistance = 0.7;
controls.maxDistance = 22;

// =========================================================================
// 2. BUILD SCENE MODULES
// =========================================================================
const textures = createTextures();
const lighting = createLighting(scene, renderer);
const shed = createShed(textures);
const dog = createDog();
const environment = createEnvironment(textures);

scene.add(environment.group);
scene.add(shed.group);
scene.add(dog.group);

// =========================================================================
// 2b. POST-PROCESSING: MSAA HDR target -> GTAO ambient occlusion -> bloom -> output
// =========================================================================
let composer: EffectComposer | null = null;
let gtaoPass: GTAOPass | null = null;
let bloomPass: UnrealBloomPass | null = null;

if (!lowQuality) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));

  gtaoPass = new GTAOPass(scene, camera, size.x, size.y);
  gtaoPass.blendIntensity = 0.85;
  gtaoPass.updateGtaoMaterial({
    radius: 0.35,
    distanceExponent: 1.6,
    thickness: 1.2,
    scale: 1.0,
    samples: 16,
  });
  gtaoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  // Animated alpha-tested geometry (wind-blown grass, fur shells, leaf cards) would not
  // match GTAO's static normal pre-pass, so those meshes opt out via userData.noAO.
  // Cache the static noAO list once instead of traversing the full scene graph every frame.
  const noAOObjects: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (o.userData.noAO) noAOObjects.push(o);
  });
  const aoPassInternals = gtaoPass as unknown as {
    _overrideVisibility: () => void;
    _visibilityCache: THREE.Object3D[];
  };
  const baseOverride = aoPassInternals._overrideVisibility.bind(gtaoPass);
  aoPassInternals._overrideVisibility = () => {
    baseOverride();
    for (const o of noAOObjects) {
      if (o.visible) {
        o.visible = false;
        aoPassInternals._visibilityCache.push(o);
      }
    }
  };
  composer.addPass(gtaoPass);

  bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.08, 0.5, 0.92);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
}

// =========================================================================
// 3. CAMERA PRESETS & SMOOTH TRANSITIONS
// =========================================================================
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
  camTween = {
    startPos: camera.position.clone(),
    endPos: preset.pos.clone(),
    startTarget: controls.target.clone(),
    endTarget: preset.target.clone(),
    progress: 0,
    duration: 1.05,
  };

  if (id === 'interior' && !shed.doorsOpen) {
    setDoorsState(true);
  }
  if (id === 'pup' && shed.doorsOpen) {
    setDoorsState(false);
  }

  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cam === id);
  });
}

// Cancel camera tween if user manually interacts
controls.addEventListener('start', () => {
  camTween = null;
});

// =========================================================================
// 4. LIGHTING, DOORS & HUD STATE
// =========================================================================
const TIME_PRESETS = {
  afternoon: 0.18,
  golden: 0.55,
  night: 0.92,
} as const;

let soffitManualOverride: boolean | null = null;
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
  const soffitFactor =
    soffitManualOverride !== null ? (soffitManualOverride ? 1 : 0) : autoFactor;
  const interiorFactor =
    interiorManualOverride !== null ? (interiorManualOverride ? 1 : 0) : autoFactor;

  shed.setSoffitLightsIntensity(soffitFactor);
  shed.setInteriorLightIntensity(interiorFactor);

  btnSoffit.classList.toggle('active', soffitFactor > 0.35);
  btnInteriorLight.classList.toggle('active', interiorFactor > 0.35);
}

function setTimeOfDay(val: number, resetManualLights = false): void {
  currentTimeVal = THREE.MathUtils.clamp(val, 0, 1);
  timeSlider.value = currentTimeVal.toFixed(3);
  lighting.setTimeOfDay(currentTimeVal);
  scene.environmentIntensity = lighting.getEnvironmentIntensity();
  if (bloomPass) bloomPass.strength = lighting.getBloomStrength();

  if (resetManualLights) {
    soffitManualOverride = null;
    interiorManualOverride = null;
  }
  syncFixtureLights();

  // Highlight nearest time preset button
  document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((btn) => {
    const key = btn.dataset.time as keyof typeof TIME_PRESETS;
    const presetVal = TIME_PRESETS[key];
    btn.classList.toggle('active', Math.abs(currentTimeVal - presetVal) < 0.14);
  });
}

function setDoorsState(open: boolean): void {
  shed.setDoorsOpen(open);
  dog.setSteppedAside(open);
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
  setDoorsState(!shed.doorsOpen);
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
}

btnToggleHud.addEventListener('click', toggleHud);
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.key === 'h' || e.key === 'H') {
    toggleHud();
  }
});

// Initialize starting time, lights & optional URL query params (?cam=&time=&doors=&hud=)
const initTime = urlParams.get('time') as keyof typeof TIME_PRESETS | null;
setTimeOfDay(
  initTime && initTime in TIME_PRESETS ? TIME_PRESETS[initTime] : TIME_PRESETS.afternoon,
  true
);

const initCam = urlParams.get('cam') as CameraPresetId | null;
if (initCam && initCam in CAMERA_PRESETS) {
  const p = CAMERA_PRESETS[initCam];
  camera.position.copy(p.pos);
  controls.target.copy(p.target);
  controls.update();
  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cam === initCam);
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

// =========================================================================
// 5. RAYCAST INTERACTION (CLICK DOORS, PUP, OR DOG BALL)
// =========================================================================
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const interactiveRoots: THREE.Object3D[] = [
  ...shed.doorHitTargets,
  dog.hitTarget,
  environment.ballHitTarget,
];

function hitInteractive(clientX: number, clientY: number): string | null {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(interactiveRoots, true);
  for (const h of hits) {
    const tag = h.object.userData.interactive as string | undefined;
    if (tag) return tag;
  }
  return null;
}

let pointerDownPos = { x: 0, y: 0 };

canvas.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});

canvas.addEventListener('pointerup', (e) => {
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  if (dist > 6) return; // Was an orbit drag, not a click

  const tag = hitInteractive(e.clientX, e.clientY);
  if (tag === 'door') {
    setDoorsState(!shed.doorsOpen);
  } else if (tag === 'dog') {
    dog.triggerHappy();
  } else if (tag === 'ball') {
    environment.bounceBall();
    dog.triggerHappy();
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (e.buttons !== 0) {
    canvas.classList.remove('pointer');
    return;
  }
  const tag = hitInteractive(e.clientX, e.clientY);
  canvas.classList.toggle('pointer', tag !== null);
});

// =========================================================================
// 6. RESIZE & ANIMATION LOOP
// =========================================================================
window.addEventListener('resize', () => {
  const dpr = Math.min(window.devicePixelRatio, lowQuality ? 1.25 : 2);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) {
    composer.setPixelRatio(dpr);
    composer.setSize(window.innerWidth, window.innerHeight);
  }
});

const timer = new THREE.Timer();
timer.connect(document);

function animate(timestamp?: number): void {
  requestAnimationFrame(animate);

  timer.update(timestamp);
  const dt = Math.min(timer.getDelta(), 0.05);
  const elapsed = timer.getElapsed();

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

  shed.update(dt);
  dog.update(dt, elapsed);
  environment.syncSun(lighting.sunLight);
  environment.update(dt, elapsed);
  lighting.update(elapsed);

  controls.update();
  if (camera.position.y < 0.25) {
    camera.position.y = 0.25;
  }
  if (composer) {
    composer.render(dt);
  } else {
    renderer.render(scene, camera);
  }
}

animate();
