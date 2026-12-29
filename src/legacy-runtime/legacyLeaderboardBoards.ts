// Leaderboard boards: Level | Daily | Coins | Streak tabs on the leaderboard sheet (order Zac 2026-12-29; build default
// ON since 2026-12-20; the tabs still show ONLY when the server functions exist, see legacyLeaderboardBoardsLive.ts).
//
// Zac's picks 2026-12-18/19: the boards are TABS on the one leaderboard sheet (pick B, layout C underline tabs), the
// sheet ALWAYS opens on the first tab (Level), the streak board ranks the BEST-EVER streak, the coins board ranks
// LIFETIME coins (total earned, never lowered by spending), account-based only, names public, QA accounts hidden like
// the live board.
//
// Live = build default ON + a capability probe. The boards read three server functions that are a SQL PROPOSAL (not
// applied, docs/ops/sql-proposals/mazer-boards-20261219, which itself needs the streak-claim and daily-maze proposals
// first). While a function is absent the sheet is exactly the old one: no tabs, no error, the live Level board. The
// first leaderboard open of a session probes; a board whose function answers gets its tab, so the tabs light up by
// themselves once the owner applies the SQL.
//
// Switch (mirrors legacyStreakLab.ts): BOARDS_BUILD_DEFAULT = true. `?lab=off` turns the boards off for that load (and
// clears the remembered switch); `?lab=boards` remembers the switch in localStorage (`mazer.lab.boards.v1`), which
// matters only in a build whose default is off. Other labs ride the same URL as repeated `lab` params.
//
// Pure: no Phaser, no DOM globals, no network. Every storage access is inside try/catch.
import type { LegacyLeaderboardEntry, LegacyLeaderboardSelfRank } from './legacyLeaderboard';
import { DAILY_BOARD_RPC, LEGACY_LEADERBOARD_DAILY_TOP_N, formatDailyBoardTime } from './legacyLeaderboardDaily';
import {
  compareLegacyProgressionOrdinals,
  resolveLegacyProgressionOrdinal
} from './legacyProgression';

/** Build switch: true = the Streak and Coins tabs appear once their server function exists. */
export const BOARDS_BUILD_DEFAULT = true;

export const BOARDS_LAB_QUERY_PARAM = 'lab';
export const BOARDS_LAB_QUERY_ON = 'boards';
export const BOARDS_LAB_QUERY_OFF = 'off';
export const BOARDS_LAB_STORAGE_KEY = 'mazer.lab.boards.v1';
export const BOARDS_LAB_STORED_ON = 'on';

export type BoardsLabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface BoardsLabState {
  readonly enabled: boolean;
}

const toParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

export const readBoardsLabStored = (storage?: BoardsLabStorage | null): boolean => {
  if (!storage) return false;
  try {
    return storage.getItem(BOARDS_LAB_STORAGE_KEY) === BOARDS_LAB_STORED_ON;
  } catch {
    return false;
  }
};

export const writeBoardsLabStored = (storage: BoardsLabStorage | null | undefined, on: boolean): void => {
  if (!storage) return;
  try {
    if (on) storage.setItem(BOARDS_LAB_STORAGE_KEY, BOARDS_LAB_STORED_ON);
    else storage.removeItem(BOARDS_LAB_STORAGE_KEY);
  } catch {
    // Not remembered; this load still honours the query.
  }
};

export interface BoardsLabResolveOptions {
  readonly search?: string | URLSearchParams | null;
  readonly storage?: BoardsLabStorage | null;
}

/** Full resolution; remembers the switch when the URL asks. On by the build default, the stored switch or `?lab=boards`; `?lab=off` wins. */
export const resolveBoardsLabState = (options: BoardsLabResolveOptions = {}): BoardsLabState => {
  const labs = toParams(options.search).getAll(BOARDS_LAB_QUERY_PARAM);
  let enabled = BOARDS_BUILD_DEFAULT || readBoardsLabStored(options.storage);
  if (labs.includes(BOARDS_LAB_QUERY_OFF)) {
    writeBoardsLabStored(options.storage, false);
    enabled = false;
  } else if (labs.includes(BOARDS_LAB_QUERY_ON)) {
    writeBoardsLabStored(options.storage, true);
    enabled = true;
  }
  return { enabled };
};

/** Reads the real window (guarded); the build default in node. */
export const resolveBoardsLabStateFromWindow = (): BoardsLabState => {
  let search: string | null = null;
  let storage: Storage | null = null;
  try {
    if (typeof window !== 'undefined') {
      search = window.location.search;
      storage = window.localStorage;
    }
  } catch {
    // No storage: the query still counts for this load.
  }
  return resolveBoardsLabState({ search, storage });
};

/* ------------------------------------------------------------------ */
/* Boards                                                              */
/* ------------------------------------------------------------------ */

export type LegacyLeaderboardBoardId = 'level' | 'streak' | 'coins' | 'daily';

/**
 * The meaning line under the tabs, one per board (Zac 2026-12-29, verbatim): the ONE place this copy lives. The board
 * table below, the old single-board sheet header (legacyLeaderboardView.ts LEGACY_LEADERBOARD_MODE_CAPTIONS) and every
 * test read it from here (tests/legacy-runtime/legacyLeaderboardBoards.test.ts pins the four strings and that no other
 * source file spells an old caption).
 */
export const LEGACY_LEADERBOARD_CAPTIONS: Readonly<Record<LegacyLeaderboardBoardId, string>> = Object.freeze({
  coins: 'Total coins earned',
  daily: 'Daily level rankings',
  level: 'Highest level rankings',
  streak: 'Longest Login Streak'
});

/**
 * The tab order painted left to right (Zac 2026-12-29: "Level (Endless), Daily, Coins, Streak"). LEGACY_LEADERBOARD_BOARDS
 * follows it, and so does everything built from that table (the tab strip, the capability probe's available list).
 */
export const LEGACY_LEADERBOARD_BOARD_ORDER: readonly LegacyLeaderboardBoardId[] = Object.freeze(['level', 'daily', 'coins', 'streak']);

/**
 * The Coins board's note: the SAME text is the note under the tab, the Help row's answer and the proposal README line
 * (tests/legacy-runtime/legacyLeaderboardBoardsWording.test.ts greps all three), so the tab can never promise something
 * the Help row or the SQL does not. The Streak board has NO note (Zac 2026-12-29: "Streak gets only that line, no note
 * under it"); its Help row has its own answer below.
 */
export const LEGACY_LEADERBOARD_COINS_NOTE = 'Counts every coin you have ever earned. Spending coins never lowers it.';
/**
 * The Help row "Streak board" answer (not a tab note: the Streak tab shows only its caption). The streak counts logins
 * only (Zac 2026-12-29); the board ranks each player's best-ever login streak (mazer_leaderboard_streak_v1 reads
 * mazer_streak_states.best_streak, docs/ops/sql-proposals/mazer-streak-login-20261227, applied 2026-12-27).
 */
export const LEGACY_LEADERBOARD_STREAK_HELP_ANSWER = 'Ranks your longest run of days signed in back to back. Finishing a maze does not add a day, and a missed day starts a new run at 1.';

export interface LegacyLeaderboardBoardDef {
  readonly id: LegacyLeaderboardBoardId;
  /** Tab label (as painted, the options-page wording Zac picked). */
  readonly label: string;
  /** The meaning line under the tabs. */
  readonly caption: string;
  /** The value column caption. */
  readonly column: string;
  /** Spoken unit for one row: `${value} ${unit}` (`level 12`, `7 days`, `1,204 coins`). */
  readonly speak: (valueText: string) => string;
  /** The server function (null = the live Level board's own two calls). */
  readonly rpc: string | null;
  /** The empty board's one line (null = the live board's own copy). */
  readonly emptyBody: string | null;
  /** How the value paints (null = grouped decimals). The Daily board shows a time (`0:21.437`), not a count. */
  readonly formatValue: ((valueText: string) => string) | null;
  /** The plain-words sentence under the meaning line: what the number counts (null = none). */
  readonly note: string | null;
  /** Rows the sheet shows (null = the sheet's own LEGACY_LEADERBOARD_TOP_N). The Daily board lists its top 100. */
  readonly topN: number | null;
}

const BOARD_DEFS: Readonly<Record<LegacyLeaderboardBoardId, LegacyLeaderboardBoardDef>> = Object.freeze({
  coins: { caption: LEGACY_LEADERBOARD_CAPTIONS.coins, column: 'COINS', emptyBody: 'Collect a coin in a maze to get on the board.', formatValue: null, id: 'coins', label: 'Coins', note: LEGACY_LEADERBOARD_COINS_NOTE, rpc: 'mazer_leaderboard_coins_v1', speak: (v: string) => `${v} ${v === '1' ? 'coin' : 'coins'}`, topN: null },
  daily: { caption: LEGACY_LEADERBOARD_CAPTIONS.daily, column: 'TIME', emptyBody: "Be the first to finish today's maze.", formatValue: formatDailyBoardTime, id: 'daily', label: 'Daily', note: null, rpc: DAILY_BOARD_RPC, speak: (v: string) => `finished in ${v}`, topN: LEGACY_LEADERBOARD_DAILY_TOP_N },
  level: { caption: LEGACY_LEADERBOARD_CAPTIONS.level, column: 'LEVEL', emptyBody: null, formatValue: null, id: 'level', label: 'Level', note: null, rpc: null, speak: (v: string) => `level ${v}`, topN: null },
  // The login streak, unconditionally (Zac 2026-12-29): the board ranks the best-ever login streak; no note under it.
  streak: { caption: LEGACY_LEADERBOARD_CAPTIONS.streak, column: 'DAYS', emptyBody: 'Sign in on back-to-back days to build a streak.', formatValue: null, id: 'streak', label: 'Streak', note: null, rpc: 'mazer_leaderboard_streak_v1', speak: (v: string) => `${v} ${v === '1' ? 'day' : 'days'}`, topN: null }
});

/** The boards in tab order (LEGACY_LEADERBOARD_BOARD_ORDER). */
export const LEGACY_LEADERBOARD_BOARDS: readonly LegacyLeaderboardBoardDef[] = Object.freeze(
  LEGACY_LEADERBOARD_BOARD_ORDER.map((id) => Object.freeze(BOARD_DEFS[id]))
);

/** The sheet ALWAYS opens on this tab (no tab memory, Zac 2026-12-19). */
export const LEGACY_LEADERBOARD_FIRST_BOARD: LegacyLeaderboardBoardId = 'level';

export const resolveLegacyLeaderboardBoard = (id: unknown): LegacyLeaderboardBoardDef => (
  LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === id) ?? LEGACY_LEADERBOARD_BOARDS[0]!
);

export interface LegacyLeaderboardBoardTab {
  readonly id: LegacyLeaderboardBoardId;
  readonly label: string;
  readonly selected: boolean;
  readonly accessibilityLabel: string;
}

export interface LegacyLeaderboardBoardTabsModel {
  readonly selectedId: LegacyLeaderboardBoardId;
  readonly tabs: readonly LegacyLeaderboardBoardTab[];
}

/**
 * `available` = the boards whose server function answered the capability probe (the Level board is always there).
 * Omitted = all four, in LEGACY_LEADERBOARD_BOARD_ORDER (the pure model's own default, used by tests and the lab fixture).
 */
export const buildLegacyLeaderboardBoardTabs = (
  selected: unknown,
  available?: readonly LegacyLeaderboardBoardId[]
): LegacyLeaderboardBoardTabsModel => {
  const shown = LEGACY_LEADERBOARD_BOARDS.filter((board) => (
    board.id === LEGACY_LEADERBOARD_FIRST_BOARD || available === undefined || available.includes(board.id)
  ));
  const selectedId = (shown.find((board) => board.id === selected) ?? shown[0]!).id;
  return {
    selectedId,
    tabs: shown.map((board) => ({
      accessibilityLabel: `${board.label} board${board.id === selectedId ? ', selected' : ''}`,
      id: board.id,
      label: board.label,
      selected: board.id === selectedId
    }))
  };
};

/* ------------------------------------------------------------------ */
/* Answer parsing (mazer_leaderboard_coins_v1 / _streak_v1, jsonb)      */
/* ------------------------------------------------------------------ */

export interface LegacyLeaderboardBoardAnswer {
  readonly entries: readonly LegacyLeaderboardEntry[];
  readonly selfRank: LegacyLeaderboardSelfRank | null;
}

/**
 * `{rows: [{rank, username, value, isRequestingUser}], self: null | {rank, value, hasUsername}}` into the live board's
 * entry shape (the value rides in `playerLevel`, a decimal string). A malformed row is dropped; a malformed answer is
 * an empty board. `self` with no rank (not listed: hidden, unnamed or zero) is null, so the sheet shows the dash row.
 */
export const parseLegacyLeaderboardBoardAnswer = (data: unknown): LegacyLeaderboardBoardAnswer => {
  const root = data !== null && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
  const rows = Array.isArray(root.rows) ? root.rows : [];
  const entries: LegacyLeaderboardEntry[] = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const position = resolveLegacyProgressionOrdinal(r.rank);
    const value = resolveLegacyProgressionOrdinal(r.value);
    if (
      position === null || value === null || typeof r.username !== 'string'
      || compareLegacyProgressionOrdinals(position, '1') < 0 || compareLegacyProgressionOrdinals(value, '1') < 0
    ) continue;
    entries.push({ isRequestingUser: r.isRequestingUser === true, playerLevel: value, rank: position, username: r.username });
  }
  let selfRank: LegacyLeaderboardSelfRank | null = null;
  const self = root.self;
  if (self !== null && typeof self === 'object' && !Array.isArray(self)) {
    const s = self as Record<string, unknown>;
    const position = s.rank === null ? null : resolveLegacyProgressionOrdinal(s.rank);
    const value = resolveLegacyProgressionOrdinal(s.value);
    if (position !== null && value !== null && s.hasUsername === true && compareLegacyProgressionOrdinals(position, '1') >= 0) {
      selfRank = { hasUsername: true, playerLevel: value, rank: position };
    }
  }
  return { entries, selfRank };
};

/** Fixture tie groups (positions 2-3 and 6-8 share a value and so share the first position's rank: 1, 2, 2, 4, 5, 6, 6, 6, 9). */
const fixtureTieStart = (position: number): number => (position === 3 ? 2 : position === 7 || position === 8 ? 6 : position);

/** The fixture's own place when the Level fixture puts the player outside its list: past the Daily top 100, like the real board. */
export const LEGACY_LEADERBOARD_DAILY_FIXTURE_OUTSIDE_RANK = 412;

/**
 * Dev/test-only (runtimeDiagnostics auth fixture): the re-valued Daily fixture filled out to the Daily top (100 rows, tie
 * groups kept), and a player the Level fixture left outside its list moved past rank 100 so the pinned own-rank row can be
 * seen below a full list. Never reached outside the fixture.
 */
export const fillLegacyLeaderboardDailyFixture = (answer: LegacyLeaderboardBoardAnswer): LegacyLeaderboardBoardAnswer => {
  const timeAt = (position: number): string => String(21_437 + (fixtureTieStart(position) * 1_913));
  const own = answer.entries.some((entry) => entry.isRequestingUser);
  const entries = [...answer.entries];
  for (let position = entries.length + 1; position <= LEGACY_LEADERBOARD_DAILY_TOP_N; position += 1) {
    entries.push({ isRequestingUser: false, playerLevel: timeAt(position), rank: String(fixtureTieStart(position)), username: `player-${position}` });
  }
  const selfRank = answer.selfRank !== null && answer.selfRank.rank !== null && !own
    ? { ...answer.selfRank, playerLevel: timeAt(LEGACY_LEADERBOARD_DAILY_FIXTURE_OUTSIDE_RANK), rank: String(LEGACY_LEADERBOARD_DAILY_FIXTURE_OUTSIDE_RANK) }
    : answer.selfRank;
  return { entries, selfRank };
};

/**
 * Dev/test-only (runtimeDiagnostics auth fixture): the Level fixture rows re-valued for a board, in board order (the
 * value never rises as the position grows) with a few TIES so the shared-rank rows can be seen: tied rows carry the
 * same value and the same rank, and the next rank skips ahead like the server's rank(). Never reached outside the fixture.
 */
export const reValueLegacyLeaderboardFixture = (
  board: LegacyLeaderboardBoardId,
  answer: LegacyLeaderboardBoardAnswer
): LegacyLeaderboardBoardAnswer => {
  if (board === 'level') return answer;
  if (board === 'daily') {
    // A believable spread of times (whole ms), rising down the board, with the same tie groups as the other boards (the
    // server's competition ranking): tied rows carry the same time and the first position's rank.
    const timeAt = (position: string): string => String(21_437 + (fixtureTieStart(Number(position)) * 1_913));
    return {
      entries: answer.entries.map((entry) => ({ ...entry, playerLevel: timeAt(entry.rank), rank: String(fixtureTieStart(Number(entry.rank))) })),
      selfRank: answer.selfRank === null || answer.selfRank.rank === null
        ? answer.selfRank
        : { ...answer.selfRank, playerLevel: timeAt(answer.selfRank.rank), rank: String(fixtureTieStart(Number(answer.selfRank.rank))) }
    };
  }
  const valueAt = (position: string): string => {
    const n = fixtureTieStart(Number(position));
    return String(board === 'streak' ? Math.max(1, 120 - n) : Math.max(1, 12_480 - (n * 211)));
  };
  return {
    entries: answer.entries.map((entry) => ({
      ...entry,
      playerLevel: valueAt(entry.rank),
      rank: String(fixtureTieStart(Number(entry.rank)))
    })),
    selfRank: answer.selfRank === null || answer.selfRank.rank === null
      ? answer.selfRank
      : { ...answer.selfRank, playerLevel: valueAt(answer.selfRank.rank) }
  };
};
