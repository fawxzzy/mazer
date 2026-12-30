/**
 * Pure share text for the Daily results card. No clock, no DOM, no maze: the Mazer Generator's maze is not square and
 * carries no Daily-only wrap tiles, so the text takes the facts (day, size, whether Switches were played) and an optional
 * spoiler-free route grid that the caller squeezed from the played maze (shareCardModel.ts builds it for the card).
 */
export const SHARE_GRID_SIZE = 7;

export const SHARE_CELL = { visited: '🟩', empty: '⬛', switchTile: '🟨', goal: '🏁', start: '🟦' } as const;

export const formatDailyTime = (timeMs: number): string => {
  const total = Math.max(0, Math.round(timeMs));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const tenths = Math.floor((total % 1000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
};

export interface DailyShareInput {
  readonly dateKey: string;
  /** The played maze's size label, or null when unknown (a reload). */
  readonly size: string | null;
  readonly hasSwitch: boolean;
  readonly moves: string;
  readonly timeMs: number;
  /** Server place; null when the player is outside the placed list or the day is not final. */
  readonly place: number | null;
  readonly streak: number;
  /** The route grid rows, or null (no grid is ever invented). */
  readonly grid: readonly string[] | null;
}

export const dailyShareText = (input: DailyShareInput): string => {
  const head = `Mazer Daily ${input.dateKey}${input.size !== null ? ` · ${input.size}` : ''}${input.hasSwitch ? ' · Switch' : ''}`;
  const stats = `${formatDailyTime(input.timeMs)} · ${input.moves.length} moves${input.place ? ` · #${input.place}` : ''}`;
  const streak = input.streak > 1 ? `\n${input.streak}-day streak` : '';
  return `${head}\n${stats}${streak}${input.grid !== null ? `\n${input.grid.join('\n')}` : ''}`;
};
