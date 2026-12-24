<script lang="ts">
  import { tick } from 'svelte';
  import type { NoteItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';
  import { renderMarkdown, toggleTask } from '../lib/markdown/render';
  import SheetGrid from './SheetGrid.svelte';
  import TextEditor from './TextEditor.svelte';

  const { item }: { item: NoteItem } = $props();
  const workspace = getSurroundings();
  const PADDING = 14;

  let content: HTMLElement | undefined = $state();
  const isSheet = $derived(item.view === 'sheet');
  const editable = $derived(workspace.active === item.id);
  const watched = $derived(
    [...workspace.people.others.values()].some((person) => person.editing === item.id),
  );
  const text = $derived(!isSheet && (editable || watched) ? workspace.board.textOf(item.id) : null);
  const html = $derived(text || isSheet ? '' : renderMarkdown(item.text));

  function grow(contentHeight: number) {
    const needed = Math.ceil(contentHeight + PADDING * 2);
    if (needed > item.h) workspace.board.update([[item.id, { h: needed }]]);
  }

  /** Headings and lists are taller than what was typed to make them. */
  let written = false;
  $effect(() => {
    if (editable && !isSheet) written = true;
    const shown = html;
    if (!shown || (!written && workspace.writing !== item.id)) return;
    written = false;
    void tick().then(() => {
      if (!content) return;
      const needed = Math.ceil(content.scrollHeight + PADDING * 2);
      if (needed > item.h) workspace.board.growTo(item.id, needed);
    });
  });

  /** Someone who may only look sees what is ticked, and cannot change it. */
  function lockBoxes(element: HTMLElement) {
    void html;
    if (workspace.canEdit) return;
    for (const box of element.querySelectorAll('input')) box.disabled = true;
  }

  /** Ticks a box in the note's text, where the checkbox came from. */
  function onclick(event: MouseEvent) {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || !box.dataset.line) return;
    // The new text draws the box again.
    event.preventDefault();
    const change = toggleTask(item.text, Number(box.dataset.line));
    if (change) workspace.board.replaceText(item.id, change.at, change.mark);
  }
</script>

<div
  class={['note', item.tone, { sheet: isSheet }]}
  style:padding={isSheet ? null : `${PADDING}px`}
  data-interactive={editable ? '' : undefined}
>
  {#if isSheet}
    <SheetGrid {item} active={editable} />
  {:else if text}
    <TextEditor
      {text}
      {editable}
      label="Note text"
      hint="Write something"
      isMarkdown
      onHeight={grow}
    />
  {:else if item.text}
    <!-- Clicks only matter on the checkboxes, which take keys by themselves. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="text" bind:this={content} {onclick} {@attach lockBoxes}>
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- escaped by renderMarkdown -->
      {@html html}
    </div>
  {:else}
    <div class="empty">{workspace.canEdit ? 'Double-click to write' : 'Nothing here yet'}</div>
  {/if}
</div>

<style>
  .note {
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: var(--radius);
    font-size: 16px;
    line-height: 1.5;
  }

  .text {
    height: 100%;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .text > :global(:first-child) {
    margin-top: 0;
  }

  .text > :global(:last-child) {
    margin-bottom: 0;
  }

  .text :global(:is(p, ul, ol, pre, blockquote, table, hr)) {
    margin: 0 0 0.6em;
  }

  .text :global(:is(h1, h2, h3, h4, h5, h6)) {
    margin: 0.7em 0 0.3em;
    line-height: 1.2;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .text :global(h1) {
    font-size: 1.7em;
  }
  .text :global(h2) {
    font-size: 1.35em;
  }
  .text :global(h3) {
    font-size: 1.12em;
  }
  .text :global(:is(h4, h5, h6)) {
    font-size: 1em;
  }

  .text :global(:is(ul, ol)) {
    padding-left: 1.5em;
  }

  .text :global(li > :is(ul, ol)) {
    margin-bottom: 0;
  }

  .text :global(li > p) {
    margin-bottom: 0.2em;
  }

  .text :global(.task) {
    list-style: none;
  }

  .text :global(.task input) {
    width: 16px;
    height: 16px;
    margin: 0 7px 0 -23px;
    vertical-align: -2px;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .text :global(a) {
    color: var(--accent);
    text-underline-offset: 2px;
  }

  .text :global(blockquote) {
    padding-left: 12px;
    border-left: 2px solid var(--rim);
    color: var(--text-soft);
  }

  .text :global(:is(code, pre)) {
    font-family: ui-monospace, 'Cascadia Code', Menlo, Consolas, monospace;
    font-size: 0.88em;
  }

  .text :global(code) {
    padding: 1px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, currentColor 8%, transparent);
  }

  .text :global(pre) {
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, currentColor 8%, transparent);
    white-space: pre-wrap;
  }

  .text :global(pre code) {
    padding: 0;
    background: none;
  }

  .text :global(table) {
    border-collapse: collapse;
  }

  .text :global(:is(th, td)) {
    padding: 3px 9px;
    border: 1px solid var(--rim);
    text-align: left;
  }

  .text :global(hr) {
    border: 0;
    border-top: 1px solid var(--rim);
  }

  .empty {
    color: var(--text-soft);
  }

  .paper {
    --fill: var(--tone-paper);
    --rim: var(--tone-paper-edge);
  }
  .moss {
    --fill: var(--tone-moss);
    --rim: var(--tone-moss-edge);
  }
  .ember {
    --fill: var(--tone-ember);
    --rim: var(--tone-ember-edge);
  }
  .sky {
    --fill: var(--tone-sky);
    --rim: var(--tone-sky-edge);
  }
  .sun {
    --fill: var(--tone-sun);
    --rim: var(--tone-sun-edge);
  }

  /* Drawn as a shadow, so that the edge takes no room from the text. */
  .note:not(.clear) {
    background: var(--fill);
    box-shadow:
      inset 0 0 0 1px var(--rim),
      var(--card-shadow);
  }

  .clear {
    --rim: var(--line-strong);
  }
</style>
