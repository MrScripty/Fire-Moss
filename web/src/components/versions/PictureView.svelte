<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import Icon from '../Icon.svelte';
  import { sideName, type Side } from './side';

  /** One picture, or two that zoom and move together. */
  const { sides }: { sides: Side[] } = $props();
  const { assets } = getWorkspace();

  const MAX_ZOOM = 40;
  let over = $state(false);
  /** How much of the width shows the first one, in percent. */
  let split = $state(50);
  /** Moved by x and y, in shares of the size of a pane, so that both panes agree. */
  let view = $state({ zoom: 1, x: 0, y: 0 });
  let drag: { x: number; y: number } | null = null;
  let loupe: HTMLElement;

  const url = ({ version }: Side) => assets.url(version.asset, version.mime ?? '');
  const placed = $derived(`translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.zoom})`);

  /** The pane under a point, and where in it the point is, from -0.5 to 0.5. */
  function paneAt(x: number, y: number) {
    const panes = [...loupe.querySelectorAll<HTMLElement>('.pane')];
    const boxes = panes.map((pane) => pane.getBoundingClientRect());
    const box =
      boxes.find(
        ({ left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom,
      ) ?? boxes[0]!;
    return {
      box,
      at: { x: (x - box.left) / box.width - 0.5, y: (y - box.top) / box.height - 0.5 },
    };
  }

  function move(next: typeof view) {
    // At least half of the pane keeps showing the picture.
    const most = next.zoom / 2;
    const within = (value: number) => Math.min(most, Math.max(-most, value));
    view =
      next.zoom <= 1 ? { zoom: 1, x: 0, y: 0 } : { ...next, x: within(next.x), y: within(next.y) };
  }

  /** Whatever is at the point stays there. */
  function zoomBy(factor: number, at = { x: 0, y: 0 }) {
    const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * factor));
    const grown = zoom / view.zoom;
    move({ zoom, x: at.x - (at.x - view.x) * grown, y: at.y - (at.y - view.y) * grown });
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('input')) return;
    drag = { x: event.clientX, y: event.clientY };
    loupe.setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent) {
    if (!drag) return;
    const { box } = paneAt(event.clientX, event.clientY);
    move({
      ...view,
      x: view.x + (event.clientX - drag.x) / box.width,
      y: view.y + (event.clientY - drag.y) / box.height,
    });
    drag = { x: event.clientX, y: event.clientY };
  }

  function onkeydown(event: KeyboardEvent) {
    const step = 0.08;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => move({ ...view, x: view.x + step }),
      ArrowRight: () => move({ ...view, x: view.x - step }),
      ArrowUp: () => move({ ...view, y: view.y + step }),
      ArrowDown: () => move({ ...view, y: view.y - step }),
      '+': () => zoomBy(1.25),
      '=': () => zoomBy(1.25),
      '-': () => zoomBy(0.8),
      '0': () => zoomBy(0),
    };
    const run = event.target === loupe && moves[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  }

  /** By hand, because Svelte's wheel listeners are passive. */
  function wheel(element: HTMLElement) {
    const onwheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      zoomBy(Math.exp(-event.deltaY * unit * 0.002), paneAt(event.clientX, event.clientY).at);
    };
    element.addEventListener('wheel', onwheel, { passive: false });
    return () => element.removeEventListener('wheel', onwheel);
  }
</script>

{#snippet picture(side: Side)}
  <img
    src={url(side)}
    alt="{sideName(side, sides.length > 1)}, {side.version.name}"
    draggable="false"
    style:transform={placed}
  />
{/snippet}

<div class="pictures">
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={loupe}
    class={['loupe', { over }]}
    style:cursor={view.zoom > 1 ? 'grab' : 'default'}
    role="group"
    aria-label="Pictures. Plus and minus zoom, arrow keys move."
    tabindex="0"
    {onpointerdown}
    {onpointermove}
    onpointerup={() => (drag = null)}
    onpointercancel={() => (drag = null)}
    {onkeydown}
    {@attach wheel}
  >
    {#each sides as side, index (side.letter)}
      {const clip = $derived(
        index === 0 ? `inset(0 ${100 - split}% 0 0)` : `inset(0 0 0 ${split}%)`,
      )}
      <div class="pane" style:clip-path={over && sides.length > 1 ? clip : undefined}>
        {@render picture(side)}
        {#if sides.length > 1}
          <span class={['label', { right: index === 1 && over }]}>{sideName(side, true)}</span>
        {/if}
      </div>
    {/each}
    {#if over && sides.length > 1}
      <div class="divider" style:left="{split}%" aria-hidden="true"></div>
      <input
        class="slider"
        type="range"
        min="0"
        max="100"
        step="0.5"
        bind:value={split}
        aria-label="Where version {sides[0]?.number} ends and version {sides[1]?.number} begins"
      />
    {/if}
  </div>

  <div class="bar">
    {#if sides.length > 1}
      <fieldset class="segments">
        <legend class="visually-hidden">Where the pictures are</legend>
        <label><input type="radio" bind:group={over} value={false} /> Side by side</label>
        <label><input type="radio" bind:group={over} value={true} /> One over the other</label>
      </fieldset>
    {/if}
    <div class="zoom">
      <button
        class="icon-button"
        aria-label="Zoom out"
        title="Zoom out"
        onclick={() => zoomBy(0.8)}
      >
        <Icon name="minus" />
      </button>
      <button class="level" title="Show all of it" onclick={() => zoomBy(0)}>
        <span class="visually-hidden">Show all of it. Now at</span>
        {Math.round(view.zoom * 100)}%
      </button>
      <button class="icon-button" aria-label="Zoom in" title="Zoom in" onclick={() => zoomBy(1.25)}>
        <Icon name="plus" />
      </button>
    </div>
  </div>
</div>

<style>
  .pictures {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .loupe {
    position: relative;
    display: flex;
    flex: 1;
    gap: 2px;
    min-height: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
  }

  .loupe:focus-visible {
    outline-offset: -3px;
  }

  .pane {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    background: var(--canvas);
  }

  .over .pane {
    position: absolute;
    inset: 0;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .label {
    position: absolute;
    left: 10px;
    top: 10px;
    padding: 3px 9px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface);
    font-size: 13px;
    font-weight: 550;
  }

  .label.right {
    left: auto;
    right: 10px;
  }

  .divider {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--accent);
    box-shadow: 0 0 0 1px var(--surface);
    pointer-events: none;
  }

  /* Reaches past the edges, so that the middle of its thumb is always on the divider. */
  .slider {
    --thumb: 34px;
    position: absolute;
    left: calc(var(--thumb) / -2);
    top: 50%;
    width: calc(100% + var(--thumb));
    height: var(--thumb);
    margin: calc(var(--thumb) / -2) 0 0;
    appearance: none;
    background: none;
    pointer-events: none;
  }

  .slider::-webkit-slider-thumb {
    width: var(--thumb);
    height: var(--thumb);
    appearance: none;
    border: 2px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
    cursor: ew-resize;
    pointer-events: auto;
  }

  .slider::-moz-range-thumb {
    box-sizing: border-box;
    width: var(--thumb);
    height: var(--thumb);
    border: 2px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
    cursor: ew-resize;
    pointer-events: auto;
  }

  .slider:focus-visible {
    outline: none;
  }

  .slider:focus-visible::-webkit-slider-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .slider:focus-visible::-moz-range-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 8px 16px;
    padding: 8px 12px;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  .zoom {
    display: flex;
    align-items: center;
  }

  .level {
    min-width: 58px;
    height: 36px;
    border: 0;
    border-radius: 9px;
    background: none;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
  }

  .level:hover {
    background: var(--hover);
  }
</style>
