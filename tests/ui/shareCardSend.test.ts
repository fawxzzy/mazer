import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SHARE_FILE_NAME,
  fallbackShareCard,
  sendShareCard,
  shareOutcomeMessage,
  type ShareSendInput,
  type ShareSendNavigator
} from '../../src/ui/shareCard/shareCardSend';

// A minimal document: the fallback only needs createElement('a') and body.append.
const fakeDoc = () => {
  const clicks: { href: string; download: string }[] = [];
  const doc = {
    body: { append: vi.fn() },
    createElement: () => {
      const a = { click: () => clicks.push({ download: a.download, href: a.href }), download: '', href: '', rel: '', remove: vi.fn(), style: {} as Record<string, string> };
      return a;
    }
  } as unknown as Document;
  return { clicks, doc };
};

const file = new File(['png'], SHARE_FILE_NAME, { type: 'image/png' });

const input = (nav: ShareSendNavigator | null, doc: Document, withFile = true): ShareSendInput => ({
  doc,
  file: withFile ? file : null,
  nav,
  text: 'Mazer · Level 10\n0:12 · 9 moves\nhttps://mazer.fawxzzy.com',
  title: 'Mazer Level 10'
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('sendShareCard', () => {
  it('shares the picture with the text when the browser can share files', async () => {
    const share = vi.fn(async () => undefined);
    const nav: ShareSendNavigator = { canShare: () => true, share };
    const { doc } = fakeDoc();
    await expect(sendShareCard(input(nav, doc))).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({ files: [file], text: expect.stringContaining('https://mazer.fawxzzy.com'), title: 'Mazer Level 10' });
  });

  it('calls navigator.share synchronously from the tap (iOS gesture rule)', () => {
    const share = vi.fn(async () => undefined);
    const { doc } = fakeDoc();
    void sendShareCard(input({ canShare: () => true, share }, doc));
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('shares text only when files cannot be shared', async () => {
    const share = vi.fn(async () => undefined);
    const { doc } = fakeDoc();
    await expect(sendShareCard(input({ canShare: () => false, share }, doc))).resolves.toBe('shared-text');
    expect(share).toHaveBeenCalledWith({ text: expect.any(String), title: 'Mazer Level 10' });
  });

  it('treats a cancelled share sheet as cancelled, never as a fallback download', async () => {
    const abort = Object.assign(new Error('cancel'), { name: 'AbortError' });
    const writeText = vi.fn(async () => undefined);
    const { clicks, doc } = fakeDoc();
    await expect(sendShareCard(input({ canShare: () => true, clipboard: { writeText }, share: () => Promise.reject(abort) }, doc))).resolves.toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
    expect(clicks).toHaveLength(0);
  });

  it('falls back to download + copy when share fails or is missing', async () => {
    vi.useFakeTimers();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fake');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const writeText = vi.fn(async () => undefined);
    const { clicks, doc } = fakeDoc();
    await expect(sendShareCard(input({ clipboard: { writeText }, share: () => Promise.reject(new Error('NotAllowed')) }, doc))).resolves.toBe('downloaded-copied');
    expect(clicks).toEqual([{ download: SHARE_FILE_NAME, href: 'blob:fake' }]);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Level 10'));
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith('blob:fake');
    await expect(sendShareCard(input({ clipboard: { writeText } }, doc, false))).resolves.toBe('copied');
  });

  it('reports failed when nothing is available', async () => {
    const { doc } = fakeDoc();
    await expect(fallbackShareCard(input(null, doc, false))).resolves.toBe('failed');
    await expect(fallbackShareCard(input({ clipboard: { writeText: () => Promise.reject(new Error('denied')) } }, doc, false))).resolves.toBe('failed');
  });
});

describe('shareOutcomeMessage', () => {
  it('says nothing after a real share or a cancel and names each fallback', () => {
    expect(shareOutcomeMessage('shared')).toBeNull();
    expect(shareOutcomeMessage('shared-text')).toBeNull();
    expect(shareOutcomeMessage('cancelled')).toBeNull();
    expect(shareOutcomeMessage('downloaded-copied')).toBe('Picture saved and result copied.');
    expect(shareOutcomeMessage('downloaded')).toBe('Picture saved.');
    expect(shareOutcomeMessage('copied')).toBe('Result copied.');
    expect(shareOutcomeMessage('failed')).toBe('Sharing is not available in this browser.');
  });
});
