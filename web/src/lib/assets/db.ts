/** Files kept in this browser, shared by all boards and addressed by hash. */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { MomentDb } from '../history/db';

interface AssetSchema extends DBSchema {
  assets: { key: string; value: Blob };
}

export class AssetDb {
  #db: IDBPDatabase<AssetSchema>;

  private constructor(
    db: IDBPDatabase<AssetSchema>,
    readonly moments: MomentDb,
  ) {
    this.#db = db;
  }

  static async open(): Promise<AssetDb> {
    const db = await openDB<AssetSchema>('fire-moss-assets', 1, {
      upgrade(db) {
        db.createObjectStore('assets');
      },
    });
    return new AssetDb(db, await MomentDb.open());
  }

  /** Also finds the files of moments, which others ask for in the same way. */
  async get(hash: string): Promise<Blob | null> {
    return (await this.#db.get('assets', hash)) ?? this.moments.get(hash);
  }

  async put(hash: string, blob: Blob): Promise<void> {
    await this.#db.put('assets', blob, hash);
  }

  close(): void {
    this.#db.close();
    this.moments.close();
  }
}
