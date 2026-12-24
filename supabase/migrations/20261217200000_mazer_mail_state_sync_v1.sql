-- Mail read state follows the ACCOUNT, not the device (MAZER-DATA-013). PROPOSED, NOT APPLIED.
-- Draft of 2026-12-17. Zac approved the SQL change on 2026-12-17 (the apply itself still needs his box on this file's sha256).
--
-- New objects only. Nothing existing is altered, no live function body is replaced, so no md5 guard is needed
-- (mazer_reset_progression, mazer_complete_level, the coin/seen sync functions and the username/auth SQL are untouched).
-- Independent of any settings sync (MAZER-DATA-012 needs no SQL): this file shares no table, column or function with it.
--
--   1. mazer.mazer_mail_state          ONE row per account: the three Mail markers the client already keeps in
--                                      `mail.seen.v1` (updatesSeenThrough, casesSeenThrough, updatePulsedThrough).
--                                      They are WATERMARKS that only move forward, so one row per user is the exact
--                                      shape (a row per message id would change the meaning and grow without bound).
--   2. mazer.mazer_mail_state_sync_v1(p_expected_user_id, p_state)
--                                      push + pull in one call: merges the pushed markers into the row by "later wins
--                                      per field" (never backwards) and answers the merged row. `{}` is a pure pull
--                                      and writes nothing (it does not even create the row).
--
-- Why not a column on an existing account row: mazer_progression_states is written by mazer_complete_level and
-- mazer_reset_progression (live bodies, md5-guarded elsewhere); a column there couples Mail to the progression write
-- path and to every guarded function. A one-row table of its own keeps this additive, rollback-able and independent.
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy, so a direct read or write
-- is denied twice over. The only path is the SECURITY DEFINER function (search_path '', lock_timeout 3s), which takes the
-- user id from auth.uid() only and refuses a mismatched p_expected_user_id (28000, same contract as the coin/seen sync)
-- so a device still holding account A's session state can never write account B's row. Monotonic merge lives in the
-- function, which is why a plain "user may update own row" policy is not used: it could not stop a stale device moving
-- a marker backwards. service_role may SELECT (support reads). The row goes with the account (ON DELETE CASCADE).
--
-- Validation (all refusals are 22023 and write nothing; error text never echoes the payload):
--   * p_state is a JSON object of at most 2048 bytes; unknown keys are ignored (a newer client may send more);
--   * updatesSeenThrough / updatePulsedThrough: null or an update id `YYYY-MM-DD-<a-z>` with a real month and day;
--   * casesSeenThrough: null or an ISO-8601 time with a zone, not more than one day in the future (a bad client cannot
--     park the marker far ahead and hide every future team message).
-- Ids compare in the "C" collation (the column is declared `collate "C"`), identical to the client's string compare.
--
-- Privacy: no PII. Update ids are public release identifiers, the case marker is a time. No IP, device id, user agent,
-- email or free text.
--
-- Locks: the foreign key takes SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT (the same as the coin/seen
-- sync apply, measured on PG17 scratch). That blocks auth.users row writes (sign-up, sign-in, for Fitness and Web too) for
-- the length of this transaction (~milliseconds); lock_timeout 3s bounds the queue wait and a blocked apply fails and
-- changes nothing. Apply in a low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_MAILSTATE_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_MAILSTATE_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_MAILSTATE_PREIMAGE_MISSING_AUTH_UID';
  end if;
  -- New objects only: never adopt an existing table or function of these names (any shape), never re-run.
  if to_regclass('mazer.mazer_mail_state') is not null then
    raise exception 'MAZER_MAILSTATE_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname = 'mazer_mail_state_sync_v1'
  ) then
    raise exception 'MAZER_MAILSTATE_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. The row ---------------------------------------------------------------------------------------------------------

create table mazer.mazer_mail_state (
  user_id uuid not null references auth.users (id) on delete cascade,
  updates_seen_through text collate "C",
  cases_seen_through timestamptz,
  update_pulsed_through text collate "C",
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mazer_mail_state_pkey primary key (user_id),
  constraint mazer_mail_state_updates_seen_check check (
    updates_seen_through is null
    or updates_seen_through ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])-[a-z]$'
  ),
  constraint mazer_mail_state_update_pulsed_check check (
    update_pulsed_through is null
    or update_pulsed_through ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])-[a-z]$'
  )
);

comment on table mazer.mazer_mail_state is
  'Mail read state per account (MAZER-DATA-013): three forward-only markers, merged later-wins per field. Written only by mazer_mail_state_sync_v1.';
comment on column mazer.mazer_mail_state.updates_seen_through is
  'Newest update id the player has opened (YYYY-MM-DD-<letter>); everything up to it counts as read.';
comment on column mazer.mazer_mail_state.cases_seen_through is
  'Time of the newest Help/Feedback case message the player has opened.';
comment on column mazer.mazer_mail_state.update_pulsed_through is
  'Newest notable update whose one-time attention pulse already played for this account.';

-- Client roles: nothing. RLS on, no policy. Support reads through service_role.
-- RLS is enabled, not forced (like the coin/seen tables): the only writer is the owner's SECURITY DEFINER code, and
-- forcing would make the function depend on the runner keeping BYPASSRLS. Clients are kept out by having no privilege at
-- all; RLS-with-no-policy is the second wall.
revoke all on table mazer.mazer_mail_state from public, anon, authenticated, service_role;
grant select on table mazer.mazer_mail_state to service_role;
alter table mazer.mazer_mail_state enable row level security;

-- 2. Push + pull ----------------------------------------------------------------------------------------------------

create function mazer.mazer_mail_state_sync_v1(p_expected_user_id uuid, p_state jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_max_bytes constant integer := 2048;
  c_id_pattern constant text := '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])-[a-z]$';
  c_time_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$';
  v_user_id uuid := (select auth.uid());
  v_updates text;
  v_pulsed text;
  v_cases timestamptz;
  v_text text;
  v_row mazer.mazer_mail_state;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_mail_state_sync_v1 account mismatch' using errcode = '28000';
  end if;
  if p_state is null or pg_catalog.jsonb_typeof(p_state) <> 'object' then
    raise exception 'MAZER_MAIL_BAD_PAYLOAD' using errcode = '22023';
  end if;
  if pg_catalog.octet_length(p_state::text) > c_max_bytes then
    raise exception 'MAZER_MAIL_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;

  -- Each field: absent or JSON null = nothing pushed for it; a string must be well formed; anything else is refused.
  if p_state ? 'updatesSeenThrough' and pg_catalog.jsonb_typeof(p_state -> 'updatesSeenThrough') <> 'null' then
    if pg_catalog.jsonb_typeof(p_state -> 'updatesSeenThrough') <> 'string'
       or (p_state ->> 'updatesSeenThrough') !~ c_id_pattern then
      raise exception 'MAZER_MAIL_BAD_UPDATES_SEEN' using errcode = '22023';
    end if;
    v_updates := p_state ->> 'updatesSeenThrough';
  end if;
  if p_state ? 'updatePulsedThrough' and pg_catalog.jsonb_typeof(p_state -> 'updatePulsedThrough') <> 'null' then
    if pg_catalog.jsonb_typeof(p_state -> 'updatePulsedThrough') <> 'string'
       or (p_state ->> 'updatePulsedThrough') !~ c_id_pattern then
      raise exception 'MAZER_MAIL_BAD_UPDATE_PULSED' using errcode = '22023';
    end if;
    v_pulsed := p_state ->> 'updatePulsedThrough';
  end if;
  if p_state ? 'casesSeenThrough' and pg_catalog.jsonb_typeof(p_state -> 'casesSeenThrough') <> 'null' then
    if pg_catalog.jsonb_typeof(p_state -> 'casesSeenThrough') <> 'string' then
      raise exception 'MAZER_MAIL_BAD_CASES_SEEN' using errcode = '22023';
    end if;
    v_text := p_state ->> 'casesSeenThrough';
    if v_text !~ c_time_pattern then
      raise exception 'MAZER_MAIL_BAD_CASES_SEEN' using errcode = '22023';
    end if;
    begin
      v_cases := v_text::timestamptz;
    exception when others then
      -- Right shape, impossible time (month 13, hour 25): same refusal, the text is not echoed.
      raise exception 'MAZER_MAIL_BAD_CASES_SEEN' using errcode = '22023';
    end;
    if v_cases > pg_catalog.now() + interval '1 day' then
      raise exception 'MAZER_MAIL_BAD_CASES_SEEN' using errcode = '22023';
    end if;
  end if;

  -- A pure pull (nothing pushed) writes nothing and never creates the row.
  if v_updates is not null or v_pulsed is not null or v_cases is not null then
    insert into mazer.mazer_mail_state as t (user_id, updates_seen_through, cases_seen_through, update_pulsed_through)
    values (v_user_id, v_updates, v_cases, v_pulsed)
    on conflict (user_id) do update set
      updates_seen_through = case
        when excluded.updates_seen_through is not null
             and (t.updates_seen_through is null or excluded.updates_seen_through > t.updates_seen_through)
        then excluded.updates_seen_through else t.updates_seen_through end,
      cases_seen_through = case
        when excluded.cases_seen_through is not null
             and (t.cases_seen_through is null or excluded.cases_seen_through > t.cases_seen_through)
        then excluded.cases_seen_through else t.cases_seen_through end,
      update_pulsed_through = case
        when excluded.update_pulsed_through is not null
             and (t.update_pulsed_through is null or excluded.update_pulsed_through > t.update_pulsed_through)
        then excluded.update_pulsed_through else t.update_pulsed_through end,
      updated_at = pg_catalog.now()
    -- Skip the write (and the dead tuple) when nothing moves forward: a re-sent state is a no-op.
    where (excluded.updates_seen_through is not null
           and (t.updates_seen_through is null or excluded.updates_seen_through > t.updates_seen_through))
       or (excluded.cases_seen_through is not null
           and (t.cases_seen_through is null or excluded.cases_seen_through > t.cases_seen_through))
       or (excluded.update_pulsed_through is not null
           and (t.update_pulsed_through is null or excluded.update_pulsed_through > t.update_pulsed_through));
  end if;

  select m.* into v_row from mazer.mazer_mail_state m where m.user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'updatesSeenThrough', v_row.updates_seen_through,
    'casesSeenThrough', case when v_row.cases_seen_through is null then null
      else pg_catalog.to_char(v_row.cases_seen_through at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'updatePulsedThrough', v_row.update_pulsed_through
  );
end;
$$;

revoke all on function mazer.mazer_mail_state_sync_v1(uuid, jsonb) from public, anon, service_role;
grant execute on function mazer.mazer_mail_state_sync_v1(uuid, jsonb) to authenticated;

comment on function mazer.mazer_mail_state_sync_v1(uuid, jsonb) is
  'Auth-bound push+pull of the caller''s Mail read markers. Later wins per field, never backwards; {} is a pure pull.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected access --------------------------------

do $postcondition$
declare
  v_table constant text := 'mazer.mazer_mail_state';
  v_fn constant text := 'mazer.mazer_mail_state_sync_v1(uuid,jsonb)';
begin
  if has_table_privilege('anon', v_table, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', v_table, 'select,insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_MAILSTATE_POSTCONDITION_CLIENT_TABLE_PRIVILEGE';
  end if;
  if not has_table_privilege('service_role', v_table, 'select')
     or has_table_privilege('service_role', v_table, 'insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_MAILSTATE_POSTCONDITION_SERVICE_ROLE';
  end if;
  if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_table::regclass)
     or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = v_table::regclass) then
    raise exception 'MAZER_MAILSTATE_POSTCONDITION_RLS';
  end if;
  if not has_function_privilege('authenticated', v_fn, 'execute')
     or has_function_privilege('anon', v_fn, 'execute')
     or has_function_privilege('service_role', v_fn, 'execute') then
    raise exception 'MAZER_MAILSTATE_POSTCONDITION_FUNCTION_ACL';
  end if;
end;
$postcondition$;

commit;
