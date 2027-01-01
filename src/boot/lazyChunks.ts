// PWA-010 follow-up: the on-demand chunks the idle prefetch holds in memory (boot/lazyChunkPrefetch.ts).
//
// Each specifier is the SAME module the launcher imports, so it is the same chunk URL and the launcher's own import
// later resolves from the module map with no network. tests/reset/pwa-010-update-path.test.ts fails when an on-demand
// import anywhere in src is missing from this list (a new lazy chunk would be a dead tap after every deploy).
import type { MazerLazyChunk } from './lazyChunkPrefetch';

export const MAZER_IDLE_PREFETCH_CHUNKS: readonly MazerLazyChunk[] = [
  // legacyHelpLauncher.ts: Help from the main menu and from the in-game pause.
  { id: 'help', load: () => import('../ui/help/helpMount') },
  // legacyInFlowNoticeHost.ts: notices that show mid-run (shard unlock, first-time cards).
  { id: 'notice', load: () => import('../ui/notice/inFlowNotice') },
  // legacyFeedbackLauncher.ts: the rating popup on the return to the menu.
  { id: 'feedback', load: () => import('../ui/feedback/feedbackMount') },
  // MenuScene.syncLegacyColourBlindPrompt: the one-time colour-blind question (build default on, asked once per signed-in account).
  { id: 'colour-blind-prompt', load: () => import('../ui/colourBlind/colourBlindPrompt') },
  // legacyMailHook.ts and ui/mail/mailSource.ts: the Mail sheet and its update list.
  { id: 'mail', load: () => import('../ui/mail/mailMount') },
  { id: 'mail-catalog', load: () => import('../ui/mail/bundledUpdateCatalog') },
  // legacyModeSelectLayer.ts: also prefetched by the layer itself about 1.2 s after the menu shows (a no-op here then).
  { id: 'mode-select', load: () => import('../ui/modeSelect/modeSelectMount') },
  // render/shareResultPresenter.ts: the share card sheet behind the Share chip and the pause Share row.
  { id: 'share-card', load: () => import('../ui/shareCard/shareCardSheet') },
  // render/levelStarsPresenter.ts: the star rating line on the pause screen (on for everyone since 2026-12-19).
  { id: 'stars-line', load: () => import('../ui/stars/levelStarsLine') },
  // legacyAgeGateController.ts: the age check sheet, asked once a session on the first leaderboard open (only after the server probe says so).
  { id: 'age-gate', load: () => import('../ui/ageGate/ageGateMount') },
  // legacyDailyLabHost.ts: the Daily screen and its server session, opened by a tap on the Daily card (on for every player
  // since the 2026-12-25 go-live; a guest gets its Sign in screen from the same chunk). About 49 KB before compression.
  { id: 'daily', load: () => import('../ui/daily/dailyUnavailableMount') },
  { id: 'daily-session', load: () => import('../legacy-runtime/dailyTrySession') },
  { id: 'daily-server', load: () => import('../legacy-runtime/dailyServerClient') },
  // legacyDailyGameHost.ts (Daily redo v2, flag dailyRedo): the results menu shown when a Daily try reaches the goal.
  { id: 'daily-results', load: () => import('../ui/daily/dailyRedoResults') },
  // legacyShopHook.ts: the coin shop sheet behind the Shop row (on for every player since 2027-01-01; ?shop=off hides it).
  { id: 'shop', load: () => import('../ui/shop/shopMount') }
];
