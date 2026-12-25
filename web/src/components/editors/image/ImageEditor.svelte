<script lang="ts">
  import { untrack } from 'svelte';
  import AssetGate from '../../../items/AssetGate.svelte';
  import type { ImageItem } from '../../../lib/board/items';
  import { getWorkspace } from '../../../lib/context';
  import type { EditorProps } from '../../../lib/editors';
  import Opening from './Opening.svelte';

  /** Edits a picture from the board. Only the result is shared, and only when it is saved. */
  const { id, onClose }: EditorProps = $props();
  const workspace = getWorkspace();

  /** As it was at the start. What others do to it meanwhile is dealt with when saving. */
  const original = untrack(() => {
    const item = workspace.board.get(id);
    return item?.type === 'image' ? item : null;
  }) as ImageItem | null;

  $effect(() => {
    if (!original) onClose();
  });

  /** Asks first when there is something to lose. Set by what is open. */
  let leave: (() => void) | null = $state(null);
  const ask = () => (leave ? leave() : onClose());

  function open(dialog: HTMLDialogElement) {
    dialog.showModal();
    // Browsers close a dialog on their own when it was asked for twice.
    dialog.addEventListener('close', (event) => {
      if (event.target !== dialog) return;
      if (!leave) onClose();
      else if (dialog.isConnected) {
        dialog.showModal();
        leave();
      }
    });
  }
</script>

<!-- A file that is dropped beside the picture must not replace the page. -->
<dialog
  aria-label="Edit {original?.name}"
  {@attach open}
  oncancel={(event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    ask();
  }}
  ondragover={(event) => event.preventDefault()}
  ondrop={(event) => event.preventDefault()}
>
  {#if original}
    <AssetGate asset={original.asset} bytes={original.bytes} name={original.name}>
      {#snippet children(blob)}
        <Opening {blob} {original} {onClose} onLeaveWith={(how) => (leave = how)} />
      {/snippet}
    </AssetGate>
    {#if workspace.assets.states.get(original.asset)?.status !== 'ready'}
      <button class="button" onclick={onClose}>Close</button>
    {/if}
  {/if}
</dialog>

<style>
  dialog {
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    border: 0;
    padding: 0;
    overflow: hidden;
    background: var(--neutral);
    color: var(--text);
  }

  /* While the picture is on its way from someone. */
  dialog > :global(.waiting) {
    position: absolute;
    left: 50%;
    top: 50%;
    width: min(320px, calc(100vw - 32px));
    height: auto;
    background: var(--surface);
    translate: -50% -50%;
  }

  dialog > .button {
    position: absolute;
    left: 50%;
    top: calc(50% + 70px);
    translate: -50%;
  }

  /* What the panels have in common. */
  dialog :global(fieldset:not(.segments)) {
    display: grid;
    gap: 9px;
    min-width: 0;
    margin: 0;
    border: 0;
    padding: 0;
  }

  dialog :global(legend) {
    margin-bottom: 9px;
  }

  dialog :global(legend.visually-hidden) {
    margin: 0;
  }

  dialog :global(.chips) {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  dialog :global(.chip) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    border: 1px solid var(--line);
    border-radius: 9px;
    padding: 0 11px;
    background: var(--surface);
    font-size: 14px;
    white-space: nowrap;
  }

  dialog :global(.chip:hover:enabled) {
    background: var(--hover);
  }

  dialog :global(.chip[aria-pressed='true']) {
    border-color: var(--accent);
    background: var(--accent-tint);
    color: var(--accent);
  }

  dialog :global(.chip.icon) {
    padding: 0 8px;
  }

  /* On phones the rows are pushed aside instead of taking the room of the picture. */
  @media (max-width: 760px) {
    dialog :global(.chips) {
      flex-wrap: nowrap;
      margin: 0 -14px;
      padding: 0 14px;
      overflow-x: auto;
      scrollbar-width: none;
    }

    dialog :global(.chip) {
      flex: none;
    }
  }

  dialog :global(.link) {
    justify-self: start;
    border: 0;
    border-radius: 6px;
    padding: 0;
    background: none;
    font-size: 13.5px;
    font-weight: 550;
    color: var(--accent);
  }

  dialog :global(.link:hover) {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  dialog :global(.hint) {
    margin: 0;
    font-size: 13.5px;
    color: var(--text-soft);
  }
</style>
