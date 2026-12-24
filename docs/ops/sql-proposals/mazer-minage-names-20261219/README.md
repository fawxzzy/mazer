# Mazer leaderboard name rules + minimum age 13 (SQL proposal) - APPLIED 2026-12-24

**Status: APPLIED to production 2026-12-24 12:58 ET** (write log: `apply.sql` sha256
`3801355722395a16a3323b01791494f21957762c7ca17e01a8200a89865ece0d`, exit 0), after a fresh `preimage-absence.sql` (every
expected field, writer md5 pins true), `existing-names-audit.sql` (the same 4 reserved names, never re-checked), 0 long
transactions and 0 waiting locks. `postimage-readback.sql`: 5 rows, every body md5 equals the table below, terms_count 108,
terms_md5 `6c629b5e...`, ACLs as expected. The sign-up name guard (`../mazer-signup-name-guard-20261224`) was applied 45
seconds later in the same window. Live check: `mazer_username_precheck_v1` over anon REST answers `reserved` for `admin`
and ok for a plain name. Rollback: guard rollback first, then `rollback.sql` sha256
`a952eaca2cf8f34a0d0a2f80211d4ad6cf56f9a32cbcb428ad04c3d01fda0fb9`, in a quiet window. The text below is the pre-apply
proposal, kept as reviewed.

**Follow-up (P3, not applied):** ollback.sql takes its locks in the order age table, then uth.users; an account delete takes them the other way round, so a rollback run during a delete could deadlock. Run the rollback in a quiet window or re-order the locks in a later rollback revision.

**Status: PROPOSED, NOT APPLIED.** Nothing in this folder has run against any real database. Every run below is on a
throwaway local PostgreSQL 17 cluster. Applying it needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh
read-only preimage (`preimage-absence.sql`), an independent review, and Zac's box naming the sha256 of `apply.sql`
from `SHA256SUMS.txt`.

## Why
Zac, 2026-12-18: approved a bad-word list for leaderboard names, a minimum age of 13 and "the DB change". Today a
username is checked only for length (2-15), characters (`A-Z a-z 0-9 . _ -`) and "has a letter"; any word passes, and
any name such as `Admin` or `fawxzzy` can be claimed. There is no record that an account confirmed its age.

## What it adds (new objects only; no live function body is replaced)

No live body is replaced, so `apply.sql` carries no md5 guard. The new trigger does change what four live writers
can save, so `preimage-absence.sql` pins their live body md5s (columns `insert_writer_md5s`, `insert_writers_pinned`,
`insert_writers_no_update`, `set_username_pinned`): the two INSERT writers `mazer_ensure_profile`
(`d5f3f7b517da6192cc9bc23086ca1ea3`) and `mazer_register_profile_for` (`07ded06f39b3bcfc1869906fd518acf9`), checked to
INSERT only (never UPDATE or upsert a username), plus `mazer_claim_signup_username`
(`fa185d0ae994be1cca833b49e9bef5d3`) and `mazer_set_username` (`1b1fae6c5de66380e55f2f096f2de5cb`, CRLF body) as a
sweep. Source of the pins: the coin-seen preimage pack of 2026-12-11; `mazer_before_user_created` for reference
`10631610b3b047cfc3d775cb0c667a1a`. **These are re-read and must match at preimage time, on Zac's go-ahead; any
mismatch stops the apply.** On scratch the writers are stand-ins (`app-stub.sql`), so those columns read false there.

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
| mazer_check_username_before_write | `b5e2e11b327e0480bcac84f104d7b1a2` (owner bypass added; first draft `2f29c410...`) |
| mazer_age_confirmation_state_v1 | `015b08d6564e448bc4f6dded1e2f5b97` |
| mazer_age_confirm_v1 | `bb33e17dd831a56b9af4ea7973aa9a89` |

## Files

| File | Kind |
|---|---|
| `apply.sql` | the change, one transaction; preflight refuses a missing dependency, a wrong profile shape or a second apply; postconditions re-check grants, RLS, trigger and a self-check |
| `rollback.sql` | same lock order as the apply: the two age functions, then the age table only when it is empty (locked first; else kept with notice `MAZER_NAMES_ROLLBACK_KEPT_AGE_TABLE`), then the trigger, the three name functions and the list |
| `preimage-absence.sql` | read-only, one statement: run BEFORE the apply; dependencies present, new objects absent, the four writer md5 pins above |
| `postimage-readback.sql` | read-only, one statement: run AFTER the apply; md5s, grants, terms_md5, trigger state |
| `readback-after-rollback.sql` | read-only, one statement: run after a rollback |
| `existing-names-audit.sql` | read-only, one statement: lists saved names the new rule would refuse (skips every `Mazer-######`-shaped name, whatever its origin, so a name reset by the owner data step drops off). NOT RUN on production |
| `scratch-test/make-sql.mjs` | writes the rot13 blocks into apply.sql, the audit and check.sql from the JSON list and fixture; `--check` fails when stale (a vitest test runs it) |
| `scratch-test/make-sums.mjs` | writes / `--check`s `SHA256SUMS.txt` and prints the body md5s |
| `scratch-test/run-evidence.mjs` | reruns all the evidence below on a new scratch cluster and rewrites the four `run-pg17-*.txt` logs, each headed by the sha256 of every file it ran |
| `scratch-test/pg17/*.sql` | stub of the live profile table, rename function, triggers and the two INSERT writers (stand-ins); seed; 11-check script |
| `scratch-test/pg17/run-pg17-*.txt` | the evidence below (pair, extra, concurrency, mutants) |

## Evidence (scratch PostgreSQL 17.9, new cluster, 127.0.0.1 only, runner role `postgres` without superuser)
All four logs come from one `node scratch-test/run-evidence.mjs` run (repo root, new cluster, destroyed after).
- `run-pg17-pair.txt`: apply runs clean, changes the catalog, the 11-check file passes, a second apply is refused by
  its own guard, rollback runs clean, catalog after rollback equals the catalog before apply.
- The 11 checks: (1) catalog and grants; (2) list count + md5 + the audit on the seed lists exactly the three bad
  seeded names; (3) the function agrees with all 122 fixture cases; (4) the precheck as anon agrees with all 122 and
  clients cannot read the list, the age table or run the internal check; (5) `mazer_set_username` refuses
  blocked/reserved with 22023 + reason and the refusal costs no rename budget; (6) direct UPDATE and (7) INSERT paths;
  (8) age confirm (idempotent, version only goes up, 28000/22023, cascade on account delete); (9) audit query ==
  function on 116 saved profiles (47 refused); (10) the owner data step of decision 2: saves only with the flag, no
  end-user session and the exact `Mazer-######` shape, origin becomes `claimed` (the live origin trigger forces it),
  no rename budget used, the audit drops it; no flag, a wrong flag value, a wrong shape, a bad word or a signed-in
  client are refused; (11) the INSERT writers: `mazer_ensure_profile` saves a generated handle unchecked and is
  idempotent, `mazer_register_profile_for` saves a good typed name and its blocked name is refused with
  `reason=blocked` (no row), and the preimage no-UPDATE scan passes on them and flags an update/upsert body.
- `run-pg17-extra.txt`: the read-only files run on the scratch cluster (preimage before, post-image after: 5 rows with
  the md5s above; audit: 3 rows), rollback with an age row present keeps the table with the notice, the read-back
  after rollback shows it, and a re-apply after that is refused (`MAZER_NAMES_ALREADY_APPLIED`).
- `run-pg17-concurrency.txt` (lock order): a signup transaction inserts into `auth.users`, waits 1.5 s, then inserts
  a profile; `apply.sql` (and, on an applied database, `rollback.sql`) starts 0.4 s after it. Both commit with no
  deadlock. Control: the first-draft order (trigger on `mazer_profiles` before the age table's foreign key to
  `auth.users`) deadlocks in the same race, so the test bites.
- `run-pg17-mutants.txt` (each edits a copy of apply.sql and reruns the pair; all 9 made it fail): reserved rule
  returns ok (apply self-check); trigger skips every update (check 6); confirm stores age 12 (table constraint);
  leet map loses 8->b (check 3: the fixture gained one case per leet digit 3/7/8/9 after this mutant first
  survived); generated INSERT skip ignores the handle shape (check 7); owner bypass ignores the flag, ignores the
  end-user session, or ignores the handle shape (check 10); owner bypass missing, so the data step itself is
  refused (`MAZER_USERNAME_INVALID`). Each log line names the check or error that killed it.
- Client: `tests/legacy-runtime/nameRules.test.ts` (fixture, list shape, apply.sql rows == JSON, terms_md5 pin, copy,
  refusal parsing, make-sql `--check`).

## Apply order and the sibling proposals
0. **FawxzzyWeb first.** `src/lib/auth/mazer-name.ts:83` (FawxzzyWeb) maps every 22023 / `MAZER_USERNAME_INVALID`
   to `signup.userinvalid` ("letters, numbers ..."), so after this applies a blocked or reserved name would get the
   wrong message there. Ship Web copy that reads DETAIL `reason=blocked|reserved` (and keeps the old copy for
   `length|charset|letter`) BEFORE the apply. Follow-up card, not in this PR (this PR does not edit FawxzzyWeb).
1. Read-only preimage (`preimage-absence.sql`) on Zac's go-ahead: every pin column true, else stop.
2. `apply.sql` (one transaction, `lock_timeout` 3 s). Lock order: `auth.users` first (the age table's foreign key),
   `mazer.mazer_profiles` second (the trigger), the same order a signup takes them, so a signup running during the
   apply waits instead of deadlocking (`run-pg17-concurrency.txt`). `rollback.sql` keeps the same order.
3. `postimage-readback.sql`, then `existing-names-audit.sql`, then the decision 2 data box if Zac wants it.

Independent of `mazer-boards-20261219` and `mazer-daily-maze-20261218`: those only read `mazer_profiles.username`;
none adds a trigger on `mazer_profiles` or touches these objects. Any order works. After this applies, a bad name
already on a board stays visible until the audit + data step below.

Repo conflicts (not rebased onto them on purpose): open PRs #856 (Delete account row) and #728 (Options pages) also
edit `tests/reset/legacy-player-message-inventory.test.ts`, and #856 edits
`docs/ops/MAZER-PLAYER-MESSAGE-INVENTORY-2026-11-05.md`. This PR only renames the route text
`NAME_REFUSAL_COPY` to `LEGACY_NAME_REJECTION_COPY` there; whichever merges second resolves by keeping both rows.

Unknown (read at preimage time): whether the live `mazer_register_profile_for` falls back to a generated handle when
the typed name is refused, or fails the signup. The scratch stand-in fails it (check 11); decision 1 covers the copy.

## Decisions for Zac
1. **Signup with a bad name.** What: a new account that claims a blocked name at signup fails inside the account
   insert with a generic sign-up error, because the signup trigger (`mazer_before_user_created`) does not explain it
   yet. Recommendation: a follow-up proposal (v2 of that trigger, pinned to its live md5) that refuses cleanly. If
   ignored: such a signup fails with an unclear message; no bad name gets saved.
2. **Bad names already saved.** What: existing names are not re-checked. Recommendation: run
   `existing-names-audit.sql` read-only after the apply, then one data box that renames the listed accounts to a
   generated handle. If ignored: those names stay on the boards. The new trigger refuses that UPDATE (`Mazer-######`
   is reserved), so it has an owner bypass that needs all three: the transaction flag below, no end-user session
   (`auth.uid()` is null, true for the owner's SQL session, never for a PostgREST/RPC caller) and the exact handle
   shape. Proven by check 10 and four mutants. Data-step template (one row per audited account, own box, preimage
   of the audited rows first):
   ```sql
   begin;
   set local lock_timeout = '3s';
   set local mazer.username_owner_step = 'rename_to_generated';
   update mazer.mazer_profiles
      set username = '<Mazer-######>', display_name = '<same Mazer-######>'
    where user_id = '<user id from the audit>' and username = '<the audited name>';
   -- expect UPDATE 1 per row; anything else: rollback
   commit;
   ```
   Effect: origin becomes `claimed` (the live origin trigger forces it), no rename budget is used, and the audit no
   longer lists the account.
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
