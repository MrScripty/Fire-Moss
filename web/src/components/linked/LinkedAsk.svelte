<!-- After a reload the browser wants a click before linked files can be read again. -->
<script lang="ts">
  import { getWorkspace } from '../../lib/context';

  const { linked } = getWorkspace();
  let later = $state(false);
  const names = $derived(linked.asking.map(({ name }) => name));
</script>

{#if names.length > 0 && !later}
  <div class="ask panel" role="status">
    <span>
      {names.length === 1 ? names[0] : `${names.length} linked files and folders`} can be kept up to date
      again once you allow it.
    </span>
    <button class="button primary" onclick={() => void linked.continue()}>Allow</button>
    <button class="button" onclick={() => (later = true)}>Not now</button>
  </div>
{/if}

<style>
  .ask {
    position: absolute;
    left: 50%;
    top: 80px;
    display: flex;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: calc(100vw - 32px);
    padding: 6px 6px 6px 16px;
    font-size: 14px;
    transform: translateX(-50%);
  }

  .ask .button {
    height: 32px;
  }

  @media (max-width: 640px) {
    .ask {
      top: 128px;
    }
  }
</style>
