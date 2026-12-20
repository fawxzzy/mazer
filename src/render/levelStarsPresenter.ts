/**
 * Star ratings in the play scene (Zac's picks CCBB, 2026-12-18): the one object the scene talks to. Built only while the
 * switch is on (on by default, `?stars=off` turns it off, legacyLevelStars.ts), so with the switch off play never constructs any of it.
 *
 *  - install(): a play maze was installed. Plans par with the game's own step function (computeRoutePlan) and resets the
 *    move count. The account's stars sync is asked for once (a pull).
 *  - step(): one accepted player move (a wall bump or a closed-gate wait is not a move). The level-end card from the last
 *    level closes on the first move of the next one.
 *  - complete(): the first goal arrival. Rates the run (balanced rule), keeps the best record per level (account scope),
 *    schedules the sync, and shows the notice card "Level N" + stars (auto-hides, no tap).
 *  - restart(): the same maze again: the count starts over.
 *  - frame(): every frame. Hides the card while an overlay is up and shows the pause line in the coin pill's slot only on
 *    the pause screen (the coin pill is hidden there).
 *
 * Stars are cosmetic: they never gate progression, coins or the leaderboard. Every failure (par, storage, sync, a chunk
 * that will not load) leaves the game playing with no stars and no error.
 */
import { createLegacyInFlowNoticeHost, type LegacyInFlowNoticeHost } from '../legacy-runtime/legacyInFlowNoticeHost';
import { resolveLegacyLevelStarsAccountSync, type LegacyAccountSyncGateInput } from '../legacy-runtime/legacyAccountSync';
import {
  buildLevelStarsCardCopy,
  buildLevelStarsPauseLine,
  computeRoutePar,
  LEVEL_STARS_SHORT_LINE_MAX_WIDTH_PX,
  rateLevelRun,
  type LevelStarCount
} from '../legacy-runtime/legacyLevelStars';
import { createLevelStarsStore, isLevelStarsLevel, moveGuestLevelStarsToAccount, totalLevelStars, type LevelStarsStorage, type LevelStarsStore } from '../legacy-runtime/legacyLevelStarsStore';
import type { LegacyLevelStarsAccountSync } from '../legacy-runtime/legacyLevelStarsSync';
import type { LegacyMazeSnapshot, LegacyPoint } from '../legacy-runtime/legacyMaze';
import type { LevelStarsLineHandle, LevelStarsLineProps } from '../ui/stars/levelStarsLine';
import { resolveCoinPillSlot, type ShardHeaderInput } from './shardPlayPresenter';
import { designTokens } from '../theme/tokens';

export const LEVEL_STARS_NOTICE_KEY = 'level-stars';
/** How long the level-end card stays up (it also closes on the next level's first move). */
/** Gap (px) the pause line keeps from the centre, where the pause header controls begin. */
export const LEVEL_STARS_LINE_CONTROL_GAP_PX = 8;

export const LEVEL_STARS_CARD_MS = 3200;
/** Card top when no header has been seen yet (CSS px). */
const FALLBACK_CARD_TOP_PX = 106;

export interface LevelStarsInstallInput {
  readonly level: number;
  readonly maze: LegacyMazeSnapshot;
  /** Keys (H8 shards) the end needs first; empty when the level has none. */
  readonly keys: readonly LegacyPoint[];
  readonly storage: LevelStarsStorage | null | undefined;
  /** `user:<id>` or `guest`. */
  readonly scope: string;
  readonly account: Pick<LegacyAccountSyncGateInput, 'snapshot' | 'preview'>;
}

export interface LevelStarsFrameInput {
  readonly header: ShardHeaderInput | null;
  /** The pause screen itself (not Help, Guide or feedback over it). */
  readonly pauseView: boolean;
  /** Any overlay (pause, Guide, Help, ...) is up: the card hides without closing. */
  readonly overlayUp: boolean;
  readonly reducedMotion: boolean;
}

export interface LevelStarsResult {
  readonly level: number;
  readonly moves: number;
  readonly par: number;
  readonly stars: LevelStarCount;
}

export interface LevelStarsPresenterOptions {
  readonly notices?: LegacyInFlowNoticeHost;
  readonly loadLine?: () => Promise<{ mountLevelStarsLine: (props: LevelStarsLineProps) => LevelStarsLineHandle }>;
  /** Tests: replace the account gate (default resolveLegacyLevelStarsAccountSync). */
  readonly resolveSync?: typeof resolveLegacyLevelStarsAccountSync;
}

export class LevelStarsPresenter {
  private readonly notices: LegacyInFlowNoticeHost;
  private readonly loadLine: NonNullable<LevelStarsPresenterOptions['loadLine']>;
  private readonly resolveSync: typeof resolveLegacyLevelStarsAccountSync;
  private level = 0;
  private par: number | null = null;
  private moves = 0;
  private completed = false;
  private installed = false;
  private store: LevelStarsStore | null = null;
  private sync: LegacyLevelStarsAccountSync | null = null;
  private header: ShardHeaderInput | null = null;
  private line: LevelStarsLineHandle | null = null;
  private lineLoading = false;
  private lineVisible = false;
  private destroyed = false;
  private lastResult: LevelStarsResult | null = null;

  constructor(options: LevelStarsPresenterOptions = {}) {
    this.notices = options.notices ?? createLegacyInFlowNoticeHost();
    this.loadLine = options.loadLine ?? (() => import('../ui/stars/levelStarsLine'));
    this.resolveSync = options.resolveSync ?? resolveLegacyLevelStarsAccountSync;
  }

  install(input: LevelStarsInstallInput): void {
    if (this.destroyed) return;
    this.level = isLevelStarsLevel(input.level) ? input.level : 0;
    this.moves = 0;
    this.completed = false;
    this.installed = this.level > 0;
    try {
      this.par = this.installed ? computeRoutePar(input.maze, input.maze.start, input.keys, input.maze.goal) : null;
    } catch {
      this.par = null;
    }
    if (this.store === null || this.store.scope !== input.scope) {
      // Sign-in (Zac 2026-12-18): the guest's stars move to the account first, best per level, so the account store this
      // presenter reads (and the sync pushes) already holds them. Idempotent: the guest record is empty afterwards.
      moveGuestLevelStarsToAccount(input.storage, input.scope);
      this.store = createLevelStarsStore(input.storage, input.scope);
      this.sync = null;
      try {
        this.sync = this.resolveSync({ ...input.account, store: this.store, scope: input.scope });
      } catch {
        this.sync = null;
      }
    }
    this.sync?.schedule();
  }

  /** Clears the run (menu demo or a non-play mode): no rating until the next install. */
  clear(): void {
    this.installed = false;
    this.par = null;
    this.moves = 0;
    this.completed = false;
  }

  step(): void {
    if (!this.installed || this.completed) return;
    this.moves += 1;
    if (this.moves === 1) this.notices.close(LEVEL_STARS_NOTICE_KEY);
  }

  restart(): void {
    this.moves = 0;
    this.completed = false;
  }

  /** The first goal arrival of this run. Returns the rating, or null when the board had no par. */
  complete(reducedMotion: boolean): LevelStarsResult | null {
    if (!this.installed || this.completed) return null;
    this.completed = true;
    const stars = rateLevelRun(this.moves, this.par);
    if (stars === null || this.par === null) return null;
    const result: LevelStarsResult = { level: this.level, moves: this.moves, par: this.par, stars };
    this.lastResult = result;
    try {
      this.store?.merge([[this.level, { stars, bestMoves: this.moves, par: this.par }]]);
    } catch {
      // Storage is optional: the card still shows.
    }
    this.sync?.schedule();
    const copy = buildLevelStarsCardCopy(this.level, this.moves, this.par, stars);
    const slot = this.header ? resolveCoinPillSlot(this.header) : null;
    this.notices.show(LEVEL_STARS_NOTICE_KEY, {
      title: copy.title,
      heading: copy.heading,
      headingStars: copy.stars,
      body: copy.body,
      icon: 'goal',
      accent: 'var(--mazer-token-color-semantic-reward)',
      autoDismissMs: LEVEL_STARS_CARD_MS,
      topPx: slot ? slot.frame.top + slot.frame.size + designTokens.spacingPx[1]! : FALLBACK_CARD_TOP_PX,
      reducedMotion
    });
    return result;
  }

  frame(input: LevelStarsFrameInput): void {
    if (this.destroyed) return;
    this.header = input.header;
    this.notices.setHidden(input.overlayUp);
    const want = input.pauseView && this.installed && input.header !== null;
    if (!want) {
      if (this.lineVisible) {
        this.line?.setVisible(false);
        this.lineVisible = false;
      }
      return;
    }
    const props = this.lineProps(input.header!);
    if (this.line) {
      this.line.update(props);
      if (!this.lineVisible) this.line.setVisible(true);
      this.lineVisible = true;
      return;
    }
    if (this.lineLoading) return;
    this.lineLoading = true;
    void this.loadLine().then(({ mountLevelStarsLine }) => {
      this.lineLoading = false;
      if (this.destroyed) return;
      this.line = mountLevelStarsLine(props);
      this.line.setVisible(false);
      this.lineVisible = false;
    }).catch(() => {
      // The pause line is optional; the next frame tries again only if the chunk later loads.
      this.lineLoading = false;
    });
  }

  private lineProps(header: ShardHeaderInput): LevelStarsLineProps {
    const records = this.store?.read() ?? new Map();
    const best = records.get(this.level)?.stars ?? null;
    const total = totalLevelStars(records);
    const line = buildLevelStarsPauseLine({ level: this.level, best, total, viewportWidth: header.width });
    const slot = resolveCoinPillSlot(header);
    return {
      level: this.level,
      best: best ?? 0,
      total,
      short: header.width <= LEVEL_STARS_SHORT_LINE_MAX_WIDTH_PX,
      label: line.label,
      leftPx: slot.frame.left,
      topPx: slot.frame.top,
      heightPx: slot.frame.size,
      // The pause header controls start right of centre (measured: "?" at 168 px on 320, 207 px on 390).
      maxRightPx: Math.round(header.width / 2) - LEVEL_STARS_LINE_CONTROL_GAP_PX
    };
  }

  describe(): {
    readonly level: number;
    readonly par: number | null;
    readonly moves: number;
    readonly completed: boolean;
    readonly last: LevelStarsResult | null;
    readonly total: number;
    readonly lineVisible: boolean;
    readonly syncStoppedBy: string | null;
    readonly synced: boolean;
  } {
    return {
      level: this.level,
      par: this.par,
      moves: this.moves,
      completed: this.completed,
      last: this.lastResult,
      total: totalLevelStars(this.store?.read() ?? new Map()),
      lineVisible: this.lineVisible,
      syncStoppedBy: this.sync?.stoppedBy ?? null,
      synced: this.sync !== null
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.notices.destroy();
    this.line?.destroy();
    this.line = null;
    this.sync = null;
  }
}
