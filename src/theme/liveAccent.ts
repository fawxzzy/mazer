/**
 * Live accent seam (coinshop-20270101). The canvas copies the teal token (`semantic.info`, 0x6BE8E1) into module constants
 * at import, so an accent the player picks after sign-in cannot reach them by itself. Every canvas site that draws the
 * accent passes its colour through `liveAccent` (or `liveAccentCss` / `liveAccentRgb`) at DRAW time instead.
 *
 * Only the token's own teal is remapped; any other colour passes through untouched. With no accent chosen (the default
 * Teal) the override is null and every function returns its input unchanged, so the default look is pixel-identical.
 * The shop's looks module is the only writer (`setLiveAccent`). Colours stay out of this file except the token's value.
 */
import { designTokens } from './tokens';

/** The design token's own teal, as a number: the one colour the seam remaps. */
export const TOKEN_ACCENT_NUMBER = parseInt(designTokens.color['semantic.info'].slice(1), 16);

let override: number | null = null;

/** Sets the chosen accent (0xRRGGBB), or null for the default teal. Invalid input reads as null. */
export const setLiveAccent = (colour: number | null): void => {
  override = typeof colour === 'number' && Number.isFinite(colour) && colour !== TOKEN_ACCENT_NUMBER ? Math.trunc(colour) % 16777216 : null;
};

export const getLiveAccent = (): number | null => override;

/** Canvas colour at draw time: the token teal becomes the chosen accent; everything else is returned as given. */
export const liveAccent = (colour: number): number => (override !== null && colour === TOKEN_ACCENT_NUMBER ? override : colour);

/** The accent as `r, g, b` for canvas gradients; `fallback` is the default teal's own triple. */
export const liveAccentRgb = (fallback: string): string => (
  override === null ? fallback : `${(override >> 16) & 255}, ${(override >> 8) & 255}, ${override & 255}`
);
