/** What this browser remembers about comments: who wrote here, what was read, and choices. */
import { text } from '../decode';

const AUTHOR = 'fire-moss:author';
const PINS = 'fire-moss:pins';
const read = (room: string) => `fire-moss:read:${room}`;
/** Far more than a board shows; keeps the browser's storage from filling up. */
const MAX_READ = 20_000;

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.warn('The browser does not let this page remember things', error);
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn('This will not be remembered', error);
  }
}

let author: string | null = null;

/**
 * Tells comments written in this browser from others, to offer changing them.
 * It says nothing about who a person is: everyone on the board can see it.
 */
export function authorId(): string {
  author ??= text(load(AUTHOR), 64);
  if (!author) {
    author = crypto.randomUUID();
    save(AUTHOR, author);
  }
  return author;
}

export function loadRead(room: string): string[] {
  try {
    const value: unknown = JSON.parse(load(read(room)) ?? '[]');
    return Array.isArray(value) ? value.filter((id) => text(id, 64) !== null) : [];
  } catch {
    return [];
  }
}

/** Adds to what is there, because another tab may have the same board open. */
export function saveRead(room: string, ids: Iterable<string>): void {
  const all = [...new Set([...loadRead(room), ...ids])];
  save(read(room), JSON.stringify(all.slice(-MAX_READ)));
}

/** The room of a board changes when its link is replaced. */
export function moveRead(from: string, to: string): void {
  saveRead(to, loadRead(from));
}

export function isReadKey(room: string, key: string | null): boolean {
  return key === read(room);
}

export function loadShown(): boolean {
  return load(PINS) !== 'hidden';
}

export function saveShown(shown: boolean): void {
  save(PINS, shown ? 'shown' : 'hidden');
}
