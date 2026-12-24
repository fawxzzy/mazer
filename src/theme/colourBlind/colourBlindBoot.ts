/**
 * MAZER-A11Y-001: applies the colour-blind palette before anything draws. Called from src/theme/themeBoot.ts in two
 * steps so the dark theme and this palette stack in the right order:
 *   1. `installColourBlindCanvas` BEFORE the dark bridge installs: the dark setter wraps ours, so a colour is darkened
 *      first and then moved onto the colour-blind palette.
 *   2. `applyColourBlindDomTokens` AFTER the dark bridge: it reads the tokens as they are by then and remaps the colour ones.
 * Both do nothing unless the lab flag is on AND (the account-synced preference is on OR a preview palette is forced).
 */
import Phaser from 'phaser';
import { installCanvasColourMapper, type ThemeGraphicsPrototype } from '../darkThemeCanvasBridge';
import { listCssCustomProperties } from '../tokens';
import { isLegacyLevelPreviewRoute } from '../../legacy-runtime/legacyLevelPreview';
import {
  purgeRetiredColourBlindDeviceKeys,
  readColourBlindPreference,
  readColourBlindSessionAccountId
} from '../../legacy-runtime/legacyColourBlindPreference';
import { createColourBlindColorMapper, type ColourBlindVariantId } from './colourBlindPalettes';
import {
  COLOUR_BLIND_LAB_STORAGE_KEY,
  resolveActiveColourBlindVariant,
  resolveColourBlindLabStateFromWindow
} from './colourBlindLab';

export const COLOUR_BLIND_STYLE_ID = 'mazer-theme-colourblind';

const readStorage = (): Storage | undefined => {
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

let bootState: ColourBlindBootState = { accountId: null, accountOn: false };

export interface ColourBlindBootState {
  /** The account whose stored session the boot read (null = guest). */
  readonly accountId: string | null;
  /** That account's colour-blind value as the boot applied it (false for a guest). */
  readonly accountOn: boolean;
}

/** What the boot read, so the menu reloads only when an account change really needs another palette. */
export const readColourBlindBootState = (): ColourBlindBootState => bootState;

let activeVariant: ColourBlindVariantId | null = null;

/** The palette this load applied, or null when colour-blind mode is off (shape cues follow it: colourBlindLab.ts). */
export const readActiveColourBlindVariant = (): ColourBlindVariantId | null => activeVariant;

export const installColourBlindCanvas = (): ColourBlindVariantId | null => {
  const storage = readStorage();
  // A Level Preview route never writes; everywhere else the old device-wide copies go (the account holds the value).
  if (!isPreviewRoute()) purgeRetiredColourBlindDeviceKeys(storage, [COLOUR_BLIND_LAB_STORAGE_KEY]);
  const accountId = readColourBlindSessionAccountId(storage);
  const accountOn = readColourBlindPreference(storage, accountId);
  bootState = { accountId, accountOn };
  activeVariant = resolveActiveColourBlindVariant(resolveColourBlindLabStateFromWindow(), accountOn);
  if (!activeVariant) return null;
  installCanvasColourMapper(createColourBlindColorMapper(activeVariant), Phaser.GameObjects.Graphics.prototype as unknown as ThemeGraphicsPrototype);
  return activeVariant;
};

export const applyColourBlindDomTokens = (): void => {
  if (!activeVariant) return;
  const mapper = createColourBlindColorMapper(activeVariant);
  const computed = getComputedStyle(document.documentElement);
  const css = listCssCustomProperties()
    .filter(({ name }) => name.includes('-color-'))
    .map(({ name, value }) => {
      const current = computed.getPropertyValue(name).trim() || value;
      return current.startsWith('#') ? { name, from: current, to: mapper.mapCss(current) } : null;
    })
    .filter((row): row is { name: string; from: string; to: string } => row !== null && row.to.toLowerCase() !== row.from.toLowerCase())
    .map(({ name, to }) => `${name}: ${to};`)
    .join(' ');
  const style = document.createElement('style');
  style.id = COLOUR_BLIND_STYLE_ID;
  style.textContent = `:root { ${css} }`;
  document.head.appendChild(style);
  document.documentElement.dataset.mazerColourBlind = activeVariant;
};
