-- Read-only (wrapper-safe, one statement): does a token refresh move auth.sessions.refreshed_at, can a Mazer session be
-- told apart from another fawxzzy.com product's session, and what timeouts the auth server's role runs under.
-- Counts and timestamps only; no ids, emails, tokens, IPs or user agents.
select json_build_object(
  'reported_session', (
    select json_agg(json_build_object(
      'session_created_utc', pg_catalog.timezone('utc', s.created_at),
      'session_refreshed_utc', pg_catalog.timezone('utc', s.refreshed_at),
      'session_updated_utc', pg_catalog.timezone('utc', s.updated_at),
      'oauth_client_set', s.oauth_client_id is not null,
      'tag_set', s.tag is not null,
      'counter_set', s.refresh_token_counter is not null,
      'newest_token_utc', (select pg_catalog.timezone('utc', max(r.created_at)) from auth.refresh_tokens r
                           where r.session_id = s.id),
      'tokens_on_session', (select count(*) from auth.refresh_tokens r where r.session_id = s.id)
    ) order by s.created_at)
    from auth.sessions s join mazer.mazer_profiles pr on pr.user_id = s.user_id
    where lower(pr.username) = 'unicornxxbb'
  ),
  'sessions_7d', (
    select json_build_object(
      'sessions_touched', count(*),
      'oauth_client_set', count(*) filter (where s.oauth_client_id is not null),
      'tag_set', count(*) filter (where s.tag is not null),
      'counter_set', count(*) filter (where s.refresh_token_counter is not null),
      'refreshed_at_equals_newest_token_within_2s', count(*) filter (where abs(extract(epoch from (s.refreshed_at -
        (select max(r.created_at) from auth.refresh_tokens r where r.session_id = s.id)))) <= 2),
      'refreshed_at_null', count(*) filter (where s.refreshed_at is null),
      'anonymous_users', count(*) filter (where exists (select 1 from auth.users au where au.id = s.user_id and au.is_anonymous))
    )
    from auth.sessions s where s.updated_at > now() - interval '7 days'
  ),
  'auth_role_config', (select json_agg(json_build_object('role', r.rolname, 'config', r.rolconfig) order by r.rolname)
                       from pg_roles r where r.rolname in ('supabase_auth_admin', 'authenticated', 'postgres')),
  'ran_at', now()
) as session_refresh;
