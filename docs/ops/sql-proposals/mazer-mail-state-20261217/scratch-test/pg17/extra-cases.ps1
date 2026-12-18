# PG17 extra cases for the Mail read-state proposal, beyond `scratch-pg.mjs pair`:
#   0. sha256 header for every file under test;
#   1. check.sql again on a throwaway clone, counting CHECK_PASS lines;
#   2. MUTANTS: copies of apply.sql, each with one guard removed -> the in-transaction postcondition or check.sql must catch
#      every one (proves the checks bite); 2b. every preflight abort; 2c. lock modes taken on auth.users;
#   3. rollback with a row present keeps the table and the row, drops the function; re-apply is refused while the kept
#      table exists; emptying + rollback drops it; a clean re-apply then succeeds;
#   4. prod-vs-repo md5: md5(prosrc) of the applied function in the catalog equals the md5 of the $$ body of apply.sql,
#      and postimage-readback.sql / preimage-absence.sql / readback-after-rollback.sql run (each is ONE statement).
# Run from the repo root after scratch-pg.mjs init + build (README, Repeating the PG17 run).
param([string]$Dir = 'C:\ATLAS\tmp\scratch-pg-mailstate-20261217')
$ErrorActionPreference = 'Continue'
$p = 'docs\ops\sql-proposals\mazer-mail-state-20261217'
$t = "$p\scratch-test\pg17"
$apply = (Resolve-Path "$p\apply.sql").Path
$rollback = (Resolve-Path "$p\rollback.sql").Path
$seed = (Resolve-Path "$t\seed.sql").Path
$check = (Resolve-Path "$t\check.sql").Path
$readback = (Resolve-Path "$p\readback-after-rollback.sql").Path
$post = (Resolve-Path "$p\postimage-readback.sql").Path
$pre = (Resolve-Path "$p\preimage-absence.sql").Path
$A = '00000000-0000-0000-0000-0000000000a1'
function Psql($db, $role, $argv) { & node scripts\db-scratch\scratch-pg.mjs psql --dir $Dir --db $db --as $role -- @argv 2>&1 | ForEach-Object { "$_" } }
function Fresh($db) {
  Psql 'postgres' 'scratch_super' @('-c', "drop database if exists $db") | Out-Null
  Psql 'postgres' 'scratch_super' @('-c', "create database $db template stub") | Out-Null
  Psql $db 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $seed) | Out-Null
}
function Mutant($name, $line, $replacement, [int]$times = 1) {
  $src = [IO.File]::ReadAllText($apply)
  if (($src.Split([string[]]@($line), [StringSplitOptions]::None)).Count -ne ($times + 1)) { throw "mutant line not found exactly $times time(s): $line" }
  $out = Join-Path $Dir $name
  [IO.File]::WriteAllText($out, $src.Replace($line, $replacement))
  return $out
}

'=== 0. files under test'
foreach ($f in @($apply, $rollback, $seed, $check, $readback, $post, $pre, (Resolve-Path "$t\app-stub.sql").Path, (Resolve-Path "$t\stub-super.sql").Path)) {
  $bytes = [IO.File]::ReadAllBytes($f); $lf = [Text.Encoding]::UTF8.GetString($bytes).Replace("`r`n", "`n")
  $h = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($lf))).Replace('-', '').ToLower()
  "### tested_file=$f sha256=$h (LF-normalised)"
}

'=== 1. check.sql on a fresh clone (expect 12 CHECK_PASS, 0 CHECK_FAILED)'
Fresh 'mail_x'
Psql 'mail_x' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
$out = Psql 'mail_x' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $check)
$out | Select-String 'CHECK_PASS|CHECK_FAILED|ERROR' | ForEach-Object { $_.Line -replace '^.*?(CHECK_PASS|CHECK_FAILED|ERROR)', '$1' }
"CHECK_PASS count=$(@($out | Select-String 'CHECK_PASS').Count) CHECK_FAILED count=$(@($out | Select-String 'CHECK_FAILED').Count)"
$bodyMd5 = (@($out | Select-String 'BODY_MD5 ([0-9a-f]{32})') | ForEach-Object { $_.Matches[0].Groups[1].Value } | Select-Object -First 1)
"rows left after check (expect 0): $(Psql 'mail_x' 'postgres' @('-At', '-c', 'select count(*) from mazer.mazer_mail_state'))"

'=== 2. MUTANTS: each guard removed in turn; the apply postcondition or check.sql must catch every one'
$mutants = @(
  @('binding', "raise exception 'mazer_mail_state_sync_v1 account mismatch' using errcode = '28000';", 'null; -- MUTANT'),
  @('updates-forward-only', 'excluded.updates_seen_through > t.updates_seen_through', 'excluded.updates_seen_through <> t.updates_seen_through', 2),
  @('cases-forward-only', 'excluded.cases_seen_through > t.cases_seen_through', 'excluded.cases_seen_through <> t.cases_seen_through', 2),
  @('pulsed-forward-only', 'excluded.update_pulsed_through > t.update_pulsed_through', 'excluded.update_pulsed_through <> t.update_pulsed_through', 2),
  @('future-bound', "if v_cases > pg_catalog.now() + interval '1 day' then", 'if false then -- MUTANT'),
  @('id-calendar-regex', "c_id_pattern constant text := '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])-[a-z]$';", "c_id_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z]$'; -- MUTANT"),
  @('size-limit', 'if pg_catalog.octet_length(p_state::text) > c_max_bytes then', 'if false then -- MUTANT'),
  @('pull-creates-row', 'if v_updates is not null or v_pulsed is not null or v_cases is not null then', 'if true then -- MUTANT'),
  @('rewrite-when-unchanged', '    where (excluded.updates_seen_through is not null', '    where true or (excluded.updates_seen_through is not null'),
  @('anon-execute', 'revoke all on function mazer.mazer_mail_state_sync_v1(uuid, jsonb) from public, anon, service_role;', 'revoke all on function mazer.mazer_mail_state_sync_v1(uuid, jsonb) from service_role; -- MUTANT'),
  @('client-table-grant', 'grant select on table mazer.mazer_mail_state to service_role;', 'grant select on table mazer.mazer_mail_state to service_role, authenticated; -- MUTANT'),
  @('rls-off', 'alter table mazer.mazer_mail_state enable row level security;', 'select 1; -- MUTANT')
)
$caught = 0
foreach ($mu in $mutants) {
  $mname, $mline, $mrep = $mu[0..2]
  $mtimes = if ($mu.Count -gt 3) { $mu[3] } else { 1 }
  $mf = Mutant "apply-mutant-$mname.sql" $mline $mrep $mtimes
  Fresh 'mail_m'
  $ap = Psql 'mail_m' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $mf)
  if (@($ap | Select-String 'ERROR').Count -gt 0 -and -not ($ap | Select-String 'MAZER_MAILSTATE_POSTCONDITION')) { "FAIL  mutant $mname is INVALID (apply errored): $($ap -join ' ')"; continue }
  $apErr = @($ap | Select-String 'MAZER_MAILSTATE_POSTCONDITION_[A-Z_]+' | ForEach-Object { $_.Matches[0].Value }) | Select-Object -First 1
  if ($apErr) { $caught++; "PASS  mutant $mname caught by the apply postcondition ($apErr)"; continue }
  $m = Psql 'mail_m' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $check)
  $hit = @($m | Select-String 'CHECK_FAILED[^:]*' | ForEach-Object { $_.Matches[0].Value }) | Select-Object -First 1
  if ($hit) { $caught++; "PASS  mutant $mname caught by check.sql ($hit)" } else { "FAIL  mutant $mname passed apply and check.sql" }
}
"mutants caught=$caught of $($mutants.Count)"

'=== 2b. preflight aborts (expect each named ERROR and nothing created)'
$aborts = @(
  @('MAZER_MAILSTATE_PREIMAGE_MISSING_SCHEMA', 'scratch_super', 'drop schema mazer cascade'),
  @('MAZER_MAILSTATE_PREIMAGE_MISSING_AUTH_USERS', 'scratch_super', 'drop table auth.users cascade'),
  @('MAZER_MAILSTATE_PREIMAGE_MISSING_AUTH_UID', 'scratch_super', 'drop function auth.uid()'),
  @('MAZER_MAILSTATE_PREIMAGE_TABLE_EXISTS', 'postgres', 'create table mazer.mazer_mail_state (x int)'),
  @('MAZER_MAILSTATE_PREIMAGE_FUNCTION_EXISTS', 'postgres', 'create function mazer.mazer_mail_state_sync_v1() returns int language sql as $f$ select 1 $f$')
)
foreach ($ab in $aborts) {
  $code, $role, $prep = $ab
  Fresh 'mail_a'
  Psql 'mail_a' $role @('-q', '-c', $prep) | Out-Null
  $o = Psql 'mail_a' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply)
  $made = (Psql 'mail_a' 'postgres' @('-At', '-c', "select count(*) from pg_proc where proname = 'mazer_mail_state_sync_v1' and pronargs = 2")) | Select-Object -First 1
  if ((@($o | Select-String $code).Count -ge 1) -and $made -eq '0') { "PASS  preflight abort $code (function created=0)" } else { "FAIL  preflight $code : $($o -join ' ')" }
}

'=== 2c. lock modes on auth.users (apply and rollback run with their final COMMIT swapped for a pg_locks read + ROLLBACK)'
$lockq = "select 'auth.users lock: ' || string_agg(mode, ',' order by mode) from pg_locks where pid = pg_backend_pid() and relation = 'auth.users'::regclass;`nrollback;`n"
$al = Join-Path $Dir 'apply-lockprobe.sql'; $rl = Join-Path $Dir 'rollback-lockprobe.sql'
[IO.File]::WriteAllText($al, ([regex]::Replace([IO.File]::ReadAllText($apply), "\ncommit;\s*$", "`n$lockq")))
[IO.File]::WriteAllText($rl, ([regex]::Replace([IO.File]::ReadAllText($rollback), "\ncommit;\s*$", "`n$lockq")))
Fresh 'mail_l'
Psql 'mail_l' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', $al) | Select-String 'auth.users lock' | ForEach-Object { 'apply    ' + $_.Line }
Psql 'mail_l' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
Psql 'mail_l' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', $rl) | Select-String 'auth.users lock' | ForEach-Object { 'rollback ' + $_.Line }
$tm = Measure-Command { Psql 'mail_l' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $rollback) | Out-Null; Psql 'mail_l' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null }
"rollback + apply wall time on the stub incl. 2 node/psql starts: $([int]$tm.TotalMilliseconds) ms"

'=== 3. rollback with a row present'
Fresh 'mail_r'
Psql 'mail_r' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
$w = Join-Path $Dir 'rows-write.sql'
"select set_config('request.jwt.claim.sub','$A',false);`nselect 'pushed=' || (mazer.mazer_mail_state_sync_v1('$A','{""updatesSeenThrough"":""2026-12-08-a""}') ->> 'updatesSeenThrough');`n" | Set-Content -Path $w -Encoding ascii
Psql 'mail_r' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', $w) | Select-Object -Skip 1 | ForEach-Object { "wrote (expect pushed=2026-12-08-a): $_" }
'--- rollback (expect NOTICE MAZER_MAILSTATE_ROLLBACK_KEPT_TABLE rows=1)'
Psql 'mail_r' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', $rollback) | Select-String 'NOTICE|ERROR' | ForEach-Object { $_.Line -replace '^.*?(NOTICE|ERROR)', '$1' }
$q = "select 'rows=' || (select count(*) from mazer.mazer_mail_state) || ' functions=' || (select count(*) from pg_proc where pronamespace = 'mazer'::regnamespace and proname = 'mazer_mail_state_sync_v1')"
"after rollback (expect rows=1 functions=0): $(Psql 'mail_r' 'postgres' @('-At', '-c', $q))"
"readback-after-rollback.sql (expect t|1|0): $(Psql 'mail_r' 'postgres' @('-At', '-f', $readback))"
'--- re-apply while the kept table exists (expect ERROR MAZER_MAILSTATE_PREIMAGE_TABLE_EXISTS)'
Psql 'mail_r' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', $apply) | Select-String 'MAZER_MAILSTATE' | ForEach-Object { $_.Line -replace '^.*?(ERROR)', '$1' }
"after refused apply (expect rows=1 functions=0): $(Psql 'mail_r' 'postgres' @('-At', '-c', $q))"
'--- empty the kept table, rollback again, then a clean re-apply'
Psql 'mail_r' 'postgres' @('-q', '-c', 'delete from mazer.mazer_mail_state;') | Out-Null
Psql 'mail_r' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $rollback) | Out-Null
"readback-after-rollback.sql (expect f||0): $(Psql 'mail_r' 'postgres' @('-At', '-f', $readback))"
Psql 'mail_r' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
"clean re-apply (expect functions=1): $(Psql 'mail_r' 'postgres' @('-At', '-c', "select count(*) from pg_proc where pronamespace = 'mazer'::regnamespace and proname = 'mazer_mail_state_sync_v1'"))"

'=== 4. prod-vs-repo md5 and the read-only queries'
# The body is the text between the opening and closing dollar quotes of the function (what pg_proc.prosrc stores).
$src = [IO.File]::ReadAllText($apply); $i = $src.IndexOf('as $$') + 5; $j = $src.LastIndexOf('$$;')
$bf = Join-Path $Dir 'body-only.txt'; [IO.File]::WriteAllText($bf, $src.Substring($i, $j - $i))
$fileMd5 = (& node scripts\db-scratch\scratch-pg.mjs body-md5 $bf | ConvertFrom-Json).md5Lf
"md5 of the apply.sql function body (LF): $fileMd5"
"md5(prosrc) in the scratch catalog        : $bodyMd5"
if ($fileMd5 -eq $bodyMd5) { 'PASS  catalog body md5 equals the apply.sql body md5' } else { 'FAIL  body md5 differs' }
Fresh 'mail_p'
"preimage-absence.sql BEFORE apply (expect t|t|t|f|f|f|*|0): $(Psql 'mail_p' 'postgres' @('-At', '-f', $pre))"
Psql 'mail_p' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
"postimage-readback.sql AFTER apply: $(Psql 'mail_p' 'postgres' @('-At', '-f', $post))"
