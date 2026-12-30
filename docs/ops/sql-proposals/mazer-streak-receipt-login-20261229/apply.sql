-- mazer-streak-receipt-login-20261229 (folder name is historical): the login day is recorded when the player LOGS ON,
-- on the server, for every client build. PROPOSED, NOT APPLIED. Finishing a level never moves the streak here.
-- Why: on 2026-12-29 a signed-in player played on a weeks-old cached build (hazardScheduleVersion 3, older than
-- 2026-12-10) that predates the streak code, so it never called mazer_streak_login_v1, the streak never went to 1 and
-- the board left her out. That build calls no RPC at app open (it only reads its rows), but the auth server saw her
-- log on: her last sign-in was 2026-11-27 (a long-lived session), and on 2026-12-29 her Mazer session refreshed its
-- token at 04:30:09 UTC, before her first level, and auth.sessions.refreshed_at moved with every refresh
-- (readback-login-moment-20261229.txt). So the server-side moment that counts is a Mazer session being created
-- (sign-in) or refreshed (app open once the 1 h access token has expired, and about hourly while the app stays open).
--
-- What this file does (one transaction, all or nothing):
--   1. NEW   trigger function mazer.mazer_streak_session_login_v1() returns trigger
--            The SAME upsert as mazer_streak_login_v1 (first day 1, yesterday +1, gap 1, best kept, once per UTC day),
--            for new.user_id, on the server's UTC day. Skipped: anonymous accounts (the board excludes them); sessions
--            of another OAuth client (for example Fawxzzy Finance); a session with no OAuth client unless the account
--            has a Mazer progression row (auth is shared by every fawxzzy.com product). Everything is inside one
--            exception block that raises a WARNING: a streak error never fails a sign-in or a token refresh.
--   2. NEW   trigger mazer_streak_session_login_after_insert  AFTER INSERT ON auth.sessions (sign-in).
--   3. NEW   trigger mazer_streak_session_login_after_refresh AFTER UPDATE OF refreshed_at ON auth.sessions
--            WHEN (new.refreshed_at is distinct from old.refreshed_at) (token refresh = app open / still open).
-- What it does NOT change: mazer_cycle_receipts (no trigger, no read), the mazer_streak_states shape, the
-- login/state/play/claim/board functions, coins, any existing row. A new build's own mazer_streak_login_v1 call and
-- this trigger record the same day: whichever runs first writes it, the other is a same-day no-op.
--
-- Guard (MAZER-SQL-CHANGE-PROCESS): the LIVE body of mazer_streak_login_v1 must have md5(prosrc) =
-- ea47cde1e9689ef709d69c998f3943f5 (read-only readback 2026-12-29, equal to the 2026-12-27 apply.sql body). The
-- trigger copies that rule, so a changed login rule stops this apply. The streak writers that lock the streak row
-- (play, claim) are pinned too, because the no-deadlock argument (README "Lock order") rests on them. Fails closed.
-- Order: preimage.sql (read-only) -> this file -> postimage-readback.sql (read-only) -> repair.sql (own box, only when a
-- fresh preimage shows repair_candidates > 0). Rollback: rollback.sql (DROP FUNCTION .. CASCADE removes the function and both
-- triggers: postgres does not own auth.sessions, so DROP TRIGGER is not available; rows written stay, same shape as login rows).
-- Apply cost: CREATE TRIGGER takes a SHARE ROW EXCLUSIVE lock on auth.sessions; lock_timeout 3s below means the apply gives up
-- (nothing written) rather than hold sign-ins for more than 3 s.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
declare
  v_login_md5 text;
  v_fn record;
  v_live text;
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('mazer.mazer_streak_states') is null or to_regclass('mazer.mazer_progression_states') is null
     or to_regclass('auth.users') is null or to_regclass('auth.sessions') is null then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_MISSING_TABLE';
  end if;
  if (select count(*) from pg_catalog.pg_attribute a
      where a.attrelid = 'auth.sessions'::regclass and not a.attisdropped
        and a.attname in ('user_id', 'refreshed_at', 'oauth_client_id')) <> 3 then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_SESSION_COLUMNS';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'mazer'::regnamespace
             and p.proname in ('mazer_streak_session_login_v1', 'mazer_streak_receipt_login_v1'))
     or exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'auth.sessions'::regclass
                and t.tgname like 'mazer_streak_session_login_%') then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_ALREADY_APPLIED';
  end if;
  select pg_catalog.md5(p.prosrc) into v_login_md5
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)');
  if v_login_md5 is null then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_MISSING_LOGIN';
  end if;
  if v_login_md5 <> 'ea47cde1e9689ef709d69c998f3943f5' then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_LOGIN_MD5 live=%', v_login_md5;
  end if;
  for v_fn in
    select x.sig, x.want from (values
      ('mazer.mazer_streak_play_v1(uuid)', '038e4e7680d96194204d81535eefa06d'),
      ('mazer.mazer_streak_claim_v1(uuid)', '03e81eec77c827f4a94d951bb759f551')
    ) as x(sig, want)
  loop
    v_live := null;
    select pg_catalog.md5(p.prosrc) into v_live
    from pg_catalog.pg_proc p
    where p.oid = to_regprocedure(v_fn.sig);
    if v_live is null then
      raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_MISSING_LOCK_FN %', v_fn.sig;
    end if;
    if v_live <> v_fn.want then
      raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_LOCK_MD5 % live=%', v_fn.sig, v_live;
    end if;
  end loop;
end;
$preflight$;

create function mazer.mazer_streak_session_login_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;
begin
  -- Everything sits inside this block, including the first checks: nothing here can fail the auth write.
  begin
    if new.user_id is null then
      return null;
    end if;
    -- Another product's OAuth client (for example Fawxzzy Finance): not a Mazer log-on.
    if new.oauth_client_id is not null and new.oauth_client_id <> 'da286bbf-2a57-43b1-a5ea-364f72cf461d'::uuid then
      return null;
    end if;
    if exists (select 1 from auth.users u where u.id = new.user_id and u.is_anonymous) then
      return null;
    end if;
    -- A session with no OAuth client may be any fawxzzy.com product; count it only for an account that plays Mazer.
    if new.oauth_client_id is null
       and not exists (select 1 from mazer.mazer_progression_states g where g.user_id = new.user_id) then
      return null;
    end if;
    -- Fast exit, no row lock: the day is already recorded (the usual case for every refresh after the first).
    if exists (select 1 from mazer.mazer_streak_states s where s.user_id = new.user_id and s.last_play_day >= v_today) then
      return null;
    end if;

    -- The login rule, byte for byte the upsert of mazer_streak_login_v1 (a test pins the two equal).
    insert into mazer.mazer_streak_states as t (user_id, current_streak, best_streak, last_play_day)
    values (new.user_id, 1, 1, v_today)
    on conflict (user_id) do update set
      current_streak = case when t.last_play_day = v_today - 1 then least(t.current_streak + 1, 100000) else 1 end,
      best_streak = greatest(t.best_streak, case when t.last_play_day = v_today - 1 then least(t.current_streak + 1, 100000) else 1 end),
      last_play_day = v_today,
      updated_at = pg_catalog.now()
    where t.last_play_day < v_today;
  exception when others then
    -- Never fail a sign-in or a token refresh over the streak: a current build's login call still records the day.
    raise warning 'mazer_streak_session_login_v1 skipped: % (%)', sqlerrm, sqlstate;
  end;

  return null;
end;
$$;

revoke all on function mazer.mazer_streak_session_login_v1() from public, anon, authenticated, service_role;

comment on function mazer.mazer_streak_session_login_v1() is
  'Login streak from the auth server (2026-12-29): a Mazer session created (sign-in) or refreshed (app open) records that UTC day with the same rule as mazer_streak_login_v1, for every client build. Never reads level receipts. Skips anonymous accounts and other OAuth clients; a streak error never fails the auth write.';

create trigger mazer_streak_session_login_after_insert
after insert on auth.sessions
for each row execute function mazer.mazer_streak_session_login_v1();

create trigger mazer_streak_session_login_after_refresh
after update of refreshed_at on auth.sessions
for each row when (new.refreshed_at is distinct from old.refreshed_at)
execute function mazer.mazer_streak_session_login_v1();

do $postcondition$
begin
  if (select count(*) from pg_catalog.pg_trigger t
      where t.tgrelid = 'auth.sessions'::regclass and t.tgenabled = 'O'
        and t.tgname in ('mazer_streak_session_login_after_insert', 'mazer_streak_session_login_after_refresh')) <> 2 then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_POSTCONDITION_TRIGGER';
  end if;
  if pg_catalog.has_function_privilege('authenticated', 'mazer.mazer_streak_session_login_v1()', 'execute')
     or pg_catalog.has_function_privilege('anon', 'mazer.mazer_streak_session_login_v1()', 'execute') then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_POSTCONDITION_ACL';
  end if;
end;
$postcondition$;

commit;
