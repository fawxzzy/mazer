import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FEEDBACK_COMMENT_MAX,
  FEEDBACK_COPY,
  buildFeedbackPayload,
  canSubmitFeedback,
  clampFeedbackComment,
  clampFeedbackRating,
  createFeedbackDraft,
  reduceFeedbackDraft,
  shouldOfferFeedbackAfterLevel
} from '../../src/ui/feedback/feedbackState';
import { createFeedbackPopup } from '../../src/ui/feedback/feedbackPopup';
import { isShownInTree, trapTabInside } from '../../src/ui/feedback/feedbackKeyIsolation';
import { mountFeedbackPopup } from '../../src/ui/feedback/feedbackMount';

const ROOT = resolve(import.meta.dirname, '../..');

describe('feedback popup state', () => {
  it('opens with no star selected and cannot submit', () => {
    const draft = createFeedbackDraft();
    expect(draft.rating).toBe(0);
    expect(draft.comment).toBe('');
    expect(canSubmitFeedback(draft)).toBe(false);
    expect(reduceFeedbackDraft(draft, { type: 'submit' })).toBe(draft);
  });

  it('accepts only whole stars 1 to 5', () => {
    expect(clampFeedbackRating(3)).toBe(3);
    for (const bad of [0, 6, -1, 2.5 + 4, Number.NaN, '4', null, undefined]) {
      expect(clampFeedbackRating(bad)).toBe(0);
    }
    expect(clampFeedbackRating(4.9)).toBe(4);
    let draft = createFeedbackDraft();
    draft = reduceFeedbackDraft(draft, { type: 'rate', rating: 9 });
    expect(draft.rating).toBe(0);
    draft = reduceFeedbackDraft(draft, { type: 'rate', rating: 2 });
    expect(draft.rating).toBe(2);
    expect(canSubmitFeedback(draft)).toBe(true);
  });

  it('caps the optional comment at the server cap, counting characters', () => {
    expect(Array.from(clampFeedbackComment('x'.repeat(600))).length).toBe(FEEDBACK_COMMENT_MAX);
    expect(Array.from(clampFeedbackComment('\u{1F600}'.repeat(600))).length).toBe(FEEDBACK_COMMENT_MAX);
    expect(clampFeedbackComment('short')).toBe('short');
  });

  it('builds the RPC payload: trimmed or null comment, no user id parameter', () => {
    let draft = reduceFeedbackDraft(createFeedbackDraft(), { type: 'rate', rating: 5 });
    expect(buildFeedbackPayload(draft, {}).p_comment).toBeNull();
    draft = reduceFeedbackDraft(draft, { type: 'comment', comment: '   ' });
    expect(buildFeedbackPayload(draft, {}).p_comment).toBeNull();
    draft = reduceFeedbackDraft(draft, { type: 'comment', comment: '  nice  ' });
    const payload = buildFeedbackPayload(draft, { buildId: 'abc1234', playerLevel: 12, gameMode: 'endless', source: 'post_level' });
    expect(payload).toEqual({
      p_rating: 5,
      p_comment: 'nice',
      p_build_id: 'abc1234',
      p_player_level: 12,
      p_game_mode: 'endless',
      p_source: 'post_level'
    });
    expect(Object.keys(payload).some((key) => /user|email|ip|device/i.test(key))).toBe(false);
  });

  it('keeps the draft on a failed, offline or rate-limited send and shows a calm notice', () => {
    let draft = reduceFeedbackDraft(createFeedbackDraft(), { type: 'rate', rating: 4 });
    draft = reduceFeedbackDraft(draft, { type: 'comment', comment: 'keep me' });
    for (const result of [
      { status: 'failed' } as const,
      { status: 'offline' } as const,
      { status: 'rate_limited', retryAfterSeconds: 1500 } as const
    ]) {
      const sending = reduceFeedbackDraft(draft, { type: 'submit' });
      expect(sending.phase).toBe('sending');
      expect(canSubmitFeedback(sending)).toBe(false);
      const back = reduceFeedbackDraft(sending, { type: 'result', result });
      expect(back.phase).toBe('editing');
      expect(back.rating).toBe(4);
      expect(back.comment).toBe('keep me');
      expect(back.notice?.tone).toBe('info');
      expect(back.notice?.message.length).toBeGreaterThan(10);
      expect(canSubmitFeedback(back)).toBe(true);
    }
    expect(FEEDBACK_COPY.rateLimitedNotice(1500)).toContain('25 min');
    expect(FEEDBACK_COPY.rateLimitedNotice(1)).toContain('1 min');
  });

  it('ends in sent on success and ignores later input', () => {
    let draft = reduceFeedbackDraft(createFeedbackDraft(), { type: 'rate', rating: 5 });
    draft = reduceFeedbackDraft(draft, { type: 'submit' });
    draft = reduceFeedbackDraft(draft, { type: 'result', result: { status: 'saved' } });
    expect(draft.phase).toBe('sent');
    expect(draft.notice?.tone).toBe('success');
    expect(reduceFeedbackDraft(draft, { type: 'rate', rating: 1 })).toBe(draft);
    expect(reduceFeedbackDraft(draft, { type: 'submit' })).toBe(draft);
  });

  it('ignores edits while sending and a stray result when not sending', () => {
    const rated = reduceFeedbackDraft(createFeedbackDraft(), { type: 'rate', rating: 3 });
    const sending = reduceFeedbackDraft(rated, { type: 'submit' });
    expect(reduceFeedbackDraft(sending, { type: 'rate', rating: 5 })).toBe(sending);
    expect(reduceFeedbackDraft(sending, { type: 'comment', comment: 'x' })).toBe(sending);
    expect(reduceFeedbackDraft(rated, { type: 'result', result: { status: 'saved' } })).toBe(rated);
  });

  it('never opens automatically during a run and respects the cooldown', () => {
    const base = { runActive: false, levelsCompletedSincePrompt: 10, lastPromptAtMs: null, nowMs: 1_000_000_000 };
    expect(shouldOfferFeedbackAfterLevel(base)).toBe(true);
    expect(shouldOfferFeedbackAfterLevel({ ...base, runActive: true })).toBe(false);
    expect(shouldOfferFeedbackAfterLevel({ ...base, levelsCompletedSincePrompt: 9 })).toBe(false);
    expect(shouldOfferFeedbackAfterLevel({ ...base, lastPromptAtMs: base.nowMs - 1000 })).toBe(false);
    expect(shouldOfferFeedbackAfterLevel({ ...base, lastPromptAtMs: base.nowMs - 8 * 24 * 3600 * 1000 })).toBe(true);
  });
});

describe('feedback popup isolation', () => {
  const popupSource = readFileSync(resolve(ROOT, 'src/ui/feedback/feedbackPopup.ts'), 'utf8');
  const css = readFileSync(resolve(ROOT, 'src/ui/feedback/feedbackPopup.css'), 'utf8');
  const vite = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8');

  it('uses the kit button and status banner, never red inline errors', () => {
    expect(popupSource).toContain('createMazerButton');
    expect(popupSource).toContain('createStatusBanner');
    expect(popupSource).not.toMatch(/tone:\s*'error'|'warning'/);
    expect(css).not.toMatch(/semantic-danger|tone-error|#ff405d|#ff7d7d/i);
  });

  it('keeps every tap target at 44px or more', () => {
    expect(css).toMatch(/\.mazer-feedback__star\s*\{[\s\S]*?height:\s*52px/);
    expect(css).toMatch(/\.mazer-feedback__submit,\s*\.mazer-feedback__dismiss\s*\{[\s\S]*?min-height:\s*48px/);
    expect(css).toMatch(/--compact \.mazer-feedback__star\s*\{[\s\S]*?height:\s*44px/);
  });

  it('MAZER-FB-001: the options page is still not a build entry, and the popup stays out of the boot bundle (only a dynamic import loads it)', () => {
    expect(vite).not.toContain('feedback-options');
    const mainSource = readFileSync(resolve(ROOT, 'src/boot/main.ts'), 'utf8');
    const menuSource = readFileSync(resolve(ROOT, 'src/scenes/MenuScene.ts'), 'utf8');
    const launcherSource = readFileSync(resolve(ROOT, 'src/legacy-runtime/legacyFeedbackLauncher.ts'), 'utf8');
    expect(mainSource).not.toContain('ui/feedback');
    expect(menuSource).not.toContain('ui/feedback');
    // The launcher imports the DOM mount only as a type and through import(); the state module is the only static value import.
    expect(launcherSource).toContain("import('../ui/feedback/feedbackMount')");
    expect(launcherSource).toMatch(/import type \{[^}]*\} from '\.\.\/ui\/feedback\/feedbackMount'/);
    expect(launcherSource).not.toMatch(/^import \{[^}]*\} from '\.\.\/ui\/feedback\/(feedbackMount|feedbackPopup)'/m);
  });

  it('signed_out is a calm in-flow notice that keeps the draft', () => {
    const sending = reduceFeedbackDraft({ ...createFeedbackDraft(), rating: 4, comment: 'hi' }, { type: 'submit' });
    const back = reduceFeedbackDraft(sending, { type: 'result', result: { status: 'signed_out' } });
    expect(back).toMatchObject({ comment: 'hi', phase: 'editing', rating: 4 });
    expect(back.notice).toEqual({ message: FEEDBACK_COPY.signedOutNotice, tone: 'info' });
  });
});

// A small fake document (no jsdom; package.json is frozen): enough DOM for createFeedbackPopup and the kit primitives.
class FakeNode {
  readonly attributes = new Map<string, string>();
  readonly children: FakeNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> & { setProperty: (name: string, value: string) => void } = Object.assign(
    {} as Record<string, string>,
    { setProperty: () => {} }
  );
  className = '';
  disabled = false;
  hidden = false;
  id = '';
  type = '';
  value = '';
  textContent = '';
  placeholder = '';
  name = '';
  htmlFor = '';
  maxLength = -1;
  rows = 0;
  focused = 0;
  parentElement: FakeNode | null = null;
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  // Like the DOM, setting tabIndex reflects a tabindex attribute, so `[tabindex]` selectors see it.
  private explicitTabIndex: number | null = null;
  get tabIndex(): number { return this.explicitTabIndex ?? 0; }
  set tabIndex(value: number) { this.explicitTabIndex = value; }
  constructor(readonly tagName: string) {}
  readonly classList = {
    add: (name: string): void => { this.classList.toggle(name, true); },
    remove: (name: string): void => { this.classList.toggle(name, false); },
    toggle: (name: string, on?: boolean): void => {
      const names = new Set(this.className.split(/\s+/).filter(Boolean));
      if (on ?? !names.has(name)) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
    },
    contains: (name: string): boolean => this.className.split(/\s+/).includes(name)
  };
  append(...nodes: FakeNode[]): void { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  appendChild(node: FakeNode): FakeNode { this.append(node); return node; }
  replaceChildren(...nodes: FakeNode[]): void { this.children.splice(0, this.children.length); this.append(...nodes); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  toggleAttribute(name: string, on?: boolean): void { if (on ?? !this.attributes.has(name)) this.attributes.set(name, ''); else this.attributes.delete(name); }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  fire(type: string, event: unknown): void { for (const listener of this.listeners.get(type) ?? []) listener(event); }
  focus(): void { this.focused += 1; fakeFocus.active = this; }
  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(node: unknown): boolean {
    for (let current = node as FakeNode | null; current; current = current.parentElement) if (current === this) return true;
    return false;
  }
  // Enough of the mounts' FOCUSABLE selectors: `tag:not([disabled])`, `[href]`, `summary`, `[tabindex]:not([tabindex="-1"])`.
  private matches(part: string): boolean {
    const tag = /^([a-z]+)(:not\(\[disabled\]\))?$/.exec(part);
    if (tag) return this.tagName === tag[1]!.toUpperCase() && (!tag[2] || !this.disabled);
    if (part === '[href]') return this.attributes.has('href');
    if (part === '[tabindex]:not([tabindex="-1"])') return this.explicitTabIndex !== null && this.explicitTabIndex !== -1;
    throw new Error(`fake selector not handled: ${part}`);
  }
  querySelectorAll(selector: string): FakeNode[] {
    const parts = selector.split(',').map((part) => part.trim());
    return this.all().slice(1).filter((node) => parts.some((part) => node.matches(part)));
  }
  all(): FakeNode[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  find(className: string): FakeNode {
    const hit = this.all().find((node) => node.className.split(/\s+/).includes(className));
    if (!hit) throw new Error(`no .${className}`);
    return hit;
  }
}
const fakeFocus: { active: FakeNode | null } = { active: null };
const fakeFeedbackDocument = (): Document => ({
  body: new FakeNode('BODY'),
  get activeElement() { return fakeFocus.active; },
  createElement: (tag: string) => new FakeNode(tag.toUpperCase()),
  createElementNS: (_ns: string, tag: string) => new FakeNode(tag.toUpperCase()),
  createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { textContent: text })
}) as unknown as Document;

describe('feedback popup focus after a saved send (same class as MAZER-FB-003)', () => {
  const sendWith = (status: 'saved' | 'failed' | 'offline') => {
    const popup = createFeedbackPopup({ layout: 'card', now: () => 0 }, fakeFeedbackDocument());
    const root = popup.root as unknown as FakeNode;
    popup.dispatch({ type: 'rate', rating: 4 });
    popup.dispatch({ type: 'submit' });
    const before = root.focused;
    popup.dispatch({ type: 'result', result: { status } });
    popup.destroy();
    return { before, root };
  };

  it('a saved send hides the actions and moves focus to the card root', () => {
    const { before, root } = sendWith('saved');
    expect(root.tabIndex).toBe(-1);
    expect(root.find('mazer-feedback__actions').hidden).toBe(true);
    expect(root.focused).toBe(before + 1);
  });

  it('a failed send keeps the actions and does not move focus', () => {
    for (const status of ['failed', 'offline'] as const) {
      const { before, root } = sendWith(status);
      expect(root.find('mazer-feedback__actions').hidden, status).toBe(false);
      expect(root.focused, status).toBe(before);
    }
  });
});

describe('rating card Tab trap after a saved send (feedbackMount, reviewer P2 on #826)', () => {
  afterEach(() => { vi.unstubAllGlobals(); fakeFocus.active = null; });

  const mountSent = (phase: 'sent' | 'editing') => {
    vi.stubGlobal('HTMLElement', FakeNode);
    const doc = fakeFeedbackDocument();
    const handle = mountFeedbackPopup({ doc, now: () => 0, onClose: () => {}, submit: async () => ({ status: 'saved' }) });
    const scrim = handle.scrim as unknown as FakeNode;
    const root = handle.popup.root as unknown as FakeNode;
    handle.popup.dispatch({ type: 'rate', rating: 4 });
    if (phase === 'sent') {
      handle.popup.dispatch({ type: 'submit' });
      handle.popup.dispatch({ type: 'result', result: { status: 'saved' } });
    }
    const tab = (shiftKey: boolean) => {
      const preventDefault = vi.fn();
      scrim.fire('keydown', { key: 'Tab', shiftKey, preventDefault, stopPropagation: () => {} });
      return preventDefault;
    };
    return { handle, root, tab };
  };

  it('with every stop disabled or in the hidden actions row, Tab and Shift+Tab keep focus on the card root', () => {
    const { handle, root, tab } = mountSent('sent');
    expect(root.find('mazer-feedback__actions').hidden).toBe(true);
    expect(fakeFocus.active).toBe(root);
    for (const shift of [false, true]) {
      expect(tab(shift), shift ? 'Shift+Tab' : 'Tab').toHaveBeenCalled();
      expect(fakeFocus.active, shift ? 'Shift+Tab' : 'Tab').toBe(root);
    }
    handle.close();
  });

  it('while editing, Tab wraps last to first and Shift+Tab from the root goes to the last visible stop', () => {
    const { handle, root, tab } = mountSent('editing');
    const dismiss = root.find('mazer-feedback__dismiss');
    expect(tab(true)).toHaveBeenCalled();
    expect(fakeFocus.active).toBe(dismiss);
    expect(tab(false)).toHaveBeenCalled();
    expect(fakeFocus.active).toBe(root.find('mazer-feedback__star'));
    handle.close();
  });
});

describe('trapTabInside (shared by Help, Mail and the rating card)', () => {
  afterEach(() => { fakeFocus.active = null; });

  it('a stop inside a hidden row is not a Tab stop, and focus outside the root is pulled back in', () => {
    const doc = fakeFeedbackDocument();
    const root = new FakeNode('SECTION');
    const first = new FakeNode('BUTTON');
    const row = new FakeNode('DIV');
    const hiddenLast = new FakeNode('BUTTON');
    row.append(hiddenLast);
    root.append(first, row);
    row.hidden = true;
    expect(isShownInTree(hiddenLast as unknown as HTMLElement)).toBe(false);
    first.focus();
    const wrap = vi.fn();
    trapTabInside(root as unknown as HTMLElement, { shiftKey: false, preventDefault: wrap }, 'button:not([disabled])', doc);
    expect(wrap).toHaveBeenCalled();
    expect(fakeFocus.active).toBe(first);
    new FakeNode('BUTTON').focus();
    const pull = vi.fn();
    trapTabInside(root as unknown as HTMLElement, { shiftKey: true, preventDefault: pull }, 'button:not([disabled])', doc);
    expect(pull).toHaveBeenCalled();
    expect(fakeFocus.active).toBe(first);
  });
});
