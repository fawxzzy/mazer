/**
 * Play streak badge on the menu (Zac's picks 2026-12-18: symbol C "Star spark", coins B "tap to claim", no border): the
 * one object MenuScene talks to. Built only when the streak mode is not `off` (legacyStreakLab.ts); the DOM chunk is
 * fetched only once there is something to show.
 *
 * Two sources, never mixed:
 *  - `live` (the build default): the signed-in account's REAL server state (legacyStreakSync.ts). No answer yet, a guest,
 *    Level Preview or a stopped sync (the functions are missing, an account mismatch) = no badge. An account that has
 *    never finished a level shows the grey day-0 badge ("0", pick R20 A, owner bug 2026-12-20). A finished level records today's play (notePlayCompleted). The claim tap calls the
 *    server and shows its answer. Pay out on tap (Zac 2026-12-19): a `claimed` / `already_claimed` answer pulls the
 *    account coin balance right away (legacyStreakCoinPayout.ts). The server adds the claimed coins to that balance once
 *    the payout SQL is applied; the client never adds them itself (no double count).
 *  - `sample` (demo links `?lab=streak&streakDay=N`): the URL's sample state. Tapping the coin only flips what is on
 *    screen: no call, nothing paid, nothing kept on the device.
 * Every failure (a chunk that will not load, a server that does not answer) leaves the menu with no badge and no error.
 */
import type { LegacyAccountSyncGateInput } from '../legacy-runtime/legacyAccountSync';
import { resolveLegacyStreakAccountSync } from '../legacy-runtime/legacyAccountSync';
import { registerAccountStreakDay } from '../legacy-runtime/legacyAccountStreakDay';
import {
  STREAK_CLAIM_COINS,
  resolveStreakBadgeSlot,
  type StreakBadgeHeaderInput
} from '../legacy-runtime/legacyStreakBadge';
import { pullCoinsAfterStreakClaim } from '../legacy-runtime/legacyStreakCoinPayout';
import type { StreakLabState } from '../legacy-runtime/legacyStreakLab';
import type { LegacyStreakAccountSync, StreakClaimOutcome } from '../legacy-runtime/legacyStreakSync';
import type { StreakBadgeHandle, StreakBadgeProps } from '../ui/streak/streakBadge';

/** Who is playing, for the live source (the same gate input every account sync uses). */
export type StreakBadgeAccountInput = Pick<LegacyAccountSyncGateInput, 'snapshot' | 'preview'>;

/** Why a live badge is not shown (see `hiddenReason`). */
export type StreakBadgeHiddenReason = 'no-account' | 'no-answer' | `stopped:${string}`;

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
  /** Live mode: a claim answered for `userId`. Default: pull the account coin balance when it may have changed. */
  readonly pullCoins?: (userId: string, outcome: StreakClaimOutcome) => Promise<unknown>;
}

interface StreakBadgeView {
  readonly day: number;
  /** The server says this account has never finished a level (best streak 0): day 0, grey. */
  readonly neverStarted: boolean;
  readonly claimReady: boolean;
  readonly claimCoins: number;
}

export class StreakBadgePresenter {
  private readonly loadBadge: NonNullable<StreakBadgePresenterOptions['loadBadge']>;
  private readonly resolveSync: NonNullable<StreakBadgePresenterOptions['resolveSync']>;
  private readonly pullCoins: NonNullable<StreakBadgePresenterOptions['pullCoins']>;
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
  /** Hands the badge's own number to the Daily screens (one streak, no second counter). */
  private readonly unregisterStreakDay: () => void;

  constructor(private readonly lab: Pick<StreakLabState, 'day' | 'claimReady'> & { readonly mode?: StreakLabState['mode'] }, options: StreakBadgePresenterOptions = {}) {
    this.loadBadge = options.loadBadge ?? (() => import('../ui/streak/streakBadge'));
    this.resolveSync = options.resolveSync ?? resolveLegacyStreakAccountSync;
    this.pullCoins = options.pullCoins ?? pullCoinsAfterStreakClaim;
    // Old callers passed only the sample; no mode = sample, so a missing mode can never reach the server.
    this.live = lab.mode === 'live';
    this.sampleClaimReady = this.live ? false : lab.claimReady;
    this.unregisterStreakDay = registerAccountStreakDay(() => this.view()?.day ?? null);
  }

  /**
   * The coin was tapped. Sample: only the screen flips (nothing paid, no call). Live: one claim call; the server's answer
   * decides, and every answer goes to `pullCoins` (which pulls the balance only for `claimed` / `already_claimed`). The
   * pull runs even if the menu closed meanwhile: the coins were paid on the server either way.
   */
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
    const userId = sync.userId;
    void sync.claim().then((outcome) => {
      this.lastClaim = outcome;
      return this.pullCoins(userId, outcome);
    }).catch(() => {
      // Quiet: the balance catches up on the next maze install or sync.
    });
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
    if (!this.live) return { claimCoins: STREAK_CLAIM_COINS, claimReady: this.sampleClaimReady, day: this.lab.day, neverStarted: false };
    const sync = this.sync;
    const state = sync?.stoppedBy === null ? sync.state : null;
    // Only "no server answer yet" (or a stopped sync) hides the badge: never a made-up streak. An answer of 0 / 0 is a real
    // answer and shows the grey day-0 badge (owner bug 2026-12-20: the old best-streak > 0 gate hid it from every account
    // that had not yet finished a level, so a player could not tell the streak existed).
    if (!sync || !state) return null;
    return { claimCoins: state.claimCoins, claimReady: state.claimable && !sync.claiming, day: state.currentStreak, neverStarted: state.bestStreak === 0 };
  }

  private props(header: StreakBadgeHeaderInput, view: StreakBadgeView): StreakBadgeProps {
    return {
      claimCoins: view.claimCoins,
      claimReady: view.claimReady,
      day: view.day,
      neverStarted: view.neverStarted,
      onClaim: () => this.claim(),
      slot: resolveStreakBadgeSlot(header)
    };
  }

  /**
   * Why the badge has nothing to show (live only; null = there is a view). One call answers "why do I not see my streak":
   * `no-account` (guest / no session), `stopped:<reason>` (sync gave up, e.g. unavailable when the SQL is missing), or
   * `no-answer` (signed in, the server has not answered yet). An answer of 0 / 0 is NOT a reason: it shows the day-0 badge.
   */
  hiddenReason(): StreakBadgeHiddenReason | null {
    if (!this.live) return null;
    const sync = this.sync;
    if (!sync) return 'no-account';
    if (sync.stoppedBy !== null) return `stopped:${sync.stoppedBy}`;
    return sync.state ? null : 'no-answer';
  }

  describe(): {
    readonly mode: 'live' | 'sample';
    readonly day: number | null;
    readonly claimReady: boolean;
    readonly claims: number;
    readonly hiddenReason: StreakBadgeHiddenReason | null;
    readonly shown: boolean;
    readonly lastClaim: StreakClaimOutcome | null;
  } {
    const view = this.view();
    return {
      claimReady: view?.claimReady ?? false,
      claims: this.claims,
      day: view?.day ?? null,
      hiddenReason: this.hiddenReason(),
      lastClaim: this.lastClaim,
      mode: this.live ? 'live' : 'sample',
      shown: this.shown
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.unregisterStreakDay();
    this.badge?.destroy();
    this.badge = null;
  }
}
