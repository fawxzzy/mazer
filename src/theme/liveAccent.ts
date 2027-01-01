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
  const next = typeof colour === 'number' && Number.isFinite(colour) && colour !== TOKEN_ACCENT_NUMBER ? Math.trunc(colour) % 16777216 : null;
  if (next === override) return;
  override = next;
  for (const listener of [...listeners]) { try { listener(override ?? TOKEN_ACCENT_NUMBER); } catch { /* a bad listener never blocks the change */ } }
};

export const getLiveAccent = (): number | null => override;

/** Canvas colour at draw time: the token teal becomes the chosen accent; everything else is returned as given. */
export const liveAccent = (colour: number): number => (override !== null && colour === TOKEN_ACCENT_NUMBER ? override : colour);

/** The accent as `r, g, b` for canvas gradients; `fallback` is the default teal's own triple. */
export const liveAccentRgb = (fallback: string): string => (
  override === null ? fallback : `${(override >> 16) & 255}, ${(override >> 8) & 255}, ${override & 255}`
);

// ---- The one accent API (coinshop-20270101 accent map foundation) ------------------------------------------------------
// Every surface that draws the accent reads it from here: DOM/CSS keeps reading the CSS variable (the shop sets it), canvas
// reads these at draw time. A texture that bakes the colour includes `accentKey()` in its cache key, so a change makes a new
// texture instead of a stale one (the default returns '' so default keys are unchanged).

/** The current accent as `#RRGGBB`. Default: the token teal. */
export const accentHex = (): string => `#${(override ?? TOKEN_ACCENT_NUMBER).toString(16).padStart(6, '0').toUpperCase()}`;

/** The current accent as a Phaser number (0xRRGGBB). Default: the token teal. */
export const accentInt = (): number => override ?? TOKEN_ACCENT_NUMBER;

/** The current accent as a CSS `rgba(r, g, b, alpha)` string. Alpha is clamped to 0..1. */
export const accentRgba = (alpha: number): string => {
  const c = override ?? TOKEN_ACCENT_NUMBER;
  const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  return `rgba(${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}, ${a})`;
};

/** '' for the default accent, otherwise `-RRGGBB`: append to the key of any cached texture that bakes the accent. */
export const accentKey = (): string => (override === null ? '' : `-${override.toString(16).padStart(6, '0')}`);

type AccentListener = (accent: number) => void;
const listeners = new Set<AccentListener>();

/** Calls `callback` with the new accent (0xRRGGBB) whenever it changes. Returns the unsubscribe function. */
export const onAccentChange = (callback: AccentListener): (() => void) => {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
};
