/**
 * Play streak badge on the menu (Zac's picks 2026-12-18: symbol C "Star spark", coins B "tap to claim", no border): the
 * one object MenuScene talks to. Built only while the lab switch is on (`?lab=streak`, legacyStreakLab.ts), so with the
 * switch off the menu never constructs any of it and the DOM chunk is never fetched.
 *
 * The streak and the claim are account data that no server owns yet (the SQL proposal is not applied), so this shows the
 * SAMPLE state the lab URL sets. Tapping the coin only flips what is on screen: it pays no coin and keeps nothing on the
 * device. Every failure (a chunk that will not load) leaves the menu with no badge and no error.
 */
import {
  STREAK_CLAIM_COINS,
  resolveStreakBadgeSlot,
  type StreakBadgeHeaderInput
} from '../legacy-runtime/legacyStreakBadge';
import type { StreakLabState } from '../legacy-runtime/legacyStreakLab';
import type { StreakBadgeHandle, StreakBadgeProps } from '../ui/streak/streakBadge';

export interface StreakBadgeFrameInput {
  readonly header: StreakBadgeHeaderInput;
  /** The menu title is on screen (menu mode, no overlay, signed in). */
  readonly visible: boolean;
}

export interface StreakBadgePresenterOptions {
  readonly loadBadge?: () => Promise<{ mountStreakBadge: (props: StreakBadgeProps) => StreakBadgeHandle }>;
}

export class StreakBadgePresenter {
  private readonly loadBadge: NonNullable<StreakBadgePresenterOptions['loadBadge']>;
  private claimReady: boolean;
  private badge: StreakBadgeHandle | null = null;
  private loading = false;
  private shown = false;
  private destroyed = false;
  private claims = 0;

  constructor(private readonly sample: Pick<StreakLabState, 'day' | 'claimReady'>, options: StreakBadgePresenterOptions = {}) {
    this.loadBadge = options.loadBadge ?? (() => import('../ui/streak/streakBadge'));
    this.claimReady = sample.claimReady;
  }

  /** The coin was tapped: it leaves the screen (sample only; nothing is paid or stored). */
  claim(): void {
    if (!this.claimReady) return;
    this.claimReady = false;
    this.claims += 1;
  }

  frame(input: StreakBadgeFrameInput): void {
    if (this.destroyed) return;
    if (!input.visible) {
      if (this.shown) {
        this.badge?.setVisible(false);
        this.shown = false;
      }
      return;
    }
    const props = this.props(input.header);
    if (this.badge) {
      this.badge.update(props);
      if (!this.shown) this.badge.setVisible(true);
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

  private props(header: StreakBadgeHeaderInput): StreakBadgeProps {
    return {
      claimCoins: STREAK_CLAIM_COINS,
      claimReady: this.claimReady,
      day: this.sample.day,
      onClaim: () => this.claim(),
      slot: resolveStreakBadgeSlot(header)
    };
  }

  describe(): { readonly day: number; readonly claimReady: boolean; readonly claims: number; readonly shown: boolean } {
    return { claimReady: this.claimReady, claims: this.claims, day: this.sample.day, shown: this.shown };
  }

  destroy(): void {
    this.destroyed = true;
    this.badge?.destroy();
    this.badge = null;
  }
}
