<script lang="ts">
  import type { FileLike } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import { formatBytes } from '../lib/format';
  import { fileName, saveFiles, assetFiles } from '../lib/save';
  import { messageOf } from '../lib/workspace.svelte';
  import Icon from './Icon.svelte';
  import LinkedFiles from './linked/LinkedFiles.svelte';

  const workspace = getWorkspace();
  let dialog: HTMLDialogElement;
  let shown = $state(false);
  let saving = $state(false);
  let problem = $state('');
  const files = $derived(shown ? workspace.files() : []);
  const total = $derived(files.reduce((sum, { bytes }) => sum + bytes, 0));

  export function open() {
    problem = '';
    shown = true;
    dialog.showModal();
  }

  // Notices would be hidden behind the dialog, so problems are shown in it.
  async function save(items: FileLike[]) {
    saving = true;
    problem = '';
    try {
      const name = `${fileName(workspace.title) || 'board'} files`;
      await saveFiles(await assetFiles(items, workspace.assets), name);
    } catch (error) {
      problem = messageOf(error, 'Could not save the files');
    } finally {
      saving = false;
    }
  }

  function showVersions(id: string) {
    dialog.close();
    workspace.versionsOf = id;
  }

  function find(id: string) {
    dialog.close();
    workspace.find(id);
  }
</script>

<dialog
  bind:this={dialog}
  class="panel"
  aria-labelledby="files-title"
  onclose={() => (shown = false)}
>
  <h2 id="files-title">Files on this board</h2>
  {#if files.length === 0}
    <p>
      There are none yet.
      {#if workspace.canEdit}Drop files on the board, or use Add files in the toolbar.{/if}
    </p>
  {:else}
    <p>{files.length === 1 ? '1 file' : `${files.length} files`}, {formatBytes(total)}</p>
    <ul>
      {#each files as file (file.id)}
        <li>
          <div class="about">
            <span class="name">{file.name}</span>
            <span class="size">
              {formatBytes(file.bytes)}{workspace.assets.states.get(file.asset)?.status ===
              'missing'
                ? ', not here yet'
                : ''}
            </span>
            {#if file.versions.length > 1}
              <button class="versions" onclick={() => showVersions(file.id)}>
                {file.versions.length} versions<span class="visually-hidden"> of {file.name}</span>
              </button>
            {/if}
          </div>
          <button
            class="icon-button"
            aria-label="Show {file.name} on the board"
            title="Show on the board"
            onclick={() => find(file.id)}
          >
            <Icon name="find" />
          </button>
          <button
            class="icon-button"
            aria-label="Save {file.name}"
            title="Save to this computer"
            onclick={() => void save([file])}
          >
            <Icon name="download" />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if shown}<LinkedFiles />{/if}
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <div class="actions">
    {#if files.length > 1}
      <button class="button primary" disabled={saving} onclick={() => void save(files)}>
        {saving ? 'Collecting files' : 'Save all as a zip file'}
      </button>
    {/if}
    <button class="button" onclick={() => dialog.close()}>Close</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 32px));
  }

  ul {
    max-height: min(420px, 50vh);
    margin: 0 -8px 16px;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 4px 4px 8px;
    border-radius: 8px;
  }

  li:hover {
    background: var(--hover);
  }

  .about {
    flex: 1;
    min-width: 0;
    display: grid;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 550;
  }

  .size {
    font-size: 13px;
    color: var(--text-soft);
  }

  .versions {
    justify-self: start;
    border: 0;
    padding: 0;
    background: none;
    font-size: 13px;
    font-weight: 550;
    color: var(--accent);
  }

  .versions:hover {
    text-decoration: underline;
  }

  .problem {
    color: var(--ember);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
