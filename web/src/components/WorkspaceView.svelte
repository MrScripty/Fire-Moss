<script lang="ts">
  import { setWorkspace } from '../lib/context';
  import type { Workspace } from '../lib/workspace.svelte';
  import Notices from './Notices.svelte';
  import Stage from './Stage.svelte';
  import Toolbar from './Toolbar.svelte';
  import TopBar from './TopBar.svelte';

  // Mounted afresh for each board, so capturing the first value is intended.
  const props: { workspace: Workspace; onLeave: () => void } = $props();
  // svelte-ignore state_referenced_locally
  setWorkspace(props.workspace);
</script>

<svelte:head>
  <title>{props.workspace.title || 'Untitled board'} | Fire Moss</title>
</svelte:head>

<Stage />
<TopBar onLeave={props.onLeave} />
<Toolbar />
<Notices />
