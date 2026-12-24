<script lang="ts">
  import { onMount } from 'svelte';
  import Landing, { type Request } from './components/Landing.svelte';
  import WorkspaceView from './components/WorkspaceView.svelte';
  import { bareInvite, createRoom } from './generated/net/fire_moss_net';
  import { Latest } from './lib/latest';
  import { loadNetworking } from './lib/net/session';
  import { areaFromText, inviteFromUrl, showInvite } from './lib/route';
  import { loadProfile, type Profile } from './lib/storage';
  import { Workspace, messageOf } from './lib/workspace.svelte';

  let workspace = $state.raw<Workspace | null>(null);
  let invite = $state(inviteFromUrl());
  /** The area that the link in the address leads to. */
  let area = areaFromText(location.hash);
  let error = $state('');
  let busy = $state(false);
  /** People can follow another link before the board of the last one is open. */
  const latest = new Latest<Workspace>();

  async function open(request: Request, profile: Profile) {
    busy = true;
    error = '';
    try {
      const opened = await latest.open(async () => {
        await loadNetworking();
        const restore =
          request.kind === 'restore' ? await Workspace.readBackup(request.file) : undefined;
        const target = request.kind === 'join' ? request.invite : createRoom();
        return Workspace.open(target, profile, restore);
      });
      // Something else is being opened.
      if (!opened) return;
      busy = false;
      workspace = opened;
      if (request.kind === 'join') {
        workspace.destination = request.area ?? (request.invite === invite ? area : null);
      }
    } catch (cause) {
      busy = false;
      console.error('Opening a board failed', cause);
      error = `The board could not be opened: ${messageOf(cause, 'something went wrong')}`;
    }
  }

  /**
   * Whether a link can be followed on the open board. Any other invite opens the
   * board again, even the same one, because it knows new ways to the others.
   */
  function leadsHere(link: string, { bare, items, people }: Workspace): boolean {
    if (link === bare) return true;
    if (!area || !items.has(area) || people.others.size === 0) return false;
    try {
      return bareInvite(link) === bare;
    } catch {
      // Damaged. Opening it says so.
      return false;
    }
  }

  function leave() {
    workspace?.close();
    workspace = null;
    invite = null;
    showInvite(null);
  }

  $effect(() => {
    if (!workspace) return;
    // Without addresses: whoever reloads or bookmarks this finds the others
    // again even if everyone's address has changed. Someone may replace the
    // link while the board is open.
    showInvite(workspace.bare);
    invite = workspace.bare;
  });

  onMount(() => {
    // Reloading a board you already know goes straight back to it. A first
    // visit asks for a name, and that click lets the page play sound.
    const profile = loadProfile();
    if (invite && profile) void open({ kind: 'join', invite }, profile);
  });
</script>

<svelte:window
  onhashchange={() => {
    const next = inviteFromUrl();
    if (!next) return;
    area = areaFromText(location.hash);
    if (workspace && leadsHere(next, workspace)) {
      workspace.destination = area;
      showInvite(workspace.bare);
      return;
    }
    workspace?.close();
    workspace = null;
    invite = next;
    const profile = loadProfile();
    if (profile) {
      void open({ kind: 'join', invite: next }, profile);
    } else {
      latest.forget();
      busy = false;
    }
  }}
  onpagehide={(event) => {
    // Lets others drop our cursor at once instead of waiting for a timeout.
    if (!event.persisted) workspace?.close();
  }}
/>

{#if workspace}
  {#key workspace}
    <WorkspaceView {workspace} onLeave={leave} />
  {/key}
{:else}
  {#key invite}
    <Landing {invite} {error} {busy} onOpen={open} />
  {/key}
{/if}
