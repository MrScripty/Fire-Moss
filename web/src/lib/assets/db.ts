/** Files kept in this browser, shared by all boards and addressed by hash. */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

interface AssetSchema extends DBSchema {
  assets: { key: string; value: Blob };
}

export class AssetDb {
  #db: IDBPDatabase<AssetSchema>;

  private constructor(db: IDBPDatabase<AssetSchema>) {
    this.#db = db;
  }

  static async open(): Promise<AssetDb> {
    const db = await openDB<AssetSchema>('fire-moss-assets', 1, {
      upgrade(db) {
        db.createObjectStore('assets');
      },
    });
    return new AssetDb(db);
  }

  async get(hash: string): Promise<Blob | null> {
    return (await this.#db.get('assets', hash)) ?? null;
  }

  async put(hash: string, blob: Blob): Promise<void> {
    await this.#db.put('assets', blob, hash);
  }

  close(): void {
    this.#db.close();
  }
}
