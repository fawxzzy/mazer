# 2026-12-29 - Playbook pin-consistency test

- WHAT changed:
  - New `tests/config/playbook-pin-consistency.test.ts` imports the Playbook version, the release URL derived from it and the sha256 from `scripts/playbook-runtime.mjs`, reads every `.github/workflows/*.y(a)ml` that names `PLAYBOOK_OFFICIAL_FALLBACK_SPEC`, `PLAYBOOK_OFFICIAL_FALLBACK_SHA256` or `playbook-runtime.mjs` (today `verify.yml`, the clean-environment job), and fails, naming the file:line and both values, when a URL, the version inside the URL tag or file name, or a sha256 differs. It also fails when no workflow carries a pin env line (no vacuous pass) or when a workflow pins the URL without the sha256 (or the reverse).
  - It holds no pin literal, so a re-pin edits the runtime script and the workflow env only, as before; `PLAYBOOK_PIN_ROOT` points it at a scratch copy for a mutation proof.
  - No `package.json` change: `tests/config` is one of the whole-folder runs (`FOLDER_RUNS` in `scripts/verify/required-tests-lib.mjs`), so `npm test` and the `verify.yml` leftover-folders step already run it.
- WHY it changed: the weekly digest named the failure: a pin changed in only one of the runtime script and the CI workflow makes local verify and CI validate different Playbook builds. Mazer had no test that read both.
- Rule: A value that must agree across two files gets one test that reads both (every workflow file, not one named file) and holds no literal of its own.
- Failure Mode: a re-pin edits `scripts/playbook-runtime.mjs` and misses the workflow env (or the reverse); the clean-environment job then installs a different build than local verify.
- Evidence: mutation proof on a scratch copy (runtime version, URL, URL tag only, runtime sha256, workflow sha256, no pin line, a second workflow with a stale URL, a second workflow with a different sha256, zero pin lines: each red naming file and both values, green after restore); a simulated 0.91.0 re-pin applied to the two pin files only keeps the test green; `repin.cjs plan --version 0.90.0 --from-release --repos mazer --check` reports UP_TO_DATE.
- Status: source only. No `src/**` change.
