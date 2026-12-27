// The ONE account streak the Daily screens read (picks D1-A, 2026-12-20): the menu badge's own number, never a second counter.
//
// The menu streak badge (src/render/streakBadgePresenter.ts) is the only thing that knows the account streak: the signed-in
// account's server LOGIN streak in live mode (at least 1 for a signed-in account, Zac 2026-12-27), the URL sample in demo
// mode, nothing for a guest or before the server answers. It registers a reader here while it exists; the Daily card in the mode selector and the Daily
// results read it through `readAccountStreakDay()`, so the chip, the done image and the badge can never disagree.
//
// Pure: no Phaser, no DOM. A null answer means "no streak to show" (hide the chip), never 0 and never a made-up number.

export type AccountStreakDayReader = () => number | null;

let reader: AccountStreakDayReader | null = null;

/** Registers the badge's reader (one at a time; the newest wins). Returns the function that removes exactly this one. */
export const registerAccountStreakDay = (next: AccountStreakDayReader): (() => void) => {
  reader = next;
  return () => {
    if (reader === next) reader = null;
  };
};

/** The streak day the menu badge shows right now, or null when it shows none. */
export const readAccountStreakDay = (): number | null => {
  if (reader === null) return null;
  try {
    const day = reader();
    return typeof day === 'number' && Number.isFinite(day) && day >= 1 ? Math.floor(day) : null;
  } catch {
    return null;
  }
};
