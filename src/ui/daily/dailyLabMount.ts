import '../dom/primitives.css';
import './dailyScreen.css';
import { DAILY_DONE_LOOKS, writeDailyLabStored, type DailyDoneLook, type DailyLabStorage, type DailyLabView } from '../../legacy-runtime/legacyDailyLab';
import { createMazerButton } from '../dom';
import { buildDailyLabModel, DAILY_LAB_DEFAULT_STREAK } from './dailyLabModel';
import { createDailyScreen, type DailyScreenAction } from './dailyScreen';

/**
 * The daily maze screen inside the real game (MAZER-CHAL-001 PR 3, look A "Card"), LAB ONLY: loaded on demand by
 * src/legacy-runtime/legacyDailyLabHost.ts when the daily lab switch is on. One fixed layer over the menu / mode
 * selector. Sample data (the server is not live); the lab bar under the screen switches the done look, the state and
 * the streak, so the installed app (which cannot take a URL) can show every option. Keys stop at the layer.
 */
export const DAILY_LAB_LAYER_CLASS = 'mazer-daily-lab';
const LOOK_LABELS: Readonly<Record<DailyDoneLook, string>> = { grid: 'Grid', medal: 'Medal', route: 'Route', ticket: 'Ticket' };
const VIEW_LABELS: Readonly<Record<DailyLabView, string>> = { out: '412th', start: 'Start', top: '7th' };

export interface DailyLabMountOptions {
  readonly doc?: Document;
  readonly host?: HTMLElement;
  readonly view: DailyLabView;
  readonly doneLook: DailyDoneLook;
  readonly streak: number | null;
  readonly storage?: DailyLabStorage | null;
  readonly now?: () => number;
  /** Back / Done / Escape. */
  readonly onClose: () => void;
  /** "Lab off": the switch is cleared, then onClose. */
  readonly onLabOff?: () => void;
}

export interface DailyLabMountHandle {
  readonly layer: HTMLElement;
  close: () => void;
  isClosed: () => boolean;
}

export const mountDailyLab = (options: DailyLabMountOptions): DailyLabMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const now = options.now ?? (() => Date.now());
  const state = { look: options.doneLook, streak: options.streak ?? DAILY_LAB_DEFAULT_STREAK, view: options.view };
  const layer = doc.createElement('div');
  layer.className = DAILY_LAB_LAYER_CLASS;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', 'Daily maze');
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    layer.remove();
  };
  const finish = (): void => {
    close();
    options.onClose();
  };

  const share = (text: string): void => {
    const nav = doc.defaultView?.navigator;
    if (nav && typeof nav.share === 'function') {
      void nav.share({ text }).catch(() => undefined);
    } else {
      void nav?.clipboard?.writeText(text).catch(() => undefined);
    }
  };

  const segRow = <T extends string>(label: string, values: readonly T[], names: Readonly<Record<T, string>>, current: T, pick: (value: T) => void): HTMLElement => {
    const row = doc.createElement('div');
    row.className = 'mazer-daily-lab__row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    for (const value of values) {
      const button = createMazerButton({ label: names[value], tone: 'secondary' }, doc);
      button.setAttribute('aria-pressed', String(value === current));
      button.dataset.dailyLab = `${label.toLowerCase().replace(/\s+/g, '-')}:${value}`;
      button.addEventListener('click', () => pick(value));
      row.append(button);
    }
    return row;
  };

  const render = (): void => {
    const model = buildDailyLabModel({ doneLook: state.look, nowMs: now(), streak: state.streak, view: state.view });
    model.onAction = (action: DailyScreenAction) => {
      if (action === 'start') {
        state.view = 'top';
        render();
      } else if (action === 'share') {
        share(model.result?.shareText ?? '');
      } else {
        finish();
      }
    };
    const screen = createDailyScreen(model);
    screen.dataset.dailyDone = state.look;
    const bar = doc.createElement('div');
    bar.className = 'mazer-daily-lab__bar';
    const tag = doc.createElement('p');
    tag.className = 'mazer-daily-lab__tag';
    tag.textContent = 'Lab preview with sample results. Players do not see this.';
    const exits = doc.createElement('div');
    exits.className = 'mazer-daily-lab__row';
    const back = createMazerButton({ label: 'Back', tone: 'secondary' }, doc);
    back.dataset.dailyLab = 'back';
    back.addEventListener('click', finish);
    const off = createMazerButton({ label: 'Lab off', tone: 'quiet' }, doc);
    off.dataset.dailyLab = 'off';
    off.addEventListener('click', () => {
      writeDailyLabStored(options.storage, null);
      close();
      (options.onLabOff ?? options.onClose)();
    });
    exits.append(back, off);
    bar.append(
      tag,
      segRow('Done look', DAILY_DONE_LOOKS, LOOK_LABELS, state.look, (look) => {
        state.look = look;
        writeDailyLabStored(options.storage, look);
        if (state.view === 'start') state.view = 'top';
        render();
      }),
      segRow('State', ['start', 'top', 'out'] as const, VIEW_LABELS, state.view, (view) => {
        state.view = view;
        render();
      }),
      segRow('Streak', ['on', 'off'] as const, { off: 'First day', on: '3-day streak' }, state.streak > 0 ? 'on' : 'off', (value) => {
        state.streak = value === 'on' ? DAILY_LAB_DEFAULT_STREAK : 0;
        render();
      }),
      exits
    );
    const scroll = layer.scrollTop;
    layer.replaceChildren(screen, bar);
    layer.scrollTop = scroll;
  };

  const stop = (event: Event): void => event.stopPropagation();
  layer.addEventListener('keyup', stop);
  layer.addEventListener('keypress', stop);
  layer.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') finish();
  });
  render();
  host.append(layer);
  return { close, isClosed: () => closed, layer };
};
