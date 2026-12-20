/**
 * The shared sheet shell for DOM sheets (Help, Mail): what the scene hands in, and the two numbers-to-CSS facts every DOM
 * sheet reads from it. The frame itself is legacySheetShell.ts (the one frame the canvas sheets also hang in), so a DOM
 * sheet cannot drift from Settings, the Guide and the Leaderboard. Pure (no Phaser, no DOM).
 */
import { resolveLegacySheetShellCssVars, resolveLegacySheetShellFrame, type LegacySheetShellRect } from './legacySheetShell';

export interface LegacyDomSheetShellHooks {
  /** The header Menu button's frame, read again on resize (the scene's layout may have changed). */
  readHeaderControl: () => LegacySheetShellRect;
  readSafeArea: () => { bottom?: number; top?: number };
  readViewport: () => { height: number; width: number };
  /** The Beacon block colour (a 0xRRGGBB number; the theme's accent). */
  accent: number;
  /** Runs after the sheet is gone when it closed by the back path (arrow, Escape, backdrop); the scene reopens the Menu dropdown. */
  onBack: () => void;
}

/** What a DOM mount needs: the accent and a reader of the frame as CSS custom properties (css px of the game's layout). */
export interface LegacyDomSheetShellMount {
  readonly accent: number;
  readonly resolveCssVars: () => Record<string, string>;
}

export const resolveLegacyDomSheetShellMount = (hooks: LegacyDomSheetShellHooks): LegacyDomSheetShellMount => ({
  accent: hooks.accent,
  resolveCssVars: () => {
    const viewport = hooks.readViewport();
    return resolveLegacySheetShellCssVars(resolveLegacySheetShellFrame({
      headerControl: hooks.readHeaderControl(),
      height: viewport.height,
      safeArea: hooks.readSafeArea(),
      width: viewport.width
    }));
  }
});
