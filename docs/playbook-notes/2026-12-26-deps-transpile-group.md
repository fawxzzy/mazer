# 2026-12-26 - Dependabot group g3b: transpile/minify toolchain

- WHAT changed: lockfile bumps for browserslist, baseline-browser-mapping, @babel/core, @babel/plugin-transform-modules-systemjs, terser, sharp (0.35.5, exact pin kept); `overrides` in package.json forces serialize-javascript ^7.1.3 under @rollup/plugin-terser.
- WHY: workbox-build@7.4.0 pins @rollup/plugin-terser@^0.4.3, which requires serialize-javascript ^6 (vulnerable, no 6.x fix). No parent range allows 7.x, so a scoped override is the only route short of dropping workbox.
- Proof: dist file list, sizes, sw.js, app-sw.js, workbox chunk and icons are byte-identical before and after; only release.json differs.
- Status: source only, not merged or deployed. Dev/build-time packages only; no player-visible change.
