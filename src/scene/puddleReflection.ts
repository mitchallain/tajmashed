import * as THREE from 'three';
import { SHED } from './dimensions.ts';

// A small, linear HDR view of just the shed from below the lawn. Aim it at the facade, not
// along the main camera: even an off-screen window can be reflected in a puddle, and panning,
// zooming, falling rain and the ripples themselves need no new draw. Transparent = keep the sky.
const MIRROR_LAYER = 1;
const facade = new THREE.Vector3(0, SHED.gablePeakY * 0.45, SHED.halfD);

export function createPuddleReflection(scene: THREE.Scene, shed: THREE.Group, receivers: THREE.Material[]) {
  const mirror = new THREE.PerspectiveCamera(60, 1, 0.05, 80);
  mirror.layers.set(MIRROR_LAYER);
  const target = new THREE.WebGLRenderTarget(384, 384, { type: THREE.HalfFloatType });
  target.texture.name = 'Shed in the puddles';
  const map = { value: target.texture };
  const projection = { value: new THREE.Matrix4() };
  const clear = new THREE.Color();
  let lastKey: string | null = null;
  let lastWet = 0;

  // Same lights and shader variants as the main pass. Never sample the active render target:
  // the bricks and step treads are part of the shed but are themselves water receivers.
  scene.traverse((o) => {
    if (o instanceof THREE.Light) o.layers.enable(MIRROR_LAYER);
  });
  shed.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const materials = Array.isArray(o.material) ? o.material : [o.material];
    if (!materials.some((m) => receivers.includes(m))) o.layers.enable(MIRROR_LAYER);
  });
  for (const m of receivers) {
    // Chain the existing snow-print/ground patches. ShaderLib would clone the target to null.
    const prev = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = function (shader, renderer) {
      prev.call(this, shader, renderer);
      shader.uniforms.tjMirror = map;
      shader.uniforms.tjMirrorVP = projection;
    };
    m.customProgramCacheKey = () => key + '|tj-mirror';
    m.needsUpdate = true;
  }

  return {
    update(renderer: THREE.WebGLRenderer, eye: THREE.Vector3, key: string, rain: Float32Array) {
      const [wet, fill] = rain;
      // No GPU allocation in fair weather.
      if (fill <= 0) {
        lastKey = null;
        return;
      }
      const p = mirror.position;
      // Ignore the last millimetres of orbit damping and tiny changes as the walls dry.
      const moved = (p.x - eye.x) ** 2 + (p.y + eye.y) ** 2 + (p.z - eye.z) ** 2;
      if (lastKey === key && moved < 0.002 ** 2 && Math.abs(lastWet - wet) < 0.04) return;
      lastKey = null;
      p.set(eye.x, -eye.y, eye.z);
      mirror.lookAt(facade);
      // Fit the gable and the projecting eaves, leaving a border for distorted rays.
      mirror.fov = THREE.MathUtils.radToDeg(2 * Math.atan2(3.8, Math.max(1.3, p.distanceTo(facade) - 1.5)));
      mirror.updateProjectionMatrix();
      mirror.updateMatrixWorld();
      projection.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);

      const previous = renderer.getRenderTarget();
      renderer.getClearColor(clear);
      const alpha = renderer.getClearAlpha();
      // Leave the scheduled full-yard shadow update for the main camera.
      const shadows = renderer.shadowMap;
      const pending = shadows.needsUpdate;
      try {
        shadows.needsUpdate = false;
        renderer.setClearColor(0, 0);
        renderer.setRenderTarget(target);
        renderer.render(scene, mirror);
        lastWet = wet;
        // On boot or a shadow resize we may have sampled an uninitialised map.
        if (!pending || !shadows.enabled) lastKey = key;
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setClearColor(clear, alpha);
        shadows.needsUpdate = pending;
      }
    },
  };
}
