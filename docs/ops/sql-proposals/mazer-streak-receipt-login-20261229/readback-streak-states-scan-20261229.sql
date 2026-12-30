-- Read-only scan for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- Answers README "no other live mazer function touches mazer_streak_states": lists every non-system function body,
-- view or materialized view that mentions the table name, plus every user trigger on the table itself.
-- Expect (source-derived): the login, play and claim functions, the new receipt trigger function only after apply,
-- plus the read-only readers (state build, boards); no function outside that list.
select 'function' as kind,
       n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' as object,
       pg_catalog.md5(p.prosrc) as body_md5
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where p.prosrc ilike '%mazer_streak_states%'
  and n.nspname not in ('pg_catalog', 'information_schema')
union all
select 'view', n.nspname || '.' || c.relname, pg_catalog.md5(pg_catalog.pg_get_viewdef(c.oid))
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('v', 'm')
  and n.nspname not in ('pg_catalog', 'information_schema')
  and pg_catalog.pg_get_viewdef(c.oid) ilike '%mazer_streak_states%'
union all
select 'trigger', c.relname || '.' || t.tgname, ''
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid
where not t.tgisinternal
  and t.tgrelid = 'mazer.mazer_streak_states'::regclass
order by 1, 2;
