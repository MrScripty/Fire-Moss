<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { classify, itemFromFile } from '../../../lib/assets/import';
  import { isFileLike, STOPPED, type FileLike } from '../../../lib/board/items';
  import { getWorkspace } from '../../../lib/context';
  import type { EditorProps } from '../../../lib/editors';
  import { endOf, RATE, stem, type Change } from '../../../lib/editors/audio/arrangement';
  import { Deck } from '../../../lib/editors/audio/deck.svelte';
  import { Desk, sourceOf } from '../../../lib/editors/audio/desk.svelte';
  import * as edit from '../../../lib/editors/audio/edit';
  import { canCompress, render, type Format } from '../../../lib/editors/audio/encode';
  import type { Source } from '../../../lib/editors/audio/sounds.svelte';
  import { View } from '../../../lib/editors/audio/view.svelte';
  import { spoken } from '../../../lib/editors/audio/words';
  import { formatBytes } from '../../../lib/format';
  import { messageOf } from '../../../lib/workspace.svelte';
  import Icon from '../../Icon.svelte';
  import AddSound from './AddSound.svelte';
  import Inspector from './Inspector.svelte';
  import SaveMenu from './SaveMenu.svelte';
  import Timeline from './Timeline.svelte';
  import Transport from './Transport.svelte';

  /**
   * Cuts, arranges and layers sounds. The arrangement belongs to everyone, as the
   * board does; the playhead, the selection and what is played are one's own.
   */
  const { id, onClose }: EditorProps = $props();
  const workspace = getWorkspace();
  const { assets, board, people } = workspace;

  // The editor is opened for one file and closed with it.
  const desk = untrack(() => {
    const file = board.get(id);
    if (!file || !isFileLike(file)) throw new Error('That sound is no longer on the board');
    return new Desk(workspace, file);
  });
  const deck = new Deck(desk.sounds);
  const view = new View();

  let dialog: HTMLDialogElement;
  let timeline: Timeline | undefined = $state();
  let menu: SaveMenu | undefined = $state();
  let snapping = $state(true);
  let adding = $state(false);
  let problem = $state('');
  let small = $state<boolean | null>(null);
  let format = $state<Format>('opus');
  let progress = $state<number | null>(null);
  let saving: AbortController | null = null;

  onMount(() => {
    people.set('editing', id);
    void canCompress().then((can) => {
      small = can;
      if (!can) format = 'wav';
    });
    return () => {
      people.set('editing', null);
      saving?.abort(new Error('The editor was closed'));
      deck.close();
      desk.close();
    };
  });

  $effect(() => {
    for (const source of desk.sources) desk.sounds.want(source);
  });
  $effect(() => {
    if (desk.arrangement) deck.load(desk.arrangement);
  });
  $effect(() => {
    view.end = endOf(desk.clips);
  });
  $effect(() => {
    // Adding a clip reads much more than what has to be waited for.
    const states = [...desk.expected.keys()].map(({ asset }) => desk.sounds.stateOf(asset).status);
    if (!desk.arrangement || states.length === 0) return;
    untrack(() => {
      const received = desk.receive();
      if (received.problem) problem = received.problem;
      if (received.added) void focusOn(received.added);
    });
  });

  const titles = $derived(
    new Map(desk.tracks.map(({ id, name }, index) => [id, name || `Track ${index + 1}`])),
  );
  const titleOf = (track: string) => titles.get(track) ?? 'Track';
  const others = $derived(
    [...people.others.values()]
      .filter(({ editing }) => editing === id)
      .map(({ user }) => user.name),
  );
  const opening = $derived(desk.arrangement ? null : desk.sounds.stateOf(desk.file.asset));
  const blocked = $derived.by(() => {
    if (!desk.arrangement || desk.gone) return 'There is nothing to save here';
    if (desk.saved === null) return 'Nothing was changed yet';
    if (desk.clips.length === 0) return 'There are no clips to save';
    const missing = new Set(deck.missingFrom(desk.arrangement));
    const sound = desk.clips.find((clip) => missing.has(clip.sound.asset))?.sound;
    if (sound) {
      const state = desk.sounds.stateOf(sound.asset);
      const why = state.status === 'failed' ? state.why : `${sound.name} is not here yet`;
      return `${why}. Mute its track to save without it.`;
    }
    return deck.length > 0 ? '' : 'All tracks are muted';
  });
  const canCut = $derived(
    desk.arrangement !== null &&
      edit.cutBy(desk.arrangement, desk.selection, deck.position).length > 0,
  );

  // Changing

  /** Shows why something cannot be done instead of failing. */
  function attempt(action: () => void) {
    problem = '';
    try {
      action();
    } catch (error) {
      problem = messageOf(error, 'That did not work');
    }
  }

  /** So that the keyboard goes on with a new clip, and not with the button that brought it. */
  async function focusOn(clip: string) {
    await tick();
    if (dialog.contains(document.activeElement) && document.activeElement?.matches('input')) return;
    dialog.querySelector<HTMLElement>(`[data-clip="${CSS.escape(clip)}"]`)?.focus();
  }

  /** From the clip that something was done to, to what came of it. */
  function followFocus([clip]: string[]) {
    if (clip && document.activeElement?.closest('[data-clip]')) void focusOn(clip);
  }

  /** Clips that change their track are drawn anew, which would lose the focus. */
  async function keepFocus(action: () => void, otherwise: () => HTMLElement | null = () => null) {
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
      '[data-clip]',
    )?.dataset.clip;
    action();
    await tick();
    if (!focused || document.activeElement?.closest('[data-clip]')) return;
    const clip = dialog.querySelector<HTMLElement>(`[data-clip="${CSS.escape(focused)}"]`);
    (clip ?? otherwise() ?? dialog.querySelector<HTMLElement>('[role=slider]'))?.focus();
  }

  function cut() {
    const { arrangement, selection } = desk;
    if (!arrangement || !canCut) return;
    attempt(() => {
      const { right, ...change } = edit.split(arrangement, selection, deck.position);
      desk.apply(change, `Cut at ${spoken(deck.position)}`);
      // What follows is what people usually go on with.
      desk.select(right);
      followFocus(right);
    });
  }

  function duplicate() {
    const { arrangement, selection } = desk;
    if (!arrangement || selection.size === 0) return;
    attempt(() => {
      const { ids, ...change } = edit.duplicate(arrangement, selection);
      desk.apply(change, 'Duplicated');
      desk.select(ids);
      followFocus(ids);
    });
  }

  function paste() {
    const { arrangement, copied } = desk;
    if (!arrangement || copied.length === 0) return;
    attempt(() => {
      const { ids, ...change } = edit.paste(arrangement, copied, deck.position, desk.track);
      desk.apply(change, 'Pasted');
      desk.select(ids);
    });
  }

  function remove(close: boolean) {
    const { arrangement, selection } = desk;
    if (!arrangement || selection.size === 0) return;
    const count = selection.size;
    void keepFocus(() => {
      desk.apply(
        edit.remove(arrangement, new Set(selection), close),
        `Deleted ${count} ${count === 1 ? 'clip' : 'clips'}`,
      );
      selection.clear();
    });
  }

  /** Moves or trims what is chosen with the keyboard. */
  function nudge(change: Change, held: boolean) {
    if (held) desk.resume();
    void keepFocus(() => {
      if (held) desk.rearrange(change);
      else desk.apply(change);
      const [first] = desk.selected;
      if (!first) return;
      desk.track = first.track;
      desk.news = `${first.sound.name} from ${spoken(first.at)} to ${spoken(first.at + first.length)} on ${titleOf(first.track)}`;
      view.reveal(first.at);
    });
  }

  function toggleLoop() {
    if (deck.loop) return deck.setLoop(null);
    const clips = desk.selected.length > 0 ? desk.selected : desk.clips;
    if (clips.length === 0) return;
    deck.setLoop({ from: Math.min(...clips.map(({ at }) => at)), to: endOf(clips) });
  }

  // Sounds

  function expect(source: Source, at: number, track: string | null) {
    desk.sounds.retry(source.asset);
    desk.expected.set(source, { at: Math.round(at), track });
  }

  async function addFiles(files: File[], at: number, track: string | null) {
    problem = '';
    for (const [index, file] of files.entries()) {
      const kind = classify(file.name, file.type);
      if (kind.type !== 'audio' && kind.type !== 'video') {
        problem = `${file.name} is not a sound`;
        continue;
      }
      try {
        const asset = await assets.add(file);
        const source = { asset, name: file.name.slice(-300), mime: kind.mime, bytes: file.size };
        // Several at once play together, instead of one covering the other.
        expect(source, at, index === 0 ? track : null);
      } catch (error) {
        problem = messageOf(error, `Could not add ${file.name}`);
      }
    }
  }

  function startOver() {
    const sound = desk.soundOf(sourceOf(desk.file));
    if (sound) desk.startOver(sound);
  }

  // Saving

  async function save(asNew: boolean) {
    const { arrangement } = desk;
    if (blocked || !arrangement || progress !== null) return;
    problem = '';
    deck.pause();
    const controller = new AbortController();
    saving = controller;
    progress = 0;
    try {
      const file = await render({
        ...{ pieces: deck.pieces, sounds: deck.samples, length: deck.length, format },
        name: asNew ? freeName(stem(desk.file.name)) : stem(desk.file.name),
        onProgress: (done) => (progress = done),
        signal: controller.signal,
      });
      if (asNew) await saveBeside(file);
      else await desk.save(file, arrangement);
      desk.news = asNew ? `Saved ${file.name} beside the original` : 'Saved. Everyone hears it now';
      if (asNew) workspace.notify(desk.news);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('Could not save the arrangement', error);
      problem = `${messageOf(error, 'The mix could not be saved')}. Nothing you did here is lost.`;
    } finally {
      if (saving === controller) {
        saving = null;
        progress = null;
      }
    }
  }

  function freeName(name: string): string {
    const taken = new Set(workspace.files().map((file) => stem(file.name)));
    let number = 2;
    while (taken.has(`${name} ${number}`)) number += 1;
    return `${name} ${number}`;
  }

  /** The new clip can be changed further by itself, so it gets the arrangement as well. */
  async function saveBeside(file: File) {
    const { arrangement, base } = desk;
    const beside = workspace.items.get(id) ?? workspace.items.get(desk.file.gallery ?? '');
    const item = await itemFromFile(file, 0, 0, (data) => assets.add(data));
    if (!arrangement || !base || !('asset' in item)) return;
    const { x, y, w } = beside ?? desk.file;
    board.addArranged({ ...item, x: x + w + 24, y }, arrangement, base, item.asset);
  }

  /** Someone deleted the item while this was open. */
  function putBack() {
    const { arrangement, base, file } = desk;
    if (!arrangement || !base) return;
    const { id: _id, z: _z, ...fields } = file;
    const item = { ...fields, gallery: null, ...('playback' in fields && { playback: STOPPED }) };
    workspace.editorFor = board.addArranged(item as Omit<FileLike, 'id' | 'z'>, arrangement, base);
  }

  function close() {
    if (desk.saved === 'changed' && !desk.gone) {
      workspace.notify(
        `Your arrangement is kept with ${desk.file.name}. The board plays the earlier sound until you save it.`,
      );
    }
    onClose();
  }

  // Keys

  function onkeydown(event: KeyboardEvent) {
    if (adding || !dialog.open || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (timeline?.interrupt() || menu?.dismiss()) return;
      if (target.matches('input:not([type=range])')) target.blur();
      else if (desk.selection.size > 0) timeline?.letGo();
      else close();
      return;
    }
    const command = event.ctrlKey || event.metaKey;
    if (command && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!event.repeat) void save(false);
      return;
    }
    if (target.matches('input:not([type=range]), select, textarea')) return;
    if (command ? onCommand(event) : !event.altKey && onKey(event, target)) event.preventDefault();
  }

  /** Returns whether the key was used. */
  function onCommand({ key, shiftKey }: KeyboardEvent): boolean {
    switch (key.toLowerCase()) {
      case 'z':
        void keepFocus(() => (shiftKey ? desk.redo() : desk.undo()));
        return true;
      case 'y':
        void keepFocus(() => desk.redo());
        return true;
      case 'a':
        desk.select(desk.clips.map(({ id }) => id));
        return true;
      case 'c':
        desk.copy();
        return true;
      case 'x':
        desk.copy();
        remove(false);
        return true;
      case 'v':
        paste();
        return true;
      case 'd':
        duplicate();
        return true;
      default:
        return false;
    }
  }

  function onKey(event: KeyboardEvent, target: HTMLElement): boolean {
    const { key, shiftKey, repeat } = event;
    const { arrangement, selected } = desk;
    const onControl = target.matches('button:focus-visible, input[type=radio]');
    if (key === ' ') {
      if (onControl) return false;
      if (!repeat) void deck.toggle();
      return true;
    }
    if (key === 'Enter') {
      const clip = target.dataset.clip;
      if (!clip) return false;
      const kept = timeline?.gather(clip);
      desk.news = kept
        ? 'Stays chosen while you go on to others'
        : 'Chosen only while you are on it';
      return true;
    }
    if (!arrangement) return false;
    if (key === 'Delete' || key === 'Backspace') {
      remove(shiftKey);
      return true;
    }
    const part = Math.max(1, Math.round(view.part * RATE)) * (shiftKey ? 5 : 1);
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      key
    ];
    if (step) {
      if (target.matches('input')) return false;
      const [across, down] = step as [number, number];
      if (selected.length > 0) nudge(edit.move(arrangement, selected, across * part, down), repeat);
      else if (across !== 0) seek(deck.position + across * part);
      else return false;
      return true;
    }
    switch (key) {
      case ',':
      case '<':
        seek(deck.position - part);
        return true;
      case '.':
      case '>':
        seek(deck.position + part);
        return true;
      case 'Home':
        seek(0);
        return true;
      case 'End':
        seek(view.end);
        return true;
      case '[':
        nudge(edit.trim(selected, 'start', deck.position), false);
        return true;
      case ']':
        nudge(edit.trim(selected, 'end', deck.position), false);
        return true;
      case '+':
      case '=':
        void view.zoomTo(view.scale / 1.6, deck.position / view.scale - view.left);
        return true;
      case '-':
        void view.zoomTo(view.scale * 1.6, deck.position / view.scale - view.left);
        return true;
      case '1':
        void view.fit();
        return true;
    }
    if (repeat) return false;
    switch (key.toLowerCase()) {
      case 's':
        cut();
        return true;
      case 'l':
        toggleLoop();
        return true;
      case 'n':
        snapping = !snapping;
        desk.news = snapping ? 'Snapping is on' : 'Snapping is off';
        return true;
      default:
        return false;
    }
  }

  function seek(to: number) {
    deck.seek(to);
    view.reveal(deck.position);
  }

  function show(element: HTMLDialogElement) {
    dialog = element;
    element.showModal();
  }
</script>

<svelte:window {onkeydown} />

<dialog
  aria-labelledby="editor-title"
  {@attach show}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  ondragover={(event) => event.preventDefault()}
  ondrop={(event) => event.preventDefault()}
>
  <header>
    <div class="title">
      <h2 id="editor-title">{desk.file.name}</h2>
      <p>
        {#if others.length > 0}
          <span class="others">{new Intl.ListFormat('en').format(others)} also here.</span>
        {/if}
        {#if desk.saved === 'changed'}
          Edited, not saved yet
        {:else if desk.saved === 'saved'}
          Saved, the board plays this
        {:else}
          The original file stays as it is
        {/if}
      </p>
    </div>
    <SaveMenu
      bind:this={menu}
      bind:format
      {blocked}
      {progress}
      canCompress={small}
      length={deck.length}
      channels={deck.channels}
      onSave={(asNew) => void save(asNew)}
      onCancel={() => saving?.abort(new Error('Not wanted any more'))}
    />
    <button class="icon-button" aria-label="Close the editor" title="Close (Esc)" onclick={close}>
      <Icon name="close" />
    </button>
  </header>

  <div class="bars">
    {#if desk.gone}
      <div class="bar" role="alert">
        <p>This clip was deleted from the board. Your arrangement is still here.</p>
        <button class="button" disabled={!desk.arrangement} onclick={putBack}>
          Put it back on the board
        </button>
      </div>
    {:else if desk.replaced}
      <div class="bar" role="status">
        <p>
          The board now plays {desk.file.name}, which was not made from this arrangement. Saving
          puts this arrangement in its place.
        </p>
        <button class="button" onclick={() => expect(sourceOf(desk.file), 0, null)}>
          Add it as a track
        </button>
        <button
          class="button"
          disabled={!desk.soundOf(sourceOf(desk.file))}
          title="Replaces everything here. You can undo it"
          onclick={startOver}
        >
          Start over with it
        </button>
      </div>
    {/if}
    {#if problem || deck.problem}
      <div class="bar problem" role="alert">
        <p>{problem || deck.problem}</p>
        <button
          class="icon-button"
          aria-label="Dismiss"
          title="Dismiss"
          onclick={() => (problem = deck.problem = '')}
        >
          <Icon name="close" size={18} />
        </button>
      </div>
    {/if}
  </div>

  {#if opening}
    <div class="opening" role="status">
      {#if opening.status === 'failed'}
        <p>{opening.why}. The board can still play it.</p>
      {:else if opening.status === 'missing'}
        <p>Nobody here has {desk.file.name} yet. It opens when someone who does joins.</p>
      {:else if opening.status === 'loading'}
        <p>
          Getting {desk.file.name}: {formatBytes(opening.received)} of {formatBytes(
            desk.file.bytes,
          )}
        </p>
      {:else}
        <p>Reading {desk.file.name}</p>
      {/if}
    </div>
  {:else}
    <Timeline
      bind:this={timeline}
      {desk}
      {deck}
      {view}
      {snapping}
      {titleOf}
      onAdd={() => (adding = true)}
      onDropFiles={(files, at, track) => void addFiles(files, at, track)}
    />
    <Inspector {desk} {titleOf} {canCut} onCut={cut} onDuplicate={duplicate} onRemove={remove} />
    <Transport {desk} {deck} {view} bind:snapping onLoop={toggleLoop} />
  {/if}

  <p class="visually-hidden" role="status">{desk.news}</p>
  <p class="visually-hidden" id="clip-keys">
    Arrow keys move the clip in time and between tracks. S cuts at the playhead. The square brackets
    let it start or end at the playhead. Comma and full stop move the playhead. Space plays. Enter
    keeps it chosen while you go on to others.
  </p>
</dialog>

{#if adding}
  <AddSound
    onPick={(file) => expect(sourceOf(file), deck.position, null)}
    onFiles={(files) => void addFiles(files, deck.position, null)}
    onClose={() => (adding = false)}
  />
{/if}

<style>
  dialog[open] {
    display: grid;
    grid-template: auto auto minmax(0, 1fr) auto auto / minmax(0, 1fr);
    width: min(1480px, calc(100vw - 48px));
    max-width: none;
    height: min(860px, calc(100dvh - 48px));
    max-height: none;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 18px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--lift);
  }

  header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 10px 10px 18px;
    border-bottom: 1px solid var(--line);
  }

  .title {
    flex: 1;
    min-width: 0;
  }

  h2,
  .title p {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  h2 {
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.3;
  }

  .title p {
    font-size: 13px;
    line-height: 1.4;
    color: var(--text-soft);
  }

  .others {
    font-weight: 550;
    color: var(--accent);
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px 8px 18px;
    border-bottom: 1px solid var(--line);
    background: var(--accent-tint);
    font-size: 14px;
  }

  .bar p {
    flex: 1;
    margin: 0;
  }

  .bar .button {
    flex: none;
    height: 32px;
    font-size: 13.5px;
  }

  .problem {
    background: var(--ember-tint);
    color: var(--ember);
  }

  .opening {
    display: grid;
    grid-row: span 3;
    place-items: center;
    padding: 24px;
    background: var(--canvas);
    text-align: center;
    color: var(--text-soft);
  }

  .opening p {
    max-width: 46ch;
    margin: 0;
  }

  dialog :global(input[type='range']) {
    --track: linear-gradient(to right, var(--accent) var(--done), var(--line-strong) var(--done));
    height: 20px;
    min-width: 0;
    margin: 0;
    appearance: none;
    border-radius: 6px;
    background: none;
    cursor: pointer;
  }

  dialog :global(input[type='range']::-webkit-slider-runnable-track) {
    height: 3px;
    border-radius: 2px;
    background: var(--track);
  }

  dialog :global(input[type='range']::-moz-range-track) {
    height: 3px;
    border-radius: 2px;
    background: var(--track);
  }

  dialog :global(input[type='range']::-webkit-slider-thumb) {
    width: 12px;
    height: 12px;
    margin-top: -4.5px;
    appearance: none;
    border-radius: 50%;
    background: var(--accent);
  }

  dialog :global(input[type='range']::-moz-range-thumb) {
    width: 12px;
    height: 12px;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
  }

  @media (max-width: 720px) {
    dialog[open] {
      width: 100vw;
      height: 100dvh;
      border: 0;
      border-radius: 0;
    }

    header {
      padding: 8px 6px 8px 14px;
      gap: 4px;
    }

    .bar {
      flex-wrap: wrap;
      padding-left: 14px;
    }

    .bar p {
      flex-basis: 100%;
    }

    .problem {
      flex-wrap: nowrap;
    }

    .problem p {
      flex-basis: auto;
    }
  }
</style>
