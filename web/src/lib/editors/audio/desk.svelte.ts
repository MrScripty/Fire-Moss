/**
 * What the audio editor works on: the arrangement of one item, as everyone on
 * the board has it, and what this person has selected in it.
 *
 * Its undo takes back what this person did here and nothing else. The undo of
 * the board passes over it: after the editor was closed, undoing something that
 * cannot be seen on the board would only confuse. What the board can take back
 * is a saved mix, which is a version like any other.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type * as Y from 'yjs';
import type { FileLike } from '../../board/items';
import { BoardHistory } from '../../board/undo';
import { messageOf, type Workspace } from '../../workspace.svelte';
import {
  decodeArrangement,
  isReplaced,
  noteBase,
  noteSaved,
  saveState,
  startOver,
  untouched,
  writeChange,
  type Arrangement,
  type Change,
  type Clip,
  type SaveState,
  type Sound,
  type Track,
} from './arrangement';
import { addSound, isEmpty } from './edit';
import { Sounds, type Source } from './sounds.svelte';

/** Origin of what comes along with a change, and is not undone with it. */
const ASIDE = Symbol('aside');

/** Copied clips can be pasted into another arrangement on the same board. */
let copied: { board: object; clips: Clip[] } | null = null;

export class Desk {
  readonly sounds: Sounds;
  readonly selection = new SvelteSet<string>();
  /** The track that things are added to. */
  track = $state<string | null>(null);
  /** Files that become clips once they are here. */
  readonly expected = new SvelteMap<Source, { at: number; track: string | null }>();
  /** The item, or how it was when someone deleted it. */
  file = $state.raw<FileLike>()!;
  gone = $state(false);
  /** Whether what the board plays was made from this. */
  saved = $state<SaveState | null>(null);
  /** Someone put another file in the place of this sound. */
  replaced = $state(false);
  canUndo = $state(false);
  canRedo = $state(false);
  /** Said to people who do not see what happened. */
  news = $state('');

  #stored = $state.raw<Arrangement | null>(null);
  readonly arrangement: Arrangement | null = $derived(this.#stored ?? this.#initial());
  /** Every file that is needed to play it. */
  readonly sources: Source[] = $derived.by(() => {
    const all = new Map<string, Source>();
    // Also what someone else put in its place, which can be started over with.
    if (!this.#stored || this.replaced) all.set(this.file.asset, sourceOf(this.file));
    for (const { sound } of this.#stored?.clips ?? []) all.set(sound.asset, sound);
    for (const source of this.expected.keys()) all.set(source.asset, source);
    return [...all.values()];
  });

  #workspace: Workspace;
  #id: string;
  #entry: Y.Map<unknown> | null = null;
  #undo: BoardHistory | null = null;
  readonly #origin = Symbol('arrangement');
  #stop: () => void;

  constructor(workspace: Workspace, file: FileLike) {
    this.#workspace = workspace;
    this.#id = file.id;
    this.file = file;
    this.sounds = new Sounds(
      workspace.assets,
      () => new Set(this.sources.map(({ asset }) => asset)),
    );
    this.#refresh();
    this.#stop = workspace.board.onItems((ids) => {
      if (ids.has(this.#id)) this.#refresh();
    });
  }

  #initial(): Arrangement | null {
    const sound = this.soundOf(sourceOf(this.file));
    return sound && untouched(sound);
  }

  /** With its length, which is known once it was decoded. */
  soundOf(source: Source): Sound | null {
    const state = this.sounds.stateOf(source.asset);
    const { asset, name, mime, bytes } = source;
    return state.status === 'ready'
      ? { asset, name, mime, bytes, length: state.buffer.length }
      : null;
  }

  #refresh(): void {
    const { board } = this.#workspace;
    const entry = board.entryOf(this.#id);
    const item = board.get(this.#id);
    if (entry !== this.#entry) this.#attach(entry);
    if (!entry || !item || !('asset' in item)) {
      // What there was stays on screen, so that it can be kept.
      this.#stored = this.arrangement;
      this.gone = true;
      return;
    }
    this.gone = false;
    this.file = item;
    this.#stored = decodeArrangement(entry);
    this.saved = saveState(entry);
    this.replaced = isReplaced(entry);
    const clips = new Set(this.#stored?.clips.map(({ id }) => id));
    for (const id of this.selection) if (this.#stored && !clips.has(id)) this.selection.delete(id);
  }

  /** An item that was deleted and brought back is stored anew. */
  #attach(entry: Y.Map<unknown> | null): void {
    this.#undo?.destroy();
    this.#entry = entry;
    this.#undo = entry && new BoardHistory(entry, new Set([this.#origin]));
    const update = () => {
      this.canUndo = this.#undo?.canUndo() ?? false;
      this.canRedo = this.#undo?.canRedo() ?? false;
    };
    this.#undo?.on('stack-item-added', update);
    this.#undo?.on('stack-item-popped', update);
    update();
  }

  // Reading

  get clips(): readonly Clip[] {
    return this.arrangement?.clips ?? [];
  }

  get tracks(): readonly Track[] {
    return this.arrangement?.tracks ?? [];
  }

  readonly selected: Clip[] = $derived(this.clips.filter(({ id }) => this.selection.has(id)));

  // Changing

  #write(change: () => void): void {
    if (this.gone || !this.#entry) return;
    const entry = this.#entry;
    const base = this.#stored ? null : this.#initial()?.clips[0]?.sound;
    const { doc } = this.#workspace.board;
    if (base) doc.transact(() => noteBase(entry, base), ASIDE);
    doc.transact(change, this.#origin);
  }

  /** One step for undo. */
  apply(change: Change, news = ''): void {
    if (isEmpty(change)) return;
    this.#undo?.checkpoint();
    this.write(change);
    this.#undo?.checkpoint();
    if (news) this.news = news;
  }

  /** Part of a step that is still going on. */
  write(change: Change): void {
    this.#write(() => writeChange(this.#entry!, change));
  }

  /**
   * Moves or trims clips as part of a gesture that began a while ago. Whatever
   * else others did to them meanwhile stays, and so do those they deleted.
   */
  rearrange({ clips, tracks }: Change): void {
    const now = new Map(this.clips.map((clip) => [clip.id, clip]));
    const placed = [...(clips ?? [])].flatMap(([id, clip]): [string, Clip][] => {
      const known = now.get(id);
      if (!known || !clip) return [];
      const { track, at, from, length, fadeIn, fadeOut } = clip;
      return [[id, { ...known, track, at, from, length, fadeIn, fadeOut }]];
    });
    this.write({ clips: new Map(placed), ...(tracks && { tracks }) });
  }

  /**
   * Turns files that have arrived into clips. Returns the last new one, and what
   * went wrong with others. Reads the state of the sounds, so an effect can call it.
   */
  receive(): { added: string | null; problem: string } {
    let added: string | null = null;
    let problem = '';
    for (const [source, { at, track }] of [...this.expected]) {
      const state = this.sounds.stateOf(source.asset);
      const sound = this.soundOf(source);
      if (state.status === 'failed') problem = state.why;
      if (!this.arrangement || (!sound && state.status !== 'failed')) continue;
      this.expected.delete(source);
      if (!sound) continue;
      try {
        const { ids, ...change } = addSound(this.arrangement, sound, at, track);
        this.apply(change, `Added ${sound.name}`);
        this.select(ids);
        added = ids[0] ?? null;
      } catch (error) {
        problem = messageOf(error, `Could not add ${sound.name}`);
      }
    }
    return { added, problem };
  }

  select(ids: Iterable<string>): void {
    this.selection.clear();
    for (const id of ids) this.selection.add(id);
    this.track = this.selected[0]?.track ?? this.track;
  }

  /** Makes everything until the returned function is called one step. */
  begin(): () => void {
    return this.#undo?.begin() ?? (() => {});
  }

  /** For a key that is held down. */
  resume(): void {
    this.#undo?.resume();
  }

  undo(): void {
    if (this.#undo?.undo()) this.news = 'Undone';
  }

  redo(): void {
    if (this.#undo?.redo()) this.news = 'Redone';
  }

  /** Forgets the arrangement and begins with what the board plays. Can be undone. */
  startOver(sound: Sound): void {
    this.#undo?.checkpoint();
    this.#write(() => startOver(this.#entry!, sound));
    this.#undo?.checkpoint();
    this.news = 'Started over';
  }

  // Copies

  copy(): void {
    if (this.selected.length > 0) {
      copied = { board: this.#workspace.board, clips: [...this.selected] };
    }
  }

  get copied(): readonly Clip[] {
    return copied?.board === this.#workspace.board ? copied.clips : [];
  }

  // Saving

  /** Puts a finished mix on the board in the place of the sound there. */
  async save(file: File, from: Arrangement): Promise<void> {
    await this.#workspace.addVersion(this.#id, file);
    const entry = this.#entry;
    const { asset } = this.file;
    if (this.gone || !entry) throw new Error(`${this.file.name} was deleted meanwhile`);
    this.#workspace.board.doc.transact(() => noteSaved(entry, asset, from), ASIDE);
  }

  /** What an item that takes over this arrangement needs to know. */
  get base(): Sound | null {
    return this.#initial()?.clips[0]?.sound ?? this.clips[0]?.sound ?? null;
  }

  close(): void {
    this.#stop();
    this.#undo?.destroy();
    this.sounds.close();
  }
}

export function sourceOf(file: FileLike): Source {
  const { asset, name, bytes } = file;
  return { asset, name, bytes, mime: 'mime' in file ? file.mime : '' };
}
