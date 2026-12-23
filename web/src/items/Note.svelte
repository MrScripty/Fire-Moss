<script lang="ts">
  import type { NoteItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import NoteEditor from './NoteEditor.svelte';

  const { item }: { item: NoteItem } = $props();
  const workspace = getWorkspace();
  const PADDING = 14;

  const editable = $derived(workspace.active === item.id);
  const watched = $derived(
    [...workspace.people.others.values()].some((person) => person.editing === item.id),
  );
  const text = $derived(editable || watched ? workspace.board.noteText(item.id) : null);

  function grow(contentHeight: number) {
    const needed = Math.ceil(contentHeight + PADDING * 2);
    if (needed > item.h) workspace.board.update([[item.id, { h: needed }]]);
  }
</script>

<div
  class="note {item.tone}"
  style:padding="{PADDING}px"
  data-interactive={editable ? '' : undefined}
>
  {#if text}
    <NoteEditor {text} {editable} onHeight={grow} />
  {:else if item.text}
    <div class="text">{item.text}</div>
  {:else}
    <div class="text empty">Double-click to write</div>
  {/if}
</div>

<style>
  .note {
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: 4px;
    font-size: 16px;
    line-height: 1.45;
  }

  .text {
    height: 100%;
    overflow: hidden;
    white-space: break-spaces;
    overflow-wrap: anywhere;
  }

  .empty {
    color: var(--ink-soft);
  }

  .paper {
    background: var(--tone-paper);
  }
  .moss {
    background: var(--tone-moss);
  }
  .ember {
    background: var(--tone-ember);
  }
  .sky {
    background: var(--tone-sky);
  }
  .sun {
    background: var(--tone-sun);
  }

  .note:not(.clear) {
    box-shadow: 0 1px 3px rgb(23 37 28 / 22%);
  }
</style>
