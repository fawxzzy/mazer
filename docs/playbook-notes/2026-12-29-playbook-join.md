# 2026-12-29 - Playbook join (agent-entry block, config sync)

- WHAT changed:
  - `playbook join --write` (v0.90.0) added the generated block between the `PLAYBOOK:AGENT_ENTRY` markers at the end of `AGENTS.md`; every existing line is kept.
  - `playbook.config.json` gains `verify.rules.requireAgentEntry` (file `AGENTS.md`, command `node scripts/playbook-runtime.mjs`), added by hand because join will not rewrite a config that is not in canonical JSON form.
  - `scripts/playbook-runtime.mjs` lets `join` through the bridge allow-list; `.github/workflows/verify.yml` runs `join --check` after Playbook verify in the existing job (no new job name).
- WHY it changed: build step 4 of docs/PLAYBOOK_SPEC.md (consumer join); agents get one maintained entry point and `join --check` proves it stays in sync.
- Rule: A generated block is refreshed by its command, never edited by hand; CI runs the check.
- Pattern: Before running a generator that creates files, dry-run it (`--check`) and drop any output that would add a CI job name the ruleset matches.
- Failure Mode: `join --write` also creates `.github/workflows/playbook-verify.yml`, a second verify workflow; it was not kept because `verify.yml` already runs verify and a new job name would not match the required checks.
- Decision: `docs/emulation-harness.json` and the emulation receipts from #957 are untouched (join reported them unchanged).
- Evidence: `join --check` exits 0; local Playbook verify.
- Status: source only.
