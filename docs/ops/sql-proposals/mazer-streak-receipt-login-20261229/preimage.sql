-- Read-only preimage for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- Expect: login_md5 = ea47cde1e9689ef709d69c998f3943f5, receipt_fn_absent and receipt_hook_absent true,
-- receipt_user_triggers = 1 (the typed-columns hook only), audit_absent true. repair_candidates = signed-in accounts
-- with a receipt on a UTC day on or after 2026-12-27 that their streak row does not hold (2026-12-29 readback: 1).
-- receipt_rows sizes the repair scan (created_at has no index; repair.sql holds SHARE ROW EXCLUSIVE while it scans).
select
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)')) as login_md5,
  to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null as receipt_fn_absent,
  not exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'mazer.mazer_cycle_receipts'::regclass
              and t.tgname = 'mazer_streak_receipt_login_after_insert') as receipt_hook_absent,
  (select count(*) from pg_catalog.pg_trigger t where t.tgrelid = 'mazer.mazer_cycle_receipts'::regclass and not t.tgisinternal) as receipt_user_triggers,
  to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null as audit_absent,
  (select count(*) from mazer.mazer_streak_states) as streak_rows,
  (select count(distinct r.user_id) from mazer.mazer_cycle_receipts r
     join auth.users u on u.id = r.user_id and not coalesce(u.is_anonymous, false)
     left join mazer.mazer_streak_states s on s.user_id = r.user_id
   where r.created_at >= timestamptz '2026-12-27 00:00:00+00'
     and (s.user_id is null or s.last_play_day < (pg_catalog.timezone('utc', r.created_at))::date)) as repair_candidates,
  (select count(*) from mazer.mazer_cycle_receipts) as receipt_rows,
  pg_catalog.timezone('utc', pg_catalog.now()) as db_now_utc;
