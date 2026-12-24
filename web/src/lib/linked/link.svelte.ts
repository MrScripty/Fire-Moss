/** One file or folder on this computer that the board keeps up with. */
import { SvelteMap } from 'svelte/reactivity';
import { itemFromFile, versionFromFile } from '../assets/import';
import { isFileLike, type FileLike } from '../board/items';
import { boundsOf, overlaps } from '../canvas/geometry';
import { messageOf, type Workspace } from '../workspace.svelte';
import { list, mayRead, observe } from './browser';
import type { Skipped } from './files';
import type { LinkRecord } from './store';
import { Watcher } from './watcher';

export type LinkState =
  | 'starting'
  /** Looking out for changes. */
  | 'on'
  /** The browser wants to be asked again, which takes a click. */
  | 'asking'
  /** The same board is open in another tab, which does this. */
  | 'elsewhere'
  /** The folder was moved or its drive is gone. Tried again from time to time. */
  | 'unreachable'
  /** Stopped in another tab. */
  | 'ended';

/** While something is being written. */
const SOON_MS = 500;
const POLL_MS = 3_000;
/** The browser says when something changes; this is for when it misses something. */
const RELAXED_POLL_MS = 30_000;
const GAP = 24;

/** What a link needs to remember between visits. */
export interface Memory {
  load(id: string): Promise<LinkRecord | undefined>;
  save(record: LinkRecord): Promise<void>;
}

export class Link {
  state = $state<LinkState>('starting');
  record: LinkRecord = $state.raw()!;
  /** How many files are being followed. */
  count = $state(0);
  skipped = $state.raw<Skipped[]>([]);
  /** Files that something else is holding on to. They are tried again. */
  unreadable = $state.raw<string[]>([]);
  /** Files that cannot be shown as they are, and why. */
  readonly problems = new SvelteMap<string, string>();
  /** The file that was read last. */
  latest = $state.raw<{ name: string; at: number } | null>(null);

  #workspace: Workspace;
  #memory: Memory;
  #stop: AbortController | null = null;
  /** Names that are in the folder now. */
  #present = new Set<string>();

  constructor(workspace: Workspace, record: LinkRecord, memory: Memory) {
    this.#workspace = workspace;
    this.record = record;
    this.#memory = memory;
  }

  get id(): string {
    return this.record.id;
  }

  get name(): string {
    return this.record.handle.name;
  }

  get kind(): 'file' | 'folder' {
    return this.record.handle.kind === 'file' ? 'file' : 'folder';
  }

  shows(item: string): boolean {
    return [...this.record.items.values()].includes(item);
  }

  async start(): Promise<void> {
    if (this.#stop) return;
    const stop = new AbortController();
    this.#stop = stop;
    const { signal } = stop;
    try {
      this.state = 'elsewhere';
      // Two tabs with the same board would add every file twice.
      await navigator.locks.request(`fire-moss-link-${this.id}`, { signal }, () =>
        this.#run(signal),
      );
    } catch (error) {
      if (signal.aborted) return;
      console.warn(`Following ${this.name} failed`, error);
      this.state = 'unreachable';
    } finally {
      if (this.#stop === stop) this.#stop = null;
    }
  }

  close(): void {
    this.#stop?.abort();
    this.#stop = null;
  }

  async #run(signal: AbortSignal): Promise<void> {
    this.state = 'starting';
    // Another tab may have read files, or ended the link, while this one waited.
    const record = await this.#memory.load(this.id);
    if (signal.aborted) return;
    if (!record) {
      this.state = 'ended';
      return;
    }
    this.record = record;

    let changed = false;
    let wake = () => {};
    const unobserve = await observe(record.handle, () => {
      changed = true;
      wake();
    });
    const watcher = new Watcher((file) => this.#deliver(file, signal), record.seen);
    try {
      while (!signal.aborted) {
        if (!(await mayRead(record.handle))) {
          this.state = 'asking';
          return;
        }
        changed = false;
        const wait = await this.#check(watcher, signal, unobserve !== null);
        if (changed || signal.aborted) continue;
        await new Promise<void>((resolve) => {
          wake = resolve;
          signal.addEventListener('abort', wake, { once: true });
          setTimeout(resolve, wait);
        });
        signal.removeEventListener('abort', wake);
      }
    } finally {
      unobserve?.();
    }
  }

  /** Returns how long to wait before looking again. */
  async #check(watcher: Watcher, signal: AbortSignal, observed: boolean): Promise<number> {
    try {
      const { files, skipped } = await list(this.record.handle);
      this.#present = new Set(files.map(({ name }) => name));
      this.count = files.length;
      for (const name of [...this.problems.keys()]) {
        if (!this.#present.has(name)) this.problems.delete(name);
      }
      this.skipped = skipped;
      const { waiting, unreadable } = await watcher.check(files, signal);
      this.unreadable = unreadable;
      this.state = this.kind === 'file' && unreadable.length > 0 ? 'unreachable' : 'on';
      if (waiting) return SOON_MS;
      return observed && unreadable.length === 0 ? RELAXED_POLL_MS : POLL_MS;
    } catch (error) {
      console.warn(`Could not look into ${this.name}`, error);
      this.state = 'unreachable';
      return POLL_MS;
    }
  }

  async #deliver(file: File, signal: AbortSignal): Promise<void> {
    const { board } = this.#workspace;
    try {
      const known = this.record.items.get(file.name);
      const item = known ? board.get(known) : null;
      if (item && isFileLike(item)) await this.#update(item, file, signal);
      // Whoever deleted it from the board does not want it back.
      else if (!known) await this.#add(file, signal);
      if (signal.aborted) return;
      this.problems.delete(file.name);
      this.latest = { name: file.name, at: Date.now() };
    } catch (error) {
      if (signal.aborted) return;
      const problem = messageOf(error, `${file.name} could not be added`);
      this.problems.set(file.name, problem);
      this.#workspace.notify(problem, 'error');
    }
    try {
      await this.#memory.save(this.record);
    } catch (error) {
      console.warn('Could not remember what was read', error);
    }
  }

  async #update(item: FileLike, file: File, signal: AbortSignal): Promise<void> {
    const { assets, board } = this.#workspace;
    const version = await versionFromFile(file, item, (data) => assets.add(data));
    if (!signal.aborted) board.automatically(() => board.addVersion(item.id, version));
  }

  async #add(file: File, signal: AbortSignal): Promise<void> {
    const { assets, board, camera, items } = this.#workspace;
    const { x, y } = camera.center;
    const added = await itemFromFile(file, x, y, (data) => assets.add(data), true);
    if (signal.aborted || !('asset' in added)) return;

    const mine = [...this.record.items]
      .map(([name, id]) => ({ name, item: board.get(id) }))
      .filter((each): each is { name: string; item: FileLike } =>
        Boolean(each.item && isFileLike(each.item)),
      );
    const renamed = mine.find(
      ({ name, item }) => !this.#present.has(name) && item.asset === added.asset,
    );
    if (renamed) {
      this.record.items.delete(renamed.name);
      this.record.items.set(file.name, renamed.item.id);
      return;
    }

    // The same file may be there already, from before or from someone else.
    const there = this.#workspace
      .files()
      .find(
        ({ id, name, asset }) => asset === added.asset && name === added.name && !this.shows(id),
      );
    if (there) {
      this.record.items.set(file.name, there.id);
      return;
    }

    // To the right of what came from here before, so that nothing gets covered.
    const shown = mine.map(({ item }) => items.get(item.gallery ?? '') ?? item);
    const bounds = boundsOf(shown);
    const box = bounds ? { ...added, x: bounds.x + bounds.w + GAP, y: bounds.y } : { ...added };
    for (let i = 0; i < items.size; i += 1) {
      const covered = [...items.values()].find(
        (item) => item.type !== 'area' && overlaps(item, box),
      );
      if (!covered) break;
      box.x = covered.x + covered.w + GAP;
    }
    const alike = mine.filter(({ item }) => item.type === added.type);
    // The second of a kind starts a gallery and later ones join it, unless
    // someone took it apart.
    const beside =
      alike.find(({ item }) => item.gallery && items.has(item.gallery))?.item.gallery ??
      (alike.length === 1 ? alike[0]!.item.id : null);
    board.automatically(() => {
      const id = board.add(box);
      if (beside) board.collect(beside, [id]);
      this.record.items.set(file.name, id);
    });
  }
}
