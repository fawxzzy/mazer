-- Read-only (wrapper-safe, one statement): which OAuth client a session belongs to, so a Mazer sign-in or app open can
-- be told apart from another fawxzzy.com product. Client names and counts only; no secrets, tokens, ids of people.
select json_build_object(
  'clients', (select json_agg(json_build_object('client_id', c.id, 'name', c.client_name,
                                                'created_utc', pg_catalog.timezone('utc', c.created_at)) order by c.created_at)
              from auth.oauth_clients c),
  'sessions_30d_by_client', (
    select json_agg(x order by x->>'client') from (
      select json_build_object('client', coalesce(s.oauth_client_id::text, '(none)'), 'sessions', count(*),
                               'users', count(distinct s.user_id),
                               'users_with_receipt_30d', count(distinct s.user_id) filter (where exists (
                                 select 1 from mazer.mazer_cycle_receipts r where r.user_id = s.user_id
                                   and r.created_at > now() - interval '30 days'))) as x
      from auth.sessions s left join auth.oauth_clients c on c.id = s.oauth_client_id
      where coalesce(s.refreshed_at, s.created_at) > now() - interval '30 days'
      group by s.oauth_client_id
    ) q
  ),
  'ran_at', now()
) as oauth_clients;
