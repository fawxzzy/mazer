import { describe, expect, test } from 'vitest';
import { resolveLegacySupabaseSchemaForUrl } from '../../src/legacy-runtime/legacySupabaseSchemaBinding';
import { MOCK_SUPABASE_URL } from '../../src/testHarness/mockSupabaseTransport';

describe('DEV mock host schema binding', () => {
  test('mock host binds to mazer', () => {
    expect(resolveLegacySupabaseSchemaForUrl(MOCK_SUPABASE_URL)).toBe('mazer');
  });
  test('lookalike or non-https hosts do not bind', () => {
    expect(resolveLegacySupabaseSchemaForUrl('https://evil.supabase.co')).toBeNull();
    expect(resolveLegacySupabaseSchemaForUrl('http://x.mazer.test')).toBeNull();
    expect(resolveLegacySupabaseSchemaForUrl('https://mock.mazer.test.evil.com')).toBeNull();
  });
});
