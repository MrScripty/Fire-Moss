<script lang="ts">
  import { untrack } from 'svelte';
  import AssetGate from '../../items/AssetGate.svelte';
  import { isFileLike, type FileLike } from '../../lib/board/items';
  import { getWorkspace } from '../../lib/context';
  import { saveBlob } from '../../lib/save';
  import { versionFileName, type Version } from '../../lib/versions/versions';
  import { messageOf } from '../../lib/workspace.svelte';
  import Icon from '../Icon.svelte';
  import KeepUp from '../linked/KeepUp.svelte';
  import FileView from './FileView.svelte';
  import ModelView from './ModelView.svelte';
  import PictureView from './PictureView.svelte';
  import RecordingView from './RecordingView.svelte';
  import type { Side } from './side';
  import VersionList from './VersionList.svelte';

  /** The versions of one file. What is looked at or compared here, only this person sees. */
  const { id }: { id: string } = $props();
  const workspace = getWorkspace();
  const { assets, board } = workspace;

  let picker: HTMLInputElement | undefined = $state();
  let problem = $state('');
  let adding = $state(false);
  let comparing = $state(false);
  /** What was picked. Null stands for the version on the board, whichever that is. */
  let picked = $state<[string | null, string | null]>([workspace.versionAsked, null]);
  workspace.versionAsked = null;

  const item = $derived.by((): FileLike | null => {
    // Read so that this follows every change on the board.
    void workspace.stacked;
    const found = board.get(id);
    return found && isFileLike(found) ? found : null;
  });
  const versions = $derived(item?.versions ?? []);
  const sides = $derived(
    (comparing ? picked : [picked[0]]).flatMap((wanted, index): Side[] => {
      const at = versions.findIndex((version) => version.id === wanted);
      const version = versions[at] ?? versions.at(-1);
      const number = (at < 0 ? versions.length - 1 : at) + 1;
      return version ? [{ version, number, letter: index === 0 ? 'A' : 'B' }] : [];
    }),
  );
  /** Looking at other versions starts over; a remark or a move of the item does not. */
  const showing = $derived(sides.map(({ version }) => version.id).join(' '));
  const ready = $derived(
    sides.every(({ version }) => assets.states.get(version.asset)?.status === 'ready'),
  );

  $effect(() => {
    if (item) return;
    workspace.versionsOf = null;
    untrack(() => workspace.notify('That file is no longer on the board'));
  });

  function compare(on: boolean) {
    comparing = on;
    if (!on) return;
    const shown = versions.at(-1)?.id;
    const other = picked[0] && picked[0] !== shown ? picked[0] : versions.at(-2)?.id;
    picked = [other ?? null, null];
  }

  function pick(side: number, version: string) {
    const wanted = version === versions.at(-1)?.id ? null : version;
    const next: typeof picked = [...picked];
    // Comparing a version with itself says nothing, so they change places.
    if (comparing && picked[1 - side] === wanted) next[1 - side] = picked[side]!;
    next[side] = wanted;
    picked = next;
  }

  async function add() {
    const [file] = picker?.files ?? [];
    if (picker) picker.value = '';
    if (!file) return;
    problem = '';
    adding = true;
    try {
      const before = item?.asset;
      await workspace.addVersion(id, file);
      if (board.get(id) && item?.asset === before) {
        problem = `${file.name} is the same as the version on the board`;
      }
    } catch (error) {
      problem = messageOf(error, `Could not add ${file.name}`);
    } finally {
      adding = false;
    }
  }

  async function save({ asset, name }: Version, number: number) {
    problem = '';
    try {
      const data = await assets.load(asset, name);
      saveBlob(data, number === versions.length ? name : versionFileName(name, number));
    } catch (error) {
      problem = messageOf(error, 'Could not save the file');
    }
  }

  function bringBack(version: Version) {
    board.bringBack(id, version.id);
    picked = comparing ? [versions.at(-2)?.id ?? null, null] : [null, null];
  }

  const open = (dialog: HTMLDialogElement) => dialog.showModal();
</script>

<dialog
  class="panel"
  aria-labelledby="versions-title"
  {@attach open}
  onclose={() => (workspace.versionsOf = null)}
>
  {#if item}
    <header>
      <h2 id="versions-title">Versions of {item.name}</h2>
      {#if versions.length > 1}
        <fieldset class="segments">
          <legend class="visually-hidden">How to look at the versions</legend>
          <label>
            <input type="radio" checked={!comparing} onchange={() => compare(false)} /> Look at one
          </label>
          <label>
            <input type="radio" checked={comparing} onchange={() => compare(true)} /> Compare two
          </label>
        </fieldset>
      {/if}
      <form method="dialog">
        <button class="icon-button" aria-label="Close" title="Close">
          <Icon name="close" />
        </button>
      </form>
    </header>

    <div class="view">
      {#if !ready}
        <div class="waiting">
          {#each sides as { version, letter } (letter)}
            {const { asset, bytes, name } = $derived(version)}
            <AssetGate {asset} {bytes} {name}>
              {#snippet children()}<p>{name} is here</p>{/snippet}
            </AssetGate>
          {/each}
        </div>
      {:else}
        {#key showing}
          {#if item.type === 'image'}
            <PictureView {sides} />
          {:else if item.type === 'model'}
            <ModelView {sides} {item} />
          {:else if item.type === 'file'}
            <FileView {sides} />
          {:else}
            <RecordingView {sides} type={item.type} />
          {/if}
        {/key}
      {/if}
    </div>

    <div class="list">
      <div class="rows">
        <VersionList
          {versions}
          sides={sides.map(({ version }) => version.id)}
          editable={workspace.canEdit}
          onPick={pick}
          onBringBack={bringBack}
          onSave={(version, number) => void save(version, number)}
          onRemark={(version, words) => board.remarkOn(id, version.id, words)}
        />
      </div>
      {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
      {#if workspace.canEdit}
        <button class="button" disabled={adding} onclick={() => picker?.click()}>
          <Icon name="plus" size={18} />
          {adding ? 'Adding the file' : 'Add a new version'}
        </button>
        <input
          bind:this={picker}
          type="file"
          hidden
          aria-label="File for a new version"
          onchange={() => void add()}
        />
        <KeepUp {item} onProblem={(words) => (problem = words)} />
      {/if}
      <p class="private">What you look at and compare here, only you see.</p>
    </div>
  {/if}
</dialog>

<style>
  dialog[open] {
    display: grid;
    grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) 320px;
    width: min(1180px, calc(100vw - 32px));
    max-width: none;
    height: min(780px, calc(100dvh - 32px));
    max-height: none;
    padding: 0;
    overflow: hidden;
  }

  header {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 12px 12px 20px;
    border-bottom: 1px solid var(--line);
  }

  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.1rem;
  }

  dialog :global(.segments label) {
    white-space: nowrap;
  }

  .view {
    min-width: 0;
    min-height: 0;
    background: var(--sunken);
  }

  .waiting {
    display: grid;
    gap: 12px;
    height: 100%;
    padding: 20px;
  }

  .waiting p {
    align-self: center;
    margin: 0;
    text-align: center;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    padding: 10px;
    border-left: 1px solid var(--line);
  }

  .rows {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
  }

  .button {
    flex: none;
  }

  .problem,
  .private {
    margin: 0;
    padding: 0 6px;
    font-size: 13px;
  }

  .problem {
    color: var(--ember);
  }

  @media (max-width: 760px) {
    dialog[open] {
      grid-template: auto minmax(0, 11fr) minmax(0, 9fr) / minmax(0, 1fr);
      width: calc(100vw - 16px);
      height: calc(100dvh - 16px);
    }

    header {
      flex-wrap: wrap;
      gap: 8px;
      padding: 10px 10px 10px 14px;
    }

    header fieldset {
      order: 1;
      width: 100%;
    }

    .list {
      border-top: 1px solid var(--line);
      border-left: 0;
    }

    .private {
      display: none;
    }
  }
</style>
