# 2026-12-29 - Vendor the Playbook core-reuse check

- WHAT changed:
  - `scripts/core-reuse-check.mjs` vendored unchanged from fawxzzy/playbook main 7640f636 (sha256 `b414e637650e78725aa7f60833875747bcc755261f5942e1d821300346691f7b`).
  - `playbook.config.json` opts in: `coreReuse.enabled: true`, base `origin/main`, cores = the maze generator (`src/domain/maze/**`, `src/domain/mazeV2/**`, `src/legacy-runtime/legacyMaze*.ts`) and the play board (`legacyBoard*`, `legacyPlay*`, `legacyMazeRenderFrame`), patterns for a second generator and a second screen/board.
  - `.github/workflows/verify.yml` runs it in the Playbook clean-environment job (checkout is `fetch-depth: 0`, so the base resolves and an unresolvable base fails with exit 2, never skips).
- WHY: the 2026-12-29 Daily incident (a second maze generator `dailyMazeToGameMaze` and a second screen where the spec said same game, config only).
- Rule: A new mode or variant reuses the one generator and play board with config only; a real exception needs an entry in `docs/core-reuse-justifications.json` (file, reason, owner, expiry).
- Pattern: vendored Playbook scripts stay byte-identical to the Playbook source; fix upstream, re-vendor with the sha256.
- Failure Mode: the pinned Playbook CLI (0.90.0) ignores the `coreReuse` key, so the standalone script step is the gate, not `playbook verify`.
- Decision: no gameplay change; existing Daily files are on main and not re-checked (only files added versus base are).
- Evidence: script exits 0 on main; a probe file declaring `dailyMazeToGameMaze` and a `variantBoardScreen.ts` exit 3 with both patterns.
- Status: source only.
