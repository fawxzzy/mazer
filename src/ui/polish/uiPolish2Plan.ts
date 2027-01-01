/**
 * UI polish pass 2 (polish-pass2-20270101): pure plan resolvers. Each takes `polish2: boolean` (from
 * src/legacy-runtime/uiPolish2Flag.ts, the one module that reads the flag) and returns TODAY's value when it is false.
 * Pinned by tests/legacy-runtime/ui-polish2-plan.test.ts. Pure: no Phaser, DOM or wall-clock dependency.
 */

/**
 * When the menu scene builds the audio context ahead of the first tap (ms after the scene is created), or null for
 * "never ahead of time: build it inside the first tap" (today).
 *
 * Root cause of the first-tap stall (measured, see docs/playbook-notes/2026-12-31-ui-polish-pass2.md): the first pointerdown runs the audio
 * unlock (`new AudioContext()`), which blocks the main thread 70-480 ms on a cold browser process, inside the same tap
 * that opens the menu / mode selector. The context is created suspended outside a gesture and resumed inside the tap,
 * so the tap itself costs a resume() call only.
 */
export const MENU_AUDIO_PREPARE_DELAY_MS = 1800;
export const resolveMenuAudioPrepareDelayMs = (polish2: boolean): number | null => (polish2 ? MENU_AUDIO_PREPARE_DELAY_MS : null);
