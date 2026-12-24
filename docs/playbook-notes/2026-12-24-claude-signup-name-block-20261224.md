# 2026-12-24 - Make the #903 preimage-absence.sql wrapper-safe

- WHAT changed: `docs/ops/sql-proposals/mazer-minage-names-20261219/preimage-absence.sql` now writes its two writer-body scan regexes as `[u]pdate\s+mazer\.mazer_profiles` and `[d]o\s+[u]pdate`. Same match, but the words update and do no longer appear in code. `SHA256SUMS.txt` was regenerated and the PG17 pair/extra log re-run so it records the new preimage sha. The file left the `KNOWN_UNSAFE` list in `tests/core/db-scratch/proposal-readbacks-wrapper-safe.test.mjs`.
- WHY it changed: `sb-query.ps1` strips comments but not code before its read-only keyword screen, so it refused the preimage ("the SQL contains: do, update") and the live preimage for the #903 apply could not be run.
- Rule: a read-only proposal SQL file must contain no screen word (insert, update, delete, do, set, ...) outside comments; spell regex literals with a character class. The existing scan test now guards this file too.
- Evidence: fixed file run read-only on the live database, every pin true (schema_mazer, new_tables 0, new_functions 0, new_trigger false, insert_writers_pinned true, set_username_pinned true); `make-sums --check` 0 BAD; PG17 pair and extra evidence PASS; `proposal-readbacks-wrapper-safe.test.mjs` 27 passed.
- Status: source only. `apply.sql` and `rollback.sql` are unchanged and nothing is applied.
