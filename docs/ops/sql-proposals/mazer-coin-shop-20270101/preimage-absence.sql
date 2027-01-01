-- Read-only preimage for apply.sql (coin shop). PROPOSED, NOT APPLIED. One statement, no writes.
-- Expect: coin_ledger_present = true, every *_present = false, functions_found = 0 (apply.sql refuses otherwise).
select
  to_regnamespace('mazer') is not null as schema_present,
  to_regclass('auth.users') is not null as auth_users_present,
  to_regclass('mazer.mazer_coin_events') is not null as coin_ledger_present,
  to_regclass('mazer.mazer_shop_items') is not null as shop_items_present,
  to_regclass('mazer.mazer_shop_owned') is not null as shop_owned_present,
  to_regclass('mazer.mazer_shop_equipped') is not null as shop_equipped_present,
  to_regclass('mazer.mazer_coin_spends') is not null as coin_spends_present,
  (
    select count(*) from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_shop_state_v1', 'mazer_shop_purchase_v1', 'mazer_shop_equip_v1', 'mazer_shop_state_json')
  ) as functions_found;
