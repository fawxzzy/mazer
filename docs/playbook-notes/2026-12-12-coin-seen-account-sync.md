# 2026-12-12 - Coins and first-time cards follow the signed-in account

- WHAT changed: signed-in players' coin balance and seen first-time cards now load from and save to the account
  (RPCs `mazer_coin_sync_v1`, `mazer_coin_state_v1`, `mazer_seen_sync_v1`, applied 2026-12-12). New modules
  `legacyAccountSyncTransport.ts`, `legacyCoinSync.ts`, `legacyFirstTimeSync.ts`, `legacyAccountSync.ts`; the coin
  presenter, first-time scene session, remote progression adoption and reset flow are wired to them. The applied SQL
  is copied byte-exact into `supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql`.
- WHY it changed: MAZER-ECON-002 account sync; the SQL was live but no client called it.
- Rule: guests, Level Preview and `?accountSync=off` get the old device store and never build a transport object.
- Pattern: union by a deterministic natural id (the coin id) plus one stored record that holds the server answer and
  the queue together, updated in one write, so a coin is never counted twice or lost.
- Failure Mode: a sync that keeps a device ledger and a server balance as two sources adds them twice; a pull that
  ignores a local "show again" time brings cleared cards straight back.
- Decision: reset keeps today's device behaviour (cards replay here, coins kept); the account keeps its markers;
  reset across devices is an open owner decision (design doc 11.6). No database action taken by this PR.
