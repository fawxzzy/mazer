import {
  copyLegacySettings,
  type LegacySettings
} from './legacyDefaults';
import {
  reducedMotionChoiceToSettings,
  resolveNextReducedMotionChoice,
  resolveReducedMotion,
  resolveReducedMotionChoice
} from '../render/reducedMotion';

export type LegacyOverlayToggleFieldId =
  | 'hapticsEnabled'
  | 'soundEnabled'
  | 'toggleReducedMotion'
  | 'controlMode';
export type LegacyOverlayToggleStateText = 'On' | 'Off' | 'Arrows' | 'Stick' | 'System';

export interface LegacyOverlayToggleFieldApplyResult {
  settings: LegacySettings;
  affectsBackdrop: boolean;
  affectsBoardStatic: boolean;
  affectsBoardDynamic: boolean;
  switchIsOn: boolean;
  stateText: LegacyOverlayToggleStateText | null;
}

export interface LegacyOverlayToggleDisplayState {
  switchIsOn: boolean;
  stateText: LegacyOverlayToggleStateText | null;
}

export const resolveLegacyOverlayToggleStateText = (
  fieldId: LegacyOverlayToggleFieldId,
  value: boolean
): LegacyOverlayToggleStateText | null => {
  switch (fieldId) {
    case 'hapticsEnabled':
    case 'soundEnabled':
      return value ? 'On' : 'Off';
    case 'toggleReducedMotion':
      return value ? 'On' : 'System';
    case 'controlMode':
      return value ? 'Stick' : 'Arrows';
    default:
      return fieldId satisfies never;
  }
};

/**
 * `systemPrefersReduced` is the device's prefers-reduced-motion value. It only matters for Reduce Motion, whose switch
 * shows the EFFECTIVE state (System follows the device; On / Off override it). Default false = a device with no
 * preference, where the switch is exactly the old System / On toggle.
 */
export const resolveLegacyOverlayToggleSwitchIsOn = (
  fieldId: LegacyOverlayToggleFieldId,
  settings: LegacySettings,
  systemPrefersReduced = false
): boolean => {
  switch (fieldId) {
    case 'hapticsEnabled':
      return settings.hapticsEnabled;
    case 'soundEnabled':
      return settings.soundEnabled;
    case 'toggleReducedMotion':
      return resolveReducedMotion(systemPrefersReduced, settings.toggleReducedMotion, settings.reducedMotionOff);
    case 'controlMode':
      return settings.controlMode === 'stick';
    default:
      return fieldId satisfies never;
  }
};

/** Reduce Motion's state word follows the CHOICE (System / On / Off), not the switch position. */
const resolveReducedMotionStateText = (settings: LegacySettings): LegacyOverlayToggleStateText => {
  const choice = resolveReducedMotionChoice(settings.toggleReducedMotion, settings.reducedMotionOff);
  return choice === 'on' ? 'On' : choice === 'off' ? 'Off' : 'System';
};

export const resolveLegacyOverlayToggleDisplayState = (
  fieldId: LegacyOverlayToggleFieldId,
  settings: LegacySettings,
  systemPrefersReduced = false
): LegacyOverlayToggleDisplayState => {
  const switchIsOn = resolveLegacyOverlayToggleSwitchIsOn(fieldId, settings, systemPrefersReduced);

  return {
    switchIsOn,
    stateText: fieldId === 'toggleReducedMotion'
      ? resolveReducedMotionStateText(settings)
      : resolveLegacyOverlayToggleStateText(fieldId, switchIsOn)
  };
};

export const applyLegacyOverlayToggleField = (
  settings: LegacySettings,
  fieldId: LegacyOverlayToggleFieldId,
  systemPrefersReduced = false
): LegacyOverlayToggleFieldApplyResult => {
  const nextSettings = copyLegacySettings(settings);

  switch (fieldId) {
    case 'hapticsEnabled': {
      nextSettings.hapticsEnabled = !nextSettings.hapticsEnabled;
      const hapticsDisplayState = resolveLegacyOverlayToggleDisplayState(fieldId, nextSettings);
      return {
        settings: nextSettings,
        affectsBackdrop: false,
        affectsBoardStatic: false,
        affectsBoardDynamic: false,
        switchIsOn: hapticsDisplayState.switchIsOn,
        stateText: hapticsDisplayState.stateText
      };
    }
    case 'soundEnabled': {
      nextSettings.soundEnabled = !nextSettings.soundEnabled;
      const soundDisplayState = resolveLegacyOverlayToggleDisplayState(fieldId, nextSettings);
      return {
        settings: nextSettings,
        affectsBackdrop: false,
        affectsBoardStatic: false,
        affectsBoardDynamic: false,
        switchIsOn: soundDisplayState.switchIsOn,
        stateText: soundDisplayState.stateText
      };
    }
    case 'toggleReducedMotion': {
      // One tap flips the effective state; back to System when that matches the device (resolveNextReducedMotionChoice).
      Object.assign(nextSettings, reducedMotionChoiceToSettings(resolveNextReducedMotionChoice(
        systemPrefersReduced,
        resolveReducedMotionChoice(nextSettings.toggleReducedMotion, nextSettings.reducedMotionOff)
      )));
      const reducedMotionDisplayState = resolveLegacyOverlayToggleDisplayState(fieldId, nextSettings, systemPrefersReduced);
      return {
        settings: nextSettings,
        affectsBackdrop: true,
        affectsBoardStatic: false,
        affectsBoardDynamic: true,
        switchIsOn: reducedMotionDisplayState.switchIsOn,
        stateText: reducedMotionDisplayState.stateText
      };
    }
    case 'controlMode': {
      nextSettings.controlMode = nextSettings.controlMode === 'stick' ? 'arrows' : 'stick';
      const controlModeDisplayState = resolveLegacyOverlayToggleDisplayState(fieldId, nextSettings);
      return {
        settings: nextSettings,
        affectsBackdrop: false,
        affectsBoardStatic: false,
        affectsBoardDynamic: true,
        switchIsOn: controlModeDisplayState.switchIsOn,
        stateText: controlModeDisplayState.stateText
      };
    }
    default:
      return fieldId satisfies never;
  }
};
