/**
 * Puts a picture together from its description. The screen and the file use the
 * same steps: adjust the pixels, lay them on a canvas as the frame says, and
 * draw the marks on them. They only differ in how many pixels they start from.
 */
import type { Point, Rect } from '../../canvas/geometry';
import { NEUTRAL, sameAdjust, type Adjust } from './adjust';
import { drawMark, type Pictures } from './draw';
import { resultSize, type Edit, type FileType } from './edit';
import { clamp, cropOf, fromTurned, matrixOf, type Frame, type Size } from './frame';
import type { Mark } from './marks';
import { canvasOf, contextOf, holds, shrunk } from './surface';
import type { Toner } from './toner';

/** The pixels of a part of the picture, at any size. */
export interface Layer {
  canvas: HTMLCanvasElement;
  /** Which part it is, on the picture. */
  part: Rect;
}

/** How far around a pixel the sharpness looks, in pixels of the picture. */
export function radiusOf({ w, h }: Size): number {
  return Math.max(1, Math.round(Math.max(w, h) / 2400));
}

/** A layer with its light and colour adjusted. */
export function toned(toner: Toner, layer: Layer, size: Size, adjust: Adjust): Layer {
  if (sameAdjust(adjust, NEUTRAL)) return layer;
  const density = layer.canvas.width / layer.part.w;
  return { ...layer, canvas: toner.tone(layer.canvas, adjust, radiusOf(size) * density) };
}

export interface Scene {
  size: Size;
  frame: Frame;
  marks: readonly Mark[];
  pictures: Pictures;
}

/** Draws a layer and the marks on it, with the middle of the picture at `origin`. */
export function compose(
  context: CanvasRenderingContext2D,
  { canvas, part }: Layer,
  { size, frame, marks, pictures }: Scene,
  kx: number,
  ky: number,
  origin: Point,
): void {
  context.save();
  context.setTransform(...matrixOf(size, frame, kx, ky, origin));
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, part.x, part.y, part.w, part.h);
  for (const mark of marks) drawMark(context, mark, frame.mirrored, pictures);
  context.restore();
}

/** The part of the picture that is seen through a turned rectangle, on whole pixels. */
export function partSeen(size: Size, frame: Frame, { x, y, w, h }: Rect, margin = 0): Rect {
  const corners = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ].map((corner) => fromTurned(size, frame, corner));
  const [xs, ys] = [corners.map((corner) => corner.x), corners.map((corner) => corner.y)];
  const left = clamp(Math.floor(Math.min(...xs)) - margin, 0, size.w - 1);
  const top = clamp(Math.floor(Math.min(...ys)) - margin, 0, size.h - 1);
  const right = clamp(Math.ceil(Math.max(...xs)) + margin, left + 1, size.w);
  const bottom = clamp(Math.ceil(Math.max(...ys)) + margin, top + 1, size.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Applies everything to the original. Rejects when there is not enough memory. */
export async function render(
  original: HTMLCanvasElement,
  edit: Edit,
  pictures: Pictures,
  toner: Toner,
): Promise<HTMLCanvasElement> {
  const size = { w: original.width, h: original.height };
  const crop = cropOf(size, edit.frame);
  const result = resultSize(size, edit);
  if (!holds(result)) {
    throw new Error(
      'The browser has too little memory for a picture of this size. Save it smaller.',
    );
  }

  // The pixels right beside the part are mixed in where it is tilted or resized.
  const part = partSeen(size, edit.frame, crop, 2);
  let layer: Layer = { canvas: original, part: { x: 0, y: 0, ...size } };
  if (!sameAdjust(edit.adjust, NEUTRAL)) {
    const canvas = await toner.toneSlowly(original, edit.adjust, radiusOf(size), part);
    layer = { canvas, part };
  }
  if (edit.scale < 0.5) {
    const { canvas } = layer;
    const w = Math.max(1, Math.round(canvas.width * edit.scale));
    const h = Math.max(1, Math.round(canvas.height * edit.scale));
    layer = { ...layer, canvas: shrunk(canvas, w, h) };
  }

  const [kx, ky] = [result.w / crop.w, result.h / crop.h];
  const canvas = canvasOf(result.w, result.h);
  compose(
    contextOf(canvas),
    layer,
    { size, frame: edit.frame, marks: edit.marks, pictures },
    kx,
    ky,
    { x: -crop.x * kx, y: -crop.y * ky },
  );
  return canvas;
}

const QUALITY = 0.92;

export async function encode(canvas: HTMLCanvasElement, type: FileType): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
  if (!blob) throw new Error('The browser could not store the picture. Save it smaller.');
  // Safari cannot write WebP and makes a PNG, which is far too large for a photo.
  return blob.type !== type && type === 'image/webp' ? encode(canvas, 'image/jpeg') : blob;
}
