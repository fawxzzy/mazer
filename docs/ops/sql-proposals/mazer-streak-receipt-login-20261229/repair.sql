-- mazer-streak-receipt-login-20261229 repair (its own owner box, after apply.sql). PROPOSED, NOT APPLIED.
-- NOT NEEDED as of 2026-12-29 21:10 UTC: the account in the 2026-12-29 report signed in on a build with the streak code at
-- 21:00:29 UTC, which created its streak row 1/1/2026-12-29 (and its claim). At 20:41 UTC it had no streak row
-- (readback-20261229.txt); at 21:10 UTC preimage.sql showed repair_candidates = 0 (readback-fresh-20261229.txt).
-- Run this file only if a fresh preimage.sql shows repair_candidates > 0.
-- Expected row count (the owner box pins it): v_expected below must equal that preimage's repair_candidates. It is 0
-- (the saved readback). To repair N accounts, set v_expected to N (that one line), regenerate SHA256SUMS.txt, and the
-- new sha256 is the box. Any other count refuses with MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT and writes nothing.
-- What "never lowers" covers: best_streak never goes down and last_play_day never moves back (postcondition below).
-- current_streak follows the login rule, so a gap before a replayed day resets it to 1; the postcondition does not
-- check current_streak (the PG17 repair-pair log shows the designed values row by row).
-- Gives back the login days the receipt trigger would have recorded since the login streak went live (2026-12-27):
-- for every signed-in (non-anonymous) account with a cycle receipt on a UTC day >= 2026-12-27 that its streak row does
-- not already hold, it replays those receipt days in order through the SAME login rule (first day 1, yesterday +1,
-- gap 1, best kept, never backwards). Receipt days use created_at (server default now()), never a client time.
-- Expected: v_expected accounts (see above). At 20:41 UTC it would have been one account (no row; receipts on
-- 2026-12-29 only) -> 1/1/2026-12-29; at 21:10 UTC none.
-- Every touched account's old values go to mazer.mazer_streak_receipt_repair_20261229 (closed to every client role)
-- so rollback-repair.sql can undo exactly this. Claims and coin totals are never touched.
-- Ordering vs live sign-ins: share row exclusive lock on mazer_streak_states before reading (same as the 12-27
-- backfill): a sign-in commits first and is seen, or waits for this commit and lands on top.
-- Lock window: while this file holds SHARE ROW EXCLUSIVE (from the lock below to commit), every write to
-- mazer_streak_states waits. A sign-in, play or claim call waits up to its own lock_timeout 3s and then fails with
-- 55P03. A finished level's receipt trigger waits up to its lock_timeout 3s, then gives up with a WARNING: the level
-- and its receipt still commit, but that receipt does not record the day (a later receipt or sign-in that UTC day
-- still does; if none comes, that day is lost). The window is expected to be short: the two scans below read
-- mazer_cycle_receipts without an index on created_at, 28,084 rows at the 21:10 UTC readback. Not measured on live.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_NEEDS_APPLY';
  end if;
  if to_regclass('mazer.mazer_streak_receipt_repair_20261229') is not null then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN';
  end if;
end;
$preflight$;

lock table mazer.mazer_streak_states in share row exclusive mode;

create table mazer.mazer_streak_receipt_repair_20261229 (
  user_id uuid primary key,
  old_current integer,
  old_best integer,
  old_last date,
  old_claim date,
  new_current integer,
  new_best integer,
  new_last date,
  repaired_at timestamptz not null default now()
);
alter table mazer.mazer_streak_receipt_repair_20261229 enable row level security;
revoke all on table mazer.mazer_streak_receipt_repair_20261229 from public, anon, authenticated, service_role;

insert into mazer.mazer_streak_receipt_repair_20261229 (user_id, old_current, old_best, old_last, old_claim)
select distinct r.user_id, s.current_streak, s.best_streak, s.last_play_day, s.last_claim_day
from mazer.mazer_cycle_receipts r
join auth.users u on u.id = r.user_id and not coalesce(u.is_anonymous, false)
left join mazer.mazer_streak_states s on s.user_id = r.user_id
where r.created_at >= timestamptz '2026-12-27 00:00:00+00'
  and (s.user_id is null or s.last_play_day < (pg_catalog.timezone('utc', r.created_at))::date);

do $rowcount$
declare
  v_expected constant integer := 0;  -- = repair_candidates of the fresh preimage.sql; the owner box pins this file
  v_rows integer;
begin
  select count(*) into v_rows from mazer.mazer_streak_receipt_repair_20261229;
  if v_rows <> v_expected then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=% got=%', v_expected, v_rows;
  end if;
end;
$rowcount$;

do $replay$
declare
  d record;
begin
  for d in
    select distinct r.user_id, (pg_catalog.timezone('utc', r.created_at))::date as day
    from mazer.mazer_cycle_receipts r
    join mazer.mazer_streak_receipt_repair_20261229 a on a.user_id = r.user_id
    where r.created_at >= timestamptz '2026-12-27 00:00:00+00'
    order by 1, 2
  loop
    insert into mazer.mazer_streak_states as t (user_id, current_streak, best_streak, last_play_day)
    values (d.user_id, 1, 1, d.day)
    on conflict (user_id) do update set
      current_streak = case when t.last_play_day = d.day - 1 then least(t.current_streak + 1, 100000) else 1 end,
      best_streak = greatest(t.best_streak, case when t.last_play_day = d.day - 1 then least(t.current_streak + 1, 100000) else 1 end),
      last_play_day = d.day,
      updated_at = pg_catalog.now()
    where t.last_play_day < d.day;
  end loop;
end;
$replay$;

update mazer.mazer_streak_receipt_repair_20261229 a
set new_current = s.current_streak, new_best = s.best_streak, new_last = s.last_play_day
from mazer.mazer_streak_states s
where s.user_id = a.user_id;

do $postcondition$
declare
  v_rows integer;
begin
  if exists (select 1 from mazer.mazer_streak_receipt_repair_20261229 a
             where a.new_last is null or a.new_best < coalesce(a.old_best, 0) or a.new_last < coalesce(a.old_last, a.new_last)) then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_LOWERED_A_ROW';
  end if;
  select count(*) into v_rows from mazer.mazer_streak_receipt_repair_20261229;
  raise notice 'MAZER_STREAK_RECEIPT_REPAIR rows=%', v_rows;
end;
$postcondition$;

commit;
