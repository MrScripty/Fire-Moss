/**
 * What a change to the board means for the eye: which items really come and go,
 * and which files only move into or out of a gallery.
 */
import type { Item } from '../board/items';
import type { Rect } from '../canvas/geometry';

/** One visible item before and after a change. */
export interface Change {
  before: Item | undefined;
  after: Item | null;
}

/** A file that a gallery takes in or gives back. */
export interface Passage {
  item: Item;
  gallery: Rect;
}

export interface Comings {
  added: Item[];
  deleted: Item[];
  joining: Passage[];
  leaving: Passage[];
}

/** The files that an item shows, or the item itself. */
const shownBy = (item: Item) =>
  item.type === 'gallery' ? item.members.map(({ id }) => id) : [item.id];

export function comingsOf(changes: Iterable<Change>): Comings {
  const all = [...changes];
  const places = (items: (Item | null | undefined)[]) =>
    new Map(items.flatMap((item) => (item ? shownBy(item).map((id) => [id, item] as const) : [])));
  const [then, now] = [places(all.map((c) => c.before)), places(all.map((c) => c.after))];

  const comings: Comings = { added: [], deleted: [], joining: [], leaving: [] };
  /** Sorts an item by whether what it shows is somewhere else on the other side of the change. */
  const sort = (item: Item, others: Map<string, Item>, real: Item[], passing: Passage[]) => {
    const elsewhere = shownBy(item)
      .map((id) => others.get(id))
      .find((other) => other !== undefined);
    if (!elsewhere) real.push(item);
    // One of the two is in the place of the other, so there is no way to go.
    else if (item.type !== 'gallery' && (elsewhere.x !== item.x || elsewhere.y !== item.y)) {
      passing.push({ item, gallery: elsewhere });
    }
  };
  for (const { before, after } of all) {
    if (before && !after) sort(before, now, comings.deleted, comings.joining);
    if (after && !before) sort(after, then, comings.added, comings.leaving);
  }
  return comings;
}
