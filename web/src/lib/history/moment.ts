/** Earlier states of the board: what is listed about them, and how long they are kept. */
import { assetHash, finite, isRecord, oneOf, text } from '../decode';
import { MAX_FILE_BYTES } from './pack';

/** Why a moment was kept: by the way, by hand, or because of what came next. */
export const CAUSES = ['work', 'saved', 'delete', 'restore'] as const;
export type Cause = (typeof CAUSES)[number];

export interface Moment {
  id: string;
  /** The file with what was on the board, by hash. */
  asset: string;
  bytes: number;
  at: number;
  /** Who saved it, or whose change came next. For the others it says little. */
  by: string;
  cause: Cause;
  /** Empty for one that nobody named. Named ones are kept until someone deletes them. */
  name: string;
  /** Tells whether anything on the board differs from another moment. */
  state: string;
  /** How many items were on the board. */
  items: number;
  /** For `delete`: how many items went. */
  amount: number;
  /** The start of the hash of every file that was on the board, back to back. */
  holds: string;
}

export const MAX_NAME = 80;
const MAX_AUTHOR = 40;
/** Far more than are ever kept. Others can write any number of them. */
export const MAX_READ = 500;
const MAX_TIME = 4_102_444_800_000;
/** As much of a hash as is needed to tell the files of one board apart. */
const PREFIX = 8;
const MAX_FILES = 10_000;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HOLDS = /^[0-9a-f]*$/;

/** Returns null when the entry is damaged or from a newer version. */
export function decodeMoment(id: string, value: unknown): Moment | null {
  if (!ID.test(id) || !isRecord(value)) return null;
  const asset = assetHash(value.asset);
  const bytes = finite(value.bytes, 1, MAX_FILE_BYTES);
  const at = finite(value.at, 0, MAX_TIME);
  const cause = oneOf(value.cause, CAUSES);
  const state = text(value.state, 64);
  const holds = text(value.holds, PREFIX * MAX_FILES);
  if (!asset || bytes === null || at === null || !cause || !state) return null;
  if (holds === null || holds.length % PREFIX !== 0 || !HOLDS.test(holds)) return null;
  return {
    ...{ id, asset, bytes, at, cause, state, holds },
    by: text(value.by, MAX_AUTHOR) ?? '',
    name: text(value.name, MAX_NAME) ?? '',
    items: finite(value.items, 0) ?? 0,
    amount: finite(value.amount, 0) ?? 0,
  };
}

export function encodeMoment({ id: _, ...moment }: Moment): Record<string, unknown> {
  return { ...moment, by: moment.by.slice(0, MAX_AUTHOR), name: moment.name.slice(0, MAX_NAME) };
}

export function holdsOf(files: readonly string[]): string {
  if (files.length > MAX_FILES) throw new Error('There are too many files on this board');
  return files.map((hash) => hash.slice(0, PREFIX)).join('');
}

/** Which of these files a set of moments needs. */
export function neededBy(moments: Iterable<Moment>): (hash: string) => boolean {
  const starts = new Set<string>();
  for (const { holds } of moments) {
    for (let at = 0; at < holds.length; at += PREFIX) starts.add(holds.slice(at, at + PREFIX));
  }
  return (hash) => starts.has(hash.slice(0, PREFIX));
}

export function byTime(a: Moment, b: Moment): number {
  return a.at - b.at || (a.id < b.id ? -1 : 1);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Every one of them for a while, then one an hour, then one a day. */
const KEEP_ALL = 4 * HOUR;
const KEEP_HOURLY = DAY;
const KEEP_DAILY = 31 * DAY;
export const MAX_AUTOMATIC = 80;
const MAX_AUTOMATIC_BYTES = 60 * 1024 * 1024;
export const MAX_NAMED = 100;
export const MAX_NAMED_BYTES = 200 * 1024 * 1024;

/**
 * Which moments are no longer worth keeping. Everyone comes to the same answer,
 * as the hours and days are those of the clock and not of whoever asks.
 */
export function outdated(moments: Iterable<Moment>, now: number): Moment[] {
  const automatic = [...moments].filter(({ name }) => name === '').sort(byTime);
  const gone = new Set<Moment>();
  const best = new Map<string, Moment>();
  for (const moment of automatic) {
    const age = now - moment.at;
    if (age < KEEP_ALL) continue;
    if (age >= KEEP_DAILY) {
      gone.add(moment);
      continue;
    }
    const [unit, name] = age < KEEP_HOURLY ? [HOUR, 'hour'] : [DAY, 'day'];
    const span = `${name} ${Math.floor(moment.at / unit)}`;
    const other = best.get(span);
    // What was there before a lot was deleted is looked for the most.
    if (other && other.cause === 'delete' && moment.cause !== 'delete') gone.add(moment);
    else {
      if (other) gone.add(other);
      best.set(span, moment);
    }
  }
  const left = automatic.filter((moment) => !gone.has(moment));
  let bytes = left.reduce((sum, moment) => sum + moment.bytes, 0);
  while (left.length > MAX_AUTOMATIC || (bytes > MAX_AUTOMATIC_BYTES && left.length > 1)) {
    const oldest = left.shift()!;
    bytes -= oldest.bytes;
    gone.add(oldest);
  }
  return [...gone];
}
