/** The part of the board that is on screen. */
import type { Point, Rect } from './geometry';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;

export class Camera {
  /** Board position of the viewport's top left corner. */
  x = $state(0);
  y = $state(0);
  zoom = $state(1);
  /** Viewport size in CSS pixels, kept current by the stage. */
  width = $state(1);
  height = $state(1);

  get center(): Point {
    return { x: this.x + this.width / this.zoom / 2, y: this.y + this.height / this.zoom / 2 };
  }

  get visible(): Rect {
    return { x: this.x, y: this.y, w: this.width / this.zoom, h: this.height / this.zoom };
  }

  /** Converts viewport pixels to board units. */
  toBoard(px: number, py: number): Point {
    return { x: this.x + px / this.zoom, y: this.y + py / this.zoom };
  }

  pan(dx: number, dy: number): void {
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
  }

  /** Zooms while the board point under (px, py) stays where it is. */
  zoomBy(factor: number, px = this.width / 2, py = this.height / 2): void {
    const anchor = this.toBoard(px, py);
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    this.x = anchor.x - px / this.zoom;
    this.y = anchor.y - py / this.zoom;
  }

  centerOn(point: Point, zoom = this.zoom): void {
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.x = point.x - this.width / this.zoom / 2;
    this.y = point.y - this.height / this.zoom / 2;
  }

  fit(rect: Rect): void {
    // Leaves room for the panels around the board.
    const marginX = Math.min(80, this.width * 0.08);
    const marginY = 90;
    const zoom = Math.min(
      (this.width - marginX * 2) / Math.max(rect.w, 1),
      (this.height - marginY * 2) / Math.max(rect.h, 1),
      1.5,
    );
    this.centerOn({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, zoom);
  }
}
