// Quality / performance settings persisted in localStorage.
//
// Every knob is applied live (no reload) by the QualityManager in ./quality.ts.
// A first visit picks a preset from the GPU name; the user's choices are then saved.

export type QualityPresetId = 'low' | 'medium' | 'high' | 'ultra';
export type AoMode = 'off' | 'half' | 'full';
export type ShadowMode = 'off' | 'low' | 'medium' | 'high';

export interface QualitySettings {
  /** Preset the knobs were last derived from; 'custom' once any knob is changed by hand. */
  preset: QualityPresetId | 'custom';
  /** Upper bound for the device pixel ratio (retina displays report 2+). */
  maxPixelRatio: number;
  /** Lower the render resolution on the fly when the frame rate drops. */
  adaptiveResolution: boolean;
  /** MSAA samples on the HDR scene target. */
  antialias: 0 | 2 | 4;
  ambientOcclusion: AoMode;
  bloom: boolean;
  /** Sunbeams in the shed's dusty air (needs sun shadows). */
  lightShafts: boolean;
  /** The yard reflected in the shed's windows and door hardware (else just the sky). */
  reflections: boolean;
  shadows: ShadowMode;
  /** Re-render the sun shadow map every other frame instead of every frame. */
  shadowHalfRate: boolean;
  /** Fraction of grass blades drawn (0.25 – 1). */
  grassDensity: number;
  /** Maximum number of fur shells on the dog close-up (8 – 28). */
  furShells: number;
  /** Small FPS / draw-call readout in the corner. */
  showStats: boolean;
}

export const PRESETS: Record<QualityPresetId, Omit<QualitySettings, 'preset' | 'showStats'>> = {
  // Integrated GPUs (e.g. 2016 MacBook Pro Intel Iris), older phones
  low: {
    maxPixelRatio: 1,
    adaptiveResolution: true,
    antialias: 0,
    ambientOcclusion: 'off',
    bloom: false,
    lightShafts: false,
    reflections: false,
    shadows: 'low',
    shadowHalfRate: true,
    grassDensity: 0.35,
    furShells: 10,
  },
  // Older discrete laptop GPUs (e.g. Radeon Pro 450/460)
  medium: {
    maxPixelRatio: 1.5,
    adaptiveResolution: true,
    antialias: 2,
    ambientOcclusion: 'off',
    bloom: true,
    lightShafts: false,
    reflections: false,
    shadows: 'medium',
    shadowHalfRate: true,
    grassDensity: 0.6,
    furShells: 16,
  },
  // Apple Silicon, modern discrete GPUs
  high: {
    maxPixelRatio: 2,
    adaptiveResolution: true,
    antialias: 4,
    ambientOcclusion: 'half',
    bloom: true,
    lightShafts: true,
    reflections: true,
    shadows: 'high',
    shadowHalfRate: false,
    grassDensity: 1,
    furShells: 24,
  },
  // Everything at full resolution
  ultra: {
    maxPixelRatio: 2,
    adaptiveResolution: false,
    antialias: 4,
    ambientOcclusion: 'full',
    bloom: true,
    lightShafts: true,
    reflections: true,
    shadows: 'high',
    shadowHalfRate: false,
    grassDensity: 1,
    furShells: 28,
  },
};

export const PRESET_ORDER: QualityPresetId[] = ['low', 'medium', 'high', 'ultra'];

const STORAGE_KEY = 'tajmashed.quality.v1';

interface StoredSettings {
  settings: QualitySettings;
  /** False while the preset is still the auto-detected one (eligible for automatic downgrade). */
  userChosen: boolean;
}

export function settingsFromPreset(id: QualityPresetId, showStats = false): QualitySettings {
  return { preset: id, ...PRESETS[id], showStats };
}

/** True when the knobs exactly match a preset. */
export function matchPreset(s: QualitySettings): QualityPresetId | 'custom' {
  for (const id of PRESET_ORDER) {
    const p = PRESETS[id];
    if (
      p.maxPixelRatio === s.maxPixelRatio &&
      p.adaptiveResolution === s.adaptiveResolution &&
      p.antialias === s.antialias &&
      p.ambientOcclusion === s.ambientOcclusion &&
      p.bloom === s.bloom &&
      p.lightShafts === s.lightShafts &&
      p.reflections === s.reflections &&
      p.shadows === s.shadows &&
      p.shadowHalfRate === s.shadowHalfRate &&
      Math.abs(p.grassDensity - s.grassDensity) < 1e-3 &&
      p.furShells === s.furShells
    ) {
      return id;
    }
  }
  return 'custom';
}

function clamp(v: unknown, lo: number, hi: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

function pick<T>(v: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(v as T) ? (v as T) : fallback;
}

/** Validate untrusted JSON from storage, falling back to the given preset field-by-field. */
function sanitize(raw: Partial<QualitySettings>, base: QualitySettings): QualitySettings {
  const preset = pick(raw.preset, [...PRESET_ORDER, 'custom'] as const, base.preset);
  // Knobs added after a settings blob was stored default to its own preset, so it still matches
  const knobBase = preset === 'custom' ? base : settingsFromPreset(preset);
  const s: QualitySettings = {
    preset,
    maxPixelRatio: clamp(raw.maxPixelRatio, 0.5, 3, base.maxPixelRatio),
    adaptiveResolution: typeof raw.adaptiveResolution === 'boolean' ? raw.adaptiveResolution : base.adaptiveResolution,
    antialias: pick(raw.antialias, [0, 2, 4] as const, base.antialias),
    ambientOcclusion: pick(raw.ambientOcclusion, ['off', 'half', 'full'] as const, base.ambientOcclusion),
    bloom: typeof raw.bloom === 'boolean' ? raw.bloom : base.bloom,
    lightShafts: typeof raw.lightShafts === 'boolean' ? raw.lightShafts : knobBase.lightShafts,
    reflections: typeof raw.reflections === 'boolean' ? raw.reflections : knobBase.reflections,
    shadows: pick(raw.shadows, ['off', 'low', 'medium', 'high'] as const, base.shadows),
    shadowHalfRate: typeof raw.shadowHalfRate === 'boolean' ? raw.shadowHalfRate : knobBase.shadowHalfRate,
    grassDensity: clamp(raw.grassDensity, 0.25, 1, base.grassDensity),
    furShells: Math.round(clamp(raw.furShells, 8, 28, base.furShells)),
    showStats: typeof raw.showStats === 'boolean' ? raw.showStats : base.showStats,
  };
  s.preset = matchPreset(s);
  return s;
}

// ---------------------------------------------------------------------------
// GPU detection (first visit only)
// ---------------------------------------------------------------------------
export interface GpuInfo {
  renderer: string;
  tier: QualityPresetId;
}

/** Browser facts used by the heuristic (injectable for tests). */
export interface GpuEnv {
  /** Touch-first device (phones, tablets incl. iPads that report a desktop UA). */
  touch: boolean;
  /** Shorter screen side below 820 CSS px. */
  smallScreen: boolean;
}

function browserEnv(): GpuEnv {
  const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
  const smallScreen = typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 820;
  return { touch, smallScreen };
}

function hasExtension(gl: WebGLRenderingContext | WebGL2RenderingContext, name: string): boolean {
  try {
    return (gl.getSupportedExtensions() ?? []).includes(name);
  } catch {
    return false;
  }
}

export function detectGpu(gl: WebGLRenderingContext | WebGL2RenderingContext, env: GpuEnv = browserEnv()): GpuInfo {
  let renderer = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch {
    renderer = '';
  }
  const r = renderer.toLowerCase();
  const { touch, smallScreen } = env;

  let tier: QualityPresetId = 'medium';
  if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(r)) tier = 'low';
  else if (/mali|adreno|powervr|apple a\d|videocore/.test(r) || (touch && smallScreen)) tier = 'low';
  else if (/apple m\d/.test(r)) tier = touch ? 'low' : 'high';
  // Safari masks every Mac GPU (Intel Iris and Radeon Pro included) as "Apple GPU". Metal only exposes
  // ASTC on Apple Silicon, so without it this is an Intel-era Mac: start low (the 13" Iris models
  // can't hold Medium; the user can raise it, while auto-adjust only ever steps down).
  else if (/apple gpu/.test(r)) tier = touch ? 'low' : hasExtension(gl, 'WEBGL_compressed_texture_astc') ? 'high' : 'low';
  else if (/rtx|radeon rx [5-9]\d{3}|radeon pro w|rx 6\d{2}0|rx 7\d{2}0|quadro|titan|arc a[57]/.test(r)) tier = 'high';
  else if (/gtx (9[6-8]0|10[6-8]0|16\d0)/.test(r)) tier = 'high';
  else if (/iris\(r\) xe|iris xe|radeon pro 5\d{3}|radeon pro vega|gtx/.test(r)) tier = 'medium';
  // Older Intel integrated graphics (HD/UHD/Iris Plus/Iris 540/550/...)
  else if (/intel/.test(r)) tier = 'low';
  // 2016-2018 MacBook Pro discrete chips (Radeon Pro 450/455/460/555/560)
  else if (/radeon pro [45]\d{2}\b/.test(r)) tier = 'medium';
  return { renderer, tier };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
export interface LoadedSettings {
  settings: QualitySettings;
  userChosen: boolean;
}

export function loadSettings(detectedTier: QualityPresetId): LoadedSettings {
  const fallback = settingsFromPreset(detectedTier);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSettings>;
      if (parsed && typeof parsed === 'object' && parsed.settings && typeof parsed.settings === 'object') {
        return {
          settings: sanitize(parsed.settings, fallback),
          userChosen: parsed.userChosen === true,
        };
      }
    }
  } catch {
    // corrupted JSON or storage disabled: fall through to detection
  }
  return { settings: fallback, userChosen: false };
}

export function saveSettings(settings: QualitySettings, userChosen: boolean): void {
  try {
    const data: StoredSettings = { settings, userChosen };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // storage full / disabled (private mode): settings simply won't persist
  }
}

/** Optional one-off override from the URL (?quality=low|medium|high|ultra); never persisted. */
export function presetFromUrl(params: URLSearchParams): QualityPresetId | null {
  const q = params.get('quality');
  return q && (PRESET_ORDER as string[]).includes(q) ? (q as QualityPresetId) : null;
}
