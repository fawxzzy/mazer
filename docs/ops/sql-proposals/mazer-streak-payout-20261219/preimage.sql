-- Read-only PREIMAGE, right before the apply. ONE statement, wrapper-safe (no danger word, one statement; checked in CI by
-- tests/core/db-scratch/proposal-readbacks-wrapper-safe.test.mjs). The same select is in postimage-readback.sql and
-- readback-after-rollback.sql, so the three outputs compare column for column.
-- Expected now (before the apply): 2 rows, in this order.
--   function_name        body_md5                          cr_count security_definer volatility config
--   mazer_coin_state_v1  ba14f2c1aefaa2ec70552ef689168b51  0        t                s          {search_path=""}
--   mazer_coin_sync_v1   aa0722f22f292c156c3f09e04e3dab77  0        t                v          {search_path="",lock_timeout=3s}
-- and on both rows: owner = the runner (postgres); authenticated_exec t, anon_exec f, service_role_exec f;
-- coin_ledger t; streak_table t; streak_columns_ok t (user_id uuid primary key + claimed_coins_total integer);
-- claim_comment_says_spendable f; claim_accounts / claim_coins = how many accounts hold claimed coins and their total,
-- i.e. exactly how many coins become spendable at the apply (aggregates only, no account is named).
-- A body_md5 that differs (for example a CRLF body: cr_count > 0) means the live function is not the reviewed one: the
-- apply would refuse with MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH. Stop and re-review; never edit the pin blind.
select
  p.proname as function_name,
  pg_catalog.md5(p.prosrc) as body_md5,
  pg_catalog.length(p.prosrc) - pg_catalog.length(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), '')) as cr_count,
  p.prosecdef as security_definer,
  p.provolatile as volatility,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  to_regclass('mazer.mazer_coin_events') is not null as coin_ledger,
  to_regclass('mazer.mazer_streak_states') is not null as streak_table,
  (select count(*) = 2 from pg_catalog.pg_attribute a
    where a.attrelid = to_regclass('mazer.mazer_streak_states') and a.attnum > 0 and not a.attisdropped
      and ((a.attname = 'user_id' and a.atttypid = 'uuid'::regtype)
        or (a.attname = 'claimed_coins_total' and a.atttypid = 'integer'::regtype)))
    and exists (select 1 from pg_catalog.pg_constraint k
      join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.conrelid = to_regclass('mazer.mazer_streak_states') and k.contype = 'p'
        and pg_catalog.array_length(k.conkey, 1) = 1 and a.attname = 'user_id') as streak_columns_ok,
  coalesce((select pg_catalog.col_description(a.attrelid, a.attnum::integer) like '%Part of the spendable balance%'
      from pg_catalog.pg_attribute a
     where a.attrelid = to_regclass('mazer.mazer_streak_states') and a.attname = 'claimed_coins_total'), false)
    as claim_comment_says_spendable,
  case when to_regclass('mazer.mazer_streak_states') is not null then
    (pg_catalog.xpath('/row/a/text()', pg_catalog.query_to_xml(
      'select count(*) as a from mazer.mazer_streak_states where claimed_coins_total > 0', false, true, '')))[1]::text::bigint
  end as claim_accounts,
  case when to_regclass('mazer.mazer_streak_states') is not null then
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml(
      'select coalesce(sum(claimed_coins_total), 0) as c from mazer.mazer_streak_states', false, true, '')))[1]::text::bigint
  end as claim_coins
from pg_catalog.pg_proc p
where p.pronamespace = 'mazer'::regnamespace
  and p.proname in ('mazer_coin_state_v1', 'mazer_coin_sync_v1')
order by p.proname;
