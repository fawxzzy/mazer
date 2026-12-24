-- Daily maze: one shared maze per UTC day, ranked by the SERVER clock (MAZER-CHAL-001). Package v3.
-- Draft of 2026-12-18, revised 2026-12-19 after the independent review (HOLD): settle lock, rank eligibility fixed at
-- finish time, streak fix-ups, stored outcome in the replay context. Revised again 2026-12-19 after review round 2:
-- frozen ranks are what every board shows (a hide after the settle never moves a paid rank), the settle works in capped,
-- resumable batches (statement timeout), the streak read locks the previous day, and a row-lock wait during the settle
-- skips that day instead of failing the call. v3 (2026-12-20, one package superseding PRs #900 and #901): rules v2
-- (c_version 2: every day has keys and Switch wraps, the server replays them with the client's own module), the PAID
-- RETRY (the first try of a day is free, up to 3 more tries cost 5 coins each, the day ranks its BEST finished try), and
-- the rank gate (owner pick Q1, default A): a try ranks only when, at the moment its finish is stored, the account also
-- has a confirmed address and is at least 7 days old (c_rank_gate_on / c_min_account_age, one switch and one number).
--
-- New objects only. Nothing existing is altered, no live function body is replaced. Guard: the spendable balance
-- (mazer_coin_spendable_v1) builds on the streak payout proposal (S10, mazer-streak-payout-20261219), so the preflight
-- refuses unless md5(prosrc) of the LIVE mazer.mazer_coin_state_v1 equals S10's after-apply body
-- (9057c7abd86dd980f8db257229df6ccc). Apply order: coin ledger (live) -> streak claim -> S10 streak payout -> THIS ->
-- boards. Roll back in reverse.
--
--   1. mazer.mazer_daily_salts       one random 16-hex salt per UTC day, made by the first start of that day. The maze
--                                    depends on it (dailyMazeCore buildDailyMaze(dateKey, salt)), so nobody can build
--                                    or pre-solve the day's maze before the day's first try has started.
--   2. mazer.mazer_daily_attempts    ONE row per account per day = the DAY. Until the day has a finish it mirrors the
--                                    current try; once a try finished it holds the BEST finished try (fastest server_ms,
--                                    then fewest moves), and that is what ranks, settles and pays. Times are the server's
--                                    own start-to-finish clock; the client time is kept only for support reads.
--   3. mazer.mazer_daily_tries       every try of the day (1 free + at most 3 paid), with its own clock and verdict.
--   4. mazer.mazer_coin_spends       the coin SPEND ledger (kind 'daily-retry' only, for now). Its own table, never a
--                                    negative grant, so every "coins earned" sum (the lifetime coins board) never shrinks.
--   5. mazer.mazer_daily_bad_words   EMPTY. The list is Zac's pick. A public name that contains a listed word (after
--                                    lower-casing, dropping everything but a-z0-9 and mapping 0 1 3 4 5 7 to o i e a s t)
--                                    is shown as "Player xxxx" (4 hex of md5(user id)), never the username.
--   6. mazer_coin_spendable_v1       (owner only) the account's SPENDABLE balance: coin grants + claimed streak coins
--                                    (S10) + daily coins - spends. The one place that owns it.
--   7. mazer_daily_start_v1          (authenticated) starts the caller's free first try for today, or returns the
--                                    current try. A second start never resets the clock.
--   8. mazer_daily_retry_v1          (authenticated) buys the next try: balance check + spend + new try in ONE
--                                    transaction under the account's spend lock, idempotent on the client request id.
--   9. mazer_daily_replay_context_v1 (service_role) the salt and current-try state the Edge Function needs for its
--                                    replay, plus the stored outcome once that try is no longer 'started'.
--  10. mazer_daily_record_v1         (service_role) writes the verdict of the Edge Function's replay of ONE try. Clients
--                                    can NOT call it, so a client cannot claim a finish the server did not replay.
--  11. mazer_daily_leaderboard_v1    (anon, authenticated) the day's top 100 + the caller's own row and rank.
--  12. mazer_daily_state_v1          (authenticated) freezes final ranks of closed days (rank coins) in capped,
--                                    resumable batches, then returns today's status, tries, the current streak, the
--                                    account's daily coin total and its spendable balance.
--
-- Clock and windows (UTC): a try may only START on its own day; it must FINISH within 3 hours of ITS start (later =
-- rejected 'late'); a day's ranking is final 3 h 10 min after it ends, and only then are rank coins settled. A time
-- faster than 40 ms per move is rejected 'time-implausible' (same floor as dailyMazeCore isPlausibleDailyTime; one
-- constant, c_min_ms_per_move in mazer_daily_record_v1; DECIDED 2026-12-19, Zac: keep 40 ms and flag near-floor
-- finishes for a support review). A verified finish faster than 60 ms per move (c_review_ms_per_move) is stored with
-- review_flag 'near-floor': it still ranks and pays, nothing changes for the player, only support reads the flag.
--
-- Paid retry (2026-12-20, design delegated; README "Decisions"): c_retry_cost_coins = 5 coins per retry, flat;
-- c_max_paid_retries = 3 per day (4 tries). A retry while a try still runs closes that try as rejected 'abandoned'.
-- No refunds. The finish coins (10) and the streak bonus are paid ONCE per day, on the day's first finish; a later
-- better try only replaces the ranked time (rank coins follow it at the settle). A frozen rank never moves.
--
-- Coins (DECIDED 2026-12-19, Zac: the proposed defaults): every verified day 10; streak bonus 2 per consecutive extra day, max
-- 10 (day 1 +0, day 2 +2 ... day 6 and later +10); final rank bonus by band, 1st 50, 2nd-3rd 30, 4th-10th 20,
-- 11th-100th 10. Each value is ONE named constant (c_coins_* in mazer_daily_record_v1, c_rank_band_* in
-- mazer_daily_state_v1). They live in the day rows (coins_finish, coins_streak, coins_rank), NOT in the live coin ledger
-- (mazer_coin_* only accepts amount 1 per level id); mazer_daily_state_v1 answers coinsTotal and spendable.
-- Streak: the count of consecutive UTC days with a verified finish. A try may finish after midnight (3 h window), so a
-- finish of day D also re-counts an already finished day D+1 (the order of the two finishes never changes the streak).
--
-- Ranking population = finished days whose ranked try's account was ELIGIBLE AT THAT TRY'S FINISH (had a username, was
-- not leaderboard_hidden and, while c_rank_gate_on, had a confirmed address (auth.users.email_confirmed_at) and was at
-- least c_min_account_age = 7 days old (auth.users.created_at) when mazer_daily_record_v1 stored that try; column
-- rank_eligible) and is not hidden now. Owner pick Q1 (default A, 7 days): a younger or unconfirmed account still
-- finishes, earns the finish and streak coins and sees its own result, but never appears on the board and earns no rank
-- coins (multi-account scouting and alt-account farming are slowed, not closed). A username added after the finish does
-- not rank that try, so the unsettled order cannot shift by a late username;
-- a rename changes only the shown name. Hiding an account later (an owner action) removes it from the not yet frozen
-- part of a day. Score = server_ms (whole ms, the stored value). TIES (DECIDED 2026-12-19, Zac): equal server_ms share
-- one rank, competition style (1, 2, 2, 4); moves, finished_at, user_id only order the rows INSIDE a tie for display
-- and never split a rank. Once a closed day is settled, ranks are FROZEN in
-- rank_final: a frozen rank never moves again and is what the board shows (a hidden-now account keeps its frozen rank
-- and coins but leaves the public list, so a gap can show); the not yet frozen rest ranks live after the frozen part:
-- a row tied with the last frozen tie group takes that group's rank, any other row takes (frozen rows) + its rank
-- among the not yet frozen rows, so a tie split by a batch boundary keeps one rank. The settle freezes at most c_settle_max_rows rows per mazer_daily_state_v1 call, in rank order, under a
-- per-day advisory lock, and the next call continues (see mazer_daily_state_v1 and the README, "Concurrency and cost").
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy. All paths are the
-- SECURITY DEFINER functions (search_path '', lock_timeout 3s; 1s in mazer_daily_state_v1). Authenticated functions take the user id from auth.uid()
-- only and refuse a mismatched p_expected_user_id (28000, same contract as the coin/seen and Mail sync). The two
-- service_role functions take an explicit user id: the Edge Function got it from the verified JWT.
--
-- Privacy: no PII. Stored: user id, day, times, move count, the move list (U/D/L/R, max 5000 chars, kept as the replay
-- evidence for support), the fingerprint of the maze, the spend request id (a random uuid). No IP, device id, user
-- agent or email. The leaderboard shows the public username (or the masked label), time and moves only.
--
-- Locks: the foreign keys take SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT, the same as the Mail and
-- coin/seen applies; lock_timeout 3s bounds the wait and a blocked apply fails and changes nothing. At run time the
-- settle in mazer_daily_state_v1 takes pg_advisory_xact_lock(1297761369, day - 2000-01-01) per day ('MZDY'), so many
-- clients settling the same day around 03:10 UTC queue one after another (each freezes the next batch, or finds nothing
-- to do) instead of fighting over the same rows (40P01 / 55P03). mazer_daily_state_v1 runs with lock_timeout 1s: a
-- waiter past it on the advisory lock, or on a row lock inside its batch, skips that day (the batch is undone in its
-- own subtransaction) and never fails the call. A retry takes the account's SPEND lock first
-- (pg_advisory_xact_lock(hashtextextended('mazer_coin_spend_v1:' || user id, 0)), one key for every future coin
-- spender), then the day row, then the try row; a record takes the day row, the try row, then the previous day's row.
-- No path takes them in another order, so they cannot deadlock (README, "Concurrency and cost").

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
declare
  c_coin_state_s10 constant text := '9057c7abd86dd980f8db257229df6ccc';
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute a
                 where a.attrelid = 'auth.users'::regclass and a.attname = 'created_at' and not a.attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = 'auth.users'::regclass and a.attname = 'email_confirmed_at' and not a.attisdropped) then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_AUTH_USERS_COLUMNS';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_AUTH_UID';
  end if;
  if to_regclass('mazer.mazer_profiles') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = 'mazer.mazer_profiles'::regclass and a.attname = 'leaderboard_hidden' and not a.attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = 'mazer.mazer_profiles'::regclass and a.attname = 'username' and not a.attisdropped) then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_PROFILES';
  end if;
  -- The spendable balance reads the coin ledger and the claimed streak coins (S10).
  if to_regclass('mazer.mazer_coin_events') is null
     or (select pg_catalog.count(*) from pg_catalog.pg_attribute a
         where a.attrelid = 'mazer.mazer_coin_events'::regclass and not a.attisdropped
           and ((a.attname = 'user_id' and a.atttypid = 'uuid'::regtype)
                or (a.attname = 'amount' and a.atttypid = 'integer'::regtype))) <> 2 then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_COIN_LEDGER';
  end if;
  if to_regclass('mazer.mazer_streak_states') is null
     or (select pg_catalog.count(*) from pg_catalog.pg_attribute a
         where a.attrelid = 'mazer.mazer_streak_states'::regclass and not a.attisdropped
           and ((a.attname = 'user_id' and a.atttypid = 'uuid'::regtype)
                or (a.attname = 'claimed_coins_total' and a.atttypid = 'integer'::regtype))) <> 2 then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_STREAK_STATES';
  end if;
  if to_regprocedure('mazer.mazer_coin_state_v1(uuid)') is null
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
         where p.oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)')) is distinct from c_coin_state_s10 then
    raise exception 'MAZER_DAILY_PREIMAGE_COIN_BALANCE_NOT_S10';
  end if;
  -- New objects only: never adopt an existing table or function of these names (any shape), never re-run.
  if to_regclass('mazer.mazer_daily_salts') is not null
     or to_regclass('mazer.mazer_daily_attempts') is not null
     or to_regclass('mazer.mazer_daily_tries') is not null
     or to_regclass('mazer.mazer_coin_spends') is not null
     or to_regclass('mazer.mazer_daily_bad_words') is not null then
    raise exception 'MAZER_DAILY_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and (p.proname like 'mazer\_daily\_%' or p.proname = 'mazer_coin_spendable_v1')
  ) then
    raise exception 'MAZER_DAILY_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. Tables ----------------------------------------------------------------------------------------------------------

create table mazer.mazer_daily_salts (
  day date not null,
  salt text collate "C" not null,
  created_at timestamptz not null default now(),
  constraint mazer_daily_salts_pkey primary key (day),
  constraint mazer_daily_salts_salt_check check (salt ~ '^[0-9a-f]{16}$')
);

comment on table mazer.mazer_daily_salts is
  'Daily maze (MAZER-CHAL-001): the random salt of each UTC day. Made by the first mazer_daily_start_v1 of the day; handed only to a player who has started that day.';

create table mazer.mazer_daily_attempts (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  maze_version integer not null,
  status text collate "C" not null default 'started',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  server_ms integer,
  client_ms integer,
  moves integer,
  move_list text collate "C",
  maze_fingerprint text collate "C",
  switch_lit boolean,
  reject_reason text collate "C",
  streak integer not null default 0,
  coins_finish integer not null default 0,
  coins_streak integer not null default 0,
  coins_rank integer not null default 0,
  rank_final integer,
  rank_settled boolean not null default false,
  rank_eligible boolean not null default false,
  review_flag text collate "C",
  -- 4 = 1 free try + c_max_paid_retries (3); the same literal bounds mazer_daily_tries.try_no.
  current_try integer not null default 1,
  best_try integer,
  constraint mazer_daily_attempts_pkey primary key (user_id, day),
  constraint mazer_daily_attempts_review_flag_check check (
    review_flag is null or (status = 'finished' and review_flag in ('near-floor'))
  ),
  constraint mazer_daily_attempts_status_check check (status in ('started', 'finished', 'rejected')),
  constraint mazer_daily_attempts_version_check check (maze_version between 1 and 1000),
  constraint mazer_daily_attempts_finished_check check (
    (status = 'started' and finished_at is null and server_ms is null)
    or (status = 'rejected' and finished_at is not null and reject_reason is not null)
    or (status = 'finished' and finished_at is not null and server_ms is not null and moves is not null
        and move_list is not null and reject_reason is null)
  ),
  constraint mazer_daily_attempts_server_ms_check check (server_ms is null or server_ms >= 0),
  constraint mazer_daily_attempts_client_ms_check check (client_ms is null or client_ms between 0 and 86400000),
  constraint mazer_daily_attempts_moves_check check (moves is null or moves between 1 and 5000),
  constraint mazer_daily_attempts_move_list_check check (
    move_list is null or (move_list ~ '^[UDLR]+$' and pg_catalog.length(move_list) = moves)
  ),
  constraint mazer_daily_attempts_fingerprint_check check (maze_fingerprint is null or maze_fingerprint ~ '^[0-9a-f]{16}$'),
  constraint mazer_daily_attempts_reason_check check (reject_reason is null or reject_reason ~ '^[a-z-]{1,40}$'),
  constraint mazer_daily_attempts_coins_check check (
    streak >= 0 and coins_finish >= 0 and coins_streak >= 0 and coins_rank >= 0
  ),
  constraint mazer_daily_attempts_rank_check check (rank_final is null or rank_final >= 1),
  constraint mazer_daily_attempts_try_check check (
    current_try between 1 and 4
    and (best_try is null or best_try between 1 and current_try)
    and ((status = 'finished') = (best_try is not null))
  )
);

create index mazer_daily_attempts_rank_idx
  on mazer.mazer_daily_attempts (day, server_ms, moves, finished_at, user_id)
  where status = 'finished';
-- The settle's work list (small once a day is frozen) and the highest frozen rank of a day (one index probe).
create index mazer_daily_attempts_unsettled_idx
  on mazer.mazer_daily_attempts (day, user_id)
  where status = 'finished' and not rank_settled;
create index mazer_daily_attempts_frozen_idx
  on mazer.mazer_daily_attempts (day, rank_final)
  where rank_settled and rank_final is not null;

comment on table mazer.mazer_daily_attempts is
  'Daily maze (MAZER-CHAL-001): one row per account per UTC day. Mirrors the current try until a try finished, then holds the best finished try (the ranked one). Written only by the mazer_daily_* functions.';
comment on column mazer.mazer_daily_attempts.server_ms is
  'finished_at - started_at in ms of the ranked try, by the database clock. The ONLY ranked time.';
comment on column mazer.mazer_daily_attempts.client_ms is
  'Time the client showed the player; support reads only, never ranked.';
comment on column mazer.mazer_daily_attempts.rank_settled is
  'True once the day''s final ranks were frozen (rank_final, coins_rank); set for every finisher of the day at once.';
comment on column mazer.mazer_daily_attempts.rank_eligible is
  'True when, at the moment the ranked try''s finish was stored, the account had a username, was not leaderboard_hidden and (rank gate on) had a confirmed address and was at least 7 days old. Only these finishes rank.';
comment on column mazer.mazer_daily_attempts.review_flag is
  'Support review only, never shown to clients and never changes a rank or a coin: near-floor = a verified finish faster than 60 ms per move (the reject floor is 40).';
comment on column mazer.mazer_daily_attempts.current_try is
  'The try the account is on today: 1 = the free try, 2..4 = paid retries (mazer_daily_tries.try_no).';
comment on column mazer.mazer_daily_attempts.best_try is
  'The try whose result this row holds once the day has a finish (fastest server_ms, then fewest moves); null before.';

create table mazer.mazer_coin_spends (
  user_id uuid not null references auth.users (id) on delete cascade,
  request_id uuid not null,
  kind text collate "C" not null,
  amount integer not null,
  day date,
  try_no integer,
  created_at timestamptz not null default now(),
  constraint mazer_coin_spends_pkey primary key (user_id, request_id),
  constraint mazer_coin_spends_kind_check check (kind in ('daily-retry')),
  constraint mazer_coin_spends_amount_check check (amount between 1 and 1000000),
  constraint mazer_coin_spends_daily_check check (kind <> 'daily-retry' or (day is not null and try_no between 2 and 4)),
  constraint mazer_coin_spends_try_key unique (user_id, day, try_no)
);

comment on table mazer.mazer_coin_spends is
  'Coin SPENDS (never negative grants), one row per client request id. Spendable = grants + claimed streak coins + daily coins - spends (mazer_coin_spendable_v1). Written only by spend functions under the account spend lock.';

create table mazer.mazer_daily_tries (
  user_id uuid not null,
  day date not null,
  try_no integer not null,
  status text collate "C" not null default 'started',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  server_ms integer,
  client_ms integer,
  moves integer,
  move_list text collate "C",
  maze_fingerprint text collate "C",
  switch_lit boolean,
  reject_reason text collate "C",
  review_flag text collate "C",
  rank_eligible boolean not null default false,
  spend_request_id uuid,
  constraint mazer_daily_tries_pkey primary key (user_id, day, try_no),
  constraint mazer_daily_tries_day_fkey foreign key (user_id, day)
    references mazer.mazer_daily_attempts (user_id, day) on delete cascade,
  constraint mazer_daily_tries_spend_fkey foreign key (user_id, spend_request_id)
    references mazer.mazer_coin_spends (user_id, request_id) on delete cascade,
  constraint mazer_daily_tries_try_check check (try_no between 1 and 4 and ((try_no = 1) = (spend_request_id is null))),
  constraint mazer_daily_tries_status_check check (status in ('started', 'finished', 'rejected')),
  constraint mazer_daily_tries_finished_check check (
    (status = 'started' and finished_at is null and server_ms is null)
    or (status = 'rejected' and finished_at is not null and reject_reason is not null)
    or (status = 'finished' and finished_at is not null and server_ms is not null and moves is not null
        and move_list is not null and reject_reason is null)
  ),
  constraint mazer_daily_tries_review_flag_check check (
    review_flag is null or (status = 'finished' and review_flag in ('near-floor'))
  ),
  constraint mazer_daily_tries_server_ms_check check (server_ms is null or server_ms >= 0),
  constraint mazer_daily_tries_client_ms_check check (client_ms is null or client_ms between 0 and 86400000),
  constraint mazer_daily_tries_moves_check check (moves is null or moves between 1 and 5000),
  constraint mazer_daily_tries_move_list_check check (
    move_list is null or (move_list ~ '^[UDLR]+$' and pg_catalog.length(move_list) = moves)
  ),
  constraint mazer_daily_tries_fingerprint_check check (maze_fingerprint is null or maze_fingerprint ~ '^[0-9a-f]{16}$'),
  constraint mazer_daily_tries_reason_check check (reject_reason is null or reject_reason ~ '^[a-z-]{1,40}$')
);

create index mazer_daily_tries_spend_idx
  on mazer.mazer_daily_tries (user_id, spend_request_id)
  where spend_request_id is not null;

comment on table mazer.mazer_daily_tries is
  'Daily maze: every try of an account''s day (1 free, 2..4 paid), with its own server clock and verdict. The day row (mazer_daily_attempts) holds the ranked one.';

create table mazer.mazer_daily_bad_words (
  word text collate "C" not null,
  created_at timestamptz not null default now(),
  constraint mazer_daily_bad_words_pkey primary key (word),
  constraint mazer_daily_bad_words_word_check check (word ~ '^[a-z0-9]{2,32}$')
);

comment on table mazer.mazer_daily_bad_words is
  'Daily maze public-name filter (MAZER-CHAL-001). Lower-case a-z0-9 fragments; a username containing one (after normalising) is shown masked. Ships EMPTY: the list is the owner''s pick.';

revoke all on table mazer.mazer_daily_salts from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_daily_attempts from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_daily_tries from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_coin_spends from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_daily_bad_words from public, anon, authenticated, service_role;
grant select on table mazer.mazer_daily_attempts to service_role;
grant select on table mazer.mazer_daily_tries to service_role;
grant select on table mazer.mazer_coin_spends to service_role;
grant select on table mazer.mazer_daily_bad_words to service_role;
alter table mazer.mazer_daily_salts enable row level security;
alter table mazer.mazer_daily_attempts enable row level security;
alter table mazer.mazer_daily_tries enable row level security;
alter table mazer.mazer_coin_spends enable row level security;
alter table mazer.mazer_daily_bad_words enable row level security;

-- 2. Internal helpers (owner only; called from the definer functions below) ------------------------------------------

create function mazer.mazer_daily_today_v1()
returns date
language sql
stable
set search_path = ''
as $$
  select pg_catalog.timezone('UTC', pg_catalog.now())::date
$$;

create function mazer.mazer_daily_public_name_v1(p_user_id uuid, p_username text)
returns text
language sql
stable
set search_path = ''
as $$
  with normalised as (
    select pg_catalog.translate(
      pg_catalog.regexp_replace(pg_catalog.lower(p_username), '[^a-z0-9]', '', 'g'),
      '013457', 'oieast'
    ) as name
  )
  select case
    when p_username is null then 'Player ' || pg_catalog.left(pg_catalog.md5(p_user_id::text), 4)
    when exists (
      select 1 from mazer.mazer_daily_bad_words w, normalised n
      where pg_catalog.strpos(n.name, w.word) > 0
         or pg_catalog.strpos(pg_catalog.regexp_replace(pg_catalog.lower(p_username), '[^a-z0-9]', '', 'g'), w.word) > 0
    ) then 'Player ' || pg_catalog.left(pg_catalog.md5(p_user_id::text), 4)
    else p_username
  end
$$;

-- The account's SPENDABLE coins, server side. This function OWNS the spendable number: coin grants (live coin ledger)
-- + claimed streak coins (S10: mazer_coin_state_v1 balance = grants + claimed) + every daily coin earned (finish,
-- streak, rank) - every spend. Earned sums never subtract spends, so a spend can never lower a "coins earned" board.
create function mazer.mazer_coin_spendable_v1(p_user_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = p_user_id)
       + coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = p_user_id), 0)
       + (select coalesce(pg_catalog.sum(a.coins_finish + a.coins_streak + a.coins_rank), 0)::bigint
          from mazer.mazer_daily_attempts a where a.user_id = p_user_id)
       - (select coalesce(pg_catalog.sum(x.amount), 0)::bigint from mazer.mazer_coin_spends x where x.user_id = p_user_id)
$$;

-- One day's ranking, the SAME for the board and for the settle, at every stage of the settle:
--   frozen rows: already settled with a rank. They keep their stored rank_final, so a hide, unhide or rename after the
--     settle never moves a frozen rank, and the shown rank always matches the paid coins_rank. shown = false when the
--     account is hidden now (or its profile row is gone): it keeps rank and coins but leaves the public list.
--   live rows: not settled yet, finished, eligible when the ranked try's finish was stored (username, not hidden) and
--     not hidden now, ranked after the frozen part of the day. A username added after the finish never joins the
--     ranking, so it cannot push others down. Before any settle there are no frozen rows and this is the plain live order.
-- Ties (competition ranking, 1, 2, 2, 4): equal server_ms is ONE rank. A live row whose server_ms equals the score of
-- the highest frozen rank (a tie group the batch cap split) takes that frozen rank; any other live row takes
-- (number of frozen ranked rows) + rank() among the live rows, which is exactly its competition rank when the frozen
-- rows are the best ones of the day. moves, finished_at and user_id only order rows inside one rank (display).
create function mazer.mazer_daily_ranked_v1(p_day date)
returns table (user_id uuid, username text, server_ms integer, moves integer, finished_at timestamptz, rank_value integer,
  frozen boolean, shown boolean)
language sql
stable
set search_path = ''
as $$
  select a.user_id, p.username, a.server_ms, a.moves, a.finished_at, a.rank_final, true,
         coalesce(not p.leaderboard_hidden, false)
  from mazer.mazer_daily_attempts a
  left join mazer.mazer_profiles p on p.user_id = a.user_id
  where a.day = p_day
    and a.status = 'finished'
    and a.rank_settled
    and a.rank_final is not null
  union all
  select a.user_id, p.username, a.server_ms, a.moves, a.finished_at,
         (case when a.server_ms = b.last_ms then b.last_rank
               else b.frozen_n + pg_catalog.rank() over (order by a.server_ms) end)::integer,
         false, true
  from mazer.mazer_daily_attempts a
  join mazer.mazer_profiles p on p.user_id = a.user_id
  cross join (
    select (select pg_catalog.count(*) from mazer.mazer_daily_attempts f
            where f.day = p_day and f.rank_settled and f.rank_final is not null)::integer as frozen_n,
           l.rank_final as last_rank, l.server_ms as last_ms
    from (select 1) one
    left join lateral (
      select f.rank_final, f.server_ms from mazer.mazer_daily_attempts f
      where f.day = p_day and f.rank_settled and f.rank_final is not null
      order by f.rank_final desc
      limit 1
    ) l on true
  ) b
  where a.day = p_day
    and a.status = 'finished'
    and not a.rank_settled
    and a.rank_eligible
    and not p.leaderboard_hidden
$$;

-- The stored outcome of one try, in the shape mazer_daily_record_v1 answers (also handed to the Edge Function by the
-- replay context once the try is no longer 'started', so a repeated submit never rebuilds the maze). status, serverMs,
-- moves, rankEligible are THIS try; dayStatus / bestTryNo / bestServerMs / bestMoves / streak / coins* are the day;
-- improved = this try is the day's ranked (best) try.
create function mazer.mazer_daily_outcome_v1(p_user_id uuid, p_day date, p_try_no integer)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'ok', true,
    'tryNo', t.try_no,
    'status', t.status,
    'rejectReason', t.reject_reason,
    'serverMs', t.server_ms,
    'moves', t.moves,
    'switchLit', t.switch_lit,
    'dayStatus', a.status,
    'bestTryNo', a.best_try,
    'bestServerMs', case when a.status = 'finished' then a.server_ms end,
    'bestMoves', case when a.status = 'finished' then a.moves end,
    'improved', coalesce(t.status = 'finished' and a.best_try = t.try_no, false),
    'streak', a.streak,
    'coinsFinish', a.coins_finish,
    'coinsStreak', a.coins_streak,
    'rankEligible', t.rank_eligible
  )
  from mazer.mazer_daily_tries t
  join mazer.mazer_daily_attempts a on a.user_id = t.user_id and a.day = t.day
  where t.user_id = p_user_id and t.day = p_day and t.try_no = p_try_no
$$;

revoke all on function mazer.mazer_daily_today_v1() from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_daily_public_name_v1(uuid, text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_coin_spendable_v1(uuid) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_daily_ranked_v1(date) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_daily_outcome_v1(uuid, date, integer) from public, anon, authenticated, service_role;

-- 3. Start (authenticated) -------------------------------------------------------------------------------------------

create function mazer.mazer_daily_start_v1(p_expected_user_id uuid, p_day date, p_maze_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_version constant integer := 2;
  c_window constant interval := interval '3 hours';
  c_retry_cost_coins constant integer := 5;
  c_max_paid_retries constant integer := 3;
  v_user_id uuid := (select auth.uid());
  v_today date := mazer.mazer_daily_today_v1();
  v_created boolean := false;
  v_salt text;
  v_row mazer.mazer_daily_attempts;
  v_try mazer.mazer_daily_tries;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_daily_start_v1 account mismatch' using errcode = '28000';
  end if;
  if p_day is null or p_day <> v_today then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'wrong-day', 'today', v_today::text,
      'serverNow', pg_catalog.now());
  end if;
  if p_maze_version is distinct from c_version then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'maze-version', 'mazeVersion', c_version);
  end if;

  insert into mazer.mazer_daily_salts (day, salt)
  values (v_today, pg_catalog.left(pg_catalog.md5(pg_catalog.gen_random_uuid()::text), 16))
  on conflict (day) do nothing;
  select s.salt into v_salt from mazer.mazer_daily_salts s where s.day = v_today;

  insert into mazer.mazer_daily_attempts (user_id, day, maze_version)
  values (v_user_id, v_today, c_version)
  on conflict (user_id, day) do nothing;
  v_created := found;
  if v_created then
    -- The free first try; same transaction clock as the day row (now()).
    insert into mazer.mazer_daily_tries (user_id, day, try_no) values (v_user_id, v_today, 1);
  end if;

  select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = v_today;
  select t.* into v_try from mazer.mazer_daily_tries t
  where t.user_id = v_user_id and t.day = v_today and t.try_no = v_row.current_try;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'firstTry', v_created,
    'day', v_today::text,
    'mazeVersion', v_row.maze_version,
    'salt', v_salt,
    'status', v_row.status,
    'tryNo', v_row.current_try,
    'tryStatus', v_try.status,
    'startedAt', v_try.started_at,
    'deadline', v_try.started_at + c_window,
    'triesUsed', v_row.current_try,
    'retriesLeft', greatest(0, 1 + c_max_paid_retries - v_row.current_try),
    'retryCost', c_retry_cost_coins,
    'serverNow', pg_catalog.now()
  );
end;
$$;

-- 3b. Paid retry (authenticated) -------------------------------------------------------------------------------------

create function mazer.mazer_daily_retry_v1(p_expected_user_id uuid, p_day date, p_maze_version integer, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_version constant integer := 2;
  c_window constant interval := interval '3 hours';
  -- ONE copy each on the server (the same two lines in mazer_daily_start_v1 and mazer_daily_state_v1, which only
  -- report them); the client copy is pinned to these by tests/fixtures/daily-maze-retry-contract.v1.json.
  c_retry_cost_coins constant integer := 5;
  c_max_paid_retries constant integer := 3;
  v_user_id uuid := (select auth.uid());
  v_today date := mazer.mazer_daily_today_v1();
  v_now timestamptz := pg_catalog.now();
  v_has_day boolean;
  v_day mazer.mazer_daily_attempts;
  v_try mazer.mazer_daily_tries;
  v_spend mazer.mazer_coin_spends;
  v_spendable bigint;
  v_reason text;
  v_next integer;
  v_replayed boolean := false;
  v_salt text;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_daily_retry_v1 account mismatch' using errcode = '28000';
  end if;
  if p_request_id is null then
    raise exception 'MAZER_DAILY_BAD_REQUEST_ID' using errcode = '22023';
  end if;

  -- The account's spend lock: one coin spend at a time per account, so the balance read below cannot be raced by a
  -- second spend (two taps, two devices). One key for EVERY spender (coin shop later), held until commit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_coin_spend_v1:' || v_user_id::text, 0));

  -- Idempotent on the client request id: a network retry of the same tap answers the try it bought, spends nothing.
  select s.* into v_spend from mazer.mazer_coin_spends s where s.user_id = v_user_id and s.request_id = p_request_id;
  if found then
    if v_spend.kind <> 'daily-retry' or v_spend.day is distinct from p_day then
      raise exception 'MAZER_COIN_SPEND_REQUEST_REUSED' using errcode = '22023';
    end if;
    v_replayed := true;
    v_next := v_spend.try_no;
  else
    select a.* into v_day from mazer.mazer_daily_attempts a
    where a.user_id = v_user_id and a.day = v_today
    for update;
    v_has_day := found;
    v_spendable := mazer.mazer_coin_spendable_v1(v_user_id);
    v_reason := case
      when p_day is null or p_day <> v_today then 'wrong-day'
      when p_maze_version is distinct from c_version then 'maze-version'
      when not v_has_day then 'no-first-try'
      when v_day.current_try >= 1 + c_max_paid_retries then 'retry-cap'
      when v_spendable < c_retry_cost_coins then 'not-enough-coins'
    end;
    if v_reason is not null then
      -- A refusal writes nothing.
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'reason', v_reason,
        'retryCost', c_retry_cost_coins,
        'retriesLeft', case when v_has_day then greatest(0, 1 + c_max_paid_retries - v_day.current_try)
                            else c_max_paid_retries end,
        'spendable', v_spendable,
        'today', v_today::text,
        'mazeVersion', c_version,
        'serverNow', v_now
      );
    end if;

    -- A try still running is given up: it ends now as rejected 'abandoned' (its time never ranks).
    select t.* into v_try from mazer.mazer_daily_tries t
    where t.user_id = v_user_id and t.day = v_today and t.try_no = v_day.current_try
    for update;
    if v_try.status = 'started' then
      update mazer.mazer_daily_tries t set
        status = 'rejected', finished_at = v_now, reject_reason = 'abandoned',
        server_ms = least((extract(epoch from (v_now - t.started_at)) * 1000)::bigint, 2147483647)::integer
      where t.user_id = v_user_id and t.day = v_today and t.try_no = v_day.current_try;
    end if;

    v_next := v_day.current_try + 1;
    insert into mazer.mazer_coin_spends (user_id, request_id, kind, amount, day, try_no)
    values (v_user_id, p_request_id, 'daily-retry', c_retry_cost_coins, v_today, v_next);
    insert into mazer.mazer_daily_tries (user_id, day, try_no, started_at, spend_request_id)
    values (v_user_id, v_today, v_next, v_now, p_request_id);
    if v_day.status = 'finished' then
      -- The day keeps its best finished try; only the current try moves on.
      update mazer.mazer_daily_attempts a set current_try = v_next
      where a.user_id = v_user_id and a.day = v_today;
    else
      -- No finish yet: the day row mirrors the new try (started, fresh clock).
      update mazer.mazer_daily_attempts a set
        current_try = v_next, status = 'started', started_at = v_now, finished_at = null, server_ms = null,
        client_ms = null, moves = null, move_list = null, maze_fingerprint = null, switch_lit = null,
        reject_reason = null, review_flag = null
      where a.user_id = v_user_id and a.day = v_today;
    end if;
  end if;

  select a.* into v_day from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = p_day;
  select t.* into v_try from mazer.mazer_daily_tries t
  where t.user_id = v_user_id and t.day = p_day and t.try_no = v_next;
  select s.salt into v_salt from mazer.mazer_daily_salts s where s.day = p_day;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'replayed', v_replayed,
    'day', p_day::text,
    'mazeVersion', v_day.maze_version,
    'salt', v_salt,
    'tryNo', v_next,
    'tryStatus', v_try.status,
    'startedAt', v_try.started_at,
    'deadline', v_try.started_at + c_window,
    'triesUsed', v_day.current_try,
    'retriesLeft', greatest(0, 1 + c_max_paid_retries - v_day.current_try),
    'retryCost', c_retry_cost_coins,
    'spent', case when v_replayed then v_spend.amount else c_retry_cost_coins end,
    'spendable', mazer.mazer_coin_spendable_v1(v_user_id),
    'serverNow', v_now
  );
end;
$$;

-- 4. Replay context (service_role, for the Edge Function) ------------------------------------------------------------

create function mazer.mazer_daily_replay_context_v1(p_user_id uuid, p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
stable
as $$
declare
  v_row mazer.mazer_daily_attempts;
  v_try mazer.mazer_daily_tries;
  v_salt text;
begin
  if p_user_id is null or p_day is null then
    raise exception 'MAZER_DAILY_BAD_ARGUMENT' using errcode = '22023';
  end if;
  select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = p_user_id and a.day = p_day;
  if not found then
    return pg_catalog.jsonb_build_object('found', false);
  end if;
  select t.* into v_try from mazer.mazer_daily_tries t
  where t.user_id = p_user_id and t.day = p_day and t.try_no = v_row.current_try;
  select s.salt into v_salt from mazer.mazer_daily_salts s where s.day = p_day;
  return pg_catalog.jsonb_build_object(
    'found', true,
    -- The CURRENT try: only it can still be 'started' (a retry closes the one before).
    'tryNo', v_row.current_try,
    'status', v_try.status,
    'dayStatus', v_row.status,
    'mazeVersion', v_row.maze_version,
    'salt', v_salt,
    'startedAt', v_try.started_at,
    -- Cheap path for the Edge Function: a try that already has a verdict is answered from here, no maze rebuild.
    'outcome', case when v_try.status <> 'started' then mazer.mazer_daily_outcome_v1(p_user_id, p_day, v_row.current_try) end
  );
end;
$$;

-- 5. Record the replay verdict of one try (service_role ONLY) --------------------------------------------------------

create function mazer.mazer_daily_record_v1(
  p_user_id uuid,
  p_day date,
  p_try_no integer,
  p_maze_fingerprint text,
  p_move_list text,
  p_client_ms integer,
  p_switch_lit boolean,
  p_verdict text,
  p_reject_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_window constant interval := interval '3 hours';
  c_min_ms_per_move constant integer := 40;
  -- Owner pick Q1 (default A, no tap recorded): while c_rank_gate_on, an account younger than c_min_account_age, or
  -- without a confirmed address, never ranks (see v_eligible). false turns the gate off (username + not hidden only).
  c_rank_gate_on constant boolean := true;
  c_min_account_age constant interval := interval '7 days';
  -- Support review flag (DECIDED 2026-12-19, README option 3): a verified finish under this many ms per move still
  -- ranks and pays; it is stored with review_flag 'near-floor' for a human look. Never shown to a client.
  c_review_ms_per_move constant integer := 60;
  c_max_moves constant integer := 5000;
  c_coins_finish constant integer := 10;
  c_coins_streak_step constant integer := 2;
  c_coins_streak_max constant integer := 10;
  v_now timestamptz := pg_catalog.now();
  v_row mazer.mazer_daily_attempts;
  v_try mazer.mazer_daily_tries;
  v_server_ms integer;
  v_moves integer;
  v_reason text;
  v_prev_status text;
  v_prev_streak integer;
  v_streak integer;
  v_eligible boolean;
  v_next date;
begin
  if p_user_id is null or p_day is null or p_verdict is null or p_verdict not in ('verified', 'rejected') then
    raise exception 'MAZER_DAILY_BAD_ARGUMENT' using errcode = '22023';
  end if;
  if p_try_no is null or p_try_no < 1 or p_try_no > 4 then
    raise exception 'MAZER_DAILY_BAD_TRY' using errcode = '22023';
  end if;
  if p_maze_fingerprint is null or p_maze_fingerprint !~ '^[0-9a-f]{16}$' then
    raise exception 'MAZER_DAILY_BAD_FINGERPRINT' using errcode = '22023';
  end if;
  if p_client_ms is not null and (p_client_ms < 0 or p_client_ms > 86400000) then
    raise exception 'MAZER_DAILY_BAD_CLIENT_MS' using errcode = '22023';
  end if;
  if p_verdict = 'verified' and (
       p_move_list is null or p_move_list !~ '^[UDLR]+$' or pg_catalog.length(p_move_list) > c_max_moves
       or p_switch_lit is null or p_reject_reason is not null) then
    raise exception 'MAZER_DAILY_BAD_VERIFIED_PAYLOAD' using errcode = '22023';
  end if;
  if p_verdict = 'rejected' and (p_reject_reason is null or p_reject_reason !~ '^[a-z-]{1,40}$') then
    raise exception 'MAZER_DAILY_BAD_REJECT_REASON' using errcode = '22023';
  end if;

  -- Lock order: the day row, then the try row, then (first finish only) the previous day's row.
  select a.* into v_row from mazer.mazer_daily_attempts a
  where a.user_id = p_user_id and a.day = p_day
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'no-attempt');
  end if;
  select t.* into v_try from mazer.mazer_daily_tries t
  where t.user_id = p_user_id and t.day = p_day and t.try_no = p_try_no
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'no-attempt');
  end if;

  if v_try.status = 'started' then
    v_server_ms := least(
      (extract(epoch from (v_now - v_try.started_at)) * 1000)::bigint, 2147483647
    )::integer;
    if p_verdict = 'rejected' then
      v_reason := p_reject_reason;
    elsif v_now > v_try.started_at + c_window then
      v_reason := 'late';
    elsif v_server_ms < pg_catalog.length(p_move_list) * c_min_ms_per_move then
      v_reason := 'time-implausible';
    end if;

    if v_reason is not null then
      update mazer.mazer_daily_tries t set
        status = 'rejected', finished_at = v_now, server_ms = v_server_ms, client_ms = p_client_ms,
        maze_fingerprint = p_maze_fingerprint, reject_reason = v_reason
      where t.user_id = p_user_id and t.day = p_day and t.try_no = p_try_no;
      -- A day with a finish keeps it: a rejected later try never touches the ranked result.
      if v_row.status <> 'finished' then
        update mazer.mazer_daily_attempts a set
          status = 'rejected', finished_at = v_now, server_ms = v_server_ms, client_ms = p_client_ms,
          maze_fingerprint = p_maze_fingerprint, reject_reason = v_reason
        where a.user_id = p_user_id and a.day = p_day;
      end if;
    else
      v_moves := pg_catalog.length(p_move_list);
      -- Rank eligibility is fixed now, per try: a username added later does not rank this try (README, "Ranking").
      -- Rank gate (owner pick Q1): while c_rank_gate_on, also a confirmed address and an account at least
      -- c_min_account_age old at this moment. A missing profile or auth row leaves v_eligible null (false below).
      select (p.username is not null and not p.leaderboard_hidden
              and (not c_rank_gate_on
                   or (u.email_confirmed_at is not null and u.created_at <= v_now - c_min_account_age))) into v_eligible
      from mazer.mazer_profiles p
      join auth.users u on u.id = p.user_id
      where p.user_id = p_user_id;
      update mazer.mazer_daily_tries t set
        status = 'finished', finished_at = v_now, server_ms = v_server_ms, client_ms = p_client_ms,
        moves = v_moves, move_list = p_move_list, maze_fingerprint = p_maze_fingerprint, switch_lit = p_switch_lit,
        rank_eligible = coalesce(v_eligible, false),
        review_flag = case when v_server_ms < v_moves * c_review_ms_per_move then 'near-floor' end
      where t.user_id = p_user_id and t.day = p_day and t.try_no = p_try_no
      returning t.* into v_try;
      if v_row.status <> 'finished' then
      -- The day's FIRST finish: streak, finish coins and streak coins are paid here, once per day.
      -- Lock the previous day's row BEFORE reading its streak: when that try is being recorded at the same moment in
      -- another transaction (it may finish after midnight), wait for its commit instead of reading its old 'started'
      -- version. Without the wait both calls miss each other: this one reads 'started', and the other's fix-up loop
      -- below cannot see this day's uncommitted finish. Lock order is always day D, then D - 1 (README, "Concurrency").
      select a.status, a.streak into v_prev_status, v_prev_streak from mazer.mazer_daily_attempts a
      where a.user_id = p_user_id and a.day = p_day - 1
      for update;
      v_streak := case when v_prev_status = 'finished' then coalesce(v_prev_streak, 0) else 0 end + 1;
      update mazer.mazer_daily_attempts a set
        status = 'finished', started_at = v_try.started_at, finished_at = v_now, server_ms = v_server_ms,
        client_ms = p_client_ms, moves = v_moves, move_list = p_move_list, maze_fingerprint = p_maze_fingerprint,
        switch_lit = p_switch_lit, reject_reason = null, best_try = p_try_no,
        streak = v_streak, coins_finish = c_coins_finish,
        coins_streak = least(c_coins_streak_max, c_coins_streak_step * (v_streak - 1)),
        rank_eligible = v_try.rank_eligible, review_flag = v_try.review_flag
      where a.user_id = p_user_id and a.day = p_day;
      -- Out-of-order finishes: yesterday's try may finish after midnight, AFTER today's try was already recorded
      -- with streak 1. Re-count every directly following finished day so the order of the two finishes never matters.
      v_next := p_day + 1;
      loop
        update mazer.mazer_daily_attempts a set
          streak = v_streak + 1,
          coins_streak = least(c_coins_streak_max, c_coins_streak_step * v_streak)
        where a.user_id = p_user_id and a.day = v_next and a.status = 'finished';
        exit when not found;
        v_streak := v_streak + 1;
        v_next := v_next + 1;
      end loop;
      elsif not v_row.rank_settled
            and (v_server_ms < v_row.server_ms or (v_server_ms = v_row.server_ms and v_moves < v_row.moves)) then
        -- A BETTER later try (strictly faster, or as fast with fewer moves) becomes the ranked result. Coins, streak
        -- and a frozen rank never change here; rank coins follow this time at the settle.
        update mazer.mazer_daily_attempts a set
          started_at = v_try.started_at, finished_at = v_now, server_ms = v_server_ms, client_ms = p_client_ms,
          moves = v_moves, move_list = p_move_list, maze_fingerprint = p_maze_fingerprint, switch_lit = p_switch_lit,
          best_try = p_try_no, rank_eligible = v_try.rank_eligible, review_flag = v_try.review_flag
        where a.user_id = p_user_id and a.day = p_day;
      end if;
    end if;
  end if;

  -- A second record for the same try (retry after a lost response) answers the stored outcome and writes nothing.
  return mazer.mazer_daily_outcome_v1(p_user_id, p_day, p_try_no);
end;
$$;

-- 6. Leaderboard (anon, authenticated) -------------------------------------------------------------------------------

create function mazer.mazer_daily_leaderboard_v1(p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
stable
as $$
declare
  c_top constant integer := 100;
  c_final_after constant interval := interval '27 hours 10 minutes';
  v_user_id uuid := (select auth.uid());
  v_today date := mazer.mazer_daily_today_v1();
  v_top jsonb;
  v_count integer;
  v_self jsonb := null;
  v_rank integer;
  v_profile record;
  v_row mazer.mazer_daily_attempts;
begin
  if p_day is null or p_day > v_today or p_day < date '2026-01-01' then
    raise exception 'MAZER_DAILY_BAD_DAY' using errcode = '22023';
  end if;

  -- Frozen ranks are read as stored (never recomputed), so a hide after the settle cannot shift the paid ranks; a
  -- hidden-now frozen row is counted in finishers but left off the public list (a gap in the shown ranks).
  select pg_catalog.count(*)::integer,
         coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'rank', r.rank_value,
           'name', mazer.mazer_daily_public_name_v1(r.user_id, r.username),
           'serverMs', r.server_ms,
           'moves', r.moves,
           'isSelf', r.user_id = v_user_id
         -- Tied rows share rank_value; inside a tie the display order is fewer moves, earlier finish, then user_id.
         -- Ranks 1..100 only, and at most 100 rows: a tie that straddles rank 100 is cut at 100 rows (bounded answer).
         ) order by r.pos) filter (where r.shown and r.rank_value <= c_top and r.pos <= c_top), '[]'::jsonb)
    into v_count, v_top
  from (
    select x.*, pg_catalog.row_number() over (partition by x.shown
             order by x.rank_value, x.moves, x.finished_at, x.user_id) as pos
    from mazer.mazer_daily_ranked_v1(p_day) x
  ) r;

  if v_user_id is not null then
    select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = p_day;
    select p.username, p.leaderboard_hidden into v_profile from mazer.mazer_profiles p where p.user_id = v_user_id;
    select r.rank_value into v_rank from mazer.mazer_daily_ranked_v1(p_day) r where r.user_id = v_user_id;
    v_self := pg_catalog.jsonb_build_object(
      'status', coalesce(v_row.status, 'none'),
      'rank', v_rank,
      'serverMs', case when v_row.status = 'finished' then v_row.server_ms end,
      'moves', case when v_row.status = 'finished' then v_row.moves end,
      'hasUsername', coalesce(v_profile.username is not null, false),
      -- false for a ranked try stored while the account had no username (or was hidden): it never ranks.
      'rankEligible', case when v_row.status = 'finished' then v_row.rank_eligible end,
      'triesUsed', coalesce(v_row.current_try, 0)
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'day', p_day::text,
    'final', pg_catalog.now() >= (p_day::timestamp at time zone 'UTC') + c_final_after,
    -- true once every finisher of the day is frozen (the settle runs in batches, see mazer_daily_state_v1).
    'settled', pg_catalog.now() >= (p_day::timestamp at time zone 'UTC') + c_final_after
      and not exists (select 1 from mazer.mazer_daily_attempts u
                      where u.day = p_day and u.status = 'finished' and not u.rank_settled),
    'finishers', v_count,
    'top', v_top,
    'self', v_self
  );
end;
$$;

-- 7. State + settle (authenticated) ----------------------------------------------------------------------------------

create function mazer.mazer_daily_state_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  -- Work cap per call (README, "Concurrency and cost"): the whole RPC is ONE statement under the caller's
  -- statement_timeout (PostgREST; authenticator 8s read live 2026-11-26), and a function-level statement_timeout cannot
  -- extend a running statement. So each call freezes at most c_settle_max_rows rows (about 0.3 ms each) and starts no
  -- new day after c_settle_max_ms; the next call by any finisher of that day continues where this one stopped.
  c_settle_max_rows constant integer := 2000;
  c_settle_max_ms constant integer := 1500;
  c_settle_lag constant interval := interval '3 hours 10 minutes';
  c_window constant interval := interval '3 hours';
  c_retry_cost_coins constant integer := 5;
  c_max_paid_retries constant integer := 3;
  -- Rank coins by band (DECIDED 2026-12-19, Zac: the proposed defaults): rank <= c_rank_band_upto[i] pays
  -- c_rank_band_coins[i] (first band that fits; past the last band 0): 1st 50, 2nd-3rd 30, 4th-10th 20, 11th-100th 10.
  -- The band is read from the (shared) rank, so every player of a tie gets the same coins: two tied 1st both get 50,
  -- the next is 3rd (30); a tie at 100th pays every player of it.
  c_rank_band_upto constant integer[] := array[1, 3, 10, 100];
  c_rank_band_coins constant integer[] := array[50, 30, 20, 10];
  -- Advisory lock space for the per-day settle ('MZDY'); the second key is the day number since 2000-01-01.
  c_settle_lock_space constant integer := 1297761369;
  v_user_id uuid := (select auth.uid());
  v_today date := mazer.mazer_daily_today_v1();
  v_final_through date := pg_catalog.timezone('UTC', pg_catalog.now() - c_settle_lag)::date - 1;
  v_t0 timestamptz := pg_catalog.clock_timestamp();
  v_budget integer := c_settle_max_rows;
  v_done integer;
  v_n integer;
  v_day date;
  v_ranked record;
  v_coins integer;
  v_row mazer.mazer_daily_attempts;
  v_try mazer.mazer_daily_tries;
  v_yesterday mazer.mazer_daily_attempts;
  v_streak integer;
  v_total bigint;
  v_spent bigint;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_daily_state_v1 account mismatch' using errcode = '28000';
  end if;

  -- Freeze the closed days this account finished, in batches. Rows are frozen in rank order (ranked rows first, then
  -- every other finisher of the day with no rank and 0 rank coins), so a day that is part frozen ranks the rest after
  -- its highest frozen rank (mazer_daily_ranked_v1) and no rank is ever given twice or moved, even when an account is
  -- hidden between two batches. Many clients open the app around 03:10 UTC and settle the same day: the per-day
  -- advisory lock makes them queue (each one freezes the next batch, or finds the day done) instead of updating the
  -- same rows in parallel, which could deadlock (40P01) or time out on row locks (55P03). The lock is released at the
  -- end of this call. A waiter that hits lock_timeout (1 s) skips the day instead of failing; so does a batch that
  -- waits past 1 s on a row lock (a record retry holding a row): its updates are undone with its subtransaction and the
  -- next call retries. This account's rank coins show on the call that froze its row.
  for v_day in
    select a.day from mazer.mazer_daily_attempts a
    where a.user_id = v_user_id and a.status = 'finished' and not a.rank_settled and a.day <= v_final_through
    order by a.day
  loop
    exit when v_budget <= 0 or pg_catalog.clock_timestamp() - v_t0 > c_settle_max_ms * interval '1 millisecond';
    begin
      perform pg_catalog.pg_advisory_xact_lock(c_settle_lock_space, v_day - date '2000-01-01');
    exception when lock_not_available then
      continue;
    end;
    -- Sessions that held the lock before us may have frozen the whole day: then nothing is left to do.
    continue when not exists (
      select 1 from mazer.mazer_daily_attempts a
      where a.day = v_day and a.status = 'finished' and not a.rank_settled
    );
    begin
      v_done := 0;
      -- Ranked rows, one primary-key update each. Deliberately no update-join: a day's rows are new to the planner's
      -- statistics, so a join of the day's rows with the ranking was planned as a nested loop and took 12.6 s for 6000
      -- finishers on the scratch PG 17 (README, "Concurrency and cost"); this loop stays linear whatever the statistics.
      for v_ranked in
        select r.user_id, r.rank_value from mazer.mazer_daily_ranked_v1(v_day) r
        where not r.frozen
        -- Tied rows share rank_value; a tie group the cap splits is finished by the next batch at the SAME rank
        -- (mazer_daily_ranked_v1 gives the rest of the group the last frozen rank), and pays the same band.
        order by r.rank_value, r.moves, r.finished_at, r.user_id
        limit v_budget
      loop
        v_coins := 0;
        for i in 1 .. pg_catalog.array_length(c_rank_band_upto, 1) loop
          if v_ranked.rank_value <= c_rank_band_upto[i] then
            v_coins := c_rank_band_coins[i];
            exit;
          end if;
        end loop;
        update mazer.mazer_daily_attempts a set rank_final = v_ranked.rank_value, coins_rank = v_coins, rank_settled = true
        where a.user_id = v_ranked.user_id and a.day = v_day and a.status = 'finished' and not a.rank_settled;
        v_done := v_done + 1;
      end loop;
      -- Fewer ranked rows than the budget: the ranked part of the day is done, freeze the unranked rest (capped too).
      if v_done < v_budget then
        update mazer.mazer_daily_attempts a set rank_final = null, coins_rank = 0, rank_settled = true
        where a.day = v_day and a.status = 'finished' and not a.rank_settled
          and a.user_id in (
            select u.user_id from mazer.mazer_daily_attempts u
            where u.day = v_day and u.status = 'finished' and not u.rank_settled
            limit v_budget - v_done
          );
        get diagnostics v_n = row_count;
        v_done := v_done + v_n;
      end if;
      v_budget := v_budget - v_done;
    exception when lock_not_available then
      null;
    end;
  end loop;

  select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = v_today;
  select t.* into v_try from mazer.mazer_daily_tries t
  where t.user_id = v_user_id and t.day = v_today and t.try_no = v_row.current_try;
  select a.* into v_yesterday from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = v_today - 1;
  -- The streak shown today: today's finish counts it; a rejected day with no retry left breaks it (0); a rejected
  -- try with retries left is not final, so (like no try yet) yesterday's finish keeps it alive, and so does
  -- yesterday's try still inside its 3 h window (it can still finish after midnight).
  if v_row.status = 'finished' then
    v_streak := v_row.streak;
  elsif v_row.status = 'rejected' and v_row.current_try >= 1 + c_max_paid_retries then
    v_streak := 0;
  elsif v_yesterday.status = 'finished' then
    v_streak := v_yesterday.streak;
  elsif v_yesterday.status = 'started' and pg_catalog.now() <= v_yesterday.started_at + c_window then
    select a.streak into v_streak from mazer.mazer_daily_attempts a
    where a.user_id = v_user_id and a.day = v_today - 2 and a.status = 'finished';
  end if;
  select coalesce(sum(a.coins_finish + a.coins_streak + a.coins_rank), 0) into v_total
  from mazer.mazer_daily_attempts a where a.user_id = v_user_id;
  select coalesce(sum(x.amount), 0) into v_spent
  from mazer.mazer_coin_spends x where x.user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'today', v_today::text,
    'todayStatus', coalesce(v_row.status, 'none'),
    'todayServerMs', case when v_row.status = 'finished' then v_row.server_ms end,
    'todayMoves', case when v_row.status = 'finished' then v_row.moves end,
    'todayRejectReason', v_row.reject_reason,
    'todayTryNo', v_row.current_try,
    'todayTryStatus', coalesce(v_try.status, 'none'),
    'triesUsed', coalesce(v_row.current_try, 0),
    'retriesLeft', case when v_row.current_try is null then c_max_paid_retries
                        else greatest(0, 1 + c_max_paid_retries - v_row.current_try) end,
    'retryCost', c_retry_cost_coins,
    'streak', coalesce(v_streak, 0),
    'coinsTotal', v_total,
    'coinsSpent', v_spent,
    'spendable', mazer.mazer_coin_spendable_v1(v_user_id),
    'serverNow', pg_catalog.now()
  );
end;
$$;

-- 8. Grants ----------------------------------------------------------------------------------------------------------

revoke all on function mazer.mazer_daily_start_v1(uuid, date, integer) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_start_v1(uuid, date, integer) to authenticated;
revoke all on function mazer.mazer_daily_retry_v1(uuid, date, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_retry_v1(uuid, date, integer, uuid) to authenticated;
revoke all on function mazer.mazer_daily_replay_context_v1(uuid, date) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_replay_context_v1(uuid, date) to service_role;
revoke all on function mazer.mazer_daily_record_v1(uuid, date, integer, text, text, integer, boolean, text, text)
  from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_record_v1(uuid, date, integer, text, text, integer, boolean, text, text) to service_role;
revoke all on function mazer.mazer_daily_leaderboard_v1(date) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_leaderboard_v1(date) to anon, authenticated;
revoke all on function mazer.mazer_daily_state_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_state_v1(uuid) to authenticated;

comment on function mazer.mazer_daily_start_v1(uuid, date, integer) is
  'Daily maze: start (or return) the caller''s current try for today (try 1 is free); hands out the day salt. Never resets the clock.';
comment on function mazer.mazer_daily_retry_v1(uuid, date, integer, uuid) is
  'Daily maze: buy the next try (5 coins, max 3 a day) in one transaction under the account spend lock; idempotent on p_request_id.';
comment on function mazer.mazer_daily_replay_context_v1(uuid, date) is
  'Daily maze, service_role only: salt + current-try state for the replay Edge Function.';
comment on function mazer.mazer_daily_record_v1(uuid, date, integer, text, text, integer, boolean, text, text) is
  'Daily maze, service_role only: store the Edge Function replay verdict of one try; server clock ranks; the best finished try ranks; idempotent per try.';
comment on function mazer.mazer_daily_leaderboard_v1(date) is
  'Daily maze public board: top 100 by server time, moves, finish; masked names; caller''s own row and rank.';
comment on function mazer.mazer_daily_state_v1(uuid) is
  'Daily maze: freeze final ranks of closed days (capped batch per call), then return today''s status, tries, streak, the daily coin total and the spendable balance.';

-- 9. Postcondition ---------------------------------------------------------------------------------------------------

do $postcondition$
declare
  v_table text;
  v_fn text;
begin
  foreach v_table in array array['mazer.mazer_daily_salts', 'mazer.mazer_daily_attempts', 'mazer.mazer_daily_tries',
                                 'mazer.mazer_coin_spends', 'mazer.mazer_daily_bad_words'] loop
    if has_table_privilege('anon', v_table, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', v_table, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('service_role', v_table, 'insert,update,delete,truncate,references,trigger') then
      raise exception 'MAZER_DAILY_POSTCONDITION_TABLE_PRIVILEGE %', v_table;
    end if;
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_table::regclass)
       or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = v_table::regclass) then
      raise exception 'MAZER_DAILY_POSTCONDITION_RLS %', v_table;
    end if;
  end loop;
  if has_table_privilege('service_role', 'mazer.mazer_daily_salts', 'select') then
    raise exception 'MAZER_DAILY_POSTCONDITION_SALT_READABLE';
  end if;
  foreach v_fn in array array['mazer.mazer_daily_today_v1()', 'mazer.mazer_daily_public_name_v1(uuid,text)',
                              'mazer.mazer_coin_spendable_v1(uuid)',
                              'mazer.mazer_daily_ranked_v1(date)', 'mazer.mazer_daily_outcome_v1(uuid,date,integer)'] loop
    if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_DAILY_POSTCONDITION_HELPER_EXECUTE %', v_fn;
    end if;
  end loop;
  if not has_function_privilege('authenticated', 'mazer.mazer_daily_start_v1(uuid,date,integer)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_start_v1(uuid,date,integer)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_daily_retry_v1(uuid,date,integer,uuid)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_retry_v1(uuid,date,integer,uuid)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_daily_retry_v1(uuid,date,integer,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_daily_state_v1(uuid)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_state_v1(uuid)', 'execute')
     or not has_function_privilege('anon', 'mazer.mazer_daily_leaderboard_v1(date)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_daily_leaderboard_v1(date)', 'execute') then
    raise exception 'MAZER_DAILY_POSTCONDITION_CLIENT_EXECUTE';
  end if;
  if has_function_privilege('authenticated', 'mazer.mazer_daily_record_v1(uuid,date,integer,text,text,integer,boolean,text,text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_record_v1(uuid,date,integer,text,text,integer,boolean,text,text)', 'execute')
     or not has_function_privilege('service_role', 'mazer.mazer_daily_record_v1(uuid,date,integer,text,text,integer,boolean,text,text)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute')
     or not has_function_privilege('service_role', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute') then
    raise exception 'MAZER_DAILY_POSTCONDITION_SERVICE_EXECUTE';
  end if;
end;
$postcondition$;

commit;
