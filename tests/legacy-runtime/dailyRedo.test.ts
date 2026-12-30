import { describe, expect, it } from 'vitest';
import {
  DAILY_REDO_BUILD_DEFAULT,
  DAILY_REDO_PAY_LABEL,
  DAILY_REDO_STORAGE_KEY,
  DAILY_REDO_SIZE_BY_WEEKDAY,
  DAILY_REDO_START_SIZE,
  applyDailySizePreviewLadder,
  resolveDailyRedoEnterAction,
  resolveDailyUpcomingTry,
  resolveDailyResultsBoardShift,
  resolveDailyRedoFlag,
  resolveDailyRedoPlayAction,
  keepDailyRedoSnapshot,
  resolveDailySizePreviewLadder
} from '../../src/legacy-runtime/dailyRedo';
import { buildDailyRedoCardStats } from '../../src/legacy-runtime/legacyDailyCard';
import { DAILY_SIZE_BY_WEEKDAY } from '../../src/legacy-runtime/dailyCalendar';
import { DAILY_MODE_SIZE_BY_WEEKDAY, dailyModeSizeForDate } from '../../src/legacy-runtime/mazerGeneratorModes';
import { createDailyGameRun } from '../../src/legacy-runtime/dailyGameRun';
import { createLegacyMazeGenerationJobInput, runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyMazeGenerationProfileForProgression, resolveLegacyProgressionGenerationScale, resolveLegacyProgressionScaleDetail } from '../../src/legacy-runtime/legacyProgression';
import { LEGACY_BOARD_SIZE_RULE_LATEST, resolveLegacyBoardDimensions, resolveLegacyBoardScaleForRule } from '../../src/legacy-runtime/legacyBoardScale';
import { normalizeGridDimension } from '../../src/legacy-runtime/legacyMaze';
import { DAILY_RETRY_COST_COINS } from '../../src/legacy-runtime/dailyRetryContract';
import { createDailyStubServer } from '../../src/legacy-runtime/dailyStubServer';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, removeItem: (k: string) => void map.delete(k), setItem: (k: string, v: string) => void map.set(k, v), map };
};

const snap = (over: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: null, board: null, busy: false, day: '2026-12-28', dayStatus: 'open' as DailyTrySnapshot['dayStatus'],
  last: null, localReason: null, mode: 'server', notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0,
  triesUsed: 0, tryNo: null, tryStatus: null, ...over
});

describe('daily redo flag (Zac playtest 2026-12-28)', () => {
  it('ships on (Zac 2026-12-30: Daily live) and ?dailyRedo=off still turns it off for a load', () => {
    expect(DAILY_REDO_BUILD_DEFAULT).toBe(true);
    expect(resolveDailyRedoFlag({ search: '' })).toBe(true);
    expect(resolveDailyRedoFlag({ search: '?lab=daily' })).toBe(true);
    expect(resolveDailyRedoFlag({ search: '?dailyRedo=off' })).toBe(false);
  });
  it('?dailyRedo=on turns it on and remembers it; ?dailyRedo=off clears it', () => {
    const storage = memory();
    expect(resolveDailyRedoFlag({ search: '?dailyRedo=on', storage })).toBe(true);
    expect(storage.map.get(DAILY_REDO_STORAGE_KEY)).toBe('on');
    expect(resolveDailyRedoFlag({ search: '', storage })).toBe(true);
    expect(resolveDailyRedoFlag({ search: '?dailyRedo=off', storage })).toBe(false);
    expect(storage.map.has(DAILY_REDO_STORAGE_KEY)).toBe(false);
  });
  it('a build default of on is honoured and ?dailyRedo=off still wins for a load', () => {
    expect(resolveDailyRedoFlag({ buildDefault: true, search: '' })).toBe(true);
    expect(resolveDailyRedoFlag({ buildDefault: true, search: '?dailyRedo=off' })).toBe(false);
  });
});

describe('daily redo mode-select card', () => {
  it('drops the size and the streak; keeps only the countdown', () => {
    const stats = buildDailyRedoCardStats({ nowMs: Date.UTC(2026, 11, 28, 14, 0), streak: 7 });
    // Zac 2026-12-29: time left as hours:minutes ("ENDS 10:00"), one chip.
    expect(stats).toEqual([{ label: 'Ends', value: '10:00' }]);
    expect(JSON.stringify(stats)).not.toMatch(/x 15|Streak|days/);
  });
});

describe('daily redo Enter button', () => {
  it('reads "Enter" before the first try and while the state is still loading', () => {
    expect(resolveDailyRedoPlayAction(null)).toEqual({ disabled: false, glyph: 'ENTER', label: 'Enter' });
    expect(resolveDailyRedoPlayAction(snap({ mode: 'loading' }))).toEqual({ disabled: false, glyph: 'ENTER', label: 'Enter' });
    expect(resolveDailyRedoPlayAction(snap())).toEqual({ disabled: false, glyph: 'ENTER', label: 'Enter' });
  });
  it(`reads "Pay ${DAILY_RETRY_COST_COINS} to try again" once today's free run is used`, () => {
    expect(DAILY_REDO_PAY_LABEL).toBe(`Pay ${DAILY_RETRY_COST_COINS} to try again`);
    expect(resolveDailyRedoPlayAction(snap({ triesUsed: 1, tryNo: 1, tryStatus: 'finished' as DailyTrySnapshot['tryStatus'] }))).toEqual({ disabled: false, glyph: 'PAY 5 TO TRY AGAIN', label: 'Pay 5 to try again' });
  });
  it('uses the server cost when it differs from the client copy', () => {
    expect(resolveDailyRedoPlayAction(snap({ retryCost: 7, triesUsed: 1, tryNo: 1 })).label).toBe('Pay 7 to try again');
  });
  it('a running try resumes with Enter; a used-up day or too few coins disables the paid button', () => {
    expect(resolveDailyRedoPlayAction(snap({ attempt: { deadlineMs: 1, day: '2026-12-28', salt: 'ab', tryNo: 1 } as unknown as DailyTrySnapshot['attempt'], triesUsed: 1, tryNo: 1 })).label).toBe('Enter');
    expect(resolveDailyRedoPlayAction(snap({ retriesLeft: 0, triesUsed: 4, tryNo: 4 }))).toEqual({ disabled: true, glyph: 'NO TRIES LEFT TODAY', label: 'No tries left today' });
    expect(resolveDailyRedoPlayAction(snap({ spendable: 2, triesUsed: 1, tryNo: 1 }))).toEqual({ disabled: true, glyph: 'PAY 5 TO TRY AGAIN', label: 'Pay 5 to try again' });
  });
  it('a re-load keeps the last server state, so a used free run never flashes "Enter"', () => {
    const used = snap({ triesUsed: 1, tryNo: 1 });
    const loading = snap({ mode: 'loading', triesUsed: 0 });
    expect(resolveDailyRedoPlayAction(keepDailyRedoSnapshot(used, loading)).label).toBe('Pay 5 to try again');
    expect(keepDailyRedoSnapshot(null, loading)).toBe(loading);
    const fresh = snap({ triesUsed: 0 });
    expect(keepDailyRedoSnapshot(used, fresh)).toBe(fresh);
  });
  it('one tap maps to the right server call', () => {
    expect(resolveDailyRedoEnterAction(snap())).toBe('enter');
    expect(resolveDailyRedoEnterAction(snap({ triesUsed: 1, tryNo: 1 }))).toBe('retry');
    expect(resolveDailyRedoEnterAction(snap({ attempt: { deadlineMs: 1 } as unknown as DailyTrySnapshot['attempt'], triesUsed: 1, tryNo: 1 }))).toBe('resume');
    expect(resolveDailyRedoEnterAction(snap({ mode: 'loading' }))).toBe('wait');
    expect(resolveDailyRedoEnterAction(snap({ mode: 'local' }))).toBe('none');
    expect(resolveDailyRedoEnterAction(snap({ retriesLeft: 0, triesUsed: 4, tryNo: 4 }))).toBe('none');
  });
});

describe('daily size: Endless level 100 (Zac pick 2026-12-28), the Daily mode config ladder', () => {
  it('the start size is Endless level 100 on a square board: scale 30.95 -> 31 x 31, and levels 99 and 101 agree', () => {
    for (const level of [99, 100, 101]) {
      const { width, height } = resolveLegacyBoardDimensions(resolveLegacyBoardScaleForRule(level, LEGACY_BOARD_SIZE_RULE_LATEST), 1);
      expect([normalizeGridDimension(width, 15), normalizeGridDimension(height, 15)]).toEqual([DAILY_REDO_START_SIZE, DAILY_REDO_START_SIZE]);
    }
    expect(resolveLegacyBoardScaleForRule(100, LEGACY_BOARD_SIZE_RULE_LATEST)).toBeCloseTo(30.9459, 4);
    expect(DAILY_REDO_SIZE_BY_WEEKDAY[0]).toBe(DAILY_REDO_START_SIZE);
    expect(DAILY_REDO_SIZE_BY_WEEKDAY).toEqual([31, 31, 33, 33, 35, 35, 37]);
  });
  it('the frozen v1 calendar ladder (the old server replay) is untouched and is not the game ladder', () => {
    expect(DAILY_SIZE_BY_WEEKDAY).toEqual([15, 17, 19, 21, 21, 23, 25]);
    expect(DAILY_MODE_SIZE_BY_WEEKDAY).toBe(DAILY_REDO_SIZE_BY_WEEKDAY);
    expect(DAILY_MODE_SIZE_BY_WEEKDAY).toEqual([31, 31, 33, 33, 35, 35, 37]);
  });
  it('every weekday of the ladder builds and solves with the Mazer Generator (Daily mode config)', () => {
    {
      // 2027-01-04 is a Monday (UTC): one week covers every weekday of the ladder.
      for (let d = 0; d < 7; d += 1) {
        const day = new Date(Date.parse('2027-01-04T12:00:00Z') + d * 86_400_000).toISOString().slice(0, 10);
        const run = createDailyGameRun(day, '', 1);
        expect(run.size).toBe(DAILY_REDO_SIZE_BY_WEEKDAY[d]);
        const options = { surface: 'play' as const, viewport: { width: 390, height: 844, safeArea: { top: 47, right: 0, bottom: 34, left: 0 }, useFloatingTouchControls: true } };
        const scale = resolveLegacyProgressionGenerationScale(1, run.track, options);
        const { fraction, sizeRule } = resolveLegacyProgressionScaleDetail(1, run.track, options);
        const profile = resolveLegacyMazeGenerationProfileForProgression(run.track, { fraction, sizeRule });
        const maze = runLegacyMazeGenerationJob(createLegacyMazeGenerationJobInput({ aspectRatio: 390 / 844, mode: 'play', profile, scale, seed: run.seed, selection: { targetComplexity: run.track.targetComplexity } }));
        // The start reaches the goal over open tiles (the base maze; keys and Switches are a layer on top).
        const seen = new Set<string>([`${maze.start.x},${maze.start.y}`]);
        const queue = [maze.start];
        while (queue.length > 0) {
          const at = queue.shift()!;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const x = at.x + dx;
            const y = at.y + dy;
            if (maze.grid[y]?.[x] === true && !seen.has(`${x},${y}`)) {
              seen.add(`${x},${y}`);
              queue.push({ x, y });
            }
          }
        }
        expect(seen.has(`${maze.goal.x},${maze.goal.y}`), day).toBe(true);
      }
    }
    expect(DAILY_SIZE_BY_WEEKDAY).toEqual([15, 17, 19, 21, 21, 23, 25]);
  });
  it('the fake server writes the preview ladder over the Daily config ladder, so the client builds that size (no dynamic chunk import)', () => {
    const live = [...DAILY_MODE_SIZE_BY_WEEKDAY];
    try {
      createDailyStubServer({ sizeLadder: [33, 33, 33, 33, 33, 33, 33] });
      expect(dailyModeSizeForDate('2027-01-04')).toBe(33);
      expect(createDailyGameRun('2027-01-04', '', 1).size).toBe(33);
      createDailyStubServer({ sizeLadder: null });
      expect(DAILY_MODE_SIZE_BY_WEEKDAY).toEqual(Array(7).fill(33));
    } finally {
      applyDailySizePreviewLadder(DAILY_MODE_SIZE_BY_WEEKDAY, live);
    }
    expect(DAILY_SIZE_BY_WEEKDAY).toEqual([15, 17, 19, 21, 21, 23, 25]);
  });
  it('the preview ladder is read only in a DEV build on the fake server; dailySize=N pins every weekday to an odd N', () => {
    expect(resolveDailySizePreviewLadder({ dev: true, redo: true, search: '?dailyServer=stub' })).toEqual(DAILY_REDO_SIZE_BY_WEEKDAY);
    expect(resolveDailySizePreviewLadder({ dev: true, search: '?dailyServer=stub' })).toBeNull();
    expect(resolveDailySizePreviewLadder({ dev: true, search: '?dailyServer=stub&dailySize=31' })).toEqual([31, 31, 31, 31, 31, 31, 31]);
    expect(resolveDailySizePreviewLadder({ dev: false, redo: true, search: '?dailyServer=stub&dailySize=31' })).toBeNull();
    expect(resolveDailySizePreviewLadder({ dev: true, redo: true, search: '?dailySize=31' })).toBeNull();
    expect(resolveDailySizePreviewLadder({ dev: true, search: '?dailyServer=stub&dailySize=32' })).toBeNull();
    expect(resolveDailySizePreviewLadder({ dev: true, search: '?dailyServer=stub&dailySize=43' })).toBeNull();
  });
});

describe('results menu board shift (Zac 2026-12-29, pick B)', () => {
  const se = { boardBottom: 656, boardTop: 83, goalBottom: 190, panelTop: 232, tile: 20 };
  it('iPhone SE: the board moves up by its top margin, not past the screen top', () => {
    expect(resolveDailyResultsBoardShift(se)).toBe(83);
  });
  it('does nothing when the menu is not up or covers half the board or less', () => {
    expect(resolveDailyResultsBoardShift({ ...se, panelTop: null })).toBe(0);
    expect(resolveDailyResultsBoardShift({ ...se, boardBottom: 698, boardTop: 22, goalBottom: 300, panelTop: 410 })).toBe(0);
  });
  it('keeps the goal tile above the menu, cropping the top rows if it must', () => {
    expect(resolveDailyResultsBoardShift({ ...se, goalBottom: 400 })).toBe(188);
  });
  it('moves the board just enough to clear the goal tile when the menu covers half the board or less (iPad, low goal)', () => {
    expect(resolveDailyResultsBoardShift({ boardBottom: 1131, boardTop: 116, goalBottom: 973, panelTop: 866, tile: 25 })).toBe(132);
    expect(resolveDailyResultsBoardShift({ boardBottom: 1131, boardTop: 116, goalBottom: 700, panelTop: 866, tile: 25 })).toBe(0);
  });
  it('never moves the board more than the menu overlaps it', () => {
    expect(resolveDailyResultsBoardShift({ boardBottom: 700, boardTop: 400, goalBottom: 450, panelTop: 650, tile: 20 })).toBe(0);
    expect(resolveDailyResultsBoardShift({ boardBottom: 700, boardTop: 400, goalBottom: 690, panelTop: 300, tile: 20 })).toBe(300);
  });
});

describe('upcoming Daily try (salt early)', () => {
  const server = (patch: Partial<DailyTrySnapshot>): DailyTrySnapshot => ({
    attempt: null, best: null, board: null, busy: false, day: '2026-12-20', dayStatus: 'none', last: null, localReason: null, mode: 'server',
    notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0, triesUsed: 0, tryNo: null, tryStatus: null, upcoming: null, ...patch
  });
  it('answers the announced try, or the running try itself, else null', () => {
    expect(resolveDailyUpcomingTry(null)).toBeNull();
    expect(resolveDailyUpcomingTry(server({}))).toBeNull();
    expect(resolveDailyUpcomingTry(server({ upcoming: { salt: '0123456789abcdef', tryNo: 1 } }))).toEqual({ day: '2026-12-20', salt: '0123456789abcdef', tryNo: 1 });
    const attempt = { day: '2026-12-20', deadlineMs: 1, retriesLeft: 2, retryCost: 5, salt: 'fedcba9876543210', serverNowMs: 0, startedAtMs: 0, triesUsed: 1, tryNo: 1, tryStatus: 'started' as const };
    expect(resolveDailyUpcomingTry(server({ attempt, upcoming: { salt: '0123456789abcdef', tryNo: 2 } }))).toEqual({ day: '2026-12-20', salt: 'fedcba9876543210', tryNo: 1 });
  });
  it('is unknown while loading or on the local lab (nothing to build)', () => {
    expect(resolveDailyUpcomingTry(server({ mode: 'loading', upcoming: { salt: '0123456789abcdef', tryNo: 1 } }))).toBeNull();
    expect(resolveDailyUpcomingTry(server({ mode: 'local', upcoming: { salt: '0123456789abcdef', tryNo: 1 } }))).toBeNull();
  });
});
