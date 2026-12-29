-- Read-only readback for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- The LIVE body md5 (md5(prosrc), the value a guard pins) of every function the lock-order argument rests on:
-- the two completion RPCs, the login, play and claim calls, and the coin sync. Compare with the off-repo capture
-- 01-functions.json (tmp/streak-receipt-preimage-20261229) and with the guard in apply.sql.
select n.nspname as schema_name,
       p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_args,
       pg_catalog.pg_get_userbyid(p.proowner) as owner,
       pg_catalog.md5(p.prosrc) as md5_stored,
       pg_catalog.length(p.prosrc) - pg_catalog.length(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), '')) as cr_count
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'mazer'
  and p.proname in ('mazer_complete_level', 'mazer_complete_ai_level', 'mazer_streak_login_v1', 'mazer_streak_play_v1',
                    'mazer_streak_claim_v1', 'mazer_coin_sync_v1')
order by 2, 3;
