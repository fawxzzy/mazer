-- Read-only readback after rollback.sql (coin shop). One statement, no writes.
-- Expect on a shop with no player rows: every *_present = false and functions_left = 0.
-- Expect when players had bought items: the tables that held rows are still present with their row counts (kept on
-- purpose; rollback.sql never deletes player data) and functions_left = 0. The coin GRANT ledger is never touched.
select
  to_regclass('mazer.mazer_shop_items') is not null as shop_items_present,
  to_regclass('mazer.mazer_shop_owned') is not null as shop_owned_present,
  to_regclass('mazer.mazer_shop_equipped') is not null as shop_equipped_present,
  to_regclass('mazer.mazer_coin_spends') is not null as coin_spends_present,
  (select count(*) from mazer.mazer_coin_events) as coin_grant_rows,
  (
    select count(*) from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_shop_state_v1', 'mazer_shop_purchase_v1', 'mazer_shop_equip_v1', 'mazer_shop_state_json')
  ) as functions_left;
