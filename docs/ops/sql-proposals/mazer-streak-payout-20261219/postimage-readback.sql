-- Read-only POST-APPLY read-back. ONE statement, wrapper-safe (no danger word, one statement; checked in CI by
-- tests/core/db-scratch/proposal-readbacks-wrapper-safe.test.mjs). Same select as preimage.sql.
-- Expected after the apply: 2 rows, in this order.
--   function_name        body_md5                          cr_count security_definer volatility config
--   mazer_coin_state_v1  9057c7abd86dd980f8db257229df6ccc  0        t                s          {search_path=""}
--   mazer_coin_sync_v1   0858cba14f09780c064bec27e27c7b5f  0        t                v          {search_path="",lock_timeout=3s}
-- and on both rows: owner, authenticated_exec t, anon_exec f, service_role_exec f, coin_ledger t, streak_table t,
-- streak_columns_ok t exactly as in the preimage; claim_comment_says_spendable t (it was f); claim_accounts and
-- claim_coins as in the preimage or higher (claims keep landing; the apply itself writes no row).
-- Both md5 values are printed by `node scratch-test/make-sums.mjs` and pinned in the apply postcondition. Any
-- difference: stop and report (the apply's own postcondition should already have aborted it).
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
