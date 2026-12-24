<script lang="ts">
  import type { FileLike } from '../../lib/board/items';
  import { getSurroundings } from '../../lib/context';
  import Icon from '../Icon.svelte';

  /** Says that a file has versions, and opens them. In a gallery it is a plain button. */
  const { item, inline = false }: { item: FileLike; inline?: boolean } = $props();
  const { showVersions } = getSurroundings();
  const count = $derived(item.versions.length);
  const about = $derived(
    count > 1 ? `Version ${count} of ${item.name}. Show all versions` : `Versions of ${item.name}`,
  );
</script>

{#if showVersions}
  <button
    class={inline ? 'icon-button inline' : 'tab'}
    data-interactive
    aria-label={about}
    title={count > 1 ? 'Show all versions' : 'Versions'}
    onclick={() => showVersions(item.id)}
  >
    {#if inline && count === 1}
      <Icon name="versions" size={18} />
    {:else}
      {inline ? `v${count}` : `Version ${count}`}
    {/if}
  </button>
{:else if count > 1}
  <span class={inline ? 'inline' : 'tab'}>{inline ? `v${count}` : `Version ${count}`}</span>
{/if}

<style>
  /* Sticks out behind the card, like the next sheet in a stack. */
  .tab {
    position: absolute;
    right: 22px;
    bottom: 100%;
    height: 22px;
    border: 1px solid var(--line);
    border-bottom: 0;
    border-radius: 8px 8px 0 0;
    padding: 0 9px;
    background: var(--surface);
    font-size: 12px;
    font-weight: 550;
    white-space: nowrap;
    color: var(--text-soft);
  }

  button.tab:hover {
    color: var(--accent);
  }

  .inline {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    flex: none;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-soft);
  }

  button.inline:hover {
    color: var(--text);
  }
</style>
