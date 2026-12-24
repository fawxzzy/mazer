-- Daily maze public-name filter: STARTER bad-word list (MAZER-CHAL-001). PROPOSED, NOT APPLIED. DATA ONLY.
-- Generated from badwords.txt by scratch-test/make-apply.mjs (do not edit by hand; run make-apply.mjs --check).
-- The list content is Zac's decision (see README, "Needs Zac"). 45 rows; md5 of the sorted list a5b37bb2a22c087d84ade0a3247f25b1.
--
-- One transaction, lock_timeout 3s. Inserts rows into mazer.mazer_daily_bad_words and nothing else: no table, function,
-- grant or policy changes. The table and the function mazer.mazer_daily_public_name_v1 come from the daily maze proposal
-- (PR 900 / mazer-daily-maze-20261218), which must be applied FIRST. The preflight refuses unless that table and function
-- exist, and refuses when the table already holds ANY row (so this apply never merges into hand-made rows, a second
-- apply is refused, and rollback.sql can delete exactly the rows listed here).
-- The postcondition aborts before commit unless the table holds exactly this list and no client role gained a privilege.
begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if pg_catalog.to_regnamespace('mazer') is null then
    raise exception 'MAZER_BADWORDS_PREIMAGE_MISSING_SCHEMA';
  end if;
  if pg_catalog.to_regclass('mazer.mazer_daily_bad_words') is null then
    raise exception 'MAZER_BADWORDS_PREIMAGE_TABLE_MISSING: apply the daily maze proposal (PR 900) first';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute a
      where a.attrelid = 'mazer.mazer_daily_bad_words'::pg_catalog.regclass and a.attnum > 0 and not a.attisdropped
        and ((a.attname = 'word' and a.atttypid = 'text'::pg_catalog.regtype)
          or (a.attname = 'created_at' and a.atttypid = 'timestamptz'::pg_catalog.regtype))) <> 2 then
    raise exception 'MAZER_BADWORDS_PREIMAGE_TABLE_SHAPE';
  end if;
  if pg_catalog.to_regprocedure('mazer.mazer_daily_public_name_v1(uuid,text)') is null then
    raise exception 'MAZER_BADWORDS_PREIMAGE_FUNCTION_MISSING';
  end if;
  if exists (select 1 from mazer.mazer_daily_bad_words) then
    raise exception 'MAZER_BADWORDS_PREIMAGE_TABLE_NOT_EMPTY: already applied or hand-made rows exist';
  end if;
end
$preflight$;

insert into mazer.mazer_daily_bad_words (word) values
  ('arsehole'),
  ('asshole'),
  ('bastard'),
  ('beaner'),
  ('bitch'),
  ('blowjob'),
  ('bollocks'),
  ('chink'),
  ('cocksuck'),
  ('cunt'),
  ('darkie'),
  ('dickhead'),
  ('dildo'),
  ('douche'),
  ('faggot'),
  ('fck'),
  ('fuck'),
  ('gook'),
  ('handjob'),
  ('hentai'),
  ('hitler'),
  ('jigaboo'),
  ('jizz'),
  ('kike'),
  ('killyourself'),
  ('nigga'),
  ('nigger'),
  ('paedophile'),
  ('pedophile'),
  ('penis'),
  ('phuck'),
  ('piss'),
  ('porn'),
  ('pussy'),
  ('raghead'),
  ('retard'),
  ('shit'),
  ('slut'),
  ('spastic'),
  ('towelhead'),
  ('tranny'),
  ('vagina'),
  ('wanker'),
  ('wetback'),
  ('whore');

do $postcondition$
declare
  v_count integer;
  v_md5 text;
  v_leak text;
begin
  select pg_catalog.count(*), pg_catalog.md5(pg_catalog.string_agg(w.word, ',' order by w.word))
    into v_count, v_md5
  from mazer.mazer_daily_bad_words w;
  if v_count <> 45 or v_md5 is distinct from 'a5b37bb2a22c087d84ade0a3247f25b1' then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_LIST: % rows, md5 %', v_count, v_md5;
  end if;
  select pg_catalog.string_agg(r, ', ') into v_leak
  from (select 'anon' as r union all select 'authenticated' union all select 'public') x
  where pg_catalog.has_table_privilege(x.r,
                                       'mazer.mazer_daily_bad_words', 'select,insert,update,delete,truncate,references,trigger');
  if v_leak is not null then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_PRIVILEGE: %', v_leak;
  end if;
  if pg_catalog.has_table_privilege('service_role', 'mazer.mazer_daily_bad_words', 'insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_PRIVILEGE: service_role write';
  end if;
  if exists (select 1 from pg_catalog.pg_policy p where p.polrelid = 'mazer.mazer_daily_bad_words'::pg_catalog.regclass) then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_POLICY';
  end if;
end
$postcondition$;

commit;
