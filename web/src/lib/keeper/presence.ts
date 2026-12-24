/**
 * What an app that keeps the board online tells about itself. It is a member
 * of the room like everyone else, but not a person.
 */
import { finite, isRecord, text } from '../decode';

export interface Keeper {
  name: string;
  /** How many files it does not have yet. */
  missing: number;
  /** How many files nobody has who is here, so they may never come. */
  nowhere: number;
  /** Whether it has no room for them. */
  full: boolean;
}

const MAX_NAME = 40;

export function decodeKeeper(state: unknown): Keeper | null {
  if (!isRecord(state) || !isRecord(state.keeper)) return null;
  const name = text(state.keeper.name, MAX_NAME);
  const missing = finite(state.keeper.missing, 0);
  if (!name || missing === null) return null;
  const nowhere = finite(state.keeper.nowhere, 0) ?? 0;
  return { name, missing, nowhere, full: state.keeper.full === true };
}

/** How a keeper is called among people, for example when it is away. */
export function contactName({ name }: Keeper): string {
  const mark = ' (keeper)';
  return name.slice(0, MAX_NAME - mark.length) + mark;
}

/** Names what keeps the board online, such as "Ana's computer and attic". */
export function keptBy(keepers: Iterable<Keeper>): string {
  const names = [...new Set([...keepers].map(({ name }) => name))].sort();
  return new Intl.ListFormat('en').format(names);
}

/** Whether everything on the board can be had from the keepers alone. */
export function keptState(keepers: Iterable<Keeper>): string {
  const all = [...keepers];
  const done = all.filter(({ missing }) => missing === 0);
  if (done.length > 0) {
    const lost = Math.min(...done.map(({ nowhere }) => nowhere));
    const works =
      'Links that you copy from now on work at any time, also when nobody has the board open. ' +
      'Older ones may not, so send a new one.';
    if (lost === 0) return works;
    const missing = lost === 1 ? 'One file is' : `${lost} files are`;
    return `${works} ${missing} missing, because nobody here has ${lost === 1 ? 'it' : 'them'}.`;
  }
  const files = Math.min(...all.map(({ missing }) => missing));
  const some = files === 1 ? 'one file' : `${files} files`;
  return all.every(({ full }) => full)
    ? `It has no room for ${some}. Allow more storage in the app.`
    : `It is still copying ${some}. Keep the board open until it is done.`;
}
