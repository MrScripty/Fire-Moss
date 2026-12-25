<script lang="ts">
  import { RATE } from '../../../lib/editors/audio/arrangement';
  import type { Deck } from '../../../lib/editors/audio/deck.svelte';
  import type { View } from '../../../lib/editors/audio/view.svelte';
  import { clock, spoken } from '../../../lib/editors/audio/words';

  /** Shows the time, and moves the playhead. */
  const { view, deck, end }: { view: View; deck: Deck; end: number } = $props();

  const digits = $derived(view.step >= 1 ? 0 : view.step >= 0.1 ? 1 : view.step >= 0.01 ? 2 : 3);
  const spacing = $derived((view.step * RATE) / view.scale);
  const numbers = $derived.by(() => {
    const first = Math.floor(view.left / spacing);
    const count = Math.ceil(view.width / spacing) + 2;
    return Array.from({ length: count }, (_, i) => first + i);
  });

  let line: HTMLElement;
  let dragging = false;

  function seekTo(event: PointerEvent) {
    const x = event.clientX - line.getBoundingClientRect().left;
    deck.seek(Math.max(0, x) * view.scale);
  }

  function onkeydown(event: KeyboardEvent) {
    const by = Math.max(1, view.part * RATE) * (event.shiftKey ? 5 : 1);
    const wanted = {
      ArrowLeft: deck.position - by,
      ArrowDown: deck.position - by,
      ArrowRight: deck.position + by,
      ArrowUp: deck.position + by,
      Home: 0,
      End: end,
    }[event.key];
    if (wanted === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    deck.seek(wanted);
    view.reveal(deck.position);
  }
</script>

<div
  bind:this={line}
  class="ruler"
  role="slider"
  tabindex="0"
  aria-label="Playhead"
  aria-valuemin={0}
  aria-valuemax={Math.max(end, deck.position) / RATE}
  aria-valuenow={deck.position / RATE}
  aria-valuetext={spoken(deck.position)}
  style:--part="{spacing * (view.part / view.step)}px"
  {onkeydown}
  onpointerdown={(event) => {
    if (event.button !== 0) return;
    dragging = true;
    line.setPointerCapture(event.pointerId);
    seekTo(event);
  }}
  onpointermove={(event) => dragging && seekTo(event)}
  onpointerup={() => (dragging = false)}
  onpointercancel={() => (dragging = false)}
>
  {#if deck.loop}
    <span
      class="loop"
      style:left="{view.x(deck.loop.from)}px"
      style:width="{view.x(deck.loop.to) - view.x(deck.loop.from)}px"
    ></span>
  {/if}
  {#each numbers as number (number)}
    <span class="number" style:left="{number * spacing}px">
      {clock(Math.round(number * view.step * RATE), digits)}
    </span>
  {/each}
  <span class="mark" style:transform="translateX({deck.position / view.scale}px)"></span>
</div>

<style>
  .ruler {
    position: relative;
    height: 100%;
    background: repeating-linear-gradient(
        to right,
        var(--line-strong) 0 1px,
        transparent 1px var(--part)
      )
      0 100% / 100% 5px no-repeat;
    cursor: text;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .ruler:focus-visible {
    outline-offset: -2px;
  }

  .number {
    position: absolute;
    top: 0;
    bottom: 0;
    padding: 5px 0 0 5px;
    border-left: 1px solid var(--line-strong);
    font-size: 11.5px;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--text-soft);
  }

  /* The head of the line that runs over the tracks. */
  .mark {
    position: absolute;
    left: -5px;
    bottom: 0;
    width: 10px;
    height: 9px;
    border-radius: 3px 3px 0 0;
    background: var(--text);
    clip-path: polygon(0 0, 100% 0, 100% 40%, 50% 100%, 0 40%);
    pointer-events: none;
  }

  .loop {
    position: absolute;
    bottom: 0;
    height: 5px;
    border-radius: 2px;
    background: var(--accent);
  }
</style>
