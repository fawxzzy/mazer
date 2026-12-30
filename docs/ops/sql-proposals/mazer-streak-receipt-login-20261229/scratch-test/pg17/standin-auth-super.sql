-- PG17 scratch stand-in (superuser, before the app stub). Live shape, read-only readbacks 2026-12-29:
--  * auth.users has is_anonymous boolean not null default false.
--  * auth.sessions and auth.refresh_tokens are OWNED by supabase_auth_admin (the GoTrue role); the runner postgres is not a
--    member and holds only table privileges (TRIGGER true), so DROP TRIGGER / DISABLE TRIGGER fail for it.
--  * supabase_auth_admin: search_path=auth, no statement_timeout (rolconfig readback).
-- Columns are the ones the proposal reads (refreshed_at is timestamp WITHOUT time zone, like GoTrue; created_at timestamptz).
alter table auth.users add column is_anonymous boolean not null default false;

create table auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz,
  updated_at timestamptz,
  refreshed_at timestamp without time zone,
  oauth_client_id uuid
);
alter table auth.sessions owner to supabase_auth_admin;
create table auth.refresh_tokens (
  id bigserial primary key,
  token varchar(255),
  user_id varchar(255),
  session_id uuid references auth.sessions (id) on delete cascade,
  created_at timestamptz
);
alter table auth.refresh_tokens owner to supabase_auth_admin;
alter sequence auth.refresh_tokens_id_seq owner to supabase_auth_admin;
grant select, insert, update, delete, references, trigger on auth.sessions, auth.refresh_tokens to postgres;
alter role supabase_auth_admin login;
grant usage, select, update on sequence auth.refresh_tokens_id_seq to postgres;
alter role supabase_auth_admin set search_path = auth;
grant usage on schema auth to supabase_auth_admin;
