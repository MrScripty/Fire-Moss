/** Moving items, together with what lies in the areas among them. */
import type { Point } from '../canvas/geometry';
import { isArea, withContents } from './areas';
import type { Board } from './board';
import { isLine, type Item } from './items';

export class Move {
  readonly #board: Board;
  /** The areas that were taken hold of, rather than being inside of one. */
  readonly #areas: string[] = [];
  /** What comes along because it lies in one of them. */
  readonly #contents: string[] = [];
  readonly #from = new Map<string, Point>();
  readonly #written = new Map<string, Point>();

  constructor(board: Board, items: ReadonlyMap<string, Item>, grabbed: ReadonlySet<string>) {
    this.#board = board;
    const moving = withContents(grabbed, items);
    for (const id of moving) {
      const item = items.get(id);
      if (!item) continue;
      if (isLine(item)) {
        const held = (['from', 'to'] as const).filter((end) => item[end]);
        const lost = held.filter((end) => !moving.has(item[end]!));
        // Runs wherever the two items it connects go.
        if (held.length === 2 && lost.length === 0) continue;
        // One that is moved by itself lets go of what stays behind.
        board.detach(id, grabbed.has(id) ? lost : []);
      }
      this.#from.set(id, { x: item.x, y: item.y });
      if (!grabbed.has(id)) this.#contents.push(id);
      else if (isArea(item)) this.#areas.push(id);
    }
  }

  get size(): number {
    return this.#from.size;
  }

  /** Puts everything at this distance from where it was at the start. */
  to(dx: number, dy: number): void {
    // Someone else has taken the area. Two people pulling its contents in
    // different directions would scatter them.
    if (this.#areas.some((id) => this.#changedByOthers(id))) this.#from.clear();
    // Whoever takes something out of an area that is on the move keeps it.
    for (const id of this.#contents) if (this.#changedByOthers(id)) this.#from.delete(id);
    const places = [...this.#from].map(([id, { x, y }]): [string, Point] => [
      id,
      { x: x + dx, y: y + dy },
    ]);
    this.#board.update(places);
    for (const [id, place] of places) this.#written.set(id, place);
  }

  #changedByOthers(id: string): boolean {
    const written = this.#written.get(id);
    if (!written) return false;
    const now = this.#board.placeOf(id);
    return !now || now.x !== written.x || now.y !== written.y;
  }
}
