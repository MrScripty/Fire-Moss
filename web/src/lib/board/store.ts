/**
 * Keeps an open board in this browser, and takes it along when the link is
 * replaced: what is stored is named after the link.
 *
 * Moving must survive being interrupted at any point. The move itself is noted
 * first (see `storage.ts`), the new copy is written next, and only then is the
 * move called finished. Until that, opening the board reads the old copy as well.
 */
import { IndexeddbPersistence } from 'y-indexeddb';
import type * as Y from 'yjs';
import { finishMove, unfinishedMoves } from '../storage';

const databaseOf = (room: string) => `fire-moss-board-${room}`;

/** Resolves once everything stored so far would survive a crash. */
function written({ db }: IndexeddbPersistence): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error('The browser did not open its storage'));
      return;
    }
    // Waits its turn behind the writes to the same store.
    const transaction = db.transaction('updates', 'readonly');
    transaction.objectStore('updates').count();
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () =>
      reject(transaction.error ?? new Error('The browser could not read its storage'));
  });
}

export class BoardStore {
  #doc: Y.Doc;
  #copy: IndexeddbPersistence;
  /** Moves happen one after the other. */
  #moving: Promise<void> = Promise.resolve();
  #closed = false;

  private constructor(room: string, doc: Y.Doc) {
    this.#doc = doc;
    this.#copy = new IndexeddbPersistence(databaseOf(room), doc);
  }

  /** Fills `doc` with what this browser has, and stores its changes from then on. */
  static async open(room: string, doc: Y.Doc): Promise<BoardStore> {
    const store = new BoardStore(room, doc);
    await store.#copy.whenSynced;
    for (const from of unfinishedMoves(room)) {
      const old = new IndexeddbPersistence(databaseOf(from), doc);
      await old.whenSynced;
      await written(store.#copy);
      await old.destroy();
      finishMove(from);
    }
    return store;
  }

  /**
   * Continues under the new name. The old copy also gets every change until the
   * new one is safe, and is left where it is.
   */
  moveTo(from: string, room: string): Promise<void> {
    const old = this.#copy;
    this.#copy = new IndexeddbPersistence(databaseOf(room), this.#doc);
    const copy = this.#copy;
    this.#moving = this.#moving.then(async () => {
      if (this.#closed) return;
      await copy.whenSynced;
      await written(copy);
      finishMove(from);
      await old.destroy();
    });
    return this.#moving;
  }

  /** Things about this board that only concern this browser. */
  async remember(key: string, value: unknown): Promise<void> {
    if (!this.#closed) await this.#copy.set(key, value as string);
  }

  async recall(key: string): Promise<unknown> {
    return this.#copy.get(key);
  }

  close(): void {
    this.#closed = true;
    void this.#copy.destroy();
  }
}
