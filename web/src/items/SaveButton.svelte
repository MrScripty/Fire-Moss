<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import type { FileLike } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';

  const { item }: { item: FileLike } = $props();
  const workspace = getWorkspace();
</script>

<button
  class="icon-button"
  data-interactive
  aria-label="Save {item.name}"
  title="Save to this computer"
  onclick={() => void workspace.save([item])}
>
  <Icon name="download" size={18} />
</button>

<style>
  button {
    width: 30px;
    height: 30px;
    flex: none;
    color: var(--text-soft);
  }

  button:hover {
    color: var(--text);
  }
</style>
