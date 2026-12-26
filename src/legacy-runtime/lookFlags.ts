/**
 * Look flags (2026-12-26): three small look changes Zac has not picked yet, each behind ONE query flag whose default is
 * today's look. The shipped build never sets them, so merging this module changes nothing for a player; the options page
 * (and a phone check) opens the real app with one flag to compare.
 *
 *   ?lookMailGap=a|b|c|d   header: gap between the Mail envelope and the Menu button (a = today, b +4 px, c +8 px, d +12 px)
 *   ?lookModePeek=a|b|c|d  mode picker: how much of the next card (Daily) peeks in (a = today)
 *   ?lookDemoLevel=a|b|c|d home screen big number during the menu demo (a = today, b = "DEMO LEVEL" caption under it, c = hidden
 *                          while the demo runs, d = pinned to the player's own level)
 *
 * Any other value, a missing flag or an unparsable search string is option `a` (today). When a pick is made the winning
 * option becomes the code path, this module and the three CSS blocks are deleted, and tests/architecture/look-flags-contained
 * .test.ts (which keeps these flag names out of every other source file) is retired with it.
 * Pure: no Phaser or DOM; the caller hands in the query string. `readLookFlags()` is the one place that reads the real URL.
 */
export type LookOption = 'a' | 'b' | 'c' | 'd';

export const LOOK_OPTIONS: readonly LookOption[] = Object.freeze(['a', 'b', 'c', 'd'] as const);

export const LOOK_MAIL_GAP_PARAM = 'lookMailGap';
export const LOOK_MODE_PEEK_PARAM = 'lookModePeek';
export const LOOK_DEMO_LEVEL_PARAM = 'lookDemoLevel';

export interface LookFlags {
  readonly mailGap: LookOption;
  readonly modePeek: LookOption;
  readonly demoLevel: LookOption;
}

export const TODAY_LOOK_FLAGS: LookFlags = Object.freeze({ demoLevel: 'a', mailGap: 'a', modePeek: 'a' });

const parseOption = (value: string | null): LookOption => (
  value === 'b' || value === 'c' || value === 'd' ? value : 'a'
);

export const resolveLookFlags = (search: string): LookFlags => {
  try {
    const params = new URLSearchParams(search);
    return {
      demoLevel: parseOption(params.get(LOOK_DEMO_LEVEL_PARAM)),
      mailGap: parseOption(params.get(LOOK_MAIL_GAP_PARAM)),
      modePeek: parseOption(params.get(LOOK_MODE_PEEK_PARAM))
    };
  } catch {
    return TODAY_LOOK_FLAGS;
  }
};

let cachedFlags: LookFlags | null = null;

/** The flags of the running page (read once; the URL does not change while the app runs). */
export const readLookFlags = (): LookFlags => {
  if (cachedFlags === null) {
    cachedFlags = typeof window === 'undefined' ? TODAY_LOOK_FLAGS : resolveLookFlags(window.location.search);
  }
  return cachedFlags;
};

/** Extra clear space (css px) between the Mail envelope and the Menu button block. a = today (0). */
export const LOOK_MAIL_GAP_EXTRA_PX: Readonly<Record<LookOption, number>> = Object.freeze({ a: 0, b: 4, c: 8, d: 12 });

export const resolveLookMailGapExtraPx = (option: LookOption): number => LOOK_MAIL_GAP_EXTRA_PX[option];

/** What the home screen's big number does while the menu demo (not the player) is on the board. */
export type LookDemoLevelMode = 'today' | 'caption' | 'hidden' | 'player';

export const resolveLookDemoLevelMode = (option: LookOption): LookDemoLevelMode => (
  option === 'b' ? 'caption' : option === 'c' ? 'hidden' : option === 'd' ? 'player' : 'today'
);

/** The caption word drawn under the number for option b of the demo level (tile-glyph letters only). */
export const LOOK_DEMO_LEVEL_CAPTION = 'DEMO LEVEL';
