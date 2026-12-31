import * as THREE from 'three';
import { SHED } from '../scene/dimensions';
import type { IndoorSurface, PawSurface } from '../scene/yard';
import type { BallImpactSurface } from '../scene/ball';
import { insideShed, openness, roomImpulse, roomWet, shellFilter, WARM_HZ } from './acoustics';
import { barkPlay, growlPlay, yawnPlay, type VocalPlay } from './vocalClips';
import { FIRST_ROLL, ROLL_GAP, thunderRoll } from './thunder';
import { sampleWind } from './wind';

/** The pup's recorded voice (barks, yawn, growl; see vocalClips.ts), fetched on the first enable. */
const VOCALS_URL = new URL('./tuck-vocals.mp3', import.meta.url).href;

// Procedural backyard soundscape (Web Audio; the only samples are the pup's voice, vocalClips.ts):
// - Ambience: a soft, slowly drifting breeze and canopy leaf rustle (wind.ts),
//   songbirds in the trees by day (cardinal, Carolina wren, chickadee, titmouse phrases) and
//   field crickets plus a distant chorus at night.
// - Events, placed in 3D around the camera: ball bounces (lawn / brick / step / wall / dog), paw
//   steps (soft on grass and the mat, claw clicks on hard surfaces), hop landings, the ID tag jingling,
//   panting, the fur rub while petting, door creaks and the latch.
// - The shed (acoustics.ts): from inside, the yard is dull and quiet behind shut doors and opens up
//   towards the open doorway; everything rings a little in the small wooden room. A sound made
//   inside is muffled the same way for a listener in the yard. The doors and the roof are part of
//   the shell, so they are clear on both sides.
// - Christmas mode's snow (setSnow) hushes the yard (snow soaks up sound: softer, duller wind,
//   fewer birds, no crickets) and makes the pup's steps crunch; it also snaps at snowflakes and
//   shakes itself off.
// - Rain mode (setRain): the hiss of rain on the yard, the patter of drops on leaves and the lawn,
//   the drumming on the metal roof (loud inside the shed, where the rest is muffled), drips off the
//   eaves, birds sheltering (silent) and few crickets; splashy steps and a wet shake.
//
// The AudioContext is only created by setEnabled(true), which must first run inside a user
// gesture (browsers' autoplay rules). While off, the context is suspended (no CPU).

export interface SoundFrame {
  camera: THREE.Camera;
  elapsed: number;
  /** Birdsong level 0..1 (daylight). */
  day: number;
  /** The nearby cardinal sings from the fence when perched, otherwise from the oak. */
  cardinalPerch: THREE.Vector3 | null;
  /** Cricket level 0..1 (darkness). */
  night: number;
  /** Eased door swing 0..1. */
  doorSwing: number;
  dogHead: THREE.Vector3;
  /** Panting amount 0..1. */
  pant: number;
  /** Petting stroke speed 0..1 (0 when not petting). */
  rub: number;
}

export interface Soundscape {
  readonly enabled: boolean;
  /** Turn sound on / off (fades). Returns false if Web Audio is unavailable. */
  setEnabled(on: boolean): boolean;
  callWhistle(): void;
  update(dt: number, f: SoundFrame): void;
  /** `snow`: it landed in snow; `wet`: on wet ground in the rain (a splash). */
  ballImpact(pos: THREE.Vector3, speed: number, surface: BallImpactSurface, snow?: boolean, wet?: boolean): void;
  /** `snow`: the paw went into snow (a crunch); `wet`: onto wet ground (a splash). */
  footfall(pos: THREE.Vector3, surface: PawSurface, hind: boolean, speed: number, snow?: boolean, wet?: boolean): void;
  land(pos: THREE.Vector3, surface: PawSurface, snow?: boolean, wet?: boolean): void;
  /** How hard it's raining 0..1 (rain mode), and how fast the eaves drip (also after the rain). */
  setRain(amount: number, drip?: number): void;
  /** Snow cover 0..1 (Christmas mode). */
  setSnow(amount: number): void;
  /** The jaws snapping shut on (or just missing) a snowflake. */
  snap(pos: THREE.Vector3, caught: boolean): void;
  /** A shake-off: the coat flapping, the tag jingling; `wet` 0..1: water flying off it. */
  shake(pos: THREE.Vector3, wet?: number): void;
  /** A burst of quick sniffs at the pup's nose. */
  sniff(pos: THREE.Vector3): void;
  /** The contented sigh of a pup lying down. */
  sigh(pos: THREE.Vector3): void;
  /**
   * A bark at the mouth (a recorded bark, see vocalClips.ts): `intensity` 0..1, `pitch` ~1;
   * `muffled`: a soft dream "wuff" through a shut mouth. Silent until the clips have loaded.
   */
  bark(pos: THREE.Vector3, intensity: number, pitch?: number, muffled?: boolean): void;
  /** The squeaky whine of a big yawn. */
  yawn(pos: THREE.Vector3): void;
  /** A playful growl through a mouthful of ball, `dur` s. */
  growl(pos: THREE.Vector3, dur: number): void;
  /** A seated ear-scratch: the paw thumping, the tag jingling in time, `dur` s. */
  scratch(pos: THREE.Vector3, dur: number): void;
  /** One lap at the water bowl. */
  lap(pos: THREE.Vector3): void;
  /** Rolling on his back in the grass, `dur` s: the blades rustling, a snort or two, the tag. */
  roll(pos: THREE.Vector3, dur: number): void;
}

type Species = 'cardinal' | 'wren' | 'chickadee' | 'titmouse';

interface Bird {
  pos: [number, number, number];
  species: Species;
  level: number;
  panner?: PannerNode;
  nextAt: number;
}

interface Cricket {
  pos: [number, number, number];
  freq: number;
  interval: number;
  pulses: number;
  gain?: GainNode;
  nextAt: number;
}

const MASTER_LEVEL = 1.4;
/** Distance (m) at which the yard's one-shots play at full level (the default camera is ~10 m out). */
const EVENT_REF = 3;
/** Peak level of a full-intensity bark at EVENT_REF (it's the loudest thing in the yard). */
const BARK_LEVEL = 0.4;
/** Peak gain of a roll of thunder: just over the rain. */
const THUNDER_LEVEL = 0.21;
/** Peak level of a bird's whistle at its panner's 4 m: heard over the breeze, well under a bark. */
const BIRD_LEVEL = 0.085;
/** Full rain (rain mode): the hiss, the low rumble, the separate drops and the metal roof. */
const RAIN_HISS = 0.038;
const RAIN_RUMBLE = 0.066;
const RAIN_PATTER = 0.036;
const RAIN_ROOF = 0.07;
/** Peak levels of the yawn and the play growl at EVENT_REF. */
const YAWN_LEVEL = 0.12;
const GROWL_LEVEL = 0.2;
/** Rain mode: where water drips off the side eaves (x, the drip's y, z range) and the roof's centre. */
const DRIP_X = SHED.halfW + SHED.sideOverhang + 0.03;
const DRIP_Z: [number, number] = [-SHED.halfD - SHED.backOverhang, SHED.halfD + SHED.frontOverhang];
const ROOF_POS: [number, number, number] = [0, SHED.gablePeakY - 0.4, 0];
/** Where sounds made in the room are taken to come from, for a listener in the yard. */
const ROOM_POINT: [number, number, number] = [0, 1.2, 0];
/** How much of the yard's sound, once in through the walls and the doorway, rings in the room. */
const YARD_WET = 0.3;
const DOOR_POS: [number, number, number] = [SHED.door.centerX, 1.1, SHED.halfD + 0.05];

/** Perches in the yard's trees (see environment.ts): live oak, right tree, pecan, camellia, far line. */
const CARDINAL: Bird = { pos: [-7.2, 6.6, -3.6], species: 'cardinal', level: 1, nextAt: 1.5 };
const BIRDS: Bird[] = [
  CARDINAL,
  { pos: [7.6, 6.2, -3.2], species: 'wren', level: 1, nextAt: 4 },
  { pos: [0.8, 7.5, -5.5], species: 'chickadee', level: 0.8, nextAt: 7 },
  { pos: [-6.6, 3.0, 11.6], species: 'titmouse', level: 0.85, nextAt: 10 },
  { pos: [-20, 7, -15], species: 'cardinal', level: 0.7, nextAt: 13 },
  { pos: [22, 7, -14], species: 'chickadee', level: 0.6, nextAt: 16 },
];

/** Crickets in the grass along the yard's edges and in the liriope. */
const CRICKETS: Cricket[] = [
  { pos: [-2.9, 0.05, 2.2], freq: 4650, interval: 0.62, pulses: 3, nextAt: 0 },
  { pos: [5.6, 0.05, 4.5], freq: 4420, interval: 0.71, pulses: 4, nextAt: 0 },
  { pos: [-5.8, 0.05, 7.8], freq: 4870, interval: 0.55, pulses: 3, nextAt: 0 },
  { pos: [2.5, 0.05, -3.6], freq: 4530, interval: 0.66, pulses: 4, nextAt: 0 },
  { pos: [-4.5, 0.05, -2.5], freq: 4980, interval: 0.5, pulses: 3, nextAt: 0 },
  { pos: [3.8, 0.05, 9.6], freq: 4300, interval: 0.77, pulses: 5, nextAt: 0 },
];

/** A simple two-pole resonator (biquad band-pass) for offline buffer synthesis. */
function resonate(input: Float32Array, rate: number, freq: number, q: number): Float32Array {
  const w = (2 * Math.PI * freq) / rate;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

export function createSoundscape(): Soundscape {
  let ctx: AudioContext | null = null;
  let enabled = false;
  let unavailable = false;

  // Graph nodes (built on first enable)
  let master: GainNode;
  /** Sounds in the yard, in the room, and of the shell itself (doors, roof). */
  let outdoor: GainNode;
  let room: GainNode;
  let shell: GainNode;
  let muffle: BiquadFilterNode;
  let warm: BiquadFilterNode;
  let roomMuffle: BiquadFilterNode;
  let roomOut: GainNode;
  let reverb: ConvolverNode;
  let yardSend: GainNode;
  let shellSend: GainNode;
  let roomSend: GainNode;
  /** The yard's and shell's sends are wired to the reverb (only while the listener is inside: their noise never stops, so it would never rest). */
  let sending = false;
  let insideAt = 0;
  let white: AudioBuffer;
  let pink: AudioBuffer;
  let creak: AudioBuffer;
  let windGain: GainNode;
  let windFilter: BiquadFilterNode;
  let leafGain: GainNode;
  let leafFilter: BiquadFilterNode;
  let cricketBus: GainNode;
  let chorusGain: GainNode;
  let birdBus: GainNode;
  let pantGain: GainNode;
  let pantFilter: BiquadFilterNode;
  let pantPanner: PannerNode;
  let rubGain: GainNode;
  let rainHissGain: GainNode;
  let rainRumbleGain: GainNode;
  let patterGain: GainNode;
  let roofGain: GainNode;
  /** The voice sprite (null until fetched and decoded) and the clips played last. */
  let vocals: AudioBuffer | null = null;
  let lastBark = -1;
  let lastGrowl = -1;

  /** Door swing seen last frame (NaN until the first update, so sound turned on with the doors open stays quiet). */
  let lastSwing = NaN;
  let swingMoving = false;
  let flutter = 1;
  const camPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  // Rate limit for paw steps (a gallop lands ~12 paws a second)
  let stepBudget = 0;
  let snow = 0;
  let rain = 0;
  let drip = 0;
  let dripAt = 0;
  /** When the next roll of thunder starts (0: not raining). */
  let thunderAt = 0;
  let wasPerched = false;

  const rand = (a: number, b: number): number => a + Math.random() * (b - a);

  function makePanner(x: number, y: number, z: number, ref = 1.2): PannerNode {
    const p = ctx!.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.maxDistance = 80;
    p.rolloffFactor = 1;
    positionPanner(p, x, y, z);
    return p;
  }

  function positionPanner(p: PannerNode, x: number, y: number, z: number): void {
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else {
      p.setPosition(x, y, z);
    }
  }

  function noiseSource(loop = false): AudioBufferSourceNode {
    const s = ctx!.createBufferSource();
    s.buffer = white;
    s.loop = loop;
    return s;
  }

  /** One-shot filtered noise burst into `dest` (attack/decay in seconds). */
  function noiseBurst(dest: AudioNode, t: number, type: BiquadFilterType, freq: number, q: number, peak: number, attack: number, decay: number): void {
    const s = noiseSource();
    const f = ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(1e-4, t + attack + decay);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.5);
    s.stop(t + attack + decay + 0.05);
  }

  /** One-shot sine with a pitch glide. */
  function tone(dest: AudioNode, t: number, f0: number, f1: number, peak: number, attack: number, decay: number, type: OscillatorType = 'sine'): void {
    const o = ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(1e-4, t + attack + decay);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  /** A whistled note sweeping along `curve` (Hz) over `dur` seconds. */
  function whistle(dest: AudioNode, t: number, curve: number[], dur: number, peak: number): void {
    const o = ctx!.createOscillator();
    o.type = 'sine';
    o.frequency.setValueCurveAtTime(Float32Array.from(curve), t, dur);
    const g = ctx!.createGain();
    const a = Math.min(0.02, dur * 0.25);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + dur - a * 1.5);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Schedule one song phrase; returns its length (s). */
  function sing(b: Bird, t0: number): number {
    const dest = b.panner!;
    const v = BIRD_LEVEL * b.level;
    let t = t0;
    const pitch = rand(0.96, 1.04);
    const P = (hz: number): number => hz * pitch;
    switch (b.species) {
      case 'cardinal': {
        if (Math.random() < 0.6) {
          // "cheer cheer cheer": slurred whistles falling from high to low
          const n = 3 + Math.floor(Math.random() * 4);
          for (let i = 0; i < n; i++) {
            whistle(dest, t, [P(4300), P(3600), P(2600), P(2000)], 0.24, v);
            t += 0.32;
          }
        } else {
          // "birdie birdie birdie": quick rising slurs
          const n = 5 + Math.floor(Math.random() * 4);
          for (let i = 0; i < n; i++) {
            whistle(dest, t, [P(2100), P(2600), P(3500), P(3900)], 0.11, v * 0.9);
            t += 0.16;
          }
        }
        break;
      }
      case 'wren': {
        // "tea-kettle tea-kettle tea-kettle": loud rolling three-note motif
        const n = 3 + Math.floor(Math.random() * 2);
        for (let i = 0; i < n; i++) {
          whistle(dest, t, [P(3100), P(4300), P(4500)], 0.07, v);
          whistle(dest, t + 0.09, [P(4400), P(3200), P(2700)], 0.08, v * 0.95);
          whistle(dest, t + 0.19, [P(2600), P(2900), P(3100)], 0.09, v * 0.85);
          t += 0.34;
        }
        break;
      }
      case 'chickadee': {
        // "fee-bee": two clear whistles, the second a whole tone lower
        whistle(dest, t, [P(4050), P(4000), P(3950)], 0.34, v * 0.85);
        t += 0.42;
        if (Math.random() < 0.35) {
          whistle(dest, t, [P(3450), P(3400)], 0.12, v * 0.8);
          whistle(dest, t + 0.15, [P(3420), P(3350)], 0.16, v * 0.8);
          t += 0.33;
        } else {
          whistle(dest, t, [P(3450), P(3400), P(3330)], 0.3, v * 0.8);
          t += 0.32;
        }
        break;
      }
      case 'titmouse': {
        // "peter peter peter"
        const n = 3 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          whistle(dest, t, [P(3700), P(3500)], 0.09, v);
          whistle(dest, t + 0.11, [P(2900), P(2600)], 0.13, v * 0.9);
          t += 0.3;
        }
        break;
      }
    }
    return t - t0;
  }

  function chirp(c: Cricket, t: number): void {
    const g = c.gain!.gain;
    for (let i = 0; i < c.pulses; i++) {
      const p = t + i * 0.034;
      g.setValueAtTime(0, p);
      g.linearRampToValueAtTime(1, p + 0.004);
      g.setValueAtTime(1, p + 0.016);
      g.linearRampToValueAtTime(0, p + 0.021);
    }
  }

  function loadVocals(): void {
    const c = ctx!;
    fetch(VOCALS_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((data) => c.decodeAudioData(data))
      .then((buf) => {
        vocals = buf;
      })
      .catch((err) => console.warn('[tajmashed] could not load the pup\'s voice', err));
  }

  function buildGraph(): void {
    const c = ctx!;
    const rate = c.sampleRate;
    loadVocals();
    master = c.createGain();
    master.gain.value = 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    master.connect(comp).connect(c.destination);
    muffle = c.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 20000;
    muffle.Q.value = 0.5;
    warm = c.createBiquadFilter();
    warm.type = 'peaking';
    warm.frequency.value = WARM_HZ;
    warm.Q.value = 0.6;
    warm.gain.value = 0;
    outdoor = c.createGain();
    outdoor.connect(warm).connect(muffle).connect(master);

    // The shed: its doors and roof are heard as they are, what happens in the room (and the room's
    // reverb) through the walls from the yard
    shell = c.createGain();
    shell.connect(master);
    roomMuffle = c.createBiquadFilter();
    roomMuffle.type = 'lowpass';
    roomMuffle.frequency.value = 20000;
    roomMuffle.Q.value = 0.5;
    roomOut = c.createGain();
    room = c.createGain();
    room.connect(roomOut).connect(roomMuffle).connect(master);
    reverb = c.createConvolver();
    reverb.normalize = false;
    const [irL, irR] = roomImpulse(rate);
    const ir = c.createBuffer(2, irL.length, rate);
    ir.copyToChannel(irL, 0);
    ir.copyToChannel(irR, 1);
    reverb.buffer = ir;
    reverb.connect(roomOut);
    roomSend = c.createGain();
    roomSend.gain.value = roomWet(0);
    room.connect(roomSend).connect(reverb);
    yardSend = c.createGain();
    yardSend.gain.value = 0;
    muffle.connect(yardSend);
    shellSend = c.createGain();
    shellSend.gain.value = 0;
    shell.connect(shellSend);

    // Noise: 3 s of white noise (stereo, decorrelated channels) and a 6 s pink copy for the breeze
    white = c.createBuffer(2, rate * 3, rate);
    pink = c.createBuffer(2, rate * 6, rate);
    for (let ch = 0; ch < 2; ch++) {
      const w = white.getChannelData(ch);
      for (let i = 0; i < w.length; i++) w[i] = Math.random() * 2 - 1;
      const p = pink.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < p.length; i++) {
        const x = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + x * 0.099046;
        b1 = 0.963 * b1 + x * 0.2965164;
        b2 = 0.57 * b2 + x * 1.0526913;
        p[i] = (b0 + b1 + b2 + x * 0.1848) * 0.12;
      }
      // Loop without a click: crossfade the tail into the head
      const fade = Math.floor(rate * 0.25);
      for (let i = 0; i < fade; i++) {
        const k = i / fade;
        p[i] = p[i] * k + p[p.length - fade + i] * (1 - k);
      }
    }

    // Door creak: a stick-slip pulse train through wood resonances (synthesised once)
    {
      const len = Math.floor(rate * 1.5);
      const pulses = new Float32Array(len);
      let t = 0;
      let phase = 0;
      while (t < len) {
        const u = t / len;
        // Slips cluster into a few strokes as the hinge binds and releases
        const stroke = Math.max(0, Math.sin(u * Math.PI * 3.3 + 0.4)) * Math.sin(u * Math.PI);
        phase += 0.37;
        const hz = 38 + 55 * stroke + 14 * Math.sin(phase);
        if (stroke > 0.08) pulses[t] = stroke * (0.7 + Math.random() * 0.6);
        t += Math.max(1, Math.floor(rate / hz));
      }
      const a = resonate(pulses, rate, 720, 14);
      const b = resonate(pulses, rate, 1580, 12);
      const d = resonate(pulses, rate, 2950, 9);
      creak = c.createBuffer(1, len, rate);
      const out = creak.getChannelData(0);
      let peak = 1e-6;
      for (let i = 0; i < len; i++) {
        out[i] = a[i] + b[i] * 0.7 + d[i] * 0.35;
        peak = Math.max(peak, Math.abs(out[i]));
      }
      for (let i = 0; i < len; i++) out[i] /= peak;
    }

    // Wind: warm pink-noise air bed (high-passed to stay clean, gently low-passed)
    const wind = c.createBufferSource();
    wind.buffer = pink;
    wind.loop = true;
    const windHp = c.createBiquadFilter();
    windHp.type = 'highpass';
    windHp.frequency.value = 70;
    windHp.Q.value = 0.5;
    windFilter = c.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 250;
    windFilter.Q.value = 0.5;
    windGain = c.createGain();
    windGain.gain.value = 0;
    wind.connect(windHp).connect(windFilter).connect(windGain).connect(outdoor);
    wind.start();

    // Leaves: soft canopy rustle from pink noise (rolls off naturally without harsh white-noise hiss)
    const leaves = c.createBufferSource();
    leaves.buffer = pink;
    leaves.loop = true;
    leafFilter = c.createBiquadFilter();
    leafFilter.type = 'bandpass';
    leafFilter.frequency.value = 3350;
    leafFilter.Q.value = 1.0;
    leafGain = c.createGain();
    leafGain.gain.value = 0;
    leaves.connect(leafFilter).connect(leafGain).connect(outdoor);
    leaves.start(0, 2.7);

    birdBus = c.createGain();
    birdBus.gain.value = 0;
    birdBus.connect(outdoor);
    for (const b of BIRDS) {
      b.panner = makePanner(b.pos[0], b.pos[1], b.pos[2], 4);
      b.panner.connect(birdBus);
      b.nextAt = c.currentTime + b.nextAt;
    }

    cricketBus = c.createGain();
    cricketBus.gain.value = 0;
    cricketBus.connect(outdoor);
    for (const k of CRICKETS) {
      const o = c.createOscillator();
      o.frequency.value = k.freq;
      k.gain = c.createGain();
      k.gain.gain.value = 0;
      const lvl = c.createGain();
      lvl.gain.value = 0.12;
      o.connect(k.gain).connect(lvl).connect(makePanner(k.pos[0], k.pos[1], k.pos[2], 1.5)).connect(cricketBus);
      o.start();
      k.nextAt = c.currentTime + Math.random() * k.interval;
    }
    // Distant chorus: a narrow band of noise pulsing at the crickets' pulse rate
    {
      const n = noiseSource(true);
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 4650;
      f.Q.value = 9;
      const am = c.createGain();
      am.gain.value = 0.5;
      const lfo = c.createOscillator();
      lfo.frequency.value = 27;
      const depth = c.createGain();
      depth.gain.value = 0.5;
      lfo.connect(depth).connect(am.gain);
      chorusGain = c.createGain();
      chorusGain.gain.value = 0;
      n.connect(f).connect(am).connect(chorusGain).connect(outdoor);
      n.start(0, 1.3);
      lfo.start();
    }

    // Panting and the fur rub: continuous noise voices at the pup's head, gated per frame
    {
      const n = noiseSource(true);
      pantFilter = c.createBiquadFilter();
      pantFilter.type = 'bandpass';
      pantFilter.frequency.value = 1300;
      pantFilter.Q.value = 1.3;
      pantGain = c.createGain();
      pantGain.gain.value = 0;
      pantPanner = makePanner(0, 0.5, 2, EVENT_REF);
      n.connect(pantFilter).connect(pantGain).connect(pantPanner).connect(outdoor);
      n.start(0, 0.2);
      const r = noiseSource(true);
      const rf = c.createBiquadFilter();
      rf.type = 'bandpass';
      rf.frequency.value = 2300;
      rf.Q.value = 0.6;
      rubGain = c.createGain();
      rubGain.gain.value = 0;
      r.connect(rf).connect(rubGain).connect(pantPanner);
      r.start(0, 2.1);
    }

    // Rain: a hiss (white noise, the top end), a soft rumble (the pink), the patter of separate
    // drops on leaves and the lawn, and drumming on the standing-seam roof (both synthesised once
    // as 4 s loops of random drop impacts)
    {
      const hiss = noiseSource(true);
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 650;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 7500;
      rainHissGain = c.createGain();
      rainHissGain.gain.value = 0;
      hiss.connect(hp).connect(lp).connect(rainHissGain).connect(outdoor);
      hiss.start(0, 0.4);
      const rumble = c.createBufferSource();
      rumble.buffer = pink;
      rumble.loop = true;
      const rlp = c.createBiquadFilter();
      rlp.type = 'lowpass';
      rlp.frequency.value = 900;
      rainRumbleGain = c.createGain();
      rainRumbleGain.gain.value = 0;
      rumble.connect(rlp).connect(rainRumbleGain).connect(outdoor);
      rumble.start(0, 1.9);

      /** `perSec` drops a second, each a decaying ping between `f0` and `f1` Hz lasting ~`decay` s. */
      const drops = (channels: number, perSec: number, f0: number, f1: number, decay: number, thud: number): AudioBuffer => {
        const len = rate * 4;
        const buf = c.createBuffer(channels, len, rate);
        for (let ch = 0; ch < channels; ch++) {
          const out = buf.getChannelData(ch);
          const n = Math.floor(perSec * 4);
          for (let k = 0; k < n; k++) {
            const t0 = Math.floor(Math.random() * len);
            const a = Math.pow(Math.random(), 2.2);
            const fr = f0 * Math.pow(f1 / f0, Math.random());
            const dk = decay * (0.5 + Math.random());
            const w = (2 * Math.PI * fr) / rate;
            const m = Math.floor(rate * dk * 5);
            for (let i = 0; i < m; i++) {
              const e = Math.exp(-i / (rate * dk));
              // the drop's tick (a few samples of noise), its ring, and a little body to it
              const tick = i < 24 ? (Math.random() * 2 - 1) * (1 - i / 24) : 0;
              const v = a * (Math.sin(w * i) * e * 0.6 + tick * 0.5 + thud * Math.sin(w * 0.18 * i) * e);
              out[(t0 + i) % len] += v;
            }
          }
          let peak = 1e-6;
          for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
          for (let i = 0; i < len; i++) out[i] /= peak;
        }
        return buf;
      };
      const patter = c.createBufferSource();
      patter.buffer = drops(2, 220, 1800, 7000, 0.0025, 0);
      patter.loop = true;
      patterGain = c.createGain();
      patterGain.gain.value = 0;
      patter.connect(patterGain).connect(outdoor);
      patter.start(0, 0.3);
      // The roof: metal pings with a hollow thump, heard from the roof itself (inside the shed it's
      // right overhead and not muffled)
      const roof = c.createBufferSource();
      roof.buffer = drops(1, 170, 700, 3400, 0.007, 0.5);
      roof.loop = true;
      roofGain = c.createGain();
      roofGain.gain.value = 0;
      const roofPanner = makePanner(ROOF_POS[0], ROOF_POS[1], ROOF_POS[2], 2.5);
      roof.connect(roofGain).connect(roofPanner).connect(shell);
      roof.start(0, 1.1);
    }
  }

  function ensureContext(): boolean {
    if (ctx) return true;
    if (unavailable) return false;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      unavailable = true;
      return false;
    }
    try {
      ctx = new Ctor({ latencyHint: 'playback' });
      buildGraph();
      return true;
    } catch (err) {
      console.warn('[tajmashed] Web Audio unavailable', err);
      ctx = null;
      unavailable = true;
      return false;
    }
  }

  /** A positioned one-shot destination (the panner is discarded after the sound), in the yard or in the room. */
  function at(pos: THREE.Vector3 | [number, number, number], ref = 1, bus?: GainNode): AudioNode {
    const [x, y, z] = Array.isArray(pos) ? pos : [pos.x, pos.y, pos.z];
    const p = makePanner(x, y, z, ref);
    p.connect(bus ?? (insideShed(x, y, z) ? room : outdoor));
    return p;
  }

  /** What the shed does to everything, for a listener at `camPos`. */
  function updateShell(inside: boolean, doorSwing: number, now: number): void {
    const yard = shellFilter(inside ? openness(camPos.x, camPos.y, camPos.z, doorSwing) : 1);
    muffle.frequency.setTargetAtTime(yard.cutoff, now, 0.15);
    outdoor.gain.setTargetAtTime(yard.gain, now, 0.15);
    warm.gain.setTargetAtTime(yard.warmth, now, 0.15);
    const out = shellFilter(inside ? 1 : openness(ROOM_POINT[0], ROOM_POINT[1], ROOM_POINT[2], doorSwing));
    roomMuffle.frequency.setTargetAtTime(out.cutoff, now, 0.15);
    roomOut.gain.setTargetAtTime(out.gain, now, 0.15);

    const wet = roomWet(doorSwing);
    roomSend.gain.setTargetAtTime(wet, now, 0.15);
    yardSend.gain.setTargetAtTime(inside ? YARD_WET : 0, now, 0.15);
    shellSend.gain.setTargetAtTime(inside ? wet : 0, now, 0.15);
    if (inside) {
      insideAt = now;
      if (!sending) {
        sending = true;
        yardSend.connect(reverb);
        shellSend.connect(reverb);
      }
    } else if (sending && now - insideAt > 1.5) {
      sending = false;
      yardSend.disconnect();
      shellSend.disconnect();
    }
  }

  /** Play a clip of the voice sprite once at `pos` (nothing until the sprite has loaded). */
  function playVocal(pos: THREE.Vector3, v: VocalPlay, delay = 0.004): void {
    if (!vocals) return;
    const c = ctx!;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = vocals;
    src.playbackRate.value = v.rate;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = Math.min(v.lowpass, c.sampleRate * 0.45);
    f.Q.value = 0.6;
    // (a 50 ms fade at the end, for clips cut short: the growl, the dream wuff)
    const g = c.createGain();
    const wall = v.dur / v.rate;
    g.gain.setValueAtTime(v.level, t);
    g.gain.setValueAtTime(v.level, t + Math.max(0, wall - 0.05));
    g.gain.linearRampToValueAtTime(0, t + wall);
    src.connect(f).connect(g).connect(at(pos, EVENT_REF));
    src.start(t, v.clip.at, v.dur);
  }

  /** A soft roll of thunder a long way off (see thunder.ts). */
  function thunder(): void {
    const c = ctx!;
    const r = thunderRoll();
    const t = c.currentTime + 0.05;
    const src = c.createBufferSource();
    src.buffer = pink;
    src.loop = true;
    // (slowed down: more of the noise down low)
    src.playbackRate.value = rand(0.5, 0.7);
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.5;
    f.frequency.setValueAtTime(r.cutoff[0], t);
    f.frequency.exponentialRampToValueAtTime(r.cutoff[1], t + r.dur);
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(r.env.map((v) => v * r.level * THUNDER_LEVEL), t, r.dur);
    // (the panner only gives it a direction: at 60 m of an 80 m reference it plays at full level)
    src.connect(f).connect(g).connect(at([Math.cos(r.azimuth) * 60, 12, Math.sin(r.azimuth) * 60], 80));
    src.start(t, Math.random() * 5);
    src.stop(t + r.dur + 0.05);
  }

  /** Indoor contacts share the same positioned path and room reflections as Tuck's voice. */
  function shedPaw(d: AudioNode, t: number, surface: IndoorSurface, v: number, landing: boolean): void {
    if (surface === 'mat') {
      // The thick weave takes the edge off the pad and catches the claws without a tick.
      noiseBurst(d, t, 'lowpass', 480, 0.7, 0.065 * v, 0.006, 0.06);
      noiseBurst(d, t + 0.005, 'bandpass', rand(850, 1250), 0.8, 0.03 * v, 0.006, 0.045);
      return;
    }
    // A hollow knock under the click-vinyl; a shorter, brighter tap on the sill board.
    const sill = surface === 'sill';
    const hz = sill ? rand(380, 430) : rand(185, 215);
    tone(d, t, hz, hz * 0.8, (sill ? 0.026 : 0.032) * v, 0.002, sill ? 0.035 : 0.065);
    const n = landing ? 3 : Math.random() < 0.6 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const click = sill ? rand(3800, 4700) : rand(2400, 3300);
      noiseBurst(d, t + 0.003 + i * rand(0.009, 0.016), 'bandpass', click, 1.3, (i ? 0.042 : 0.065) * v, 0.001, 0.012);
    }
  }

  function tagJingle(pos: THREE.Vector3, amount: number): void {
    const t = ctx!.currentTime + 0.005;
    const dest = at(pos, EVENT_REF);
    const k = rand(0.95, 1.05);
    const v = 0.03 * amount;
    tone(dest, t, 2950 * k, 2900 * k, v, 0.002, 0.22);
    tone(dest, t, 4830 * k, 4800 * k, v * 0.7, 0.002, 0.14);
    tone(dest, t + 0.035, 7400 * k, 7350 * k, v * 0.45, 0.002, 0.08);
  }

  const api: Soundscape = {
    get enabled() {
      return enabled;
    },
    setEnabled(on: boolean) {
      if (on && !ensureContext()) return false;
      enabled = on;
      if (!ctx) return true;
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      if (on) {
        void ctx.resume();
        master.gain.linearRampToValueAtTime(MASTER_LEVEL, t + 0.8);
      } else {
        master.gain.linearRampToValueAtTime(0, t + 0.25);
        const c = ctx;
        window.setTimeout(() => {
          if (!enabled) void c.suspend();
        }, 400);
      }
      return true;
    },
    update(dt: number, f: SoundFrame) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      stepBudget = Math.min(4, stepBudget + dt * 14);

      // Listener follows the camera
      f.camera.getWorldPosition(camPos);
      f.camera.getWorldDirection(camFwd);
      camUp.set(0, 1, 0).applyQuaternion(f.camera.quaternion);
      const l = ctx.listener;
      if (l.positionX) {
        l.positionX.setTargetAtTime(camPos.x, now, 0.02);
        l.positionY.setTargetAtTime(camPos.y, now, 0.02);
        l.positionZ.setTargetAtTime(camPos.z, now, 0.02);
        l.forwardX.setTargetAtTime(camFwd.x, now, 0.02);
        l.forwardY.setTargetAtTime(camFwd.y, now, 0.02);
        l.forwardZ.setTargetAtTime(camFwd.z, now, 0.02);
        l.upX.setTargetAtTime(camUp.x, now, 0.02);
        l.upY.setTargetAtTime(camUp.y, now, 0.02);
        l.upZ.setTargetAtTime(camUp.z, now, 0.02);
      } else {
        l.setPosition(camPos.x, camPos.y, camPos.z);
        l.setOrientation(camFwd.x, camFwd.y, camFwd.z, camUp.x, camUp.y, camUp.z);
      }

      const inside = insideShed(camPos.x, camPos.y, camPos.z);
      updateShell(inside, f.doorSwing, now);

      // Wind & canopy leaves: slow, decorrelated multi-octave drift (see wind.ts)
      const w = sampleWind(f.elapsed, camPos.x, camPos.z, snow);
      windGain.gain.setTargetAtTime(w.windGain, now, 1.2);
      windFilter.frequency.setTargetAtTime(w.windCutoff, now, 1.2);
      flutter += (0.86 + Math.random() * 0.14 - flutter) * Math.min(1, dt * 4);
      leafGain.gain.setTargetAtTime(w.leafGain * flutter, now, 0.7);
      leafFilter.frequency.setTargetAtTime(w.leafCutoff, now, 0.7);

      // Rain: inside the shed the metal roof drums right overhead (and the yard is muffled, see above)
      const roofNear = inside ? 2.6 - 1.3 * f.doorSwing : 1;
      rainHissGain.gain.setTargetAtTime(rain * RAIN_HISS, now, 0.4);
      rainRumbleGain.gain.setTargetAtTime(rain * RAIN_RUMBLE, now, 0.4);
      patterGain.gain.setTargetAtTime(rain * RAIN_PATTER, now, 0.4);
      roofGain.gain.setTargetAtTime(rain * RAIN_ROOF * roofNear, now, 0.4);
      // Drips off the eaves, now and then, where they'd be heard
      if (drip > 0.05 && now >= dripAt) {
        dripAt = now + rand(0.08, 0.3) / drip;
        const side = Math.random() < 0.5 ? -1 : 1;
        const dz = rand(DRIP_Z[0], DRIP_Z[1]);
        if (Math.hypot(side * DRIP_X - camPos.x, dz - camPos.z) < 12) {
          const d = at([side * DRIP_X, 0.05, dz], EVENT_REF);
          const t = now + 0.02;
          // a plip: the bubble's ring rising in pitch, and the splash
          const f0 = rand(700, 1400);
          tone(d, t, f0, f0 * rand(1.5, 2.2), rand(0.012, 0.03), 0.001, 0.04);
          noiseBurst(d, t, 'bandpass', rand(2500, 4500), 1.5, rand(0.006, 0.015), 0.001, 0.02);
        }
      }

      // Thunder: soft, far off, once in a while
      if (rain < 0.3) thunderAt = 0;
      else if (rain > 0.6 && thunderAt === 0) thunderAt = now + rand(FIRST_ROLL[0], FIRST_ROLL[1]);
      else if (thunderAt > 0 && now >= thunderAt) {
        thunder();
        thunderAt = now + rand(ROLL_GAP[0], ROLL_GAP[1]);
      }

      // Birds by day (a few, in the snow; none in the rain)
      birdBus.gain.setTargetAtTime(f.day * (1 - 0.6 * snow) * (1 - 0.92 * rain), now, 0.5);
      // Bring the next phrase forward on landing; never move a call already in progress.
      const perch = f.cardinalPerch;
      if (perch && !wasPerched) CARDINAL.nextAt = Math.min(CARDINAL.nextAt, now + 2.5);
      wasPerched = !!perch;
      for (const b of BIRDS) {
        if (now < b.nextAt - 0.1) continue;
        if (b === CARDINAL) {
          if (perch) positionPanner(b.panner!, perch.x, perch.y + 0.12, perch.z);
          else positionPanner(b.panner!, ...b.pos);
        }
        const start = Math.max(now + 0.05, b.nextAt);
        const len = f.day > 0.08 ? sing(b, start) : 0;
        b.nextAt = start + len + rand(4, 14) / Math.max(0.3, f.day);
      }

      // Crickets after dusk (not in the snow)
      const crickets = f.night * (1 - snow) * (1 - 0.75 * rain);
      cricketBus.gain.setTargetAtTime(crickets, now, 0.5);
      chorusGain.gain.setTargetAtTime(crickets * 0.03, now, 0.5);
      for (const k of CRICKETS) {
        if (crickets < 0.05) {
          k.nextAt = now + Math.random() * k.interval;
          continue;
        }
        while (k.nextAt < now + 0.25) {
          if (k.nextAt >= now) chirp(k, k.nextAt);
          k.nextAt = Math.max(k.nextAt, now) + k.interval * rand(0.95, 1.06);
        }
      }

      // Panting (exhale louder than the inhale, in time with the jaw) and the fur rub
      if (pantPanner.positionX) {
        pantPanner.positionX.setTargetAtTime(f.dogHead.x, now, 0.03);
        pantPanner.positionY.setTargetAtTime(f.dogHead.y, now, 0.03);
        pantPanner.positionZ.setTargetAtTime(f.dogHead.z, now, 0.03);
      } else {
        pantPanner.setPosition(f.dogHead.x, f.dogHead.y, f.dogHead.z);
      }
      const s = Math.sin(f.elapsed * Math.PI * 2 * 3.2);
      const breath = s > 0 ? Math.pow(s, 1.5) : 0.35 * s * s;
      pantGain.gain.setTargetAtTime(f.pant * breath * 0.11, now, 0.012);
      pantFilter.frequency.setTargetAtTime(s > 0 ? 1250 : 1750, now, 0.02);
      rubGain.gain.setTargetAtTime(f.rub * 0.05, now, 0.05);

      // Doors: a creak as they start to swing, the latch when they shut, a bump when fully open
      if (Number.isNaN(lastSwing)) lastSwing = f.doorSwing;
      const dSwing = f.doorSwing - lastSwing;
      if (Math.abs(dSwing) > 1e-4 && !swingMoving) {
        swingMoving = true;
        const src = ctx.createBufferSource();
        src.buffer = creak;
        src.playbackRate.value = dSwing > 0 ? rand(0.85, 0.95) : rand(1.05, 1.15);
        const g = ctx.createGain();
        g.gain.value = 0.13;
        src.connect(g).connect(at(DOOR_POS, EVENT_REF, shell));
        src.start(now + 0.02);
      }
      if (swingMoving && Math.abs(dSwing) < 1e-5) swingMoving = false;
      if (lastSwing > 0.004 && f.doorSwing <= 0.004) {
        const d = at(DOOR_POS, EVENT_REF, shell);
        noiseBurst(d, now + 0.01, 'bandpass', 2400, 2, 0.12, 0.001, 0.025);
        tone(d, now + 0.01, 150, 95, 0.18, 0.002, 0.09);
        noiseBurst(d, now + 0.06, 'bandpass', 3400, 3, 0.07, 0.001, 0.02);
      } else if (lastSwing < 0.996 && f.doorSwing >= 0.996) {
        tone(at(DOOR_POS, EVENT_REF, shell), now + 0.01, 110, 80, 0.06, 0.004, 0.08);
      }
      lastSwing = f.doorSwing;
    },
    ballImpact(pos: THREE.Vector3, speed: number, surface: BallImpactSurface, inSnow = false, wet = false) {
      if (!ctx || !enabled || ctx.state !== 'running' || speed < 0.4) return;
      const t = ctx.currentTime + 0.004;
      const v = Math.min(1, speed / 4);
      const d = at(pos, EVENT_REF);
      // On wet ground: a splash with it
      if (wet && surface !== 'wall' && surface !== 'dog') noiseBurst(d, t + 0.002, 'bandpass', rand(1600, 2600), 1, 0.12 * v, 0.002, 0.06);
      if (inSnow && surface !== 'wall' && surface !== 'dog') {
        // A soft "pumf" into the snow
        noiseBurst(d, t, 'lowpass', 380, 0.7, 0.32 * v, 0.004, 0.08);
        noiseBurst(d, t + 0.006, 'bandpass', 1500, 1.6, 0.08 * v, 0.003, 0.03);
        return;
      }
      switch (surface) {
        case 'lawn':
          noiseBurst(d, t, 'lowpass', 450, 0.7, 0.3 * v, 0.002, 0.06);
          tone(d, t, 120, 80, 0.2 * v, 0.003, 0.05);
          break;
        case 'brick':
        case 'stepLow':
        case 'stepHigh':
          // Hollow felt-covered rubber "pock"
          tone(d, t, rand(560, 620), 420, 0.28 * v, 0.001, 0.05);
          noiseBurst(d, t, 'bandpass', surface === 'brick' ? 1700 : 1300, 1.4, 0.24 * v, 0.001, 0.03);
          break;
        case 'wall':
          tone(d, t, 230, 190, 0.3 * v, 0.002, 0.09);
          tone(d, t, 540, 480, 0.15 * v, 0.002, 0.06);
          noiseBurst(d, t, 'bandpass', 900, 1.2, 0.2 * v, 0.001, 0.04);
          break;
        case 'dog':
          noiseBurst(d, t, 'lowpass', 320, 0.7, 0.2 * v, 0.004, 0.05);
          break;
      }
    },
    footfall(pos: THREE.Vector3, surface: PawSurface, hind: boolean, speed: number, inSnow = false, wet = false) {
      if (!ctx || !enabled || ctx.state !== 'running' || stepBudget < 1) return;
      stepBudget -= 1;
      const t = ctx.currentTime + 0.003;
      const v = 0.45 + Math.min(1, speed / 4) * 0.55;
      const d = at(pos, EVENT_REF);
      // A wet slap of the pad (more of a splash at speed)
      if (wet) noiseBurst(d, t + 0.002, 'bandpass', rand(1500, 2800), 1.1, 0.04 * v * (0.6 + Math.min(1, speed / 3)), 0.002, 0.035);
      if (inSnow) {
        // Crunch: a soft thump and the squeak of snow packing under the pad
        noiseBurst(d, t, 'lowpass', 520, 0.7, 0.05 * v, 0.004, 0.05);
        const n = 2 + Math.floor(Math.random() * 2);
        for (let k = 0; k < n; k++) noiseBurst(d, t + 0.006 + k * rand(0.01, 0.022), 'bandpass', rand(1300, 2700), 2.4, 0.045 * v, 0.002, 0.02);
      } else if (surface === 'floor' || surface === 'mat' || surface === 'sill') {
        shedPaw(d, t, surface, v, false);
      } else if (surface === 'lawn') {
        noiseBurst(d, t, 'bandpass', rand(2100, 2900), 0.8, 0.05 * v, 0.004, 0.035);
      } else {
        // Pad thump plus a claw click or two on brick and the painted steps
        noiseBurst(d, t, 'lowpass', 260, 0.7, 0.06 * v, 0.002, 0.03);
        // (band-passed: a high-pass let single samples through at half of full scale close up)
        noiseBurst(d, t + 0.004, 'bandpass', rand(3400, 4400), 1.1, 0.075 * v, 0.001, 0.008);
        if (Math.random() < 0.6) noiseBurst(d, t + rand(0.01, 0.02), 'bandpass', rand(4000, 5200), 1.1, 0.05 * v, 0.001, 0.007);
      }
      if (!hind && speed > 1.4 && Math.random() < 0.3) tagJingle(pos, 0.6 + Math.random() * 0.4);
    },
    land(pos: THREE.Vector3, surface: PawSurface, inSnow = false, wet = false) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      const t = ctx.currentTime + 0.003;
      const d = at(pos, EVENT_REF);
      if (wet) noiseBurst(d, t + 0.003, 'bandpass', 1900, 0.9, 0.1, 0.003, 0.08);
      noiseBurst(d, t, 'lowpass', 220, 0.7, 0.14, 0.003, 0.07);
      if (inSnow) {
        for (let k = 0; k < 4; k++) noiseBurst(d, t + 0.004 + k * rand(0.01, 0.02), 'bandpass', rand(1200, 2600), 2.2, 0.05, 0.002, 0.025);
      } else if (surface === 'floor' || surface === 'mat' || surface === 'sill') {
        shedPaw(d, t, surface, 1, true);
      } else if (surface !== 'lawn') {
        for (let i = 0; i < 3; i++) noiseBurst(d, t + 0.005 + i * rand(0.012, 0.022), 'bandpass', rand(3600, 4800), 1.1, 0.045, 0.001, 0.008);
      } else {
        noiseBurst(d, t, 'bandpass', 2400, 0.8, 0.04, 0.004, 0.05);
      }
      tagJingle(pos, 0.8);
    },
    setSnow(amount: number) {
      snow = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
    },
    setRain(amount: number, drips = amount) {
      rain = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
      drip = Math.min(1, Math.max(0, Number.isFinite(drips) ? drips : 0));
    },
    snap(pos: THREE.Vector3, caught: boolean) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // Teeth clacking shut (a duller one when it got the flake)
      const d = at(pos, EVENT_REF);
      const t = ctx.currentTime + 0.003;
      noiseBurst(d, t, 'highpass', caught ? 2600 : 3400, 0.8, 0.07, 0.0005, 0.012);
      tone(d, t, caught ? 520 : 760, 380, 0.06, 0.001, 0.035);
    },
    shake(pos: THREE.Vector3, wet = 0) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // The coat flapping twice a cycle at the shake's ~4.6 Hz, swelling and dying away
      const d = at(pos, EVENT_REF);
      const t0 = ctx.currentTime + 0.05;
      // A wet coat: the spray of water flung off it
      if (wet > 0.05) noiseBurst(d, t0 + 0.1, 'highpass', 2200, 0.7, 0.07 * Math.min(1, wet * 1.5), 0.35, 0.9);
      const n = 11;
      for (let i = 0; i < n; i++) {
        const env = Math.sin((Math.PI * (i + 0.5)) / n);
        noiseBurst(d, t0 + i * 0.108, 'bandpass', rand(480, 820), 0.9, 0.09 * env, 0.008, 0.07);
        noiseBurst(d, t0 + i * 0.108 + 0.01, 'bandpass', rand(2600, 3600), 1.2, 0.025 * env, 0.004, 0.03);
        if (i % 3 === 1) tagJingle(pos, 0.5 + env * 0.5);
      }
    },
    callWhistle() {
      if (!ctx || !enabled) return;
      // At the listener's lips: no distance attenuation, but the room still echoes.
      const dest = insideShed(camPos.x, camPos.y, camPos.z) ? room : outdoor;
      const t = ctx.currentTime + 0.01;
      const k = rand(0.97, 1.03);
      noiseBurst(dest, t, 'bandpass', 2100, 1.5, 0.025, 0.025, 0.24);
      whistle(dest, t + 0.015, [1430, 1640, 1690, 1590].map(f => f * k), 0.12, 0.053);
      noiseBurst(dest, t + 0.18, 'bandpass', 2450, 1.6, 0.022, 0.035, 0.32);
      whistle(dest, t + 0.19, [1470, 1580, 1940, 2240, 2300, 2280, 2160].map(f => f * k), 0.27, 0.06);
    },
    sniff(pos: THREE.Vector3) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // Three or four short, airy inhalations
      const d = at(pos, EVENT_REF);
      let t = ctx.currentTime + 0.01;
      const n = 3 + Math.floor(Math.random() * 2);
      for (let i = 0; i < n; i++) {
        noiseBurst(d, t, 'bandpass', rand(2300, 3100), 1.1, 0.03, 0.012, 0.05);
        t += rand(0.085, 0.11);
      }
    },
    sigh(pos: THREE.Vector3) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // A long, soft breath out through the nose
      const d = at(pos, EVENT_REF);
      const t = ctx.currentTime + 0.05;
      noiseBurst(d, t, 'bandpass', 900, 0.9, 0.045, 0.09, 0.75);
      noiseBurst(d, t + 0.03, 'bandpass', 1700, 1.4, 0.02, 0.08, 0.5);
    },
    bark(pos: THREE.Vector3, intensity: number, pitch = 1, muffled = false) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      const I = Math.min(1, Math.max(0, Number.isFinite(intensity) ? intensity : 0.7));
      // (snow soaks up a little of it too)
      const v = barkPlay(I, pitch, muffled, BARK_LEVEL * (1 - 0.25 * snow), lastBark);
      lastBark = v.index;
      playVocal(pos, v);
      if (!muffled && I > 0.6 && Math.random() < 0.35) tagJingle(pos, 0.4);
    },
    yawn(pos: THREE.Vector3) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // (the jaw is opening wide by then)
      playVocal(pos, yawnPlay(YAWN_LEVEL), 0.2);
    },
    growl(pos: THREE.Vector3, dur: number) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      const v = growlPlay(dur, GROWL_LEVEL, lastGrowl);
      lastGrowl = v.index;
      playVocal(pos, v, 0.01);
    },
    scratch(pos: THREE.Vector3, dur: number) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // The hind paw thumping at the ear ~5.5 times a second, the tag jingling along, building up
      // and dying away with the scratch
      const d = at(pos, EVENT_REF);
      const t0 = ctx.currentTime + 0.12;
      const len = Math.min(3, Math.max(0.5, dur)) - 0.25;
      const n = Math.floor(len * 5.5);
      for (let i = 0; i < n; i++) {
        const env = Math.sin((Math.PI * (i + 0.5)) / n);
        const t = t0 + i / 5.5 + rand(-0.006, 0.006);
        noiseBurst(d, t, 'bandpass', rand(380, 560), 0.9, 0.04 * env, 0.006, 0.05);
        noiseBurst(d, t + 0.004, 'bandpass', rand(2200, 3200), 1.3, 0.018 * env, 0.003, 0.03);
        if (i % 2 === 0) tagJingle(pos, 0.2 + 0.25 * env);
      }
    },
    lap(pos: THREE.Vector3) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      // The tongue slapping the surface, and the little gulp of water it flicks up
      const d = at(pos, EVENT_REF);
      const t = ctx.currentTime + 0.005;
      noiseBurst(d, t, 'bandpass', rand(1300, 1900), 1.6, 0.05, 0.004, 0.035);
      noiseBurst(d, t + 0.035, 'bandpass', rand(520, 760), 5, 0.075, 0.008, 0.06);
      if (Math.random() < 0.12) tagJingle(pos, 0.15);
    },
    roll(pos: THREE.Vector3, dur: number) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      const d = at(pos, EVENT_REF);
      const t0 = ctx.currentTime + 0.25;
      const len = Math.min(8, Math.max(1, dur));
      for (let t = 0; t < len; t += rand(0.2, 0.42)) {
        noiseBurst(d, t0 + t, 'bandpass', rand(1500, 3400), 0.7, rand(0.018, 0.045), 0.06, rand(0.12, 0.26));
        if (Math.random() < 0.3) noiseBurst(d, t0 + t, 'lowpass', rand(180, 320), 0.8, 0.05, 0.03, 0.12);
      }
      // Snorting with pleasure
      for (const u of [rand(0.25, 0.4), rand(0.6, 0.8)]) {
        noiseBurst(d, t0 + u * len, 'bandpass', rand(500, 760), 2.2, 0.06, 0.02, 0.13);
        noiseBurst(d, t0 + u * len + 0.02, 'bandpass', 1900, 1.4, 0.025, 0.02, 0.1);
      }
      tagJingle(pos, 0.4);
    },
  };
  return api;
}
