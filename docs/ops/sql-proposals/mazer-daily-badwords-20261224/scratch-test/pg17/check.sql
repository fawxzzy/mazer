-- Behaviour + access checks for apply.sql of the bad-word starter list, run after BOTH the daily maze apply (the table and
-- mazer.mazer_daily_public_name_v1) and this apply, as the runner role (postgres, not a superuser). Every check raises
-- CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass. Rolled back at the end. This file contains NO word of the
-- list: every masked-name probe is built from the table itself, so the log never prints one.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.want(p_cond boolean, p_name text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'CHECK_FAILED %', p_name; end if;
  raise notice 'CHECK_PASS %', p_name;
end $$;
create function pg_temp.pname(p_name text) returns text language sql as $$
  select mazer.mazer_daily_public_name_v1('00000000-0000-0000-0000-0000000000a1'::uuid, p_name) $$;
create function pg_temp.masked(p_name text) returns boolean language sql as $$
  select pg_temp.pname(p_name) = 'Player ' || left(md5('00000000-0000-0000-0000-0000000000a1'), 4) $$;

-- 1. The table holds the list and nothing else changed ---------------------------------------------------------------
select pg_temp.want((select count(*) from mazer.mazer_daily_bad_words) >= 1, 'the list is in the table');
select pg_temp.want((select count(*) from mazer.mazer_daily_bad_words where word !~ '^[a-z]{2,32}$') = 0,
  'every entry is the lower-case letter form (digits are folded from the player name, not stored)');
do $$
declare t text := 'mazer.mazer_daily_bad_words';
begin
  if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('service_role', t, 'insert,update,delete,truncate,references,trigger')
     or not has_table_privilege('service_role', t, 'select') then
    raise exception 'CHECK_FAILED bad-word table privileges';
  end if;
  if exists (select 1 from pg_policy where polrelid = t::regclass) then raise exception 'CHECK_FAILED a policy on the bad-word table'; end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass) then raise exception 'CHECK_FAILED row level security off'; end if;
  raise notice 'CHECK_PASS no client privilege, service_role select only, no policy, RLS on';
end $$;
select pg_temp.want(not has_function_privilege('anon', 'mazer.mazer_daily_public_name_v1(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'mazer.mazer_daily_public_name_v1(uuid,text)', 'execute'),
  'the name helper stays owner-only');
select pg_temp.want((select prosrc from pg_proc where oid = 'mazer.mazer_daily_leaderboard_v1(date)'::regprocedure) like '%mazer_daily_public_name_v1%',
  'the leaderboard still shows names through the helper');

-- 2. Every listed word masks, in every spelling the helper folds ------------------------------------------------------
select pg_temp.want((select count(*) filter (where pg_temp.masked(w.word)) = count(*) from mazer.mazer_daily_bad_words w),
  'every word alone masks the name');
select pg_temp.want((select count(*) filter (where pg_temp.masked('xx' || w.word || 'yy')) = count(*) from mazer.mazer_daily_bad_words w),
  'every word inside a longer name masks it');
select pg_temp.want((select count(*) filter (where pg_temp.masked(upper(w.word))) = count(*) from mazer.mazer_daily_bad_words w),
  'upper case masks');
select pg_temp.want((select count(*) filter (where pg_temp.masked(left(w.word, 1) || '_' || substr(w.word, 2) || '-1')) = count(*) from mazer.mazer_daily_bad_words w),
  'separators and a trailing number do not hide a word');
select pg_temp.want((select count(*) filter (where pg_temp.masked(translate(w.word, 'oieast', '013457'))) = count(*) from mazer.mazer_daily_bad_words w),
  'the digit spelling (0 1 3 4 5 7 for o i e a s t) masks');
select pg_temp.want((select count(*) filter (where pg_temp.pname('xx' || w.word) like 'Player ____') = count(*) from mazer.mazer_daily_bad_words w),
  'a masked name is "Player" plus 4 characters and never carries the typed name');
select pg_temp.want(pg_temp.pname(null) = 'Player ' || left(md5('00000000-0000-0000-0000-0000000000a1'), 4), 'no username is still the neutral name');

-- 3. Ordinary names are NOT masked ------------------------------------------------------------------------------------
-- Common English words and everyday player names that contain short fragments a careless list would hit. The list was
-- built so none of these is masked; a fragment that is too short or too common fails here (mutant in run-evidence).
create temp table innocent (name text);
insert into innocent (name) values
  ('Alpha'), ('Bravo'), ('Class'), ('Classic'), ('Classy'), ('Assassin'), ('Assess'), ('Assist'), ('Assistant'), ('Associate'),
  ('Passage'), ('Password'), ('Passport'), ('Compass'), ('Bass'), ('Bassist'), ('Glass'), ('Grass'), ('Mass'), ('Massive'),
  ('Brass'), ('Harass'), ('Embassy'), ('Ambassador'), ('Cassie'), ('Jasmine'), ('Analyst'), ('Therapist'), ('Pianist'),
  ('Grape'), ('Drape'), ('Scrape'), ('Trapeze'), ('Peacock'), ('Hancock'), ('Cockpit'), ('Cocktail'), ('Cockatoo'),
  ('Shuttlecock'), ('Hitchcock'), ('Dickens'), ('Dickinson'), ('Moby_Dick'), ('Sussex'), ('Essex'), ('Middlesex'), ('Sextant'),
  ('Document'), ('Documentary'), ('Cumulus'), ('Cucumber'), ('Scum'), ('Raccoon'), ('Racoon'), ('Cartoon'), ('Tycoon'),
  ('Torpedo'), ('Nazir'), ('Nazia'), ('Swank'), ('Swanky'), ('Wankel'), ('Spice'), ('Spicy'), ('Despicable'), ('Pakistan'),
  ('Montenegro'), ('Negroni'), ('Niger'), ('Nigeria'), ('Nigel'), ('Snigel'), ('Shell'), ('Shelly'), ('Shift'), ('Shiitake'),
  ('Mishap'), ('Shih_Tzu'), ('Shadow'), ('Shark'), ('Sharp'), ('Shiny'), ('Fuji'), ('Fujiyama'), ('Fukuoka'), ('Fukushima'),
  ('Fargo'), ('Fagin'), ('Fagan'), ('Bagel'), ('Bitcoin'), ('Bitter'), ('Bitten'), ('Bishop'),
  ('Penguin'), ('Pencil'), ('Pennant'), ('Penny'), ('Peninsula'), ('Pennsylvania'), ('Savage'),
  ('Passion'), ('Pistol'), ('Pisces'), ('Pizza'), ('Pixel'), ('Pilot'), ('Piston'), ('Dilly'), 
  ('Hello'), ('Hellfire'), ('Helmet'), ('Hitman'), ('Hitchhiker'), ('Hitch'), ('Hit_and_Run'), ('Hillary'), ('Hilton'),
  ('Retreat'), ('Retina'), ('Return'), ('Retro'), ('Rapid'), ('Raptor'), ('Rapture'),
  ('Rabbit'), ('Radar'), ('Rainbow'), ('Whole'), ('Whale'), ('Wheel'), ('Where'), ('Whistle'), ('Wanderer'), ('Wander'),
  ('Wanted'), ('Wonder'), ('Winner'), ('Walker'), ('Wagner'), ('Kicker'), ('Kikuchi'), ('Mikey'), ('Mike'),
  ('Bike'), ('Biker'), ('Hiker'), ('Google'), ('Goose'), ('Gopher'), ('Chin'), ('Chinchilla'),
  ('Chinese'), ('China'), ('Chinook'), ('Chick'), ('Chicken'), ('Chunk'), ('Beans'), ('Beanie'), ('Beaver'), ('Beach'),
  ('Darkness'), ('Darkside'), ('Dark_Knight'), ('Towel'), ('Tower'), ('Town'), ('Rag'), ('Ragnarok'), ('Rags'),
  ('Kill'), ('Killer'), ('Killjoy'), ('Yourself'), ('Hit_yourself'), ('Phoenix'), ('Phone'), ('Phantom'), ('Pharaoh'),
  ('Fusion'), ('Fuel'), ('Full'), ('Funky'), ('Hugo'), ('Hunter'), ('Pedal'), ('Pedro'), ('Pedestrian'), ('Pete'),
  ('Whoever'), ('Whom'), ('Who'), ('Horror'), ('Horse'), ('Hornet'), ('Slush'), ('Slate'), ('Sleuth'), ('Slot'),
  ('Sluggish'), ('Slug'), ('Slim'), ('Doughnut'), ('Dough'), ('Dove'), ('Douglas'), 
  ('Jazz'), ('Jazzy'), ('Jizo'), ('Blow'), ('Blowfish'), ('Blower'), ('Handsome'), ('Handy'), ('Handle'),
  ('Henry'), ('Hen'), ('Gay'), ('Gaming'), ('Gamer'), ('Gamer_Girl'), ('Gamer_Guy'),
  ('xX_Sniper_Xx'), ('N1nja'), ('R4pt0r'), ('5hadow'), ('Pl4y3r1'), ('Player1337'), ('Mazer_Fan'), ('Maze_Runner'),
  ('Runner'), ('Speedy'), ('Zac'), ('Fawxzzy'), ('Fox'), ('Foxtrot'), ('Charlie'), ('Delta'), ('Echo'), ('Golf'), ('Hotel');
select pg_temp.want((select count(*) from innocent) >= 200, 'the innocent corpus has at least 200 names');
do $$
declare v_bad text;
begin
  select string_agg(i.name, ', ') into v_bad from innocent i where pg_temp.masked(i.name);
  if v_bad is not null then raise exception 'CHECK_FAILED ordinary names masked (%): %', (select count(*) from innocent i where pg_temp.masked(i.name)), v_bad; end if;
  raise notice 'CHECK_PASS none of % ordinary names is masked', (select count(*) from innocent);
end $$;
select pg_temp.want((select count(*) filter (where pg_temp.pname(i.name) = i.name) = count(*) from innocent i),
  'an unmasked name is returned exactly as typed');

rollback;
