/**
 * How a picture is turned, and which part of it is kept.
 *
 * There are two sets of coordinates, both in pixels of the picture. "On the
 * picture" counts from its top left corner, as the file has it. "Turned" counts
 * from its middle, after it was mirrored and turned, which is how it is seen.
 */
import type { Point, Rect } from '../../canvas/geometry';

export interface Size {
  w: number;
  h: number;
}

export interface Frame {
  /** Left and right changed places, before it was turned. */
  mirrored: boolean;
  /** Quarter turns, clockwise. */
  turns: 0 | 1 | 2 | 3;
  /** Degrees on top of that, clockwise, to straighten it. */
  tilt: number;
  /**
   * What someone wants to keep, turned; null for all of it. A tilted picture may
   * have nothing in its corners, so `cropOf` tells what is kept. This stays as it
   * is, so that the crop grows back when the tilt is undone.
   */
  crop: Rect | null;
}

/** a, b, c, d, e, f, as for canvases and in CSS. */
export type Matrix = [number, number, number, number, number, number];

export const MAX_TILT = 45;
/** Crops are not made smaller than this by dragging. */
const MIN_CROP = 16;

export const WHOLE: Frame = { mirrored: false, turns: 0, tilt: 0, crop: null };

export function isWhole({ mirrored, turns, tilt, crop }: Frame): boolean {
  return !mirrored && turns === 0 && tilt === 0 && crop === null;
}

/** The size after the quarter turns, before the tilt. */
export function turnedSize({ w, h }: Size, { turns }: Frame): Size {
  return turns % 2 === 0 ? { w, h } : { w: h, h: w };
}

const QUARTERS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

/** The cosine and sine, exact for quarter turns, so that pixels stay sharp. */
function direction(turns: number, tilt: number): readonly [cos: number, sin: number] {
  if (tilt === 0) return QUARTERS[turns]!;
  const angle = ((turns * 90 + tilt) * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle)];
}

/** Draws the picture enlarged by `kx` and `ky`, with its middle at `origin`. */
export function matrixOf(size: Size, frame: Frame, kx: number, ky: number, origin: Point): Matrix {
  const [cos, sin] = direction(frame.turns, frame.tilt);
  const flip = frame.mirrored ? -1 : 1;
  const [a, b, c, d] = [kx * cos * flip, ky * sin * flip, -kx * sin, ky * cos];
  const [cx, cy] = [size.w / 2, size.h / 2];
  return [a, b, c, d, origin.x - a * cx - c * cy, origin.y - b * cx - d * cy];
}

export function toTurned(size: Size, frame: Frame, { x, y }: Point): Point {
  const [a, b, c, d, e, f] = matrixOf(size, frame, 1, 1, { x: 0, y: 0 });
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

export function fromTurned(size: Size, frame: Frame, { x, y }: Point): Point {
  const [a, b, c, d] = matrixOf(size, frame, 1, 1, { x: 0, y: 0 });
  // The inverse of turning and mirroring is the same matrix on its side.
  return { x: a * x + b * y + size.w / 2, y: c * x + d * y + size.h / 2 };
}

/** The angle on the picture of what is seen at `seen` degrees, and the other way round. */
export function angleOnPicture({ mirrored, turns, tilt }: Frame, seen: number): number {
  const turned = turns * 90 + tilt;
  return inCircle(mirrored ? turned - seen : seen - turned);
}

export function angleSeen({ mirrored, turns, tilt }: Frame, onPicture: number): number {
  const turned = turns * 90 + tilt;
  return inCircle(mirrored ? turned - onPicture : turned + onPicture);
}

/** From -180 up to 180 degrees. */
export function inCircle(degrees: number): number {
  const turn = ((degrees % 360) + 360) % 360;
  return turn >= 180 ? turn - 360 : turn;
}

/** What is kept, which always lies in the picture. */
export function cropOf(size: Size, frame: Frame): Rect {
  const whole = turnedSize(size, frame);
  const wanted = frame.crop ?? { x: -whole.w / 2, y: -whole.h / 2, ...whole };
  const crop = moveInside(size, frame, wanted);
  return frame.tilt === 0 ? onPixels(whole, crop) : crop;
}

/** Edges between two pixels keep every pixel as it was. */
function onPixels(whole: Size, { x, y, w, h }: Rect): Rect {
  const left = Math.round(x + whole.w / 2);
  const top = Math.round(y + whole.h / 2);
  const right = Math.max(left + 1, Math.round(x + w + whole.w / 2));
  const bottom = Math.max(top + 1, Math.round(y + h + whole.h / 2));
  return { x: left - whole.w / 2, y: top - whole.h / 2, w: right - left, h: bottom - top };
}

/** Half of what the picture covers. A tilted edge is blurred, so it is left out. */
function halfOf(size: Size, frame: Frame): Size {
  const { w, h } = turnedSize(size, frame);
  const edge = frame.tilt === 0 ? 0 : Math.min(1, w / 4, h / 4);
  return { w: w / 2 - edge, h: h / 2 - edge };
}

/** Moves a part to where the picture is, and makes it smaller only if it does not fit. */
function moveInside(size: Size, frame: Frame, rect: Rect): Rect {
  const half = halfOf(size, frame);
  const [cos, sin] = direction(0, frame.tilt);
  // The part, as it lies on the picture before the tilt, needs this much room.
  const needs = {
    w: (rect.w * Math.abs(cos) + rect.h * Math.abs(sin)) / 2,
    h: (rect.w * Math.abs(sin) + rect.h * Math.abs(cos)) / 2,
  };
  const scale = Math.min(1, half.w / needs.w, half.h / needs.h);
  const [w, h] = [rect.w * scale, rect.h * scale];
  const middle = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const [roomX, roomY] = [half.w - needs.w * scale, half.h - needs.h * scale];
  const across = clamp(middle.x * cos + middle.y * sin, -roomX, roomX);
  const down = clamp(middle.y * cos - middle.x * sin, -roomY, roomY);
  return { x: across * cos - down * sin - w / 2, y: across * sin + down * cos - h / 2, w, h };
}

/** How many times `step` can be taken from a point in the picture before leaving it. */
function reach(size: Size, frame: Frame, from: Point, step: Point): number {
  const half = halfOf(size, frame);
  const [cos, sin] = direction(0, frame.tilt);
  const along = (at: number, by: number, limit: number) =>
    by === 0 ? Infinity : Math.max(0, (by > 0 ? limit - at : -limit - at) / by);
  return Math.min(
    along(from.x * cos + from.y * sin, step.x * cos + step.y * sin, half.w),
    along(from.y * cos - from.x * sin, step.y * cos - step.x * sin, half.h),
  );
}

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];

/** Moves the crop as a whole. */
export function moveCrop(size: Size, frame: Frame, start: Rect, dx: number, dy: number): Rect {
  return moveInside(size, frame, { ...start, x: start.x + dx, y: start.y + dy });
}

/** Drags an edge or corner. `ratio` is the width divided by the height, or null for any. */
export function resizeCrop(
  size: Size,
  frame: Frame,
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  ratio: number | null,
): Rect {
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  /** What stays: the opposite corner, or the middle of the opposite edge. */
  const fixed = {
    x: start.x + (sx < 0 ? start.w : sx > 0 ? 0 : start.w / 2),
    y: start.y + (sy < 0 ? start.h : sy > 0 ? 0 : start.h / 2),
  };
  const least = Math.min(MIN_CROP, size.w, size.h);
  let w = Math.max(least, start.w + sx * dx);
  let h = Math.max(least, start.h + sy * dy);
  const within = (from: Point, step: Point) => reach(size, frame, from, step);

  if (ratio !== null) {
    if (sx === 0) w = h * ratio;
    else if (sy !== 0) w = Math.max(w, h * ratio);
    w = Math.max(w, least, least * ratio);
    // As many widths as fit, going from what stays to each corner.
    const across = sx === 0 ? [-0.5, 0.5] : [0, sx];
    const down = (sy === 0 ? [-0.5, 0.5] : [0, sy]).map((part) => part / ratio);
    for (const x of across) for (const y of down) w = Math.min(w, within(fixed, { x, y }));
    h = w / ratio;
  } else if (sx !== 0 && sy !== 0) {
    w = Math.min(w, within(fixed, { x: sx, y: 0 }));
    h = Math.min(h, within(fixed, { x: 0, y: sy }));
    const part = Math.min(1, within(fixed, { x: sx * w, y: sy * h }));
    w *= part;
    h *= part;
  } else if (sx !== 0) {
    for (const y of [start.y, start.y + start.h]) {
      w = Math.min(w, within({ x: fixed.x, y }, { x: sx, y: 0 }));
    }
  } else {
    for (const x of [start.x, start.x + start.w]) {
      h = Math.min(h, within({ x, y: fixed.y }, { x: 0, y: sy }));
    }
  }
  return {
    x: sx > 0 ? fixed.x : sx < 0 ? fixed.x - w : fixed.x - w / 2,
    y: sy > 0 ? fixed.y : sy < 0 ? fixed.y - h : fixed.y - h / 2,
    w,
    h,
  };
}

/** Gives the crop another shape of about the same area, around the same place. */
export function shapeCrop(size: Size, frame: Frame, ratio: number): Rect {
  const { x, y, w, h } = cropOf(size, frame);
  const wide = Math.sqrt(w * h * ratio);
  const shaped = { w: wide, h: wide / ratio };
  return moveInside(size, frame, {
    x: x + (w - shaped.w) / 2,
    y: y + (h - shaped.h) / 2,
    ...shaped,
  });
}

/** Turns what is seen by a quarter: 1 is clockwise, -1 the other way. */
export function turn(frame: Frame, by: 1 | -1): Frame {
  const { crop } = frame;
  const turned =
    crop &&
    (by > 0
      ? { x: -crop.y - crop.h, y: crop.x, w: crop.h, h: crop.w }
      : { x: crop.y, y: -crop.x - crop.w, w: crop.h, h: crop.w });
  return { ...frame, turns: ((frame.turns + by + 4) % 4) as Frame['turns'], crop: turned };
}

/** Mirrors what is seen, left to right or top to bottom. */
export function mirror(frame: Frame, way: 'across' | 'down'): Frame {
  const { mirrored, turns, tilt, crop } = frame;
  const half = way === 'down' ? 2 : 0;
  return {
    mirrored: !mirrored,
    turns: ((4 - turns + half) % 4) as Frame['turns'],
    // Without `0 -`, a level picture would get a tilt of minus zero.
    tilt: 0 - tilt,
    crop:
      crop &&
      (way === 'across' ? { ...crop, x: -crop.x - crop.w } : { ...crop, y: -crop.y - crop.h }),
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
