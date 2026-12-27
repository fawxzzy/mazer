/**
 * Play streak badge, pure model (Zac's picks 2026-12-18: symbol C "Star spark", coins B "tap to claim", no border on the
 * claim). Build default ON (legacyStreakLab.ts, `live` mode: the account's real server streak); `?lab=off` turns it off for a load.
 *
 * Owns three things and no DOM:
 *  - the tier of a streak (the badge grows with the day count),
 *  - the one place the badge sits: the empty top-left header slot, level with the gear, mirrored from it,
 *  - the copy (screen reader labels) and the fit steps the DOM layer walks when the title is close.
 *
 * Streak days and the claim state are account data (a server owns them; the streak SQL is applied), never device
 * data: this module never reads or writes storage.
 */
import { resolveLegacyHeaderControlFrame, LEGACY_HEADER_EDGE_INSET_MIN_PX } from './legacyHeaderControl';
import { resolveLegacyMinHitRect } from './legacyHitTarget';
import { resolveLegacyGlyphWordLayout, resolveLegacyMenuPathTitleLayout, resolveLegacyMenuTitleFontSize } from './legacyMenuTitle';
import { isLegacyStreakLoginLive } from './legacyStreakLoginLive';

/** Coins one daily claim pays (the lab sample; the real amount belongs to the server once the SQL is applied). */
export const STREAK_CLAIM_COINS = 3;

export const STREAK_TIER_COUNT = 8;
/** Day ranges the eight looks cover: Broken, 1-2, 3-6, 7-13, 14-29, 30-99, 100-364, 365+. */
export const STREAK_TIER_NAMES: readonly string[] = ['Broken', 'Day 1-2', 'Day 3-6', 'Day 7-13', 'Day 14-29', 'Day 30-99', 'Day 100-364', 'Day 365+'];

/** 0 = broken (no streak running), 1..7 by the day count. */
export const tierOfStreak = (day: number): number => {
  const d = Number.isFinite(day) ? Math.trunc(day) : 0;
  if (d <= 0) return 0;
  if (d < 3) return 1;
  if (d < 7) return 2;
  if (d < 14) return 3;
  if (d < 30) return 4;
  if (d < 100) return 5;
  if (d < 365) return 6;
  return 7;
};

/** Horizontal padding inside the badge (css px): the symbol sits this far in from the slot's left edge. */
export const STREAK_BADGE_PAD_PX = 4;
/** Gap kept between the badge and the title wordmark on its right (css px). */
export const STREAK_BADGE_TITLE_GAP_PX = 6;
/** Smallest slot left: the symbol never starts nearer the edge than the header's own minimum inset (10 px). */
export const STREAK_BADGE_MIN_LEFT_PX = LEGACY_HEADER_EDGE_INSET_MIN_PX - STREAK_BADGE_PAD_PX;

/**
 * Fit steps, tried in order until the badge ends left of the title: `full` (symbol, number, coin and "+N"), `coin` (the
 * "+N" text drops; the coin stays and stays tappable and labelled), `small` (the symbol and number shrink too).
 */
export type StreakBadgeFit = 'full' | 'coin' | 'small';
export const STREAK_BADGE_FIT_STEPS: readonly StreakBadgeFit[] = ['full', 'coin', 'small'];

export interface StreakBadgeHeaderInput {
  readonly width: number;
  readonly height: number;
  readonly hudHeight: number;
  readonly hudTop: number;
  readonly safeArea?: { left?: number; right?: number };
  readonly sizeScale?: number;
  /** The menu title's centre and reserve height (the layout's titleX / titleY / titleReserveHeight). */
  readonly titleX: number;
  readonly titleY: number;
  readonly titleReserveHeight: number;
}

export interface StreakBadgeSlot {
  /** Fixed-position box, css px (the 44 px tap row the gear's mirror image occupies). */
  readonly left: number;
  readonly top: number;
  readonly height: number;
  /** The badge must end left of this x (the wordmark's left edge minus the gap). */
  readonly maxRight: number;
}

const TITLE_WORD = 'MAZER';

/** Left edge (css px) of the drawn MAZER wordmark for this layout: the same geometry MenuScene draws it with. */
export const resolveMenuTitleLeftPx = (input: Pick<StreakBadgeHeaderInput, 'titleX' | 'titleY' | 'titleReserveHeight'>): number => {
  const path = resolveLegacyMenuPathTitleLayout(input.titleX, input.titleY, resolveLegacyMenuTitleFontSize(input.titleReserveHeight));
  // The glyph word is rebuilt from a 7-row bitmap at the path title's own height (MenuScene.drawLegacyMenuPathTitle).
  const cell = Math.max(1, Math.round(path.height / 7));
  return resolveLegacyGlyphWordLayout(TITLE_WORD, path.left + path.width / 2, path.top + path.height / 2, cell).left;
};

/**
 * Where the badge sits: the leading header control's slot (the mirror of the settings gear), as its 44 px tap row.
 * 390 x 844: left 33, top 9, height 44 (the measured frame of the picked options page). Narrow phones keep the symbol
 * at the header's 10 px edge inset.
 */
export const resolveStreakBadgeSlot = (input: StreakBadgeHeaderInput): StreakBadgeSlot => {
  const frame = resolveLegacyHeaderControlFrame({
    height: input.height,
    hudHeight: input.hudHeight,
    hudTop: input.hudTop,
    placement: 'leading',
    safeArea: input.safeArea,
    sizeScale: input.sizeScale,
    width: input.width
  });
  const hit = resolveLegacyMinHitRect(frame, { height: input.height, width: input.width });
  return {
    height: Math.round(hit.height),
    left: Math.round(Math.max(hit.left, STREAK_BADGE_MIN_LEFT_PX)),
    maxRight: Math.round(resolveMenuTitleLeftPx(input) - STREAK_BADGE_TITLE_GAP_PX),
    top: Math.round(hit.top)
  };
};

/**
 * Screen reader label of the symbol. The streak counts days signed in (Zac 2026-12-27), so a live signed-in badge is
 * always day 1 or more; day 0 only appears in the URL sample (`neverStarted` = no streak yet, not a broken one).
 * Release-order gate (review of #951): it says "login" only once mazer_streak_login_v1 answered (legacyStreakLoginLive.ts);
 * before that the stored streak still grows on a finished level, so the label is the plain "Streak N days".
 */
export const buildStreakLabel = (day: number, neverStarted = false, loginLive: boolean = isLegacyStreakLoginLive()): string => {
  const d = Math.max(0, Math.trunc(Number.isFinite(day) ? day : 0));
  if (!loginLive) {
    if (d <= 0) return neverStarted ? 'No streak yet' : 'Streak broken';
    return `Streak ${d} ${d === 1 ? 'day' : 'days'}`;
  }
  if (d <= 0) return neverStarted ? 'No login streak yet. Sign in to start one' : 'Login streak broken';
  return `Login streak ${d} ${d === 1 ? 'day' : 'days'}`;
};

export const buildStreakClaimLabel = (coins: number = STREAK_CLAIM_COINS): string => `Claim ${coins} coins`;
export const buildStreakClaimedAnnouncement = (coins: number = STREAK_CLAIM_COINS): string => `${coins} coins claimed`;
/** The visible chip text. */
export const buildStreakClaimText = (coins: number = STREAK_CLAIM_COINS): string => `+${coins}`;

/**
 * The "+N" a claim just paid (Zac's bug 2026-12-27: the "+ coin" next to the streak stayed forever). It is a moment, not a
 * state: on screen for STREAK_EARNED_SHOW_MS, then a STREAK_EARNED_FADE_MS fade (Reduce Motion: no fade, it just goes),
 * then gone. Leaving the menu drops it at once and it never comes back for that claim: the claim itself (the server's
 * last claim day for the account) is the "already seen" marker, so another device or a reload has nothing to show.
 */
export const STREAK_EARNED_SHOW_MS = 4000;
export const STREAK_EARNED_FADE_MS = 400;
export type StreakEarnedPhase = 'show' | 'fade' | 'gone';

/** Pure: where the "+N" flash is, `elapsedMs` after the claim answer arrived. A clock that went backwards reads as `show`. */
export const resolveStreakEarnedPhase = (elapsedMs: number): StreakEarnedPhase => {
  if (!Number.isFinite(elapsedMs)) return 'gone';
  if (elapsedMs < STREAK_EARNED_SHOW_MS) return 'show';
  return elapsedMs < STREAK_EARNED_SHOW_MS + STREAK_EARNED_FADE_MS ? 'fade' : 'gone';
};
