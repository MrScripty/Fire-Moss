/**
 * Whom this browser has met on a board, by name, so that someone who replaces
 * the link can say which of the people who are away may come back.
 */
import { finite, isRecord, text } from '../decode';

export interface Contact {
  /** What they called themselves. */
  name: string;
  seenAt: number;
}

const MAX_CONTACTS = 256;

export class Contacts {
  #known = new Map<string, Contact>();

  /** Ignores whatever is damaged. */
  constructor(stored?: unknown) {
    if (!isRecord(stored)) return;
    for (const [id, value] of Object.entries(stored).slice(0, MAX_CONTACTS)) {
      if (!isRecord(value)) continue;
      const name = text(value.name, 40);
      const seenAt = finite(value.seenAt, 0, 1e15);
      if (name && seenAt !== null) this.#known.set(id, { name, seenAt });
    }
  }

  /** Returns whether this is news worth storing. */
  meet(id: string, name: string, now = Date.now()): boolean {
    const before = this.#known.get(id);
    this.#known.set(id, { name, seenAt: now });
    return before?.name !== name;
  }

  get(id: string): Contact | null {
    return this.#known.get(id) ?? null;
  }

  /** Only of those who can still return. */
  toStore(members: Iterable<string>): Record<string, Contact> {
    const kept: Record<string, Contact> = {};
    for (const id of members) {
      const contact = this.#known.get(id);
      if (contact) kept[id] = contact;
    }
    return kept;
  }
}
