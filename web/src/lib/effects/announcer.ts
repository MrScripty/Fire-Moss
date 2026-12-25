/** Decides which changes to the board are worth showing and hearing. */
import type { ChangedBy } from '../board/board';
import type { Item } from '../board/items';
import type { Draft } from '../canvas/gestures';
import type { Workspace } from '../workspace.svelte';
import { comingsOf, type Change, type Comings } from './comings';
import { effects } from './effects.svelte';
import { playCue, type SoundCue } from './sounds';

/** After someone connects, what comes in was made earlier. */
const CATCH_UP_MS = 3000;
/** More than people add in one go. This is a board being restored, or catching up. */
const MANY_AT_ONCE = 24;

export type Around = Pick<Workspace, 'board' | 'occasion' | 'quiet' | 'session'>;

export class Announcer {
  /** Shows them on the board. Called before the page changes. */
  show: ((comings: Comings, by: ChangedBy) => void) | null = null;
  /** Clears what is left of the end of items that are here again, however they came back. */
  forget: ((items: Item[]) => void) | null = null;
  /** What the gesture that is about to end drew, which is on screen already. */
  draft: Draft | null = null;
  #workspace: Around;
  #settledAt = performance.now() + CATCH_UP_MS;
  #cue: SoundCue | null = null;
  /** The step of the undo history that was heard last: one for each thing people do. */
  #heard: unknown = null;
  readonly close: () => void;

  constructor(workspace: Around) {
    this.#workspace = workspace;
    this.close = workspace.session.on('peer-up', () => {
      this.#settledAt = performance.now() + CATCH_UP_MS;
    });
  }

  tell(changes: readonly Change[], by: ChangedBy): void {
    this.forget?.(changes.flatMap(({ before, after }) => (after && !before ? [after] : [])));
    if (this.#workspace.quiet) return;
    const comings = comingsOf(changes);
    if (by === 'me') this.#listen(comings);
    if (by === 'others') {
      const late = performance.now() < this.#settledAt || comings.added.length > MANY_AT_ONCE;
      if (late) return;
    }
    if (!effects.animations || document.hidden) return;
    comings.added = comings.added.filter((item) => !this.#isDrawn(item));
    comings.deleted = comings.deleted.filter((item) => item.type !== 'screen');
    if (Object.values(comings).some((some) => some.length > 0)) this.show?.(comings, by);
  }

  /** Handwriting is many strokes, so it stays silent. */
  #listen({ added, deleted }: Comings): void {
    const cue = added.some((item) => item.type !== 'stroke')
      ? 'add'
      : deleted.length > 0
        ? 'remove'
        : null;
    if (!cue) return;
    // The history notes the change right after this.
    if (!this.#cue) {
      queueMicrotask(() => {
        const step = this.#workspace.board.undo.undoStack.at(-1);
        if (this.#cue && step !== this.#heard) playCue(this.#cue, this.#workspace.occasion);
        this.#heard = step;
        this.#cue = null;
      });
    }
    this.#cue ??= cue;
  }

  #isDrawn(item: Item): boolean {
    const { draft } = this;
    if (item.type === 'stroke') return draft?.kind === 'stroke';
    if (item.type === 'area') return draft?.kind === 'marquee';
    // Pulling an arrow out of a shape also adds a shape that was not drawn.
    return item.type === 'shape' && draft?.kind === 'shape' && draft.shape === item.shape;
  }
}
