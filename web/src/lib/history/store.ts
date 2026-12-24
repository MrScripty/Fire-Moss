/**
 * The list of moments in the shared document.
 *
 * It has a root of its own, `history`. A second one, `history-files`, names the
 * files that the moments refer to. They may be gone from the board, and whoever
 * keeps or copies the board can only find them here. Each file is listed once,
 * however many moments hold it.
 */
import * as Y from 'yjs';
import { assetHash, isRecord } from '../decode';
import { byTime, decodeMoment, encodeMoment, MAX_READ, neededBy, type Moment } from './moment';

const HISTORY = Symbol('history');

export class HistoryStore {
  #doc: Y.Doc;
  #moments: Y.Map<unknown>;
  #files: Y.Map<unknown>;

  constructor(doc: Y.Doc) {
    this.#doc = doc;
    this.#moments = doc.getMap('history');
    this.#files = doc.getMap('history-files');
  }

  /** The newest last. */
  all(): Moment[] {
    const moments: Moment[] = [];
    for (const [id, value] of this.#moments) {
      const moment = decodeMoment(id, value);
      if (moment) moments.push(moment);
      if (moments.length === MAX_READ) break;
    }
    return moments.sort(byTime);
  }

  /** Files that were on the board at some moment, by hash. */
  files(): string[] {
    return [...this.#files.values()].flatMap((value) => {
      const hash = isRecord(value) && assetHash(value.asset);
      return hash ? [hash] : [];
    });
  }

  onChange(callback: () => void): () => void {
    this.#moments.observe(callback);
    return () => this.#moments.unobserve(callback);
  }

  add(moment: Moment, files: readonly string[]): void {
    this.#change(() => {
      this.#moments.set(moment.id, encodeMoment(moment));
      this.#list(files);
    });
  }

  rename(id: string, name: string): void {
    const moment = decodeMoment(id, this.#moments.get(id));
    if (!moment) return;
    this.#change(() => {
      this.#moments.set(id, encodeMoment({ ...moment, name }));
      this.#list(this.files().filter(neededBy([moment])));
    });
  }

  remove(ids: Iterable<string>): void {
    this.#change(() => {
      for (const id of ids) this.#moments.delete(id);
      const needed = neededBy(this.all());
      for (const hash of [...this.#files.keys()]) if (!needed(hash)) this.#files.delete(hash);
    });
  }

  /**
   * Written again when they are listed already. Someone else may be removing the
   * last moment that needed them, and of the two, writing wins.
   */
  #list(files: readonly string[]): void {
    for (const hash of files) this.#files.set(hash, { asset: hash });
  }

  #change(change: () => void): void {
    this.#doc.transact(change, HISTORY);
  }
}
