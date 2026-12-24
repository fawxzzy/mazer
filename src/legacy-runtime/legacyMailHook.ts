/**
 * Mail hook for the Menu (MAZER-MSG-003): the ONE seam between MenuScene and the Mail layer, so the hot scene file gets a
 * handful of marked lines and nothing else. No Phaser, no scene state: the scene hands in callbacks and asks four
 * questions (the Mail row's state, is the symbol on, when did its one-time pulse start, open Mail).
 *
 * The update catalog is loaded with a dynamic import() and a rejection is caught (offline / chunk missing = a calm row and
 * no symbol; the game is untouched). The sheet, its CSS and the kit load on demand too, so none of it joins the boot bundle.
 * Unread = the shared marker (mail.seen.v1) minus what this device cleared (mail.cleared.v1); never a count.
 */
import { isMailUnreadVisible } from '../ui/mail/mailInbox';
import { createMailSource, loadBundledUpdateCatalog, type MailSource } from '../ui/mail/mailSource';
import type { MailCloseReason, MailMountHandle, MailMountOptions } from '../ui/mail/mailMount';
import type { MailUpdateEntry } from '../ui/mail/mailTypes';
import { markUpdatePulsed, pendingPulseEntry } from '../ui/mail/mailUnread';
import { resolveLegacyMailAccountSync } from './legacyAccountSync';
import type { LegacyAuthSessionSnapshot } from './legacyAuth';
import { resolveLegacyDomSheetShellMount, type LegacyDomSheetShellHooks } from './legacyDomSheetShell';
import type { LegacyMailAccountSync } from './legacyMailSync';

export interface MenuMailHookDeps {
  /** The unread state or the sheet's open state changed: the scene marks its UI dirty so the Menu redraws. */
  onChanged: () => void;
  /** Account id for a signed-in player, null for a guest (read on every access). */
  getScope: () => string | null;
  /**
   * Account sync gate input (MAZER-DATA-013), read on every access: the auth snapshot and whether this run is a Level
   * Preview. Absent or an ineligible session = the device marker alone, no network (guests, preview, `?accountSync=off`).
   */
  getSyncGate?: () => { readonly snapshot: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'> | null; readonly preview: boolean };
  /** Test seam: replaces the gate + sync lookup (asked with the current Mail scope). */
  resolveSync?: (scope: string | null) => LegacyMailAccountSync | null;
  isDarkTheme?: () => boolean;
  /**
   * The shared sheet shell (main menu, Zac 2026-12-20 "match the other dropdown menus"), asked each time Mail opens: the
   * card hangs from the header Menu button's frame and a back arrow replaces Close. `onBack` runs after the sheet is gone
   * when it closed by the back path (arrow, Escape, backdrop), so the scene can reopen the Menu dropdown. Absent or
   * undefined = the centred modal with Close.
   */
  getShell?: () => LegacyDomSheetShellHooks | undefined;
  prefersReducedMotion?: () => boolean;
  /** Test seam: replaces the catalog dynamic import. */
  loadCatalog?: () => Promise<readonly MailUpdateEntry[]>;
  /** Test seam: replaces the dynamic import of the DOM mount. */
  loadMount?: () => Promise<{ mountMailSheet: (options: MailMountOptions) => MailMountHandle }>;
}

export interface MenuMailRowState {
  readonly unread: boolean;
}

export interface MenuMailHook {
  /** The Mail row on the bare main dropdown (always present; lit while unread). */
  row: () => MenuMailRowState;
  /** Is the cyan envelope on the closed Menu button? (unread only) */
  symbol: () => boolean;
  /** Frame-time start of the one-time pulse, or null (none pending / reduced motion). Asked only while the symbol shows. */
  pulseStart: (timeMs: number) => number | null;
  isOpen: () => boolean;
  open: () => boolean;
  activate: () => void;
  destroy: () => void;
}

export const createMenuMailHook = (deps: MenuMailHookDeps): MenuMailHook => {
  // Account sync (MAZER-DATA-013): the marker is written on the device first; a signed-in account also pushes it and pulls
  // the account's (per-field maximum). Resolved lazily so a late sign-in or sign-out switches accounts without a rebuild.
  let account: LegacyMailAccountSync | null = null;
  let unsubscribeAccount: (() => void) | null = null;
  const accountSync = (): LegacyMailAccountSync | null => {
    let next: LegacyMailAccountSync | null = null;
    try {
      const scope = deps.getScope();
      if (deps.resolveSync) next = deps.resolveSync(scope);
      else if (deps.getSyncGate) next = resolveLegacyMailAccountSync({ ...deps.getSyncGate(), scope });
    } catch {
      next = null;
    }
    if (next !== account) {
      unsubscribeAccount?.();
      unsubscribeAccount = null;
      account = next;
      // Another device read mail: the pull raised the local marker, so the Menu recomputes (the envelope can clear).
      if (next !== null && !destroyed) unsubscribeAccount = next.subscribe(() => { if (!destroyed) void recompute(); });
    }
    return account;
  };
  const source: MailSource = createMailSource({
    getScope: deps.getScope,
    loadCatalog: deps.loadCatalog ?? loadBundledUpdateCatalog,
    onSeenSaved: () => { accountSync()?.schedule(); }
  });
  let unread = false;
  let catalog: readonly MailUpdateEntry[] = [];
  let handle: MailMountHandle | null = null;
  let open = false;
  let destroyed = false;
  let pulseStartMs: number | null = null;
  let pulseDecided = false;
  // Whose marker the cached `unread` was computed from (undefined = not computed yet). Sign in/out changes getScope().
  let computedScope: string | null | undefined;
  const currentScope = (): string | null => {
    try {
      return deps.getScope();
    } catch {
      return null;
    }
  };
  // The scope can change after the scene is created (the auth snapshot resolves late): recompute for the new account.
  const syncScope = (): void => {
    if (computedScope !== undefined && computedScope !== currentScope() && !destroyed) {
      pulseDecided = false;
      pulseStartMs = null;
      void recompute();
      accountSync()?.schedule();
    }
  };

  const recompute = async (): Promise<void> => {
    computedScope = currentScope();
    try {
      const [updates, caseMessages] = await Promise.all([source.listUpdates(), source.listCaseMessages()]);
      if (destroyed) return;
      catalog = updates;
      const next = isMailUnreadVisible({ caseMessages, catalog: updates, cleared: source.getCleared(), seen: source.getSeen() });
      const changed = next !== unread;
      unread = next;
      if (!next) {
        pulseDecided = false;
        pulseStartMs = null;
      }
      if (changed) deps.onChanged();
    } catch {
      // No catalog (offline, chunk missing) just means a calm row and no symbol.
    }
  };

  const loadMount = deps.loadMount ?? (() => import('../ui/mail/mailMount'));

  const finish = (reason: MailCloseReason = 'close', onBack?: () => void): void => {
    if (!open) return;
    open = false;
    handle = null;
    if (!destroyed) {
      void recompute();
      deps.onChanged();
      if (reason === 'back') onBack?.();
    }
  };

  const mount = async (): Promise<void> => {
    open = true;
    deps.onChanged();
    let shell: LegacyDomSheetShellHooks | undefined;
    try {
      shell = deps.getShell?.();
    } catch {
      shell = undefined;
    }
    try {
      const { mountMailSheet } = await loadMount();
      if (!open || destroyed) return;
      handle = mountMailSheet({
        onClose: (reason) => finish(reason, shell?.onBack),
        onSeenChanged: () => { void recompute(); },
        shell: shell === undefined ? undefined : resolveLegacyDomSheetShellMount(shell),
        source,
        theme: deps.isDarkTheme?.() === true ? 'dark' : 'default'
      });
    } catch {
      // A failed chunk load (offline) just means no sheet.
      finish();
    }
  };

  return {
    activate: () => {
      destroyed = false;
      void recompute();
      // The Menu is up: pull the account's markers (and push this device's) once, throttled.
      accountSync()?.schedule();
    },
    destroy: () => {
      destroyed = true;
      unsubscribeAccount?.();
      unsubscribeAccount = null;
      account = null;
      const current = handle;
      open = false;
      handle = null;
      current?.close();
    },
    isOpen: () => open,
    open: () => {
      if (open || destroyed) return false;
      void mount();
      return true;
    },
    pulseStart: (timeMs) => {
      if (!unread) return null;
      if (!pulseDecided) {
        pulseDecided = true;
        const seen = source.getSeen();
        const cleared = source.getCleared();
        const entry = pendingPulseEntry(catalog.filter((candidate) => !cleared.has(candidate.id)), seen, deps.prefersReducedMotion?.() === true);
        if (entry !== null) {
          pulseStartMs = timeMs;
          // Once per entry, ever: remember it before the first frame is drawn.
          source.saveSeen(markUpdatePulsed(seen, entry.id));
        }
      }
      return pulseStartMs;
    },
    row: () => { syncScope(); return { unread }; },
    symbol: () => { syncScope(); return unread; }
  };
};
