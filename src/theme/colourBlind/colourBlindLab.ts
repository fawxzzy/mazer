/**
 * MAZER-A11Y-001: the lab switch for colour-blind mode. DEFAULT OFF until the owner picks a palette on the options page
 * (docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md). With it off the Settings row, the post-sign-up question and the boot
 * installer all stay dormant and the game is exactly the shipping game.
 *
 * `?lab=colourblind` turns it on and is remembered on this device (`mazer.lab.colourblind.v1`, a dev switch, not the
 * player's setting: the setting itself is the account-synced `cb` pref). `?lab=colourblind-off` clears it. A Level Preview
 * route (`?previewLevel=N`) honours the query for that load but never writes. `?cbvariant=a|b|c` forces one palette for
 * this load only, without touching any stored preference (the options page frames use it).
 *
 * Pure: no Phaser, no DOM globals; every storage access is guarded.
 */
import { isLegacyLevelPreviewRoute } from '../../legacy-runtime/legacyLevelPreview';
import { COLOUR_BLIND_ACTIVE_VARIANT, isColourBlindVariantId, type ColourBlindVariantId } from './colourBlindPalettes';

/** Flip to `true` (one deliberate source change) once the owner has picked a palette. */
export const COLOUR_BLIND_BUILD_DEFAULT = false as const;

export const COLOUR_BLIND_LAB_QUERY_PARAM = 'lab';
export const COLOUR_BLIND_LAB_QUERY_ON = 'colourblind';
export const COLOUR_BLIND_LAB_QUERY_OFF = 'colourblind-off';
export const COLOUR_BLIND_VARIANT_QUERY_PARAM = 'cbvariant';
export const COLOUR_BLIND_LAB_STORAGE_KEY = 'mazer.lab.colourblind.v1';

type LabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface ColourBlindLabOptions {
  readonly search?: string | URLSearchParams | null;
  readonly storage?: LabStorage | null;
  readonly buildDefault?: boolean;
}

export interface ColourBlindLabState {
  /** The feature (row, question, installer) may exist this load. */
  readonly enabled: boolean;
  /** A palette forced for this load only (options-page frames); null otherwise. */
  readonly previewVariant: ColourBlindVariantId | null;
}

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
  const preview = isLegacyLevelPreviewRoute(params);
  const labValues = params.getAll(COLOUR_BLIND_LAB_QUERY_PARAM);
  const storage = options.storage ?? null;
  let labOn: boolean;
  try {
    if (labValues.includes(COLOUR_BLIND_LAB_QUERY_ON)) {
      if (!preview) storage?.setItem(COLOUR_BLIND_LAB_STORAGE_KEY, '1');
      labOn = true;
    } else if (labValues.includes(COLOUR_BLIND_LAB_QUERY_OFF)) {
      if (!preview) storage?.removeItem(COLOUR_BLIND_LAB_STORAGE_KEY);
      labOn = false;
    } else {
      labOn = storage?.getItem(COLOUR_BLIND_LAB_STORAGE_KEY) === '1';
    }
  } catch {
    labOn = labValues.includes(COLOUR_BLIND_LAB_QUERY_ON);
  }
  const enabled = labOn || (options.buildDefault ?? COLOUR_BLIND_BUILD_DEFAULT);
  const requested = params.get(COLOUR_BLIND_VARIANT_QUERY_PARAM);
  const previewVariant = enabled && isColourBlindVariantId(requested) ? requested : null;
  return { enabled, previewVariant };
};

/** The real `window` search and storage when they exist; off in node. */
export const resolveColourBlindLabStateFromWindow = (): ColourBlindLabState => {
  try {
    if (typeof window === 'undefined') return { enabled: false, previewVariant: null };
    return resolveColourBlindLabState({ search: window.location.search, storage: window.localStorage });
  } catch {
    return { enabled: false, previewVariant: null };
  }
};

/** The palette this load uses, or null when colour-blind mode is off. */
export const resolveActiveColourBlindVariant = (
  lab: { enabled: boolean; previewVariant: ColourBlindVariantId | null },
  preferenceOn: boolean
): ColourBlindVariantId | null => {
  if (!lab.enabled) return null;
  if (lab.previewVariant) return lab.previewVariant;
  return preferenceOn ? COLOUR_BLIND_ACTIVE_VARIANT : null;
};
