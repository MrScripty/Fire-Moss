/**
 * When to keep a moment by itself, and who does it.
 *
 * Everyone at work could, and nobody can be asked. So people take turns by id:
 * the first one does it as soon as it is due, and each next one only if nothing
 * came of that for a while. This also works when the first one has an older
 * version of the app, or may not change the board.
 */
const MINUTE = 60_000;
export const EVERY_MS = 10 * MINUTE;
const TURN_MS = MINUTE;
const MAX_TURNS = 10;
/** Nobody moved or typed anything for this long, so nothing is half done. */
const QUIET_MS = 4000;
/** A busy group may never pause that long. */
const SHORT_QUIET_MS = 700;

export interface Situation {
  /** How long ago the last moment was, or the first change after it. */
  age: number;
  /** How long ago anyone changed something. */
  quiet: number;
  /** How many of the others take their turn first. */
  turn: number;
}

export function isDue({ age, quiet, turn }: Situation): boolean {
  const late = age - EVERY_MS - Math.min(turn, MAX_TURNS) * TURN_MS;
  return late >= 0 && quiet >= (late < EVERY_MS ? QUIET_MS : SHORT_QUIET_MS);
}

export function turnOf(me: string, others: Iterable<string>): number {
  return [...others].filter((other) => other < me).length;
}

/** Whether so much goes at once that someone may want it back later. */
export function isDrastic(gone: number, total: number): boolean {
  return gone >= 10 || (gone >= 3 && gone * 2 >= total);
}
