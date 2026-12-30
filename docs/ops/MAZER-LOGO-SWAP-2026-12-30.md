# Mazer fox icon swap, 2026-12-30: surface table

Owner request (verbatim, 2026-12-30): "Change of plans on the logo: this new image is actually the new icon for Mazer. It replaces the logo from Dec 29 (the #963 logo work). It is a black fox face over a neon lime pixel-block M on a dark maze background, 1254x1254 PNG ... Swap it into every spot the Dec 29 logo went (site, app icons, loading screens, account screens, share images) in the right sizes, and give a preview link before it goes live, like last time. Keep the Daily server fix (#966) going as it is. Note what of the old logo was already live."

Source: `src/brand/source-art/mazer-logo-original-1254.png` (Zac's `mazer-logo.png`, 1254 x 1254, 8-bit RGB PNG, no alpha, 1,873,682 bytes, SHA-256 `c7c1d89dc304bc38f6ef8766b51c480d8d8349cf529f83d17bf1493f86608d59`), committed unretouched, same path as the 2026-12-29 logo it replaced. Master: `src/brand/source-art/mazer-app-icon-master.png`, 1024 x 1024, 1,151,702 bytes, SHA-256 `291b26222de6287ad98e9d12fa6a364e9562dcffbbe6cf134a628d9bff462bf8`, a Lanczos3 resize of the source and nothing else. Everything below is derived by `scripts/brand/generate-mazer-icons.mjs` and `scripts/brand/generate-boot-loader-icon.mjs` (deterministic, `--check` passes, `tests/brand/mazer-logo-icon-pixels.test.ts` re-renders every file and compares decoded pixels). The pipeline, file names and delivery paths are the 2026-12-29 ones (`docs/ops/MAZER-LOGO-SWAP-2026-12-29.md`, history); only the art, the pins and the cache-bust version moved.

## What of the 2026-12-29 logo was already live

Read-only fetch of `https://mazer.fawxzzy.com` on 2026-12-30 10:56 UTC (cache-busted requests), compared with the repo at `c85a3788` (the #963 merge):

| Item | Live? | Evidence |
| --- | --- | --- |
| `favicon.ico` and `icons/mazer-app-icon.ico` | LIVE | both sha256 `6c101aa5...` = repo at c85a3788 |
| `icons/apple-touch-icon.png` | LIVE | `99f2b463...` = repo |
| `icons/icon-192.png`, `icon-512.png` | LIVE | `45de9e07...`, `05465143...` = repo |
| `icons/icon-192-maskable.png`, `icon-512-maskable.png` | LIVE | `eae38fe4...`, `37cc1853...` = repo |
| `icons/mazer-app-icon.png` (1024 manifest icon) | LIVE | `a63351dd...` = repo |
| `manifest.webmanifest`, `index.html` | LIVE with `?v=mazer-site-icon-v2` | 6 and 4 matches; v1 gone |
| Inline boot-splash / loader / install-gate / account-status icon (one data URI) | LIVE | the WebP inside the live `index.html` hashes to `aca1f958...` = `MAZER_BOOT_LOADER_ICON_WEBP_SHA256` at c85a3788 |
| Player update note `2026-12-29-e` ("Mazer has a new logo") | shipped with that build | `content/updates/entries/2026-12-29-e.json` |

So the 8 icon files (the two ICO copies are one buffer) plus the inline icon were byte-equal on the live site: the whole 2026-12-29 logo delivery was live (deploy: unaliased build `fawxzzy-mazer-ik9qt98r5`, stamp-probe PASS, alias `mazer.fawxzzy.com` moved to it, per the 2026-12-29 deploy record; the fetch above proves the bytes, not the deployment name).

What of the 2026-12-29 work was NOT live anywhere (existed only as repo files or evidence): the FawxzzyWeb copies (`public/apps/mazer/icon.png`, `storefront-icon.webp`, `public/email/icons/mazer-192.png` are still the pre-logo art on FawxzzyWeb `origin/main`, sha prefixes `91764e54`, `d369527a`, `cf8f46d8`, read 2026-12-30), the store files (never uploaded), and the Windows shortcut icon (existing shortcuts keep the old icon). The 2026-12-29 logo therefore never reached fawxzzy.com, the storefront card, the account portal or auth emails.

## Surface table

Status: DONE = new bytes in this PR; EXTERNAL = file generated into the evidence folder for the other repo or a store, nothing touched there; LEFT = unchanged on purpose; MANUAL = outside any repo.

| Surface | File:line | Old (2026-12-29) | New | Change | Status |
| --- | --- | --- | --- | --- | --- |
| 1 Icon master | `src/brand/source-art/mazer-app-icon-master.png`; generator `MASTER_SHA256`; `src/brand/mazerIconQualityTarget.ts`; `tests/brand/mazer-app-image-single-source.test.ts` | 1024, 1,464,030 B, sha a63351dd | 1024, 1,151,702 B, sha 291b2622 | Lanczos3 resize of the new source; old sha in the RETIRED list | DONE |
| 1b Source archive | `src/brand/source-art/mazer-logo-original-1254.png` | 1254, 2,373,039 B, sha 1d2d0d2e | 1254, 1,873,682 B, sha c7c1d89d | Replaced in place; generator and test pin sha and size | DONE |
| 2 Favicon | `public/favicon.ico`; `index.html:33`; `watch-pass-paywall.html:7`; `watch-pass-preview.html:7`; `vite.config.ts` includeAssets | ICO 16/32/48, 10,340 B | ICO 16/32/48, 10,141 B | Crop to the bright M/fox box (glyph 687 x 681 of 1024) with 8% margin, 22% rounded corners; v3 | DONE |
| 3 Windows app icon | `public/icons/mazer-app-icon.ico`; `scripts/windows/Prepare-MazerShortcut.ps1:19,40` | 10,340 B | 10,141 B (same buffer as favicon) | Same as 2 | DONE (existing shortcuts keep the old icon: MANUAL M3) |
| 4 Full-size PWA icon | `public/icons/mazer-app-icon.png`; `manifest.webmanifest`; `scripts/analysis/build-cyber-arcade-comparison.mjs:23`; `scripts/analysis/capture-ui-surfaces.mjs:2220` | 1024, 1,464,030 B | 1024, 1,151,702 B | Byte copy of master; capture-ui-surfaces pin moved | DONE |
| 5 PWA icon 192 | `public/icons/icon-192.png`; `manifest.webmanifest`; `index.html:34` | 192, 63,393 B | 192, 52,539 B | Resize of master | DONE |
| 6 PWA icon 512 | `public/icons/icon-512.png`; `manifest.webmanifest`; `index.html:35` | 512, 400,029 B | 512, 302,223 B | Resize of master | DONE |
| 7 Maskable 192 | `public/icons/icon-192-maskable.png`; `manifest.webmanifest` | 192, 40,457 B | 192, 40,896 B | Bright M/fox inside the 80% safe circle (radius 492 px of 1024 measured; scale 0.8325); fill = the art's own edge colour `#000000` | DONE |
| 8 Maskable 512 | `public/icons/icon-512-maskable.png`; `manifest.webmanifest` | 512, 265,532 B | 512, 235,202 B | Same as 7 | DONE |
| 9 Apple touch icon | `public/icons/apple-touch-icon.png`; `index.html:36`; both watch-pass pages line 8 | 180 RGB, 56,152 B | 180 RGB no alpha, 47,120 B | Full bleed, opaque | DONE |
| 10 Boot splash icon (inline) | `index.html` between the loader-icon markers; `src/brand/bootLoaderIconData.ts` | 256 WebP q80, 10,916 B | 256 WebP q80, 9,956 B (budget 20 KB) | Crop margin stays 20 px (only maze texture is cut by the rounded corners) | DONE |
| 11 Boot fallback icon | `index.html:162-167,194,211-214` | same data URI | same | Follows 10 | DONE |
| 12 Phaser loader overlay | `src/render/appLoaderOverlay.ts:198`; `src/render/appLoader.ts:45-47` | same data URI | same | Follows 10 | DONE |
| 13 Install gate and boot error screen | `src/boot/surfaceMarkup.ts:40-41`; `src/boot/installGate.ts:206,223`; `src/boot/bootErrorScreen.ts:21`; `src/styles/base.css:236-251,464-472` | same data URI | same | Follows 10 | DONE |
| 14 In-game account status screen | `src/scenes/MenuScene.ts:14343-14360` | same data URI | same | Follows 10 | DONE |
| 15 Website app icon | FawxzzyWeb `public/apps/mazer/icon.png` | 1024, 934,398 B (still pre-logo) | `out/fawxzzyweb/public/apps/mazer/icon.png`, 1024, 1,151,702 B | Byte copy of master | EXTERNAL |
| 16 Auth email icon | FawxzzyWeb `public/email/icons/mazer-192.png` | 192, 66,579 B (still pre-logo) | `out/fawxzzyweb/public/email/icons/mazer-192.png`, 52,539 B | Byte copy of icon-192 | EXTERNAL |
| 17/18 Storefront and account-portal icon | FawxzzyWeb `public/apps/mazer/storefront-icon.webp` | 256 WebP, 10,668 B (still pre-logo) | `out/fawxzzyweb/public/apps/mazer/storefront-icon.webp`, 256 WebP q80, 8,854 B | Resize of master | EXTERNAL |
| 19 Website `icon.svg` | FawxzzyWeb `public/apps/mazer/icon.svg` | orphan | none | Nothing references it | LEFT (Web follow-up: delete) |
| Store: App Store | none in repo | none | `out/store/ios-app-store-1024.png`, 1024 opaque, no alpha | Generated for a future listing | EXTERNAL |
| Store: Google Play icon | none in repo | none | `out/store/google-play-icon-512.png`, 512, 328,531 B | Generated for a future listing | EXTERNAL |
| Store: Play feature graphic (option) | none in repo | none | `out/store/google-play-feature-graphic-1024x500.png`, opaque, icon centred on `#02080f`, no text | Optional | EXTERNAL |
| 20 Share hero (link preview) | `public/share/mazer-share-hero.png`; `index.html:8-23` | 1200x630, a gameplay frame and the word MAZER, no icon | unchanged | The 2026-12-29 logo never went here either (D7 of that swap: adding the icon is a UI change Zac picks first) | LEFT |
| 20b Share hero source frame | `src/brand/source-art/share-hero-L7.png` | one gameplay frame | unchanged | Gameplay art, not the icon | LEFT |
| 21 Result share card | `src/ui/shareCard/shareCardImage.ts:49` | drawn at run time | unchanged | Needs a code change; Zac's pick first | LEFT |
| 22 Menu wordmark, streak badge | `src/scenes/MenuScene.ts` | tile-font text | unchanged | The word, not the icon | LEFT |
| 23 Splash kicker text | `index.html:184,193`; `src/brand/authSurfaceCopy.ts:30` | text `MAZER` | unchanged | The word, not the icon | LEFT |
| 24 iOS launch art | `public/splash/ios-*.png` | flat `#02080f`, no icon | unchanged | Flat on purpose (Zac 2026-12-03, flicker) | LEFT |
| 25 Gameplay art | `public/screenshots/*`, `public/assets/hud/hud-icons.webp`, docs evidence | gameplay | unchanged | Not the icon | LEFT |
| 26 Watch-pass pages | `watch-pass-paywall.html:7-8`, `watch-pass-preview.html:7-8` | v2 query | v3 query | Version string only | DONE |
| Cache bust | `index.html` x4, `manifest.webmanifest` x6, watch-pass x2, `verify-mazer-icon-delivery.mjs`, `mazerIconQualityTarget.ts`, delivery-verifier test, menu-render-frame test | `mazer-site-icon-v2` | `mazer-site-icon-v3` | `git grep mazer-site-icon-v2` matches only the single-source test that bans it and history docs | DONE |
| Player update note | `content/updates/entries/2026-12-30-a.json` | `2026-12-29-e` "Mazer has a new logo" | "Mazer has a new icon" | One new Mail entry; the old one stays (history, already shown) | DONE |

Manual spots outside the repo (none touched): M1 link-preview caches (only matter if the share hero changes), M2 installed home-screen icons (Android updates over time; iOS keeps the old icon until removed and re-added; the 2026-12-29 logo is what an installed phone has now), M3 existing Windows shortcut (rerun `scripts/windows/Prepare-MazerShortcut.ps1`), M4 Supabase dashboard auth-email branding (not checked), M5 GitHub social preview and Vercel avatar (not checked), M6 store listings (do not exist yet).

## Decisions

- D1 master: resized inside the generator (sharp Lanczos3, no sharpening, no colour change, metadata stripped), as on 2026-12-29.
- D2 maskable: the bright-art measure from 2026-12-29 (channel >= 80, component area >= 1/8000) was re-checked on the new art, not assumed. The bright-art radius is stable from threshold 48 to 120 (494.2 down to 491.7 px of 1024; the dim maze never counts), so 80 stays. Radius 492 px puts the art at 0.8325 of the canvas, inside the 80% safe circle, checked by eye under circle and rounded-square masks. The new art's border is pure black, so the padding colour is `#000000` (was `#000001`).
- D3 favicon: same glyph crop and 8% margin; at 16 px the M reads as a lime M on dark, the fox is only suggested; at 32 and 48 the ears and eyes read.
- D4 boot icon: margin 20 px unchanged, 9,956 B, no budget change.
- D5 share hero, iOS launch art, result card: not changed (see LEFT rows); the 2026-12-29 logo was not there either.

## Cross-repo pins and merge order

- FawxzzyWeb has NOT taken the 2026-12-29 copy, so it still shows the pre-logo icon. A single Web PR should take the three files from `out/fawxzzyweb/` and move its sha pins (`src/data/apps.ts`, `tests/e2e/fawxzzyweb.spec.ts`, `tests/auth-email-contract.test.mjs`: email 192 and the portal icon) to the new shas in `out/MANIFEST.sha256.txt`. Do not take the 2026-12-29 files from the old evidence folder.
- Mazer's drift alarm (`tests/brand/mazer-app-image-single-source.test.ts`) compares FawxzzyWeb `public/apps/mazer/icon.png` with the master when `C:/ATLAS/repos/FawxzzyWeb` exists (CI never runs it): equal passes, the pre-logo sha warns, anything else fails.
- Order: merge this Mazer PR first, then the Web copy PR.

## Same-class sweep

Root-cause pattern: one brand image lives in several places (repo file, inline data URI, cache-bust string, cross-repo copy, doc, comment) and a swap misses one.

| Spot | File | Same bug? | Action |
| --- | --- | --- | --- |
| 2026-12-29 shas (source, master, 8 delivered files, boot WebP) in source | `src/brand/mazerIconQualityTarget.ts`, tests | Was the bug class | Moved to the new shas; the nine old shas are in `RETIRED_ICON_SHA256`, which fails the build if any file under `public/` or `src/brand/` has those bytes or any scanned source names them |
| Cache-bust v2 | `index.html`, manifest, watch-pass pages, verifier, quality target, tests | Was the bug class | All moved to v3; the single-source test now bans v1 and v2 |
| Inline loader icon in two places | `index.html` and `src/brand/bootLoaderIconData.ts` | Same class | One generator writes both; pixel test checks both carry the same data URI |
| Icon pin in the capture tool | `scripts/analysis/capture-ui-surfaces.mjs:2220` | Same class | `iconTargetSha256` moved |
| Maskable padding colour `#000001` | `src/brand/mazerIconQualityTarget.ts:98`, `tests/brand/mazer-icon-quality-target.test.ts:120` | Same class | Moved to `#000000` (measured edge colour of the new art) |
| Stale size comments (934 KB, 1.46 MB) | `vite.config.ts:62`, `scripts/brand/verify-mazer-icon-delivery.mjs:20` | Same class | Corrected to the current size |
| Old doc and Playbook note | `docs/ops/MAZER-LOGO-SWAP-2026-12-29.md`, `docs/ops/MAZER-APP-IMAGE-SOURCE-2026-11-13.md` | Same class | Old doc marked superseded; image-source doc points here and carries the new identity |
| Old hashes in board/registry exports and dated packets | `config/mazer-board-events.jsonl`, `exports/*`, `docs/ops/MAZER-ICON-QUALITY-2026-07-14-*` | Historical | Left (generated records) |
| Palette: page colour `#02080f` and teal glow | `index.html` boot splash, `src/styles/base.css` | Not an icon colour | Left: the dark neon look is frozen; the lime icon sits on the same dark page (screenshots in the PR) |
| Icon fetched but not pinned | `scripts/analysis/verify-update-path.mjs:627` | No | None |
| In-app guide / HUD icons | `src/ui`, `public/assets/hud` | No (the guide shows HUD icons, not the app icon) | None |
| Orphan website SVG | FawxzzyWeb `icon.svg` | Unreferenced | Web follow-up |
