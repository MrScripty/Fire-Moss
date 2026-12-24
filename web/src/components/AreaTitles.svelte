<script lang="ts">
  import { overlaps, type Rect } from '../lib/canvas/geometry';
  import { MAX_AREA_TITLE, type AreaItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';

  /**
   * The titles of areas, as tabs on their top left corners. They keep their
   * size on the screen, so that a board seen from far away reads like a map.
   */
  const workspace = getSurroundings();
  const { camera, selection } = workspace;

  const HEIGHT = 28;
  const MAX_WIDTH = 320;
  /** Even a small area gets this much room for its title. */
  const MIN_WIDTH = 132;
  /** Below this height on the screen, areas are too small to be worth a title that covers another. */
  const SMALL = 110;

  interface Tab extends Rect {
    area: AreaItem;
    maxWidth: number;
    /** Wider than its area, so that it cannot sit on its edge. */
    loose: boolean;
  }

  const tabs = $derived.by(() => {
    const screen = { x: 0, y: 0, w: camera.width, h: camera.height + HEIGHT };
    const found = workspace.areas
      .map((area): Tab => {
        const width = area.w * camera.zoom;
        const maxWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width));
        // Close enough to tell which titles would cover each other.
        const w = Math.min(maxWidth, 26 + (area.title || 'Untitled area').length * 8);
        return {
          area,
          maxWidth,
          x: (area.x - camera.x) * camera.zoom,
          y: (area.y - camera.y) * camera.zoom - HEIGHT,
          w,
          h: HEIGHT,
          loose: w > width - 12,
        };
      })
      .filter((tab) => overlaps(tab, screen))
      .sort((a, b) => b.area.w * b.area.h - a.area.w * a.area.h);
    const placed: Tab[] = [];
    for (const tab of found) {
      const small = tab.area.h * camera.zoom < SMALL && !selection.has(tab.area.id);
      // On a map, the names of smaller places appear when you come closer.
      if (!small || !placed.some((other) => overlaps(other, tab))) placed.push(tab);
    }
    return placed;
  });

  function rename(id: string, title: string) {
    workspace.board.update([[id, { title }]]);
  }

  function onkeydown(event: KeyboardEvent, id: string) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    workspace.activate(null);
    document.querySelector<HTMLElement>(`.item[data-item="${CSS.escape(id)}"]`)?.focus();
  }

  function focus(input: HTMLInputElement) {
    input.focus();
    input.select();
  }
</script>

{#each tabs as { area, x, y, maxWidth, loose } (area.id)}
  <div
    data-tone={area.tone}
    class={['tab', { loose, still: workspace.tool !== 'select' || !workspace.canEdit }]}
    style:transform="translate({x}px, {y}px)"
    style:max-width="{maxWidth}px"
    style:height="{HEIGHT + 1.5}px"
    data-item={area.id}
  >
    {#if workspace.active === area.id}
      <span class="measure" aria-hidden="true">{area.title || 'Name this area'}</span>
      <input
        data-interactive
        value={area.title}
        maxlength={MAX_AREA_TITLE}
        placeholder="Name this area"
        aria-label="Area title"
        autocomplete="off"
        oninput={(event) => rename(area.id, event.currentTarget.value)}
        onkeydown={(event) => onkeydown(event, area.id)}
        {@attach focus}
      />
    {:else}
      <span class={['title', { untitled: !area.title }]}>{area.title || 'Untitled area'}</span>
    {/if}
  </div>
{/each}

<style>
  .tab {
    position: absolute;
    left: 0;
    top: 0;
    display: grid;
    align-items: center;
    min-width: 40px;
    padding: 0 12px;
    border: 1.5px solid var(--rim);
    border-bottom: 0;
    border-radius: 9px 9px 0 0;
    background: var(--fill);
    font-size: 15px;
    font-weight: 600;
    cursor: move;
  }

  .loose {
    border-bottom: 1.5px solid var(--rim);
    border-radius: 9px;
  }

  .still {
    cursor: inherit;
  }

  .title,
  .measure {
    grid-area: 1 / 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
  }

  .untitled {
    color: var(--text-soft);
  }

  /* Makes the field as wide as what is in it. */
  .measure {
    visibility: hidden;
    padding-right: 2px;
  }

  input {
    grid-area: 1 / 1;
    width: 100%;
    border: 0;
    padding: 0;
    background: none;
    font: inherit;
    letter-spacing: inherit;
    outline: none;
  }

  .tab:has(input) {
    box-shadow: 0 0 0 1.5px var(--accent);
  }
</style>
