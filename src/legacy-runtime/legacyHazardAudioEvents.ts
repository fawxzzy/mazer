/**
 * Hazard audio events. Named events the hazard layer raises, each mapped to one gentle kind in the existing sound
 * system (legacySoundEffects.ts). Only the Key's collected note is left: the Pulse Gate, Sentry and Hunter sounds
 * (intro, tier pip, gate closing, contact, burnout) were removed on 2026-12-24 with those units. The scene calls
 * `playLegacySoundEffect(resolveHazardAudioSound(event))`, which applies the Sound setting and the per-kind throttle;
 * nothing here touches Web Audio.
 */

import type { LegacySoundEffectKind } from './legacySoundEffects';

export type HazardAudioEvent = 'hazard.shard.collected';

export const HAZARD_AUDIO_EVENTS: Readonly<Record<HazardAudioEvent, LegacySoundEffectKind>> = Object.freeze({
  'hazard.shard.collected': 'shardCollected'
});

export const resolveHazardAudioSound = (event: HazardAudioEvent): LegacySoundEffectKind => HAZARD_AUDIO_EVENTS[event];
