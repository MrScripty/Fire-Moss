/**
 * Has someone else's models make something, one thing at a time. Answers count
 * only while they are waited for, and only from whoever was asked.
 */
import type { Order } from '../pumas/orders';
import { MAX_ANSWER, WORK_MS, type Ending, type WorkMessage } from './messages';

/** How long the other side has to say anything at all. */
const FIRST_ANSWER_MS = 20_000;
/** Lets their own limit, which explains itself, come first. */
const GRACE_MS = 30_000;

interface Question {
  id: string;
  peer: string;
  name: string;
  order: Order;
  /** How much text has arrived. */
  length: number;
  onText(piece: string): void;
  resolve(asset: string | null): void;
  reject(error: Error): void;
  patience: ReturnType<typeof setTimeout> | undefined;
}

export class Asker {
  #send: (message: WorkMessage, peer: string) => void;
  /** Called with the place in the queue; 0 means that work has begun. */
  #onPlace: (place: number) => void;
  #question: Question | null = null;

  constructor(
    send: (message: WorkMessage, peer: string) => void,
    onPlace: (place: number) => void,
  ) {
    this.#send = send;
    this.#onPlace = onPlace;
  }

  /**
   * Resolves to the hash of the file that was made, or to null when a text is
   * complete or `stop` was called. Rejects with what to tell the person.
   */
  ask(
    who: { peer: string; name: string },
    model: string,
    order: Order,
    onText: (piece: string) => void,
  ): Promise<string | null> {
    if (this.#question) throw new Error('Wait until the last request is done');
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const { peer, name } = who;
      this.#question = {
        ...{ id, peer, name, order, onText, resolve, reject },
        ...{ length: 0, patience: undefined },
      };
      this.#wait(this.#question, FIRST_ANSWER_MS);
      this.#send({ t: 'work-ask', id, model, order }, peer);
    });
  }

  receive(peer: string, message: WorkMessage): void {
    const question = this.#question;
    if (!question || question.peer !== peer || question.id !== message.id) return;
    const isText = question.order.work === 'text';
    switch (message.t) {
      case 'work-place':
        // How long the others in the queue take is not known. One can stop waiting.
        this.#wait(question, message.place === 0 ? WORK_MS + GRACE_MS : null);
        this.#onPlace(message.place);
        break;
      case 'work-text':
        if (!isText) return;
        question.length += message.text.length;
        if (question.length > MAX_ANSWER) this.#giveUp('too-long');
        else question.onText(message.text);
        break;
      case 'work-done':
        // A text has no file, and anything else has one.
        if (isText !== (message.asset === null)) this.#fail('failed');
        else if (isText && question.length === 0) this.#fail('empty');
        else this.#close()?.resolve(message.asset);
        break;
      case 'work-ended':
        this.#fail(message.why);
        break;
    }
  }

  /** The connection to someone ended, and with it whatever they were doing. */
  gone(peer: string): void {
    if (this.#question?.peer === peer) this.#fail('left');
  }

  stop(): void {
    const question = this.#close();
    if (!question) return;
    this.#send({ t: 'work-stop', id: question.id }, question.peer);
    question.resolve(null);
  }

  #wait(question: Question, time: number | null): void {
    clearTimeout(question.patience);
    question.patience = time === null ? undefined : setTimeout(() => this.#giveUp('silent'), time);
  }

  /** Ends it from this side. */
  #giveUp(why: Outcome): void {
    const { id, peer } = this.#question!;
    this.#fail(why);
    this.#send({ t: 'work-stop', id }, peer);
  }

  #fail(why: Outcome): void {
    const question = this.#close();
    question?.reject(new Error(explain(why, question.name)));
  }

  #close(): Question | null {
    const question = this.#question;
    clearTimeout(question?.patience);
    this.#question = null;
    return question;
  }
}

/** What this side notices by itself comes on top of what the other side can say. */
type Outcome = Ending | 'left' | 'silent';

export function explain(why: Outcome, name: string): string {
  switch (why) {
    case 'not-allowed':
      return `${name}’s computer only works for people who can edit this board.`;
    case 'not-offered':
      return `${name} does not offer that model any more. Choose another one.`;
    case 'busy':
      return `${name}’s computer is not done with your last request. Try again in a moment.`;
    case 'full':
      return `Too many people are waiting for ${name}’s computer. Try again later.`;
    case 'stopped':
      return `${name} stopped this.`;
    case 'withdrawn':
      return `${name} stopped offering models, so this was not finished.`;
    case 'slow':
      return `${name}’s computer was not done after ${WORK_MS / 60_000} minutes, so this was stopped.`;
    case 'too-long':
      return 'The answer became too long, so it was cut off.';
    case 'empty':
      return 'The model wrote nothing.';
    case 'unreachable':
      return `Pumas Library does not answer on ${name}’s computer. Ask ${name} to check it.`;
    case 'outdated':
      return `Pumas Library on ${name}’s computer cannot do that yet. ${name} would have to update it.`;
    case 'failed':
      return `Pumas Library on ${name}’s computer could not do that. ${name} can see why.`;
    case 'left':
      return `The connection to ${name} was lost, so this was not finished.`;
    case 'silent':
      return `${name}’s computer did not answer. Try again.`;
  }
}
