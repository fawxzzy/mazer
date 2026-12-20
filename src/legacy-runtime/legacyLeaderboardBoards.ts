// Leaderboard boards lab: Level | Streak | Coins | Daily tabs on the leaderboard sheet (build default OFF: players see no change).
//
// Zac's picks 2026-12-18/19: the boards are TABS on the one leaderboard sheet (pick B, layout C underline tabs), the
// sheet ALWAYS opens on the first tab (Level), the streak board ranks the BEST-EVER streak, the coins board ranks
// LIFETIME coins (total earned, never lowered by spending), account-based only, names public, QA accounts hidden like
// the live board.
//
// Why a lab: the two boards read two server functions that are a SQL PROPOSAL (not applied,
// docs/ops/sql-proposals/mazer-boards-20261219, which itself needs the streak-claim proposal first). Until both are
// applied the Streak and Coins tabs show the board's designed "not ready" state; the Level tab is the live board.
//
// Ways in (lab, never player-visible): `?lab=boards` turns the lab on and remembers the SWITCH in localStorage
// (`mazer.lab.boards.v1`), `?lab=off` clears it (the same switch every lab shares). Other labs ride the same URL as
// repeated `lab` params. Mirrors legacyStreakLab.ts exactly.
//
// Pure: no Phaser, no DOM globals, no network. Every storage access is inside try/catch.
import type { LegacyLeaderboardEntry, LegacyLeaderboardSelfRank } from './legacyLeaderboard';
import { DAILY_BOARD_RPC, formatDailyBoardTime } from './legacyLeaderboardDaily';
import {
  compareLegacyProgressionOrdinals,
  resolveLegacyProgressionOrdinal
} from './legacyProgression';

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

/** Full resolution; remembers the switch when the URL asks. Off unless the URL or the stored switch says on. */
export const resolveBoardsLabState = (options: BoardsLabResolveOptions = {}): BoardsLabState => {
  const labs = toParams(options.search).getAll(BOARDS_LAB_QUERY_PARAM);
  let enabled = readBoardsLabStored(options.storage);
  if (labs.includes(BOARDS_LAB_QUERY_OFF)) {
    writeBoardsLabStored(options.storage, false);
    enabled = false;
  } else if (labs.includes(BOARDS_LAB_QUERY_ON)) {
    writeBoardsLabStored(options.storage, true);
    enabled = true;
  }
  return { enabled };
};

/** Reads the real window (guarded); off in node. */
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
}

export const LEGACY_LEADERBOARD_BOARDS: readonly LegacyLeaderboardBoardDef[] = Object.freeze([
  { caption: 'Highest level reached', column: 'LEVEL', emptyBody: null, formatValue: null, id: 'level', label: 'Level', rpc: null, speak: (v: string) => `level ${v}` },
  { caption: 'Longest play streak (days)', column: 'DAYS', emptyBody: 'Play a maze today to start your streak.', formatValue: null, id: 'streak', label: 'Streak', rpc: 'mazer_leaderboard_streak_v1', speak: (v: string) => `${v} ${v === '1' ? 'day' : 'days'}` },
  { caption: 'Coins collected, all time', column: 'COINS', emptyBody: 'Collect a coin in a maze to get on the board.', formatValue: null, id: 'coins', label: 'Coins', rpc: 'mazer_leaderboard_coins_v1', speak: (v: string) => `${v} ${v === '1' ? 'coin' : 'coins'}` },
  { caption: "Today's fastest times", column: 'TIME', emptyBody: "Be the first to finish today's maze.", formatValue: formatDailyBoardTime, id: 'daily', label: 'Daily', rpc: DAILY_BOARD_RPC, speak: (v: string) => `finished in ${v}` }
]);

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

export const buildLegacyLeaderboardBoardTabs = (selected: unknown): LegacyLeaderboardBoardTabsModel => {
  const selectedId = resolveLegacyLeaderboardBoard(selected).id;
  return {
    selectedId,
    tabs: LEGACY_LEADERBOARD_BOARDS.map((board) => ({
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

/**
 * Dev/test-only (runtimeDiagnostics auth fixture): the Level fixture rows re-valued for a board, still strictly in
 * board order (value falls as the position grows). Never reached outside the fixture.
 */
export const reValueLegacyLeaderboardFixture = (
  board: LegacyLeaderboardBoardId,
  answer: LegacyLeaderboardBoardAnswer
): LegacyLeaderboardBoardAnswer => {
  if (board === 'level') return answer;
  if (board === 'daily') {
    // A believable spread of times (whole ms), strictly rising down the board.
    const timeAt = (position: string): string => String(21_437 + (Number(position) * 1_913));
    return {
      entries: answer.entries.map((entry) => ({ ...entry, playerLevel: timeAt(entry.rank) })),
      selfRank: answer.selfRank === null || answer.selfRank.rank === null
        ? answer.selfRank
        : { ...answer.selfRank, playerLevel: timeAt(answer.selfRank.rank) }
    };
  }
  const valueAt = (position: string): string => {
    const n = Number(position);
    return String(board === 'streak' ? Math.max(1, 120 - n) : Math.max(1, 12_480 - (n * 211)));
  };
  return {
    entries: answer.entries.map((entry) => ({ ...entry, playerLevel: valueAt(entry.rank) })),
    selfRank: answer.selfRank === null || answer.selfRank.rank === null
      ? answer.selfRank
      : { ...answer.selfRank, playerLevel: valueAt(answer.selfRank.rank) }
  };
};
