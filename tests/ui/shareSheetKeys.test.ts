import { describe, expect, it, vi } from 'vitest';
import { installShareSheetKeyGuard, SHARE_SHEET_GUARDED_KEY_EVENTS } from '../../src/ui/shareCard/shareSheetKeys';

/**
 * Review-fix 2026-12-19 (PR #874 HOLD, P3): the share sheet said aria-modal but only caught keys on its own layer, so
 * with focus on the page body (a tap on the picture) Escape or P reached the game and resumed the run under the sheet.
 * The guard now listens on the window in the capture phase. No jsdom in this repo: a fake window records listeners.
 */
type Listener = (event: Event) => void;

const fakeWindow = () => {
  const listeners = new Map<string, { fn: Listener; capture: boolean }[]>();
  return {
    addEventListener: (type: string, fn: Listener, options?: boolean | AddEventListenerOptions) => {
      const capture = typeof options === 'boolean' ? options : options?.capture === true;
      listeners.set(type, [...(listeners.get(type) ?? []), { capture, fn }]);
    },
    removeEventListener: (type: string, fn: Listener, options?: boolean | EventListenerOptions) => {
      const capture = typeof options === 'boolean' ? options : options?.capture === true;
      listeners.set(type, (listeners.get(type) ?? []).filter((l) => l.fn !== fn || l.capture !== capture));
    },
    listeners
  };
};

const key = (type: string, k: string, shiftKey = false) => ({
  defaultPrevented: false,
  key: k,
  preventDefault: vi.fn(),
  shiftKey,
  stopPropagation: vi.fn(),
  type
});

const button = (doc: { activeElement: unknown }, disabled = false) => {
  const node = { disabled, focus: vi.fn(() => { doc.activeElement = node; }) };
  return node;
};

const setup = () => {
  const win = fakeWindow();
  const body = {};
  const doc: { activeElement: unknown } = { activeElement: body };
  const share = button(doc);
  const close = button(doc);
  const onEscape = vi.fn();
  const remove = installShareSheetKeyGuard({
    doc: doc as never,
    onEscape,
    stops: () => [share, close] as never,
    win: win as never
  });
  const fire = (type: string, k: string, shiftKey = false) => {
    const event = key(type, k, shiftKey);
    for (const l of win.listeners.get(type) ?? []) l.fn(event as never);
    return event;
  };
  return { body, close, doc, fire, onEscape, remove, share, win };
};

describe('share sheet key guard', () => {
  it('listens on the window in the capture phase (before the game), for keydown and keypress only', () => {
    const { win } = setup();
    for (const type of SHARE_SHEET_GUARDED_KEY_EVENTS) {
      expect(win.listeners.get(type)?.map((l) => l.capture)).toEqual([true]);
    }
    // keyup passes: it only releases a held move key.
    expect(win.listeners.get('keyup')).toBeUndefined();
  });

  it('with focus on the page body, Escape closes the sheet and never reaches the game', () => {
    const { fire, onEscape } = setup();
    const event = fire('keydown', 'Escape');
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('P and the move keys stop at the sheet; Enter keeps its default (it presses the focused button)', () => {
    const { fire, onEscape } = setup();
    for (const k of ['p', 'P', 'ArrowUp', 'w', ' ']) {
      const down = fire('keydown', k);
      expect(down.stopPropagation).toHaveBeenCalled();
      expect(down.preventDefault).not.toHaveBeenCalled();
      expect(fire('keypress', k).stopPropagation).toHaveBeenCalled();
    }
    const enter = fire('keydown', 'Enter');
    expect(enter.stopPropagation).toHaveBeenCalled();
    expect(enter.preventDefault).not.toHaveBeenCalled();
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('Tab and Shift+Tab wrap on the two buttons and pull focus back from the body', () => {
    const { close, doc, fire, share } = setup();
    fire('keydown', 'Tab');
    expect(doc.activeElement).toBe(share);
    fire('keydown', 'Tab');
    expect(doc.activeElement).toBe(close);
    fire('keydown', 'Tab');
    expect(doc.activeElement).toBe(share);
    const back = fire('keydown', 'Tab', true);
    expect(back.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(close);
  });

  it('a disabled Share (picture not ready) is skipped', () => {
    const { close, doc, fire, share } = setup();
    share.disabled = true;
    fire('keydown', 'Tab');
    expect(doc.activeElement).toBe(close);
    fire('keydown', 'Tab');
    expect(doc.activeElement).toBe(close);
  });

  it('removing the guard (sheet closed) gives the keys back to the game, once', () => {
    const { onEscape, remove, win, fire } = setup();
    remove();
    remove();
    for (const type of SHARE_SHEET_GUARDED_KEY_EVENTS) expect(win.listeners.get(type)).toEqual([]);
    fire('keydown', 'Escape');
    expect(onEscape).not.toHaveBeenCalled();
  });
});
