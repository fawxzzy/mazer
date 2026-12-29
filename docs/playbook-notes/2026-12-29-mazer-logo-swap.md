# 2026-12-29 - Mazer logo swap (new logo is the source of every brand image)

- WHAT changed:
  - `src/brand/source-art/mazer-logo-original-1254.png` (Zac's logo, sha256 `1d2d0d2e5a2366856920cc2ea1098a30c65d2db87a1298a3bd2ff13f0a7ece79`) is committed unretouched and is the new source of truth; `scripts/brand/generate-mazer-icons.mjs` resizes it (Lanczos3) into the 1024 master and derives every icon; `scripts/brand/generate-boot-loader-icon.mjs` re-derives the 256 px boot WebP (art margin 41 -> 20 px).
  - New pixel proof `tests/brand/mazer-logo-icon-pixels.test.ts` re-renders every generated file from the committed logo and compares decoded RGBA, with two negative controls.
  - Cache bust `mazer-site-icon-v1` -> `v2` everywhere; nine old shas added to `RETIRED_ICON_SHA256`.
  - Surface table, left-alone list and merge order: `docs/ops/MAZER-LOGO-SWAP-2026-12-29.md`.
- WHY: owner request 2026-12-29 (replace every Mazer icon and image with the new logo).
- Rule: A brand image swap goes through the generators only; hand-edited icon bytes fail `brand:icons:check` and the pixel test.
- Pattern: one brand image lives in several places (repo file, inline data URI, cache-bust string, cross-repo copy, doc); sweep all of them by old sha prefix, file name and delivery path.
- Failure Mode: the old maskable measure (any channel >= 20 is art) counted the new logo's dim maze texture as art and would have shrunk the icon to 0.6x; it is now a bright-art measure (channel >= 80, component area >= 1/8000 of the master).
- Decision: flat iOS launch art, the word-MAZER share hero and the in-app result card are not changed here (Zac picks UI changes first); option renders exist outside the repo.
- Evidence: see the PR body (pixel proof lines, old-pin failure proof, stills).
- Status: source only; real-device icon update and FawxzzyWeb copy not verified.
