import { describe, expect, test } from 'vitest';
import { FORBIDDEN_MARKERS, scanText } from '../../scripts/test-harness/assert-prod-bundle-clean.mjs';

describe('production bundle scanner', () => {
  test('flags every marker and passes clean text', () => {
    for (const m of FORBIDDEN_MARKERS) expect(scanText(`var a="${m}";`)).toEqual([m]);
    expect(scanText('console.log("hello Mazer");')).toEqual([]);
  });
});
