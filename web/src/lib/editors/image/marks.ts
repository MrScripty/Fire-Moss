/**
 * What is drawn and laid on a picture. All places are on the picture (see
 * frame.ts), so that a mark stays on what it is about when the picture is
 * cropped or turned later.
 */
import { boxStroke, type PackedPoints, type Point } from '../../canvas/geometry';
import { clamp } from './frame';

interface Base {
  id: string;
}

/** Something with four corners. Its angle is in degrees, clockwise. */
export interface Box {
  /** Its middle. */
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
}

export interface StrokeMark extends Base {
  kind: 'pen' | 'highlighter';
  color: string;
  size: number;
  /** As in the drawings on the board, from the top left corner of `box`. */
  points: PackedPoints;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LineMark extends Base {
  kind: 'line' | 'arrow';
  color: string;
  size: number;
  from: Point;
  to: Point;
}

export interface ShapeMark extends Base, Box {
  kind: 'box' | 'ellipse';
  color: string;
  size: number;
}

/** Hides what is under it. */
export interface CoverMark extends Base, Box {
  kind: 'cover';
  color: string;
}

export interface TextMark extends Base, Box {
  kind: 'text';
  color: string;
  /** Of the letters. The width and height of the box follow from it. */
  size: number;
  text: string;
}

export interface PictureMark extends Base, Box {
  kind: 'picture';
  /** Under which its pixels are kept while the editor is open. */
  source: string;
  name: string;
  /** Laid on a mirrored picture, in which it would otherwise be mirrored as well. */
  mirrored: boolean;
  /** From 0 to 1. */
  opacity: number;
}

export type Mark = StrokeMark | LineMark | ShapeMark | CoverMark | TextMark | PictureMark;
export type MarkKind = Mark['kind'];
export type BoxMark = Extract<Mark, Box>;

export const MARK_NAMES: Record<MarkKind, string> = {
  pen: 'Pen line',
  highlighter: 'Highlight',
  line: 'Line',
  arrow: 'Arrow',
  box: 'Box',
  ellipse: 'Ellipse',
  cover: 'Cover',
  text: 'Text',
  picture: 'Picture',
};

export function isBoxMark(mark: Mark): mark is BoxMark {
  return 'angle' in mark;
}

export function isLineMark(mark: Mark): mark is LineMark {
  return mark.kind === 'line' || mark.kind === 'arrow';
}

export function markName(mark: Mark): string {
  if (mark.kind === 'picture') return mark.name;
  if (mark.kind === 'text') return `“${mark.text.replaceAll('\n', ' ').slice(0, 30)}”`;
  return MARK_NAMES[mark.kind];
}

/** `points` as they come from the pointer, in tenths of a pixel and with pressure. */
export function strokeMark(
  id: string,
  kind: StrokeMark['kind'],
  color: string,
  size: number,
  points: PackedPoints,
): StrokeMark {
  return { id, kind, color, size, ...boxStroke(points, size) };
}

/** The same line with another thickness, for which its box needs other margins. */
export function thickened(mark: StrokeMark, size: number): StrokeMark {
  const next = strokeMark(mark.id, mark.kind, mark.color, size, mark.points);
  return { ...next, x: mark.x + next.x, y: mark.y + next.y };
}

export const middleOf = (mark: Mark): Point =>
  isLineMark(mark)
    ? { x: (mark.from.x + mark.to.x) / 2, y: (mark.from.y + mark.to.y) / 2 }
    : isBoxMark(mark)
      ? { x: mark.x, y: mark.y }
      : { x: mark.x + mark.w / 2, y: mark.y + mark.h / 2 };

export function moved<T extends Mark>(mark: T, dx: number, dy: number): T {
  if (isLineMark(mark)) {
    const shift = ({ x, y }: Point) => ({ x: x + dx, y: y + dy });
    return { ...mark, from: shift(mark.from), to: shift(mark.to) };
  }
  return { ...mark, x: mark.x + dx, y: mark.y + dy };
}

/** Turns a direction by an angle in degrees. */
export function spin({ x, y }: Point, angle: number): Point {
  const radians = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** Clockwise from the top left one, before it was turned. */
export const CORNERS = [
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
] as const;

/** The box around a mark. */
export function boxOf(mark: Exclude<Mark, LineMark>): Box {
  if (isBoxMark(mark)) return mark;
  const { w, h } = mark;
  return { ...middleOf(mark), w, h, angle: 0 };
}

export function cornerOf(box: Box, corner: Point): Point {
  const { x, y } = spin({ x: (corner.x * box.w) / 2, y: (corner.y * box.h) / 2 }, box.angle);
  return { x: box.x + x, y: box.y + y };
}

/** Whether these change their shape; the others only get larger or smaller. */
export const isFree = (mark: BoxMark) => mark.kind !== 'text' && mark.kind !== 'picture';

/** Drags a corner to a point, while the opposite one stays. */
export function resized<T extends BoxMark>(
  mark: T,
  corner: Point,
  to: Point,
  least: number,
  keepShape: boolean,
): T {
  const fixed = cornerOf(mark, { x: -corner.x, y: -corner.y });
  const { x, y } = spin({ x: to.x - fixed.x, y: to.y - fixed.y }, -mark.angle);
  let w = Math.max(least, x * corner.x);
  let h = Math.max(least, y * corner.y);
  if (keepShape) {
    const scale = Math.max(w / mark.w, h / mark.h, least / Math.min(mark.w, mark.h));
    w = mark.w * scale;
    h = mark.h * scale;
  }
  return withSize(mark, w, h, fixed, corner);
}

function withSize<T extends BoxMark>(
  mark: T,
  w: number,
  h: number,
  fixed: Point,
  corner: Point,
): T {
  const half = spin({ x: (corner.x * w) / 2, y: (corner.y * h) / 2 }, mark.angle);
  const next = { ...mark, w, h, x: fixed.x + half.x, y: fixed.y + half.y };
  return next.kind === 'text' ? { ...next, size: next.size * (w / mark.w) } : next;
}

/** Makes a mark larger or smaller around its middle. */
export function scaled<T extends Mark>(mark: T, factor: number): T {
  if (isLineMark(mark)) {
    const middle = middleOf(mark);
    const from = (point: Point) => ({
      x: middle.x + (point.x - middle.x) * factor,
      y: middle.y + (point.y - middle.y) * factor,
    });
    return { ...mark, from: from(mark.from), to: from(mark.to) };
  }
  if (!isBoxMark(mark)) return mark;
  return withSize(mark, mark.w * factor, mark.h * factor, middleOf(mark), { x: 0, y: 0 });
}

/** The angle at which the top of something points from its middle to a place. */
export function angleTowards(middle: Point, { x, y }: Point): number {
  return (Math.atan2(y - middle.y, x - middle.x) * 180) / Math.PI + 90;
}

/** Whether a mark is at a point, or at most `near` away from it. */
export function isAt(mark: Mark, point: Point, near: number): boolean {
  if (isLineMark(mark)) return toSegment(point, mark.from, mark.to) <= mark.size / 2 + near;
  if (!isBoxMark(mark)) {
    const [x, y] = [(point.x - mark.x) * 10, (point.y - mark.y) * 10];
    const reach = (mark.size / 2 + near) * 10;
    const { points } = mark;
    let before = { x: points[0]!, y: points[1]! };
    for (let i = 0; i + 2 < points.length; i += 3) {
      const next = { x: points[i]!, y: points[i + 1]! };
      if (toSegment({ x, y }, before, next) <= reach) return true;
      before = next;
    }
    return false;
  }
  const { x, y } = spin({ x: point.x - mark.x, y: point.y - mark.y }, -mark.angle);
  const [w, h] = [mark.w / 2, mark.h / 2];
  if (mark.kind === 'ellipse') {
    const far = Math.hypot(x / w, y / h);
    // Close enough to the edge, measured along the way to the middle.
    return far > 0 && Math.abs(1 - 1 / far) * Math.hypot(x, y) <= mark.size / 2 + near;
  }
  const outside = Math.max(Math.abs(x) - w, Math.abs(y) - h);
  // The middle of an empty box belongs to what is under it.
  return mark.kind === 'box' ? Math.abs(outside) <= mark.size / 2 + near : outside <= near;
}

function toSegment(point: Point, from: Point, to: Point): number {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : ((point.x - from.x) * dx + (point.y - from.y) * dy) / length;
  const at = clamp(along, 0, 1);
  return Math.hypot(point.x - from.x - at * dx, point.y - from.y - at * dy);
}

/** The one on top at a point. */
export function markAt(marks: readonly Mark[], point: Point, near: number): Mark | null {
  return marks.findLast((mark) => isAt(mark, point, near)) ?? null;
}

export function replaced(marks: readonly Mark[], mark: Mark): readonly Mark[] {
  return marks.map((one) => (one.id === mark.id ? mark : one));
}

/** Moves a mark up (1) or down (-1) in the order, in which the last one is on top. */
export function restacked(marks: readonly Mark[], id: string, by: 1 | -1): readonly Mark[] {
  const at = marks.findIndex((mark) => mark.id === id);
  const other = marks[at + by];
  if (at < 0 || !other) return marks;
  return marks.with(at, other).with(at + by, marks[at]!);
}
