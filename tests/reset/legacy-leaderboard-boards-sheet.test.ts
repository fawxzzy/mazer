/**
 * Boards (build default on since 2026-12-20, tabs only when the server answers; Zac 2026-12-19): Level | Streak | Coins | Daily as underline tabs on the leaderboard
 * sheet. Covers the view (flag off = the live sheet unchanged), the plan geometry at 320 and 390 wide, the painter, and
 * the scene's "always open on the first tab" rule.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { LegacyLeaderboardEntry } from '../../src/legacy-runtime/legacyLeaderboard';
import {
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_COINS_NOTE,
  LEGACY_LEADERBOARD_FIRST_BOARD,
  LEGACY_LEADERBOARD_STREAK_NOTE,
  LEGACY_LEADERBOARD_STREAK_NOTE_DAILY,
  type LegacyLeaderboardBoardId } from '../../src/legacy-runtime/legacyLeaderboardBoards';
import { resetLegacyStreakLoginLiveForTests, setLegacyStreakLoginLive } from '../../src/legacy-runtime/legacyStreakLoginLive';
import { buildLegacyLeaderboardOverlayPlan, type LegacyLeaderboardPlanRect } from '../../src/legacy-runtime/legacyLeaderboardOverlayPlan';
import { buildLegacyLeaderboardViewModel, type LegacyLeaderboardViewState } from '../../src/legacy-runtime/legacyLeaderboardView';
import { LEGACY_UI_MIN_TOUCH_TARGET } from '../../src/legacy-runtime/legacyUiStandards';
import { LEADERBOARD_BOARD_TAB_NAME_PREFIX, paintLeaderboardModeHeader } from '../../src/render/leaderboardSheetHeaderView';

const entries = (count: number): LegacyLeaderboardEntry[] => (
  Array.from({ length: count }, (_, i) => ({ isRequestingUser: false, playerLevel: String(90 - i), rank: String(i + 1), username: `player${i + 1}` }))
);

const state = (patch: Partial<LegacyLeaderboardViewState> = {}): LegacyLeaderboardViewState => ({
  entries: entries(20),
  errorMessage: null,
  online: true,
  selfRank: { hasUsername: true, playerLevel: '1', rank: '57' },
  selfUsername: 'qa-player',
  signedIn: true,
  status: 'ready',
  usernameGate: 'ok',
  ...patch
});

// The Streak copy is pinned here as it reads once the login SQL is live; the gate itself is pinned in
// legacyLeaderboardBoardsWording.test.ts (and the plan test below covers both wordings).
beforeEach(() => setLegacyStreakLoginLive(true));
afterEach(() => resetLegacyStreakLoginLiveForTests());

const headerControlFor =(width: number): LegacyLeaderboardPlanRect => ({ height: 40, left: width - 56, top: 12, width: 40 });
const BOARD_IDS: LegacyLeaderboardBoardId[] = ['level', 'streak', 'coins', 'daily'];
const WIDTHS: Array<[number, number]> = [[320, 568], [390, 844]];
const planFor = (board: LegacyLeaderboardBoardId | null, width: number, height: number, patch: Partial<LegacyLeaderboardViewState> = {}) => (
  buildLegacyLeaderboardOverlayPlan(buildLegacyLeaderboardViewModel(state(patch), { board }), width, height, {}, { headerControl: headerControlFor(width) })
);

describe('boards lab view', () => {
  test('flag off (board null or omitted) is the live sheet exactly: no board tabs, same model', () => {
    for (const patch of [{}, { status: 'loading' as const }, { entries: [], status: 'empty' as const }, { status: 'error' as const }]) {
      const live = buildLegacyLeaderboardViewModel(state(patch));
      expect(live.boardTabs).toBeNull();
      expect(buildLegacyLeaderboardViewModel(state(patch), { board: null })).toEqual(live);
    }
  });

  test('the first tab is Level, and the Level board keeps the live caption, column and spoken unit', () => {
    expect(LEGACY_LEADERBOARD_FIRST_BOARD).toBe('level');
    const view = buildLegacyLeaderboardViewModel(state(), { board: LEGACY_LEADERBOARD_FIRST_BOARD });
    const live = buildLegacyLeaderboardViewModel(state());
    expect(view.boardTabs?.tabs.map((tab) => [tab.id, tab.label, tab.selected])).toEqual([
      ['level', 'Level', true], ['streak', 'Streak', false], ['coins', 'Coins', false], ['daily', 'Daily', false]
    ]);
    expect(view.columns).toEqual(live.columns);
    expect(view.rows).toEqual(live.rows);
  });

  test('Streak and Coins: own column, caption and spoken unit (singular at 1)', () => {
    const streak = buildLegacyLeaderboardViewModel(state(), { board: 'streak' });
    expect(streak.columns?.level).toBe('DAYS');
    expect(streak.modeHeader?.caption).toBe('Best login streak');
    expect(streak.modeHeader?.eyebrow).toBe('STREAK');
    expect(streak.rows[0]?.accessibilityLabel).toBe('Position 1, player1, 90 days');
    expect(streak.selfRow?.accessibilityLabel).toBe('You are at position 57, 1 day.');
    const coins = buildLegacyLeaderboardViewModel(state(), { board: 'coins' });
    expect(coins.columns?.level).toBe('COINS');
    expect(coins.rows[0]?.accessibilityLabel).toBe('Position 1, player1, 90 coins');
    expect(coins.selfRow?.accessibilityLabel).toBe('You are at position 57, 1 coin.');
    expect(coins.boardTabs?.tabs.find((tab) => tab.selected)?.id).toBe('coins');
  });

  test('empty Streak / Coins boards say how to get on them; loading and error keep the tabs so the player can switch', () => {
    for (const def of LEGACY_LEADERBOARD_BOARDS.filter((board) => board.emptyBody !== null)) {
      const empty = buildLegacyLeaderboardViewModel(state({ entries: [], status: 'empty' }), { board: def.id });
      expect(empty.state?.text).toBe(def.emptyBody);
      expect(empty.boardTabs).not.toBeNull();
    }
    expect(buildLegacyLeaderboardViewModel(state({ status: 'loading' }), { board: 'streak' }).boardTabs).not.toBeNull();
    expect(buildLegacyLeaderboardViewModel(state({ status: 'error' }), { board: 'coins' }).boardTabs).not.toBeNull();
  });
});

describe('boards lab plan geometry (320 and 390 wide)', () => {
  test('flag off: no board tabs in the plan', () => {
    for (const [width, height] of WIDTHS) {
      expect(planFor(null, width, height).modeHeader?.boardTabs).toBeNull();
    }
  });

  test('four equal contiguous tabs span the strip, each a full touch target, labels fit on one line', () => {
    for (const [width, height] of WIDTHS) {
      for (const board of BOARD_IDS) {
        const header = planFor(board, width, height).modeHeader!;
        const tabs = header.boardTabs!;
        expect(tabs.map((tab) => tab.id)).toEqual(BOARD_IDS);
        expect(tabs[0]!.rect.left).toBe(header.rect.left);
        expect(tabs[tabs.length - 1]!.rect.left + tabs[tabs.length - 1]!.rect.width).toBe(header.rect.left + header.rect.width);
        for (let i = 0; i < tabs.length; i += 1) {
          const tab = tabs[i]!;
          expect(tab.rect.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
          expect(tab.rect.width).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
          expect(Number.isInteger(tab.rect.left) && Number.isInteger(tab.rect.width)).toBe(true);
          if (i > 0) {
            expect(tab.rect.left).toBe(tabs[i - 1]!.rect.left + tabs[i - 1]!.rect.width);
          }
          // One line: a generous 9 px per glyph at 15 px bold still fits the label box.
          expect(tab.label.maxWidth).toBeGreaterThanOrEqual(tab.label.text.length * 9);
          expect(tab.label.centerX).toBeGreaterThan(tab.rect.left);
          expect(tab.label.centerX).toBeLessThan(tab.rect.left + tab.rect.width);
          expect(tab.selected).toBe(tab.id === board);
        }
        expect(header.tabItem).toEqual(tabs.find((tab) => tab.id === board)!.rect);
      }
    }
  });
});

describe('boards lab painter', () => {
  type Painted = { color: number; bold: boolean; name: string; text: string };
  const fakeHost = () => {
    const texts: Painted[] = [];
    const graphics = {
      fillRoundedRect: () => graphics, fillStyle: () => graphics, lineBetween: () => graphics,
      lineStyle: () => graphics, setData: () => graphics, setName: () => graphics
    };
    return {
      host: {
        addGraphics: () => graphics as never,
        addText: (_x: number, _y: number, text: string, color: number, _f: number, _o: number, _m: number, options: { bold?: boolean } = {}) => {
          const painted = { bold: options.bold === true, color, name: '', text } as Painted & { setName: (name: string) => Painted };
          painted.setName = (name: string) => { painted.name = name; return painted; };
          texts.push(painted);
          return painted as never;
        },
        textPadX: 8
      },
      texts
    };
  };
  const colors = { caption: 2, dot: 3, eyebrow: 1, number: 4, rule: 5, ruleAlpha: 1, word: 6 };

  test('one named label per tab: selected mint + bold, the others muted; the returned eyebrow is the selected label', () => {
    const { host, texts } = fakeHost();
    const header = planFor('streak', 390, 844).modeHeader!;
    const out = paintLeaderboardModeHeader(host, header, colors) as unknown as { eyebrow: Painted };
    const tabs = texts.filter((t) => t.name.startsWith(LEADERBOARD_BOARD_TAB_NAME_PREFIX));
    expect(tabs.map((t) => [t.name, t.text, t.color, t.bold])).toEqual([
      ['leaderboard-board-tab-level', 'Level', colors.caption, false],
      ['leaderboard-board-tab-streak', 'Streak', colors.eyebrow, true],
      ['leaderboard-board-tab-coins', 'Coins', colors.caption, false],
      ['leaderboard-board-tab-daily', 'Daily', colors.caption, false]
    ]);
    expect(out.eyebrow.name).toBe('leaderboard-board-tab-streak');
    expect(texts.some((t) => t.name === 'leaderboard-mode-eyebrow')).toBe(false);
  });

  test('flag off paints the single live eyebrow and no board tabs', () => {
    const { host, texts } = fakeHost();
    paintLeaderboardModeHeader(host, planFor(null, 390, 844).modeHeader!, colors);
    expect(texts.filter((t) => t.name.startsWith(LEADERBOARD_BOARD_TAB_NAME_PREFIX))).toEqual([]);
    expect(texts.filter((t) => t.name === 'leaderboard-mode-eyebrow')).toHaveLength(1);
  });
});

describe('MenuScene boards wiring (source pins)', () => {
  const source = readFileSync(join(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');

  test('every leaderboard open resets to the first tab before it loads', () => {
    const open = source.slice(source.indexOf("if (kind === 'leaderboard') {"));
    const reset = open.indexOf('this.leaderboardBoard = LEGACY_LEADERBOARD_FIRST_BOARD;');
    expect(reset).toBeGreaterThan(0);
    expect(reset).toBeLessThan(open.indexOf('void this.loadLeaderboard();'));
  });

  test('the board reaches the view only through the capability resolver (tabs only when a second board is present), and the loader picks the board RPC off Level', () => {
    expect(source).toContain('board: resolveLegacyLeaderboardActiveBoard(this.leaderboardBoardsLab, this.leaderboardBoard)');
    expect(source).toContain('availableBoards: getLegacyLeaderboardAvailableBoards()');
    expect(source).toContain('fetchLegacyLeaderboardBoard(board, this.authSnapshot)');
    expect(source).toContain('private readonly leaderboardBoardsLab = resolveBoardsLabStateFromWindow().enabled;');
  });
});

describe('boards note (what the number counts)', () => {
  test('Streak and Coins carry their one sentence in every phase; Level and the old sheet carry none', () => {
    const phases: Array<Partial<LegacyLeaderboardViewState>> = [{}, { status: 'loading' }, { entries: [], status: 'empty' }, { status: 'error' }];
    for (const patch of phases) {
      expect(buildLegacyLeaderboardViewModel(state(patch), { board: 'streak' }).boardNote).toBe(LEGACY_LEADERBOARD_STREAK_NOTE);
      expect(buildLegacyLeaderboardViewModel(state(patch), { board: 'coins' }).boardNote).toBe(LEGACY_LEADERBOARD_COINS_NOTE);
      expect(buildLegacyLeaderboardViewModel(state(patch), { board: 'level' }).boardNote).toBeNull();
      expect(buildLegacyLeaderboardViewModel(state(patch), { board: null }).boardNote).toBeNull();
      expect(buildLegacyLeaderboardViewModel(state(patch)).boardNote).toBeNull();
    }
  });

  test('the plan reserves the note inside the mode header, so the card is taller by the note and nothing overlaps', () => {
    // Both Streak wordings: login (SQL live) and the longer Daily one shown before the login SQL answers.
    for (const [width, height, live] of WIDTHS.flatMap(([w, h]) => [[w, h, true], [w, h, false]] as const)) {
      setLegacyStreakLoginLive(live);
      const streakNote = live ? LEGACY_LEADERBOARD_STREAK_NOTE : LEGACY_LEADERBOARD_STREAK_NOTE_DAILY;
      const level = planFor('level', width, height).modeHeader!;
      expect(level.note).toBeNull();
      for (const board of ['streak', 'coins'] as const) {
        const plan = planFor(board, width, height);
        const header = plan.modeHeader!;
        const note = header.note!;
        expect(note.text).toBe(board === 'streak' ? streakNote : LEGACY_LEADERBOARD_COINS_NOTE);
        expect(note.lines).toBeGreaterThanOrEqual(1);
        expect(note.height).toBeGreaterThanOrEqual(note.lines * note.lineHeight);
        expect(note.left).toBeGreaterThanOrEqual(header.rect.left);
        expect(note.left + note.maxWidth).toBeLessThanOrEqual(header.rect.left + header.rect.width);
        expect(note.top).toBeGreaterThanOrEqual(header.rect.top);
        expect(note.top + note.height).toBeLessThanOrEqual(header.rect.top + header.rect.height);
        // the header with a note is taller than the Level header by at least the note's own height
        expect(header.rect.height).toBeGreaterThanOrEqual(level.rect.height + note.height);
      }
    }
  });
});
