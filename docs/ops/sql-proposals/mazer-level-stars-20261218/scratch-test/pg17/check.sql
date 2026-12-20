-- Behaviour + access checks for apply.sql, run after the apply as the runner role (pglite runner today; written to be
-- psql-compatible for a later PG17 scratch-pg.mjs pair --check run).
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass.
-- The whole file runs in one transaction that is rolled back at the end, so the table is empty again for the rollback.
-- Users from seed.sql: A ..a1, B ..b2, C ..c3 (no star rows).
\set ON_ERROR_STOP 1
begin;

create function pg_temp.stars(p_uid text, p_levels jsonb) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, true);
  return mazer.mazer_level_stars_sync_v1(p_uid::uuid, p_levels);
end $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
-- Expect the call to be refused with the given sqlstate and to leave the row count unchanged.
create function pg_temp.refused(p_uid text, p_levels jsonb, p_code text) returns void language plpgsql as $$
declare before_rows bigint := (select count(*) from mazer.mazer_level_stars);
begin
  begin
    perform pg_temp.stars(p_uid, p_levels);
    raise exception 'CHECK_FAILED accepted: %', left(p_levels::text, 120);
  exception when others then
    if sqlstate <> p_code then raise exception 'CHECK_FAILED % gave sqlstate % (want %): %', left(p_levels::text, 120), sqlstate, p_code, sqlerrm; end if;
  end;
  if (select count(*) from mazer.mazer_level_stars) <> before_rows then raise exception 'CHECK_FAILED a refused call wrote a row'; end if;
end $$;

-- 1. Catalog shape ---------------------------------------------------------------------------------------------------
do $$
declare t constant text := 'mazer.mazer_level_stars'; f constant text := 'mazer.mazer_level_stars_sync_v1(uuid,jsonb)';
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
  if (select count(*) from pg_attribute a where a.attrelid = t::regclass and a.attnum > 0 and not a.attisdropped) <> 7 then
    raise exception 'CHECK_FAILED column count changed';
  end if;
  perform pg_temp.ok('table: no client privilege, service_role select-only, RLS on, no policy, cascade, 7 columns');
  if not has_function_privilege('authenticated', f, 'execute') then raise exception 'CHECK_FAILED authenticated cannot execute'; end if;
  if has_function_privilege('anon', f, 'execute') then raise exception 'CHECK_FAILED anon can execute'; end if;
  if has_function_privilege('service_role', f, 'execute') then raise exception 'CHECK_FAILED service_role can execute'; end if;
  if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                 and 'search_path=""' = any (p.proconfig) and 'lock_timeout=3s' = any (p.proconfig)) then
    raise exception 'CHECK_FAILED not security definer with empty search_path and lock_timeout';
  end if;
  perform pg_temp.ok('function: authenticated only, security definer, search_path empty, lock_timeout 3s');
end $$;

-- 2. Account binding -------------------------------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  begin
    perform mazer.mazer_level_stars_sync_v1('00000000-0000-0000-0000-0000000000b2', '[{"level":1,"stars":3,"bestMoves":10,"par":10}]');
    raise exception 'CHECK_FAILED push for another account was accepted';
  exception when sqlstate '28000' then null; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform mazer.mazer_level_stars_sync_v1('00000000-0000-0000-0000-0000000000a1', '[]');
    raise exception 'CHECK_FAILED call without a session was accepted';
  exception when sqlstate '28000' then null; end;
  if (select count(*) from mazer.mazer_level_stars) <> 0 then raise exception 'CHECK_FAILED binding refusal wrote'; end if;
  perform pg_temp.ok('28000 on mismatched or missing account, nothing written');
end $$;

-- 3. Pure pull -------------------------------------------------------------------------------------------------------
do $$
declare r jsonb := pg_temp.stars('00000000-0000-0000-0000-0000000000a1', '[]');
begin
  if r <> '{"levels":[],"total":0}'::jsonb then raise exception 'CHECK_FAILED empty pull answer %', r; end if;
  if (select count(*) from mazer.mazer_level_stars) <> 0 then raise exception 'CHECK_FAILED pull wrote'; end if;
  perform pg_temp.ok('[] is a pure pull: {levels:[],total:0}, no row');
end $$;

-- 4. Push, better-only merge, duplicates, answer shape --------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000a1'; r jsonb;
begin
  -- par 10: 3 stars <= 11, 2 stars <= 15, else 1.
  r := pg_temp.stars(a, '[{"level":2,"stars":2,"bestMoves":14,"par":10},{"level":1,"stars":3,"bestMoves":11,"par":10}]');
  if r <> '{"levels":[{"level":1,"stars":3,"bestMoves":11,"par":10},{"level":2,"stars":2,"bestMoves":14,"par":10}],"total":5}'::jsonb then
    raise exception 'CHECK_FAILED first push answer %', r;
  end if;
  -- Worse (fewer stars) and equal results are no-ops.
  r := pg_temp.stars(a, '[{"level":1,"stars":1,"bestMoves":40,"par":10},{"level":2,"stars":2,"bestMoves":14,"par":10}]');
  if r -> 'levels' -> 0 ->> 'bestMoves' <> '11' or r -> 'levels' -> 1 ->> 'bestMoves' <> '14' then raise exception 'CHECK_FAILED worse result moved a row %', r; end if;
  -- Same stars, fewer moves wins; more stars wins even with more moves (different par / board).
  r := pg_temp.stars(a, '[{"level":2,"stars":2,"bestMoves":12,"par":10},{"level":1,"stars":3,"bestMoves":10,"par":10}]');
  if r -> 'levels' -> 0 ->> 'bestMoves' <> '10' or r -> 'levels' -> 1 ->> 'bestMoves' <> '12' then raise exception 'CHECK_FAILED fewer moves did not win %', r; end if;
  r := pg_temp.stars(a, '[{"level":2,"stars":3,"bestMoves":21,"par":20}]');
  if r -> 'levels' -> 1 <> '{"level":2,"stars":3,"bestMoves":21,"par":20}'::jsonb or (r ->> 'total')::int <> 6 then raise exception 'CHECK_FAILED more stars did not win %', r; end if;
  -- Same stars and moves, lower par wins.
  r := pg_temp.stars(a, '[{"level":2,"stars":3,"bestMoves":21,"par":19}]');
  if r -> 'levels' -> 1 ->> 'par' <> '19' then raise exception 'CHECK_FAILED lower par did not win %', r; end if;
  -- Duplicates of one level in one call collapse to the best.
  r := pg_temp.stars(a, '[{"level":7,"stars":1,"bestMoves":30,"par":10},{"level":7,"stars":3,"bestMoves":10,"par":10},{"level":7,"stars":2,"bestMoves":13,"par":10}]');
  if r -> 'levels' -> 2 <> '{"level":7,"stars":3,"bestMoves":10,"par":10}'::jsonb then raise exception 'CHECK_FAILED duplicates did not collapse to the best %', r; end if;
  -- Other accounts see none of A's rows.
  r := pg_temp.stars('00000000-0000-0000-0000-0000000000b2', '[]');
  if r <> '{"levels":[],"total":0}'::jsonb then raise exception 'CHECK_FAILED B sees A rows %', r; end if;
  perform pg_temp.ok('better-only merge (stars, then moves, then par), duplicates collapse, answers only the caller, total = star sum');
end $$;

-- 5. Validation (22023, nothing written) -----------------------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000c3';
begin
  perform pg_temp.refused(a, '{}', '22023');
  perform pg_temp.refused(a, 'null', '22023');
  perform pg_temp.refused(a, '[1]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":3,"bestMoves":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":"1","stars":3,"bestMoves":10,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":0,"stars":3,"bestMoves":10,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":100001,"stars":3,"bestMoves":10,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":4,"bestMoves":10,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":0,"bestMoves":10,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":3,"bestMoves":0,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":1,"bestMoves":1000001,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":3,"bestMoves":10,"par":-1}]', '22023');
  perform pg_temp.refused(a, '[{"level":1.5,"stars":3,"bestMoves":10,"par":10}]', '22023');
  -- Rule mismatches: 3 stars claimed for 12 moves on par 10 (limit 11); 2 claimed for 16 (limit 15); 1 claimed for 11.
  perform pg_temp.refused(a, '[{"level":1,"stars":3,"bestMoves":12,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":2,"bestMoves":16,"par":10}]', '22023');
  perform pg_temp.refused(a, '[{"level":1,"stars":1,"bestMoves":11,"par":10}]', '22023');
  -- One bad item refuses the whole call (the good one is not written).
  perform pg_temp.refused(a, '[{"level":1,"stars":3,"bestMoves":10,"par":10},{"level":2,"stars":3,"bestMoves":99,"par":10}]', '22023');
  -- 201 items; > 16384 bytes.
  perform pg_temp.refused(a, (select jsonb_agg(jsonb_build_object('level', g, 'stars', 3, 'bestMoves', 10, 'par', 10)) from generate_series(1, 201) g), '22023');
  perform pg_temp.refused(a, (select jsonb_agg(jsonb_build_object('level', g, 'stars', 3, 'bestMoves', 10, 'par', 10, 'pad', repeat('x', 100))) from generate_series(1, 150) g), '22023');
  perform pg_temp.ok('22023 on bad shape, ranges, non-integers, rule mismatch, mixed batch, 201 items, >16384 bytes; nothing written');
end $$;

-- 6. Rule edges and limits accepted ----------------------------------------------------------------------------------
do $$
declare a constant text := '00000000-0000-0000-0000-0000000000c3'; r jsonb;
begin
  -- par 1: 3 <= 2, 2 <= 2, else 1. par 7: 3 <= 8, 2 <= 11. par 1000000 max.
  r := pg_temp.stars(a, '[{"level":1,"stars":3,"bestMoves":2,"par":1},{"level":2,"stars":1,"bestMoves":3,"par":1},{"level":3,"stars":3,"bestMoves":8,"par":7},{"level":4,"stars":2,"bestMoves":11,"par":7},{"level":5,"stars":1,"bestMoves":12,"par":7},{"level":100000,"stars":3,"bestMoves":1000000,"par":1000000}]');
  if jsonb_array_length(r -> 'levels') <> 6 or (r ->> 'total')::int <> 13 then raise exception 'CHECK_FAILED rule edges %', r; end if;
  -- Exactly 200 items is accepted (client batch size).
  r := pg_temp.stars('00000000-0000-0000-0000-0000000000b2', (select jsonb_agg(jsonb_build_object('level', g, 'stars', 3, 'bestMoves', 10, 'par', 10)) from generate_series(1, 200) g));
  if jsonb_array_length(r -> 'levels') <> 200 then raise exception 'CHECK_FAILED 200 items not accepted'; end if;
  perform pg_temp.ok('rule edges at par 1 / 7 / 1000000 and a 200-item batch accepted');
end $$;

-- 7. Direct table access is denied to client roles -------------------------------------------------------------------
set role authenticated;
do $$
begin
  begin
    perform 1 from mazer.mazer_level_stars;
    raise exception 'CHECK_FAILED authenticated read the table';
  exception when insufficient_privilege then null; end;
  begin
    insert into mazer.mazer_level_stars (user_id, level, stars, best_moves, par) values ('00000000-0000-0000-0000-0000000000a1', 9, 3, 1, 1);
    raise exception 'CHECK_FAILED authenticated wrote the table';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$
begin
  begin
    perform mazer.mazer_level_stars_sync_v1('00000000-0000-0000-0000-0000000000a1', '[]');
    raise exception 'CHECK_FAILED anon executed the function';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin perform pg_temp.ok('client roles: no direct read/write; anon cannot execute'); end $$;

-- 8. Account delete cascades ----------------------------------------------------------------------------------------
do $$
begin
  delete from auth.users where id = '00000000-0000-0000-0000-0000000000b2';
  if exists (select 1 from mazer.mazer_level_stars where user_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'CHECK_FAILED rows survived account delete';
  end if;
  perform pg_temp.ok('account delete cascades to its star rows');
end $$;

rollback;
