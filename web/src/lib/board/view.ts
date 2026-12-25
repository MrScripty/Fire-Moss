/**
 * What the board shows, kept current as entries change.
 *
 * Items depend on each other: a line runs to wherever the items it holds on to
 * are, and a gallery shows the files that name it. `update` works out which
 * visible items a change affects.
 */
import { bySlot, type Board } from './board';
import { holderOf, resolveLine } from './diagram';
import { isFileLike, isLine, type FileLike, type Item, type ShapeItem } from './items';

export class BoardView {
  #board: Board;
  #stored = new Map<string, Item>();
  #lines = new Set<string>();
  /** Files that name a gallery, whether or not it still exists. */
  #members = new Map<string, Set<string>>();

  constructor(board: Board) {
    this.#board = board;
  }

  /** Returns the visible items that changed; null for those that are gone. */
  update(ids: Iterable<string>): Map<string, Item | null> {
    const affected = new Set(ids);
    for (const id of [...affected]) {
      for (const gallery of this.#store(id)) {
        affected.add(gallery);
        // Members appear by themselves when their gallery is gone.
        for (const member of this.#members.get(gallery) ?? []) affected.add(member);
      }
      for (const member of this.#members.get(id) ?? []) affected.add(member);
    }
    for (const id of this.#lines) {
      const { from, to } = this.#stored.get(id) as ShapeItem;
      if (
        [from, to].some((end) => end && (affected.has(end) || affected.has(this.#shownAs(end))))
      ) {
        affected.add(id);
      }
    }
    return new Map([...affected].map((id) => [id, this.#resolve(id)]));
  }

  /** Records an entry and returns the galleries it left or joined. */
  #store(id: string): string[] {
    const before = this.#stored.get(id);
    const now = this.#board.get(id);
    const galleries: string[] = [];
    if (before && isFileLike(before) && before.gallery) {
      this.#members.get(before.gallery)?.delete(id);
      galleries.push(before.gallery);
    }
    this.#lines.delete(id);
    if (!now) {
      this.#stored.delete(id);
      return galleries;
    }
    this.#stored.set(id, now);
    if (isLine(now)) this.#lines.add(id);
    if (isFileLike(now) && now.gallery) {
      const members = this.#members.get(now.gallery) ?? new Set();
      this.#members.set(now.gallery, members.add(id));
      galleries.push(now.gallery);
    }
    return galleries;
  }

  /** The id of the visible item that shows this one. */
  #shownAs(id: string): string {
    const item = this.#stored.get(id);
    if (!item || !isFileLike(item) || !item.gallery) return id;
    const gallery = this.#stored.get(item.gallery);
    return gallery?.type === 'gallery' && gallery.kind === item.type ? gallery.id : id;
  }

  #resolve(id: string): Item | null {
    const item = this.#stored.get(id);
    if (!item || this.#shownAs(id) !== id) return null;
    if (isLine(item)) {
      return resolveLine(item, (end) => {
        const holder = this.#stored.get(this.#shownAs(end));
        return holder ? holderOf(holder) : null;
      });
    }
    if (item.type !== 'gallery') return item;
    const members = [...(this.#members.get(id) ?? [])]
      .map((member) => this.#stored.get(member))
      .filter((member): member is FileLike => member?.type === item.kind)
      .sort(bySlot);
    // Two people can take the last files out at the same moment.
    return members.length > 0 ? { ...item, members } : null;
  }

  /** Every file on the board, inside galleries or not. */
  files(): FileLike[] {
    return [...this.#stored.values()].filter(isFileLike);
  }

  /** What every file, every earlier version and every sound in an arrangement is called, by hash. */
  assets(): Map<string, string> {
    return new Map(
      this.files().flatMap((file) => [
        ...this.#board.soundsOf(file.id),
        ...file.versions.map(({ asset, name }): [string, string] => [asset, name]),
      ]),
    );
  }
}
