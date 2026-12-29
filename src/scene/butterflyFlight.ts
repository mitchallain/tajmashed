// How the butterflies fly (butterflies.ts draws them): they come in over the side of the yard on a
// sunny afternoon, flutter from place to place over the front lawn, settle now and then on a fallen
// camellia or the liriope, and leave after a while, or at once when the light goes or it rains.
// They keep off the pup and the ball. Pure; see tests/butterflies.test.ts.

import { SHED } from './dimensions.ts';
import { clamp, lerp, smoothstep, wrapAngle } from './mathUtil.ts';
import { FALLEN_BLOOMS, getSniffSpots, VISIBLE_YARD_BOUNDS } from './yard.ts';
import type { Season } from './season.ts';

export type Species = 'sulphur' | 'fritillary' | 'swallowtail';

/**
 * Who is about, one per slot. On a warm winter afternoon in South Louisiana that's a lone cloudless
 * sulphur; gulf fritillaries come through in fall, tiger swallowtails fly in spring.
 */
export const CAST: Readonly<Record<Season, readonly Species[]>> = {
  winter: ['sulphur'],
  spring: ['swallowtail', 'sulphur', 'sulphur'],
  fall: ['fritillary', 'sulphur', 'fritillary'],
};
export const SLOTS = 3;

interface Style {
  /** Cruising speed (m/s). */
  speed: number;
  /** Wingbeats per second. */
  beat: number;
  /** Share of the time spent gliding on held wings. */
  glide: number;
  /** Opens its wings to the sun while it sits (sulphurs keep them shut). */
  basks: boolean;
}
const STYLE: Readonly<Record<Species, Style>> = {
  sulphur: { speed: 1.35, beat: 8.5, glide: 0.05, basks: false },
  fritillary: { speed: 1.25, beat: 7.5, glide: 0.3, basks: true },
  swallowtail: { speed: 1.05, beat: 5, glide: 0.35, basks: true },
};

/** Something to keep away from: the pup, the ball. */
export interface Threat {
  x: number;
  z: number;
  /** How near is too near (m). */
  r: number;
}

export interface FlightConditions {
  /** 0..1: how sunny and dry it is. They fly above 0.5. */
  sunny: number;
  season: Season;
  threats: readonly Threat[];
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Perch extends Vec3 {
  bloom: boolean;
}

export interface Flyer {
  species: Species;
  state: 'away' | 'fly' | 'perch' | 'leave';
  /** Where it is drawn (the flight path plus the bobbing). */
  readonly at: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  /** Angle of the wings above flat (rad): about 1.5 is shut over its back. */
  wing: number;
  /** 0..1, shrinks to nothing at the far ends of its way in and out. */
  scale: number;
}

interface Pilot extends Flyer {
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly goal: Vec3;
  perch: Perch | null;
  /** 1 flying free, 0 sitting: how much it bobs and wanders. */
  air: number;
  /** Seconds left in this state (away: until it comes, perch: until it takes off). */
  wait: number;
  /** Seconds before it has had enough of this yard. */
  stay: number;
  /** Hops to go before it looks for a perch. */
  hops: number;
  /** Gives up on a goal it can't get to. */
  patience: number;
  beat: number;
  /** Seconds of gliding left (0 or less: flapping). */
  glide: number;
  clock: number;
  seed: number;
}

/** Length of the average glide. */
const GLIDE_SECONDS = 0.45;
/** Lowest it flies over the lawn (m). */
const MIN_Y = 0.22;
/** Off to the side, where they come from and go to. */
const FAR_X = 11.5;

/** On top of the liriope, on the side away from the doors: leaves with none above them (read off the plants environment.ts builds). */
const LIRIOPE_PERCHES: readonly Perch[] = [
  { x: -3.279, y: 0.47, z: 2.227, bloom: false },
  { x: -2.974, y: 0.42, z: 2.363, bloom: false },
];
/** How high it sits on a fallen camellia (their tops are 5 to 7 cm up). */
export const BLOOM_Y = 0.062;

/** How near the shed's front they may come: clear of the steps and the doors' swing, but up to the liriope beside it. */
export function flightMinZ(x: number): number {
  const front = SHED.halfD + 1.2;
  return lerp(SHED.halfD - 0.2, front, smoothstep(-3.0, -2.2, x));
}

/** The places to settle at the moment (the blooms are gone in fall). */
export function perches(): Perch[] {
  const there = getSniffSpots();
  const blooms = FALLEN_BLOOMS.filter((b) => b.x > VISIBLE_YARD_BOUNDS.minX && there.includes(b));
  return [...LIRIOPE_PERCHES, ...blooms.map((b) => ({ x: b.x, y: BLOOM_Y, z: b.z, bloom: true }))];
}

const clearOf = (p: { x: number; z: number }, threats: readonly Threat[], margin = 1): boolean =>
  threats.every((t) => Math.hypot(p.x - t.x, p.z - t.z) > t.r * margin);

export interface ButterflyFlight {
  readonly flyers: readonly Flyer[];
  update(dt: number, now: FlightConditions): void;
  /** Bring in the ones that are away now. */
  summon(): void;
}

export function createButterflyFlight(rng: () => number): ButterflyFlight {
  const between = (a: number, b: number): number => a + rng() * (b - a);

  const pilots: Pilot[] = Array.from({ length: SLOTS }, (_, i) => ({
    species: 'sulphur',
    state: 'away',
    at: { x: 0, y: -10, z: 0 },
    pos: { x: 0, y: -10, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    goal: { x: 0, y: 1, z: 5 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    wing: 0,
    scale: 0,
    perch: null,
    air: 1,
    wait: 3 + i * 9 + rng() * 4,
    stay: 0,
    hops: 0,
    patience: 0,
    beat: rng() * 6.28,
    glide: -1,
    clock: rng() * 100,
    seed: rng() * 6.28,
  }));

  /** A new place to flutter to, or (once it has been about a bit) somewhere to settle. */
  const pickGoal = (p: Pilot, threats: readonly Threat[]): void => {
    p.perch = null;
    p.patience = 9;
    if (p.hops-- <= 0) {
      const free = perches().filter((s) => clearOf(s, threats, 1.5) && !pilots.some((o) => o !== p && o.perch?.x === s.x && o.perch.z === s.z));
      if (free.length > 0) {
        // One of the nearer ones
        free.sort((a, b) => Math.hypot(a.x - p.pos.x, a.z - p.pos.z) - Math.hypot(b.x - p.pos.x, b.z - p.pos.z));
        p.perch = free[Math.floor(rng() * Math.min(4, free.length))];
        Object.assign(p.goal, { x: p.perch.x, y: p.perch.y, z: p.perch.z });
        return;
      }
    }
    const b = VISIBLE_YARD_BOUNDS;
    for (let tries = 0; tries < 8; tries++) {
      // Short hops, so the path keeps turning
      const a = rng() * Math.PI * 2;
      const d = between(1, 2.8);
      p.goal.x = clamp(p.pos.x + Math.cos(a) * d, b.minX, b.maxX);
      p.goal.z = clamp(p.pos.z + Math.sin(a) * d, flightMinZ(p.goal.x) + 0.2, b.maxZ - 1);
      p.goal.y = MIN_Y + 0.1 + Math.pow(rng(), 1.6) * 1.2;
      if (clearOf(p.goal, threats, 1.3) && Math.hypot(p.goal.x - p.pos.x, p.goal.z - p.pos.z) > 0.7) return;
    }
  };

  const takeOff = (p: Pilot, threats: readonly Threat[]): void => {
    p.state = 'fly';
    p.hops = 3 + Math.floor(rng() * 5);
    p.vel.y = 0.9;
    pickGoal(p, threats);
  };

  const arrive = (p: Pilot, species: Species): void => {
    const side = rng() < 0.5 ? -1 : 1;
    p.species = species;
    p.state = 'fly';
    Object.assign(p.pos, { x: side * FAR_X, y: between(2, 3.4), z: between(4, 7.5) });
    Object.assign(p.vel, { x: -side, y: 0, z: 0 });
    p.yaw = Math.atan2(p.vel.x, p.vel.z);
    p.air = 1;
    p.stay = between(80, 170);
    p.hops = 2 + Math.floor(rng() * 3);
    p.perch = null;
    p.patience = 20;
    Object.assign(p.goal, { x: side * between(1, 3), y: between(0.7, 1.3), z: between(3.6, 5.5) });
  };

  const leave = (p: Pilot): void => {
    p.state = 'leave';
    p.perch = null;
    const side = p.pos.x < 0 ? -1 : 1;
    Object.assign(p.goal, { x: side * (FAR_X + 1), y: between(2.6, 4), z: clamp(p.pos.z + between(-0.5, 2), 4, 9) });
  };

  const fly = (p: Pilot, dt: number, threats: readonly Threat[]): void => {
    const style = STYLE[p.species];
    const { pos, vel, goal } = p;
    const leaving = p.state === 'leave';
    const dx = goal.x - pos.x;
    const dz = goal.z - pos.z;
    // (down onto a perch from above, not skimming through the grass)
    const dy = goal.y + (p.perch ? Math.min(0.45, Math.hypot(dx, dz) * 0.7) : 0) - pos.y;
    const dist = Math.hypot(dx, dy, dz);
    p.patience -= dt;
    p.air += ((p.perch ? smoothstep(0.02, 0.7, dist) : 1) - p.air) * (1 - Math.exp(-5 * dt));

    // Straight for the goal, slowing down to settle, but never holding a line: it veers and bobs
    const speed = style.speed * (leaving ? 1.7 : 1) * (p.perch ? clamp(dist / 0.7, 0.12, 1) : 1);
    const t = p.clock;
    const veer = p.air * (1.05 * Math.sin(t * 2.3 + p.seed) + 0.7 * Math.sin(t * 5.1 + p.seed * 2.7));
    const flat = Math.hypot(dx, dz);
    const heading = Math.atan2(dx, dz) + veer * smoothstep(0.1, 1, flat);
    const along = dist > 1e-4 ? flat / dist : 0;
    let wantX = Math.sin(heading) * speed * along;
    let wantZ = Math.cos(heading) * speed * along;
    let wantY = dist > 1e-4 ? (dy / dist) * speed + p.air * 0.35 * Math.sin(t * 3.7 + p.seed * 1.9) : 0;
    for (const o of threats) {
      const ox = pos.x - o.x;
      const oz = pos.z - o.z;
      const d = Math.hypot(ox, oz);
      const near = smoothstep(o.r * 1.4, o.r * 0.6, d) * smoothstep(1.5, 0.9, pos.y);
      if (near <= 0) continue;
      wantX += (ox / Math.max(d, 0.05)) * near * 2;
      wantZ += (oz / Math.max(d, 0.05)) * near * 2;
      wantY += near * 1.4;
    }
    const a = 1 - Math.exp(-(4 + 5 * (1 - p.air)) * dt);
    vel.x += (wantX - vel.x) * a;
    vel.y += (wantY - vel.y) * a;
    vel.z += (wantZ - vel.z) * a;
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    if (Math.abs(pos.x) < VISIBLE_YARD_BOUNDS.maxX + 1) pos.z = Math.max(pos.z, flightMinZ(pos.x));
    if (!p.perch) pos.y += Math.max(0, MIN_Y - pos.y) * (1 - Math.exp(-6 * dt));
    pos.y = Math.max(pos.y, BLOOM_Y);

    if (p.perch && dist < 0.02) {
      p.state = 'perch';
      Object.assign(pos, { x: p.perch.x, y: p.perch.y, z: p.perch.z });
      Object.assign(vel, { x: 0, y: 0, z: 0 });
      p.wait = between(5, 15);
    } else if (leaving) {
      if (Math.abs(pos.x) > FAR_X) {
        p.state = 'away';
        p.wait = between(15, 50);
      }
    } else if (p.stay <= 0) leave(p);
    else if ((!p.perch && dist < 0.4) || p.patience <= 0 || (p.perch && !clearOf(p.perch, threats, 1.2))) pickGoal(p, threats);
  };

  /** Turn, bank and beat the wings to match what it's doing. */
  const pose = (p: Pilot, dt: number): void => {
    const style = STYLE[p.species];
    const sitting = p.state === 'perch';
    const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
    const sp = Math.hypot(p.vel.x, p.vel.z);
    let turn = 0;
    if (!sitting && sp > 0.15) {
      turn = wrapAngle(Math.atan2(p.vel.x, p.vel.z) - p.yaw);
      p.yaw = wrapAngle(p.yaw + turn * ease(7));
    }
    p.roll += (clamp(-turn * 0.7, -0.6, 0.6) * p.air - p.roll) * ease(8);
    p.pitch += ((sitting ? 0.12 : 0.3 + clamp(p.vel.y * 0.25, -0.25, 0.4)) - p.pitch) * ease(6);

    let want: number;
    let rate: number;
    if (sitting) {
      // Shut over its back; the baskers open and shut them slowly
      const open = style.basks ? smoothstep(-0.2, 0.9, Math.sin(p.clock * 1.5 + p.seed)) : 0;
      want = lerp(1.48, 0.35, open);
      rate = 7;
    } else {
      p.glide -= dt;
      if (p.glide <= 0 && rng() < (dt / GLIDE_SECONDS) * (style.glide / (1 - style.glide))) p.glide = GLIDE_SECONDS * between(0.5, 1.5);
      const gliding = p.glide > 0 && p.air > 0.9 && p.vel.y < 0.4;
      // Harder on the way up
      p.beat += dt * Math.PI * 2 * style.beat * (1 + clamp(p.vel.y * 0.25, -0.15, 0.3));
      want = gliding ? 0.22 : 0.42 + 0.95 * Math.sin(p.beat);
      rate = gliding ? 14 : 60;
    }
    p.wing += (want - p.wing) * ease(rate);

    // The body rises on each downstroke, and the whole path bounces
    const bob = sitting ? 0 : p.air * clamp((p.pos.y - BLOOM_Y) / 0.06, 0, 1) * (0.045 * Math.sin(p.clock * 8.3 + p.seed) - 0.012 * Math.sin(p.beat));
    p.at.x = p.pos.x;
    p.at.y = p.pos.y + bob;
    p.at.z = p.pos.z;
    p.scale = p.state === 'away' ? 0 : 1 - smoothstep(FAR_X - 2, FAR_X, Math.abs(p.pos.x));
  };

  return {
    flyers: pilots,
    summon() {
      for (const p of pilots) if (p.state === 'away') p.wait = 0;
    },
    update(dt, now) {
      if (!(dt > 0)) return;
      const cast = CAST[now.season];
      pilots.forEach((p, i) => {
        p.clock += dt;
        const species = cast[i] as Species | undefined;
        const welcome = now.sunny > 0.5 && species !== undefined;
        if (p.state === 'away') {
          if (welcome && (p.wait -= dt) <= 0) arrive(p, species);
          else return;
        }
        p.stay -= dt;
        if (p.state !== 'leave' && (!welcome || species !== p.species)) leave(p);
        if (p.state === 'perch') {
          p.wait -= dt;
          // (the bloom it sits on goes too when the season turns to fall)
          const gone = p.perch?.bloom && now.season === 'fall';
          if (p.wait <= 0 || gone || !clearOf(p.pos, now.threats)) takeOff(p, now.threats);
        }
        if (p.state !== 'perch') fly(p, dt, now.threats);
        pose(p, dt);
      });
    },
  };
}
