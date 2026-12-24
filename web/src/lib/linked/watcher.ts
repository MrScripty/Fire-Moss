/**
 * Notices when files have been saved.
 *
 * Programs write large files in steps, empty them first, or write another file
 * and rename it. So a change only counts once the file has kept the same size
 * and time for a while, and what was read is thrown away if the file changed
 * during the reading.
 *
 * This knows nothing about the board or about browsers, so that it can be
 * tested with made-up files.
 */
export interface FoundFile {
  name: string;
  /** Its size and time come without reading the content. */
  open(): Promise<File>;
}

/** How a file looked when it was last read. */
export interface Signature {
  size: number;
  modified: number;
}

/** How long a file must stay the same before it is read. */
export const QUIET_MS = 1_500;
/** Programs empty a file before they fill it, so one without content gets more time. */
export const EMPTY_QUIET_MS = 10_000;

interface Waiting extends Signature {
  since: number;
}

export interface CheckResult {
  /** Whether to look again soon, because something is being written. */
  waiting: boolean;
  /** Names of files that could not be read this time. */
  unreadable: string[];
}

export class Watcher {
  readonly #deliver: (file: File) => Promise<void>;
  readonly #seen: Map<string, Signature>;
  readonly #now: () => number;
  #waiting = new Map<string, Waiting>();

  /**
   * `deliver` gets each new or changed file, one at a time. It must not reject;
   * a file is not offered again until it changes. `seen` is what was delivered
   * in earlier sessions, and is kept up to date.
   */
  constructor(
    deliver: (file: File) => Promise<void>,
    seen: Map<string, Signature> = new Map(),
    now: () => number = Date.now,
  ) {
    this.#deliver = deliver;
    this.#seen = seen;
    this.#now = now;
  }

  async check(files: FoundFile[], signal?: AbortSignal): Promise<CheckResult> {
    const unreadable: string[] = [];
    const present = new Set(files.map(({ name }) => name));
    for (const name of [...this.#waiting.keys()]) {
      if (!present.has(name)) this.#waiting.delete(name);
    }
    for (const file of files) {
      if (signal?.aborted) break;
      try {
        await this.#look(file, signal);
      } catch {
        // It is locked, was renamed just now, or changed while it was read.
        this.#waiting.delete(file.name);
        unreadable.push(file.name);
      }
    }
    return { waiting: this.#waiting.size > 0, unreadable };
  }

  async #look({ name, open }: FoundFile, signal?: AbortSignal): Promise<void> {
    const file = await open();
    const found = signatureOf(file);
    if (isSame(this.#seen.get(name), found)) {
      this.#waiting.delete(name);
      return;
    }
    const before = this.#waiting.get(name);
    if (!before || !isSame(before, found)) {
      this.#waiting.set(name, { ...found, since: this.#now() });
      return;
    }
    const quiet = found.size === 0 ? EMPTY_QUIET_MS : QUIET_MS;
    if (this.#now() - before.since < quiet) return;

    const content = await file.arrayBuffer();
    if (!isSame(signatureOf(await open()), found) || content.byteLength !== found.size) {
      this.#waiting.delete(name);
      throw new Error('it changed while it was read');
    }
    if (signal?.aborted) return;
    this.#waiting.delete(name);
    this.#seen.set(name, found);
    // One that stays empty is left alone until there is something in it.
    if (found.size === 0) return;
    await this.#deliver(
      new File([content], name, { type: file.type, lastModified: found.modified }),
    );
  }
}

export function signatureOf(file: File): Signature {
  return { size: file.size, modified: file.lastModified };
}

function isSame(a: Signature | undefined, b: Signature): boolean {
  return a !== undefined && a.size === b.size && a.modified === b.modified;
}
