-- Read-only preimage for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- Expect before apply.sql: login_md5 = ea47cde1e9689ef709d69c998f3943f5; session_fn_absent, receipt_fn_absent,
-- session_hooks_absent true; sessions_user_triggers = 0 (nothing user-defined on auth.sessions today); audit_absent
-- true; sessions_owner = supabase_auth_admin and runner_can_trigger = true (the runner postgres may create the
-- triggers but does not own the table: undo is DROP FUNCTION .. CASCADE, see rollback.sql); lock_bodies_match = 2
-- (play and claim keep the md5s the apply.sql guard pins). repair_candidates = accounts with a Mazer log-on
-- (a session created, or a refresh token issued, on a UTC day on or after 2026-12-27) and NO streak row; it is the
-- row count repair.sql pins in v_expected (read it at the time of the box, after apply.sql). session_rows sizes the scan.
select
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)')) as login_md5,
  to_regprocedure('mazer.mazer_streak_session_login_v1()') is null as session_fn_absent,
  to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null as receipt_fn_absent,
  not exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'auth.sessions'::regclass
              and t.tgname like 'mazer_streak_%') as session_hooks_absent,
  (select count(*) from pg_catalog.pg_trigger t where t.tgrelid = 'auth.sessions'::regclass and not t.tgisinternal) as sessions_user_triggers,
  to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null as audit_absent,
  pg_catalog.pg_get_userbyid((select c.relowner from pg_catalog.pg_class c where c.oid = 'auth.sessions'::regclass)) as sessions_owner,
  pg_catalog.has_table_privilege(current_user, 'auth.sessions', 'TRIGGER') as runner_can_trigger,
  (select count(*) from mazer.mazer_streak_states) as streak_rows,
  (select count(distinct e.user_id) from (
      select s.user_id, s.oauth_client_id from auth.sessions s where s.created_at >= timestamptz '2026-12-27 00:00:00+00'
      union all
      select s.user_id, s.oauth_client_id from auth.refresh_tokens r join auth.sessions s on s.id = r.session_id
      where r.created_at >= timestamptz '2026-12-27 00:00:00+00') e
     join auth.users u on u.id = e.user_id and not coalesce(u.is_anonymous, false)
     left join mazer.mazer_streak_states st on st.user_id = e.user_id
   where st.user_id is null
     and (e.oauth_client_id = 'da286bbf-2a57-43b1-a5ea-364f72cf461d'::uuid
          or (e.oauth_client_id is null and exists (select 1 from mazer.mazer_progression_states g where g.user_id = e.user_id)))) as repair_candidates,
  (select count(*) from auth.sessions) as session_rows,
  pg_catalog.timezone('utc', pg_catalog.now()) as db_now_utc,
  (select count(*) from (values
      ('mazer.mazer_streak_play_v1(uuid)', '038e4e7680d96194204d81535eefa06d'),
      ('mazer.mazer_streak_claim_v1(uuid)', '03e81eec77c827f4a94d951bb759f551')
    ) as x(sig, want)
   join pg_catalog.pg_proc p on p.oid = to_regprocedure(x.sig) and pg_catalog.md5(p.prosrc) = x.want) as lock_bodies_match;
