<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import type { FileLike, GalleryItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import { ownScroll } from '../lib/scroll';
  import Clip from './Clip.svelte';
  import FileCard from './FileCard.svelte';
  import Model from './Model.svelte';
  import Picture from './Picture.svelte';
  import SaveButton from './SaveButton.svelte';

  /** Pictures, video and models show one at a time; sounds and files are a list. */
  const { item }: { item: GalleryItem } = $props();
  const workspace = getWorkspace();
  const { board } = workspace;
  const BAR = 40;

  const listed = $derived(item.kind === 'audio' || item.kind === 'file');
  const index = $derived(
    Math.max(
      0,
      item.members.findIndex(({ id }) => id === item.current),
    ),
  );
  const current = $derived(item.members[index]);
  const place = $derived({ x: 0, y: 0, w: item.w, h: Math.max(1, item.h - BAR) });

  // Everyone keeps a copy of all of it, not only of what they happened to see.
  $effect(() => {
    for (const { asset } of item.members) workspace.assets.want(asset);
  });

  function turn(by: number) {
    const count = item.members.length;
    const next = item.members[(index + by + count) % count];
    if (next) board.turnTo(item.id, next.id);
  }

  function takeOut(member: FileLike) {
    board.checkpoint();
    workspace.select(board.takeOut(item.id, [member.id]));
    board.checkpoint();
  }
</script>

{#snippet takeOutButton(member: FileLike)}
  <button
    class="icon-button"
    data-interactive
    aria-label="Take {member.name} out of the gallery"
    title="Take out of the gallery"
    onclick={() => takeOut(member)}
  >
    <Icon name="take-out" size={18} />
  </button>
{/snippet}

<div class="gallery {item.kind}">
  {#if listed}
    <ul {@attach ownScroll(workspace.selection.has(item.id))}>
      {#each item.members as member (member.id)}
        <li class={member.type}>
          <div class="entry">
            {#if member.type === 'audio'}
              <Clip item={member} />
            {:else if member.type === 'file'}
              <FileCard item={member} />
            {/if}
          </div>
          {@render takeOutButton(member)}
        </li>
      {/each}
    </ul>
  {:else if current}
    <div class="shown" style:height="{place.h}px">
      {#key current.id}
        {#if current.type === 'image'}
          <Picture item={current} whole />
        {:else if current.type === 'video'}
          <Clip item={current} />
        {:else if current.type === 'model'}
          <Model item={{ ...current, ...place }} />
        {/if}
      {/key}
    </div>
    <div class="bar">
      <button
        class="icon-button"
        data-interactive
        aria-label="Previous"
        title="Previous"
        onclick={() => turn(-1)}
      >
        <Icon name="previous" size={18} />
      </button>
      <span class="count" role="status">{index + 1} of {item.members.length}</span>
      <button
        class="icon-button"
        data-interactive
        aria-label="Next"
        title="Next"
        onclick={() => turn(1)}
      >
        <Icon name="next" size={18} />
      </button>
      <span class="name">{current.name}</span>
      {#if current.type !== 'video'}<SaveButton item={current} />{/if}
      {@render takeOutButton(current)}
    </div>
  {/if}
</div>

<style>
  .gallery {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: 10px;
    background: var(--lichen);
    box-shadow: 0 1px 3px rgb(23 37 28 / 26%);
  }

  .shown {
    flex: none;
    background: var(--lichen-deep);
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 1;
    min-height: 0;
    padding: 0 4px;
  }

  .icon-button {
    width: 32px;
    height: 32px;
    flex: none;
  }

  .count {
    flex: none;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .name {
    flex: 1;
    min-width: 0;
    padding-left: 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    color: var(--ink-soft);
  }

  ul {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 8px 4px 0 8px;
    overflow-y: auto;
    scrollbar-width: thin;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 64px;
    margin-bottom: 8px;
  }

  li.audio {
    height: 92px;
  }

  .entry {
    flex: 1;
    min-width: 0;
    height: 100%;
  }
</style>
