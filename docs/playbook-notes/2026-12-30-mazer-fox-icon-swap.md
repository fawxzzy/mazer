# 2026-12-30 - Mazer fox icon swap (the new icon replaces the 2026-12-29 logo)

- WHAT changed:
  - `src/brand/source-art/mazer-logo-original-1254.png` is now Zac's fox-and-M icon (sha256 `c7c1d89dc304bc38f6ef8766b51c480d8d8349cf529f83d17bf1493f86608d59`, committed unretouched). `scripts/brand/generate-mazer-icons.mjs` resizes it (Lanczos3) into the 1024 master and derives every icon; `scripts/brand/generate-boot-loader-icon.mjs` re-derives the inline boot WebP.
  - Pins moved in `src/brand/mazerIconQualityTarget.ts`, the brand tests and `scripts/analysis/capture-ui-surfaces.mjs`; the 2026-12-29 logo and its outputs are added to `RETIRED_ICON_SHA256`.
  - Cache bust `mazer-site-icon-v2` -> `v3` everywhere (the old logo is live under v2); the single-source test bans v1 and v2.
  - Player update note `content/updates/entries/2026-12-30-a.json`.
  - Surface table, what of the 2026-12-29 logo was live, and the FawxzzyWeb follow-up: `docs/ops/MAZER-LOGO-SWAP-2026-12-30.md`.
- WHY: owner request 2026-12-30 (the new image is the new Mazer icon and replaces the 2026-12-29 logo).
- Rule: a brand image swap goes through the generators only; the maskable bright-art threshold is re-measured on every new art, never assumed.
- Pattern: one brand image lives in several places (repo file, inline data URI, cache-bust string, cross-repo copy, doc, size comment); sweep all of them by old sha prefix, file name and delivery path.
- Failure Mode: padding colour and size comments silently carry the previous art's values (`#000001`, 934 KB, 1.46 MB).
- Status: source only; real-device icon update and the FawxzzyWeb copy not verified. Nothing is deployed by this change.
