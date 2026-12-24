<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import Icon from '../Icon.svelte';

  /** Opens the list, and says how many remarks from others are waiting. */
  const { comments } = getWorkspace();
  const unread = $derived([...comments.unread.values()].reduce((sum, count) => sum + count, 0));
</script>

<button
  class="icon-button"
  aria-label={unread > 0 ? `Comments, ${unread} unread` : 'Comments'}
  title="Comments"
  aria-expanded={comments.panel}
  aria-pressed={comments.panel}
  onclick={() => (comments.panel = !comments.panel)}
>
  <Icon name="comment" />
  {#if unread > 0}<span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>{/if}
</button>

<style>
  button {
    position: relative;
  }

  span {
    position: absolute;
    left: 20px;
    top: -2px;
    min-width: 17px;
    border: 1.5px solid var(--surface);
    border-radius: 9px;
    padding: 0 3px;
    background: var(--accent);
    font-size: 11px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    line-height: 14px;
    color: var(--on-accent);
  }
</style>
