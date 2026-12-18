/**
 * MAZER-A11Y-001: the lab switch for colour-blind mode. DEFAULT OFF until the owner picks a palette on the options page
 * (docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md). With it off the Settings row, the post-sign-in question and the boot
 * installer stay dormant for every account that has not turned the mode on, and the game is exactly the shipping game.
 *
 * Nothing here is remembered on the device (Zac 2026-12-18: "Everything should be account based, never device based").
 * `?lab=colourblind` exposes the Settings row and the question for THIS load only; the player's choice itself is the
 * account-synced `cb` pref, so an account that turned the mode on sees its palette and its Settings row on every device,
 * lab query or not. `?lab=colourblind-off` forces the mode off for this load (a test kill switch; it changes no stored
 * value). `?cbvariant=a|b|c` forces one palette for this load only (the options page frames use it).
 *
 * The device memory of the old switch (`mazer.lab.colourblind.v1`, #855) is retired: removed at boot, never read.
 *
 * Pure: no Phaser, no DOM globals.
 */
import { COLOUR_BLIND_ACTIVE_VARIANT, isColourBlindVariantId, type ColourBlindVariantId } from './colourBlindPalettes';

/** Flip to `true` (one deliberate source change) once the owner has picked a palette. */
export const COLOUR_BLIND_BUILD_DEFAULT = false as const;

export const COLOUR_BLIND_LAB_QUERY_PARAM = 'lab';
export const COLOUR_BLIND_LAB_QUERY_ON = 'colourblind';
export const COLOUR_BLIND_LAB_QUERY_OFF = 'colourblind-off';
export const COLOUR_BLIND_VARIANT_QUERY_PARAM = 'cbvariant';
/** Retired device memory of the lab switch; removed at boot (colourBlindBoot.ts), never read. */
export const COLOUR_BLIND_LAB_STORAGE_KEY = 'mazer.lab.colourblind.v1';

export interface ColourBlindLabOptions {
  readonly search?: string | URLSearchParams | null;
  readonly buildDefault?: boolean;
}

export interface ColourBlindLabState {
  /** The lab (or the build default) exposes the feature to every signed-in account this load. */
  readonly enabled: boolean;
  /** `?lab=colourblind-off`: the mode is off this load whatever the account says. */
  readonly forcedOff: boolean;
  /** A palette forced for this load only (options-page frames); null otherwise. */
  readonly previewVariant: ColourBlindVariantId | null;
}

const OFF_STATE: ColourBlindLabState = Object.freeze({ enabled: false, forcedOff: false, previewVariant: null });

const toParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

export const resolveColourBlindLabState = (options: ColourBlindLabOptions = {}): ColourBlindLabState => {
  const params = toParams(options.search);
  const labValues = params.getAll(COLOUR_BLIND_LAB_QUERY_PARAM);
  const forcedOff = labValues.includes(COLOUR_BLIND_LAB_QUERY_OFF) && !labValues.includes(COLOUR_BLIND_LAB_QUERY_ON);
  const enabled = !forcedOff && (labValues.includes(COLOUR_BLIND_LAB_QUERY_ON) || (options.buildDefault ?? COLOUR_BLIND_BUILD_DEFAULT));
  const requested = params.get(COLOUR_BLIND_VARIANT_QUERY_PARAM);
  const previewVariant = enabled && isColourBlindVariantId(requested) ? requested : null;
  return { enabled, forcedOff, previewVariant };
};

/** The real `window` search when it exists; off in node. */
export const resolveColourBlindLabStateFromWindow = (): ColourBlindLabState => {
  try {
    if (typeof window === 'undefined') return OFF_STATE;
    return resolveColourBlindLabState({ search: window.location.search });
  } catch {
    return OFF_STATE;
  }
};

/**
 * The palette this load uses, or null when colour-blind mode is off. `accountPreferenceOn` is the signed-in account's
 * `cb` value (false for a guest): the account's own choice applies on every device, with or without the lab query.
 */
export const resolveActiveColourBlindVariant = (
  lab: Pick<ColourBlindLabState, 'enabled' | 'forcedOff' | 'previewVariant'>,
  accountPreferenceOn: boolean
): ColourBlindVariantId | null => {
  if (lab.forcedOff) return null;
  if (lab.enabled && lab.previewVariant) return lab.previewVariant;
  return accountPreferenceOn ? COLOUR_BLIND_ACTIVE_VARIANT : null;
};

/** The Settings row shows for a signed-in account when the lab is on or the account already has the mode on. */
export const isColourBlindSettingVisible = (
  lab: Pick<ColourBlindLabState, 'enabled' | 'forcedOff'>,
  signedIn: boolean,
  accountPreferenceOn: boolean
): boolean => signedIn && !lab.forcedOff && (lab.enabled || accountPreferenceOn);
