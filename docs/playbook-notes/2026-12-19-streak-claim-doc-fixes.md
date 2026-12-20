# Streak-claim SQL proposal: doc fixes after independent review (2026-12-19)

- Rule: a proposal folder's SHA256SUMS.txt must list every file in the folder; the test now compares the real listing.
- Evidence section points at the PG17 runs from #871; lock measurements on auth.users stay open.
- apply.sql and rollback.sql are byte-identical (hashes unchanged). No database action.
