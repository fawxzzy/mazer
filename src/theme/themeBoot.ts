/**
 * MAZER-UI-102: resolves the theme before anything draws. Imported first by src/boot/main.ts.
 *
 * The Settings > Dark mode switch picks the theme. It is account based (legacyDarkModePreference.ts, default off): the boot
 * reads it from the stored session account's cache (accountPreferenceBoot.ts; a guest gets off). With it off nothing is
 * installed and the app is the shipping app. Turning the switch reloads the game, so every baked texture, text and DOM
 * surface is built once under one theme (a live swap would leave baked pieces behind).
 */
import Phaser from 'phaser';
import { installDarkThemeCanvasBridge, type ThemeGraphicsPrototype } from './darkThemeCanvasBridge';
import { isLegacyLevelPreviewRoute } from '../legacy-runtime/legacyLevelPreview';
import { bootAccountPreferences } from './accountPreferenceBoot';
import { setActiveMazerThemeId } from './themes';
import { applyColourBlindDomTokens, installColourBlindCanvas } from './colourBlind/colourBlindBoot';

const readBrowserStorage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

const isPreviewRoute = (): boolean => {
  try {
    return isLegacyLevelPreviewRoute(new URLSearchParams(window.location.search));
  } catch {
    return false;
  }
};

if (typeof window !== 'undefined' && typeof CanvasRenderingContext2D !== 'undefined') {
  // MAZER-A11Y-001: colour-blind mode (build default on; paints only when the account has it on). Canvas first so the dark bridge wraps it; DOM tokens after dark.
  installColourBlindCanvas();
  // Account based, never device based: dark mode is read for the stored session's account (a guest gets the default).
  if (bootAccountPreferences(readBrowserStorage(), { previewRoute: isPreviewRoute() })) {
    setActiveMazerThemeId('dark');
    installDarkThemeCanvasBridge('dark', Phaser.GameObjects.Graphics.prototype as unknown as ThemeGraphicsPrototype);
  }
  applyColourBlindDomTokens();
}
