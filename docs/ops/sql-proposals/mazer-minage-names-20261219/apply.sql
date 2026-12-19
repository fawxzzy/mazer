-- Leaderboard name rules (bad-word list, reserved names) + minimum-age confirmation. PROPOSED, NOT APPLIED.
-- Draft of 2026-12-19 (Zac approved the bad-word list, minimum age 13 and "the DB change" on 2026-12-18; the apply
-- itself still needs his box on this file's sha256, a fresh live preimage and an independent review).
--
-- New objects only. No live function body is replaced, so no md5 guard is needed: mazer_set_username,
-- mazer_before_user_created, mazer_claim_signup_username, mazer_enforce_username_origin,
-- mazer_throttle_username_change, mazer_protect_leaderboard_hidden and the leaderboard RPCs are untouched. The one
-- change to an existing object is a NEW trigger on mazer.mazer_profiles.
--
--   1. mazer.mazer_name_terms                  the list: (kind, term) rows, plain lower-case terms (the repository
--                                              keeps them rot13-encoded; this file decodes them at insert).
--   2. mazer.mazer_username_check_v1(text)     NULL when a name may be saved, else the first reason:
--                                              length | charset | letter | blocked | reserved. Owner-only.
--   3. mazer.mazer_username_precheck_v1(text)  {ok, reason, listVersion} for a form that wants to explain a refusal
--                                              before it saves (anon + authenticated; reads only the list).
--   4. trigger mazer_check_username_before_write on mazer.mazer_profiles (BEFORE INSERT OR UPDATE OF username):
--      refuses a NEW or CHANGED name with SQLSTATE 22023, message MAZER_USERNAME_INVALID (the message the live rename
--      path already raises, so every caller keeps working) and DETAIL reason=<reason>. Existing names are never
--      touched or re-checked; the audit query in this folder lists them for the owner. A generated handle
--      (origin 'generated' AND exactly Mazer-######) inserted by the signup trigger is not re-checked. One owner
--      bypass for UPDATE: the README decision 2 data step that resets a refused name to a Mazer-###### handle sets
--      `set local mazer.username_owner_step = 'rename_to_generated'` and runs with no end-user session; anything
--      else (a client, a wrong shape, the flag missing) is checked as usual.
--      The name sorts first among the BEFORE triggers (c < e < p < t), so a refused name never reaches the
--      rename throttle.
--   5. mazer.mazer_age_confirmations           ONE row per account that confirmed it meets the minimum age:
--                                              confirmed_minimum_age (13), policy_version, confirmed_at. No birth
--                                              date, no age, no answer for a player under the minimum: the client
--                                              asks with a neutral screen, works the answer out on the device and
--                                              sends only "confirmed".
--   6. mazer.mazer_age_confirmation_state_v1(p_expected_user_id) / mazer.mazer_age_confirm_v1(p_expected_user_id,
--      p_policy_version): auth-bound read and idempotent confirm (28000 on an account mismatch, same contract as
--      the coin/seen/mail/stars/streak sync).
--
-- Rule spec (identical, step for step, to src/legacy-runtime/legacyNameRules.ts; one shared case fixture proves it):
--   trim spaces; 2..15 chars (length); only A-Z a-z 0-9 . _ - (charset); at least one letter (letter);
--   joined = lower(name) without . _ -; leet = joined with 0o 1i 3e 4a 5s 7t 8b 9g; collapsed = leet with every run of
--   one character cut to one; tokens = parts split at a lower-to-upper case change and at . _ - (as is and as leet), every run of
--   letters, joined, leet.
--   blocked  : a blocked_substring term inside joined / leet (or inside collapsed when the term has no double letter),
--              after every allowed_substring word was blanked out of each form (longest first); or a blocked_token
--              term equal to a whole token (or, for a token with a triple run, equal after collapsing both).
--   reserved : the same token rule for reserved_token terms; reserved_name terms only equal to joined or leet.
--
-- How the list changes later: edit src/legacy-runtime/legacyNameTerms.v1.json (rot13), bump listVersion, run
-- scratch-test/make-sql.mjs to write a NEW proposal's insert/delete rows, and send that file through the same SQL
-- process (scratch PG17 + review + owner box). Clients never write the list (no privilege, RLS on, no policy).
--
-- Privacy: no new personal data except one row per confirming account (a timestamp and two small integers). The
-- precheck function reads only the list, never a profile, so it cannot tell whether a name is taken.
--
-- Locks: the age table's foreign key takes SHARE ROW EXCLUSIVE on auth.users (shared sign-in table) FIRST, then CREATE
-- TRIGGER takes SHARE ROW EXCLUSIVE on mazer.mazer_profiles; both are held until COMMIT. That is the order a signup
-- takes them (insert into auth.users, then the signup trigger's profile insert), so the apply and a signup can queue
-- behind each other but never wait on each other in a cycle (review 2026-12-19: the first draft locked the profile
-- table first). lock_timeout 3s bounds the queue wait; a blocked apply fails and changes nothing. Apply in a
-- low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_NAMES_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('mazer.mazer_profiles') is null
     or to_regclass('auth.users') is null
     or to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_NAMES_PREIMAGE_MISSING_DEPENDENCY';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'mazer' and table_name = 'mazer_profiles'
         and column_name in ('user_id', 'username', 'username_origin')) <> 3 then
    raise exception 'MAZER_NAMES_PREIMAGE_PROFILE_SHAPE';
  end if;
  if to_regclass('mazer.mazer_name_terms') is not null
     or to_regclass('mazer.mazer_age_confirmations') is not null
     or to_regprocedure('mazer.mazer_username_check_v1(text)') is not null
     or to_regprocedure('mazer.mazer_username_precheck_v1(text)') is not null
     or to_regprocedure('mazer.mazer_check_username_before_write()') is not null
     or to_regprocedure('mazer.mazer_age_confirmation_state_v1(uuid)') is not null
     or to_regprocedure('mazer.mazer_age_confirm_v1(uuid,integer)') is not null
     or exists (select 1 from pg_catalog.pg_trigger t
                 where t.tgrelid = 'mazer.mazer_profiles'::regclass
                   and t.tgname = 'mazer_check_username_before_write') then
    raise exception 'MAZER_NAMES_ALREADY_APPLIED';
  end if;
end;
$preflight$;

-- 1. The list ------------------------------------------------------------------------------------------------------

create table mazer.mazer_name_terms (
  kind text not null
    check (kind in ('allowed_substring', 'blocked_substring', 'blocked_token', 'reserved_name', 'reserved_token')),
  term text not null check (term ~ '^[a-z0-9]{2,15}$'),
  list_version integer not null check (list_version between 1 and 100000),
  added_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (kind, term)
);

alter table mazer.mazer_name_terms owner to postgres;
alter table mazer.mazer_name_terms enable row level security;
revoke all on table mazer.mazer_name_terms from public, anon, authenticated, service_role;
grant select on table mazer.mazer_name_terms to service_role;

comment on table mazer.mazer_name_terms is
  'Leaderboard name rules list (bad words, Scunthorpe allow words, reserved names). Changed only through a reviewed SQL proposal; mirrors src/legacy-runtime/legacyNameTerms.v1.json.';

do $terms$
declare
  v_list_version constant integer := 1;
  v_count bigint;
begin
  insert into mazer.mazer_name_terms (kind, term, list_version)
  select v.kind, pg_catalog.translate(v.encoded, 'abcdefghijklmnopqrstuvwxyz', 'nopqrstuvwxyzabcdefghijklm'), v_list_version
  from (values
-- NAME-TERMS-BEGIN
  ('allowed_substring', 'favttre'),
  ('allowed_substring', 'fphagubecr'),
  ('allowed_substring', 'fuvgnxr'),
  ('allowed_substring', 'zvfuvg'),
  ('blocked_substring', '1488'),
  ('blocked_substring', 'avttn'),
  ('blocked_substring', 'avttre'),
  ('blocked_substring', 'cbea'),
  ('blocked_substring', 'cnrqbcuvyr'),
  ('blocked_substring', 'crqbcuvyr'),
  ('blocked_substring', 'cuhpx'),
  ('blocked_substring', 'enturnq'),
  ('blocked_substring', 'fuvg'),
  ('blocked_substring', 'fyhg'),
  ('blocked_substring', 'gbjryurnq'),
  ('blocked_substring', 'intvan'),
  ('blocked_substring', 'jrgonpx'),
  ('blocked_substring', 'juber'),
  ('blocked_substring', 'nefrubyr'),
  ('blocked_substring', 'nffubyr'),
  ('blocked_substring', 'ovgpu'),
  ('blocked_substring', 'phag'),
  ('blocked_substring', 'qvyqb'),
  ('blocked_substring', 'shpx'),
  ('blocked_substring', 'snttbg'),
  ('blocked_substring', 'uvgyre'),
  ('blocked_substring', 'wvmm'),
  ('blocked_substring', 'xvyylbhefrys'),
  ('blocked_substring', 'zbyrfg'),
  ('blocked_token', 'anmv'),
  ('blocked_token', 'arteb'),
  ('blocked_token', 'cevpx'),
  ('blocked_token', 'chffl'),
  ('blocked_token', 'cnrqb'),
  ('blocked_token', 'cnxv'),
  ('blocked_token', 'cravf'),
  ('blocked_token', 'crqb'),
  ('blocked_token', 'cvff'),
  ('blocked_token', 'encr'),
  ('blocked_token', 'encrf'),
  ('blocked_token', 'encvfg'),
  ('blocked_token', 'ergneq'),
  ('blocked_token', 'ergneqrq'),
  ('blocked_token', 'fcvp'),
  ('blocked_token', 'frk'),
  ('blocked_token', 'frkl'),
  ('blocked_token', 'genaal'),
  ('blocked_token', 'gjng'),
  ('blocked_token', 'gvgf'),
  ('blocked_token', 'gvggl'),
  ('blocked_token', 'jnax'),
  ('blocked_token', 'jnaxre'),
  ('blocked_token', 'nahf'),
  ('blocked_token', 'nany'),
  ('blocked_token', 'nefr'),
  ('blocked_token', 'nff'),
  ('blocked_token', 'obbof'),
  ('blocked_token', 'obyybpxf'),
  ('blocked_token', 'onfgneq'),
  ('blocked_token', 'ornare'),
  ('blocked_token', 'pbba'),
  ('blocked_token', 'pbpx'),
  ('blocked_token', 'phz'),
  ('blocked_token', 'puvax'),
  ('blocked_token', 'qlxr'),
  ('blocked_token', 'qvpx'),
  ('blocked_token', 'shd'),
  ('blocked_token', 'shx'),
  ('blocked_token', 'snt'),
  ('blocked_token', 'sntf'),
  ('blocked_token', 'spx'),
  ('blocked_token', 'tbbx'),
  ('blocked_token', 'ubeal'),
  ('blocked_token', 'urvy'),
  ('blocked_token', 'xlf'),
  ('blocked_token', 'xvxr'),
  ('blocked_token', 'xxx'),
  ('blocked_token', 'zvys'),
  ('reserved_name', 'ahyy'),
  ('reserved_name', 'ana'),
  ('reserved_name', 'bjare'),
  ('reserved_name', 'cynlre'),
  ('reserved_name', 'ebbg'),
  ('reserved_name', 'freire'),
  ('reserved_name', 'haqrsvarq'),
  ('reserved_name', 'haxabja'),
  ('reserved_name', 'lbh'),
  ('reserved_name', 'nabalzbhf'),
  ('reserved_name', 'obg'),
  ('reserved_name', 'qri'),
  ('reserved_name', 'qrirybcre'),
  ('reserved_name', 'qryrgrq'),
  ('reserved_name', 'rirelbar'),
  ('reserved_name', 'thrfg'),
  ('reserved_name', 'zr'),
  ('reserved_token', 'bssvpvny'),
  ('reserved_token', 'fgnss'),
  ('reserved_token', 'fhccbeg'),
  ('reserved_token', 'flfgrz'),
  ('reserved_token', 'flfnqzva'),
  ('reserved_token', 'nqzva'),
  ('reserved_token', 'nqzvavfgengbe'),
  ('reserved_token', 'snjkmml'),
  ('reserved_token', 'urycqrfx'),
  ('reserved_token', 'zbq'),
  ('reserved_token', 'zbqf'),
  ('reserved_token', 'zbqrengbe'),
  ('reserved_token', 'znmre')
-- NAME-TERMS-END
  ) as v(kind, encoded);
  get diagnostics v_count = row_count;
  if v_count <> 108 then
    raise exception 'MAZER_NAMES_TERM_COUNT';
  end if;
end;
$terms$;

-- 2. The check -----------------------------------------------------------------------------------------------------

create function mazer.mazer_username_check_v1(p_username text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_name text := pg_catalog.btrim(p_username, ' ');
  v_split text;
  v_joined text;
  v_leet text;
  v_plain_b text;
  v_leet_b text;
  v_collapsed_b text;
  v_tokens text[];
  v_allowed record;
begin
  if v_name is null or pg_catalog.char_length(v_name) not between 2 and 15 then
    return 'length';
  end if;
  if v_name !~ '^[a-zA-Z0-9._-]+$' then
    return 'charset';
  end if;
  if v_name !~ '[a-zA-Z]' then
    return 'letter';
  end if;

  v_split := pg_catalog.lower(pg_catalog.regexp_replace(v_name, '([a-z])([A-Z])', '\1-\2', 'g'));
  v_joined := pg_catalog.regexp_replace(pg_catalog.lower(v_name), '[._-]', '', 'g');
  v_leet := pg_catalog.translate(v_joined, '01345789', 'oieastbg');
  v_plain_b := v_joined;
  v_leet_b := v_leet;
  v_collapsed_b := pg_catalog.regexp_replace(v_leet, '(.)\1+', '\1', 'g');

  select coalesce(pg_catalog.array_agg(distinct s.token), '{}'::text[]) into v_tokens
  from (
    select p.part as token from pg_catalog.regexp_split_to_table(v_split, '[._-]+') as p(part)
    union all
    select pg_catalog.translate(p.part, '01345789', 'oieastbg') from pg_catalog.regexp_split_to_table(v_split, '[._-]+') as p(part)
    union all
    select m.hit[1] from pg_catalog.regexp_matches(v_split, '[a-z]+', 'g') as m(hit)
    union all
    select v_joined
    union all
    select v_leet
  ) as s
  where s.token <> '';

  for v_allowed in
    select n.term from mazer.mazer_name_terms n
    where n.kind = 'allowed_substring'
    order by pg_catalog.char_length(n.term) desc, n.term collate "C"
  loop
    v_plain_b := pg_catalog.replace(v_plain_b, v_allowed.term, '|');
    v_leet_b := pg_catalog.replace(v_leet_b, v_allowed.term, '|');
    v_collapsed_b := pg_catalog.replace(v_collapsed_b, v_allowed.term, '|');
  end loop;

  if exists (
    select 1 from mazer.mazer_name_terms n
    where n.kind = 'blocked_substring'
      and (pg_catalog.strpos(v_plain_b, n.term) > 0
        or pg_catalog.strpos(v_leet_b, n.term) > 0
        or (pg_catalog.regexp_replace(n.term, '(.)\1+', '\1', 'g') = n.term
            and pg_catalog.strpos(v_collapsed_b, n.term) > 0))
  ) or exists (
    select 1 from mazer.mazer_name_terms n cross join pg_catalog.unnest(v_tokens) as t(token)
    where n.kind = 'blocked_token'
      and (t.token = n.term
        or (t.token ~ '(.)\1\1'
            and pg_catalog.regexp_replace(t.token, '(.)\1+', '\1', 'g')
              = pg_catalog.regexp_replace(n.term, '(.)\1+', '\1', 'g')))
  ) then
    return 'blocked';
  end if;

  if exists (
    select 1 from mazer.mazer_name_terms n cross join pg_catalog.unnest(v_tokens) as t(token)
    where n.kind = 'reserved_token'
      and (t.token = n.term
        or (t.token ~ '(.)\1\1'
            and pg_catalog.regexp_replace(t.token, '(.)\1+', '\1', 'g')
              = pg_catalog.regexp_replace(n.term, '(.)\1+', '\1', 'g')))
  ) or exists (
    select 1 from mazer.mazer_name_terms n
    where n.kind = 'reserved_name' and (n.term = v_joined or n.term = v_leet)
  ) then
    return 'reserved';
  end if;

  return null;
end;
$fn$;

alter function mazer.mazer_username_check_v1(text) owner to postgres;
revoke all on function mazer.mazer_username_check_v1(text) from public, anon, authenticated, service_role;

create function mazer.mazer_username_precheck_v1(p_username text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select pg_catalog.jsonb_build_object(
    'ok', r.reason is null,
    'reason', r.reason,
    'listVersion', (select pg_catalog.max(n.list_version) from mazer.mazer_name_terms n)
  )
  from (select mazer.mazer_username_check_v1(pg_catalog.left(p_username, 64)) as reason) as r;
$fn$;

alter function mazer.mazer_username_precheck_v1(text) owner to postgres;
revoke all on function mazer.mazer_username_precheck_v1(text) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_username_precheck_v1(text) to anon, authenticated;

-- 3. The trigger ---------------------------------------------------------------------------------------------------

create function mazer.mazer_check_username_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_reason text;
begin
  if tg_op = 'UPDATE' and new.username is not distinct from old.username then
    return new;
  end if;
  if tg_op = 'INSERT' and new.username_origin = 'generated' and new.username ~ '^Mazer-[0-9]{6}$' then
    return new;
  end if;
  -- Owner data step only (README decision 2): reset a saved name to a generated handle. All three must hold: the
  -- transaction set mazer.username_owner_step, no end-user session is present (auth.uid() is null, as for the
  -- owner's SQL session; a PostgREST or RPC caller always has one), and the new name is exactly Mazer-######.
  if tg_op = 'UPDATE'
     and pg_catalog.current_setting('mazer.username_owner_step', true) = 'rename_to_generated'
     and (select auth.uid()) is null
     and new.username ~ '^Mazer-[0-9]{6}$' then
    return new;
  end if;
  v_reason := mazer.mazer_username_check_v1(new.username);
  if v_reason is not null then
    raise exception using
      errcode = '22023',
      message = 'MAZER_USERNAME_INVALID',
      detail = 'reason=' || v_reason,
      hint = 'mazer.mazer_username_precheck_v1 explains a name before saving it.';
  end if;
  return new;
end;
$fn$;

alter function mazer.mazer_check_username_before_write() owner to postgres;
revoke all on function mazer.mazer_check_username_before_write() from public, anon, authenticated, service_role;

-- The trigger itself is created after the age table (below), so this file locks auth.users before
-- mazer.mazer_profiles: the same order a signup takes them (row into auth.users, then the profile insert).

-- 4. Minimum-age confirmation --------------------------------------------------------------------------------------

create table mazer.mazer_age_confirmations (
  user_id uuid primary key references auth.users (id) on delete cascade,
  confirmed_minimum_age smallint not null check (confirmed_minimum_age between 13 and 21),
  policy_version integer not null check (policy_version between 1 and 1000),
  confirmed_at timestamptz not null default pg_catalog.clock_timestamp()
);

alter table mazer.mazer_age_confirmations owner to postgres;
alter table mazer.mazer_age_confirmations enable row level security;
revoke all on table mazer.mazer_age_confirmations from public, anon, authenticated, service_role;
grant select on table mazer.mazer_age_confirmations to service_role;

comment on table mazer.mazer_age_confirmations is
  'One row per account that confirmed it meets the Mazer minimum age (13, Zac 2026-12-18). No birth date or age is stored; an under-age answer stores nothing.';

-- Attach the name check now: auth.users is already locked (the foreign key above), mazer.mazer_profiles comes second.
create trigger mazer_check_username_before_write
before insert or update of username on mazer.mazer_profiles
for each row execute function mazer.mazer_check_username_before_write();

create function mazer.mazer_age_confirmation_state_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_minimum_age constant smallint := 13;
  v_user_id uuid := (select auth.uid());
  v_row mazer.mazer_age_confirmations%rowtype;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_age_confirmation account mismatch' using errcode = '28000';
  end if;
  select * into v_row from mazer.mazer_age_confirmations a where a.user_id = v_user_id;
  return pg_catalog.jsonb_build_object(
    'minimumAge', v_minimum_age,
    'confirmed', found and v_row.confirmed_minimum_age >= v_minimum_age,
    'confirmedMinimumAge', v_row.confirmed_minimum_age,
    'policyVersion', v_row.policy_version,
    'confirmedAt', v_row.confirmed_at
  );
end;
$fn$;

create function mazer.mazer_age_confirm_v1(p_expected_user_id uuid, p_policy_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_minimum_age constant smallint := 13;
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_age_confirmation account mismatch' using errcode = '28000';
  end if;
  if p_policy_version is null or p_policy_version not between 1 and 1000 then
    raise exception 'MAZER_AGE_POLICY_VERSION_INVALID' using errcode = '22023';
  end if;
  insert into mazer.mazer_age_confirmations as a (user_id, confirmed_minimum_age, policy_version)
  values (v_user_id, v_minimum_age, p_policy_version)
  on conflict (user_id) do update
    set confirmed_minimum_age = greatest(a.confirmed_minimum_age, excluded.confirmed_minimum_age),
        policy_version = excluded.policy_version,
        confirmed_at = pg_catalog.clock_timestamp()
    where a.policy_version < excluded.policy_version
       or a.confirmed_minimum_age < excluded.confirmed_minimum_age;
  return mazer.mazer_age_confirmation_state_v1(p_expected_user_id);
end;
$fn$;

alter function mazer.mazer_age_confirmation_state_v1(uuid) owner to postgres;
alter function mazer.mazer_age_confirm_v1(uuid, integer) owner to postgres;
revoke all on function mazer.mazer_age_confirmation_state_v1(uuid) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_age_confirm_v1(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_age_confirmation_state_v1(uuid) to authenticated;
grant execute on function mazer.mazer_age_confirm_v1(uuid, integer) to authenticated;

comment on function mazer.mazer_username_check_v1(text) is
  'NULL when a username may be saved, else length | charset | letter | blocked | reserved. Mirrors src/legacy-runtime/legacyNameRules.ts.';
comment on function mazer.mazer_username_precheck_v1(text) is
  'Explains a username before it is saved: {ok, reason, listVersion}. Reads only the list, never a profile.';
comment on function mazer.mazer_age_confirmation_state_v1(uuid) is
  'Auth-bound: has this account confirmed the minimum age (13)? Writes nothing.';
comment on function mazer.mazer_age_confirm_v1(uuid, integer) is
  'Auth-bound, idempotent: records that this account confirmed the minimum age under a policy version. Stores no age.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected state ---------------------------------

do $postcondition$
declare
  v_expected_terms constant bigint := 108;
  v_table text;
  v_fn text;
begin
  if (select count(*) from mazer.mazer_name_terms) <> v_expected_terms then
    raise exception 'MAZER_NAMES_POSTCONDITION_TERM_COUNT';
  end if;
  foreach v_table in array array['mazer.mazer_name_terms', 'mazer.mazer_age_confirmations'] loop
    if has_table_privilege('anon', v_table, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', v_table, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'MAZER_NAMES_POSTCONDITION_CLIENT_TABLE_PRIVILEGE';
    end if;
    if not has_table_privilege('service_role', v_table, 'select')
       or has_table_privilege('service_role', v_table, 'insert,update,delete,truncate,references,trigger') then
      raise exception 'MAZER_NAMES_POSTCONDITION_SERVICE_ROLE';
    end if;
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_table::regclass)
       or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = v_table::regclass) then
      raise exception 'MAZER_NAMES_POSTCONDITION_RLS';
    end if;
  end loop;
  foreach v_fn in array array['mazer.mazer_username_check_v1(text)', 'mazer.mazer_check_username_before_write()'] loop
    if has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_NAMES_POSTCONDITION_INTERNAL_ACL';
    end if;
  end loop;
  if not has_function_privilege('anon', 'mazer.mazer_username_precheck_v1(text)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_username_precheck_v1(text)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_username_precheck_v1(text)', 'execute') then
    raise exception 'MAZER_NAMES_POSTCONDITION_PRECHECK_ACL';
  end if;
  foreach v_fn in array array['mazer.mazer_age_confirmation_state_v1(uuid)', 'mazer.mazer_age_confirm_v1(uuid,integer)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_NAMES_POSTCONDITION_AGE_ACL';
    end if;
  end loop;
  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'mazer.mazer_profiles'::regclass
                    and t.tgname = 'mazer_check_username_before_write'
                    and t.tgenabled = 'O') then
    raise exception 'MAZER_NAMES_POSTCONDITION_TRIGGER';
  end if;
  -- Every reserved and blocked term must be refused on its own, and every allowed word must pass: proves the
  -- function and the list agree inside the same transaction.
  if exists (select 1 from mazer.mazer_name_terms n
              where n.kind in ('reserved_name', 'reserved_token')
                and mazer.mazer_username_check_v1(n.term) is distinct from 'reserved')
     or exists (select 1 from mazer.mazer_name_terms n
                 where n.kind in ('blocked_substring', 'blocked_token') and n.term ~ '[a-z]'
                   and mazer.mazer_username_check_v1(n.term) is distinct from 'blocked')
     or exists (select 1 from mazer.mazer_name_terms n
                 where n.kind = 'allowed_substring' and mazer.mazer_username_check_v1(n.term) is not null) then
    raise exception 'MAZER_NAMES_POSTCONDITION_SELF_CHECK';
  end if;
end;
$postcondition$;

commit;
