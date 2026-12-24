/**
 * The board as it was, to look at.
 *
 * It is a board of its own, made from the file of a moment and connected to
 * nothing. The components that show items get it in place of the open board, so
 * turning a page or playing a clip in it reaches nobody. Anything else that
 * would change it does nothing, because it is frozen.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type * as Y from 'yjs';
import { inOrder, isArea, layered } from '../board/areas';
import { Board, byStacking } from '../board/board';
import type { GalleryItem, Item } from '../board/items';
import { BoardView } from '../board/view';
import { Camera } from '../canvas/camera.svelte';
import { boundsOf } from '../canvas/geometry';
import type { Surroundings } from '../context';
import type { Workspace } from '../workspace.svelte';
import type { Moment } from './moment';
import { differenceOf, type Difference } from './restore';

export class Past implements Surroundings {
  readonly board: Board;
  readonly items = new SvelteMap<string, Item>();
  /** What was picked to bring back. */
  readonly selection = new SvelteSet<string>();
  readonly camera = new Camera();
  readonly canEdit = false;
  /** Nobody else notices when clips are played and pages turned in here. */
  readonly canOperate = true;
  readonly quiet = false;
  /** That compares and changes versions on the open board. */
  readonly showVersions = null;
  readonly active = null;
  readonly writing = null;
  readonly tool = 'select';
  readonly landing = null;
  readonly foundCell = null;
  /** Nobody else is here. */
  readonly people = { others: new SvelteMap<never, never>(), set: () => {} };
  /** What people said belongs to the present, and nothing here can be commented on. */
  readonly comments = {
    describe: () => () => {},
    memberOn: ({ current, members }: GalleryItem) =>
      members.some(({ id }) => id === current) ? current : (members[0]?.id ?? null),
    rejoin: () => {},
    isAbout: () => false,
    momentFor: () => null,
    playAlone: () => {},
    viewFor: () => null,
    turnAlone: () => {},
    spotsOn: () => [],
    cellFor: () => null,
    hidden: new SvelteSet<string>(),
  };

  /** What happened since to the items that were there. */
  readonly differences = new SvelteMap<string, Difference>();
  /** Items that came later, where they are now. */
  readonly added = new SvelteMap<string, Item>();
  /** In the order they are drawn in. */
  readonly layers = $derived(layered([...this.items.values()].sort(byStacking)));
  readonly areas = $derived(inOrder([...this.items.values()].filter(isArea)));

  #live: Workspace;
  #stop: () => void;

  constructor(
    readonly moment: Moment,
    doc: Y.Doc,
    live: Workspace,
  ) {
    this.#live = live;
    this.board = new Board(doc, true);
    const view = new BoardView(this.board);
    const show = (ids: Iterable<string>) => {
      for (const [id, item] of view.update(ids)) {
        if (item) this.items.set(id, item);
        else this.items.delete(id);
      }
    };
    show(this.board.ids());
    this.#compare(new Set([...this.items.keys(), ...live.items.keys()]));
    const stopItems = this.board.onItems(show);
    // Others go on working while someone looks at how it was.
    const stopLive = live.board.onItems((ids) => this.#compare(this.#shownBy(ids)));
    this.#stop = () => {
      stopItems();
      stopLive();
      doc.destroy();
    };
  }

  get assets() {
    return this.#live.assets;
  }

  /** The items that show these: files in galleries are seen in their gallery. */
  #shownBy(ids: ReadonlySet<string>): Set<string> {
    const shown = new Set(ids);
    for (const id of ids) {
      for (const board of [this.board, this.#live.board]) {
        const item = board.get(id);
        if (item && 'gallery' in item && item.gallery) shown.add(item.gallery);
      }
    }
    // A member may have left its gallery, which only the past still knows.
    for (const item of this.items.values()) {
      if (item.type === 'gallery' && item.members.some(({ id }) => ids.has(id))) shown.add(item.id);
    }
    return shown;
  }

  #compare(ids: Iterable<string>): void {
    for (const id of ids) {
      const item = this.items.get(id);
      const difference = item && differenceOf(item, this.#live.board, this.board);
      if (difference) this.differences.set(id, difference);
      else this.differences.delete(id);
      const now = this.#live.items.get(id);
      if (now && now.type !== 'screen' && !this.board.get(id)) this.added.set(id, now);
      else this.added.delete(id);
    }
  }

  // Only the view decides what is picked. Items ask for this when they get the focus.
  select(): void {}
  activate(): void {}

  toggle(id: string): void {
    if (!this.selection.delete(id) && this.items.has(id)) this.selection.add(id);
  }

  pick(difference: Difference): void {
    this.selection.clear();
    for (const [id, found] of this.differences) if (found === difference) this.selection.add(id);
  }

  reveal(item: Item): void {
    const { x, y, w, h } = this.camera.visible;
    const isSeen = item.x < x + w && x < item.x + item.w && item.y < y + h && y < item.y + item.h;
    if (!isSeen) this.camera.centerOn({ x: item.x + item.w / 2, y: item.y + item.h / 2 });
  }

  fitAll(): void {
    const bounds = boundsOf(this.items.values());
    if (bounds) this.camera.fit(bounds);
  }

  save(items: Item[]): Promise<void> {
    return this.#live.save(items);
  }

  close(): void {
    this.#stop();
  }
}
