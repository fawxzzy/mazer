# 2026-12-26 - Bundler dependency security bump (vite 7.3.8 and its tree)

- WHAT changed: vite 7.3.1 -> 7.3.8 (package.json `^7.3.8`), plus lockfile-only refreshes inside existing ranges: esbuild 0.27.7 -> 0.28.2 (vite 7.3.8 allows `^0.27.0 || ^0.28.0`), postcss 8.5.8 -> 8.5.35, nanoid 3.3.11 -> 3.3.20, source-map-js 1.2.1 -> 1.3.0.
- WHY: open Dependabot alerts on these packages. No override needed; no major change.
- Evidence: production `dist/` before vs after is byte-identical for all 111 files except `release.json` (the stamp); same total size 5871771 bytes.
- Status: source only, not merged or deployed. Release message: none (no player-visible change).
