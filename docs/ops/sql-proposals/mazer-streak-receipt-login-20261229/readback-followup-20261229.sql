-- Read-only follow-up readback for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- For the reported account only (username, no ids): when its streak row appeared and what it holds, its coin events
-- (a coin-syncing build is at least 2026-12-12, so a coin event after the old-build receipts shows a reload), and the
-- time range of its cycle receipts. All times UTC.
select p.username,
       s.current_streak,
       s.best_streak,
       s.last_play_day,
       s.last_claim_day,
       pg_catalog.timezone('utc', s.created_at) as streak_row_created_utc,
       pg_catalog.timezone('utc', s.updated_at) as streak_row_updated_utc,
       (select count(*) from mazer.mazer_coin_events c where c.user_id = p.user_id) as coin_events,
       (select pg_catalog.timezone('utc', min(c.created_at)) from mazer.mazer_coin_events c where c.user_id = p.user_id) as first_coin_utc,
       (select pg_catalog.timezone('utc', max(c.created_at)) from mazer.mazer_coin_events c where c.user_id = p.user_id) as last_coin_utc,
       (select count(*) from mazer.mazer_cycle_receipts r where r.user_id = p.user_id) as receipts,
       (select pg_catalog.timezone('utc', min(r.created_at)) from mazer.mazer_cycle_receipts r where r.user_id = p.user_id) as first_receipt_utc,
       (select pg_catalog.timezone('utc', max(r.created_at)) from mazer.mazer_cycle_receipts r where r.user_id = p.user_id) as last_receipt_utc,
       (select pg_catalog.timezone('utc', pr.updated_at) from mazer.mazer_progression_states pr where pr.user_id = p.user_id) as progression_updated_utc
from mazer.mazer_profiles p
left join mazer.mazer_streak_states s on s.user_id = p.user_id
where p.username = 'Unicornxxbb';
