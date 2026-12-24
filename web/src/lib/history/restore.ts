/** Brings items back from an earlier moment, as a change like any other. */
import * as Y from 'yjs';
import type { Board } from '../board/board';
import { isLine, type Item, type ShapeItem } from '../board/items';
import { assign, createEntry, equal, equalFields, readFields, type Fields } from './stored';

const isVersion = (key: string) => key.startsWith('version:');
/** What an item keeps when it goes back: whether it plays, and the versions added since. */
const stays = (key: string) => key === 'playback' || isVersion(key);
/** What says which file an item shows. */
const FILE_FIELDS = ['asset', 'name', 'bytes', 'mime', 'format', 'version'];

export interface Restored {
  /** The items that came back or changed back. */
  ids: string[];
  /** How many went because they were not there then. */
  removed: number;
}

export interface Request {
  live: Board;
  past: Board;
  /** The items to bring back, or null for the whole board. */
  chosen: ReadonlySet<string> | null;
  /**
   * What was on the board when the person decided. What others added after that
   * is not theirs to remove.
   */
  known: ReadonlySet<string>;
}

export function bringBack({ live, past, chosen, known }: Request): Restored {
  const wanted = chosen ? withMembers(past, chosen) : new Set(past.ids());
  const then = entriesOf(past);
  const back = new Map<string, Fields>();
  for (const id of wanted) {
    const entry = then.get(id);
    // Only what this version of the app can read, and so has shown.
    if (!(entry instanceof Y.Map) || !past.get(id)) continue;
    back.set(id, readFields(entry));
  }
  const gone = new Set<string>();
  if (!chosen) {
    for (const id of live.ids()) {
      const item = live.get(id);
      if (item && item.type !== 'screen' && known.has(id) && !then.has(id)) gone.add(id);
    }
  }
  const reconnected = chosen ? linesTo(back, live, past) : [];
  if (chosen) for (const id of back.keys()) loosen(id, back, live, past);

  live.replace(gone, (items) => {
    for (const [id, fields] of back) {
      const entry = items.get(id);
      if (entry instanceof Y.Map) putBack(entry, fields);
      else items.set(id, createEntry(fields));
    }
    for (const { line, end, to } of reconnected) items.get(line)?.set(end, to);
  });
  return { ids: [...back.keys()], removed: gone.size };
}

function putBack(entry: Y.Map<unknown>, fields: Fields): void {
  const isOtherFile = !equal(fields.get('asset'), readFields(entry).get('asset'));
  assign(entry, fields, stays);
  if (!isOtherFile) return;
  // Also those that are the same: when someone adds a version at this moment,
  // everything about the file must come from the same one of the two.
  for (const key of FILE_FIELDS) {
    const field = fields.get(key);
    if (field?.kind === 'plain') entry.set(key, field.value);
  }
}

function entriesOf({ doc }: Board): Y.Map<unknown> {
  return doc.getMap('items');
}

/** A gallery comes back with what was in it. */
function withMembers(past: Board, chosen: ReadonlySet<string>): Set<string> {
  const wanted = new Set(chosen);
  for (const id of chosen) {
    const item = past.resolved(id);
    if (item?.type === 'gallery') for (const member of item.members) wanted.add(member.id);
  }
  return wanted;
}

const ENDS = ['from', 'to'] as const;

/** A line whose end is not coming back with it stays where it was seen. */
function loosen(id: string, back: Map<string, Fields>, live: Board, past: Board): void {
  const line = past.resolved(id);
  if (!line || !isLine(line)) return;
  const lost = ENDS.filter((end) => line[end] && !back.has(line[end]) && !live.get(line[end]));
  if (lost.length === 0) return;
  const fields = back.get(id)!;
  const { x, y, w, h, flipX, flipY } = line;
  for (const [key, value] of Object.entries({ x, y, w, h, flipX, flipY })) {
    fields.set(key, { kind: 'plain', value });
  }
  for (const end of lost) fields.set(end, { kind: 'plain', value: null });
}

/**
 * Lines that let go of an item when it was deleted, and hold on to it again now.
 * Those that were moved or connected to something else since are left alone.
 */
function linesTo(back: Map<string, Fields>, live: Board, past: Board) {
  const found: { line: string; end: 'from' | 'to'; to: string }[] = [];
  for (const id of past.ids()) {
    const before = back.has(id) ? null : past.resolved(id);
    if (!before || !isLine(before)) continue;
    const now = live.resolved(id);
    if (!now || !isLine(now) || !isInSamePlace(before, now)) continue;
    for (const end of ENDS) {
      const to = before[end];
      if (to && now[end] === null && back.has(to) && !live.get(to))
        found.push({ line: id, end, to });
    }
  }
  return found;
}

function isInSamePlace(a: ShapeItem, b: ShapeItem): boolean {
  return (['x', 'y', 'w', 'h'] as const).every((key) => Math.abs(a[key] - b[key]) < 1);
}

/** How something looks to everyone right now, which is not a change to what it is. */
const PASSING = new Set(['playback', 'current', 'yaw', 'pitch', 'distance']);

export type Difference = 'deleted' | 'changed';

/** What happened since then to an item that was on the board, or null for nothing. */
export function differenceOf(item: Item, live: Board, past: Board): Difference | null {
  const [then, now] = [entriesOf(past), entriesOf(live)];
  if (!live.get(item.id)) return 'deleted';
  const isSame = (id: string) => {
    const [a, b] = [then.get(id), now.get(id)];
    if (!(a instanceof Y.Map) || !(b instanceof Y.Map)) return false;
    const [before, after] = [readFields(a), readFields(b)];
    // Versions that were only added stay when the item is brought back. Whether
    // another one is on show can be seen from the file itself.
    for (const key of after.keys()) if (isVersion(key) && !before.has(key)) after.delete(key);
    if (equal(before.get('asset'), after.get('asset'))) {
      for (const fields of [before, after]) fields.delete('version');
    }
    return equalFields(before, after, PASSING);
  };
  if (!isSame(item.id)) return 'changed';
  if (item.type !== 'gallery') return null;
  const inside = live.resolved(item.id);
  const members = inside?.type === 'gallery' ? inside.members : [];
  const same = members.length === item.members.length && item.members.every(({ id }) => isSame(id));
  return same ? null : 'changed';
}
