/**
 * The comments of one open board, and what this person is doing with them.
 *
 * Playback, the angle of a model and the page of a gallery are shared by
 * everyone. Looking at a comment must not change them for people who are busy
 * with something else, so going to one only changes what is shown here (see
 * `alone`), until the comment is closed or someone chooses to show everyone.
 */
import { tick } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { byStacking } from '../board/board';
import type { GalleryItem, Item } from '../board/items';
import { playbackPosition } from '../board/items';
import { makeUser } from '../board/presence.svelte';
import { contains, rectBetween, type Point, type Rect } from '../canvas/geometry';
import type { ModelView } from '../models/view';
import type { Workspace } from '../workspace.svelte';
import { authorId, isReadKey, loadRead, loadShown, saveRead, saveShown } from './memory';
import {
  boardToPart,
  contentBox,
  isListed,
  locate,
  momentAt,
  type Inside,
  type Spot,
  type Target,
} from './place';
import { CommentStore } from './store';
import { lastActivity, type Anchor, type Thread } from './thread';
import { nameOf } from './words';

/** A comment that is being written and has no thread yet. */
export interface Draft {
  anchor: Anchor;
  place: Point;
  about: string;
}

/** What this person sees differently from everyone else, to see a comment's place. */
interface Alone {
  item: string;
  gallery: string | null;
  view: ModelView | null;
  time: number | null;
  playing: boolean;
}

/** What the pointer or the arrow keys are marking, in pixels of the view. */
export interface Marking {
  from: Point;
  to: Point;
  keys: boolean;
}

export type Filter = 'open' | 'resolved';

const DRAG_PX = 6;
const KEY_STEP = 12;
/** Room for the bubble and the panels when a comment is brought into view. */
const MARGINS = { side: 40, top: 90, bottom: 130, panel: 372 };
const NARROW = 640;
/** People cannot be sent around faster than this. */
const SHOW_EVERY_MS = 1500;
/** A thread can arrive a little later than the call to look at it. */
const PENDING_MS = 5000;
const NOTHING: Inside = {};
/** Stands for the thread that a draft will become, in `unsent`. */
export const NEW = 'new';

export class Comments {
  readonly threads = new SvelteMap<string, Thread>();
  /** What the components that show items say about them, by item. */
  readonly inside = new SvelteMap<string, Inside>();
  /** Threads whose spot is on the far side of its model. */
  readonly hidden = new SvelteSet<string>();
  /** Words that were typed and not sent, by thread, so that closing one loses nothing. */
  readonly unsent = new Map<string, string>();

  openId = $state<string | null>(null);
  draft = $state.raw<Draft | null>(null);
  /** Threads that share a pin, to choose from. */
  choices = $state.raw<string[] | null>(null);
  marking = $state.raw<Marking | null>(null);
  alone = $state.raw<Alone | null>(null);
  /** Someone wanted to show a comment while this person was typing. */
  invited = $state.raw<{ id: string; name: string } | null>(null);
  panel = $state(false);
  filter = $state<Filter>('open');
  pinsShown = $state(loadShown());
  /** Moves on now and then, for "5 min ago". */
  now = $state(Date.now());

  /** Set by the layer that draws the pins. */
  surface: HTMLElement | null = null;

  #store: CommentStore;
  #read = new SvelteSet<string>();
  #workspace: Workspace;
  #lastShown = new Map<string, number>();
  #pending: { id: string; name: string; until: number } | null = null;
  #stop: (() => void)[] = [];

  /** Files inside galleries count as well. */
  readonly #holders = $derived.by(() => {
    const holders = new Map<string, { item: Item; gallery: GalleryItem | null }>();
    for (const item of this.#workspace.items.values()) {
      holders.set(item.id, { item, gallery: null });
      if (item.type !== 'gallery') continue;
      for (const member of item.members) holders.set(member.id, { item: member, gallery: item });
    }
    return holders;
  });

  /** Newest first. */
  readonly sorted = $derived(
    [...this.threads.values()].sort((a, b) => lastActivity(b) - lastActivity(a)),
  );

  /** Items that hide what is under them, from the bottom up. */
  readonly #solid = $derived.by(() => this.#workspace.stacked.filter(isSolid));

  /** Whether another item lies over the place of a comment. */
  covers({ anchor }: Pick<Thread, 'anchor'>, at: Point): boolean {
    const target = this.target(anchor);
    if (!target) return false;
    const own = target.gallery ?? target.item;
    return this.#solid.some(
      (item) => item.id !== own.id && byStacking(item, own) > 0 && contains(item, at),
    );
  }

  /** The threads that have a pin, and where. */
  readonly spots = $derived.by(() => {
    const spots = new Map<string, Spot>();
    const resolvedToo = this.panel && this.filter === 'resolved';
    for (const thread of this.threads.values()) {
      const wanted = this.pinsShown && (resolvedToo || !thread.resolved);
      if (!wanted && thread.id !== this.openId) continue;
      const spot = this.locate(thread);
      if (!spot.tucked && this.covers(thread, spot)) spot.tucked = true;
      spots.set(thread.id, spot);
    }
    return spots;
  });

  readonly unread = $derived.by(() => {
    const me = authorId();
    const unread = new Map<string, number>();
    for (const { id, messages } of this.threads.values()) {
      const count = messages.filter(
        (message) => !message.deleted && message.by !== me && !this.#read.has(message.id),
      ).length;
      if (count > 0) unread.set(id, count);
    }
    return unread;
  });

  constructor(workspace: Workspace) {
    this.#workspace = workspace;
    const { board, session } = workspace;
    this.#store = new CommentStore(board.doc);
    this.#refresh(this.#store.ids());
    for (const id of loadRead(workspace.room)) this.#read.add(id);
    board.leaving = (ids) => this.#leave(ids);
    const onstorage = ({ key }: StorageEvent) => {
      // The room changes when the link is replaced.
      const { room } = workspace;
      if (isReadKey(room, key)) for (const id of loadRead(room)) this.#read.add(id);
    };
    window.addEventListener('storage', onstorage);
    const timer = setInterval(() => (this.now = Date.now()), 30_000);
    this.#stop.push(
      this.#store.onChange((ids) => this.#refresh(ids)),
      session.on('message', (peer, message) => {
        if (message.kind === 'control' && message.control.t === 'show-comment') {
          this.#called(peer, message.control.id);
        }
      }),
      () => window.removeEventListener('storage', onstorage),
      () => clearInterval(timer),
      () => (board.leaving = null),
    );
  }

  /** Whether this person may write. Reading is always possible. */
  get canWrite(): boolean {
    return this.#workspace.canEdit;
  }

  #refresh(ids: Iterable<string>): void {
    for (const id of ids) {
      const thread = this.#store.get(id);
      if (thread) this.threads.set(id, thread);
      else {
        this.threads.delete(id);
        if (this.openId === id) this.close();
      }
    }
    this.now = Date.now();
    const pending = this.#pending;
    if (pending && this.threads.has(pending.id)) {
      this.#pending = null;
      if (pending.until > Date.now()) this.#answer(pending.id, pending.name);
    }
  }

  // Where things are

  /** Said by the component that shows an item. Returns how to take it back. */
  describe(id: string, inside: Inside): () => void {
    this.inside.set(id, inside);
    return () => {
      if (this.inside.get(id) === inside) this.inside.delete(id);
    };
  }

  target(anchor: Anchor): Target | null {
    return anchor.kind === 'board' ? null : this.#targetOf(anchor.item);
  }

  #targetOf(id: string): Target | null {
    const found = this.#holders.get(id);
    if (!found) return null;
    const { item, gallery } = found;
    return {
      ...found,
      inside: this.inside.get(id) ?? NOTHING,
      galleryInside: (gallery && this.inside.get(gallery.id)) || NOTHING,
      current: gallery && this.memberOn(gallery),
      view: item.type === 'model' ? (this.viewFor(id) ?? item) : null,
    };
  }

  locate({ id, anchor, place }: { id?: string } & Pick<Thread, 'anchor' | 'place'>): Spot {
    const spot = locate(anchor, place, this.target(anchor));
    return id && this.hidden.has(id) ? { ...spot, tucked: true } : spot;
  }

  /** The threads about spots on a model. */
  spotsOn(item: string): Thread[] {
    return [...this.threads.values()].filter(
      ({ id, anchor, resolved }) =>
        anchor.kind === 'spot' && anchor.item === item && (!resolved || this.openId === id),
    );
  }

  // What is shown here and not to everyone

  memberOn(gallery: GalleryItem): string | null {
    if (this.alone?.gallery === gallery.id) return this.alone.item;
    const { current, members } = gallery;
    return members.some(({ id }) => id === current) ? current : (members[0]?.id ?? null);
  }

  viewFor(item: string): ModelView | null {
    return this.alone?.item === item ? this.alone.view : null;
  }

  /** The moment of a clip to show, and whether to play on from there. */
  momentFor(item: string): { time: number; playing: boolean } | null {
    const { alone } = this;
    if (alone?.item !== item || alone.time === null) return null;
    return { time: alone.time, playing: alone.playing };
  }

  /** The cell to scroll to. */
  cellFor(item: string): string | null {
    const anchor = this.#subject?.anchor;
    return anchor?.kind === 'cell' && anchor.item === item ? anchor.cell : null;
  }

  isAbout(item: string): boolean {
    const anchor = this.#subject?.anchor;
    return anchor !== undefined && anchor.kind !== 'board' && anchor.item === item;
  }

  get #subject(): { anchor: Anchor } | null {
    return this.draft ?? (this.openId ? (this.threads.get(this.openId) ?? null) : null);
  }

  /** Turns a model for this person only. */
  turnAlone(view: ModelView): void {
    if (this.alone) this.alone = { ...this.alone, view };
  }

  /** Plays or pauses a clip, or goes to another moment, for this person only. */
  playAlone(playing: boolean, time = this.alone?.time ?? null): void {
    if (this.alone) this.alone = { ...this.alone, playing, time };
  }

  /** Back to what everyone sees. */
  rejoin(): void {
    this.alone = null;
  }

  // Going to a comment

  open(id: string, together = false): void {
    const thread = this.threads.get(id);
    if (!thread) return;
    this.choices = null;
    this.draft = null;
    this.invited = null;
    this.alone = null;
    this.openId = id;
    if (!together) this.alone = this.#aloneFor(thread);
    // On a small screen the list would cover what it leads to.
    if (this.narrow) this.panel = false;
    this.#workspace.following = null;
    this.#reveal();
    // What was off screen says only once it is drawn where things are in it.
    void tick().then(() =>
      requestAnimationFrame(() => {
        if (this.openId === id) this.#reveal();
      }),
    );
  }

  /** Null when the place can be seen in what everyone shares. */
  #aloneFor({ id, anchor }: Thread): Alone | null {
    const target = this.target(anchor);
    if (!target) return null;
    const { item, gallery, current, inside } = target;
    const turned = gallery !== null && !isListed(gallery) && current !== item.id;
    let time: number | null = null;
    let view: ModelView | null = null;
    if (anchor.kind === 'time' && 'playback' in item) {
      const { playing, position } = item.playback;
      if (turned || playing || Math.abs(position - anchor.time) > 0.05) time = anchor.time;
    }
    if (anchor.kind === 'spot' && item.type === 'model') {
      const seen =
        !turned &&
        inside.model &&
        !this.hidden.has(id) &&
        !this.locate({ id, anchor, place: item }).tucked;
      const same = (['yaw', 'pitch', 'distance'] as const).every(
        (key) => item[key] === anchor.view[key],
      );
      if (!seen && (turned || !same)) view = anchor.view;
    }
    if (!turned && time === null && !view) return null;
    return { item: item.id, gallery: turned ? gallery.id : null, view, time, playing: false };
  }

  get narrow(): boolean {
    return this.#workspace.camera.width <= NARROW;
  }

  /** How much of the view the list covers on the right. */
  get besides(): number {
    return this.panel && !this.narrow ? MARGINS.panel - MARGINS.side / 2 : 0;
  }

  /** The part of the view that no panel or bubble covers, in pixels. */
  get #free(): Rect {
    const { width, height } = this.#workspace.camera;
    const { side, top, bottom } = MARGINS;
    // On a small screen the bubble takes the lower half.
    if (this.narrow) return { x: 24, y: 130, w: width - 48, h: Math.max(40, height * 0.5 - 150) };
    const right = side + this.besides;
    return { x: side, y: top, w: width - side - right, h: height - top - bottom };
  }

  #reveal(): void {
    const thread = this.openId && this.threads.get(this.openId);
    if (!thread) return;
    const { camera } = this.#workspace;
    const spot = this.locate(thread);
    const target = this.target(thread.anchor);
    const free = this.#free;
    let { zoom } = camera;
    const subject = spot.area ?? target?.gallery ?? target?.item;
    if (subject) {
      const fit = Math.min(free.w / subject.w, free.h / subject.h);
      const small = Math.max(subject.w, subject.h) * zoom < 160 || zoom < 0.4;
      if (small && zoom < 1) zoom = Math.max(zoom, Math.min(1, fit));
      if (spot.area && fit < zoom) zoom = fit;
    }
    const at = { x: (spot.x - camera.x) * zoom, y: (spot.y - camera.y) * zoom };
    if (zoom === camera.zoom && contains(free, at)) return;
    const middle = { x: free.x + free.w / 2, y: free.y + free.h / 2 };
    camera.centerOn(
      {
        x: spot.x + (camera.width / 2 - middle.x) / zoom,
        y: spot.y + (camera.height / 2 - middle.y) / zoom,
      },
      zoom,
    );
  }

  close(): void {
    this.openId = null;
    this.draft = null;
    this.choices = null;
    this.alone = null;
  }

  /** Closes, unless words that were typed would go out of sight. */
  leave(): void {
    if (!this.unsent.get(this.openId ?? NEW)?.trim()) this.close();
  }

  get busy(): boolean {
    return this.openId !== null || this.draft !== null || this.choices !== null;
  }

  // Showing a comment to everyone

  /** Changes what everyone sees, and asks the others to come and look. */
  showEveryone(id: string): void {
    const thread = this.threads.get(id);
    if (!thread || !this.canWrite) return;
    const { anchor } = thread;
    const { board, session } = this.#workspace;
    const target = this.target(anchor);
    if (target) {
      const { item, gallery } = target;
      if (gallery && !isListed(gallery)) board.turnTo(gallery.id, item.id);
      if (anchor.kind === 'time' && 'playback' in item) {
        board.setPlayback(item.id, { playing: false, position: anchor.time, at: Date.now() });
      }
      if (anchor.kind === 'spot' && item.type === 'model') {
        board.setModelView(item.id, this.viewFor(item.id) ?? anchor.view);
      }
    }
    this.rejoin();
    session.sendControl({ t: 'show-comment', id });
  }

  #called(peer: string, id: string): void {
    const name = this.#workspace.people.others.get(peer)?.user.name;
    const now = performance.now();
    if (!name || now - (this.#lastShown.get(peer) ?? -Infinity) < SHOW_EVERY_MS) return;
    this.#lastShown.set(peer, now);
    if (this.threads.has(id)) this.#answer(id, name);
    else this.#pending = { id, name, until: Date.now() + PENDING_MS };
  }

  /** Goes along, unless that would tear someone away from what they are writing or presenting. */
  #answer(id: string, name: string): void {
    // The line of a clip or a checkbox can hold the focus long after it was used.
    const typing = document.activeElement?.matches(
      'input:not([type=range], [type=checkbox], [type=radio]), textarea, select, [contenteditable]',
    );
    const dialog = document.querySelector('dialog[open]') !== null;
    const presenting = this.#workspace.presenting.active;
    if (this.#workspace.active !== null || this.draft || typing || dialog || presenting) {
      this.invited = { id, name };
      return;
    }
    this.open(id, true);
    this.#workspace.notify(`${name} is showing everyone this comment`);
  }

  // Writing

  get #author() {
    const { name, color } = this.#workspace.profile;
    return { by: authorId(), name: makeUser(name, color).name, color };
  }

  isMine({ by }: { by: string }): boolean {
    return by === authorId();
  }

  /** Starts a comment on what is seen at a place in the view, or in an area. */
  startAt(from: Point, to: Point = from): void {
    this.marking = null;
    if (!this.canWrite || !this.surface) return;
    const { camera } = this.#workspace;
    const stage = this.surface.getBoundingClientRect();
    const under = document.elementsFromPoint(from.x + stage.left, from.y + stage.top);
    const element = under.find((candidate) => candidate.closest('[data-item]'));
    const holder = element?.closest<HTMLElement>('[data-item]');
    const member = element?.closest<HTMLElement>('[data-member]')?.dataset.member;
    const id = member ?? holder?.dataset.item;
    // The field for typing covers the cell it belongs to.
    const cell = under.find((other) => holder?.contains(other) && other.matches('[data-ref]'));
    const point = Math.hypot(to.x - from.x, to.y - from.y) < DRAG_PX;
    const first = camera.toBoard(from.x, from.y);
    const area = rectBetween(first, point ? first : camera.toBoard(to.x, to.y));
    this.#start(id ?? null, first, area, (cell as HTMLElement | undefined)?.dataset.ref);
  }

  /** Starts a comment on what is chosen, without pointing at it. */
  startHere(): void {
    const { selection, items, people, camera, active } = this.#workspace;
    const [only] = selection;
    const item = only === undefined || selection.size > 1 ? undefined : items.get(only);
    if (!item) {
      this.#start(null, camera.center, { ...camera.center, w: 0, h: 0 });
      return;
    }
    const member = item.type === 'gallery' && !isListed(item) ? this.memberOn(item) : null;
    const id = member ?? item.id;
    const target = this.#targetOf(id);
    if (!target) return;
    const box = item.type === 'note' ? item : contentBox(target);
    // In the middle of an area it would seem to be about whatever lies there.
    const middle =
      item.type === 'area'
        ? { x: box.x + box.w, y: box.y }
        : { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const cell = active === item.id ? people.awareness.getLocalState()?.cell : null;
    this.#start(id, middle, { ...middle, w: 0, h: 0 }, cell ?? undefined);
  }

  #start(id: string | null, at: Point, area: Rect, cell?: string): void {
    if (!this.canWrite) return;
    const target = id ? this.#targetOf(id) : null;
    const anchor = target ? anchorOn(target, at, area, cell) : { kind: 'board' as const, ...area };
    const { x, y } = locate(anchor, at, target);
    this.close();
    this.draft = { anchor, place: { x, y }, about: target ? nameOf(target.item) : '' };
    this.#workspace.tool = 'select';
  }

  /** Returns whether it was sent. */
  send(text: string): boolean {
    const { draft } = this;
    if (!draft || !text.trim()) return false;
    return this.#try(() => {
      this.#store.add(draft.anchor, draft.place, draft.about, this.#author, text.trim());
      this.draft = null;
    });
  }

  reply(id: string, text: string): boolean {
    if (!text.trim()) return false;
    return this.#try(() => this.#store.reply(id, this.#author, text.trim()));
  }

  edit(id: string, message: string, text: string): boolean {
    if (!text.trim()) return false;
    return this.#try(() => this.#store.edit(id, message, text.trim()));
  }

  remove(id: string, message: string): void {
    this.#try(() => this.#store.remove(id, message));
  }

  setResolved(id: string, resolved: boolean): void {
    const { name } = this.#author;
    this.#try(() => this.#store.setResolved(id, resolved ? { name, at: Date.now() } : null));
  }

  #try(change: () => void): boolean {
    if (!this.canWrite) return false;
    try {
      change();
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'The comment could not be saved';
      this.#workspace.notify(reason, 'error');
      return false;
    }
  }

  /** The items are about to go. What was said about them stays where they were. */
  #leave(ids: ReadonlySet<string>): void {
    let open = 0;
    for (const thread of this.threads.values()) {
      const { anchor } = thread;
      if (anchor.kind === 'board' || !ids.has(anchor.item) || !this.target(anchor)) continue;
      const { x, y } = this.locate(thread);
      this.#store.leaveAt(thread.id, { x, y });
      if (!thread.resolved) open += 1;
    }
    if (open === 0) return;
    this.#workspace.notify(
      open === 1
        ? 'The comment about it stays on the board'
        : `${open} comments about it stay on the board`,
    );
  }

  // Reading

  /** The files that comments are about, by hash. */
  assets(): string[] {
    return [...this.threads.values()].flatMap(({ anchor }) =>
      'asset' in anchor && anchor.asset ? [anchor.asset] : [],
    );
  }

  markRead(threads: Iterable<string>): void {
    const ids: string[] = [];
    for (const id of threads) {
      if (!this.unread.has(id)) continue;
      for (const message of this.threads.get(id)?.messages ?? []) ids.push(message.id);
    }
    if (ids.length === 0) return;
    for (const id of ids) this.#read.add(id);
    saveRead(this.#workspace.room, ids);
  }

  isUnread(message: { id: string; by: string }): boolean {
    return !this.isMine(message) && !this.#read.has(message.id);
  }

  showPins(shown: boolean): void {
    this.pinsShown = shown;
    saveShown(shown);
  }

  // Keys

  /** While the comment tool is chosen: arrows aim, Shift marks an area, Enter comments. */
  key(event: KeyboardEvent): boolean {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    };
    const step = steps[event.key];
    if (step) {
      const { width, height } = this.#workspace.camera;
      const { from, to } = this.marking ?? this.#aim();
      const next = {
        x: Math.min(width - 1, Math.max(0, to.x + step[0])),
        y: Math.min(height - 1, Math.max(0, to.y + step[1])),
      };
      this.marking = { from: event.shiftKey ? from : next, to: next, keys: true };
      return true;
    }
    if (event.key !== 'Enter' || (event.target as Element).closest?.('button, a, input')) {
      return false;
    }
    if (this.marking) this.startAt(this.marking.from, this.marking.to);
    else this.startHere();
    return true;
  }

  /** The chosen item if it is in view, or else the middle of the view. */
  #aim(): { from: Point; to: Point } {
    const { camera, items, selection } = this.#workspace;
    const [only] = selection;
    const item = only ? items.get(only) : undefined;
    const middle = { x: camera.width / 2, y: camera.height / 2 };
    const at = item && {
      x: (item.x + item.w / 2 - camera.x) * camera.zoom,
      y: (item.y + item.h / 2 - camera.y) * camera.zoom,
    };
    const view = { x: 0, y: 0, w: camera.width, h: camera.height };
    const start = at && contains(view, at) ? at : middle;
    return { from: start, to: start };
  }

  destroy(): void {
    for (const stop of this.#stop.splice(0)) stop();
  }
}

function isSolid(item: Item): boolean {
  return (
    ['image', 'video', 'audio', 'model', 'file', 'gallery', 'screen'].includes(item.type) ||
    (item.type === 'note' && item.tone !== 'clear')
  );
}

function anchorOn(target: Target, at: Point, area: Rect, cell?: string): Anchor {
  const { item, inside, view } = target;
  const on = { item: item.id, asset: 'asset' in item ? item.asset : null };
  if (cell) return { kind: 'cell', item: item.id, asset: null, cell };
  if (item.type === 'audio' || item.type === 'video') {
    const moment = momentAt(at, target);
    const time = moment ?? inside.time?.() ?? playbackPosition(item.playback, Date.now());
    const inPicture = moment === null && item.type === 'video' && contains(contentBox(target), at);
    return { kind: 'time', ...on, time, area: inPicture ? boardToPart(area, target) : null };
  }
  if (item.type === 'model' && inside.model && view) {
    const { x, y } = boardToPart({ ...at, w: 0, h: 0 }, target);
    const spot = inside.model.pick({ x, y });
    const { yaw, pitch, distance } = view;
    if (spot) return { kind: 'spot', ...on, ...spot, view: { yaw, pitch, distance } };
  }
  return { kind: 'point', ...on, area: boardToPart(area, target) };
}
