/**
 * Does work for others with the models on this computer: decides who may ask,
 * keeps the queue, and ends whatever takes too long or is no longer wanted.
 *
 * Everyone who asks is a stranger to it. Whatever they send has been decoded,
 * but only what is checked here protects this computer.
 */
import { PumasError } from '../pumas/api';
import type { Order } from '../pumas/orders';
import {
  MAX_ANSWER,
  MAX_WAITING,
  pieces,
  WORK_MS,
  type Ending,
  type OfferedModel,
  type WorkMessage,
} from './messages';

/** Something that someone wants to have done here. */
export interface Job {
  readonly id: string;
  readonly peer: string;
  /** Who asks, as they call themselves. */
  readonly name: string;
  readonly model: string;
  readonly order: Order;
}

export interface Surroundings {
  send(message: WorkMessage, peer: string): void;
  /** What someone calls themselves, if they are here and can edit. */
  guest(peer: string): string | null;
  /** What is offered at this moment. */
  offered(): readonly OfferedModel[];
  /** Whether the owner of this computer has work of their own to do. */
  busy(): boolean;
  /** Settles only when nothing of the work goes on. */
  run(job: Job, onText: (piece: string) => void, signal: AbortSignal): Promise<Blob | null>;
  /** Makes a file available to the board and returns its hash. */
  store(file: Blob): Promise<string>;
  /** `jobs` are different ones now. */
  changed(): void;
  /** Work failed for a reason that only the owner of this computer should read. */
  failed(job: Job, reason: string): void;
}

/** How often written text is passed on, so that it goes out in fewer messages. */
const WRITE_MS = 120;

export class Host {
  #around: Surroundings;
  #waiting: Job[] = [];
  #running: { job: Job; abort: AbortController } | null = null;
  /** Whether a job goes on here. One that was stopped needs a moment to end. */
  #occupied = false;
  /** What everyone who waits was told last. */
  #places = new Map<Job, number>();

  constructor(around: Surroundings) {
    this.#around = around;
  }

  /** The one that has begun, if any, comes first. */
  get jobs(): readonly Job[] {
    return this.#running ? [this.#running.job, ...this.#waiting] : [...this.#waiting];
  }

  isRunning(job: Job): boolean {
    return this.#running?.job === job;
  }

  receive(peer: string, message: WorkMessage): void {
    if (message.t === 'work-ask') this.#ask(peer, message);
    else if (message.t === 'work-stop') {
      const job = this.jobs.find((each) => each.peer === peer && each.id === message.id);
      if (job) this.end(job, null);
    }
  }

  #ask(peer: string, { id, model, order }: WorkMessage & { t: 'work-ask' }): void {
    const refuse = (why: Ending) => this.#around.send({ t: 'work-ended', id, why }, peer);
    const name = this.#around.guest(peer);
    if (name === null) return refuse('not-allowed');
    const job: Job = { id, peer, name, model, order };
    if (!this.#isOffered(job)) return refuse('not-offered');
    // With one for each person, first come first served is fair.
    if (this.jobs.some((each) => each.peer === peer)) return refuse('busy');
    if (this.#waiting.length >= MAX_WAITING) return refuse('full');
    this.#waiting.push(job);
    this.next();
  }

  #isOffered({ model, order }: Job): boolean {
    return this.#around
      .offered()
      .some(({ name, does }) => name === model && does.includes(order.work));
  }

  /** Begins the next job if nothing is in the way. Call it when `busy` may have changed. */
  next(): void {
    // Whatever changed in the meantime, nothing begins that is not offered now.
    this.recheck('not-offered');
    if (!this.#occupied && !this.#around.busy()) {
      const job = this.#waiting.shift();
      if (job) void this.#run(job);
    }
    this.#tellPlaces();
    this.#around.changed();
  }

  async #run(job: Job): Promise<void> {
    const abort = new AbortController();
    const { signal } = abort;
    this.#running = { job, abort };
    this.#occupied = true;
    this.#around.send({ t: 'work-place', id: job.id, place: 0 }, job.peer);

    let written = '';
    let length = 0;
    const pass = () => {
      for (const text of pieces(written)) {
        this.#around.send({ t: 'work-text', id: job.id, text }, job.peer);
      }
      written = '';
    };
    const passing = setInterval(pass, WRITE_MS);
    const patience = setTimeout(() => {
      this.#around.failed(job, `it took longer than ${WORK_MS / 60_000} minutes`);
      this.end(job, 'slow');
    }, WORK_MS);
    try {
      const file = await this.#around.run(
        job,
        (piece) => {
          if (signal.aborted) return;
          written += piece.slice(0, MAX_ANSWER - length);
          length += piece.length;
          if (length <= MAX_ANSWER) return;
          pass();
          this.end(job, 'too-long');
        },
        signal,
      );
      if (signal.aborted) return;
      pass();
      const asset = file && (await this.#around.store(file));
      if (signal.aborted) return;
      this.#running = null;
      this.#around.send({ t: 'work-done', id: job.id, asset }, job.peer);
    } catch (error) {
      if (signal.aborted) return;
      pass();
      this.#around.failed(job, error instanceof Error ? error.message : String(error));
      this.end(job, error instanceof PumasError ? error.problem : 'failed');
    } finally {
      clearInterval(passing);
      clearTimeout(patience);
      this.#occupied = false;
      this.next();
    }
  }

  /** Ends a job. Without a reason, whoever asked is not told, as they are gone or know. */
  end(job: Job, why: Ending | null): void {
    if (this.isRunning(job)) {
      const { abort } = this.#running!;
      this.#running = null;
      abort.abort();
    } else if (this.#waiting.includes(job)) {
      this.#waiting = this.#waiting.filter((each) => each !== job);
    } else return;
    if (why) this.#around.send({ t: 'work-ended', id: job.id, why }, job.peer);
    this.#tellPlaces();
    this.#around.changed();
  }

  /** Someone left, or came back as someone who may do less. */
  leave(peer: string): void {
    for (const job of this.jobs) if (job.peer === peer) this.end(job, null);
  }

  /** Ends what is no longer offered. */
  recheck(why: Ending): void {
    // Those who wait first, so that none of them begins.
    for (const job of [...this.jobs].reverse()) if (!this.#isOffered(job)) this.end(job, why);
  }

  #tellPlaces(): void {
    const before = this.#places;
    this.#places = new Map(this.#waiting.map((job, index) => [job, index + 1]));
    for (const [job, place] of this.#places) {
      if (before.get(job) === place) continue;
      this.#around.send({ t: 'work-place', id: job.id, place }, job.peer);
    }
  }
}
