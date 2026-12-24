<script lang="ts">
  import type { AreaItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';

  /**
   * The region itself. Only its edge can be taken hold of, so that everything
   * works inside as it does on the open board. The title is in AreaTitles.
   */
  const { item }: { item: AreaItem } = $props();
  const workspace = getSurroundings();
  const { camera } = workspace;
  const EDGE_PX = 12;

  /** One pixel on the screen, at any zoom. */
  const px = $derived(1 / camera.zoom);
  /** Leaves room to work inside, however small the area looks. */
  const grip = $derived(Math.min(EDGE_PX * px, item.w / 6, item.h / 6));
</script>

<div
  data-tone={item.tone}
  class={['area', { landing: workspace.landing === item.id }]}
  style:--px="{px}px"
></div>
{#each ['top', 'right', 'bottom', 'left'] as side (side)}
  <div
    class={['edge', side, { still: workspace.tool !== 'select' || !workspace.canEdit }]}
    style:--grip="{grip}px"
  ></div>
{/each}

<style>
  .area {
    position: absolute;
    inset: 0;
    border-radius: 0 var(--radius) var(--radius) var(--radius);
    background: color-mix(in srgb, var(--fill) 62%, transparent);
    box-shadow: inset 0 0 0 calc(1.5 * var(--px)) var(--rim);
  }

  .area[data-tone='clear'] {
    background: none;
  }

  .area.landing {
    background: color-mix(in srgb, var(--accent) 14%, var(--fill));
    box-shadow: inset 0 0 0 calc(2 * var(--px)) var(--accent);
  }

  .edge {
    position: absolute;
    pointer-events: auto;
    cursor: move;
  }

  /* Other tools draw across it. */
  .still {
    cursor: inherit;
  }

  .top,
  .bottom {
    left: calc(var(--grip) / -2);
    right: calc(var(--grip) / -2);
    height: var(--grip);
  }

  .left,
  .right {
    top: calc(var(--grip) / -2);
    bottom: calc(var(--grip) / -2);
    width: var(--grip);
  }

  .top {
    top: calc(var(--grip) / -2);
  }
  .bottom {
    bottom: calc(var(--grip) / -2);
  }
  .left {
    left: calc(var(--grip) / -2);
  }
  .right {
    right: calc(var(--grip) / -2);
  }
</style>
