<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import Icon from '../Icon.svelte';
  import Entry from './Entry.svelte';

  /** Every comment on the board, the newest first. */
  const { comments } = getWorkspace();

  const open = $derived(comments.sorted.filter(({ resolved }) => !resolved));
  const resolved = $derived(comments.sorted.filter((thread) => thread.resolved));
  const shown = $derived(comments.filter === 'open' ? open : resolved);
</script>

<aside class="panel" aria-labelledby="comments-title">
  <header>
    <h2 id="comments-title">Comments</h2>
    <button class="icon-button" aria-label="Close" onclick={() => (comments.panel = false)}>
      <Icon name="close" />
    </button>
  </header>

  <fieldset class="segments">
    <legend class="visually-hidden">Which comments to list</legend>
    <label>
      <input type="radio" name="comments" value="open" bind:group={comments.filter} />
      Open{open.length > 0 ? ` (${open.length})` : ''}
    </label>
    <label>
      <input type="radio" name="comments" value="resolved" bind:group={comments.filter} />
      Resolved{resolved.length > 0 ? ` (${resolved.length})` : ''}
    </label>
  </fieldset>

  {#if shown.length > 0}
    <ul>
      {#each shown as thread (thread.id)}
        <li><Entry {thread} /></li>
      {/each}
    </ul>
  {:else if comments.filter === 'resolved'}
    <p>Nothing is resolved yet. When a comment is dealt with, resolve it and it moves here.</p>
  {:else if comments.canWrite}
    <p>
      Nothing is open. Choose Comment in the toolbar (C), then click what you want to talk about: a
      place on the board, a picture, a moment in a clip, a spot on a model or a cell.
    </p>
  {:else}
    <p>Nothing is open.</p>
  {/if}

  <footer>
    <label>
      <input
        type="checkbox"
        checked={comments.pinsShown}
        onchange={(event) => comments.showPins(event.currentTarget.checked)}
      />
      Show comments on the board
    </label>
    {#if comments.unread.size > 0}
      <button class="button" onclick={() => comments.markRead([...comments.unread.keys()])}>
        Mark all as read
      </button>
    {/if}
  </footer>
</aside>

<style>
  aside {
    position: absolute;
    right: 16px;
    top: 80px;
    display: flex;
    flex-direction: column;
    width: min(340px, calc(100vw - 32px));
    max-height: calc(100% - 170px);
    padding: 14px 16px;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 -8px 6px 0;
  }

  h2 {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
  }

  p {
    margin: 14px 2px 4px;
    color: var(--text-soft);
  }

  ul {
    flex: 1;
    min-height: 0;
    margin: 8px -8px 0;
    padding: 0;
    overflow-y: auto;
    scrollbar-width: thin;
    list-style: none;
  }

  li {
    /* Long lists only draw what is in sight. */
    content-visibility: auto;
    contain-intrinsic-size: auto 88px;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    font-size: 14px;
  }

  footer label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  footer input {
    accent-color: var(--accent);
  }

  footer .button {
    height: 30px;
    padding: 0 10px;
    font-size: 13.5px;
  }

  @media (max-width: 640px) {
    aside {
      top: 128px;
      max-height: calc(100% - 270px);
    }
  }
</style>
