import { describe, expect, test } from 'vitest';
import {
  COLOUR_BLIND_PROMPT_SETTLE_MS,
  createColourBlindPromptGate,
  type ColourBlindPromptInput
} from '../../src/legacy-runtime/legacyColourBlindPrompt';
import {
  COLOUR_BLIND_PROMPT_ON_LABEL,
  COLOUR_BLIND_PROMPT_SKIP_LABEL
} from '../../src/ui/colourBlind/colourBlindPrompt';

const base: ColourBlindPromptInput = { authResolved: true, signedIn: true, onMainMenu: true, sandbox: false, surfaceIdle: true, nowMs: 0 };
const gate = (state: { lab: boolean; asked: boolean } = { lab: true, asked: false }) => ({
  state,
  gate: createColourBlindPromptGate({ labEnabled: () => state.lab, alreadyAsked: () => state.asked })
});

describe('colour-blind question gate', () => {
  test('waits for the settle time on an idle menu, then offers once', () => {
    const { gate: g } = gate();
    expect(g.poll(base).action).toBe('none');
    expect(g.poll({ ...base, nowMs: COLOUR_BLIND_PROMPT_SETTLE_MS - 1 }).action).toBe('none');
    expect(g.poll({ ...base, nowMs: COLOUR_BLIND_PROMPT_SETTLE_MS }).action).toBe('offer');
    expect(g.poll({ ...base, nowMs: COLOUR_BLIND_PROMPT_SETTLE_MS + 5000 }).action).toBe('none');
  });
  test('never with the lab flag off, as a guest, in the sandbox, before sign-in resolves, or once asked', () => {
    const late = { ...base, nowMs: 60_000 };
    expect(gate({ lab: false, asked: false }).gate.poll(late).action).toBe('none');
    expect(gate().gate.poll({ ...late, signedIn: false }).action).toBe('none');
    expect(gate().gate.poll({ ...late, sandbox: true }).action).toBe('none');
    expect(gate().gate.poll({ ...late, authResolved: false }).action).toBe('none');
    expect(gate({ lab: true, asked: true }).gate.poll(late).action).toBe('none');
  });
  test('a pulled account flag stops it before it shows; leaving the idle menu restarts the wait', () => {
    const { gate: g, state } = gate();
    g.poll(base);
    state.asked = true;
    expect(g.poll({ ...base, nowMs: 60_000 }).action).toBe('none');
    state.asked = false;
    expect(g.poll({ ...base, nowMs: 61_000, surfaceIdle: false }).action).toBe('none');
    expect(g.poll({ ...base, nowMs: 62_000 }).action).toBe('none');
    expect(g.poll({ ...base, nowMs: 62_000 + COLOUR_BLIND_PROMPT_SETTLE_MS }).action).toBe('offer');
  });
  test('after a close without an answer it may offer again; once answered the flag ends it', () => {
    const { gate: g, state } = gate();
    g.poll(base);
    expect(g.poll({ ...base, nowMs: 5000 }).action).toBe('offer');
    g.closed();
    state.asked = true;
    expect(g.poll({ ...base, nowMs: 20_000 }).action).toBe('none');
  });
});

describe('colour-blind question dialog', () => {
  test('is exported with plain two-choice labels', () => {
    expect(COLOUR_BLIND_PROMPT_ON_LABEL).toBe('Turn it on');
    expect(COLOUR_BLIND_PROMPT_SKIP_LABEL).toBe('Not now');
  });
});
