// The time of year. Winter is the photo (IMG_3781) and the default; spring and fall recolour the
// lawn and the trees through shared uniforms (ENV_UNIFORMS.uSeason), so nothing recompiles.
export const SEASONS = ['winter', 'spring', 'fall'] as const;
export type Season = (typeof SEASONS)[number];

/** Seconds to change over. */
const CHANGE_SECONDS = 4;

export const isSeason = (v: unknown): v is Season => SEASONS.includes(v as Season);

/** The one after `s`, round the year (there's no summer). */
export const nextSeason = (s: Season): Season => SEASONS[(SEASONS.indexOf(s) + 1) % SEASONS.length];

export interface SeasonState {
  readonly season: Season;
  /** Eased amounts 0..1; both 0 = winter. */
  readonly spring: number;
  readonly fall: number;
  set(season: Season, instant?: boolean): void;
  update(dt: number): void;
}

export function createSeasonState(): SeasonState {
  let season: Season = 'winter';
  let spring = 0;
  let fall = 0;
  const step = (v: number, to: number, max: number): number => v + Math.min(max, Math.max(-max, to - v));
  return {
    get season() {
      return season;
    },
    get spring() {
      return spring;
    },
    get fall() {
      return fall;
    },
    set(next, instant = false) {
      season = next;
      if (instant) this.update(CHANGE_SECONDS);
    },
    update(dt) {
      const max = dt / CHANGE_SECONDS;
      spring = step(spring, season === 'spring' ? 1 : 0, max);
      fall = step(fall, season === 'fall' ? 1 : 0, max);
    },
  };
}
