# Daily maze database proposal (MAZER-CHAL-001) - PROPOSED, NOT APPLIED

Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Nothing here has touched the live database and the Edge Function was
never deployed. The apply needs Zac's box on the exact `apply.sql` sha256 below, after the open items in the checklist.
Design and core contract: `docs/ops/MAZER-DAILY-MAZE.md` (PR 1, `src/legacy-runtime/dailyMazeCore.ts`).

## What and why

One shared maze per UTC day; the FIRST try is the scored one, ranked by the SERVER's start-to-finish clock (moves break
ties); the server replays the submitted move list before it accepts a finish; everything is keyed on the account.

- `mazer.mazer_daily_salts`: one random 16-hex salt per UTC day, created when the first player starts. The maze depends
  on it (core `buildDailyMaze(date, salt)`), so nobody can build or pre-solve the day's maze before their try starts.
  No client role and not even `service_role` can read the table directly; the salt leaves only through
  `mazer_daily_start_v1` (to the player who started) and `mazer_daily_replay_context_v1` (to the Edge Function).
- `mazer.mazer_daily_attempts`: one row per account and day (primary key `user_id, day`): status
  `started | finished | rejected`, server `started_at` / `finished_at` / `server_ms`, moves, client time (kept, never
  ranked), reject reason, streak, coins (finish, streak, rank), final rank and a `rank_final` flag. RLS on, no policy.
- `mazer.mazer_daily_bad_words`: EMPTY on purpose (see Needs Zac). A public name containing a listed word, after
  lower-casing, stripping non `a-z0-9` and folding leet digits `0 1 3 4 5 7` to `o i e a s t`, shows as `Player xxxx`.
- Owner-only helpers: `mazer_daily_today_v1`, `mazer_daily_public_name_v1`, `mazer_daily_ranked_v1(day)`.
- RPCs (all `security definer`, `search_path` empty):
  - `mazer_daily_start_v1(uuid, date, int)` (authenticated): binds to `auth.uid()` (`28000` on a mismatch); a wrong day
    or maze version returns `ok:false` and writes nothing; a second call returns the existing try and NEVER resets the
    clock; returns the salt.
  - `mazer_daily_replay_context_v1(uuid, date)` (service_role): the salt and status the Edge Function needs.
  - `mazer_daily_record_v1(...)` (service_role): writes the verdict. Late (more than 3 h after the start), a time below
    `moves * 40 ms`, or a failed replay is `rejected` with a reason; a finish gets 10 coins plus a streak bonus of
    2 per consecutive day after the first (max 10). Idempotent: a second record for the same try changes nothing.
  - `mazer_daily_leaderboard_v1(date)` (anon + authenticated): top 100 finishers with masked public names (no raw
    username, no user id), population, `final` once the day is 27 h 10 min old, and the caller's own row
    (status, rank, whether they have a username). The ranking population is finished tries of accounts that have a
    username and are not `leaderboard_hidden` (same rule as the main leaderboard); the others get no rank, and a player
    without a username is told so (`hasUsername`). A future day raises `22023`.
  - `mazer_daily_state_v1(uuid)` (authenticated): settles every closed, not yet settled day for ALL its finishers at
    once (rank coins 1st 50, 2nd-3rd 30, 4th-10th 20, 11th-100th 10), then returns today's status, the streak and the
    caller's total daily coins. Today is never settled.
- Daily coins live in these rows, NOT in the live coin ledger (`mazer_coin_*` only accepts amount 1 per level id); the
  client adds `coinsTotal` to its balance (PR 3).
- `edge-function/mazer-daily-submit/`: Deno source, NOT deployed. `verify_jwt` on; the account comes from the token
  (`getUser`), never the body; it reads the replay context, rebuilds the maze with `dailyMazeCore.ts` (a byte copy of
  the client core), checks the fingerprint, replays the moves and calls `mazer_daily_record_v1`. It deploys from
  FawxzzyWeb `supabase/functions/` at adoption.

## Files

| File | What |
|---|---|
| `apply.sql` | one transaction, `lock_timeout 3s`; preflight refuses when the schema, `auth.users`, `auth.uid()` or `mazer_profiles.username` / `leaderboard_hidden` are missing, or when any `mazer_daily_*` table or function already exists; postcondition block aborts before commit on a wrong privilege or a missing object |
| `rollback.sql` | drops the 8 functions; drops each table only when EMPTY, else keeps it and raises NOTICE `MAZER_DAILY_ROLLBACK_KEPT_TABLE`; idempotent |
| `preimage-absence.sql` | read-only, one statement: objects absent, dependencies present. Passes the read-only wrapper screen (`scripts/db-scratch/lib/sql-screen.mjs` `screenReadOnly` returns `[]`); on the scratch stub it returns `t|t|t|t|t|0` |
| `edge-function/mazer-daily-submit/` | `index.ts` + `dailyMazeCore.ts` (byte copy, pinned by a test) |
| `scratch-test/pg17/` | `app-stub.sql`, `stub-super.sql`, `seed.sql`, `check.sql`, run logs |
| `scratch-test/make-sums.mjs` | writes / verifies `SHA256SUMS.txt`; `--file <path>` prints one hash |
| `SHA256SUMS.txt` | sha256 of every file here, from the committed bytes (LF; `.gitattributes` forces `eol=lf`) |

## Hashes (sha256 of the committed bytes)

- apply.sql `a3edc2c37f2e3e3718d5e6f4b5ba61dbedea853b8b5385729c62dda5198cc91b`
- rollback.sql `5df62a5997f14096d3de6dfb068d4f1537f22311e2fc6667d5b407be885d5208`

No function-body md5 pin: every object is new, there is no live body to compare before the apply.
Verify from the repo root: `node docs/ops/sql-proposals/mazer-daily-maze-20261218/scratch-test/make-sums.mjs --check`.

## Evidence

PG 17 scratch (`scripts/db-scratch/scratch-pg.mjs`, runner `postgres` NON-superuser, port 55490):

- `run-pg17-pair.txt` (carries `### tested_file=` sha256 headers): 6/6 PASS (apply clean, catalog changed, check passes,
  re-apply refused by its guard, rollback clean, catalog after rollback equals before).
- `run-pg17-check.txt`: 33 CHECK_PASS: privileges; start, second start, shared salt; wrong day / version / account
  write nothing; server clock 30000 ms ranked while the client said 12345; streak coins; idempotent record; late;
  implausible time; rejected verdict; no attempt; `22023` for a bad move code and for 5001 moves; leaderboard order,
  population, masked bad-word name, no raw name or id, own rank, no-username and hidden accounts unranked, future day refused;
  a closed day with 121 finishers caps at 100 and is final; settle pays the rank table and freezes all 121 at once;
  today is never settled; settle is idempotent; `authenticated` denied on the tables, the record RPC and the context RPC.
- `run-pg17-extra.txt`: rollback with rows keeps the attempts and salts tables and drops every function; a second
  rollback is idempotent.
- Client parity: `tests/legacy-runtime/dailyMazeServerParity.test.ts` (6 tests): the function's core is a byte copy of
  `src/legacy-runtime/dailyMazeCore.ts`; SQL constants (`c_version`, `c_min_ms_per_move`, `c_max_moves`) equal the core's;
  reject reasons fit the column check and cover every replay failure; the function calls only the 2 service RPCs
  that `apply.sql` creates and grants; the account comes from the token.

## SQL proposal checklist

- [x] Pin source: N/A (new objects only).
- [x] Faithful scratch stub (`app-stub.sql`, `stub-super.sql` harness-only role memberships).
- [x] Apply and rollback pair: 6/6.
- [x] Behaviour checks: 33/33; rollback with rows: kept tables, idempotent.
- [ ] Mutation tests and a second engine (pglite): NOT run in this lane.
- [ ] **Independent review** (reviewer agent on the PR head): NOT done.
- [ ] **Fresh read-only preimage** right before the apply (`run-preimage-pack.ps1 -IncludeVolatile` + `preimage-absence.sql`
  + the coin proposal's `preimage-extra-acl-members.sql`). Live database reads were out of scope for this lane.
- [ ] **Box**: Zac's yes on the exact apply sha256; apply through `sb-query.ps1 -Write -ApprovedSha256`; rollback.sql on hand.
- [ ] Edge Function deploy from FawxzzyWeb (separate step, after the SQL).

## Needs Zac (decisions, not code)

1. Coin amounts: finish 10, streak +2 per day (max +10), rank 50 / 30 / 20 / 10 (proposed defaults in `apply.sql`).
2. The bad-word list content (the table ships EMPTY; adding words is a data insert, its own box).
3. The Edge Function deploy (FawxzzyWeb) and the apply box itself.

## Risks (accepted or open)

- A player who already started can pass the day's salt to someone else. Accepted: a per-player salt would give each player
  a different maze, which breaks the shared-maze spec. The scored clock still starts at each player's own start call.
- Upload latency counts in the server time (the clock stops when the Edge Function records). Small and the same for all.
- Ranks can shift if a username changes before the day is settled (only the display name changes; ranks use time).
- Locks: `apply.sql` creates foreign keys to `auth.users` (takes ShareRowExclusive until commit); `lock_timeout 3s` makes a
  queued apply give up and change nothing. Low-traffic window, fresh waiting-locks read first.
