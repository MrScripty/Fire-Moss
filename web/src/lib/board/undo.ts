/**
 * Undo that leaves nothing incomplete.
 *
 * When two people change the same field at the same moment, Yjs keeps one of
 * the values. If the person whose value was kept then undoes that change, Yjs
 * takes it away, but does not put the earlier value back, because the other
 * person's change came after it as well. The field is then gone for everyone,
 * and an item without a position cannot be shown.
 *
 * So each step of the history also notes what was there before it, and an undo
 * or redo writes back what it would otherwise leave missing. It does so in the
 * same transaction: others never see an incomplete item, and the repair is
 * taken back together with the step that needed it.
 */
import * as Y from 'yjs';

/** As Yjs itself writes the type of any shared value. */
type Shared = Y.AbstractType<any>;

type Path = readonly string[];

type Note =
  | { kind: 'map'; fields: Map<string, Note> }
  | { kind: 'text'; text: string }
  | { kind: 'plain'; value: unknown };

/** What was at each place that a step changed; null where there was nothing. */
type Notes = Map<string, { path: Path; was: Note | null }>;

const NOTES = Symbol('notes');

/** Changes this soon after each other are one step, like the letters of a word. */
const TOGETHER_MS = 500;

const keyOf = (path: Path) => JSON.stringify(path);

export class BoardHistory extends Y.UndoManager {
  #root: Y.Map<unknown>;
  #stopWatching: () => void;
  #repair: () => void;
  /** What the change that is being recorded replaced. */
  #latest: { path: Path; was: Note | null }[] = [];
  /** Holds back the news of an undo until the document has settled. */
  #held: (() => void)[] | null = null;
  /** The action that keeps the current step open. */
  #action: symbol | null = null;

  /** `repair` runs first after each undo and redo, for what has a better remedy than the earlier value. */
  constructor(
    root: Y.Map<unknown> | Y.Map<Y.Map<unknown>>,
    trackedOrigins: Set<unknown>,
    repair: () => void = () => {},
  ) {
    super(root, { trackedOrigins, captureTimeout: TOGETHER_MS });
    this.#root = root as Y.Map<unknown>;
    this.#repair = repair;
    const watch = (events: Y.YEvent<Shared>[], { origin }: Y.Transaction) => {
      if (this.trackedOrigins.has(origin)) this.#latest = events.flatMap(replaced);
    };
    this.#root.observeDeep(watch);
    this.#stopWatching = () => this.#root.unobserveDeep(watch);
    const note = ({ stackItem }: { stackItem: { meta: Map<unknown, unknown> } }) =>
      this.#note(stackItem.meta);
    this.on('stack-item-added', note);
    this.on('stack-item-updated', note);
  }

  override destroy(): void {
    this.#stopWatching();
    super.destroy();
  }

  override undo() {
    return this.#whole('undoing', () => super.undo());
  }

  override redo() {
    return this.#whole('redoing', () => super.redo());
  }

  /** Makes the next change a new step, except during an action. */
  checkpoint(): void {
    if (!this.#action) this.stopCapturing();
  }

  /**
   * Makes everything until the returned function is called one step, however
   * long that takes, apart from what came before and what comes after. Another
   * action ends this one.
   */
  begin(): () => void {
    const action = Symbol('action');
    this.#action = action;
    this.captureTimeout = Infinity;
    this.stopCapturing();
    return () => {
      if (this.#action !== action) return;
      this.#action = null;
      this.captureTimeout = TOGETHER_MS;
      this.stopCapturing();
    };
  }

  /**
   * Counts the next change to the same step as the last one, however long ago
   * that was, unless a new step was asked for since.
   */
  resume(): void {
    if (this.lastChange > 0) this.lastChange = Date.now();
  }

  /** Text editors move their cursor on this, for which they need the new text. */
  override emit(...event: Parameters<Y.UndoManager['emit']>): void {
    if (this.#held && event[0] === 'stack-item-popped') this.#held.push(() => super.emit(...event));
    else super.emit(...event);
  }

  #whole(direction: 'undoing' | 'redoing', step: () => ReturnType<Y.UndoManager['undo']>) {
    const steps = direction === 'undoing' ? this.undoStack : this.redoStack;
    if (steps.length === 0) return null;
    const before = [...steps];
    const held: (() => void)[] = (this.#held = []);
    try {
      return this.doc.transact((transaction) => {
        try {
          return step();
        } finally {
          // Also when Yjs fails halfway, which it does in rare cases when it
          // looks for something that it has already cleaned up.
          this.#settle(transaction, before[steps.length]);
          // Yjs records the whole transaction when it ends, and then has to
          // know that this is not a new change.
          this[direction] = true;
        }
      }, this);
    } finally {
      this[direction] = false;
      this.#held = null;
      for (const tell of held) tell();
    }
  }

  #settle(transaction: Y.Transaction, taken: Y.UndoManager['undoStack'][number] | undefined): void {
    if (!taken || transaction.changed.size === 0) return;
    this.#repair();
    const notes: Notes = taken.meta.get(NOTES) ?? new Map();
    for (const { path, was } of notes.values()) this.#complete(transaction, notes, path, was);
  }

  /** Changes soon after each other are one step. What counts is what was there before the first. */
  #note(meta: Map<unknown, unknown>): void {
    const notes = (meta.get(NOTES) as Notes | undefined) ?? new Map();
    meta.set(NOTES, notes);
    for (const one of this.#latest) {
      const known = one.path.some((_, index) => notes.has(keyOf(one.path.slice(0, index + 1))));
      if (!known) notes.set(keyOf(one.path), one);
    }
  }

  /** Puts back what was at `path`, if the step that was just taken back lost it. */
  #complete(transaction: Y.Transaction, notes: Notes, path: Path, was: Note | null): void {
    if (!was) return;
    const map = this.#mapAt(path.slice(0, -1));
    const key = path.at(-1)!;
    if (!map) return;
    if (!map.has(key)) {
      // Otherwise someone else took it away, and meant to.
      const lost = isNew(transaction, map) || transaction.changed.get(map as Shared)?.has(key);
      if (!lost) return;
      map.set(key, was.kind === 'map' ? new Y.Map() : contentOf(was));
    }
    const now = map.get(key);
    if (was.kind !== 'map' || !(now instanceof Y.Map) || !isNew(transaction, now)) return;
    for (const [field, note] of was.fields) {
      const inner = [...path, field];
      // The step has its own note about this one, from before it changed.
      if (!notes.has(keyOf(inner))) this.#complete(transaction, notes, inner, note);
    }
  }

  #mapAt(path: Path): Y.Map<unknown> | null {
    let map: Y.Map<unknown> = this.#root;
    for (const key of path) {
      const next = map.get(key);
      if (!(next instanceof Y.Map)) return null;
      map = next;
    }
    return map;
  }
}

function contentOf(note: Exclude<Note, { kind: 'map' }>): unknown {
  return note.kind === 'text' ? new Y.Text(note.text) : note.value;
}

function isNew({ beforeState }: Y.Transaction, { _item: item }: Y.Map<unknown>): boolean {
  return item !== null && item.id.clock >= (beforeState.get(item.id.client) ?? 0);
}

function replaced(event: Y.YEvent<Shared>): { path: Path; was: Note | null }[] {
  if (!(event instanceof Y.YMapEvent)) return [];
  return [...event.keys].map(([key, { action, oldValue }]) => ({
    path: [...event.path.map(String), key],
    was: action === 'add' ? null : noteOf(oldValue, event),
  }));
}

/** Reads a value that was just deleted, which Yjs only offers for plain ones. */
function noteOf(value: unknown, event: Y.YEvent<Shared>): Note {
  if (value instanceof Y.Map) {
    const fields = new Map<string, Note>();
    for (const [key, last] of value._map) {
      let item: Y.Item | null = last;
      while (item && event.adds(item)) item = item.left;
      if (item && event.deletes(item)) {
        fields.set(key, noteOf(item.content.getContent().at(-1), event));
      }
    }
    return { kind: 'map', fields };
  }
  if (value instanceof Y.Text) {
    let text = '';
    for (let item = value._start; item; item = item.right) {
      if (item.content instanceof Y.ContentString && event.deletes(item) && !event.adds(item)) {
        text += item.content.str;
      }
    }
    return { kind: 'text', text };
  }
  return { kind: 'plain', value };
}
