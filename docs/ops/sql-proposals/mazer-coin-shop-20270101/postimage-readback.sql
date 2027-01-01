-- Read-only post-image for apply.sql (coin shop). PROPOSED, NOT APPLIED. One statement, no writes.
-- Expect: 4 tables, rls_on = true and policies = 0 for each, client_privilege = false for each, items_seeded = 12,
-- 3 public functions executable by authenticated and not by anon, the internal builder executable by nobody.
select
  (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'table', c.relname,
      'rls_on', c.relrowsecurity,
      'policies', (select count(*) from pg_catalog.pg_policies p where p.schemaname = 'mazer' and p.tablename = c.relname),
      'client_privilege', exists (
        select 1 from pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
        where a.grantee in (select r.oid from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated'))
      )
    ) order by c.relname), '[]'::jsonb)
    from pg_catalog.pg_class c
    where c.relnamespace = 'mazer'::regnamespace
      and c.relname in ('mazer_shop_items', 'mazer_shop_owned', 'mazer_shop_equipped', 'mazer_coin_spends')
  ) as tables,
  (select count(*) from mazer.mazer_shop_items) as items_seeded,
  (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'function', p.oid::regprocedure::text,
      'authenticated', pg_catalog.has_function_privilege('authenticated', p.oid, 'execute'),
      'anon', pg_catalog.has_function_privilege('anon', p.oid, 'execute')
    ) order by p.proname), '[]'::jsonb)
    from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_shop_state_v1', 'mazer_shop_purchase_v1', 'mazer_shop_equip_v1', 'mazer_shop_state_json')
  ) as functions;
