/**
 * What a comment thread is, and how one is read from the shared document.
 *
 * Anyone with the invite can write anything into the document, so nothing here
 * is trusted: every field is checked, and names are only what someone typed.
 */
import * as Y from 'yjs';
import type { Point, Rect } from '../canvas/geometry';
import { assetHash, finite, hexColor, isRecord, text } from '../decode';
import type { ModelView } from '../models/view';
import { parseRef } from '../sheet/grid';

export const MAX_TEXT = 4000;
export const MAX_MESSAGES = 200;
export const MAX_THREADS = 2000;
const MAX_ID = 64;
const MAX_NAME = 40;
const MAX_ABOUT = 120;
/** Parts of an item are fractions of its size, and for notes thousands of units. */
const MAX_PART = 1000;

/** A file can be replaced by a newer version; this says which one was meant. */
interface OnItem {
  item: string;
  asset: string | null;
}

/** Without a size, an area is a point. */
export type Anchor =
  | ({ kind: 'board' } & Rect)
  | ({ kind: 'point'; area: Rect } & OnItem)
  | ({ kind: 'time'; time: number; area: Rect | null } & OnItem)
  /** In the model's own coordinates, with the view it was seen from. */
  | ({ kind: 'spot'; x: number; y: number; z: number; view: ModelView } & OnItem)
  | { kind: 'cell'; item: string; asset: null; cell: string };

export interface Message {
  id: string;
  /** The browser it was written in. Not proof of anything. */
  by: string;
  name: string;
  color: string;
  text: string;
  at: number;
  edited: boolean;
  /** Kept as an empty place, so that replies made at the same moment survive. */
  deleted: boolean;
}

export interface Thread {
  id: string;
  anchor: Anchor;
  /** Where on the board to show it when what it was about is gone. */
  place: Point;
  /** What it was about, in words, for the same case. */
  about: string;
  resolved: { name: string; at: number } | null;
  /** Never empty, and at least one is not deleted. */
  messages: Message[];
}

/** Returns null when there is nothing to show: damaged, or everything deleted. */
export function decodeThread(id: string, entry: unknown): Thread | null {
  if (!(entry instanceof Y.Map) || id.length > MAX_ID) return null;
  const messages = decodeMessages(entry.get('messages'));
  if (messages.every((message) => message.deleted)) return null;
  const place = decodePoint(entry.get('place'));
  if (!place) return null;
  return {
    id,
    // A later version may know other kinds of places. The words still matter.
    anchor: decodeAnchor(entry.get('anchor')) ?? { kind: 'board', ...place, w: 0, h: 0 },
    place,
    about: text(entry.get('about'), MAX_ABOUT) ?? '',
    resolved: decodeResolved(entry.get('resolved')),
    messages,
  };
}

export function decodeAnchor(value: unknown): Anchor | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'board') {
    const area = decodeArea(value, 1e6);
    const at = decodePoint(value);
    return area && at && { kind: 'board', ...area, ...at };
  }
  const item = text(value.item, MAX_ID);
  if (!item) return null;
  const on = { item, asset: assetHash(value.asset) };
  switch (value.kind) {
    case 'point': {
      const area = decodePart(value.area);
      return area && { kind: 'point', ...on, area };
    }
    case 'time': {
      const time = finite(value.time, 0, 1e7);
      return time === null ? null : { kind: 'time', ...on, time, area: decodePart(value.area) };
    }
    case 'spot': {
      const [x, y, z] = [finite(value.x), finite(value.y), finite(value.z)];
      const view = decodeView(value.view);
      if (x === null || y === null || z === null || !view) return null;
      return { kind: 'spot', ...on, x, y, z, view };
    }
    case 'cell': {
      const cell = text(value.cell, 8);
      return cell && parseRef(cell) ? { kind: 'cell', item, asset: null, cell } : null;
    }
    default:
      return null;
  }
}

function decodePoint(value: unknown): Point | null {
  if (!isRecord(value)) return null;
  const [x, y] = [finite(value.x), finite(value.y)];
  return x === null || y === null ? null : { x, y };
}

/** The size only; positions have different limits on the board and in an item. */
function decodeArea(value: unknown, max: number): Rect | null {
  if (!isRecord(value)) return null;
  const [w, h] = [finite(value.w, 0, max), finite(value.h, 0, max)];
  return w === null || h === null ? null : { x: 0, y: 0, w, h };
}

function decodePart(value: unknown): Rect | null {
  const size = decodeArea(value, MAX_PART);
  if (!size || !isRecord(value)) return null;
  const [x, y] = [finite(value.x, 0, MAX_PART), finite(value.y, 0, MAX_PART)];
  return x === null || y === null ? null : { ...size, x, y };
}

function decodeView(value: unknown): ModelView | null {
  if (!isRecord(value)) return null;
  const yaw = finite(value.yaw);
  const pitch = finite(value.pitch, -1.55, 1.55);
  const distance = finite(value.distance, 0.1, 20);
  return yaw === null || pitch === null || distance === null ? null : { yaw, pitch, distance };
}

function decodeResolved(value: unknown): Thread['resolved'] {
  if (!isRecord(value)) return null;
  const name = text(value.name, MAX_NAME);
  const at = finite(value.at, 0, 1e15);
  return name && at !== null ? { name, at } : null;
}

function decodeMessages(value: unknown): Message[] {
  if (!(value instanceof Y.Array)) return [];
  const messages: Message[] = [];
  const seen = new Set<string>();
  for (const entry of value.slice(0, MAX_MESSAGES) as unknown[]) {
    const message = decodeMessage(entry);
    // Lists are drawn by id, so the same one twice would break them.
    if (!message || seen.has(message.id)) continue;
    seen.add(message.id);
    messages.push(message);
  }
  return messages;
}

function decodeMessage(entry: unknown): Message | null {
  if (!(entry instanceof Y.Map)) return null;
  const id = text(entry.get('id'), MAX_ID);
  const by = text(entry.get('by'), MAX_ID);
  const name = text(entry.get('name'), MAX_NAME);
  const color = hexColor(entry.get('color'));
  const at = finite(entry.get('at'), 0, 1e15);
  const deleted = entry.get('deleted') === true;
  const content = deleted ? '' : text(entry.get('text'), MAX_TEXT);
  if (!id || by === null || !name || !color || at === null || content === null) return null;
  if (!deleted && !content.trim()) return null;
  return { id, by, name, color, text: content, at, edited: entry.get('edited') === true, deleted };
}

/** What a list shows of a thread: its first words that are still there. */
export function opening({ messages }: Thread): Message {
  return messages.find(({ deleted }) => !deleted)!;
}

export function lastActivity({ messages }: Thread): number {
  return messages.reduce((latest, { at }) => Math.max(latest, at), 0);
}
