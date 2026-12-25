<script lang="ts">
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { NEUTRAL } from '../../../lib/editors/image/adjust';
  import { contains } from '../../../lib/canvas/geometry';
  import {
    addInMiddle,
    drawGesture,
    moveCropGesture,
    panGesture,
    type Gesture,
    type Pointer,
  } from '../../../lib/editors/image/gestures';
  import { PictureScreen } from '../../../lib/editors/image/screen';
  import CropFrame from './CropFrame.svelte';
  import MarkLayer from './MarkLayer.svelte';
  import Writing from './Writing.svelte';

  /** The picture, and what can be done on it directly. */
  const {
    editing,
    name,
    room,
  }: {
    editing: Editing;
    name: string;
    /** The place that the tools leave free. */
    room: HTMLElement | undefined;
  } = $props();

  /** After this long without a change, a close view gets all of its pixels. */
  const REST_MS = 140;

  // svelte-ignore state_referenced_locally
  const { view } = editing;
  // svelte-ignore state_referenced_locally
  const screen = new PictureScreen(editing.source, editing.toner, editing.pictures);

  let easel: HTMLElement;
  let canvas: HTMLCanvasElement;
  let spaceHeld = $state(false);
  let gesture: Gesture | null = null;
  let panning = $state(false);
  /** The focus came from a click, which needs no ring around everything. */
  let clicked = $state(false);
  /** Bumped when the same view can be drawn better. */
  let better = $state(0);
  const pointers = new Map<number, Pointer>();

  const place = $derived({
    width: view.width,
    height: view.height,
    density: view.density,
    scale: view.scale,
    origin: view.origin,
  });
  const shown = $derived.by(() => {
    const { edit, comparing, draft, writing, mode } = editing;
    const marks = edit.marks.filter(({ id }) => id !== writing?.id);
    return {
      frame: edit.frame,
      adjust: comparing ? NEUTRAL : edit.adjust,
      marks: comparing ? [] : draft ? [...marks, draft] : marks,
      cropped: mode !== 'crop',
    };
  });

  $effect(() => {
    void better;
    const [where, what] = [place, shown];
    if (where.width === 0) return;
    const frame = requestAnimationFrame(() => screen.paint(canvas, where, what));
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    const [where, what] = [place, shown];
    if (where.width === 0) return;
    const timer = setTimeout(() => {
      if (screen.sharpen(where, what)) better += 1;
    }, REST_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!room) return;
    const measure = () => {
      const [all, free] = [easel.getBoundingClientRect(), room.getBoundingClientRect()];
      view.width = all.width;
      view.height = all.height;
      view.density = devicePixelRatio;
      view.room = {
        x: free.left - all.left,
        y: free.top - all.top,
        w: Math.max(1, free.width),
        h: Math.max(1, free.height),
      };
    };
    const observer = new ResizeObserver(measure);
    observer.observe(easel);
    observer.observe(room);
    return () => observer.disconnect();
  });

  function at(event: PointerEvent | WheelEvent): Pointer {
    const box = easel.getBoundingClientRect();
    return {
      x: event.clientX - box.left,
      y: event.clientY - box.top,
      pressure: 'pressure' in event && event.pointerType === 'pen' ? event.pressure : 0.5,
      shift: event.shiftKey,
    };
  }

  function begin(event: PointerEvent, start: Pointer): Gesture | null {
    const pan = () => {
      panning = true;
      return panGesture(editing, start);
    };
    if (event.button === 1 || spaceHeld) return pan();
    if (editing.mode === 'crop') {
      return contains(editing.crop, view.toTurned(start)) ? moveCropGesture(editing, start) : pan();
    }
    return editing.mode === 'adjust' ? pan() : (drawGesture(editing, start) ?? pan());
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button > 1 || pointers.size > 1) return;
    // Otherwise the browser starts to select, or to scroll with the middle button.
    event.preventDefault();
    const start = at(event);
    if (editing.writing) {
      editing.finishWriting();
      return;
    }
    clicked = true;
    easel.focus({ preventScroll: true });
    easel.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, start);
    if (pointers.size === 2) {
      gesture?.cancel();
      gesture = null;
    } else gesture = begin(event, start);
  }

  function onpointermove(event: PointerEvent) {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = at(event);
    pointers.set(event.pointerId, now);
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const [was, is] = [before, now].map(({ x, y }) => Math.hypot(x - other.x, y - other.y));
      view.panBy((now.x - before.x) / 2, (now.y - before.y) / 2);
      if (was && is) {
        view.zoomBy(is / was, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
      }
      return;
    }
    // Browsers put fast movements together; a pen needs all of them.
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length > 0 ? samples : [event]) gesture?.move(at(sample));
  }

  function finish(event: PointerEvent, how: 'end' | 'cancel') {
    if (!pointers.delete(event.pointerId)) return;
    const current = gesture;
    gesture = null;
    panning = false;
    current?.[how]();
  }

  /** By hand, because Svelte's wheel listeners are passive. */
  function wheel(element: HTMLElement) {
    const onwheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      // Pinching a touchpad comes as small steps with the Ctrl key.
      const step = event.ctrlKey ? 0.01 : 0.002;
      view.zoomBy(Math.exp(-event.deltaY * unit * step), at(event));
    };
    element.addEventListener('wheel', onwheel, { passive: false });
    return () => element.removeEventListener('wheel', onwheel);
  }

  const cursor = $derived.by(() => {
    if (panning) return 'grabbing';
    if (spaceHeld) return 'grab';
    if (editing.mode === 'draw' && editing.tool !== 'select') {
      return editing.tool === 'text' ? 'text' : 'crosshair';
    }
    return editing.mode !== 'crop' && view.zoom > 1 ? 'grab' : 'default';
  });
  /** What can be done here with the keys, in the words that a screen reader says. */
  const help = $derived(
    editing.mode === 'draw' && !['select', 'pen', 'highlighter'].includes(editing.tool)
      ? 'Enter adds one in the middle.'
      : 'Plus and minus zoom.',
  );
  const crop = $derived.by(() => {
    const { x, y, w, h } = editing.crop;
    return { ...view.toScreen({ x, y }), w: w * view.scale, h: h * view.scale };
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === ' ' && event.target === easel) {
      event.preventDefault();
      spaceHeld = true;
    }
  }}
  onkeyup={(event) => {
    if (event.key === ' ') spaceHeld = false;
  }}
  onblur={() => (spaceHeld = false)}
/>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={easel}
  class={['easel', { clicked }]}
  style:cursor
  role="group"
  aria-label="Picture {name}. {help}"
  tabindex="0"
  {onpointerdown}
  {onpointermove}
  onpointerup={(event) => finish(event, 'end')}
  onpointercancel={(event) => finish(event, 'cancel')}
  onlostpointercapture={(event) => finish(event, 'cancel')}
  onblur={() => (clicked = false)}
  ondblclick={() => {
    if (editing.chosen?.kind === 'text') editing.rewrite(editing.chosen);
  }}
  onkeydown={(event) => {
    if (event.target !== easel || event.key !== 'Enter' || editing.mode !== 'draw') return;
    event.preventDefault();
    addInMiddle(editing);
  }}
  {@attach wheel}
>
  {#if editing.source.transparent}
    <div
      class="checks"
      style:left="{crop.x}px"
      style:top="{crop.y}px"
      style:width="{crop.w}px"
      style:height="{crop.h}px"
    ></div>
  {/if}
  <canvas bind:this={canvas}></canvas>
  {#if editing.mode === 'crop' && !editing.comparing}
    <CropFrame {editing} />
  {:else if !editing.comparing}
    <MarkLayer {editing} />
    {#if editing.writing}
      {#key editing.writing.id}<Writing {editing} text={editing.writing} />{/key}
    {/if}
  {/if}
</div>

<style>
  .easel {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
  }

  .easel:focus-visible {
    outline-offset: -4px;
  }

  .easel.clicked {
    outline: none;
  }

  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .checks {
    position: absolute;
    background: repeating-conic-gradient(
        light-dark(#ffffff, #3a3a3a) 0 25%,
        light-dark(#d9d9d9, #2b2b2b) 0 50%
      )
      0 0 / 20px 20px;
  }
</style>
