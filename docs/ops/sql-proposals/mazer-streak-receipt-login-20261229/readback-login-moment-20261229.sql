-- Read-only (wrapper-safe, one statement): which server-side moment can count as "logged on" for a build that never
-- calls mazer_streak_login_v1. Timestamps and counts only; no ids, emails, tokens, IPs or user agents.
-- Blocks: (1) auth tables an old build touches on sign-in / app open, their owner and whether the applier `postgres`
-- may put a trigger on them; (2) user triggers already on those tables; (3) for the reported account, per UTC day
-- since 2026-12-26: sessions created, sessions refreshed, refresh tokens issued, receipts, and last_sign_in_at;
-- (4) how many auth users are Mazer players at all (auth is shared by every fawxzzy.com product).
select json_build_object(
  'auth_tables', (
    select json_agg(json_build_object(
      'table', c.relname,
      'owner', pg_get_userbyid(c.relowner),
      'postgres_can_trigger', has_table_privilege('postgres', c.oid, 'TRIGGER'),
      'columns', (select json_agg(a.attname order by a.attnum) from pg_attribute a
                  where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
    ) order by c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'auth' and c.relname in ('users', 'sessions', 'refresh_tokens')
  ),
  'auth_user_triggers', (
    select json_agg(json_build_object('table', c.relname, 'trigger', t.tgname, 'fn', p.proname, 'fn_schema', pn.nspname,
                                      'enabled', t.tgenabled) order by c.relname, t.tgname)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
    where n.nspname = 'auth' and not t.tgisinternal
  ),
  'reported_account_days', (
    with u as (
      select pr.user_id from mazer.mazer_profiles pr where lower(pr.username) = 'unicornxxbb'
    ), d as (
      select gs::date as day from generate_series(date '2026-12-26', (now() at time zone 'utc')::date, interval '1 day') gs
    )
    select json_agg(json_build_object(
      'day', d.day,
      'sessions_created', (select count(*) from auth.sessions s, u where s.user_id = u.user_id
                             and (s.created_at at time zone 'utc')::date = d.day),
      'sessions_refreshed', (select count(*) from auth.sessions s, u where s.user_id = u.user_id
                               and (s.refreshed_at at time zone 'utc')::date = d.day),
      'refresh_tokens_issued', (select count(*) from auth.refresh_tokens r, u where r.user_id::uuid = u.user_id
                                  and (r.created_at at time zone 'utc')::date = d.day),
      'first_token_utc', (select min(r.created_at) from auth.refresh_tokens r, u where r.user_id::uuid = u.user_id
                            and (r.created_at at time zone 'utc')::date = d.day),
      'last_token_utc', (select max(r.created_at) from auth.refresh_tokens r, u where r.user_id::uuid = u.user_id
                           and (r.created_at at time zone 'utc')::date = d.day),
      'receipts', (select count(*) from mazer.mazer_cycle_receipts cr, u where cr.user_id = u.user_id
                     and (cr.created_at at time zone 'utc')::date = d.day)
    ) order by d.day) from d
  ),
  'reported_account_last_sign_in_at', (
    select au.last_sign_in_at from auth.users au join mazer.mazer_profiles pr on pr.user_id = au.id
    where lower(pr.username) = 'unicornxxbb'
  ),
  'reported_account_streak', (
    select json_build_object('current', s.current_streak, 'best', s.best_streak, 'last_play_day', s.last_play_day,
                             'last_claim_day', s.last_claim_day)
    from mazer.mazer_streak_states s join mazer.mazer_profiles pr on pr.user_id = s.user_id
    where lower(pr.username) = 'unicornxxbb'
  ),
  'auth_users_total', (select count(*) from auth.users),
  'auth_users_with_mazer_profile', (select count(*) from auth.users au
                                    where exists (select 1 from mazer.mazer_profiles pr where pr.user_id = au.id)),
  'tokens_issued_last_7d_all', (select count(*) from auth.refresh_tokens r where r.created_at > now() - interval '7 days'),
  'tokens_issued_last_7d_mazer', (select count(*) from auth.refresh_tokens r
                                  where r.created_at > now() - interval '7 days'
                                    and exists (select 1 from mazer.mazer_profiles pr where pr.user_id = r.user_id::uuid)),
  'ran_at', now()
) as login_moment;
