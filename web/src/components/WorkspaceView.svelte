<script lang="ts">
  import { setWorkspace } from '../lib/context';
  import { effects } from '../lib/effects/effects.svelte';
  import { greet } from '../lib/effects/sounds';
  import type { Workspace } from '../lib/workspace.svelte';
  import Arrival from './Arrival.svelte';
  import Audience from './Audience.svelte';
  import CommentsPanel from './comments/CommentsPanel.svelte';
  import Invitation from './comments/Invitation.svelte';
  import EditorHost from './EditorHost.svelte';
  import GeneratePanel from './GeneratePanel.svelte';
  import HistoryPanel from './history/HistoryPanel.svelte';
  import PastView from './history/PastView.svelte';
  import LinkedAsk from './linked/LinkedAsk.svelte';
  import Notices from './Notices.svelte';
  import OfferStatus from './offers/OfferStatus.svelte';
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
  const { comments, history } = props.workspace;
  /** Browsers let the page be heard from the first click or key on. */
  function welcome() {
    if (effects.today && !props.workspace.quiet) void greet(effects.today);
  }

  // All are in the same place, so the one opened last wins.
  $effect(() => {
    if (!comments.panel) return;
    generating = false;
    history.panel = false;
  });
  $effect(() => {
    if (!history.panel) return;
    generating = false;
    comments.panel = false;
  });
</script>

<svelte:window onpointerup={welcome} onkeydown={welcome} />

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
      history.panel = false;
    }}
  />
  <OfferStatus
    panelOpen={generating}
    onOpen={() => {
      generating = true;
      comments.panel = false;
      history.panel = false;
    }}
  />
  {#if generating}
    <GeneratePanel onClose={() => (generating = false)} />
  {/if}
  {#if comments.panel}
    <CommentsPanel />
  {/if}
  {#if history.panel}
    <HistoryPanel />
  {/if}
  {#if history.past}
    <PastView past={history.past} />
  {/if}
  <Invitation />
  {#if props.workspace.versionsOf}
    <VersionsDialog id={props.workspace.versionsOf} />
  {/if}
  {#if props.workspace.editorFor}
    {#key props.workspace.editorFor}<EditorHost id={props.workspace.editorFor} />{/key}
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
