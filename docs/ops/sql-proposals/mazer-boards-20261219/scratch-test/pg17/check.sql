-- Behaviour + access checks for apply.sql, run after the apply as the runner (pglite superuser today; psql-compatible for
-- a PG17 scratch-pg.mjs pair --check run, where the runner is the non-superuser postgres).
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass (13 checks).
-- The whole file runs in one transaction that is rolled back at the end, so the seed is unchanged for the rollback.
-- Seed (seed.sql): coins charlie 9 > alpha 5 (newest grant 10:05) > bravo 5 (11:00); streak bravo 7 (row day 1) >
-- charlie 7 (row day 2) > alpha 3; qa_delta hidden; e5 no username; f6 foxtrot zero; ..99 has no profile.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.as_user(p_uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true); end $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
-- "rank:username:value:me" for every row, comma separated, so one string comparison checks order, values and the flag.
create function pg_temp.flat(p jsonb) returns text language sql as $$
  select coalesce(string_agg((r->>'rank') || ':' || (r->>'username') || ':' || (r->>'value') || ':' || (r->>'isRequestingUser'), ',' order by (r->>'rank')::int), '')
  from jsonb_array_elements(p->'rows') r $$;
create function pg_temp.coins(p_uid text, p_limit integer default 50) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_leaderboard_coins_v1(p_limit); end $$;
create function pg_temp.streak(p_uid text, p_limit integer default 50) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_leaderboard_streak_v1(p_limit); end $$;

-- 1. Catalog shape ---------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['mazer.mazer_leaderboard_coins_v1(integer)', 'mazer.mazer_leaderboard_streak_v1(integer)'] loop
    if not has_function_privilege('authenticated', f, 'execute') then raise exception 'CHECK_FAILED authenticated cannot execute %', f; end if;
    if has_function_privilege('anon', f, 'execute') then raise exception 'CHECK_FAILED anon can execute %', f; end if;
    if has_function_privilege('service_role', f, 'execute') then raise exception 'CHECK_FAILED service_role can execute %', f; end if;
    if exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = f::regprocedure and a.grantee = 0) then
      raise exception 'CHECK_FAILED public holds a grant on %', f;
    end if;
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef and p.provolatile = 's'
                   and p.proconfig = array['search_path=""']) then
      raise exception 'CHECK_FAILED % is not stable security definer with empty search_path', f;
    end if;
  end loop;
  perform pg_temp.ok('catalog: authenticated-only execute, no public grant, stable security definer, search_path empty');
end $$;

-- 2. anon is refused -------------------------------------------------------------------------------------------------
set local role anon;
do $$
begin
  begin
    perform mazer.mazer_leaderboard_coins_v1(50);
    raise exception 'CHECK_FAILED anon called the coins board';
  exception when insufficient_privilege then null;
  end;
  begin
    perform mazer.mazer_leaderboard_streak_v1(50);
    raise exception 'CHECK_FAILED anon called the streak board';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.ok('anon: both boards refused with 42501');
end $$;
reset role;

set local role authenticated;

-- 3. Coins order, tie-break, own flag, own row ------------------------------------------------------------------------
do $$
declare v jsonb := pg_temp.coins('00000000-0000-0000-0000-0000000000a1');
begin
  if pg_temp.flat(v) <> '1:charlie:9:false,2:alpha:5:true,3:bravo:5:false' then raise exception 'CHECK_FAILED coins rows %', pg_temp.flat(v); end if;
  if v->'self' <> '{"rank": 2, "value": 5, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED coins self %', v->'self'; end if;
  perform pg_temp.ok('coins: 9 > 5 (reached first) > 5 (reached later); own row flagged; self rank 2 value 5');
end $$;

-- 4. Streak order, tie-break, own row ---------------------------------------------------------------------------------
do $$
declare v jsonb := pg_temp.streak('00000000-0000-0000-0000-0000000000c3');
begin
  if pg_temp.flat(v) <> '1:bravo:7:false,2:charlie:7:true,3:alpha:3:false' then raise exception 'CHECK_FAILED streak rows %', pg_temp.flat(v); end if;
  if v->'self' <> '{"rank": 2, "value": 7, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED streak self %', v->'self'; end if;
  perform pg_temp.ok('streak: best 7 (first recorded play earlier) > 7 > 3; self rank 2 value 7');
end $$;

-- 5. QA account (leaderboard_hidden) is never listed, sees itself unranked ----------------------------------------------
do $$
declare c jsonb := pg_temp.coins('00000000-0000-0000-0000-0000000000d4'); s jsonb := pg_temp.streak('00000000-0000-0000-0000-0000000000d4');
begin
  if pg_temp.flat(c) like '%qa_delta%' or pg_temp.flat(s) like '%qa_delta%' then raise exception 'CHECK_FAILED hidden account listed'; end if;
  if c->'self' <> '{"rank": null, "value": 100, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED hidden coins self %', c->'self'; end if;
  if s->'self' <> '{"rank": null, "value": 50, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED hidden streak self %', s->'self'; end if;
  perform pg_temp.ok('QA hidden: not listed on either board, own row rank null with its real value');
end $$;

-- 6. No username: never listed, own row says so ------------------------------------------------------------------------
do $$
declare c jsonb := pg_temp.coins('00000000-0000-0000-0000-0000000000e5'); s jsonb := pg_temp.streak('00000000-0000-0000-0000-0000000000e5');
begin
  if jsonb_array_length(c->'rows') <> 3 or jsonb_array_length(s->'rows') <> 3 then raise exception 'CHECK_FAILED unnamed account listed'; end if;
  if c->'self' <> '{"rank": null, "value": 20, "hasUsername": false}'::jsonb then raise exception 'CHECK_FAILED unnamed coins self %', c->'self'; end if;
  if s->'self' <> '{"rank": null, "value": 10, "hasUsername": false}'::jsonb then raise exception 'CHECK_FAILED unnamed streak self %', s->'self'; end if;
  perform pg_temp.ok('no username: not listed, own row hasUsername false');
end $$;

-- 7. Zero total / no streak row / no profile ---------------------------------------------------------------------------
do $$
declare
  c jsonb := pg_temp.coins('00000000-0000-0000-0000-0000000000f6'); s jsonb := pg_temp.streak('00000000-0000-0000-0000-0000000000f6');
  n jsonb := pg_temp.coins('00000000-0000-0000-0000-000000000099');
begin
  if pg_temp.flat(c) like '%foxtrot%' or pg_temp.flat(s) like '%foxtrot%' then raise exception 'CHECK_FAILED zero player listed'; end if;
  if c->'self' <> '{"rank": null, "value": 0, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED zero coins self %', c->'self'; end if;
  if s->'self' <> '{"rank": null, "value": 0, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED zero streak self %', s->'self'; end if;
  if n->'self' <> '{"rank": null, "value": 0, "hasUsername": false}'::jsonb then raise exception 'CHECK_FAILED no-profile self %', n->'self'; end if;
  perform pg_temp.ok('zero total and missing rows: not listed, own value 0, rank null');
end $$;

-- 8. No caller: rows only, self null, nobody flagged ----------------------------------------------------------------
do $$
declare c jsonb := pg_temp.coins(null); s jsonb := pg_temp.streak(null);
begin
  if c->'self' <> 'null'::jsonb or s->'self' <> 'null'::jsonb then raise exception 'CHECK_FAILED self not null without a caller'; end if;
  if pg_temp.flat(c) like '%:true%' or pg_temp.flat(s) like '%:true%' then raise exception 'CHECK_FAILED a row flagged without a caller'; end if;
  perform pg_temp.ok('no caller: self null, no row flagged');
end $$;

-- 9. Answer carries no account id or event data ----------------------------------------------------------------------
do $$
declare c jsonb := pg_temp.coins('00000000-0000-0000-0000-0000000000a1');
begin
  if (select string_agg(k, ',' order by k) from jsonb_object_keys(c) k) <> 'rows,self'
     or (select string_agg(k, ',' order by k) from jsonb_object_keys(c->'rows'->0) k) <> 'isRequestingUser,rank,username,value'
     or (select string_agg(k, ',' order by k) from jsonb_object_keys(c->'self') k) <> 'hasUsername,rank,value'
     or c::text like '%00000000-%' then
    raise exception 'CHECK_FAILED answer shape %', c;
  end if;
  perform pg_temp.ok('answer keys exactly rows/self, rank/username/value/isRequestingUser; no user id leaves');
end $$;

-- 10. N is bounded 1..100, default 50 ---------------------------------------------------------------------------------
reset role;
insert into auth.users (id) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 120) g;
insert into mazer.mazer_profiles (user_id, username) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g from generate_series(1, 120) g;
insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level)
  select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'L2:9:' || g, 'grant', 1, 2 from generate_series(1, 120) g;
set local role authenticated;
do $$
begin
  if jsonb_array_length(pg_temp.coins(null, 1000)->'rows') <> 100 then raise exception 'CHECK_FAILED upper bound'; end if;
  if jsonb_array_length(pg_temp.coins(null, null)->'rows') <> 50 then raise exception 'CHECK_FAILED default 50'; end if;
  if jsonb_array_length(pg_temp.coins(null, 0)->'rows') <> 1 or jsonb_array_length(pg_temp.coins(null, -5)->'rows') <> 1 then raise exception 'CHECK_FAILED lower bound'; end if;
  if pg_temp.flat(pg_temp.coins(null, 1)) <> '1:charlie:9:false' then raise exception 'CHECK_FAILED top 1'; end if;
  if pg_temp.coins('00000000-0000-0000-0001-000000000120', 1)->'self'->>'rank' <> '123' then
    raise exception 'CHECK_FAILED self rank beyond N %', pg_temp.coins('00000000-0000-0000-0001-000000000120', 1)->'self';
  end if;
  perform pg_temp.ok('N: 1000 -> 100, null -> 50, 0 and -5 -> 1; self rank still given beyond N (123 of 123)');
end $$;

-- 11. A future spend (another kind) never lowers a lifetime total ------------------------------------------------------
reset role;
alter table mazer.mazer_coin_events drop constraint mazer_coin_events_kind_check;
insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level)
  values ('00000000-0000-0000-0000-0000000000c3', 'L2:3:900', 'spend', 1, 2);
set local role authenticated;
do $$
begin
  if pg_temp.coins('00000000-0000-0000-0000-0000000000c3')->'self' <> '{"rank": 1, "value": 9, "hasUsername": true}'::jsonb then
    raise exception 'CHECK_FAILED spend row changed the lifetime total %', pg_temp.coins('00000000-0000-0000-0000-0000000000c3')->'self';
  end if;
  perform pg_temp.ok('lifetime: a non-grant row (future spend) is not counted');
end $$;

-- 12. Hiding an account re-ranks densely (same population rule as the live board) ---------------------------------------
reset role;
update mazer.mazer_profiles set leaderboard_hidden = true where user_id = '00000000-0000-0000-0000-0000000000b2';
set local role authenticated;
do $$
declare s jsonb := pg_temp.streak('00000000-0000-0000-0000-0000000000a1');
begin
  if pg_temp.flat(s) <> '1:charlie:7:false,2:alpha:3:true' then raise exception 'CHECK_FAILED re-rank %', pg_temp.flat(s); end if;
  perform pg_temp.ok('hiding bravo: charlie 1, alpha 2 (dense ranks, no gap)');
end $$;

-- 13. Read-only: a call writes nothing ----------------------------------------------------------------------------------
reset role;
do $$
declare before_c bigint; before_s bigint; after_c bigint; after_s bigint;
begin
  select count(*) into before_c from mazer.mazer_coin_events;
  select count(*) into before_s from mazer.mazer_streak_states;
  perform pg_temp.coins('00000000-0000-0000-0000-0000000000a1');
  perform pg_temp.streak('00000000-0000-0000-0000-0000000000a1');
  select count(*) into after_c from mazer.mazer_coin_events;
  select count(*) into after_s from mazer.mazer_streak_states;
  if before_c <> after_c or before_s <> after_s then raise exception 'CHECK_FAILED a board call changed rows'; end if;
  perform pg_temp.ok('read-only: row counts unchanged by both calls');
end $$;

rollback;
