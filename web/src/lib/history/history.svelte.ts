/** The earlier moments of one open board, and what this person is doing with them. */
import type { Workspace } from '../workspace.svelte';
import type { MomentDb } from './db';
import { MomentFiles } from './files';
import { Maker } from './maker';
import type { Moment } from './moment';
import { unpack } from './pack';
import { Past } from './past.svelte';
import { bringBack } from './restore';
import { HistoryStore } from './store';
import { whenWords } from './words';

export class History {
  /** The newest first. */
  moments = $state.raw<Moment[]>([]);
  panel = $state(false);
  /** The board as it was, while this person looks at it. */
  past = $state.raw<Past | null>(null);
  /** The moment that is being fetched. */
  opening = $state<string | null>(null);
  /** Why no moments are being kept by themselves, or empty when they are. */
  problem = $state('');
  /** Moves on now and then, for "today" and "yesterday". */
  now = $state(Date.now());

  #workspace: Workspace;
  #store: HistoryStore;
  #files: MomentFiles;
  #maker: Maker;
  /** Moments whose file is here, or was looked for in vain since someone came. */
  #kept = new Set<string>();
  #keeping = false;
  #closed = false;
  #stop: (() => void)[] = [];

  constructor(workspace: Workspace, db: MomentDb) {
    this.#workspace = workspace;
    const { assets, board, session } = workspace;
    this.#store = new HistoryStore(board.doc);
    this.#files = new MomentFiles(
      db,
      {
        offer: (data) => session.addAsset(data),
        fetch: (hash, maxBytes) => assets.fetch(hash, maxBytes),
        saved: (hash) => assets.here(hash),
      },
      // It changes when the link is replaced.
      () => workspace.room,
    );
    this.#maker = new Maker({
      board,
      store: this.#store,
      addFile: (data) => this.#files.add(data),
      canEdit: () => workspace.canEdit,
      author: () => workspace.profile.name,
      me: session.id,
      others: () => [...session.peers].filter((peer) => session.isEditor(peer)),
      onProblem: (problem) => {
        if (problem && !this.problem) console.warn('Could not keep a moment', problem);
        this.problem = problem?.message ?? '';
      },
    });
    this.moments = this.#store.all().reverse();
    const timer = setInterval(() => (this.now = Date.now()), 60_000);
    this.#stop.push(
      () => this.#maker.stop(),
      () => clearInterval(timer),
      this.#store.onChange(() => this.#refresh()),
      session.on('peer-up', () => this.#keepAll()),
    );
  }

  #refresh(): void {
    const before = this.moments;
    this.moments = this.#store.all().reverse();
    this.now = Date.now();
    const left = new Set(this.moments.map(({ id }) => id));
    for (const moment of before) {
      if (left.has(moment.id)) continue;
      this.#files.drop(moment).catch((error: unknown) => {
        if (!this.#closed) console.warn('Could not free the space of an old moment', error);
      });
    }
    void this.#keepMissing();
  }

  /** Someone who comes may have what nobody had before. */
  #keepAll(): void {
    this.#kept.clear();
    void this.#keepMissing();
  }

  /** Everyone holds every moment, so that history does not leave with one person. */
  async #keepMissing(): Promise<void> {
    if (this.#keeping) return;
    this.#keeping = true;
    try {
      for (;;) {
        const next = this.moments.find(({ id }) => !this.#kept.has(id));
        if (!next || this.#closed) return;
        this.#kept.add(next.id);
        await this.#files.keep(next).catch(() => {
          // Nobody here has it. It is looked for again when someone joins.
        });
      }
    } finally {
      this.#keeping = false;
    }
  }

  /** The moments and the files they need, for a copy of the board that has some files already. */
  async forBackup(
    included: ReadonlySet<string>,
  ): Promise<{ assets: { hash: string; blob: Blob }[]; missing: number }> {
    // Moments are fetched in their own way, so that they never end up among people's files.
    const wanted = new Map(this.moments.map((one) => [one.asset, () => this.#files.load(one)]));
    for (const hash of this.#store.files()) {
      if (wanted.has(hash) || included.has(hash)) continue;
      wanted.set(hash, () => this.#workspace.assets.saved(hash, 'a file of an earlier moment'));
    }
    const found = await Promise.allSettled(
      [...wanted].map(async ([hash, get]) => ({ hash, blob: await get() })),
    );
    const assets = found.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []));
    return { assets, missing: found.length - assets.length };
  }

  // Keeping moments

  /** Rejects when it could not be kept. */
  async save(name: string): Promise<void> {
    await this.#maker.keep('saved', { name });
  }

  /** Must be called while the items are still there. */
  beforeDeleting(ids: ReadonlySet<string>): void {
    this.#maker.beforeDeleting(ids).catch((error: unknown) => {
      if (this.#closed) return;
      console.warn('Could not keep the board as it was', error);
      this.#workspace.notify(
        'The board as it was could not be kept in its history. Undo still brings everything back.',
        'error',
      );
    });
  }

  rename(id: string, name: string): void {
    this.#store.rename(id, name);
  }

  remove(id: string): void {
    this.#store.remove([id]);
  }

  // Looking at one

  /** Shows the board as it was, to this person only. Rejects when that is not possible. */
  async open(moment: Moment): Promise<void> {
    this.opening = moment.id;
    try {
      const doc = await unpack(await this.#files.load(moment), moment.id);
      if (this.opening !== moment.id || this.#closed) {
        doc.destroy();
        return;
      }
      const next = new Past(moment, doc, this.#workspace);
      // The same place, to see what is different there.
      const { x, y, zoom } = this.past?.camera ?? this.#workspace.camera;
      Object.assign(next.camera, { x, y, zoom });
      this.past?.close();
      this.past = next;
    } finally {
      if (this.opening === moment.id) this.opening = null;
    }
  }

  close(): void {
    this.opening = null;
    this.past?.close();
    this.past = null;
  }

  /** Brings back the picked items, or everything. Rejects when nothing was changed. */
  async bringBack(all: boolean): Promise<void> {
    const { past } = this;
    if (!past || !this.#workspace.canEdit) return;
    const chosen = all ? null : new Set(past.selection);
    const { captured } = await this.#maker.keep('restore').catch((cause: unknown) => {
      const why = cause instanceof Error ? ` ${cause.message}.` : '';
      throw new Error(
        `Nothing was brought back, because the board as it is now could not be kept.${why}`,
        { cause },
      );
    });
    // Closed or turned to another moment meanwhile.
    if (this.past !== past) return;
    const { board, items } = this.#workspace;
    const known = captured.ids;
    const { ids } = bringBack({ live: board, past: past.board, chosen, known });
    const when = whenWords(past.moment.at, Date.now());
    this.close();
    if (all) {
      this.#workspace.notify(`The board is back as it was ${when}. Undo takes that back.`);
      return;
    }
    const shown = ids.filter((id) => items.has(id));
    this.#workspace.select(shown);
    this.#workspace.notify(
      `${shown.length === 1 ? 'One item is' : `${shown.length} items are`} back as they were ${when}. Undo takes that back.`,
    );
  }

  destroy(): void {
    this.#closed = true;
    this.close();
    for (const stop of this.#stop.splice(0)) stop();
  }
}
