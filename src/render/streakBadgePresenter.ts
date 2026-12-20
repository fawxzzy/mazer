/**
 * Play streak badge on the menu (Zac's picks 2026-12-18: symbol C "Star spark", coins B "tap to claim", no border): the
 * one object MenuScene talks to. Built only when the streak mode is not `off` (legacyStreakLab.ts); the DOM chunk is
 * fetched only once there is something to show.
 *
 * Two sources, never mixed:
 *  - `live` (the build default): the signed-in account's REAL server state (legacyStreakSync.ts). No answer yet, a guest,
 *    Level Preview, a stopped sync (the functions are missing, an account mismatch) or an account that has never
 *    finished a level = no badge. A finished level records today's play (notePlayCompleted). The claim tap calls the
 *    server and shows its answer; it pays NO spendable coins (the server keeps them on the streak row only, SQL README
 *    decision 3).
 *  - `sample` (demo links `?lab=streak&streakDay=N`): the URL's sample state. Tapping the coin only flips what is on
 *    screen: no call, nothing paid, nothing kept on the device.
 * Every failure (a chunk that will not load, a server that does not answer) leaves the menu with no badge and no error.
 */
import type { LegacyAccountSyncGateInput } from '../legacy-runtime/legacyAccountSync';
import { resolveLegacyStreakAccountSync } from '../legacy-runtime/legacyAccountSync';
import {
  STREAK_CLAIM_COINS,
  resolveStreakBadgeSlot,
  type StreakBadgeHeaderInput
} from '../legacy-runtime/legacyStreakBadge';
import type { StreakLabState } from '../legacy-runtime/legacyStreakLab';
import type { LegacyStreakAccountSync, StreakClaimOutcome } from '../legacy-runtime/legacyStreakSync';
import type { StreakBadgeHandle, StreakBadgeProps } from '../ui/streak/streakBadge';

/** Who is playing, for the live source (the same gate input every account sync uses). */
export type StreakBadgeAccountInput = Pick<LegacyAccountSyncGateInput, 'snapshot' | 'preview'>;

export interface StreakBadgeFrameInput {
  readonly header: StreakBadgeHeaderInput;
  /** The menu title is on screen (menu mode, no overlay, signed in). */
  readonly visible: boolean;
  /** Live mode: the current session (no account = no badge). */
  readonly account?: StreakBadgeAccountInput;
}

export interface StreakBadgePresenterOptions {
  readonly loadBadge?: () => Promise<{ mountStreakBadge: (props: StreakBadgeProps) => StreakBadgeHandle }>;
  /** Live mode: the account's sync, or null (guest, preview, sync off). Default: the shared account-sync gate. */
  readonly resolveSync?: (account: StreakBadgeAccountInput) => LegacyStreakAccountSync | null;
}

interface StreakBadgeView {
  readonly day: number;
  readonly claimReady: boolean;
  readonly claimCoins: number;
}

export class StreakBadgePresenter {
  private readonly loadBadge: NonNullable<StreakBadgePresenterOptions['loadBadge']>;
  private readonly resolveSync: NonNullable<StreakBadgePresenterOptions['resolveSync']>;
  private readonly live: boolean;
  private sampleClaimReady: boolean;
  private badge: StreakBadgeHandle | null = null;
  private loading = false;
  private shown = false;
  private destroyed = false;
  private claims = 0;
  private lastClaim: StreakClaimOutcome | null = null;
  private sync: LegacyStreakAccountSync | null = null;
  private accountSeen = false;
  private accountStatus: string | null = null;
  private accountUserId: string | null = null;
  private accountPreview = false;

  constructor(private readonly lab: Pick<StreakLabState, 'day' | 'claimReady'> & { readonly mode?: StreakLabState['mode'] }, options: StreakBadgePresenterOptions = {}) {
    this.loadBadge = options.loadBadge ?? (() => import('../ui/streak/streakBadge'));
    this.resolveSync = options.resolveSync ?? resolveLegacyStreakAccountSync;
    // Old callers passed only the sample; no mode = sample, so a missing mode can never reach the server.
    this.live = lab.mode === 'live';
    this.sampleClaimReady = this.live ? false : lab.claimReady;
  }

  /** The coin was tapped. Sample: only the screen flips. Live: one claim call; the server's answer decides. */
  claim(): void {
    if (!this.live) {
      if (!this.sampleClaimReady) return;
      this.sampleClaimReady = false;
      this.claims += 1;
      return;
    }
    const sync = this.sync;
    if (!sync || sync.claiming || !sync.state?.claimable) return;
    this.claims += 1;
    void sync.claim().then((outcome) => { this.lastClaim = outcome; });
  }

  /** A level was finished (once per finish). Live only: records today's play for the signed-in account. */
  notePlayCompleted(account: StreakBadgeAccountInput): void {
    if (this.destroyed || !this.live) return;
    void this.useAccount(account)?.recordPlay();
  }

  frame(input: StreakBadgeFrameInput): void {
    if (this.destroyed) return;
    if (this.live && input.account) this.useAccount(input.account);
    const view = input.visible ? this.view() : null;
    if (view === null) {
      if (this.shown) {
        this.badge?.setVisible(false);
        this.shown = false;
      }
      return;
    }
    const props = this.props(input.header, view);
    if (this.badge) {
      this.badge.update(props);
      if (!this.shown) {
        this.badge.setVisible(true);
        // Back on the menu: read the server again (throttled inside the sync).
        if (this.live) void this.sync?.refresh();
      }
      this.shown = true;
      return;
    }
    if (this.loading) return;
    this.loading = true;
    void this.loadBadge().then(({ mountStreakBadge }) => {
      this.loading = false;
      if (this.destroyed) return;
      this.badge = mountStreakBadge(props);
      this.shown = true;
    }).catch(() => {
      // The badge is optional; the next frame tries again.
      this.loading = false;
    });
  }

  /** Live: follow the session. A new account (or none) swaps the sync; the first sight of one reads its state. */
  private useAccount(account: StreakBadgeAccountInput): LegacyStreakAccountSync | null {
    const status = account.snapshot?.status ?? null;
    const userId = account.snapshot?.userId ?? null;
    const preview = account.preview === true;
    // Per frame: compare fields, allocate nothing while the session is unchanged.
    if (this.accountSeen && status === this.accountStatus && userId === this.accountUserId && preview === this.accountPreview) return this.sync;
    this.accountSeen = true;
    this.accountStatus = status;
    this.accountUserId = userId;
    this.accountPreview = preview;
    this.sync = this.resolveSync(account);
    void this.sync?.refresh();
    return this.sync;
  }

  private view(): StreakBadgeView | null {
    if (!this.live) return { claimCoins: STREAK_CLAIM_COINS, claimReady: this.sampleClaimReady, day: this.lab.day };
    const sync = this.sync;
    const state = sync?.stoppedBy === null ? sync.state : null;
    // No server answer, or an account that has never finished a level: nothing to show (never a made-up streak).
    if (!sync || !state || state.bestStreak <= 0) return null;
    return { claimCoins: state.claimCoins, claimReady: state.claimable && !sync.claiming, day: state.currentStreak };
  }

  private props(header: StreakBadgeHeaderInput, view: StreakBadgeView): StreakBadgeProps {
    return {
      claimCoins: view.claimCoins,
      claimReady: view.claimReady,
      day: view.day,
      onClaim: () => this.claim(),
      slot: resolveStreakBadgeSlot(header)
    };
  }

  describe(): {
    readonly mode: 'live' | 'sample';
    readonly day: number | null;
    readonly claimReady: boolean;
    readonly claims: number;
    readonly shown: boolean;
    readonly lastClaim: StreakClaimOutcome | null;
  } {
    const view = this.view();
    return {
      claimReady: view?.claimReady ?? false,
      claims: this.claims,
      day: view?.day ?? null,
      lastClaim: this.lastClaim,
      mode: this.live ? 'live' : 'sample',
      shown: this.shown
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.badge?.destroy();
    this.badge = null;
  }
}
