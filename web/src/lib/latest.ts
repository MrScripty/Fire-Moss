interface Closable {
  close(): void;
}

/**
 * Opens one thing at a time, for whoever asked last. What was asked for before
 * that is closed as soon as it is open, as opening it cannot be interrupted.
 */
export class Latest<T extends Closable> {
  #wanted = 0;
  #opening: Promise<unknown> = Promise.resolve();

  /** Resolves to null, whether or not opening worked, when something else is wanted by then. */
  open(start: () => Promise<T>): Promise<T | null> {
    this.#wanted += 1;
    const mine = this.#wanted;
    const isWanted = () => mine === this.#wanted;
    const opening = this.#opening.then(async () => {
      if (!isWanted()) return null;
      try {
        const opened = await start();
        if (isWanted()) return opened;
        opened.close();
      } catch (error) {
        if (isWanted()) throw error;
      }
      return null;
    });
    // The next one has to wait for this to end, however it ends.
    this.#opening = opening.catch(() => {});
    return opening;
  }

  /** Nothing is wanted any more. */
  forget(): void {
    this.#wanted += 1;
  }
}
