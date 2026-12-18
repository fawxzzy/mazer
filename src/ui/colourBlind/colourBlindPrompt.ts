import '../dom/primitives.css';
import { createConfirmDialog } from '../dom/ConfirmDialog';

/**
 * MAZER-A11Y-001: the one-time, skippable "Colour-blind mode?" question shown after sign-up. The kit's ConfirmDialog with
 * two plain choices; loaded on demand by the menu scene so none of it is in the boot bundle. Keys typed in it never reach
 * the game behind it. Every close path (either button, Escape) reports through `onAnswer`, once.
 */
export const COLOUR_BLIND_PROMPT_TITLE = 'Colour-blind mode?';
export const COLOUR_BLIND_PROMPT_TEXT =
  'Mazer can swap in colours that stay apart for colour-blind players. Every meaning also has its own shape. You can change this any time in Settings.';
export const COLOUR_BLIND_PROMPT_ON_LABEL = 'Turn it on';
export const COLOUR_BLIND_PROMPT_SKIP_LABEL = 'Not now';

export interface ColourBlindPromptHandle {
  readonly root: HTMLElement;
  close: () => void;
}

export const mountColourBlindPrompt = (options: {
  onAnswer: (turnOn: boolean) => void;
  host?: HTMLElement;
  doc?: Document;
}): ColourBlindPromptHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  let answered = false;
  const answer = (turnOn: boolean): void => {
    if (answered) return;
    answered = true;
    dialog.destroy();
    dialog.root.remove();
    options.onAnswer(turnOn);
  };
  const dialog = createConfirmDialog({
    id: 'mazer-colour-blind-prompt',
    title: COLOUR_BLIND_PROMPT_TITLE,
    description: COLOUR_BLIND_PROMPT_TEXT,
    confirmLabel: COLOUR_BLIND_PROMPT_ON_LABEL,
    cancelLabel: COLOUR_BLIND_PROMPT_SKIP_LABEL,
    onConfirm: () => answer(true),
    onCancel: () => answer(false)
  }, doc);
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    dialog.root.addEventListener(type, (event) => event.stopPropagation());
  }
  host.append(dialog.root);
  dialog.open();
  return { root: dialog.root, close: () => answer(false) };
};
