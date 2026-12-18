/**
 * Level 1 redo: the pure rules of the wordless guide (presenter: src/render/legacyLevelOneGuide.ts; flag and shapes:
 * legacyLevelOneShape.ts). No Phaser, no DOM.
 *
 * What the player sees: a ghost light that runs along the route ahead of the player, a few tiles at a time, again and
 * again, until the player has walked `LEGACY_LEVEL_ONE_GUIDE_SEEN_STEPS` tiles along the route on their own. Walking is
 * the lesson, so that is the moment the guide is "seen": the account marker is written then, never earlier.
 */

export interface LegacyLevelOneGuideCell { readonly x: number; readonly y: number }

/** Route tiles the player must walk before the guide counts as learned and fades for good. */
export const LEGACY_LEVEL_ONE_GUIDE_SEEN_STEPS = 4;
/** How many route tiles ahead of the player carry the ghost light. */
export const LEGACY_LEVEL_ONE_GUIDE_AHEAD = 8;
/** One sweep of the light: each dot lights this much after the one before it, and the sweep repeats every period. */
export const LEGACY_LEVEL_ONE_GUIDE_STAGGER_MS = 120;
export const LEGACY_LEVEL_ONE_GUIDE_PERIOD_MS = 2200;
export const LEGACY_LEVEL_ONE_GUIDE_FADE_MS = 400;

/** Index of `cell` in `route`, or -1 when the player is off the route (no player yet, or a cell the route does not hold). */
export const resolveLegacyLevelOneGuideIndex = (
  route: readonly LegacyLevelOneGuideCell[],
  cell: LegacyLevelOneGuideCell | null | undefined
): number => {
  if (!cell) return -1;
  return route.findIndex((tile) => tile.x === cell.x && tile.y === cell.y);
};

/**
 * The cells that carry the light: the `ahead` route tiles after the player, nearest first (the goal tile included when it
 * is that near). Empty off the route, so the light never points the wrong way.
 */
export const resolveLegacyLevelOneGuideCells = (
  route: readonly LegacyLevelOneGuideCell[],
  playerIndex: number,
  ahead: number = LEGACY_LEVEL_ONE_GUIDE_AHEAD
): LegacyLevelOneGuideCell[] => {
  if (playerIndex < 0 || playerIndex >= route.length) return [];
  return route.slice(playerIndex + 1, playerIndex + 1 + Math.max(0, ahead));
};

/** True once the player has walked far enough along the route to have learned to move. */
export const hasLegacyLevelOneGuideBeenLearned = (
  routeIndex: number,
  steps: number = LEGACY_LEVEL_ONE_GUIDE_SEEN_STEPS
): boolean => routeIndex >= steps;

/** Per-dot animation delay: the light travels away from the player along the route. */
export const resolveLegacyLevelOneGuideDelayMs = (dotIndex: number): number => (
  Math.max(0, dotIndex) * LEGACY_LEVEL_ONE_GUIDE_STAGGER_MS
);
