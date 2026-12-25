# 2026-12-25 - Pin Playbook 0.84.3

- WHAT changed:
  - The pinned Playbook CLI moved to 0.84.3 (SHA-256 `20e52933337a0ec53aa60f9cb5ef9fe24d6c09e1875cf7e4f1b195a99ca04028`, hashed from the downloaded release asset (1528654 bytes) and equal to the digest GitHub reports) in `scripts/playbook-runtime.mjs`, `.github/workflows/verify.yml`.
- WHY it changed: Re-pin to the v0.84.3 release (source of main de47df07: v0.83 lanes, doctor/help/ask fixes, learning-loop closure); GitHub release only, no npm.
- Rule: A re-pin changes the version, the tarball URL and the SHA-256 together, in every file that carries them, with the hash read from the release asset (never typed).
- Pattern: Before a release that rejects or changes a flag, search every consumer workflow and script for callers of it.
- Failure Mode: A pin changed in only one of the runtime script, its test and the CI workflow makes local verify and CI validate different Playbook builds.
- Decision: pin 0.84.3 only; tooling pin, no app behaviour change, no deploy needed for the pin.
- Evidence: this pull request's Playbook verify job and local `npm run playbook:verify` on the pinned v0.84.3 build (the runtime downloads the tarball and checks the SHA-256).
- Status: source only.
