# Mazer sign-up name guard (SQL proposal) - APPLIED 2026-12-24

**Status: APPLIED to production 2026-12-24 12:59 ET** (write log: `apply.sql` sha256
`a3ecfa06f3be1e5dbed74dbe667247c75f9962d8f93ce96f64ac64e6cc4ff46e`, exit 0), 45 seconds after #903. The review HOLD
conditions were met first: Web #265 and Fitness #333 are live (their production sign-up bundles carry
`mazer_username_precheck_v1`), and `preimage-absence.sql` after #903 read `rules_903` true with every pin true.
`unregistered-blocked-names-count.sql`: all 0 before and after. `postimage-readback.sql`: body md5
`ade76b8912e400503146fa4eb8feb752` (equals `make-sums.mjs`), first AFTER INSERT trigger
`mazer_check_signup_name_after_insert`, ACLs as expected. Rollback: `rollback.sql` sha256
`a3002b58f72d7c9bd0b6549bea73655335b22c73738d28dabaab5978b85bd9cd`, BEFORE the #903 rollback, in a quiet window.
Not verified: a real sign-up with a blocked name (no QA path avoids a new production account). Follow-ups: Web and
Fitness do not map `MAZER_SIGNUP_NAME_BLOCKED` / `MAZER_SIGNUP_USERNAME_TAKEN` (a trigger refusal shows the generic
line); a name taken only as another player's renamed Mazer profile is never prechecked; the "self-heals" comment at
`apply.sql:16` is misleading (left as reviewed). The text below is the pre-apply proposal, kept as reviewed.

**Status: PROPOSED, NOT APPLIED.** Nothing in this folder has run against any real database. Every run below is on a
throwaway local PostgreSQL 17 cluster. Applying it needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh read-only
preimage (`preimage-absence.sql`), an independent review, and Zac's box naming the sha256 of `apply.sql` from
`SHA256SUMS.txt`. **Apply it in the same window as #903 (`mazer-minage-names-20261219`), right after it.**

## Why
Zac, 2026-12-24: block the sign-up until the player picks a proper name, on every path (account site, Fitness, Mazer);
no generated-name fallback; never leave a half-made account with no Mazer profile.

Read live 2026-12-24 (read-only wrapper, bodies pinned by md5 in `preimage-absence.sql`):
- The account site and Fitness sign up with metadata `{username, display_name}` and **no `app_namespace`**. For them the
  AFTER INSERT trigger `mazer_register_user_after_insert` (`mazer_register_new_user`) calls `mazer_register_profile_for`
  inside `exception when others` that **swallows every error** and logs `mazer.mazer_register_failures`.
- So with #903 alone, a blocked typed name is refused by the new profile trigger, the error is swallowed, and the **account
  exists with no Mazer profile** (proven below with real inserts); `mazer_ensure_profile` raises the same refusal when that
  user later signs in to Mazer. A typed name already held as another player's Mazer name (not account metadata) silently
  gets a generated handle instead.
- The Mazer namespace path (`mazer_claim_signup_username`) already fails the sign-up on a blocked name, but with a bare
  Postgres error.

## What it adds (new objects only; no live function body is replaced)
| Object | What it does |
|---|---|
| `mazer.mazer_signup_name_guard()` | trigger function, SECURITY DEFINER, empty search_path, owner postgres; execute only for `supabase_auth_admin` (the live pattern) |
| trigger `mazer_check_signup_name_after_insert` on `auth.users` | AFTER INSERT, FOR EACH ROW, every namespace. Its name sorts first among the AFTER INSERT triggers (`mazer_ch` < `mazer_cl` < `mazer_re` < `sync`), so it runs before any profile is written; `apply.sql` checks this |

Rule (new `auth.users` rows only; sign-ins and metadata updates never fire it):
`name = btrim(raw_user_meta_data->>'username')` (the one key the account guard, the hook, `mazer_claim_signup_username` and
`mazer_register_new_user` all read). Skip when `is_anonymous`, when `name` is null or empty (OAuth, phone, anonymous keep
their generated handle), or when `name` has the generated shape `Mazer-######` in any case (the writers never save it as typed).
Otherwise `mazer.mazer_username_check_v1(name)` (#903): a reason raises **22023 `MAZER_SIGNUP_NAME_BLOCKED`, DETAIL
`reason=length|charset|letter|blocked|reserved`**; a name already held by a Mazer profile (case-insensitive, the unique-index
rule) raises **23505 `MAZER_SIGNUP_USERNAME_TAKEN`, DETAIL `reason=taken`**. Raising in an AFTER INSERT row trigger aborts the
INSERT and with it the Auth transaction: no `auth.users` row, no identity, no profile, no failure row, no fallback.

## Decisions (recorded, change on request)
1. **Taken-by-profile is refused too.** The account guard only compares against other accounts' metadata; a name that is
   only someone's renamed Mazer profile name would otherwise get a generated fallback, which Zac ruled out. Cost: one extra
   index lookup on sign-up.
2. **`Mazer-######` typed names pass.** The writers never save that string as typed (they make a fresh handle), so refusing
   would change today's behaviour for no gain.
3. **Fail-open without the rules.** If #903 is rolled back while the guard stays, the guard warns
   `MAZER_SIGNUP_NAME_GUARD_NO_RULES` and lets the sign-up through rather than breaking every sign-up (proved in
   `run-pg17-extra.txt`). Roll this file back first.
4. **`display_name` is not checked** (the profile writers do not use it as the name; the Mazer namespace requires it to equal
   the username, which the hook enforces).
5. **No new column or table**, no change to `mazer_register_new_user`: the swallow stays for every other error.

## UNVERIFIED / follow-ups (not in this PR)
- **Client message.** GoTrue likely wraps a trigger error as a generic "Database error saving new user" (UNVERIFIED, provider
  behaviour; the Auth hook is the only path that returns a custom message). So FawxzzyWeb and Fitness must call
  `mazer.mazer_username_precheck_v1` before `signUp` and show the reason; the guard is the backstop. Follow-up cards for
  Web and Fitness.
- **Taken-name message (UNVERIFIED, from memory, not tested).** GoTrue may map a 23505 raised during user creation to
  "user already registered" / `email_exists`, so a refused taken name could read as an email problem. The precheck
  follow-ups must cover the taken case too.
- **Rule mismatch until the precheck ships.** The guard applies Mazer's rules (`mazer_username_check_v1`) to the typed
  username on Fitness and account-site sign-ups. A name Fitness accepts but Mazer rejects (length, charset) becomes an
  opaque sign-up failure until the Web and Fitness precheck changes are deployed. Fitness's own validator was not compared.
  "Not required for safety" below holds for data, not for sign-up UX: apply after those deploys.
- **Same-name race (not tested).** The taken check reads committed profiles only. Two concurrent sign-ups with the same new
  name both pass the guard, and the second loses at the profile unique index; `register_new_user` swallows that and gives a
  generated handle. The concurrency log proves lock order only, so this window remains (narrow).
- Run `rollback.sql` in a quiet window: its ACCESS EXCLUSIVE queue wait (up to the 3 s `lock_timeout`) stalls `auth.users`
  reads, sign-in included. The apply only blocks writers.
- `apply.sql` does not re-check the 8 writer md5 pins inside its transaction; they are a manual preimage step. The preimage
  pack must also confirm `usage on schema mazer` for `supabase_auth_admin` (the stub grants it).
- Whether the before-user-created hook is registered live, and OAuth providers that set `username` metadata (they would be
  judged by the same rule): provider config, UNKNOWN.
- Optional: a v2 of `mazer_before_user_created` that returns the 400 with the reason for the account site as well.
- Existing half-made accounts are not touched. `unregistered-blocked-names-count.sql` counts them (counts only).
- Nothing was checked against a real Supabase Auth call or on a phone.

## Locks
`CREATE TRIGGER` takes SHARE ROW EXCLUSIVE on `auth.users` only, held until COMMIT (milliseconds); `rollback.sql` takes
ACCESS EXCLUSIVE on `auth.users` only. `lock_timeout` 3 s, `statement_timeout` 15 s: a blocked apply fails and changes
nothing. No other table is locked, so there is no lock cycle with a sign-up (either lock order), an account delete cascade
(profile + age table) or the #903 apply (`run-pg17-concurrency.txt`).

## Files
| File | Kind |
|---|---|
| `apply.sql` | the change, one transaction; preflight refuses missing #903 objects, a wrong users shape, a wrong rule-function owner or a second apply; postconditions re-check owner, config, ACL, trigger type and that it fires first |
| `rollback.sql` | `DROP FUNCTION ... CASCADE` after proving the trigger is the function's only dependent (the runner does not own `auth.users`); run it BEFORE #903's rollback |
| `preimage-absence.sql` | read-only, one statement: #903 present, new objects absent, auth.users trigger list, 8 live body md5 pins |
| `postimage-readback.sql` | read-only, one statement: body md5, owner, config, ACL, trigger state and order |
| `readback-after-rollback.sql` | read-only, one statement |
| `unregistered-blocked-names-count.sql` | read-only counts for the apply box: accounts with no Mazer profile and a typed name that fails the rules, by reason, plus swallowed 22023 failures. Run before and after the apply; the rows must be equal |
| `scratch-test/run-evidence.mjs` | reruns all the evidence on a new cluster and rewrites the four `run-pg17-*.txt` logs (each headed by the sha256 of every file it ran, #903 `apply.sql` included) |
| `scratch-test/make-sums.mjs` | writes / `--check`s `SHA256SUMS.txt`, prints the function body md5 (written LAST) |
| `scratch-test/pg17/app-stub.sql` | scratch stub: LIVE bodies of the 5 writers, the account guard, the hook and the normalizer pasted byte for byte from 2026-12-24 reads, the 4 live `auth.users` triggers; stand-ins only for the generated-handle function (live uses a vault key), `mazer_register_failures` and the sign-in index trigger |
| `scratch-test/pg17/{seed,seed-pre903,before,check,check-auth-admin}.sql` | every sign-up is a REAL insert into `auth.users` with metadata, after calling the hook like Auth |

## Evidence (scratch PostgreSQL 17.9, new cluster, 127.0.0.1 only, runner role `postgres` without superuser)
- `run-pg17-pair.txt`: apply clean, catalog changed, 50+ checks pass, second apply refused by its guard, rollback clean,
  catalog after rollback equals before. The base database already has #903 applied (sha256
  `3801355722395a16a3323b01791494f21957762c7ca17e01a8200a89865ece0d`).
- `run-pg17-extra.txt`: **before** (#903 only): a blocked name on the account site keeps the account, no profile, one
  `22023` failure row, and `mazer_ensure_profile` run as that user (`set role authenticated` + JWT sub) raises 22023
  = half-made; a taken name gets a generated handle. **After:** refused with nothing left behind for blocked, reserved,
  length (1 and 16), charset, no-letter, taken, padded, Mazer and other namespaces; good, padded good, absent, empty, spaces,
  OAuth-like, anonymous and `Mazer-123456` sign-ups unchanged; the pre-existing half-made control, a metadata update and an
  account delete cascade unchanged; the same as `supabase_auth_admin`. Counts before/after equal. #903 rolled back while the
  guard stays: sign-up still works with the warning.
- `run-pg17-concurrency.txt`: apply and rollback vs sign-up (auth.users first), vs a profile-first transaction, vs an
  account delete cascade (profile + age row), and #903 apply + this apply in one session vs a sign-up on a pre-#903 database:
  all commit, no deadlock. Control: a variant that also locks `mazer_profiles` after the trigger deadlocks, so the race bites.
- `run-pg17-mutants.txt`: 13 mutants (account site skipped, mazer namespace only, exception swallowed, handle-shape skip, empty
  skip, taken check, fires on update, sorts last, untrimmed, anonymous skip, search_path, SQLSTATE, execute ACL), all KILLED.

## Apply order
0. Web (#265) and Fitness (#333) call the precheck before `signUp`: merged 2026-12-24; deploy them before this apply so players see a reason (not required for data safety).
1. #903 (`mazer-minage-names-20261219`) and its own boxes first.
2. Read-only preimage (`preimage-absence.sql`; every pin true, `sync_pinned` true on production), `unregistered-blocked-names-count.sql`,
   waiting locks / long transactions (`run-preimage-pack.ps1 -IncludeVolatile`).
3. `apply.sql` (one transaction), then `postimage-readback.sql` (body md5 vs `make-sums.mjs`), then the count file again.
4. Rollback: this `rollback.sql` first, then #903's; verify with `readback-after-rollback.sql`.

Note: the preimage of #903 itself (`mazer-minage-names-20261219/preimage-absence.sql`) is refused by the read-only wrapper
(update/do inside regex strings); another lane's worktree (`signup-name-block-20261224`) holds a fix. Not touched here.

## Checklist (`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`)
- [x] Live capture: bodies read read-only 2026-12-24 (md5 pins above); a full preimage pack run is still the apply-box step.
- [x] Pin source: no body is replaced, so no md5 guard; the writers the reasoning relies on are pinned in `preimage-absence.sql`.
- [x] Faithful scratch stub, runner role not superuser, `auth.users` owned by `supabase_auth_admin`.
- [x] Apply/rollback pair, rollback works for the runner (`DROP FUNCTION ... CASCADE`).
- [x] Mutation tests (13) and abort tests (preflight refusals via the pair re-apply and #903 order).
- [x] Concurrency measured (lock-time, races above).
- [x] Evidence logs carry sha256 headers.
- [ ] Independent review (reviewer not yet run), fresh read-only preimage, Zac's box on the apply.sql sha256.
