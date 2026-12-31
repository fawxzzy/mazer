import '../dom/primitives.css';
import '../feedback/feedbackPopup.css';
import './ageGate.css';
import { createMazerButton, createStatusBanner } from '../dom';
import { FEEDBACK_SCRIM_CLASS, installFeedbackKeyIsolation, trapTabInside } from '../feedback/feedbackKeyIsolation';
import { applyFeedbackTheme } from '../feedback/feedbackTheme';
import { removePolishSheet } from '../polish/polishSheetExit';
import { LEGACY_AGE_GATE_COPY } from '../../legacy-runtime/legacyMinAgeCopy';
import {
  LEGACY_AGE_GATE_MONTHS,
  listLegacyAgeGateYears,
  resolveLegacyAgeGateDecision
} from '../../legacy-runtime/legacyAgeGateState';
import type { LegacyAgeConfirmResult } from '../../legacy-runtime/legacyAgeConfirmSync';

/**
 * The age check sheet (README decision 6 = option A: a NEUTRAL screen). A modal DOM sheet over the game, loaded on demand
 * (legacyAgeGateController.ts), in the same plumbing as Help and the rating popup: the feedback scrim (so the game's
 * key handlers skip it), the dark-theme remap, the shared Tab trap.
 *
 * Neutral: two lists (month, year) that start on a placeholder, one Continue that answers every combination, no tick box
 * and no line that says which answer lets a player in. The birth date is read in this file only to decide, then dropped:
 * it is never sent, stored or logged. An answer under the minimum age shows one calm message and sends nothing.
 *
 *  - Not now: closes with no answer; the sheet asks again next session.
 *  - Escape closes like Not now (never while a save is in flight).
 *  - A save that did not go through shows the calm in-flow notice (never red text) and the player may press Continue again.
 */
export type AgeGateCloseReason = 'confirmed' | 'later' | 'under' | 'unavailable';

export interface AgeGateMountOptions {
  /** The Continue tap for an answer at or above the minimum age. Must not throw (a throw counts as a failed save). */
  confirm: () => Promise<LegacyAgeConfirmResult>;
  /** Called once, after the sheet is gone, however it closed. */
  onClose: (reason: AgeGateCloseReason) => void;
  /** Test and preview seam: the clock the decision and the year list use. */
  now?: () => Date;
  theme?: 'default' | 'dark';
  host?: HTMLElement;
  doc?: Document;
}

export interface AgeGateMountHandle {
  readonly scrim: HTMLElement;
  readonly root: HTMLElement;
  close: () => void;
  isClosed: () => boolean;
}

const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const buildSelect = (
  doc: Document,
  id: string,
  label: string,
  placeholder: string,
  options: readonly { readonly value: string; readonly text: string }[],
  onChange: () => void
): { root: HTMLElement; select: HTMLSelectElement } => {
  const root = doc.createElement('div');
  const labelEl = doc.createElement('label');
  const select = doc.createElement('select');
  root.className = 'mazer-field mazer-age__field';
  labelEl.className = 'mazer-field__label';
  labelEl.htmlFor = id;
  labelEl.textContent = label;
  select.className = 'mazer-field__input mazer-age__select';
  select.id = id;
  select.name = id;
  const empty = doc.createElement('option');
  empty.value = '';
  empty.textContent = placeholder;
  empty.selected = true;
  select.append(empty);
  for (const option of options) {
    const el = doc.createElement('option');
    el.value = option.value;
    el.textContent = option.text;
    select.append(el);
  }
  select.addEventListener('change', onChange);
  root.append(labelEl, select);
  return { root, select };
};

export const mountAgeGate = (options: AgeGateMountOptions): AgeGateMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const now = options.now ?? (() => new Date());
  const copy = LEGACY_AGE_GATE_COPY;
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  let closed = false;
  let saving = false;

  const scrim = doc.createElement('div');
  scrim.className = `${FEEDBACK_SCRIM_CLASS} mazer-age-scrim`;
  scrim.dataset.mazerComponent = 'AgeGateScrim';
  applyFeedbackTheme(scrim, options.theme ?? 'default');

  const close = (reason: AgeGateCloseReason): void => {
    if (closed) return;
    closed = true;
    removePolishSheet(scrim);
    try {
      previousFocus?.focus({ preventScroll: true });
    } catch {
      // The element may be gone; the game keeps working without a restored focus.
    }
    options.onClose(reason);
  };

  const root = doc.createElement('section');
  root.className = 'mazer-age';
  root.dataset.mazerComponent = 'AgeGate';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'mazer-age-title');
  root.tabIndex = -1;

  const title = doc.createElement('h2');
  title.id = 'mazer-age-title';
  title.className = 'mazer-sheet-title mazer-age__title';
  title.textContent = copy.title;
  const rule = doc.createElement('p');
  rule.className = 'mazer-age__rule';
  rule.textContent = copy.rule;

  const form = doc.createElement('div');
  form.className = 'mazer-age__form';
  const question = doc.createElement('p');
  question.className = 'mazer-age__question';
  question.textContent = copy.question;

  const monthPick = buildSelect(
    doc, 'mazer-age-month', copy.monthLabel, copy.monthPlaceholder,
    LEGACY_AGE_GATE_MONTHS.map((text, index) => ({ text, value: String(index + 1) })),
    () => sync()
  );
  const yearPick = buildSelect(
    doc, 'mazer-age-year', copy.yearLabel, copy.yearPlaceholder,
    listLegacyAgeGateYears(now()).map((year) => ({ text: String(year), value: String(year) })),
    () => sync()
  );
  const fields = doc.createElement('div');
  fields.className = 'mazer-age__fields';
  fields.append(monthPick.root, yearPick.root);

  const keeps = doc.createElement('p');
  keeps.className = 'mazer-age__keeps';
  keeps.textContent = copy.keepsOnly;
  const noticeSlot = doc.createElement('div');
  noticeSlot.className = 'mazer-age__notice';
  noticeSlot.hidden = true;

  const confirmButton = createMazerButton({ label: copy.confirm, tone: 'primary', className: 'mazer-age__confirm', onPress: () => { void onContinue(); } }, doc);
  const laterButton = createMazerButton({ label: copy.later, tone: 'quiet', className: 'mazer-age__later', onPress: () => { if (!saving) close('later'); } }, doc);
  const actions = doc.createElement('div');
  actions.className = 'mazer-age__actions';
  actions.append(confirmButton, laterButton);
  form.append(question, fields, keeps, noticeSlot, actions);

  const under = doc.createElement('div');
  under.className = 'mazer-age__under';
  under.hidden = true;
  const underTitle = doc.createElement('h2');
  underTitle.className = 'mazer-sheet-title mazer-age__title';
  underTitle.textContent = copy.underTitle;
  const underBody = doc.createElement('p');
  underBody.className = 'mazer-age__rule';
  underBody.textContent = copy.underBody;
  const underClose = createMazerButton({ label: copy.underClose, tone: 'primary', className: 'mazer-age__confirm', onPress: () => close('under') }, doc);
  under.append(underTitle, underBody, underClose);

  const answered = (): { month: number | null; year: number | null } => ({
    month: monthPick.select.value === '' ? null : Number(monthPick.select.value),
    year: yearPick.select.value === '' ? null : Number(yearPick.select.value)
  });

  const setNotice = (message: string | null): void => {
    noticeSlot.replaceChildren();
    noticeSlot.hidden = message === null;
    if (message !== null) noticeSlot.append(createStatusBanner({ message, tone: 'info', className: 'mazer-age__banner' }, doc));
  };

  function sync(): void {
    const complete = resolveLegacyAgeGateDecision(answered(), now()) !== 'incomplete';
    const disabled = !complete || saving;
    confirmButton.disabled = disabled;
    confirmButton.setAttribute('aria-disabled', String(disabled));
    monthPick.select.disabled = saving;
    yearPick.select.disabled = saving;
    confirmButton.textContent = saving ? copy.saving : copy.confirm;
  }

  async function onContinue(): Promise<void> {
    if (saving || closed) return;
    const decision = resolveLegacyAgeGateDecision(answered(), now());
    if (decision === 'incomplete') return;
    if (decision === 'under-minimum') {
      // Nothing is sent or stored. The date answered is dropped with the selects.
      setNotice(null);
      form.hidden = true;
      title.hidden = true;
      rule.hidden = true;
      under.hidden = false;
      underClose.focus({ preventScroll: true });
      return;
    }
    saving = true;
    setNotice(null);
    sync();
    let result: LegacyAgeConfirmResult;
    try {
      result = await options.confirm();
    } catch {
      result = 'failed';
    }
    saving = false;
    if (closed) return;
    if (result === 'failed') {
      setNotice(copy.saveFailed);
      sync();
      return;
    }
    close(result === 'confirmed' ? 'confirmed' : 'unavailable');
  }

  installFeedbackKeyIsolation(scrim, {
    onEscape: () => { if (!saving) close(under.hidden ? 'later' : 'under'); },
    onTab: (event) => trapTabInside(root, event, FOCUSABLE, doc)
  });

  root.append(title, rule, form, under);
  scrim.append(root);
  host.append(scrim);
  sync();
  root.focus({ preventScroll: true });

  return { close: () => close('later'), isClosed: () => closed, root, scrim };
};
