-- Read-only audit (one statement, NOT RUN against production): which EXISTING usernames would the new rule refuse?
-- The trigger in apply.sql never re-checks a saved name, so this list is what the owner decides about (keep, hide from
-- the leaderboard, or reset to a generated handle: each a separate data box). It does NOT need apply.sql: the rule is
-- inlined here (same steps as mazer.mazer_username_check_v1 and src/legacy-runtime/legacyNameRules.ts) and the term list
-- is inlined rot13-encoded (the block is written by scratch-test/make-sql.mjs; the PG17 scratch check proves this query
-- and the function agree on every fixture name). Run it through the read-only wrapper.
-- Every exact Mazer-###### handle is skipped, whatever its origin: the signup trigger inserts it as 'generated' (the
-- trigger skips it), and the README decision 2 data step resets a refused name to one, which the live origin trigger
-- then marks 'claimed'. A Mazer-###### handle is never a bad word, so the audit has nothing to decide about it.
-- Output: one row per refused name: user_id, username, username_origin, leaderboard_hidden, reason
-- (length | charset | letter | blocked | reserved), ordered by reason then name. Zero rows = nothing to decide.
-- Privacy: the result names real accounts. Keep it in the owner's session; never paste it into a PR, board or log.
with recursive
terms (kind, term) as (
  select v.kind, pg_catalog.translate(v.encoded, 'abcdefghijklmnopqrstuvwxyz', 'nopqrstuvwxyzabcdefghijklm')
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
