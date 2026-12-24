/** The part of the board that is on screen. */
import type { Point, Rect } from './geometry';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;

export interface View extends Point {
  zoom: number;
}

/** Pixels to keep free at the sides of the screen. */
export interface Margins {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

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

  /** Room for the panels around the board. */
  get margins(): Margins {
    const side = Math.min(80, this.width * 0.08);
    return { left: side, right: side, top: 90, bottom: 90 };
  }

  fit(rect: Rect): void {
    Object.assign(this, this.viewOf(rect));
  }

  /** Where the camera has to be to show all of `rect` between the margins. */
  viewOf(rect: Rect, { left, top, right, bottom } = this.margins, largest = 1.5): View {
    const fitting = Math.min(
      (this.width - left - right) / Math.max(rect.w, 1),
      (this.height - top - bottom) / Math.max(rect.h, 1),
      largest,
    );
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fitting));
    const [px, py] = [
      left + (this.width - left - right) / 2,
      top + (this.height - top - bottom) / 2,
    ];
    return {
      x: rect.x + rect.w / 2 - px / zoom,
      y: rect.y + rect.h / 2 - py / zoom,
      zoom,
    };
  }
}
