/** How lines hold on to other items, and where they run. */
import type { Point, Rect } from '../canvas/geometry';
import {
  isBox,
  isLine,
  type Bend,
  type BoxKind,
  type Item,
  type Route,
  type ShapeItem,
} from './items';

/** Space between the end of a line and the item it holds on to. */
const GAP = 4;

/** A line's stored form: the box around its ends, and which corners they are. */
export type LineBox = Rect & { flipX: boolean; flipY: boolean };

export interface Ends {
  from: Point;
  to: Point;
}

export function endsOf({ x, y, w, h, flipX, flipY }: LineBox): Ends {
  return {
    from: { x: flipX ? x + w : x, y: flipY ? y + h : y },
    to: { x: flipX ? x : x + w, y: flipY ? y : y + h },
  };
}

export function lineBox({ from, to }: Ends): LineBox {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    // Items without an area count as damaged. This is too little to see.
    w: Math.max(Math.abs(to.x - from.x), 0.1),
    h: Math.max(Math.abs(to.y - from.y), 0.1),
    flipX: to.x < from.x,
    flipY: to.y < from.y,
  };
}

export function centerOf({ x, y, w, h }: Rect): Point {
  return { x: x + w / 2, y: y + h / 2 };
}

/** Something a line can hold on to. */
type Holder = Rect & { shape?: BoxKind };

export function holderOf(item: Item): Holder | null {
  if (item.type === 'stroke' || isLine(item)) return null;
  const { x, y, w, h } = item;
  return isBox(item) ? { x, y, w, h, shape: item.shape } : { x, y, w, h };
}

/** Where a line from the middle of `holder` towards `target` leaves its outline. */
function edge(holder: Holder, target: Point): Point {
  const middle = centerOf(holder);
  const dx = target.x - middle.x;
  const dy = target.y - middle.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return middle;
  const across = Math.abs(dx) / (holder.w / 2);
  const down = Math.abs(dy) / (holder.h / 2);
  const reach =
    holder.shape === 'ellipse'
      ? 1 / Math.hypot(across, down)
      : holder.shape === 'diamond'
        ? 1 / (across + down)
        : 1 / Math.max(across, down);
  // Never past the target, which may lie inside.
  const share = Math.min(1, reach + GAP / length);
  return { x: middle.x + dx * share, y: middle.y + dy * share };
}

/** An elbow leaves in the direction with the most room between its ends. */
function bendBetween(a: Rect, b: Rect): Bend {
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  return gapX >= gapY ? 'across' : 'down';
}

/** The middle of the side of `holder` that faces `other`. */
function side(holder: Holder, other: Rect, bend: Bend): Point {
  const middle = centerOf(holder);
  const target = centerOf(other);
  if (bend === 'across') {
    const right = target.x >= middle.x;
    return { x: right ? holder.x + holder.w + GAP : holder.x - GAP, y: middle.y };
  }
  const below = target.y >= middle.y;
  return { x: middle.x, y: below ? holder.y + holder.h + GAP : holder.y - GAP };
}

/** Moves the ends that hold on to something to where it is now. */
export function attach(
  ends: Ends,
  from: Holder | null,
  to: Holder | null,
  route: Route,
): Ends & { bend: Bend } {
  const asRect = (holder: Holder | null, point: Point): Rect => holder ?? { ...point, w: 0, h: 0 };
  const [a, b] = [asRect(from, ends.from), asRect(to, ends.to)];
  const bend = bendBetween(a, b);
  if (route === 'elbow') {
    return {
      from: from ? side(from, b, bend) : ends.from,
      to: to ? side(to, a, bend) : ends.to,
      bend,
    };
  }
  return {
    bend,
    from: from ? edge(from, centerOf(b)) : ends.from,
    to: to ? edge(to, centerOf(a)) : ends.to,
  };
}

/** A line as it appears now. `holder` finds the items its ends name. */
export function resolveLine(line: ShapeItem, holder: (id: string) => Holder | null): ShapeItem {
  const from = line.from ? holder(line.from) : null;
  const to = line.to ? holder(line.to) : null;
  if (!from && !to) return line;
  const ends = attach(endsOf(line), from, to, line.route);
  return { ...line, ...lineBox(ends), bend: ends.bend };
}

/** The corners a line passes through, relative to its own box. */
export function linePoints(line: LineBox & { route: Route; bend: Bend }): Point[] {
  const { from, to } = endsOf({ ...line, x: 0, y: 0 });
  if (line.route === 'straight') return [from, to];
  if (line.bend === 'across') {
    const x = line.w / 2;
    return [from, { x, y: from.y }, { x, y: to.y }, to];
  }
  const y = line.h / 2;
  return [from, { x: from.x, y }, { x: to.x, y }, to];
}
