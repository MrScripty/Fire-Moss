/** Canvases to work on, and how large browsers let them be. */
import type { Size } from './frame';

export function canvasOf(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/**
 * Throws when the browser has no memory left for it. `read` is for those whose
 * pixels are read again and again, which the first use of a canvas decides.
 */
export function contextOf(canvas: HTMLCanvasElement, read = false): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: read });
  if (!context) throw new Error('The browser has too little memory for a picture of this size');
  context.imageSmoothingQuality = 'high';
  return context;
}

/** Every browser can do this much: 4096 by 4096, which is the limit of older iPhones. */
const ALWAYS = 4096 * 4096;
/** Three surfaces of this size take 600 MB, which is as far as this should go. */
export const MOST_PIXELS = 50_000_000;
/** What WebP files can hold, one less than what most browsers can. */
export const MOST_SIDE = 16_383;

/** Whether a canvas of this size works. Too large a one is blank in some browsers, without an error. */
export function holds({ w, h }: Size): boolean {
  if (w > MOST_SIDE || h > MOST_SIDE || w * h > MOST_PIXELS) return false;
  if (w * h <= ALWAYS && w <= 4096 * 2 && h <= 4096 * 2) return true;
  const canvas = canvasOf(w, h);
  try {
    const context = canvas.getContext('2d');
    context?.fillRect(w - 1, h - 1, 1, 1);
    return context?.getImageData(w - 1, h - 1, 1, 1).data[3] === 255;
  } catch {
    // Said by some browsers when there is not enough memory.
    return false;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** The size itself, or the largest of the same shape that works. */
export function largest(size: Size): Size {
  const most = Math.min(1, MOST_SIDE / Math.max(size.w, size.h));
  let scale = Math.min(most, Math.sqrt(MOST_PIXELS / (size.w * size.h)));
  for (;;) {
    const smaller = {
      w: Math.max(1, Math.floor(size.w * scale)),
      h: Math.max(1, Math.floor(size.h * scale)),
    };
    if (scale === 1 ? holds(size) : holds(smaller)) return scale === 1 ? size : smaller;
    scale *= 0.8;
  }
}

/** Makes something smaller in steps, as a single large one leaves pixels out. */
export function shrunk(from: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  let current = from;
  for (;;) {
    const next = canvasOf(
      Math.max(w, Math.ceil(current.width / 2)),
      Math.max(h, Math.ceil(current.height / 2)),
    );
    contextOf(next).drawImage(current, 0, 0, next.width, next.height);
    current = next;
    if (next.width === w && next.height === h) return next;
  }
}
