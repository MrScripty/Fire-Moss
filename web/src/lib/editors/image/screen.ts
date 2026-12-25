/** Draws the picture on the screen, from as many pixels as can be seen and no more. */
import type { Point, Rect } from '../../canvas/geometry';
import { NEUTRAL, sameAdjust, type Adjust } from './adjust';
import type { Pictures } from './draw';
import { cropOf, type Frame, type Size } from './frame';
import type { Mark } from './marks';
import { compose, partSeen, toned, type Layer } from './render';
import type { Source } from './source';
import { canvasOf, contextOf, shrunk } from './surface';
import type { Toner } from './toner';

/** Enough to fill a window. Closer views get their own pixels a moment later. */
const COPY_SIDE = 2048;
/** So few that adjusting them keeps up with a slider without a graphics card. */
const SMALL_COPY_SIDE = 800;

export interface ScreenView {
  width: number;
  height: number;
  /** Screen pixels for each pixel of CSS. */
  density: number;
  scale: number;
  origin: Point;
}

export interface Shown {
  frame: Frame;
  adjust: Adjust;
  marks: readonly Mark[];
  /** Leaves out what is cut off. */
  cropped: boolean;
}

export class PictureScreen {
  #source: Source;
  #size: Size;
  #toner: Toner;
  #pictures: Pictures;
  #copies = new Map<number, Layer>();
  /** The part that is looked at closely. */
  #detail: Layer | null = null;
  /** What the light and colour were when it was made. */
  #settled: Adjust = NEUTRAL;
  #toned = new WeakMap<Layer, { adjust: Adjust; layer: Layer }>();

  constructor(source: Source, toner: Toner, pictures: Pictures) {
    this.#source = source;
    this.#size = { w: source.w, h: source.h };
    this.#toner = toner;
    this.#pictures = pictures;
  }

  #copy(side: number): Layer {
    let copy = this.#copies.get(side);
    if (!copy) {
      const { canvas, w, h } = this.#source;
      const scale = side / Math.max(w, h);
      const small = scale < 1 ? shrunk(canvas, whole(w * scale), whole(h * scale)) : canvas;
      copy = { canvas: small, part: { x: 0, y: 0, w, h } };
      this.#copies.set(side, copy);
    }
    return copy;
  }

  #tone(layer: Layer, adjust: Adjust): Layer {
    const known = this.#toned.get(layer);
    if (known?.adjust === adjust) return known.layer;
    const result = toned(this.#toner, layer, this.#size, adjust);
    this.#toned.set(layer, { adjust, layer: result });
    return result;
  }

  paint(canvas: HTMLCanvasElement, view: ScreenView, shown: Shown): void {
    const { density, scale, origin } = view;
    const [width, height] = [whole(view.width * density), whole(view.height * density)];
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = contextOf(canvas);
    context.clearRect(0, 0, width, height);
    context.save();
    const { frame, adjust, marks, cropped } = shown;
    if (cropped) {
      const { x, y, w, h } = cropOf(this.#size, frame);
      const edge = (from: number, at: number) => Math.round((from + at * scale) * density);
      const [left, top] = [edge(origin.x, x), edge(origin.y, y)];
      context.beginPath();
      context.rect(left, top, edge(origin.x, x + w) - left, edge(origin.y, y + h) - top);
      context.clip();
    }
    const scene = { size: this.#size, frame, marks, pictures: this.#pictures };
    const k = scale * density;
    const at = { x: origin.x * density, y: origin.y * density };
    const draw = (layer: Layer, last: boolean) =>
      compose(
        context,
        this.#tone(layer, adjust),
        { ...scene, marks: last ? scene.marks : [] },
        k,
        k,
        at,
      );

    const slow = this.#slow(adjust);
    // Without a graphics card, it cannot follow a slider.
    const detail = slow && !sameAdjust(adjust, this.#settled) ? null : this.#detail;
    const enough = detail !== null && covers(detail.part, this.#seen(view, shown));
    if (!enough) {
      // Where something shows through, two of them over each other would be seen.
      const alone = detail === null || this.#source.transparent;
      draw(this.#copy(slow ? SMALL_COPY_SIDE : COPY_SIDE), alone);
      if (!alone) draw(detail, true);
    } else draw(detail, true);
    context.restore();
  }

  #slow(adjust: Adjust): boolean {
    return !sameAdjust(adjust, NEUTRAL) && !this.#toner.fast;
  }

  /** The part of the picture that is on the screen. */
  #seen({ width, height, origin, scale }: ScreenView, { frame, cropped }: Shown, margin = 0): Rect {
    let [left, top] = [-origin.x / scale, -origin.y / scale];
    let [right, bottom] = [left + width / scale, top + height / scale];
    if (cropped) {
      const crop = cropOf(this.#size, frame);
      left = Math.max(left, crop.x);
      top = Math.max(top, crop.y);
      right = Math.min(right, crop.x + crop.w);
      bottom = Math.min(bottom, crop.y + crop.h);
    }
    const rect = { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
    return partSeen(this.#size, frame, rect, margin);
  }

  /** Prepares the pixels for the view as it is now. Returns whether that makes a difference. */
  sharpen(view: ScreenView, shown: Shown): boolean {
    const wanted = Math.min(1, view.scale * view.density);
    const { canvas } = this.#copy(this.#slow(shown.adjust) ? SMALL_COPY_SIDE : COPY_SIDE);
    this.#settled = shown.adjust;
    if (wanted <= (canvas.width / this.#size.w) * 1.05) {
      const had = this.#detail !== null;
      this.#detail = null;
      return had;
    }
    const part = this.#seen(view, shown, 2);
    const close = canvasOf(whole(part.w * wanted), whole(part.h * wanted));
    const { x, y, w, h } = part;
    contextOf(close).drawImage(this.#source.canvas, x, y, w, h, 0, 0, close.width, close.height);
    this.#detail = { canvas: close, part };
    return true;
  }
}

const whole = (value: number) => Math.max(1, Math.round(value));

const covers = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;
