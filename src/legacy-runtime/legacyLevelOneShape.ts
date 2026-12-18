/**
 * Level 1 redo (lane "level1-redo", 2026-12-18; Zac: teach by PLAYING, few or no words). Lab flag `?level1=`.
 *
 * Today level 1 is one straight line plus a two-line text card ("Touch and drag anywhere to move. Reach the twin stars to
 * clear the maze."). The redo keeps the idea (a corridor, no choices at first) but lets the board itself teach:
 *
 *   ?level1=guide   the same straight line; no words. A ghost light runs from the player towards the twin stars until
 *                   the player has walked a few tiles on their own (legacyLevelOneGuide.ts).
 *   ?level1=bend    the ghost light, and the line steps over once (two turns): the player learns that the way can bend.
 *   ?level1=fork    the ghost light, one step over, and one short dead-end nub off the first run: the player learns that
 *                   a wrong turn is harmless, and that the stars are where the way goes on.
 *
 * Nothing here is on by default: no flag means the straight line and the text card exactly as before. The flag is read on
 * the PLAY profile only (the menu demo and the boot hold keep the straight corridor). Pure: no Phaser, no DOM globals.
 * Account rule: the guide's "seen" mark is the account-wide control-hint marker (legacyControlHintAccountRecord.ts), so no
 * device key is added; a Level Preview route keeps its in-memory sandbox.
 */

export const LEVEL_ONE_QUERY_PARAM = 'level1';

export type LegacyLevelOneVariant = 'today' | 'guide' | 'bend' | 'fork';
export type LegacyCorridorShape = 'straight' | 'bend' | 'fork';

export const LEGACY_LEVEL_ONE_VARIANTS: readonly LegacyLevelOneVariant[] = Object.freeze(['today', 'guide', 'bend', 'fork'] as const);

const toSearchParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

/** The variant a URL asks for. Anything unknown (or no flag) is `today`. Never throws. */
export const resolveLegacyLevelOneVariant = (search?: string | URLSearchParams | null): LegacyLevelOneVariant => {
  const raw = toSearchParams(search).get(LEVEL_ONE_QUERY_PARAM)?.trim().toLowerCase();
  return raw === 'guide' || raw === 'bend' || raw === 'fork' ? raw : 'today';
};

/** The corridor shape a variant draws. `today` and `guide` keep the straight line. */
export const resolveLegacyLevelOneShape = (variant: LegacyLevelOneVariant): LegacyCorridorShape => (
  variant === 'bend' ? 'bend' : variant === 'fork' ? 'fork' : 'straight'
);

/** True when the wordless guide replaces the text card. */
export const isLegacyLevelOneWordless = (variant: LegacyLevelOneVariant): boolean => variant !== 'today';

/**
 * Applies the flag to a generation profile: only a corridor (level 1) profile is touched, and only when a shape other
 * than the straight line is asked for. Any other profile is returned as the same object.
 */
export const applyLegacyLevelOneShape = <T extends { readonly layout?: string | undefined }>(
  profile: T,
  search?: string | URLSearchParams | null
): T | (T & { corridorShape: LegacyCorridorShape }) => {
  if (profile.layout !== 'corridor') return profile;
  const shape = resolveLegacyLevelOneShape(resolveLegacyLevelOneVariant(search));
  return shape === 'straight' ? profile : { ...profile, corridorShape: shape };
};

export interface LegacyCorridorCell { readonly x: number; readonly y: number }

export interface LegacyCorridorShapeCells {
  /** The route, start first, goal last (every step is one cell, no repeats). */
  readonly route: readonly LegacyCorridorCell[];
  /** Dead-end nub cells off the route (empty unless `fork`), nearest the route first. */
  readonly nub: readonly LegacyCorridorCell[];
}

/** Cells of the cross-axis step: how far the line steps over, in tiles. */
export const resolveLegacyCorridorStepOver = (cross: number): number => Math.max(2, Math.min(5, Math.floor(cross / 4)));
/** The nub's length in tiles (never shorter than 2: no one-tile stubs, MAZER-GEN-006). */
export const LEGACY_CORRIDOR_NUB_LENGTH = 3;

/**
 * Pure: the route and nub cells for a shape on a width x height board. The route runs along the longer axis (square =
 * horizontal, like the straight corridor), one tile in from each border, so the all-wall border ring stays and the
 * corridor never touches an edge. `bend`: run to ~40% of the length, step over by `resolveLegacyCorridorStepOver` tiles
 * towards the lower-index side of the cross axis (the HUD sits at the top right), then run to the end. `fork`: the same
 * plus a nub of `LEGACY_CORRIDOR_NUB_LENGTH` tiles off the first run on the other side. A board too small for the shape
 * falls back to the straight line.
 */
export const resolveLegacyCorridorShapeCells = (
  width: number,
  height: number,
  shape: LegacyCorridorShape
): LegacyCorridorShapeCells => {
  const horizontal = height <= width;
  const length = horizontal ? width : height;
  const cross = horizontal ? height : width;
  const centre = Math.floor(cross / 2);
  const toCell = (u: number, v: number): LegacyCorridorCell => (horizontal ? { x: u, y: v } : { x: v, y: u });
  const first = 1;
  const last = length - 2;

  const straight = (): LegacyCorridorShapeCells => {
    const route: LegacyCorridorCell[] = [];
    for (let u = first; u <= last; u += 1) route.push(toCell(u, centre));
    return { route, nub: [] };
  };

  const step = resolveLegacyCorridorStepOver(cross);
  const turnAt = Math.round(length * 0.4);
  const side = centre - step;
  const roomForShape = shape !== 'straight'
    && side >= 1
    && turnAt >= 4
    && turnAt <= last - 4;
  if (!roomForShape) return straight();

  const route: LegacyCorridorCell[] = [];
  for (let u = first; u <= turnAt; u += 1) route.push(toCell(u, centre));
  for (let v = centre - 1; v >= side; v -= 1) route.push(toCell(turnAt, v));
  for (let u = turnAt + 1; u <= last; u += 1) route.push(toCell(u, side));

  const nub: LegacyCorridorCell[] = [];
  if (shape === 'fork') {
    const nubAt = Math.max(first + 2, Math.round(turnAt * 0.5));
    const room = (cross - 2) - centre;
    const nubLength = Math.min(LEGACY_CORRIDOR_NUB_LENGTH, room);
    if (nubLength >= 2) {
      for (let k = 1; k <= nubLength; k += 1) nub.push(toCell(nubAt, centre + k));
    }
  }
  return { route, nub };
};
