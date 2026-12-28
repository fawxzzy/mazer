# 2026-12-28 - Pin Playbook 0.86.0

- WHAT changed:
  - The pinned Playbook CLI moved to 0.86.0 (SHA-256 `150036fc2e019b7f678d672b41042a1cabfd0e12937809b3318ecd52a7f0155d`, hashed from the downloaded release asset (1540357 bytes) and equal to the digest GitHub reports) in `scripts/playbook-runtime.mjs`, `.github/workflows/verify.yml`.
- WHY it changed: Adds emulation-receipt.v1 + opt-in requireEmulationHarness requireReceipt (PR #106); requireEmulationHarness rule (PR #105); prepush deps hint (#104). No behaviour change unless a repo opts in.
- Rule: A re-pin changes the version, the tarball URL and the SHA-256 together, in every file that carries them, with the hash read from the release asset (never typed).
- Pattern: Before a release that rejects or changes a flag, search every consumer workflow and script for callers of it.
- Failure Mode: A pin changed in only one of the runtime script, its test and the CI workflow makes local verify and CI validate different Playbook builds.
- Decision: pin 0.86.0 only; tooling pin, no app behaviour change, no deploy needed for the pin.
- Evidence: this pull request's Playbook verify job and local `npm run playbook:verify` on the pinned v0.86.0 build (the runtime downloads the tarball and checks the SHA-256).
- Status: source only.
