/**
 * Everything that is done to a picture, as a description. Nothing touches the
 * pixels before saving, which applies it to the original at full size.
 */
import type { Rect } from '../../canvas/geometry';
import { NEUTRAL, sameAdjust, type Adjust } from './adjust';
import { cropOf, isWhole, WHOLE, type Frame, type Size } from './frame';
import type { Mark } from './marks';

export interface Edit {
  frame: Frame;
  /** Pixels in the result for each pixel of the original. */
  scale: number;
  adjust: Adjust;
  /** The last one is on top. */
  marks: readonly Mark[];
}

export const UNTOUCHED: Edit = { frame: WHOLE, scale: 1, adjust: NEUTRAL, marks: [] };

export function isUntouched({ frame, scale, adjust, marks }: Edit): boolean {
  return isWhole(frame) && scale === 1 && sameAdjust(adjust, NEUTRAL) && marks.length === 0;
}

export function resultSize(size: Size, { frame, scale }: Edit): Size {
  const { w, h } = cropOf(size, frame);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

const LEAST_ON_BOARD = 96;

/**
 * Where the result goes on the board: what is left of the picture stays where it
 * was, at the size it had. Null when the picture kept its shape.
 */
export function placeOnBoard(on: Rect, size: Size, frame: Frame): Rect | null {
  if (isWhole(frame)) return null;
  // Of a picture that was stretched, or lies in a box of another shape.
  const scale = Math.min(on.w / size.w, on.h / size.h);
  const crop = cropOf(size, frame);
  const longest = Math.max(crop.w, crop.h) * scale;
  // A small part of a picture has to be large enough to see and to take hold of.
  const grown = Math.max(1, Math.min(LEAST_ON_BOARD, Math.max(on.w, on.h)) / longest);
  const [w, h] = [crop.w * scale * grown, crop.h * scale * grown];
  return {
    x: on.x + on.w / 2 + (crop.x + crop.w / 2) * scale - w / 2,
    y: on.y + on.h / 2 + (crop.y + crop.h / 2) * scale - h / 2,
    w,
    h,
  };
}

export type FileType = 'image/png' | 'image/jpeg' | 'image/webp';

/** What the result is saved as. Only PNG keeps every pixel, and photos do not need that. */
export function resultType(mime: string, transparent: boolean): FileType {
  if (transparent) return 'image/png';
  if (mime === 'image/webp' || mime === 'image/avif') return 'image/webp';
  return mime === 'image/jpeg' ? mime : 'image/png';
}

const EXTENSIONS: Record<FileType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/** Keeps the name, with another ending only where the kind of file changed. */
export function resultName(name: string, mime: string, type: FileType, copy: boolean): string {
  const dot = name.lastIndexOf('.');
  const [stem, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  const extension = mime === type && ending ? ending : `.${EXTENSIONS[type]}`;
  return `${stem}${copy ? ' (edited)' : ''}${extension}`;
}
