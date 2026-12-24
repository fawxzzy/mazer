-- Behaviour + access checks for apply.sql, run after the apply as the runner (the non-superuser postgres in a PG17
-- scratch-pg.mjs pair --check run; the pglite superuser in run-pglite.cjs).
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass (16 checks).
-- The whole file runs in one transaction that is rolled back at the end, so the seed is unchanged for the rollback.
-- Seed (seed.sql): coins charlie 20 > alpha = bravo = golf 12 > hotel 7; streak charlie 5 > bravo = alpha 3 > golf 1;
-- level golf 40 > bravo = alpha = charlie 30 > hotel 12; qa_delta hidden; e5 no username; f6 foxtrot zero; ..99 no profile.
-- Ties share one rank, competition style (1, 2, 2, 2, 5); the secondary keys only order rows inside a rank.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.as_user(p_uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true); end $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
-- "rank:username:value:me" for every row IN ANSWER ORDER, comma separated: one comparison checks ranks, display order,
-- values and the flag.
create function pg_temp.flat(p jsonb) returns text language sql as $$
  select coalesce(string_agg((r.v->>'rank') || ':' || (r.v->>'username') || ':' || (r.v->>'value') || ':' || (r.v->>'isRequestingUser'), ',' order by r.i), '')
  from jsonb_array_elements(p->'rows') with ordinality as r(v, i) $$;
create function pg_temp.coins(p_uid text, p_limit integer default 50) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_leaderboard_coins_v1(p_limit); end $$;
create function pg_temp.streak(p_uid text, p_limit integer default 50) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_leaderboard_streak_v1(p_limit); end $$;
create function pg_temp.level(p_uid text, p_limit integer default 50) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_leaderboard_level_v1(p_limit); end $$;
create function pg_temp.u(p_tail text) returns text language sql as $$ select '00000000-0000-0000-0000-0000000000' || p_tail $$;

-- 1. Catalog shape ---------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['mazer.mazer_leaderboard_coins_v1(integer)', 'mazer.mazer_leaderboard_streak_v1(integer)',
                           'mazer.mazer_leaderboard_level_v1(integer)'] loop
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
  perform pg_temp.ok('catalog: 3 functions, authenticated-only execute, no public grant, stable security definer, search_path empty');
end $$;

-- 2. anon is refused -------------------------------------------------------------------------------------------------
set local role anon;
do $$
begin
  begin perform mazer.mazer_leaderboard_coins_v1(50); raise exception 'CHECK_FAILED anon called the coins board';
  exception when insufficient_privilege then null; end;
  begin perform mazer.mazer_leaderboard_streak_v1(50); raise exception 'CHECK_FAILED anon called the streak board';
  exception when insufficient_privilege then null; end;
  begin perform mazer.mazer_leaderboard_level_v1(50); raise exception 'CHECK_FAILED anon called the level board';
  exception when insufficient_privilege then null; end;
  perform pg_temp.ok('anon: all three boards refused with 42501');
end $$;
reset role;

set local role authenticated;

-- 3. Coins: shared rank on an equal total, username orders inside the tie, next rank skips ---------------------------
do $$
declare v jsonb := pg_temp.coins(pg_temp.u('a1'));
begin
  if pg_temp.flat(v) <> '1:charlie:20:false,2:alpha:12:true,2:bravo:12:false,2:golf:12:false,5:hotel:7:false' then
    raise exception 'CHECK_FAILED coins rows %', pg_temp.flat(v);
  end if;
  if v->'self' <> '{"rank": 2, "value": 12, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED coins self %', v->'self'; end if;
  perform pg_temp.ok('coins: 20 > 12 = 12 = 12 (ranks 2,2,2; alpha, bravo, golf) > 7 (rank 5); own row flagged; self rank 2');
end $$;
reset role;

-- 4. Coins EARNED = grant rows + daily coins + streak claims, for every account (independent recount) ----------------
do $$
declare v jsonb := pg_temp.coins(null, 100); bad text;
begin
  with expect as (
    select p.username, coalesce(g.n, 0) + coalesce(d.n, 0) + coalesce(c.n, 0) as total
    from mazer.mazer_profiles p
    left join (select user_id, count(*) n from mazer.mazer_coin_events where kind = 'grant' group by 1) g on g.user_id = p.user_id
    left join (select user_id, sum(coins_finish + coins_streak + coins_rank) n from mazer.mazer_daily_attempts group by 1) d on d.user_id = p.user_id
    left join (select user_id, claimed_coins_total n from mazer.mazer_streak_states) c on c.user_id = p.user_id
    where p.username is not null and not p.leaderboard_hidden
  ), got as (select r->>'username' as username, (r->>'value')::bigint as total from jsonb_array_elements(v->'rows') r)
  select string_agg(coalesce(e.username, g.username), ',') into bad
  from (select * from expect where total > 0) e full join got g on g.username = e.username
  where e.total is distinct from g.total;
  if bad is not null then raise exception 'CHECK_FAILED coins recount differs for %', bad; end if;
  if (select count(*) from mazer.mazer_daily_attempts where coins_finish + coins_streak + coins_rank > 0) = 0
     or (select count(*) from mazer.mazer_streak_states where claimed_coins_total > 0) = 0 then
    raise exception 'CHECK_FAILED seed has no daily or claim coins (vacuous recount)';
  end if;
  perform pg_temp.ok('coins: every listed total = grants + daily (finish+streak+rank) + claimed_coins_total (alpha 5+4+3, golf 0+12+0)');
end $$;

set local role authenticated;

-- 5. Streak: shared rank on an equal best, first day reached orders inside the tie ----------------------------------
do $$
declare v jsonb := pg_temp.streak(pg_temp.u('c3'));
begin
  if pg_temp.flat(v) <> '1:charlie:5:true,2:bravo:3:false,2:alpha:3:false,4:golf:1:false' then
    raise exception 'CHECK_FAILED streak rows %', pg_temp.flat(v);
  end if;
  if v->'self' <> '{"rank": 1, "value": 5, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED streak self %', v->'self'; end if;
  perform pg_temp.ok('streak: 5 > 3 = 3 (ranks 2,2; bravo reached it first) > 1 (rank 4); self rank 1 value 5');
end $$;

-- 6. Streak comes from server-verified finishes only --------------------------------------------------------------------
do $$
declare h jsonb := pg_temp.streak(pg_temp.u('a8')); b jsonb := pg_temp.streak(pg_temp.u('b2'));
begin
  if h->'self' <> '{"rank": null, "value": 0, "hasUsername": true}'::jsonb then
    raise exception 'CHECK_FAILED client-attested streak (hotel 50) counted %', h->'self';
  end if;
  if b->'self' <> '{"rank": 2, "value": 3, "hasUsername": true}'::jsonb then
    raise exception 'CHECK_FAILED client streak row (bravo 7) beat the daily finishes %', b->'self';
  end if;
  if pg_temp.flat(pg_temp.streak(null)) like '%:9:%' then raise exception 'CHECK_FAILED a rejected attempt''s streak counted'; end if;
  perform pg_temp.ok('streak: client streak rows (hotel 50, bravo 7) and a rejected attempt (charlie 9) never count');
end $$;

-- 7. Level: shared rank on an equal level, level_reached_at asc nulls last inside the tie ----------------------------
do $$
declare v jsonb := pg_temp.level(pg_temp.u('a8'));
begin
  if pg_temp.flat(v) <> '1:golf:40:false,2:bravo:30:false,2:alpha:30:false,2:charlie:30:false,5:hotel:12:true' then
    raise exception 'CHECK_FAILED level rows %', pg_temp.flat(v);
  end if;
  if v->'self' <> '{"rank": 5, "value": 12, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED level self %', v->'self'; end if;
  perform pg_temp.ok('level: 40 > 30 = 30 = 30 (ranks 2,2,2; 09:00, 10:00, no time last) > 12 (rank 5); self rank 5');
end $$;

-- 8. QA account (leaderboard_hidden) is never listed, sees itself unranked ----------------------------------------------
do $$
declare
  c jsonb := pg_temp.coins(pg_temp.u('d4')); s jsonb := pg_temp.streak(pg_temp.u('d4')); l jsonb := pg_temp.level(pg_temp.u('d4'));
begin
  if pg_temp.flat(c) || pg_temp.flat(s) || pg_temp.flat(l) like '%qa_delta%' then raise exception 'CHECK_FAILED hidden account listed'; end if;
  if c->'self' <> '{"rank": null, "value": 100, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED hidden coins self %', c->'self'; end if;
  if s->'self' <> '{"rank": null, "value": 1, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED hidden streak self %', s->'self'; end if;
  if l->'self' <> '{"rank": null, "value": 99, "hasUsername": true}'::jsonb then raise exception 'CHECK_FAILED hidden level self %', l->'self'; end if;
  perform pg_temp.ok('QA hidden: not listed on any board, own row rank null with its real value');
end $$;

-- 9. No username: never listed, own row says so ------------------------------------------------------------------------
do $$
declare
  c jsonb := pg_temp.coins(pg_temp.u('e5')); s jsonb := pg_temp.streak(pg_temp.u('e5')); l jsonb := pg_temp.level(pg_temp.u('e5'));
begin
  if jsonb_array_length(c->'rows') <> 5 or jsonb_array_length(s->'rows') <> 4 or jsonb_array_length(l->'rows') <> 5 then
    raise exception 'CHECK_FAILED unnamed account listed';
  end if;
  if c->'self' <> '{"rank": null, "value": 22, "hasUsername": false}'::jsonb then raise exception 'CHECK_FAILED unnamed coins self %', c->'self'; end if;
  if s->'self' <> '{"rank": null, "value": 2, "hasUsername": false}'::jsonb then raise exception 'CHECK_FAILED unnamed streak self %', s->'self'; end if;
  if l->'self' <> '{"rank": null, "value": 50, "hasUsername": false}'::jsonb then raise exception 'CHECK_FAILED unnamed level self %', l->'self'; end if;
  perform pg_temp.ok('no username: not listed, own row hasUsername false with its real value');
end $$;

-- 10. Zero / missing rows / other mode / no profile ---------------------------------------------------------------------
do $$
declare
  c jsonb := pg_temp.coins(pg_temp.u('f6')); s jsonb := pg_temp.streak(pg_temp.u('f6')); l jsonb := pg_temp.level(pg_temp.u('f6'));
  zero jsonb := '{"rank": null, "value": 0, "hasUsername": true}';
  none jsonb := '{"rank": null, "value": 0, "hasUsername": false}';
begin
  if pg_temp.flat(c) || pg_temp.flat(s) || pg_temp.flat(l) like '%foxtrot%' then raise exception 'CHECK_FAILED foxtrot listed'; end if;
  if c->'self' <> zero or s->'self' <> zero or l->'self' <> zero then
    raise exception 'CHECK_FAILED zero self % % %', c->'self', s->'self', l->'self';
  end if;
  if pg_temp.coins('00000000-0000-0000-0000-000000000099')->'self' <> none
     or pg_temp.streak('00000000-0000-0000-0000-000000000099')->'self' <> none
     or pg_temp.level('00000000-0000-0000-0000-000000000099')->'self' <> none then
    raise exception 'CHECK_FAILED no-profile self';
  end if;
  perform pg_temp.ok('zero coins, no daily finish, a non-endless level row (80), no profile: not listed, own value 0');
end $$;

-- 11. No caller: rows only, self null, nobody flagged ----------------------------------------------------------------
do $$
declare c jsonb := pg_temp.coins(null); s jsonb := pg_temp.streak(null); l jsonb := pg_temp.level(null);
begin
  if c->'self' <> 'null'::jsonb or s->'self' <> 'null'::jsonb or l->'self' <> 'null'::jsonb then
    raise exception 'CHECK_FAILED self not null without a caller';
  end if;
  if pg_temp.flat(c) || pg_temp.flat(s) || pg_temp.flat(l) like '%:true%' then raise exception 'CHECK_FAILED a row flagged without a caller'; end if;
  perform pg_temp.ok('no caller: self null, no row flagged, on all three boards');
end $$;

-- 12. Answer carries no account id or event data ----------------------------------------------------------------------
do $$
declare v jsonb;
begin
  foreach v in array array[pg_temp.coins(pg_temp.u('a1')), pg_temp.streak(pg_temp.u('a1')), pg_temp.level(pg_temp.u('a1'))] loop
    if (select string_agg(k, ',' order by k) from jsonb_object_keys(v) k) <> 'rows,self'
       or (select string_agg(k, ',' order by k) from jsonb_object_keys(v->'rows'->0) k) <> 'isRequestingUser,rank,username,value'
       or (select string_agg(k, ',' order by k) from jsonb_object_keys(v->'self') k) <> 'hasUsername,rank,value'
       or v::text like '%00000000-%' or v::text like '%2026-%' then
      raise exception 'CHECK_FAILED answer shape %', v;
    end if;
  end loop;
  perform pg_temp.ok('answer keys exactly rows/self, rank/username/value/isRequestingUser; no user id or day leaves');
end $$;

-- 13. A future spend (another kind) never lowers a lifetime total ------------------------------------------------------
reset role;
alter table mazer.mazer_coin_events drop constraint mazer_coin_events_kind_check;
insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level)
  values (pg_temp.u('c3')::uuid, 'L2:3:900', 'spend', 1, 2);
set local role authenticated;
do $$
begin
  if pg_temp.coins(pg_temp.u('c3'))->'self' <> '{"rank": 1, "value": 20, "hasUsername": true}'::jsonb then
    raise exception 'CHECK_FAILED spend row changed the lifetime total %', pg_temp.coins(pg_temp.u('c3'))->'self';
  end if;
  perform pg_temp.ok('lifetime: a non-grant row (future spend) is not counted');
end $$;

-- 14. Hiding an account re-ranks the rest (same population rule as the live board; competition ranks) --------------
reset role;
update mazer.mazer_profiles set leaderboard_hidden = true where user_id = pg_temp.u('b2')::uuid;
set local role authenticated;
do $$
begin
  if pg_temp.flat(pg_temp.coins(pg_temp.u('a1'))) <> '1:charlie:20:false,2:alpha:12:true,2:golf:12:false,4:hotel:7:false'
     or pg_temp.flat(pg_temp.streak(pg_temp.u('a1'))) <> '1:charlie:5:false,2:alpha:3:true,3:golf:1:false'
     or pg_temp.flat(pg_temp.level(pg_temp.u('a1'))) <> '1:golf:40:false,2:alpha:30:true,2:charlie:30:false,4:hotel:12:false' then
    raise exception 'CHECK_FAILED re-rank % | % | %', pg_temp.flat(pg_temp.coins(pg_temp.u('a1'))),
      pg_temp.flat(pg_temp.streak(pg_temp.u('a1'))), pg_temp.flat(pg_temp.level(pg_temp.u('a1')));
  end if;
  perform pg_temp.ok('hiding bravo: ranks recomputed without it on all three boards (coins 1,2,2,4; streak 1,2,3; level 1,2,2,4)');
end $$;
reset role;
update mazer.mazer_profiles set leaderboard_hidden = false where user_id = pg_temp.u('b2')::uuid;

-- 15. N is bounded 1..100, default 50; a tie that straddles row N is cut at N rows; self rank given beyond N ---------
insert into auth.users (id) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 120) g;
insert into mazer.mazer_profiles (user_id, username) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g from generate_series(1, 120) g;
insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level)
  select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'L2:9:' || g, 'grant', 1, 2 from generate_series(1, 120) g;
insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves, move_list, streak, rank_settled, best_try)
  select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, date '2026-12-18', 1, 'finished',
         timestamptz '2026-12-18 12:00:00+00', timestamptz '2026-12-18 12:01:00+00', 60000, 20, repeat('R', 20), 1, true, 1
  from generate_series(1, 120) g;
insert into mazer.mazer_progression_states (user_id, player_level, level_reached_at)
  select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 5, timestamptz '2026-12-12 00:00:00+00' from generate_series(1, 120) g;
set local role authenticated;
do $$
declare last_of_100 jsonb := pg_temp.coins(null, 1000)->'rows'->99;
begin
  if jsonb_array_length(pg_temp.coins(null, 1000)->'rows') <> 100 or jsonb_array_length(pg_temp.streak(null, 1000)->'rows') <> 100
     or jsonb_array_length(pg_temp.level(null, 1000)->'rows') <> 100 then raise exception 'CHECK_FAILED upper bound'; end if;
  if jsonb_array_length(pg_temp.coins(null, null)->'rows') <> 50 or jsonb_array_length(pg_temp.level(null, null)->'rows') <> 50 then
    raise exception 'CHECK_FAILED default 50';
  end if;
  if jsonb_array_length(pg_temp.coins(null, 0)->'rows') <> 1 or jsonb_array_length(pg_temp.streak(null, -5)->'rows') <> 1 then
    raise exception 'CHECK_FAILED lower bound';
  end if;
  if pg_temp.flat(pg_temp.coins(null, 1)) <> '1:charlie:20:false' then raise exception 'CHECK_FAILED top 1'; end if;
  -- 121-way tie on 1 coin (rank 6) straddles row 7: rows 6-7 are the first two tied names in username order.
  if pg_temp.flat(pg_temp.coins(null, 7)) <> '1:charlie:20:false,2:alpha:12:false,2:bravo:12:false,2:golf:12:false,5:hotel:7:false,6:bulk1:1:false,6:bulk10:1:false' then
    raise exception 'CHECK_FAILED coins straddle %', pg_temp.flat(pg_temp.coins(null, 7));
  end if;
  if last_of_100->>'rank' <> '6' then raise exception 'CHECK_FAILED row 100 rank %', last_of_100; end if;
  -- golf ties 120 bulk accounts on streak 1 (same day): rank 4 for all, golf first by user_id.
  if pg_temp.flat(pg_temp.streak(null, 5)) <> '1:charlie:5:false,2:bravo:3:false,2:alpha:3:false,4:golf:1:false,4:bulk1:1:false' then
    raise exception 'CHECK_FAILED streak straddle %', pg_temp.flat(pg_temp.streak(null, 5));
  end if;
  if pg_temp.coins('00000000-0000-0000-0001-000000000120', 1)->'self' <> '{"rank": 6, "value": 1, "hasUsername": true}'::jsonb
     or pg_temp.streak('00000000-0000-0000-0001-000000000120', 1)->'self' <> '{"rank": 4, "value": 1, "hasUsername": true}'::jsonb
     or pg_temp.level('00000000-0000-0000-0001-000000000120', 1)->'self' <> '{"rank": 6, "value": 5, "hasUsername": true}'::jsonb then
    raise exception 'CHECK_FAILED self rank beyond N';
  end if;
  perform pg_temp.ok('N: 1000 -> 100, null -> 50, 0 and -5 -> 1; a 120-way tie is cut at row N; self keeps the shared rank beyond N');
end $$;

-- 16. Read-only: a call writes nothing ----------------------------------------------------------------------------------
reset role;
do $$
declare before_n text; after_n text;
begin
  select concat_ws('/', (select count(*) from mazer.mazer_coin_events), (select count(*) from mazer.mazer_streak_states),
    (select count(*) from mazer.mazer_daily_attempts), (select count(*) from mazer.mazer_progression_states),
    (select count(*) from mazer.mazer_profiles)) into before_n;
  perform pg_temp.coins(pg_temp.u('a1'));
  perform pg_temp.streak(pg_temp.u('a1'));
  perform pg_temp.level(pg_temp.u('a1'));
  select concat_ws('/', (select count(*) from mazer.mazer_coin_events), (select count(*) from mazer.mazer_streak_states),
    (select count(*) from mazer.mazer_daily_attempts), (select count(*) from mazer.mazer_progression_states),
    (select count(*) from mazer.mazer_profiles)) into after_n;
  if before_n <> after_n then raise exception 'CHECK_FAILED a board call changed rows % -> %', before_n, after_n; end if;
  perform pg_temp.ok('read-only: row counts of all five source tables unchanged by the three calls');
end $$;

rollback;
