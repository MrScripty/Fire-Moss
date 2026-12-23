<script lang="ts">
  import type { ShapeItem, StrokeItem } from '../lib/board/items';
  import { strokePath } from '../lib/canvas/geometry';

  const { item }: { item: StrokeItem | ShapeItem } = $props();

  function thickness(layer: string): number {
    return layer === 'grip' ? item.size + 14 : item.size;
  }

  const outline = $derived(item.type === 'stroke' ? strokePath(item.points, item.size) : '');

  /** Two strokes at the end of an arrow, and the line itself. */
  const line = $derived.by(() => {
    if (item.type !== 'shape') return '';
    const x1 = item.flipX ? item.w : 0;
    const y1 = item.flipY ? item.h : 0;
    const x2 = item.w - x1;
    const y2 = item.h - y1;
    const shaft = `M${x1} ${y1}L${x2} ${y2}`;
    if (item.shape !== 'arrow') return shaft;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = Math.min(10 + item.size * 3, Math.hypot(item.w, item.h) * 0.6);
    const barb = (turn: number) =>
      `${x2 - head * Math.cos(angle + turn)} ${y2 - head * Math.sin(angle + turn)}`;
    return `${shaft}M${barb(0.5)}L${x2} ${y2}L${barb(-0.5)}`;
  });
</script>

{#if item.type === 'stroke'}
  <svg viewBox="0 0 {item.boxW} {item.boxH}" preserveAspectRatio="none">
    <!-- A wider invisible line makes thin strokes easy to grab. -->
    <path class="grip" d={outline} stroke-width={14} />
    <path class="ink" d={outline} fill={item.color} />
  </svg>
{:else}
  <svg viewBox="0 0 {item.w} {item.h}" style:color={item.color}>
    {#each ['grip', 'outline'] as layer (layer)}
      {#if item.shape === 'rectangle'}
        <rect class={layer} width={item.w} height={item.h} rx="3" stroke-width={thickness(layer)} />
      {:else if item.shape === 'ellipse'}
        <ellipse
          class={layer}
          cx={item.w / 2}
          cy={item.h / 2}
          rx={item.w / 2}
          ry={item.h / 2}
          stroke-width={thickness(layer)}
        />
      {:else}
        <path class={layer} d={line} stroke-width={thickness(layer)} />
      {/if}
    {/each}
  </svg>
{/if}

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }

  .grip {
    fill: none;
    stroke: transparent;
    pointer-events: stroke;
  }

  .ink {
    pointer-events: fill;
  }

  .outline {
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
