-- Mazer coin shop: owned items, equipped items, a coin SPEND ledger and the atomic purchase. PROPOSED, NOT APPLIED.
-- Draft of 2027-01-01 (lane coinshop-20270101). Design: docs/architecture/MAZER-COIN-SHOP.md. Evidence: README.md here.
--
-- New objects only. Nothing existing is altered, no live function body is replaced (mazer_coin_sync_v1,
-- mazer_coin_state_v1, mazer_reset_progression, mazer_complete_level and the auth/username SQL are untouched).
--
--   1. mazer.mazer_shop_items      the SERVER price list: item id, slot, price in coins, active flag. The client only
--                                  ever sends the price it SAW (p_expected_price); the server decides the price.
--   2. mazer.mazer_shop_owned      one row per (user, item) bought. Defaults (price 0) are never stored: always owned.
--   3. mazer.mazer_shop_equipped   one row per (user, slot) for a non-default look; no row = the slot's default.
--   4. mazer.mazer_coin_spends     append-only SPEND ledger, one row per purchase. Balance = grants - spends, derived,
--                                  never an absolute a device can overwrite.
--   5. mazer.mazer_shop_state_v1(p_expected_user_id)                       balance, owned, equipped
--   6. mazer.mazer_shop_purchase_v1(p_expected_user_id, p_item_id, p_expected_price)   atomic buy
--   7. mazer.mazer_shop_equip_v1(p_expected_user_id, p_slot_id, p_item_id)             wear an owned item / a default
--
-- ECON-001 (coin spending) is NOT signed: the grant ledger's own comment says "No spends until ECON-001 is signed".
-- This file must not be applied until Zac signs spending. It does not change the grant ledger (amount stays = 1).
--
-- DEPENDENCY, not done here: mazer.mazer_coin_state_v1 (live) returns grants only. The shop functions below return the
-- real balance (grants - spends); any other surface that shows the bank from mazer_coin_state_v1 (the device ledger
-- pull in legacyCoinSync.ts) would show the gross amount until that function is replaced with one that subtracts
-- spends. That replacement needs its own md5-guarded proposal and is listed in README.md as open item 3.
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy. The only paths are the
-- three SECURITY DEFINER functions (search_path '', lock_timeout 3s), which take the user id from auth.uid() only and
-- refuse a mismatched p_expected_user_id (28000, same contract as mazer_coin_sync_v1). service_role may SELECT.
-- Rows go with the account (ON DELETE CASCADE).
--
-- Purchase rules (all inside one transaction, serialised per user by a transaction advisory lock):
--   unknown or inactive item -> unknown_item; already owned (or a default) -> owned; expected price differs from the
--   server price -> price_changed (nothing spent); balance < price -> short (nothing spent); else insert the spend row
--   and the owned row together -> bought. A replayed request answers owned and changes nothing.
--
-- Privacy: no PII. Item ids are catalog ids. No IP, device id, user agent, email or free text.
--
-- Locks: the foreign keys take SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT (as measured for the
-- coin ledger apply of 2026-12-12). lock_timeout 3s bounds the queue wait; a blocked apply fails and changes nothing.
-- Apply in a low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_SHOP_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_SHOP_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if to_regclass('mazer.mazer_coin_events') is null then
    raise exception 'MAZER_SHOP_PREIMAGE_MISSING_COIN_LEDGER';
  end if;
  if to_regclass('mazer.mazer_shop_items') is not null
     or to_regclass('mazer.mazer_shop_owned') is not null
     or to_regclass('mazer.mazer_shop_equipped') is not null
     or to_regclass('mazer.mazer_coin_spends') is not null then
    raise exception 'MAZER_SHOP_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_shop_state_v1', 'mazer_shop_purchase_v1', 'mazer_shop_equip_v1', 'mazer_shop_state_json')
  ) then
    raise exception 'MAZER_SHOP_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. Price list -------------------------------------------------------------------------------------------------------
-- Seeded with the MID price table (common 40, rare 100, epic 250). The price pick is still open (options page): when
-- Zac picks, only these seed numbers change before apply. After apply a price change is an UPDATE by service_role.

create table mazer.mazer_shop_items (
  item_id text not null,
  slot_id text not null,
  price integer not null,
  active boolean not null default true,
  constraint mazer_shop_items_pkey primary key (item_id),
  constraint mazer_shop_items_item_id_check check (item_id ~ '^[a-z][a-z0-9-]{0,31}\.[a-z0-9-]{1,32}$'),
  constraint mazer_shop_items_slot_id_check check (slot_id ~ '^[a-z][a-z0-9-]{0,31}$' and item_id like (slot_id || '.%')),
  constraint mazer_shop_items_price_check check (price between 0 and 100000)
);

comment on table mazer.mazer_shop_items is
  'Coin shop price list. price 0 = the slot default (always owned, never stored in mazer_shop_owned). Read by the shop functions only.';

insert into mazer.mazer_shop_items (item_id, slot_id, price) values
  ('accent.teal',            'accent',        0),
  ('accent.mint',            'accent',       40),
  ('accent.rose',            'accent',       40),
  ('accent.gold',            'accent',      100),
  ('accent.violet',          'accent',      100),
  ('accent.ember',           'accent',      250),
  ('player-colour.rainbow',  'player-colour',  0),
  ('player-colour.ice',      'player-colour', 40),
  ('player-colour.ember',    'player-colour', 40),
  ('player-colour.gold',     'player-colour', 100),
  ('player-colour.violet',   'player-colour', 100),
  ('player-colour.white',    'player-colour', 250);

-- 2. Owned ------------------------------------------------------------------------------------------------------------

create table mazer.mazer_shop_owned (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null references mazer.mazer_shop_items (item_id),
  price_paid integer not null,
  acquired_at timestamptz not null default now(),
  constraint mazer_shop_owned_pkey primary key (user_id, item_id),
  constraint mazer_shop_owned_price_paid_check check (price_paid > 0)
);

-- 3. Equipped ---------------------------------------------------------------------------------------------------------

create table mazer.mazer_shop_equipped (
  user_id uuid not null references auth.users (id) on delete cascade,
  slot_id text not null,
  item_id text not null references mazer.mazer_shop_items (item_id),
  updated_at timestamptz not null default now(),
  constraint mazer_shop_equipped_pkey primary key (user_id, slot_id),
  constraint mazer_shop_equipped_slot_check check (item_id like (slot_id || '.%'))
);

-- 4. Spend ledger -----------------------------------------------------------------------------------------------------

create table mazer.mazer_coin_spends (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null references mazer.mazer_shop_items (item_id),
  amount integer not null,
  created_at timestamptz not null default now(),
  constraint mazer_coin_spends_pkey primary key (user_id, item_id),
  constraint mazer_coin_spends_amount_check check (amount > 0)
);

create index mazer_coin_spends_user_created_idx on mazer.mazer_coin_spends (user_id, created_at);

comment on table mazer.mazer_coin_spends is
  'Append-only coin SPEND ledger (one row per purchase; an item is bought once). Balance = sum(mazer_coin_events.amount) - sum(amount). Written only by mazer_shop_purchase_v1. Needs ECON-001 signed.';

revoke all on table mazer.mazer_shop_items from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_shop_owned from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_shop_equipped from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_coin_spends from public, anon, authenticated, service_role;
grant select on table mazer.mazer_shop_items to service_role;
grant select on table mazer.mazer_shop_owned to service_role;
grant select on table mazer.mazer_shop_equipped to service_role;
grant select on table mazer.mazer_coin_spends to service_role;
alter table mazer.mazer_shop_items enable row level security;
alter table mazer.mazer_shop_owned enable row level security;
alter table mazer.mazer_shop_equipped enable row level security;
alter table mazer.mazer_coin_spends enable row level security;

-- 5. State (internal builder + public read) -----------------------------------------------------------------------------

create function mazer.mazer_shop_state_json(p_user_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  select pg_catalog.jsonb_build_object(
    'balance', (
      (select coalesce(pg_catalog.sum(e.amount), 0) from mazer.mazer_coin_events e where e.user_id = p_user_id)
      - (select coalesce(pg_catalog.sum(s.amount), 0) from mazer.mazer_coin_spends s where s.user_id = p_user_id)
    )::bigint,
    'owned', (select coalesce(pg_catalog.jsonb_agg(o.item_id order by o.item_id), '[]'::jsonb) from mazer.mazer_shop_owned o where o.user_id = p_user_id),
    'equipped', (select coalesce(pg_catalog.jsonb_object_agg(q.slot_id, q.item_id), '{}'::jsonb) from mazer.mazer_shop_equipped q where q.user_id = p_user_id)
  );
$$;
revoke all on function mazer.mazer_shop_state_json(uuid) from public, anon, authenticated, service_role;

create function mazer.mazer_shop_state_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_shop_state_v1 account mismatch' using errcode = '28000';
  end if;
  return mazer.mazer_shop_state_json(v_user_id);
end;
$$;
revoke all on function mazer.mazer_shop_state_v1(uuid) from public, anon, service_role;
grant execute on function mazer.mazer_shop_state_v1(uuid) to authenticated;
comment on function mazer.mazer_shop_state_v1(uuid) is
  'Auth-bound read of the caller''s shop state: derived balance (grants - spends), owned item ids, equipped item per slot.';

-- 6. Purchase ---------------------------------------------------------------------------------------------------------

create function mazer.mazer_shop_purchase_v1(p_expected_user_id uuid, p_item_id text, p_expected_price integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_price integer;
  v_active boolean;
  v_balance bigint;
  v_status text;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_shop_purchase_v1 account mismatch' using errcode = '28000';
  end if;
  if p_item_id is null or pg_catalog.length(p_item_id) > 64 or p_expected_price is null then
    raise exception 'MAZER_SHOP_BAD_PAYLOAD' using errcode = '22023';
  end if;
  -- One buy at a time per account: the balance read and the spend insert cannot interleave with another device's buy.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_shop_purchase_v1:' || v_user_id::text, 0));

  select i.price, i.active into v_price, v_active from mazer.mazer_shop_items i where i.item_id = p_item_id;
  if not found or not v_active then
    v_status := 'unknown_item';
  elsif v_price = 0 or exists (select 1 from mazer.mazer_shop_owned o where o.user_id = v_user_id and o.item_id = p_item_id) then
    v_status := 'owned';
  elsif p_expected_price <> v_price then
    v_status := 'price_changed';
  else
    v_balance := (
      (select coalesce(pg_catalog.sum(e.amount), 0) from mazer.mazer_coin_events e where e.user_id = v_user_id)
      - (select coalesce(pg_catalog.sum(s.amount), 0) from mazer.mazer_coin_spends s where s.user_id = v_user_id)
    );
    if v_balance < v_price then
      v_status := 'short';
    else
      insert into mazer.mazer_coin_spends (user_id, item_id, amount) values (v_user_id, p_item_id, v_price);
      insert into mazer.mazer_shop_owned (user_id, item_id, price_paid) values (v_user_id, p_item_id, v_price);
      v_status := 'bought';
    end if;
  end if;
  return mazer.mazer_shop_state_json(v_user_id) || pg_catalog.jsonb_build_object('status', v_status);
end;
$$;
revoke all on function mazer.mazer_shop_purchase_v1(uuid, text, integer) from public, anon, service_role;
grant execute on function mazer.mazer_shop_purchase_v1(uuid, text, integer) to authenticated;
comment on function mazer.mazer_shop_purchase_v1(uuid, text, integer) is
  'Auth-bound atomic purchase with a server-side price check. status: bought | owned | short | price_changed | unknown_item. Returns the new shop state plus status.';

-- 7. Equip ------------------------------------------------------------------------------------------------------------

create function mazer.mazer_shop_equip_v1(p_expected_user_id uuid, p_slot_id text, p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_price integer;
  v_slot text;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_shop_equip_v1 account mismatch' using errcode = '28000';
  end if;
  if p_slot_id is null or p_item_id is null or pg_catalog.length(p_slot_id) > 32 or pg_catalog.length(p_item_id) > 64 then
    raise exception 'MAZER_SHOP_BAD_PAYLOAD' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_shop_equip_v1:' || v_user_id::text, 0));
  select i.price, i.slot_id into v_price, v_slot from mazer.mazer_shop_items i where i.item_id = p_item_id and i.active;
  if not found or v_slot <> p_slot_id then
    raise exception 'MAZER_SHOP_BAD_ITEM' using errcode = '22023';
  end if;
  if v_price = 0 then
    -- A slot default: no row means "the default".
    delete from mazer.mazer_shop_equipped q where q.user_id = v_user_id and q.slot_id = p_slot_id;
  else
    if not exists (select 1 from mazer.mazer_shop_owned o where o.user_id = v_user_id and o.item_id = p_item_id) then
      raise exception 'MAZER_SHOP_NOT_OWNED' using errcode = '22023';
    end if;
    insert into mazer.mazer_shop_equipped (user_id, slot_id, item_id) values (v_user_id, p_slot_id, p_item_id)
    on conflict (user_id, slot_id) do update set item_id = excluded.item_id, updated_at = now();
  end if;
  return mazer.mazer_shop_state_json(v_user_id);
end;
$$;
revoke all on function mazer.mazer_shop_equip_v1(uuid, text, text) from public, anon, service_role;
grant execute on function mazer.mazer_shop_equip_v1(uuid, text, text) to authenticated;
comment on function mazer.mazer_shop_equip_v1(uuid, text, text) is
  'Auth-bound equip: wear an owned item, or a slot default (which clears the row). Refuses an item that is not owned or is in another slot.';

-- Postcondition: abort before COMMIT on any miss --------------------------------------------------------------------

do $post$
declare
  v_table text;
begin
  foreach v_table in array array['mazer_shop_items', 'mazer_shop_owned', 'mazer_shop_equipped', 'mazer_coin_spends'] loop
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = ('mazer.' || v_table)::regclass) then
      raise exception 'MAZER_SHOP_POST_RLS_OFF %', v_table;
    end if;
    if exists (select 1 from pg_catalog.pg_policies p where p.schemaname = 'mazer' and p.tablename = v_table) then
      raise exception 'MAZER_SHOP_POST_POLICY_EXISTS %', v_table;
    end if;
    if pg_catalog.has_table_privilege('anon', 'mazer.' || v_table, 'select,insert,update,delete')
       or pg_catalog.has_table_privilege('authenticated', 'mazer.' || v_table, 'select,insert,update,delete') then
      raise exception 'MAZER_SHOP_POST_CLIENT_TABLE_PRIVILEGE %', v_table;
    end if;
  end loop;
  if (select count(*) from mazer.mazer_shop_items) <> 12 then
    raise exception 'MAZER_SHOP_POST_SEED_COUNT';
  end if;
  if pg_catalog.has_function_privilege('anon', 'mazer.mazer_shop_purchase_v1(uuid,text,integer)', 'execute')
     or not pg_catalog.has_function_privilege('authenticated', 'mazer.mazer_shop_purchase_v1(uuid,text,integer)', 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'mazer.mazer_shop_state_json(uuid)', 'execute') then
    raise exception 'MAZER_SHOP_POST_FUNCTION_ACL';
  end if;
end;
$post$;

commit;
