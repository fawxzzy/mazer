-- Behaviour + access checks for apply.sql, run after the apply as the non-superuser runner (scratch-pg.mjs pair --check,
-- and pg17-extra.mjs). Every check raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass.
-- The whole file runs in ONE transaction that is rolled back at the end, so the rollback that follows sees the seed only.
-- Accounts from seed.sql: A ..a1 (ledger 4), B ..b2 (ledger 2), C ..c3 (ledger 0), D ..d4 (ledger 3, no streak row ever).
-- Days are the server's UTC date; "next day" is simulated by moving A's stored days back one (runner only: clients have
-- no table privilege).
\set ON_ERROR_STOP 1
begin;

create function pg_temp.as_user(p_uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', p_uid, true); end $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
create function pg_temp.coin_state(p_uid text) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_coin_state_v1(p_uid::uuid); end $$;
create function pg_temp.coin_push(p_uid text, p_events jsonb) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_coin_sync_v1(p_uid::uuid, p_events); end $$;
create function pg_temp.bal(p_uid text) returns bigint language sql as $$ select (pg_temp.coin_state(p_uid) ->> 'balance')::bigint $$;
create function pg_temp.play(p_uid text) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_streak_play_v1(p_uid::uuid); end $$;
create function pg_temp.claim(p_uid text) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_uid); return mazer.mazer_streak_claim_v1(p_uid::uuid); end $$;
-- Independent expectation: ledger rows + claimed_coins_total, read straight from the tables as the runner.
create function pg_temp.expected(p_uid text) returns bigint language sql as $$
  select (select count(*) from mazer.mazer_coin_events e where e.user_id = p_uid::uuid)
       + coalesce((select s.claimed_coins_total from mazer.mazer_streak_states s where s.user_id = p_uid::uuid), 0) $$;

-- 1. Catalog: new bodies, config, ACL -------------------------------------------------------------------------------
do $$
begin
  if (select md5(prosrc) from pg_proc where oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure) <> '9057c7abd86dd980f8db257229df6ccc'
     or (select md5(prosrc) from pg_proc where oid = 'mazer.mazer_coin_sync_v1(uuid,jsonb)'::regprocedure) <> '0858cba14f09780c064bec27e27c7b5f' then
    raise exception 'CHECK_FAILED new body md5';
  end if;
  if not exists (select 1 from pg_proc where oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure
                 and prosecdef and provolatile = 's' and proconfig = array['search_path=""'])
     or not exists (select 1 from pg_proc where oid = 'mazer.mazer_coin_sync_v1(uuid,jsonb)'::regprocedure
                 and prosecdef and provolatile = 'v' and proconfig = array['search_path=""', 'lock_timeout=3s']) then
    raise exception 'CHECK_FAILED function attributes changed';
  end if;
  if not has_function_privilege('authenticated', 'mazer.mazer_coin_state_v1(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_coin_sync_v1(uuid,jsonb)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_coin_state_v1(uuid)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_coin_sync_v1(uuid,jsonb)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_coin_state_v1(uuid)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_coin_sync_v1(uuid,jsonb)', 'execute') then
    raise exception 'CHECK_FAILED function ACL changed';
  end if;
  if (select col_description(a.attrelid, a.attnum::integer) from pg_attribute a
       where a.attrelid = 'mazer.mazer_streak_states'::regclass and a.attname = 'claimed_coins_total') not like 'Coins paid by the daily claim so far. Part of the spendable balance%' then
    raise exception 'CHECK_FAILED column comment not refreshed';
  end if;
  perform pg_temp.ok('catalog: new md5 on both, security definer, config and volatility as live, authenticated-only ACL, comment');
end $$;

-- 2. No streak row: balance = ledger sum, exactly as before the apply ---------------------------------------------
do $$
declare a text := '00000000-0000-0000-0000-0000000000a1'; s jsonb;
begin
  if pg_temp.bal(a) <> 4 or pg_temp.bal('00000000-0000-0000-0000-0000000000b2') <> 2
     or pg_temp.bal('00000000-0000-0000-0000-0000000000c3') <> 0 or pg_temp.bal('00000000-0000-0000-0000-0000000000d4') <> 3 then
    raise exception 'CHECK_FAILED no-row balances changed';
  end if;
  s := pg_temp.coin_state(a);
  if s -> 'levels' <> '{"2": 2, "3": 1, "4": 1}'::jsonb then raise exception 'CHECK_FAILED levels changed: %', s; end if;
  if jsonb_typeof(s -> 'balance') <> 'number' then raise exception 'CHECK_FAILED balance is not a JSON number: %', s; end if;
  if exists (select 1 from mazer.mazer_streak_states) then raise exception 'CHECK_FAILED a coin read wrote a streak row'; end if;
  perform pg_temp.ok('no streak row: A 4, B 2, C 0, D 3 (ledger only), levels unchanged, balance a JSON number, no write');
end $$;

-- 3. Played but not claimed: a streak row with 0 claims changes nothing --------------------------------------------
do $$
begin
  perform pg_temp.play('00000000-0000-0000-0000-0000000000c3');
  perform pg_temp.play('00000000-0000-0000-0000-0000000000a1');
  if pg_temp.bal('00000000-0000-0000-0000-0000000000c3') <> 0 or pg_temp.bal('00000000-0000-0000-0000-0000000000a1') <> 4 then
    raise exception 'CHECK_FAILED a play without a claim moved the balance';
  end if;
  perform pg_temp.ok('played, not claimed: C 0, A 4 (claimed_coins_total 0 adds nothing)');
end $$;

-- 4. Claim: balance = ledger + claims -------------------------------------------------------------------------------
do $$
declare a text := '00000000-0000-0000-0000-0000000000a1'; r jsonb; s jsonb;
begin
  r := pg_temp.claim(a);
  if r ->> 'status' <> 'claimed' or (r ->> 'claimedCoinsTotal')::int <> 3 then raise exception 'CHECK_FAILED claim answer %', r; end if;
  s := pg_temp.coin_state(a);
  if (s ->> 'balance')::bigint <> 7 or (s ->> 'balance')::bigint <> pg_temp.expected(a) then raise exception 'CHECK_FAILED balance after claim %', s; end if;
  if s -> 'levels' <> '{"2": 2, "3": 1, "4": 1}'::jsonb then raise exception 'CHECK_FAILED claim leaked into levels %', s; end if;
  perform pg_temp.ok('after a claim: balance 4 + 3 = 7 = ledger + claimed_coins_total; levels stay ledger-only');
end $$;

-- 5. Same day: a second claim (and a second play) adds nothing ----------------------------------------------------
do $$
declare a text := '00000000-0000-0000-0000-0000000000a1'; r jsonb;
begin
  r := pg_temp.claim(a);
  if r ->> 'status' <> 'already_claimed' then raise exception 'CHECK_FAILED second claim %', r; end if;
  perform pg_temp.play(a);
  r := pg_temp.claim(a);
  if r ->> 'status' <> 'already_claimed' or pg_temp.bal(a) <> 7 then raise exception 'CHECK_FAILED same-day repeat paid: %', r; end if;
  perform pg_temp.ok('same UTC day: second claim already_claimed, play + claim again already_claimed, balance stays 7');
end $$;

-- 6. Next day: claim again -> +3 ------------------------------------------------------------------------------------
do $$
declare a text := '00000000-0000-0000-0000-0000000000a1'; r jsonb;
begin
  update mazer.mazer_streak_states set last_play_day = last_play_day - 1, last_claim_day = last_claim_day - 1
   where user_id = a::uuid;
  r := pg_temp.claim(a);
  if r ->> 'status' <> 'not_played' or pg_temp.bal(a) <> 7 then raise exception 'CHECK_FAILED claim before play next day %', r; end if;
  perform pg_temp.play(a);
  r := pg_temp.claim(a);
  if r ->> 'status' <> 'claimed' or (r ->> 'claimedCoinsTotal')::int <> 6 or pg_temp.bal(a) <> 10 then
    raise exception 'CHECK_FAILED next-day claim %', r;
  end if;
  perform pg_temp.ok('next UTC day: not_played before a play (balance 7), then claimed: balance 10, claimedCoinsTotal 6');
end $$;

-- 7. Account isolation ----------------------------------------------------------------------------------------------
do $$
declare b text := '00000000-0000-0000-0000-0000000000b2';
begin
  if pg_temp.bal(b) <> 2 or pg_temp.bal('00000000-0000-0000-0000-0000000000d4') <> 3 or pg_temp.bal('00000000-0000-0000-0000-0000000000c3') <> 0 then
    raise exception 'CHECK_FAILED A claims leaked into another account';
  end if;
  perform pg_temp.play(b);
  if (pg_temp.claim(b) ->> 'status') <> 'claimed' or pg_temp.bal(b) <> 5 or pg_temp.bal('00000000-0000-0000-0000-0000000000a1') <> 10 then
    raise exception 'CHECK_FAILED B claim not isolated';
  end if;
  perform pg_temp.ok('isolation: A claims leave B 2, C 0, D 3; B claims -> B 5, A stays 10');
end $$;

-- 8. The push answer carries the new balance ------------------------------------------------------------------------
do $$
declare a text := '00000000-0000-0000-0000-0000000000a1'; d text := '00000000-0000-0000-0000-0000000000d4'; r jsonb;
begin
  r := pg_temp.coin_push(a, '[]'::jsonb);
  if (r ->> 'balance')::bigint <> 10 or r -> 'results' <> '[]'::jsonb then raise exception 'CHECK_FAILED empty push %', r; end if;
  r := pg_temp.coin_push(a, '[{"id": "L5:1:1", "seq": 1}]'::jsonb);
  if r -> 'results' -> 0 ->> 'status' <> 'applied' or (r ->> 'balance')::bigint <> 11 or (r ->> 'balance')::bigint <> pg_temp.expected(a)
     or r -> 'levels' <> '{"5": 1}'::jsonb then
    raise exception 'CHECK_FAILED push applied %', r;
  end if;
  r := pg_temp.coin_push(a, '[{"id": "L5:1:1"}, {"id": "L99:1:1"}, {"id": "bogus"}]'::jsonb);
  if r -> 'results' <> '[{"id": "L5:1:1", "status": "duplicate"}, {"id": "L99:1:1", "status": "level_ahead"}, {"status": "invalid"}]'::jsonb
     or (r ->> 'balance')::bigint <> 11 then
    raise exception 'CHECK_FAILED push duplicate/level_ahead/invalid %', r;
  end if;
  r := pg_temp.coin_push(d, '[{"id": "L3:9:7"}]'::jsonb);
  if r -> 'results' -> 0 ->> 'status' <> 'applied' or (r ->> 'balance')::bigint <> 4 then raise exception 'CHECK_FAILED D push %', r; end if;
  if pg_temp.bal(a) <> 11 or pg_temp.bal(d) <> 4 then raise exception 'CHECK_FAILED pull disagrees with push'; end if;
  perform pg_temp.ok('push answer: [] -> 10, applied -> 11 (ledger 5 + claims 6), duplicate/level_ahead/invalid -> 11, D (no row) 3 -> 4; pull agrees');
end $$;

-- 9. Every account: balance = ledger + claims (independent sum) ---------------------------------------------------
do $$
declare u uuid;
begin
  for u in select id from auth.users loop
    if pg_temp.bal(u::text) <> pg_temp.expected(u::text) then raise exception 'CHECK_FAILED % balance % expected %', u, pg_temp.bal(u::text), pg_temp.expected(u::text); end if;
  end loop;
  perform pg_temp.ok('all 4 accounts: state balance = count(ledger rows) + coalesce(claimed_coins_total, 0)');
end $$;

-- 10. Account binding unchanged: 28000 on a mismatched or missing account, for both functions ---------------------
do $$
declare a text := '00000000-0000-0000-0000-0000000000a1'; n int := 0;
begin
  perform pg_temp.as_user(a);
  begin perform mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000b2'); exception when sqlstate '28000' then n := n + 1; end;
  begin perform mazer.mazer_coin_sync_v1('00000000-0000-0000-0000-0000000000b2', '[]'::jsonb); exception when sqlstate '28000' then n := n + 1; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin perform mazer.mazer_coin_state_v1(a::uuid); exception when sqlstate '28000' then n := n + 1; end;
  begin perform mazer.mazer_coin_sync_v1(a::uuid, '[]'::jsonb); exception when sqlstate '28000' then n := n + 1; end;
  if n <> 4 then raise exception 'CHECK_FAILED account binding: % of 4 refused', n; end if;
  perform pg_temp.ok('28000 on mismatched and missing account for both coin functions');
end $$;

-- 11. Real client roles: authenticated reads its own new balance; anon cannot execute ------------------------------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
set role authenticated;
do $$
begin
  if (mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000b2') ->> 'balance')::bigint <> 5 then
    raise exception 'CHECK_FAILED authenticated B balance';
  end if;
  begin
    perform 1 from mazer.mazer_streak_states;
    raise exception 'CHECK_FAILED authenticated read the streak table';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$
begin
  begin
    perform mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000b2');
    raise exception 'CHECK_FAILED anon executed coin state';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin perform pg_temp.ok('as role authenticated B reads balance 5 (ledger 2 + claim 3), streak table still closed; anon denied'); end $$;

rollback;
