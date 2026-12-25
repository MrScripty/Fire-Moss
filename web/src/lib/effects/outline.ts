/** Where the edge or the line of an item runs, in the units of the item. */
import { isLine, type Item } from '../board/items';
import type { Point } from '../canvas/geometry';

/** Of --radius in app.css. */
const CARD_RADIUS = 12;

/** Points on the edge of a box with round corners. */
export function aroundBox(w: number, h: number, count: number, radius = 0): Point[] {
  const round = Math.min(radius, w / 2, h / 2);
  return Array.from({ length: count }, (_, index) => {
    const point = onBox(w, h, (index / count) * (w + h) * 2);
    // The middle of the circle that rounds the corner, if this is in one.
    const x = Math.min(w - round, Math.max(round, point.x));
    const y = Math.min(h - round, Math.max(round, point.y));
    const away = Math.hypot(point.x - x, point.y - y);
    if (point.x === x || point.y === y || away <= round) return point;
    return { x: x + ((point.x - x) * round) / away, y: y + ((point.y - y) * round) / away };
  });
}

/** The point at a distance along the edge, from the top left corner to the right. */
function onBox(w: number, h: number, at: number): Point {
  if (at < w) return { x: at, y: 0 };
  if (at < w + h) return { x: w, y: at - w };
  if (at < w * 2 + h) return { x: w * 2 + h - at, y: h };
  return { x: 0, y: (w + h) * 2 - at };
}

/** Made of lines, with the board to be seen between them. */
export function isLineWork(item: Item): boolean {
  if (item.type === 'shape') return isLine(item) || item.fill === 'clear';
  return item.type === 'stroke' || item.type === 'area';
}

/** The lines of a drawing, or the edge of anything else. */
export function lineOf(item: Item, element: Element): Point[] {
  if (item.type === 'stroke') {
    const [across, down] = [item.w / item.boxW / 10, item.h / item.boxH / 10];
    const total = Math.floor(item.points.length / 3);
    const count = Math.min(total, 72);
    return Array.from({ length: count }, (_, index) => {
      const at = Math.floor((index * (total - 1)) / Math.max(1, count - 1)) * 3;
      return { x: item.points[at]! * across, y: item.points[at + 1]! * down };
    });
  }
  return traced(element, 64) ?? aroundBox(item.w, item.h, 96);
}

export function edgeOf(item: Item, element: Element, count: number): Point[] {
  return traced(element, count) ?? aroundBox(item.w, item.h, count, CARD_RADIUS);
}

/** Follows the outline that a shape is drawn with. */
function traced(element: Element, count: number): Point[] | null {
  const path = element.querySelector<SVGPathElement>('.outline');
  if (!path) return null;
  const length = path.getTotalLength();
  return Array.from({ length: count }, (_, index) => {
    const { x, y } = path.getPointAtLength((index / count) * length);
    return { x, y };
  });
}

export function nearest(points: readonly Point[], { x, y }: Point): Point | undefined {
  const away = (point: Point) => Math.hypot(point.x - x, point.y - y);
  return points.reduce<Point | undefined>(
    (best, point) => (!best || away(point) < away(best) ? point : best),
    undefined,
  );
}

const written = ({ x, y }: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

export const closed = (points: readonly Point[]) => `M${points.map(written).join('L')}Z`;

/** The parts of a line whose pieces are wanted. Piece n runs from point n to the next one. */
export function strands(
  points: readonly Point[],
  isWanted: (piece: number) => boolean,
  loops = false,
): string {
  let path = '';
  let drawing = false;
  for (let index = 0; index < points.length - (loops ? 0 : 1); index += 1) {
    const wanted = isWanted(index);
    if (wanted && !drawing) path += `M${written(points[index]!)}`;
    if (wanted) path += `L${written(points[(index + 1) % points.length]!)}`;
    drawing = wanted;
  }
  return path;
}
