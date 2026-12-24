/** The files and folders on this computer that this person linked to the board. */
import { SvelteMap } from 'svelte/reactivity';
import { fileKind } from '../assets/import';
import { isFileLike, type FileLike } from '../board/items';
import { MAX_LINKED } from '../board/presence.svelte';
import { formerRooms } from '../storage';
import { messageOf, type Workspace } from '../workspace.svelte';
import { askToRead, choose, list, type Handle, type Listing } from './browser';
import { Link } from './link.svelte';
import { LinkStore, type LinkRecord } from './store';
import { signatureOf } from './watcher';

/** A folder that was chosen, before anything of it is shared. */
export interface Choice {
  handle: Handle;
  listing: Listing;
  bytes: number;
}

export class Linked {
  readonly links = new SvelteMap<string, Link>();
  readonly asking = $derived([...this.links.values()].filter(({ state }) => state === 'asking'));
  #workspace: Workspace;
  #store = new LinkStore();
  #closed = false;

  #untell: () => void;

  constructor(workspace: Workspace) {
    this.#workspace = workspace;
    this.#untell = $effect.root(() => {
      $effect(() => {
        const active = [...this.links.values()].filter(({ state }) => state === 'on');
        workspace.people.set(
          'linked',
          active.slice(0, MAX_LINKED).map(({ name, kind }) => ({ name, kind })),
        );
      });
    });
  }

  /** Takes up the links from an earlier visit. */
  async resume(): Promise<void> {
    // Linked files change the board, which not everyone may.
    if (!this.#workspace.canEdit) return;
    const { room } = this.#workspace;
    try {
      // The tab may have closed before links could follow a replaced link.
      for (const from of formerRooms(room)) await this.#store.move(from, room);
      for (const record of await this.#store.inRoom(room)) {
        if (!this.#closed) this.#begin(record);
      }
    } catch (error) {
      console.warn('Could not look up linked files', error);
      this.#workspace.notify('Files that you linked earlier could not be looked up', 'error');
    }
  }

  /** The link to the board was replaced. What is running here goes on. */
  async follow(from: string): Promise<void> {
    try {
      await this.#store.move(from, this.#workspace.room);
    } catch (error) {
      // Tried again when the board is opened the next time.
      console.warn('Could not take linked files along', error);
    }
  }

  /** Always under the room that the board has now, which can change at any time. */
  #save(record: LinkRecord): Promise<void> {
    return this.#store.put({ ...record, room: this.#workspace.room });
  }

  #begin(record: LinkRecord): void {
    const link = new Link(this.#workspace, record, {
      load: (id) => this.#store.get(id),
      save: (changed) => this.#save(changed),
    });
    this.links.set(link.id, link);
    void link.start();
  }

  /** Lets the person choose. Null when they changed their mind. */
  async pick(kind: 'file' | 'folder'): Promise<Choice | null> {
    const handle = await choose(kind);
    if (!handle) return null;
    for (const { record, name } of this.links.values()) {
      if (await record.handle.isSameEntry(handle)) throw new Error(`${name} is linked already`);
    }
    const listing = await list(handle);
    let bytes = 0;
    for (const { open } of listing.files)
      bytes += await open().then(
        ({ size }) => size,
        () => 0,
      );
    if (handle.kind === 'file' && listing.files.length === 0) {
      throw new Error('Files can be up to 100 MB');
    }
    return { handle, listing, bytes };
  }

  /** `from` says whether to add what is there now, or only what is saved from now on. */
  async link({ handle, listing }: Choice, from: 'now' | 'next', item?: string): Promise<void> {
    if (!this.#workspace.mayEdit()) return;
    const record: LinkRecord = {
      id: crypto.randomUUID(),
      room: this.#workspace.room,
      handle,
      seen: new Map(),
      items: new Map(),
    };
    const target = item
      ? this.#workspace.board.get(item)
      : handle.kind === 'file'
        ? this.#sameName(handle.name)
        : null;
    if (item && !target) throw new Error('That file is no longer on the board');
    if (target && isFileLike(target)) {
      if (fileKind(handle.name, '') !== target.type) {
        throw new Error(`${handle.name} is not the same kind of file as ${target.name}`);
      }
      record.items.set(handle.name, target.id);
    }
    if (from === 'next') {
      for (const { name, open } of listing.files) {
        // One that cannot be opened now counts as new once it can.
        const file = await open().catch(() => null);
        if (file) record.seen.set(name, signatureOf(file));
      }
    }
    await this.#save(record);
    this.#begin(record);
  }

  /** A file that is linked by itself continues the one of that name on the board. */
  #sameName(name: string): FileLike | null {
    const kind = fileKind(name, '');
    const [only, ...more] = this.#workspace
      .files()
      .filter((file) => file.name === name && file.type === kind && !this.of(file.id));
    return more.length === 0 ? (only ?? null) : null;
  }

  /** Has to be called while handling a click, because the browser may ask. */
  async continue(): Promise<void> {
    for (const link of this.asking) {
      try {
        if (await askToRead(link.record.handle)) void link.start();
      } catch (error) {
        // After one question the browser may want another click for the next.
        if (error instanceof DOMException && error.name === 'SecurityError') return;
        this.#workspace.notify(messageOf(error, `${link.name} could not be opened`), 'error');
      }
    }
  }

  /** What is on the board stays there. */
  async stop(link: Link): Promise<void> {
    link.close();
    this.links.delete(link.id);
    try {
      await this.#store.delete(link.id);
    } catch (error) {
      this.#workspace.notify(
        messageOf(error, `This browser could not forget ${link.name}`),
        'error',
      );
    }
  }

  /** The link that keeps an item up to date, if it is one of mine. */
  of(item: string): Link | null {
    return [...this.links.values()].find((link) => link.shows(item)) ?? null;
  }

  close(): void {
    this.#closed = true;
    this.#untell();
    for (const link of this.links.values()) link.close();
    this.links.clear();
    this.#store.close();
  }
}
