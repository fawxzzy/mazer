/**
 * Tap activation for the canvas buttons (live audit 2026-12-27: a scroll or drag that began on the Menu button, a
 * Menu row or a sheet button fired it). Every canvas button used to act on `pointerdown`, so a finger that landed on a
 * button and then moved (a scroll, a swipe, a pull) had already triggered it before the move was known. A tap is now
 * press AND release on the same button, with the finger never travelling past the slop, and not cancelled.
 *
 *  - The press is remembered per pointer under the button's key, not its object: the scene rebuilds its buttons often
 *    (a rebuilt button keeps its key), so a rebuild between press and release never drops a real tap.
 *  - Travel is the farthest the finger got from the press point (scene pointermove), so a drag that comes back to
 *    its start is still a drag. The release point is checked too: a press that began on a DOM sheet reaches Phaser
 *    through its window listeners, which see no moves.
 *  - A canvas sheet scroll that started (MenuScene's overlay scroll) cancels the tap for that pointer.
 *  - A cancelled touch (`pointer.wasCanceled`, touchcancel) never taps.
 *
 * The state is pure (LegacyTapGesture); bindLegacyTap is the thin Phaser wiring. No Phaser import, so the tests run
 * without a canvas.
 */

/** The touch slop in game px: same 8 px the Settings rows already used for their drag-versus-tap check. */
export const LEGACY_TAP_SLOP_PX = 8;

interface LegacyTapPress {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  far: boolean;
}

export class LegacyTapGesture {
  private readonly presses = new Map<number, LegacyTapPress>();

  constructor(private readonly slopPx: number = LEGACY_TAP_SLOP_PX) {}

  press(pointerId: number, key: string, x: number, y: number): void {
    this.presses.set(pointerId, { far: false, key, x, y });
  }

  /** Any move of the pointer (scene-wide, not just over the button). */
  move(pointerId: number, x: number, y: number): void {
    const press = this.presses.get(pointerId);
    if (press !== undefined && !press.far && Math.hypot(x - press.x, y - press.y) > this.slopPx) {
      press.far = true;
    }
  }

  /** The gesture became something else (a sheet scroll took it): the release never taps. */
  cancel(pointerId: number): void {
    const press = this.presses.get(pointerId);
    if (press !== undefined) {
      press.far = true;
    }
  }

  /** True when this release completes a tap on `key`. The press is consumed either way. */
  release(pointerId: number, key: string, x: number, y: number, cancelled: boolean): boolean {
    const press = this.presses.get(pointerId);
    this.presses.delete(pointerId);
    return press !== undefined
      && !cancelled
      && !press.far
      && press.key === key
      && Math.hypot(x - press.x, y - press.y) <= this.slopPx;
  }

  /** Forget a pointer's press (its release landed on no button, or the pointer left the game). */
  forget(pointerId?: number): void {
    if (pointerId === undefined) {
      this.presses.clear();
    } else {
      this.presses.delete(pointerId);
    }
  }

  isPressed(pointerId: number): boolean {
    return this.presses.has(pointerId);
  }

  /** The key this pointer pressed, or null (scene-level taps read it to know which tap the release completes). */
  pressedKey(pointerId: number): string | null {
    return this.presses.get(pointerId)?.key ?? null;
  }
}

/** The pointer fields the gesture reads (a Phaser.Input.Pointer has them all). */
export interface LegacyTapPointer {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly wasCanceled?: boolean;
}

type LegacyTapListener = (pointer: LegacyTapPointer) => void;

interface LegacyTapEmitter {
  on(event: string, listener: LegacyTapListener): unknown;
}

/** What bindLegacyTap needs from the scene: its input plugin (optional, so test doubles without one still bind). */
export interface LegacyTapScene {
  readonly input?: LegacyTapEmitter | null;
}

const gestures = new WeakMap<object, LegacyTapGesture>();

/**
 * The scene's one gesture tracker, created with its scene-wide listeners on first use: moves count travel, and every
 * release or exit clears the pointer afterwards (a game object's pointerup runs before the scene's, so a button that
 * owns the release has already read it).
 */
export const resolveLegacyTapGesture = (scene: LegacyTapScene): LegacyTapGesture => {
  const existing = gestures.get(scene);
  if (existing !== undefined) {
    return existing;
  }
  const gesture = new LegacyTapGesture();
  gestures.set(scene, gesture);
  const input = scene.input;
  if (input !== undefined && input !== null && typeof input.on === 'function') {
    input.on('pointermove', (pointer) => gesture.move(pointer.id, pointer.x, pointer.y));
    input.on('pointerup', (pointer) => gesture.forget(pointer.id));
    input.on('pointerupoutside', (pointer) => gesture.forget(pointer.id));
    input.on('gameout', () => gesture.forget());
  }
  return gesture;
};

export interface LegacyTapOptions {
  /** Runs on the press (the pressed look); never the action. */
  readonly onPress?: (pointer: LegacyTapPointer) => void;
}

/**
 * Wires a canvas hit zone so `onTap` runs on a real tap only. `key` names the button across rebuilds (its action or
 * label); two buttons on screen at once must not share one.
 */
export const bindLegacyTap = (
  scene: LegacyTapScene,
  target: LegacyTapEmitter,
  key: string,
  onTap: (pointer: LegacyTapPointer) => void,
  options: LegacyTapOptions = {}
): void => {
  const gesture = resolveLegacyTapGesture(scene);
  target.on('pointerdown', (pointer) => {
    gesture.press(pointer.id, key, pointer.x, pointer.y);
    options.onPress?.(pointer);
  });
  target.on('pointerup', (pointer) => {
    if (gesture.release(pointer.id, key, pointer.x, pointer.y, pointer.wasCanceled === true)) {
      onTap(pointer);
    }
  });
};
