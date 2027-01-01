-- Rollback for apply.sql (coin shop). PROPOSED, NOT APPLIED.
--
-- Stops the shop first: drops the four functions, so no client can read or spend. A client built against them treats
-- "function does not exist" as "the shop is not open" (coinShopAdapters.ts answers null, the sheet says it opens soon).
-- Each player table is dropped ONLY when it holds no rows: purchases and the spend ledger are player data and a rollback
-- never deletes them. A table with rows is left in place (clients still have no privilege, RLS stays on) and notice
-- MAZER_SHOP_ROLLBACK_KEPT_TABLE is raised; deleting kept rows is a separate, deliberate owner decision. The price list
-- is dropped last, and only when nothing references it any more.
-- Dropping a table drops its foreign key to auth.users, which takes ACCESS EXCLUSIVE on auth.users for a moment:
-- lock_timeout 3s bounds the queue wait, a blocked rollback fails and changes nothing. Run in a low-traffic window.
-- Nothing outside the objects created by apply.sql is touched. The coin GRANT ledger is never touched.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_shop_purchase_v1(uuid, text, integer);
drop function if exists mazer.mazer_shop_equip_v1(uuid, text, text);
drop function if exists mazer.mazer_shop_state_v1(uuid);
drop function if exists mazer.mazer_shop_state_json(uuid);

do $rollback$
declare
  v_table text;
  v_rows bigint;
  v_kept boolean := false;
begin
  foreach v_table in array array['mazer.mazer_shop_equipped', 'mazer.mazer_shop_owned', 'mazer.mazer_coin_spends'] loop
    if to_regclass(v_table) is null then
      continue;
    end if;
    execute format('lock table %s in access exclusive mode', v_table);
    execute format('select count(*) from %s', v_table) into v_rows;
    if v_rows = 0 then
      execute format('drop table %s', v_table);
    else
      v_kept := true;
      raise notice 'MAZER_SHOP_ROLLBACK_KEPT_TABLE table=% rows=%', v_table, v_rows;
    end if;
  end loop;
  if to_regclass('mazer.mazer_shop_items') is not null then
    if v_kept then
      raise notice 'MAZER_SHOP_ROLLBACK_KEPT_TABLE table=mazer.mazer_shop_items rows=kept-for-references';
    else
      drop table mazer.mazer_shop_items;
    end if;
  end if;
end;
$rollback$;

commit;
