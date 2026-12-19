/**
 * Sending the share card. The picture is rendered BEFORE the Share button can be pressed (iOS Safari only opens the
 * system share sheet when navigator.share runs inside the tap itself; an await or a toBlob callback in between loses
 * the tap and Safari refuses). So the click calls sendShareCard synchronously with a ready File.
 *
 * Order:
 *  1. Web Share with the picture and the text, when the browser says it can share that file.
 *  2. Web Share with the text only, when it can share but not files.
 *  3. No Web Share (most desktop browsers): download the picture and copy the text to the clipboard.
 * The player closing the system sheet (AbortError) is not a failure and does nothing. Any other share error falls
 * back to step 3, so the tap always ends with something the player can paste or post.
 */
export const SHARE_FILE_NAME = 'mazer-result.png';

export type ShareSendOutcome = 'shared' | 'shared-text' | 'cancelled' | 'downloaded' | 'copied' | 'downloaded-copied' | 'failed';

export interface ShareSendNavigator {
  readonly share?: (data: { files?: File[]; text?: string; title?: string }) => Promise<void>;
  readonly canShare?: (data: { files?: File[] }) => boolean;
  readonly clipboard?: { writeText?: (text: string) => Promise<void> };
}

export interface ShareSendInput {
  readonly file: File | null;
  /** The result text; it already ends with the site address. */
  readonly text: string;
  readonly title: string;
  readonly nav: ShareSendNavigator | null | undefined;
  readonly doc: Document;
}

const isAbort = (error: unknown): boolean => (
  typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
);

const canShareFile = (nav: ShareSendNavigator, file: File | null): boolean => {
  if (!file || typeof nav.canShare !== 'function') return false;
  try {
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
};

/** Download the picture (an anchor with `download`) and copy the text. Never throws. */
export const fallbackShareCard = async (input: ShareSendInput): Promise<ShareSendOutcome> => {
  let downloaded = false;
  if (input.file) {
    const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(input.file) : null;
    if (url) {
      try {
        const a = input.doc.createElement('a');
        a.href = url;
        a.download = SHARE_FILE_NAME;
        a.rel = 'noopener';
        a.style.display = 'none';
        input.doc.body.append(a);
        a.click();
        a.remove();
        downloaded = true;
      } catch {
        downloaded = false;
      }
      // Revoke later: some browsers start the download after the click returns.
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  }
  let copied = false;
  try {
    if (typeof input.nav?.clipboard?.writeText === 'function') {
      await input.nav.clipboard.writeText(input.text);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (downloaded && copied) return 'downloaded-copied';
  if (downloaded) return 'downloaded';
  if (copied) return 'copied';
  return 'failed';
};

/**
 * Call straight from the click handler (no await before it). Resolves with what happened, for the sheet's status line.
 */
export const sendShareCard = (input: ShareSendInput): Promise<ShareSendOutcome> => {
  const nav = input.nav;
  if (nav && typeof nav.share === 'function') {
    const withFile = canShareFile(nav, input.file);
    let pending: Promise<void>;
    try {
      pending = withFile
        ? nav.share({ files: [input.file!], text: input.text, title: input.title })
        : nav.share({ text: input.text, title: input.title });
    } catch (error) {
      return isAbort(error) ? Promise.resolve('cancelled') : fallbackShareCard(input);
    }
    return pending.then(
      (): ShareSendOutcome => (withFile ? 'shared' : 'shared-text'),
      (error: unknown) => (isAbort(error) ? 'cancelled' : fallbackShareCard(input))
    );
  }
  return fallbackShareCard(input);
};

/** The sheet's status line after a send (null = say nothing). */
export const shareOutcomeMessage = (outcome: ShareSendOutcome): string | null => {
  switch (outcome) {
    case 'downloaded-copied':
      return 'Picture saved and result copied.';
    case 'downloaded':
      return 'Picture saved.';
    case 'copied':
      return 'Result copied.';
    case 'failed':
      return 'Sharing is not available in this browser.';
    default:
      return null;
  }
};
