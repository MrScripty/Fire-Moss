/** Keeps moments: by itself while people work, before something drastic, and when asked. */
import type { Board } from '../board/board';
import { holdsOf, MAX_NAMED, MAX_NAMED_BYTES, outdated, type Cause, type Moment } from './moment';
import { capture, fingerprint, pack, type Capture } from './pack';
import { EVERY_MS, isDrastic, isDue, turnOf } from './rhythm';
import type { HistoryStore } from './store';

export interface Surroundings {
  board: Board;
  store: HistoryStore;
  /** Stores the file of a moment and returns its hash. */
  addFile(data: Uint8Array<ArrayBuffer>): Promise<string>;
  canEdit(): boolean;
  author(): string;
  /** Ids of this person and the others who are here and may change the board. */
  me: string;
  others(): Iterable<string>;
  /** Called when automatic moments start to fail, and with null when they work again. */
  onProblem(problem: Error | null): void;
}

const TICK_MS = 2000;
/** Clocks that differ by more are wrong, and nothing should follow them. */
const MAX_SKEW_MS = 5 * 60_000;

export class Maker {
  #around: Surroundings;
  /** When the first change after the last moment came, or null when there was none. */
  #changedSince: number | null;
  #lastChange = 0;
  /** When a moment was first seen here. Clocks of others can be ahead by days. */
  #seen = new Map<string, number>();
  #queue: Promise<unknown> = Promise.resolve();
  #making = false;
  /** Trying a board that is too large again and again would only slow it down. */
  #pausedUntil = 0;
  #stop: () => void;

  constructor(around: Surroundings) {
    this.#around = around;
    // What changed before this page was opened is not known. The first in turn
    // looks at it soon.
    this.#changedSince = around.board.ids().length > 0 ? Date.now() - EVERY_MS : null;
    const timer = setInterval(() => this.#tick(), TICK_MS);
    const stopItems = around.board.onItems(() => {
      this.#lastChange = Date.now();
      this.#changedSince ??= this.#lastChange;
    });
    this.#stop = () => {
      clearInterval(timer);
      stopItems();
    };
  }

  stop(): void {
    this.#stop();
  }

  #tick(): void {
    const { me, others, canEdit, onProblem } = this.#around;
    const latest = this.#latest();
    if (this.#changedSince === null || this.#making || !canEdit()) return;
    const now = Date.now();
    if (now < this.#pausedUntil) return;
    const last = latest ? Math.min(latest.at, this.#seenAt(latest)) : 0;
    const due = isDue({
      age: now - Math.max(last, this.#changedSince),
      quiet: now - this.#lastChange,
      turn: turnOf(me, others()),
    });
    if (!due) return;
    this.#making = true;
    void this.keep('work')
      .then(
        () => onProblem(null),
        (error: unknown) => {
          this.#pausedUntil = Date.now() + EVERY_MS;
          onProblem(error instanceof Error ? error : new Error(String(error)));
        },
      )
      .finally(() => (this.#making = false));
  }

  #latest(): Moment | undefined {
    return this.#around.store.all().at(-1);
  }

  #seenAt({ id }: Moment): number {
    const seen = this.#seen.get(id) ?? Date.now();
    this.#seen.set(id, seen);
    return seen;
  }

  /** Must be called before the items go. Resolves once the board as it was is safe. */
  beforeDeleting(ids: ReadonlySet<string>): Promise<unknown> {
    const { board, canEdit } = this.#around;
    const total = board.ids().length;
    if (!canEdit() || !isDrastic(ids.size, total)) return Promise.resolve();
    return this.keep('delete', { amount: ids.size });
  }

  /**
   * Keeps what is on the board at the time of this call. Something that is
   * already kept by the last moment is not kept twice.
   */
  keep(
    cause: Cause,
    { name = '', amount = 0 }: { name?: string; amount?: number } = {},
  ): Promise<{ moment: Moment; captured: Capture }> {
    const captured = capture(this.#around.board.doc);
    const at = Date.now();
    const before = this.#changedSince;
    this.#changedSince = null;
    const kept = this.#queue.then(async () => {
      try {
        return { moment: await this.#keep(captured, at, cause, name, amount), captured };
      } catch (error) {
        this.#changedSince = before ?? at;
        throw error;
      }
    });
    this.#queue = kept.catch(() => {});
    return kept;
  }

  async #keep(
    captured: Capture,
    at: number,
    cause: Cause,
    name: string,
    amount: number,
  ): Promise<Moment> {
    const { store, author, addFile } = this.#around;
    if (name) checkRoom(store.all());
    const state = await fingerprint(captured.document);
    const last = this.#latest();
    if (last?.state === state) {
      if (!name) return last;
      if (!last.name) {
        store.rename(last.id, name);
        return { ...last, name };
      }
    }
    // Another clock can be a little ahead, but this comes after what was there.
    if (last && last.at >= at && last.at - at < MAX_SKEW_MS) at = last.at + 1;
    const id = crypto.randomUUID();
    const holds = holdsOf(captured.files);
    const file = await pack(id, captured.document);
    // Must be here before anyone sees a moment that refers to it.
    const asset = await addFile(file);
    const moment: Moment = {
      ...{ id, asset, bytes: file.length, at, by: author(), cause, name },
      ...{ state, items: captured.ids.size, amount, holds },
    };
    store.add(moment, captured.files);
    const old = outdated(store.all(), Date.now()).filter((other) => other.id !== id);
    if (old.length > 0) store.remove(old.map((other) => other.id));
    return moment;
  }
}

/** Throws when no more moments can be saved by name. */
export function checkRoom(moments: readonly Moment[]): void {
  const named = moments.filter(({ name }) => name !== '');
  const bytes = named.reduce((sum, moment) => sum + moment.bytes, 0);
  if (named.length >= MAX_NAMED || bytes >= MAX_NAMED_BYTES) {
    throw new Error(
      `This board keeps ${MAX_NAMED} saved moments, or ${MAX_NAMED_BYTES / 1024 / 1024} MB of them. Delete one you no longer need first.`,
    );
  }
}
