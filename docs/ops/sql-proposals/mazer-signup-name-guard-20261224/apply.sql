-- Sign-up name guard: refuse the whole sign-up when the typed name breaks the name rules. PROPOSED, NOT APPLIED.
-- Draft of 2026-12-24. Zac: "block the sign-up until the player picks a proper name, on every sign-up path (account
-- site, Fitness, Mazer). No generated-name fallback. Make sure a blocked name never leaves a player with a half-made
-- account and no Mazer profile." The apply still needs his box on this file's sha256, a fresh live preimage
-- (preimage-absence.sql) and an independent review.
--
-- DEPENDS ON docs/ops/sql-proposals/mazer-minage-names-20261219 (#903): mazer.mazer_username_check_v1(text),
-- mazer.mazer_username_precheck_v1(text) and the trigger mazer_check_username_before_write on mazer.mazer_profiles.
-- The preflight refuses when they are missing. Apply this file in the SAME window as #903, right after it.
--
-- Why it is needed (live bodies read 2026-12-24, read-only): the account site and Fitness sign up with metadata
-- {username, display_name} and NO app_namespace. For them the AFTER INSERT trigger mazer_register_user_after_insert
-- calls mazer_register_profile_for(id, raw_user_meta_data->>'username', raw_user_meta_data->>'display_name') inside
-- "exception when others" that SWALLOWS every error and logs mazer.mazer_register_failures. With #903 alone, a blocked
-- typed name is refused by the profile trigger, the error is swallowed, and the account exists with NO Mazer profile
-- (it self-heals later to a generated handle): the half-made account Zac forbids. A typed name that is already some
-- other player's Mazer name (mazer_profiles, not account metadata) also falls back to a generated handle today.
--
-- What this file adds (new objects only; no live function body is replaced, so no md5 guard; the live bodies the
-- reasoning above relies on are pinned by preimage-absence.sql and re-read at preimage time):
--   1. mazer.mazer_signup_name_guard()  trigger function, SECURITY DEFINER, search_path empty, owner postgres.
--   2. trigger mazer_check_signup_name_after_insert  AFTER INSERT ON auth.users FOR EACH ROW, every app_namespace.
--      Its name sorts first among the AFTER INSERT triggers on auth.users ("mazer_ch" < "mazer_cl" <
--      "mazer_re" < "sync"), so it runs before any profile is written.
--
-- The rule, for a NEW auth.users row only (sign-ins and metadata updates never fire it):
--   name := btrim(raw_user_meta_data->>'username')   (the one key every writer reads: the account guard,
--                                                      mazer_claim_signup_username and mazer_register_new_user)
--   skip when the row is anonymous (is_anonymous), when name is null or '' (OAuth, phone, anonymous: no typed name,
--        those keep their generated handle), or when name has the generated shape Mazer-###### in any letter case
--        (mazer_register_profile_for never saves that string as typed; it makes a fresh handle).
--   else reason := mazer.mazer_username_check_v1(name); when not null RAISE SQLSTATE 22023,
--        message MAZER_SIGNUP_NAME_BLOCKED, DETAIL reason=<length|charset|letter|blocked|reserved>;
--   else when another profile already holds the name (case-insensitive, the unique index rule) RAISE SQLSTATE
--        23505, message MAZER_SIGNUP_USERNAME_TAKEN (the message the Mazer-namespace path already raises),
--        DETAIL reason=taken.
-- Raising inside an AFTER INSERT row trigger aborts the INSERT statement and with it the auth transaction: no
-- auth.users row, no identity, no profile, no mazer_register_failures row, no generated fallback. The client keeps
-- its form and asks for another name (mazer.mazer_username_precheck_v1 explains a name before the sign-up).
-- If #903 is ever rolled back while this guard stays, the guard finds no rule function and lets the sign-up through
-- (warning MAZER_SIGNUP_NAME_GUARD_NO_RULES) instead of breaking every sign-up. Roll this file back first.
--
-- Locks: CREATE TRIGGER takes SHARE ROW EXCLUSIVE on auth.users only, held until COMMIT (milliseconds). No other
-- table is locked, so a sign-up running during the apply waits for it (or the apply waits for the sign-up) and never
-- in a cycle (scratch-test/pg17/run-pg17-concurrency.txt). lock_timeout 3s bounds the wait; a blocked apply fails and
-- changes nothing. Apply in a low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('auth.users') is null
     or to_regclass('mazer.mazer_profiles') is null
     or to_regnamespace('mazer') is null then
    raise exception 'MAZER_SIGNUP_GUARD_PREIMAGE_MISSING_DEPENDENCY';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'auth' and table_name = 'users'
         and column_name in ('id', 'raw_user_meta_data', 'is_anonymous')) <> 3 then
    raise exception 'MAZER_SIGNUP_GUARD_PREIMAGE_USERS_SHAPE';
  end if;
  -- #903 must be applied first: the rule function, the anon precheck and the profile trigger.
  if to_regprocedure('mazer.mazer_username_check_v1(text)') is null
     or to_regprocedure('mazer.mazer_username_precheck_v1(text)') is null
     or not exists (select 1 from pg_catalog.pg_trigger t
                     where t.tgrelid = 'mazer.mazer_profiles'::regclass
                       and t.tgname = 'mazer_check_username_before_write'
                       and t.tgenabled = 'O') then
    raise exception 'MAZER_SIGNUP_GUARD_NEEDS_NAME_RULES_903';
  end if;
  if (select pg_catalog.pg_get_userbyid(p.proowner) from pg_catalog.pg_proc p
       where p.oid = to_regprocedure('mazer.mazer_username_check_v1(text)')) <> 'postgres'
     or (select p.prorettype from pg_catalog.pg_proc p
          where p.oid = to_regprocedure('mazer.mazer_username_check_v1(text)')) <> 'text'::regtype then
    raise exception 'MAZER_SIGNUP_GUARD_NAME_RULES_SHAPE';
  end if;
  if to_regprocedure('mazer.mazer_signup_name_guard()') is not null
     or exists (select 1 from pg_catalog.pg_trigger t
                 where t.tgrelid = 'auth.users'::regclass
                   and t.tgname = 'mazer_check_signup_name_after_insert') then
    raise exception 'MAZER_SIGNUP_GUARD_ALREADY_APPLIED';
  end if;
end;
$preflight$;

create function mazer.mazer_signup_name_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_name text := pg_catalog.btrim(new.raw_user_meta_data ->> 'username');
  v_reason text;
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;
  if v_name is null or v_name = '' then
    return new;
  end if;
  if v_name ~* '^mazer-[0-9]{6}$' then
    return new;
  end if;
  if to_regprocedure('mazer.mazer_username_check_v1(text)') is null then
    raise warning 'MAZER_SIGNUP_NAME_GUARD_NO_RULES';
    return new;
  end if;
  v_reason := mazer.mazer_username_check_v1(v_name);
  if v_reason is not null then
    raise exception using
      errcode = '22023',
      message = 'MAZER_SIGNUP_NAME_BLOCKED',
      detail = 'reason=' || v_reason,
      hint = 'mazer.mazer_username_precheck_v1 explains a name before the sign-up.';
  end if;
  if exists (select 1 from mazer.mazer_profiles p
              where p.username is not null
                and pg_catalog.lower(p.username) = pg_catalog.lower(v_name)) then
    raise exception using
      errcode = '23505',
      message = 'MAZER_SIGNUP_USERNAME_TAKEN',
      detail = 'reason=taken',
      hint = 'Another player already uses this name.';
  end if;
  return new;
end;
$fn$;

alter function mazer.mazer_signup_name_guard() owner to postgres;
revoke all on function mazer.mazer_signup_name_guard() from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_signup_name_guard() to supabase_auth_admin;

create trigger mazer_check_signup_name_after_insert
after insert on auth.users
for each row execute function mazer.mazer_signup_name_guard();

do $postcondition$
declare
  v_first text;
begin
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = to_regprocedure('mazer.mazer_signup_name_guard()')
                    and p.prosecdef
                    and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
                    and p.proconfig = array['search_path=""']) then
    raise exception 'MAZER_SIGNUP_GUARD_POSTCONDITION_FUNCTION';
  end if;
  if pg_catalog.has_function_privilege('anon', 'mazer.mazer_signup_name_guard()', 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'mazer.mazer_signup_name_guard()', 'execute')
     or pg_catalog.has_function_privilege('service_role', 'mazer.mazer_signup_name_guard()', 'execute') then
    raise exception 'MAZER_SIGNUP_GUARD_POSTCONDITION_ACL';
  end if;
  -- tgtype 5 = ROW (1) + INSERT (4), AFTER (no BEFORE bit 2), no UPDATE/DELETE bits.
  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'auth.users'::regclass
                    and t.tgname = 'mazer_check_signup_name_after_insert'
                    and t.tgfoid = to_regprocedure('mazer.mazer_signup_name_guard()')
                    and t.tgenabled = 'O'
                    and t.tgtype = 5) then
    raise exception 'MAZER_SIGNUP_GUARD_POSTCONDITION_TRIGGER';
  end if;
  -- It must run before any AFTER INSERT trigger that writes a profile (PostgreSQL fires same-event triggers by name).
  select t.tgname into v_first
    from pg_catalog.pg_trigger t
   where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal
     and (t.tgtype & 2) = 0 and (t.tgtype & 4) = 4 and (t.tgtype & 1) = 1
   order by t.tgname collate "C"
   limit 1;
  if v_first is distinct from 'mazer_check_signup_name_after_insert' then
    raise exception 'MAZER_SIGNUP_GUARD_POSTCONDITION_ORDER' using detail = 'first=' || coalesce(v_first, '-');
  end if;
end;
$postcondition$;

commit;
