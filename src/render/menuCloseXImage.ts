import type Phaser from 'phaser';
import { createMenuCloseXPainter, resolveMenuCloseXMetrics, type MenuCloseXPainter } from './menuCloseX';

/**
 * The opened drop-down's X (Zac 2027-01-01): the SAME painter the mode selector's Back X uses (menuCloseX.ts), drawn on a
 * Phaser canvas texture and shown as one Image over the toggle. Nothing about the look is decided here; this file only hosts
 * the painter in the scene (texture, position, fade, clock).
 *
 * Cost: while the X is hidden nothing is painted and the Image is invisible; while shown it repaints each frame (the rainbow
 * moves), one 40 px canvas, like the selector's own label canvases. A scene without canvas textures (a test fake) gets an
 * Image with no texture and never paints.
 */
let instanceCounter = 0;

/** How much of the close X shows for a menu open progress 0..1: none until the menu is half open, whole at full (smoothstep). */
export const resolveMenuCloseXFade = (openProgress: number): number => {
  const t = Math.max(0, Math.min(1, (openProgress - 0.5) / 0.5));
  return t * t * (3 - (2 * t));
};

/** Backing scale of the texture: the device pixel ratio, whole, between 1 and 3. */
export const resolveMenuCloseXBackingScale = (devicePixelRatio: number): number => (
  Math.max(1, Math.min(3, Math.ceil(Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1)))
);

export class MenuCloseXImage {
  private readonly key = `mazer-menu-close-x-${++instanceCounter}`;
  private readonly image: Phaser.GameObjects.Image;
  private readonly painter: MenuCloseXPainter = createMenuCloseXPainter();
  private texture: Phaser.Textures.CanvasTexture | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private readonly scale: number;
  private size = '';

  constructor(private readonly scene: Phaser.Scene, depth: number) {
    this.scale = resolveMenuCloseXBackingScale(typeof window === 'undefined' ? 1 : window.devicePixelRatio);
    this.image = scene.add.image(0, 0, '__DEFAULT').setOrigin(0.5, 0.5).setDepth(depth).setVisible(false);
  }

  /**
   * Places the X on a button frame centred at (centerX, centerY), `frame` css px square, at `alpha` (0 = hidden, no paint),
   * with the rainbow clock at `nowMs` (the real clock, not the held sim time: the hue keeps moving while the menu is open).
   */
  update(centerX: number, centerY: number, frame: number, alpha: number, nowMs: number): void {
    if (alpha <= 0.01) {
      this.image.setVisible(false);
      return;
    }
    const metrics = resolveMenuCloseXMetrics(frame, frame);
    const textures = this.scene.textures as Partial<Phaser.Textures.TextureManager> | undefined;
    const size = `${metrics.cssWidth}x${metrics.cssHeight}`;
    if (this.texture === null || this.size !== size) {
      if (textures?.exists?.(this.key) === true) {
        textures.remove?.(this.key);
      }
      const created = textures?.createCanvas?.(
        this.key,
        Math.max(1, Math.round(metrics.cssWidth * this.scale)),
        Math.max(1, Math.round(metrics.cssHeight * this.scale))
      ) ?? null;
      this.texture = created as Phaser.Textures.CanvasTexture | null;
      this.context = (created?.getContext?.() as CanvasRenderingContext2D | undefined) ?? null;
      this.size = size;
      if (this.texture !== null) {
        this.image.setTexture(this.key);
      }
    }
    if (this.texture === null || this.context === null) {
      this.image.setVisible(false);
      return;
    }
    this.painter.paint(this.context, frame, frame, nowMs, this.scale);
    this.texture.refresh();
    this.image
      .setPosition(Math.round(centerX), Math.round(centerY))
      .setDisplaySize(metrics.cssWidth, metrics.cssHeight)
      .setAlpha(Math.min(1, alpha))
      .setVisible(true);
  }

  destroy(): void {
    this.image.destroy();
    const textures = this.scene.textures as Partial<Phaser.Textures.TextureManager> | undefined;
    if (this.texture !== null && textures?.exists?.(this.key) === true) {
      textures.remove?.(this.key);
    }
    this.texture = null;
    this.context = null;
  }
}
