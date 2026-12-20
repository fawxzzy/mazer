import '../dom/primitives.css';
import './dailyScreen.css';
import { writeDailyLabStored, type DailyLabStorage, type DailyLabView } from '../../legacy-runtime/legacyDailyLab';
import { createMazerButton } from '../dom';
import { readAccountStreakDay } from '../../legacy-runtime/legacyAccountStreakDay';
import type { ShareSheetHandle, ShareSheetOptions } from '../shareCard/shareCardSheet';
import type { ShareCardModel } from '../shareCard/shareCardModel';
import { buildDailyLabModel } from './dailyLabModel';
import { buildDailyShareCard } from './dailyShareCard';
import { createDailyScreen, type DailyScreenAction, type DailyScreenModel } from './dailyScreen';

/**
 * The daily RESULTS screen inside the real game (MAZER-CHAL-001 PR 3, look A "Card"), LAB ONLY: loaded on demand by
 * src/legacy-runtime/legacyDailyLabHost.ts when the daily lab switch is on, straight from the Daily card's tap (D3-A: no
 * middle start screen). One fixed layer over the menu / mode selector. Sample data (the server is not live); the lab bar
 * under the screen switches the sample place, so the installed app (which cannot take a URL) can show both cases of the
 * Place ring. The streak is the menu badge's own account streak (D1-A). Tapping the picture opens the ONE shared share
 * sheet (D4-A). Keys stop at the layer.
 */
export const DAILY_LAB_LAYER_CLASS = 'mazer-daily-lab';
const VIEW_LABELS: Readonly<Record<DailyLabView, string>> = { out: '412th', top: '7th' };

export interface DailyLabMountOptions {
  readonly doc?: Document;
  readonly host?: HTMLElement;
  readonly view: DailyLabView;
  /** The account streak the menu badge shows, or null. Default: the badge's own reader (legacyAccountStreakDay.ts). */
  readonly readStreak?: () => number | null;
  /** Test seam: the shared share sheet's chunk. */
  readonly loadShareSheet?: () => Promise<{ mountShareSheet: (model: ShareCardModel, options?: ShareSheetOptions) => ShareSheetHandle }>;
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
  const readStreak = options.readStreak ?? readAccountStreakDay;
  const state = { view: options.view };
  let sheet: ShareSheetHandle | null = null;
  let opening = false;
  const layer = doc.createElement('div');
  layer.className = DAILY_LAB_LAYER_CLASS;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', 'Daily maze');
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    sheet?.close();
    layer.remove();
  };
  const finish = (): void => {
    close();
    options.onClose();
  };

  /** The picture was tapped: the shared share sheet (the same one the level share uses) with the daily card in it. */
  const openShare = (model: DailyScreenModel): void => {
    if (sheet !== null || opening) return;
    opening = true;
    const r = model.result;
    const card = buildDailyShareCard({
      field: r.field ?? Math.max(1, r.rank ?? r.place ?? 1),
      moves: r.moves,
      rank: r.rank ?? r.place ?? 1,
      shareText: r.shareText,
      streak: model.streak,
      timeMs: r.timeMs
    });
    void (options.loadShareSheet ?? (() => import('../shareCard/shareCardSheet')))().then(({ mountShareSheet }) => {
      opening = false;
      if (closed || sheet !== null) return;
      sheet = mountShareSheet(card, { doc, onClose: () => { sheet = null; } });
    }).catch(() => { opening = false; });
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
    const model = buildDailyLabModel({ nowMs: now(), streak: readStreak(), view: state.view });
    model.onAction = (action: DailyScreenAction) => {
      if (action === 'share') openShare(model);
      else finish();
    };
    const screen = createDailyScreen(model);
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
      writeDailyLabStored(options.storage, false);
      close();
      (options.onLabOff ?? options.onClose)();
    });
    exits.append(back, off);
    bar.append(
      tag,
      segRow('State', ['top', 'out'] as const, VIEW_LABELS, state.view, (view) => {
        state.view = view;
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
