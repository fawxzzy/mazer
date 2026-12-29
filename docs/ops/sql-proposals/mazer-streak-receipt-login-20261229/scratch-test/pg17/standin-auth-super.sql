-- PG17 scratch stand-in (superuser, before the app stub): live auth.users has is_anonymous boolean not null default false.
alter table auth.users add column is_anonymous boolean not null default false;
