<script lang="ts">
  import { untrack } from 'svelte';
  import type { ImageItem } from '../../../lib/board/items';
  import { loadFont } from '../../../lib/editors/image/draw';
  import { Editing } from '../../../lib/editors/image/editing.svelte';
  import { openSource, stillOf, type Still } from '../../../lib/editors/image/source';
  import { messageOf } from '../../../lib/workspace.svelte';
  import Editor from './Editor.svelte';

  /** Gets the pixels of a picture, and says first if editing makes another kind of picture of it. */
  const {
    blob,
    original,
    onClose,
    onLeaveWith,
  }: {
    blob: Blob;
    original: ImageItem;
    onClose: () => void;
    /** Hands over what to do when someone wants to leave. */
    onLeaveWith: (how: (() => void) | null) => void;
  } = $props();

  const EXPLAINED: Record<Exclude<Still, null>, { title: string; words: string; go: string }> = {
    moving: {
      title: 'This picture moves',
      words:
        'Only its first frame can be edited, and it is saved as a still picture. The moving one is kept as the version before.',
      go: 'Edit the first frame',
    },
    drawing: {
      title: 'This picture is made of lines',
      words:
        'It stays sharp at any size. Once it is edited it is made of pixels like a photo, and saved as a PNG. The one made of lines is kept as the version before.',
      go: 'Edit it as pixels',
    },
  };

  let still = $state<Still>(null);
  let agree: (() => void) | undefined;
  let editing = $state.raw<Editing | null>(null);
  let problem = $state('');

  // The blob and the item stay the same for as long as this is shown.
  $effect(() => {
    let closed = false;
    let opened: Editing | null = null;
    untrack(async () => {
      try {
        still = await stillOf(blob, original.mime);
        if (still) await new Promise<void>((resolve) => (agree = resolve));
        still = null;
        const [source] = await Promise.all([
          openSource(blob, original.mime, original.name),
          loadFont(),
        ]);
        opened = new Editing(source);
        if (closed) opened.release();
        else editing = opened;
      } catch (error) {
        console.warn('A picture could not be opened', error);
        problem = messageOf(error, `Could not open ${original.name}`);
      }
    });
    return () => {
      closed = true;
      opened?.release();
    };
  });
</script>

{#if editing}
  <Editor {editing} {original} {onClose} {onLeaveWith} />
{:else if problem}
  <div class="panel" role="alert">
    <h2>That did not work</h2>
    <p>{problem}</p>
    <button class="button" onclick={onClose}>Close</button>
  </div>
{:else if still}
  {const { title, words, go } = $derived(EXPLAINED[still])}
  <div class="panel">
    <h2>{title}</h2>
    <p>{words}</p>
    <div class="choices">
      <button class="button" onclick={onClose}>Leave it as it is</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button class="button primary" autofocus onclick={() => agree?.()}>{go}</button>
    </div>
  </div>
{:else}
  <p class="opening" role="status">Opening {original.name}</p>
{/if}

<style>
  .panel,
  .opening {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
  }

  .panel {
    width: min(420px, calc(100vw - 32px));
    padding: 24px;
  }

  h2 {
    margin: 0 0 6px;
    font-size: 1.2rem;
    font-weight: 600;
  }

  .panel p {
    margin: 0 0 18px;
    color: var(--text-soft);
  }

  .opening {
    color: var(--text-soft);
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
