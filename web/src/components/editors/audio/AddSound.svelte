<script lang="ts">
  import type { FileLike } from '../../../lib/board/items';
  import { getWorkspace } from '../../../lib/context';
  import { formatBytes } from '../../../lib/format';
  import Icon from '../../Icon.svelte';

  /** Picks a sound from the board or from this computer. */
  interface Props {
    onPick: (file: FileLike) => void;
    onFiles: (files: File[]) => void;
    onClose: () => void;
  }
  const { onPick, onFiles, onClose }: Props = $props();
  const workspace = getWorkspace();

  const choices = $derived(
    workspace.files().filter(({ type }) => type === 'audio' || type === 'video'),
  );
  let dialog: HTMLDialogElement;
  let picker: HTMLInputElement;

  function open(element: HTMLDialogElement) {
    dialog = element;
    element.showModal();
  }

  function pick(action: () => void) {
    dialog.close();
    action();
  }
</script>

<dialog class="panel" aria-labelledby="add-title" {@attach open} onclose={onClose}>
  <header>
    <h2 id="add-title">Add sound</h2>
    <form method="dialog">
      <button class="icon-button" aria-label="Close" title="Close"><Icon name="close" /></button>
    </form>
  </header>
  <p>It goes on a track of its own, at the playhead.</p>
  <button class="button" onclick={() => picker.click()}>
    <Icon name="file" size={18} /> Choose files from your computer
  </button>
  <input
    bind:this={picker}
    type="file"
    multiple
    hidden
    accept="audio/*,video/*,.mp3,.m4a,.aac,.ogg,.oga,.wav,.flac,.weba"
    aria-label="Sound files to add"
    onchange={() => {
      const files = [...(picker.files ?? [])];
      if (files.length > 0) pick(() => onFiles(files));
    }}
  />
  <h3 id="on-board">On this board</h3>
  <ul aria-labelledby="on-board">
    {#each choices as file (file.id)}
      <li>
        <button onclick={() => pick(() => onPick(file))}>
          <Icon name={file.type === 'video' ? 'screen' : 'sound'} size={18} />
          <span>{file.name}</span>
          <small>
            {file.type === 'video' ? 'Sound of a video, ' : ''}{formatBytes(file.bytes)}
          </small>
        </button>
      </li>
    {/each}
  </ul>
</dialog>

<style>
  dialog[open] {
    display: flex;
    flex-direction: column;
    max-height: min(560px, calc(100dvh - 32px));
  }

  header {
    display: flex;
    align-items: start;
    justify-content: space-between;
  }

  header form {
    margin: -6px -8px 0 0;
  }

  h3 {
    margin: 20px 0 4px;
    font-size: 14px;
    font-weight: 550;
    color: var(--text-soft);
  }

  ul {
    min-height: 0;
    margin: 0 -10px -10px;
    padding: 0;
    overflow-y: auto;
    list-style: none;
    scrollbar-width: thin;
  }

  li button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    border: 0;
    border-radius: 9px;
    padding: 4px 10px;
    background: none;
    text-align: left;
  }

  li button:hover {
    background: var(--hover);
  }

  li button:focus-visible {
    outline-offset: -2px;
  }

  li span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  small {
    flex: none;
    font-size: 13px;
    color: var(--text-soft);
  }
</style>
