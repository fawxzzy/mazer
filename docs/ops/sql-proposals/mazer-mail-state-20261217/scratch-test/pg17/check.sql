-- Behaviour + access checks for apply.sql, run by scratch-pg.mjs pair --check after the apply, as the runner role.
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass.
-- The whole file runs in one transaction that is rolled back at the end, so the table is empty again for the rollback
-- step (pair requires the catalog after rollback to equal the catalog before apply).
-- Users from seed.sql: A ..a1, B ..b2, C ..c3 (no Mail row).
\set ON_ERROR_STOP 1
begin;

create function pg_temp.mail(p_uid text, p_state jsonb) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, true);
  return mazer.mazer_mail_state_sync_v1(p_uid::uuid, p_state);
end $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
-- Expect the call to be refused with the given sqlstate and to leave the row count unchanged.
create function pg_temp.refused(p_uid text, p_state jsonb, p_state_code text) returns void language plpgsql as $$
declare before_rows bigint := (select count(*) from mazer.mazer_mail_state);
begin
  begin
    perform pg_temp.mail(p_uid, p_state);
    raise exception 'CHECK_FAILED accepted: %', p_state;
  exception when others then
    if sqlstate <> p_state_code then raise exception 'CHECK_FAILED % gave sqlstate % (want %): %', p_state, sqlstate, p_state_code, sqlerrm; end if;
  end;
  if (select count(*) from mazer.mazer_mail_state) <> before_rows then raise exception 'CHECK_FAILED a refused call wrote a row: %', p_state; end if;
end $$;

-- 1. Catalog shape ---------------------------------------------------------------------------------------------------
do $$
declare t constant text := 'mazer.mazer_mail_state'; f constant text := 'mazer.mazer_mail_state_sync_v1(uuid,jsonb)';
begin
  if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger') then
    raise exception 'CHECK_FAILED client role has a privilege on %', t;
  end if;
  if not has_table_privilege('service_role', t, 'select')
     or has_table_privilege('service_role', t, 'insert,update,delete,truncate,references,trigger') then
    raise exception 'CHECK_FAILED service_role privileges on % are not select-only', t;
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass) then raise exception 'CHECK_FAILED RLS not enabled'; end if;
  if exists (select 1 from pg_policy p where p.polrelid = t::regclass) then raise exception 'CHECK_FAILED table has a policy (expected none)'; end if;
  if (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = t::regclass) <> 'postgres' then raise exception 'CHECK_FAILED table not owned by postgres'; end if;
  if not exists (select 1 from pg_constraint k where k.conrelid = t::regclass and k.contype = 'f'
                 and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c') then
    raise exception 'CHECK_FAILED no on delete cascade to auth.users';
  end if;
  if (select count(*) from pg_attribute a where a.attrelid = t::regclass and a.attnum > 0 and not a.attisdropped) <> 6 then
    raise exception 'CHECK_FAILED column count changed';
  end if;
  perform pg_temp.ok('table: no client privilege, service_role select-only, RLS on, no policy, owner postgres, cascade, 6 columns');
  if not has_function_privilege('authenticated', f, 'execute') then raise exception 'CHECK_FAILED authenticated cannot execute'; end if;
  if has_function_privilege('anon', f, 'execute') then raise exception 'CHECK_FAILED anon can execute'; end if;
  if has_function_privilege('service_role', f, 'execute') then raise exception 'CHECK_FAILED service_role can execute'; end if;
  if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                 and 'search_path=""' = any (p.proconfig) and pg_get_userbyid(p.proowner) = 'postgres') then
    raise exception 'CHECK_FAILED not security definer with empty search_path owned by postgres';
  end if;
  perform pg_temp.ok('function: authenticated only, security definer, search_path empty, owner postgres');
end $$;

-- 2. Account binding -------------------------------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  begin
    perform mazer.mazer_mail_state_sync_v1('00000000-0000-0000-0000-0000000000b2', '{"updatesSeenThrough":"2026-12-08-a"}');
    raise exception 'CHECK_FAILED push for another account was accepted';
  exception when sqlstate '28000' then null; end;
  begin
    perform mazer.mazer_mail_state_sync_v1('00000000-0000-0000-0000-0000000000b2', '{}');
    raise exception 'CHECK_FAILED pull of another account was accepted';
  exception when sqlstate '28000' then null; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform mazer.mazer_mail_state_sync_v1(null, '{"updatesSeenThrough":"2026-12-08-a"}');
    raise exception 'CHECK_FAILED push without a session was accepted';
  exception when sqlstate '28000' then null; end;
  if (select count(*) from mazer.mazer_mail_state) <> 0 then raise exception 'CHECK_FAILED a refused call wrote a row'; end if;
  perform pg_temp.ok('account binding: mismatched or missing session refused with 28000, nothing written');
end $$;

-- 3. Pull of a missing row is empty and creates nothing --------------------------------------------------------------
do $$
declare r jsonb;
begin
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{}');
  if r <> '{"updatesSeenThrough":null,"casesSeenThrough":null,"updatePulsedThrough":null}'::jsonb then raise exception 'CHECK_FAILED empty pull: %', r; end if;
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatesSeenThrough":null,"casesSeenThrough":null,"updatePulsedThrough":null}');
  if r <> '{"updatesSeenThrough":null,"casesSeenThrough":null,"updatePulsedThrough":null}'::jsonb then raise exception 'CHECK_FAILED all-null push: %', r; end if;
  if (select count(*) from mazer.mazer_mail_state) <> 0 then raise exception 'CHECK_FAILED a pull created a row'; end if;
  perform pg_temp.ok('pull / all-null push on a missing row: nulls back, no row created');
end $$;

-- 4. First push, then forward-only merge, per field ------------------------------------------------------------------
do $$
declare r jsonb; t1 timestamptz;
begin
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatesSeenThrough":"2026-12-08-c","casesSeenThrough":"2026-12-08T10:00:00.000Z"}');
  if r <> '{"updatesSeenThrough":"2026-12-08-c","casesSeenThrough":"2026-12-08T10:00:00.000Z","updatePulsedThrough":null}'::jsonb then raise exception 'CHECK_FAILED first push: %', r; end if;
  -- An older updates marker and an older cases time never move it back; a newer pulsed marker lands.
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatesSeenThrough":"2026-12-08-a","casesSeenThrough":"2026-12-07T10:00:00Z","updatePulsedThrough":"2026-12-08-b"}');
  if r <> '{"updatesSeenThrough":"2026-12-08-c","casesSeenThrough":"2026-12-08T10:00:00.000Z","updatePulsedThrough":"2026-12-08-b"}'::jsonb then raise exception 'CHECK_FAILED older push moved a marker: %', r; end if;
  -- A newer one moves it, only that field; zone offsets are normalised to UTC.
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatesSeenThrough":"2026-12-12-a","casesSeenThrough":"2026-12-08T12:30:00+02:00"}');
  if r <> '{"updatesSeenThrough":"2026-12-12-a","casesSeenThrough":"2026-12-08T10:30:00.000Z","updatePulsedThrough":"2026-12-08-b"}'::jsonb then raise exception 'CHECK_FAILED newer push: %', r; end if;
  -- An older pulsed marker never moves it back either (the first pulsed push above was null -> value).
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatePulsedThrough":"2026-12-08-a"}');
  if r <> '{"updatesSeenThrough":"2026-12-12-a","casesSeenThrough":"2026-12-08T10:30:00.000Z","updatePulsedThrough":"2026-12-08-b"}'::jsonb then raise exception 'CHECK_FAILED older pulsed push moved the marker: %', r; end if;
  -- A pull answers the same row and writes nothing.
  select updated_at into t1 from mazer.mazer_mail_state where user_id = '00000000-0000-0000-0000-0000000000a1';
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{}');
  if r <> '{"updatesSeenThrough":"2026-12-12-a","casesSeenThrough":"2026-12-08T10:30:00.000Z","updatePulsedThrough":"2026-12-08-b"}'::jsonb then raise exception 'CHECK_FAILED pull: %', r; end if;
  if (select count(*) from mazer.mazer_mail_state) <> 1 then raise exception 'CHECK_FAILED row count'; end if;
  perform pg_temp.ok('merge: later wins per field, never backwards, offsets normalised, pull answers the row');
end $$;

-- 5. Idempotent re-send is a no-op write, a real change bumps updated_at ----------------------------------------------
do $$
declare x1 text; x2 text; x3 text;
begin
  -- now() is the transaction start inside this file, so compare the physical tuple (ctid changes only when the row is rewritten).
  select ctid::text into x1 from mazer.mazer_mail_state where user_id = '00000000-0000-0000-0000-0000000000a1';
  perform pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatesSeenThrough":"2026-12-12-a","casesSeenThrough":"2026-12-08T10:30:00Z","updatePulsedThrough":"2026-12-08-b"}');
  perform pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatesSeenThrough":"2026-01-01-a"}');
  select ctid::text into x2 from mazer.mazer_mail_state where user_id = '00000000-0000-0000-0000-0000000000a1';
  if x1 <> x2 then raise exception 'CHECK_FAILED a re-send / older send rewrote the row'; end if;
  perform pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{"updatePulsedThrough":"2026-12-12-a"}');
  select ctid::text into x3 from mazer.mazer_mail_state where user_id = '00000000-0000-0000-0000-0000000000a1';
  if x3 = x2 then raise exception 'CHECK_FAILED a newer pulsed marker did not write'; end if;
  perform pg_temp.ok('idempotent: re-send and older send write nothing; a real advance writes');
end $$;

-- 6. Two accounts do not see each other; a union of two devices converges ---------------------------------------------
do $$
declare r jsonb;
begin
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000b2', '{}');
  if r <> '{"updatesSeenThrough":null,"casesSeenThrough":null,"updatePulsedThrough":null}'::jsonb then raise exception 'CHECK_FAILED B sees A: %', r; end if;
  -- Device 1 (phone) read up to -b and has a case time; device 2 (desktop) read up to -d: first sign-in merge = union.
  perform pg_temp.mail('00000000-0000-0000-0000-0000000000b2', '{"updatesSeenThrough":"2026-12-10-b","casesSeenThrough":"2026-12-10T08:00:00Z"}');
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000b2', '{"updatesSeenThrough":"2026-12-10-d"}');
  if r <> '{"updatesSeenThrough":"2026-12-10-d","casesSeenThrough":"2026-12-10T08:00:00.000Z","updatePulsedThrough":null}'::jsonb then raise exception 'CHECK_FAILED two-device merge: %', r; end if;
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000a1', '{}');
  if r ->> 'updatesSeenThrough' <> '2026-12-12-a' then raise exception 'CHECK_FAILED A changed by B'; end if;
  perform pg_temp.ok('two devices on one account converge to the per-field maximum; accounts are isolated');
end $$;

-- 7. Validation: every refusal is 22023 and writes nothing -------------------------------------------------------------
do $$
declare u constant text := '00000000-0000-0000-0000-0000000000c3'; i int := 0; s jsonb;
begin
  foreach s in array array[
    'null'::jsonb, '[]'::jsonb, '"x"'::jsonb, '1'::jsonb,
    '{"updatesSeenThrough":5}', '{"updatesSeenThrough":true}', '{"updatesSeenThrough":["2026-12-08-a"]}',
    '{"updatesSeenThrough":"2026-12-08"}', '{"updatesSeenThrough":"2026-12-08-A"}', '{"updatesSeenThrough":"2026-13-08-a"}',
    '{"updatesSeenThrough":"2026-12-32-a"}', '{"updatesSeenThrough":"2026-12-08-ab"}', '{"updatesSeenThrough":" 2026-12-08-a"}',
    '{"updatesSeenThrough":"2026-12-08-a\n"}', '{"updatePulsedThrough":"x"}', '{"updatePulsedThrough":1}',
    '{"casesSeenThrough":1}', '{"casesSeenThrough":"yesterday"}', '{"casesSeenThrough":"2026-12-08"}',
    '{"casesSeenThrough":"2026-12-08T10:00:00"}', '{"casesSeenThrough":"2026-13-08T10:00:00Z"}',
    '{"casesSeenThrough":"2026-12-08T25:00:00Z"}', '{"casesSeenThrough":"2026-02-30T10:00:00Z"}',
    '{"casesSeenThrough":"2999-01-01T00:00:00Z"}',
    -- One bad field refuses the whole call: a good field beside it is NOT written.
    '{"updatesSeenThrough":"2026-12-08-a","casesSeenThrough":"nope"}'
  ] loop
    perform pg_temp.refused(u, s, '22023');
    i := i + 1;
  end loop;
  -- Oversize (> 2048 bytes): unknown keys count toward the size.
  perform pg_temp.refused(u, pg_catalog.jsonb_build_object('pad', repeat('x', 2100)), '22023');
  i := i + 1;
  if (select count(*) from mazer.mazer_mail_state where user_id = u::uuid) <> 0 then raise exception 'CHECK_FAILED a refused call wrote C'; end if;
  perform pg_temp.ok('validation: ' || i || ' malformed / oversize / future payloads refused with 22023, nothing written');
end $$;

-- 8. Unknown keys are ignored (a newer client may send more); a near-future cases time (clock skew) is accepted -------------
do $$
declare r jsonb;
begin
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000c3', '{"futureField":{"a":1},"updatesSeenThrough":"2026-12-08-a"}');
  if r ->> 'updatesSeenThrough' <> '2026-12-08-a' then raise exception 'CHECK_FAILED unknown key refused: %', r; end if;
  r := pg_temp.mail('00000000-0000-0000-0000-0000000000c3', jsonb_build_object('casesSeenThrough', to_char(now() at time zone 'UTC' + interval '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
  if r ->> 'casesSeenThrough' is null then raise exception 'CHECK_FAILED +1h skew refused'; end if;
  perform pg_temp.ok('forward compatible: unknown keys ignored; a one-hour clock skew is accepted');
end $$;

-- 9. Cascade: deleting the account removes the row ---------------------------------------------------------------------------
do $$
begin
  if (select count(*) from mazer.mazer_mail_state where user_id = '00000000-0000-0000-0000-0000000000c3') <> 1 then raise exception 'CHECK_FAILED setup'; end if;
  delete from auth.users where id = '00000000-0000-0000-0000-0000000000c3';
  if (select count(*) from mazer.mazer_mail_state where user_id = '00000000-0000-0000-0000-0000000000c3') <> 0 then raise exception 'CHECK_FAILED row survived account delete'; end if;
  perform pg_temp.ok('on delete cascade removes the Mail row with the account');
end $$;

-- 10. Roles: authenticated can only use the RPC for its own account; anon nothing -----------------------------------------------
set local role authenticated;
do $$
declare denied int := 0; r jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  begin perform count(*) from mazer.mazer_mail_state; exception when insufficient_privilege then denied := denied + 1; end;
  begin insert into mazer.mazer_mail_state (user_id, updates_seen_through) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-08-a');
  exception when insufficient_privilege then denied := denied + 1; end;
  begin update mazer.mazer_mail_state set updates_seen_through = '2020-01-01-a'; exception when insufficient_privilege then denied := denied + 1; end;
  begin delete from mazer.mazer_mail_state; exception when insufficient_privilege then denied := denied + 1; end;
  begin truncate mazer.mazer_mail_state; exception when insufficient_privilege then denied := denied + 1; end;
  if denied <> 5 then raise exception 'CHECK_FAILED authenticated direct table access: % of 5 denied', denied; end if;
  r := mazer.mazer_mail_state_sync_v1('00000000-0000-0000-0000-0000000000a1', '{}');
  if r ->> 'updatesSeenThrough' <> '2026-12-12-a' then raise exception 'CHECK_FAILED authenticated RPC pull: %', r; end if;
  begin perform mazer.mazer_mail_state_sync_v1('00000000-0000-0000-0000-0000000000b2', '{}');
    raise exception 'CHECK_FAILED authenticated A read B';
  exception when sqlstate '28000' then null; end;
end $$;
reset role;
do $$ begin perform pg_temp.ok('as authenticated: 5 of 5 direct table operations denied; RPC works for own account only'); end $$;

set local role anon;
do $$
declare denied int := 0;
begin
  begin perform count(*) from mazer.mazer_mail_state; exception when insufficient_privilege then denied := denied + 1; end;
  begin perform mazer.mazer_mail_state_sync_v1('00000000-0000-0000-0000-0000000000a1', '{}'); exception when insufficient_privilege then denied := denied + 1; end;
  if denied <> 2 then raise exception 'CHECK_FAILED anon access: % of 2 denied', denied; end if;
end $$;
reset role;
do $$ begin perform pg_temp.ok('anon: table and RPC denied'); end $$;

-- 11. Live-body md5 note: the body in the catalog equals the $$ body of apply.sql (compared by run-checks, see README) ----
select md5(p.prosrc) as mail_state_sync_v1_body_md5 from pg_proc p where p.oid = 'mazer.mazer_mail_state_sync_v1(uuid,jsonb)'::regprocedure \gset
\echo BODY_MD5 :mail_state_sync_v1_body_md5

rollback;
