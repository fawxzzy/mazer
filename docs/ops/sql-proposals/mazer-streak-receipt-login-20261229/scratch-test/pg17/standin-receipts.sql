-- PG17 scratch stand-in (runner postgres, after the app stub): a level-receipt table, used ONLY as the negative control
-- (inserting a receipt must change no streak row). Nothing in the proposal reads or writes it. Live has more columns and
-- one BEFORE INSERT hook (mazer_receipt_typed_columns_before_insert); a no-op hook of the same name stands in for it.
create table mazer.mazer_cycle_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  receipt jsonb not null default '{}'::jsonb,
  completed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table mazer.mazer_cycle_receipts enable row level security;
create policy receipts_insert_own on mazer.mazer_cycle_receipts for insert to authenticated with check (true);
grant usage on schema mazer to authenticated;
grant insert on mazer.mazer_cycle_receipts to authenticated;
create function mazer.mazer_receipt_typed_columns_before_insert() returns trigger language plpgsql as $f$ begin return new; end; $f$;
create trigger mazer_receipt_typed_columns_before_insert before insert on mazer.mazer_cycle_receipts
  for each row execute function mazer.mazer_receipt_typed_columns_before_insert();
