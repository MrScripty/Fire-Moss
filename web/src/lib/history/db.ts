/**
 * The files of moments in this browser.
 *
 * They are the only files that are ever removed by themselves, so they are kept
 * apart from the files that people added, which nothing here can reach. That also
 * leaves the other database as older pages know it.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

interface Kept {
  file: Blob;
  /** The board it belongs to, or empty when several boards here list it, as copies do. */
  board: string;
}

interface MomentSchema extends DBSchema {
  moments: { key: string; value: Kept };
}

export class MomentDb {
  #db: IDBPDatabase<MomentSchema>;

  private constructor(db: IDBPDatabase<MomentSchema>) {
    this.#db = db;
  }

  static async open(): Promise<MomentDb> {
    const db = await openDB<MomentSchema>('fire-moss-moments', 1, {
      upgrade(db) {
        db.createObjectStore('moments');
      },
    });
    return new MomentDb(db);
  }

  async get(hash: string): Promise<Blob | null> {
    return (await this.#db.get('moments', hash))?.file ?? null;
  }

  async put(hash: string, file: Blob, board: string): Promise<void> {
    const tx = this.#db.transaction('moments', 'readwrite');
    const known = await tx.store.get(hash);
    await tx.store.put({ file, board: known && known.board !== board ? '' : board }, hash);
    await tx.done;
  }

  /** Notes that this board needs the file too. Returns whether it is here. */
  async claim(hash: string, board: string): Promise<boolean> {
    const tx = this.#db.transaction('moments', 'readwrite');
    const known = await tx.store.get(hash);
    if (known && known.board !== board && known.board !== '') {
      await tx.store.put({ ...known, board: '' }, hash);
    }
    await tx.done;
    return known !== undefined;
  }

  /** Removes the file, unless another board may need it. */
  async drop(hash: string, board: string): Promise<void> {
    const tx = this.#db.transaction('moments', 'readwrite');
    const known = await tx.store.get(hash);
    if (known?.board === board) await tx.store.delete(hash);
    await tx.done;
  }

  close(): void {
    this.#db.close();
  }
}
