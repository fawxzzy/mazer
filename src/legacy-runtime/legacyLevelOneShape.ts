/**
 * Level 1 redo (lane "level1-redo", 2026-12-18; Zac: teach by PLAYING, few or no words). Lab flag `?level1=`.
 *
 * Today level 1 is one straight line plus a two-line text card ("Touch and drag anywhere to move. Reach the twin stars to
 * clear the maze."). Zac picked option C on the level 1 options page (2026-12-18): the corridor steps over once (two
 * turns) and the text card is replaced by a wordless ghost light (chevrons) that runs from the player towards the twin
 * stars until the player has walked a few tiles on their own (legacyLevelOneGuide.ts). No words, no wrong turn to take.
 *
 *   build default   `LEGACY_LEVEL_ONE_BUILD_DEFAULT` ('bend' since 2026-12-20: Zac's pick R4, option C is what level 1 is with no flag).
 *   ?level1=bend    option C for this load (the default now).
 *   ?level1=today   the old straight line and text card for this load (the way back; never stored).
 *
 * The compare-only lab values of the options page were removed with the pick (repo rule, see coinSpinFlag.ts):
 * `guide` (straight line + light) and `fork` (bend + a dead-end nub) now read as "no flag", i.e. the build default.
 * The flag is read on the PLAY profile only (the menu demo and the boot hold keep the straight corridor). Pure: no Phaser,
 * no DOM globals. Account rule: the guide's "seen" mark is the account-wide control-hint marker
 * (legacyControlHintAccountRecord.ts), so no device key is added; a Level Preview route keeps its in-memory sandbox.
 */

export const LEVEL_ONE_QUERY_PARAM = 'level1';

export type LegacyLevelOneVariant = 'today' | 'bend';
export type LegacyCorridorShape = 'straight' | 'bend';

export const LEGACY_LEVEL_ONE_VARIANTS: readonly LegacyLevelOneVariant[] = Object.freeze(['today', 'bend'] as const);

/** Zac's pick on the level 1 options page (2026-12-18): option C, the step-over with the wordless guide. */
export const LEGACY_LEVEL_ONE_PICKED_VARIANT: LegacyLevelOneVariant = 'bend';

/**
 * The build default: what level 1 is with no flag. Flipped to the picked variant on 2026-12-20 (Zac's pick R4, with a Mail
 * release message). A literal type, so changing it stays a deliberate one-line source change, never a side effect.
 * Only level 1 itself changes: a player past level 1 never meets the corridor again, and the guide shares the text hint's
 * account-wide seen marker, so nobody who already saw the old hint gets the light.
 */
export const LEGACY_LEVEL_ONE_BUILD_DEFAULT = 'bend' as const;

const toSearchParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

/**
 * The variant for this load: `?level1=bend` or `?level1=today` win; no flag or anything else (including the removed
 * `guide` / `fork`) is the build default. Never throws.
 */
export const resolveLegacyLevelOneVariant = (
  search?: string | URLSearchParams | null,
  buildDefault: LegacyLevelOneVariant = LEGACY_LEVEL_ONE_BUILD_DEFAULT
): LegacyLevelOneVariant => {
  const raw = toSearchParams(search).get(LEVEL_ONE_QUERY_PARAM)?.trim().toLowerCase();
  return raw === 'bend' || raw === 'today' ? raw : buildDefault;
};

/** The corridor shape a variant draws. `today` keeps the straight line. */
export const resolveLegacyLevelOneShape = (variant: LegacyLevelOneVariant): LegacyCorridorShape => (
  variant === 'bend' ? 'bend' : 'straight'
);

/** True when the wordless guide replaces the text card. */
export const isLegacyLevelOneWordless = (variant: LegacyLevelOneVariant): boolean => variant !== 'today';

/**
 * Applies the variant to a generation profile: only a corridor (level 1) profile is touched, and only when the bend is
 * asked for. Any other profile is returned as the same object.
 */
export const applyLegacyLevelOneShape = <T extends { readonly layout?: string | undefined }>(
  profile: T,
  search?: string | URLSearchParams | null,
  buildDefault: LegacyLevelOneVariant = LEGACY_LEVEL_ONE_BUILD_DEFAULT
): T | (T & { corridorShape: 'bend' }) => {
  if (profile.layout !== 'corridor') return profile;
  const shape = resolveLegacyLevelOneShape(resolveLegacyLevelOneVariant(search, buildDefault));
  return shape === 'bend' ? { ...profile, corridorShape: 'bend' as const } : profile;
};

export interface LegacyCorridorCell { readonly x: number; readonly y: number }

export interface LegacyCorridorShapeCells {
  /** The route, start first, goal last (every step is one cell, no repeats). The corridor is exactly these cells. */
  readonly route: readonly LegacyCorridorCell[];
}

/** Cells of the cross-axis step: how far the line steps over, in tiles. */
export const resolveLegacyCorridorStepOver = (cross: number): number => Math.max(2, Math.min(5, Math.floor(cross / 4)));

/**
 * Pure: the route cells for a shape on a width x height board. The route runs along the longer axis (square =
 * horizontal, like the straight corridor), one tile in from each border, so the all-wall border ring stays and the
 * corridor never touches an edge. `bend`: run to ~40% of the length, step over by `resolveLegacyCorridorStepOver` tiles
 * towards the lower-index side of the cross axis (the HUD sits at the top right), then run to the end. A board too small
 * for the bend falls back to the straight line.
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
    return { route };
  };

  const step = resolveLegacyCorridorStepOver(cross);
  const turnAt = Math.round(length * 0.4);
  const side = centre - step;
  const roomForShape = shape === 'bend'
    && side >= 1
    && turnAt >= 4
    && turnAt <= last - 4;
  if (!roomForShape) return straight();

  const route: LegacyCorridorCell[] = [];
  for (let u = first; u <= turnAt; u += 1) route.push(toCell(u, centre));
  for (let v = centre - 1; v >= side; v -= 1) route.push(toCell(turnAt, v));
  for (let u = turnAt + 1; u <= last; u += 1) route.push(toCell(u, side));
  return { route };
};
