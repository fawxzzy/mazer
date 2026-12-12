// HARD placement rule (Zac 2026-12-11, with the Keyline tiles and the Socket Switch): a Switch never sits on the last
// tile of a dead end. The board draws a dead end's last tile as a curved cap (boardTileBake.ts kind 'cap': one open
// side), and a Socket on a cap reads as a broken tile. So a Switch tile must have at least two open in-board sides on
// the board the player sees before lighting anything (every Switch's wrap still hidden, the gated-key walls in place).
//
// Conservative on purpose: wrap docks are not counted (a border tile with one in-board side and a dock is refused too,
// though the board would draw it with two open sides), and lighting a Switch only ever opens tiles, so a tile that
// passes with nothing lit passes for the whole level.
//
// The generator (legacyBleedGates.ts placeLegacyBleedGateWithin) and the keys-behind-Switches plan
// (legacyGatedKeyPlan.ts) both refuse such a tile: they pick another tile, or place no Switch there. The rule itself
// only narrows where a Switch may go, but the gate re-pricing in the felt tuner and the quality pass can then pick a
// different maze on gate levels, so those levels' golden fingerprints changed (REPINNED_SWITCH_TILE_RULE pins exactly
// which). Non-gate levels are unchanged. Pure: grid in, answer out.

type Grid = readonly (readonly boolean[])[];

/** A Switch tile needs at least this many open in-board sides (1 = a dead end's last tile, drawn as a cap). */
export const SWITCH_TILE_MIN_OPEN_SIDES = 2;

const open = (grid: Grid, x: number, y: number): boolean => grid[y]?.[x] === true;

/** Open in-board sides (up, down, left, right) of the tile at x, y on `grid` (wraps not counted). */
export const countLegacySwitchTileOpenSides = (grid: Grid, x: number, y: number): number => (
  (open(grid, x - 1, y) ? 1 : 0) + (open(grid, x + 1, y) ? 1 : 0) + (open(grid, x, y - 1) ? 1 : 0) + (open(grid, x, y + 1) ? 1 : 0)
);

/** True when a Switch may sit on x, y of `nothingLit` (the board with every Switch's wrap hidden): a floor tile, not a cap. */
export const isLegacySwitchTileAllowed = (nothingLit: Grid, x: number, y: number): boolean => (
  open(nothingLit, x, y) && countLegacySwitchTileOpenSides(nothingLit, x, y) >= SWITCH_TILE_MIN_OPEN_SIDES
);

/** The Switches of `gates` that break the rule on `nothingLit` (empty = every Switch is on a tile with two open sides). */
export const findLegacySwitchesOnDeadEnds = <T extends { readonly x: number; readonly y: number }>(
  nothingLit: Grid,
  gates: readonly T[]
): T[] => gates.filter((gate) => !isLegacySwitchTileAllowed(nothingLit, gate.x, gate.y));
