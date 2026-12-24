# Streak claim pays spendable coins ("Pay out on tap") - SQL proposal - APPLIED 2026-12-20

**Status: APPLIED to production 2026-12-20 00:36 ET** (write log: `apply.sql` sha256
`6a36645d55c14eec47b461f12cf83ef74cd07d052d4229e1bf4b52d40e3acbf8`, exit 0). Readback (2026-12-24, read-only wrapper):
live `coin_state` body md5 `9057c7ab...` and `coin_sync` `0858cba1...` equal this folder's. Rollback: `rollback.sql`
sha256 `67e28f3b02ca8f06e54606490c36247fbe8ce1dfed8d6fc198837c974ff0f725`. The status paragraph below is the pre-apply
proposal, kept as reviewed.

Status: **PROPOSED, NOT applied.** Nothing here has run against production. `apply.sql` sha256 is in `SHA256SUMS.txt`
(LF-normalised; `node scratch-test/make-sums.mjs --check`). Applying it needs Zac's database go-ahead for this exact sha256,
a fresh live `preimage.sql` read that matches the expected rows below, and an independent review. Neither has happened yet.

## Why

Zac's pick on 2026-12-19 was "Pay out on tap": tapping the streak coin should add the claimed coins to the player's
**spendable** balance right away. This replaces decision 3 of `../mazer-streak-claim-20261219/README.md`, which said
"claims pay no spendable coins". That proposal was applied on 2026-12-19. Since then `mazer_streak_claim_v1` records 3 coins
per UTC day in `mazer.mazer_streak_states.claimed_coins_total`, but no balance reads that column, so the coins cannot be
spent. The badge already says "3 coins claimed", so its wording stays as it is. With this change the wording is true.

## What changes (two function bodies and one column comment; nothing else)

| Object | Change |
| --- | --- |
| `mazer.mazer_coin_state_v1(uuid)` | `CREATE OR REPLACE`, same signature. Only the `'balance'` expression changes: ledger sum **+ `coalesce(claimed_coins_total, 0)`** for the caller |
| `mazer.mazer_coin_sync_v1(uuid, jsonb)` | The same change in the push answer, so pull and push agree |
| comment on `mazer_streak_states.claimed_coins_total` | Was "NOT yet part of the spendable balance". Now "Part of the spendable balance: ..." |

```sql
'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id)
  + coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),
```

**Kept exactly as live:**
- signatures, return type, `SECURITY DEFINER`, volatility (state `stable`, sync `volatile`)
- `search_path ''`, plus `lock_timeout 3s` on sync only
- owner and ACL (`CREATE OR REPLACE` keeps both): EXECUTE for `authenticated` only
- the 28000 account binding, the `levels` map (still ledger-only), `player_level`, every push rule

`scratch-test/make-sums.mjs` proves three things before it writes the sums:
- each new body is the 2026-12-12 body with only that one balance line replaced;
- each rollback body is byte-equal to the 2026-12-12 body;
- every md5 constant matches.

**Not touched:**
- `mazer.mazer_coin_events`. Its rows are forced to 1 coin and a level-bound id, so a claim cannot be written there without a schema change.
- `mazer_streak_states` rows, the streak functions, and any table data.

Account with no streak row: balance = ledger sum, exactly as today.

| Function | Live body md5 before (2026-12-12 apply, LF) | Body md5 after |
| --- | --- | --- |
| `mazer_coin_state_v1` | `ba14f2c1aefaa2ec70552ef689168b51` | `9057c7abd86dd980f8db257229df6ccc` |
| `mazer_coin_sync_v1` | `aa0722f22f292c156c3f09e04e3dab77` | `0858cba14f09780c064bec27e27c7b5f` |

The before values are computed from the applied file (`mazer-coin-seen-sync-20261211/apply.sql`, sha256 `c44a6c53...`, LF).
They have **not** been read from production; `preimage.sql` must confirm them (with `cr_count` 0) right before the box
(MAZER-SQL-CHANGE-PROCESS rule 2).

### What the guard does
`apply.sql` is one transaction (`lock_timeout 3s`, `statement_timeout 15s`). It refuses unless all of these hold:
- both live body md5s equal the before values (`MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH`);
- `mazer_streak_states` exists, with `user_id uuid` as its single-column primary key and `claimed_coins_total integer` (`..._MISSING_STREAK_STATES`);
- the coin ledger and both functions exist.

When both bodies already carry the after values it refuses with `MAZER_STREAKPAY_ALREADY_APPLIED`.

The postcondition re-checks the new md5s, `SECURITY DEFINER`, volatility, config and the ACL, then commits.

Locks: two `pg_proc` row updates, plus a ShareUpdateExclusive lock on `mazer_streak_states` (from the `COMMENT`). That lock
does not block claims or plays. There is no lock on `mazer_coin_events` or `auth.users` (measured in the PG17 run, section F).

## Clients and boards (checked; no double count)

**Client.** `src/legacy-runtime/legacyCoinSync.ts` shows `server.balance + outbox.length + legacyBase`. The new server balance flows
straight through, and the client never adds claim coins locally. Two follow-ups are for the client lane (branch
`claude/streak-payout-client-20261219`), not this PR:
- re-pull coin state after a `claimed` answer, so the +3 shows at once;
- update the code comments that still say "pays NO spendable coins (README decision 3)":
  - `legacyAccountSyncTransport.ts`
  - `streakBadgePresenter.ts`
  - `legacyStreakSync.ts`
  - `legacyStreakLab.ts`
  - `MenuScene.ts`

**Boards** (`../mazer-boards-20261219`, NOT applied). The coins board sums the source tables directly: ledger rows + daily-maze
attempt coins + `claimed_coins_total`. It does not read this balance, so nothing is counted twice. Once this is applied:
board coins = this balance + daily-maze coins. The two agree for any account with no daily-maze coins. (Boards cannot be
applied without daily-maze, so the boards never run with daily-maze absent.)

**Note for the daily-maze lane.** Its design adds daily `coinsTotal` on the client. If daily coins are ever folded into
the server balance the way this proposal folds in claims, that client addition must go, or those coins count twice.

## The hole: 3 spendable coins a day per account (owner decision, not chosen here)

`mazer_streak_play_v1` takes the client's word that a level was played. So any signed-in account can call play, then claim,
once per UTC day, and after this change that mints **3 spendable coins a day per account** with no real play.
- Before this change the same script only inflated a number nobody could spend.
- The total is bounded: 3 coins per account per day, at most about 1,095 per account per year.
- Making more accounts multiplies it.

Options (pick one; each is a later, separate proposal except (a)):

| | Option | Cost | Effect |
| --- | --- | --- | --- |
| a | Accept it for now | none | 3/day/account; nothing spends coins on the server yet (the ledger holds only +1 rows) |
| b | Claim pays only after a server-recorded level completion that UTC day (`mazer_complete_level` / progression revision moved today) | one function change | raises the bar to a scripted completion call; still not proof of real play |
| c | Cap the claims that count toward the balance (lifetime or per 30 days) | one expression | bounds the total per account; honest players hit the cap too |
| d | Count claims only for accounts older than N days or with a confirmed email | one join | slows throwaway accounts; needs the auth lookup inside SECURITY DEFINER |
| e | Count claims only above a minimum `player_level` (for example 5) | one join | same idea as (d) using game progress; cheap to script past |

Recommendation (flagged, not applied): **(a) now, (b) as a follow-up** when the coin shop sells anything that matters. (b)
uses data the server already owns and needs no new table. (c) penalises real players, and (d)/(e) are weaker forms of (b).

## Rollback

`rollback.sql` restores the exact 2026-12-12 bodies and the old column comment. Re-running it is a no-op. It refuses
`MAZER_STREAKPAY_ROLLBACK_UNEXPECTED_BODY` when a body is neither the before nor the after value. Its postcondition
re-checks what the apply postcondition does: the before md5s, `SECURITY DEFINER`, volatility, config, and EXECUTE for
`authenticated` only (not `anon`, not `service_role`). Then run
`readback-after-rollback.sql`: it must equal the preimage. No row is touched, so `claimed_coins_total` keeps its values and
the balance returns to ledger-only. Coins already spent from claims are not clawed back: nothing spends today.

**Rollback order with the related proposals:**
1. boards rollback (if applied)
2. **this** rollback
3. streak-claim rollback

The streak-claim rollback drops `mazer_streak_states` when it is empty. If it runs first, every coin pull and push fails with
42P01 until this rollback runs (proved in the PG17 run, section D). This rollback itself still works without the table.

**Apply order:** streak-claim (already applied), then this.

## Owner decisions

1. **Database go-ahead** for `apply.sql` at the sha256 in `SHA256SUMS.txt` (picks page).
2. **The hole above:** (a) to (e); recommendation (a) now, (b) later.
3. **Past claims.** Claims recorded since 2026-12-19 become spendable at the apply. `preimage.sql` reports `claim_accounts` and `claim_coins` (totals only) so the amount is known before the box. The alternative is to pay only claims after the apply, which needs a baseline column; not built.

## Files

| File | Purpose |
| --- | --- |
| `apply.sql` | one transaction: guard, two `CREATE OR REPLACE`, comment, postcondition |
| `rollback.sql` | restores the 2026-12-12 bodies and comment; guarded, idempotent |
| `preimage.sql` / `postimage-readback.sql` / `readback-after-rollback.sql` | the same single read-only select (wrapper-safe; CI test `proposal-readbacks-wrapper-safe`) |
| `SHA256SUMS.txt` | LF-normalised sums, written by `scratch-test/make-sums.mjs` only after its body facts pass |
| `scratch-test/pg17/*` | PG17 stub, seed, 11-part check, extra driver and both run logs |

Expected `preimage.sql` rows, in order:
```
mazer_coin_state_v1|ba14f2c1aefaa2ec70552ef689168b51|0|t|s|{"search_path=\"\""}|postgres|t|f|f|t|t|t|f|<n>|<coins>
mazer_coin_sync_v1|aa0722f22f292c156c3f09e04e3dab77|0|t|v|{"search_path=\"\"",lock_timeout=3s}|postgres|t|f|f|t|t|t|f|<n>|<coins>
```
`postimage-readback.sql` must show the after md5s, the same attributes, and `claim_comment_says_spendable` = t.

## Evidence (PG17 17.9 scratch, 127.0.0.1, locale en_US.UTF-8; template = app stub + the two applied files unchanged)

- `run-pg17-pair.txt` (scratch-pg `pair --reapply`):
  - apply clean as the runner (non-superuser);
  - catalog changed;
  - `check.sql` passes;
  - second apply refused by its guard;
  - rollback clean;
  - catalog after rollback = before.
- `check.sql`, 11 checks, all passed:
  - no-row accounts unchanged (A 4, B 2, C 0, D 3);
  - a play without a claim adds nothing;
  - after a claim, balance = ledger + claims (7);
  - a second claim the same UTC day adds nothing;
  - next day +3 (10);
  - account isolation;
  - the push answer carries the new balance (10, then 11 after an applied coin; D with no row 3 to 4);
  - every account = independent sum;
  - 28000 binding kept;
  - `authenticated` role reads its own new balance, while `anon` is denied.
- `run-pg17-extra.txt`, all passed:
  - **lifecycle:** preimage, apply, postimage, 11 checks, already-applied refusal, rollback, readback = preimage byte for byte, rollback no-op, re-apply.
  - **balance story:** a claim made under the live functions is ignored before the apply (4), spendable after it (7 on pull and push), and back to 4 after the rollback with the row kept.
  - **refusals, nothing changed after each:**
    - one-character body drift on either function;
    - CRLF body;
    - streak table missing, without its primary key, or with the wrong column type;
    - function missing; ledger missing;
    - rollback on an unknown body; rollback with a function missing;
    - rollback when `service_role` can EXECUTE (its postcondition aborts the whole rollback; added after the review).
  - **rollback order:** proved (section D).
  - **mutants, all caught:**
    - edited apply body (caught by its own postcondition);
    - no coalesce;
    - push still ledger-only;
    - claims doubled;
    - another account's claims.
  - **locks:** measured (section F).
- **Bug found and fixed by this run.** The first guard used a `'mazer.mazer_streak_states'::regclass` cast. With the table missing, that cast raised 42P01 before the guard's own code. It now uses `to_regclass`.

## Checklist (docs/ops/MAZER-SQL-CHANGE-PROCESS.md)

- [x] Base bodies taken from the applied file. No later proposal alters these functions (checked across `docs/ops/sql-proposals/`).
- [x] Guarded apply, postcondition, guarded idempotent rollback, three wrapper-safe readbacks, sums.
- [x] PG17 scratch pair + extra run, including refusals and mutants.
- [ ] **Live `preimage.sql` read** (md5s, cr_count 0, claim totals): NOT done; no live read was allowed in this lane.
- [ ] **Independent review** of `apply.sql` / `rollback.sql`: NOT done.
- [ ] Zac's go-ahead for the exact sha256.
- [ ] After the apply: `postimage-readback.sql`, then one signed-in claim on a real phone showing the +3 in the coin count.
