/**
 * The Daily done picture's numbers and words (MAZER-CHAL-001: B "Place ring", Zac's pick 2026-12-18): how much of today's
 * field you beat, "#7 of 1,310" in the top 100 (gold) or "Top 32% / #412" outside it, and the honest "Faster than N%" line.
 * Pure. The ring itself is drawn by the shared share card (src/ui/shareCard/, dailyShareCard.ts); the old in-screen SVG
 * builder went with the old Daily screen.
 */

export interface DailyPlaceRingFacts {
  /** Share of the field you beat, 0..1 (1 when you are the only finisher). */
  readonly beat: number;
  /** "Top N%" (whole percent, at least 1). */
  readonly topPercent: number;
  /** Place 1..100 shows "#N of field" in gold; outside the top 100 the ring shows "Top N%". */
  readonly inTop: boolean;
}

/** Pure numbers behind the ring (tested in tests/ui/dailyDoneImage.test.ts). */
export const dailyPlaceRingFacts = (rank: number, field: number): DailyPlaceRingFacts => {
  const safeField = Math.max(1, field);
  const safeRank = Math.min(Math.max(1, rank), safeField);
  const beat = safeField > 1 ? (safeField - safeRank) / (safeField - 1) : 1;
  return { beat, inTop: safeRank <= 100, topPercent: Math.max(1, Math.ceil((safeRank / safeField) * 100)) };
};

/** Honest comparison copy: rank 1 is first place, never "Faster than 100%" (you cannot be faster than yourself). */
export const dailyBeatCopy = (rank: number, field: number): { readonly badge: string; readonly caption: string } => {
  if (Math.floor(rank) <= 1) return { badge: 'First place', caption: "First place among today's players" };
  const pct = Math.floor(dailyPlaceRingFacts(rank, field).beat * 100);
  return { badge: `Faster than ${pct}%`, caption: `Faster than ${pct}% of today's players` };
};

export const dailyStreakLabel = (streak: number): string => (
  streak >= 2 ? `${streak}-day streak` : streak === 1 ? 'Streak started' : 'Play tomorrow to start a streak'
);
