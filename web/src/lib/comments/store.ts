/**
 * The comments in the shared document, and every way the app changes them.
 *
 * They have a root of their own next to the items. The undo history only covers
 * the items, so undoing a change to the board never takes back what was said.
 */
import * as Y from 'yjs';
import type { Point } from '../canvas/geometry';
import {
  decodeThread,
  MAX_MESSAGES,
  MAX_TEXT,
  MAX_THREADS,
  type Anchor,
  type Thread,
} from './thread';

export interface Author {
  by: string;
  name: string;
  color: string;
}

const COMMENT = Symbol('comment');

export class CommentStore {
  #doc: Y.Doc;
  #threads: Y.Map<unknown>;

  constructor(doc: Y.Doc) {
    this.#doc = doc;
    this.#threads = doc.getMap('comments');
  }

  ids(): string[] {
    return [...this.#threads.keys()].slice(0, MAX_THREADS);
  }

  get(id: string): Thread | null {
    return decodeThread(id, this.#threads.get(id));
  }

  /** Calls back with the ids of threads that were added or changed. */
  onChange(callback: (ids: Set<string>) => void): () => void {
    const observer = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      const ids = new Set<string>();
      for (const event of events) {
        if (event.path.length > 0) ids.add(String(event.path[0]));
        else for (const key of event.changes.keys.keys()) ids.add(key);
      }
      callback(ids);
    };
    this.#threads.observeDeep(observer);
    return () => this.#threads.unobserveDeep(observer);
  }

  /** Throws when the board holds as many threads as others would read. */
  add(anchor: Anchor, place: Point, about: string, author: Author, text: string): string {
    if (this.#threads.size >= MAX_THREADS) {
      throw new Error(`A board holds ${MAX_THREADS} comments at most, and this one is full`);
    }
    const id = crypto.randomUUID();
    this.#change(() => {
      const entry = new Y.Map<unknown>();
      entry.set('anchor', stored(anchor));
      entry.set('place', { x: place.x, y: place.y });
      entry.set('about', about.slice(0, 120));
      entry.set('messages', Y.Array.from([message(author, text)]));
      this.#threads.set(id, entry);
    });
    return id;
  }

  /** An answer opens a resolved thread again. Throws when the thread is full. */
  reply(id: string, author: Author, text: string): void {
    const entry = this.#entry(id);
    const messages = entry?.get('messages');
    if (!entry || !(messages instanceof Y.Array)) throw new Error('This comment is gone');
    if (messages.length >= MAX_MESSAGES) {
      throw new Error(`A comment holds ${MAX_MESSAGES} replies at most. Start a new one.`);
    }
    this.#change(() => {
      messages.push([message(author, text)]);
      if (entry.get('resolved')) entry.delete('resolved');
    });
  }

  edit(id: string, messageId: string, text: string): void {
    const found = this.#message(id, messageId);
    if (!found || found.get('text') === text) return;
    this.#change(() => {
      found.set('text', text.slice(0, MAX_TEXT));
      found.set('edited', true);
    });
  }

  /**
   * Takes the words away and leaves the place. Removing the whole thread would
   * also remove a reply that someone else is sending at this moment.
   */
  remove(id: string, messageId: string): void {
    const found = this.#message(id, messageId);
    if (!found) return;
    this.#change(() => {
      found.delete('text');
      found.set('deleted', true);
    });
  }

  setResolved(id: string, resolved: { name: string; at: number } | null): void {
    const entry = this.#entry(id);
    if (!entry) return;
    this.#change(() => {
      if (resolved) entry.set('resolved', resolved);
      else entry.delete('resolved');
    });
  }

  /** Remembers where a thread was, when what it is about goes away. */
  leaveAt(id: string, place: Point): void {
    const entry = this.#entry(id);
    if (entry) this.#change(() => entry.set('place', { x: place.x, y: place.y }));
  }

  #entry(id: string): Y.Map<unknown> | null {
    const entry = this.#threads.get(id);
    return entry instanceof Y.Map ? (entry as Y.Map<unknown>) : null;
  }

  #message(id: string, messageId: string): Y.Map<unknown> | null {
    const messages = this.#entry(id)?.get('messages');
    if (!(messages instanceof Y.Array)) return null;
    const found = (messages.toArray() as unknown[]).find(
      (entry) => entry instanceof Y.Map && entry.get('id') === messageId,
    );
    return (found as Y.Map<unknown> | undefined) ?? null;
  }

  #change(change: () => void): void {
    this.#doc.transact(change, COMMENT);
  }
}

function message({ by, name, color }: Author, text: string): Y.Map<unknown> {
  return new Y.Map<unknown>(
    Object.entries({
      // Read marks keep many of these, so they are short.
      id: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
      ...{ by, name, color },
      text: text.slice(0, MAX_TEXT),
      at: Date.now(),
    }),
  );
}

function stored(anchor: Anchor): Record<string, unknown> {
  const { asset, ...rest } = { asset: null, ...anchor };
  return asset ? { ...rest, asset } : rest;
}
