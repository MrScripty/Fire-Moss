/** Pure geometry for the board. All values are in board units. */
import { getStroke } from 'perfect-freehand';
import { MIN_SIZE } from '../board/items';

export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  w: number;
  h: number;
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

export function rectBetween(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function contains(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h;
}

/** Whether `inner` lies in `outer` completely. */
export function encloses(outer: Rect, inner: Rect): boolean {
  return contains(outer, inner) && contains(outer, { x: inner.x + inner.w, y: inner.y + inner.h });
}

/** How much of the smaller rectangle lies on the other, from 0 to 1. */
export function coverage(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h, b.w * b.h);
}

export function boundsOf(rects: Iterable<Rect>): Rect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y, w, h } of rects) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  return left === Infinity ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/** Drags one corner by (dx, dy) while the opposite corner stays put. */
export function resize(
  start: Rect,
  corner: Corner,
  dx: number,
  dy: number,
  keepAspect: boolean,
): Rect {
  const west = corner.endsWith('w');
  const north = corner.startsWith('n');
  let w = Math.max(MIN_SIZE, start.w + (west ? -dx : dx));
  let h = Math.max(MIN_SIZE, start.h + (north ? -dy : dy));
  if (keepAspect) {
    const smallest = Math.max(MIN_SIZE / start.w, MIN_SIZE / start.h);
    const scale = Math.max(w / start.w, h / start.h, smallest);
    w = start.w * scale;
    h = start.h * scale;
  }
  return {
    x: west ? start.x + start.w - w : start.x,
    y: north ? start.y + start.h - h : start.y,
    w,
    h,
  };
}

/** x, y, pressure triples: tenths of a unit from `origin`, and 0 to 100. */
export type PackedPoints = number[];

export function packPoint(x: number, y: number, pressure: number): PackedPoints {
  return [Math.round(x * 10), Math.round(y * 10), Math.round(pressure * 100)];
}

/** Moves board-space points into a box that surrounds the finished stroke. */
export function boxStroke(points: PackedPoints, size: number): Rect & { points: PackedPoints } {
  const pad = size;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i]!;
    const y = points[i + 1]!;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const originX = left - Math.round(pad * 10);
  const originY = top - Math.round(pad * 10);
  const moved = points.map((value, i) =>
    i % 3 === 0 ? value - originX : i % 3 === 1 ? value - originY : value,
  );
  return {
    x: originX / 10,
    y: originY / 10,
    w: (right - left) / 10 + pad * 2,
    h: (bottom - top) / 10 + pad * 2,
    points: moved,
  };
}

/** SVG outline of a freehand stroke, thickened by pressure and speed unless it is to be `even`. */
export function strokePath(points: PackedPoints, size: number, even = false): string {
  const input: [number, number, number][] = [];
  let hasPressure = false;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const pressure = points[i + 2]! / 100;
    if (pressure !== 0.5) hasPressure = true;
    input.push([points[i]! / 10, points[i + 1]! / 10, pressure]);
  }
  const outline = getStroke(input, {
    size,
    thinning: even ? 0 : 0.5,
    smoothing: 0.5,
    streamline: 0.4,
    simulatePressure: !hasPressure,
  });
  const [first, ...rest] = outline;
  if (!first) return '';
  const parts = [`M${round(first[0]!)} ${round(first[1]!)}Q`];
  const loop = [first, ...rest];
  loop.forEach(([x0, y0], i) => {
    const [x1, y1] = loop[(i + 1) % loop.length]!;
    parts.push(`${round(x0!)} ${round(y0!)} ${round((x0! + x1!) / 2)} ${round((y0! + y1!) / 2)} `);
  });
  return `${parts.join('')}Z`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

const ROW_WIDTH = 1200;
const ROW_GAP = 24;

/**
 * Places rectangles one after another in rows. The first stays where it is and
 * the others line up with it.
 */
export function rowLayout(): (rect: Rect) => Point {
  let left = 0;
  let next: Point | null = null;
  let rowHeight = 0;
  return ({ x, y, w, h }) => {
    if (!next) {
      left = x;
      next = { x, y };
    } else if (next.x > left && next.x + w > left + ROW_WIDTH) {
      next = { x: left, y: next.y + rowHeight + ROW_GAP };
      rowHeight = 0;
    }
    const at = next;
    rowHeight = Math.max(rowHeight, h);
    next = { x: at.x + w + ROW_GAP, y: at.y };
    return at;
  };
}
