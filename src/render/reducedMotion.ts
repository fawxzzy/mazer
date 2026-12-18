/**
 * One definition of "reduced motion" for presentation (MAZER-MOTION-004).
 *
 * The player's Settings > Reduce Motion choice has three values, saved with the account's game settings
 * (the profile `settings` JSON, like Sound and Haptics; never a device-wide key):
 *   - "System" (default, nothing chosen): follow the device (`prefers-reduced-motion: reduce`).
 *   - "On": reduced motion, whatever the device says.
 *   - "Off": full motion, even on a device that asks for reduced motion (2026-12-18 quality-of-life list).
 * The Settings row stays one switch that shows the EFFECTIVE state. A tap flips the effective state; when the
 * new state matches the device the choice goes back to "System", otherwise it becomes "On" or "Off"
 * (resolveNextReducedMotionChoice). On a device with no preference this is exactly the old System / On switch.
 *
 * Every presentation surface reads the one effective value: the scene through prefersLegacyReducedMotion(), the
 * DOM layers through the `data-mazer-motion` root attribute (src/render/reducedMotionDom.ts). Only the pre-boot
 * splash in index.html still reads the device media query, because it paints before any account is known.
 *
 * OWNER RULE (Zac, 2026-11-12): reduced motion stops MOVEMENT and PULSING, never colour. Colours keep
 * shifting over time.
 *
 * Keeps running (time-driven colour only):
 *   - the trail hue drift, and the edge-marker border and bleed-dock glow that sample the trail colour
 *   - the title, START / Login and level-number rainbow
 * Stops (held still; input cadence, glide speed, turns, collisions and every persisted setting are untouched):
 *   - the trail's travelling shine / sheen band and its swell and width breathing
 *   - the find-me ping, the idle player-marker breath, goal/start marker pulses
 *   - the blinking header and HUD icons (settings cog, leaderboard, account; held fully lit)
 *   - the bleed-dock glow's travelling band (held at its peak, colour still shifting)
 *   - backdrop star drift and twinkle, sparkles, the AI option-tile pulse, loading pulses
 *   - the Halo ring controller's fade in/out and its nub glow (MAZER-CTRL-006; the lit direction still shows at once)
 *   - the TAP TO PLAY breath, glow swell and light sweep (MAZER-UI-094; the label is drawn exactly as before)
 *   - the intro/outro reveal, which becomes a short crossfade
 *   - the Start hand-off, overlay open/close and boot splash fade (MAZER-MOTION-002): one 200 ms crossfade, no outward drift;
 *     the loading pulse (splash dot, in-game "Signing you in" diamond) is held lit
 * Anything not listed above is not gated.
 */

/** `setting-off`: the device asks for reduced motion and the player chose full motion (Off). */
export type ReducedMotionSource = 'system' | 'setting' | 'system+setting' | 'setting-off' | 'none';

/** The player's choice. Stored as two booleans (`toggleReducedMotion` = On, `reducedMotionOff` = Off; On wins). */
export type ReducedMotionChoice = 'system' | 'on' | 'off';

export const resolveReducedMotionChoice = (settingOn: boolean, settingOff = false): ReducedMotionChoice => {
  if (settingOn) {
    return 'on';
  }
  return settingOff ? 'off' : 'system';
};

export const resolveReducedMotion = (
  systemPrefersReduced: boolean,
  settingOn: boolean,
  settingOff = false
): boolean => {
  const choice = resolveReducedMotionChoice(settingOn, settingOff);
  return choice === 'system' ? systemPrefersReduced : choice === 'on';
};

export const resolveReducedMotionSource = (
  systemPrefersReduced: boolean,
  settingOn: boolean,
  settingOff = false
): ReducedMotionSource => {
  const choice = resolveReducedMotionChoice(settingOn, settingOff);
  if (choice === 'on') {
    return systemPrefersReduced ? 'system+setting' : 'setting';
  }
  if (systemPrefersReduced) {
    return choice === 'off' ? 'setting-off' : 'system';
  }
  return 'none';
};

/**
 * What one tap on the Settings row picks: the opposite of the effective state; "System" when that matches the device.
 * Device without a preference: System -> On -> System (today's switch). Device asking for reduced motion:
 * System (reduced) -> Off (full motion) -> System.
 */
export const resolveNextReducedMotionChoice = (
  systemPrefersReduced: boolean,
  current: ReducedMotionChoice
): ReducedMotionChoice => {
  const effective = current === 'system' ? systemPrefersReduced : current === 'on';
  const next = !effective;
  if (next === systemPrefersReduced) {
    return 'system';
  }
  return next ? 'on' : 'off';
};

/** The two stored booleans for a choice. */
export const reducedMotionChoiceToSettings = (
  choice: ReducedMotionChoice
): { toggleReducedMotion: boolean; reducedMotionOff: boolean } => ({
  reducedMotionOff: choice === 'off',
  toggleReducedMotion: choice === 'on'
});

/** The blink pulse (0..1) every header/HUD icon shares; reduced motion holds it at fully lit. */
export const REDUCED_MOTION_BLINK_PHASE = 1;

export const resolveMenuBlinkPhase = (timeMs: number, periodMs: number, reducedMotion: boolean): number => (
  reducedMotion ? REDUCED_MOTION_BLINK_PHASE : (Math.sin((timeMs / periodMs) * Math.PI * 2) + 1) / 2
);

/**
 * What the trail animates. Two independent gates, so reduced motion can stop movement without stopping colour:
 *   - `shineVisible`: the travelling shine / sheen band, the swell and the width breathing (MOVEMENT).
 *     On whenever reduced motion is off.
 *   - `colourDrifts`: the hue sweep that follows the colour clock (COLOUR). Always on, reduced motion or not.
 *
 * Retired Display switches (MAZER-UI-026). Settings used to carry three more rows, Trail Fade, Trail Shine and
 * Animated Background. Reduce Motion now decides all three; there is no independent switch and a value stored
 * by an older build is ignored (see RETIRED_GAME_TOGGLE_KEYS). The mapping, exactly as the app behaves:
 *   - Trail Shine (was default On): the shine band and its breathing follow Reduce Motion (`shineVisible`);
 *     the colour drift stays on in both states, as the Reduce Motion rule above already said.
 *   - Animated Background (was default Animated): drift and twinkle follow Reduce Motion
 *     (`resolveBackdropMotion`); Reduce Motion is the old "Still", and the colours keep shifting.
 *   - Trail Fade (was default Off): the whole route stays drawn at one even brightness in BOTH states
 *     (`TRAIL_TAIL_FADE`). It never was a motion effect: ON cut the route down to the last few tiles, which hides
 *     where you have been, so it is not tied to Reduce Motion. This keeps what every player sees today.
 */
export interface TrailMotionPlan {
  readonly shineVisible: boolean;
  readonly colourDrifts: boolean;
}

export const resolveTrailMotionPlan = (reducedMotion: boolean): TrailMotionPlan => ({
  shineVisible: !reducedMotion,
  colourDrifts: true
});

/** Whether the backdrop stars drift and twinkle. Reduce Motion holds them still (colour keeps shifting). */
export const resolveBackdropMotion = (reducedMotion: boolean): boolean => !reducedMotion;

/** Trail Fade retired: the trail is never cut to a short fading tail. See "Retired Display switches" above. */
export const TRAIL_TAIL_FADE = false;

/** Time fed to the trail's hue sweep: the colour clock while the colour drifts, otherwise one fixed phase (0). */
export const resolveTrailColourTimeMs = (colourClockMs: number, plan: TrailMotionPlan): number => (
  plan.colourDrifts ? colourClockMs : 0
);

/** The bleed-dock glow band's loop position under reduced motion: the peak of its envelope, so it holds still, lit. */
export const REDUCED_MOTION_BLEED_GLOW_PROGRESS = 0.5;

/** Settings copy: says exactly what the switch stops, and that colours keep moving. Pinned by tests. */
export const REDUCED_MOTION_SETTING_LABEL = 'Reduce motion';
export const REDUCED_MOTION_SETTING_ON_LABEL = 'On';
export const REDUCED_MOTION_SETTING_OFF_LABEL = 'System';
/** State word for the "Off" choice (full motion on a device that asks for reduced motion). */
export const REDUCED_MOTION_SETTING_FORCED_OFF_LABEL = 'Off';

/** The state word the row shows for a choice. */
export const resolveReducedMotionStateLabel = (choice: ReducedMotionChoice): string => {
  if (choice === 'on') {
    return REDUCED_MOTION_SETTING_ON_LABEL;
  }
  return choice === 'off' ? REDUCED_MOTION_SETTING_FORCED_OFF_LABEL : REDUCED_MOTION_SETTING_OFF_LABEL;
};
export const REDUCED_MOTION_SETTING_NOTE =
  'Stops movement and pulsing: trail shine, blinking icons, background, sparkles. '
  + 'Colours keep shifting. Gameplay is unchanged. System follows your device.';
