WHAT changed: MAZER-CHAL-001 daily maze, PR 2 of 3. SQL proposal folder `docs/ops/sql-proposals/mazer-daily-maze-20261218/` (apply, rollback, read-only preimage, PG17 scratch test 6/6 pair + 33 checks, rollback-with-rows run, SHA256SUMS) and the NOT deployed Edge Function source `mazer-daily-submit` that replays moves with a byte copy of the daily core. Parity test `tests/legacy-runtime/dailyMazeServerParity.test.ts`. Nothing applied, nothing deployed.

WHY it changed: the daily maze ranks by the server's own clock and must verify each finish by replaying the moves, so the tables, RPCs and the function have to exist before the UI can score a try.

Rule: a server copy of client logic is pinned by a test that compares bytes and the shared constants (version, time floor, move cap, reject reasons) on both sides; a copy that only "looks the same" drifts silently.

Pattern: a per-day secret (the salt) that the maze depends on, handed out only by the start call, stops offline pre-solving without giving each player a different maze.

Failure Mode: `pg_catalog.extract(epoch from x)` is a syntax error: special-form functions (extract, position, substring ... from, overlay, trim) cannot be schema-qualified even in a `search_path = ''` function. Write them unqualified.

Failure Mode: a JS `String.replace(pattern, replacementString)` treats `$'`, `$&` and `` $` `` in the replacement as specials; SQL text with `$'` (dollar quote next to a quote) inserted the rest of the file into check.sql. Use a function replacer (`replace(p, () => text)`) or write the file with a heredoc.

Status: proposal only; independent review, mutation tests, live preimage and Zac's apply box are open. Not verified on a real phone.
