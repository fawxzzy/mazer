# 2026-12-12 - Coin store stays memory-only when its first read throws (MAZER-ECON-002 follow-up)

- WHAT changed: `createLegacyCoinStore` (`src/legacy-runtime/legacyCoinStore.ts`) tracks `readOk`. When the first `getItem` throws, the store keeps the balance in memory only (`persisted` false) and `bank()` never calls `setItem`. Three comments that still called the Coin row lab-flag-only now say coins are on for every player (inventory doc row, inventory test route text, first-time-cards test comment); no assertion changed.
- WHY it changed: with a read that throws but a write that works, the record stayed EMPTY and the next `bank()` wrote a one-coin record over the stored balance (reviewer P3 on #823).
- Rule: a storage wrapper that cannot read its record must not write one; an unknown stored value is not an empty one.
- Failure Mode: read-modify-write stores that treat a thrown read as "empty" and then write. Sweep: `legacyEndlessCheckpointStore` (read-failed, writeBlocked false) and `legacyRatingPrompt` (read falls back to a fresh record, a later write replaces it) have the same shape; left as follow-ups.
- Evidence: `tests/legacy-runtime/legacyCoinPreviewStorage.test.ts` (getItem throws, setItem spy never called, balance stays in memory); tsc.
- Status: source only until merged and deployed.
