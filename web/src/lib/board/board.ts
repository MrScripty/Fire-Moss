/** The shared document behind a board, and every way the app changes it. */
import * as Y from 'yjs';
import { rowLayout, type Point, type Rect } from '../canvas/geometry';
import { gridFrom, tableFromText, tableOf, toMarkdownTable, type Cells } from '../sheet/grid';
import { finite, oneOf, text } from '../decode';
import {
  copyArrangement,
  saveState,
  soundsIn,
  storeArrangement,
  type Arrangement,
  type SaveState,
  type Sound,
} from '../editors/audio/arrangement';
import {
  currentOnly,
  decodeVersions,
  isSameFile,
  keepCurrent,
  putVersion,
  remark,
  repair,
  storedVersions,
  type FileFields,
} from '../versions/versions';
import { BACKDROPS, type Backdrop } from './backdrop';
import { holderOf, resolveLine, type LineBox } from './diagram';
import {
  decodeItem,
  isFileLike,
  isLine,
  STOPPED,
  type FileLike,
  type FileLikeType,
  type GalleryItem,
  type Item,
  type NewItem,
  type Playback,
  type Route,
  type Tone,
} from './items';
import { BoardHistory } from './undo';

/** Origin of changes the local user can undo. */
const LOCAL = Symbol('local');
/** Origin of local changes that are not worth undoing, like pressing play. */
const TRANSIENT = Symbol('transient');

/** Whether a change is something this person did, took back, had happen by itself, or was sent. */
export type ChangedBy = 'me' | 'undo' | 'itself' | 'others';

export type Patch = Partial<{
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  tone: Tone;
  color: string;
  size: number;
  fill: Tone;
  title: string;
  order: number;
  route: Route;
  from: string | null;
  to: string | null;
  flipX: boolean;
  flipY: boolean;
}>;

/** The kind of gallery an item could join or already is. */
export function galleryKind(item: Item): FileLikeType | null {
  if (item.type === 'gallery') return item.kind;
  return isFileLike(item) ? item.type : null;
}

/** Room for the controls that surround a gallery's content. */
const GALLERY_CHROME = 40;
const GALLERY_LIST = { w: 340, h: 250 };
const GALLERY_GAP = 24;

const MAX_TITLE = 120;

export class Board {
  readonly doc: Y.Doc;
  readonly undo: BoardHistory;
  /** Told which items are about to be deleted, while they can still be found. */
  leaving: ((ids: ReadonlySet<string>) => void) | null = null;
  /** Noted with the files and versions that are added here. */
  author = '';
  #items: Y.Map<Y.Map<unknown>>;
  #meta: Y.Map<unknown>;

  /** A frozen board can be looked at and played, but what is on it stays as it is. */
  constructor(
    doc = new Y.Doc(),
    readonly frozen = false,
  ) {
    this.doc = doc;
    this.#items = doc.getMap('items');
    this.#meta = doc.getMap('meta');
    this.undo = new BoardHistory(this.#items, new Set([LOCAL]), () => {
      for (const entry of this.#items.values()) if (entry instanceof Y.Map) repair(entry);
    });
  }

  // Reading

  ids(): string[] {
    return [...this.#items.keys()];
  }

  get(id: string): Item | null {
    const entry = this.#items.get(id);
    if (!(entry instanceof Y.Map)) return null;
    const item = decodeItem(id, entry);
    return item && isFileLike(item) ? { ...item, versions: decodeVersions(item, entry) } : item;
  }

  /** The item as everyone sees it: lines reach their ends, galleries know their members. */
  resolved(id: string): Item | null {
    const item = this.get(id);
    if (!item) return null;
    if (isLine(item)) return resolveLine(item, (end) => this.#holder(end));
    if (item.type === 'gallery') return { ...item, members: this.#members(item) };
    return item;
  }

  #holder(id: string) {
    const item = this.get(id);
    if (!item) return null;
    const gallery = isFileLike(item) && item.gallery ? this.get(item.gallery) : null;
    return holderOf(gallery?.type === 'gallery' ? gallery : item);
  }

  #members({ id: gallery, kind }: GalleryItem): FileLike[] {
    const members: FileLike[] = [];
    for (const [id, entry] of this.#items) {
      if (!(entry instanceof Y.Map) || entry.get('gallery') !== gallery) continue;
      const item = this.get(id);
      if (item && isFileLike(item) && item.type === kind) members.push(item);
    }
    return members.sort(bySlot);
  }

  /** Where an item is stored to be, without reading the rest of it. */
  placeOf(id: string): Point | null {
    const entry = this.#items.get(id);
    const [x, y] = [entry?.get('x'), entry?.get('y')];
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
  }

  /** The text of a note, or the label of a shape. */
  textOf(id: string): Y.Text | null {
    const content = this.#items.get(id)?.get('text');
    return content instanceof Y.Text ? content : null;
  }

  /** What is stored for an item, for editors that keep something of their own with it. */
  entryOf(id: string): Y.Map<unknown> | null {
    const entry = this.#items.get(id);
    return entry instanceof Y.Map ? entry : null;
  }

  /** What an arranged sound is made of: names by hash. */
  soundsOf(id: string): Map<string, string> {
    const entry = this.entryOf(id);
    return entry ? soundsIn(entry) : new Map();
  }

  /** Whether an arranged sound was changed since it was last saved. Null when it is not arranged. */
  arrangementState(id: string): SaveState | null {
    const entry = this.entryOf(id);
    return entry && saveState(entry);
  }

  /** Shapes from before labels existed have no text until someone writes one. */
  ensureText(id: string): void {
    const entry = this.#items.get(id);
    if (entry && !this.textOf(id)) this.#transient(() => entry.set('text', new Y.Text()));
  }

  get title(): string {
    const title = this.#meta.get('title');
    return typeof title === 'string' ? title.slice(0, MAX_TITLE) : '';
  }

  /** Boards from before there was a choice, and from later versions, get the first. */
  get backdrop(): Backdrop {
    return oneOf(this.#meta.get('backdrop'), BACKDROPS) ?? BACKDROPS[0];
  }

  /** The celebration during which the backdrop was chosen, and so goes before it. */
  get holidayAside(): string | null {
    return text(this.#meta.get('holidayAside'), 40);
  }

  /** Calls back with the ids of items that were added, changed or removed. */
  onItems(callback: (ids: Set<string>, by: ChangedBy) => void): () => void {
    const observer = (
      events: Y.YEvent<Y.AbstractType<unknown>>[],
      { local, origin }: Y.Transaction,
    ) => {
      const ids = new Set<string>();
      for (const event of events) {
        if (event.path.length > 0) ids.add(String(event.path[0]));
        else for (const key of event.changes.keys.keys()) ids.add(key);
      }
      const mine = origin === LOCAL ? 'me' : origin === this.undo ? 'undo' : 'itself';
      callback(ids, local ? mine : 'others');
    };
    this.#items.observeDeep(observer);
    return () => this.#items.unobserveDeep(observer);
  }

  /** Calls back when the title or the backdrop changed. */
  onDetails(callback: () => void): () => void {
    this.#meta.observe(callback);
    return () => this.#meta.unobserve(callback);
  }

  // Changing

  setTitle(title: string): void {
    this.doc.transact(() => this.#meta.set('title', title.slice(0, MAX_TITLE)), TRANSIENT);
  }

  /** On a holiday, the backdrop takes its place for the rest of that celebration. */
  setBackdrop(backdrop: Backdrop, celebration: string | null = null): void {
    this.doc.transact(() => {
      this.#meta.set('backdrop', backdrop);
      // Where the holiday is over already, others may still have it, put aside.
      if (celebration) this.#meta.set('holidayAside', celebration);
    }, TRANSIENT);
  }

  add(item: NewItem, id: string = crypto.randomUUID()): string {
    this.#edit(() => this.#insert(id, { ...item, z: this.#topZ() + 1 }));
    return id;
  }

  /** Adds a sound with what it is made of. `result` is the file that was made from it, if any. */
  addArranged(
    item: NewItem | Omit<FileLike, 'id' | 'z'>,
    arrangement: Arrangement,
    base: Sound,
    result: string | null = null,
  ): string {
    const id = crypto.randomUUID();
    this.checkpoint();
    this.#edit(() => {
      this.#insert(id, { ...item, z: this.#topZ() + 1 });
      storeArrangement(this.entryOf(id)!, arrangement, base, result);
    });
    this.checkpoint();
    return id;
  }

  /** For things that end by themselves, which undo must not bring back. */
  addTransient(item: NewItem): string {
    const id = crypto.randomUUID();
    this.#transient(() => this.#insert(id, { ...item, z: this.#topZ() + 1 }));
    return id;
  }

  /**
   * For what happens without the person doing anything, such as a program saving
   * a linked file. Undo passes over it, or it would take back something that
   * the person did not do.
   */
  automatically(change: () => void): void {
    this.#transient(change);
  }

  removeTransient(id: string): void {
    this.#transient(() => {
      this.#release(new Set([id]));
      this.#items.delete(id);
    });
  }

  /** Applies several patches as one change. Items that are gone are skipped. */
  update(patches: Iterable<[id: string, patch: Patch]>): void {
    this.#edit(() => {
      for (const [id, patch] of patches) this.#patch(id, patch);
    });
  }

  /** Deleting a gallery deletes what is in it. */
  remove(ids: Iterable<string>): void {
    this.#edit(() => {
      const gone = new Set(ids);
      for (const id of [...gone]) {
        const item = this.resolved(id);
        if (item?.type === 'gallery') for (const member of item.members) gone.add(member.id);
      }
      this.#release(gone);
      for (const id of gone) this.#items.delete(id);
    });
  }

  /** Deletes some items and rewrites others, as one step that undo takes back. */
  replace(gone: ReadonlySet<string>, rewrite: (items: Y.Map<Y.Map<unknown>>) => void): void {
    this.checkpoint();
    this.#edit(() => {
      this.#release(gone);
      for (const id of gone) this.#items.delete(id);
      rewrite(this.#items);
    });
    this.checkpoint();
  }

  /** Leaves lines where they are when an item they hold on to goes away. */
  #release(gone: ReadonlySet<string>): void {
    this.leaving?.(gone);
    for (const [id, entry] of [...this.#items]) {
      if (gone.has(id) || !(entry instanceof Y.Map)) continue;
      const lost = (['from', 'to'] as const).filter((end) => gone.has(String(entry.get(end))));
      if (lost.length > 0) this.detach(id, lost);
    }
  }

  /**
   * Lets go of the named ends of a line without moving it. What is stored then
   * matches what is shown, so the line can be moved by changing its position.
   */
  detach(id: string, ends: readonly ('from' | 'to')[]): void {
    const line = this.resolved(id);
    if (!line || !isLine(line)) return;
    const { x, y, w, h, flipX, flipY } = line;
    this.#edit(() => {
      this.#patch(id, { x, y, w, h, flipX, flipY });
      for (const end of ends) this.#patch(id, { [end]: null });
    });
  }

  /** Redraws a line, holding on to the given items or to nothing. */
  reconnect(id: string, box: LineBox, from: string | null, to: string | null): void {
    const { x, y, w, h, flipX, flipY } = box;
    this.update([[id, { x, y, w, h, flipX, flipY, from, to }]]);
  }

  duplicate(ids: Iterable<string>, offset: number, down = offset): string[] {
    const copies = new Map<string, string>();
    this.#edit(() => {
      const items = [...ids]
        .map((id) => this.resolved(id))
        .filter((item) => item !== null && item.type !== 'screen');
      for (const item of items) copies.set(item.id, crypto.randomUUID());
      let z = this.#topZ();
      for (const item of items) {
        const { id, ...fields } = item;
        z += 1;
        const moved = { ...fields, x: item.x + offset, y: item.y + down, z };
        if (moved.type === 'gallery') {
          const { members, ...gallery } = moved;
          const inside = new Map(members.map((member) => [member.id, crypto.randomUUID()]));
          const current = inside.get(gallery.current ?? '') ?? null;
          this.#insert(copies.get(id)!, { ...gallery, current });
          for (const { id: member, ...rest } of members) {
            this.#insert(inside.get(member)!, { ...rest, gallery: copies.get(id)! });
            this.#copyArrangement(member, inside.get(member)!);
          }
        } else if (moved.type === 'shape') {
          // Copied lines connect copied items. Other ends stay loose.
          const follow = (end: string | null) => (end && copies.get(end)) ?? null;
          const [from, to] = [follow(moved.from), follow(moved.to)];
          const { bend: _, ...shape } = moved;
          this.#insert(copies.get(id)!, { ...shape, from, to });
        } else {
          this.#insert(copies.get(id)!, moved);
          this.#copyArrangement(id, copies.get(id)!);
        }
      }
    });
    return [...copies.values()];
  }

  // Galleries

  /**
   * Puts files and galleries of one kind together, in the place of `target`.
   * Returns the gallery's id, or null when they do not belong together.
   */
  collect(target: string, ids: readonly string[]): string | null {
    const place = this.resolved(target);
    const kind = place && galleryKind(place);
    if (!place || !kind) return null;
    const added = ids
      .filter((id) => id !== target)
      .map((id) => this.resolved(id))
      .filter((item) => item !== null)
      .filter((item) => galleryKind(item) === kind);
    if (added.length === 0) return null;

    let gallery = target;
    this.#edit(() => {
      let slot = 0;
      const join = (item: FileLike) => {
        this.#items.get(item.id)?.set('gallery', gallery);
        this.#items.get(item.id)?.set('slot', slot);
        slot += 1;
      };
      if (place.type === 'gallery') {
        slot = (place.members.at(-1)?.slot ?? -1) + 1;
      } else {
        gallery = crypto.randomUUID();
        const listed = kind === 'audio' || kind === 'file';
        const { x, y, z } = place;
        const size = listed
          ? GALLERY_LIST
          : { w: Math.max(place.w, 240), h: place.h + GALLERY_CHROME };
        this.#insert(gallery, { type: 'gallery', kind, current: null, x, y, z, ...size });
        this.#repoint(target, gallery);
        join(place as FileLike);
      }
      for (const item of added) {
        this.#repoint(item.id, gallery);
        for (const member of item.type === 'gallery' ? item.members : [item as FileLike]) {
          join(member);
        }
        if (item.type === 'gallery') {
          this.leaving?.(new Set([item.id]));
          this.#items.delete(item.id);
        }
      }
      const first = added[0]!;
      const shown = first.type === 'gallery' ? first.members[0]?.id : first.id;
      this.#items.get(gallery)?.set('current', shown ?? null);
    });
    return gallery;
  }

  /** Lines that held on to `from` now hold on to `to`. */
  #repoint(from: string, to: string): void {
    for (const entry of this.#items.values()) {
      if (!(entry instanceof Y.Map)) continue;
      for (const end of ['from', 'to']) if (entry.get(end) === from) entry.set(end, to);
    }
  }

  /** Puts members back on the board beside their gallery. One left over follows. */
  takeOut(gallery: string, members: readonly string[]): string[] {
    const item = this.resolved(gallery);
    if (item?.type !== 'gallery') return [];
    const leaving = item.members.filter(({ id }) => members.includes(id));
    if (leaving.length === 0) return [];
    const staying = item.members.filter((member) => !leaving.includes(member));
    this.#edit(() => {
      let { x } = item;
      if (staying.length === 1) {
        const [last] = staying;
        this.#leaveGallery(last!, item, { x, y: item.y });
        this.#repoint(gallery, last!.id);
        x += last!.w + GALLERY_GAP;
      } else if (staying.length > 1) {
        x += item.w + GALLERY_GAP;
      }
      const place = rowLayout();
      for (const member of leaving) {
        this.#leaveGallery(member, item, place({ ...member, x, y: item.y }));
      }
      if (staying.length < 2) {
        this.#release(new Set([gallery]));
        this.#items.delete(gallery);
      } else if (leaving.some(({ id }) => id === item.current)) {
        this.#items.get(gallery)?.set('current', staying[0]!.id);
      }
    });
    return leaving.map(({ id }) => id);
  }

  #leaveGallery({ id }: FileLike, { z }: GalleryItem, at: { x: number; y: number }): void {
    this.#items.get(id)?.set('gallery', null);
    this.#patch(id, { ...at, z });
  }

  /** Shows a member to everyone. */
  turnTo(gallery: string, member: string): void {
    const item = this.resolved(gallery);
    if (item?.type !== 'gallery' || item.current === member) return;
    this.#transient(() => {
      for (const { id, ...rest } of item.members) {
        if ('playback' in rest && rest.playback.playing)
          this.#items.get(id)?.set('playback', STOPPED);
      }
      this.#items.get(gallery)?.set('current', member);
    });
  }

  /** Adds to the end of a note. Returns whether the note still exists. */
  appendText(id: string, piece: string): boolean {
    const content = this.textOf(id);
    if (content) this.#edit(() => content.insert(content.length, piece));
    return content !== null;
  }

  /** Writes over the characters at a position, as one undo step. */
  replaceText(id: string, at: number, characters: string): void {
    const content = this.textOf(id);
    if (!content) return;
    this.checkpoint();
    this.#edit(() => {
      content.delete(at, characters.length);
      content.insert(at, characters);
    });
    this.checkpoint();
  }

  /** Makes room for content without an undo step of its own. */
  growTo(id: string, h: number): void {
    this.#transient(() => this.#patch(id, { h }));
  }

  // Versions

  /**
   * Puts a file in the place of an item's current one, which is kept as an
   * earlier version. `place` is for a file of another shape, and changes in the
   * same step. Returns whether there was anything to change.
   */
  addVersion(
    id: string,
    file: FileFields,
    again: string | null = null,
    place: Partial<Rect> = {},
  ): boolean {
    const item = this.get(id);
    const entry = this.#items.get(id);
    if (!item || !isFileLike(item) || !entry || isSameFile(item, file)) return false;
    // Not undone together with the new version: by then, someone else's may follow it.
    this.#transient(() => keepCurrent(entry, item));
    this.checkpoint();
    this.#edit(() => {
      putVersion(entry, item, file, this.author, again);
      this.#patch(id, place);
    });
    this.checkpoint();
    return true;
  }

  /** Makes an earlier version the newest one again. Those after it stay. */
  bringBack(id: string, version: string): boolean {
    const item = this.get(id);
    const earlier = item && isFileLike(item) && item.versions.find((one) => one.id === version);
    return earlier ? this.addVersion(id, earlier, earlier.id) : false;
  }

  remarkOn(id: string, version: string, words: string): void {
    const item = this.get(id);
    const entry = this.#items.get(id);
    if (!item || !isFileLike(item) || !entry) return;
    this.checkpoint();
    this.#edit(() => remark(entry, item, version, words));
    this.checkpoint();
  }

  // Spreadsheets

  /** Switches a note between text and spreadsheet, carrying its content over. */
  setNoteView(id: string, view: 'text' | 'sheet'): void {
    const note = this.get(id);
    const entry = this.#items.get(id);
    if (note?.type !== 'note' || !entry || note.view === view) return;
    this.#edit(() => {
      if (view === 'sheet' && note.text.trim()) {
        const { cells, rows, columns } = gridFrom(tableFromText(note.text));
        entry.set('cells', new Y.Map(Object.entries(cells)));
        entry.set('rows', Math.max(rows, note.rows));
        entry.set('columns', Math.max(columns, note.columns));
      } else if (view === 'text') {
        const table = toMarkdownTable(tableOf(note.cells, (ref) => note.cells[ref] ?? ''));
        const text = this.textOf(id);
        text?.delete(0, text.length);
        text?.insert(0, table);
      }
      entry.set('view', view);
    });
  }

  /** Writes cells; an empty string clears one. */
  setCells(id: string, changes: Cells): void {
    const entry = this.#items.get(id);
    if (!entry) return;
    this.#edit(() => {
      let cells = entry.get('cells');
      if (!(cells instanceof Y.Map)) {
        cells = new Y.Map<unknown>();
        entry.set('cells', cells);
      }
      const map = cells as Y.Map<unknown>;
      for (const [ref, value] of Object.entries(changes)) {
        if (value === '') map.delete(ref);
        else if (map.get(ref) !== value) map.set(ref, value);
      }
    });
  }

  setGridSize(id: string, size: { rows?: number; columns?: number; w?: number; h?: number }): void {
    const entry = this.#items.get(id);
    if (!entry) return;
    this.#edit(() => {
      for (const [key, value] of Object.entries(size)) {
        if (value !== undefined && entry.get(key) !== value) entry.set(key, value);
      }
    });
  }

  restack(ids: Iterable<string>, to: 'front' | 'back'): void {
    this.#edit(() => {
      const chosen = [...ids]
        .map((id) => this.get(id))
        .filter((item) => item !== null)
        .sort(byStacking);
      const start = to === 'front' ? this.#topZ() + 1 : this.#bottomZ() - chosen.length;
      chosen.forEach((item, index) => this.#patch(item.id, { z: start + index }));
    });
  }

  setPlayback(id: string, playback: Playback): void {
    this.#transient(() => this.#items.get(id)?.set('playback', playback));
  }

  setModelView(id: string, view: { yaw: number; pitch: number; distance: number }): void {
    this.#transient(() => {
      const entry = this.#items.get(id);
      if (entry) for (const [key, value] of Object.entries(view)) entry.set(key, value);
    });
  }

  /** Makes the next change a separate undo step, unless it is part of a gesture. */
  checkpoint(): void {
    this.undo.checkpoint();
  }

  #edit(change: () => void): void {
    if (this.frozen) return;
    this.doc.transact(change, LOCAL);
  }

  #transient(change: () => void): void {
    this.doc.transact(change, TRANSIENT);
  }

  #copyArrangement(from: string, to: string): void {
    copyArrangement(this.entryOf(from)!, this.entryOf(to)!);
  }

  #insert(id: string, fields: Record<string, unknown>): void {
    const entry = new Y.Map<unknown>();
    const { versions, ...rest } = fields;
    for (const [key, value] of Object.entries(rest)) entry.set(key, shared(key, value));
    if ('asset' in fields) {
      const file = fields as unknown as FileFields;
      const known = (versions as FileLike['versions'] | undefined) ?? [];
      for (const [key, value] of storedVersions(
        known.length > 0 ? known : [currentOnly(file, this.author, Date.now())],
      )) {
        entry.set(key, value);
      }
    }
    // Made up front: two people adding a label at once would lose one of them.
    if (fields.type === 'shape' && !('text' in fields)) entry.set('text', new Y.Text());
    if (fields.type === 'note' && !('cells' in fields)) entry.set('cells', new Y.Map());
    if (fields.type === 'area') entry.set('order', this.#lastOrder() + 1);
    this.#items.set(id, entry);
  }

  #patch(id: string, patch: Patch): void {
    const entry = this.#items.get(id);
    if (!entry) return;
    for (const [key, value] of Object.entries(patch)) {
      if (entry.get(key) !== value) entry.set(key, value);
    }
  }

  #topZ(): number {
    return this.#stack().reduce((top, z) => Math.max(top, z), 0);
  }

  #bottomZ(): number {
    return this.#stack().reduce((bottom, z) => Math.min(bottom, z), 0);
  }

  #lastOrder(): number {
    let last = 0;
    for (const entry of this.#items.values()) {
      if (!(entry instanceof Y.Map) || entry.get('type') !== 'area') continue;
      last = Math.max(last, finite(entry.get('order')) ?? 0);
    }
    return last;
  }

  #stack(): number[] {
    return [...this.#items.values()].map((entry) => {
      const z = entry instanceof Y.Map ? entry.get('z') : 0;
      return typeof z === 'number' && Math.abs(z) < 1e9 ? z : 0;
    });
  }
}

/** Text and cells are stored so that several people can edit them at once. */
function shared(key: string, value: unknown): unknown {
  if (key === 'text') return new Y.Text(String(value));
  if (key === 'cells') return new Y.Map(Object.entries(value as Cells));
  return value;
}

export function bySlot(a: FileLike, b: FileLike): number {
  return a.slot - b.slot || (a.id < b.id ? -1 : 1);
}

/** Stacking order. Ids break ties so everyone sees the same order. */
export function byStacking(a: Item, b: Item): number {
  return a.z - b.z || (a.id < b.id ? -1 : 1);
}
