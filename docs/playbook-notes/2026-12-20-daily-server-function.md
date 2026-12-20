WHAT changed: MAZER-CHAL-001 daily server, source only. New Edge Function source `supabase/functions/mazer-daily-submit/` (`index.ts`, `submit.ts`, `verify.ts`) that replays a submitted move list with the CLIENT's `src/legacy-runtime/dailyMazeCore.ts` (imported by relative path, no copy), plus `scripts/daily/bundle-daily-submit.mjs` (esbuild bundle + sha256 for the deploy). New SQL proposal `docs/ops/sql-proposals/mazer-daily-maze-20261220/` (revision 4): `c_version` 2 to match client rules v2, and owner pick Q1 (default): an account ranks only with a confirmed email and at least 7 days of age, evaluated once when the finish is stored. The superseded 20261218 folder (version 1, byte-copied core) is untouched. Tests: `dailyMazeVerify` (new), `dailySubmitBundle` (new), `dailyMazeServerParity` and `dailyMazeSubmit` rewritten for the single copy.

WHY it changed: the r3 server copy was a version-1 byte copy and would have refused every v2 start; a second copy of the rules is a fork waiting to drift. One import graph and a bundle hash removes the fork and still gives the owner an exact thing to approve.

Proof: 79 vitest cases across the four files; PG 17 scratch run `run-evidence.mjs` PASSED 7 sections (pair, check 75, extra, aborts, mutants 12 incl. both gate mutants, concurrency, e2e 13); tsc includes `submit.ts` and `verify.ts`; the bundle hash is deterministic.

Decision: the function is deployed as a bundle, not a folder, because its imports leave the folder. The bundle sha256 and the `apply.sql` sha256 are two separate owner boxes.

Rule: when server code must follow client rules, import the client module and approve a bundle hash; a byte copy plus a parity test is the fallback, not the design. Failure Mode: a pinned copy at an old version silently refuses every request of the new client.

Status: source only. NOT applied, NOT deployed, no Deno run, not verified on a real phone; the live `auth.users` column shape is unconfirmed.
