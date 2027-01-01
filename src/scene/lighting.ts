import * as THREE from 'three';
import { mulberry32 } from './noise';
import { sunArc } from './sunArc';

export interface LightingController {
  sunLight: THREE.DirectionalLight;
  /** The sky dome and the stars. */
  sky: readonly THREE.Object3D[];
  setTimeOfDay: (t: number) => void; // 0 = bright day, 0.55 = golden hour, 1.0 = deep night
  getRecommendedNightFactor: () => number;
  /** Suggested scene.environmentIntensity for the current time of day */
  getEnvironmentIntensity: () => number;
  /** Suggested bloom strength for the current time of day */
  getBloomStrength: () => number;
  /** `minBakeInterval`: seconds between sky IBL re-bakes while the time of day keeps changing. */
  update: (elapsed: number, minBakeInterval?: number) => void;
  /** Christmas mode's snowy weather 0..1: an overcast sky, soft light, falling-snow haze. */
  setOvercast: (amount: number) => void;
  readonly overcast: number;
  /** Rain mode's weather 0..1: low dark cloud, flat light, a grey haze of rain. */
  setRain: (amount: number) => void;
  readonly rain: number;
  /** The season's part in the sun's path: eased amounts 0..1, both 0 = winter. */
  setSeason: (spring: number, fall: number) => void;
  /** Rough ambient light on a small bright particle (snowflakes): sky, hemisphere and a bit of sun. */
  getAmbientEstimate: (out: THREE.Color) => THREE.Color;
  /** Mean radiances entering the room from above and below the horizon. */
  getRoomSky: (sky: THREE.Color, ground: THREE.Color) => void;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = wp.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * wp;
    gl_Position.z = gl_Position.w * 0.99999; // pinned just inside the far plane
  }
`;

// Analytic clear-sky gradient: deep zenith blue, bright hazy horizon band,
// Mie-style forward-scatter glow around the sun, earthy lawn-toned ground.
const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunGlow;
  uniform float uSunDisc;
  varying vec3 vWorldDir;

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = dir.y;

    vec3 skyCol;
    if (h >= 0.0) {
      float t = pow(clamp(h, 0.0, 1.0), 0.42);
      skyCol = mix(uHorizonColor, uZenithColor, t);
      // thin bright haze right at the horizon
      skyCol += uHorizonColor * 0.18 * exp(-h * 22.0);
    } else {
      float t = clamp(-h * 5.0, 0.0, 1.0);
      skyCol = mix(uHorizonColor * 0.85, uGroundColor, t);
    }

    vec3 sd = normalize(uSunDir);
    float sunDot = max(dot(dir, sd), 0.0);
    float mie = pow(sunDot, 8.0) * 0.22 + pow(sunDot, 64.0) * 0.45;
    float disc = smoothstep(0.99935, 0.99965, sunDot) * 6.0 * uSunDisc;
    skyCol += uSunColor * (mie * uSunGlow + disc);

    gl_FragColor = vec4(skyCol, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function lerpColor3(
  a: THREE.Color,
  b: THREE.Color,
  c: THREE.Color,
  t: number,
  out: THREE.Color
): THREE.Color {
  if (t <= 0.55) {
    // hold the clear afternoon palette (IMG_3781) before easing into golden hour
    return out.copy(a).lerp(b, THREE.MathUtils.smoothstep(t, 0.24, 0.55));
  }
  return out.copy(b).lerp(c, THREE.MathUtils.smoothstep(t, 0.55, 0.86));
}

export function createLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): LightingController {
  // Primary directional sun/moon light with crisp high-res shadows focused on the yard
  // (position set by setTimeOfDay below)
  const sunLight = new THREE.DirectionalLight(0xfff6e5, 3.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(4096, 4096);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 60;
  const d = 10;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0002;
  sunLight.shadow.normalBias = 0.02;
  sunLight.shadow.radius = 2.5;
  sunLight.target.position.set(0, 0, 1);
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Gentle cool sky fill from the opposite side (keeps shaded siding readable)
  const fillLight = new THREE.DirectionalLight(0xc4dcf6, 0.25);
  fillLight.position.set(8, 5, 7);
  scene.add(fillLight);

  // Small hemisphere term on top of the sky IBL
  const hemiLight = new THREE.HemisphereLight(0x9bc8f5, 0x5c6d42, 0.3);
  scene.add(hemiLight);

  // Procedural gradient sky dome (colours, sun direction, glow and disc set by setTimeOfDay below)
  const skyUniforms = {
    uZenithColor: { value: new THREE.Color() },
    uHorizonColor: { value: new THREE.Color() },
    uGroundColor: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3() },
    uSunColor: { value: new THREE.Color() },
    uSunGlow: { value: 0 },
    uSunDisc: { value: 0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(80, 48, 24), skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  skyDome.userData.noAO = true;
  scene.add(skyDome);

  // --- Sky-derived image-based lighting (replaces the indoor RoomEnvironment) ---
  // Same gradient, but without the sun disc (glow ×0.6) so specular highlights aren't doubled.
  const envUniforms = THREE.UniformsUtils.clone(skyUniforms);
  const envSkyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: envUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), envSkyMat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;
  let envDirty = true;
  let lastEnvBake = -1;

  // "White balance" the IBL like a camera would: the visible sky stays a rich blue,
  // but the light it casts is mostly neutral so warm greige siding stays greige.
  const neutral = new THREE.Color();
  const hemi = new THREE.Color();
  function whiteBalanced(src: THREE.Color, amount: number, out: THREE.Color): THREE.Color {
    const l = src.r * 0.2126 + src.g * 0.7152 + src.b * 0.0722;
    neutral.setRGB(l * 1.03, l, l * 0.94);
    return out.copy(src).lerp(neutral, amount);
  }

  function bakeEnvironment(): void {
    whiteBalanced(skyUniforms.uZenithColor.value, 0.72, envUniforms.uZenithColor.value);
    whiteBalanced(skyUniforms.uHorizonColor.value, 0.6, envUniforms.uHorizonColor.value);
    whiteBalanced(skyUniforms.uGroundColor.value, 0.55, envUniforms.uGroundColor.value);
    envUniforms.uSunDir.value.copy(skyUniforms.uSunDir.value);
    envUniforms.uSunColor.value.copy(skyUniforms.uSunColor.value);
    envUniforms.uSunGlow.value = skyUniforms.uSunGlow.value * 0.6;
    envUniforms.uSunDisc.value = 0.0;
    const next = pmrem.fromScene(envScene, 0, 0.1, 50);
    scene.environment = next.texture;
    envRT?.dispose();
    envRT = next;
    envDirty = false;
  }

  // Starfield for night mode (IMG_0583 mood!)
  const starRng = mulberry32(9973);
  const starCount = 650;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = starRng() * Math.PI * 2;
    const phi = Math.acos(0.12 + starRng() * 0.88); // upper hemisphere
    const r = 75;
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.cos(phi);
    starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xeef4ff,
    size: 1.6,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.renderOrder = -9;
  stars.userData.noAO = true;
  scene.add(stars);

  // Atmospheric distance haze matching the horizon
  const fog = new THREE.FogExp2(0xb9daf2, 0.008);
  scene.fog = fog;

  // Palette anchors: Afternoon -> Golden Hour -> Night (afternoon tuned to IMG_3781's sky)
  const zenithDay = new THREE.Color(0x2058c4);
  const zenithGold = new THREE.Color(0x3a5088);
  const zenithNight = new THREE.Color(0x050a18);

  const horizDay = new THREE.Color(0x9cc6f0);
  const horizGold = new THREE.Color(0xf3a464);
  const horizNight = new THREE.Color(0x121c33);

  const groundDay = new THREE.Color(0x48522f);
  const groundGold = new THREE.Color(0x433d29);
  const groundNight = new THREE.Color(0x070b10);

  const sunDay = new THREE.Color(0xfff3e0);
  const sunGold = new THREE.Color(0xffa257);
  const sunNight = new THREE.Color(0x86a6dc);

  const hemiSkyDay = new THREE.Color(0xa6cdf2);
  const hemiSkyGold = new THREE.Color(0xe6a77c);
  const hemiSkyNight = new THREE.Color(0x24365c);

  const hemiGndDay = new THREE.Color(0x667447);
  const hemiGndGold = new THREE.Color(0x4f4733);
  const hemiGndNight = new THREE.Color(0x10171f);

  // Overcast (snowing) palette: a low grey sky, light bouncing off the snow, a whiter haze
  // (at night the cloud glows faintly with the town's lights, and the snow bounces what light there is)
  const zenithOc = [new THREE.Color(0x8a919b), new THREE.Color(0x77737d), new THREE.Color(0x121318)] as const;
  const horizOc = [new THREE.Color(0xc2c6cc), new THREE.Color(0xb0a39a), new THREE.Color(0x2c2b31)] as const;
  const groundOc = [new THREE.Color(0xa6aab0), new THREE.Color(0x8d857e), new THREE.Color(0x25262d)] as const;
  const sunOc = [new THREE.Color(0xe9edf3), new THREE.Color(0xeec7a2), new THREE.Color(0x8b9dbd)] as const;
  const hemiSkyOc = [new THREE.Color(0xc6ced8), new THREE.Color(0xd2b7a3), new THREE.Color(0x565a6e)] as const;
  const hemiGndOc = [new THREE.Color(0xb8bcc2), new THREE.Color(0x9a8d80), new THREE.Color(0x464a5a)] as const;
  // Rain palette: darker, heavier cloud than the snow's, and no snow to bounce light up; the wet
  // ground is dark (at night the cloud is almost black, the yard lit by the shed's lights)
  const zenithRain = [new THREE.Color(0x646b74), new THREE.Color(0x58555c), new THREE.Color(0x15161b)] as const;
  const horizRain = [new THREE.Color(0x9aa0a7), new THREE.Color(0x8a807b), new THREE.Color(0x272629)] as const;
  const groundRain = [new THREE.Color(0x3a3d33), new THREE.Color(0x36322d), new THREE.Color(0x0b0d10)] as const;
  const sunRain = [new THREE.Color(0xd6dbe2), new THREE.Color(0xd5b396), new THREE.Color(0x7e8ba6)] as const;
  const hemiSkyRain = [new THREE.Color(0xaab3be), new THREE.Color(0xb09d90), new THREE.Color(0x343948)] as const;
  const hemiGndRain = [new THREE.Color(0x4b5043), new THREE.Color(0x443d36), new THREE.Color(0x15181e)] as const;
  const ocTmp = new THREE.Color();
  /** Blend `target` toward a weather palette at the current time of day. */
  const toPalette = (pal: readonly [THREE.Color, THREE.Color, THREE.Color], target: THREE.Color, amount: number): void => {
    if (amount <= 0) return;
    lerpColor3(pal[0], pal[1], pal[2], currentT, ocTmp);
    target.lerp(ocTmp, amount);
  };
  const toOvercast = (pal: readonly [THREE.Color, THREE.Color, THREE.Color], target: THREE.Color): void => toPalette(pal, target, overcast);

  let currentT = 0.18;
  let baseStarOpacity = 0;
  let overcast = 0;
  let rain = 0;
  let spring = 0;
  let fall = 0;
  const arc = { elev: 0, azim: 0 };

  function setTimeOfDay(t: number): void {
    currentT = THREE.MathUtils.clamp(t, 0, 1);

    lerpColor3(zenithDay, zenithGold, zenithNight, currentT, skyUniforms.uZenithColor.value);
    lerpColor3(horizDay, horizGold, horizNight, currentT, skyUniforms.uHorizonColor.value);
    lerpColor3(groundDay, groundGold, groundNight, currentT, skyUniforms.uGroundColor.value);
    lerpColor3(sunDay, sunGold, sunNight, currentT, skyUniforms.uSunColor.value);
    lerpColor3(hemiSkyDay, hemiSkyGold, hemiSkyNight, currentT, hemiLight.color);
    lerpColor3(hemiGndDay, hemiGndGold, hemiGndNight, currentT, hemiLight.groundColor);

    fog.color.copy(skyUniforms.uHorizonColor.value).multiplyScalar(0.92);
    fog.density = THREE.MathUtils.lerp(0.008, 0.016, currentT);

    // Sun arc (sunArc.ts): afternoon high behind-left (like IMG_3781) -> golden hour low
    // warm left -> smooth fade-out at dusk -> moonlight overhead-right (no pop at t=0.72)
    if (currentT <= 0.72) {
      const k = currentT / 0.72;
      const { elev, azim } = sunArc(k, spring, fall, arc);
      const radius = 22;
      sunLight.position.set(
        Math.sin(azim) * Math.cos(elev) * radius,
        Math.sin(elev) * radius,
        Math.cos(azim) * Math.cos(elev) * radius
      );
      sunLight.color.copy(skyUniforms.uSunColor.value);
      const duskFade = 1 - THREE.MathUtils.smoothstep(currentT, 0.58, 0.72);
      sunLight.intensity = THREE.MathUtils.lerp(3.2, 1.9, Math.pow(k, 1.2)) * duskFade;
      skyUniforms.uSunGlow.value = THREE.MathUtils.lerp(0.9, 1.4, k) * duskFade;
      skyUniforms.uSunDisc.value = duskFade;
      fillLight.intensity = THREE.MathUtils.lerp(0.25, 0.05, THREE.MathUtils.smoothstep(currentT, 0.2, 0.72));
      hemiLight.intensity = THREE.MathUtils.lerp(0.3, 0.24, k);
    } else {
      // Transition smoothly into tranquil moonlit night
      const nk = THREE.MathUtils.smoothstep(currentT, 0.72, 0.86);
      sunLight.position.set(9.5, 14.0, 8.5);
      sunLight.color.copy(sunNight);
      sunLight.intensity = THREE.MathUtils.lerp(0.0, 0.38, nk);
      skyUniforms.uSunGlow.value = 0.0;
      skyUniforms.uSunDisc.value = 0.0;
      fillLight.intensity = 0.05;
      hemiLight.intensity = THREE.MathUtils.lerp(0.24, 0.2, nk);
    }

    if (overcast > 0) {
      toOvercast(zenithOc, skyUniforms.uZenithColor.value);
      toOvercast(horizOc, skyUniforms.uHorizonColor.value);
      toOvercast(groundOc, skyUniforms.uGroundColor.value);
      toOvercast(sunOc, skyUniforms.uSunColor.value);
      toOvercast(sunOc, sunLight.color);
      toOvercast(hemiSkyOc, hemiLight.color);
      toOvercast(hemiGndOc, hemiLight.groundColor);
      // The sun (or moon) is a bright patch in the cloud: soft, weak shadows; the light comes
      // from the whole sky and the snow instead
      sunLight.intensity *= 1 - 0.7 * overcast;
      skyUniforms.uSunGlow.value *= 1 - 0.85 * overcast;
      skyUniforms.uSunDisc.value *= 1 - overcast;
      hemiLight.intensity *= 1 + 1.6 * overcast;
      fillLight.intensity += 0.08 * overcast * (1 - THREE.MathUtils.smoothstep(currentT, 0.5, 0.8));
      // Falling snow hazes the distance
      fog.color.copy(skyUniforms.uHorizonColor.value).multiplyScalar(0.92);
      fog.density = THREE.MathUtils.lerp(fog.density, THREE.MathUtils.lerp(0.03, 0.04, currentT), overcast);
    }
    if (rain > 0) {
      toPalette(zenithRain, skyUniforms.uZenithColor.value, rain);
      toPalette(horizRain, skyUniforms.uHorizonColor.value, rain);
      toPalette(groundRain, skyUniforms.uGroundColor.value, rain);
      toPalette(sunRain, skyUniforms.uSunColor.value, rain);
      toPalette(sunRain, sunLight.color, rain);
      toPalette(hemiSkyRain, hemiLight.color, rain);
      toPalette(hemiGndRain, hemiLight.groundColor, rain);
      // The sun is lost in the cloud: barely a shadow; the whole sky lights the yard, dimly
      sunLight.intensity *= 1 - 0.93 * rain;
      skyUniforms.uSunGlow.value *= 1 - 0.92 * rain;
      skyUniforms.uSunDisc.value *= 1 - rain;
      hemiLight.intensity *= 1 + 1.25 * rain;
      fillLight.intensity += 0.05 * rain * (1 - THREE.MathUtils.smoothstep(currentT, 0.5, 0.8));
      // The rain greys out the distance
      fog.color.copy(skyUniforms.uHorizonColor.value).multiplyScalar(0.9);
      fog.density = THREE.MathUtils.lerp(fog.density, THREE.MathUtils.lerp(0.024, 0.032, currentT), rain);
    }
    sunLight.shadow.radius = 2.5 + 6 * overcast + 7 * rain;

    skyUniforms.uSunDir.value.copy(sunLight.position).normalize();
    baseStarOpacity = THREE.MathUtils.smoothstep(currentT, 0.62, 0.92) * (1 - overcast) * (1 - rain);
    starMat.opacity = baseStarOpacity;
    envDirty = true;
  }

  setTimeOfDay(currentT);
  bakeEnvironment();

  return {
    sunLight,
    sky: [skyDome, stars],
    setTimeOfDay,
    getRecommendedNightFactor() {
      return THREE.MathUtils.smoothstep(currentT, 0.52, 0.78);
    },
    getEnvironmentIntensity() {
      // (under cloud the whole sky is the light source)
      return THREE.MathUtils.lerp(0.95, 0.55, THREE.MathUtils.smoothstep(currentT, 0.3, 0.9)) * (1 + 0.3 * overcast);
    },
    getBloomStrength() {
      return THREE.MathUtils.lerp(0.05, 0.22, THREE.MathUtils.smoothstep(currentT, 0.5, 0.9));
    },
    setOvercast(amount: number) {
      const a = THREE.MathUtils.clamp(Number.isFinite(amount) ? amount : 0, 0, 1);
      if (a === overcast) return;
      overcast = a;
      setTimeOfDay(currentT);
    },
    get overcast() {
      return overcast;
    },
    setRain(amount: number) {
      const a = THREE.MathUtils.clamp(Number.isFinite(amount) ? amount : 0, 0, 1);
      if (a === rain) return;
      rain = a;
      setTimeOfDay(currentT);
    },
    get rain() {
      return rain;
    },
    setSeason(toSpring: number, toFall: number) {
      if (toSpring === spring && toFall === fall) return;
      spring = toSpring;
      fall = toFall;
      setTimeOfDay(currentT);
    },
    getRoomSky(sky, ground) {
      // Mean of h^0.42 on the hemisphere; the lower sky fades to the lawn over its top fifth.
      // Include the small hemisphere light here, as equivalent radiance (E / pi).
      sky.copy(envUniforms.uHorizonColor.value).lerp(envUniforms.uZenithColor.value, 1 / 1.42)
        .multiplyScalar(scene.environmentIntensity).add(hemi.copy(hemiLight.color).multiplyScalar(hemiLight.intensity / Math.PI));
      ground.copy(envUniforms.uGroundColor.value).lerp(envUniforms.uHorizonColor.value, 0.085)
        .multiplyScalar(scene.environmentIntensity).add(hemi.copy(hemiLight.groundColor).multiplyScalar(hemiLight.intensity / Math.PI));
    },
    getAmbientEstimate(out: THREE.Color) {
      const env = THREE.MathUtils.lerp(0.95, 0.55, THREE.MathUtils.smoothstep(currentT, 0.3, 0.9));
      out.copy(hemiLight.color).multiplyScalar(hemiLight.intensity * 1.4);
      out.r += skyUniforms.uHorizonColor.value.r * env * 0.5 + sunLight.color.r * sunLight.intensity * 0.12;
      out.g += skyUniforms.uHorizonColor.value.g * env * 0.5 + sunLight.color.g * sunLight.intensity * 0.12;
      out.b += skyUniforms.uHorizonColor.value.b * env * 0.5 + sunLight.color.b * sunLight.intensity * 0.12;
      return out;
    },
    update(elapsed: number, minBakeInterval = 0.12) {
      // Re-bake the sky IBL at most ~8x per second while the time slider moves
      if (envDirty && elapsed - lastEnvBake > minBakeInterval) {
        bakeEnvironment();
        lastEnvBake = elapsed;
      }
      if (baseStarOpacity > 0.01) {
        starMat.opacity = baseStarOpacity * (0.85 + Math.sin(elapsed * 1.4) * 0.15);
      }
    },
  };
}
