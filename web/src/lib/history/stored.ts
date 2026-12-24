/**
 * Plain copies of what the shared document holds.
 *
 * A moment is written and brought back field by field without knowing what the
 * fields mean, so that whatever an item keeps, like the versions of its file,
 * comes along. Reading it for the app is still the job of `decodeItem`.
 */
import { equalityDeep } from 'lib0/function';
import * as Y from 'yjs';
import { assetHash, isRecord } from '../decode';

export type Stored =
  | { kind: 'text'; value: string }
  | { kind: 'map'; value: Fields }
  | { kind: 'list'; value: Stored[] }
  | { kind: 'plain'; value: unknown };

/** In a fixed order, so that equal contents are written as equal bytes. */
export type Fields = Map<string, Stored>;

/** Items hold shared values one level deep. Someone could nest them until reading fails. */
const MAX_DEPTH = 4;

/** Leaves out fields of kinds that the app never writes. */
export function readFields(entry: Y.Map<unknown>, depth = 0): Fields {
  const fields: Fields = new Map();
  for (const key of [...entry.keys()].sort()) {
    const value = read(entry.get(key), depth + 1);
    if (value) fields.set(key, value);
  }
  return fields;
}

function read(value: unknown, depth: number): Stored | null {
  if (!(value instanceof Y.AbstractType)) return { kind: 'plain', value };
  if (depth > MAX_DEPTH || value instanceof Y.XmlText || value instanceof Y.XmlHook) return null;
  if (value instanceof Y.Text) return { kind: 'text', value: value.toString() };
  if (value instanceof Y.Map) return { kind: 'map', value: readFields(value, depth) };
  if (!(value instanceof Y.Array)) return null;
  const list = (value.toArray() as unknown[]).map((each) => read(each, depth + 1));
  return { kind: 'list', value: list.filter((each) => each !== null) };
}

/** Text and maps become shared again, so that several people can go on editing them. */
export function createEntry(fields: Fields): Y.Map<unknown> {
  return new Y.Map([...fields].map(([key, value]): [string, unknown] => [key, create(value)]));
}

function create(stored: Stored): unknown {
  switch (stored.kind) {
    case 'text':
      return new Y.Text(stored.value);
    case 'map':
      return createEntry(stored.value);
    case 'list':
      return Y.Array.from(stored.value.map(create) as unknown[] as string[]);
    case 'plain':
      return stored.value;
  }
}

export function equal(a: Stored | undefined, b: Stored | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return a === b;
  if (a.kind === 'map' && b.kind === 'map') return equalFields(a.value, b.value);
  if (a.kind === 'list' && b.kind === 'list') {
    return a.value.length === b.value.length && a.value.every((each, i) => equal(each, b.value[i]));
  }
  return equalityDeep(a.value, b.value);
}

export function equalFields(a: Fields, b: Fields, ignored?: ReadonlySet<string>): boolean {
  const keys = new Set([...a.keys(), ...b.keys()]);
  return [...keys].every((key) => ignored?.has(key) || equal(a.get(key), b.get(key)));
}

/**
 * Gives an entry these fields by changing as little as possible: what someone
 * else types into the same text at this moment is merged as usual.
 */
export function assign(
  entry: Y.Map<unknown>,
  fields: Fields,
  stays: (key: string) => boolean = () => false,
): void {
  for (const key of [...entry.keys()]) if (!fields.has(key) && !stays(key)) entry.delete(key);
  for (const [key, wanted] of fields) {
    const now = entry.get(key);
    if (wanted.kind === 'text' && now instanceof Y.Text) rewrite(now, wanted.value);
    else if (wanted.kind === 'map' && now instanceof Y.Map) assign(now, wanted.value);
    else if (!entry.has(key) || !equal(read(now, 1) ?? undefined, wanted)) {
      entry.set(key, create(wanted));
    }
  }
}

/** Replaces only the part that differs. */
export function rewrite(text: Y.Text, wanted: string): void {
  const now = text.toString();
  if (now.length !== text.length) {
    // Holds things that are not characters, which the app never writes.
    text.delete(0, text.length);
    text.insert(0, wanted);
    return;
  }
  const shorter = Math.min(now.length, wanted.length);
  let start = 0;
  while (start < shorter && now[start] === wanted[start]) start += 1;
  if (splitsCharacter(now, start) || splitsCharacter(wanted, start)) start -= 1;
  let end = 0;
  while (end < shorter - start && now.at(-1 - end) === wanted.at(-1 - end)) end += 1;
  if (splitsCharacter(now, now.length - end) || splitsCharacter(wanted, wanted.length - end)) {
    end -= 1;
  }
  const gone = now.length - start - end;
  if (gone > 0) text.delete(start, gone);
  if (wanted.length - end > start) text.insert(start, wanted.slice(start, wanted.length - end));
}

/** Characters like emoji take two places, and Yjs destroys one that is cut in half. */
function splitsCharacter(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);
  return before >= 0xd800 && before < 0xdc00 && after >= 0xdc00 && after < 0xe000;
}

/** Every file that is referred to, in a field named `asset` at any depth. */
export function assetsIn(fields: Fields, found = new Set<string>()): Set<string> {
  for (const [key, value] of fields) collect(key, value, found);
  return found;
}

function collect(key: string, stored: Stored, found: Set<string>): void {
  if (stored.kind === 'map') assetsIn(stored.value, found);
  else if (stored.kind === 'list') for (const each of stored.value) collect(key, each, found);
  else if (stored.kind === 'plain') collectPlain(key, stored.value, found, 0);
}

function collectPlain(key: string, value: unknown, found: Set<string>, depth: number): void {
  const hash = key === 'asset' ? assetHash(value) : null;
  if (hash) found.add(hash);
  else if (depth > MAX_DEPTH) return;
  // Long lists are the points of drawings.
  else if (Array.isArray(value)) {
    if (typeof value[0] === 'object') {
      for (const each of value) collectPlain('', each, found, depth + 1);
    }
  } else if (isRecord(value)) {
    for (const [name, each] of Object.entries(value)) collectPlain(name, each, found, depth + 1);
  }
}
