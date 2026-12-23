<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import type { Tool } from '../lib/workspace.svelte';
  import Icon, { type IconName } from './Icon.svelte';
  import { INKS, INK_SIZES } from './ink';

  const workspace = getWorkspace();
  const { board, camera } = workspace;

  const TOOLS: { tool: Tool & IconName; name: string; key: string }[] = [
    { tool: 'select', name: 'Select', key: 'V' },
    { tool: 'hand', name: 'Move around', key: 'H' },
    { tool: 'note', name: 'Note', key: 'N' },
    { tool: 'pen', name: 'Pen', key: 'P' },
    { tool: 'eraser', name: 'Eraser', key: 'E' },
    { tool: 'rectangle', name: 'Rectangle', key: 'R' },
    { tool: 'ellipse', name: 'Ellipse', key: 'O' },
    { tool: 'line', name: 'Line', key: 'L' },
    { tool: 'arrow', name: 'Arrow', key: 'A' },
  ];
  const DRAWING: Tool[] = ['pen', 'rectangle', 'ellipse', 'line', 'arrow'];
  const showInk = $derived(DRAWING.includes(workspace.tool));

  let picker: HTMLInputElement;

  function onpick() {
    const { x, y } = camera.center;
    void workspace.addFiles([...(picker.files ?? [])], x, y);
    picker.value = '';
  }
</script>

{#snippet toolButton({ tool, name, key }: (typeof TOOLS)[number])}
  <button
    class="icon-button"
    aria-label={name}
    aria-keyshortcuts={key}
    title="{name} ({key})"
    aria-pressed={workspace.tool === tool}
    onclick={() => (workspace.tool = tool)}
  >
    <Icon name={tool} />
  </button>
{/snippet}

<div class="dock">
  {#if showInk}
    <div class="ink panel" role="toolbar" aria-label="Ink">
      {#each INKS as ink (ink.color)}
        <button
          class="swatch"
          style:background={ink.color}
          aria-label="{ink.name} ink"
          aria-pressed={workspace.inkColor === ink.color}
          onclick={() => (workspace.inkColor = ink.color)}
        ></button>
      {/each}
      <span class="rule"></span>
      {#each INK_SIZES as { name, size } (size)}
        <button
          class="icon-button"
          aria-label="{name} line"
          aria-pressed={workspace.inkSize === size}
          onclick={() => (workspace.inkSize = size)}
        >
          <span class="dot" style:width="{size}px" style:height="{size}px"></span>
        </button>
      {/each}
    </div>
  {/if}

  <div class="tools panel" role="toolbar" aria-label="Tools">
    {#each TOOLS.slice(0, 3) as entry (entry.tool)}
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
    {#each TOOLS.slice(3) as entry (entry.tool)}
      {@render toolButton(entry)}
    {/each}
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

  .tools,
  .ink {
    display: flex;
    align-items: center;
    gap: 2px;
    max-width: 100%;
    padding: 5px;
    overflow-x: auto;
    pointer-events: auto;
  }

  .tools :global(.icon-button),
  .ink :global(.icon-button) {
    flex: none;
  }

  .rule {
    width: 1px;
    height: 24px;
    margin: 0 6px;
    flex: none;
    background: var(--edge);
  }

  .swatch {
    width: 26px;
    height: 26px;
    margin: 0 4px;
    flex: none;
    border: 1.5px solid rgb(23 37 28 / 25%);
    border-radius: 50%;
  }

  .swatch[aria-pressed='true'] {
    box-shadow:
      0 0 0 2px var(--lichen),
      0 0 0 4px var(--ink);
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
    padding: 5px;
  }

  .level {
    width: 54px;
    height: 38px;
    border: 0;
    border-radius: 8px;
    background: none;
    font-variant-numeric: tabular-nums;
  }

  .level:hover {
    background: var(--lichen-deep);
  }

  @media (max-width: 1040px) {
    .zoom {
      bottom: 76px;
    }
  }

  @media (max-width: 640px) {
    .zoom {
      display: none;
    }
  }
</style>
