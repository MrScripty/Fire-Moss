/** How moments are talked about in the interface. */
import type { Moment } from './moment';

const times = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dates = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long' });
const years = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

export function timeOf(at: number): string {
  return times.format(at);
}

function dayStart(at: number, daysAgo = 0): number {
  const day = new Date(at);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysAgo).getTime();
}

/** Clocks differ between computers, so the future counts as today. */
export function dayOf(at: number, now: number): string {
  if (at >= dayStart(now)) return 'Today';
  if (at >= dayStart(now, 1)) return 'Yesterday';
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return (sameYear ? dates : years).format(at);
}

/** To follow "the board as it was". */
export function whenWords(at: number, now: number): string {
  const day = dayOf(at, now);
  if (at >= dayStart(now, 1)) return `${day.toLowerCase()} at ${timeOf(at)}`;
  return `on ${day} at ${timeOf(at)}`;
}

/** What to call a moment that has no name. */
export function describe({ cause, by, amount }: Moment): string {
  const who = by || 'someone';
  if (cause === 'delete') return `Before ${who} deleted ${amount} items`;
  if (cause === 'restore') return `Before ${who} brought back an earlier moment`;
  return 'While you worked';
}

export function countWords(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}
