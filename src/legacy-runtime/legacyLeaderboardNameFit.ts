/**
 * Name fit for the Leaderboard rows (layout C lane, Zac 2026-12-19): a name that is wider than its column even at the
 * minimum font ends in "…" so it can never run into the score. Pure: the caller supplies the measuring function
 * (Phaser text width in the scene, a fixed per-glyph width in tests).
 */
export const LEGACY_LEADERBOARD_ELLIPSIS = '\u2026';

/**
 * Returns `text` when `measure(text) <= maxWidth`, else the longest prefix (trailing spaces dropped) plus "…" that fits.
 * The result is never empty: a column too narrow for even one glyph still returns "…".
 */
export const fitLegacyLeaderboardEllipsis = (
  text: string,
  measure: (candidate: string) => number,
  maxWidth: number
): string => {
  if (measure(text) <= maxWidth) {
    return text;
  }
  let low = 0;
  let high = text.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(`${text.slice(0, mid).trimEnd()}${LEGACY_LEADERBOARD_ELLIPSIS}`) <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${text.slice(0, low).trimEnd()}${LEGACY_LEADERBOARD_ELLIPSIS}`;
};
