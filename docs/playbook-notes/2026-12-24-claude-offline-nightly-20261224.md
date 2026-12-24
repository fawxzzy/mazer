# 2026-12-24 - fix(ci): offline shell proof loads gate scenarios with the browser tutorial off (nightly red since 2026-12-20, #902)

- WHAT changed: scripts/analysis/verify-offline-shell.mjs now loads each install-gate scenario through the new withTutorialLabOff helper (scripts/analysis/lib/offline-shell-proof.mjs), adding ?lab=off before any hash. Two tests added in tests/analysis/offline-shell-proof.test.mjs.
- WHY it changed: #902 made the browser tutorial default ON on 2026-12-20, so a plain tab plays a maze before the install gate; the proof timed out waiting for the gate overlay and the Offline shell nightly failed every day since. No product bug.
- Rule: a default flip of a boot-path lab needs a sweep of proof scripts and nightlies that assume the old boot order.
- Evidence: vitest tests/analysis/offline-shell-proof.test.mjs 49/49; full local node scripts/analysis/verify-offline-shell.mjs run, 22 checks, none failed; npm run lint clean; playbook verify passed.
- Status: source only
