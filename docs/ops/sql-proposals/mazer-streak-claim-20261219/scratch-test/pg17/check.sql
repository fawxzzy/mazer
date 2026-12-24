-- Behaviour + access checks for apply.sql, run after the apply as the runner role (pglite runner today; written to be
-- psql-compatible for a later PG17 scratch-pg.mjs pair --check run).
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass.
-- The whole file runs in one transaction that is rolled back at the end, so the table is empty again for the rollback.
-- Users from seed.sql: A ..a1, B ..b2, C ..c3 (no streak rows).
-- Days are the server's UTC date; to simulate another day a check moves the stored days back as the runner (a client
-- cannot do that: it has no table privilege, check 8).
\set ON_ERROR_STOP 1
begin;

create function pg_temp.as_user(p_uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', p_uid, true); end $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
create function pg_temp.today() returns date language sql as $$ select (timezone('utc', now()))::date $$;
create function pg_temp.play(p_uid text) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_streak_play_v1(p_uid::uuid); end $$;
create function pg_temp.claim(p_uid text) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_streak_claim_v1(p_uid::uuid); end $$;
create function pg_temp.state(p_uid text) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_streak_state_v1(p_uid::uuid); end $$;
-- Move an account's stored days back by p_days (simulates "that happened p_days ago").
create function pg_temp.age(p_uid text, p_days integer) returns void language plpgsql as $$
begin
  update mazer.mazer_streak_states set last_play_day = last_play_day - p_days, last_claim_day = last_claim_day - p_days
   where user_id = p_uid::uuid;
end $$;

-- 1. Catalog shape ---------------------------------------------------------------------------------------------------
do $$
declare t constant text := 'mazer.mazer_streak_states'; f text;
begin
  if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger') then
    raise exception 'CHECK_FAILED client role has a privilege on %', t;
  end if;
  if not has_table_privilege('service_role', t, 'select')
     or has_table_privilege('service_role', t, 'insert,update,delete,truncate,references,trigger') then
    raise exception 'CHECK_FAILED service_role privileges are not select-only';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass) then raise exception 'CHECK_FAILED RLS not enabled'; end if;
  if exists (select 1 from pg_policy p where p.polrelid = t::regclass) then raise exception 'CHECK_FAILED table has a policy'; end if;
  if not exists (select 1 from pg_constraint k where k.conrelid = t::regclass and k.contype = 'f'
                 and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c') then
    raise exception 'CHECK_FAILED no on delete cascade to auth.users';
  end if;
  if (select count(*) from pg_attribute a where a.attrelid = t::regclass and a.attnum > 0 and not a.attisdropped) <> 8 then
    raise exception 'CHECK_FAILED column count changed';
  end if;
  perform pg_temp.ok('table: no client privilege, service_role select-only, RLS on, no policy, cascade, 8 columns');
  foreach f in array array['mazer.mazer_streak_state_v1(uuid)', 'mazer.mazer_streak_play_v1(uuid)', 'mazer.mazer_streak_claim_v1(uuid)'] loop
    if not has_function_privilege('authenticated', f, 'execute') then raise exception 'CHECK_FAILED authenticated cannot execute %', f; end if;
    if has_function_privilege('anon', f, 'execute') then raise exception 'CHECK_FAILED anon can execute %', f; end if;
    if has_function_privilege('service_role', f, 'execute') then raise exception 'CHECK_FAILED service_role can execute %', f; end if;
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                   and 'search_path=""' = any (p.proconfig) and 'lock_timeout=3s' = any (p.proconfig)) then
      raise exception 'CHECK_FAILED % is not security definer with empty search_path and lock_timeout', f;
    end if;
  end loop;
  f := 'mazer.mazer_streak_state_build_v1(uuid,date)';
  if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute')
     or has_function_privilege('service_role', f, 'execute') then
    raise exception 'CHECK_FAILED the helper is executable by a client role';
  end if;
  perform pg_temp.ok('functions: authenticated only (helper: nobody), security definer, search_path empty, lock_timeout 3s');
end $$;

-- 2. Account binding ------------------------------------------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000a1'; b constant text := '00000000-0000-0000-0000-0000000000b2';
begin
  perform set_config('request.jwt.claim.sub', a, true);
  begin perform mazer.mazer_streak_state_v1(b::uuid); raise exception 'CHECK_FAILED state accepted another account';
  exception when others then if sqlstate <> '28000' then raise; end if; end;
  begin perform mazer.mazer_streak_play_v1(b::uuid); raise exception 'CHECK_FAILED play accepted another account';
  exception when others then if sqlstate <> '28000' then raise; end if; end;
  begin perform mazer.mazer_streak_claim_v1(b::uuid); raise exception 'CHECK_FAILED claim accepted another account';
  exception when others then if sqlstate <> '28000' then raise; end if; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin perform mazer.mazer_streak_play_v1(a::uuid); raise exception 'CHECK_FAILED play accepted no session';
  exception when others then if sqlstate <> '28000' then raise; end if; end;
  if exists (select 1 from mazer.mazer_streak_states) then raise exception 'CHECK_FAILED a refused call wrote a row'; end if;
  perform pg_temp.ok('28000 on mismatched or missing account for all three functions, nothing written');
end $$;

-- 3. Read of an account with no row ---------------------------------------------------------------------------------
do $$
declare s jsonb := pg_temp.state('00000000-0000-0000-0000-0000000000a1');
begin
  if (s ->> 'currentStreak')::int <> 0 or (s ->> 'bestStreak')::int <> 0 or (s ->> 'claimable')::boolean
     or (s ->> 'playedToday')::boolean or s -> 'lastPlayDay' <> 'null'::jsonb or (s ->> 'claimCoins')::int <> 3
     or (s ->> 'today')::date <> pg_temp.today() then
    raise exception 'CHECK_FAILED empty state wrong: %', s;
  end if;
  if exists (select 1 from mazer.mazer_streak_states) then raise exception 'CHECK_FAILED a read wrote a row'; end if;
  perform pg_temp.ok('read with no row: zeros, not claimable, writes nothing');
end $$;

-- 4. First play, repeated play the same day -------------------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000a1'; s jsonb; t1 timestamptz;
begin
  s := pg_temp.play(a);
  if (s ->> 'currentStreak')::int <> 1 or (s ->> 'bestStreak')::int <> 1 or not (s ->> 'playedToday')::boolean
     or not (s ->> 'claimable')::boolean or (s ->> 'lastPlayDay')::date <> pg_temp.today() then
    raise exception 'CHECK_FAILED first play wrong: %', s;
  end if;
  select updated_at into t1 from mazer.mazer_streak_states where user_id = a::uuid;
  s := pg_temp.play(a);
  if (s ->> 'currentStreak')::int <> 1 or (select count(*) from mazer.mazer_streak_states where user_id = a::uuid) <> 1
     or (select updated_at from mazer.mazer_streak_states where user_id = a::uuid) <> t1 then
    raise exception 'CHECK_FAILED second play the same day changed something: %', s;
  end if;
  perform pg_temp.ok('first play: streak 1, claimable; a second play the same day is a no-op (row untouched)');
end $$;

-- 5. Consecutive day, gap, dead streak read -------------------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000a1'; s jsonb; before_row mazer.mazer_streak_states;
begin
  update mazer.mazer_streak_states set current_streak = 5, best_streak = 5 where user_id = a::uuid;
  perform pg_temp.age(a, 1);
  s := pg_temp.play(a);
  if (s ->> 'currentStreak')::int <> 6 or (s ->> 'bestStreak')::int <> 6 then raise exception 'CHECK_FAILED next-day play did not extend: %', s; end if;
  -- missed one full day: the read shows 0 but writes nothing; best stays
  perform pg_temp.age(a, 2);
  select * into before_row from mazer.mazer_streak_states where user_id = a::uuid;
  s := pg_temp.state(a);
  if (s ->> 'currentStreak')::int <> 0 or (s ->> 'bestStreak')::int <> 6 or (s ->> 'claimable')::boolean then
    raise exception 'CHECK_FAILED dead streak shown alive: %', s;
  end if;
  if (select t from mazer.mazer_streak_states t where user_id = a::uuid) is distinct from before_row then
    raise exception 'CHECK_FAILED a read changed the row';
  end if;
  -- a play after the gap restarts at 1, best kept
  s := pg_temp.play(a);
  if (s ->> 'currentStreak')::int <> 1 or (s ->> 'bestStreak')::int <> 6 then raise exception 'CHECK_FAILED gap did not reset: %', s; end if;
  -- yesterday's play still counts as alive on the read
  perform pg_temp.age(a, 1);
  if (pg_temp.state(a) ->> 'currentStreak')::int <> 1 then raise exception 'CHECK_FAILED yesterday streak not alive'; end if;
  perform pg_temp.ok('consecutive day extends, a gap resets to 1 and keeps best, a dead streak reads 0 without a write, yesterday is alive');
end $$;

-- 6. Claim: not played, once per day, next day again ----------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000a1'; c constant text := '00000000-0000-0000-0000-0000000000c3'; s jsonb;
begin
  s := pg_temp.claim(c);
  if s ->> 'status' <> 'not_played' or exists (select 1 from mazer.mazer_streak_states where user_id = c::uuid) then
    raise exception 'CHECK_FAILED claim without any play: %', s;
  end if;
  -- A: last play is yesterday (from check 5), so a claim before today's play is refused and writes nothing
  s := pg_temp.claim(a);
  if s ->> 'status' <> 'not_played' or (s ->> 'claimedCoinsTotal')::int <> 0 then raise exception 'CHECK_FAILED claim before todays play: %', s; end if;
  perform pg_temp.play(a);
  s := pg_temp.claim(a);
  if s ->> 'status' <> 'claimed' or (s ->> 'claimedCoinsTotal')::int <> 3 or (s ->> 'claimable')::boolean
     or (s ->> 'lastClaimDay')::date <> pg_temp.today() then
    raise exception 'CHECK_FAILED first claim: %', s;
  end if;
  s := pg_temp.claim(a);
  if s ->> 'status' <> 'already_claimed' or (s ->> 'claimedCoinsTotal')::int <> 3 then raise exception 'CHECK_FAILED second claim paid again: %', s; end if;
  s := pg_temp.play(a);
  if (s ->> 'claimedCoinsTotal')::int <> 3 or (s ->> 'claimable')::boolean then raise exception 'CHECK_FAILED a play re-opened the claim: %', s; end if;
  -- next day: play + claim pays again
  perform pg_temp.age(a, 1);
  perform pg_temp.play(a);
  s := pg_temp.claim(a);
  if s ->> 'status' <> 'claimed' or (s ->> 'claimedCoinsTotal')::int <> 6 or (s ->> 'currentStreak')::int <> 3 then
    raise exception 'CHECK_FAILED next-day claim: %', s;
  end if;
  perform pg_temp.ok('claim: refused before a play today, paid once per UTC day (3 coins), again the next day; no state for an untouched account');
end $$;

-- 7. Accounts do not see each other ---------------------------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000a1'; b constant text := '00000000-0000-0000-0000-0000000000b2'; s jsonb; a_before jsonb;
begin
  a_before := pg_temp.state(a);
  s := pg_temp.state(b);
  if (s ->> 'currentStreak')::int <> 0 or (s ->> 'claimedCoinsTotal')::int <> 0 then raise exception 'CHECK_FAILED B sees A: %', s; end if;
  perform pg_temp.play(b);
  if pg_temp.state(a) is distinct from a_before then raise exception 'CHECK_FAILED B play changed A'; end if;
  perform pg_temp.ok('accounts are isolated: B reads zeros, B play does not touch A');
end $$;

-- 8. Direct table access is denied to client roles ------------------------------------------------------------------
set role authenticated;
do $$
begin
  begin
    perform 1 from mazer.mazer_streak_states;
    raise exception 'CHECK_FAILED authenticated read the table';
  exception when insufficient_privilege then null; end;
  begin
    update mazer.mazer_streak_states set claimed_coins_total = 999;
    raise exception 'CHECK_FAILED authenticated wrote the table';
  exception when insufficient_privilege then null; end;
  begin
    perform mazer.mazer_streak_state_build_v1('00000000-0000-0000-0000-0000000000a1', current_date);
    raise exception 'CHECK_FAILED authenticated executed the helper';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$
begin
  begin
    perform mazer.mazer_streak_claim_v1('00000000-0000-0000-0000-0000000000a1');
    raise exception 'CHECK_FAILED anon executed claim';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin perform pg_temp.ok('client roles: no direct read/write, no helper; anon cannot execute'); end $$;

-- 9. Account delete cascades ----------------------------------------------------------------------------------------
do $$
begin
  delete from auth.users where id = '00000000-0000-0000-0000-0000000000b2';
  if exists (select 1 from mazer.mazer_streak_states where user_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'CHECK_FAILED rows survived account delete';
  end if;
  perform pg_temp.ok('account delete cascades to its streak row');
end $$;

rollback;
