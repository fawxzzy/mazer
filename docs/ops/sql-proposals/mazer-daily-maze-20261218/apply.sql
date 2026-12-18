-- Daily maze: one shared maze per UTC day, first try scored by the SERVER clock (MAZER-CHAL-001). PROPOSED, NOT APPLIED.
-- Draft of 2026-12-18. Nothing here has run against production; the apply needs Zac's box on this file's sha256.
--
-- New objects only. Nothing existing is altered, no live function body is replaced, so no md5 guard is needed
-- (mazer_profiles, the leaderboard functions, the coin/seen sync and the progression writers are untouched).
--
--   1. mazer.mazer_daily_salts       one random 16-hex salt per UTC day, made by the first start of that day. The maze
--                                    depends on it (dailyMazeCore buildDailyMaze(dateKey, salt)), so nobody can build
--                                    or pre-solve the day's maze before the day's first try has started.
--   2. mazer.mazer_daily_attempts    ONE row per account per day = the scored first try. Times are the server's own
--                                    start-to-finish clock (started_at -> finished_at); the client time is kept only
--                                    for support reads and never ranks anything.
--   3. mazer.mazer_daily_bad_words   EMPTY. The list is Zac's pick. A public name that contains a listed word (after
--                                    lower-casing, dropping everything but a-z0-9 and mapping 0 1 3 4 5 7 to o i e a s t)
--                                    is shown as "Player xxxx" (4 hex of md5(user id)), never the username.
--   4. mazer_daily_start_v1          (authenticated) starts the caller's scored try for today, or returns the existing
--                                    one. A second start never resets the clock.
--   5. mazer_daily_replay_context_v1 (service_role) the salt and attempt state the Edge Function needs for its replay.
--   6. mazer_daily_record_v1         (service_role) writes the verdict of the Edge Function's replay. Clients can NOT call
--                                    it, so a client cannot claim a finish the server did not replay.
--   7. mazer_daily_leaderboard_v1    (anon, authenticated) the day's top 100 + the caller's own row and rank.
--   8. mazer_daily_state_v1          (authenticated) settles final ranks of closed days (rank coins), then returns
--                                    today's status, the current streak and the account's daily coin total.
--
-- Clock and windows (UTC): a try may only START on its own day; it must FINISH within 3 hours of its start (later =
-- rejected 'late'); a day's ranking is final 3 h 10 min after it ends, and only then are rank coins settled. A time
-- faster than 40 ms per move is rejected 'time-implausible' (same floor as dailyMazeCore isPlausibleDailyTime).
--
-- Coins (PROPOSED DEFAULTS, Zac's pick): every verified finish 10; streak bonus 2 per consecutive extra day, max 10;
-- final rank bonus 1st 50, 2nd-3rd 30, 4th-10th 20, 11th-100th 10. They live in these rows (coins_finish, coins_streak,
-- coins_rank), NOT in the live coin ledger (mazer_coin_* only accepts amount 1 per level id); the client adds
-- mazer_daily_state_v1 coins_total to its balance (PR 3).
--
-- Ranking population = finished tries of accounts with a username and not leaderboard_hidden (same rule as
-- mazer_leaderboard_page). Order: server_ms, moves, finished_at, user_id. Ranks of a day are frozen for EVERY finisher
-- of that day in one statement the first time any player settles it, so later username changes cannot move them.
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy. All paths are the
-- SECURITY DEFINER functions (search_path '', lock_timeout 3s). Authenticated functions take the user id from auth.uid()
-- only and refuse a mismatched p_expected_user_id (28000, same contract as the coin/seen and Mail sync). The two
-- service_role functions take an explicit user id: the Edge Function got it from the verified JWT.
--
-- Privacy: no PII. Stored: user id, day, times, move count, the move list (U/D/L/R, max 5000 chars, kept as the replay
-- evidence for support), the fingerprint of the maze. No IP, device id, user agent or email. The leaderboard shows the
-- public username (or the masked label), time and moves only.
--
-- Locks: the foreign key takes SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT, the same as the Mail and
-- coin/seen applies; lock_timeout 3s bounds the wait and a blocked apply fails and changes nothing.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_DAILY_PREIMAGE_MISSING_AUTH_USERS';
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
  -- New objects only: never adopt an existing table or function of these names (any shape), never re-run.
  if to_regclass('mazer.mazer_daily_salts') is not null
     or to_regclass('mazer.mazer_daily_attempts') is not null
     or to_regclass('mazer.mazer_daily_bad_words') is not null then
    raise exception 'MAZER_DAILY_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname like 'mazer\_daily\_%'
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
  constraint mazer_daily_attempts_pkey primary key (user_id, day),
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
  constraint mazer_daily_attempts_rank_check check (rank_final is null or rank_final >= 1)
);

create index mazer_daily_attempts_rank_idx
  on mazer.mazer_daily_attempts (day, server_ms, moves, finished_at, user_id)
  where status = 'finished';

comment on table mazer.mazer_daily_attempts is
  'Daily maze (MAZER-CHAL-001): the scored first try of each account per UTC day. Written only by the mazer_daily_* functions.';
comment on column mazer.mazer_daily_attempts.server_ms is
  'finished_at - started_at in ms, by the database clock. The ONLY ranked time.';
comment on column mazer.mazer_daily_attempts.client_ms is
  'Time the client showed the player; support reads only, never ranked.';
comment on column mazer.mazer_daily_attempts.rank_settled is
  'True once the day''s final ranks were frozen (rank_final, coins_rank); set for every finisher of the day at once.';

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
revoke all on table mazer.mazer_daily_bad_words from public, anon, authenticated, service_role;
grant select on table mazer.mazer_daily_attempts to service_role;
grant select on table mazer.mazer_daily_bad_words to service_role;
alter table mazer.mazer_daily_salts enable row level security;
alter table mazer.mazer_daily_attempts enable row level security;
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
    when exists (
      select 1 from mazer.mazer_daily_bad_words w, normalised n
      where pg_catalog.strpos(n.name, w.word) > 0
         or pg_catalog.strpos(pg_catalog.regexp_replace(pg_catalog.lower(p_username), '[^a-z0-9]', '', 'g'), w.word) > 0
    ) then 'Player ' || pg_catalog.left(pg_catalog.md5(p_user_id::text), 4)
    else p_username
  end
$$;

-- Final order of one day's ranking population (finished, has a username, not hidden).
create function mazer.mazer_daily_ranked_v1(p_day date)
returns table (user_id uuid, username text, server_ms integer, moves integer, finished_at timestamptz, rank_value integer)
language sql
stable
set search_path = ''
as $$
  select a.user_id, p.username, a.server_ms, a.moves, a.finished_at,
         (pg_catalog.row_number() over (order by a.server_ms, a.moves, a.finished_at, a.user_id))::integer
  from mazer.mazer_daily_attempts a
  join mazer.mazer_profiles p on p.user_id = a.user_id
  where a.day = p_day
    and a.status = 'finished'
    and p.username is not null
    and not p.leaderboard_hidden
$$;

revoke all on function mazer.mazer_daily_today_v1() from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_daily_public_name_v1(uuid, text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_daily_ranked_v1(date) from public, anon, authenticated, service_role;

-- 3. Start (authenticated) -------------------------------------------------------------------------------------------

create function mazer.mazer_daily_start_v1(p_expected_user_id uuid, p_day date, p_maze_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_version constant integer := 1;
  c_window constant interval := interval '3 hours';
  v_user_id uuid := (select auth.uid());
  v_today date := mazer.mazer_daily_today_v1();
  v_created boolean := false;
  v_salt text;
  v_row mazer.mazer_daily_attempts;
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

  select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = v_today;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'firstTry', v_created,
    'day', v_today::text,
    'mazeVersion', v_row.maze_version,
    'salt', v_salt,
    'status', v_row.status,
    'startedAt', v_row.started_at,
    'deadline', v_row.started_at + c_window,
    'serverNow', pg_catalog.now()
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
  v_salt text;
begin
  if p_user_id is null or p_day is null then
    raise exception 'MAZER_DAILY_BAD_ARGUMENT' using errcode = '22023';
  end if;
  select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = p_user_id and a.day = p_day;
  if not found then
    return pg_catalog.jsonb_build_object('found', false);
  end if;
  select s.salt into v_salt from mazer.mazer_daily_salts s where s.day = p_day;
  return pg_catalog.jsonb_build_object(
    'found', true,
    'status', v_row.status,
    'mazeVersion', v_row.maze_version,
    'salt', v_salt,
    'startedAt', v_row.started_at
  );
end;
$$;

-- 5. Record the replay verdict (service_role ONLY) -------------------------------------------------------------------

create function mazer.mazer_daily_record_v1(
  p_user_id uuid,
  p_day date,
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
  c_max_moves constant integer := 5000;
  c_coins_finish constant integer := 10;
  c_coins_streak_step constant integer := 2;
  c_coins_streak_max constant integer := 10;
  v_now timestamptz := pg_catalog.now();
  v_row mazer.mazer_daily_attempts;
  v_server_ms integer;
  v_moves integer;
  v_reason text;
  v_prev_streak integer;
  v_streak integer;
begin
  if p_user_id is null or p_day is null or p_verdict is null or p_verdict not in ('verified', 'rejected') then
    raise exception 'MAZER_DAILY_BAD_ARGUMENT' using errcode = '22023';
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

  select a.* into v_row from mazer.mazer_daily_attempts a
  where a.user_id = p_user_id and a.day = p_day
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'no-attempt');
  end if;

  if v_row.status = 'started' then
    v_server_ms := least(
      (extract(epoch from (v_now - v_row.started_at)) * 1000)::bigint, 2147483647
    )::integer;
    if p_verdict = 'rejected' then
      v_reason := p_reject_reason;
    elsif v_now > v_row.started_at + c_window then
      v_reason := 'late';
    elsif v_server_ms < pg_catalog.length(p_move_list) * c_min_ms_per_move then
      v_reason := 'time-implausible';
    end if;

    if v_reason is not null then
      update mazer.mazer_daily_attempts a set
        status = 'rejected', finished_at = v_now, server_ms = v_server_ms, client_ms = p_client_ms,
        maze_fingerprint = p_maze_fingerprint, reject_reason = v_reason
      where a.user_id = p_user_id and a.day = p_day;
    else
      v_moves := pg_catalog.length(p_move_list);
      select a.streak into v_prev_streak from mazer.mazer_daily_attempts a
      where a.user_id = p_user_id and a.day = p_day - 1 and a.status = 'finished';
      v_streak := coalesce(v_prev_streak, 0) + 1;
      update mazer.mazer_daily_attempts a set
        status = 'finished', finished_at = v_now, server_ms = v_server_ms, client_ms = p_client_ms,
        moves = v_moves, move_list = p_move_list, maze_fingerprint = p_maze_fingerprint, switch_lit = p_switch_lit,
        streak = v_streak, coins_finish = c_coins_finish,
        coins_streak = least(c_coins_streak_max, c_coins_streak_step * (v_streak - 1))
      where a.user_id = p_user_id and a.day = p_day;
    end if;
    select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = p_user_id and a.day = p_day;
  end if;

  -- A second record for the same try (retry after a lost response) answers the stored outcome and writes nothing.
  return pg_catalog.jsonb_build_object(
    'ok', true,
    'status', v_row.status,
    'rejectReason', v_row.reject_reason,
    'serverMs', v_row.server_ms,
    'moves', v_row.moves,
    'switchLit', v_row.switch_lit,
    'streak', v_row.streak,
    'coinsFinish', v_row.coins_finish,
    'coinsStreak', v_row.coins_streak
  );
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

  select pg_catalog.count(*)::integer,
         coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'rank', r.rank_value,
           'name', mazer.mazer_daily_public_name_v1(r.user_id, r.username),
           'serverMs', r.server_ms,
           'moves', r.moves,
           'isSelf', r.user_id = v_user_id
         ) order by r.rank_value) filter (where r.rank_value <= c_top), '[]'::jsonb)
    into v_count, v_top
  from mazer.mazer_daily_ranked_v1(p_day) r;

  if v_user_id is not null then
    select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = p_day;
    select p.username, p.leaderboard_hidden into v_profile from mazer.mazer_profiles p where p.user_id = v_user_id;
    select r.rank_value into v_rank from mazer.mazer_daily_ranked_v1(p_day) r where r.user_id = v_user_id;
    v_self := pg_catalog.jsonb_build_object(
      'status', coalesce(v_row.status, 'none'),
      'rank', v_rank,
      'serverMs', case when v_row.status = 'finished' then v_row.server_ms end,
      'moves', case when v_row.status = 'finished' then v_row.moves end,
      'hasUsername', coalesce(v_profile.username is not null, false)
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'day', p_day::text,
    'final', pg_catalog.now() >= (p_day::timestamp at time zone 'UTC') + c_final_after,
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
set lock_timeout = '3s'
as $$
declare
  c_settle_lag constant interval := interval '3 hours 10 minutes';
  v_user_id uuid := (select auth.uid());
  v_today date := mazer.mazer_daily_today_v1();
  v_final_through date := pg_catalog.timezone('UTC', pg_catalog.now() - c_settle_lag)::date - 1;
  v_day date;
  v_row mazer.mazer_daily_attempts;
  v_streak integer;
  v_total bigint;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_daily_state_v1 account mismatch' using errcode = '28000';
  end if;

  -- Freeze every closed day this account finished: ALL finishers of that day at once, so the order cannot shift later.
  -- Two callers settling the same day both run the update; the second re-checks "not rank_settled" and changes nothing.
  for v_day in
    select a.day from mazer.mazer_daily_attempts a
    where a.user_id = v_user_id and a.status = 'finished' and not a.rank_settled and a.day <= v_final_through
    order by a.day
  loop
    update mazer.mazer_daily_attempts a set
      rank_final = r.rank_value,
      coins_rank = case
        when r.rank_value is null then 0
        when r.rank_value = 1 then 50
        when r.rank_value <= 3 then 30
        when r.rank_value <= 10 then 20
        when r.rank_value <= 100 then 10
        else 0 end,
      rank_settled = true
    from (
      select f.user_id, rk.rank_value
      from mazer.mazer_daily_attempts f
      left join mazer.mazer_daily_ranked_v1(v_day) rk on rk.user_id = f.user_id
      where f.day = v_day and f.status = 'finished'
    ) r
    where a.day = v_day and a.user_id = r.user_id and a.status = 'finished' and not a.rank_settled;
  end loop;

  select a.* into v_row from mazer.mazer_daily_attempts a where a.user_id = v_user_id and a.day = v_today;
  select a.streak into v_streak from mazer.mazer_daily_attempts a
  where a.user_id = v_user_id and a.status = 'finished' and a.day >= v_today - 1
  order by a.day desc limit 1;
  select coalesce(sum(a.coins_finish + a.coins_streak + a.coins_rank), 0) into v_total
  from mazer.mazer_daily_attempts a where a.user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'today', v_today::text,
    'todayStatus', coalesce(v_row.status, 'none'),
    'todayServerMs', case when v_row.status = 'finished' then v_row.server_ms end,
    'todayMoves', case when v_row.status = 'finished' then v_row.moves end,
    'todayRejectReason', v_row.reject_reason,
    'streak', coalesce(v_streak, 0),
    'coinsTotal', v_total,
    'serverNow', pg_catalog.now()
  );
end;
$$;

-- 8. Grants ----------------------------------------------------------------------------------------------------------

revoke all on function mazer.mazer_daily_start_v1(uuid, date, integer) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_start_v1(uuid, date, integer) to authenticated;
revoke all on function mazer.mazer_daily_replay_context_v1(uuid, date) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_replay_context_v1(uuid, date) to service_role;
revoke all on function mazer.mazer_daily_record_v1(uuid, date, text, text, integer, boolean, text, text)
  from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_record_v1(uuid, date, text, text, integer, boolean, text, text) to service_role;
revoke all on function mazer.mazer_daily_leaderboard_v1(date) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_leaderboard_v1(date) to anon, authenticated;
revoke all on function mazer.mazer_daily_state_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_daily_state_v1(uuid) to authenticated;

comment on function mazer.mazer_daily_start_v1(uuid, date, integer) is
  'Daily maze: start (or return) the caller''s scored first try for today; hands out the day salt. Never resets the clock.';
comment on function mazer.mazer_daily_replay_context_v1(uuid, date) is
  'Daily maze, service_role only: salt + attempt state for the replay Edge Function.';
comment on function mazer.mazer_daily_record_v1(uuid, date, text, text, integer, boolean, text, text) is
  'Daily maze, service_role only: store the Edge Function replay verdict; server clock ranks; idempotent per try.';
comment on function mazer.mazer_daily_leaderboard_v1(date) is
  'Daily maze public board: top 100 by server time, moves, finish; masked names; caller''s own row and rank.';
comment on function mazer.mazer_daily_state_v1(uuid) is
  'Daily maze: settle final ranks of closed days, then return today''s status, streak and the daily coin total.';

-- 9. Postcondition ---------------------------------------------------------------------------------------------------

do $postcondition$
declare
  v_table text;
  v_fn text;
begin
  foreach v_table in array array['mazer.mazer_daily_salts', 'mazer.mazer_daily_attempts', 'mazer.mazer_daily_bad_words'] loop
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
                              'mazer.mazer_daily_ranked_v1(date)'] loop
    if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_DAILY_POSTCONDITION_HELPER_EXECUTE %', v_fn;
    end if;
  end loop;
  if not has_function_privilege('authenticated', 'mazer.mazer_daily_start_v1(uuid,date,integer)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_start_v1(uuid,date,integer)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_daily_state_v1(uuid)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_state_v1(uuid)', 'execute')
     or not has_function_privilege('anon', 'mazer.mazer_daily_leaderboard_v1(date)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_daily_leaderboard_v1(date)', 'execute') then
    raise exception 'MAZER_DAILY_POSTCONDITION_CLIENT_EXECUTE';
  end if;
  if has_function_privilege('authenticated', 'mazer.mazer_daily_record_v1(uuid,date,text,text,integer,boolean,text,text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_record_v1(uuid,date,text,text,integer,boolean,text,text)', 'execute')
     or not has_function_privilege('service_role', 'mazer.mazer_daily_record_v1(uuid,date,text,text,integer,boolean,text,text)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute')
     or not has_function_privilege('service_role', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute') then
    raise exception 'MAZER_DAILY_POSTCONDITION_SERVICE_EXECUTE';
  end if;
end;
$postcondition$;

commit;
