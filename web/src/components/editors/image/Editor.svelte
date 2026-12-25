<script lang="ts">
  import type { FileLike, ImageItem } from '../../../lib/board/items';
  import { getWorkspace } from '../../../lib/context';
  import { placeOnBoard, resultName, resultType } from '../../../lib/editors/image/edit';
  import { NEUTRAL, sameAdjust } from '../../../lib/editors/image/adjust';
  import type { Editing, Mode, Tool } from '../../../lib/editors/image/editing.svelte';
  import { encode, render } from '../../../lib/editors/image/render';
  import { messageOf } from '../../../lib/workspace.svelte';
  import Icon from '../../Icon.svelte';
  import AdjustPanel from './AdjustPanel.svelte';
  import Ask, { type Question } from './Ask.svelte';
  import CropPanel from './CropPanel.svelte';
  import DrawPanel from './DrawPanel.svelte';
  import Easel from './Easel.svelte';
  import LayersPanel from './LayersPanel.svelte';
  import { MODE_BUTTONS, TOOL_KEYS } from './tools';

  const {
    editing,
    original,
    onClose,
    onLeaveWith,
  }: {
    editing: Editing;
    /** As it was when the editor opened. */
    original: ImageItem;
    onClose: () => void;
    onLeaveWith: (how: (() => void) | null) => void;
  } = $props();
  const workspace = getWorkspace();
  const { board } = workspace;
  // svelte-ignore state_referenced_locally
  const { view, source } = editing;

  type Place = 'version' | 'copy';

  let room: HTMLElement | undefined = $state();
  let menu: HTMLElement;
  let saving = $state(false);
  let opening = $state(false);
  let problem = $state('');
  // svelte-ignore state_referenced_locally
  let reduced = $state(source.larger);
  let question = $state.raw<Question | null>(null);

  /** The picture on the board now, or null when someone deleted it. */
  const current = $derived.by((): FileLike | null => {
    // Read so that this follows every change on the board.
    void workspace.stacked;
    const item = board.get(original.id);
    return item?.type === 'image' ? item : null;
  });
  /** What someone put in its place meanwhile. */
  const newer = $derived.by(() => {
    const latest = current?.versions.at(-1);
    return latest && latest.id !== original.versions.at(-1)?.id ? latest : null;
  });

  $effect(() => {
    onLeaveWith(editing.touched ? leave : null);
    return () => onLeaveWith(null);
  });

  function leave() {
    if (saving) return;
    question = {
      title: 'Save your changes?',
      words: 'Nobody has seen them yet. If you leave without saving, they are gone.',
      choices: [
        { name: 'Leave without saving', run: onClose },
        current
          ? { name: 'Save', primary: true, run: () => void save('version') }
          : { name: 'Save as a new picture', primary: true, run: () => void save('copy') },
      ],
    };
  }

  async function save(where: Place, agreed = false) {
    editing.finishWriting();
    editing.settle();
    menu.hidePopover();
    problem = '';
    if (!editing.touched || saving) return;
    if (where === 'version' && !agreed) {
      if (!current) {
        question = {
          title: 'The picture was deleted',
          words:
            'Someone took it off the board while you were editing. Your changes are still here.',
          choices: [{ name: 'Save as a new picture', primary: true, run: () => void save('copy') }],
        };
        return;
      }
      if (newer) {
        question = {
          title: 'There is a newer version',
          words: `${newer.by || 'Someone'} added ${newer.name} while you were editing the one before. If you save yours as the next version, it takes the place on the board, and theirs is kept as an earlier one.`,
          choices: [
            { name: 'Save as a new picture', run: () => void save('copy') },
            {
              name: 'Save as the next version',
              primary: true,
              run: () => void save('version', true),
            },
          ],
        };
        return;
      }
    }
    saving = true;
    try {
      const { edit, pictures, toner, size } = editing;
      const canvas = await render(source.canvas, edit, pictures, toner);
      const blob = await encode(canvas, resultType(original.mime, source.transparent));
      canvas.width = canvas.height = 0;
      const type = blob.type as ReturnType<typeof resultType>;
      const name = resultName(original.name, original.mime, type, where === 'copy');
      const file = new File([blob], name, { type });
      // Its place now, but its size from before someone else changed its shape.
      const now = current ?? original;
      const { w, h } = newer ? original : now;
      const on = { x: now.x + (now.w - w) / 2, y: now.y + (now.h - h) / 2, w, h };
      const place = placeOnBoard(on, size, edit.frame);
      if (where === 'version') await workspace.addVersion(original.id, file, place ?? undefined);
      else await workspace.addBeside(original, file, { w: (place ?? on).w, h: (place ?? on).h });
      onLeaveWith(null);
      onClose();
    } catch (error) {
      console.warn('The picture could not be saved', error);
      problem = messageOf(error, 'The picture could not be saved');
    } finally {
      saving = false;
    }
  }

  async function addPictures(
    pictures: { mime: string; name: string; blob: () => Promise<Blob> }[],
  ) {
    if (pictures.length === 0 || opening) return;
    opening = true;
    problem = '';
    try {
      for (const { mime, name, blob } of pictures) {
        await editing.addPicture(await blob(), mime, name);
      }
      if (editing.mode !== 'layers') editing.mode = 'layers';
    } catch (error) {
      console.warn('A picture could not be added', error);
      problem = messageOf(error, 'The picture could not be added');
    } finally {
      opening = false;
    }
  }

  function addFiles(files: Iterable<File>) {
    const pictures = [...files].filter(({ type }) => type.startsWith('image/'));
    if (pictures.length === 0) problem = 'Only pictures can be laid on a picture.';
    void addPictures(
      pictures.map((file) => ({
        mime: file.type,
        name: file.name || 'Picture',
        blob: () => Promise.resolve(file),
      })),
    );
  }

  const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    target.matches('textarea, input:not([type=range], [type=color])');

  function onkeydown(event: KeyboardEvent) {
    // The questions and the menu have keys of their own.
    if (question || saving) return;
    const { key, target } = event;
    const command = event.ctrlKey || event.metaKey;
    if (command && key.toLowerCase() === 's') {
      event.preventDefault();
      void save(current ? 'version' : 'copy');
      return;
    }
    if (isTyping(target)) return;
    if (command) {
      const letter = key.toLowerCase();
      if (letter === 'z' && !event.shiftKey) editing.undo();
      else if (letter === 'y' || letter === 'z') editing.redo();
      else return;
    } else if (event.altKey || !plainKey(event)) return;
    event.preventDefault();
  }

  /** Returns whether the key was used. */
  function plainKey({ key, shiftKey, target }: KeyboardEvent): boolean {
    const letter = key.toLowerCase();
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const step = shiftKey ? 5 : 1;
    const { chosen } = editing;
    if (key === 'Escape') {
      // A menu that is open closes first, which the browser does.
      if (menu.matches(':popover-open')) return false;
      if (!editing.selected) return false;
      editing.selected = null;
    } else if (chosen && moves[key] && !(target as Element).matches('input')) {
      editing.nudge(moves[key][0] * step, moves[key][1] * step);
    } else if (chosen && (key === 'Delete' || key === 'Backspace')) {
      editing.remove(chosen.id);
    } else if (key === '+' || key === '=') view.zoomBy(1.25);
    else if (key === '-') view.zoomBy(0.8);
    else if (key === '0') view.showAll();
    else if (MODE_BUTTONS[Number(key) - 1]) editing.pickMode(MODE_BUTTONS[Number(key) - 1]!.mode);
    else {
      const [tool] = Object.entries(TOOL_KEYS).find(([, one]) => one === letter) ?? [];
      if (editing.mode !== 'draw' || !tool || shiftKey) return false;
      editing.pickTool(tool as Tool);
    }
    return true;
  }

  const SAYS: Record<Mode, string> = {
    crop: 'Crop, straighten, turn and resize',
    adjust: 'Light and colour',
    draw: 'Draw, write and cover up',
    layers: 'Pictures and marks on this picture',
  };
  const percent = $derived(Math.round(view.scale * view.density * 100));
</script>

<svelte:window
  onbeforeunload={(event) => {
    if (editing.touched) event.preventDefault();
  }}
  {onkeydown}
  onkeyup={(event) => {
    if (event.key.startsWith('Arrow')) editing.settle();
  }}
  onpaste={(event) => {
    const files = event.clipboardData?.files;
    if (!files?.length || isTyping(event.target)) return;
    event.preventDefault();
    addFiles(files);
  }}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="editor" ondrop={(event) => addFiles(event.dataTransfer?.files ?? [])}>
  <Easel {editing} name={original.name} {room} />

  <header>
    <div class="panel left">
      <button
        class="icon-button"
        aria-label="Close"
        title="Close (Esc)"
        onclick={() => (editing.touched ? leave() : onClose())}
      >
        <Icon name="close" />
      </button>
      <h2 title={original.name}>{original.name}</h2>
    </div>
    <div class="panel right">
      <button
        class="icon-button"
        aria-label="Undo"
        title="Undo (Ctrl+Z)"
        disabled={!editing.canUndo}
        onclick={() => editing.undo()}
      >
        <Icon name="undo" />
      </button>
      <button
        class="icon-button"
        aria-label="Redo"
        title="Redo (Ctrl+Shift+Z)"
        disabled={!editing.canRedo}
        onclick={() => editing.redo()}
      >
        <Icon name="redo" />
      </button>
      <button
        class="icon-button"
        aria-label="Show the original while this is held"
        title="Hold to see the original"
        aria-pressed={editing.comparing}
        disabled={sameAdjust(editing.edit.adjust, NEUTRAL) && editing.edit.marks.length === 0}
        onpointerdown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          editing.comparing = true;
        }}
        onlostpointercapture={() => (editing.comparing = false)}
        onkeydown={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          editing.comparing = true;
        }}
        onkeyup={() => (editing.comparing = false)}
        onblur={() => (editing.comparing = false)}
        oncontextmenu={(event) => event.preventDefault()}
      >
        <Icon name="eye" />
      </button>
      <div class="save">
        <button
          class="button primary"
          disabled={!editing.touched || saving}
          title="Save (Ctrl+S)"
          onclick={() => void save(current ? 'version' : 'copy')}
        >
          {saving ? 'Saving' : 'Save'}
        </button>
        <button
          class="button primary more"
          aria-label="Ways to save"
          title="Ways to save"
          disabled={!editing.touched || saving}
          popovertarget="ways-to-save"
        >
          <Icon name="down" size={16} />
        </button>
      </div>
    </div>
  </header>

  <div class="panel ways" id="ways-to-save" popover bind:this={menu}>
    <button disabled={!current} onclick={() => void save('version')}>
      <strong>In its place</strong>
      <span>
        {current
          ? 'Everyone sees this one on the board. The picture from before is kept as an earlier version.'
          : 'Someone deleted the picture from the board.'}
      </span>
    </button>
    <button onclick={() => void save('copy')}>
      <strong>As a new picture</strong>
      <span>Goes beside the one on the board, which stays as it is.</span>
    </button>
  </div>

  <div class="room" bind:this={room}></div>

  <div class="messages" role="status">
    {#if !current}
      <p class="panel">Someone deleted this picture. You can still save yours as a new one.</p>
    {:else if newer}
      <p class="panel">{newer.by || 'Someone'} added a newer version of this picture just now.</p>
    {:else if reduced}
      <p class="panel closable">
        This picture is too large for the browser. You are editing it at {source.w} by {source.h} pixels
        instead of {reduced.w} by {reduced.h}.
        <button class="icon-button" aria-label="Dismiss" onclick={() => (reduced = null)}>
          <Icon name="close" size={16} />
        </button>
      </p>
    {/if}
    {#if problem}
      <p class="panel closable problem">
        {problem}
        <button class="icon-button" aria-label="Dismiss" onclick={() => (problem = '')}>
          <Icon name="close" size={16} />
        </button>
      </p>
    {/if}
  </div>

  <div class="panel modes" role="toolbar" aria-label="What to change">
    {#each MODE_BUTTONS as { mode, name, icon }, index (mode)}
      <button
        class="mode"
        aria-pressed={editing.mode === mode}
        title="{SAYS[mode]} ({index + 1})"
        onclick={() => editing.pickMode(mode)}
      >
        <Icon name={icon} />
        {name}
      </button>
    {/each}
  </div>

  <section class="panel tray" aria-label={SAYS[editing.mode]}>
    {#if editing.mode === 'crop'}
      <CropPanel {editing} />
    {:else if editing.mode === 'adjust'}
      <AdjustPanel {editing} />
    {:else if editing.mode === 'draw'}
      <DrawPanel {editing} />
    {:else}
      <LayersPanel
        {editing}
        busy={opening}
        onFiles={addFiles}
        onItem={({ asset, mime, name }) =>
          void addPictures([{ mime, name, blob: () => workspace.assets.load(asset, name) }])}
      />
    {/if}
  </section>

  <div class="panel zoom" role="toolbar" aria-label="Zoom">
    <button class="icon-button" aria-label="Zoom out" onclick={() => view.zoomBy(0.8)}>
      <Icon name="minus" />
    </button>
    <button class="level" title="Show all of it (0)" onclick={() => view.showAll()}>
      <span class="visually-hidden">Show all of it. Now at</span>
      {percent}%
    </button>
    <button class="icon-button" aria-label="Zoom in" onclick={() => view.zoomBy(1.25)}>
      <Icon name="plus" />
    </button>
  </div>

  {#if question}
    <Ask {question} onDone={() => (question = null)} />
  {/if}
</div>

<style>
  .editor {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr) 292px;
    gap: 14px 24px;
    padding: 16px;
  }

  .editor > :global(.panel),
  header,
  .messages {
    z-index: 1;
  }

  header {
    grid-column: 1 / -1;
    display: flex;
    justify-content: space-between;
    gap: 8px;
    pointer-events: none;
  }

  header .panel,
  .modes,
  .zoom {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    pointer-events: auto;
  }

  .left {
    min-width: 0;
  }

  h2 {
    max-width: 320px;
    margin: 0;
    padding: 0 12px 0 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 15px;
    font-weight: 600;
  }

  .right .icon-button {
    flex: none;
  }

  .save {
    display: flex;
    gap: 1px;
    margin-left: 6px;
  }

  .save .button:first-child {
    min-width: 76px;
    border-radius: 9px 0 0 9px;
  }

  .save .more {
    width: 32px;
    border-radius: 0 9px 9px 0;
    padding: 0;
  }

  .ways {
    inset: 70px 16px auto auto;
    width: min(330px, calc(100vw - 32px));
    margin: 0;
    padding: 6px;
  }

  .ways button {
    display: grid;
    gap: 2px;
    width: 100%;
    border: 0;
    border-radius: 9px;
    padding: 9px 11px;
    background: none;
    text-align: left;
  }

  .ways button:hover:enabled {
    background: var(--hover);
  }

  .ways strong {
    font-weight: 600;
  }

  .ways span {
    font-size: 13.5px;
    color: var(--text-soft);
  }

  .room {
    grid-area: 2 / 1;
    margin: 8px 8px 8px 24px;
    pointer-events: none;
  }

  .messages {
    grid-area: 2 / 1;
    align-self: end;
    justify-self: center;
    display: grid;
    justify-items: center;
    gap: 8px;
    max-width: 520px;
  }

  .messages p {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 9px 14px;
    font-size: 14px;
  }

  .messages .closable {
    padding: 4px 4px 4px 14px;
  }

  .messages .icon-button {
    flex: none;
  }

  .messages .problem {
    color: var(--ember);
  }

  .modes {
    grid-area: 3 / 1;
    justify-self: center;
  }

  .mode {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    border: 0;
    border-radius: 9px;
    padding: 0 13px 0 9px;
    background: none;
    font-size: 14px;
    font-weight: 550;
  }

  .mode:hover {
    background: var(--hover);
  }

  .mode[aria-pressed='true'] {
    background: var(--accent-tint);
    color: var(--accent);
  }

  .tray {
    grid-area: 2 / 2;
    align-self: start;
    display: grid;
    gap: 20px;
    max-height: 100%;
    padding: 16px;
    overflow-y: auto;
    scrollbar-width: thin;
  }

  .zoom {
    grid-area: 3 / 2;
    justify-self: end;
  }

  .level {
    min-width: 56px;
    height: 36px;
    border: 0;
    border-radius: 9px;
    background: none;
    font-size: 13.5px;
    font-variant-numeric: tabular-nums;
  }

  .level:hover {
    background: var(--hover);
  }

  @media (max-width: 760px) {
    .editor {
      grid-template: auto minmax(0, 1fr) auto auto / minmax(0, 1fr);
      gap: 8px;
      padding: 8px;
    }

    .room {
      margin: 12px 14px;
    }

    .tray {
      grid-area: 3 / 1;
      gap: 16px;
      max-height: 34dvh;
      padding: 14px;
      align-self: end;
    }

    .modes {
      grid-area: 4 / 1;
      justify-self: stretch;
    }

    .mode {
      flex: 1;
      justify-content: center;
      padding: 0 4px;
    }

    .zoom {
      display: none;
    }

    h2 {
      font-size: 14px;
    }
  }
</style>
