# Mazer coin shop (lane coinshop-20270101)

Status: flagged build, default OFF. `?shop=off|preview|on`. With the flag off (the build default) the game is identical to
main: no menu row, no sheet code loaded, nothing applied. Spec source: `C:\Users\zjhre\.claude\state\specs\coinshop-20270101.md`
(Zac 2026-12-31, quoted in the PR body).

## What is built

| Piece | Where |
|---|---|
| One flag, one reader | `src/legacy-runtime/coinShopFlag.ts` (`?shop`, knobs `shopPlace`, `shopLayout`, `shopPrices`, `shopCats`) |
| Catalog (15 categories, 2 built) + price tables | `src/legacy-runtime/coinShopCatalog.ts`; a valid `CosmeticCatalog` (new `shop` source in `src/domain/cosmetics/`) |
| Adapters (account RPC, in-memory preview) | `src/legacy-runtime/coinShopAdapters.ts` |
| Looks applied from the equipped item | `src/render/coinShopLooks.ts` (accent via the token, player colour via `setPlayerColour`) |
| Menu hook + Shop row | `src/legacy-runtime/legacyShopHook.ts`, `legacyMenuRows.ts`, `MenuScene.ts` (`// SHOP HOOK` lines), icon `shop` in `buttonIcons.ts` |
| Shop sheet (real app UI, mail-sheet shell) | `src/ui/shop/shopSheet.ts`, `shopMount.ts`, `shop.css` (tokens only) |
| Spend flow | tap a look to try it on; Buy asks the server price (`p_expected_price`); owned items Equip |
| Contract tests | `tests/architecture/coin-shop-flag-contained.test.ts`, `tests/legacy-runtime/coin-shop.test.ts` |
| SQL (proposal only, NOT APPLIED) | `docs/ops/sql-proposals/mazer-coin-shop-20270101/` |

Account-based: no localStorage, sessionStorage, indexedDB or cookie anywhere in shop code (tested). `?shop=preview` keeps a
400-coin balance in memory only. `?shop=on` needs the account RPCs; until the SQL is applied and a transport is wired the
sheet says it opens soon. The scene does not pass a transport yet (the RPC names are not in `LegacyAccountSyncRpcName`),
so `on` today shows the closed state: that is deliberate, it cannot spend anything.

ECON-001 (spending coins) is unsigned. The SQL says so and must not be applied before Zac signs it.

## Defaults chosen (each is a pick on the options page)

- Placement: Shop row after Leaderboard, above the Settings divider (`shopPlace=after-leaderboard`; `top`, `after-profile` offered).
- Layout: grid (`shopLayout=grid|list|rail`).
- Prices: mid table, common 40 / rare 100 / epic 250 (`low` 25/60/150, `high` 75/200/500).
- Categories built now: Accent colour and Player colour (`shopCats=built`); the other 13 are listed as "Soon" (`shopCats=all`).

Earn-rate evidence for the price pick (coins per level = `round(1 + 0.42*sqrt(L-2))`, from level 2, cap 30; daily = 10 + streak
step up to +10 + rank coins). Cumulative coins: L5 = 6, L13 = 22 (the median player), L30 = 72, L60 = 185, L100 = 374,
L200 = 985, L300 = 1744. At the mid table a 40-coin common look is about level 20 of play, a 250-coin epic about level 110:
that is the tension the price pick decides.

## Inventory: every thing Zac listed, and the teal accent

Counts are literal colour sites found by `grep` in the listed file (hex `0x......` or `'#......'`), counted 2027-01-01 on
base 87ec90b6. "Token seam" means the look already routes through one module a shop item can drive.

| Thing | Where it lives | Hard-coded colours | Seam for a shop item |
|---|---|---|---|
| Player | `src/render/playerColour.ts:50` `setPlayerColour`; `playerMarker.ts`, `sparkPlayerSkin.ts` | 0 in those files | yes: `setPlayerColour` (built: player colour) |
| Trail | `src/render/trailPalette.ts` (`PLAYER_COLOR` :58, iridescent stops :68, :84, :107) | 43 `0x`, 11 `'#'` | partial: `setPlayerColour` recolours the trail; iridescent stops are constants |
| Lasers | `src/render/edgeBeamArt.ts` (:50-54) | 0 (takes the player colour) | yes, follows `setPlayerColour` |
| Edge-screen stars | `src/render/edgeMarkers.ts` (:125-134) | 0 (takes the player colour) | yes, follows `setPlayerColour` |
| Coins | `src/render/coinLook.ts:59` `COIN_PALETTE`, `:69` `COIN_ACCENT` | 0 (derived) | one frozen palette object: a skin would swap it |
| Keys | `src/render/keyLook.ts` (`KEY_LOOK_IDS` glow / sonar / plate, :14-17), `keyGlyph.ts` | 0 | existing look ids (`?keyLook`), a skin maps to an id |
| Start | `src/render/startPinwheel.ts:40`; `endpointTileSkins.ts:94,111` `START_TILE_SKINS` | 0 | existing skin registry |
| End | `src/render/endpointTileSkins.ts:95,127` `END_TILE_SKINS` (default `twin-stars`) | 0 | existing skin registry |
| Switch tiles | `src/render/switchAsleepLook.ts:31-68` (`SWITCH_ASLEEP`, `SWITCH_GUIDE`), `bleedGateTileLook.ts` | 0 | none yet; the Socket Switch look is frozen (off-limits unless Zac says) |
| Maze tiles | `src/render/boardTileStyle.ts:37-39` (`keyline` default, `starlit`, `chip`, `trace`), `palette.ts` | 58 `0x` in palette.ts | style ids exist; the default tile style C Keyline is frozen |
| Background | `src/render/backdropStars.ts` (:31-39), `backdropStarHue.ts`, `palette.ts` | 2 + 4 | hue module exists; the dark neon look is frozen |
| Teal accent | token `semantic.info` `#6BE8E1` -> CSS var `--mazer-token-color-semantic-info` (`tokens.css:23`) | literal `#6BE8E1`: 24 sites in 7 files; `rgb(107,232,225)`: 4 sites; 58 `var(--...-semantic-info)` references | DOM: yes (inline override of the var, built). Canvas: no (see below) |

Related teals that are separate tokens, NOT moved by the accent: brand-gate `#3DDBD4` (3 sites), line-normal `#5D9F98` (7),
line-active `#A7E7D9` (2), tone-success `#72E0BF` (5), tone-info `#B7F2FF` (2).

### Accent: what the built item does and does not move

The Accent colour item sets `--mazer-token-color-semantic-info` inline on the document element. Everything that reads the CSS
var (the 58 references, including the shop sheet itself) follows. The canvas copies the token once at import
(`cyberArcadeMaterial.rail.cyan`, `MENU_DROPDOWN_ACCENT` used 30 times in the menu canvas, `BUTTON_ICON_PALETTE`), so the canvas
menu does not follow. The hard-coded `#6BE8E1` sites (24) also do not follow. Follow-ups, not built:

1. A canvas seam: `themeIconColor` in `src/theme/themes.ts:128` is the natural one place; route the three canvas copies through it.
2. Replace the 24 literal sites with the token var (a codemod plus a ratchet test, same pattern as the off-theme colour ratchet).

### Decision-registry tension

The registry decision `single-canonical-theme` forbids switchable themes. The shop's accent is a single colour slot
(`accent`), not a theme: backgrounds, tile style, hazards and the dark neon look stay fixed. Flagged here so Zac can rule
on whether an accent slot is inside that decision; the flag is off, so nothing ships before that is answered.

## Not built (listed, not hidden)

13 of 15 categories: trail, start, end, coin skins, switch tiles, maze tiles, background, lasers, edge stars, keys, plus
others in the catalog marked Soon. Each needs its own seam (table above) and several touch frozen looks, so they are not
built without Zac's word on the frozen items.
