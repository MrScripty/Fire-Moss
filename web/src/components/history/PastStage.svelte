<script lang="ts">
  import { onMount } from 'svelte';
  import { getWorkspace, setSurroundings } from '../../lib/context';
  import { overlaps } from '../../lib/canvas/geometry';
  import type { Past } from '../../lib/history/past.svelte';
  import AreaTitles from '../AreaTitles.svelte';
  import Backdrop from '../Backdrop.svelte';
  import ItemView from '../ItemView.svelte';

  /** Moving around in the board as it was, and picking items from it. */
  const { past, canPick }: { past: Past; canPick: boolean } = $props();
  const live = getWorkspace();
  // Everything that shows an item in here gets the earlier board from now on.
  // svelte-ignore state_referenced_locally
  setSurroundings(past);
  // svelte-ignore state_referenced_locally
  const { camera } = past;

  const DRAG_PX = 4;
  const STEP_PX = 60;

  let stage: HTMLElement;
  let panning = $state(false);
  const pointers = new Map<number, { px: number; py: number }>();
  /** What was pressed, until it turns out to be a drag. */
  let pressed: { id: string | null; px: number; py: number } | null = null;

  const shown = $derived.by(() => {
    const { x, y, w, h } = camera.visible;
    const near = { x: x - w / 2, y: y - h / 2, w: w * 2, h: h * 2 };
    return past.layers.filter((item) => overlaps(item, near));
  });

  function at(event: MouseEvent): { px: number; py: number } {
    const box = stage.getBoundingClientRect();
    return { px: event.clientX - box.left, py: event.clientY - box.top };
  }

  const itemOf = (target: EventTarget | null) =>
    (target as Element).closest<HTMLElement>('[data-item]')?.dataset.item ?? null;

  function onpointerdown(event: PointerEvent) {
    const target = event.target as Element;
    if (event.button !== 1 && target.closest('[data-interactive]')) return;
    const position = at(event);
    pointers.set(event.pointerId, position);
    pressed =
      pointers.size === 1 && event.button === 0 ? { id: itemOf(target), ...position } : null;
    stage.setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent) {
    const mine = pointers.get(event.pointerId);
    if (!mine) return;
    const position = at(event);
    if (pressed) {
      const moved = Math.hypot(position.px - pressed.px, position.py - pressed.py);
      if (moved < DRAG_PX) return;
      pressed = null;
    }
    panning = true;
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    const share = other ? 2 : 1;
    camera.pan((position.px - mine.px) / share, (position.py - mine.py) / share);
    if (other) {
      const before = Math.hypot(mine.px - other.px, mine.py - other.py);
      const after = Math.hypot(position.px - other.px, position.py - other.py);
      if (before > 0 && after > 0) {
        camera.zoomBy(after / before, (position.px + other.px) / 2, (position.py + other.py) / 2);
      }
    }
    Object.assign(mine, position);
  }

  function finish(event: PointerEvent) {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size === 0) panning = false;
    if (event.type === 'pointerup' && pressed?.id && canPick) past.toggle(pressed.id);
    pressed = null;
  }

  function onwheel(event: WheelEvent) {
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    if (event.ctrlKey || event.metaKey) {
      const { px, py } = at(event);
      const step = Math.min(60, Math.max(-60, event.deltaY * unit));
      camera.zoomBy(Math.exp(-step * 0.01), px, py);
    } else if (event.shiftKey && event.deltaX === 0) {
      camera.pan(-event.deltaY * unit, 0);
    } else {
      camera.pan(-event.deltaX * unit, -event.deltaY * unit);
    }
  }

  function onkeydown(event: KeyboardEvent) {
    const target = event.target as Element;
    if (event.ctrlKey || event.metaKey || event.altKey || target.closest('input')) return;
    const item = target.matches('[data-item]') ? itemOf(target) : null;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => camera.pan(STEP_PX, 0),
      ArrowRight: () => camera.pan(-STEP_PX, 0),
      ArrowUp: () => camera.pan(0, STEP_PX),
      ArrowDown: () => camera.pan(0, -STEP_PX),
      '+': () => camera.zoomBy(1.25),
      '=': () => camera.zoomBy(1.25),
      '-': () => camera.zoomBy(0.8),
      '0': () => camera.zoomBy(1 / camera.zoom),
      '1': () => past.fitAll(),
      ...(item && canPick && { Enter: () => past.toggle(item), ' ': () => past.toggle(item) }),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  }

  onMount(() => {
    let placed = false;
    const measure = () => {
      camera.width = stage.clientWidth;
      camera.height = stage.clientHeight;
      // The dialog around this has no size until it is shown.
      if (placed || camera.width === 0) return;
      placed = true;
      if (!past.layers.some((item) => overlaps(item, camera.visible))) past.fitAll();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    measure();
    // Svelte's wheel listeners are passive, which would let the page zoom.
    stage.addEventListener('wheel', onwheel, { passive: false });
    return () => {
      observer.disconnect();
      stage.removeEventListener('wheel', onwheel);
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<section
  bind:this={stage}
  class={{ panning }}
  aria-label="The board as it was"
  tabindex="0"
  {onpointerdown}
  {onpointermove}
  onpointerup={finish}
  onpointercancel={finish}
  {onkeydown}
  oncontextmenu={(event) => event.preventDefault()}
>
  <Backdrop kind={live.backdrop} x={camera.x} y={camera.y} zoom={camera.zoom} />

  <div
    class="world"
    style:transform="scale({camera.zoom}) translate({-camera.x}px, {-camera.y}px)"
    style:--px="{1 / camera.zoom}px"
  >
    {#each shown as item (item.id)}
      <ItemView {item} />
    {/each}

    {#snippet edge(item: { id: string; x: number; y: number; w: number; h: number }, kind: string)}
      <div
        class="edge {kind}"
        style:transform="translate({item.x}px, {item.y}px)"
        style:width="{item.w}px"
        style:height="{item.h}px"
      ></div>
    {/snippet}
    {#each past.added as [id, item] (id)}{@render edge(item, 'added')}{/each}
    {#each shown as item (item.id)}
      {const difference = $derived(past.differences.get(item.id))}
      {#if difference}{@render edge(item, difference)}{/if}
      {#if past.selection.has(item.id)}{@render edge(item, 'picked')}{/if}
    {/each}
  </div>

  <AreaTitles />

  {#if past.items.size === 0}
    <p>There was nothing on the board</p>
  {/if}
</section>

<style>
  section {
    position: absolute;
    inset: 0;
    overflow: clip;
    touch-action: none;
    user-select: none;
    cursor: grab;
  }

  .panning {
    cursor: grabbing;
  }

  section:focus-visible {
    outline-offset: -8px;
  }

  .world {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
  }

  .world :global(.item:focus-visible) {
    outline: calc(3 * var(--px)) solid var(--text);
    outline-offset: calc(8 * var(--px));
  }

  .edge {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    outline: calc(2 * var(--px)) solid;
    outline-offset: calc(3 * var(--px));
    border-radius: 2px;
  }

  .deleted {
    outline-color: var(--ember);
  }

  .changed {
    outline-style: dashed;
    outline-color: var(--accent);
  }

  .added {
    outline-style: dotted;
    outline-color: var(--text-soft);
  }

  .picked {
    outline: calc(3 * var(--px)) solid var(--accent);
    outline-offset: calc(6 * var(--px));
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }

  p {
    position: absolute;
    left: 50%;
    top: 46%;
    transform: translate(-50%, -50%);
    color: var(--text-soft);
  }
</style>
