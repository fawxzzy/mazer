-- Read-only postimage for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- After apply.sql expect: session_fn_present, hooks_enabled = 2, definer true, fn_md5 = the body md5 printed by
-- scratch-test/make-sums.mjs, fn_config contains search_path= and the 1s lock timeout, client_exec false, login_md5 unchanged
-- (ea47cde1e9689ef709d69c998f3943f5), receipt_fn_absent true (no level-receipt path exists).
-- After repair.sql expect audit_rows = the number it reported, repair_candidates = 0.
-- missed_today = accounts with a Mazer log-on today (UTC; session created or token issued, same filters as the hook)
-- that hold no streak day today. The hook's catch-all only warns into the Postgres log, so this is the check that it
-- works: it passes only with logons_today > 0 AND missed_today = 0 (an account whose session was created or refreshed
-- before the apply on the apply day can show up: run it again on the first full UTC day after the apply).
select
  to_regprocedure('mazer.mazer_streak_session_login_v1()') is not null as session_fn_present,
  (select count(*) from pg_catalog.pg_trigger t where t.tgrelid = 'auth.sessions'::regclass and t.tgenabled = 'O'
     and t.tgname in ('mazer_streak_session_login_after_insert', 'mazer_streak_session_login_after_refresh')) as hooks_enabled,
  (select p.prosecdef from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_session_login_v1()')) as definer,
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_session_login_v1()')) as fn_md5,
  (select pg_catalog.array_to_string(p.proconfig, ';') from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_session_login_v1()')) as fn_config,
  coalesce(pg_catalog.has_function_privilege('authenticated', to_regprocedure('mazer.mazer_streak_session_login_v1()'), 'execute'), false)
    or coalesce(pg_catalog.has_function_privilege('anon', to_regprocedure('mazer.mazer_streak_session_login_v1()'), 'execute'), false) as client_exec,
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)')) as login_md5,
  to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null as receipt_fn_absent,
  (select count(*) from pg_catalog.pg_class c where c.oid = to_regclass('mazer.mazer_streak_receipt_repair_20261229')) as audit_present,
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
  (select count(distinct e.user_id) from (
      select s.user_id, s.oauth_client_id, s.created_at as at from auth.sessions s
      union all
      select s.user_id, s.oauth_client_id, r.created_at from auth.refresh_tokens r join auth.sessions s on s.id = r.session_id) e
     join auth.users u on u.id = e.user_id and not coalesce(u.is_anonymous, false)
     left join mazer.mazer_streak_states st on st.user_id = e.user_id
   where e.at >= (pg_catalog.timezone('utc', pg_catalog.now()))::date::timestamp at time zone 'utc'
     and (st.user_id is null or st.last_play_day < (pg_catalog.timezone('utc', pg_catalog.now()))::date)
     and (e.oauth_client_id = 'da286bbf-2a57-43b1-a5ea-364f72cf461d'::uuid
          or (e.oauth_client_id is null and exists (select 1 from mazer.mazer_progression_states g where g.user_id = e.user_id)))) as missed_today,
  (select count(distinct e.user_id) from (
      select s.user_id, s.created_at as at from auth.sessions s
      union all
      select s.user_id, r.created_at from auth.refresh_tokens r join auth.sessions s on s.id = r.session_id) e
   where e.at >= (pg_catalog.timezone('utc', pg_catalog.now()))::date::timestamp at time zone 'utc') as logons_today;
