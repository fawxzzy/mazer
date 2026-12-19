/**
 * The Menu button's idle dim (Zac 2026-12-19, design batch B, decided): the Beacon rests 15% dimmer than it shipped in
 * #839, and when nothing has touched the screen for MENU_TOGGLE_IDLE_AFTER_MS it fades to half strength. Any touch,
 * pointer move or key press brings it straight back to the rest strength, and while the dropdown is open or the button is
 * pressed it holds the rest strength. Reduced Motion swaps the fade for a single step at the same moment.
 *
 * The one place the timing lives: the main menu toggle (menuDropdownButtons.ts) and the in-game Menu button
 * (MenuScene.drawLegacyPlayMenuControl) both read resolveMenuToggleIdleAlpha, so they cannot drift apart. Nothing here is
 * stored: it is a live reading of input, so it is the same on every device and account.
 * Pure: no Phaser, DOM or wall clock.
 */

/** Strength at rest: 15% under the #839 Beacon (which drew at 1). */
export const MENU_TOGGLE_REST_ALPHA = 0.85;
/** Strength once idle: half. */
export const MENU_TOGGLE_IDLE_ALPHA = 0.5;
/** Idle after this long without input (Zac: "1.5-2 s"; 1.75 s picked). */
export const MENU_TOGGLE_IDLE_AFTER_MS = 1750;
/** How long the fade from rest to idle takes (the way back is instant). */
export const MENU_TOGGLE_IDLE_FADE_MS = 400;
/** Alpha steps the fade is quantised to, so a draw key changes a few times per fade, not on every frame. */
export const MENU_TOGGLE_IDLE_STEPS = 10;

export interface MenuToggleIdleInput {
  readonly nowMs: number;
  /** When the last touch / pointer move / key press happened (same clock as nowMs). */
  readonly lastActivityMs: number;
  readonly reducedMotion: boolean;
  /** Open or pressed: hold the rest strength. */
  readonly held?: boolean;
}

/** Pure: the Beacon's whole-control alpha for this frame. */
export const resolveMenuToggleIdleAlpha = (input: MenuToggleIdleInput): number => {
  if (input.held === true) {
    return MENU_TOGGLE_REST_ALPHA;
  }
  const quiet = input.nowMs - input.lastActivityMs;
  if (!Number.isFinite(quiet) || quiet < MENU_TOGGLE_IDLE_AFTER_MS) {
    return MENU_TOGGLE_REST_ALPHA;
  }
  if (input.reducedMotion) {
    return MENU_TOGGLE_IDLE_ALPHA;
  }
  const t = Math.min(1, (quiet - MENU_TOGGLE_IDLE_AFTER_MS) / MENU_TOGGLE_IDLE_FADE_MS);
  const stepped = Math.ceil(t * MENU_TOGGLE_IDLE_STEPS) / MENU_TOGGLE_IDLE_STEPS;
  const alpha = MENU_TOGGLE_REST_ALPHA + ((MENU_TOGGLE_IDLE_ALPHA - MENU_TOGGLE_REST_ALPHA) * stepped);
  return Math.round(alpha * 1000) / 1000;
};
