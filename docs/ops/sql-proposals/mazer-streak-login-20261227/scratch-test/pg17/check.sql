-- Behaviour + access checks for apply.sql, run after the apply as the runner (the non-superuser postgres in a PG17
-- scratch-pg.mjs pair --check run). Seed: docs/ops/sql-proposals/mazer-boards-20261219/scratch-test/pg17/seed.sql.
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass (8 checks).
-- The whole file runs in one transaction that is rolled back at the end, so the seed is unchanged for the rollback.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.u(p_tail text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000' || p_tail)::uuid $$;
create function pg_temp.login(p_tail text) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', pg_temp.u(p_tail)::text, true);
  return mazer.mazer_streak_login_v1(pg_temp.u(p_tail));
end $$;

-- 1. Catalog shape: both functions definer, authenticated only.
do $$
declare f text;
begin
  foreach f in array array['mazer.mazer_streak_login_v1(uuid)', 'mazer.mazer_leaderboard_streak_v1(integer)'] loop
    if not has_function_privilege('authenticated', f, 'execute') then raise exception 'CHECK_FAILED authenticated cannot execute %', f; end if;
    if has_function_privilege('anon', f, 'execute') then raise exception 'CHECK_FAILED anon can execute %', f; end if;
    if has_function_privilege('service_role', f, 'execute') then raise exception 'CHECK_FAILED service_role can execute %', f; end if;
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef) then raise exception 'CHECK_FAILED % is not security definer', f; end if;
  end loop;
  raise notice 'CHECK_PASS catalog: definer, authenticated only (login, board)';
end $$;

-- 2. The board no longer reads the Daily table.
do $$
begin
  if (select p.prosrc from pg_proc p where p.oid = 'mazer.mazer_leaderboard_streak_v1(integer)'::regprocedure) like '%mazer_daily_attempts%' then
    raise exception 'CHECK_FAILED board still reads mazer_daily_attempts';
  end if;
  raise notice 'CHECK_PASS board source is mazer_streak_states';
end $$;

-- 3. Day 1: a first login (foxtrot f6, no streak row) = 1, never 0.
do $$
declare s jsonb;
begin
  s := pg_temp.login('f6');
  if (s->>'currentStreak')::int <> 1 or (s->>'bestStreak')::int <> 1 then raise exception 'CHECK_FAILED day 1 %', s; end if;
  raise notice 'CHECK_PASS day 1 = 1';
end $$;

-- 4. Same UTC day: nothing changes.
do $$
declare s jsonb;
begin
  s := pg_temp.login('f6');
  if (s->>'currentStreak')::int <> 1 then raise exception 'CHECK_FAILED same day %', s; end if;
  raise notice 'CHECK_PASS same day unchanged';
end $$;

-- 5. Consecutive: yesterday -> +1; 6. gap -> 1, best kept.
do $$
declare s jsonb; d date := (timezone('utc', now()))::date;
begin
  update mazer.mazer_streak_states set current_streak = 4, best_streak = 4, last_play_day = d - 1 where user_id = pg_temp.u('f6');
  s := pg_temp.login('f6');
  if (s->>'currentStreak')::int <> 5 or (s->>'bestStreak')::int <> 5 then raise exception 'CHECK_FAILED consecutive %', s; end if;
  raise notice 'CHECK_PASS consecutive +1';
  update mazer.mazer_streak_states set last_play_day = d - 3 where user_id = pg_temp.u('f6');
  s := pg_temp.login('f6');
  if (s->>'currentStreak')::int <> 1 or (s->>'bestStreak')::int <> 5 then raise exception 'CHECK_FAILED gap %', s; end if;
  raise notice 'CHECK_PASS gap -> 1, best kept';
end $$;

-- 7. Another account id is refused (28000).
do $$
begin
  perform set_config('request.jwt.claim.sub', pg_temp.u('a1')::text, true);
  begin
    perform mazer.mazer_streak_login_v1(pg_temp.u('b2'));
    raise exception 'CHECK_FAILED another account id was accepted';
  exception when sqlstate '28000' then null;
  end;
  raise notice 'CHECK_PASS another account id refused (28000)';
end $$;

-- 8. Board value of every named, unhidden account = its mazer_streak_states.best_streak.
do $$
declare b jsonb; bad int;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.u('a1')::text, true);
  b := mazer.mazer_leaderboard_streak_v1(100);
  select count(*) into bad
  from jsonb_array_elements(b->'rows') r(v)
  join mazer.mazer_profiles p on p.username = r.v->>'username'
  join mazer.mazer_streak_states s on s.user_id = p.user_id
  where (r.v->>'value')::int <> s.best_streak;
  if bad > 0 or jsonb_array_length(b->'rows') = 0 then raise exception 'CHECK_FAILED board/counter disagree (% rows) %', bad, b; end if;
  raise notice 'CHECK_PASS board value = best_streak for every row';
end $$;

rollback;
