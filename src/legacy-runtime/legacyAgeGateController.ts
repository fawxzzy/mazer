/**
 * The age check sheet's launcher (README decision 6 = option A). No Phaser, no scene state: the scene says "the leaderboard
 * just opened" and hands in who is signed in; this decides whether to ask.
 *
 * It asks only when ALL of these hold: the flag is on (legacyAgeGateFlag.ts), a real account is signed in (not a Level Preview,
 * not the diagnostics fixture), no sheet is open, this account was not already asked or answered this session, and the capability
 * probe read a clean "not confirmed yet" from the server. Everything else is silent: the function missing (a rolled-back SQL),
 * no network, any server surprise. The sheet and its CSS load on demand (a dynamic import); nothing joins the boot bundle.
 *
 * The answer is never blocking: Not now closes the sheet and the game goes on; it asks again next session.
 */
import {
  createLegacyAgeConfirmSync,
  type LegacyAgeConfirmSync
} from './legacyAgeConfirmSync';
import type { LegacyAccountSyncTransport } from './legacyAccountSyncTransport';
import { createLegacyAccountSyncSupabaseTransport, LEGACY_AGE_CONFIRM_RPC, LEGACY_AGE_STATE_RPC } from './legacyAccountSyncTransport';
import { resolveAgeGateMode, type AgeGateMode } from './legacyAgeGateFlag';
import type { AgeGateCloseReason, AgeGateMountHandle, AgeGateMountOptions } from '../ui/ageGate/ageGateMount';

export interface LegacyAgeGateAskInput {
  /** The signed-in account's id, or null (guest, session pending, fixture, Level Preview). */
  readonly userId: string | null;
}

export interface LegacyAgeGateControllerDeps {
  /** Called after the sheet is gone (the scene marks its UI dirty so what it hid comes back). */
  onClosed: () => void;
  isDarkTheme?: () => boolean;
  /** Test seams. */
  mode?: () => AgeGateMode;
  transportFactory?: () => LegacyAccountSyncTransport;
  loadMount?: () => Promise<{ mountAgeGate: (options: AgeGateMountOptions) => AgeGateMountHandle }>;
  now?: () => Date;
}

export interface LegacyAgeGateController {
  /** True while the sheet is on screen (not while the capability probe runs); the scene hides what sits behind it. */
  isOpen: () => boolean;
  /** Safe to call on every leaderboard open: it decides on its own and never throws. */
  maybeAsk: (input: LegacyAgeGateAskInput) => void;
  destroy: () => void;
  activate: () => void;
}

/** The built-in fake server for `?ageGate=preview`: never signed in, nothing leaves the page. */
export const createAgeGatePreviewTransport = (): LegacyAccountSyncTransport => ({
  rpc: async (name) => {
    if (name === LEGACY_AGE_STATE_RPC) return { data: { minimumAge: 13, confirmed: false, confirmedMinimumAge: null, policyVersion: null, confirmedAt: null }, error: null };
    if (name === LEGACY_AGE_CONFIRM_RPC) return { data: { minimumAge: 13, confirmed: true, confirmedMinimumAge: 13, policyVersion: 1, confirmedAt: null }, error: null };
    return { data: null, error: { code: 'PGRST202', message: 'preview' } };
  }
});

const PREVIEW_USER = 'age-gate-preview';

export const createLegacyAgeGateController = (deps: LegacyAgeGateControllerDeps): LegacyAgeGateController => {
  let destroyed = false;
  let busy = false;
  /** True only while the sheet itself is on screen (not while the probe runs). */
  let shown = false;
  let handle: AgeGateMountHandle | null = null;
  /** Accounts that need no more asks this session (answered, asked once, or the server has no support). */
  const settled = new Set<string>();
  const syncs = new Map<string, LegacyAgeConfirmSync>();
  const loadMount = deps.loadMount ?? (() => import('../ui/ageGate/ageGateMount'));

  const finish = (): void => {
    busy = false;
    shown = false;
    handle = null;
    if (!destroyed) deps.onClosed();
  };

  const ask = async (userId: string, mode: AgeGateMode): Promise<void> => {
    try {
      let sync = syncs.get(userId);
      if (!sync) {
        const transport = mode === 'preview' ? createAgeGatePreviewTransport() : (deps.transportFactory ?? createLegacyAccountSyncSupabaseTransport)();
        sync = createLegacyAgeConfirmSync({ transport, userId });
        syncs.set(userId, sync);
      }
      const probe = await sync.probe();
      if (probe === 'confirmed' || probe === 'unavailable') settled.add(userId);
      if (probe !== 'needs-confirm' || destroyed) {
        busy = false;
        return;
      }
      const mount = await loadMount();
      if (destroyed) {
        busy = false;
        return;
      }
      settled.add(userId); // one ask per session, whatever the answer
      shown = true;
      const active = sync;
      handle = mount.mountAgeGate({
        confirm: () => active.confirm(),
        now: deps.now,
        onClose: (_reason: AgeGateCloseReason) => finish(),
        theme: deps.isDarkTheme?.() ? 'dark' : 'default'
      });
      deps.onClosed();
    } catch {
      busy = false;
    }
  };

  return {
    activate: () => { destroyed = false; },
    destroy: () => {
      destroyed = true;
      const current = handle;
      handle = null;
      busy = false;
      shown = false;
      current?.close();
    },
    isOpen: () => shown,
    maybeAsk: (input) => {
      if (busy || destroyed) return;
      const mode = (deps.mode ?? (() => resolveAgeGateMode()))();
      if (mode === 'off') return;
      const userId = mode === 'preview' ? PREVIEW_USER : input.userId;
      if (userId === null || settled.has(userId)) return;
      busy = true;
      void ask(userId, mode);
    }
  };
};
