import { createLegacyPlayerMessage, type LegacyPlayerMessage } from './legacyPlayerMessage';

/**
 * F9 (design batch A, Zac 2026-12-19): the Menu Sound row says what it just did.
 * Kept out of legacyPlayerMessage.ts on purpose: that file belongs to integrator Wave 3B and MenuScene.ts to Wave 5C,
 * and the decision-registry contract refuses one change set that spans both (integrator-wave-mix).
 */
export const LEGACY_SOUND_TOGGLE_MESSAGE_COPY = {
  soundOff: 'Sound off.',
  soundOn: 'Sound on.'
} as const;

/** The toast after the Menu Sound row flips sound (one id, so a quick double tap replaces instead of stacking). */
export const resolveLegacySoundToggleMessage = (enabled: boolean): LegacyPlayerMessage => createLegacyPlayerMessage({
  copy: enabled ? LEGACY_SOUND_TOGGLE_MESSAGE_COPY.soundOn : LEGACY_SOUND_TOGGLE_MESSAGE_COPY.soundOff,
  id: 'overlay.toggle.sound',
  source: 'overlay',
  tone: 'success'
})!;
