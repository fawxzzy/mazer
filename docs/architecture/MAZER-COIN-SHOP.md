# Mazer coin shop (lane coinshop-20270101)

Status: SHIPPED DEFAULT ON (Zac 2027-01-01, "are there previews for me? or if not then just ship all"). `?shop=off` is the
kill switch (no menu row, no sheet code loaded, no look applied, identical to the game before the shop); `?shop=preview`
runs the in-memory wallet; `?shop=on` or no param runs the account adapter. Spec sources:
`coinshop-20270101.md` and `coinshop-ship-20270101.md` under the owner's specs folder (quoted in the PR body).
The account functions need the SQL in `docs/ops/sql-proposals/mazer-coin-shop-20270101/` applied (scratch-tested, NOT yet
applied to the live database); until then a signed-in player sees "the shop opens soon" and nothing is spent.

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
| Live accent seam (canvas teal follows the pick) | `src/theme/liveAccent.ts` (`accentHex`, `accentInt`, `accentRgba`, `accentKey`, `onAccentChange`, `liveAccent`) |
| Account transport (production) | `src/legacy-runtime/legacyShopHook.ts` builds `createLegacyAccountSyncSupabaseTransport`; looks persist on destroy and reset on an account change |
| Test mode | mock shop RPCs `src/testHarness/mockShopRpc.ts`; scenarios `shop`, `shop-offline`, `shop-accent-maze` |
| SQL (scratch-tested, NOT APPLIED to the live database) | `docs/ops/sql-proposals/mazer-coin-shop-20270101/` |

Account-based: no localStorage, sessionStorage, indexedDB or cookie anywhere in shop code (tested). `?shop=preview` keeps a
400-coin balance in memory only. The default (`on`) needs the account RPCs: the production transport is wired, and until the
SQL is applied the sheet says it opens soon (a missing function reads as "not open"), so nothing can be spent before the
apply. A guest sees a sign-in banner.

ECON-001 (spending coins): treated as signed off by the owner on 2027-01-01 (coordinator context). The live grant ledger
comment still says "No spends until ECON-001 is signed"; the SQL apply is a separate, coordinator-run step.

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

### Accent: what the built item moves (updated 2027-01-01: "Make the 24 teal spots in the maze follow the shop's color pick")

The Accent colour item sets `--mazer-token-color-semantic-info` inline on the document element, so everything that reads the
CSS var (the 58 references, including the shop sheet itself) follows. The canvas used to copy the token once at import, so it
did not. Now `src/theme/liveAccent.ts` is the ONE accent module: the shop's looks module (`coinShopLooks.ts`) is its only
writer (`setLiveAccent`), and canvas sites read `accentHex()` / `accentInt()` / `accentRgba()` at DRAW time. Only the token's own
teal is remapped, any other colour passes through, and with no accent chosen (the default Teal) every function returns its
input, so the default look is identical (`tests/theme/live-accent.test.ts`, plus the harness captures of the default menu
and maze). `accentKey()` is the cache key for any texture built from the accent; `onAccentChange` lets an owner repaint.

Sites that follow now (importers of the seam): the menu dropdown art and buttons, quick buttons, toggles, the Play-label glow
and attention, mail art, mechanic icons, the controller halo, the bleed gate renderer, scene layer and tile look, the first-time
host and the menu scene. Sites that do NOT follow yet (follow-ups; each is a module-level constant read at import, a DOM string
or a non-default style): `browserTutorialOverlay.ts` (DOM rgba string), `boardTileStyle.ts` trace glow and `trailReference`
(non-default tile style), `legacyButtonKit.ts`, `legacyGuideGlossaryPainter.ts`, `legacyLeaderboardView.ts`,
`legacyMenuButtonChrome.ts` (`rail.cyan` read at import), `legacyAccountStatusState.ts`, `neonTextSkin.ts` (partly),
`buttonIcons.ts`. The menu Play-label glow image keeps its old texture until the menu rebuilds (its key is accent-aware).

### Decision-registry tension

The registry decision `single-canonical-theme` forbids switchable themes. The shop's accent is a single colour slot
(`accent`), not a theme: backgrounds, tile style, hazards and the dark neon look stay fixed. Flagged here so Zac can rule
on whether an accent slot is inside that decision. It shipped default ON on Zac's "just ship all" (2027-01-01); `?shop=off`
is the kill switch.

## Not built (listed, not hidden)

13 of 15 categories: trail, start, end, coin skins, switch tiles, maze tiles, background, lasers, edge stars, keys, plus
others in the catalog marked Soon. Each needs its own seam (table above) and several touch frozen looks, so they are not
built without Zac's word on the frozen items.
