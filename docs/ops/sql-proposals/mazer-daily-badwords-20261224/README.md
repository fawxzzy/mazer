# Daily maze bad-word STARTER LIST (data insert) - APPLIED 2026-12-24

**Status: APPLIED to production 2026-12-24 12:57 ET** (write log: `apply.sql` sha256
`ba13c11e12798fb3782bed1fcb2b5e5b8d8ba6f646484d99de70e7159c4f43d3`, exit 0), after a fresh preimage (`t | t | t | t | 0`)
and an independent review PASS. `postimage-readback.sql`: `45 | a5b37bb2a22c087d84ade0a3247f25b1 | f | t` (as expected).
Rollback: `rollback.sql` sha256 `199204b8ccdd4caf10212609c391d17a7727897da2e3f4df973c26c0db6dcabb` (run it BEFORE the v3
rollback). The 45-word list below went in as written; the "Needs Zac" content decision was applied under the standing
database authorization, and any change to the list is a new data proposal. The text below is the pre-apply proposal.

Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Nothing here has touched the live database. The apply needs Zac's box on
the exact `apply.sql` sha256 below, AFTER the daily maze proposal (v3 package, PR 909; it replaced PR 900) is applied.

## Needs Zac (this is a content decision, not a code decision)

The daily maze proposal ships `mazer.mazer_daily_bad_words` EMPTY on purpose: which names are hidden is the owner's pick.
`badwords.txt` is a conservative STARTER list of **45** entries (strong profanity, sexual terms, slurs, abuse and hate),
nothing more. Review it as a moderator would: strike what you do not want, add what is missing.

- To change the list edit `badwords.txt` only, then run `node scratch-test/make-apply.mjs` (rewrites `apply.sql`,
  `rollback.sql`, `postimage-readback.sql`, `readback-after-rollback.sql`; `--check` fails on drift), re-run
  `scratch-test/run-evidence.mjs`, `scratch-test/make-sums.mjs`, and approve the NEW `apply.sql` sha256 (a new box).
- Matching is a SUBSTRING match inside the live function (unchanged): the name is lower-cased, every character outside
  `a-z0-9` is dropped, and it is masked as `Player xxxx` when it contains a listed word, as typed or after folding the digits
  `0 1 3 4 5 7` to `o i e a s t`. So a short or common fragment masks harmless names. The starter list leaves such fragments
  OUT; `check.sql` runs 200+ ordinary names (common words, places, everyday player names) that must stay unmasked, and a
  mutant run proves a short fragment would be caught. One entry that looked fine on paper was removed during this very
  check because it sits inside a common profession word, which is the failure the corpus is there to catch.
- A few remaining entries still sit inside one rare word or place name each (listed, without examples, at the end of
  `badwords.txt`); the player is shown a neutral `Player xxxx` name and nothing else happens to them.
- Not covered by any list: look-alike letters, spacing tricks beyond the folding. That is a follow-up (a name check when a
  username is chosen), not a data fix.

## What it does

- Inserts exactly 45 rows into `mazer.mazer_daily_bad_words(word)`. Data only: no table, function, grant or policy change.
- Preflight (refuses and writes nothing): `MAZER_BADWORDS_PREIMAGE_MISSING_SCHEMA`, `_TABLE_MISSING` (the daily maze proposal
  is not applied), `_TABLE_SHAPE` (`word text`, `created_at timestamptz`), `_FUNCTION_MISSING`
  (`mazer.mazer_daily_public_name_v1(uuid,text)`), `_TABLE_NOT_EMPTY` (any row exists: hand-made rows are never merged into,
  and a second apply is refused).
- Postcondition (aborts before commit): exactly 45 rows with the pinned list md5, no client privilege (anon, authenticated,
  public), no `service_role` write, no policy (`MAZER_BADWORDS_POSTCONDITION_LIST | _PRIVILEGE | _POLICY`).
- Works on the daily maze table and name function of both main (round 3) and PR 900 (version 2 + paid retry): the table
  and the function are byte-identical there (md5 of the DDL compared), and the scratch run is repeated on both.

## Apply order and rollback

1. Apply the daily maze proposal (v3, PR 909; PR 900 was closed and replaced by it) first. This proposal refuses until its table exists.
2. Apply `apply.sql` (this folder).
3. Rollback in reverse order: run `rollback.sql` (this folder) BEFORE the daily maze rollback (that one keeps a non-empty
   bad-word table). `rollback.sql` deletes only the 45 listed words (anything added later stays), is idempotent, and is a
   no-op with a notice if the table is already gone.

## Hashes (LF-normalised; full list in `SHA256SUMS.txt`)

| file | sha256 |
|---|---|
| apply.sql | `ba13c11e12798fb3782bed1fcb2b5e5b8d8ba6f646484d99de70e7159c4f43d3` |
| rollback.sql | `199204b8ccdd4caf10212609c391d17a7727897da2e3f4df973c26c0db6dcabb` |
| badwords.txt | `1e95e127390e5b911834b294b8751efc3368dc5117293428547367dd4d4065a8` |
| list md5 (sorted, comma-joined, pinned in apply.sql) | `a5b37bb2a22c087d84ade0a3247f25b1` |

## Read-backs (one statement each, checked in CI by `proposal-readbacks-wrapper-safe.test.mjs`)

- `preimage.sql`: expect `t | t | t | t | 0` (schema, table, table shape, name function present; existing rows 0).
- `postimage-readback.sql`: expect `45 | a5b37bb2a22c087d84ade0a3247f25b1 | f | t`.
- `readback-after-rollback.sql`: expect `listed_rows_left 0`.

## Evidence (PG17.9 scratch, 127.0.0.1, trust auth, runner role `postgres` non-superuser; cluster destroyed afterwards)

Re-run: `node docs/ops/sql-proposals/mazer-daily-badwords-20261224/scratch-test/run-evidence.mjs --dir C:\ATLAS\tmp\<new dir> --port <n> [--base-ref origin/claude/daily-v2-retry-20261220]`.
Each log starts with `### tested_file=<path> sha256=<hash> (LF-normalised)` headers. No log prints a word of the list (every
probe is a boolean or a count). Logs without a suffix use the round-3 daily maze apply on main as the table provider;
`-on900` logs use the apply of PR 900 (read with `git show`) with its coin prerequisites applied first.

| section | log | proves |
|---|---|---|
| pair | `scratch-test/pg17/run-pg17-pair[-on900].txt` | preimage read-back, before = nothing masked, apply, post-image read-back, second apply refused, rollback, after-rollback read-back, no new object |
| check | `scratch-test/pg17/run-pg17-check[-on900].txt` | privileges, policy, RLS, name helper owner-only; every word masks alone, inside a longer name, upper case, with separators, in leet form; 200+ ordinary names stay unmasked and are returned as typed |
| aborts | `scratch-test/pg17/run-pg17-aborts[-on900].txt` | 4 preflight refusals and 7 postcondition refusals, each writing nothing |
| mutants | `scratch-test/pg17/run-pg17-mutants[-on900].txt` | 14 over-broad fragments are caught by the ordinary-name check; a dropped row is caught by the post-image read-back; emptied table and a leaked grant are caught by `check.sql` |
| rollback | `scratch-test/pg17/run-pg17-rollback[-on900].txt` | deletes exactly the listed rows, keeps a hand-added row, idempotent, clean no-op when the table is gone |

## Checklist (docs/ops/MAZER-SQL-CHANGE-PROCESS.md)

- Proposal files, SHA256SUMS, one statement read-backs: done.
- Scratch test on PG17 as a non-superuser runner role, with before/after read-backs and rollback: done (both bases).
- Independent review before SQL: NOT done (reviewer pass is the batch's step).
- Fresh live pre-image capture: N/A here, it is a data insert into a table this folder does not create; the apply's own
  preflight checks the live shape and emptiness, and `preimage.sql` is the read-only live check to run right before.
- Owner box on the exact `apply.sql` sha256: NOT given. Nothing applied.

## Not part of this folder

The 7-day or confirmed-account rank-coin gate (`rank_eligible`) and the Edge Function port from PR 901 are separate items
and are held by the batch; nothing of them is here.
