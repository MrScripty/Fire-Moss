<script lang="ts">
  import { isLine, type ShapeItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';
  import TextEditor from './TextEditor.svelte';

  const { item }: { item: ShapeItem } = $props();
  const workspace = getSurroundings();
  const PADDING = 8;
  /** How much of a shape's width and height its label can use. */
  const ROOM: Partial<Record<ShapeItem['shape'], number>> = { ellipse: 0.72, diamond: 0.56 };

  const onLine = $derived(isLine(item));
  const editable = $derived(workspace.active === item.id);
  const watched = $derived(
    [...workspace.people.others.values()].some((person) => person.editing === item.id),
  );
  const text = $derived(editable || watched ? workspace.board.textOf(item.id) : null);
  const room = $derived(ROOM[item.shape] ?? 1);

  function grow(contentHeight: number) {
    const needed = Math.ceil((contentHeight + PADDING * 2) / room);
    if (!onLine && needed > item.h) workspace.board.update([[item.id, { h: needed }]]);
  }
</script>

{#if text || item.text}
  <div class={['place', { line: onLine, cylinder: item.shape === 'cylinder' }]}>
    <div
      class="label"
      style:width={onLine ? 'max-content' : `${room * 100}%`}
      style:padding="{onLine ? 2 : PADDING}px"
      data-interactive={editable ? '' : undefined}
    >
      {#if text}
        <TextEditor {text} {editable} label="Label" hint="Label" onHeight={grow} />
      {:else}
        {item.text}
      {/if}
    </div>
  </div>
{/if}

<style>
  .place {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }

  .cylinder {
    top: 14%;
  }

  .label {
    max-height: 100%;
    overflow: hidden;
    text-align: center;
    white-space: break-spaces;
    overflow-wrap: anywhere;
    font-size: 16px;
    line-height: 1.35;
    pointer-events: auto;
  }

  /* A label on a line covers it, so that it can be read. */
  .line .label {
    /* Wider than the line's own box, which can be as narrow as a hair. */
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    min-width: 24px;
    max-width: 220px;
    max-height: none;
    padding-inline: 6px !important;
    border-radius: 4px;
    background: var(--canvas);
  }
</style>
