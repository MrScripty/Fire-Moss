<script lang="ts">
  import {
    BOXES,
    LINES,
    type BoxKind,
    type LineKind,
    type Route,
    type Tone,
  } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import type { Tool } from '../lib/workspace.svelte';
  import CommentHint from './comments/CommentHint.svelte';
  import Icon, { type IconName } from './Icon.svelte';
  import { BACKGROUNDS, INKS, INK_SIZES } from './ink';
  import SelectionBar from './SelectionBar.svelte';
  import Swatches from './Swatches.svelte';

  const { onGenerate, generating }: { onGenerate: () => void; generating: boolean } = $props();
  const workspace = getWorkspace();
  const { board, camera, comments } = workspace;

  interface Entry {
    tool: Tool & IconName;
    name: string;
    key?: string;
  }
  const ADDING: Entry[] = [
    { tool: 'select', name: 'Select', key: 'V' },
    { tool: 'hand', name: 'Move around', key: 'H' },
    { tool: 'note', name: 'Note', key: 'N' },
    { tool: 'sheet', name: 'Spreadsheet', key: 'S' },
    { tool: 'area', name: 'Area', key: 'F' },
  ];
  const DRAWING: Entry[] = [
    { tool: 'pen', name: 'Pen', key: 'P' },
    { tool: 'eraser', name: 'Eraser', key: 'E' },
  ];
  const BOX_TOOLS: Entry[] = [
    { tool: 'rectangle', name: 'Rectangle', key: 'R' },
    { tool: 'pill', name: 'Pill' },
    { tool: 'ellipse', name: 'Ellipse', key: 'O' },
    { tool: 'diamond', name: 'Diamond', key: 'D' },
    { tool: 'cylinder', name: 'Cylinder' },
  ];
  const LINE_TOOLS: Entry[] = [
    { tool: 'arrow', name: 'Arrow', key: 'A' },
    { tool: 'line', name: 'Line', key: 'L' },
  ];
  const ROUTES: { route: Route; name: string }[] = [
    { route: 'straight', name: 'Straight line' },
    { route: 'elbow', name: 'Line with corners' },
  ];

  const COMMENT: Entry = { tool: 'comment', name: 'Comment', key: 'C' };

  const box = $derived((BOXES as readonly Tool[]).includes(workspace.tool));
  const line = $derived((LINES as readonly Tool[]).includes(workspace.tool));
  /** The toolbar shows the shape and the line that were used last. */
  let lastBox = $state<BoxKind>('rectangle');
  let lastLine = $state<LineKind>('arrow');
  $effect(() => {
    if (box) lastBox = workspace.tool as BoxKind;
    if (line) lastLine = workspace.tool as LineKind;
  });
  const shownBox = $derived(BOX_TOOLS.find(({ tool }) => tool === lastBox)!);
  const shownLine = $derived(LINE_TOOLS.find(({ tool }) => tool === lastLine)!);

  let picker = $state<HTMLInputElement>()!;

  function onpick() {
    const { x, y } = camera.center;
    void workspace.addFiles([...(picker.files ?? [])], x, y);
    picker.value = '';
  }
</script>

{#snippet toolButton({ tool, name, key }: Entry)}
  <button
    class="icon-button"
    aria-label={name}
    aria-keyshortcuts={key}
    title={key ? `${name} (${key})` : name}
    aria-pressed={workspace.tool === tool}
    onclick={() => (workspace.tool = tool)}
  >
    <Icon name={tool} />
  </button>
{/snippet}

<div class="dock" data-panel="bottom">
  {#if box || line || workspace.tool === 'pen'}
    <div class="panel" role="toolbar" aria-label="Drawing options">
      {#if box}
        {#each BOX_TOOLS as entry (entry.tool)}
          {@render toolButton(entry)}
        {/each}
        <span class="rule"></span>
      {:else if line}
        {#each LINE_TOOLS as entry (entry.tool)}
          {@render toolButton(entry)}
        {/each}
        <span class="rule"></span>
        {#each ROUTES as { route, name } (route)}
          <button
            class="icon-button"
            aria-label={name}
            title={name}
            aria-pressed={workspace.route === route}
            onclick={() => (workspace.route = route)}
          >
            <Icon name={route} />
          </button>
        {/each}
        <span class="rule"></span>
      {/if}
      <Swatches
        options={INKS}
        chosen={workspace.inkColor}
        onChoose={(color) => (workspace.inkColor = color)}
      />
      <span class="rule"></span>
      {#if box}
        <Swatches
          options={BACKGROUNDS}
          chosen={workspace.fill}
          onChoose={(fill) => (workspace.fill = fill as Tone)}
        />
        <span class="rule"></span>
      {/if}
      {#each INK_SIZES as { name, size } (size)}
        <button
          class="icon-button"
          aria-label="{name} line"
          title="{name} line"
          aria-pressed={workspace.inkSize === size}
          onclick={() => (workspace.inkSize = size)}
        >
          <span class="dot" style:width="{size}px" style:height="{size}px"></span>
        </button>
      {/each}
    </div>
  {:else if workspace.tool === 'comment'}
    <CommentHint />
  {:else}
    <SelectionBar />
  {/if}

  {#if workspace.canEdit}
    <div class="panel" role="toolbar" aria-label="Tools">
      {#each ADDING as entry (entry.tool)}
        {@render toolButton(entry)}
      {/each}
      <button
        class="icon-button"
        aria-label="Add files"
        title="Add pictures, 3D models, audio, video or other files"
        onclick={() => picker.click()}
      >
        <Icon name="file" />
      </button>
      <button
        class="icon-button"
        aria-label="Generate with Pumas"
        title="Generate text, pictures or speech with Pumas Library"
        aria-expanded={generating}
        aria-pressed={generating}
        onclick={onGenerate}
      >
        <Icon name="sparkle" />
      </button>
      <span class="rule"></span>
      {#each DRAWING as entry (entry.tool)}
        {@render toolButton(entry)}
      {/each}
      {@render toolButton(shownBox)}
      {@render toolButton(shownLine)}
      {#if comments.canWrite}
        <span class="rule"></span>
        {@render toolButton(COMMENT)}
      {/if}
      <input
        bind:this={picker}
        type="file"
        multiple
        hidden
        aria-label="Files to add"
        onchange={onpick}
      />
      <span class="rule"></span>
      <button
        class="icon-button"
        aria-label="Undo"
        title="Undo (Ctrl+Z)"
        disabled={!workspace.canUndo}
        onclick={() => board.undo.undo()}
      >
        <Icon name="undo" />
      </button>
      <button
        class="icon-button"
        aria-label="Redo"
        title="Redo (Ctrl+Shift+Z)"
        disabled={!workspace.canRedo}
        onclick={() => board.undo.redo()}
      >
        <Icon name="redo" />
      </button>
    </div>
  {/if}
</div>

<div class="zoom panel" role="toolbar" aria-label="Zoom">
  <button class="icon-button" aria-label="Zoom out" onclick={() => camera.zoomBy(0.8)}>
    <Icon name="minus" />
  </button>
  <button
    class="level"
    title="Reset to 100% (0)"
    aria-label="Zoom {Math.round(camera.zoom * 100)}%. Reset to 100%"
    onclick={() => camera.zoomBy(1 / camera.zoom)}
  >
    {Math.round(camera.zoom * 100)}%
  </button>
  <button class="icon-button" aria-label="Zoom in" onclick={() => camera.zoomBy(1.25)}>
    <Icon name="plus" />
  </button>
  <button
    class="icon-button"
    aria-label="Show everything"
    title="Show everything (1)"
    onclick={() => workspace.fitAll()}
  >
    <Icon name="fit" />
  </button>
</div>

<style>
  .dock {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 16px;
    display: grid;
    justify-items: center;
    gap: 8px;
    pointer-events: none;
  }

  .dock > :global(.panel) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 2px;
    max-width: 100%;
    padding: 4px;
    pointer-events: auto;
  }

  .dock :global(.icon-button) {
    flex: none;
  }

  .dock :global(.rule) {
    width: 1px;
    height: 20px;
    margin: 0 5px;
    flex: none;
    background: var(--line);
  }

  .dot {
    border-radius: 50%;
    background: currentColor;
  }

  .zoom {
    position: absolute;
    right: 16px;
    bottom: 16px;
    display: flex;
    align-items: center;
    padding: 4px;
  }

  .level {
    width: 52px;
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

  /* Out of the way of the panels at the bottom, which can grow in height. */
  @media (max-width: 1040px) {
    .zoom {
      top: 76px;
      bottom: auto;
      left: 16px;
      right: auto;
    }
  }

  @media (max-width: 640px) {
    .zoom {
      display: none;
    }
  }
</style>
