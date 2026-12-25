<script lang="ts">
  import type { Point } from '../../../lib/canvas/geometry';
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { angleOnPicture, angleSeen } from '../../../lib/editors/image/frame';
  import {
    angleTowards,
    boxOf,
    cornerOf,
    CORNERS,
    isBoxMark,
    isFree,
    isLineMark,
    markName,
    resized,
    type Mark,
  } from '../../../lib/editors/image/marks';

  /** The frame and handles of the mark that is chosen, and a way to each mark for the Tab key. */
  const { editing }: { editing: Editing } = $props();
  // svelte-ignore state_referenced_locally
  const { view } = editing;

  /** Between small letters and the handles around them. */
  const ROOM = 8;
  /** From the top edge to the handle that turns it. */
  const STEM = 26;
  let layer: HTMLElement;
  let pull: ((to: Point, shift: boolean) => void) | null = null;

  const chosen = $derived(editing.chosen);
  const box = $derived.by(() => {
    if (!chosen || isLineMark(chosen)) return null;
    const around = boxOf(chosen);
    if (chosen.kind !== 'text') return around;
    const room = (2 * ROOM) / view.scale;
    return { ...around, w: around.w + room, h: around.h + room };
  });
  const corners = $derived.by((): Point[] => {
    if (!box) return [];
    return CORNERS.map((corner) => view.fromPicture(cornerOf(box, corner)));
  });
  const top = $derived.by((): Point | null => {
    if (!box || !chosen || !isBoxMark(chosen)) return null;
    const edge = view.fromPicture(cornerOf(box, { x: 0, y: -1 }));
    const middle = view.fromPicture(box);
    const length = Math.hypot(edge.x - middle.x, edge.y - middle.y) || 1;
    return {
      x: edge.x + ((edge.x - middle.x) / length) * STEM,
      y: edge.y + ((edge.y - middle.y) / length) * STEM,
    };
  });
  const edge = $derived(
    corners.length > 1 && {
      x: (corners[0]!.x + corners[1]!.x) / 2,
      y: (corners[0]!.y + corners[1]!.y) / 2,
    },
  );

  /** Where a mark is on the screen, for the frame that shows the focus. */
  function around(mark: Mark) {
    const points = isLineMark(mark)
      ? [mark.from, mark.to].map((point) => view.fromPicture(point))
      : CORNERS.map((corner) => view.fromPicture(cornerOf(boxOf(mark), corner)));
    const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [above, below] = [Math.min(...ys), Math.max(...ys)];
    return { left, top: above, width: right - left, height: below - above };
  }

  function at(event: PointerEvent): Point {
    const box = layer.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /** `held` is what is moved, on the picture. It does not jump to the pointer at the start. */
  function hold(event: PointerEvent, held: Point, how: (to: Point, shift: boolean) => void) {
    if (event.button !== 0) return;
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    const [start, from] = [at(event), view.fromPicture(held)];
    pull = (now, shift) =>
      how(view.toPicture({ x: from.x + now.x - start.x, y: from.y + now.y - start.y }), shift);
  }

  const onpointermove = (event: PointerEvent) => pull?.(at(event), event.shiftKey);

  function release() {
    if (pull) editing.settle();
    pull = null;
  }

  function resize(event: PointerEvent, corner: Point) {
    const mark = chosen;
    if (!mark || !isBoxMark(mark)) return;
    const least = 8 / view.scale;
    hold(event, cornerOf(mark, corner), (to, shift) =>
      editing.changeMark(
        resized(mark, corner, to, least, shift || !isFree(mark)),
        `resize ${mark.id}`,
      ),
    );
  }

  function turn(event: PointerEvent) {
    const mark = chosen;
    if (!mark || !isBoxMark(mark)) return;
    const { frame } = editing;
    hold(event, view.toPicture(at(event)), (to, shift) => {
      const seen = angleSeen(frame, angleTowards(mark, to));
      const step = shift ? 15 : 90;
      const even = Math.round(seen / step) * step;
      // Level and upright are what most people want, so they hold on a little.
      const angle = shift || Math.abs(seen - even) < 3 ? even : seen;
      editing.changeMark({ ...mark, angle: angleOnPicture(frame, angle) }, `turn ${mark.id}`);
    });
  }

  function moveEnd(event: PointerEvent, end: 'from' | 'to') {
    const mark = chosen;
    if (!mark || !isLineMark(mark)) return;
    hold(event, mark[end], (to) => editing.changeMark({ ...mark, [end]: to }, `${end} ${mark.id}`));
  }
</script>

{#snippet handle(at: Point, look: string, onpointerdown: (event: PointerEvent) => void)}
  <!-- With keys, the sliders beside the picture do the same. -->
  <span
    class="handle {look}"
    aria-hidden="true"
    style:transform="translate({at.x}px, {at.y}px)"
    {onpointerdown}
    {onpointermove}
    onpointerup={release}
    onpointercancel={release}
  ></span>
{/snippet}

<div class="layer" bind:this={layer}>
  {#each editing.edit.marks as mark (mark.id)}
    {const { left, top, width, height } = $derived(around(mark))}
    <button
      class="mark"
      style:left="{left}px"
      style:top="{top}px"
      style:width="{width}px"
      style:height="{height}px"
      aria-label="{markName(mark)}. The arrow keys move it, Delete removes it"
      aria-pressed={mark.id === editing.selected}
      onfocus={(event) => {
        // Not when the browser gives the focus back after a click elsewhere.
        if (event.currentTarget.matches(':focus-visible')) editing.selected = mark.id;
      }}
      onclick={() => {
        if (mark.kind === 'text') editing.rewrite(mark);
      }}
    ></button>
  {/each}

  {#if chosen}
    <svg aria-hidden="true">
      {#each ['under', 'line'] as look (look)}
        <!-- A box is its own frame. -->
        {#if corners.length > 0 && chosen.kind !== 'box'}
          <polygon class={look} points={corners.map(({ x, y }) => `${x},${y}`).join(' ')} />
        {/if}
        {#if top && edge}
          <line class={look} x1={edge.x} y1={edge.y} x2={top.x} y2={top.y} />
        {/if}
      {/each}
    </svg>
    {#if isLineMark(chosen)}
      {@render handle(view.fromPicture(chosen.from), 'end', (event) => moveEnd(event, 'from'))}
      {@render handle(view.fromPicture(chosen.to), 'end', (event) => moveEnd(event, 'to'))}
    {:else if isBoxMark(chosen) && top}
      {#each corners as corner, index (index)}
        {@render handle(corner, '', (event) => resize(event, CORNERS[index]!))}
      {/each}
      {@render handle(top, 'turn', turn)}
    {/if}
  {/if}
</div>

<style>
  .layer,
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .mark {
    position: absolute;
    border: 0;
    border-radius: 2px;
    padding: 0;
    background: none;
  }

  .under,
  .line {
    fill: none;
  }

  .under {
    stroke: rgb(0 0 0 / 40%);
    stroke-width: 3;
  }

  .line {
    stroke: #fff;
    stroke-width: 1.25;
  }

  .handle {
    position: absolute;
    left: -20px;
    top: -20px;
    width: 40px;
    height: 40px;
    cursor: move;
    pointer-events: auto;
    touch-action: none;
  }

  .handle::after {
    content: '';
    position: absolute;
    inset: 13.5px;
    border-radius: 50%;
    background: #fff;
    box-shadow:
      0 0 0 1px rgb(0 0 0 / 35%),
      0 1px 3px rgb(0 0 0 / 30%);
  }

  .handle:hover::after {
    background: var(--accent);
  }

  /* The tip of an arrow stays visible in it. */
  .end::after {
    inset: 11px;
    border: 2px solid #fff;
    background: none;
    box-shadow:
      0 0 0 1px rgb(0 0 0 / 35%),
      inset 0 0 0 1px rgb(0 0 0 / 35%);
  }

  .end:hover::after {
    border-color: var(--accent);
    background: none;
  }

  .turn {
    cursor: grab;
  }

  .turn::after {
    background: var(--accent);
    box-shadow:
      0 0 0 2px #fff,
      0 1px 4px 1px rgb(0 0 0 / 40%);
  }
</style>
