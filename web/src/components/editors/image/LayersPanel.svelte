<script lang="ts">
  import { getWorkspace } from '../../../lib/context';
  import type { ImageItem } from '../../../lib/board/items';
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { MARK_NAMES, markName, type MarkKind } from '../../../lib/editors/image/marks';
  import Icon, { type IconName } from '../../Icon.svelte';
  import MarkOptions from './MarkOptions.svelte';

  const {
    editing,
    busy,
    onFiles,
    onItem,
  }: {
    editing: Editing;
    /** While a picture is being opened. */
    busy: boolean;
    onFiles: (files: Iterable<File>) => void;
    onItem: (item: ImageItem) => void;
  } = $props();
  const workspace = getWorkspace();
  const { assets } = workspace;

  const ICONS: Record<MarkKind, IconName> = {
    pen: 'pen',
    highlighter: 'highlighter',
    line: 'line',
    arrow: 'arrow',
    box: 'rectangle',
    ellipse: 'ellipse',
    cover: 'cover',
    text: 'letters',
    picture: 'picture',
  };

  let picker: HTMLInputElement;
  let choosing = $state(false);
  const onBoard = $derived(
    workspace.files().filter((item): item is ImageItem => item.type === 'image'),
  );
  const layers = $derived([...editing.edit.marks].reverse());

  $effect(() => {
    if (choosing) for (const { asset } of onBoard) assets.want(asset);
  });
</script>

<fieldset>
  <legend>Lay a picture on this one</legend>
  <div class="from">
    <button class="chip" disabled={busy} onclick={() => picker.click()}>From this device</button>
    <button
      class="chip"
      disabled={busy}
      aria-expanded={choosing}
      onclick={() => (choosing = !choosing)}
    >
      From the board
    </button>
  </div>
  <input
    bind:this={picker}
    type="file"
    accept="image/*"
    multiple
    hidden
    aria-label="Pictures to lay on this one"
    onchange={() => {
      onFiles([...(picker.files ?? [])]);
      picker.value = '';
    }}
  />
  {#if choosing}
    <div class="board">
      {#each onBoard as item (item.id)}
        {const url = $derived(assets.url(item.asset, item.mime))}
        <button
          aria-label="Add {item.name}"
          title={item.name}
          disabled={!url || busy}
          onclick={() => {
            choosing = false;
            onItem(item);
          }}
        >
          {#if url}<img src={url} alt="" draggable="false" />{/if}
        </button>
      {/each}
    </div>
  {/if}
</fieldset>

<fieldset>
  <legend>On the picture</legend>
  {#if layers.length === 0}
    <p class="hint">What you draw or add shows up here, with the top one first.</p>
  {:else}
    <ul>
      {#each layers as mark (mark.id)}
        <li>
          <button
            class="layer"
            aria-pressed={mark.id === editing.selected}
            onclick={() => (editing.selected = mark.id === editing.selected ? null : mark.id)}
          >
            <span class="kind" style:color={'color' in mark ? mark.color : null}>
              <Icon name={ICONS[mark.kind]} size={18} />
            </span>
            <span class="visually-hidden">
              {mark.kind === 'text' || mark.kind === 'picture' ? MARK_NAMES[mark.kind] : ''}
            </span>
            <span class="name">{markName(mark)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</fieldset>

{#if editing.chosen}
  <MarkOptions {editing} mark={editing.chosen} />
{/if}

<style>
  .from {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .from .chip {
    flex: 1;
  }

  .board {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    max-height: 210px;
    margin-top: 2px;
    overflow-y: auto;
    scrollbar-width: thin;
  }

  .board button {
    aspect-ratio: 1;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0;
    overflow: hidden;
    background: var(--sunken);
  }

  .board button:hover:enabled {
    border-color: var(--accent);
  }

  .board img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  ul {
    display: grid;
    gap: 2px;
    margin: 0 -8px;
    padding: 0;
    list-style: none;
  }

  .layer {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    height: 36px;
    border: 0;
    border-radius: 9px;
    padding: 0 8px;
    background: none;
    font-size: 14px;
    text-align: left;
  }

  .layer:hover {
    background: var(--hover);
  }

  .layer[aria-pressed='true'] {
    background: var(--accent-tint);
  }

  /* White and black marks have to be seen on either theme. */
  .kind {
    display: grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: 7px;
    background: light-dark(#cfd6d3, #5a6562);
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
