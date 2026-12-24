-- Daily streak claim pays SPENDABLE coins (Zac's pick 2026-12-19 "Pay out on tap"). PROPOSED, NOT APPLIED.
-- Draft of 2026-12-19. Needs Zac's box on this file's sha256 before any apply; nothing here has touched production.
-- Replaces decision 3 of docs/ops/sql-proposals/mazer-streak-claim-20261219/README.md ("claims pay no spendable coins").
--
-- What changes: the coin balance the two live coin functions return becomes
--     ledger sum (mazer.mazer_coin_events, unchanged)  +  coalesce(the caller's mazer_streak_states.claimed_coins_total, 0)
-- in BOTH places it is computed:
--   1. mazer.mazer_coin_sync_v1(uuid, jsonb)   push answer `balance`
--   2. mazer.mazer_coin_state_v1(uuid)         pull answer `balance`
-- Each function is CREATE OR REPLACE'd with the body applied on 2026-12-12 (mazer-coin-seen-sync-20261211/apply.sql,
-- sha256 c44a6c53...) byte for byte except the one `'balance', ...` line, which gains the claims term on a second line.
-- Same signature, same return type, same SECURITY DEFINER, search_path '', lock_timeout (sync only, as live), volatility
-- (state stable, sync volatile, as live). CREATE OR REPLACE keeps the owner and the grants (authenticated EXECUTE only);
-- the postcondition re-checks them. The `levels` answer stays ledger-only (claims are not level-bound).
-- Also refreshed: the column comment on mazer_streak_states.claimed_coins_total (it said "NOT yet part of the spendable
-- balance"); rollback.sql restores the old text.
--
-- NOT touched: mazer.mazer_coin_events (its checks force amount = 1, level >= 2 and an L<level>:<seed>:<cell> event id,
-- so a claim cannot be a ledger row), the streak functions (claim still pays a flat 3 once per UTC day, after a play),
-- mazer_seen_sync_v1, every other object. No table, column, index, grant or row is created, changed or deleted.
--
-- Guard (MAZER-SQL-CHANGE-PROCESS rule 2): the preflight refuses unless md5(prosrc) of BOTH live bodies equals the md5 of
-- the applied 2026-12-12 bodies (LF, as committed and applied; a fresh live preimage must confirm it before the box),
-- and mazer.mazer_streak_states exists with user_id uuid (primary key) and claimed_coins_total integer. A second run is
-- refused (MAZER_STREAKPAY_ALREADY_APPLIED). The postcondition pins the md5 of the two new bodies and their ACL/config.
--
-- Known limit (README, "The 3-coin/day hole"): a play is taken on the signed-in client's word, so after this apply a
-- script can mint 3 SPENDABLE coins per UTC day per account. The mitigation is an owner decision, not chosen here.
--
-- Rollback order: roll THIS proposal back BEFORE the streak-claim rollback (that one drops mazer_streak_states when it is
-- empty, and these two functions would then fail with 42P01 on every coin push and pull).
--
-- Locks: CREATE OR REPLACE FUNCTION locks only the two pg_proc rows; the COMMENT takes ShareUpdateExclusive on
-- mazer_streak_states (does not block claims or plays); nothing on mazer_coin_events or auth.users (measured, PG17 run
-- section F). Calls already
-- running finish on the old body; the next call uses the new one. lock_timeout 3s bounds any wait.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
declare
  c_state_before constant text := 'ba14f2c1aefaa2ec70552ef689168b51';
  c_sync_before constant text := 'aa0722f22f292c156c3f09e04e3dab77';
  c_state_after constant text := '9057c7abd86dd980f8db257229df6ccc';
  c_sync_after constant text := '0858cba14f09780c064bec27e27c7b5f';
  v_state text;
  v_sync text;
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_STREAKPAY_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('mazer.mazer_coin_events') is null then
    raise exception 'MAZER_STREAKPAY_PREIMAGE_MISSING_COIN_LEDGER';
  end if;
  -- The streak table must exist with the two columns the new balance reads, and user_id must be its primary key
  -- (the claims term is a scalar subquery: at most one row per account). to_regclass, never a ::regclass cast: the cast
  -- errors with 42P01 before this guard can raise its own code (caught by the PG17 refusal run).
  if to_regclass('mazer.mazer_streak_states') is null
     or (select count(*) from pg_catalog.pg_attribute a
          where a.attrelid = to_regclass('mazer.mazer_streak_states') and a.attnum > 0 and not a.attisdropped
            and ((a.attname = 'user_id' and a.atttypid = 'uuid'::regtype)
              or (a.attname = 'claimed_coins_total' and a.atttypid = 'integer'::regtype))) <> 2
     or not exists (
          select 1 from pg_catalog.pg_constraint k
          join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
          where k.conrelid = to_regclass('mazer.mazer_streak_states') and k.contype = 'p'
            and pg_catalog.array_length(k.conkey, 1) = 1 and a.attname = 'user_id') then
    raise exception 'MAZER_STREAKPAY_PREIMAGE_MISSING_STREAK_STATES';
  end if;

  select pg_catalog.md5(p.prosrc) into v_state from pg_catalog.pg_proc p
   where p.oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)');
  select pg_catalog.md5(p.prosrc) into v_sync from pg_catalog.pg_proc p
   where p.oid = to_regprocedure('mazer.mazer_coin_sync_v1(uuid,jsonb)');
  if v_state is null or v_sync is null then
    raise exception 'MAZER_STREAKPAY_PREIMAGE_MISSING_FUNCTION';
  end if;
  if v_state = c_state_after and v_sync = c_sync_after then
    raise exception 'MAZER_STREAKPAY_ALREADY_APPLIED';
  end if;
  if v_state <> c_state_before or v_sync <> c_sync_before then
    raise exception 'MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH state=% sync=%', v_state, v_sync;
  end if;
end;
$preflight$;

-- 1. Push coin grants: body as applied 2026-12-12, only the `balance` expression changed ---------------------------

create or replace function mazer.mazer_coin_sync_v1(p_expected_user_id uuid, p_events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_max_events constant integer := 100;
  c_max_bytes constant integer := 16384;
  c_daily_cap constant integer := 3000;
  c_first_level constant bigint := 2;
  v_user_id uuid := (select auth.uid());
  v_player_level bigint;
  v_day_count integer;
  v_event jsonb;
  v_id text;
  v_seq bigint;
  v_level bigint;
  v_cap integer;
  v_used integer;
  v_status text;
  v_results jsonb := '[]'::jsonb;
  v_levels bigint[] := '{}';
  v_inserted integer;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_coin_sync_v1 account mismatch' using errcode = '28000';
  end if;
  if p_events is null or pg_catalog.jsonb_typeof(p_events) <> 'array' then
    raise exception 'MAZER_COIN_BAD_PAYLOAD' using errcode = '22023';
  end if;
  if pg_catalog.octet_length(p_events::text) > c_max_bytes then
    raise exception 'MAZER_COIN_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_events) > c_max_events then
    raise exception 'MAZER_COIN_BATCH_TOO_LARGE' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_coin_sync_v1:' || v_user_id::text, 0));

  select s.player_level into v_player_level
  from mazer.mazer_progression_states s
  where s.user_id = v_user_id;
  v_player_level := coalesce(v_player_level, 1);

  select pg_catalog.count(*)::integer into v_day_count
  from mazer.mazer_coin_events e
  where e.user_id = v_user_id and e.created_at > now() - interval '24 hours';

  for v_event in select x.value from pg_catalog.jsonb_array_elements(p_events) as x(value) loop
    v_id := null;
    v_seq := null;
    v_status := null;
    if pg_catalog.jsonb_typeof(v_event) = 'object' and pg_catalog.jsonb_typeof(v_event -> 'id') = 'string' then
      v_id := v_event ->> 'id';
    end if;
    if v_id is null or v_id !~ '^L[1-9][0-9]{0,11}:(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,6})$' then
      v_status := 'invalid';
    elsif v_event ? 'seq' then
      if pg_catalog.jsonb_typeof(v_event -> 'seq') = 'number'
         and (v_event ->> 'seq') ~ '^[0-9]{1,15}$' then
        v_seq := (v_event ->> 'seq')::bigint;
      else
        v_status := 'invalid';
      end if;
    end if;

    if v_status is null then
      v_level := pg_catalog.split_part(pg_catalog.substr(v_id, 2), ':', 1)::bigint;
      if v_level < c_first_level then
        v_status := 'invalid';
      elsif exists (select 1 from mazer.mazer_coin_events e where e.user_id = v_user_id and e.event_id = v_id) then
        v_status := 'duplicate';
      elsif v_level > v_player_level then
        v_status := 'level_ahead';
      elsif v_day_count >= c_daily_cap then
        v_status := 'rate_limited';
      else
        v_cap := least(30, pg_catalog.round((3 + 2.2 * pg_catalog.sqrt((v_level - 2)::double precision))::numeric)::integer);
        select pg_catalog.count(*)::integer into v_used
        from mazer.mazer_coin_events e
        where e.user_id = v_user_id and e.level = v_level;
        if v_used >= v_cap then
          v_status := 'quota';
        else
          insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level, client_seq)
          values (v_user_id, v_id, 'grant', 1, v_level, v_seq)
          on conflict (user_id, event_id) do nothing;
          get diagnostics v_inserted = row_count;
          if v_inserted = 1 then
            v_status := 'applied';
            v_day_count := v_day_count + 1;
          else
            v_status := 'duplicate';
          end if;
        end if;
      end if;
      if not (v_level = any (v_levels)) then
        v_levels := v_levels || v_level;
      end if;
    end if;

    -- Results are positional (same order as p_events); an invalid entry is never echoed back.
    v_results := v_results || pg_catalog.jsonb_build_array(
      case when v_status = 'invalid' then pg_catalog.jsonb_build_object('status', v_status)
           else pg_catalog.jsonb_build_object('id', v_id, 'status', v_status) end);
  end loop;

  return pg_catalog.jsonb_build_object(
    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id)
      + coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),
    'player_level', v_player_level,
    'levels', (
      select coalesce(pg_catalog.jsonb_object_agg(e.level::text, e.n), '{}'::jsonb)
      from (
        select ce.level, pg_catalog.count(*) as n
        from mazer.mazer_coin_events ce
        where ce.user_id = v_user_id and ce.level = any (v_levels)
        group by ce.level
      ) e
    ),
    'results', v_results
  );
end;
$$;

-- 2. Pull coin state: body as applied 2026-12-12, only the `balance` expression changed -----------------------------

create or replace function mazer.mazer_coin_state_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_coin_state_v1 account mismatch' using errcode = '28000';
  end if;
  return pg_catalog.jsonb_build_object(
    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id)
      + coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),
    'levels', (
      select coalesce(pg_catalog.jsonb_object_agg(e.level::text, e.n), '{}'::jsonb)
      from (
        select ce.level, pg_catalog.count(*) as n
        from mazer.mazer_coin_events ce
        where ce.user_id = v_user_id
        group by ce.level
      ) e
    )
  );
end;
$$;

comment on column mazer.mazer_streak_states.claimed_coins_total is
  'Coins paid by the daily claim so far. Part of the spendable balance: mazer_coin_state_v1 and mazer_coin_sync_v1 return the ledger sum plus this total.';

-- Postcondition: abort the whole apply (nothing committed) unless both new bodies, configs and ACLs are exactly as
-- reviewed.
do $postcondition$
declare
  c_state_after constant text := '9057c7abd86dd980f8db257229df6ccc';
  c_sync_after constant text := '0858cba14f09780c064bec27e27c7b5f';
  v_fn text;
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure)
       is distinct from c_state_after
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_sync_v1(uuid,jsonb)'::regprocedure)
       is distinct from c_sync_after then
    raise exception 'MAZER_STREAKPAY_POSTCONDITION_BODY_MD5';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure
                   and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'])
     or not exists (select 1 from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_sync_v1(uuid,jsonb)'::regprocedure
                   and p.prosecdef and p.provolatile = 'v' and p.proconfig = array['search_path=""', 'lock_timeout=3s']) then
    raise exception 'MAZER_STREAKPAY_POSTCONDITION_FUNCTION_CONFIG';
  end if;
  foreach v_fn in array array['mazer.mazer_coin_sync_v1(uuid,jsonb)', 'mazer.mazer_coin_state_v1(uuid)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_STREAKPAY_POSTCONDITION_FUNCTION_ACL %', v_fn;
    end if;
  end loop;
end;
$postcondition$;

commit;
