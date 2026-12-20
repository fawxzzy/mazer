-- Behaviour + access checks for apply.sql, run by scratch-pg.mjs pair --check after the apply, as the runner role.
-- Every check raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass. The whole file runs in one
-- transaction that is rolled back at the end, so the tables are empty again for the rollback step.
-- now() is constant inside one transaction, so elapsed time is simulated by moving started_at back (runner = owner).
-- Users from seed.sql: A a1, B b2, C c3 (no username), D d4 (hidden), E e5 (bad-word name), F f6.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.uid(p_tail text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p_tail)::uuid $$;
create function pg_temp.as_user(p_tail text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', pg_temp.uid(p_tail)::text, true); end $$;
create function pg_temp.start(p_tail text, p_day date default null, p_version integer default 2) returns jsonb
language plpgsql as $$
begin
  perform pg_temp.as_user(p_tail);
  return mazer.mazer_daily_start_v1(pg_temp.uid(p_tail), coalesce(p_day, mazer.mazer_daily_today_v1()), p_version);
end $$;
create function pg_temp.backdate(p_tail text, p_by interval) returns void language sql as $$
  update mazer.mazer_daily_attempts set started_at = now() - p_by
  where user_id = pg_temp.uid(p_tail) and day = mazer.mazer_daily_today_v1() $$;
create function pg_temp.record(p_tail text, p_moves text, p_verdict text default 'verified', p_reason text default null)
returns jsonb language sql as $$
  select mazer.mazer_daily_record_v1(pg_temp.uid(p_tail), mazer.mazer_daily_today_v1(), '0123456789abcdef', p_moves,
    12345, false, p_verdict, p_reason) $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
create function pg_temp.want(p_cond boolean, p_name text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'CHECK_FAILED %', p_name; end if;
  raise notice 'CHECK_PASS %', p_name;
end $$;

-- 1. Catalog shape and privileges ------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['mazer.mazer_daily_salts', 'mazer.mazer_daily_attempts', 'mazer.mazer_daily_bad_words'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'CHECK_FAILED client role has a privilege on %', t;
    end if;
  end loop;
  if has_table_privilege('service_role', 'mazer.mazer_daily_salts', 'select') then
    raise exception 'CHECK_FAILED service_role can read salts directly';
  end if;
  if has_function_privilege('authenticated', 'mazer.mazer_daily_record_v1(uuid,date,text,text,integer,boolean,text,text)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_daily_replay_context_v1(uuid,date)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_daily_start_v1(uuid,date,integer)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_daily_ranked_v1(date)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_daily_outcome_v1(uuid,date)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_daily_outcome_v1(uuid,date)', 'execute') then
    raise exception 'CHECK_FAILED a client role can execute a server-only function';
  end if;
  perform pg_temp.ok('privileges');
end $$;

-- 2. Start: first try, same row on a second start, shared salt -------------------------------------------------------
do $$
declare r1 jsonb := pg_temp.start('a1'); r2 jsonb; rb jsonb;
begin
  perform pg_temp.want((r1 ->> 'ok')::boolean and (r1 ->> 'firstTry')::boolean and r1 ->> 'status' = 'started'
    and r1 ->> 'salt' ~ '^[0-9a-f]{16}$' and (r1 ->> 'mazeVersion')::int = 2, 'start creates the scored try');
  perform pg_temp.backdate('a1', interval '5 seconds');
  r2 := pg_temp.start('a1');
  perform pg_temp.want(not (r2 ->> 'firstTry')::boolean and r2 ->> 'salt' = r1 ->> 'salt'
    and (r2 ->> 'startedAt')::timestamptz = now() - interval '5 seconds', 'second start never resets the clock');
  rb := pg_temp.start('b2');
  perform pg_temp.want(rb ->> 'salt' = r1 ->> 'salt', 'every player gets the same day salt');
  perform pg_temp.want((select count(*) from mazer.mazer_daily_salts) = 1, 'one salt row per day');
end $$;

-- 3. Wrong day, wrong version, account mismatch write nothing ---------------------------------------------------------
do $$
declare n bigint := (select count(*) from mazer.mazer_daily_attempts); r jsonb;
begin
  r := pg_temp.start('c3', mazer.mazer_daily_today_v1() - 1);
  perform pg_temp.want(r ->> 'reason' = 'wrong-day' and r ->> 'today' = mazer.mazer_daily_today_v1()::text, 'yesterday refused');
  r := pg_temp.start('c3', mazer.mazer_daily_today_v1() + 1);
  perform pg_temp.want(r ->> 'reason' = 'wrong-day', 'tomorrow refused');
  r := pg_temp.start('c3', null, 1);
  perform pg_temp.want(r ->> 'reason' = 'maze-version' and (r ->> 'mazeVersion')::int = 2,
    'the old rules version 1 is refused and the server names version 2');
  r := pg_temp.start('c3', null, 3);
  perform pg_temp.want(r ->> 'reason' = 'maze-version', 'unknown maze version refused');
  begin
    perform pg_temp.as_user('a1');
    perform mazer.mazer_daily_start_v1(pg_temp.uid('b2'), mazer.mazer_daily_today_v1(), 2);
    raise exception 'CHECK_FAILED mismatched account accepted';
  exception when sqlstate '28000' then null;
  end;
  begin
    perform pg_temp.as_user('a1');
    perform mazer.mazer_daily_state_v1(pg_temp.uid('b2'));
    raise exception 'CHECK_FAILED mismatched account accepted by state';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.want((select count(*) from mazer.mazer_daily_attempts) = n, 'refusals write nothing');
end $$;

-- 4. Record: server clock, streak, coins, idempotent retry ------------------------------------------------------------
-- A finished yesterday (streak 1), so today is streak 2.
insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
  move_list, switch_lit, streak, coins_finish, rank_eligible)
values (pg_temp.uid('a1'), mazer.mazer_daily_today_v1() - 1, 1, 'finished', now() - interval '1 day',
  now() - interval '1 day' + interval '1 minute', 60000, 10, 'UUUUURRRRR', false, 1, 10, true);
do $$
declare r jsonb; again jsonb;
begin
  perform pg_temp.backdate('a1', interval '30 seconds');
  r := pg_temp.record('a1', 'RRRRRDDDDDRRRRR');
  perform pg_temp.want(r ->> 'status' = 'finished' and (r ->> 'serverMs')::int = 30000 and (r ->> 'moves')::int = 15,
    'verified finish ranks on the server clock (client said 12345 ms)');
  perform pg_temp.want((r ->> 'streak')::int = 2 and (r ->> 'coinsFinish')::int = 10 and (r ->> 'coinsStreak')::int = 2,
    'streak 2 pays finish 10 + streak 2');
  again := pg_temp.record('a1', null, 'rejected', 'blocked');
  perform pg_temp.want(again = r, 'a second record answers the stored outcome and writes nothing');
end $$;

do $$
declare r jsonb;
begin
  perform pg_temp.backdate('b2', interval '20 seconds');
  r := pg_temp.record('b2', 'RRRRRDDDDD');
  perform pg_temp.want(r ->> 'status' = 'finished' and (r ->> 'streak')::int = 1 and (r ->> 'coinsStreak')::int = 0,
    'first-day finish: streak 1, no streak coins');
  -- Late: started more than 3 h ago.
  perform pg_temp.start('f6');
  perform pg_temp.backdate('f6', interval '3 hours 1 second');
  r := pg_temp.record('f6', 'RRRR');
  perform pg_temp.want(r ->> 'status' = 'rejected' and r ->> 'rejectReason' = 'late', 'finish after 3 h is rejected late');
end $$;

-- Implausible time, a replay rejection, no username, hidden account, bad-word name, unknown attempt.
insert into auth.users (id, email_confirmed_at, created_at) values
  (pg_temp.uid('07'), now() - interval '30 days', now() - interval '30 days'),
  (pg_temp.uid('08'), now() - interval '30 days', now() - interval '30 days'),
  (pg_temp.uid('09'), now() - interval '30 days', now() - interval '30 days');
insert into mazer.mazer_profiles (user_id, username) values (pg_temp.uid('07'), 'Golf'), (pg_temp.uid('08'), 'Hotel');
insert into mazer.mazer_daily_bad_words (word) values ('badword');
do $$
declare r jsonb;
begin
  -- Near-floor review flag (decision a, option 3): 20 moves in about 1 s = about 50 ms/move, over the 40 ms reject floor
  -- and under the 60 ms review line. 09 has no profile row, so it never ranks and the boards below are untouched.
  perform pg_temp.start('09');
  perform pg_temp.backdate('09', interval '1 second');
  r := pg_temp.record('09', repeat('R', 20));
  perform pg_temp.want(r ->> 'status' = 'finished'
    and (select review_flag from mazer.mazer_daily_attempts where user_id = pg_temp.uid('09')
         and day = mazer.mazer_daily_today_v1()) = 'near-floor'
    and position('near-floor' in r::text) = 0 and position('review' in lower(r::text)) = 0,
    'near-floor finish: accepted, flagged near-floor for support, flag never in the answer');
  perform pg_temp.want((select review_flag is null from mazer.mazer_daily_attempts where user_id = pg_temp.uid('a1')
    and day = mazer.mazer_daily_today_v1()), 'a normal-speed finish carries no review flag');
  perform pg_temp.start('07');
  perform pg_temp.backdate('07', interval '1 second');
  r := pg_temp.record('07', repeat('R', 26));
  perform pg_temp.want(r ->> 'rejectReason' = 'time-implausible', '26 moves in 1 s (< 40 ms/move) rejected');
  perform pg_temp.start('08');
  r := pg_temp.record('08', null, 'rejected', 'blocked');
  perform pg_temp.want(r ->> 'status' = 'rejected' and r ->> 'rejectReason' = 'blocked', 'replay verdict rejected is stored');
  perform pg_temp.start('c3'); perform pg_temp.backdate('c3', interval '10 seconds'); perform pg_temp.record('c3', 'RRRR');
  perform pg_temp.start('d4'); perform pg_temp.backdate('d4', interval '5 seconds'); perform pg_temp.record('d4', 'RRRR');
  perform pg_temp.start('e5'); perform pg_temp.backdate('e5', interval '40 seconds'); perform pg_temp.record('e5', 'RRRR');
  r := mazer.mazer_daily_record_v1(pg_temp.uid('07'), mazer.mazer_daily_today_v1() - 5, '0123456789abcdef', 'RR', 1,
    false, 'verified', null);
  perform pg_temp.want(r ->> 'reason' = 'no-attempt', 'record without a start is refused');
  begin
    perform pg_temp.record('b2', 'RRXR');
    raise exception 'CHECK_FAILED bad move code accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform pg_temp.record('b2', repeat('R', 5001));
    raise exception 'CHECK_FAILED oversized move list accepted';
  exception when sqlstate '22023' then null;
  end;
  perform pg_temp.ok('rejections');
end $$;

-- 5. Leaderboard: order, population, masking, self row ---------------------------------------------------------------
do $$
declare lb jsonb; self_lb jsonb; masked text := 'Player ' || left(md5(pg_temp.uid('e5')::text), 4);
begin
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want((lb ->> 'finishers')::int = 3, 'population = finished + username + not hidden (B, A, E)');
  perform pg_temp.want(lb -> 'top' -> 0 ->> 'name' = 'Bravo' and lb -> 'top' -> 1 ->> 'name' = 'Alpha'
    and lb -> 'top' -> 2 ->> 'name' = masked, 'order by server time; bad-word name masked');
  perform pg_temp.want(lb -> 'self' = 'null'::jsonb and not (lb ->> 'final')::boolean, 'anon has no self row; today not final');
  perform pg_temp.want(position('B4d' in lb::text) = 0 and position('a1' in lb::text) = 0, 'no raw bad name, no user id');
  perform pg_temp.as_user('a1');
  self_lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want((self_lb -> 'self' ->> 'rank')::int = 2 and (self_lb -> 'top' -> 1 ->> 'isSelf')::boolean,
    'caller sees own rank and row');
  perform pg_temp.as_user('c3');
  self_lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want(self_lb -> 'self' ->> 'status' = 'finished' and self_lb -> 'self' -> 'rank' = 'null'::jsonb
    and not (self_lb -> 'self' ->> 'hasUsername')::boolean, 'no username: finished, unranked, prompt flag');
  perform pg_temp.as_user('d4');
  self_lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want(self_lb -> 'self' -> 'rank' = 'null'::jsonb and (self_lb -> 'self' ->> 'hasUsername')::boolean,
    'hidden account: unranked, no username prompt');
  perform pg_temp.as_user('a1');
  self_lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want((self_lb -> 'self' ->> 'rankEligible')::boolean, 'a finish stored with a username is rank-eligible');
  -- Eligibility is fixed when the finish is stored: C adds a username AFTER finishing. C stays unranked and nobody moves.
  update mazer.mazer_profiles set username = 'Charlie' where user_id = pg_temp.uid('c3');
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want((lb ->> 'finishers')::int = 3 and lb -> 'top' -> 0 ->> 'name' = 'Bravo'
    and lb -> 'top' -> 1 ->> 'name' = 'Alpha' and position('Charlie' in lb::text) = 0,
    'username added after the finish: population and order unchanged');
  perform pg_temp.as_user('c3');
  self_lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want(self_lb -> 'self' -> 'rank' = 'null'::jsonb and (self_lb -> 'self' ->> 'hasUsername')::boolean
    and not (self_lb -> 'self' ->> 'rankEligible')::boolean, 'late username: still unranked, rankEligible false');
  -- A rename changes only the shown name; the rank stays.
  update mazer.mazer_profiles set username = 'Alpha2' where user_id = pg_temp.uid('a1');
  lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want(lb -> 'top' -> 1 ->> 'name' = 'Alpha2' and (lb -> 'top' -> 1 ->> 'rank')::int = 2, 'rename keeps the rank');
  update mazer.mazer_profiles set username = 'Alpha' where user_id = pg_temp.uid('a1');
  -- Hiding an account later (owner action) removes it from a day that is not settled yet.
  update mazer.mazer_profiles set leaderboard_hidden = true where user_id = pg_temp.uid('b2');
  lb := mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1());
  perform pg_temp.want((lb ->> 'finishers')::int = 2 and lb -> 'top' -> 0 ->> 'name' = 'Alpha', 'hidden later: off the unsettled day');
  update mazer.mazer_profiles set leaderboard_hidden = false where user_id = pg_temp.uid('b2');
  perform pg_temp.want(mazer.mazer_daily_public_name_v1(pg_temp.uid('c3'), null)
    = 'Player ' || left(md5(pg_temp.uid('c3')::text), 4), 'a missing name shows the masked label, never null');
  begin
    perform mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1() + 1);
    raise exception 'CHECK_FAILED future day accepted';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- 6. Settle: a closed day with 120 finishers, top-100 cap, rank coins, idempotent ------------------------------------
insert into auth.users (id, email_confirmed_at, created_at) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, now() - interval '30 days', now() - interval '30 days' from generate_series(1, 120) g;
insert into mazer.mazer_profiles (user_id, username)
  select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'P' || g from generate_series(1, 120) g;
insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
  move_list, switch_lit, streak, coins_finish, rank_eligible)
select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, mazer.mazer_daily_today_v1() - 2, 1, 'finished',
  now() - interval '2 days', now() - interval '2 days' + interval '2 minutes', 100000 + g * 10, 10, 'UUUUURRRRR', false, 1, 10, true
from generate_series(1, 120) g
union all
select pg_temp.uid('a1'), mazer.mazer_daily_today_v1() - 2, 1, 'finished', now() - interval '2 days',
  now() - interval '2 days' + interval '1 minute', 50000, 10, 'UUUUURRRRR', false, 1, 10, true;
do $$
declare lb jsonb; st jsonb; st2 jsonb; d date := mazer.mazer_daily_today_v1() - 2;
  -- Yesterday is final from 03:10 UTC on; then A (its only ranked finisher) also gets yesterday's rank-1 bonus.
  y_final boolean := timezone('UTC', now() - interval '3 hours 10 minutes')::date - 1 >= mazer.mazer_daily_today_v1() - 1;
  want_total int := 82 + case when y_final then 50 else 0 end;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(d);
  perform pg_temp.want((lb ->> 'finishers')::int = 121 and jsonb_array_length(lb -> 'top') = 100
    and (lb ->> 'final')::boolean, 'closed day: 121 finishers, top capped at 100, final');
  perform pg_temp.as_user('a1');
  st := mazer.mazer_daily_state_v1(pg_temp.uid('a1'));
  -- today 10 + 2, yesterday 10 (+ 50 once final), two days ago 10 + rank-1 bonus 50.
  perform pg_temp.want((st ->> 'coinsTotal')::int = want_total and (st ->> 'streak')::int = 2 and st ->> 'todayStatus' = 'finished',
    'state: rank-1 bonus 50 settled, coins total 82 (132 after 03:10 UTC), streak 2');
  perform pg_temp.want((select count(*) from mazer.mazer_daily_attempts where day = d and rank_settled) = 121,
    'one settle freezes every finisher of the day');
  perform pg_temp.want(
    (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 2) = 30
    and (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 3) = 30
    and (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 4) = 20
    and (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 10) = 20
    and (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 11) = 10
    and (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 100) = 10
    and (select coins_rank from mazer.mazer_daily_attempts where day = d and rank_final = 101) = 0,
    'rank bonus table 50/30/20/10/0');
  perform pg_temp.want((select count(*) from mazer.mazer_daily_attempts where day = mazer.mazer_daily_today_v1()
    and rank_settled) = 0, 'today is never settled');
  st2 := mazer.mazer_daily_state_v1(pg_temp.uid('a1'));
  perform pg_temp.want(st2 ->> 'coinsTotal' = st ->> 'coinsTotal', 'settle is idempotent');
end $$;

-- 6a. Frozen ranks: a hide AFTER the settle never shifts the shown ranks away from the paid ones ---------------------
do $$
declare d date := mazer.mazer_daily_today_v1() - 2; lb jsonb; self_lb jsonb;
  p1 uuid := ('00000000-0000-0000-0001-' || lpad('1', 12, '0'))::uuid;
begin
  perform pg_temp.want((select rank_final = 2 and coins_rank = 30 from mazer.mazer_daily_attempts
    where user_id = p1 and day = d), 'P1 frozen at rank 2, paid 30');
  update mazer.mazer_profiles set leaderboard_hidden = true where user_id = p1;
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(d);
  perform pg_temp.want(lb -> 'top' -> 0 ->> 'name' = 'Alpha' and (lb -> 'top' -> 0 ->> 'rank')::int = 1
    and lb -> 'top' -> 1 ->> 'name' = 'P2' and (lb -> 'top' -> 1 ->> 'rank')::int = 3
    and position('"P1"' in lb::text) = 0 and jsonb_array_length(lb -> 'top') = 99
    and (lb ->> 'finishers')::int = 121 and (lb ->> 'settled')::boolean,
    'hide after settle: the hidden row leaves the list, P2 still shows its frozen rank 3 (not a live 2)');
  perform pg_temp.want(not exists (
      select 1 from jsonb_array_elements(lb -> 'top') e
      join mazer.mazer_profiles p on p.username = e ->> 'name'
      join mazer.mazer_daily_attempts a on a.user_id = p.user_id and a.day = d
      where a.rank_final is distinct from (e ->> 'rank')::int),
    'every shown rank equals the stored rank_final (the rank the coins were paid for)');
  perform set_config('request.jwt.claim.sub', p1::text, true);
  self_lb := mazer.mazer_daily_leaderboard_v1(d);
  perform pg_temp.want((self_lb -> 'self' ->> 'rank')::int = 2, 'the hidden account still sees its own frozen rank 2');
  update mazer.mazer_profiles set leaderboard_hidden = false where user_id = p1;
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(d);
  perform pg_temp.want(lb -> 'top' -> 1 ->> 'name' = 'P1' and (lb -> 'top' -> 1 ->> 'rank')::int = 2
    and jsonb_array_length(lb -> 'top') = 100, 'unhide: P1 back at its frozen rank 2');
  perform pg_temp.want(not (mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1()) ->> 'settled')::boolean,
    'today is not settled');
end $$;

-- 6t. Ties (Zac 2026-12-19): equal server_ms share one rank (1, 1, 3, 3, 5, 5, 5, 8), moves order rows inside a tie,
-- the band pays every player of a tie the same, and a tie group split by a settle batch keeps ONE rank. Day today - 60
-- (closed, untouched by the other sections). T2 / T1 tie at 1000 ms, T4 / T3 at 2000, T5 / T6 / T7 at 3000, T8 4000.
insert into auth.users (id, email_confirmed_at, created_at) select ('00000000-0000-0000-0003-' || lpad(g::text, 12, '0'))::uuid, now() - interval '30 days', now() - interval '30 days' from generate_series(1, 8) g;
insert into mazer.mazer_profiles (user_id, username)
  select ('00000000-0000-0000-0003-' || lpad(g::text, 12, '0'))::uuid, 'T' || g from generate_series(1, 8) g;
insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
  move_list, switch_lit, streak, coins_finish, rank_eligible)
select ('00000000-0000-0000-0003-' || lpad(g::text, 12, '0'))::uuid, mazer.mazer_daily_today_v1() - 60, 1, 'finished',
  now() - interval '60 days', now() - interval '60 days' + interval '1 minute',
  (array[1000, 1000, 2000, 2000, 3000, 3000, 3000, 4000])[g], (array[10, 9, 10, 8, 10, 10, 10, 10])[g],
  repeat('R', (array[10, 9, 10, 8, 10, 10, 10, 10])[g]), false, 1, 10, true
from generate_series(1, 8) g;
do $$
declare d date := mazer.mazer_daily_today_v1() - 60; lb jsonb; self_lb jsonb;
  t uuid[] := array(select ('00000000-0000-0000-0003-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 8) g);
  names text; ranks text;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(d);
  select string_agg(e ->> 'name', ',' order by o), string_agg(e ->> 'rank', ',' order by o) into names, ranks
  from jsonb_array_elements(lb -> 'top') with ordinality x(e, o);
  perform pg_temp.want(ranks = '1,1,3,3,5,5,5,8' and names = 'T2,T1,T4,T3,T5,T6,T7,T8',
    'live ties: equal server_ms share a rank (1,1,3,3,5,5,5,8); fewer moves first inside a tie (' || ranks || ' / ' || names || ')');
  -- A settle batch that stopped INSIDE the 2000 ms tie: T2, T1 frozen at 1, T4 frozen at 3, T3 not frozen yet.
  update mazer.mazer_daily_attempts set rank_final = 1, coins_rank = 50, rank_settled = true
  where day = d and user_id in (t[1], t[2]);
  update mazer.mazer_daily_attempts set rank_final = 3, coins_rank = 30, rank_settled = true
  where day = d and user_id = t[4];
  lb := mazer.mazer_daily_leaderboard_v1(d);
  select string_agg(e ->> 'rank', ',' order by o) into ranks from jsonb_array_elements(lb -> 'top') with ordinality x(e, o);
  perform pg_temp.want(ranks = '1,1,3,3,5,5,5,8' and not (lb ->> 'settled')::boolean,
    'tie split by a batch boundary: the unfrozen half of the tie shows the frozen rank 3, the rest keep 5 and 8 (' || ranks || ')');
  -- The next call (any finisher of the day) finishes the day at the same shared ranks and pays the same band.
  perform set_config('request.jwt.claim.sub', t[8]::text, true);
  perform mazer.mazer_daily_state_v1(t[8]);
  perform pg_temp.want((select string_agg(rank_final || ':' || coins_rank, ',' order by user_id) from mazer.mazer_daily_attempts
      where day = d) = '1:50,1:50,3:30,3:30,5:20,5:20,5:20,8:20',
    'settle across the split: T3 frozen at 3 with 30 coins like T4; ties pay one band; next after a 3-way tie at 5 is 8');
  perform set_config('request.jwt.claim.sub', '', true);
  lb := mazer.mazer_daily_leaderboard_v1(d);
  select string_agg(e ->> 'name', ',' order by o), string_agg(e ->> 'rank', ',' order by o) into names, ranks
  from jsonb_array_elements(lb -> 'top') with ordinality x(e, o);
  perform pg_temp.want(ranks = '1,1,3,3,5,5,5,8' and names = 'T2,T1,T4,T3,T5,T6,T7,T8' and (lb ->> 'settled')::boolean,
    'settled day: frozen shared ranks read as stored, same display order');
  perform set_config('request.jwt.claim.sub', t[3]::text, true);
  self_lb := mazer.mazer_daily_leaderboard_v1(d);
  perform pg_temp.want((self_lb -> 'self' ->> 'rank')::int = 3, 'self row shows the shared rank');
end $$;

-- 6b. Streak edge cases: the +10 cap, out-of-order finishes, a rejected today, yesterday still running ----------------
-- Users 10..16 have no username (never ranked), so the boards above are untouched. History rows are pre-settled.
insert into auth.users (id, email_confirmed_at, created_at) select pg_temp.uid(t), now() - interval '30 days', now() - interval '30 days' from unnest(array['10', '11', '12', '13', '14', '15', '16']) t;
insert into mazer.mazer_profiles (user_id, username) select pg_temp.uid(t), null from unnest(array['10', '11', '12', '13', '14', '15', '16']) t;
create function pg_temp.hist(p_tail text, p_ago integer, p_streak integer) returns void language sql as $$
  insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
    move_list, switch_lit, streak, coins_finish, coins_streak, rank_settled)
  values (pg_temp.uid(p_tail), mazer.mazer_daily_today_v1() - p_ago, 1, 'finished', now() - make_interval(days => p_ago),
    now() - make_interval(days => p_ago) + interval '1 minute', 60000, 4, 'RRRR', false, p_streak, 10,
    least(10, 2 * (p_streak - 1)), true) $$;
create function pg_temp.running_yesterday(p_tail text, p_ago interval) returns void language sql as $$
  insert into mazer.mazer_daily_attempts (user_id, day, maze_version, started_at)
  values (pg_temp.uid(p_tail), mazer.mazer_daily_today_v1() - 1, 1, now() - p_ago) $$;
do $$
declare r jsonb; st jsonb; g integer;
begin
  -- Cap: day 5 pays +8, day 6 +10, day 7 still +10.
  for g in 1..4 loop perform pg_temp.hist('12', 5 - g, g); end loop;
  for g in 1..5 loop perform pg_temp.hist('10', 6 - g, g); end loop;
  for g in 1..6 loop perform pg_temp.hist('11', 7 - g, g); end loop;
  perform pg_temp.start('12'); perform pg_temp.backdate('12', interval '30 seconds'); r := pg_temp.record('12', 'RRRR');
  perform pg_temp.want((r ->> 'streak')::int = 5 and (r ->> 'coinsStreak')::int = 8, 'streak day 5 pays +8');
  perform pg_temp.start('10'); perform pg_temp.backdate('10', interval '30 seconds'); r := pg_temp.record('10', 'RRRR');
  perform pg_temp.want((r ->> 'streak')::int = 6 and (r ->> 'coinsStreak')::int = 10, 'streak day 6 pays the +10 cap');
  perform pg_temp.start('11'); perform pg_temp.backdate('11', interval '30 seconds'); r := pg_temp.record('11', 'RRRR');
  perform pg_temp.want((r ->> 'streak')::int = 7 and (r ->> 'coinsStreak')::int = 10, 'streak day 7 stays at the +10 cap');

  -- Out of order: yesterday's try (started 20 min ago, before midnight) finishes AFTER today's was recorded.
  perform pg_temp.hist('13', 2, 3);
  perform pg_temp.running_yesterday('13', interval '20 minutes');
  perform pg_temp.start('13'); perform pg_temp.backdate('13', interval '30 seconds'); r := pg_temp.record('13', 'RRRR');
  perform pg_temp.want((r ->> 'streak')::int = 1, 'today recorded while yesterday still runs: streak 1 for now');
  r := mazer.mazer_daily_record_v1(pg_temp.uid('13'), mazer.mazer_daily_today_v1() - 1, '0123456789abcdef', 'RRRR',
    1000, false, 'verified', null);
  perform pg_temp.want(r ->> 'status' = 'finished' and (r ->> 'streak')::int = 4 and (r ->> 'coinsStreak')::int = 6,
    'yesterday finishes late: streak 4 (+6)');
  perform pg_temp.want((select streak = 5 and coins_streak = 8 from mazer.mazer_daily_attempts
    where user_id = pg_temp.uid('13') and day = mazer.mazer_daily_today_v1()), 'today re-counted to streak 5 (+8)');
  perform pg_temp.as_user('13');
  st := mazer.mazer_daily_state_v1(pg_temp.uid('13'));
  perform pg_temp.want((st ->> 'streak')::int = 5, 'state shows the re-counted streak 5');

  -- Rejected today: the streak is broken, state shows 0 (it showed yesterday's 2 while today was still running).
  perform pg_temp.hist('14', 1, 2);
  perform pg_temp.start('14');
  st := mazer.mazer_daily_state_v1(pg_temp.uid('14'));
  perform pg_temp.want((st ->> 'streak')::int = 2 and st ->> 'todayStatus' = 'started', 'today running: yesterday''s streak 2 shows');
  r := pg_temp.record('14', null, 'rejected', 'blocked');
  st := mazer.mazer_daily_state_v1(pg_temp.uid('14'));
  perform pg_temp.want((st ->> 'streak')::int = 0 and st ->> 'todayStatus' = 'rejected', 'today rejected: streak 0');

  -- Yesterday's try still inside its 3 h window keeps the streak through the day before; an expired one does not.
  perform pg_temp.hist('15', 2, 3);
  perform pg_temp.running_yesterday('15', interval '20 minutes');
  perform pg_temp.as_user('15');
  st := mazer.mazer_daily_state_v1(pg_temp.uid('15'));
  perform pg_temp.want((st ->> 'streak')::int = 3 and st ->> 'todayStatus' = 'none', 'yesterday still running: streak 3 alive');
  perform pg_temp.hist('16', 2, 3);
  perform pg_temp.running_yesterday('16', interval '4 hours');
  perform pg_temp.as_user('16');
  st := mazer.mazer_daily_state_v1(pg_temp.uid('16'));
  perform pg_temp.want((st ->> 'streak')::int = 0, 'yesterday expired unfinished: streak 0');
  r := mazer.mazer_daily_replay_context_v1(pg_temp.uid('15'), mazer.mazer_daily_today_v1() - 1);
  perform pg_temp.want(r ->> 'status' = 'started' and r -> 'outcome' = 'null'::jsonb, 'replay context: no outcome while started');
end $$;

-- 7. Client roles cannot reach the tables or the server-only functions -----------------------------------------------
set local role authenticated;
do $$
begin
  begin
    perform count(*) from mazer.mazer_daily_attempts;
    raise exception 'CHECK_FAILED authenticated read attempts';
  exception when insufficient_privilege then null;
  end;
  begin
    perform mazer.mazer_daily_record_v1(pg_temp.uid('c3'), current_date, '0123456789abcdef', 'R', 1, false, 'verified', null);
    raise exception 'CHECK_FAILED authenticated called record';
  exception when insufficient_privilege then null;
  end;
  begin
    perform mazer.mazer_daily_replay_context_v1(pg_temp.uid('c3'), current_date);
    raise exception 'CHECK_FAILED authenticated read the salt';
  exception when insufficient_privilege then null;
  end;
  raise notice 'CHECK_PASS authenticated is limited to start/state/leaderboard';
end $$;
reset role;
set local role service_role;
do $$
declare r jsonb := mazer.mazer_daily_replay_context_v1(pg_temp.uid('a1'), timezone('UTC', now())::date);
begin
  if r ->> 'status' <> 'finished' or r ->> 'salt' !~ '^[0-9a-f]{16}$' or r -> 'outcome' ->> 'status' <> 'finished'
     or (r -> 'outcome' ->> 'serverMs')::int <> 30000 or (r -> 'outcome' ->> 'streak')::int <> 2 then
    raise exception 'CHECK_FAILED service_role replay context: %', r;
  end if;
  raise notice 'CHECK_PASS service_role reads the replay context with the stored outcome';
end $$;
reset role;

-- 9. Account gate (owner pick Q1, round 4): rank_eligible also needs a confirmed address and an account >= 7 days old at
-- the moment the finish is stored. Young (a7, 1 day) and Unconfirmed (a8, 30 days, no confirmation) still finish and earn
-- the finish coins, but never rank and never appear on the board. Boundary: exactly 7 days old ranks (J), 7 days minus
-- one hour does not (K). Both have usernames, so only the gate decides. The boards above are not touched before this point.
insert into auth.users (id, email_confirmed_at, created_at) values
  (pg_temp.uid('b9'), now() - interval '8 days', now() - interval '7 days'),
  (pg_temp.uid('ba'), now() - interval '8 days', now() - interval '7 days' + interval '1 hour');
insert into mazer.mazer_profiles (user_id, username) values (pg_temp.uid('b9'), 'Juliet'), (pg_temp.uid('ba'), 'Kilo');
do $$
declare t text; r jsonb; fin_before int; fin_after int; ok_row record;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  fin_before := (mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1()) ->> 'finishers')::int;
  foreach t in array array['a7', 'a8', 'b9', 'ba'] loop
    perform pg_temp.start(t);
    perform pg_temp.backdate(t, interval '1 minute');
    r := pg_temp.record(t, 'RRRR');
    perform pg_temp.want(r ->> 'status' = 'finished', 'gate: ' || t || ' finishes');
  end loop;
  perform pg_temp.want((select count(*) from mazer.mazer_daily_attempts
      where day = mazer.mazer_daily_today_v1() and user_id in (pg_temp.uid('a7'), pg_temp.uid('a8'), pg_temp.uid('ba'))
        and not rank_eligible and coins_finish > 0 and status = 'finished') = 3,
    'gate: young, unconfirmed and 6d23h accounts finish and earn finish coins but are not rank-eligible');
  perform pg_temp.want((select rank_eligible from mazer.mazer_daily_attempts
      where user_id = pg_temp.uid('b9') and day = mazer.mazer_daily_today_v1()),
    'gate: an account exactly 7 days old is rank-eligible');
  fin_after := (mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1()) ->> 'finishers')::int;
  perform pg_temp.want(fin_after = fin_before + 1, 'gate: only the 7 day account joined the board');
  perform pg_temp.as_user('a7');
  perform pg_temp.want(mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1()) -> 'self' -> 'rank' = 'null'::jsonb
    and (mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1()) -> 'self' ->> 'status') = 'finished',
    'gate: the young account sees its own finish with no rank');
  perform pg_temp.want(position('Young' in mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1())::text) = 0
    and position('Unconfirmed' in mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1())::text) = 0
    and position('Kilo' in mazer.mazer_daily_leaderboard_v1(mazer.mazer_daily_today_v1())::text) = 0,
    'gate: gated names never appear on the board');
end $$;

rollback;
