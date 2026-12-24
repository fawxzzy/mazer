WHAT changed: SQL proposal (NOT applied) `docs/ops/sql-proposals/mazer-signup-name-guard-20261224/`: one SECURITY DEFINER trigger function `mazer.mazer_signup_name_guard()` plus an AFTER INSERT trigger on `auth.users` that refuses a sign-up whose typed metadata username fails `mazer.mazer_username_check_v1` (22023 MAZER_SIGNUP_NAME_BLOCKED, DETAIL reason=<reason>; 23505 for a name already held as a Mazer profile name). Rollback, read-only preimage / post-image / after-rollback / unregistered-blocked-names count files, scratch PG17 evidence runner and sums. Depends on #903 (mazer-minage-names-20261219).

WHY it changed: the account site and Fitness send no app_namespace, and `mazer_register_new_user` swallows every error from the profile write. With #903 alone a blocked name leaves a half-made account (auth row, no profile, a swallowed 22023 failure row). Zac ruled: block the sign-up on every path, no generated fallback.

Rule: a rule that must hold on every sign-up path belongs on the one table every path writes (auth.users), not in a writer that wraps errors in `exception when others`.

Failure Mode: (1) the hook answers first for names already in auth metadata, so a check expecting the account guard's 23505 saw the hook's 409; scratch helpers now call the hook first like Auth. (2) a concurrency case used a reserved shape and failed for the wrong reason; every refusal check also asserts no auth, profile or failure row. (3) a role without rights on mazer tables cannot count profiles; the auth-admin check counts auth.users only.

Decision: taken-by-profile is refused (23505); `Mazer-######` typed names, empty names, anonymous and OAuth-like rows pass unchanged; the guard fails open (warning) if #903 is rolled back first, so roll this back first; display_name is not checked.

Evidence: PG17.9 scratch cluster, runner role without superuser, real inserts into auth.users with live writer bodies pasted byte for byte: pair PASS, extra PASS (before proof of the half-made account, after proof of refusal with nothing left, count file equal before/after, auth-admin check, #903 rollback with guard present), concurrency 8/8 (control deadlocks), 13/13 mutants killed. Nothing ran against Supabase; nothing was checked on a real Auth call or phone.

Follow-up: FawxzzyWeb and Fitness call `mazer_username_precheck_v1` before signUp (GoTrue likely hides the trigger message); independent review, fresh live preimage, Zac's box on the apply.sql sha256; apply in the same window as #903.

Status: proposed, unapplied SQL folder.
