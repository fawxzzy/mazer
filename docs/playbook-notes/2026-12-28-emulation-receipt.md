# Playbook note: emulation harness rules on (2026-12-28)

Mazer now opts in to the Playbook rule `requireEmulationHarness` with `requireReceipt` (Playbook 0.86.0 has both). `playbook.config.json` names `docs/emulation-harness.json`; the receipt is `.playbook/emulation-receipt.json` (gitignored, `emulation-receipt.v1`).

- What: `scripts/test-harness/run.mjs` now writes the receipt after a run (`run-receipt.mjs`, plus the vendored Playbook helper `emulation-receipt.mjs`, copied unchanged from Playbook `scripts/emulation-receipt.mjs`). The manifest's `playthrough.saves` and `playthrough.checks` became token arrays the rule requires. The "Playbook clean-environment validation" job installs Chromium and WebKit and runs the playthrough before `playbook verify`.
- Why: the manifest alone cannot show the harness ever ran; the receipt ties a green run (all 7 device categories, WebKit on the webkit engine, CLS within 0.25, 0 console errors, hashed screenshots) to the commit.
- Rule: a UI change needs a fresh playthrough on the exact commit before `playbook verify` passes locally: `node scripts/test-harness/run.mjs --preset default --scenario <ids>` then `npm run playbook:verify`. Receipt is stale when any file under `src`, `public`, `index.html` or `scripts/test-harness` changed since the run.
- Failure mode: a partial run (`--preset iphone-se`) overwrites the receipt and verify then reports `receipt-device-category-missing`; that is the intended result, rerun with the default preset.
- Supersedes the follow-up in `2026-12-28-test-harness.md` (the rule is now enabled).
