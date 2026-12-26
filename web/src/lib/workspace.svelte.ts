/** Everything that makes up one open board. Owns the lifetime of its parts. */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import * as Y from 'yjs';
import { bareInvite, invitesEditor, roomId } from '../generated/net/fire_moss_net';
import { AssetDb } from './assets/db';
import { itemFromFile, versionFromFile } from './assets/import';
import { AssetLibrary } from './assets/library.svelte';
import { readBackup, writeBackup, type Backup } from './backup';
import { inOrder, isArea, layered, roomBeside, withContents } from './board/areas';
import { BACKDROPS, type Backdrop } from './board/backdrop';
import { Board, byStacking, galleryKind } from './board/board';
import { Contacts, type Contact } from './board/contacts';
import {
  isFileLike,
  PLAIN_INK,
  type FileLike,
  type Item,
  type Route,
  type ShapeKind,
  type Tone,
} from './board/items';
import { LookOnlyDoc } from './board/lookonly';
import { People, makeUser } from './board/presence.svelte';
import { BoardStore } from './board/store';
import { syncDocument } from './board/sync';
import { BoardView } from './board/view';
import { Camera } from './canvas/camera.svelte';
import {
  boundsOf,
  contains,
  overlaps,
  type PackedPoints,
  type Point,
  type Rect,
  rowLayout,
} from './canvas/geometry';
import { Comments } from './comments/comments.svelte';
import { moveRead } from './comments/memory';
import { oneOf } from './decode';
import { Announcer } from './effects/announcer';
import type { Change } from './effects/comings';
import { effects } from './effects/effects.svelte';
import { OCCASIONS, type Occasion } from './effects/occasion';
import { editable } from './editors';
import type { MomentDb } from './history/db';
import { History } from './history/history.svelte';
import { contactName } from './keeper/presence';
import { Linked } from './linked/linked.svelte';
import type { Format } from './markdown/format';
import { Links } from './net/links';
import { Session, loadNetworking } from './net/session';
import { loadSettings } from './net/settings';
import { Offers } from './offers/offers.svelte';
import { Presenting } from './presenting/presenting.svelte';
import { Pumas } from './pumas/pumas.svelte';
import { boardUrl } from './route';
import { canSave, fileName, filesFor, saveFiles } from './save';
import { Screens } from './screen/screens.svelte';
import { boardSource } from './search/board-source';
import { commentSource } from './search/comment-source';
import { Search } from './search/search';
import { versionSource } from './search/version-source';
import { currentInvite, noteMove, rememberBoard, replaceBoard, type Profile } from './storage';
import { Voice } from './voice/voice.svelte';

export type Tool =
  'select' | 'hand' | 'comment' | 'note' | 'sheet' | 'pen' | 'eraser' | 'area' | ShapeKind;

/** A stroke someone else is still drawing. */
export interface LiveStroke {
  peer: string;
  color: string;
  size: number;
  points: PackedPoints;
}

export interface Notice {
  id: number;
  text: string;
  tone: 'info' | 'error';
}

/** Someone who belongs to the board and is not here now. */
export interface Absent extends Partial<Contact> {
  id: string;
}

/** What to say when someone tries anyway, for example by dropping a file. */
const LOOKING_ONLY = 'You can only look at this board. Ask for a link that lets you edit.';
const MEMORY = 'membership';
const CONTACTS = 'contacts';

const NOTICE_MS = 6000;
const MAX_LIVE_NUMBERS = 60_000;

export class Workspace {
  readonly camera = new Camera();
  readonly items = new SvelteMap<string, Item>();
  readonly selection = new SvelteSet<string>();
  readonly liveStrokes = new SvelteMap<string, LiveStroke>();
  readonly notices = $state<Notice[]>([]);

  tool = $state<Tool>('select');
  inkColor = $state<string>(PLAIN_INK);
  inkSize = $state(5);
  /** Applied to the next shape, like the ink. */
  fill = $state<Tone>('clear');
  route = $state<Route>('straight');
  /** Applied to the next area. */
  areaTone = $state<Tone>('moss');
  /** The spreadsheet cell that a search led to. */
  foundCell = $state.raw<{ item: string; ref: string } | null>(null);
  /** The area that the dragged items would lie in if they were released now. */
  landing = $state<string | null>(null);
  /** What the dragged items would join if they were released now. */
  dropTarget = $state<string | null>(null);
  /** The file whose versions are being looked at, by oneself. */
  versionsOf = $state<string | null>(null);
  /** The version to start with, or null for the one on the board. */
  versionAsked: string | null = null;
  /** The file that is open in an editor, by oneself. */
  editorFor = $state<string | null>(null);
  /** Formats the note being written. */
  formatter = $state.raw<((format: Format) => void) | null>(null);
  /** The note that generated text is being written into. */
  writing = $state<string | null>(null);
  readonly pumas = new Pumas();
  readonly comments: Comments;
  readonly presenting = new Presenting(this);
  readonly history: History;
  /** What can be found on this board. Features add what is theirs. */
  readonly search = new Search();
  readonly linked: Linked;
  readonly offers: Offers;
  readonly announcer: Announcer;
  /** The item whose content, rather than the item itself, takes input. */
  active = $state<string | null>(null);
  online = $state(false);
  title = $state('');
  /** The area a link leads to, until it is on screen. */
  destination = $state<string | null>(null);
  backdrop = $state<Backdrop>(BACKDROPS[0]);
  #holidayAside = $state<string | null>(null);
  /** The peer whose view we mirror. */
  following = $state<string | null>(null);
  profile: Profile = $state({ name: '', color: '' });
  canUndo = $state(false);
  canRedo = $state(false);
  /** Bumped when a peer's link changes between direct and relayed. */
  linkVersion = $state(0);
  /** Our link was replaced, and we did not get the new one. */
  outdated = $state(false);
  /** Whoever we asked to shut out, until that is done. */
  #removing: string[] | null = null;
  /** Local id of the board. It changes when the link is replaced. */
  room = $state('');
  /** Rejoins this board; contains the key but no addresses. */
  bare = $state('');

  readonly stacked = $derived([...this.items.values()].sort(byStacking));
  /** The same items in the order they are drawn in. */
  readonly layers = $derived(layered(this.stacked));
  readonly areas = $derived(inOrder([...this.items.values()].filter(isArea)));

  #view: BoardView;
  #nextNotice = 0;
  #stop: (() => void)[] = [];

  private constructor(
    readonly board: Board,
    readonly session: Session,
    readonly people: People,
    readonly links: Links,
    readonly assets: AssetLibrary,
    readonly voice: Voice,
    readonly screens: Screens,
    readonly store: BoardStore,
    readonly contacts: Contacts,
    invite: string,
    profile: Profile,
    moments: MomentDb,
    owned: (() => void)[],
  ) {
    this.room = roomId(invite);
    this.bare = bareInvite(invite);
    this.profile = profile;
    this.board.author = profile.name;
    this.#view = new BoardView(board);
    this.linked = new Linked(this);
    this.offers = new Offers(this);
    this.announcer = new Announcer(this);
    this.#stop.push(
      () => this.announcer.close(),
      () => this.offers.close(),
      () => this.linked.close(),
      ...owned,
    );
    this.#watchBoard();
    this.#watchSession();
    this.comments = new Comments(this);
    this.#stop.push(() => this.comments.destroy());
    this.history = new History(this, moments);
    this.#stop.push(() => this.history.destroy());
    this.#remember();
    this.search.register(boardSource(this));
    this.search.register(commentSource(this.comments));
    this.search.register(versionSource(this));
  }

  /** The holiday that this person sees by itself, unless a background was chosen since it began. */
  get holiday(): Occasion | null {
    return this.#holidayAside === effects.celebration ? null : effects.today;
  }

  /** What the board is dressed up for, on this person's screen. */
  get occasion(): Occasion | null {
    return this.holiday ?? oneOf(this.backdrop, OCCASIONS);
  }

  /** What this person sees behind the items. */
  get scenery(): Backdrop {
    return this.holiday ?? this.backdrop;
  }

  /** For everyone, also in place of a holiday that it is today. */
  chooseBackdrop(backdrop: Backdrop): void {
    this.board.setBackdrop(backdrop, effects.celebration);
  }

  /** The one switch for everything in the interface that changes the board. */
  get canEdit(): boolean {
    return this.session.canEdit;
  }

  /**
   * A link to the board, or to an area of it. What keeps the board online is
   * named in it before people are: it answers when everyone has left, and is found
   * faster that way, or at all where there is no lookup service.
   */
  link(canEdit: boolean, area?: string): string {
    return boardUrl(this.session.invite(canEdit, this.people.keepingIds()), area);
  }

  /** Playing a clip or turning a page here does so for everyone. */
  get canOperate(): boolean {
    return this.canEdit;
  }

  static async open(link: string, profile: Profile, restore?: Backup): Promise<Workspace> {
    await loadNetworking();
    const settings = loadSettings();
    // An old link still leads to a board that got a new one while we were on it.
    const invite = currentInvite(roomId(link)) ?? link;
    const doc = invitesEditor(invite) ? new Y.Doc() : new LookOnlyDoc();
    const store = await BoardStore.open(roomId(invite), doc);
    const memory = await store.recall(MEMORY);
    const contacts = new Contacts(await store.recall(CONTACTS));
    const db = await AssetDb.open();
    if (restore) {
      for (const { hash, blob } of restore.assets) await db.put(hash, blob);
      Y.applyUpdate(doc, restore.document);
    }

    const session = await Session.join(
      { invite, memory: memory instanceof Uint8Array ? memory : undefined },
      settings,
    );
    const board = new Board(doc);
    const people = new People(doc, session, {
      user: makeUser(profile.name, profile.color),
      pointer: null,
      view: { x: 0, y: 0, zoom: 1 },
      selection: [],
      editing: null,
      voice: null,
      cell: null,
      screen: null,
      presenting: null,
      following: null,
    });
    const links = new Links(session, settings.stunUrls, (hash) => db.get(hash));
    const assets = new AssetLibrary(db, session, links);
    const voice = new Voice(session, links, people);
    const stopSync = syncDocument(doc, session);
    const screens = new Screens(session, links, people, board, voice);
    const stopSharing = () => screens.stop();
    window.addEventListener('pagehide', stopSharing);
    const owned = [
      () => window.removeEventListener('pagehide', stopSharing),
      () => screens.close(),
      () => void voice.close(),
      () => assets.close(),
      () => links.close(),
      () => people.destroy(),
      stopSync,
      () => void session.close(),
      () => store.close(),
      () => db.close(),
      () => doc.destroy(),
    ];
    const workspace = new Workspace(
      board,
      session,
      people,
      links,
      assets,
      voice,
      screens,
      store,
      contacts,
      invite,
      profile,
      db.moments,
      owned,
    );
    // Every subscriber is in place, so nothing can be missed from here on.
    session.start();
    void workspace.linked.resume();
    // Asks the browser not to evict boards when disk space runs low. It may
    // decline, in which case backups remain the safe option.
    void navigator.storage?.persist?.();
    return workspace;
  }

  /** The board makes no sound while someone looks at how it was, compares versions or edits. */
  get quiet(): boolean {
    return this.history.past !== null || this.versionsOf !== null || this.editorFor !== null;
  }

  #watchBoard(): void {
    const refresh = (ids: Iterable<string>): Change[] => {
      const changed = this.#view.update(ids);
      const changes = [...changed]
        // People saw it being drawn.
        .filter(([id]) => !this.liveStrokes.has(id))
        .map(([id, after]) => ({ before: this.items.get(id), after }));
      for (const [id, item] of changed) {
        if (item) {
          this.items.set(id, item);
          this.liveStrokes.delete(id);
        } else {
          this.items.delete(id);
          // Nobody should keep sending their screen without seeing that they do.
          if (id === this.screens.sharing) this.screens.stop();
          this.selection.delete(id);
          if (this.active === id) this.activate(null);
        }
      }
      return changes;
    };
    refresh(this.board.ids());
    const updateHistory = () => {
      this.canUndo = this.board.undo.canUndo();
      this.canRedo = this.board.undo.canRedo();
    };
    this.board.undo.on('stack-item-added', updateHistory);
    this.board.undo.on('stack-item-popped', updateHistory);
    this.title = this.board.title;
    this.#readBackdrop();
    this.#stop.push(
      this.board.onItems((ids, by) => this.announcer.tell(refresh(ids), by)),
      this.board.onDetails(() => {
        this.title = this.board.title;
        this.#readBackdrop();
        this.#remember();
      }),
    );
  }

  #readBackdrop(): void {
    this.backdrop = this.board.backdrop;
    this.#holidayAside = this.board.holidayAside;
  }

  #watchSession(): void {
    this.#stop.push(
      this.session.on('online', (online) => (this.online = online)),
      this.session.on('room-full', () =>
        this.notify('This board is full, so someone could not join', 'error'),
      ),
      this.session.on('moved', (by, invite) => this.#moved(by, invite)),
      this.session.on('link-replaced', () => (this.outdated = true)),
      this.session.on('peer-up', () => this.#store(MEMORY)),
      this.session.on('peer-down', (peer) => {
        if (this.following === peer) this.following = null;
        // When they were last here.
        this.#store(CONTACTS);
        for (const [id, stroke] of [...this.liveStrokes]) {
          if (stroke.peer === peer) this.liveStrokes.delete(id);
        }
      }),
      this.session.on('message', (peer, message) => {
        if (message.kind === 'presence') {
          this.voice.reconcile();
          const keeper = this.people.keepers.get(peer);
          const name = keeper ? contactName(keeper) : this.people.others.get(peer)?.user.name;
          if (name && this.contacts.meet(peer, name)) this.#store(CONTACTS);
          if (keeper) this.links.drop(peer);
          return;
        }
        if (message.kind !== 'control') return;
        const { control } = message;
        if (control.t === 'stroke') {
          const known = this.liveStrokes.get(control.id);
          if (this.items.has(control.id) || (known && known.peer !== peer)) return;
          const points = [...(known?.points ?? []), ...control.points];
          if (points.length > MAX_LIVE_NUMBERS) return;
          const { color, size } = control;
          this.liveStrokes.set(control.id, { peer, color, size, points });
        } else if (control.t === 'stroke-end' && this.liveStrokes.get(control.id)?.peer === peer) {
          this.liveStrokes.delete(control.id);
        }
      }),
      this.links.on('change', () => (this.linkVersion += 1)),
    );
  }

  #entry() {
    return {
      room: this.room,
      invite: this.bare,
      title: this.title,
      lookOnly: !this.canEdit,
      openedAt: Date.now(),
    };
  }

  #remember(): void {
    rememberBoard(this.#entry());
  }

  // Access

  #store(what: typeof MEMORY | typeof CONTACTS): void {
    const { session, contacts } = this;
    const value = what === MEMORY ? session.memory() : contacts.toStore(session.members());
    this.store.remember(what, value).catch((error: unknown) => {
      // Only means that people who are away may have to ask for a new link.
      console.warn('Could not store who belongs to the board', error);
    });
  }

  /** People who are away, and could come back with the link as it is. */
  absent(): Absent[] {
    return this.session
      .members()
      .filter((id) => !this.session.peers.has(id))
      .map((id) => ({ id, ...this.contacts.get(id) }))
      .sort((a, b) => (b.seenAt ?? 0) - (a.seenAt ?? 0));
  }

  /**
   * Makes the old link useless. Those who are here and not in `removed` carry
   * on, and those in `welcomeBack` get the new link when they return. That is
   * also where keepers that are to stay have to be named: whoever runs one has
   * whatever link it has.
   *
   * Only people who can be seen here stay: a connection that does not say who
   * it is should not slip through.
   */
  replaceLink(removed: string[], welcomeBack: string[]): void {
    const here = [...this.people.others.keys()].filter((peer) => !removed.includes(peer));
    this.#removing = removed.map((peer) => this.people.others.get(peer)?.user.name ?? 'Someone');
    this.session.replaceLink([...here, ...welcomeBack]);
  }

  /** The session has a new link, and this browser has to keep up. */
  #moved(by: string, invite: string): void {
    const from = this.room;
    const name = this.people.others.get(by)?.user.name ?? this.contacts.get(by)?.name ?? 'Someone';
    this.room = roomId(invite);
    this.bare = invite;
    this.outdated = false;
    const failed = (error: unknown) => {
      console.error('Storing the board under its new link failed', error);
      this.notify(
        'The link to this board was replaced, but this browser could not store the new one. Copy it from Invite before you close this page.',
        'error',
      );
    };
    try {
      noteMove(from, this.room, invite);
      replaceBoard(from, this.#entry());
      moveRead(from, this.room);
      void this.linked.follow(from);
      this.store.moveTo(from, this.room).catch(failed);
      this.#store(MEMORY);
      this.#store(CONTACTS);
    } catch (error) {
      failed(error);
      return;
    }
    if (by !== this.session.id) {
      this.notify(`${name} replaced the link to this board. You have the new one already.`);
    } else if (this.#removing) {
      const names = new Intl.ListFormat('en').format(this.#removing);
      const lost =
        names && ` ${names} no longer ${this.#removing.length > 1 ? 'have' : 'has'} access.`;
      this.notify(`The old link no longer works.${lost}`);
      this.#removing = null;
    }
  }

  /** Says why nothing happens. Returns whether the board may be changed. */
  mayEdit(): boolean {
    if (!this.canEdit) this.notify(LOOKING_ONLY);
    return this.canEdit;
  }

  // Selection

  select(ids: Iterable<string>): void {
    this.selection.clear();
    this.foundCell = null;
    for (const id of ids) this.selection.add(id);
    this.people.set('selection', [...this.selection]);
    if (this.active && !this.selection.has(this.active)) this.activate(null);
  }

  activate(id: string | null): void {
    if (this.active === id) return;
    this.active = id;
    this.people.set('editing', id);
    this.people.set('cell', null);
    this.board.checkpoint();
  }

  /** What lies in a selected area stays, unless it is asked for as well. */
  removeSelected(contents = false): void {
    const gone = contents ? withContents(this.selection, this.items) : new Set(this.selection);
    this.history.beforeDeleting(gone);
    for (const id of gone) if (id === this.screens.sharing) this.screens.stop();
    this.board.checkpoint();
    this.board.remove(gone);
    this.select([]);
  }

  /** Copies the selection. An area is copied with what lies in it, to a free place beside it. */
  duplicateSelected(): void {
    const items = [...withContents(this.selection, this.items)]
      .map((id) => this.items.get(id))
      .filter((item) => item !== undefined && item.type !== 'screen')
      .sort(byStacking);
    const bounds = boundsOf(items.filter(isArea));
    this.board.checkpoint();
    const ids = items.map(({ id }) => id);
    const copies = bounds
      ? this.board.duplicate(ids, roomBeside(bounds, this.areas), 0)
      : this.board.duplicate(ids, 24);
    this.select(copies.filter((_, index) => this.selection.has(ids[index]!)));
  }

  // Files

  /**
   * The first file is centred on (x, y) and the rest follow in rows, unless
   * they are to share a gallery with the item `beside`.
   */
  async addFiles(files: Iterable<File>, x: number, y: number, beside?: string): Promise<void> {
    if (!this.mayEdit()) return;
    const at = { x, y };
    const added: string[] = [];
    // Files added twice at the same place should not hide each other.
    const taken = () =>
      [...this.items.values()].some(
        (item) => Math.hypot(item.x + item.w / 2 - x, item.y + item.h / 2 - y) < 16,
      );
    while (taken()) {
      x += 32;
      y += 32;
    }
    const place = rowLayout();
    this.board.checkpoint();
    for (const file of files) {
      try {
        const item = await itemFromFile(file, x, y, (data) => this.assets.add(data));
        const id = this.board.add({ ...item, ...place(item) });
        const into = 'asset' in item && (beside ?? this.#galleryAt(at, item.type));
        added.push((into && this.board.collect(into, [id])) || id);
      } catch (error) {
        this.notify(messageOf(error, `Could not add ${file.name}`), 'error');
      }
    }
    if (added.length > 0) this.select(added);
  }

  readonly showVersions = (id: string): void => {
    this.versionsOf = id;
  };

  lookAtVersion(id: string, version: string): void {
    this.versionAsked = version;
    this.versionsOf = id;
  }

  /** Opens the editor for a file, if there is one for its kind. Returns whether it did. */
  edit(item: Item): boolean {
    const file = this.canEdit ? editable(item) : null;
    if (file) this.editorFor = file.id;
    return file !== null;
  }

  /**
   * Rejects when the file is damaged, or not of the same kind. `place` is where
   * a file of another shape goes; undo takes it back together with the version.
   */
  async addVersion(id: string, file: File, place?: Rect): Promise<void> {
    const item = this.board.get(id);
    if (!item || !isFileLike(item)) throw new Error('That file is no longer on the board');
    const version = await versionFromFile(file, item, (data) => this.assets.add(data));
    if (!this.board.get(id)) throw new Error(`${item.name} was deleted meanwhile`);
    if (!this.board.addVersion(id, version, null, place)) {
      this.notify(`${file.name} is the same as the version on the board`);
    }
  }

  /**
   * Adds a file that was made from another one, in the same gallery or beside
   * it. Rejects when that is not possible. `size` is that on the board.
   */
  async addBeside(from: FileLike, file: File, size: { w: number; h: number }): Promise<void> {
    if (!this.canEdit) throw new Error(LOOKING_ONLY);
    const item = await itemFromFile(file, 0, 0, (data) => this.assets.add(data));
    // It may have been moved or deleted meanwhile.
    const now = this.board.get(from.id) ?? from;
    const gallery = ('gallery' in now && this.items.get(now.gallery ?? '')) || null;
    const place = { x: now.x, y: now.y, w: Math.max(now.w, size.w), h: Math.max(now.h, size.h) };
    const x = now.x + roomBeside(place, [...this.items.values()].filter(isFileLike));
    this.board.checkpoint();
    const id = this.board.add({ ...item, ...size, x, y: now.y });
    const shown = gallery && this.board.collect(gallery.id, [id]);
    this.board.checkpoint();
    this.select([shown ?? id]);
    if (!shown) this.reveal({ x, y: now.y, ...size });
  }

  /** For places without room to show what went wrong. */
  async tryVersion(id: string, file: File): Promise<void> {
    if (!this.mayEdit()) return;
    try {
      await this.addVersion(id, file);
    } catch (error) {
      this.notify(messageOf(error, `Could not add ${file.name}`), 'error');
    }
  }

  /** Files dropped on a gallery of their kind join it. */
  #galleryAt(at: Point, kind: string): string | null {
    const gallery = this.stacked.findLast(
      (item) => item.type === 'gallery' && galleryKind(item) === kind && contains(item, at),
    );
    return gallery?.id ?? null;
  }

  /** Every file on the board, by name. */
  files() {
    // Read so that lists of files refresh whenever anything on the board does.
    void this.stacked;
    return this.#view.files().sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Saves what the items hold to this computer. */
  async save(items: Item[]): Promise<void> {
    const wanted = items.filter(canSave);
    try {
      const files = await Promise.all(wanted.map((item) => filesFor(item, this.assets)));
      await saveFiles(files.flat(), `${fileName(this.title) || 'board'} files`);
    } catch (error) {
      this.notify(messageOf(error, 'Could not save the files'), 'error');
    }
  }

  /** Notes how many files could not be included. */
  async backup(): Promise<{ file: Blob; missing: number }> {
    const wanted = [...this.#view.assets()];
    // Earlier versions may never have been downloaded here, so this can take a while.
    const found = await Promise.allSettled(
      wanted.map(async ([hash, name]) => ({ hash, blob: await this.assets.saved(hash, name) })),
    );
    const assets = found.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []));
    const missing = wanted.length - assets.length;
    // What comments are about, too, but nobody misses a file that is not on the board.
    const included = new Set(wanted.map(([hash]) => hash));
    for (const hash of new Set(this.comments.assets())) {
      const state = this.assets.states.get(hash);
      if (!included.has(hash) && state?.status === 'ready') assets.push({ hash, blob: state.blob });
    }
    const past = await this.history.forBackup(new Set(assets.map(({ hash }) => hash)));
    assets.push(...past.assets);
    return { file: writeBackup(this.board.doc, assets), missing: missing + past.missing };
  }

  static readBackup = readBackup;

  // People and view

  setProfile(profile: Profile): void {
    this.profile = profile;
    this.board.author = profile.name;
    this.people.set('user', makeUser(profile.name, profile.color));
  }

  /** Selects an item and brings it into view. */
  find(id: string): void {
    const shown = this.pick(id);
    if (shown) this.reveal(shown);
  }

  /** Selects an item, or the gallery that a file is in, which is turned to it. */
  pick(id: string): Item | null {
    const item = this.board.get(id);
    const gallery = item && 'gallery' in item ? item.gallery : null;
    // Turning a gallery turns it for everyone.
    if (gallery && this.items.has(gallery) && this.canEdit) this.board.turnTo(gallery, id);
    const shown = this.items.get(id) ?? this.items.get(gallery ?? '');
    if (shown) this.select([shown.id]);
    return shown ?? null;
  }

  reveal(rect: Rect): void {
    if (overlaps(rect, this.camera.visible)) return;
    this.following = null;
    this.camera.centerOn({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
  }

  fitAll(): void {
    this.following = null;
    const bounds = boundsOf(this.items.values());
    if (bounds) this.camera.fit(bounds);
    else this.camera.centerOn({ x: 0, y: 0 }, 1);
  }

  /** Moves the board so that all of something is in view. */
  show(rect: Rect): void {
    this.following = null;
    this.camera.fit(rect);
  }

  notify(text: string, tone: Notice['tone'] = 'info'): void {
    const id = this.#nextNotice;
    this.#nextNotice += 1;
    this.notices.push({ id, text, tone });
    setTimeout(() => this.dismiss(id), NOTICE_MS);
  }

  dismiss(id: number): void {
    const index = this.notices.findIndex((notice) => notice.id === id);
    if (index >= 0) this.notices.splice(index, 1);
  }

  close(): void {
    for (const stop of this.#stop.splice(0)) stop();
  }
}

export function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
