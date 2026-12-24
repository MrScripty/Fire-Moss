/**
 * Searching a board.
 *
 * Each feature says for itself what can be found in it. To add one, register a
 * source on the open board, and call what `register` returns to take it away:
 *
 *     workspace.search.register({
 *       entries: () =>
 *         comments.map((comment) => ({
 *           key: `comment ${comment.id}`,
 *           kind: 'Comment',
 *           icon: 'note',
 *           text: comment.text,
 *           at: () => comment.place,
 *           open: () => openThread(comment.id),
 *         })),
 *     });
 *
 * `entries` is asked on every key press, so return the same objects for as long
 * as nothing changed: the prepared text is remembered per object.
 */
import type { IconName } from '../../components/Icon.svelte';
import type { Rect } from '../canvas/geometry';
import { excerpt, prepare, score, wordsOf, type Piece, type Prepared } from './match';

export interface Entry {
  /** Unique on this board, and the same for as long as it is the same thing. */
  key: string;
  /** What it is, as people call it, such as "Note" or "Cell B3". */
  kind: string;
  icon: IconName;
  /** What is searched, and shown. */
  text: string;
  /** How much a find in this counts, 1 for ordinary content. Names count for more. */
  weight?: number;
  /** Where it is on the board, or null when it is nowhere in particular. */
  at: () => Rect | null;
  /** Someone steps past it. For showing more than the place, without changing anything. */
  preview?: () => void;
  /** Someone chose it. */
  open: () => void;
  /** Also listed when nothing has been typed yet. */
  listed?: boolean;
}

export interface Source {
  entries(): Iterable<Entry>;
}

export interface Result {
  entry: Entry;
  pieces: Piece[];
}

export interface Results {
  shown: Result[];
  /** How many there are, including those that are not shown. */
  total: number;
}

const MAX_SHOWN = 60;

export class Search {
  readonly #sources = new Set<Source>();
  readonly #prepared = new WeakMap<Entry, Prepared>();

  register(source: Source): () => void {
    this.#sources.add(source);
    return () => this.#sources.delete(source);
  }

  find(query: string): Results {
    const words = wordsOf(query);
    const found: { entry: Entry; text: Prepared; rank: number }[] = [];
    for (const source of this.#sources) {
      for (const entry of source.entries()) {
        if (words.length === 0 && !entry.listed) continue;
        const text = this.#prepare(entry);
        const rank = words.length === 0 ? 1 : score(text, words) * (entry.weight ?? 1);
        if (rank > 0) found.push({ entry, text, rank });
      }
    }
    // Things that match equally well keep the order of their source.
    if (words.length > 0) found.sort((a, b) => b.rank - a.rank);
    return {
      total: found.length,
      shown: found
        .slice(0, words.length === 0 ? undefined : MAX_SHOWN)
        .map(({ entry, text }) => ({ entry, pieces: excerpt(text, words) })),
    };
  }

  #prepare(entry: Entry): Prepared {
    let text = this.#prepared.get(entry);
    if (!text) this.#prepared.set(entry, (text = prepare(entry.text)));
    return text;
  }
}
