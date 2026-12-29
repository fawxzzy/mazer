/**
 * Login streak badge on the menu (Zac's picks 2026-12-18: symbol C "Star spark", coins B "tap to claim", no border): the
 * one object MenuScene talks to. Built only when the streak mode is not `off` (legacyStreakLab.ts); the DOM chunk is
 * fetched only once there is something to show.
 *
 * Two sources, never mixed:
 *  - `live` (the build default): the signed-in account's REAL server state (legacyStreakSync.ts). No answer yet, a guest,
 *    Level Preview or a stopped sync (the functions are missing, an account mismatch) = no badge. The streak counts days
 *    signed in (Zac 2026-12-27): the first sight of the account each day records it, a signed-in account always shows
 *    at least day 1 (the grey day-0 badge of pick R20 A is retired). A finished level adds nothing (notePlayCompleted
 *    only matters while the login SQL is missing). The claim tap calls the
 *    server and shows its answer. Pay out on tap (Zac 2026-12-19): a `claimed` / `already_claimed` answer pulls the
 *    account coin balance right away (legacyStreakCoinPayout.ts). The server adds the claimed coins to that balance once
 *    the payout SQL is applied; the client never adds them itself (no double count).
 *  - `sample` (demo links `?lab=streak&streakDay=N`): the URL's sample state. Tapping the coin only flips what is on
 *    screen: no call, nothing paid, nothing kept on the device.
 * Every failure (a chunk that will not load, a server that does not answer) leaves the menu with no badge and no error.
 *
 * The daily coin (bug 2026-12-27, the "+ coin" stayed on screen all day): in `auto` mode (the default) the first menu frame
 * with a claim waiting sends that claim once (per account + server day) and a paid answer shows "+N" for
 * STREAK_EARNED_SHOW_MS, then fades and is gone; leaving the menu drops it at once. The server's last claim day is the
 * "seen" marker, so a reload or another device has nothing to show; tomorrow's claim shows again. A failed automatic claim
 * falls back to the tap coin (no coin is lost, no retry loop). `tap` mode (`?streakCoin=tap`) is the 2026-12-18 tap coin.
 */
import type { LegacyAccountSyncGateInput } from '../legacy-runtime/legacyAccountSync';
import { resolveLegacyStreakAccountSync } from '../legacy-runtime/legacyAccountSync';
import { registerAccountStreakDay } from '../legacy-runtime/legacyAccountStreakDay';
import {
  STREAK_CLAIM_COINS,
  resolveStreakBadgeSlot,
  resolveStreakEarnedPhase,
  type StreakBadgeHeaderInput,
  type StreakEarnedPhase
} from '../legacy-runtime/legacyStreakBadge';
import { pullCoinsAfterStreakClaim } from '../legacy-runtime/legacyStreakCoinPayout';
import type { StreakClaimMode, StreakLabState } from '../legacy-runtime/legacyStreakLab';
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
  /** Clock for the "+N" flash (ms). Default: performance.now(). */
  readonly now?: () => number;
}

const defaultNow = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

/** Pure: the login-streak day a signed-in account shows. Today is a signed-in day, so never below 1. */
export const signedInStreakDay = (serverStreak: number): number => (
  Number.isFinite(serverStreak) && serverStreak >= 1 ? Math.floor(serverStreak) : 1
);

interface StreakBadgeView {
  readonly day: number;
  /** Sample only (a live signed-in badge is always day 1 or more, Zac 2026-12-27). */
  readonly neverStarted: boolean;
  readonly claimReady: boolean;
  readonly claimCoins: number;
}

export class StreakBadgePresenter {
  private readonly loadBadge: NonNullable<StreakBadgePresenterOptions['loadBadge']>;
  private readonly resolveSync: NonNullable<StreakBadgePresenterOptions['resolveSync']>;
  private readonly pullCoins: NonNullable<StreakBadgePresenterOptions['pullCoins']>;
  private readonly now: () => number;
  private readonly live: boolean;
  /** `auto`: the menu collects a waiting coin itself; `tap`: the coin waits for a tap (legacyStreakLab.ts). */
  private readonly claimMode: StreakClaimMode;
  /** Claims this presenter already sent on its own (auto), by account + server day: never a second automatic call. */
  private readonly autoClaimed = new Set<string>();
  /** The "+N" of a claim that paid while the menu was up: when the answer came and how many coins. Null = nothing. */
  private earned: { readonly coins: number; readonly startedAt: number } | null = null;
  /** The last frame had the menu up (the flash only starts, and only lives, while it is). */
  private onMenu = false;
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

  constructor(
    private readonly lab: Pick<StreakLabState, 'day' | 'claimReady'> & { readonly mode?: StreakLabState['mode']; readonly claimMode?: StreakClaimMode },
    options: StreakBadgePresenterOptions = {}
  ) {
    this.loadBadge = options.loadBadge ?? (() => import('../ui/streak/streakBadge'));
    this.resolveSync = options.resolveSync ?? resolveLegacyStreakAccountSync;
    this.pullCoins = options.pullCoins ?? pullCoinsAfterStreakClaim;
    this.now = options.now ?? defaultNow;
    // Old callers passed only the sample; no mode = sample, so a missing mode can never reach the server.
    this.live = lab.mode === 'live';
    // MenuScene passes the resolved lab state (default `auto`); a caller without one keeps the tap coin.
    this.claimMode = lab.claimMode ?? 'tap';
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
      this.startEarned(STREAK_CLAIM_COINS);
      return;
    }
    const sync = this.sync;
    if (!sync || sync.claiming || !sync.state?.claimable) return;
    this.claims += 1;
    const userId = sync.userId;
    const coins = sync.state.claimCoins;
    void sync.claim().then((outcome) => {
      this.lastClaim = outcome;
      // Only a claim that paid just now flashes "+N" (already_claimed = another device or tab took it: nothing to show).
      if (outcome === 'claimed' && !this.destroyed && this.sync === sync) this.startEarned(coins);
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
    // A new UTC day while the app stays open (left on the menu over midnight): the owed login goes out once, before any
    // automatic claim below, so a claim never runs on yesterday's answer.
    if (this.live) this.sync?.noteClientDay();
    this.onMenu = input.visible;
    // Left the menu: the "+N" flash is over for good. It never waits for the player to come back.
    if (!input.visible) this.earned = null;
    else this.autoClaim();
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

  /**
   * The claim this account could take right now, as `userId|server day` (sample: `sample`), or null (nothing claimable, or
   * a claim already out). One key per account per UTC claim day: a new day is a new claim.
   */
  private claimKey(): string | null {
    if (!this.live) return this.sampleClaimReady ? 'sample' : null;
    const sync = this.sync;
    const state = sync?.stoppedBy === null ? sync.state : null;
    if (!sync || !state || !state.claimable || sync.claiming) return null;
    return `${sync.userId}|${state.today}`;
  }

  /**
   * Auto mode, menu up: a waiting coin is collected once, by the same server claim a tap sends (the server pays; this
   * presenter never adds coins). Never sent twice for one claim key: if it fails, the tap coin shows instead (fallback).
   */
  private autoClaim(): void {
    if (this.claimMode !== 'auto') return;
    const key = this.claimKey();
    if (key === null || this.autoClaimed.has(key)) return;
    this.autoClaimed.add(key);
    this.claim();
  }

  /** Shows the tap coin? Tap mode: whenever something is claimable. Auto mode: only after the automatic claim was tried. */
  private tapCoinShown(): boolean {
    const key = this.claimKey();
    return key !== null && (this.claimMode === 'tap' || this.autoClaimed.has(key));
  }

  private startEarned(coins: number): void {
    // A claim answered after the player left the menu shows nothing (the coins are paid either way).
    if (this.onMenu) this.earned = { coins, startedAt: this.now() };
  }

  /** Where the "+N" flash is now; a finished one is dropped (it never comes back). */
  private earnedPhase(): StreakEarnedPhase {
    if (this.earned === null) return 'gone';
    const phase = resolveStreakEarnedPhase(this.now() - this.earned.startedAt);
    if (phase === 'gone') this.earned = null;
    return phase;
  }

  private view(): StreakBadgeView | null {
    if (!this.live) return { claimCoins: STREAK_CLAIM_COINS, claimReady: this.tapCoinShown(), day: this.lab.day, neverStarted: false };
    const sync = this.sync;
    const state = sync?.stoppedBy === null ? sync.state : null;
    // Only "no server answer yet" (or a stopped sync) hides the badge: never a made-up streak. A LOGIN streak (Zac
    // 2026-12-27): this account is signed in today, so today is a login day and the streak is at least 1. A server 0 (the
    // login SQL not applied yet, or a held answer from before midnight) still shows day 1, never the grey day-0 badge.
    // Missed-day reset (Zac 2026-12-29): a held answer from an earlier client day with a full day missed reads 0 (so day
    // 1), never yesterday's number, until the owed login answers.
    if (!sync || !state) return null;
    const current = sync.currentStreakNow() ?? state.currentStreak;
    return { claimCoins: state.claimCoins, claimReady: this.tapCoinShown(), day: signedInStreakDay(current), neverStarted: false };
  }

  private props(header: StreakBadgeHeaderInput, view: StreakBadgeView): StreakBadgeProps {
    const phase = this.earnedPhase();
    return {
      claimCoins: view.claimCoins,
      claimReady: view.claimReady,
      day: view.day,
      earned: this.earned === null || phase === 'gone' ? null : { coins: this.earned.coins, fading: phase === 'fade' },
      neverStarted: view.neverStarted,
      onClaim: () => this.claim(),
      slot: resolveStreakBadgeSlot(header)
    };
  }

  /**
   * Why the badge has nothing to show (live only; null = there is a view). One call answers "why do I not see my streak":
   * `no-account` (guest / no session), `stopped:<reason>` (sync gave up, e.g. unavailable when the SQL is missing), or
   * `no-answer` (signed in, the server has not answered yet). An answer of 0 / 0 is NOT a reason: it shows day 1 (login streak).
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
    readonly claimMode: StreakClaimMode;
    /** The "+N" flash: `show`, `fade`, or null (none, or over). */
    readonly earned: Exclude<StreakEarnedPhase, 'gone'> | null;
  } {
    const view = this.view();
    const phase = this.earnedPhase();
    return {
      claimMode: this.claimMode,
      claimReady: view?.claimReady ?? false,
      claims: this.claims,
      day: view?.day ?? null,
      earned: phase === 'gone' ? null : phase,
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
