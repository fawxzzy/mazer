# mazer-daily-submit (Edge Function, MAZER-CHAL-001 Daily maze) - DEPLOYED 2026-12-24

**Status: DEPLOYED to production** (v1 ACTIVE, `verify_jwt` on), together with the v3 database apply of 2026-12-24
(`docs/ops/sql-proposals/mazer-daily-maze-20261220-v3`). The downloaded live `index.ts` sha256
`22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005` equals the approved bundle hash.

What it does: the signed-in player's finished daily try arrives as a move list. The function takes the account from the
JWT (never the body), asks `mazer.mazer_daily_replay_context_v1` for the day's salt and status, rebuilds the day's maze
with the client's own generator, checks the client's fingerprint, replays every move and stores the verdict through
`mazer.mazer_daily_record_v1` (the server clock, not the client's, is what is ranked). A try that already has a verdict
is answered from the stored outcome with no rebuild.

| File | What |
|---|---|
| `index.ts` | Deno entry: builds the two Supabase clients (user token and service role), hands them to `submit.ts` |
| `submit.ts` | the request flow: CORS, 16 KB body cap (413), 401, body check (400), replay context, verdict, record. Pure of Deno, runs under Node in tests |
| `verify.ts` | the pure verdict: fingerprint check, replay, reject reason |

One copy of the v1 rules: `verify.ts` and `submit.ts` import the FROZEN `dailyMazeCore.ts` in this folder (the client now
builds mazes with the Mazer Generator, `src/legacy-runtime/mazerGeneratorModes.ts`; see
`docs/ops/sql-proposals/mazer-generator-server-20261230`); nothing here duplicates the maze. A test (`tests/legacy-runtime/dailyMazeServerParity.test.ts`) fails if a generator copy appears
under `supabase/` or if this folder gains an unexpected file.

## Deploy (owner-approved, NOT done in the PR that added this)

Order: the SQL first (`docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/`, its own box on the `apply.sql` sha256), then
this function (a second box on the bundle sha256). The function needs no new secret: `SUPABASE_URL`,
`SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to every Supabase function.

1. From a clean checkout of the approved commit: `node scripts/daily/bundle-daily-submit.mjs --out <empty dir>`. It
   writes `<dir>/supabase/functions/mazer-daily-submit/index.ts` (one self-contained file, the client core inlined,
   only `jsr:@supabase/supabase-js@2` stays external) and prints the sha256.
2. The printed sha256 must equal the approved one (`--check <sha>` exits 1 otherwise). The bundle is deterministic for a
   given source and esbuild version; the lockfile pins esbuild (0.27.7 when this was written), so install with
   `npm ci`. A different esbuild can change the bytes: then the hash is NOT approved, stop and ask.
3. Deploy only that file with `verify_jwt` ON (the default; a signed-in Mazer session only). Never deploy this folder
   as it is: its relative imports leave the folder and the Supabase bundler is not guaranteed to follow them.
4. Rollback: delete the function or redeploy the previous bundle; the SQL is independent (`rollback.sql`).

## What is verified and what is not

Verified: unit tests for the verdict (52 table-driven cases), the HTTP flow with fakes, the bundle (deterministic,
imports nothing outside itself, runs under a stubbed Deno), and an end-to-end run of `submit.ts` against the scratch
PostgreSQL 17 database (`run-pg17-e2e.txt`, 13 cases). NOT verified: a run under real Deno or on Supabase (nothing is
deployed), the live `auth.users` column shape the SQL gate reads, a real player's move list (none exists yet), a phone.

## Mazer Generator body (contract `mazer-generator-v1`, Option A: each device keeps its own board shape)

A body with `contract: "mazer-generator-v1"` carries the 32-hex maze `fingerprint`, `width`, `height`, `moves`, `clientMs`, `tryNo` and
`shape`: the five numbers the player's screen built the board with (`aspectRatio`, `scale`, `fraction`, `gridGrowth`,
`hudKeepOut`; src/legacy-runtime/mazerGeneratorReplay.ts `MazerDeviceShape`). The server bounds them (`parseMazerDeviceShape`),
rebuilds the maze from (day, salt, shape), compares the fingerprint and replays the moves. A missing or out-of-bounds shape is a
client fault (`fingerprint`, the try is kept). It cannot check that the shape matches a real screen, only that the maze is a
genuine Generator output for it. The one maze per day stays the same on every try of one device. See the package README in
`docs/ops/sql-proposals/mazer-generator-server-20261230/`.
