<script lang="ts">
  import { isArea, withContents } from '../lib/board/areas';
  import { holderOf } from '../lib/board/diagram';
  import {
    isBox,
    isFileLike,
    isLine,
    type Item,
    type NoteItem,
    type Route,
    type Tone,
  } from '../lib/board/items';
  import type { Patch } from '../lib/board/board';
  import { areaAroundSelection } from '../lib/canvas/area-gestures';
  import { getWorkspace } from '../lib/context';
  import { editable } from '../lib/editors';
  import type { Format } from '../lib/markdown/format';
  import { canSave } from '../lib/save';
  import { MAX_COLUMNS, MAX_ROWS, refOf } from '../lib/sheet/grid';
  import Icon, { type IconName } from './Icon.svelte';
  import { BACKGROUNDS, INKS } from './ink';
  import Swatches from './Swatches.svelte';

  /** What can be done with the selected items. Stays put, like the tools. */
  const workspace = getWorkspace();
  const { board, items, selection } = workspace;

  const chosen = $derived(
    [...selection].map((id) => items.get(id)).filter((item): item is Item => item !== undefined),
  );
  const only = $derived(chosen.length === 1 ? chosen[0] : undefined);
  const file = $derived(only && isFileLike(only) ? only : null);
  const note = $derived(only?.type === 'note' ? only : null);
  const lines = $derived(chosen.filter(isLine));
  const allLines = $derived(lines.length > 0 && lines.length === chosen.length);
  const inked = $derived(chosen.every((item) => item.type === 'stroke' || item.type === 'shape'));
  const filled = $derived(chosen.every((item) => 'tone' in item || isBox(item)));
  const area = $derived(only && isArea(only) ? only : null);
  const allAreas = $derived(chosen.every(isArea));
  /** Whether anything lies in the selected areas that would stay behind. */
  const hasContents = $derived(
    chosen.some(isArea) && withContents(selection, items).size > selection.size,
  );
  const canConnect = $derived(chosen.length === 2 && chosen.every((item) => holderOf(item)));

  const FORMATS: { format: Format; name: string; icon: IconName }[] = [
    { format: 'heading', name: 'Heading', icon: 'heading' },
    { format: 'bold', name: 'Bold (Ctrl+B)', icon: 'bold' },
    { format: 'italic', name: 'Italic (Ctrl+I)', icon: 'italic' },
    { format: 'list', name: 'List', icon: 'list' },
    { format: 'tasks', name: 'Checklist', icon: 'tasks' },
    { format: 'link', name: 'Link', icon: 'share' },
    { format: 'code', name: 'Code', icon: 'code' },
  ];
  const ROUTES: { route: Route; name: string }[] = [
    { route: 'straight', name: 'Straight line' },
    { route: 'elbow', name: 'Line with corners' },
  ];

  function agreed<T>(values: T[]): T | null {
    return values.every((value) => value === values[0]) ? (values[0] ?? null) : null;
  }

  function patchAll(patchFor: (item: Item) => Patch) {
    board.checkpoint();
    board.update(chosen.map((item) => [item.id, patchFor(item)]));
    board.checkpoint();
  }

  function setBackground(value: string) {
    const tone = value as Tone;
    if (chosen.some(isBox)) workspace.fill = tone;
    if (chosen.some(isArea)) workspace.areaTone = tone;
    patchAll((item) => ('tone' in item ? { tone } : { fill: tone }));
  }

  async function copyLink(id: string) {
    try {
      await navigator.clipboard.writeText(workspace.link(workspace.canEdit, id));
      const may = workspace.canEdit ? 'edit' : 'look at';
      workspace.notify(
        `The link to this area was copied. It is also an invite: whoever has it can ${may} the board.`,
      );
    } catch {
      workspace.notify('Copying was blocked. Allow it in the browser and try again.', 'error');
    }
  }

  function setRoute(route: Route) {
    workspace.route = route;
    patchAll(() => ({ route }));
  }

  function connect() {
    const [from, to] = chosen;
    if (!from || !to) return;
    board.checkpoint();
    const { inkColor: color, inkSize: size, route } = workspace;
    const id = board.add({
      type: 'shape',
      shape: 'arrow',
      ...{ color, size, route, from: from.id, to: to.id },
      // Where it runs follows from what it connects.
      ...{ x: from.x, y: from.y, w: 1, h: 1, flipX: false, flipY: false },
    });
    workspace.select([id]);
  }

  let picker: HTMLInputElement | undefined = $state();

  function addVersion() {
    const [version] = picker?.files ?? [];
    if (picker) picker.value = '';
    if (version && file) void workspace.tryVersion(file.id, version);
  }

  function separate() {
    if (only?.type !== 'gallery') return;
    board.checkpoint();
    const members = only.members.map(({ id }) => id);
    workspace.select(board.takeOut(only.id, members));
    board.checkpoint();
  }

  function resizeSheet(
    { id, rows, columns, h }: NoteItem,
    by: { rows?: 1 | -1; columns?: 1 | -1 },
  ) {
    board.checkpoint();
    const next = { rows: rows + (by.rows ?? 0), columns: columns + (by.columns ?? 0) };
    // What is in a row or column goes away with it.
    const lost: string[] = [];
    if (by.rows === -1) {
      for (let column = 0; column < columns; column += 1)
        lost.push(refOf({ row: rows - 1, column }));
    } else if (by.columns === -1) {
      for (let row = 0; row < rows; row += 1) lost.push(refOf({ row, column: columns - 1 }));
    }
    board.setCells(id, Object.fromEntries(lost.map((ref) => [ref, ''])));
    board.setGridSize(id, { ...next, h: Math.max(80, h + (by.rows ?? 0) * 24) });
    board.checkpoint();
  }
</script>

{#snippet action(name: string, icon: IconName, run: () => void, disabled = false)}
  <button class="icon-button" aria-label={name} title={name} {disabled} onclick={run}>
    <Icon name={icon} />
  </button>
{/snippet}

{#snippet save()}
  {#if chosen.some(canSave)}
    <button class="wide" onclick={() => void workspace.save(chosen)}>
      <Icon name="download" /> Save
    </button>
  {/if}
{/snippet}

{#snippet linkTo(id: string)}
  <button
    class="wide"
    disabled={!workspace.online}
    title={workspace.online
      ? 'Copy a link that opens the board at this area'
      : 'Available once you are connected'}
    onclick={() => void copyLink(id)}
  >
    <Icon name="share" /> Copy link
  </button>
{/snippet}

{#if !workspace.canEdit}
  {#if area || chosen.some(canSave)}
    <div class="panel" role="toolbar" aria-label="Selected items">
      {#if area}{@render linkTo(area.id)}{/if}
      {@render save()}
    </div>
  {/if}
{:else if chosen.length > 0}
  <div class="panel" role="toolbar" aria-label="Selected items">
    {#if workspace.formatter && workspace.active}
      {#each FORMATS as { format, name, icon } (format)}
        <!-- Keeps the text selected while the button is pressed. -->
        <button
          class="icon-button"
          aria-label={name}
          title={name}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => workspace.formatter?.(format)}
        >
          <Icon name={icon} />
        </button>
      {/each}
      <span class="rule"></span>
    {/if}

    {#if inked}
      <Swatches
        options={INKS}
        chosen={agreed(chosen.map((item) => ('color' in item ? item.color : null)))}
        onChoose={(color) => patchAll(() => ({ color }))}
      />
      <span class="rule"></span>
    {/if}
    {#if filled}
      <Swatches
        options={BACKGROUNDS}
        chosen={agreed(
          chosen.map((item) =>
            'tone' in item ? item.tone : item.type === 'shape' ? item.fill : null,
          ),
        )}
        onChoose={setBackground}
      />
      <span class="rule"></span>
    {/if}
    {#if allLines}
      {#each ROUTES as { route, name } (route)}
        <button
          class="icon-button"
          aria-label={name}
          title={name}
          aria-pressed={lines.every((line) => line.route === route)}
          onclick={() => setRoute(route)}
        >
          <Icon name={route} />
        </button>
      {/each}
      <span class="rule"></span>
    {/if}

    {#if note?.view === 'sheet'}
      {@render action(
        'Add a row',
        'add-row',
        () => resizeSheet(note, { rows: 1 }),
        note.rows >= MAX_ROWS,
      )}
      {@render action(
        'Remove the last row',
        'remove-row',
        () => resizeSheet(note, { rows: -1 }),
        note.rows <= 1,
      )}
      {@render action(
        'Add a column',
        'add-column',
        () => resizeSheet(note, { columns: 1 }),
        note.columns >= MAX_COLUMNS,
      )}
      {@render action(
        'Remove the last column',
        'remove-column',
        () => resizeSheet(note, { columns: -1 }),
        note.columns <= 1,
      )}
      <span class="rule"></span>
    {/if}
    {#if note}
      <button
        class="wide"
        onclick={() => board.setNoteView(note.id, note.view === 'sheet' ? 'text' : 'sheet')}
      >
        <Icon name={note.view === 'sheet' ? 'note' : 'sheet'} />
        {note.view === 'sheet' ? 'Turn into text' : 'Turn into spreadsheet'}
      </button>
    {/if}
    {#if area}
      <button class="wide" onclick={() => workspace.activate(area.id)}>
        <Icon name="pen" /> Rename
      </button>
      {@render linkTo(area.id)}
    {/if}
    {#if chosen.length > 1}
      <button
        class="wide"
        title="Make an area around these (Ctrl+G)"
        onclick={() => areaAroundSelection(workspace)}
      >
        <Icon name="area" /> Make an area
      </button>
    {/if}
    {#if canConnect}
      <button class="wide" onclick={connect}><Icon name="connect" /> Connect</button>
    {/if}
    {#if only?.type === 'gallery'}
      <button class="wide" onclick={separate}><Icon name="separate" /> Separate all</button>
    {/if}
    {#if only && editable(only)}
      <button
        class="wide"
        title="Edit this file (double-click)"
        onclick={() => workspace.edit(only)}
      >
        <Icon name="edit" /> Edit
      </button>
    {/if}
    {#if file}
      <button
        class="wide"
        title="Put another file in its place, and keep this one as an earlier version"
        onclick={() => picker?.click()}
      >
        <Icon name="versions" /> New version
      </button>
      <input
        bind:this={picker}
        type="file"
        hidden
        aria-label="File for a new version of {file.name}"
        onchange={addVersion}
      />
      {#if file.versions.length > 1}
        <button class="wide" onclick={() => (workspace.versionsOf = file.id)}>
          {file.versions.length} versions
        </button>
      {/if}
    {/if}
    {@render save()}

    {#if only && workspace.comments.canWrite}
      {@render action('Comment (Ctrl+Alt+M)', 'comment', () => workspace.comments.startHere())}
    {/if}
    {@render action('Duplicate', 'copy', () => workspace.duplicateSelected())}
    {#if !allAreas}
      {@render action('Bring to front', 'front', () => board.restack(selection, 'front'))}
      {@render action('Send to back', 'back', () => board.restack(selection, 'back'))}
    {/if}
    {#if hasContents}
      <button
        class="wide"
        title="Delete what is inside as well (Shift+Delete)"
        onclick={() => workspace.removeSelected(true)}
      >
        <Icon name="trash" /> Delete with contents
      </button>
    {/if}
    {@render action(hasContents ? 'Delete, but keep the contents' : 'Delete', 'trash', () =>
      workspace.removeSelected(),
    )}
  </div>
{/if}

<style>
  .wide {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    border: 0;
    border-radius: 9px;
    padding: 0 11px 0 8px;
    background: none;
    font-size: 14px;
    font-weight: 550;
    white-space: nowrap;
  }

  .wide:hover:not(:disabled) {
    background: var(--hover);
  }
</style>
