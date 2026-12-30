/**
 * Daily redo v2 (flag `dailyRedo`): the scene side of a Daily try played by the game itself. MenuScene runs its normal
 * play path (the one Endless Enter runs) and asks this host only four things: is a Daily try on (so: generate with the
 * Daily seed and the Daily level's track, label it "DAILY LEVEL", no coins/stars/progression), note each accepted step, hold at the goal instead of the teardown
 * and next level, and show the results menu over the frozen board. The server rules are the shipped ones: the shared
 * session (dailyTrySession.ts) starts, submits and pays for every try.
 *
 * No Phaser here; the results menu is a lazy DOM chunk (ui/daily/dailyRedoResults.ts).
 */
import { createDailyGameRun, type DailyGameRun } from './dailyGameRun';
import { resolveDailyUpcomingTry, type DailyUpcomingInfo } from './dailyRedo';
import { openDailyLab, startDailyRedoGameTry, type DailyRedoGameTry } from './legacyDailyLabHost';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';
import { DAILY_MODE_CONFIG, ENDLESS_MODE_CONFIG, type MazerModeConfig } from './mazerGeneratorModes';
import type { MazerDeviceShape } from './mazerGeneratorReplay';
import type { LegacyProgressionTrack } from './legacyProgression';

/** What the build-in announcer draws where the level number goes during a Daily try; one definition, in dailyGameRun.ts. */
export { DAILY_GAME_LEVEL_LABEL, DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE, DAILY_GAME_MAZE_HOLD_MAX_MS } from './dailyGameRun';

export interface LegacyDailyGameHostHooks {
  readonly now: () => number;
  /** "Return home": the scene leaves play for the home menu. */
  readonly onHome: () => void;
  /** "Pay N to try again": the scene leaves play and starts the next try through the same Enter path. */
  readonly onAgain: () => void;
}

interface ActiveTry {
  readonly run: DailyGameRun;
  readonly started: DailyRedoGameTry;
  startedAtMs: number;
  clientMs: number;
  finished: boolean;
  /** The maze the player played (the Mazer Generator's), set at the finish: its fingerprint goes with the moves. */
  played: LegacyMazeSnapshot | null;
  /** The board shape (this screen's) the played maze was built with; the server rebuilds from it (Option A). */
  shape: MazerDeviceShape | null;
}

export class LegacyDailyGameHost {
  private active: ActiveTry | null = null;
  private menu: { close(): void } | null = null;
  private unsubscribe: (() => void) | null = null;
  private ticket = 0;
  /** Set only inside withPreview: the not-yet-started try whose generator inputs the scene is resolving (salt early). */
  private preview: DailyGameRun | null = null;

  constructor(private readonly hooks: LegacyDailyGameHostHooks) {}

  /** Starts (or resumes) today's try on the server. False: the shipped Daily screen handles the tap. */
  async begin(): Promise<boolean> {
    const ticket = ++this.ticket;
    const started = await startDailyRedoGameTry().catch(() => null);
    if (ticket !== this.ticket || started === null) return false;
    const run = createDailyGameRun(started.day, started.salt, started.tryNo);
    this.closeMenu();
    this.active = { clientMs: 0, finished: false, played: null, run, shape: null, started, startedAtMs: this.hooks.now() };
    return true;
  }

  /** No try to play (signed out, offline, closed, no tries left): the shipped Daily screen explains it, on the shared session. */
  openShippedScreen(onClose: () => void): void {
    void openDailyLab({ onClose, redo: true });
  }

  /**
   * The try the server announced for the NEXT Enter (salt early), from the session of the running try (the results menu is up
   * and the state was re-read). Read-only: nothing starts, nothing is spent. Null when none is announced.
   */
  upcoming(): DailyUpcomingInfo | null {
    return this.active ? resolveDailyUpcomingTry(this.active.started.server.session.snapshot()) : null;
  }

  /**
   * Runs `resolve` with `generation()` answering for the announced try, so the scene resolves the generator inputs (track,
   * exposure stage, seed) of a Daily maze it builds in the worker BEFORE Enter. Synchronous; never leaves the preview set.
   */
  withPreview<T>(info: DailyUpcomingInfo, resolve: (run: DailyGameRun) => T): T {
    const run = createDailyGameRun(info.day, info.salt, info.tryNo);
    this.preview = run;
    try {
      return resolve(run);
    } finally {
      this.preview = null;
    }
  }

  isActive(): boolean {
    return this.active !== null;
  }

  /** The mode config the scene reads its label and fixed inputs from: the Daily's during a Daily try, else Endless's. */
  modeConfig(): MazerModeConfig {
    return this.active !== null || this.preview !== null ? DAILY_MODE_CONFIG : ENDLESS_MODE_CONFIG;
  }

  /** The generator inputs the Daily mode config fixes for this try (null off a Daily try): the Mazer Generator builds the maze. */
  generation(): { readonly exposureStage: number; readonly seed: number; readonly track: LegacyProgressionTrack } | null {
    const run = this.active?.run ?? this.preview;
    return run ? { exposureStage: run.exposureStage, seed: run.seed, track: run.track } : null;
  }

  /** True once the try reached the goal: input stays locked, the board stays where it stopped. */
  isFinished(): boolean {
    return this.active?.finished === true;
  }

  noteStep(from: LegacyPoint, to: LegacyPoint, width: number, height: number): void {
    this.active?.run.noteStep(from, to, width, height);
  }

  /** Pause > Reset level: the same maze from the start. */
  reset(): void {
    if (!this.active || this.active.finished) return;
    this.active.run.reset();
    this.active.startedAtMs = this.hooks.now();
  }

  /** The player reached the goal: send the moves, freeze, and open the results menu. */
  finish(doc: Document | null, maze: LegacyMazeSnapshot, shape: MazerDeviceShape | null): void {
    const a = this.active;
    if (!a || a.finished) return;
    a.finished = true;
    a.clientMs = Math.max(0, Math.round(this.hooks.now() - a.startedAtMs));
    a.played = maze;
    a.shape = shape;
    this.send(a);
    if (doc !== null) void this.openMenu(doc, a);
  }

  /** Per frame while a try runs: the server clock ran out, so the try ends here (the same results menu, "time ran out"). */
  tick(doc: Document | null): void {
    const a = this.active;
    if (!a || a.finished) return;
    const left = a.started.server.session.remainingMs();
    if (left === null || left > 0) return;
    a.finished = true;
    void a.started.server.session.load();
    if (doc !== null) void this.openMenu(doc, a);
  }

  /** Play ended (home menu, scene shutdown): close the menu and forget the try. */
  end(): void {
    this.ticket += 1;
    this.closeMenu();
    this.active = null;
  }

  private async openMenu(doc: Document, a: ActiveTry): Promise<void> {
    const { mountDailyResultsMenu } = await import('../ui/daily/dailyRedoResults');
    if (this.active !== a) return;
    const session = a.started.server.session;
    const handle = mountDailyResultsMenu(doc, {
      onAgain: () => this.hooks.onAgain(),
      onHome: () => this.hooks.onHome(),
      onResend: () => this.send(a),
      // No route grid: the share text carries the played maze's size only (the picture's route is the share card's own).
      played: a.played === null ? null : { grid: null, hasSwitch: false, moves: a.run.moves(), size: `${a.played.width}x${a.played.height}`, tryNo: a.started.tryNo },
      session
    });
    this.menu = handle;
    this.unsubscribe = session.subscribe(() => handle.refresh());
  }

  private send(a: ActiveTry): void {
    if (a.played === null || a.shape === null) return;
    void a.started.server.session.submit(a.run.moves(), a.clientMs, a.played, a.shape).catch(() => undefined);
  }

  private closeMenu(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.menu?.close();
    this.menu = null;
  }
}
