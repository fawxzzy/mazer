-- read-only live preimage for mazer-daily-maze-20261220-v3 (one statement)
select json_build_object(
  'server_version', current_setting('server_version'),
  'now_utc', now() at time zone 'utc',
  'current_user', current_user,
  'session_user', session_user,
  's10_coin_state_md5', (select md5(prosrc) from pg_proc where oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)')),
  'mazer_fn_md5', (select json_agg(json_build_object('sig', p.oid::regprocedure::text, 'md5', md5(p.prosrc), 'definer', p.prosecdef, 'config', p.proconfig, 'acl', p.proacl::text) order by p.oid::regprocedure::text)
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'mazer'),
  'daily_objects', (select json_agg(c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'mazer' and c.relname like 'mazer\_daily\_%'),
  'daily_functions', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'mazer\_daily\_%'),
  'auth_users_cols', (select json_agg(json_build_object('col', attname, 'type', format_type(atttypid, atttypmod), 'notnull', attnotnull) order by attnum)
                      from pg_attribute where attrelid = 'auth.users'::regclass and attname in ('id','created_at','email_confirmed_at','email','is_anonymous') and not attisdropped),
  'auth_uid_fn', to_regprocedure('auth.uid()') is not null,
  'profiles_cols', (select json_agg(attname order by attnum) from pg_attribute where attrelid = to_regclass('mazer.mazer_profiles') and attnum > 0 and not attisdropped),
  'profiles_owner', (select pg_get_userbyid(relowner) from pg_class where oid = to_regclass('mazer.mazer_profiles')),
  'role_cfg', (select json_agg(json_build_object('rol', rolname, 'cfg', rolconfig, 'bypassrls', rolbypassrls, 'super', rolsuper) order by rolname)
               from pg_roles where rolname in ('anon','authenticated','authenticator','service_role','postgres')),
  'default_acl_mazer', (select json_agg(json_build_object('owner', pg_get_userbyid(d.defaclrole), 'type', d.defaclobjtype, 'acl', d.defaclacl::text))
                        from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace where n.nspname = 'mazer' or d.defaclnamespace = 0),
  'schema_acl_mazer', (select nspacl::text from pg_namespace where nspname = 'mazer'),
  'mazer_tables', (select json_agg(json_build_object('t', c.relname, 'rls', c.relrowsecurity, 'est_rows', c.reltuples) order by c.relname)
                   from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'mazer' and c.relkind = 'r'),
  'auth_users_triggers', (select json_agg(tgname) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal),
  'long_xacts', (select count(*) from pg_stat_activity where xact_start < now() - interval '60 seconds' and state <> 'idle'),
  'waiting_on_auth_users', (select count(*) from pg_locks l where l.relation = 'auth.users'::regclass and not l.granted)
) as preimage;
