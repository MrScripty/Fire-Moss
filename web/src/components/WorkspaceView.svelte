<script lang="ts">
  import { setWorkspace } from '../lib/context';
  import type { Workspace } from '../lib/workspace.svelte';
  import GeneratePanel from './GeneratePanel.svelte';
  import Notices from './Notices.svelte';
  import Stage from './Stage.svelte';
  import Toolbar from './Toolbar.svelte';
  import TopBar from './TopBar.svelte';

  // Mounted afresh for each board, so capturing the first value is intended.
  const props: { workspace: Workspace; onLeave: () => void } = $props();
  // svelte-ignore state_referenced_locally
  setWorkspace(props.workspace);

  let generating = $state(false);
</script>

<svelte:head>
  <title>{props.workspace.title || 'Untitled board'} | Fire Moss</title>
</svelte:head>

<Stage />
<TopBar onLeave={props.onLeave} />
<Toolbar {generating} onGenerate={() => (generating = !generating)} />
{#if generating}
  <GeneratePanel onClose={() => (generating = false)} />
{/if}
<Notices />
