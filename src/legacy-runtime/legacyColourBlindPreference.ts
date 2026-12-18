/**
 * MAZER-A11Y-001: the Settings > Colour-blind mode switch and its one-time "ask after sign-up" flag.
 *
 * Like dark mode it follows the ACCOUNT through the settings sync (legacyPreferenceSync.ts: value pref `cb`, flag `cbask`),
 * and these keys stay the device's working copy (offline and guests unchanged). Default OFF: with the key absent or
 * unreadable the game looks exactly as it always has. The palette is applied at boot (src/theme/colourBlind/colourBlindBoot.ts),
 * so a switch reloads the game, the same bounded reload a pulled dark-mode change uses.
 */
export const COLOUR_BLIND_STORAGE_KEY = 'mazer.colour-blind.v1';
/** Set once the player has answered (or skipped) the post-sign-up question, on any device, so it is never asked twice. */
export const COLOUR_BLIND_ASKED_STORAGE_KEY = 'mazer.colour-blind-asked.v1';

export const COLOUR_BLIND_SETTING_LABEL = 'Colour-blind mode';
export const COLOUR_BLIND_SETTING_DESCRIPTION =
  'Colours that stay apart for colour-blind players. Every meaning also has its own shape. Reloads the game.';

export const readColourBlindPreference = (storage: Pick<Storage, 'getItem'> | undefined): boolean => {
  if (!storage) return false;
  try {
    return storage.getItem(COLOUR_BLIND_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
};

export const writeColourBlindPreference = (storage: Pick<Storage, 'setItem'> | undefined, enabled: boolean): boolean => {
  if (!storage) return false;
  try {
    storage.setItem(COLOUR_BLIND_STORAGE_KEY, enabled ? 'on' : 'off');
    return true;
  } catch {
    return false;
  }
};

export const readColourBlindAsked = (storage: Pick<Storage, 'getItem'> | undefined): boolean => {
  if (!storage) return false;
  try {
    return storage.getItem(COLOUR_BLIND_ASKED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

export const raiseColourBlindAsked = (storage: Pick<Storage, 'setItem'> | undefined): boolean => {
  if (!storage) return false;
  try {
    storage.setItem(COLOUR_BLIND_ASKED_STORAGE_KEY, '1');
    return true;
  } catch {
    return false;
  }
};
