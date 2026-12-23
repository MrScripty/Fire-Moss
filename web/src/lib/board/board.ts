/** The shared document behind a board, and every way the app changes it. */
import * as Y from 'yjs';
import { decodeItem, type Item, type NewItem, type Playback, type Tone } from './items';

/** Origin of changes the local user can undo. */
const LOCAL = Symbol('local');
/** Origin of local changes that are not worth undoing, like pressing play. */
const TRANSIENT = Symbol('transient');

export type Patch = Partial<{
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  tone: Tone;
  color: string;
  size: number;
}>;

const MAX_TITLE = 120;

export class Board {
  readonly doc: Y.Doc;
  readonly undo: Y.UndoManager;
  #items: Y.Map<Y.Map<unknown>>;
  #meta: Y.Map<unknown>;

  constructor(doc = new Y.Doc()) {
    this.doc = doc;
    this.#items = doc.getMap('items');
    this.#meta = doc.getMap('meta');
    this.undo = new Y.UndoManager(this.#items, {
      trackedOrigins: new Set([LOCAL]),
      captureTimeout: 500,
    });
  }

  // Reading

  ids(): string[] {
    return [...this.#items.keys()];
  }

  get(id: string): Item | null {
    const entry = this.#items.get(id);
    return entry instanceof Y.Map ? decodeItem(id, entry) : null;
  }

  noteText(id: string): Y.Text | null {
    const content = this.#items.get(id)?.get('text');
    return content instanceof Y.Text ? content : null;
  }

  get title(): string {
    const title = this.#meta.get('title');
    return typeof title === 'string' ? title.slice(0, MAX_TITLE) : '';
  }

  /** Calls back with the ids of items that were added, changed or removed. */
  onItems(callback: (ids: Set<string>) => void): () => void {
    const observer = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      const ids = new Set<string>();
      for (const event of events) {
        if (event.path.length > 0) ids.add(String(event.path[0]));
        else for (const key of event.changes.keys.keys()) ids.add(key);
      }
      callback(ids);
    };
    this.#items.observeDeep(observer);
    return () => this.#items.unobserveDeep(observer);
  }

  onTitle(callback: () => void): () => void {
    this.#meta.observe(callback);
    return () => this.#meta.unobserve(callback);
  }

  // Changing

  setTitle(title: string): void {
    this.doc.transact(() => this.#meta.set('title', title.slice(0, MAX_TITLE)), TRANSIENT);
  }

  add(item: NewItem, id: string = crypto.randomUUID()): string {
    this.#edit(() => this.#insert(id, { ...item, z: this.#topZ() + 1 }));
    return id;
  }

  /** Applies several patches as one change. Items that are gone are skipped. */
  update(patches: Iterable<[id: string, patch: Patch]>): void {
    this.#edit(() => {
      for (const [id, patch] of patches) this.#patch(id, patch);
    });
  }

  remove(ids: Iterable<string>): void {
    this.#edit(() => {
      for (const id of ids) this.#items.delete(id);
    });
  }

  duplicate(ids: Iterable<string>, offset: number): string[] {
    const copies: string[] = [];
    this.#edit(() => {
      let z = this.#topZ();
      for (const id of ids) {
        const item = this.get(id);
        if (!item) continue;
        const copy = crypto.randomUUID();
        z += 1;
        const { id: _, ...fields } = item;
        this.#insert(copy, { ...fields, x: item.x + offset, y: item.y + offset, z });
        copies.push(copy);
      }
    });
    return copies;
  }

  restack(ids: Iterable<string>, to: 'front' | 'back'): void {
    this.#edit(() => {
      const chosen = [...ids]
        .map((id) => this.get(id))
        .filter((item) => item !== null)
        .sort(byStacking);
      const start = to === 'front' ? this.#topZ() + 1 : this.#bottomZ() - chosen.length;
      chosen.forEach((item, index) => this.#patch(item.id, { z: start + index }));
    });
  }

  setPlayback(id: string, playback: Playback): void {
    this.doc.transact(() => this.#items.get(id)?.set('playback', playback), TRANSIENT);
  }

  setModelView(id: string, view: { yaw: number; pitch: number; distance: number }): void {
    this.doc.transact(() => {
      const entry = this.#items.get(id);
      if (entry) for (const [key, value] of Object.entries(view)) entry.set(key, value);
    }, TRANSIENT);
  }

  /** Makes the next change a separate undo step. */
  checkpoint(): void {
    this.undo.stopCapturing();
  }

  #edit(change: () => void): void {
    this.doc.transact(change, LOCAL);
  }

  #insert(id: string, fields: Record<string, unknown>): void {
    const entry = new Y.Map<unknown>();
    for (const [key, value] of Object.entries(fields)) {
      entry.set(key, key === 'text' ? new Y.Text(String(value)) : value);
    }
    this.#items.set(id, entry);
  }

  #patch(id: string, patch: Patch): void {
    const entry = this.#items.get(id);
    if (!entry) return;
    for (const [key, value] of Object.entries(patch)) {
      if (entry.get(key) !== value) entry.set(key, value);
    }
  }

  #topZ(): number {
    return this.#stack().reduce((top, z) => Math.max(top, z), 0);
  }

  #bottomZ(): number {
    return this.#stack().reduce((bottom, z) => Math.min(bottom, z), 0);
  }

  #stack(): number[] {
    return this.ids().map((id) => this.get(id)?.z ?? 0);
  }
}

/** Stacking order. Ids break ties so everyone sees the same order. */
export function byStacking(a: Item, b: Item): number {
  return a.z - b.z || (a.id < b.id ? -1 : 1);
}
