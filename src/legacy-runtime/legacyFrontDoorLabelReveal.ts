/**
 * TAP TO PLAY letter drop-out fix (Zac 2026-12-19, design batch B).
 *
 * Root cause: the front-door label (TAP TO PLAY, drawLegacyMenuFrontDoorGlyphButton) read its reveal from the shared
 * menu lifecycle progress (resolveLegacyMenuPathTitleProgress), which follows the menu DEMO BOARD's static draw. Every
 * demo maze cycle deconstructs the board (tiles count down to 0) and rebuilds it, so the label lost its letters piece by
 * piece about once per demo run while it was still the thing to tap.
 *
 * Rule: the label builds in with the board on entry to the menu, and once it has been fully shown it stays fully shown
 * until the scene leaves the menu (play, or any other mode). Re-entering the menu plays the entrance build again.
 * The MAZER wordmark keeps the shared deconstruct on purpose (it is part of the demo board's look).
 * Pure: no Phaser, DOM or clock.
 */

export interface FrontDoorLabelRevealInput {
  /** The shared lifecycle reveal 0..1 this frame (follows the demo board). */
  readonly rawProgress: number;
  /** Whether the label has already reached full reveal during this menu visit. */
  readonly latched: boolean;
}

export interface FrontDoorLabelReveal {
  /** Reveal to draw the label at. */
  readonly progress: number;
  /** Latch state to keep for the next frame. */
  readonly latched: boolean;
}

/**
 * Smaller, raised TAP TO PLAY on phone widths (same spec): the label draws at 3/4 of the cell that fits its box, never
 * under 3 px (the smallest cell the tile glyphs stay readable at), and sits this far above the old Start spot.
 */
export const LEGACY_PHONE_PLAY_LABEL_CELL_SCALE = 0.75;
export const LEGACY_PHONE_PLAY_LABEL_MIN_CELL_PX = 3;
/** Was 14 (MAZER-UI-050); raised so the label sits clear of the bottom edge and closer to the board. */
export const LEGACY_PHONE_PLAY_LABEL_RISE_PX = 56;

/** Pure: the phone play label's glyph cell from the cell that fits its box. */
export const resolvePhonePlayLabelCell = (fittedCell: number): number => {
  const fitted = Number.isFinite(fittedCell) ? Math.floor(fittedCell) : LEGACY_PHONE_PLAY_LABEL_MIN_CELL_PX;
  const scaled = Math.round(fitted * LEGACY_PHONE_PLAY_LABEL_CELL_SCALE);
  return Math.max(Math.min(fitted, LEGACY_PHONE_PLAY_LABEL_MIN_CELL_PX), Math.min(fitted, scaled));
};

/** Pure: the label's reveal for this frame plus the latch to carry forward. Reset the latch when the scene leaves the menu. */
export const resolveFrontDoorLabelReveal = (input: FrontDoorLabelRevealInput): FrontDoorLabelReveal => {
  const raw = Number.isFinite(input.rawProgress) ? Math.min(1, Math.max(0, input.rawProgress)) : 0;
  if (input.latched || raw >= 1) {
    return { progress: 1, latched: true };
  }
  return { progress: raw, latched: false };
};
