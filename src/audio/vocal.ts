// Procedural dog vocalisations (barks, a yawn's whine, a play growl) from a small source–filter
// model of a voice, rendered offline into a sample buffer:
//
// - Source: a glottal pulse train (Rosenberg pulses, differentiated for the lips' radiation, so the
//   harmonics fall off ~6 dB/octave) following a pitch contour, with per-cycle jitter and shimmer
//   and, for roughness, alternating strong / weak cycles (the period doubling that makes a bark
//   harsh). Breathy aspiration noise pulses with the glottal flow; an onset burst of noise is the
//   chest's push.
// - Filter: parallel two-pole resonators at the vocal tract's formants (~650 / 1350 / 2600 /
//   3600 Hz for a 15–20 lb terrier mix), gliding down as the jaw closes over the call.
// - Envelope: a sharp attack and a clean decay (a bark), or a swell (whine, growl), with an
//   optional tremolo (the growl's pulsing).
//
// Pure (no Web Audio) so it can be tested and auditioned offline; soundscape.ts plays the result.

export interface VocalSpec {
  /** Voiced length (s); the resonances ring on ~40 ms after it. */
  dur: number;
  /** Fundamental at the start (Hz). */
  f0: number;
  /** Pitch contour: [time 0..1, factor × f0] points (log-linear between them). */
  contour: ReadonlyArray<readonly [number, number]>;
  /** Formants: [centre Hz, bandwidth Hz, gain]. */
  formants: ReadonlyArray<readonly [number, number, number]>;
  /** Formant frequencies × this by the end (the mouth closing). */
  formantEnd: number;
  /** Aspiration noise 0..1 (breathy / raspy). */
  breath: number;
  /** Roughness 0..1: jitter, shimmer and period doubling. */
  rough: number;
  /** Attack (s). */
  attack: number;
  /** Onset noise burst 0..1 (the chest's push). */
  burst: number;
  /** 'bark': sharp attack, decaying; 'swell': rises to the middle and falls away. */
  shape: 'bark' | 'swell';
  /** Tremolo [Hz, depth 0..1] (a growl's pulsing). */
  tremolo?: readonly [number, number];
  /** One-pole low-pass (Hz) over the output: a call through a shut mouth. */
  lowpass?: number;
}

/** Peak level of every rendered call (headroom for the mix). */
export const VOCAL_PEAK = 0.9;

function contourAt(c: VocalSpec['contour'], u: number): number {
  if (u <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (u <= c[i][0]) {
      const [u0, a] = c[i - 1];
      const [u1, b] = c[i];
      const k = (u - u0) / Math.max(1e-6, u1 - u0);
      return a * Math.pow(b / a, k);
    }
  }
  return c[c.length - 1][1];
}

/** Rosenberg glottal flow over one cycle (p 0..1): opening, closing, closed. */
function glottalFlow(p: number, open: number): number {
  const tp = open * 0.76;
  if (p < tp) return 0.5 * (1 - Math.cos((Math.PI * p) / tp));
  if (p < open) return Math.cos((Math.PI / 2) * ((p - tp) / (open - tp)));
  return 0;
}

/** Render a call at `rate` Hz (mono, peak VOCAL_PEAK). `rand` supplies the per-call variation. */
export function synthVocal(rate: number, spec: VocalSpec, rand: () => number = Math.random): Float32Array {
  const voiced = Math.max(0.02, spec.dur);
  const n = Math.ceil((voiced + 0.045) * rate);
  const out = new Float32Array(n);
  const nf = spec.formants.length;
  // Resonator state per formant (biquad band-pass, constant 0 dB peak gain), coefficients refreshed
  // every 32 samples as the formants glide
  const x1 = new Float64Array(nf);
  const x2 = new Float64Array(nf);
  const y1 = new Float64Array(nf);
  const y2 = new Float64Array(nf);
  const b0 = new Float64Array(nf);
  const a1 = new Float64Array(nf);
  const a2 = new Float64Array(nf);
  const coeffs = (u: number): void => {
    const scale = 1 + (spec.formantEnd - 1) * Math.min(1, u);
    for (let k = 0; k < nf; k++) {
      const [fc, bw] = spec.formants[k];
      const f = Math.min(rate * 0.45, fc * scale);
      const w = (2 * Math.PI * f) / rate;
      const q = f / Math.max(20, bw);
      const alpha = Math.sin(w) / (2 * q);
      const a0 = 1 + alpha;
      b0[k] = alpha / a0;
      a1[k] = (-2 * Math.cos(w)) / a0;
      a2[k] = (1 - alpha) / a0;
    }
  };
  let phase = 0;
  let cycle = 0;
  let cycleAmp = 1;
  let cycleJit = 1;
  let prevFlow = 0;
  let lp = 0;
  const lpA = spec.lowpass ? 1 - Math.exp((-2 * Math.PI * spec.lowpass) / rate) : 1;
  const trem = spec.tremolo;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const u = t / voiced;
    if ((i & 31) === 0) coeffs(u);
    // Envelope
    let env = 0;
    if (u < 1) {
      const att = Math.min(1, t / Math.max(1e-4, spec.attack));
      env = spec.shape === 'bark' ? att * Math.pow(1 - u, 0.55) * (1 - 0.25 * Math.min(1, u * 3)) : att * Math.sin(Math.PI * Math.pow(u, 0.8));
      if (trem) env *= 1 - trem[1] * 0.5 * (1 + Math.sin(2 * Math.PI * trem[0] * t));
    }
    // Glottal source: one cycle at a time, with jitter / shimmer / period doubling between cycles
    const f0 = spec.f0 * contourAt(spec.contour, Math.min(1, u)) * cycleJit;
    phase += f0 / rate;
    if (phase >= 1) {
      phase -= 1;
      cycle++;
      cycleJit = 1 + (rand() - 0.5) * 0.03 * (0.4 + spec.rough);
      cycleAmp = (1 + (rand() - 0.5) * 0.3 * spec.rough) * (cycle % 2 === 0 ? 1 : 1 - 0.35 * spec.rough);
    }
    const flow = glottalFlow(phase, 0.58) * cycleAmp;
    // (differentiated flow: the lips' radiation), scaled to ~unit size whatever the pitch
    const voice = (flow - prevFlow) * (rate / (f0 * 3.2));
    prevFlow = flow;
    const noise = rand() * 2 - 1;
    const breath = noise * spec.breath * (0.3 + 0.7 * flow) * 0.55;
    const burst = noise * spec.burst * Math.exp(-t / 0.007) * 1.2;
    const src = (voice + breath) * env + burst * (u < 1 ? 1 : 0);
    // Vocal tract
    let y = 0.06 * src;
    for (let k = 0; k < nf; k++) {
      const yk = b0[k] * src - b0[k] * x2[k] - a1[k] * y1[k] - a2[k] * y2[k];
      x2[k] = x1[k];
      x1[k] = src;
      y2[k] = y1[k];
      y1[k] = yk;
      y += yk * spec.formants[k][2];
    }
    lp += (y - lp) * lpA;
    out[i] = lp;
  }
  // Normalise, with a 4 ms fade-out so the tail can't click
  let peak = 1e-9;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  const g = VOCAL_PEAK / peak;
  const fade = Math.floor(rate * 0.004);
  for (let i = 0; i < n; i++) out[i] *= g * Math.min(1, (n - 1 - i) / fade);
  return out;
}

const jit = (rand: () => number, amount: number): number => 1 + (rand() - 0.5) * 2 * amount;

/**
 * A bark for this pup (a 15–20 lb terrier / corgi / beagle mix): ~0.13–0.17 s, the pitch starting
 * ~380–480 Hz, rising a touch and dropping ~35 % over the call. `intensity` 0..1 makes it louder
 * (that's the player's gain), harsher and a little higher; `muffled`: a dream "wuff" through a shut
 * mouth (short, low, soft and dull).
 */
export function barkSpec(intensity: number, pitch: number, muffled = false, rand: () => number = Math.random): VocalSpec {
  const I = Math.min(1, Math.max(0, intensity));
  const p = pitch * jit(rand, 0.03);
  const fm = jit(rand, 0.05);
  if (muffled) {
    return {
      dur: 0.09 * jit(rand, 0.15),
      f0: 300 * p,
      contour: [[0, 1], [0.15, 1.05], [1, 0.7]],
      formants: [[430 * fm, 160, 1], [1050 * fm, 240, 0.25]],
      formantEnd: 0.9,
      breath: 0.5,
      rough: 0.3,
      attack: 0.012,
      burst: 0.1,
      shape: 'bark',
      lowpass: 900,
    };
  }
  return {
    dur: (0.13 + 0.03 * rand()) * (1 - 0.1 * I),
    f0: (400 + 50 * I) * p,
    contour: [[0, 1], [0.12, 1.06 + 0.04 * I], [0.45, 0.9], [1, 0.64]],
    formants: [[680 * fm, 190, 1], [1380 * fm, 240, 1.05], [2600 * fm, 330, 0.75 + 0.25 * I], [3600 * fm, 480, 0.4]],
    formantEnd: 0.8,
    breath: 0.4 + 0.25 * I,
    rough: 0.35 + 0.45 * I,
    attack: 0.006,
    burst: 0.35 + 0.45 * I,
    shape: 'bark',
  };
}

/** The little whine squeaking out of a big yawn (~0.9 s, rising and falling away). */
export function yawnSpec(rand: () => number = Math.random): VocalSpec {
  const p = jit(rand, 0.06);
  return {
    dur: 0.8 + 0.25 * rand(),
    f0: 560 * p,
    contour: [[0, 0.85], [0.3, 1.45], [0.6, 1.3], [1, 0.75]],
    formants: [[900, 220, 1], [1700, 260, 0.45], [2900, 340, 0.2]],
    formantEnd: 0.75,
    breath: 0.75,
    rough: 0.05,
    attack: 0.15,
    burst: 0,
    shape: 'swell',
  };
}

/** A playful growl through a mouthful of ball (low, rough, pulsing). */
export function growlSpec(dur: number, rand: () => number = Math.random): VocalSpec {
  const p = jit(rand, 0.08);
  return {
    dur: Math.max(0.2, dur),
    f0: 105 * p,
    contour: [[0, 0.92], [0.3, 1.08], [0.7, 1.0], [1, 0.9]],
    formants: [[480, 160, 1], [1150, 260, 0.55], [2400, 320, 0.2]],
    formantEnd: 0.95,
    breath: 0.55,
    rough: 1,
    attack: 0.04,
    burst: 0,
    shape: 'swell',
    tremolo: [22 + 6 * rand(), 0.55],
    lowpass: 2600,
  };
}
