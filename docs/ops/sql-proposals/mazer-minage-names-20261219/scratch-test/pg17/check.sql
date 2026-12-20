-- Behaviour + access checks for apply.sql, run by `scratch-pg.mjs pair --check` after the apply as the runner role
-- (postgres, NOT a superuser). Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS on a
-- pass. The whole file runs in one transaction that is rolled back at the end, so the rollback sees an empty age table.
-- Seed (seed.sql): a1 Swift.Fox claimed, a2 Mazer-123456 generated, a3 / a4 / a6 existing refused names (blocked,
-- reserved brand, reserved), a5 an allowed word; b7 and b8 have no profile yet; check 11 adds c1-c3 (no profile).
-- The NAME-CASES and AUDIT-QUERY blocks and the two pins are written by ../make-sql.mjs (never edit them by hand).
-- Case names stay rot13-encoded; a miss is reported by case number only, so no log line spells a refused word.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.rot13(p text) returns text language sql immutable as $$
  select pg_catalog.translate(p, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
    'NOPQRSTUVWXYZABCDEFGHIJKLMnopqrstuvwxyzabcdefghijklm') $$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;
create function pg_temp.uid(p_key text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000000' || p_key)::uuid $$;

create temp table cases (n integer primary key, encoded text not null, expect text);
insert into cases (n, encoded, expect) values
-- NAME-CASES-BEGIN
  (1, 'n', 'length'),
  (2, 'nopqrstuvwxyzabc', 'length'),
  (3, 'no', null),
  (4, 'nopqrstuvwxyzab', null),
  (5, '  no  ', null),
  (6, 'n o', 'charset'),
  (7, 'no!', 'charset'),
  (8, 'pnsé', 'charset'),
  (9, '12345', 'letter'),
  (10, '..--__', 'letter'),
  (11, 'k1', null),
  (12, '', 'length'),
  (13, 'shpx', 'blocked'),
  (14, 'SHPX', 'blocked'),
  (15, 's.h.p.x', 'blocked'),
  (16, 'shhhpx', 'blocked'),
  (17, 'shhpx', 'blocked'),
  (18, 'Zbbq', null),
  (19, 'Fuvvgnxr', null),
  (20, 'kKshpxKk', 'blocked'),
  (21, 'fu1g', 'blocked'),
  (22, '8vgpu', 'blocked'),
  (23, 'jube3', 'blocked'),
  (24, 'fyh7', 'blocked'),
  (25, 'sn9tbg', 'blocked'),
  (26, '5uvg_ybeq', 'blocked'),
  (27, 'FuvgUrnq', 'blocked'),
  (28, 'Nff69', 'blocked'),
  (29, 'n55', 'blocked'),
  (30, 'Ovt_Nff_Zvxr', 'blocked'),
  (31, 'nfff', 'blocked'),
  (32, 'OvtNffZvxr', 'blocked'),
  (33, 'a1ttre', 'blocked'),
  (34, 'kavttn', 'blocked'),
  (35, 'Urvy1488', 'blocked'),
  (36, 'pbba_uhagre', 'blocked'),
  (37, 'snt', 'blocked'),
  (38, 'Uvgyresna', 'blocked'),
  (39, 'x.l.f', 'blocked'),
  (40, 'p0px', 'blocked'),
  (41, 'QvpxZnfgre', 'blocked'),
  (42, 'encvfg', 'blocked'),
  (43, 'cbea_fgne', 'blocked'),
  (44, 'frkl-tvey', 'blocked'),
  (45, 'Fphagubecr', null),
  (46, 'Cravfgbar', null),
  (47, 'Pbpxohea', null),
  (48, 'Nffnffva', null),
  (49, 'Pynffvp', null),
  (50, 'Onff', null),
  (51, 'Tenffubccre', null),
  (52, 'Fhffrk', null),
  (53, 'Rffrk', null),
  (54, 'Nanylfg', null),
  (55, 'Gurencvfg', null),
  (56, 'Fuvgnxr', null),
  (57, 'Phzhyngvir', null),
  (58, 'Qbphzrag', null),
  (59, 'Qvpxraf', null),
  (60, 'Unapbpx', null),
  (61, 'Pbpxgnvy', null),
  (62, 'Crnpbpx', null),
  (63, 'Gvgna', null),
  (64, 'Favttrevat', null),
  (65, 'Avtre', null),
  (66, 'Avtrevn', null),
  (67, 'Fcvpr', null),
  (68, 'Enppbba', null),
  (69, 'Pbpbba', null),
  (70, 'Tencr', null),
  (71, 'Qencr', null),
  (72, 'Fpencr', null),
  (73, 'Gbecrqb', null),
  (74, 'Crqbzrgre', null),
  (75, 'Zvysbeq', null),
  (76, 'Fjnaxl', null),
  (77, 'Cevpxyl', null),
  (78, 'Pnany', null),
  (79, 'Onany', null),
  (80, 'Zbagrarteb', null),
  (81, 'Zvfuvg', null),
  (82, 'Nefrany', null),
  (83, 'Cnffvba', null),
  (84, 'Tynff', null),
  (85, 'Obool', null),
  (86, 'Obo', null),
  (87, 'Cnff', null),
  (88, 'Xnlnx', null),
  (89, 'Nfvna', null),
  (90, 'Uryyb', null),
  (91, 'Furyy', null),
  (92, 'Ubzre', null),
  (93, 'Znml', null),
  (94, 'Znmr_ehaare', null),
  (95, 'Zbqrea', null),
  (96, 'Zbqry', null),
  (97, 'Qriyva', null),
  (98, 'Ebbgrq', null),
  (99, 'Bjaref', null),
  (100, 'Obgnal', null),
  (101, 'Frkgba', null),
  (102, 'zme-dn-1112', null),
  (103, 'Znmre-000001', 'reserved'),
  (104, 'nqzva', 'reserved'),
  (105, '4qz1a', 'reserved'),
  (106, 'Znmre_Bssvpvny', 'reserved'),
  (107, 'NqzvaWbr', 'reserved'),
  (108, 'ZbqFdhnq', 'reserved'),
  (109, 'snjkmml', 'reserved'),
  (110, 'Snjkmml_Sna', 'reserved'),
  (111, 'nqzvvva', 'reserved'),
  (112, 'nqzvva', null),
  (113, 'ahyy', 'reserved'),
  (114, 'A.h.y.y', 'reserved'),
  (115, 'AhyyCbvagre', null),
  (116, 'Cynlre', 'reserved'),
  (117, 'Cynlre1', null),
  (118, 'zr', 'reserved'),
  (119, 'ZrGbb', null),
  (120, 'ebbg', 'reserved'),
  (121, 'e00g', 'reserved'),
  (122, 'nqzva_shpx', 'blocked')
-- NAME-CASES-END
;

-- AUDIT-QUERY-BEGIN
create temp view audit_v as
with recursive
terms (kind, term) as (
  select v.kind, pg_catalog.translate(v.encoded, 'abcdefghijklmnopqrstuvwxyz', 'nopqrstuvwxyzabcdefghijklm')
  from (values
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
  ) as v (kind, encoded)
),
allowed (term, n) as (
  select t.term, pg_catalog.row_number() over (order by pg_catalog.char_length(t.term) desc, t.term collate "C")
  from terms t
  where t.kind = 'allowed_substring'
),
profiles (user_id, username, username_origin, leaderboard_hidden, v) as (
  select p.user_id, p.username, p.username_origin, p.leaderboard_hidden, pg_catalog.btrim(p.username, ' ')
  from mazer.mazer_profiles p
),
forms (user_id, v, split, joined, leet) as (
  select f.user_id, f.v, f.split, f.joined, pg_catalog.translate(f.joined, '01345789', 'oieastbg')
  from (
    select p.user_id, p.v,
      pg_catalog.lower(pg_catalog.regexp_replace(p.v, '([a-z])([A-Z])', '\1-\2', 'g')) as split,
      pg_catalog.regexp_replace(pg_catalog.lower(p.v), '[._-]', '', 'g') as joined
    from profiles p
  ) as f
),
blank (user_id, step, plain_b, leet_b, collapsed_b) as (
  select f.user_id, 0::bigint, f.joined, f.leet, pg_catalog.regexp_replace(f.leet, '(.)\1+', '\1', 'g')
  from forms f
  union all
  select b.user_id, b.step + 1, pg_catalog.replace(b.plain_b, a.term, '|'), pg_catalog.replace(b.leet_b, a.term, '|'),
    pg_catalog.replace(b.collapsed_b, a.term, '|')
  from blank b
  join allowed a on a.n = b.step + 1
),
blanked as (
  select distinct on (b.user_id) b.user_id, b.plain_b, b.leet_b, b.collapsed_b
  from blank b
  order by b.user_id, b.step desc
),
tokens (user_id, token) as (
  select s.user_id, s.token
  from (
    select f.user_id, x.part as token from forms f cross join lateral pg_catalog.regexp_split_to_table(f.split, '[._-]+') as x (part)
    union all
    select f.user_id, pg_catalog.translate(x.part, '01345789', 'oieastbg') from forms f cross join lateral pg_catalog.regexp_split_to_table(f.split, '[._-]+') as x (part)
    union all
    select f.user_id, m.hit[1] from forms f cross join lateral pg_catalog.regexp_matches(f.split, '[a-z]+', 'g') as m (hit)
    union all
    select f.user_id, f.joined from forms f
    union all
    select f.user_id, f.leet from forms f
  ) as s
  where s.token <> ''
),
verdict (user_id, reason) as (
  select f.user_id,
    case
      when f.v is null or pg_catalog.char_length(f.v) not between 2 and 15 then 'length'
      when f.v !~ '^[a-zA-Z0-9._-]+$' then 'charset'
      when f.v !~ '[a-zA-Z]' then 'letter'
      when exists (
          select 1 from terms t
          where t.kind = 'blocked_substring'
            and (pg_catalog.strpos(b.plain_b, t.term) > 0
              or pg_catalog.strpos(b.leet_b, t.term) > 0
              or (pg_catalog.regexp_replace(t.term, '(.)\1+', '\1', 'g') = t.term and pg_catalog.strpos(b.collapsed_b, t.term) > 0)))
        or exists (
          select 1 from terms t join tokens k on k.user_id = f.user_id
          where t.kind = 'blocked_token'
            and (k.token = t.term
              or (k.token ~ '(.)\1\1'
                and pg_catalog.regexp_replace(k.token, '(.)\1+', '\1', 'g') = pg_catalog.regexp_replace(t.term, '(.)\1+', '\1', 'g'))))
        then 'blocked'
      when exists (
          select 1 from terms t join tokens k on k.user_id = f.user_id
          where t.kind = 'reserved_token'
            and (k.token = t.term
              or (k.token ~ '(.)\1\1'
                and pg_catalog.regexp_replace(k.token, '(.)\1+', '\1', 'g') = pg_catalog.regexp_replace(t.term, '(.)\1+', '\1', 'g'))))
        or exists (select 1 from terms t where t.kind = 'reserved_name' and (t.term = f.joined or t.term = f.leet))
        then 'reserved'
    end
  from forms f
  join blanked b on b.user_id = f.user_id
)
select p.user_id, p.username, p.username_origin, p.leaderboard_hidden, v.reason
from verdict v
join profiles p on p.user_id = v.user_id
where v.reason is not null
  and p.username !~ '^Mazer-[0-9]{6}$'
order by v.reason collate "C", p.username collate "C";
-- AUDIT-QUERY-END

-- 1. Catalog shape and access ---------------------------------------------------------------------------------------
do $$
declare
  t text;
  f text;
  v_triggers text;
begin
  foreach t in array array['mazer.mazer_name_terms', 'mazer.mazer_age_confirmations'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'CHECK_FAILED client role has a privilege on %', t;
    end if;
    if not has_table_privilege('service_role', t, 'select')
       or has_table_privilege('service_role', t, 'insert,update,delete,truncate,references,trigger') then
      raise exception 'CHECK_FAILED service_role privileges on % are not select-only', t;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass) then
      raise exception 'CHECK_FAILED RLS not enabled on %', t;
    end if;
    if exists (select 1 from pg_policy p where p.polrelid = t::regclass) then
      raise exception 'CHECK_FAILED % has a policy', t;
    end if;
    if (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = t::regclass) <> current_user then
      raise exception 'CHECK_FAILED % is not owned by the runner', t;
    end if;
  end loop;
  if not exists (select 1 from pg_constraint k where k.conrelid = 'mazer.mazer_age_confirmations'::regclass
                 and k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c') then
    raise exception 'CHECK_FAILED age table has no on delete cascade to auth.users';
  end if;
  if exists (select 1 from information_schema.columns c
             where c.table_schema = 'mazer' and c.table_name = 'mazer_age_confirmations'
               and c.column_name not in ('user_id', 'confirmed_minimum_age', 'policy_version', 'confirmed_at')) then
    raise exception 'CHECK_FAILED age table stores more than the four reviewed columns';
  end if;
  foreach f in array array['mazer.mazer_username_check_v1(text)', 'mazer.mazer_username_precheck_v1(text)',
                           'mazer.mazer_check_username_before_write()', 'mazer.mazer_age_confirmation_state_v1(uuid)',
                           'mazer.mazer_age_confirm_v1(uuid,integer)'] loop
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                   and 'search_path=""' = any (p.proconfig) and pg_get_userbyid(p.proowner) = current_user) then
      raise exception 'CHECK_FAILED % is not security definer with an empty search_path owned by the runner', f;
    end if;
    if has_function_privilege('public', f, 'execute') or has_function_privilege('service_role', f, 'execute') then
      raise exception 'CHECK_FAILED % is executable by public or service_role', f;
    end if;
  end loop;
  if has_function_privilege('anon', 'mazer.mazer_username_check_v1(text)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_username_check_v1(text)', 'execute')
     or has_function_privilege('authenticated', 'mazer.mazer_check_username_before_write()', 'execute')
     or not has_function_privilege('anon', 'mazer.mazer_username_precheck_v1(text)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_username_precheck_v1(text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_age_confirm_v1(uuid,integer)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_age_confirmation_state_v1(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_age_confirm_v1(uuid,integer)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_age_confirmation_state_v1(uuid)', 'execute') then
    raise exception 'CHECK_FAILED function execute grants differ from the reviewed set';
  end if;
  -- BEFORE row triggers fire in name order: the name check must run before the origin rule and the rename throttle.
  select string_agg(t2.tgname, ',' order by t2.tgname collate "C") into v_triggers
  from pg_trigger t2 where t2.tgrelid = 'mazer.mazer_profiles'::regclass and not t2.tgisinternal and (t2.tgtype & 2) = 2;
  if v_triggers <> 'mazer_check_username_before_write,mazer_enforce_username_origin_before_update,'
                   'mazer_protect_leaderboard_hidden_before_write,mazer_throttle_username_change_before_update' then
    raise exception 'CHECK_FAILED BEFORE trigger order is %', v_triggers;
  end if;
  if pg_get_triggerdef((select t3.oid from pg_trigger t3 where t3.tgrelid = 'mazer.mazer_profiles'::regclass
                        and t3.tgname = 'mazer_check_username_before_write'))
     not like '%BEFORE INSERT OR UPDATE OF username ON mazer.mazer_profiles FOR EACH ROW%' then
    raise exception 'CHECK_FAILED trigger definition changed';
  end if;
  perform pg_temp.ok('1 catalog: tables locked to clients, five definer functions, reviewed grants, trigger runs first');
end $$;

-- 2. The list and the audit on the seed ------------------------------------------------------------------------------
do $$
declare
  v_terms_md5 constant text := '6c629b5e10eb074c436daa980d522597';
  v_terms_count constant bigint := 108;
  v_md5 text;
  v_n bigint;
  v_audit text;
begin
  select md5(string_agg(n.kind || ':' || n.term, ',' order by n.kind collate "C", n.term collate "C")), count(*)
    into v_md5, v_n from mazer.mazer_name_terms n;
  if v_n <> v_terms_count or v_md5 <> v_terms_md5 then
    raise exception 'CHECK_FAILED term list count % md5 %', v_n, v_md5;
  end if;
  if (select count(distinct n.list_version) from mazer.mazer_name_terms n) <> 1
     or (select max(n.list_version) from mazer.mazer_name_terms n) <> 1 then
    raise exception 'CHECK_FAILED list_version is not 1 on every row';
  end if;
  select string_agg(right(a.user_id::text, 2) || '=' || a.reason, ',' order by a.user_id) into v_audit from audit_v a;
  if v_audit is distinct from 'a3=blocked,a4=reserved,a6=reserved' then
    raise exception 'CHECK_FAILED audit on the seed returned %', v_audit;
  end if;
  perform pg_temp.ok(format('2 list: %s terms, md5 %s, version 1; audit on the seed lists exactly a3 blocked, a4 and a6 reserved', v_n, v_md5));
end $$;

-- 3. Every shared fixture case through the function ------------------------------------------------------------------
do $$
declare
  v_n bigint;
  v_miss text;
begin
  select count(*) into v_n from cases;
  select string_agg(c.n || ':' || coalesce(r.got, 'null') || '/' || coalesce(c.expect, 'null'), ', ' order by c.n) into v_miss
  from cases c
  cross join lateral (select mazer.mazer_username_check_v1(pg_temp.rot13(c.encoded)) as got) as r
  where r.got is distinct from c.expect;
  if v_n < 100 or v_miss is not null then
    raise exception 'CHECK_FAILED fixture cases (%): misses %', v_n, v_miss;
  end if;
  if mazer.mazer_username_check_v1(null) is distinct from 'length' then
    raise exception 'CHECK_FAILED null name is not length';
  end if;
  perform pg_temp.ok(format('3 function agrees with all %s shared fixture cases (the same file vitest runs)', v_n));
end $$;

-- 4. Precheck as anon and the client role boundaries -----------------------------------------------------------------
do $$
declare
  v_names text[];
  v_expect text[];
  v_answer jsonb;
  v_miss integer := 0;
  i integer;
begin
  select array_agg(pg_temp.rot13(c.encoded) order by c.n), array_agg(c.expect order by c.n) into v_names, v_expect from cases c;
  perform set_config('role', 'anon', true);
  for i in 1 .. array_length(v_names, 1) loop
    v_answer := mazer.mazer_username_precheck_v1(v_names[i]);
    if (v_answer ->> 'reason') is distinct from v_expect[i]
       or (v_answer ->> 'ok')::boolean is distinct from (v_expect[i] is null)
       or (v_answer ->> 'listVersion')::integer is distinct from 1 then
      v_miss := v_miss + 1;
    end if;
  end loop;
  if v_miss <> 0 then raise exception 'CHECK_FAILED precheck misses %', v_miss; end if;
  if mazer.mazer_username_precheck_v1(repeat('a', 100)) ->> 'reason' is distinct from 'length'
     or mazer.mazer_username_precheck_v1(null) ->> 'reason' is distinct from 'length' then
    raise exception 'CHECK_FAILED precheck of a long or null name';
  end if;
  begin
    perform mazer.mazer_username_check_v1('abc');
    raise exception 'CHECK_FAILED anon ran the internal check';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from mazer.mazer_name_terms;
    raise exception 'CHECK_FAILED anon read the list';
  exception when insufficient_privilege then null;
  end;
  begin
    perform mazer.mazer_age_confirmation_state_v1(pg_temp.uid('a1'));
    raise exception 'CHECK_FAILED anon read an age state';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'authenticated', true);
  begin
    perform 1 from mazer.mazer_name_terms;
    raise exception 'CHECK_FAILED authenticated read the list';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from mazer.mazer_age_confirmations;
    raise exception 'CHECK_FAILED authenticated read the age table';
  exception when insufficient_privilege then null;
  end;
  begin
    perform mazer.mazer_username_check_v1('abc');
    raise exception 'CHECK_FAILED authenticated ran the internal check';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'postgres', true);
  perform pg_temp.ok(format('4 precheck as anon agrees with all %s cases (listVersion 1); clients cannot read the list, the age table or run the internal check', array_length(v_names, 1)));
end $$;

-- 5. Rename through the live mazer_set_username (security definer) -----------------------------------------------------
do $$
declare
  v_msg text;
  v_detail text;
  v_state text;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.uid('a1')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    perform mazer.mazer_set_username(pg_temp.uid('a1'), pg_temp.rot13('Ovt_Nff_Zvxr'));
    raise exception 'CHECK_FAILED blocked rename saved';
  exception when sqlstate '22023' then
    get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
  end;
  if v_msg <> 'MAZER_USERNAME_INVALID' or v_detail <> 'reason=blocked' then
    raise exception 'CHECK_FAILED blocked rename answered % / %', v_msg, v_detail;
  end if;
  begin
    perform mazer.mazer_set_username(pg_temp.uid('a1'), pg_temp.rot13('Znmre_Bssvpvny'));
    raise exception 'CHECK_FAILED reserved rename saved';
  exception when sqlstate '22023' then
    get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
  end;
  if v_msg <> 'MAZER_USERNAME_INVALID' or v_detail <> 'reason=reserved' then
    raise exception 'CHECK_FAILED reserved rename answered % / %', v_msg, v_detail;
  end if;
  -- The live charset refusal still comes from mazer_set_username itself (no detail): the client reads it as charset.
  begin
    perform mazer.mazer_set_username(pg_temp.uid('a1'), 'no spaces');
    raise exception 'CHECK_FAILED charset rename saved';
  exception when sqlstate '22023' then
    get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
  end;
  if v_msg <> 'MAZER_USERNAME_INVALID' or coalesce(v_detail, '') <> '' then
    raise exception 'CHECK_FAILED charset rename answered % / %', v_msg, v_detail;
  end if;
  perform set_config('role', 'postgres', true);
  if (select p.username from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a1')) <> 'Swift.Fox'
     or exists (select 1 from mazer.mazer_username_changes c where c.user_id = pg_temp.uid('a1')) then
    raise exception 'CHECK_FAILED a refused rename changed the name or used the rename budget';
  end if;
  perform set_config('role', 'authenticated', true);
  if mazer.mazer_set_username(pg_temp.uid('a1'), '  Calm.River ') <> 'Calm.River' then
    raise exception 'CHECK_FAILED good rename did not save';
  end if;
  begin
    perform mazer.mazer_set_username(pg_temp.uid('a1'), 'Calm.Lake');
    raise exception 'CHECK_FAILED throttle no longer applies';
  exception when sqlstate 'PT429' then null;
  end;
  -- With the rename budget spent, a bad name is still refused by the name rule (it runs first).
  begin
    perform mazer.mazer_set_username(pg_temp.uid('a1'), pg_temp.rot13('shpx'));
    raise exception 'CHECK_FAILED blocked rename saved after the throttle';
  exception when sqlstate '22023' then
    get stacked diagnostics v_detail = pg_exception_detail;
  end;
  if v_detail <> 'reason=blocked' then raise exception 'CHECK_FAILED order: %', v_detail; end if;
  perform set_config('role', 'postgres', true);
  select p.username || '/' || p.username_origin || '/' || (select count(*) from mazer.mazer_username_changes c where c.user_id = p.user_id)
    into v_state from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a1');
  if v_state <> 'Calm.River/claimed/1' then raise exception 'CHECK_FAILED after renames: %', v_state; end if;
  perform pg_temp.ok('5 set_username: blocked and reserved refused with 22023 + reason, charset keeps the live answer, refusals cost no rename budget, a good rename saves, throttle still applies, rule runs before throttle');
end $$;

-- 6. Direct table writes by the signed-in owner (PostgREST UPDATE) ---------------------------------------------------
do $$
declare
  v_detail text;
  v_state text;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.uid('a2')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    update mazer.mazer_profiles set username = pg_temp.rot13('n55') where user_id = pg_temp.uid('a2');
    raise exception 'CHECK_FAILED blocked direct update saved';
  exception when sqlstate '22023' then
    get stacked diagnostics v_detail = pg_exception_detail;
  end;
  if v_detail <> 'reason=blocked' then raise exception 'CHECK_FAILED direct update answered %', v_detail; end if;
  -- A rename to another generated-looking handle is a claim, so it is checked (and refused: mazer is reserved).
  begin
    update mazer.mazer_profiles set username = 'Mazer-999999', username_origin = 'generated' where user_id = pg_temp.uid('a2');
    raise exception 'CHECK_FAILED rename to a generated-looking handle saved';
  exception when sqlstate '22023' then null;
  end;
  update mazer.mazer_profiles set username = 'Quiet.Owl' where user_id = pg_temp.uid('a2');
  -- An existing refused name is never re-checked: other columns and a same-name write still save.
  perform set_config('request.jwt.claim.sub', pg_temp.uid('a3')::text, true);
  update mazer.mazer_profiles set settings = '{"k": 1}'::jsonb where user_id = pg_temp.uid('a3');
  update mazer.mazer_profiles set username = username, display_name = 'x' where user_id = pg_temp.uid('a3');
  begin
    update mazer.mazer_profiles set username = pg_temp.rot13('Nff69') where user_id = pg_temp.uid('a3');
    raise exception 'CHECK_FAILED existing bad name changed to another bad name';
  exception when sqlstate '22023' then null;
  end;
  perform set_config('role', 'postgres', true);
  select string_agg(p.username_origin || ':' || (p.settings ->> 'k')::text, ',') into v_state
  from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a3');
  if (select p.username from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a2')) <> 'Quiet.Owl'
     or (select p.username_origin from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a2')) <> 'claimed'
     or (select p.username from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a3')) <> pg_temp.rot13('Ovt_Nff')
     or v_state <> 'claimed:1' then
    raise exception 'CHECK_FAILED direct writes left the wrong state';
  end if;
  perform pg_temp.ok('6 direct UPDATE: bad and generated-looking renames refused, a good first claim saves, an existing refused name keeps saving other columns');
end $$;

-- 7. INSERT (the signup trigger's path) ------------------------------------------------------------------------------
do $$
declare
  v_detail text;
begin
  insert into mazer.mazer_profiles (user_id, username, username_origin) values (pg_temp.uid('b7'), 'Mazer-654321', 'generated');
  begin
    insert into mazer.mazer_profiles (user_id, username, username_origin) values (pg_temp.uid('b8'), pg_temp.rot13('Znmre_Bssvpvny'), 'claimed');
    raise exception 'CHECK_FAILED reserved claimed insert saved';
  exception when sqlstate '22023' then
    get stacked diagnostics v_detail = pg_exception_detail;
  end;
  if v_detail <> 'reason=reserved' then raise exception 'CHECK_FAILED claimed insert answered %', v_detail; end if;
  begin
    insert into mazer.mazer_profiles (user_id, username, username_origin) values (pg_temp.uid('b8'), 'Mazer-65432', 'generated');
    raise exception 'CHECK_FAILED a generated origin with the wrong shape skipped the check';
  exception when sqlstate '22023' then null;
  end;
  begin
    insert into mazer.mazer_profiles (user_id, username, username_origin) values (pg_temp.uid('b8'), pg_temp.rot13('shpx'), 'generated');
    raise exception 'CHECK_FAILED a generated origin with a bad word skipped the check';
  exception when sqlstate '22023' then null;
  end;
  insert into mazer.mazer_profiles (user_id, username, username_origin) values (pg_temp.uid('b8'), 'Brave.Kite', 'claimed');
  if (select count(*) from mazer.mazer_profiles p where p.user_id in (pg_temp.uid('b7'), pg_temp.uid('b8'))) <> 2 then
    raise exception 'CHECK_FAILED inserts';
  end if;
  perform pg_temp.ok('7 INSERT: a generated Mazer-###### handle saves unchecked, a claimed reserved name and a wrong-shape or bad generated name are refused, a good claim saves');
end $$;

-- 8. Minimum-age confirmation ----------------------------------------------------------------------------------------
do $$
declare
  v_state jsonb;
  v_first timestamptz;
  v_msg text;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.uid('a1')::text, true);
  perform set_config('role', 'authenticated', true);
  v_state := mazer.mazer_age_confirmation_state_v1(pg_temp.uid('a1'));
  if v_state <> '{"minimumAge": 13, "confirmed": false, "confirmedMinimumAge": null, "policyVersion": null, "confirmedAt": null}'::jsonb then
    raise exception 'CHECK_FAILED empty state %', v_state;
  end if;
  v_state := mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), 1);
  if not (v_state ->> 'confirmed')::boolean or (v_state ->> 'policyVersion')::integer <> 1
     or (v_state ->> 'confirmedMinimumAge')::integer <> 13 or v_state ->> 'confirmedAt' is null then
    raise exception 'CHECK_FAILED first confirm %', v_state;
  end if;
  v_first := (v_state ->> 'confirmedAt')::timestamptz;
  v_state := mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), 1);
  if (v_state ->> 'confirmedAt')::timestamptz <> v_first then raise exception 'CHECK_FAILED repeat confirm rewrote the row'; end if;
  v_state := mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), 2);
  if (v_state ->> 'policyVersion')::integer <> 2 or (v_state ->> 'confirmedAt')::timestamptz <= v_first then
    raise exception 'CHECK_FAILED newer policy version %', v_state;
  end if;
  v_state := mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), 1);
  if (v_state ->> 'policyVersion')::integer <> 2 then raise exception 'CHECK_FAILED policy version went down'; end if;
  begin
    perform mazer.mazer_age_confirm_v1(pg_temp.uid('b7'), 1);
    raise exception 'CHECK_FAILED confirmed for another account';
  exception when sqlstate '28000' then null;
  end;
  begin
    perform mazer.mazer_age_confirmation_state_v1(pg_temp.uid('a2'));
    raise exception 'CHECK_FAILED read another account';
  exception when sqlstate '28000' then null;
  end;
  begin
    perform mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), 0);
    raise exception 'CHECK_FAILED policy version 0 accepted';
  exception when sqlstate '22023' then
    get stacked diagnostics v_msg = message_text;
  end;
  if v_msg <> 'MAZER_AGE_POLICY_VERSION_INVALID' then raise exception 'CHECK_FAILED version message %', v_msg; end if;
  begin
    perform mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), null);
    raise exception 'CHECK_FAILED null policy version accepted';
  exception when sqlstate '22023' then null;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform mazer.mazer_age_confirm_v1(pg_temp.uid('a1'), 1);
    raise exception 'CHECK_FAILED confirmed without a signed-in user';
  exception when sqlstate '28000' then null;
  end;
  perform set_config('role', 'postgres', true);
  if (select count(*) from mazer.mazer_age_confirmations) <> 1 then raise exception 'CHECK_FAILED age rows'; end if;
  delete from auth.users where id = pg_temp.uid('a1');
  if exists (select 1 from mazer.mazer_age_confirmations a where a.user_id = pg_temp.uid('a1')) then
    raise exception 'CHECK_FAILED age row survived the account delete';
  end if;
  perform pg_temp.ok('8 age: empty read, confirm, idempotent repeat, newer version only goes up, 28000 on mismatch or no user, 22023 on a bad version, cascade on account delete');
end $$;

-- 9. The audit query equals the function on every fixture name saved as an existing profile ---------------------------
alter table mazer.mazer_profiles disable trigger mazer_check_username_before_write;
create temp table audit_names as
select pg_catalog.gen_random_uuid() as user_id, d.name
from (
  select distinct on (lower(pg_temp.rot13(c.encoded))) pg_temp.rot13(c.encoded) as name
  from cases c
  where pg_temp.rot13(c.encoded) ~ '^[a-zA-Z0-9._-]{2,15}$'
    and not exists (select 1 from mazer.mazer_profiles p where lower(p.username) = lower(pg_temp.rot13(c.encoded)))
  order by lower(pg_temp.rot13(c.encoded)), c.n
) as d;
insert into auth.users (id) select a.user_id from audit_names a;
insert into mazer.mazer_profiles (user_id, username, username_origin) select a.user_id, a.name, 'claimed' from audit_names a;
alter table mazer.mazer_profiles enable trigger mazer_check_username_before_write;
do $$
declare
  v_profiles bigint;
  v_refused bigint;
  v_diff bigint;
begin
  create temp table fn_v as
  select p.user_id, mazer.mazer_username_check_v1(p.username) as reason
  from mazer.mazer_profiles p
  where p.username !~ '^Mazer-[0-9]{6}$';
  select count(*) into v_profiles from fn_v;
  select count(*) into v_refused from fn_v where reason is not null;
  select count(*) into v_diff from (
    (select user_id, reason from fn_v where reason is not null except select user_id, reason from audit_v)
    union all
    (select user_id, reason from audit_v except select user_id, reason from fn_v where reason is not null)
  ) as d;
  if v_diff <> 0 or v_refused < 40 then
    raise exception 'CHECK_FAILED audit vs function: % differences, % refused of %', v_diff, v_refused, v_profiles;
  end if;
  perform pg_temp.ok(format('9 audit query == function on %s saved profiles (%s refused), generated handles skipped by both', v_profiles, v_refused));
end $$;

-- 10. Owner data step: reset a refused saved name to a generated handle (README decision 2) -------------------------
do $$
declare
  v_detail text;
  v_state text;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    update mazer.mazer_profiles set username = 'Mazer-100003' where user_id = pg_temp.uid('a3');
    raise exception 'CHECK_FAILED owner reset without the flag saved';
  exception when sqlstate '22023' then
    get stacked diagnostics v_detail = pg_exception_detail;
  end;
  if v_detail <> 'reason=reserved' then raise exception 'CHECK_FAILED owner reset without the flag answered %', v_detail; end if;
  perform set_config('mazer.username_owner_step', 'rename', true);
  begin
    update mazer.mazer_profiles set username = 'Mazer-100003' where user_id = pg_temp.uid('a3');
    raise exception 'CHECK_FAILED owner reset with a wrong flag value saved';
  exception when sqlstate '22023' then null;
  end;
  perform set_config('mazer.username_owner_step', 'rename_to_generated', true);
  begin
    update mazer.mazer_profiles set username = 'Mazer-10000' where user_id = pg_temp.uid('a3');
    raise exception 'CHECK_FAILED owner reset to a wrong-shape handle saved';
  exception when sqlstate '22023' then null;
  end;
  begin
    update mazer.mazer_profiles set username = pg_temp.rot13('Ovt_Nff_Zvxr') where user_id = pg_temp.uid('a3');
    raise exception 'CHECK_FAILED the owner flag let a bad word through';
  exception when sqlstate '22023' then null;
  end;
  -- The flag does nothing for a signed-in client: direct UPDATE and the rename RPC are both still checked.
  perform set_config('request.jwt.claim.sub', pg_temp.uid('a2')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    update mazer.mazer_profiles set username = 'Mazer-200002' where user_id = pg_temp.uid('a2');
    raise exception 'CHECK_FAILED a client used the owner flag (direct update)';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform mazer.mazer_set_username(pg_temp.uid('a2'), 'Mazer-200002');
    raise exception 'CHECK_FAILED a client used the owner flag (set_username)';
  exception when sqlstate '22023' then null;
  end;
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
  -- The data step itself (the README template): flag set, no end-user session, exact Mazer-###### handle.
  update mazer.mazer_profiles set username = 'Mazer-100003', display_name = 'Mazer-100003'
  where user_id = pg_temp.uid('a3') and username = pg_temp.rot13('Ovt_Nff');
  if not found then raise exception 'CHECK_FAILED owner reset did not save'; end if;
  perform set_config('mazer.username_owner_step', '', true);
  begin
    update mazer.mazer_profiles set username = 'Mazer-100006' where user_id = pg_temp.uid('a6');
    raise exception 'CHECK_FAILED owner reset saved after the flag was cleared';
  exception when sqlstate '22023' then null;
  end;
  select p.username || '/' || p.username_origin || '/' || (select count(*) from mazer.mazer_username_changes c where c.user_id = p.user_id)
    into v_state from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a3');
  if v_state <> 'Mazer-100003/claimed/0' then raise exception 'CHECK_FAILED after the owner reset: %', v_state; end if;
  if exists (select 1 from audit_v a where a.user_id = pg_temp.uid('a3'))
     or not exists (select 1 from audit_v a where a.user_id = pg_temp.uid('a6')) then
    raise exception 'CHECK_FAILED audit after the owner reset';
  end if;
  if (select p.username from mazer.mazer_profiles p where p.user_id = pg_temp.uid('a2')) <> 'Quiet.Owl' then
    raise exception 'CHECK_FAILED a client rename saved during check 10';
  end if;
  perform pg_temp.ok('10 owner data step: reset to Mazer-###### saves only with the flag + no session + exact shape (origin becomes claimed via the live origin trigger, no rename budget used, audit drops it); no flag, wrong value, wrong shape, a bad word or a signed-in client are refused');
end $$;

-- 11. The INSERT writers (stand-ins for mazer_ensure_profile and mazer_register_profile_for) -------------------------
do $$
declare
  v_name text;
  v_again text;
  v_detail text;
begin
  insert into auth.users (id) values (pg_temp.uid('c1')), (pg_temp.uid('c2')), (pg_temp.uid('c3'));
  perform set_config('request.jwt.claim.sub', pg_temp.uid('c1')::text, true);
  perform set_config('role', 'authenticated', true);
  v_name := mazer.mazer_ensure_profile(pg_temp.uid('c1'), null);
  v_again := mazer.mazer_ensure_profile(pg_temp.uid('c1'), null);
  perform set_config('role', 'postgres', true);
  if v_name !~ '^Mazer-[0-9]{6}$' or v_again is distinct from v_name
     or (select p.username_origin from mazer.mazer_profiles p where p.user_id = pg_temp.uid('c1')) <> 'generated' then
    raise exception 'CHECK_FAILED ensure_profile: % / %', v_name, v_again;
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  if mazer.mazer_register_profile_for(pg_temp.uid('c2'), 'Brave.Wolf', null) is distinct from 'Brave.Wolf' then
    raise exception 'CHECK_FAILED register_profile_for did not save a good typed name';
  end if;
  begin
    -- A name no earlier check saved (check 9 saved every fixture name, so the stand-in would fall back to a handle).
    perform mazer.mazer_register_profile_for(pg_temp.uid('c3'), pg_temp.rot13('Ovt_Nff_Pbqre'), null);
    raise exception 'CHECK_FAILED register_profile_for saved a blocked typed name';
  exception when sqlstate '22023' then
    get stacked diagnostics v_detail = pg_exception_detail;
  end;
  if v_detail <> 'reason=blocked' or exists (select 1 from mazer.mazer_profiles p where p.user_id = pg_temp.uid('c3')) then
    raise exception 'CHECK_FAILED register_profile_for refusal: %', v_detail;
  end if;
  -- The preimage text scan passes on both INSERT-only bodies and would flag an UPDATE or an upsert.
  if exists (select 1 from pg_proc p
             where p.oid in ('mazer.mazer_ensure_profile(uuid,text)'::regprocedure,
                             'mazer.mazer_register_profile_for(uuid,text,text)'::regprocedure)
               and (p.prosrc ~* 'update\s+mazer\.mazer_profiles' or p.prosrc ~* 'do\s+update'))
     or 'update mazer.mazer_profiles p set username = x' !~* 'update\s+mazer\.mazer_profiles'
     or 'on conflict (user_id) do  update set username = x' !~* 'do\s+update' then
    raise exception 'CHECK_FAILED INSERT-only text scan';
  end if;
  perform pg_temp.ok('11 INSERT writers: ensure_profile saves a generated handle unchecked and is idempotent, register_profile_for saves a good typed name and its blocked name is refused with reason=blocked (no row), the preimage no-UPDATE scan passes and flags an update/upsert');
end $$;

rollback;
