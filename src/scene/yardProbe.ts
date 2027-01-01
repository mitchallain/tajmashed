import * as THREE from 'three';
import { SHED } from './dimensions.ts';
import { markDefine } from './shaderDefines.ts';

// The yard reflected in the window glass and the door hardware (High / Ultra): a cube map of the
// yard and sky taken from in front of the facade, in linear HDR. It holds still things only (no pup,
// ball, birds or falling leaves, which would leave stale images behind) and not the shed itself,
// whose materials sample it. Redrawn one face per frame when the light, weather or season changes,
// never for the camera: the shader corrects each ray for where on the facade it starts.
//
// It replaces only the specular sky light of these materials. Their diffuse light, and the glass
// seen from indoors, keep the sky map.

const PROBE_LAYER = 2;
const SIZE = 512;
const ORIGIN = new THREE.Vector3(0.2, 1.7, SHED.halfD + 0.3);
const DEFINE = 'TJ_YARD_PROBE';

/**
 * Distance (m) at which a ray that misses the lawn is taken to hit something: the fence and the
 * camellia are 8-12 m off; further away the error is too small to see.
 */
const REACH = 12;
/**
 * Reflectance of the glass seen straight on. A bare double pane is nearer 0.13, but the real yard is
 * darker than this one (trees all round, no open sky in the panes), and the room has to stay visible.
 */
const GLASS_F0 = 0.05;

const f = (v: number): string => v.toFixed(4);

const PARS = /* glsl */ `
#ifdef ${DEFINE}
uniform samplerCube tjYardMap;
// What a ray from p along r meets in the yard, blurred for the roughness
vec3 tjYard( vec3 p, vec3 r, float roughness ) {
  float t = r.y < 0.0 ? min( ${f(REACH)}, p.y / max( - r.y, 1e-4 ) ) : ${f(REACH)};
  vec3 d = normalize( p + r * t - vec3( ${f(ORIGIN.x)}, ${f(ORIGIN.y)}, ${f(ORIGIN.z)} ) );
  // texels covered by the pixel, or by the lobe (about 2 * roughness^2 rad wide)
  float texels = ${f(SIZE * 0.64)} * max( length( fwidth( d ) ), 2.0 * roughness * roughness );
  // (the sun's disc is already there as the direct light's highlight)
  return min( textureLod( tjYardMap, d, log2( max( texels, 1.0 ) ) ).rgb, vec3( 2.0 ) );
}
#endif
`;

const APPLY = /* glsl */ `
#ifdef ${DEFINE}
vec3 tjYardP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
vec3 tjYardN = geometryNormal;
#ifdef TJ_RAIN_GLASS
// Panes are never quite flat: the sealed ones bow, and the image swims a little as you walk past
tjYardN = normalize( tjYardN + viewMatrix[ 0 ].xyz * 0.004 * sin( vUv.x * 9.0 + 2.0 * sin( vUv.y * 5.0 ) )
  + viewMatrix[ 1 ].xyz * 0.005 * sin( vUv.y * 11.0 + 1.5 * sin( vUv.x * 7.0 ) ) );
#endif
vec3 tjYardR = ( vec4( reflect( - geometryViewDir, tjYardN ), 0.0 ) * viewMatrix ).xyz;
vec3 tjYardLight = tjYard( tjYardP, tjYardR, material.roughness );
// Out in the yard: anything in front of the wall, and panes set into it that face out
bool tjYardSide = tjYardP.z > ${f(SHED.halfD)} || ( vec4( geometryNormal, 0.0 ) * viewMatrix ).z > 0.5;
#ifndef TJ_RAIN_GLASS
if ( tjYardSide ) radiance = tjYardLight;
#endif
#endif
`;

// Glass reflects on top of what shows through it, rather than as part of the tint (whose opacity
// would dim it), and lets less through the more it reflects.
const APPLY_GLASS = /* glsl */ `
#if defined( ${DEFINE} ) && defined( TJ_RAIN_GLASS )
if ( tjYardSide ) {
  float tjYardF = ${f(GLASS_F0)} + ${f(1 - GLASS_F0)} * pow( 1.0 - saturate( dot( tjYardN, geometryViewDir ) ), 5.0 );
  float tjYardA = 1.0 - ( 1.0 - diffuseColor.a ) * ( 1.0 - tjYardF );
  reflectedLight.indirectSpecular = tjYardLight * tjYardF / tjYardA;
  diffuseColor.a = tjYardA;
}
#endif
`;

export interface YardProbe {
  /** Use the probe (on) or the plain sky map. Off: no texture, no cost. */
  setEnabled: (on: boolean) => void;
  /** Redraw what's out of date. `key` names the light, weather and season the yard is in. */
  update: (renderer: THREE.WebGLRenderer, key: string) => void;
  /** Goes up with every face drawn. */
  readonly version: number;
}

/**
 * `still`: what the glass reflects, without the subtrees in `moving`. `receivers`: the materials
 * that reflect it (window glass among them, see markRainGlass), all on things not in `still`.
 */
export function createYardProbe(
  scene: THREE.Scene,
  still: readonly THREE.Object3D[],
  moving: readonly THREE.Object3D[],
  receivers: readonly THREE.Material[],
): YardProbe {
  const rig = new THREE.CubeCamera(0.1, 120, new THREE.WebGLCubeRenderTarget(1));
  rig.coordinateSystem = THREE.WebGLCoordinateSystem;
  rig.updateCoordinateSystem();
  rig.position.copy(ORIGIN);
  rig.layers.set(PROBE_LAYER);
  rig.updateMatrixWorld();
  const faces = rig.children as THREE.PerspectiveCamera[];
  const map: { value: THREE.Texture | null } = { value: null };
  let target: THREE.WebGLCubeRenderTarget | null = null;
  const drawn: (string | null)[] = faces.map(() => null);
  let next = 0;
  let version = 0;

  const show = (o: THREE.Object3D): void => {
    if (moving.includes(o)) return;
    o.layers.enable(PROBE_LAYER);
    o.children.forEach(show);
  };
  still.forEach(show);
  // (the same lights as the main pass: a different count would compile new shaders)
  scene.traverse((o) => {
    if (o instanceof THREE.Light) o.layers.enable(PROBE_LAYER);
  });

  for (const m of receivers) {
    const prev = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = function (shader, renderer) {
      prev.call(this, shader, renderer);
      // (not in ShaderLib: cloning its uniforms drops render-target textures)
      shader.uniforms.tjYardMap = map;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${PARS}`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${APPLY}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${APPLY_GLASS}`);
    };
    m.customProgramCacheKey = () => key + '|tj-yard-probe';
    m.needsUpdate = true;
  }

  return {
    get version() {
      return version;
    },
    setEnabled(on: boolean) {
      if (on === (target !== null)) return;
      if (on) {
        target = new THREE.WebGLCubeRenderTarget(SIZE, {
          type: THREE.HalfFloatType,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
        });
        target.texture.name = 'Yard in the windows';
        drawn.fill(null);
      } else {
        target?.dispose();
        target = null;
      }
      map.value = target?.texture ?? null;
      for (const m of receivers) {
        if (on) markDefine(m, DEFINE);
        else if (m.defines) {
          delete m.defines[DEFINE];
          m.needsUpdate = true;
        }
      }
    },
    update(renderer: THREE.WebGLRenderer, key: string) {
      if (!target) return;
      // All of it the first time, then a face per frame
      let budget = drawn.includes(null) ? faces.length : 1;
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
          // (mipmaps are made for the whole cube: once per batch)
          target.texture.mipmapsAutoUpdate = budget === 0;
          renderer.setRenderTarget(target, face);
          renderer.render(scene, faces[face]);
          // At boot the shadow map may still be empty: take these again
          drawn[face] = pending && shadows.enabled ? '' : key;
          version++;
        } finally {
          renderer.setRenderTarget(previous);
          shadows.needsUpdate = pending;
        }
      }
    },
  };
}
