<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import type { FileLike, GalleryItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';
  import { ownScroll } from '../lib/scroll';
  import VersionTab from '../components/versions/VersionTab.svelte';
  import Clip from './Clip.svelte';
  import FileCard from './FileCard.svelte';
  import Model from './Model.svelte';
  import Picture from './Picture.svelte';
  import SaveButton from './SaveButton.svelte';

  /** Pictures, video and models show one at a time; sounds and files are a list. */
  const { item }: { item: GalleryItem } = $props();
  const workspace = getSurroundings();
  const { board, canEdit, canOperate, comments } = workspace;
  /** Height of the strip below the picture. */
  const BAR = 40;

  const listed = $derived(item.kind === 'audio' || item.kind === 'file');
  const index = $derived(
    Math.max(
      0,
      item.members.findIndex(({ id }) => id === comments.memberOn(item)),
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
    if (next) show(next.id);
  }

  /** For everyone, also when a comment made this person look at another one alone. */
  function show(member: string) {
    comments.rejoin();
    board.turnTo(item.id, member);
  }

  let scrolled = $state(0);
  $effect(() => comments.describe(item.id, { scroll: { x: 0, y: scrolled } }));

  /** Brings the row that a comment is about into sight. */
  function keepRowInView(wanted: boolean) {
    return (row: HTMLElement) => {
      const list = row.parentElement;
      if (!wanted || !list) return;
      const [top, bottom] = [row.offsetTop - list.offsetTop, list.clientHeight - row.offsetHeight];
      list.scrollTop = Math.min(top, Math.max(list.scrollTop, top - bottom));
    };
  }

  /** Keeps the current one in sight when there are more than fit. */
  function keepInView(chosen: boolean) {
    return (element: HTMLElement) => {
      const strip = element.parentElement;
      if (!chosen || !strip) return;
      strip.scrollLeft = element.offsetLeft - (strip.clientWidth - element.offsetWidth) / 2;
    };
  }

  function takeOut(member: FileLike) {
    board.checkpoint();
    workspace.select(board.takeOut(item.id, [member.id]));
    board.checkpoint();
  }
</script>

{#snippet takeOutButton(member: FileLike)}
  {#if canEdit}
    <button
      class="icon-button"
      data-interactive
      aria-label="Take {member.name} out of the gallery"
      title="Take out of the gallery"
      onclick={() => takeOut(member)}
    >
      <Icon name="take-out" size={18} />
    </button>
  {/if}
{/snippet}

<div class={['card gallery', { chosen: workspace.selection.has(item.id) }]}>
  {#if listed}
    <ul
      onscroll={(event) => (scrolled = event.currentTarget.scrollTop)}
      {@attach ownScroll(workspace.selection.has(item.id))}
    >
      {#each item.members as member (member.id)}
        <li
          class={member.type}
          data-member={member.id}
          {@attach keepRowInView(comments.isAbout(member.id))}
        >
          <div class="entry">
            {#if member.type === 'audio'}
              {#key member.asset}<Clip item={member} />{/key}
            {:else if member.type === 'file'}
              <FileCard item={member} />
            {/if}
          </div>
          <VersionTab item={member} inline />
          {@render takeOutButton(member)}
        </li>
      {/each}
    </ul>
  {:else if current}
    <div class="shown" data-member={current.id} style:height="{place.h}px">
      {#key current.id + (current.type === 'video' ? current.asset : '')}
        {#if current.type === 'image'}
          <Picture item={current} whole />
        {:else if current.type === 'video'}
          <Clip item={current} />
        {:else if current.type === 'model'}
          <Model item={{ ...current, ...place }} />
        {/if}
      {/key}
      <!-- Turning it turns it for everyone. -->
      {#each canOperate ? ([{ name: 'Previous', by: -1, icon: 'previous' }, { name: 'Next', by: 1, icon: 'next' }] as const) : [] as { name, by, icon } (name)}
        <button
          class="turn {icon}"
          data-interactive
          aria-label={name}
          title={name}
          onclick={() => turn(by)}
        >
          <Icon name={icon} size={18} />
        </button>
      {/each}
    </div>
    <div class="bar">
      <div class="strip" data-interactive>
        {#each item.members as member, place (member.id)}
          {const url = $derived(
            member.type === 'image' && workspace.assets.states.get(member.asset)?.status === 'ready'
              ? workspace.assets.url(member.asset, member.mime)
              : null,
          )}
          <button
            class={['thumb', { picture: url }]}
            aria-label="Show {member.name}, {place + 1} of {item.members.length}"
            title={member.name}
            aria-current={member.id === current.id}
            disabled={!canOperate}
            onclick={() => show(member.id)}
            {@attach keepInView(member.id === current.id)}
          >
            {#if url}<img src={url} alt="" draggable="false" />{:else}{place + 1}{/if}
          </button>
        {/each}
      </div>
      <span class="visually-hidden" role="status">
        {index + 1} of {item.members.length}, {current.name}
      </span>
      {#if current.type !== 'video'}<SaveButton item={current} />{/if}
      <VersionTab item={current} inline />
      {@render takeOutButton(current)}
    </div>
  {/if}
</div>

<style>
  .gallery {
    display: flex;
    flex-direction: column;
  }

  .shown {
    position: relative;
    flex: none;
    background: var(--sunken);
  }

  /* What a gallery holds has no edge of its own. */
  .gallery :global(.card) {
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
  }

  .turn {
    position: absolute;
    top: 50%;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    margin-top: -18px;
    border: 1px solid var(--line);
    border-radius: 50%;
    background: var(--surface);
    box-shadow: var(--card-shadow);
    opacity: 0;
    transition: opacity 120ms;
  }

  .turn:hover {
    background: var(--hover);
  }

  .turn.previous {
    left: 10px;
  }

  .turn.next {
    right: 10px;
  }

  .gallery:is(:hover, :focus-within, .chosen) .turn {
    opacity: 1;
  }

  /* Without a pointer that hovers there is no other hint that there is more. */
  @media (hover: none) {
    .turn {
      opacity: 1;
    }
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 1;
    min-height: 0;
    padding: 0 4px;
    border-top: 1px solid var(--line);
  }

  .strip {
    position: relative;
    display: flex;
    flex: 1;
    gap: 5px;
    min-width: 0;
    padding: 4px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .thumb {
    flex: none;
    min-width: 28px;
    height: 26px;
    border: 0;
    border-radius: 6px;
    padding: 0;
    overflow: hidden;
    background: var(--hover);
    font-size: 12.5px;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }

  .thumb:disabled {
    opacity: 1;
  }

  .thumb img {
    display: block;
    width: 34px;
    height: 100%;
    object-fit: cover;
    opacity: 0.62;
    transition: opacity 120ms;
  }

  .thumb:hover:enabled {
    color: var(--text);
  }

  .thumb:is(:hover:enabled, [aria-current='true']) img {
    opacity: 1;
  }

  .thumb[aria-current='true'] {
    background: var(--accent-tint);
    color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent);
  }

  .icon-button {
    color: var(--text-soft);
    width: 30px;
    height: 30px;
    flex: none;
  }

  .icon-button:hover {
    color: var(--text);
  }

  ul {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    scrollbar-width: thin;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    height: 64px;
    padding-right: 6px;
  }

  li + li {
    border-top: 1px solid var(--line);
  }

  li.audio {
    height: 84px;
  }

  .entry {
    flex: 1;
    min-width: 0;
    height: 100%;
  }
</style>
