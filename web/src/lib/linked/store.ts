/** Remembers in this browser what is linked to which board. */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Handle } from './browser';
import type { Signature } from './watcher';

export interface LinkRecord {
  id: string;
  room: string;
  handle: Handle;
  /** How each file looked when it was last read, by name. */
  seen: Map<string, Signature>;
  /** The item on the board that shows each file, by name. */
  items: Map<string, string>;
}

interface LinkSchema extends DBSchema {
  links: { key: string; value: LinkRecord; indexes: { room: string } };
}

export class LinkStore {
  #db: Promise<IDBPDatabase<LinkSchema>>;

  constructor() {
    this.#db = openDB<LinkSchema>('fire-moss-links', 1, {
      upgrade(db) {
        db.createObjectStore('links', { keyPath: 'id' }).createIndex('room', 'room');
      },
    });
    // Whoever uses it next gets to see what went wrong.
    this.#db.catch(() => {});
  }

  async inRoom(room: string): Promise<LinkRecord[]> {
    return (await this.#db).getAllFromIndex('links', 'room', room);
  }

  async get(id: string): Promise<LinkRecord | undefined> {
    return (await this.#db).get('links', id);
  }

  async put(record: LinkRecord): Promise<void> {
    await (await this.#db).put('links', record);
  }

  /** The room of a board changes when its link is replaced. */
  async move(from: string, to: string): Promise<void> {
    const transaction = (await this.#db).transaction('links', 'readwrite');
    for (const record of await transaction.store.index('room').getAll(from)) {
      await transaction.store.put({ ...record, room: to });
    }
    await transaction.done;
  }

  async delete(id: string): Promise<void> {
    await (await this.#db).delete('links', id);
  }

  close(): void {
    void this.#db.then((db) => db.close()).catch(() => {});
  }
}
