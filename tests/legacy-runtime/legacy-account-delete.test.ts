import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETE_COPY,
  ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT,
  ACCOUNT_DELETE_STEP_DELAY_MS,
  buildAccountDeleteHandoffUrl,
  resolveAccountDeleteConfirmView,
  resolveAccountDeleteEntry,
  stepAccountDelete
} from '../../src/legacy-runtime/legacyAccountDelete';
import { MAZER_ACCOUNT_PORTAL_ORIGIN } from '../../src/legacy-runtime/legacyAccountPortal';
import { HELP_CONTACT_EMAIL } from '../../src/ui/help/helpState';

describe('account delete entry gate', () => {
  it('is on by default (2026-12-24) and the build constant is true', () => {
    expect(ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT).toBe(true);
    expect(resolveAccountDeleteEntry()).toEqual({ enabled: true, source: 'build' });
    expect(resolveAccountDeleteEntry({ search: '' })).toEqual({ enabled: true, source: 'build' });
    expect(resolveAccountDeleteEntry({ search: '?lab=hazards&lab=off' }).enabled).toBe(true);
  });

  it('with the build default off, only the exact lab word shows it', () => {
    expect(resolveAccountDeleteEntry({ buildDefault: false })).toEqual({ enabled: false, source: 'off' });
    expect(resolveAccountDeleteEntry({ buildDefault: false, search: '?lab=hazards&lab=off' }).enabled).toBe(false);
  });

  it('with the build default off, the per-load lab word turns it on, with or without the leading ?', () => {
    const off = { buildDefault: false } as const;
    expect(resolveAccountDeleteEntry({ ...off, search: '?lab=accountdelete' })).toEqual({ enabled: true, source: 'lab' });
    expect(resolveAccountDeleteEntry({ ...off, search: 'lab=hazards&lab=accountdelete' }).enabled).toBe(true);
    expect(resolveAccountDeleteEntry({ ...off, search: new URLSearchParams('lab=accountdelete') }).enabled).toBe(true);
    expect(resolveAccountDeleteEntry({ ...off, search: '?lab=accountdeletex' }).enabled).toBe(false);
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

describe('account delete confirm card view (Settings option A, 2026-12-18)', () => {
  it('opens on Keep my account / Continue to delete, arms to Keep my account / Go to account page', () => {
    const closed = resolveAccountDeleteConfirmView('closed', 10_000);
    expect(closed.title).toBe(ACCOUNT_DELETE_COPY.title);
    expect(closed.body).toBe(ACCOUNT_DELETE_COPY.body);
    expect(closed.buttons.map((b) => [b.label, b.tone, b.event])).toEqual([
      [ACCOUNT_DELETE_COPY.cancelLabel, 'secondary', 'cancel'],
      [ACCOUNT_DELETE_COPY.armLabel, 'danger', 'arm']
    ]);
    const armed = resolveAccountDeleteConfirmView('armed', 10_000);
    expect(armed.buttons.map((b) => [b.label, b.tone, b.event])).toEqual([
      [ACCOUNT_DELETE_COPY.cancelLabel, 'secondary', 'cancel'],
      [ACCOUNT_DELETE_COPY.confirmLabel, 'danger', 'confirm']
    ]);
  });

  it('holds the danger step disabled briefly after each phase change (ghost-tap guard); Cancel never waits', () => {
    for (const phase of ['closed', 'armed'] as const) {
      expect(resolveAccountDeleteConfirmView(phase, 0).buttons.map((b) => b.enabled)).toEqual([true, false]);
      expect(resolveAccountDeleteConfirmView(phase, ACCOUNT_DELETE_STEP_DELAY_MS - 1).buttons[1].enabled).toBe(false);
      expect(resolveAccountDeleteConfirmView(phase, ACCOUNT_DELETE_STEP_DELAY_MS).buttons[1].enabled).toBe(true);
      expect(resolveAccountDeleteConfirmView(phase, Number.NaN).buttons[1].enabled).toBe(false);
    }
  });

  it('only the full open -> arm -> confirm walk produces the hand-off', () => {
    let phase = stepAccountDelete('closed', 'open').phase;
    const events = resolveAccountDeleteConfirmView(phase, 10_000).buttons.map((b) => b.event);
    expect(events).not.toContain('confirm');
    phase = stepAccountDelete(phase, 'arm').phase;
    const confirmEvent = resolveAccountDeleteConfirmView(phase, 10_000).buttons[1].event;
    expect(stepAccountDelete(phase, confirmEvent).navigateTo).toBe(buildAccountDeleteHandoffUrl());
  });
});
