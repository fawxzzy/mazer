# Mazer logo swap, 2026-12-29: surface table

> SUPERSEDED 2026-12-30: the logo described here was replaced by the fox-and-M icon, see `docs/ops/MAZER-LOGO-SWAP-2026-12-30.md`. Kept as history; its hashes are in the retired list of `tests/brand/mazer-app-image-single-source.test.ts`.

Owner request (verbatim, 2026-12-29): "replace every Mazer icon and image with my new logo, everywhere: the website, the app (PWA icons, favicon, splash/loading screens), the account screens, share images, app store assets, everything. ... First list every place a Mazer image is used, then make the sized versions each spot needs, and give me a preview link before anything goes live."

Source: `src/brand/source-art/mazer-logo-original-1254.png` (Zac's `mazer-logo.png`, 1254 x 1254 RGB PNG, 2,373,039 bytes, SHA-256 `1d2d0d2e5a2366856920cc2ea1098a30c65d2db87a1298a3bd2ff13f0a7ece79`), committed unretouched. Master: `src/brand/source-art/mazer-app-icon-master.png`, 1024 x 1024, 1,464,030 bytes, SHA-256 `a63351ddd82d63c74203ecdc1bed97cabc1763e8f8a901dbd3c26fa82ee26e9b`, a Lanczos3 resize of the logo and nothing else. Everything below is derived by `scripts/brand/generate-mazer-icons.mjs` and `scripts/brand/generate-boot-loader-icon.mjs` (deterministic: two runs, identical sha256; `--check` passes; `tests/brand/mazer-logo-icon-pixels.test.ts` re-renders every file and compares decoded pixels).

Checked against this worktree (origin/main bf1737d0 plus this change): every icon file name, delivery path and old sha prefix was grepped (sweep table at the end). The 2026-12-29 inventory was right on every BRAND row; it missed `scripts/analysis/verify-update-path.mjs:627` (only fetches `/favicon.ico`, no change needed).

## Surface table

Status: DONE = new bytes in this PR; EXTERNAL = file generated into the PR evidence folder for the other repo or a store, nothing touched there; LEFT = unchanged on purpose; MANUAL = outside any repo.

| Surface | File:line | Old size | New size | Change | Status |
| --- | --- | --- | --- | --- | --- |
| 1 Icon master | `src/brand/source-art/mazer-app-icon-master.png`; generator `MASTER_SHA256`; `src/brand/mazerIconQualityTarget.ts`; `tests/brand/mazer-app-image-single-source.test.ts` | 1024 RGBA, 934,398 B, sha 91764e54 | 1024, 1,464,030 B, sha a63351dd | Resized from the logo (D1); old sha in RETIRED list | DONE |
| 1b Logo archive source | `src/brand/source-art/mazer-logo-original-1254.png` | none | 1254 RGB, 2,373,039 B | New, unretouched; generator and test pin sha and size | DONE |
| 2 Favicon | `public/favicon.ico`; `index.html:33`; `watch-pass-paywall.html:7`; `watch-pass-preview.html:7`; `vite.config.ts` includeAssets | ICO 16/32/48, 9,764 B | ICO 16/32/48, 10,340 B | Crop to the bright M/fox box with 8% margin (D4); v2 | DONE |
| 3 Windows app icon | `public/icons/mazer-app-icon.ico`; `scripts/windows/Prepare-MazerShortcut.ps1:19,40` | 9,764 B | 10,340 B (same buffer as favicon) | Same as 2 | DONE (existing shortcuts keep the old icon: MANUAL M3) |
| 4 Full-size PWA icon | `public/icons/mazer-app-icon.png`; `manifest.webmanifest:63`; `scripts/analysis/build-cyber-arcade-comparison.mjs:23`; `scripts/analysis/capture-ui-surfaces.mjs:2214` | 1024, 934,398 B | 1024, 1,464,030 B | Byte copy of master; capture-ui-surfaces pin to new sha | DONE |
| 5 PWA icon 192 | `public/icons/icon-192.png`; `manifest.webmanifest:29,39`; `index.html:34` | 192, 66,579 B | 192, 63,393 B | Resize of master | DONE |
| 6 PWA icon 512 | `public/icons/icon-512.png`; `manifest.webmanifest:45`; `index.html:35` | 512, 397,704 B | 512, 400,029 B | Resize of master | DONE |
| 7 Maskable 192 | `public/icons/icon-192-maskable.png`; `manifest.webmanifest:51` | 192, 33,887 B | 192, 40,457 B | Bright M/fox inside the 80% safe circle; fill = logo edge colour (D3) | DONE |
| 8 Maskable 512 | `public/icons/icon-512-maskable.png`; `manifest.webmanifest:57` | 512, 211,137 B | 512, 265,532 B | Same as 7 | DONE |
| 9 Apple touch icon | `public/icons/apple-touch-icon.png`; `index.html:36`; both watch-pass pages line 8 | 180 RGB, 55,007 B | 180 RGB no alpha, 56,152 B | Full bleed, flattened on #02080f | DONE |
| 10 Boot splash icon (inline) | `index.html:185-187` between the loader-icon markers; `src/brand/bootLoaderIconData.ts` | 256 WebP q80, 15,778 B module | 256 WebP q80, 10,916 B (budget 20 KB), module 15,190 B | Crop margin 41 -> 20 px (the logo has no black surround; 20 px removes only the corner-rounding dead zone) | DONE |
| 11 Boot fallback icon | `index.html:162-167,194,211-214` | same data URI | same | Follows 10 | DONE |
| 12 Phaser loader overlay | `src/render/appLoaderOverlay.ts:198`; `src/render/appLoader.ts:45-47` | same data URI | same | Follows 10 | DONE |
| 13 Install gate and boot error screen | `src/boot/surfaceMarkup.ts:40-41`; `src/boot/installGate.ts:206,223`; `src/boot/bootErrorScreen.ts:21`; `src/styles/base.css:236-251,464-472` | same data URI | same | Follows 10 | DONE |
| 14 In-game account status screen | `src/scenes/MenuScene.ts:14343-14360` | same data URI | same | Follows 10 | DONE |
| 15 Website app icon | FawxzzyWeb `public/apps/mazer/icon.png` | 1024, 934,398 B | `out/fawxzzyweb/public/apps/mazer/icon.png`, 1024, 1,464,030 B | Byte copy of master | EXTERNAL |
| 16 Auth email icon | FawxzzyWeb `public/email/icons/mazer-192.png` (same path forever) | 192, 66,579 B | `out/fawxzzyweb/public/email/icons/mazer-192.png`, 63,393 B | Byte copy of icon-192 | EXTERNAL |
| 17/18 Storefront and account-portal icon | FawxzzyWeb `public/apps/mazer/storefront-icon.webp` | 256 WebP, 10,668 B | `out/fawxzzyweb/public/apps/mazer/storefront-icon.webp`, 256 WebP q80, 9,568 B | Resize of master | EXTERNAL |
| 19 Website `icon.svg` | FawxzzyWeb `public/apps/mazer/icon.svg` | orphan | none | Nothing references it | LEFT (Web follow-up: delete) |
| Store: App Store | none in repo | none | `out/store/ios-app-store-1024.png`, 1024 opaque, no alpha, square corners | Generated for a future listing | EXTERNAL |
| Store: Google Play icon | none in repo | none | `out/store/google-play-icon-512.png`, 512 32-bit, 431,665 B (< 1 MB), full square | Generated for a future listing | EXTERNAL |
| Store: Play feature graphic (option) | none in repo | none | `out/store/google-play-feature-graphic-1024x500.png`, opaque, logo centred on #02080f, no text | Optional | EXTERNAL |
| 20 Share hero (link preview) | `public/share/mazer-share-hero.png`; `index.html:8-23` | 1200x630, the word MAZER as text, no icon | unchanged | Not changed (D7): adding the logo is a UI change, Zac picks first. Option B render in the stills folder | LEFT |
| 20b Share hero source frame | `src/brand/source-art/share-hero-L7.png` | one gameplay frame, no logo | unchanged | Input of the share-hero generator; gameplay art | LEFT |
| 21 Result share card | `src/ui/shareCard/shareCardImage.ts:49` | drawn at run time | unchanged | Needs a code change; options after his pick | LEFT |
| 22 Menu wordmark, streak badge | `src/scenes/MenuScene.ts:1751-1759` and others | tile-font text | unchanged | The word, not the logo | LEFT |
| 23 Splash kicker text | `index.html:184,193`; `src/brand/authSurfaceCopy.ts:30` | text `MAZER` | unchanged | The word, not the logo | LEFT |
| 24 iOS launch art | `public/splash/ios-*.png`; `index.html:37-52` | 13 flat #02080f files, no icon | unchanged | Flat on purpose (Zac 2026-12-03, flicker); option B render in stills | LEFT |
| 25-28 Gameplay art | `public/screenshots/*`, `public/assets/hud/hud-icons.webp`, docs evidence, fixtures | gameplay | unchanged | Not the logo (D9) | LEFT |
| 29 Watch-pass pages | `watch-pass-paywall.html:7-8`, `watch-pass-preview.html:7-8` | v1 query | v2 query | Version string only | DONE |
| Cache bust | `index.html` x4, `manifest.webmanifest` x6, watch-pass x2, `verify-mazer-icon-delivery.mjs`, quality target, delivery-verifier test, menu-render-frame test | `mazer-site-icon-v1` | `mazer-site-icon-v2` | `git grep mazer-site-icon-v1` now matches only the test that bans it | DONE |

Manual spots outside the repo (none touched): M1 link-preview caches (only matter if the share hero changes), M2 installed home-screen icons (Android updates over time; iOS keeps the old icon until removed and re-added), M3 existing Windows shortcut (run `scripts/windows/Prepare-MazerShortcut.ps1` again), M4 Supabase dashboard auth-email branding (not checked), M5 GitHub social preview and Vercel avatar (not checked), M6 store listings (do not exist yet), M7 private claude.ai pages, M8 local archive copies (keep).

## Decisions

- D1 master: resized inside the generator (sharp Lanczos3, no sharpening, no colour change, metadata stripped). The pixel test proves master == plain Lanczos3 resize of the logo.
- D2: each file keeps its treatment (apple-touch opaque, no alpha; "any" icons full square as before; ICO corners 22% transparent).
- D3 maskable: the old "any channel >= 20 is art" measure counts the logo's dim maze, which runs to the corners (radius 1.278 x half-width) and would shrink the logo to about 0.6x. New named constants: `BRIGHT_ART_MIN_CHANNEL = 80` and `BRIGHT_ART_MIN_COMPONENT_AREA_RATIO = 1/8000`. Measured on the logo: maze texture tops out below channel 64, the M/fox and its markers are 80 and above, and the smallest bright feature is the star dots (under 100 px at 1254, area above 1/8000 of the master), so 80 cleanly separates art from texture. Measured bright radius 534.89 px of 1024; the art is scaled so that radius sits at 0.4 x size (the 80% safe circle); the fill outside the scaled image is the logo's edge colour `#000001` (sampled on an 8 px ring), so there is no seam. Checked by eye at 512 under circle, rounded-square and squircle masks. Option B (whole square scaled into the circle) is in the stills.
- D4 favicon: crop to the bright-art glyph box with `FAVICON_GLYPH_MARGIN_RATIO = 0.08` (0.06 clipped the M tips against the 22% corner rounding). Option B (whole square) is in the stills.
- D5 boot icon: 10,916 B, under the 20 KB budget, no limit raise needed.
- D6 to D9: not changed in the PR, see LEFT rows.

## Cross-repo pins and merge order

- FawxzzyWeb pins its icons by sha256 (`src/data/apps.ts`, `tests/e2e/fawxzzyweb.spec.ts`, `tests/auth-email-contract.test.mjs`: email 192 and the portal icon). A Web PR must replace the three files from `out/` and move those pins to the new shas in `out/MANIFEST.sha256.txt`.
- Mazer's drift alarm (`tests/brand/mazer-app-image-single-source.test.ts`) compares `public/apps/mazer/icon.png` in a FawxzzyWeb checkout with the master. It runs only when `C:/ATLAS/repos/FawxzzyWeb` exists, so CI (no Web checkout) never runs it. Locally: it passes when Web equals the new master, warns (console) while Web still has the pre-logo icon, and fails on anything else.
- Order: merge this Mazer PR first (the app and PWA update on deploy), then the Web copy PR with the `out/` files. Merging only Mazer leaves fawxzzy.com, the storefront card, the account portal and auth emails on the old art until the Web PR lands (a visible mismatch, not a break). Merging only Web would make the Web catalog show the new art while the app still has the old one, and the local drift alarm would fail.

## Same-class sweep

Root-cause pattern: one brand image lives in several places (repo file, inline data URI, cache-bust string, cross-repo copy, doc) and a swap misses one.

| Spot | File | Same bug? | Action |
| --- | --- | --- | --- |
| Old shas (9 delivered files plus old master) in source | `src/brand/mazerIconQualityTarget.ts:118`, `tests/brand/mazer-app-image-single-source.test.ts:34-48` | Intended | Superseded/retired lists only; the drift alarm accepts the pre-logo Web sha only with a warning |
| Old master sha in a historical doc | `docs/ops/MAZER-ICON-QUALITY-2026-VISUAL-TARGET-PACKET-2026-07-14.md:28` | Historical | Left (dated packet) |
| Old shas in board/registry exports | `config/mazer-board-events.jsonl`, `exports/*` | Historical | Left (generated records) |
| Cache-bust v1 | `index.html`, manifest, watch-pass pages, verifier, tests | Was the bug class | All moved to v2; the single-source test now bans `mazer-site-icon-v1` in those files |
| Inline loader icon in two places | `index.html` and `src/brand/bootLoaderIconData.ts` | Same class | One generator writes both; pixel test checks both carry the same data URI |
| Icon pin in the capture tool | `scripts/analysis/capture-ui-surfaces.mjs:2214` area | Same class | `iconTargetSha256` moved to the new master |
| Delivery verifier version string | `scripts/brand/verify-mazer-icon-delivery.mjs` | Same class | Bumped to v2, test updated |
| Icon fetched but not pinned | `scripts/analysis/verify-update-path.mjs:627` | No | None |
| Windows shortcut script | `scripts/windows/Prepare-MazerShortcut.ps1` | Reads the ICO | None; rerun locally (MANUAL) |
| Orphan website SVG | FawxzzyWeb `icon.svg` | Unreferenced | Web follow-up |

Orphan-icon lint (process idea, built): the last test in `tests/brand/mazer-logo-icon-pixels.test.ts` fails when an image file appears under `public/icons/`, `public/favicon.ico` or `src/brand/source-art/` that no generator writes, that is not on its short allow-list, or that this document does not name, so the next swap cannot miss a spot.
