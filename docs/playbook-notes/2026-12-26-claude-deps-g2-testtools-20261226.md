# 2026-12-26 - chore(deps): vitest 4, vite-node pinned, cross-spawn 7.1.2

- WHAT changed: vitest ^3.2.4 -> ^4.1.12 (drops tinypool, moves @vitest/mocker to 4.1.12), cross-spawn 7.0.6 -> 7.1.2 in the lockfile, vite-node added as an explicit devDependency (^3.2.4), `--poolOptions.threads.singleThread` removed from scripts/verify/run-test-verify.mjs and the docs/test that quote it.
- WHY it changed: Dependabot alerts 9, 37, 46, 47, 36, 55, 64, 68, 69 (test tooling, dev scope).
- Rule: vitest 4 removed vite-node and `--poolOptions`; anything that spawns `node_modules/vite-node/vite-node.mjs` (mazev2 convergence harness, npm ai:* scripts) needs vite-node as its own dependency.
- Evidence: full npm test before 4 failed / 9448 passed (648 files, pre-existing legacy-reset); after, same 4 plus 3 harness + 1 marker failures that were fixed by the vite-node dependency and the marker edit, re-run green alone; architecture 460/460; build output identical in size per file; phone-shot chromium+webkit load ok.
- Status: source only
