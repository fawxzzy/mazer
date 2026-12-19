import '../../styles/base.css';
import '../dom/primitives.css';
import './dailyScreen.css';
import { buildDailyMaze, dailySizeForDate, dailySwitchCountForDate, dailyWeekday } from '../../legacy-runtime/dailyMazeCore';
import { createDailyScreen, type DailyBoardRow, type DailyLook } from './dailyScreen';
import { dailyShareGrid, dailyShareText } from './dailyShare';

/**
 * Preview page for the daily maze screen (dev/proposal only, not a build input, not imported by main.ts).
 * Query: look=list|card|hero (default card), view=start|results|results-out (default start), day=YYYY-MM-DD.
 * Fixed sample data; nothing here talks to a server. The maze is built from the real core with the empty (unsalted) salt.
 */
const params = new URLSearchParams(window.location.search);
const look: DailyLook = params.get('look') === 'list' ? 'list' : params.get('look') === 'hero' ? 'hero' : 'card';
const viewParam = params.get('view') ?? 'start';
const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? (params.get('day') as string) : '2026-12-17';
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const NAMES = ['mazefox', 'Player 3f2a', 'quietlynx', 'nightowl', 'Player 91bc', 'greenlamp', 'tinker', 'Player 07de', 'northwind', 'bluejay'];
const board: DailyBoardRow[] = NAMES.map((name, i) => ({ place: i + 1, name, timeMs: 21_400 + i * 1_870, moves: 58 + i * 2 }));

const maze = buildDailyMaze(dateKey);
// A straight-line stand-in route for the share grid: the real game sends the player's own move string.
const sampleMoves = 'R'.repeat(Math.max(0, maze.goal.x - maze.start.x)) + 'D'.repeat(Math.max(0, maze.goal.y - maze.start.y));
const out = viewParam === 'results-out';
const timeMs = out ? 118_300 : 33_900;
const place = out ? null : 7;
const model = {
  look,
  dateLabel: dateKey,
  weekdayLabel: WEEKDAYS[dailyWeekday(dateKey)] as string,
  size: dailySizeForDate(dateKey),
  hasSwitch: dailySwitchCountForDate(dateKey) > 0,
  resetsInMs: 5 * 3_600_000 + 12 * 60_000,
  streak: 3,
  view: viewParam === 'start' ? ('start' as const) : ('results' as const),
  board: viewParam === 'start' ? board : out ? [...board.slice(0, 5), { place: 412, name: 'You', timeMs, moves: sampleMoves.length, self: true }] : board.map((r) => (r.place === 7 ? { ...r, name: 'You', self: true } : r)),
  result: {
    timeMs,
    moves: sampleMoves.length,
    place,
    ownPlaceLabel: out ? 'You finished 412th of 1,310 (outside the top 100)' : 'You finished 7th of 1,310',
    coins: out ? 12 : 30,
    shareText: dailyShareText({ maze, moves: sampleMoves, timeMs, place, streak: 3 }),
    shareGrid: dailyShareGrid(maze, sampleMoves)
  }
};

const root = document.getElementById('daily-preview-root') as HTMLElement;
document.body.style.margin = '0';
root.replaceChildren(createDailyScreen(model));
