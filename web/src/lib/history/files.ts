/** Gets the files of moments from this browser or from the others, and keeps them here. */
import { MAX_FILE_BYTES, isMomentFile } from './pack';
import type { MomentDb } from './db';
import type { Moment } from './moment';

/** Where files come from when they are not here. */
export interface Source {
  /** Offers a file to the others and returns its hash. */
  offer(data: Uint8Array): Promise<string>;
  /** Rejects when nobody who is here has it. */
  fetch(hash: string, maxBytes: number): Promise<Uint8Array>;
  /** A file that came with a saved copy of the board. */
  saved(hash: string): Promise<Blob | null>;
}

export class MomentFiles {
  #db: MomentDb;
  #source: Source;
  #board: () => string;
  #loading = new Map<string, Promise<Blob>>();

  constructor(db: MomentDb, source: Source, board: () => string) {
    this.#db = db;
    this.#source = source;
    this.#board = board;
  }

  async add(data: Uint8Array<ArrayBuffer>): Promise<string> {
    const hash = await this.#source.offer(data);
    await this.#db.put(hash, new Blob([data]), this.#board());
    return hash;
  }

  load(moment: Moment): Promise<Blob> {
    const { asset } = moment;
    let loading = this.#loading.get(asset);
    if (!loading) {
      loading = this.#load(moment).finally(() => this.#loading.delete(asset));
      this.#loading.set(asset, loading);
    }
    return loading;
  }

  async #load({ id, asset }: Moment): Promise<Blob> {
    const saved = await this.#source.saved(asset);
    if (saved) return saved;
    const data = await this.#source.fetch(asset, MAX_FILE_BYTES);
    const file = new Blob([data as Uint8Array<ArrayBuffer>]);
    // What is kept here is removed one day. Someone could list a picture as a
    // moment to have it removed as well.
    if (await isMomentFile(file, id)) await this.#db.put(asset, file, this.#board());
    return file;
  }

  /** Makes sure that this browser could give the moment to others. */
  async keep(moment: Moment): Promise<void> {
    if (!(await this.#db.claim(moment.asset, this.#board()))) await this.load(moment);
  }

  drop(moment: Moment): Promise<void> {
    return this.#db.drop(moment.asset, this.#board());
  }
}
