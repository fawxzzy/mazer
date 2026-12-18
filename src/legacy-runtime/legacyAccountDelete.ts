/**
 * Player-started account deletion: the Mazer side of the entry point (privacy lane, 2026-12-18).
 *
 * The delete itself already exists and is live: the account host (account.fawxzzy.com, FawxzzyWeb) calls
 * `account_api.account_delete_self` -> `account_private.delete_account_v2` after a password proof and a typed
 * confirmation, and every Mazer table references auth.users with ON DELETE CASCADE, so the player's progress,
 * leaderboard row, mail state, feedback and help requests go with the account. Mazer therefore never deletes
 * anything itself: this module only decides WHETHER the "Delete account" entry is shown and WHERE it goes.
 *
 * Gate: DEFAULT OFF. MAZER-UI-100 / MAZER-ACCT-043 say account screens live only on the account host, and Settings has
 * no Account section, so a Mazer row for this needs Zac's pick (options page first). Until then the only way to see the
 * entry is the per-load lab word `?lab=accountdelete`; it is never remembered and never read from storage.
 *
 * Pure: no Phaser, no DOM, no storage. The confirm step is the existing two-tap pattern (arm, then confirm); the
 * typed-name proof and the password check stay on the account host, which is the only place the deletion can run.
 */
import { buildMazerAccountPortalUrl } from './legacyAccountPortal';

/** Build default. A literal type: turning the entry on is a deliberate source change after the owner picks a design. */
export const ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT = false as const;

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
