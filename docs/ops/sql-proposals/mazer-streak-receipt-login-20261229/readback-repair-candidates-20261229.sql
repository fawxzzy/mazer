-- Read-only (wrapper-safe, one statement): who the repair would create a row for. Counts, days and flags only; no ids, names, emails or tokens.
select json_build_object(
  'ran_at', pg_catalog.now(),
  'candidates', (select json_agg(json_build_object(
      'login_days_utc', c.days, 'mazer_client_session', c.mazer_client, 'null_client_session', c.null_client,
      'has_progression_row', c.has_prog, 'receipts_since_1227', c.receipts, 'last_sign_in_utc', c.last_sign_in) order by c.first_day)
    from (
      select min(e.day) as first_day, pg_catalog.array_agg(distinct e.day order by e.day) as days,
             bool_or(e.oauth_client_id is not null) as mazer_client, bool_or(e.oauth_client_id is null) as null_client,
             exists (select 1 from mazer.mazer_progression_states g where g.user_id = e.user_id) as has_prog,
             (select count(*) from mazer.mazer_cycle_receipts r where r.user_id = e.user_id and r.created_at >= timestamptz '2026-12-27 00:00:00+00') as receipts,
             (select pg_catalog.timezone('utc', u.last_sign_in_at) from auth.users u where u.id = e.user_id) as last_sign_in
      from (
        select s.user_id, s.oauth_client_id, (pg_catalog.timezone('utc', s.created_at))::date as day from auth.sessions s where s.created_at >= timestamptz '2026-12-27 00:00:00+00'
        union all
        select s.user_id, s.oauth_client_id, (pg_catalog.timezone('utc', r.created_at))::date from auth.refresh_tokens r join auth.sessions s on s.id = r.session_id
        where r.created_at >= timestamptz '2026-12-27 00:00:00+00') e
      join auth.users u on u.id = e.user_id and not coalesce(u.is_anonymous, false)
      left join mazer.mazer_streak_states st on st.user_id = e.user_id
      where st.user_id is null
        and (e.oauth_client_id = 'da286bbf-2a57-43b1-a5ea-364f72cf461d'::uuid
             or (e.oauth_client_id is null and exists (select 1 from mazer.mazer_progression_states g where g.user_id = e.user_id)))
      group by e.user_id) c)
) as repair_candidates_detail;
