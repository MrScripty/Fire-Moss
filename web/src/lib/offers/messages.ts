/**
 * What members say to each other when one of them does work for the others with
 * the AI models on their computer. Nothing here depends on a browser, so any
 * other program that is a member of the board could answer as well.
 *
 * One member sends `work-ask`. The other answers with any number of
 * `work-place` and `work-text`, and ends with one `work-done` or `work-ended`.
 * All of them carry the id that the asking side made up.
 */
import { assetHash, finite, isRecord, oneOf, text } from '../decode';
import type { Work } from '../pumas/api';
import { MAX_CONTEXT, MAX_PROMPT, SIZE_NAMES, WORKS, type Order } from '../pumas/orders';

/** A model that someone lets the board use, told through presence. */
export interface OfferedModel {
  name: string;
  does: Work[];
}

/** Why work ended without a result. Only these words are passed on, never an error text. */
export const ENDINGS = [
  /** Whoever asks may not change the board. */
  'not-allowed',
  /** The model is not offered, or not for this kind of work. */
  'not-offered',
  /** Work for the same person is not done yet. */
  'busy',
  /** Too many people are waiting. */
  'full',
  /** The person whose computer it is stopped this work. */
  'stopped',
  /** The person whose computer it is offers nothing any more. */
  'withdrawn',
  /** It took longer than is allowed. */
  'slow',
  'too-long',
  'empty',
  /** The program that runs the models does not answer. */
  'unreachable',
  /** It is too old for this kind of work. */
  'outdated',
  'failed',
] as const;
export type Ending = (typeof ENDINGS)[number];

export type WorkMessage =
  | { t: 'work-ask'; id: string; model: string; order: Order }
  /** The result is no longer wanted. */
  | { t: 'work-stop'; id: string }
  /** How many are first, this one included. 0 means that work has begun. */
  | { t: 'work-place'; id: string; place: number }
  /** The next piece of a text that is being written. */
  | { t: 'work-text'; id: string; text: string }
  /** Finished. Anything but text is a file, to be fetched like any other. */
  | { t: 'work-done'; id: string; asset: string | null }
  | { t: 'work-ended'; id: string; why: Ending };

export const MAX_OFFERED = 20;
export const MAX_MODEL_NAME = 200;
/** How long a text can become. */
export const MAX_ANSWER = 50_000;
export const MAX_PIECE = 4_000;
/** People who wait, besides the one whose turn it is. */
export const MAX_WAITING = 8;
/** How long one piece of work may take. */
export const WORK_MS = 10 * 60_000;

const MAX_ID = 64;

export function decodeOffer(value: unknown): OfferedModel[] {
  if (!Array.isArray(value)) return [];
  const offered = new Map<string, OfferedModel>();
  for (const each of value.slice(0, MAX_OFFERED)) {
    const name = isRecord(each) ? text(each.name, MAX_MODEL_NAME) : null;
    if (!name || !Array.isArray(each.does)) continue;
    const does = WORKS.filter((work) => each.does.includes(work));
    if (does.length > 0) offered.set(name, { name, does });
  }
  return [...offered.values()];
}

/** Returns null for anything that is not exactly one of the messages above. */
export function decodeWorkMessage(value: Record<string, unknown>): WorkMessage | null {
  const id = text(value.id, MAX_ID);
  if (!id) return null;
  switch (value.t) {
    case 'work-ask': {
      const model = text(value.model, MAX_MODEL_NAME);
      const order = decodeOrder(value.order);
      return model && order ? { t: 'work-ask', id, model, order } : null;
    }
    case 'work-stop':
      return { t: 'work-stop', id };
    case 'work-place': {
      const place = finite(value.place, 0, MAX_WAITING);
      return Number.isInteger(place) ? { t: 'work-place', id, place: place! } : null;
    }
    case 'work-text': {
      const piece = text(value.text, MAX_PIECE);
      // Half a character would be stored differently by everyone on the board.
      return piece && !HALF_CHARACTER.test(piece) ? { t: 'work-text', id, text: piece } : null;
    }
    case 'work-done': {
      const asset = value.asset === null ? null : assetHash(value.asset);
      return asset || value.asset === null ? { t: 'work-done', id, asset } : null;
    }
    case 'work-ended': {
      if (!text(value.why, MAX_ID)) return null;
      // Whatever a later version calls it, the work has ended.
      return { t: 'work-ended', id, why: oneOf(value.why, ENDINGS) ?? 'failed' };
    }
    default:
      return null;
  }
}

function decodeOrder(value: unknown): Order | null {
  if (!isRecord(value)) return null;
  const prompt = text(value.prompt, MAX_PROMPT);
  if (!prompt?.trim()) return null;
  switch (value.work) {
    case 'text': {
      const context = text(value.context, MAX_CONTEXT);
      return context === null ? null : { work: 'text', prompt, context };
    }
    case 'image': {
      const size = oneOf(value.size, SIZE_NAMES);
      return size && { work: 'image', prompt, size };
    }
    case 'speech':
      return { work: 'speech', prompt };
    default:
      return null;
  }
}

const HALF_CHARACTER = /\p{Surrogate}/u;

/** Cuts a text into pieces that fit into messages, without cutting characters in half. */
export function pieces(written: string): string[] {
  const whole = written.toWellFormed();
  const cut: string[] = [];
  for (let from = 0; from < whole.length;) {
    let to = Math.min(from + MAX_PIECE, whole.length);
    if (to < whole.length && HALF_CHARACTER.test(whole.slice(from, to))) to -= 1;
    cut.push(whole.slice(from, to));
    from = to;
  }
  return cut;
}

/**
 * What others see of a model's id. Some programs name models after the file
 * they are in, and where that is on the computer is nobody's business.
 */
export function publicName(id: string): string {
  const path = /^(?:[/~\\]|[a-z]:[\\/]|file:)/i.test(id);
  const name = path ? (id.split(/[\\/]/).findLast(Boolean) ?? '') : id;
  return name.slice(0, MAX_MODEL_NAME);
}
