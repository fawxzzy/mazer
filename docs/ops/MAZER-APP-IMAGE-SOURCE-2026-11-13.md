# Mazer app image: one source (MAZER-VIS-039, 2026-11-13; logo swap 2026-12-29; fox icon swap 2026-12-30)

> 2026-12-30: the source flipped again. Zac's fox-and-M icon (`src/brand/source-art/mazer-logo-original-1254.png`, 1254 x 1254, SHA-256 `c7c1d89dc304bc38f6ef8766b51c480d8d8349cf529f83d17bf1493f86608d59`) replaced the 2026-12-29 logo; the master is now `291b26222de6287ad98e9d12fa6a364e9562dcffbbe6cf134a628d9bff462bf8` (1,151,702 bytes) and icon URLs carry `?v=mazer-site-icon-v3`. Surface table, what of the 2026-12-29 logo was live, and the FawxzzyWeb follow-up: `docs/ops/MAZER-LOGO-SWAP-2026-12-30.md`. The 2026-12-29 values in the notes below are history.

> 2026-12-29: the source flipped. Zac's new logo (`src/brand/source-art/mazer-logo-original-1254.png`, 1254 x 1254, SHA-256 `1d2d0d2e5a2366856920cc2ea1098a30c65d2db87a1298a3bd2ff13f0a7ece79`) is now the source of truth and the generator resizes it into the 1024 master. FawxzzyWeb `public/apps/mazer/icon.png` is a COPY of the master that the Web repo must take (files in the PR evidence folder, see `docs/ops/MAZER-LOGO-SWAP-2026-12-29.md`). The older text below describes the 2026-11-13 state; the table values that changed are marked (v2). Icon URLs now carry `?v=mazer-site-icon-v2`.

Owner request: the image Mazer used for itself differed from the image the FawxzzyWeb site shows for Mazer. Both now come from one file, and every Mazer surface (install icons, favicons, link previews, iOS launch screens, the loader, the install gate) is derived from it.

## Source of truth

| Field | Value |
| --- | --- |
| Site repository | `fawxzzy/FawxzzyWeb` (local checkout `C:\ATLAS\repos\FawxzzyWeb`, commit `6f77084` when copied) |
| Site file | `public/apps/mazer/icon.png` (catalog key `icon` for slug `mazer` in `src/data/apps.ts`, the file the apps page and the Mazer detail page render) |
| Mazer master (v2) | `src/brand/source-art/mazer-app-icon-master.png`, made by `scripts/brand/generate-mazer-icons.mjs` (Lanczos3 resize of the 1254 logo, no retouching) |
| Identity (v3, 2026-12-30) | PNG, 1024 x 1024, 1,151,702 bytes, SHA-256 `291b26222de6287ad98e9d12fa6a364e9562dcffbbe6cf134a628d9bff462bf8` (was `a63351ddd82d63c74203ecdc1bed97cabc1763e8f8a901dbd3c26fa82ee26e9b`, 1,464,030 bytes, the 2026-12-29 logo, retired; before that `91764e546b8c1488b3d48baeda927ae18600b088178e190244fb9d8ce35e2440`, 934,398 bytes, retired) |
| Look (pre-2026-12-29, retired) | Pixel-art "M" drawn as a maze, green / red / cyan markers, the MAZER wordmark, a teal rounded frame, black surround (the file is fully opaque) |
| Replaced | the neon-diamond master `ede90e59...14d78` (1,173,366 bytes) and the 1200x630 maze-screenshot share preview `a7e34fa6...e9f7` |

The site has no separate Mazer link-preview image (its Open Graph image is the generic Fawxzzy one), so the Mazer link preview is the same app image composed onto a 1200x630 card.

To re-sync after the logo changes (v2: replace `mazer-logo-original-1254.png`, update `LOGO_SHA256`/`MASTER_SHA256` in the generator, run the generators, update the pins in `src/brand/mazerIconQualityTarget.ts` and `tests/brand/mazer-app-image-single-source.test.ts`, bump `MAZER_ICON_CACHE_VERSION`). The 2026-11-13 procedure was: copy the new file over the master, update `MASTER_SHA256` / `MASTER_BYTES` in `scripts/brand/generate-mazer-icons.mjs`, `MAZER_ICON_SOURCE_SHA256` and the derived hashes in `src/brand/mazerIconQualityTarget.ts` (and `SITE_SOURCE_SHA256` in `tests/brand/mazer-app-image-single-source.test.ts`), then run the four generators below and bump `MAZER_ICON_CACHE_VERSION`. The test `mazer-app-image-single-source.test.ts` compares against the site checkout when one exists and fails on drift (v2: it accepts only the pre-logo Web copy with a warning during the Web-copy pending window; the Web repo is not checked out in CI).

## Derivatives (all committed, all reproduced by `--check`)

| Output | Generator | Notes |
| --- | --- | --- |
| `public/icons/mazer-app-icon.png` | `node scripts/brand/generate-mazer-icons.mjs` | byte-identical copy, 1024, manifest "any" |
| `public/icons/icon-192.png`, `icon-512.png` | same | Lanczos3 resize of the whole master |
| `public/icons/icon-192-maskable.png`, `icon-512-maskable.png` | same | master scaled so the VISIBLE art (frame, maze, wordmark; measured radius 583 px of 1024) sits inside the 80% safe circle on black; the older "whole square in the circle" rule made the art 57% of the canvas, this makes it 70% |
| `public/icons/apple-touch-icon.png` | same | 180, flattened on `#02080f`, no alpha (iOS paints transparency black) |
| `public/favicon.ico`, `public/icons/mazer-app-icon.ico` | same | 16, 32, 48 PNG-in-ICO; black surround cropped and corners rounded (transparent) so a tab shows the art, not a black square |
| `public/share/mazer-share-hero.png` | `node scripts/brand/generate-share-hero.mjs` | 1200x630 link-preview card (changed 2026-12-17, Zac pick B; was the app image centred on teal, `mazer-share-preview.png`, now retired): one real level-7 frame from `src/brand/source-art/share-hero-L7.png` in a phone outline, the MAZER wordmark and a one-line tagline. Text is drawn by headless Chromium, so this one is NOT in the byte-for-byte `--check` set; `tests/architecture/share-metadata-contract.test.ts` pins its size, weight and copy |
| `public/splash/ios-*.png` (9) | `node scripts/brand/generate-ios-launch-art.mjs` | flat `#02080f` panel, no icon (changed 2026-12-03; was the icon at 30% of the width): the splash's first paint is the same flat colour, so the hand-over has nothing to compare, and the icon plus MAZER appear once from the splash stage |
| `src/brand/bootLoaderIconData.ts` and the `<img>` in `index.html` | `node scripts/brand/generate-boot-loader-icon.mjs` | 256 px lossy WebP (80), 11,356 bytes, inlined as a data URI so the loader never waits on a request |

No generator uses the network. `npm run brand:icons` and `npm run brand:icons:check` still drive the first one; the other three are run with `node` (this card does not edit `package.json`).

## Where the image is used

Manifest icons (192, 512, maskable 192 and 512, 1024) and the shortcut icon; `index.html` favicon links, apple-touch icon, `og:image`, `og:image:secure_url`, `twitter:image` (all `https://mazer.fawxzzy.com/share/mazer-share-hero.png?v=share-v3`), nine `apple-touch-startup-image` links (`?v=mazer-launch-v2`); the two watch-pass pages' favicon and apple-touch links; the HTML boot splash; the in-game loading cover; the install gate card. The in-game title wordmark is tile-font text and the Guide uses HUD icons, not the logo, so neither changed.

## Cache and size

- Icon URLs carry `?v=mazer-site-icon-v2` (v1 until 2026-12-29, before that `mazer-final-icon-v2`); the service worker ignores the `v` parameter (`ignoreURLParametersMatching`) and precache entries are revisioned by file content (Workbox md5), so the new bytes get new revisions and the old icons are dropped on the next service-worker update. `scripts/brand/verify-mazer-icon-delivery.mjs` checks this against a deployed origin.
- `includeAssets` precache weight: 2,257,957 B before, 1,740,528 B after (-517,429 B); `tests/architecture/boot-payload-budget.test.ts` stays green. The boot preload set (`public/assets`) is unchanged. `index.html` grew by about 14 KB (the inline icon plus the new loader CSS).
- `public/share/` and `public/splash/` are not precached (unchanged).

## Not verified

Link-preview rendering on real platforms (iMessage, Slack, Discord, X, Facebook caches keep the old image until they refetch; the `?v=share-v3` change forces a new URL), the home-screen icon on a real iOS or Android device, and the iOS launch image on a real iPhone.
