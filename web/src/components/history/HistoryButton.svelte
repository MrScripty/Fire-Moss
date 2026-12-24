<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import Icon from '../Icon.svelte';

  const { history } = getWorkspace();
</script>

<button
  class="icon-button"
  aria-label="Board history"
  title="Board history"
  aria-expanded={history.panel}
  aria-pressed={history.panel}
  onclick={() => (history.panel = !history.panel)}
>
  <Icon name="history" />
</button>
