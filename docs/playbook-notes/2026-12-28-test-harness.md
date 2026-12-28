# Playbook note: emulation test harness (2026-12-28)

Added test mode (`?testmode=`), a mocked Supabase server, 13 device presets and a playthrough runner (`scripts/test-harness/run.mjs`) for Mazer, with a CI bundle guard so none of it ships. Details: `docs/ops/MAZER-TEST-HARNESS.md`, manifest `docs/emulation-harness.json`.

- Rule: UI work must be reachable in test mode and checked with the runner before the PR.
- Failure mode caught while building: the signed-out screen probes a hard-coded live Supabase URL (`legacyProviderPreflight.ts`); the network guard now answers it locally and fails the run on any other live call.
- Follow-up: the pinned Playbook (0.84.3) has no `requireEmulationHarness` rule; add it on the next re-pin (`repin.cjs`).
