<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import Icon from './Icon.svelte';

  const workspace = getWorkspace();
</script>

<div class="notices" role="log" aria-label="Messages">
  {#each workspace.notices as notice (notice.id)}
    <div class="notice {notice.tone}">
      {notice.text}
      <button class="icon-button" aria-label="Dismiss" onclick={() => workspace.dismiss(notice.id)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  {/each}
</div>

<style>
  .notices {
    position: absolute;
    left: 50%;
    bottom: 136px;
    display: grid;
    gap: 8px;
    width: max-content;
    max-width: min(520px, calc(100vw - 32px));
    transform: translateX(-50%);
  }

  .notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 16px;
    border-radius: 10px;
    background: var(--ink);
    color: var(--lichen);
    box-shadow: var(--lift);
  }

  .error {
    background: var(--seta-deep);
  }

  .icon-button {
    flex: none;
    width: 30px;
    height: 30px;
    margin-left: auto;
  }

  .icon-button:hover {
    background: rgb(255 255 255 / 15%);
  }
</style>
