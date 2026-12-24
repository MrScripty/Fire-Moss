/** The connection to Pumas Library on this computer, and the one job it is doing. */
import { BRIDGE_ADDRESS, checkAddress, listModels, type PumasModel, type Work } from './api';

const KEY = 'fire-moss:pumas-address';

export class Pumas {
  connected = $state(false);
  connecting = $state(false);
  models = $state.raw<PumasModel[]>([]);
  working = $state<Work | null>(null);
  address = $state(localStorage.getItem(KEY) ?? BRIDGE_ADDRESS);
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

  /** Runs one job. Resolves to null when it was stopped with `stop`. */
  async run<T>(work: Work, job: (address: string, signal: AbortSignal) => Promise<T>) {
    if (this.working) throw new Error('Pumas is still working on something else');
    const abort = new AbortController();
    this.#abort = abort;
    this.working = work;
    try {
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
}
