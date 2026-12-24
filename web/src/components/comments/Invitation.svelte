<script lang="ts">
  import { getWorkspace } from '../../lib/context';

  /** Shown instead of moving someone away from what they are writing. */
  const { comments } = getWorkspace();
</script>

{#if comments.invited}
  {const { id, name } = $derived(comments.invited)}
  <div class="panel" role="status">
    {name} is showing everyone a comment
    <button class="button primary" onclick={() => comments.open(id, true)}>Go there</button>
    <button class="button" onclick={() => (comments.invited = null)}>Stay here</button>
  </div>
{/if}

<style>
  .panel {
    position: absolute;
    left: 50%;
    top: 80px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: calc(100vw - 32px);
    padding: 6px 6px 6px 16px;
    transform: translateX(-50%);
  }

  .button {
    height: 30px;
  }

  @media (max-width: 640px) {
    .panel {
      top: 128px;
    }
  }
</style>
