// The runtime-diagnostics auth FIXTURE identity (it never talks to Supabase). Its own tiny module so the pure maze code (the Level
// Preview sandbox, which the Mazer Generator reads) does not pull the whole auth client, and so the Edge Function bundle stays free of it.
export const LEGACY_RUNTIME_DIAGNOSTICS_AUTH_FIXTURE_USER_ID = 'runtime-diagnostics-auth-fixture';
