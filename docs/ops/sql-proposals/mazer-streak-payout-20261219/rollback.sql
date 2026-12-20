-- Rollback for apply.sql (streak claim pays spendable coins). PROPOSED, NOT APPLIED.
--
-- Restores mazer.mazer_coin_sync_v1 and mazer.mazer_coin_state_v1 to the bodies applied on 2026-12-12
-- (mazer-coin-seen-sync-20261211/apply.sql), byte for byte, so the balance is the ledger sum again, and restores the old
-- column comment on mazer_streak_states.claimed_coins_total. No row is touched: claims stay recorded in
-- claimed_coins_total, they only stop counting toward the balance (a player sees the balance drop by that total).
-- CREATE OR REPLACE keeps the owner and grants; the postcondition re-checks the bodies.
--
-- Guard: refuses unless each live body is either the apply.sql body (normal rollback) or already the 2026-12-12 body
-- (re-run: a no-op replace). Any third body means someone changed the function after this proposal: stop, do not
-- overwrite it blind (MAZER_STREAKPAY_ROLLBACK_UNEXPECTED_BODY).
-- Order: run this BEFORE the streak-claim rollback, and after the boards rollback if boards is applied (boards reads
-- the source tables, not these functions, so its order relative to this file does not matter for correctness).
-- Locks: the two pg_proc rows, plus ShareUpdateExclusive on mazer_streak_states for the comment when the table exists
-- (does not block claims or plays). Works with or without the streak table present.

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
  select pg_catalog.md5(p.prosrc) into v_state from pg_catalog.pg_proc p
   where p.oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)');
  select pg_catalog.md5(p.prosrc) into v_sync from pg_catalog.pg_proc p
   where p.oid = to_regprocedure('mazer.mazer_coin_sync_v1(uuid,jsonb)');
  if v_state is null or v_sync is null then
    raise exception 'MAZER_STREAKPAY_ROLLBACK_MISSING_FUNCTION';
  end if;
  if v_state not in (c_state_after, c_state_before) or v_sync not in (c_sync_after, c_sync_before) then
    raise exception 'MAZER_STREAKPAY_ROLLBACK_UNEXPECTED_BODY state=% sync=%', v_state, v_sync;
  end if;
end;
$preflight$;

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
    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id),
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
    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id),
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

-- The old column comment, only when the streak table is still there (the streak-claim rollback may have dropped it).
do $comment$
begin
  if to_regclass('mazer.mazer_streak_states') is not null then
    execute 'comment on column mazer.mazer_streak_states.claimed_coins_total is '
      || pg_catalog.quote_literal('Coins paid by the daily claim so far. NOT yet part of the spendable balance (the coin ledger is level-bound).');
  end if;
end;
$comment$;

do $postcondition$
declare
  c_state_before constant text := 'ba14f2c1aefaa2ec70552ef689168b51';
  c_sync_before constant text := 'aa0722f22f292c156c3f09e04e3dab77';
  v_fn text;
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure)
       is distinct from c_state_before
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_sync_v1(uuid,jsonb)'::regprocedure)
       is distinct from c_sync_before then
    raise exception 'MAZER_STREAKPAY_ROLLBACK_POSTCONDITION_BODY_MD5';
  end if;
  -- Same config check as the apply postcondition: definer, volatility and search_path / lock_timeout as reviewed.
  if not exists (select 1 from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure
                   and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'])
     or not exists (select 1 from pg_catalog.pg_proc p where p.oid = 'mazer.mazer_coin_sync_v1(uuid,jsonb)'::regprocedure
                   and p.prosecdef and p.provolatile = 'v' and p.proconfig = array['search_path=""', 'lock_timeout=3s']) then
    raise exception 'MAZER_STREAKPAY_ROLLBACK_POSTCONDITION_FUNCTION_CONFIG';
  end if;
  foreach v_fn in array array['mazer.mazer_coin_sync_v1(uuid,jsonb)', 'mazer.mazer_coin_state_v1(uuid)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_STREAKPAY_ROLLBACK_POSTCONDITION_FUNCTION_ACL %', v_fn;
    end if;
  end loop;
end;
$postcondition$;

commit;
