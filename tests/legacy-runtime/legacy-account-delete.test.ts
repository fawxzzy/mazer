import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETE_COPY,
  ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT,
  buildAccountDeleteHandoffUrl,
  resolveAccountDeleteEntry,
  stepAccountDelete
} from '../../src/legacy-runtime/legacyAccountDelete';
import { MAZER_ACCOUNT_PORTAL_ORIGIN } from '../../src/legacy-runtime/legacyAccountPortal';
import { HELP_CONTACT_EMAIL } from '../../src/ui/help/helpState';

describe('account delete entry gate', () => {
  it('is off by default and the build constant is false', () => {
    expect(ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT).toBe(false);
    expect(resolveAccountDeleteEntry()).toEqual({ enabled: false, source: 'off' });
    expect(resolveAccountDeleteEntry({ search: '' })).toEqual({ enabled: false, source: 'off' });
    expect(resolveAccountDeleteEntry({ search: '?lab=hazards&lab=off' }).enabled).toBe(false);
  });

  it('turns on only for the per-load lab word, with or without the leading ?', () => {
    expect(resolveAccountDeleteEntry({ search: '?lab=accountdelete' })).toEqual({ enabled: true, source: 'lab' });
    expect(resolveAccountDeleteEntry({ search: 'lab=hazards&lab=accountdelete' }).enabled).toBe(true);
    expect(resolveAccountDeleteEntry({ search: new URLSearchParams('lab=accountdelete') }).enabled).toBe(true);
    expect(resolveAccountDeleteEntry({ search: '?lab=accountdeletex' }).enabled).toBe(false);
  });

  it('honours the build default seam', () => {
    expect(resolveAccountDeleteEntry({ buildDefault: true })).toEqual({ enabled: true, source: 'build' });
  });
});

describe('account delete hand-off and confirm steps', () => {
  it('always points at the shared account page for the mazer app, never a caller value', () => {
    const url = new URL(buildAccountDeleteHandoffUrl());
    expect(url.origin).toBe(MAZER_ACCOUNT_PORTAL_ORIGIN);
    expect(url.pathname).toBe('/account');
    expect(url.searchParams.get('app')).toBe('mazer');
    expect(buildAccountDeleteHandoffUrl.length).toBe(0);
  });

  it('needs arm then confirm; a stray confirm or cancel never navigates', () => {
    expect(stepAccountDelete('closed', 'confirm')).toEqual({ phase: 'closed', navigateTo: null });
    const armed = stepAccountDelete('closed', 'arm');
    expect(armed).toEqual({ phase: 'armed', navigateTo: null });
    expect(stepAccountDelete('armed', 'cancel')).toEqual({ phase: 'closed', navigateTo: null });
    const done = stepAccountDelete(armed.phase, 'confirm');
    expect(done.navigateTo).toBe(buildAccountDeleteHandoffUrl());
    expect(done.phase).toBe('closed');
  });

  it('copy is plain, states the effect and the permanence, and carries no mailbox', () => {
    const text = Object.values(ACCOUNT_DELETE_COPY).join(' ');
    expect(text).toMatch(/permanently/i);
    expect(text).toMatch(/leaderboard/i);
    expect(text).toMatch(/cannot be undone/i);
    expect(text).not.toContain('@');
    expect(text).not.toContain(HELP_CONTACT_EMAIL);
    expect(text).not.toMatch(/[^\x20-\x7e]/);
  });
});
