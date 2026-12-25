<script lang="ts">
  import type { Rect } from '../../../lib/canvas/geometry';
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { HANDLES, moveCrop, resizeCrop, type Handle } from '../../../lib/editors/image/frame';

  /** The part that is kept, with handles. What is cut off stays visible, but faint. */
  const { editing }: { editing: Editing } = $props();
  // svelte-ignore state_referenced_locally
  const { view, size } = editing;

  const NAMES: Record<Handle, string> = {
    nw: 'top left corner',
    n: 'top edge',
    ne: 'top right corner',
    e: 'right edge',
    se: 'bottom right corner',
    s: 'bottom edge',
    sw: 'bottom left corner',
    w: 'left edge',
  };

  let drag: { handle: Handle; x: number; y: number; from: Rect } | null = null;

  const box = $derived.by(() => {
    const { x, y, w, h } = editing.crop;
    return { ...view.toScreen({ x, y }), w: w * view.scale, h: h * view.scale };
  });
  /** Thirds help to place what matters, a finer grid to find what is level. */
  const parts = $derived(editing.tilting ? 9 : 3);
  const lines = $derived(Array.from({ length: parts - 1 }, (_, index) => (index + 1) / parts));

  function pull(handle: Handle | 'all', from: Rect, dx: number, dy: number) {
    const { frame, ratio } = editing;
    const crop =
      handle === 'all'
        ? moveCrop(size, frame, from, dx, dy)
        : resizeCrop(size, frame, from, handle, dx, dy, ratio);
    editing.changeFrame({ crop }, `crop ${handle}`);
  }

  function onpointerdown(event: PointerEvent, handle: Handle) {
    if (event.button !== 0) return;
    // A drag that began before would go on, and the picture would move as well.
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    drag = { handle, x: event.clientX, y: event.clientY, from: editing.crop };
  }

  function onpointermove(event: PointerEvent) {
    if (!drag) return;
    const { handle, x, y, from } = drag;
    pull(handle, from, (event.clientX - x) / view.scale, (event.clientY - y) / view.scale);
  }

  function release() {
    if (drag) editing.settle();
    drag = null;
  }

  function onkeydown(event: KeyboardEvent, handle: Handle | 'all') {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    const step = (Math.max(size.w, size.h) / 100) * (event.shiftKey ? 5 : 1);
    pull(handle, editing.crop, move[0] * step, move[1] * step);
  }
</script>

<svg aria-hidden="true">
  <path
    class="cut"
    fill-rule="evenodd"
    d="M0 0H{view.width}V{view.height}H0ZM{box.x} {box.y}h{box.w}v{box.h}h{-box.w}Z"
  />
  {#each lines as part (part)}
    {#each ['under', 'line'] as layer (layer)}
      <path
        class={layer}
        d="M{box.x + box.w * part} {box.y}v{box.h}M{box.x} {box.y + box.h * part}h{box.w}"
      />
    {/each}
  {/each}
</svg>

<div
  class="frame"
  style:transform="translate({box.x}px, {box.y}px)"
  style:width="{box.w}px"
  style:height="{box.h}px"
>
  <button
    class="all"
    aria-label="Crop. The arrow keys move it"
    onkeydown={(event) => onkeydown(event, 'all')}
    onkeyup={() => editing.settle()}
  ></button>
  {#each HANDLES as handle (handle)}
    <button
      class="handle {handle}"
      aria-label="Crop, {NAMES[handle]}. The arrow keys move it"
      onpointerdown={(event) => onpointerdown(event, handle)}
      {onpointermove}
      onpointerup={release}
      onpointercancel={release}
      onkeydown={(event) => onkeydown(event, handle)}
      onkeyup={() => editing.settle()}
    ></button>
  {/each}
</div>
<p class="visually-hidden" role="status">
  The result has {editing.result.w} by {editing.result.h} pixels
</p>

<style>
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .cut {
    fill: var(--neutral);
    opacity: 0.74;
  }

  .under,
  .line {
    fill: none;
    stroke-width: 1;
  }

  .under {
    stroke: rgb(0 0 0 / 22%);
    transform: translate(1px, 1px);
  }

  .line {
    stroke: rgb(255 255 255 / 60%);
  }

  .frame {
    position: absolute;
    left: 0;
    top: 0;
    box-shadow:
      0 0 0 1px #fff,
      0 0 0 2px rgb(0 0 0 / 35%);
    pointer-events: none;
  }

  .all {
    position: absolute;
    inset: 0;
    border: 0;
    border-radius: 0;
    background: none;
  }

  .handle {
    --reach: 40px;
    position: absolute;
    width: var(--reach);
    height: var(--reach);
    margin: calc(var(--reach) / -2);
    border: 0;
    padding: 0;
    background: none;
    pointer-events: auto;
    touch-action: none;
  }

  /* Edges can be taken hold of anywhere along them. */
  .n,
  .s {
    left: var(--reach);
    right: var(--reach);
    width: auto;
    margin-inline: 0;
    cursor: ns-resize;
  }

  .e,
  .w {
    top: var(--reach);
    bottom: var(--reach);
    height: auto;
    margin-block: 0;
    cursor: ew-resize;
  }

  .nw,
  .n,
  .ne {
    top: 0;
  }

  .sw,
  .s,
  .se {
    top: 100%;
  }

  .nw,
  .w,
  .sw {
    left: 0;
  }

  .ne,
  .e,
  .se {
    left: 100%;
  }

  .nw,
  .se {
    cursor: nwse-resize;
  }

  .ne,
  .sw {
    cursor: nesw-resize;
  }

  .handle::after {
    content: '';
    position: absolute;
    inset: 50% auto auto 50%;
    border-radius: 3px;
    background: #fff;
    box-shadow:
      0 0 0 1px rgb(0 0 0 / 35%),
      0 1px 3px rgb(0 0 0 / 30%);
    translate: -50% -50%;
  }

  .n::after,
  .s::after {
    width: 26px;
    height: 5px;
  }

  .e::after,
  .w::after {
    width: 5px;
    height: 26px;
  }

  .nw::after,
  .ne::after,
  .se::after,
  .sw::after {
    width: 13px;
    height: 13px;
    border-radius: 50%;
  }

  .handle:focus-visible {
    outline: none;
  }

  .handle:focus-visible::after,
  .handle:hover::after {
    background: light-dark(var(--accent), var(--accent));
  }

  .handle:focus-visible::after {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }

  .all:focus-visible {
    outline-offset: 4px;
  }
</style>
