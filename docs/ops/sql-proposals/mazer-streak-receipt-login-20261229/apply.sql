-- mazer-streak-receipt-login-20261229: a finished level also records the login day. PROPOSED, NOT APPLIED.
-- Why: on 2026-12-29 a signed-in player finished 15 levels on a weeks-old cached build (the PWA precache served it; the
-- MAZER-PWA-006 deferred update never reloaded her visible session). That build predates the streak code, so it never
-- called mazer_streak_login_v1 (or its play_v1 fallback), the only writers, so the streak never went to 1. Her receipts
-- reached the server anyway: a build uploads level receipts through the security-definer completion RPCs when it was
-- built with VITE_MAZER_REMOTE_PROGRESSION on, so a receipt is a server-seen proof that a signed-in account played on
-- that UTC day. This covers any build that uploads level receipts, old ones included. A build with the flag off makes
-- no receipt and no streak call (in the current source the same flag gates both), so nothing here can help it. The build
-- she ran at 21:00 UTC on 2026-12-29 has the flag on: it wrote her streak row, claim and coins (readback-fresh-20261229.txt).
--
-- What this file does (one transaction, all or nothing):
--   1. NEW   trigger function mazer.mazer_streak_receipt_login_v1() returns trigger
--            The SAME upsert as mazer_streak_login_v1 (first day 1, yesterday +1, gap 1, best kept, once per UTC day),
--            for new.user_id, on the server's UTC day. Anonymous accounts are skipped (the client gate never syncs them).
--            Errors inside are caught and raised as a WARNING, so a streak error does not fail the level completion.
--            Not caught (plpgsql OTHERS excludes them): query_canceled (authenticated statement_timeout 8s) and
--            assert_failure. lock_timeout 3s bounds the wait for the streak row well inside that timeout.
--   2. NEW   trigger mazer_streak_receipt_login_after_insert AFTER INSERT ON mazer.mazer_cycle_receipts FOR EACH ROW.
-- What it does NOT change: the mazer_streak_states shape, the login/state/play/claim/board functions, the receipt
-- columns or the receipt BEFORE INSERT trigger, coins, any existing row. The claim rule is unchanged: a finished level
-- now qualifies the same way a sign-in already does (12-27 Decision 6).
--
-- Guard (MAZER-SQL-CHANGE-PROCESS): the LIVE body of mazer_streak_login_v1 must have md5(prosrc) =
-- ea47cde1e9689ef709d69c998f3943f5 (read-only readback 2026-12-29, equal to the 2026-12-27 apply.sql body). The
-- trigger copies that rule, so a changed login rule stops this apply. The guard fails closed.
-- Lock-order guard: the no-deadlock argument (README "Lock order") also rests on the LIVE bodies of the two completion
-- RPCs, the play and claim calls and the coin sync. Each md5(prosrc) below is the full value from the read-only capture
-- of 2026-12-29 20:37 UTC (01-functions.json) and was confirmed by a second read-only readback at 21:09 UTC
-- (readback-fresh-20261229.txt). A missing or changed body refuses with ..._LOCK_FN / ..._LOCK_MD5 and writes nothing.
-- Order: preimage.sql (read-only) -> this file -> postimage-readback.sql (read-only) -> repair.sql (own box, and only when a fresh
-- preimage shows repair_candidates > 0: at 2026-12-29 21:10 UTC it showed 0, because the reported account signed in on
-- a build with the streak code at 21:00 UTC and got its 2026-12-29 day that way; readback-fresh-20261229.txt).
-- Rollback: rollback.sql (drops the trigger and the function; rows written stay, same shape as login rows).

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
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('mazer.mazer_streak_states') is null or to_regclass('mazer.mazer_cycle_receipts') is null
     or to_regclass('auth.users') is null then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_TABLE';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'mazer'::regnamespace and p.proname = 'mazer_streak_receipt_login_v1')
     or exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'mazer.mazer_cycle_receipts'::regclass
                and t.tgname = 'mazer_streak_receipt_login_after_insert') then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_ALREADY_APPLIED';
  end if;
  select pg_catalog.md5(p.prosrc) into v_login_md5
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)');
  if v_login_md5 is null then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_LOGIN';
  end if;
  if v_login_md5 <> 'ea47cde1e9689ef709d69c998f3943f5' then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOGIN_MD5 live=%', v_login_md5;
  end if;
  for v_fn in
    select x.sig, x.want from (values
      ('mazer.mazer_complete_level(bigint,uuid,text,bigint,integer,uuid,text,integer,text,timestamp with time zone,jsonb)', 'd129e05890030950a57f886cda01f836'),
      ('mazer.mazer_complete_ai_level(uuid,text,bigint,integer,uuid,text,integer,text,timestamp with time zone,jsonb)', '4cdfa9905ad8230f4214c9a003557ff6'),
      ('mazer.mazer_streak_play_v1(uuid)', '038e4e7680d96194204d81535eefa06d'),
      ('mazer.mazer_streak_claim_v1(uuid)', '03e81eec77c827f4a94d951bb759f551'),
      ('mazer.mazer_coin_sync_v1(uuid,jsonb)', '0858cba14f09780c064bec27e27c7b5f')
    ) as x(sig, want)
  loop
    v_live := null;
    select pg_catalog.md5(p.prosrc) into v_live
    from pg_catalog.pg_proc p
    where p.oid = to_regprocedure(v_fn.sig);
    if v_live is null then
      raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_LOCK_FN %', v_fn.sig;
    end if;
    if v_live <> v_fn.want then
      raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOCK_MD5 % live=%', v_fn.sig, v_live;
    end if;
  end loop;
end;
$preflight$;

create function mazer.mazer_streak_receipt_login_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;
begin
  if new.user_id is null then
    return null;
  end if;

  -- Everything that reads or writes another table sits inside this block: nothing here can fail the receipt.
  begin
    if exists (select 1 from auth.users u where u.id = new.user_id and u.is_anonymous) then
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
    -- Never fail the level completion over the streak: the client login call still records the day on a current build.
    raise warning 'mazer_streak_receipt_login_v1 skipped: % (%)', sqlerrm, sqlstate;
  end;

  return null;
end;
$$;

revoke all on function mazer.mazer_streak_receipt_login_v1() from public, anon, authenticated, service_role;

comment on function mazer.mazer_streak_receipt_login_v1() is
  'Login streak safety net (2026-12-29): a cycle receipt (a finished level uploaded by any client build, old ones included) records that UTC day for the account with the same rule as mazer_streak_login_v1. Skips anonymous accounts; a streak error other than a statement cancel never fails the receipt.';

create trigger mazer_streak_receipt_login_after_insert
after insert on mazer.mazer_cycle_receipts
for each row execute function mazer.mazer_streak_receipt_login_v1();

do $postcondition$
begin
  if not exists (select 1 from pg_catalog.pg_trigger t
                 where t.tgrelid = 'mazer.mazer_cycle_receipts'::regclass
                   and t.tgname = 'mazer_streak_receipt_login_after_insert' and t.tgenabled = 'O') then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_POSTCONDITION_TRIGGER';
  end if;
  if pg_catalog.has_function_privilege('authenticated', 'mazer.mazer_streak_receipt_login_v1()', 'execute')
     or pg_catalog.has_function_privilege('anon', 'mazer.mazer_streak_receipt_login_v1()', 'execute') then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_POSTCONDITION_ACL';
  end if;
end;
$postcondition$;

commit;
