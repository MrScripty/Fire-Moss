/** The connection to Pumas Library on this computer, and the one job it is doing. */
import { BRIDGE_ADDRESS, checkAddress, listModels, type PumasModel, type Work } from './api';

const KEY = 'fire-moss:pumas-address';

export class Pumas {
  connected = $state(false);
  connecting = $state(false);
  models = $state.raw<PumasModel[]>([]);
  working = $state<Work | null>(null);
  address = $state(localStorage.getItem(KEY) ?? BRIDGE_ADDRESS);
  /** Settles when what someone else is having done on this computer is really over. */
  guest = $state.raw<Promise<void> | null>(null);
  #abort: AbortController | null = null;

  /** Browsers may ask for permission, so only call this when someone wants it. */
  async connect(address = this.address): Promise<void> {
    const checked = checkAddress(address);
    this.connecting = true;
    try {
      this.models = await listModels(checked, AbortSignal.timeout(60_000));
      this.address = checked;
      this.connected = true;
      localStorage.setItem(KEY, checked);
    } catch (error) {
      this.connected = false;
      throw error;
    } finally {
      this.connecting = false;
    }
  }

  modelsFor(work: Work): PumasModel[] {
    return this.models.filter(({ does }) => does === null || does.includes(work));
  }

  /**
   * Runs one job. Resolves to null when it was stopped with `stop`. It waits
   * for a job of someone else that has begun, and no other begins before it.
   */
  async run<T>(work: Work, job: (address: string, signal: AbortSignal) => Promise<T>) {
    if (this.working) throw new Error('Pumas is still working on something else');
    const abort = new AbortController();
    this.#abort = abort;
    this.working = work;
    try {
      if (this.guest) await Promise.race([this.guest, aborted(abort.signal)]);
      return await job(this.address, abort.signal);
    } catch (error) {
      if (abort.signal.aborted) return null;
      throw error;
    } finally {
      this.working = null;
      this.#abort = null;
    }
  }

  stop(): void {
    this.#abort?.abort();
  }

  /** Runs one job for someone else. The caller makes sure that nothing else is running. */
  async lend<T>(job: (address: string) => Promise<T>): Promise<T> {
    const work = job(this.address);
    const over = work.then(
      () => {},
      () => {},
    );
    this.guest = over;
    try {
      return await work;
    } finally {
      if (this.guest === over) this.guest = null;
    }
  }
}

/** Rejects once the signal says stop, and never does anything else. */
export function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const stop = () => reject(signal.reason as Error);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}
