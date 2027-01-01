import * as THREE from 'three';
import { markDefine } from './shaderDefines.ts';

// A cached cube map of still things, in linear HDR, for reflections (yardProbe.ts, roomProbe.ts).
// Redrawn one face at a time when what it shows is out of date, never for the camera.

export interface CubeProbeOptions {
  name: string;
  /** Camera layer of the things it shows. */
  layer: number;
  size: number;
  origin: THREE.Vector3;
  /** Shader variant of the materials that reflect it, set while it is on. */
  define: string;
  receivers: readonly THREE.Material[];
}

export interface CubeProbe {
  /** The six cameras (+x, -x, +y, -y, +z, -z). */
  readonly faces: readonly THREE.PerspectiveCamera[];
  /** Use the probe (on) or the plain sky map. Off: no texture, no cost. */
  setEnabled: (on: boolean) => void;
  /**
   * Redraw what's out of date: all of it the first time, then one face per call. `key` names the
   * light, weather and season. Returns whether it drew anything.
   */
  update: (renderer: THREE.WebGLRenderer, key: string) => boolean;
  /** Goes up with every face drawn. */
  readonly version: number;
}

/** Put `roots` in the probe on `layer`, without the subtrees in `except`. */
export function showInProbe(layer: number, roots: readonly THREE.Object3D[], except: readonly THREE.Object3D[]): void {
  const show = (o: THREE.Object3D): void => {
    if (except.includes(o)) return;
    o.layers.enable(layer);
    o.children.forEach(show);
  };
  roots.forEach(show);
}

/**
 * `patch` adds the GLSL that samples `uniform samplerCube <uniform>`. While the probe itself is
 * drawn, that sampler holds a black 1x1 cube: test `textureSize` to fall back to the sky map.
 */
export function createCubeProbe(
  scene: THREE.Scene,
  { name, layer, size, origin, define, receivers }: CubeProbeOptions,
  uniform: string,
  patch: (fragmentShader: string) => string,
): CubeProbe {
  const rig = new THREE.CubeCamera(0.1, 120, new THREE.WebGLCubeRenderTarget(1));
  rig.coordinateSystem = THREE.WebGLCoordinateSystem;
  rig.updateCoordinateSystem();
  rig.position.copy(origin);
  rig.updateMatrixWorld();
  const faces = rig.children as THREE.PerspectiveCamera[];
  // (three shares one Layers between the six)
  for (const face of faces) {
    face.layers = new THREE.Layers();
    face.layers.set(layer);
  }
  const map: { value: THREE.Texture | null } = { value: null };
  let target: THREE.WebGLCubeRenderTarget | null = null;
  const drawn: (string | null)[] = faces.map(() => null);
  let next = 0;
  let version = 0;

  // (the same lights as the main pass: a different count would compile new shaders)
  scene.traverse((o) => {
    if (o instanceof THREE.Light) o.layers.enable(layer);
  });

  for (const m of receivers) {
    const prev = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = function (shader, renderer) {
      prev.call(this, shader, renderer);
      // (not in ShaderLib: cloning its uniforms drops render-target textures)
      shader.uniforms[uniform] = map;
      shader.fragmentShader = patch(shader.fragmentShader);
    };
    m.customProgramCacheKey = () => `${key}|${uniform}`;
    m.needsUpdate = true;
  }

  return {
    faces,
    get version() {
      return version;
    },
    setEnabled(on: boolean) {
      if (on === (target !== null)) return;
      if (on) {
        target = new THREE.WebGLCubeRenderTarget(size, {
          type: THREE.HalfFloatType,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
        });
        target.texture.name = name;
        drawn.fill(null);
      } else {
        target?.dispose();
        target = null;
      }
      map.value = target?.texture ?? null;
      for (const m of receivers) {
        if (on) markDefine(m, define);
        else if (m.defines) {
          delete m.defines[define];
          m.needsUpdate = true;
        }
      }
    },
    update(renderer: THREE.WebGLRenderer, key: string) {
      if (!target) return false;
      let budget = drawn.includes(null) ? faces.length : 1;
      const before = version;
      const previous = renderer.getRenderTarget();
      const shadows = renderer.shadowMap;
      // Leave the scheduled shadow update for the main camera
      const pending = shadows.needsUpdate;
      for (let i = 0; i < faces.length && budget > 0; i++) {
        const face = next;
        next = (next + 1) % faces.length;
        if (drawn[face] === key) continue;
        budget--;
        try {
          shadows.needsUpdate = false;
          // Never sample the cube being drawn
          map.value = null;
          // (mipmaps are made for the whole cube: once per batch)
          target.texture.mipmapsAutoUpdate = budget === 0;
          renderer.setRenderTarget(target, face);
          renderer.render(scene, faces[face]);
          // At boot the shadow map may still be empty: take these again
          drawn[face] = pending && shadows.enabled ? '' : key;
          version++;
        } finally {
          map.value = target.texture;
          renderer.setRenderTarget(previous);
          shadows.needsUpdate = pending;
        }
      }
      return version !== before;
    },
  };
}
