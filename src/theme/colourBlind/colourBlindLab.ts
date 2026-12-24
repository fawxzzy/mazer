/**
 * MAZER-A11Y-001: the switch for colour-blind mode (docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md). Build default ON
 * since Zac's round-2 picks (2026-12-18): the Settings row and the one-time post-sign-in question reach every signed-in
 * account. The palette and the shape cues still apply only when the account has the mode on, so a player who never turns
 * it on plays exactly the shipping game.
 *
 * Nothing here is remembered on the device (Zac 2026-12-18: "Everything should be account based, never device based").
 * `?lab=colourblind` exposes the Settings row and the question for THIS load only; the player's choice itself is the
 * account-synced `cb` pref, so an account that turned the mode on sees its palette and its Settings row on every device,
 * lab query or not. `?lab=colourblind-off` forces the mode off for this load (a test kill switch; it changes no stored
 * value). `?cbvariant=a|b|c` forces one palette for this load only (the options page frames use it).
 *
 * The device memory of the old switch (`mazer.lab.colourblind.v1`, #855) is retired: removed at boot, never read.
 *
 * Pure: no Phaser, no DOM globals.
 */
import { COLOUR_BLIND_ACTIVE_VARIANT, isColourBlindVariantId, type ColourBlindVariantId } from './colourBlindPalettes';

/**
 * ON since 2026-12-18: Zac picked B on every decision of the round-2 options page (1B palette "Sky and sun" = variant a,
 * 2B "Goal target" ring, 3B question on the first main menu after sign-in, 4B last row in Settings). Every signed-in
 * account now sees the Settings row and is asked once; the palette and the ring still apply ONLY to an account that turned
 * the mode on, so everyone else plays the unchanged game. `?lab=colourblind-off` stays the per-load kill switch.
 */
export const COLOUR_BLIND_BUILD_DEFAULT = true as const;

export const COLOUR_BLIND_LAB_QUERY_PARAM = 'lab';
export const COLOUR_BLIND_LAB_QUERY_ON = 'colourblind';
export const COLOUR_BLIND_LAB_QUERY_OFF = 'colourblind-off';
export const COLOUR_BLIND_VARIANT_QUERY_PARAM = 'cbvariant';
/** Retired device memory of the lab switch; removed at boot (colourBlindBoot.ts), never read. */
export const COLOUR_BLIND_LAB_STORAGE_KEY = 'mazer.lab.colourblind.v1';

export interface ColourBlindLabOptions {
  readonly search?: string | URLSearchParams | null;
  readonly buildDefault?: boolean;
}

export interface ColourBlindLabState {
  /** The lab (or the build default) exposes the feature to every signed-in account this load. */
  readonly enabled: boolean;
  /** `?lab=colourblind-off`: the mode is off this load whatever the account says. */
  readonly forcedOff: boolean;
  /** A palette forced for this load only (options-page frames); null otherwise. */
  readonly previewVariant: ColourBlindVariantId | null;
}

const OFF_STATE: ColourBlindLabState = Object.freeze({ enabled: false, forcedOff: false, previewVariant: null });

const toParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

export const resolveColourBlindLabState = (options: ColourBlindLabOptions = {}): ColourBlindLabState => {
  const params = toParams(options.search);
  const labValues = params.getAll(COLOUR_BLIND_LAB_QUERY_PARAM);
  const forcedOff = labValues.includes(COLOUR_BLIND_LAB_QUERY_OFF) && !labValues.includes(COLOUR_BLIND_LAB_QUERY_ON);
  const labOn = labValues.includes(COLOUR_BLIND_LAB_QUERY_ON);
  const enabled = !forcedOff && (labOn || (options.buildDefault ?? COLOUR_BLIND_BUILD_DEFAULT));
  const requested = params.get(COLOUR_BLIND_VARIANT_QUERY_PARAM);
  // A forced palette needs the explicit lab query even with the build default on, so a bare `?cbvariant=b` in a shared
  // link never paints an unpicked palette for a player who has the mode off.
  const previewVariant = enabled && labOn && isColourBlindVariantId(requested) ? requested : null;
  return { enabled, forcedOff, previewVariant };
};

/** The real `window` search when it exists; off in node. */
export const resolveColourBlindLabStateFromWindow = (): ColourBlindLabState => {
  try {
    if (typeof window === 'undefined') return OFF_STATE;
    return resolveColourBlindLabState({ search: window.location.search });
  } catch {
    return OFF_STATE;
  }
};

/**
 * The palette this load uses, or null when colour-blind mode is off. `accountPreferenceOn` is the signed-in account's
 * `cb` value (false for a guest): the account's own choice applies on every device, with or without the lab query.
 */
export const resolveActiveColourBlindVariant = (
  lab: Pick<ColourBlindLabState, 'enabled' | 'forcedOff' | 'previewVariant'>,
  accountPreferenceOn: boolean
): ColourBlindVariantId | null => {
  if (lab.forcedOff) return null;
  if (lab.enabled && lab.previewVariant) return lab.previewVariant;
  return accountPreferenceOn ? COLOUR_BLIND_ACTIVE_VARIANT : null;
};

/**
 * Shape cues drawn while the mode is on (option 2B "Goal target", Zac 2026-12-18): only the goal gets a new shape (the
 * white target ring, src/render/colourBlindGoalRing.ts); every other meaning already has its own (see
 * COLOUR_BLIND_MEANING_CUES). With the mode off the set is empty and the board is the shipping board.
 */
export type ColourBlindShapeCue = 'goal-ring';
export const COLOUR_BLIND_SHAPE_CUES: readonly ColourBlindShapeCue[] = Object.freeze(['goal-ring']);

export const resolveColourBlindShapeCues = (activeVariant: ColourBlindVariantId | null): ReadonlySet<ColourBlindShapeCue> => (
  new Set(activeVariant === null ? [] : COLOUR_BLIND_SHAPE_CUES)
);

/**
 * Every meaning a tile or pickup carries and the cue that is NOT colour (shape, icon, motion or text) that carries it
 * with the mode on. tests/theme/colourBlindShapeCues.test.ts checks each named painter exists and draws.
 */
export interface ColourBlindMeaningCue {
  readonly meaning: string;
  readonly cue: string;
  readonly module: string;
  readonly symbol: string;
  /** Present only when the cue exists only while colour-blind mode is on. */
  readonly modeOnly?: ColourBlindShapeCue;
}

export const COLOUR_BLIND_MEANING_CUES: readonly ColourBlindMeaningCue[] = Object.freeze([
  { meaning: 'goal', cue: 'twin-star glyph plus the white target ring with four notches', module: 'src/render/colourBlindGoalRing.ts', symbol: 'drawColourBlindGoalRing', modeOnly: 'goal-ring' },
  { meaning: 'start', cue: 'play-arrow / spiral glyph pointing the first step', module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' },
  { meaning: 'wall vs floor', cue: 'raised keyline chip tiles vs open floor (lightness and edge, not hue)', module: 'src/render/boardTileBake.ts', symbol: 'computeChipGeometry' },
  { meaning: 'locked goal', cue: 'padlock drawn over the dimmed, still star', module: 'src/render/lockedPadlock.ts', symbol: 'drawLockedPadlock' },
  { meaning: 'key', cue: 'pointed diamond gem glyph, plus the HUD count', module: 'src/render/shardLook.ts', symbol: 'drawShardGem' },
  { meaning: 'coin', cue: 'round disc with a raised star inside, never pointed', module: 'src/render/coinLook.ts', symbol: 'drawCoin' },
  { meaning: 'Switch tile', cue: 'socket brackets on the tile plus the asleep halo shape', module: 'src/render/bleedGateTileLook.ts', symbol: 'drawBleedGateBrackets' },
  { meaning: 'Switch asleep', cue: 'breathing halo outline round the asleep Switch', module: 'src/render/switchAsleepLook.ts', symbol: 'drawSwitchAsleep' }
]);

/** The Settings row shows for a signed-in account when the lab is on or the account already has the mode on. */
export const isColourBlindSettingVisible = (
  lab: Pick<ColourBlindLabState, 'enabled' | 'forcedOff'>,
  signedIn: boolean,
  accountPreferenceOn: boolean
): boolean => signedIn && !lab.forcedOff && (lab.enabled || accountPreferenceOn);
