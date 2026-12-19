# Mazer leaderboard name rules + minimum age 13 (SQL proposal)

**Status: PROPOSED, NOT APPLIED.** Nothing in this folder has run against any real database. Every run below is on a
throwaway local PostgreSQL 17 cluster. Applying it needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh
read-only preimage (`preimage-absence.sql`), an independent review, and Zac's box naming the sha256 of `apply.sql`
from `SHA256SUMS.txt`.

## Why
Zac, 2026-12-18: approved a bad-word list for leaderboard names, a minimum age of 13 and "the DB change". Today a
username is checked only for length (2-15), characters (`A-Z a-z 0-9 . _ -`) and "has a letter"; any word passes, and
any name such as `Admin` or `fawxzzy` can be claimed. There is no record that an account confirmed its age.

## What it adds (new objects only; no live function body is replaced, so no md5 guard is needed)

| Object | What it does | Who can call or read it |
|---|---|---|
| `mazer.mazer_name_terms` | the list: 108 `(kind, term)` rows, list_version 1 | nobody but the owner (RLS on, no policy, no grant) |
| `mazer.mazer_username_check_v1(text)` | NULL when a name may be saved, else `length`, `charset`, `letter`, `blocked` or `reserved` | owner only |
| `mazer.mazer_username_precheck_v1(text)` | `{ok, reason, listVersion}` so a form can explain a refusal before it saves | anon + authenticated (reads only the list) |
| trigger `mazer_check_username_before_write` on `mazer.mazer_profiles` | refuses a NEW or CHANGED name: SQLSTATE 22023, message `MAZER_USERNAME_INVALID` (the message the live rename already raises), DETAIL `reason=<reason>`; runs before the rename throttle, so a refusal costs no rename budget | fires on every write path |
| `mazer.mazer_age_confirmations` | one row per account that confirmed it is at least 13: `confirmed_minimum_age`, `policy_version`, `confirmed_at`. No birth date, no age, nothing stored for a player under 13 | nobody but the owner |
| `mazer.mazer_age_confirmation_state_v1(uuid)` / `mazer.mazer_age_confirm_v1(uuid, integer)` | auth-bound read and idempotent confirm (28000 on an account mismatch, like the coin/mail/streak sync) | authenticated |

Untouched: `mazer_set_username`, `mazer_before_user_created`, `mazer_claim_signup_username`, the origin/throttle/hidden
triggers and every leaderboard RPC. Existing saved names are never re-checked (the audit query lists them).

The full rule, step by step, is in the header of `apply.sql`. The client mirror is
`src/legacy-runtime/legacyNameRules.ts` (flag `MAZER_NAME_RULES_CLIENT_ENABLED = false`, so the live app is unchanged
until this is applied); both run the same fixture, `tests/fixtures/name-rules-cases.v1.json` (122 cases).

## The list is stored rot13-encoded
The terms in `src/legacy-runtime/legacyNameTerms.v1.json`, the fixture names and the generated SQL blocks are rot13 so
no slur sits in plain text in the repository; `apply.sql` decodes them at insert and the database holds plain
lower-case terms. Kinds: allowed_substring 4 (Scunthorpe-style words that must keep passing), blocked_substring 25,
blocked_token 49, reserved_name 17, reserved_token 13.
Read-back pin of the decoded list: terms_md5 `6c629b5e10eb074c436daa980d522597`
(`md5(string_agg(kind || ':' || term, ',' order by kind collate "C", term collate "C"))`, as in `postimage-readback.sql`).

## Function body md5 (between `as $fn$` and `$fn$;`, LF; `node scratch-test/make-sums.mjs` prints them, the scratch post-image read the same values back)

| Function | body md5 |
|---|---|
| mazer_username_check_v1 | `0730fc477f4352281b066acc6191f429` |
| mazer_username_precheck_v1 | `737da47790adf47fb0e6f6e12e747371` |
| mazer_check_username_before_write | `2f29c410a51e76422217d8c53812e5d3` |
| mazer_age_confirmation_state_v1 | `015b08d6564e448bc4f6dded1e2f5b97` |
| mazer_age_confirm_v1 | `bb33e17dd831a56b9af4ea7973aa9a89` |

## Files

| File | Kind |
|---|---|
| `apply.sql` | the change, one transaction; preflight refuses a missing dependency, a wrong profile shape or a second apply; postconditions re-check grants, RLS, trigger and a self-check |
| `rollback.sql` | drops the trigger, five functions and the list; drops the age table only when it is empty (locked first), else keeps it with notice `MAZER_NAMES_ROLLBACK_KEPT_AGE_TABLE` |
| `preimage-absence.sql` | read-only, one statement: run BEFORE the apply; dependencies present, new objects absent |
| `postimage-readback.sql` | read-only, one statement: run AFTER the apply; md5s, grants, terms_md5, trigger state |
| `readback-after-rollback.sql` | read-only, one statement: run after a rollback |
| `existing-names-audit.sql` | read-only, one statement: lists saved names the new rule would refuse (skips generated `Mazer-######` handles). NOT RUN on production |
| `scratch-test/make-sql.mjs` | writes the rot13 blocks into apply.sql, the audit and check.sql from the JSON list and fixture; `--check` fails when stale (a vitest test runs it) |
| `scratch-test/make-sums.mjs` | writes / `--check`s `SHA256SUMS.txt` and prints the body md5s |
| `scratch-test/pg17/*.sql` | stub of the live profile table, rename function and triggers; seed; 9-check script |
| `scratch-test/pg17/run-pg17-*.txt` | the evidence below |

## Evidence (scratch PostgreSQL 17.9, new cluster, 127.0.0.1 only, runner role `postgres` without superuser)
- `run-pg17-pair.txt`: apply runs clean, changes the catalog, the 9-check file passes, a second apply is refused by
  its own guard, rollback runs clean, catalog after rollback equals the catalog before apply.
- The 9 checks: catalog and grants; list count + md5 + the audit on the seed lists exactly the three bad seeded names;
  the function agrees with all 122 fixture cases; the precheck as anon agrees with all 122 and clients cannot read the
  list, the age table or run the internal check; `mazer_set_username` refuses blocked/reserved with 22023 + reason
  and the refusal costs no rename budget; direct UPDATE and INSERT paths; age confirm (idempotent, version only goes
  up, 28000/22023, cascade on account delete); audit query == function on 113 saved profiles (44 refused).
- `run-pg17-extra.txt`: the read-only files run on the scratch cluster (preimage before, post-image after: 5 rows with
  the md5s above; audit: 3 rows), rollback with an age row present keeps the table with the notice, the read-back
  after rollback shows it, and a re-apply after that is refused (`MAZER_NAMES_ALREADY_APPLIED`).
- Mutants (each edits a copy of apply.sql; all 5 made the run fail): reserved rule returns ok (apply self-check
  refuses); trigger skips every update (check 6); confirm stores age 12 (check 8, table constraint); leet map loses
  8->b (check 3: the fixture gained one case per leet digit 3/7/8/9 after this mutant first survived); generated
  INSERT skip ignores the handle shape (check 7).
- Client: `tests/legacy-runtime/nameRules.test.ts` (fixture, list shape, apply.sql rows == JSON, terms_md5 pin, copy,
  refusal parsing, make-sql `--check`).

## Apply order and the sibling proposals
Independent of `mazer-boards-20261219` and `mazer-daily-maze-20261218`: those only read `mazer_profiles.username`;
none adds a trigger on `mazer_profiles` or touches these objects. Any order works. After this applies, a bad name
already on a board stays visible until the audit + data step below.

## Decisions for Zac
1. **Signup with a bad name.** What: a new account that claims a blocked name at signup fails inside the account
   insert with a generic sign-up error, because the signup trigger (`mazer_before_user_created`) does not explain it
   yet. Recommendation: a follow-up proposal (v2 of that trigger, pinned to its live md5) that refuses cleanly. If
   ignored: such a signup fails with an unclear message; no bad name gets saved.
2. **Bad names already saved.** What: existing names are not re-checked. Recommendation: run
   `existing-names-audit.sql` read-only after the apply, then one data box that renames the listed accounts to a
   generated handle. If ignored: those names stay on the boards.
3. **Masking existing names in the app.** What: the client could hide a refused name on screen. Recommendation: off
   until the audit shows how many there are. If ignored: nothing changes on screen.
4. **Reserved `mazer` / `fawxzzy` tokens.** What: nobody can rename TO a name containing them; Zac's existing account
   keeps its saved name. Recommendation: keep. If dropped: anyone could pose as the game or the owner on the boards.
5. **Lookalike names** (Cyrillic or skeleton impersonation). What: out of scope here (only ASCII is allowed anyway);
   a rename to `Mazer-######` is refused now. Recommendation: follow-up only if a real case shows up.
6. **Where the age question is asked.** What: a neutral screen (birth month + year, no hint of the right answer) on
   the account host signup before the account exists; Mazer stores only "confirmed 13+"; an under-13 answer writes
   nothing. Recommendation: that placement (FTC neutral-screen practice). If ignored: the age table stays empty.
7. **Hide unconfirmed accounts from the boards.** What: a leaderboard filter on the age confirmation. Recommendation:
   a follow-up in the boards proposal after the age screen ships. If ignored: unconfirmed accounts keep ranking.
8. **Precheck open to anon.** What: signed-out forms can ask "is this name allowed?". Recommendation: yes; it reads
   only the list and returns a reason word. If ignored: forms explain a refusal only after a failed save.
9. **Re-apply after a rollback that kept age rows.** What: the preflight refuses a second apply while the age table
   exists. Recommendation: accept; such a case gets a v2 apply. If ignored: nothing, it is a guard.
