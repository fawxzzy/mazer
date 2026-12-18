-- Level star ratings follow the ACCOUNT, not the device (stars preview, `?stars=on`). PROPOSED, NOT APPLIED.
-- Draft of 2026-12-18. Needs Zac's box on this file's sha256 before any apply; nothing here has touched production.
--
-- New objects only. Nothing existing is altered, no live function body is replaced, so no md5 guard is needed
-- (mazer_reset_progression, mazer_complete_level, the coin/seen/mail sync functions and the username/auth SQL are untouched).
--
--   1. mazer.mazer_level_stars          ONE row per (account, level): the best result the client keeps in
--                                       `mazer.stars.v1:user:<id>` (stars 1-3, best_moves, par).
--   2. mazer.mazer_level_stars_sync_v1(p_expected_user_id, p_levels)
--                                       push + pull in one call: each pushed level is upserted only when it is BETTER
--                                       than the stored row (more stars, then fewer moves, then lower par: the client's
--                                       isLevelStarRecordBetter order) and the call answers every level of the caller
--                                       plus the star total. `[]` is a pure pull and writes nothing.
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy. The only path is the
-- SECURITY DEFINER function (search_path '', lock_timeout 3s), which takes the user id from auth.uid() only and refuses
-- a mismatched p_expected_user_id (28000, same contract as the coin/seen/mail sync). service_role may SELECT (support
-- reads). Rows go with the account (ON DELETE CASCADE).
--
-- Validation (all refusals are 22023 and write nothing; error text never echoes the payload):
--   * p_levels is a JSON array of at most 200 items and at most 16384 bytes;
--   * each item is an object with whole numbers level 1..100000, stars 1..3, bestMoves 1..1000000, par 1..1000000;
--   * stars must equal the Balanced rule for (bestMoves, par): 3 when bestMoves <= par + ceil(par/10),
--     2 when bestMoves <= ceil(1.5 * par), else 1 (src/legacy-runtime/legacyLevelStars.ts). A client cannot store
--     3 stars for a 1000-move run. par itself is client-planned and cannot be checked here (stated limit).
--   * the same level twice in one call: the best of the duplicates is used (distinct on, same order as above).
--
-- Privacy: no PII. Level numbers and move counts only. No IP, device id, user agent, address or free text.
--
-- Locks: the foreign key takes SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT (same as the coin/seen
-- and mail apply). lock_timeout 3s bounds the queue wait; a blocked apply fails and changes nothing. Apply in a
-- low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_STARS_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_STARS_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_STARS_PREIMAGE_MISSING_AUTH_UID';
  end if;
  -- New objects only: never adopt an existing table or function of these names (any shape), never re-run.
  if to_regclass('mazer.mazer_level_stars') is not null then
    raise exception 'MAZER_STARS_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname = 'mazer_level_stars_sync_v1'
  ) then
    raise exception 'MAZER_STARS_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. The rows --------------------------------------------------------------------------------------------------------

create table mazer.mazer_level_stars (
  user_id uuid not null references auth.users (id) on delete cascade,
  level integer not null,
  stars smallint not null,
  best_moves integer not null,
  par integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mazer_level_stars_pkey primary key (user_id, level),
  constraint mazer_level_stars_level_check check (level between 1 and 100000),
  constraint mazer_level_stars_stars_check check (stars between 1 and 3),
  constraint mazer_level_stars_best_moves_check check (best_moves between 1 and 1000000),
  constraint mazer_level_stars_par_check check (par between 1 and 1000000)
);

comment on table mazer.mazer_level_stars is
  'Best star rating per account and level (stars preview). Better-only upsert. Written only by mazer_level_stars_sync_v1.';
comment on column mazer.mazer_level_stars.best_moves is
  'Fewest moves the player finished this level in (with the stars it earned).';
comment on column mazer.mazer_level_stars.par is
  'Planned shortest route for the board the best run was played on (client-planned).';

-- Client roles: nothing. RLS on (not forced), no policy. Support reads through service_role.
revoke all on table mazer.mazer_level_stars from public, anon, authenticated, service_role;
grant select on table mazer.mazer_level_stars to service_role;
alter table mazer.mazer_level_stars enable row level security;

-- 2. Push + pull ----------------------------------------------------------------------------------------------------

create function mazer.mazer_level_stars_sync_v1(p_expected_user_id uuid, p_levels jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_max_bytes constant integer := 16384;
  c_max_items constant integer := 200;
  v_user_id uuid := (select auth.uid());
  v_item jsonb;
  v_level integer;
  v_stars integer;
  v_moves integer;
  v_par integer;
  v_rule integer;
  v_levels jsonb;
  v_total bigint;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_level_stars_sync_v1 account mismatch' using errcode = '28000';
  end if;
  if p_levels is null or pg_catalog.jsonb_typeof(p_levels) <> 'array' then
    raise exception 'MAZER_STARS_BAD_PAYLOAD' using errcode = '22023';
  end if;
  if pg_catalog.octet_length(p_levels::text) > c_max_bytes then
    raise exception 'MAZER_STARS_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_levels) > c_max_items then
    raise exception 'MAZER_STARS_TOO_MANY_ITEMS' using errcode = '22023';
  end if;

  -- Validate every item before writing anything: one bad item refuses the whole call.
  for v_item in select e from pg_catalog.jsonb_array_elements(p_levels) as e loop
    if pg_catalog.jsonb_typeof(v_item) <> 'object'
       or pg_catalog.jsonb_typeof(v_item -> 'level') is distinct from 'number'
       or pg_catalog.jsonb_typeof(v_item -> 'stars') is distinct from 'number'
       or pg_catalog.jsonb_typeof(v_item -> 'bestMoves') is distinct from 'number'
       or pg_catalog.jsonb_typeof(v_item -> 'par') is distinct from 'number'
       or (v_item ->> 'level') !~ '^[0-9]{1,6}$'
       or (v_item ->> 'stars') !~ '^[0-9]{1,6}$'
       or (v_item ->> 'bestMoves') !~ '^[0-9]{1,7}$'
       or (v_item ->> 'par') !~ '^[0-9]{1,7}$' then
      raise exception 'MAZER_STARS_BAD_ITEM' using errcode = '22023';
    end if;
    v_level := (v_item ->> 'level')::integer;
    v_stars := (v_item ->> 'stars')::integer;
    v_moves := (v_item ->> 'bestMoves')::integer;
    v_par := (v_item ->> 'par')::integer;
    if v_level not between 1 and 100000
       or v_stars not between 1 and 3
       or v_moves not between 1 and 1000000
       or v_par not between 1 and 1000000 then
      raise exception 'MAZER_STARS_BAD_ITEM' using errcode = '22023';
    end if;
    -- Balanced rule (integer form of par + ceil(par * 0.1) and ceil(par * 1.5)).
    v_rule := case
      when v_moves <= v_par + (v_par + 9) / 10 then 3
      when v_moves <= (3 * v_par + 1) / 2 then 2
      else 1 end;
    if v_stars <> v_rule then
      raise exception 'MAZER_STARS_RULE_MISMATCH' using errcode = '22023';
    end if;
  end loop;

  -- Better-only upsert; duplicates of one level collapse to their best first. A pure pull ([]) writes nothing.
  if pg_catalog.jsonb_array_length(p_levels) > 0 then
    insert into mazer.mazer_level_stars as t (user_id, level, stars, best_moves, par)
    select distinct on (x.level) v_user_id, x.level, x.stars, x.best_moves, x.par
    from (
      select (e ->> 'level')::integer as level,
             (e ->> 'stars')::smallint as stars,
             (e ->> 'bestMoves')::integer as best_moves,
             (e ->> 'par')::integer as par
      from pg_catalog.jsonb_array_elements(p_levels) as e
    ) as x
    order by x.level, x.stars desc, x.best_moves asc, x.par asc
    on conflict (user_id, level) do update set
      stars = excluded.stars,
      best_moves = excluded.best_moves,
      par = excluded.par,
      updated_at = pg_catalog.now()
    -- Only when strictly better: a re-sent or worse result is a no-op (no dead tuple, never backwards).
    where excluded.stars > t.stars
       or (excluded.stars = t.stars and excluded.best_moves < t.best_moves)
       or (excluded.stars = t.stars and excluded.best_moves = t.best_moves and excluded.par < t.par);
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'level', s.level, 'stars', s.stars, 'bestMoves', s.best_moves, 'par', s.par) order by s.level), '[]'::jsonb),
         coalesce(sum(s.stars), 0)
    into v_levels, v_total
  from mazer.mazer_level_stars s
  where s.user_id = v_user_id;

  return pg_catalog.jsonb_build_object('levels', v_levels, 'total', v_total);
end;
$$;

revoke all on function mazer.mazer_level_stars_sync_v1(uuid, jsonb) from public, anon, service_role;
grant execute on function mazer.mazer_level_stars_sync_v1(uuid, jsonb) to authenticated;

comment on function mazer.mazer_level_stars_sync_v1(uuid, jsonb) is
  'Auth-bound push+pull of the caller''s best star rating per level. Better-only upsert; [] is a pure pull.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected access --------------------------------

do $postcondition$
declare
  v_table constant text := 'mazer.mazer_level_stars';
  v_fn constant text := 'mazer.mazer_level_stars_sync_v1(uuid,jsonb)';
begin
  if has_table_privilege('anon', v_table, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', v_table, 'select,insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_STARS_POSTCONDITION_CLIENT_TABLE_PRIVILEGE';
  end if;
  if not has_table_privilege('service_role', v_table, 'select')
     or has_table_privilege('service_role', v_table, 'insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_STARS_POSTCONDITION_SERVICE_ROLE';
  end if;
  if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_table::regclass)
     or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = v_table::regclass) then
    raise exception 'MAZER_STARS_POSTCONDITION_RLS';
  end if;
  if not has_function_privilege('authenticated', v_fn, 'execute')
     or has_function_privilege('anon', v_fn, 'execute')
     or has_function_privilege('service_role', v_fn, 'execute') then
    raise exception 'MAZER_STARS_POSTCONDITION_FUNCTION_ACL';
  end if;
end;
$postcondition$;

commit;
