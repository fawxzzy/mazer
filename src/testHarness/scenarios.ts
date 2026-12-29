/**
 * Test scenario registry (emulation harness; the `stateJump.index` of docs/emulation-harness.json). One entry = one state
 * the harness can open directly with `?testmode=<id>` on a DEV build. Adding a scenario: add one entry here and one line to
 * the table test in tests/test-harness/scenarios.test.ts (it checks ids, flags and presets against the registries).
 *
 * An entry only describes the state: who is signed in (mock session), what the mocked server answers (preset + seeded
 * rows/RPCs), which app flags are set (by NAME, through flagOverrides.ts), the page clock, and optional `drive` steps that
 * scripts/test-harness/run.mjs performs after load to reach states that only a tap can reach (open a menu, slide a rail).
 *
 * Pure data, no imports (run.mjs reads the same list from `window.__MAZER_TEST__.scenarios`).
 */

export type TestScenarioAuth = 'signed-in' | 'guest';
export type TestScenarioMock = 'fresh' | 'empty' | 'error' | 'offline' | 'slow';
/** Steps run.mjs knows how to perform after load (see DRIVE_STEPS in scripts/test-harness/run.mjs). */
export type TestScenarioDriveStep =
  | 'wait-menu'
  | 'open-mode-select'
  | 'slide-modes'
  | 'open-daily'
  | 'daily-enter'
  | 'daily-play-finish'
  | 'daily-retry'
  | 'close-overlay'
  | 'start-endless'
  | 'enter-timeline-endless'
  | 'enter-timeline-daily'
  | 'reload'
  | 'match-check'
  | 'seed-exposure-daily-level'
  | 'reload-as-endless'
  | 'endless-preview-settled'
  | 'same-engine-check'
  | 'build-in-check'
  | 'frontdoor-box-check'
  | 'daily-game-finish'
  | 'results-vs-menu';

export interface TestScenario {
  readonly id: string;
  readonly title: string;
  /** Screen the scenario lands on (for reports and the docs table). */
  readonly screen: string;
  readonly auth: TestScenarioAuth;
  readonly mock: TestScenarioMock;
  /** Flag name -> value, resolved through FLAG_OVERRIDES (never a raw query string). */
  readonly flags: Readonly<Record<string, string>>;
  /** Page clock start (UTC). Default: TEST_DEFAULT_CLOCK. */
  readonly clock?: string;
  /** Seeded mock rows per table. */
  readonly tables?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  /** Mock RPC answers by name. */
  readonly rpc?: Readonly<Record<string, unknown>>;
  readonly drive?: readonly TestScenarioDriveStep[];
  /** Text the scenario's landing screen must show (run.mjs asserts it when present). */
  readonly expectText?: readonly string[];
}

/** Every scenario's day unless it names its own: a fixed UTC instant so streaks and daily claims are reproducible. */
export const TEST_DEFAULT_CLOCK = '2026-12-28T15:00:00Z';

const DAILY_STUB = { dailyServer: 'stub', lab: 'daily' } as const;

export const TEST_SCENARIOS: readonly TestScenario[] = [
  { auth: 'guest', flags: { autoSignIn: '0' }, id: 'signed-out', mock: 'fresh', screen: 'sign-in screen', title: 'Signed out: the Mazer sign-in screen' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: {}, id: 'menu', mock: 'fresh', screen: 'home menu', title: 'Signed in, home menu, fresh account' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: {}, id: 'menu-empty', mock: 'empty', screen: 'home menu', title: 'Signed in, server has no rows for the account' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: {}, id: 'menu-server-error', mock: 'error', screen: 'home menu', title: 'Signed in, every data call answers 500' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: {}, id: 'menu-offline', mock: 'offline', screen: 'home menu', title: 'Signed in, every data call fails like a dropped network' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: {}, id: 'menu-slow', mock: 'slow', screen: 'home menu', title: 'Signed in, every data call answers after 1.5 s' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-mode-select', 'slide-modes'], flags: { ...DAILY_STUB, dailyStub: 'fresh' }, id: 'mode-select', mock: 'fresh', screen: 'mode select', title: 'Mode select, slid through every mode' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily'], flags: { ...DAILY_STUB, dailyStub: 'fresh' }, id: 'daily-fresh', mock: 'fresh', screen: 'daily', title: 'Daily, fresh day (free run not used)' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily'], flags: { ...DAILY_STUB, dailyStub: 'ended' }, id: 'daily-free-run-used', mock: 'fresh', screen: 'daily', title: 'Daily, free run used (next try costs coins)' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-mode-select', 'slide-modes'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'ended' }, id: 'daily-redo-pay', mock: 'fresh', screen: 'daily', title: 'Daily redo flag on, free run used ("Pay N to try again")' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-mode-select', 'slide-modes'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh' }, id: 'mode-select-redo', mock: 'fresh', screen: 'mode select', title: 'Daily redo flag on: mode select slid through every mode, the title must not move' },
  { auth: 'signed-in', drive: ['wait-menu', 'frontdoor-box-check'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'mode-select-frontdoor', mock: 'fresh', screen: 'mode select vs home menu', title: 'Daily redo flag on: the mode name sits on MAZER, Enter on TAP TO PLAY, the Back X on the menu button (Endless and Daily, box diff within 1 px), no "Choose a maze"' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-mode-select', 'slide-modes'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', dailyTime: 'time' }, id: 'mode-select-frontdoor-time', mock: 'fresh', screen: 'mode select', title: 'Daily redo flag on, time-left wording option "TIME: 08:59"' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-mode-select', 'slide-modes'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', dailyTime: 'bare' }, id: 'mode-select-frontdoor-bare', mock: 'fresh', screen: 'mode select', title: 'Daily redo flag on, time-left wording option "08:59"' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-mode-select', 'slide-modes'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', lab: 'daily,streak', streakDay: '7' }, id: 'mode-select-redo-streak', mock: 'fresh', screen: 'mode select', title: 'Daily redo flag on with a day-7 streak: every slide, the title must not move and no chip may be clipped (run it at phone-320)' },
  { auth: 'signed-in', drive: ['wait-menu', 'enter-timeline-daily', 'daily-game-finish'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'daily-redo-finish', mock: 'fresh', screen: 'daily finish popup', title: 'Daily redo flag on: Daily Enter runs the game play path, played to the goal, the results menu' },
  { auth: 'signed-in', drive: ['wait-menu', 'enter-timeline-daily', 'daily-game-finish'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailySize: '31', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'daily-redo-size-31', mock: 'fresh', screen: 'daily finish popup', title: 'Daily redo flag on at ladder size 31 (the Endless level-100 board, the start size Zac picked) played to the results menu' },
  { auth: 'signed-in', drive: ['wait-menu', 'seed-exposure-daily-level', 'enter-timeline-daily', 'reload-as-endless', 'endless-preview-settled', 'same-engine-check'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailySize: '31', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'daily-same-engine', mock: 'fresh', screen: 'daily game vs endless', title: 'Daily redo flag on: the Daily try and Endless at the SAME seed and level are the same maze (facts, board rect, whole-screen pixels with no mask)' },
  { auth: 'signed-in', drive: ['wait-menu', 'enter-timeline-endless', 'reload', 'wait-menu', 'seed-exposure-daily-level', 'enter-timeline-daily', 'match-check', 'daily-game-finish', 'results-vs-menu'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'daily-game-match', mock: 'fresh', screen: 'daily game vs endless', title: 'Daily redo flag on: Daily Enter shows the same game screen as Endless Enter (pixel + DOM diff outside the board), played to the results menu' },
  { auth: 'signed-in', drive: ['wait-menu', 'enter-timeline-endless', 'reload', 'wait-menu', 'seed-exposure-daily-level', 'enter-timeline-daily', 'build-in-check', 'daily-game-finish'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'daily-game-match-motion', mock: 'fresh', screen: 'daily game vs endless', title: 'Daily redo flag on, full motion: Daily Enter builds in like Endless Enter (draw phases, build length, time to play, announcer fade from the QA hook), played to the results menu' },
  { auth: 'signed-in', drive: ['wait-menu', 'enter-timeline-daily', 'daily-game-finish'], flags: { ...DAILY_STUB, dailyRedo: 'on', dailySize: '37', dailyStub: 'fresh', runtimeDiagnostics: '1' }, id: 'daily-redo-size-37', mock: 'fresh', screen: 'daily finish popup', title: 'Daily redo flag on at ladder size 37 (the Endless level-166 board, top of the proposed ladder) played to the results menu' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily'], flags: { ...DAILY_STUB, dailyStub: 'cap' }, id: 'daily-cap', mock: 'fresh', screen: 'daily', title: 'Daily, every try used today' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily'], flags: { ...DAILY_STUB, dailyStub: 'best' }, id: 'daily-best', mock: 'fresh', screen: 'daily', title: 'Daily, a top finish already on the board' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily'], flags: { ...DAILY_STUB, dailyStub: 'offline' }, id: 'daily-offline', mock: 'fresh', screen: 'daily', title: 'Daily, first read gets no answer' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily'], flags: { ...DAILY_STUB, dailyStub: 'session' }, id: 'daily-session-ended', mock: 'fresh', screen: 'daily', title: 'Daily, server refuses the account' },
  { auth: 'signed-in', drive: ['wait-menu', 'open-daily', 'daily-enter', 'daily-play-finish'], flags: { ...DAILY_STUB, dailyStub: 'fresh' }, id: 'daily-finish', mock: 'fresh', screen: 'daily finish popup', title: 'Daily played to the finish popup' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: { lab: 'streak', streakDay: '7' }, id: 'streak-day-7', mock: 'fresh', screen: 'home menu streak badge', title: 'Streak badge on day 7 (sample)' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: { lab: 'streak', streakDay: '0' }, id: 'streak-broken', mock: 'fresh', screen: 'home menu streak badge', title: 'Streak broken (sample day 0)' },
  { auth: 'signed-in', drive: ['wait-menu'], flags: { lab: 'streak', streakClaim: 'off', streakDay: '3' }, id: 'streak-claimed', mock: 'fresh', screen: 'home menu streak badge', title: 'Streak day 3, coin already claimed' },
  { auth: 'signed-in', flags: { ageGate: 'preview' }, id: 'age-gate', mock: 'fresh', screen: 'age gate', title: 'Age gate asked once (built-in fake server)' },
  { auth: 'signed-in', flags: { previewLevel: '1' }, id: 'level-1', mock: 'fresh', screen: 'level sandbox', title: 'Level 1 sandbox (no account writes)' },
  { auth: 'signed-in', flags: { previewLevel: '30' }, id: 'level-30', mock: 'fresh', screen: 'level sandbox', title: 'Level 30 sandbox' },
  { auth: 'signed-in', flags: { previewLevel: '120' }, id: 'level-120', mock: 'fresh', screen: 'level sandbox', title: 'Level 120 sandbox' },
  { auth: 'signed-in', drive: ['wait-menu', 'start-endless'], flags: {}, id: 'endless', mock: 'fresh', screen: 'endless run', title: 'Endless run started from the menu' },
  {
    auth: 'signed-in',
    drive: ['wait-menu', 'open-mode-select', 'slide-modes', 'open-daily', 'daily-enter', 'daily-play-finish', 'close-overlay', 'start-endless'],
    flags: { ...DAILY_STUB, dailyStub: 'fresh' },
    id: 'playthrough',
    mock: 'fresh',
    screen: 'full playthrough',
    title: 'Menu -> mode select -> Daily -> play -> finish -> home -> Endless'
  }
];

export const findTestScenario = (id: string): TestScenario | null => TEST_SCENARIOS.find((scenario) => scenario.id === id) ?? null;
