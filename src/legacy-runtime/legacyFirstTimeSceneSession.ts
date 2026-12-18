/**
 * First-time cards: one session per play scene and account scope, shared by the card host (legacyFirstTimeHost.ts) and
 * the Guide (legacyFirstTimeGuideHost.ts, slice 4). Sharing matters on a Level Preview route (`?previewLevel=N`): the
 * session keeps its record in memory there, so a second session would not see what the cards wrote. No Phaser here.
 *
 * Flag off: the session is inert (store() null) and reads no scene storage; the flag itself is read once per scene.
 */
import type { HazardUnitKind } from './legacyHazardOnboarding';
import type { TutorialStorage } from '../tutorial/tutorialAckStore';
import { resolveLegacyAuthStorageScope } from './legacyAuth';
import type { FirstTimeCardId } from './legacyFirstTimeCards';
import { createLegacyFirstTimeSession, type LegacyFirstTimeSession } from './legacyFirstTimeSession';
import { mergeLegacyFirstTimeGuestRecord } from './legacyFirstTimeStore';
import { resolveLegacyFirstTimeAccountSync } from './legacyAccountSync';
import { writeFirstTimeReplay, type LegacyFirstTimeAccountSync } from './legacyFirstTimeSync';
import type { LegacyAuthSessionSnapshot } from './legacyAuth';

/** The scene members the session reads (structural: MenuScene keeps them private). */
export interface LegacyFirstTimeSessionSceneView {
  readonly authSnapshot?: { userId?: string | null; status?: LegacyAuthSessionSnapshot['status'] } | null;
  resolveBrowserLocalStorage?(): TutorialStorage | undefined;
  /** The hazard exposure record (auth-scoped); null/absent while the hazard layer is off. */
  readonly hazardOnboarding?: { record(): { readonly introsShown: readonly HazardUnitKind[] } } | null;
}

/**
 * The hazard kind each registry card absorbed (R5, slices 7 and 8): hazard onboarding's own intro card for that kind is
 * suppressed while cards are on, and the kind in the exposure record's `introsShown` counts the card as seen.
 */
export const LEGACY_FIRST_TIME_HAZARD_KIND: Readonly<Partial<Record<FirstTimeCardId, HazardUnitKind>>> = Object.freeze({
  'mechanic.locked-gate': 'shard',
  'mechanic.pulse-gate': 'pulseGate'
});

/** Pure (R5): the old hazard path already introduced this card's mechanic (the shard hint or a Pulse Gate intro card). */
export const isLegacyFirstTimeCardSeenByHazardRecord = (
  cardId: FirstTimeCardId,
  introsShown: readonly HazardUnitKind[] | null | undefined
): boolean => {
  const kind = LEGACY_FIRST_TIME_HAZARD_KIND[cardId];
  return kind !== undefined && introsShown?.includes(kind) === true;
};

const readWindowSearch = (): string => (typeof window === 'undefined' ? '' : window.location.search);
const readDeviceStorage = (): TutorialStorage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const sceneSessions = new WeakMap<object, { readonly scope: string; readonly session: LegacyFirstTimeSession }>();

/** The scene's account scope (`user:<id>` or `guest`), the key the record is stored under. */
export const resolveLegacyFirstTimeSceneScope = (scene: object): string => (
  resolveLegacyAuthStorageScope({ userId: (scene as LegacyFirstTimeSessionSceneView).authSnapshot?.userId ?? null })
);

/**
 * The scene's first-time session for the signed-in account (or guest). A change of account gives a fresh session for
 * the new scope; on sign-in the guest record merges into the account's (P2: union, max revision; never on a preview).
 */
export const resolveLegacyFirstTimeSceneSession = (scene: object): LegacyFirstTimeSession => {
  const view = scene as LegacyFirstTimeSessionSceneView;
  const scope = resolveLegacyFirstTimeSceneScope(scene);
  const cached = sceneSessions.get(scene);
  if (cached !== undefined && cached.scope === scope) return cached.session;
  const session = createLegacyFirstTimeSession({
    search: readWindowSearch(),
    deviceStorage: readDeviceStorage(),
    resolveSceneStorage: () => view.resolveBrowserLocalStorage?.(),
    scope,
    // R5: the old shard hint / Pulse Gate intro card in the (auth-scoped) hazard exposure record counts as seen.
    isSeenElsewhere: (card) => isLegacyFirstTimeCardSeenByHazardRecord(card.id, view.hazardOnboarding?.record().introsShown)
  });
  let result = session;
  if (session.enabled && !session.preview) {
    const storage = view.resolveBrowserLocalStorage?.();
    if (storage) mergeLegacyFirstTimeGuestRecord(storage, scope);
    result = withLegacyFirstTimeAccountSync(session, resolveLegacyFirstTimeAccountSync({
      snapshot: view.authSnapshot?.status !== undefined && view.authSnapshot.userId !== undefined
        ? { status: view.authSnapshot.status, userId: view.authSnapshot.userId }
        : null,
      preview: session.preview,
      storage,
      scope
    }), storage);
  }
  sceneSessions.set(scene, { scope, session: result });
  return result;
};

/**
 * Account sync for the first-time record (MAZER-ECON-002, Zac 2026-12-12: cards follow the account). With no sync (guest,
 * preview, sync off) the session is returned unchanged. Otherwise a level start asks for a sync (throttled; it pushes what
 * changed and pulls the account's markers). "Show tips again" also writes the replay request and asks for a sync, which
 * opens the next account epoch, so the cards replay on EVERY device of the account (Zac 2026-12-17: "Everything should be
 * account based"; legacyFirstTimeSync.ts).
 */
export const withLegacyFirstTimeAccountSync = (
  session: LegacyFirstTimeSession,
  sync: LegacyFirstTimeAccountSync | null,
  storage: TutorialStorage | null | undefined
): LegacyFirstTimeSession => {
  if (sync === null) return session;
  sync.schedule();
  return {
    ...session,
    startLevel: (nowMs) => {
      const event = session.startLevel(nowMs);
      sync.schedule();
      return event;
    },
    showTipsAgain: () => {
      writeFirstTimeReplay(storage, sync.scope, new Date().toISOString());
      session.showTipsAgain();
      sync.schedule();
    },
    requestSync: () => sync.schedule()
  };
};

/** Scene shutdown: the next scene starts a fresh session. */
export const forgetLegacyFirstTimeSceneSession = (scene: object): void => {
  sceneSessions.delete(scene);
};
