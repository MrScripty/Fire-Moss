<script lang="ts">
  import { linePoints } from '../lib/board/diagram';
  import { isLine, type ShapeItem, type StrokeItem } from '../lib/board/items';
  import { strokePath } from '../lib/canvas/geometry';
  import { inkColor } from '../components/ink';
  import ShapeLabel from './ShapeLabel.svelte';

  const { item }: { item: StrokeItem | ShapeItem } = $props();

  function thickness(layer: string): number {
    return layer === 'grip' ? item.size + 14 : item.size;
  }

  const stroke = $derived(item.type === 'stroke' ? strokePath(item.points, item.size) : '');
  /** The parts of a shape, of which only the first encloses an area. */
  const outline = $derived.by(() => {
    if (item.type !== 'shape') return [];
    const { w, h, shape } = item;
    switch (shape) {
      case 'rectangle':
        return [rounded(w, h, 8)];
      case 'pill':
        return [rounded(w, h, Math.min(w, h) / 2)];
      case 'ellipse':
        return [
          `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`,
        ];
      case 'diamond':
        return [`M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`];
      case 'cylinder': {
        const [rx, ry] = [w / 2, Math.min(h / 5, w / 6)];
        const half = `${rx} ${ry} 0 0`;
        return [
          `M0 ${ry}A${half} 1 ${w} ${ry}V${h - ry}A${half} 1 0 ${h - ry}Z`,
          `M0 ${ry}A${half} 0 ${w} ${ry}`,
        ];
      }
      default:
        return [line(item)];
    }
  });

  function rounded(w: number, h: number, wanted: number): string {
    const r = Math.min(wanted, w / 2, h / 2);
    const corner = `${r} ${r} 0 0 1`;
    return `M${r} 0H${w - r}A${corner} ${w} ${r}V${h - r}A${corner} ${w - r} ${h}H${r}A${corner} 0 ${h - r}V${r}A${corner} ${r} 0Z`;
  }

  function line(shape: ShapeItem): string {
    const points = linePoints(shape);
    const path = `M${points.map(({ x, y }) => `${x} ${y}`).join('L')}`;
    if (shape.shape !== 'arrow') return path;
    const [before, tip] = [points.at(-2)!, points.at(-1)!];
    const angle = Math.atan2(tip.y - before.y, tip.x - before.x);
    const head = Math.min(10 + shape.size * 3, Math.hypot(shape.w, shape.h) * 0.6);
    const barb = (turn: number) =>
      `${tip.x - head * Math.cos(angle + turn)} ${tip.y - head * Math.sin(angle + turn)}`;
    return `${path}M${barb(0.5)}L${tip.x} ${tip.y}L${barb(-0.5)}`;
  }
</script>

{#if item.type === 'stroke'}
  <svg viewBox="0 0 {item.boxW} {item.boxH}" preserveAspectRatio="none">
    <!-- A wider invisible line makes thin strokes easy to grab. -->
    <path class="grip" d={stroke} stroke-width={14} />
    <path class="ink" d={stroke} fill={inkColor(item.color)} />
  </svg>
{:else}
  <svg style:color={inkColor(item.color)}>
    {#if item.fill !== 'clear' && !isLine(item)}
      <path class="ink" d={outline[0]} style:fill="var(--tone-{item.fill})" />
    {/if}
    {#each ['grip', 'outline'] as layer (layer)}
      <path class={layer} d={outline.join('')} stroke-width={thickness(layer)} />
    {/each}
  </svg>
  <ShapeLabel {item} />
{/if}

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    /* A level line has no height, and browsers skip drawings without any. */
    min-width: 1px;
    min-height: 1px;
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
