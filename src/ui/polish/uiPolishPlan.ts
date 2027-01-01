/**
 * UI polish pass (ui-polish-20261230): the pure plan resolvers for the canvas / JS snaps.
 *
 * Every resolver takes `polish: boolean` (from src/legacy-runtime/uiPolishFlag.ts, the one module that reads the flag)
 * and returns TODAY's value when it is false, so the flag-off (?polish=off) game is the pre-polish game. With it true the value snaps to
 * the design-token scale (docs/contracts/mazer-ui-rework-design-tokens.v1.json). Pinned by tests/legacy-runtime/ui-polish-plan.test.ts.
 *
 * Pure: no Phaser, DOM, randomness or wall-clock dependency.
 */
import { designTokens } from '../../theme/tokens';

/** The token `title` step: the DOM sheets (Mail, Help, mode select) already draw 28 px at every width. */
export const UI_POLISH_SHEET_TITLE_PX = 28;
/** The same-role label size (Settings row titles, Guide row titles); the dropdown rows drew 15. */
export const UI_POLISH_ROW_LABEL_PX = 16;

/**
 * Canvas sheet title (MenuScene.createOverlayTitle: Settings, Leaderboard, Guide). Today 24 (< compact breakpoint),
 * 28 (< 480) or 34; auth keeps its own 48. Polish: the one 28 px title the DOM sheets use.
 */
export const resolvePolishOverlayTitleFontPx = (
  input: { readonly auth: boolean; readonly width: number; readonly compactBreakpoint: number },
  polish: boolean
): number => {
  if (input.auth) return 48;
  if (polish) return UI_POLISH_SHEET_TITLE_PX;
  return input.width < input.compactBreakpoint ? 24 : (input.width < 480 ? 28 : 34);
};

/** Today's dropdown open length (a literal with no token) and close length (the `press` token). */
export const LEGACY_DROPDOWN_OPEN_MS_TODAY = 180;
export const LEGACY_DROPDOWN_CLOSE_MS_TODAY = designTokens.motionMs.press;

/**
 * Menu dropdown open / close length. Today 180 / 140. Polish: the motion ladder the overlays use
 * (uiTransition overlay-open 200 = `base`, overlay-close 120 = `fast`).
 */
export const resolvePolishDropdownDurationMs = (open: boolean, polish: boolean): number => {
  if (!polish) return open ? LEGACY_DROPDOWN_OPEN_MS_TODAY : LEGACY_DROPDOWN_CLOSE_MS_TODAY;
  return open ? designTokens.motion.durationMs.base : designTokens.motion.durationMs.fast;
};

/** Dropdown row label. Today 15 px; polish: the 16 px same-role label (Settings and Guide row titles). */
export const resolvePolishDropdownLabelFontPx = (todayPx: number, polish: boolean): number => (
  polish ? UI_POLISH_ROW_LABEL_PX : todayPx
);

/**
 * The in-game Menu dim (MenuScene.drawOverlayPanel under the pause dropdown). Today it is drawn at full strength in
 * the frame the dropdown opens (a one-frame step). Polish: the dim's whole-layer alpha follows the dropdown's eased
 * open progress, so it cross-fades with the panel. Returns the multiplier for the overlay layer (1 = today).
 */
export const resolvePolishDropdownDimLayerAlpha = (openProgress: number, polish: boolean): number => {
  if (!polish) return 1;
  if (!Number.isFinite(openProgress)) return 1;
  return Math.max(0, Math.min(1, openProgress));
};

/** Exit length for a DOM sheet / scrim (help, mail, feedback, age gate, share card, daily): `fast`. Not the mode selector: it closes into the game build, and a 120 ms fade-out over that build lengthened the Endless tap frame by about 170 ms on WebKit (ui-polish-20261230 A/B), so it leaves at once. */
export const resolvePolishSheetExitMs = (polish: boolean, reducedMotion: boolean): number => (
  polish && !reducedMotion ? designTokens.motion.durationMs.fast : 0
);

/** Today's idle prefetch start (boot/lazyChunkPrefetch.ts MAZER_IDLE_PREFETCH_START_DELAY_MS). */
export const LEGACY_PREFETCH_START_DELAY_MS_TODAY = 2_500;
/** Polish (M3): start warming the on-demand chunks this soon after the game exists (the boot long tasks are over by then). */
export const UI_POLISH_PREFETCH_START_DELAY_MS = 600;
/** Polish (M3): the chunks behind the first taps a player makes (Start, Menu > Mail, Help) warm first. */
export const UI_POLISH_PREFETCH_FIRST_IDS: readonly string[] = Object.freeze(['mode-select', 'mail', 'mail-catalog', 'help']);

export const resolvePolishPrefetchStartDelayMs = (polish: boolean): number => (
  polish ? UI_POLISH_PREFETCH_START_DELAY_MS : LEGACY_PREFETCH_START_DELAY_MS_TODAY
);

/** Off: the same list, same order. On: the first-tap chunks move to the front; nothing is added or dropped. */
export const resolvePolishPrefetchOrder = <T extends { readonly id: string }>(chunks: readonly T[], polish: boolean): readonly T[] => {
  if (!polish) return chunks;
  const rank = (chunk: T): number => {
    const index = UI_POLISH_PREFETCH_FIRST_IDS.indexOf(chunk.id);
    return index < 0 ? UI_POLISH_PREFETCH_FIRST_IDS.length : index;
  };
  return chunks.map((chunk, index) => ({ chunk, index }))
    .sort((a, b) => (rank(a.chunk) - rank(b.chunk)) || (a.index - b.index))
    .map((entry) => entry.chunk);
};
