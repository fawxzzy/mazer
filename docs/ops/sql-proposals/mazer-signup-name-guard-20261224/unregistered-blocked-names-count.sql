-- Read-only COUNTS for the apply box (one statement, NOT RUN against production). Run it BEFORE and AFTER the apply and
-- paste both rows into the box. Counts only: no id, no name, no email is returned.
-- It needs #903 applied (it calls mazer.mazer_username_check_v1) and counts the half-made accounts this guard prevents
-- from now on: an auth.users row WITHOUT a Mazer profile whose trimmed typed name is non-empty, is not the generated handle
-- shape and fails the name rules, split by reason. The apply does NOT change these rows (it only judges new sign-ups), so
-- the AFTER row must equal the BEFORE row; a higher count after means a half-made account was made after the apply (a
-- bug in the guard or a sign-up path that bypasses auth.users insert triggers).
-- failures_22023 counts mazer_register_failures rows with SQLSTATE 22023 (the swallowed refusals), a lower bound of how
-- often a blocked name was typed on the account site, and failures_users the distinct accounts behind them.
select
  count(*) filter (where r.reason = 'length') as no_profile_length,
  count(*) filter (where r.reason = 'charset') as no_profile_charset,
  count(*) filter (where r.reason = 'letter') as no_profile_letter,
  count(*) filter (where r.reason = 'blocked') as no_profile_blocked,
  count(*) filter (where r.reason = 'reserved') as no_profile_reserved,
  count(*) as no_profile_total,
  (select count(*) from mazer.mazer_register_failures f where f.sqlstate = '22023') as failures_22023,
  (select count(distinct f.user_id) from mazer.mazer_register_failures f where f.sqlstate = '22023') as failures_users
from (
  select mazer.mazer_username_check_v1(pg_catalog.btrim(u.raw_user_meta_data ->> 'username')) as reason
  from auth.users u
  where coalesce(u.is_anonymous, false) = false
    and pg_catalog.btrim(coalesce(u.raw_user_meta_data ->> 'username', '')) <> ''
    and pg_catalog.btrim(u.raw_user_meta_data ->> 'username') !~* '^mazer-[0-9]{6}$'
    and not exists (select 1 from mazer.mazer_profiles p where p.user_id = u.id)
) r
where r.reason is not null
