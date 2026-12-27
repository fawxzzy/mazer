import './streakBadge.css';
import { STREAK_BADGE_FIT_STEPS, buildStreakClaimLabel, buildStreakClaimText, buildStreakClaimedAnnouncement, buildStreakLabel, tierOfStreak, type StreakBadgeFit } from '../../legacy-runtime/legacyStreakBadge';
import { buildClaimCoinSvg, buildSparkSvg, buildStreakColourVars } from './streakArt';

/**
 * Play streak badge (Zac's picks 2026-12-18): the Star spark symbol + the day number, and while a daily coin waits the
 * tap-to-claim coin with "+N" (no border); after a paid claim the "+N" flash for a few seconds (bug 2026-12-27). Lab only: loaded on demand by src/render/streakBadgePresenter.ts, never in the
 * boot bundle, and only when the lab switch is on (legacyStreakLab.ts).
 *
 * The badge is not interactive except for the claim button. It shows account data handed in by the presenter; it reads and
 * writes no storage. Copy comes from legacyStreakBadge.ts, colours from streakArt.ts.
 */

export interface StreakBadgeSlot {
  readonly left: number;
  readonly top: number;
  readonly height: number;
  /** The badge must end left of this x; the "+N" text, then the symbol size, give way when it does not. */
  readonly maxRight: number;
}

export interface StreakBadgeProps {
  /** Streak day count (0 = broken, or never started: see `neverStarted`). */
  readonly day: number;
  /** Day 0 of an account that has never finished a level (R20 A, the grey "0" badge). Only changes the screen reader label. */
  readonly neverStarted?: boolean;
  /** A daily coin is waiting: the claim coin shows. */
  readonly claimReady: boolean;
  readonly claimCoins: number;
  readonly slot: StreakBadgeSlot;
  /** The claim coin was tapped (the presenter flips `claimReady`). */
  readonly onClaim?: () => void;
  /**
   * The "+N" a claim just paid (bug 2026-12-27): shown by the presenter for a few seconds, `fading` for the last 400 ms,
   * then null. Not a button and never a lasting state; null or absent = nothing.
   */
  readonly earned?: StreakBadgeEarned | null;
}

export interface StreakBadgeEarned {
  readonly coins: number;
  readonly fading: boolean;
}

export interface StreakBadgeHandle {
  readonly element: HTMLElement;
  update(props: StreakBadgeProps): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

export const STREAK_BADGE_CLASS = 'mazer-streak-badge';

/** The badge's inner markup (symbol, number, claim). Pure: tested as a string. `uid` keeps svg gradient ids unique. */
export const buildStreakBadgeMarkup = (input: {
  readonly day: number;
  readonly claimReady: boolean;
  readonly claimCoins: number;
  readonly uid: string;
  readonly earned?: StreakBadgeEarned | null;
}): string => {
  const day = Math.max(0, Math.trunc(Number.isFinite(input.day) ? input.day : 0));
  const tier = tierOfStreak(day);
  const claim = input.claimReady
    ? `<button type="button" class="mzs-claim" aria-label="${buildStreakClaimLabel(input.claimCoins)}">${buildClaimCoinSvg()}<span class="mzs-claim-text" aria-hidden="true">${buildStreakClaimText(input.claimCoins)}</span></button>`
    : '';
  // The paid "+N": the same coin and text, but no button, no pulse; the live region says it once (mountStreakBadge).
  const earned = !input.claimReady && input.earned
    ? `<span class="mzs-earned${input.earned.fading ? ' is-fading' : ''}" aria-hidden="true">${buildClaimCoinSvg()}<span class="mzs-claim-text">${buildStreakClaimText(input.earned.coins)}</span></span>`
    : '';
  return `${buildSparkSvg(tier, input.uid)}<b class="mzs-n" aria-hidden="true">${day}</b>${claim}${earned}`;
};

let nextUid = 0;

export const mountStreakBadge = (initial: StreakBadgeProps, ownerDocument: Document = document): StreakBadgeHandle => {
  nextUid += 1;
  const uid = String(nextUid);
  const root = ownerDocument.createElement('div');
  root.className = STREAK_BADGE_CLASS;
  root.dataset.mazerComponent = 'StreakBadge';
  root.setAttribute('role', 'group');
  const live = ownerDocument.createElement('span');
  live.className = 'mzs-sr';
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');

  let latest = initial;
  let last = '';
  let hadEarned = false;
  let visible = true;

  root.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('.mzs-claim')) latest.onClaim?.();
  });

  const draw = (props: StreakBadgeProps, fit: StreakBadgeFit): void => {
    const day = Math.max(0, Math.trunc(Number.isFinite(props.day) ? props.day : 0));
    const tier = tierOfStreak(day);
    root.className = `${STREAK_BADGE_CLASS} mzs-t${tier}${fit === 'full' ? '' : ` is-fit-${fit}`}`;
    root.setAttribute('style', `left:${Math.round(props.slot.left)}px;top:${Math.round(props.slot.top)}px;height:${Math.round(props.slot.height)}px;${visible ? '' : 'visibility:hidden;'}${buildStreakColourVars(tier)}`);
    root.setAttribute('aria-label', buildStreakLabel(day, props.neverStarted === true));
    const body = ownerDocument.createElement('div');
    body.innerHTML = buildStreakBadgeMarkup({ claimCoins: props.claimCoins, claimReady: props.claimReady, day, earned: props.earned ?? null, uid });
    root.replaceChildren(...Array.from(body.childNodes), live);
  };

  const fits = (props: StreakBadgeProps): boolean => !root.isConnected || root.getBoundingClientRect().right <= props.slot.maxRight;

  const update = (props: StreakBadgeProps): void => {
    latest = props;
    const { onClaim: _onClaim, ...rest } = props;
    void _onClaim;
    const key = JSON.stringify(rest);
    if (key === last) return;
    last = key;
    // Said once, when a claim really paid (the "+N" appears), never on a tap that has no answer yet or failed.
    const hasEarned = Boolean(props.earned);
    if (hasEarned && !hadEarned && props.earned) live.textContent = buildStreakClaimedAnnouncement(props.earned.coins);
    hadEarned = hasEarned;
    for (const step of STREAK_BADGE_FIT_STEPS) {
      draw(props, step);
      if (fits(props)) return;
    }
  };

  update(initial);
  ownerDocument.body.append(root);
  // The first measure needs the element in the page.
  if (!fits(latest)) {
    for (const step of STREAK_BADGE_FIT_STEPS) {
      draw(latest, step);
      if (fits(latest)) break;
    }
  }
  return {
    destroy: () => root.remove(),
    element: root,
    setVisible: (next) => {
      visible = next;
      root.style.visibility = next ? '' : 'hidden';
    },
    update
  };
};
