<script lang="ts">
  import Clip from '../items/Clip.svelte';
  import Drawing from '../items/Drawing.svelte';
  import FileCard from '../items/FileCard.svelte';
  import Model from '../items/Model.svelte';
  import Note from '../items/Note.svelte';
  import Picture from '../items/Picture.svelte';
  import type { Item } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';

  const { item }: { item: Item } = $props();
  const workspace = getWorkspace();

  const label = $derived.by(() => {
    switch (item.type) {
      case 'note':
        return `Note: ${item.text.slice(0, 80) || 'empty'}`;
      case 'stroke':
        return 'Drawing';
      case 'shape':
        return item.shape[0]!.toUpperCase() + item.shape.slice(1);
      case 'image':
        return `Picture ${item.name}`;
      case 'audio':
        return `Audio clip ${item.name}`;
      case 'video':
        return `Video ${item.name}`;
      case 'model':
        return `3D model ${item.name}`;
      case 'file':
        return `File ${item.name}`;
    }
  });
  const isDrawing = $derived(item.type === 'stroke' || item.type === 'shape');

  function onfocus(event: FocusEvent) {
    // Only keyboard focus selects; pointers are handled by the stage.
    if (event.target !== event.currentTarget) return;
    if ((event.currentTarget as HTMLElement).matches(':focus-visible')) workspace.select([item.id]);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class={['item', { drawing: isDrawing }]}
  style:transform="translate({item.x}px, {item.y}px)"
  style:width="{item.w}px"
  style:height="{item.h}px"
  data-item={item.id}
  data-type={item.type}
  role="group"
  aria-label={label}
  tabindex="0"
  {onfocus}
>
  {#if item.type === 'note'}
    <Note {item} />
  {:else if item.type === 'stroke' || item.type === 'shape'}
    <Drawing {item} />
  {:else if item.type === 'image'}
    <Picture {item} />
  {:else if item.type === 'audio' || item.type === 'video'}
    <Clip {item} />
  {:else if item.type === 'model'}
    <Model {item} />
  {:else if item.type === 'file'}
    <FileCard {item} />
  {/if}
</div>

<style>
  .item {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
  }

  .drawing {
    pointer-events: none;
  }

  /* Selection already shows where keyboard focus is. */
  .item:focus-visible {
    outline: none;
  }
</style>
