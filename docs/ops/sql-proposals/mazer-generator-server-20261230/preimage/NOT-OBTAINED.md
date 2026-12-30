# Preimage: not obtained in this lane

No Supabase access was taken (hard stop for the lane; no CLI, no token). What is known without it:

- The deployed `mazer-daily-submit` was recorded on 2026-12-24 (`../../mazer-daily-maze-20261220-v3/README.md`) as `index.ts` sha256
  `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005`.
- `../rollback/index.ts` reproduces that exact hash from the committed sources at `4aff350c` (`node scripts/daily/bundle-daily-submit.mjs` run on that tree).

Before deploying the new bundle, run (read-only, via the `atlas-supabase` wrapper) `functions download mazer-daily-submit`, take the
sha256 of the downloaded `index.ts`, and compare to the value above. Equal: deploy. Different: stop and re-diff; do not deploy.

## Update 2026-12-30 (deploy step)

The read-only `functions download` was run before the deploy: the live `mazer-daily-submit` was v1 and its `index.ts` sha256 was `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005`, equal to `rollback/index.ts`, so the deploy went ahead (copy kept at `C:/ATLAS/tmp/daily-fn-deploy-20261230/preimage-live-v1`).
