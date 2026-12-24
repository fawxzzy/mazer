/**
 * Player-started account deletion: the Mazer side of the entry point (privacy lane, 2026-12-18).
 *
 * The delete itself already exists and is live: the account host (account.fawxzzy.com, FawxzzyWeb) calls
 * `account_api.account_delete_self` -> `account_private.delete_account_v2` after a password proof and a typed
 * confirmation, and every Mazer table references auth.users with ON DELETE CASCADE, so the player's progress,
 * leaderboard row, mail state, feedback and help requests go with the account. Mazer therefore never deletes
 * anything itself: this module only decides WHETHER the "Delete account" entry is shown and WHERE it goes.
 *
 * Gate: DEFAULT ON since 2026-12-24 (was off from 2026-12-18). MAZER-UI-100 / MAZER-ACCT-043 say account screens live only on the account host. Zac picked option A
 * on 2026-12-18 (docs/ops/privacy-delete-20261218/README.md): a "Delete account" row at the foot of the main-menu
 * Settings sheet (legacySettingsSheetPlan.ts `accountDeleteRow`) opens a two-tap confirm card painted by MenuScene from
 * `resolveAccountDeleteConfirmView`, then hands off to the account page. No account screen is drawn inside Mazer. The
 * FawxzzyWeb Mazer Privacy text (children, leaderboard names, deletion) is live, so the build default is now true; turning
 * it back off is the one-line flip below. The per-load lab word `?lab=accountdelete` still forces it on; it is never
 * remembered and never read from storage. The row shows only in the signed-in main-menu Settings sheet.
 *
 * Pure: no Phaser, no DOM, no storage. The confirm step is the existing two-tap pattern (arm, then confirm); the
 * typed-name proof and the password check stay on the account host, which is the only place the deletion can run.
 */
import { buildMazerAccountPortalUrl } from './legacyAccountPortal';

/** Build default. A literal type: turning the entry on or off is a deliberate one-line source change. */
export const ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT = true as const;

export const ACCOUNT_DELETE_LAB_QUERY_PARAM = 'lab';
export const ACCOUNT_DELETE_LAB_QUERY_ON = 'accountdelete';

export interface AccountDeleteEntryOptions {
  /** `window.location.search` (with or without the leading `?`) or parsed params. */
  readonly search?: string | URLSearchParams | null;
  /** Test seam for the build constant. */
  readonly buildDefault?: boolean;
}

export interface AccountDeleteEntryState {
  readonly enabled: boolean;
  readonly source: 'build' | 'lab' | 'off';
}

const toSearchParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) {
    return search;
  }
  if (typeof search !== 'string' || search.length === 0) {
    return new URLSearchParams();
  }
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

/** Whether the Delete account entry may be drawn. Off unless the build default or the per-load lab word says so. */
export const resolveAccountDeleteEntry = (options: AccountDeleteEntryOptions = {}): AccountDeleteEntryState => {
  if ((options.buildDefault ?? ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT) === true) {
    return { enabled: true, source: 'build' };
  }
  const labOn = toSearchParams(options.search)
    .getAll(ACCOUNT_DELETE_LAB_QUERY_PARAM)
    .includes(ACCOUNT_DELETE_LAB_QUERY_ON);
  return labOn ? { enabled: true, source: 'lab' } : { enabled: false, source: 'off' };
};

/**
 * The only destination: the shared account page, where the delete section, the password proof and the typed
 * confirmation live. Never caller supplied (same rule as MazerOAuthContinuation), so no input can redirect it.
 */
export const buildAccountDeleteHandoffUrl = (): string => buildMazerAccountPortalUrl('account');

/** Plain-language confirm copy for the arm step. Facts match the account page's delete list (FawxzzyWeb copy-matrix). */
export const ACCOUNT_DELETE_COPY = Object.freeze({
  rowLabel: 'Delete account',
  /** Muted line under the Settings row (MAZER-UI-026 description rule). */
  rowDescription: 'Opens your account page to delete your account. Asks you to confirm first.',
  title: 'Delete your account?',
  body:
    'This permanently deletes your Mazer account, your progress and your leaderboard name. It cannot be undone. '
    + 'You will finish on your account page, where you confirm with your password.',
  armLabel: 'Continue to delete',
  confirmLabel: 'Go to account page',
  cancelLabel: 'Keep my account'
});

export type AccountDeletePhase = 'closed' | 'armed';

export type AccountDeleteEvent = 'open' | 'arm' | 'cancel' | 'confirm';

export interface AccountDeleteStep {
  readonly phase: AccountDeletePhase;
  /** Set only by `confirm` from the armed phase: the one navigation the scene may perform. */
  readonly navigateTo: string | null;
}

/**
 * Two-tap confirm. `open` shows the sheet (closed phase, nothing armed); `arm` is the first tap; only `confirm`
 * from the armed phase hands off. A stray `confirm` while closed does nothing, and `cancel` always closes.
 */
export const stepAccountDelete = (phase: AccountDeletePhase, event: AccountDeleteEvent): AccountDeleteStep => {
  switch (event) {
    case 'open':
      return { phase: 'closed', navigateTo: null };
    case 'arm':
      return { phase: 'armed', navigateTo: null };
    case 'cancel':
      return { phase: 'closed', navigateTo: null };
    case 'confirm':
      return phase === 'armed'
        ? { phase: 'closed', navigateTo: buildAccountDeleteHandoffUrl() }
        : { phase: phase, navigateTo: null };
  }
};

export interface AccountDeleteConfirmButton {
  readonly label: string;
  /** Same tones as the Reset progress confirm card: Cancel is the outlined secondary, the step forward is danger. */
  readonly tone: 'secondary' | 'danger';
  readonly event: AccountDeleteEvent;
  /** False while the danger step is still settling (ghost-tap guard); Cancel is always enabled. */
  readonly enabled: boolean;
}

export interface AccountDeleteConfirmView {
  readonly title: string;
  readonly body: string;
  /** Cancel first (the safe default, top), the destructive step second: the Reset progress confirm order. */
  readonly buttons: readonly [AccountDeleteConfirmButton, AccountDeleteConfirmButton];
}

/**
 * Ghost-tap guard: the danger button sits in the same spot in both phases, so after the card opens and after the first
 * tap it stays disabled this long (the Reset progress confirm's LEGACY_PROGRESSION_RESET_ARM_DELAY_MS), and a fast
 * double tap can never go Settings row -> arm -> hand-off in one burst.
 */
export const ACCOUNT_DELETE_STEP_DELAY_MS = 600;

/**
 * What the confirm card shows in each phase. Closed (just opened): Keep my account / Continue to delete. Armed (first
 * tap made): Keep my account / Go to account page; only that second tap produces a hand-off (see stepAccountDelete).
 */
export const resolveAccountDeleteConfirmView = (
  phase: AccountDeletePhase,
  /** Milliseconds since the card opened or was armed (the last phase change). */
  sincePhaseChangeMs: number
): AccountDeleteConfirmView => {
  const enabled = Number.isFinite(sincePhaseChangeMs) && sincePhaseChangeMs >= ACCOUNT_DELETE_STEP_DELAY_MS;
  return {
    body: ACCOUNT_DELETE_COPY.body,
    buttons: [
      { enabled: true, event: 'cancel', label: ACCOUNT_DELETE_COPY.cancelLabel, tone: 'secondary' },
      phase === 'armed'
        ? { enabled, event: 'confirm', label: ACCOUNT_DELETE_COPY.confirmLabel, tone: 'danger' }
        : { enabled, event: 'arm', label: ACCOUNT_DELETE_COPY.armLabel, tone: 'danger' }
    ],
    title: ACCOUNT_DELETE_COPY.title
  };
};
