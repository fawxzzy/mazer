-- mazer-streak-receipt-login-20261229 repair (its own owner box, after apply.sql). PROPOSED, NOT APPLIED.
-- CREATE-ONLY: it inserts a streak row for an account that has none; an account that already has a row is never
-- touched (the hook and mazer_streak_login_v1 keep those counting). The unicornxxbb account of the 2026-12-29 report
-- self-healed at 21:00:29 UTC (row 1/1/2026-12-29), so she is not one of the rows; this repair stays for the other
-- accounts hit by the same cause (an old cached build that never calls mazer_streak_login_v1).
-- Evidence basis (changed from the receipt version): a Mazer LOG-ON, not a finished level. A log-on = an auth.sessions
-- row created (sign-in) or an auth.refresh_tokens row issued (token refresh at app open) on a UTC day on or after
-- 2026-12-27 (the day the login streak went live), for a session of the Mazer OAuth client
-- (da286bbf-2a57-43b1-a5ea-364f72cf461d), or a session with no OAuth client of an account that has a
-- mazer_progression_states row; anonymous accounts and other OAuth clients (Finance) are skipped; the filters are the
-- hook's. Level receipts are never read. Days come from created_at (server clock), never from a client time.
-- Rule: the same login rule replayed over the account's log-on days in order (first day 1, yesterday +1, gap resets
-- to 1, best kept), computed set-wise: current = length of the run of consecutive days ending on the last log-on day,
-- best = longest run, last_play_day = last log-on day.
-- Expected row count (the owner box pins it): v_expected below must equal repair_candidates of a fresh preimage.sql
-- taken right before the box and after apply.sql. Fresh read-only preimage 2026-12-30 00:10:01 UTC (db_now): 3 (saved in
-- readback-preimage-20261229.txt; readback-repair-candidates-20261229.sql: 3 accounts, none with a level receipt since 12-27). Any other count refuses with
-- MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT and writes nothing; set v_expected to the new count, regenerate
-- SHA256SUMS.txt, and the new sha256 is the box.
-- Every created row goes to mazer.mazer_streak_receipt_repair_20261229 (closed to every client role) so
-- rollback-repair.sql can undo exactly this. Claims and coin totals are never touched.
-- No table lock: the insert is ON CONFLICT DO NOTHING, so a sign-in that creates the row first wins and this file
-- then refuses on its own count check (nothing is written); it never stalls a sign-in.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regprocedure('mazer.mazer_streak_session_login_v1()') is null then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_NEEDS_APPLY';
  end if;
  if to_regclass('mazer.mazer_streak_receipt_repair_20261229') is not null then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN';
  end if;
end;
$preflight$;

create table mazer.mazer_streak_receipt_repair_20261229 (
  user_id uuid primary key,
  new_current integer not null,
  new_best integer not null,
  new_last date not null,
  repaired_at timestamptz not null default now()
);
alter table mazer.mazer_streak_receipt_repair_20261229 enable row level security;
revoke all on table mazer.mazer_streak_receipt_repair_20261229 from public, anon, authenticated, service_role;

insert into mazer.mazer_streak_receipt_repair_20261229 (user_id, new_current, new_best, new_last)
with ev as (
  select s.user_id, s.oauth_client_id, (pg_catalog.timezone('utc', s.created_at))::date as day
  from auth.sessions s where s.created_at >= timestamptz '2026-12-27 00:00:00+00'
  union all
  select s.user_id, s.oauth_client_id, (pg_catalog.timezone('utc', r.created_at))::date
  from auth.refresh_tokens r join auth.sessions s on s.id = r.session_id
  where r.created_at >= timestamptz '2026-12-27 00:00:00+00'
), d as (
  select distinct e.user_id, e.day
  from ev e
  join auth.users u on u.id = e.user_id and not coalesce(u.is_anonymous, false)
  left join mazer.mazer_streak_states st on st.user_id = e.user_id
  where st.user_id is null
    and (e.oauth_client_id = 'da286bbf-2a57-43b1-a5ea-364f72cf461d'::uuid
         or (e.oauth_client_id is null and exists (select 1 from mazer.mazer_progression_states g where g.user_id = e.user_id)))
), g as (
  select user_id, day, day - (row_number() over (partition by user_id order by day))::integer as grp from d
), isl as (
  select user_id, grp, count(*)::integer as len, max(day) as last_day from g group by user_id, grp
)
select user_id,
       (array_agg(len order by last_day desc))[1],
       max(len),
       max(last_day)
from isl
group by user_id;

do $rowcount$
declare
  v_expected constant integer := 3;  -- = repair_candidates of the fresh preimage.sql; the owner box pins this file
  v_rows integer;
begin
  select count(*) into v_rows from mazer.mazer_streak_receipt_repair_20261229;
  if v_rows <> v_expected then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=% got=%', v_expected, v_rows;
  end if;
end;
$rowcount$;

do $create$
declare
  v_audit integer;
  v_made integer;
begin
  select count(*) into v_audit from mazer.mazer_streak_receipt_repair_20261229;
  insert into mazer.mazer_streak_states (user_id, current_streak, best_streak, last_play_day)
  select a.user_id, a.new_current, a.new_best, a.new_last
  from mazer.mazer_streak_receipt_repair_20261229 a
  on conflict (user_id) do nothing;
  get diagnostics v_made = row_count;
  if v_made <> v_audit then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_RACE audit=% created=%', v_audit, v_made;
  end if;
  raise notice 'MAZER_STREAK_RECEIPT_REPAIR rows=%', v_made;
end;
$create$;

commit;
