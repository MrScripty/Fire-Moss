<script lang="ts">
  import Area from '../items/Area.svelte';
  import Clip from '../items/Clip.svelte';
  import Drawing from '../items/Drawing.svelte';
  import FileCard from '../items/FileCard.svelte';
  import Gallery from '../items/Gallery.svelte';
  import Model from '../items/Model.svelte';
  import Note from '../items/Note.svelte';
  import Picture from '../items/Picture.svelte';
  import Screen from '../items/Screen.svelte';
  import { isFileLike, type FileLikeType, type Item } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';
  import VersionTab from './versions/VersionTab.svelte';

  const { item }: { item: Item } = $props();
  const workspace = getSurroundings();

  const PLURALS: Record<FileLikeType, string> = {
    image: 'pictures',
    audio: 'audio clips',
    video: 'videos',
    model: '3D models',
    file: 'files',
  };

  const label = $derived.by(() => {
    switch (item.type) {
      case 'note':
        if (item.view === 'sheet') return 'Spreadsheet';
        return `Note: ${item.text.slice(0, 80) || 'empty'}`;
      case 'stroke':
        return 'Drawing';
      case 'shape':
        return `${item.shape[0]!.toUpperCase()}${item.shape.slice(1)}${item.text ? `: ${item.text}` : ''}`;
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
      case 'gallery':
        return `Gallery of ${item.members.length} ${PLURALS[item.kind]}`;
      case 'screen':
        return 'Shared screen';
      case 'area':
        return item.title ? `Area ${item.title}` : 'Untitled area';
    }
  });
  /** Only parts of these can be taken hold of, not the box around them. */
  const isOpen = $derived(['stroke', 'shape', 'area'].includes(item.type));

  function onfocus(event: FocusEvent) {
    // Only keyboard focus selects; pointers are handled by the stage.
    if (event.target !== event.currentTarget) return;
    if (!(event.currentTarget as HTMLElement).matches(':focus-visible')) return;
    workspace.select([item.id]);
    workspace.reveal(item);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class={['item', { open: isOpen }]}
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
    <!-- Another version starts with a player of its own. -->
    {#key item.asset}<Clip {item} />{/key}
  {:else if item.type === 'model'}
    <Model {item} />
  {:else if item.type === 'file'}
    <FileCard {item} />
  {:else if item.type === 'gallery'}
    <Gallery {item} />
  {:else if item.type === 'screen'}
    <Screen {item} />
  {:else if item.type === 'area'}
    <Area {item} />
  {/if}
  {#if isFileLike(item) && item.versions.length > 1}<VersionTab {item} />{/if}
</div>

<style>
  .item {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
  }

  .open {
    pointer-events: none;
  }

  /* Selection already shows where keyboard focus is. */
  .item:focus-visible {
    outline: none;
  }
</style>
