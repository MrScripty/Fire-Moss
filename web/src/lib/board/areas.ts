/**
 * What lies in an area.
 *
 * Nothing stores which area an item belongs to: it follows from where both
 * are, so that everyone agrees on it whatever they change at the same moment.
 * See docs/decisions/0009-finding-your-way.md.
 */
import { contains, encloses, type Rect } from '../canvas/geometry';
import { centerOf, endsOf } from './diagram';
import { isLine, type AreaItem, type Item } from './items';

type Items = ReadonlyMap<string, Item>;

const sizeOf = ({ w, h }: Rect) => w * h;

export function isArea(item: Item): item is AreaItem {
  return item.type === 'area';
}

/** Something with its middle in an area belongs to it, unless it is larger than the area. */
function liesIn(item: Rect, area: AreaItem): boolean {
  return sizeOf(item) < sizeOf(area) && contains(area, centerOf(item));
}

/**
 * The given items and whatever lies in the areas among them, also in areas
 * within those. A line comes along when both of its ends do.
 */
export function withContents(ids: Iterable<string>, items: Items): Set<string> {
  const found = new Set(ids);
  const areas: AreaItem[] = [];
  // Grows while it is walked, so areas in areas get their turn.
  for (const id of found) {
    const area = items.get(id);
    if (!area || !isArea(area)) continue;
    areas.push(area);
    for (const item of items.values()) {
      if (!isLine(item) && liesIn(item, area)) found.add(item.id);
    }
  }
  if (areas.length === 0) return found;
  for (const line of items.values()) {
    if (!isLine(line)) continue;
    const ends = endsOf(line);
    const comesAlong = (['from', 'to'] as const).every((end) => {
      const held = line[end];
      if (held && items.has(held)) return found.has(held);
      return areas.some((area) => contains(area, ends[end]));
    });
    if (comesAlong) found.add(line.id);
  }
  return found;
}

/** The smallest area an item lies in. */
export function areaAround(item: Rect, areas: readonly AreaItem[]): AreaItem | null {
  return areas.reduce<AreaItem | null>(
    (best, area) => (liesIn(item, area) && (!best || sizeOf(area) < sizeOf(best)) ? area : best),
    null,
  );
}

/** The order people chose. Ids break ties so everyone sees the same. */
export function inOrder(areas: AreaItem[]): AreaItem[] {
  return areas.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/**
 * What to change to move an area to another place in the order. Usually that is
 * only the area itself, so that people can rearrange different ones at once.
 */
export function reorder(ordered: AreaItem[], from: number, to: number): [string, number][] {
  const moved = ordered[from];
  if (!moved || from === to || !ordered[to]) return [];
  const others = ordered.filter((area) => area !== moved);
  const [before, after] = [others[to - 1]?.order, others[to]?.order];
  const order =
    before === undefined ? after! - 1 : after === undefined ? before + 1 : (before + after) / 2;
  if (order !== before && order !== after) return [[moved.id, order]];
  // No number fits between the two.
  return others.toSpliced(to, 0, moved).map(({ id }, index) => [id, index + 1]);
}

/**
 * The order to draw in. Areas are behind everything else, the largest first.
 * One that marks part of something larger, like a floor plan, is drawn on it.
 */
export function layered(stacked: Item[]): Item[] {
  const areas = stacked.filter(isArea);
  if (areas.length === 0) return stacked;
  areas.sort((a, b) => sizeOf(b) - sizeOf(a) || (a.id < b.id ? -1 : 1));
  const others = stacked.filter((item) => !isArea(item));
  const onTopOf = Map.groupBy(
    areas,
    (area) =>
      others.findLast((item) => item.type !== 'stroke' && !isLine(item) && encloses(item, area)) ??
      null,
  );
  return [
    ...(onTopOf.get(null) ?? []),
    ...others.flatMap((item) => [item, ...(onTopOf.get(item) ?? [])]),
  ];
}

const GAP = 48;

/** How far right to put a copy of `bounds` so that it overlaps no area. */
export function roomBeside(bounds: Rect, areas: readonly Rect[]): number {
  let shift = bounds.w + GAP;
  const inTheWay = areas
    .filter((area) => area.y < bounds.y + bounds.h && bounds.y < area.y + area.h)
    .sort((a, b) => a.x - b.x);
  for (const area of inTheWay) {
    const x = bounds.x + shift;
    if (area.x < x + bounds.w && x < area.x + area.w) shift = area.x + area.w + GAP - bounds.x;
  }
  return shift;
}
