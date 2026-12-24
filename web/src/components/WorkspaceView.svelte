<script lang="ts">
  import { setWorkspace } from '../lib/context';
  import type { Workspace } from '../lib/workspace.svelte';
  import Arrival from './Arrival.svelte';
  import Audience from './Audience.svelte';
  import CommentsPanel from './comments/CommentsPanel.svelte';
  import Invitation from './comments/Invitation.svelte';
  import GeneratePanel from './GeneratePanel.svelte';
  import LinkedAsk from './linked/LinkedAsk.svelte';
  import Notices from './Notices.svelte';
  import OutdatedNotice from './OutdatedNotice.svelte';
  import PresenterView from './PresenterView.svelte';
  import SearchPanel from './SearchPanel.svelte';
  import Stage from './Stage.svelte';
  import Toolbar from './Toolbar.svelte';
  import TopBar from './TopBar.svelte';
  import VersionsDialog from './versions/VersionsDialog.svelte';

  // Mounted afresh for each board, so capturing the first value is intended.
  const props: { workspace: Workspace; onLeave: () => void } = $props();
  // svelte-ignore state_referenced_locally
  setWorkspace(props.workspace);

  let generating = $state(false);
  let search: SearchPanel;
  // svelte-ignore state_referenced_locally
  const { comments } = props.workspace;
  // Both are in the same place, so the one opened last wins.
  $effect(() => {
    if (comments.panel) generating = false;
  });
</script>

<svelte:head>
  <title>{props.workspace.title || 'Untitled board'} | Fire Moss</title>
</svelte:head>

<Stage />
<Arrival />
<Audience />
<!-- Hidden instead of removed while presenting, because they may be busy. -->
<div class="tools" hidden={props.workspace.presenting.active}>
  <TopBar onLeave={props.onLeave} onSearch={() => void search.open()} />
  <Toolbar
    {generating}
    onGenerate={() => {
      generating = !generating;
      comments.panel = false;
    }}
  />
  {#if generating}
    <GeneratePanel onClose={() => (generating = false)} />
  {/if}
  {#if comments.panel}
    <CommentsPanel />
  {/if}
  <Invitation />
  {#if props.workspace.versionsOf}
    <VersionsDialog id={props.workspace.versionsOf} />
  {/if}
  <SearchPanel bind:this={search} />
  <LinkedAsk />
</div>
{#if props.workspace.presenting.active}
  <PresenterView />
{/if}
<OutdatedNotice />
<Notices />

<style>
  .tools:not([hidden]) {
    display: contents;
  }
</style>
