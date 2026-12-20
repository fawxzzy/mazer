import { formatDailyTime, SHARE_CELL, SHARE_GRID_SIZE } from '../daily/dailyShare';

/**
 * Share result card (Zac's picks 2026-12-19: look C "Ring card", spot D "menu row plus the chip after every 10th
 * level"). Pure: no clock, no DOM, no storage. One model feeds both the share text and the picture, so they can never
 * disagree.
 *
 * Real values only: the level the player just cleared, the run time the game recorded for it, the accepted moves, the
 * board's true best route (par, the star planner's BFS) and the star count when star ratings are on. No name, no
 * account data, no maze walls. The picture (shareCardImage.ts) shows the level, time, moves, stars and the "Shortest
 * route" pill only; it does not draw the route. The share TEXT carries the route squeezed onto the same 7 x 7 emoji
 * grid the daily share text uses (the rough shape of the run, never the solution). `cells` feeds that text only.
 */
export const SHARE_SITE = 'mazer.fawxzzy.com';
export const SHARE_URL = `https://${SHARE_SITE}`;
/** The after-clear chip shows only after every Nth level (spot D); the menu row carries every other level. */
export const SHARE_CHIP_EVERY_LEVELS = 10;

export type ShareCell = 'empty' | 'visited' | 'start' | 'goal';

export interface SharePoint {
  readonly x: number;
  readonly y: number;
}

export interface LevelShareResult {
  /** The level that was cleared (1-based). */
  readonly level: number;
  /** The run time the game recorded for the clear (ms). */
  readonly timeMs: number;
  /** Accepted moves (a wall bump is not a move), the same count star ratings use. */
  readonly moves: number;
  /** The board's best route in moves, or null when it could not be planned (no "Shortest route" claim then). */
  readonly par: number | null;
  /** Star rating 1..3 when star ratings are on, else null (no stars on the card). */
  readonly stars: number | null;
  readonly width: number;
  readonly height: number;
  readonly start: SharePoint;
  readonly goal: SharePoint;
  /** Every tile the player stood on, start first. */
  readonly route: readonly SharePoint[];
}

/** A row of `total` dots, the last `lit` of them lit (today's dot is the right-most), with a short label under it. */
export interface ShareCardDots {
  readonly lit: number;
  readonly total: number;
  readonly label: string;
}

export interface ShareCardModel {
  /** "Level 13". */
  readonly title: string;
  readonly ringBig: string;
  readonly ringSmall: string;
  readonly timeText: string;
  readonly movesText: string;
  /** "Shortest route" only when the run matched the board's best route. */
  readonly badge: string | null;
  /** Gold ring when the run matched the best route; the energy green otherwise. */
  readonly gold: boolean;
  readonly stars: number | null;
  /** Share of the ring that is filled, 0..1 (absent = a full ring, the level card). The daily Place ring fills by the share of the field beaten. */
  readonly ringFill?: number;
  /** A row of dots under the time (the daily 7-day streak row); absent or null = none. Replaces the stars slot. */
  readonly dots?: ShareCardDots | null;
  /** The squeezed route, for the share text's emoji grid only (the picture does not draw it). */
  readonly cells: readonly (readonly ShareCell[])[];
  /** The text sent with (or, where pictures are dropped, instead of) the picture. Ends with the site address. */
  readonly text: string;
  /** Screen-reader text for the picture. */
  readonly alt: string;
}

/** True after clearing L10, L20, L30, ... (the chip's only appearances). */
export const shareChipShowsAfter = (clearedLevel: number): boolean => (
  Number.isInteger(clearedLevel) && clearedLevel > 0 && clearedLevel % SHARE_CHIP_EVERY_LEVELS === 0
);

const bucket = (value: number, size: number): number => (
  Math.min(SHARE_GRID_SIZE - 1, Math.max(0, Math.floor((value * SHARE_GRID_SIZE) / Math.max(1, size))))
);

/** Pure: the route squeezed onto the 7 x 7 share grid (x by the board width, y by its height; boards are not square). */
export const squeezeShareRoute = (
  width: number,
  height: number,
  start: SharePoint,
  goal: SharePoint,
  route: readonly SharePoint[]
): ShareCell[][] => {
  const cells: ShareCell[][] = Array.from({ length: SHARE_GRID_SIZE }, () => Array.from({ length: SHARE_GRID_SIZE }, () => 'empty' as ShareCell));
  for (const p of route) cells[bucket(p.y, height)]![bucket(p.x, width)] = 'visited';
  cells[bucket(start.y, height)]![bucket(start.x, width)] = 'start';
  cells[bucket(goal.y, height)]![bucket(goal.x, width)] = 'goal';
  return cells;
};

const EMOJI: Readonly<Record<ShareCell, string>> = Object.freeze({
  empty: SHARE_CELL.empty,
  goal: SHARE_CELL.goal,
  start: SHARE_CELL.start,
  visited: SHARE_CELL.visited
});

export const shareGridText = (cells: readonly (readonly ShareCell[])[]): string => (
  cells.map((row) => row.map((c) => EMOJI[c]).join('')).join('\n')
);

const clampStars = (stars: number | null): number | null => (
  typeof stars === 'number' && Number.isFinite(stars) ? Math.max(1, Math.min(3, Math.round(stars))) : null
);

/** Filled and empty stars, the glyphs the stars card uses. */
export const shareStarsGlyphs = (stars: number): string => `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;

export const buildLevelShareCard = (result: LevelShareResult): ShareCardModel => {
  const level = Math.max(1, Math.floor(result.level));
  const moves = Math.max(0, Math.floor(result.moves));
  const cells = squeezeShareRoute(result.width, result.height, result.start, result.goal, result.route);
  const shortest = result.par !== null && result.par > 0 && moves > 0 && moves <= result.par;
  const stars = clampStars(result.stars);
  const timeText = formatDailyTime(result.timeMs);
  const movesText = `${moves} ${moves === 1 ? 'move' : 'moves'}`;
  const stats = [timeText, movesText, shortest ? 'shortest route' : null, stars !== null ? shareStarsGlyphs(stars) : null]
    .filter((part): part is string => part !== null)
    .join(' · ');
  const title = `Level ${level}`;
  return {
    alt: `Mazer ${title}: ${timeText}, ${movesText}${shortest ? ', shortest route' : ''}${stars !== null ? `, ${stars} of 3 stars` : ''}`,
    badge: shortest ? 'Shortest route' : null,
    cells,
    gold: shortest,
    movesText,
    ringBig: String(level),
    ringSmall: 'LEVEL',
    stars,
    text: `Mazer · ${title}\n${stats}\n${shareGridText(cells)}\n${SHARE_URL}`,
    timeText,
    title
  };
};
