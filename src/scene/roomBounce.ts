import * as THREE from 'three';
import { COARSE, COARSE_SIZE, FINE, FINE_SIZE, MAX, MIN, SUN_K, SUN_OFFSET, SUNS, unpackBake } from './roomGrid.ts';

// Indirect light in the shed. The expensive part (following paths through the room, separately for
// each light) ran offline; now it's a weighted sum when the light changes and three fetches per pixel.
// Only the indirect terms live here: the moving sun and the hanging bulb still light things directly.

/** Bring one sun onto the finer grid, once at load, not on every frame of a door swing. */
function expandSun(data: Float32Array, offset: number): Float32Array {
  const expanded = new Float32Array(FINE_SIZE * 12);
  let dst = 0;
  for (let z = 0; z < FINE.nz; z++) for (let y = 0; y < FINE.ny; y++) for (let x = 0; x < FINE.nx; x++) {
    const u = x * (COARSE.nx - 1) / (FINE.nx - 1);
    const v = y * (COARSE.ny - 1) / (FINE.ny - 1);
    const w = z * (COARSE.nz - 1) / (FINE.nz - 1);
    for (let k = Math.floor(w); k <= Math.ceil(w); k++) for (let j = Math.floor(v); j <= Math.ceil(v); j++) {
      for (let i = Math.floor(u); i <= Math.ceil(u); i++) {
        const weight = (1 - Math.abs(i - u)) * (1 - Math.abs(j - v)) * (1 - Math.abs(k - w));
        const src = offset + (i + COARSE.nx * (j + COARSE.ny * k)) * SUNS * 12;
        for (let c = 0; c < 12; c++) expanded[dst + c] += weight * data[src + c];
      }
    }
    dst += 12;
  }
  return expanded;
}

/** Weights in bake order: winter, fall, spring, each from early afternoon to dusk. No moon bounce. */
export function sunWeights(time: number, spring: number, fall: number): number[] {
  const k = time / 0.72;
  const weights = new Array<number>(SUNS).fill(0);
  if (k > 1) return weights;
  let i = 0;
  while (k > SUN_K[i + 1]) i++;
  const t = (k - SUN_K[i]) / (SUN_K[i + 1] - SUN_K[i]);
  for (const season of [1 - spring - fall, fall, spring]) {
    weights[i] = season * (1 - t);
    weights[i + 1] = season * t;
    i += SUN_K.length;
  }
  return weights;
}

export class RoomBounce {
  readonly sky = new THREE.Color();
  readonly ground = new THREE.Color();
  private readonly data: Float32Array;
  private readonly suns: Float32Array[];
  private readonly sunlight = new Float32Array(FINE_SIZE * 12);
  private readonly pixels = new Uint16Array(FINE_SIZE * 12);
  readonly texture = new THREE.Data3DTexture(this.pixels, FINE.nx * 3, FINE.ny, FINE.nz);
  private key = '';

  constructor(packed: Uint8Array) {
    this.data = unpackBake(packed);
    // A first-order fit can go negative opposite a bright patch (and subtract the other
    // lights there). Soften each lobe toward that limit before adding or interpolating.
    for (let i = 0; i < this.data.length; i += 12) for (let j = i; j < i + 3; j++) {
      const a = this.data[j];
      if (!a) continue;
      const scale = a / Math.hypot(a, this.data[j + 3], this.data[j + 6], this.data[j + 9]);
      for (let k = j + 3; k < i + 12; k += 3) this.data[k] *= scale;
    }
    this.suns = Array.from({ length: SUNS * 2 }, (_, i) => expandSun(this.data,
      SUN_OFFSET + (Math.floor(i / SUNS) * COARSE_SIZE * SUNS + i % SUNS) * 12));
    this.texture.type = THREE.HalfFloatType;
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.name = 'Room irradiance';
    // ShaderLib uniforms are cloned for each material. This texture must be shared and live.
    this.texture.clone = () => this.texture;
  }

  /** Call after setting sky and ground; key includes the lights, sky map, season and doors. */
  update(key: string, time: number, spring: number, fall: number, door: number, sun: THREE.DirectionalLight, bulb: THREE.PointLight): void {
    if (key === this.key) return;
    this.key = key;
    const weights = sunWeights(time, spring, fall);
    const sunlight = this.sunlight;
    sunlight.fill(0);
    this.suns.forEach((src, i) => {
      const weight = weights[i % SUNS] * (i < SUNS ? 1 - door : door) * sun.intensity;
      if (!weight) return;
      for (let j = 0; j < src.length; j++) sunlight[j] += weight * src[j];
    });
    const sky = this.sky.toArray(), ground = this.ground.toArray(), direct = sun.color.toArray(), lamp = bulb.color.toArray();
    const d = this.data;
    const day = new Float32Array(12), night = new Float32Array(12);
    for (let i = 0; i < FINE_SIZE; i++) {
      for (let j = 0; j < 12; j++) {
        const a = i * 36 + j, b = a + SUN_OFFSET / 2, c = j % 3;
        day[j] = ((1 - door) * d[a] + door * d[b]) * sky[c]
          + ((1 - door) * d[a + 12] + door * d[b + 12]) * ground[c]
          + sunlight[i * 12 + j] * direct[c];
        night[j] = ((1 - door) * d[a + 24] + door * d[b + 24]) * lamp[c] * bulb.intensity;
      }
      // Keep the daylit room readable without overexposing the sill. Use one gain for all
      // channels and directions so the colour and direction of the light survive.
      const gain = 12 / (1 + 6 * day[1]);
      const dst = (Math.floor(i / FINE.nx) * 3 * FINE.nx + i % FINE.nx) * 4;
      for (let c = 0; c < 3; c++) for (let j = 0; j < 4; j++) {
        const s = j * 3 + c;
        // White-balance the bounce from the pine and vinyl, as for the outdoor sky light.
        const balanced = 0.36 * day[s] + 0.64 * day[j * 3 + 1];
        this.pixels[dst + c * FINE.nx * 4 + j] = THREE.DataUtils.toHalfFloat(balanced * gain + night[s] * 0.18);
      }
    }
    this.texture.needsUpdate = true;
  }
}

// RGB side by side along X; keep the filter footprint in its own third. Sample about half a
// cell off the surface, on the lit side (especially important at the bench and shelves).
export const roomBounceGlsl = /* glsl */ `
#define TJ_ROOM_BOUNCE
uniform highp sampler3D tjBounce;
vec3 tjDiffuse = vec3( 0.0 );
vec3 tjSpecular = vec3( 0.0 );
void tjRoomBounce( vec3 p, vec3 n ) {
  vec3 uv = clamp( ( p + 0.105 * n - vec3( ${MIN.join(', ')} ) ) / vec3( ${MAX.map((m, i) => (m - MIN[i]).toFixed(3)).join(', ')} ), 0.0, 1.0 );
  vec3 size = vec3( ${FINE.nx}, ${FINE.ny}, ${FINE.nz} );
  uv = ( 0.5 + uv * ( size - 1.0 ) ) / ( size * vec3( 3.0, 1.0, 1.0 ) );
  vec4 r = textureLod( tjBounce, uv, 0.0 );
  vec4 g = textureLod( tjBounce, uv + vec3( 1.0 / 3.0, 0.0, 0.0 ), 0.0 );
  vec4 b = textureLod( tjBounce, uv + vec3( 2.0 / 3.0, 0.0, 0.0 ), 0.0 );
  vec3 base = vec3( r.x, g.x, b.x );
  mat3 moment = transpose( mat3( r.yzw, g.yzw, b.yzw ) );
  tjDiffuse = max( base * 0.1, base + moment * n );
  vec3 reflected = reflect( normalize( p - cameraPosition ), n );
  tjSpecular = max( base * 0.1, base + moment * reflected ) / 3.14159;
}
`;
