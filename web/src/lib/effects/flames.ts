/** Draws the picture of an item burning: what is left of it, and the glow where it burns. */
import type { Item } from '../board/items';
import type { Point } from '../canvas/geometry';
import { burnInwards, burnOutwards } from './burn';
import { shade, type Look } from './manner';
import { closed, edgeOf, lineOf, nearest, strands } from './outline';
import type { View } from './particles';

/** Covers everything of an item but a hole in it. */
const OUTSIDE = 'M-1e5-1e5H1e5V1e5H-1e5Z';
/** How finely the heat of a burning line is told apart. */
const HEAT_STEPS = 6;
/** How far a card is singed, in pixels. */
const SINGED = 36;
/** Room for the shadow and the trim of a card, which go where the edge below them has burned. */
const AROUND = 44;
/** The share of a place that has burned when nothing around it is left. */
const BARE = 0.06;

export interface Easel {
  context: CanvasRenderingContext2D;
  view: View;
  isDark: boolean;
  /** Below 1, the browser is too busy for everything that could be drawn. */
  detail: number;
}

/** Shows a moment from 0 to 1. Returns where the item burns right now. */
export type Flame = (moment: number, easel: Easel) => Point[];

/** Cards and filled shapes burn from the edge inwards. */
export function burnCard(item: Item, element: HTMLElement, look: Look, zoom: number): Flame {
  const length = (item.w + item.h) * 2 * zoom;
  const edge = edgeOf(item, element, Math.round(Math.min(96, Math.max(28, length / 12))));
  const remaining = burnInwards(edge, 4 / zoom);
  // There is no paper that could glow around a note without a background.
  const isBare = item.type === 'note' && item.tone === 'clear';
  return (moment, easel) => {
    const { points, burned } = remaining(moment);
    const left = points.map((point, index) => {
      const away = item.type === 'shape' ? 0 : AROUND * Math.max(0, 1 - burned[index]! / BARE);
      return away > 0 ? outside(points, index, away) : point;
    });
    element.style.clipPath = `polygon(${left.map(({ x, y }) => `${x}px ${y}px`).join()})`;
    // The last bit is all edge, and would flash.
    const strength = Math.min(1, (1 - moment) * 5);
    if (!isBare) drawEdge(easel, onScreen(points, item, easel.view), burned, look, strength);
    return points.filter((_, index) => burned[index]! > 0);
  };
}

/** Drawings and outlines burn along the line, from where they were touched. */
export function burnLine(
  item: Item,
  element: HTMLElement,
  look: Look,
  touched: Point | null,
): Flame {
  const line = lineOf(item, element);
  const from = touched && nearest(line, touched);
  const { hole, when } = burnOutwards(from ?? line[Math.floor(Math.random() * line.length)]!);
  const whens = line.map(when);
  const farthest = Math.max(...whens, 1) + 1;
  /** How long a piece glows after it caught. */
  const trail = farthest * 0.4;
  return (moment, easel) => {
    const reached = (farthest + trail) * (1 - (1 - moment) ** 1.3);
    element.style.clipPath = `path(evenodd, "${OUTSIDE}${closed(hole(reached))}")`;
    const heat = whens.map((at) => (at > reached ? 0 : Math.max(0, 1 - (reached - at) / trail)));
    const width = 'size' in item ? Math.max(1.5, item.size * easel.view.zoom) : 2;
    drawHotLine(easel, onScreen(line, item, easel.view), heat, look, width);
    return line.filter((_, index) => heat[index]! > 0.55);
  };
}

/** A point moved away from a line that runs clockwise. */
function outside(points: readonly Point[], index: number, away: number): Point {
  const before = points.at(index - 1)!;
  const after = points[(index + 1) % points.length]!;
  const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
  const { x, y } = points[index]!;
  return {
    x: x + ((after.y - before.y) / length) * away,
    y: y - ((after.x - before.x) / length) * away,
  };
}

const onScreen = (points: readonly Point[], item: Point, { x, y, zoom }: View): Point[] =>
  points.map((point) => ({ x: (item.x + point.x - x) * zoom, y: (item.y + point.y - y) * zoom }));

function drawEdge(
  { context, view, isDark, detail }: Easel,
  points: readonly Point[],
  burned: readonly number[],
  look: Look,
  strength: number,
): void {
  /** Where it has burned for longer than this. */
  const front = (since: number) => {
    const isPast = (index: number) => burned[index % points.length]! > since;
    return new Path2D(strands(points, (piece) => isPast(piece) && isPast(piece + 1), true));
  };
  const size = Math.min(1, Math.max(0.35, view.zoom));
  context.save();
  context.lineJoin = 'round';
  context.lineCap = 'round';
  // Many faint lines over each other are darkest at the edge, without steps.
  const lines = Math.round(detail * 12);
  if (lines > 0) {
    context.save();
    context.clip(new Path2D(closed(points)));
    for (let index = 1; index <= lines; index += 1) {
      const width = (index / lines) * SINGED;
      const alpha = ((isDark ? 1.15 : 0.68) / lines) * strength;
      draw(context, front(width / 200), shade(look.singed, isDark), width * size, alpha);
    }
    context.restore();
  }
  const edge = front(0);
  const [glow, core] = [shade(look.glow, isDark), shade(look.core, isDark)];
  draw(context, edge, glow, 11 * size, 0.12 * strength);
  draw(context, edge, glow, 6 * size, 0.2 * strength);
  draw(context, edge, glow, 2.6 * size, 0.95 * strength);
  draw(context, edge, core, 1.1 * size, strength);
  context.restore();
}

function drawHotLine(
  { context, isDark }: Easel,
  points: readonly Point[],
  heat: readonly number[],
  look: Look,
  width: number,
): void {
  const length = (piece: number) => {
    const [a, b] = [points[piece]!, points[piece + 1]];
    return b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  };
  // Longer ones are between two lines of one drawing, such as an arrow and its head.
  const longest = 2.5 * length(0) + 4;
  const step = (piece: number) => Math.ceil(Math.min(heat[piece]!, heat[piece + 1]!) * HEAT_STEPS);
  const [glow, core] = [shade(look.glow, isDark), shade(look.core, isDark)];
  context.save();
  // Pieces of the same heat are one line, or the glow would show where they meet.
  for (let wanted = 1; wanted <= HEAT_STEPS; wanted += 1) {
    const hot = wanted / HEAT_STEPS;
    const path = new Path2D(
      strands(points, (piece) => step(piece) === wanted && length(piece) <= longest),
    );
    // It thins out while it cools.
    draw(context, path, glow, width * 2 * hot + 5, 0.14 * hot);
    draw(context, path, glow, width * (0.25 + 0.85 * hot), hot);
    draw(context, path, core, width * 0.55 * hot, hot ** 2);
  }
  context.restore();
}

function draw(
  context: CanvasRenderingContext2D,
  path: Path2D,
  color: string,
  width: number,
  alpha: number,
): void {
  context.globalAlpha = alpha;
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke(path);
}
