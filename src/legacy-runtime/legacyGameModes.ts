/**
 * Game mode registry (lane L11, "Game modes shell"). Contract:
 * docs/architecture/MAZER-GAME-MODES-PRODUCT-CONTRACT.md.
 *
 * A game mode is a named way to play with its own rules and its own leaderboard tab.
 * Today there is exactly one, `endless`: the current game (generated ladder, no upper level
 * limit, every account level, rank and leaderboard standing preserved). This module is the single
 * place a mode becomes real: the leaderboard tabs, the score-to-mode mapping and the "unknown
 * becomes Endless" fallback all read the registry, nothing else lists modes.
 *
 * There are no reserved slots. `hazards` and `sprint` were once named as placeholders (a locked "Coming soon" card in the
 * selector); the owner removed both on 2026-12-19 (picks page R6). Neither was ever registered, so no stored score, mode
 * value, coin or record refers to them; a stray 'hazards' or 'sprint' string (an old setting or a score row) resolves to
 * Endless like any other unknown value.
 *
 * Pure: no Phaser, no DOM, no storage, no network.
 */

/** Every mode id that is registered and playable. Grows only when a mode ships. */
export type LegacyGameModeId = 'endless';

export interface LegacyGameMode {
  readonly id: LegacyGameModeId;
  /** Player-facing name (leaderboard tab label). */
  readonly label: string;
  /** What the mode's score is, in plain words (contract section 3). */
  readonly scoreMeaning: string;
  /** Always true for a registered mode. */
  readonly playable: true;
}

export const LEGACY_GAME_MODES: readonly LegacyGameMode[] = Object.freeze([
  Object.freeze({
    id: 'endless',
    label: 'Endless',
    playable: true,
    scoreMeaning: 'Highest level reached on the generated ladder.'
  } satisfies LegacyGameMode)
]);

/** The mode every unknown, missing or legacy value maps to. */
export const LEGACY_DEFAULT_GAME_MODE_ID: LegacyGameModeId = 'endless';

const REGISTERED_IDS: ReadonlySet<string> = new Set(LEGACY_GAME_MODES.map((mode) => mode.id));

export const isLegacyGameModeId = (value: unknown): value is LegacyGameModeId => (
  typeof value === 'string' && REGISTERED_IDS.has(value)
);

/** The registered mode for an id; anything else (null, unknown, a removed placeholder id) is Endless. */
export const resolveLegacyGameMode = (value: unknown): LegacyGameMode => (
  LEGACY_GAME_MODES.find((mode) => mode.id === value)
  ?? LEGACY_GAME_MODES.find((mode) => mode.id === LEGACY_DEFAULT_GAME_MODE_ID)
  ?? LEGACY_GAME_MODES[0]!
);

/**
 * The mode a stored score belongs to. A row with no `mode` (every row that exists today, and any
 * response from a database where the proposed `mode` column is not applied yet) is Endless, so the
 * client behaves the same before and after the column exists.
 */
export const resolveLegacyScoreMode = (rawMode: unknown): LegacyGameModeId => (
  resolveLegacyGameMode(typeof rawMode === 'string' ? rawMode.trim().toLowerCase() : rawMode).id
);
