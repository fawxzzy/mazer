-- Read-only postimage for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- After apply.sql expect: receipt_fn_present, hook_enabled = 'O', definer true, fn_md5 = the body md5 printed by
-- scratch-test/make-sums.mjs, client_exec false, login_md5 unchanged (ea47cde1e9689ef709d69c998f3943f5).
-- After repair.sql expect audit_rows = the number it reported and repair_candidates = 0.
-- missed_today = signed-in accounts with a receipt today (UTC) whose streak row does not hold today. The trigger's
-- catch-all only warns into the Postgres log, so this is the check that it works: run it again on the first full UTC
-- day after the apply and expect 0 (on the apply day, receipts from before the apply still count).
-- receipts_today = signed-in receipts today (UTC). missed_today = 0 proves nothing when receipts_today = 0: the check
-- passes only with receipts_today > 0 AND missed_today = 0; with no receipts, run it again on a later day.
select
  to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is not null as receipt_fn_present,
  (select t.tgenabled::text from pg_catalog.pg_trigger t where t.tgrelid = 'mazer.mazer_cycle_receipts'::regclass
     and t.tgname = 'mazer_streak_receipt_login_after_insert') as hook_enabled,
  (select p.prosecdef from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_receipt_login_v1()')) as definer,
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_receipt_login_v1()')) as fn_md5,
  coalesce(pg_catalog.has_function_privilege('authenticated', to_regprocedure('mazer.mazer_streak_receipt_login_v1()'), 'execute'), false)
    or coalesce(pg_catalog.has_function_privilege('anon', to_regprocedure('mazer.mazer_streak_receipt_login_v1()'), 'execute'), false) as client_exec,
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)')) as login_md5,
  (select count(*) from pg_catalog.pg_class c where c.oid = to_regclass('mazer.mazer_streak_receipt_repair_20261229')) as audit_present,
  (select count(distinct r.user_id) from mazer.mazer_cycle_receipts r
     join auth.users u on u.id = r.user_id and not coalesce(u.is_anonymous, false)
     left join mazer.mazer_streak_states s on s.user_id = r.user_id
   where r.created_at >= timestamptz '2026-12-27 00:00:00+00'
     and (s.user_id is null or s.last_play_day < (pg_catalog.timezone('utc', r.created_at))::date)) as repair_candidates,
  (select count(distinct r.user_id) from mazer.mazer_cycle_receipts r
     join auth.users u on u.id = r.user_id and not coalesce(u.is_anonymous, false)
     left join mazer.mazer_streak_states s on s.user_id = r.user_id
   where r.created_at >= (pg_catalog.timezone('utc', pg_catalog.now()))::date::timestamp at time zone 'utc'
     and (s.user_id is null or s.last_play_day < (pg_catalog.timezone('utc', pg_catalog.now()))::date)) as missed_today,
  (select count(*) from mazer.mazer_cycle_receipts r
     join auth.users u on u.id = r.user_id and not coalesce(u.is_anonymous, false)
   where r.created_at >= (pg_catalog.timezone('utc', pg_catalog.now()))::date::timestamp at time zone 'utc') as receipts_today;
