WHAT changed: SQL proposal (NOT applied) `docs/ops/sql-proposals/mazer-minage-names-20261219/` for leaderboard name rules (bad words, reserved names) and the minimum-age-13 confirmation: new list table, owner-only check function, anon precheck RPC, a BEFORE INSERT OR UPDATE OF username trigger on `mazer.mazer_profiles`, an age-confirmation table with auth-bound read/confirm RPCs; rollback, read-only preimage / post-image / after-rollback read-backs, a read-only audit of existing names, generator (`make-sql.mjs`) and sums (`make-sums.mjs`). Client mirror `src/legacy-runtime/legacyNameRules.ts` + `legacyNameTerms.v1.json` (rot13 list) behind `MAZER_NAME_RULES_CLIENT_ENABLED = false`; shared fixture `tests/fixtures/name-rules-cases.v1.json` (122 cases); test `tests/legacy-runtime/nameRules.test.ts`.

WHY it changed: Zac approved the bad-word list, minimum age 13 and the DB change on 2026-12-18. The server is the authority: every write path (rename RPC, direct update, signup insert) goes through one trigger, so no client can save a refused name.

Rule: the client rule and the SQL function run ONE fixture file (vitest and the PG17 check), and the generated SQL blocks are checked for staleness by a test, so the two cannot drift silently.

Failure Mode: (1) a mutant that dropped the 8->b leet entry survived the first scratch run: no fixture case used digits 3, 7, 8 or 9 as letters. One case per leet digit was added and the mutant now fails check 3. (2) `pg_catalog.greatest(...)` does not exist (GREATEST is SQL syntax, not a catalog function); only a real PostgreSQL run caught it. (3) the scratch `pair` step prints only the first stderr line, which was a NOTICE, hiding the real ERROR; rerun the check by hand to read it.

Decision: existing names are never re-checked (audit query + a separate data box later); a generated `Mazer-######` handle inserted at signup is not re-checked, a rename TO that shape is refused; the age table stores only "confirmed 13+", never a birth date or an under-13 answer. Open owner decisions are listed in the proposal README.

Evidence: PG17.9 scratch cluster (new, runner role without superuser): pair run PASS (apply clean, 9 checks pass, second apply refused, rollback restores the catalog), extra run PASS (read-only files, kept-age-table rollback, re-apply refused), 5 of 5 mutants killed; vitest 10 tests pass; tsc clean. Nothing ran against Supabase; nothing was checked on a real phone.

Follow-up: independent review + fresh live preimage + Zac's box on the apply.sql sha256; signup-trigger v2 to refuse a bad claimed name cleanly; audit + data box for existing names; age screen on the account host; board filter on age confirmation.

Status: proposed, unapplied SQL folder plus a default-off client mirror.
