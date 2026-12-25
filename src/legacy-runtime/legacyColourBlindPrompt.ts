/**
 * MAZER-A11Y-001: when to ask "Do you want colour-blind mode?" once, after sign-up. Pure decision, no DOM, no Phaser.
 *
 * Asked at most once per ACCOUNT: the answer (either button, Escape, or the scrim) raises the synced `cbask` flag
 * (legacyPreferenceSync.ts) in this account's cache, and the account sync carries it to every device. The answered state
 * is read from the ACCOUNT, never assumed from the device: the gate waits until this page's account sync has read the
 * account (`accountRead`), so a new device with an empty cache cannot ask again; when the account cannot be read (sync
 * off or stopped) it does not ask at all. It then waits a few seconds on an idle main menu. The switch is on by
 * default (COLOUR_BLIND_BUILD_DEFAULT, colourBlindLab.ts); with it off (`?lab=colourblind-off`) it never offers. A guest, a Level Preview sandbox and an unresolved sign-in never see it.
 */
export const COLOUR_BLIND_PROMPT_SETTLE_MS = 4000;

export interface ColourBlindPromptInput {
  readonly authResolved: boolean;
  readonly signedIn: boolean;
  readonly onMainMenu: boolean;
  readonly sandbox: boolean;
  readonly surfaceIdle: boolean;
  readonly nowMs: number;
}

export type ColourBlindPromptStep = { readonly action: 'none' } | { readonly action: 'offer' };

export interface ColourBlindPromptGateOptions {
  readonly labEnabled: () => boolean;
  /** True once this account has been asked (its cache of the synced flag); unreadable storage counts as asked. */
  readonly alreadyAsked: () => boolean;
  /** True once this page's account sync has read the account's flags into the cache (legacyPreferenceSceneBridge). */
  readonly accountRead: () => boolean;
  readonly settleMs?: number;
}

export interface ColourBlindPromptGate {
  poll: (input: ColourBlindPromptInput) => ColourBlindPromptStep;
  /** The prompt closed (any way): allow a later poll to decide again (the flag stops it when it was answered). */
  closed: () => void;
}

export const createColourBlindPromptGate = (options: ColourBlindPromptGateOptions): ColourBlindPromptGate => {
  const settleMs = options.settleMs ?? COLOUR_BLIND_PROMPT_SETTLE_MS;
  let eligibleSince: number | null = null;
  let open = false;
  return {
    poll: (input) => {
      const eligible = options.labEnabled() && input.authResolved && input.signedIn && !input.sandbox;
      if (!eligible || open) {
        if (!eligible) eligibleSince = null;
        return { action: 'none' };
      }
      if (!options.accountRead() || options.alreadyAsked()) return { action: 'none' };
      if (!input.onMainMenu || !input.surfaceIdle) {
        eligibleSince = null;
        return { action: 'none' };
      }
      eligibleSince ??= input.nowMs;
      if (input.nowMs - eligibleSince < settleMs) return { action: 'none' };
      open = true;
      return { action: 'offer' };
    },
    closed: () => {
      open = false;
      eligibleSince = null;
    }
  };
};
